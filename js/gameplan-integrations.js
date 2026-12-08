/* =========================================================================
   Game Plan — push to call sheet, push to script, dashboard send, compare
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

/* -------------------------------------------------------------------------
   Push to call sheet
   ------------------------------------------------------------------------- */

// Board assignments can carry presentation-only fields.  Keep those local to
// the Game Plan when a call is handed to another workspace.
function _gpExternalPlayCopy(play) {
  const copy = { ...(play || {}) };
  delete copy.gamePlanPersonnelOverride;
  return copy;
}

/**
 * Build the set of call sheet category ids a single play should fan-out to.
 * - findMatchingCategories() handles all auto categories (front-page situations,
 *   down/distance, field position, back-page play types).
 * - Player buckets are added later as a group so Key Player 1 can be
 *   prioritized before Key Player 2 backfill.
 * - Source box id is included as a fallback so the box's natural type
 *   bucket gets filled even when the play lacks preferred fields.
 */
function _gpComputeCallSheetTargets(play, sourceBoxId) {
  const targets = new Set();
  // 1) Auto categories (front + back via preferred fields and play type)
  if (typeof findMatchingCategories === "function") {
    try {
      findMatchingCategories(play).forEach((id) => targets.add(id));
    } catch (error) { console.warn("Call sheet category matching failed for a game plan play:", error); }
  }
  // 2) Box-meta override: explicit Push-to-Call-Sheet category set on this box
  if (sourceBoxId) {
    try {
      const board = _gpEnsureBoard();
      const meta = _gpGetBoxMeta(board, sourceBoxId);
      if (meta.callSheetCategoryId) targets.add(meta.callSheetCategoryId);
    } catch (error) { console.warn("Game plan box category override could not be read:", error); }
  }
  // 3) Source box → type bucket fallback (always include if box maps to one)
  const fb = sourceBoxId ? GP_BOX_TO_CALLSHEET[sourceBoxId] : null;
  if (fb) targets.add(fb);
  return targets;
}

/**
 * Push a single play entry into a call sheet category, deduped, and
 * routed to left/right by preferredHash (alternating when unspecified).
 * An unlinked sheet can keep the number supplied by a wristband handoff.
 * Returns true if pushed, false if it was a duplicate.
 */
function _gpPushPlayIntoCategory(play, categoryId, fallbackWristbandNumber = null) {
  const externalPlay = _gpExternalPlayCopy(play);
  if (!callSheet[categoryId]) callSheet[categoryId] = { left: [], right: [] };
  const bucket = callSheet[categoryId];
  const exists =
    (bucket.left || []).some((x) => _gpAssignmentIdentity(x) === _gpAssignmentIdentity(externalPlay)) ||
    (bucket.right || []).some((x) => _gpAssignmentIdentity(x) === _gpAssignmentIdentity(externalPlay));
  if (exists) return false;
  const wb = (
    typeof getWristbandNumberForPlay === "function"
      ? getWristbandNumberForPlay(externalPlay)
      : null
  ) ?? fallbackWristbandNumber;
  _gpAppendCallSheetPlay(externalPlay, categoryId, wb);
  return true;
}

function _gpAppendCallSheetPlay(play, categoryId, wristbandNumber) {
  const externalPlay = _gpExternalPlayCopy(play);
  if (!callSheet[categoryId]) callSheet[categoryId] = { left: [], right: [] };
  const bucket = callSheet[categoryId];
  const entry = typeof copyPlayForCallSheet === "function"
    ? copyPlayForCallSheet(externalPlay, { wristbandNumber })
    : {
      ...externalPlay,
      playType: externalPlay.type,
      wristbandNumber,
      highlighted: false,
      highlightColor: null,
      borderColor: null,
      cellBg: null,
      cellTextColor: null,
      cellBold: false,
      cellItalic: false,
      cellUnderline: false,
      cellStrikethrough: false,
      cellFontSize: null,
      cellNote: null,
    };
  const hash = String(externalPlay.preferredHash || "").toLowerCase().trim();
  if (hash === "left" || hash === "l") {
    bucket.left.push(entry);
  } else if (hash === "right" || hash === "r") {
    bucket.right.push(entry);
  } else if ((bucket.left || []).length <= (bucket.right || []).length) {
    bucket.left.push(entry);
  } else {
    bucket.right.push(entry);
  }
}

function getCallSheetTransferCategories() {
  const hidden = getHiddenCallSheetCategoryIds();
  return CALLSHEET_CATEGORIES.filter((category) => !hidden.has(category.id));
}

function planCallSheetPlayTransfer(entries, { fallbackCategoryId = "", numberSource } = {}) {
  const visibleCategories = getCallSheetTransferCategories();
  const visibleIds = new Set(visibleCategories.map((category) => category.id));
  const eligible = [];
  const excluded = [];
  entries.forEach((entry) => (isCallSheetPlayAllowed(entry.play) ? eligible : excluded).push(entry));
  const playerTargets = buildPlayerCategoryAutoFillTargets(eligible);
  const plays = [];
  const linkedWristband = callSheetSettings.loadedWristbandId || callSheetSettings.loadedWristbandName;
  eligible.forEach(({ play, sourceBoxId, wristbandNumber }, index) => {
    let item = plays.find((candidate) => gamePlanTransferCallsMatch(candidate.play, play));
    if (!item) {
      const linkedNumber = getWristbandNumberForPlay(
        { ...play, wristbandNumber: wristbandNumber ?? play.wristbandNumber },
        callSheetSettings.loadedWristbandPlays,
      );
      const sourceNumber = numberSource === "saved" || (numberSource === "live" && !linkedWristband);
      item = { play, wristbandNumber: (sourceNumber ? wristbandNumber : linkedNumber) ?? null, targets: new Set() };
      plays.push(item);
    }
    const targets = _gpComputeCallSheetTargets(play, sourceBoxId || String(play.type || ""));
    [...targets, ...playerTargets[index]].forEach((id) => {
      if (visibleIds.has(id)) item.targets.add(id);
    });
  });

  const unmatched = plays.filter(({ targets }) => targets.size === 0);
  const usesFallback = visibleIds.has(fallbackCategoryId);
  if (usesFallback) unmatched.forEach(({ targets }) => targets.add(fallbackCategoryId));

  const added = new Set();
  let addedEntries = 0;
  const categories = visibleCategories.flatMap((category) => {
    const routed = plays.filter(({ targets }) => targets.has(category.id));
    if (!routed.length) return [];
    const bucket = callSheet[category.id];
    const existing = [...(bucket?.left || []), ...(bucket?.right || [])]
      .filter((play) => play && !play._blank && !play._divider);
    const additions = routed.filter((item) => !existing.some((play) => gamePlanTransferCallsMatch(item.play, play)));
    additions.forEach((item) => added.add(item));
    addedEntries += additions.length;
    return [{ id: category.id, name: getCategoryDisplayName(category), routed, additions }];
  });

  // A call already on the sheet can gain its number without adding another
  // row or discarding its formatting. This also covers manual categories.
  const numberUpdates = [];
  if (numberSource) {
    Object.entries(callSheet).forEach(([categoryId, bucket]) => {
      [...(bucket?.left || []), ...(bucket?.right || [])].forEach((row) => {
        if (!row || row._blank || row._divider) return;
        const item = plays.find(({ play }) => gamePlanTransferCallsMatch(play, row));
        if (item?.wristbandNumber != null && row.wristbandNumber !== item.wristbandNumber) {
          numberUpdates.push({ row, categoryId, number: item.wristbandNumber });
        }
      });
    });
  }
  const routedPlays = plays.filter(({ targets }) => targets.size > 0).length;
  return {
    entries, categories, numberUpdates, unmatched, usesFallback, excluded,
    routedPlays, repeats: eligible.length - plays.length,
    addedPlays: added.size, addedEntries, alreadyPresent: routedPlays - added.size,
    totalEntries: categories.reduce((sum, category) => sum + category.routed.length, 0),
  };
}

function getCallSheetPlayTransferReceipt(plan, { replace = false } = {}) {
  const plays = replace ? plan.routedPlays : plan.addedPlays;
  const entries = replace ? plan.totalEntries : plan.addedEntries;
  const numbered = plan.numberUpdates.filter(({ categoryId }) =>
    !replace || !plan.categories.some(({ id }) => id === categoryId)).length;
  return [
    `${plays} play${plays === 1 ? "" : "s"} added to Call Sheet`,
    entries > plays ? `${entries} category entries` : "",
    !replace && plan.alreadyPresent ? `${plan.alreadyPresent} already placed` : "",
    numbered ? `${numbered} existing row${numbered === 1 ? "" : "s"} renumbered` : "",
    plan.excluded.length ? `${plan.excluded.length} excluded by play type` : "",
    !plan.usesFallback && plan.unmatched.length ? `${plan.unmatched.length} without a category` : "",
  ].filter(Boolean).join(" · ");
}

function renderCallSheetPlayTransferPreview(plan) {
  const playLabel = (play) => [play.formation, play.play || play.oneWord].filter(Boolean).join(" · ") || "Unnamed play";
  const breakdown = plan.categories.map(({ name, routed, additions }) =>
    `<li><strong>${escapeHtml(name)}</strong> · ${additions.length} new, ${routed.length - additions.length} already placed
       <ul>${routed.map(({ play, wristbandNumber }) =>
         `<li>${wristbandNumber == null ? "" : `#${escapeHtml(wristbandNumber)} `}${escapeHtml(playLabel(play))}</li>`).join("")}</ul></li>`);
  if (plan.excluded.length) {
    breakdown.push(`<li><strong>Excluded by Call Sheet play types</strong><ul>${plan.excluded.map(({ play }) =>
      `<li>${escapeHtml(playLabel(play))}</li>`).join("")}</ul></li>`);
  }
  if (!plan.usesFallback && plan.unmatched.length) {
    breakdown.push(`<li><strong>Without a category</strong><ul>${plan.unmatched.map(({ play }) =>
      `<li>${escapeHtml(playLabel(play))}</li>`).join("")}</ul></li>`);
  }
  return `<p role="status"><strong>${plan.entries.length} selected</strong> · ${plan.addedPlays} to add · ${plan.alreadyPresent} already placed</p>
    <p>${plan.addedEntries} new category entries · ${plan.numberUpdates.length} existing rows get a number
      ${plan.repeats ? ` · ${plan.repeats} repeated in source` : ""}
      ${plan.excluded.length ? ` · ${plan.excluded.length} excluded by play type` : ""}
      ${plan.unmatched.length ? ` · ${plan.unmatched.length} need a category` : ""}</p>
    ${breakdown.length ? `<details><summary>Play and category details</summary><ul>${breakdown.join("")}</ul></details>` : ""}`;
}

async function reviewCallSheetPlayTransfer(sources, { title, allowReplace = true, numberSource } = {}) {
  const categories = getCallSheetTransferCategories();
  const fallbackCategory = categories.find(({ id }) => id === "must-haves") || categories[0];
  const form = document.createElement("form");
  form.className = "cs-transfer-form";
  form.innerHTML = `
    ${sources.length > 1 ? `<label>Cards<select name="source">${sources.map(({ label }, index) =>
      `<option value="${index}">${escapeHtml(label)}</option>`).join("")}</select></label>` : ""}
    <label data-transfer-fallback>Category for unmatched plays<select name="fallback">
      ${categories.map((category) =>
        `<option value="${escapeAttr(category.id)}"${category.id === fallbackCategory?.id ? " selected" : ""}>${escapeHtml(getCategoryDisplayName(category))}</option>`).join("")}
      <option value="">Leave unmatched plays on source</option>
    </select></label>
    <div data-transfer-preview></div>
    ${allowReplace ? "<p>Replace clears the categories shown in the details before adding these plays.</p>" : ""}
  `;
  const source = form.elements.namedItem("source");
  const fallback = form.elements.namedItem("fallback");
  const fallbackField = form.querySelector("[data-transfer-fallback]");
  const preview = form.querySelector("[data-transfer-preview]");
  let plan;
  const update = () => {
    const selected = sources[Number(source?.value || 0)];
    plan = planCallSheetPlayTransfer(selected.entries, { fallbackCategoryId: fallback.value, numberSource });
    fallbackField.hidden = !plan.unmatched.length;
    preview.innerHTML = renderCallSheetPlayTransferPreview(plan);
  };
  form.addEventListener("change", update);
  update();

  const linkedName = callSheetSettings.loadedWristbandName;
  const description = numberSource === "live"
    ? linkedName ? `Numbers follow the Call Sheet’s linked wristband, ${escapeHtml(linkedName)}.` : "Numbers come from the selected Wristband cards."
    : numberSource === "saved" ? "Numbers come from the selected saved Wristband." : "";
  const sourceLabel = sources.length === 1 && sources[0].label;
  const message = [
    sourceLabel ? `<p><strong>${escapeHtml(sourceLabel)}</strong></p>` : "",
    description ? `<p>${description}</p>` : "",
  ].join("");
  const choice = await showChoice(message, {
    title,
    icon: "📄",
    form,
    choices: [
      { label: allowReplace ? "Append to Call Sheet" : "Add Plays & Link", value: "option1" },
      ...(allowReplace ? [{ label: "Replace Target Categories", value: "option2" }] : []),
      { label: "Cancel", value: "cancel" },
    ],
  });
  if (choice !== "option1" && !(allowReplace && choice === "option2")) return null;
  return { plan, replace: choice === "option2" };
}

function applyCallSheetPlayTransfer(plan, { replace = false } = {}) {
  const replaced = new Set();
  let changed = false;
  plan.categories.forEach(({ id, routed, additions }) => {
    if (replace) {
      _csClearCategoryPlays(id);
      replaced.add(id);
    }
    (replace ? routed : additions).forEach(({ play, wristbandNumber }) => {
      _gpAppendCallSheetPlay(play, id, wristbandNumber);
      changed = true;
    });
  });
  plan.numberUpdates.forEach(({ row, categoryId, number }) => {
    if (replaced.has(categoryId)) return;
    row.wristbandNumber = number;
    changed = true;
  });
  return changed;
}

function finishCallSheetPlayTransfer(plan, replace, undoMessage) {
  const previous = safeDeepClone(callSheet);
  const summary = getCallSheetPlayTransferReceipt(plan, { replace });
  if (!applyCallSheetPlayTransfer(plan, { replace })) {
    showToast(summary, { type: "info" });
    return false;
  }
  const saved = saveCallSheet();
  scheduleRenderCallSheet();
  const expected = _csTransferSnapshot();
  if (saved && !hasUnsavedCallSheetWrites()) {
    showUndoToast(
      summary,
      () => _csUndoTransfer(previous, expected, undoMessage),
      8000,
    );
  }
  return saved && !hasUnsavedCallSheetWrites();
}

async function pushGamePlanToCallSheet() {
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const entries = boxes.flatMap(({ id }) => (board.assignments[id] || []).filter(Boolean)
    .map((play) => ({ play, sourceBoxId: id })));
  if (!entries.length) {
    showToast("No drafted plays to send.", { type: "warning" });
    return;
  }
  const snapshot = _csPrepareTransfer();
  if (!snapshot) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const transfer = await reviewCallSheetPlayTransfer([{ entries }], { title: "Send Game Plan to Call Sheet" });
  if (!transfer) return;
  if (!_csTransferIsCurrent(snapshot) || boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    _csTransferChanged();
    return;
  }
  const { plan, replace } = transfer;
  if (finishCallSheetPlayTransfer(plan, replace, "Call Sheet transfer undone")) {
    _gpStorePushReceipt("callsheet", replace ? plan.totalEntries : plan.addedEntries, plan.alreadyPresent);
    showTab("callsheet");
  }
}

function sendGamePlanToIndexCallSheet() {
  if (typeof createSmartCallSheetIndexCard !== "function") {
    showToast("Index Card builder is unavailable", { type: "warning" });
    return;
  }
  const board = _gpEnsureBoard();
  const boxes = [...GP_DEFAULT_BOXES, ...(board.customBoxes || [])]
    .filter((box) => box && box.id !== GP_HOLDING_ID && box.id !== "holding");
  const entries = boxes.flatMap((box) => (board.assignments?.[box.id] || []).map((play) => ({ play, sourceBoxId: box.id })));
  if (!entries.length) {
    showToast("Add drafted Game Plan calls before building an Index Card.", { type: "warning" });
    return;
  }
  const opponent = typeof getGameWeek === "function" ? getGameWeek()?.opponentName : "";
  createSmartCallSheetIndexCard(entries, { name: `${opponent || "Game Day"} Call Card` });
}
/* -------------------------------------------------------------------------
   Send tagged plays from the dashboard's active game plan to the boxes
   - Plays whose `type` matches a default box go directly into that box
   - Plays whose `type` doesn't match any default box go into the Holding box
   - Plays already assigned somewhere on the board are skipped
   ------------------------------------------------------------------------- */

async function sendDashboardGamePlanToBoxes() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw && gw.opponentName ? gw.opponentName : null;
  if (!opponent) {
    showToast("Pick an opponent on the Dashboard first.", { type: "warning" });
    return;
  }
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("No playbook loaded.", { type: "warning" });
    return;
  }
  const tagged = plays.filter((p) => isPlayTaggedForOpponent(p, opponent));
  if (tagged.length === 0) {
    showToast(`No plays tagged for ${opponent} yet.`, { type: "warning" });
    return;
  }

  const board = _gpEnsureBoard();
  const assignedSigs = _gpAllAssignedSigs(board);

  // Group tagged plays by destination box id
  const byBox = {};
  let alreadyAssigned = 0;
  let restricted = 0;
  let routedByCriteria = 0;
  tagged.forEach((play) => {
    if (!_gpPlayAllowedOnBoard(play, board)) {
      restricted += 1;
      return;
    }
    const sig = _gpPlaySignature(play);
    if (assignedSigs.has(sig)) { alreadyAssigned += 1; return; }
    const criteriaDestination = _gpMatchingBoardBoxForPlay(play, board);
    const dest = criteriaDestination || _gpAutoDestinationForPlay(play, board);
    if (criteriaDestination) routedByCriteria += 1;
    if (!byBox[dest]) byBox[dest] = [];
    byBox[dest].push(sig);
  });

  const totalToAdd = Object.values(byBox).reduce((n, arr) => n + arr.length, 0);
  if (totalToAdd === 0) {
    showToast(
      restricted > 0
        ? "This game plan template accepts passing play types only."
        : `All ${tagged.length} tagged play${tagged.length === 1 ? "" : "s"} already on the board.`,
      { type: restricted > 0 ? "warning" : "info" },
    );
    return;
  }

  const summaryLines = Object.entries(byBox)
    .map(([boxId, sigs]) => {
      const label = _gpBoxLabel(boxId);
      return `• ${label}: ${sigs.length}`;
    })
    .join("\n");
  const ok = await showConfirm(
    `Send ${totalToAdd} tagged play${totalToAdd === 1 ? "" : "s"} for ${opponent} into the boxes?\n\n${summaryLines}${routedByCriteria > 0 ? `\n\n🧩 ${routedByCriteria} routed by box matching rules.` : ""}${alreadyAssigned > 0 ? `\n\n(${alreadyAssigned} already on the board, will be skipped.)` : ""}${restricted > 0 ? `\n\n(${restricted} non-passing play${restricted === 1 ? "" : "s"} will be skipped.)` : ""}`,
    { title: "Send to Game Plan", icon: "🎯", confirmText: "Send" },
  );
  if (!ok) return;

  let added = 0;
  _gpUpdateBoard((b) => {
    Object.entries(byBox).forEach(([boxId, sigs]) => {
      if (!Array.isArray(b.assignments[boxId])) b.assignments[boxId] = [];
      const existing = new Set(b.assignments[boxId].map((p) => _gpPlaySignature(p)));
      sigs.forEach((sig) => {
        if (existing.has(sig)) return;
        const play = _gpFindPlayBySig(sig);
        if (!play || !_gpPlayAllowedOnBoard(play, b)) return;
        b.assignments[boxId].push(
          typeof copyPlayWithSourceIdentity === "function"
            ? copyPlayWithSourceIdentity(play)
            : { ...play },
        );
        existing.add(sig);
        added += 1;
      });
    });
  });

  renderGamePlan();
  const holdingCount = (byBox[GP_HOLDING_ID] || []).length;
  showToast(
    `Sent ${added} play${added === 1 ? "" : "s"} to the Game Plan${holdingCount > 0 ? ` (${holdingCount} in Holding — check that box)` : ""}`,
    { type: "success", duration: 4000, actionLabel: "→ Game Plan", action: () => showTab("gameplan") },
  );

  // Navigate to the gameplan tab so the user sees the result
  if (typeof showTab === "function") showTab("gameplan");
}
/* -------------------------------------------------------------------------
   Per-box push to call sheet
   ------------------------------------------------------------------------- */

async function pushGamePlanBoxToCallSheet(boxId) {
  if (!boxId) return;
  if (typeof callSheet !== "object" || !callSheet) {
    showToast("Call sheet isn't ready yet.", { type: "error" });
    return;
  }
  const board = _gpEnsureBoard();
  const list = board.assignments[boxId] || [];
  if (list.length === 0) {
    showToast("This box has no plays.", { type: "warning" });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  // Fan-out: per play, compute target category set
  const playerTargets =
    typeof buildPlayerCategoryAutoFillTargets === "function"
      ? buildPlayerCategoryAutoFillTargets(list)
      : [];
  const fanOut = list.map((play, index) => {
    const targets = _gpComputeCallSheetTargets(play, boxId);
    (playerTargets[index] || new Set()).forEach((catId) => targets.add(catId));
    return { play, targets };
  });
  const byCat = {};
  fanOut.forEach(({ targets }) => {
    targets.forEach((id) => {
      byCat[id] = (byCat[id] || 0) + 1;
    });
  });
  const filledCatIds = Object.keys(byCat);
  if (filledCatIds.length === 0) {
    showToast(
      "Plays in this box don't match any call sheet category.",
      { type: "warning" },
    );
    return;
  }
  const orderIds = CALLSHEET_CATEGORIES.map((c) => c.id);
  const summaryItems = orderIds
    .filter((id) => byCat[id])
    .map((id) => {
      const cat = CALLSHEET_CATEGORIES.find((c) => c.id === id);
      const dn = cat
        ? typeof getCategoryDisplayName === "function"
          ? getCategoryDisplayName(cat)
          : cat.name
        : id;
      return `<li>${escapeHtml(dn)}: <strong>${byCat[id]}</strong></li>`;
    })
    .join("");

  const choice = await showChoice(
    `<p>Push <strong>${list.length}</strong> play${list.length === 1 ? "" : "s"} from <strong>${escapeHtml(boxId)}</strong> into <strong>${filledCatIds.length}</strong> call sheet categor${filledCatIds.length === 1 ? "y" : "ies"}?</p>
     <details style="font-size:var(--font-size-sm);"><summary style="cursor:pointer;color:var(--color-text-muted);">Show breakdown</summary><ul style="margin:var(--space-xs) 0 0 var(--space-md);">${summaryItems}</ul></details>`,
    {
      title: "Push Box to Call Sheet",
      icon: "➡️",
      option1: "Append",
      option2: "Replace",
    },
  );
  if (!choice) return;
  if (!_csTransferIsCurrent(sheetTransfer) ||
      boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    _csTransferChanged();
    return;
  }
  const replace = choice === "option2";

  if (replace) {
    filledCatIds.forEach((id) => {
      if (!callSheet[id]) callSheet[id] = { left: [], right: [] };
      callSheet[id].left = [];
      callSheet[id].right = [];
    });
  }

  let pushed = 0;
  fanOut.forEach(({ play, targets }) => {
    targets.forEach((id) => {
      if (_gpPushPlayIntoCategory(play, id)) pushed += 1;
    });
  });

  const saved = saveCallSheet();
  if (typeof scheduleRenderCallSheet === "function") {
    scheduleRenderCallSheet();
  } else if (typeof renderCallSheet === "function") {
    renderCallSheet();
  }
  if (saved && !hasUnsavedCallSheetWrites()) showToast(
    `Pushed ${pushed} entr${pushed === 1 ? "y" : "ies"} into ${filledCatIds.length} Call Sheet categor${filledCatIds.length === 1 ? "y" : "ies"}`,
    { type: "success", duration: 4000, actionLabel: "→ Call Sheet", action: () => showTab("callsheet") },
  );
}
/* -------------------------------------------------------------------------
   Push to Practice Script
   ------------------------------------------------------------------------- */

async function pushGamePlanToScript() {
  if (typeof script === "undefined" || !Array.isArray(script)) {
    showToast("Script tab isn't ready yet.", { type: "error" });
    return;
  }
  const board = _gpEnsureBoard();
  const allBoxes = [...GP_DEFAULT_BOXES, ...(board.customBoxes || [])];
  const populated = allBoxes.filter((b) => (board.assignments[b.id] || []).length > 0);
  if (populated.length === 0) {
    showToast("No drafted plays to push.", { type: "warning" });
    return;
  }
  const items = [
    { value: "__all__", label: `📦 All boxes (${populated.length} buckets)` },
    ...populated.map((b) => ({
      value: b.id,
      label: `${b.label} (${(board.assignments[b.id] || []).length})`,
    })),
  ];
  const choice = await showListPicker(
    "Push which box(es) to the practice script?",
    items,
    { title: "📋 Push to Script", icon: "📋" },
  );
  if (!choice) return;
  const targetBoxes = choice === "__all__" ? populated : populated.filter((b) => b.id === choice);

  const mode = await showChoice(
    "How should plays be added to the script?",
    {
      title: "Add Mode",
      icon: "📋",
      option1: "📑 New period per box",
      option2: "➕ Append to end of script",
    },
  );
  if (!mode) return;

  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opp = gw && gw.opponentName ? gw.opponentName : "";

  // Preserve intentional personnel versions of the same base call.
  const existingSigs = new Set();
  if (typeof _gpPlaySignature === "function") {
    script.filter((s) => !s.isSeparator).forEach((s) => existingSigs.add(_gpAssignmentIdentity({
      ...s,
      personnelVariantId: s.scriptPersonnelVariantId || s.personnelVariantId || "base",
    })));
  }

  // #127: snapshot for undo
  const preSnapshot = typeof safeDeepClone === "function" ? safeDeepClone(script) : JSON.parse(JSON.stringify(script));

  let pushed = 0, skipped = 0;

  targetBoxes.forEach((b) => {
    const list = board.assignments[b.id] || [];
    if (list.length === 0) return;
    if (mode === "option1") {
      script.push({
        isSeparator: true,
        label: opp ? `${b.label} — vs ${opp}` : b.label,
        id: Date.now() + Math.random(),
      });
    }
    list.forEach((p) => {
      // #124: skip duplicates already in script
      const sig = typeof _gpPlaySignature === "function" ? _gpAssignmentIdentity(p) : null;
      if (sig && existingSigs.has(sig)) { skipped++; return; }
      if (sig) existingSigs.add(sig);
      script.push(
        typeof createScriptPlayFromGamePlan === "function"
          ? createScriptPlayFromGamePlan(_gpExternalPlayCopy(p), { board, box: b })
          : (typeof copyPlayWithSourceIdentity === "function"
            ? copyPlayWithSourceIdentity(_gpExternalPlayCopy(p), { _gpSource: true, id: Date.now() + Math.random() })
            : {
              ..._gpExternalPlayCopy(p),
              playbookId: p.playbookId || p.sourcePlayId || p.id || null,
              mediaId: typeof getPlayMediaId === "function"
                ? getPlayMediaId(p)
                : String(p?.mediaId || "").trim(),
              _gpSource: true,
              id: Date.now() + Math.random(),
            }),
      );
      pushed++;
    });
  });

  if (typeof markScriptDirty === "function") markScriptDirty();
  if (typeof scheduleScriptAutosave === "function") scheduleScriptAutosave();
  if (typeof renderScript === "function") renderScript();

  // #128: store push receipt
  _gpStorePushReceipt("script", pushed, skipped);

  // #126 + #127: counts in undo toast
  const msg = `Practice Script updated: ${pushed} play${pushed !== 1 ? "s" : ""} added${skipped > 0 ? ` · ${skipped} skipped (duplicates)` : ""}`;
  showUndoToast(msg, () => {
    script.splice(0, script.length, ...preSnapshot);
    if (typeof markScriptDirty === "function") markScriptDirty();
    if (typeof renderScript === "function") renderScript();
    showToast("Script push undone", { type: "info", duration: 2000 });
  }, {
    duration: 8000,
    actionLabel: "→ Script",
    action: () => {
      if (typeof showTab === "function") showTab("script");
    },
  });
  if (pushed > 0 && typeof confirmScriptHandoffPersistence === "function") {
    await confirmScriptHandoffPersistence(msg);
  }
  if (pushed > 0 && typeof showTab === "function") showTab("script");
}

function _gpGetWristbandTransferSources(board) {
  const boxes = _gpGetBoardBoxes(board, { includeHidden: true }).map(({ id, label }) => ({
    id,
    label,
    plays: _gpSortedBoxList((board.assignments[id] || []).filter(Boolean), board.sort?.[id]),
  }));
  const groups = [
    { value: "all", label: "All drafted plays", plays: boxes.filter(({ id }) => id !== GP_HOLDING_ID).flatMap(({ plays }) => plays) },
    { value: "marked", label: "Marked for Wristband", plays: boxes.flatMap(({ plays }) => plays.filter((play) => _gpHasFlag(play, "wb"))) },
    ...boxes.filter(({ plays }) => plays.length).map(({ id, label, plays }) => ({ value: `box:${id}`, label, plays })),
  ];
  return groups;
}

function gamePlanTransferCallsMatch(left, right) {
  if (_gpAssignmentVariantId(left) !== _gpAssignmentVariantId(right) || !samePlayRef(left, right)) return false;
  // Legacy cells can lack source IDs. In that case keep distinct tagged or
  // adjusted calls separate even when their formation and name match.
  return Boolean(getStablePlaySourceId(left) && getStablePlaySourceId(right)) ||
    _gpAssignmentIdentity(left) === _gpAssignmentIdentity(right);
}

function _gpUniqueWristbandCalls(plays) {
  const unique = [];
  plays.forEach((play) => {
    if (!unique.some((existing) => gamePlanTransferCallsMatch(existing, play))) unique.push(play);
  });
  return unique;
}

function _gpReadWristbandTransferSource(link = null) {
  const opponentKey = link ? link.opponent || "__unassigned__" : _gpActiveOpponentKey();
  const board = opponentKey === _gpActiveOpponentKey() ? _gpEnsureBoard() : _gpLoadBoards()[opponentKey];
  if (!board) return null;
  const group = _gpGetWristbandTransferSources(board).find(({ value }) => value === (link?.scope || "all"));
  if (!group) return null;
  const opponent = opponentKey === "__unassigned__" ? "" : opponentKey;
  const title = opponent ? `Game Plan vs ${opponent}` : "Game Plan";
  return { label: group.value === "all" ? title : `${title} · ${group.label}`, plays: _gpUniqueWristbandCalls(group.plays) };
}

function _gpWristbandDestinationSlots(cardIndex) {
  return getWristbandEmptyCellIndexes(cardIndex).filter((cellIndex) =>
    !String(cellCustomizations[getWristbandCellCustomizationKey(cardIndex, cellIndex)]?.customWriteIn || "").trim());
}

function _gpVisibleWristbandCalls(cardIndexes) {
  const indexes = getWristbandCellIndexesInNumberOrder();
  return cardIndexes.flatMap((cardIndex) => {
    const absorbed = getWristbandCardAbsorbedSet(cardIndex);
    return indexes.flatMap((cellIndex) => {
      const play = wristbandCards[cardIndex]?.data?.[cellIndex];
      if (!play || absorbed.has(cellIndex)) return [];
      const variant = cellCustomizations[getWristbandCellCustomizationKey(cardIndex, cellIndex)]?.personnelVariantId;
      return [variant ? { ...play, personnelVariantId: variant } : play];
    });
  });
}

function _gpPlanWristbandTransfer(sourcePlays, destination) {
  const cardIndexes = destination === "append"
    ? wristbandCards.map((_, index) => index)
    : destination === "new" ? [] : [Number(destination)];
  const currentPlays = _gpVisibleWristbandCalls(cardIndexes);
  const unique = _gpUniqueWristbandCalls(sourcePlays);
  const plays = unique.filter((play) => !currentPlays.some((existing) => gamePlanTransferCallsMatch(play, existing)));
  const slots = cardIndexes.flatMap((cardIndex) =>
    _gpWristbandDestinationSlots(cardIndex).map((cellIndex) => ({ cardIndex, cellIndex })));
  const cellOrder = getWristbandCellIndexesInNumberOrder();
  const availableCards = destination === "append" || destination === "new"
    ? Math.max(0, MAX_CARDS - wristbandCards.length)
    : 0;
  const existingSlots = slots.slice(0, plays.length);
  const remaining = plays.length - existingSlots.length;
  return {
    plays,
    existingSlots,
    cellOrder,
    newCards: Math.min(availableCards, Math.ceil(remaining / cellOrder.length)),
    missing: Math.max(0, remaining - availableCards * cellOrder.length),
    repeated: sourcePlays.length - unique.length,
    alreadyPresent: unique.length - plays.length,
  };
}

function _gpWristbandTransferFingerprint() {
  return JSON.stringify([activeWristbandSaveId, activeWristbandTitle, wristbandType, wbPlayerCardMode, wbClassicColumns,
    wbNumberStyle, wristbandCards, currentCardIndex, cellCustomizations]);
}

async function pushGamePlanToWristband(options = {}) {
  if (_storageArtifactHeldForReview("wristband", true)) return false;
  const board = _gpEnsureBoard();
  const opponentKey = _gpActiveOpponentKey();
  const opponent = opponentKey === "__unassigned__" ? "" : opponentKey;
  const groups = _gpGetWristbandTransferSources(board);
  if (!groups.some(({ plays }) => plays.length)) {
    showToast("Add plays to the Game Plan before sending to the Wristband.", { type: "warning" });
    return false;
  }
  const saved = getActiveSavedWristbandForAutosave();
  const boardState = JSON.stringify(board);
  const wristbandState = _gpWristbandTransferFingerprint();
  const destinations = [
    { value: "append", label: "Fill open cells, then add cards" },
    { value: "new", label: "Build new cards" },
    ...wristbandCards.map((card, index) => ({
      value: String(index),
      label: `Only ${card.name || `Card ${index + 1}`} (${_gpWristbandDestinationSlots(index).length} open)`,
    })),
  ];
  const choices = (items) => items.map(({ value, label }) =>
    `<option value="${escapeAttr(value)}">${escapeHtml(label)}</option>`).join("");
  const defaultName = opponent ? `vs ${opponent}` : "Game Plan";
  const holding = groups.find(({ value }) => value === `box:${GP_HOLDING_ID}`);
  const form = document.createElement("form");
  form.innerHTML = `
    <p><label class="modal-field-label">Plays
      <select class="modal-field-input" name="source">${choices(groups.map((group) => ({
        ...group, label: `${group.label} (${group.plays.length})`,
      })))}</select>
    </label></p>
    <p><label class="modal-field-label">Destination
      <select class="modal-field-input" name="destination">${choices(destinations)}</select>
    </label></p>
    <p data-card-name><label class="modal-field-label">New card name
      <input class="modal-field-input" name="cardName" value="${escapeAttr(defaultName)}" maxlength="100">
    </label></p>
    <p class="modal-note" role="status" data-transfer-preview></p>
  `;
  const sourceControl = form.elements.namedItem("source");
  const destinationControl = form.elements.namedItem("destination");
  const nameControl = form.elements.namedItem("cardName");
  const preview = form.querySelector("[data-transfer-preview]");
  sourceControl.value = options.source || "all";
  destinationControl.value = options.destination || "append";
  const getSource = () => groups.find(({ value }) => value === sourceControl.value) || groups[0];
  const updatePreview = () => {
    const source = getSource();
    const plan = _gpPlanWristbandTransfer(source.plays, destinationControl.value);
    const count = plan.plays.length;
    const parts = [`${count} to add`];
    if (plan.repeated) parts.push(`${plan.repeated} repeated in the Game Plan`);
    if (plan.alreadyPresent) parts.push(`${plan.alreadyPresent} already on the selected cards`);
    const summary = [];
    if (plan.existingSlots.length) summary.push(`${plan.existingSlots.length} into open cells`);
    if (plan.newCards) summary.push(`${plan.newCards} new card${plan.newCards === 1 ? "" : "s"}`);
    let issue = "";
    if (plan.missing) {
      issue = `${plan.missing} play${plan.missing === 1 ? "" : "s"} would be left out. Choose more space or a smaller source.`;
    } else if (!count) {
      issue = source.plays.length ? "All selected calls are already on the selected cards." : "Choose a source with plays.";
    }
    preview.textContent = `${parts.join(" · ")}.${summary.length ? ` ${summary.join(" and ")}.` : ""}${issue ? ` ${issue}` : ""}`;
    destinationControl.setCustomValidity(issue);
    nameControl.disabled = !plan.newCards;
    form.querySelector("[data-card-name]").hidden = nameControl.disabled;
    return plan;
  };
  form.addEventListener("change", updatePreview);
  form.addEventListener("submit", (event) => event.preventDefault());
  updatePreview();

  const context = new AbortController();
  const accountChanged = () => context.abort();
  window.addEventListener("bc-auth-context-changed", accountChanged, { once: true });
  try {
    const wristbandName = saved?.active.title || "the open Wristband";
    const message = [`Add plays to ${escapeHtml(wristbandName)}.`,
      holding ? "Choose Holding to include plays still in that bucket." : ""].filter(Boolean).join(" ");
    const choice = await showChoice(message, {
      title: "Send Game Plan to Wristband",
      icon: "🃏",
      form,
      signal: context.signal,
      choices: [{ label: "Send Plays", value: "send" }, { label: "Cancel", value: "cancel" }],
    });
    if (choice !== "send" || context.signal.aborted) return false;
    if (_storageArtifactHeldForReview("wristband", true)) return false;
    if (wristbandState !== _gpWristbandTransferFingerprint() || opponentKey !== _gpActiveOpponentKey() ||
        boardState !== JSON.stringify(_gpEnsureBoard())) {
      showToast("The Game Plan or Wristband changed. Review the transfer again.", { type: "warning" });
      return false;
    }
    const plan = updatePreview();
    if (!plan.plays.length || plan.missing) return false;
    const source = { type: "gameplan", opponent, scope: getSource().value, ts: Date.now() };
    const baseName = nameControl.value.trim() || defaultName;
    const copies = plan.plays.map((play) =>
      copyPlayWithSourceIdentity(_gpStripFlags(_gpExternalPlayCopy(play)), { _gpSource: true }));
    const touched = new Set();
    mutateWristbandState(() => {
      let cursor = 0;
      plan.existingSlots.forEach(({ cardIndex, cellIndex }) => {
        const card = wristbandCards[cardIndex];
        const copy = copies[cursor++];
        // A card can receive plays from another source without later treating
        // the added calls as stale entries from this card's linked Game Plan.
        const linked = card._source;
        if (linked?.type === "gameplan" &&
            ((linked.opponent || "") !== opponent || (linked.scope || "all") !== source.scope)) delete copy._gpSource;
        card.data[cellIndex] = copy;
        touched.add(cardIndex);
      });
      for (let cardNumber = 1; cardNumber <= plan.newCards; cardNumber += 1) {
        const data = createEmptyWristbandCardData();
        for (const cellIndex of plan.cellOrder) {
          if (cursor === copies.length) break;
          data[cellIndex] = copies[cursor++];
        }
        const name = plan.newCards === 1 ? baseName : `${baseName} ${cardNumber}/${plan.newCards}`;
        touched.add(wristbandCards.length);
        wristbandCards.push({ name, data, _source: { ...source } });
      }
      currentCardIndex = touched.values().next().value;
    }, { renderPlays: true, updateCardColorPicker: true });
    if (!wristbandType) startClassicWristband();
    showTab("wristband");

    const parts = [`Sent ${copies.length} play${copies.length === 1 ? "" : "s"} to ${touched.size} card${touched.size === 1 ? "" : "s"}`];
    if (plan.alreadyPresent) parts.push(`${plan.alreadyPresent} already present`);
    if (plan.repeated) parts.push(`${plan.repeated} repeated assignments skipped`);
    const msg = `${parts.join(" · ")}.`;
    _gpStorePushReceipt("wristband", copies.length, plan.repeated + plan.alreadyPresent);
    if (!saved) {
      await confirmWristbandHandoffPersistence(msg);
      return true;
    }
    if (!flushPendingWristbandAutosaveBeforeWorkspaceChange()) {
      showToast(`${msg} Changes are still open. Use Save to retry.`, { type: "warning" });
      return true;
    }
    showToast(msg, { type: "success", duration: 6500 });
    return true;
  } finally {
    window.removeEventListener("bc-auth-context-changed", accountChanged);
  }
}

// #128: Store push receipt (lightweight sync tracking)
function _gpStorePushReceipt(dest, added, skipped) {
  try {
    const key = `_gpPushReceipt_${dest}`;
    const receipt = { dest, added, skipped, ts: Date.now() };
    storageManager.set(key, receipt);
  } catch (error) { console.warn("Push receipt could not be stored:", error); }
}

// #135: One-click Create Script from Game Plan (period-per-box, no dialog)
async function createScriptFromGamePlan() {
  if (typeof script === "undefined" || !Array.isArray(script)) {
    showToast("Script tab isn't ready yet.", { type: "error" });
    return;
  }
  const board = _gpEnsureBoard();
  const allBoxes = [...GP_DEFAULT_BOXES, ...(board.customBoxes || [])];
  const populated = allBoxes.filter((b) => (board.assignments[b.id] || []).length > 0);
  if (!populated.length) {
    showToast("No drafted plays in the Game Plan.", { type: "warning" });
    return;
  }
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opp = gw && gw.opponentName ? gw.opponentName : "";
  const preSnapshot = typeof safeDeepClone === "function" ? safeDeepClone(script) : JSON.parse(JSON.stringify(script));
  const existingSigs = new Set();
  if (typeof _gpPlaySignature === "function") {
    script.filter((s) => !s.isSeparator).forEach((s) => existingSigs.add(_gpAssignmentIdentity({
      ...s,
      personnelVariantId: s.scriptPersonnelVariantId || s.personnelVariantId || "base",
    })));
  }
  let pushed = 0, skipped = 0;
  populated.forEach((b) => {
    const list = board.assignments[b.id] || [];
    if (!list.length) return;
    script.push({ isSeparator: true, label: opp ? `${b.label} — vs ${opp}` : b.label, id: Date.now() + Math.random() });
    list.forEach((p) => {
      const sig = typeof _gpPlaySignature === "function" ? _gpAssignmentIdentity(p) : null;
      if (sig && existingSigs.has(sig)) { skipped++; return; }
      if (sig) existingSigs.add(sig);
      script.push(
        typeof createScriptPlayFromGamePlan === "function"
          ? createScriptPlayFromGamePlan(_gpExternalPlayCopy(p), { board, box: b })
          : (typeof copyPlayWithSourceIdentity === "function"
            ? copyPlayWithSourceIdentity(_gpExternalPlayCopy(p), { _gpSource: true, id: Date.now() + Math.random() })
            : {
              ..._gpExternalPlayCopy(p),
              playbookId: p.id || null,
              mediaId: typeof getPlayMediaId === "function"
                ? getPlayMediaId(p)
                : String(p?.mediaId || "").trim(),
              _gpSource: true,
              id: Date.now() + Math.random(),
            }),
      );
      pushed++;
    });
  });
  if (typeof markScriptDirty === "function") markScriptDirty();
  if (typeof scheduleScriptAutosave === "function") scheduleScriptAutosave();
  if (typeof renderScript === "function") renderScript();
  if (pushed > 0 && typeof confirmScriptHandoffPersistence === "function") {
    await confirmScriptHandoffPersistence(
      `Created ${pushed} Script play${pushed !== 1 ? "s" : ""} from the Game Plan.`,
    );
  }
  showUndoToast(`Script created: ${pushed} play${pushed !== 1 ? "s" : ""} in ${populated.length} periods${skipped > 0 ? ` · ${skipped} skipped` : ""}`, () => {
    script.splice(0, script.length, ...preSnapshot);
    if (typeof markScriptDirty === "function") markScriptDirty();
    if (typeof renderScript === "function") renderScript();
    showToast("Create from Game Plan undone", { type: "info", duration: 2000 });
  }, 8000);
  if (typeof showTab === "function") showTab("script");
}

/* -------------------------------------------------------------------------
   Plan Comparison (snapshot diff)
   ------------------------------------------------------------------------- */

async function openGamePlanCompare() {
  const snaps = _gpSnapshotsForOpponent();
  const board = _gpEnsureBoard();
  const totalDrafted = _gpAllAssignedSigs(board).size;
  // Build pickable list: current + saved snapshots
  const items = [];
  if (totalDrafted > 0) items.push({ value: "__current__", label: `🟢 Current board (${totalDrafted} plays)` });
  snaps.forEach((s) => {
    items.push({ value: s.id, label: `💾 ${s.name} — ${new Date(s.savedAt).toLocaleDateString()}` });
  });
  if (items.length < 2) {
    showToast("Save at least one snapshot to compare. (Use 💾 Save Plan first.)", { type: "warning" });
    return;
  }
  const a = await showListPicker("Pick the FIRST plan:", items, { title: "🔄 Compare Plans (1/2)", icon: "🔄" });
  if (!a) return;
  const b = await showListPicker("Pick the SECOND plan:", items.filter((x) => x.value !== a),
    { title: "🔄 Compare Plans (2/2)", icon: "🔄" });
  if (!b) return;
  _gpRenderCompareModal(a, b);
}

function _gpResolvePlanSource(id) {
  if (id === "__current__") {
    const board = _gpEnsureBoard();
    return { name: "Current board", board };
  }
  const snap = _gpSnapshotsForOpponent().find((s) => s.id === id);
  if (!snap) return null;
  return { name: snap.name, board: snap.board };
}

function _gpAssignmentsByBox(board) {
  // Return Map<boxId, Set<base play + personnel version>>
  const map = new Map();
  Object.entries(board.assignments || {}).forEach(([boxId, list]) => {
    map.set(boxId, new Set((list || []).map(_gpAssignmentIdentity)));
  });
  return map;
}

function _gpRenderCompareModal(idA, idB) {
  const a = _gpResolvePlanSource(idA);
  const b = _gpResolvePlanSource(idB);
  if (!a || !b) {
    showToast("Couldn't load one of those plans.", { type: "error" });
    return;
  }
  const mapA = _gpAssignmentsByBox(a.board);
  const mapB = _gpAssignmentsByBox(b.board);
  const allBoxIds = new Set([...mapA.keys(), ...mapB.keys()]);
  const labelFor = (id) => {
    if (id === GP_HOLDING_ID) return "📥 Holding";
    const def = GP_DEFAULT_BOXES.find((x) => x.id === id);
    if (def) return def.label;
    const cb = (a.board.customBoxes || []).concat(b.board.customBoxes || []).find((x) => x.id === id);
    return cb ? cb.label : id;
  };

  let totalAdded = 0;
  let totalRemoved = 0;
  let totalShared = 0;
  const rows = [];
  allBoxIds.forEach((boxId) => {
    const sa = mapA.get(boxId) || new Set();
    const sb = mapB.get(boxId) || new Set();
    const added = [...sb].filter((s) => !sa.has(s));
    const removed = [...sa].filter((s) => !sb.has(s));
    const shared = [...sa].filter((s) => sb.has(s));
    if (added.length === 0 && removed.length === 0 && shared.length === 0) return;
    totalAdded += added.length;
    totalRemoved += removed.length;
    totalShared += shared.length;
    rows.push({ boxId, added, removed, shared });
  });

  rows.sort((x, y) => (y.added.length + y.removed.length) - (x.added.length + x.removed.length));

  const sigToShort = (sig) => {
    const p = _gpFindPlayBySig(sig);
    if (!p) return escapeHtml(sig);
    return typeof getFullCall === "function"
      ? getFullCall(p, { showLineCall: false, showEmoji: true })
      : escapeHtml(p.play || sig);
  };

  const rowsHtml = rows.map((r) => {
    const addedHtml = r.added.length === 0 ? `<li class="gp-cmp-empty">—</li>`
      : r.added.map((s) => `<li class="gp-cmp-added">+ ${sigToShort(s)}</li>`).join("");
    const removedHtml = r.removed.length === 0 ? `<li class="gp-cmp-empty">—</li>`
      : r.removed.map((s) => `<li class="gp-cmp-removed">− ${sigToShort(s)}</li>`).join("");
    return `
      <div class="gp-cmp-row">
        <div class="gp-cmp-row-head">
          <span class="gp-cmp-row-label">${escapeHtml(labelFor(r.boxId))}</span>
          <span class="gp-cmp-row-stats">
            <span class="gp-cmp-shared">${r.shared.length} shared</span>
            <span class="gp-cmp-added-count">+${r.added.length}</span>
            <span class="gp-cmp-removed-count">−${r.removed.length}</span>
          </span>
        </div>
        <div class="gp-cmp-row-cols">
          <ul class="gp-cmp-list gp-cmp-list-added"><li class="gp-cmp-col-head">Added in ${escapeHtml(b.name)}</li>${addedHtml}</ul>
          <ul class="gp-cmp-list gp-cmp-list-removed"><li class="gp-cmp-col-head">Removed from ${escapeHtml(a.name)}</li>${removedHtml}</ul>
        </div>
      </div>`;
  }).join("");

  const html = `
    <div class="gp-cmp">
      <div class="gp-cmp-summary">
        <div><strong>${escapeHtml(a.name)}</strong> → <strong>${escapeHtml(b.name)}</strong></div>
        <div class="gp-cmp-summary-stats">
          <span class="gp-cmp-shared">${totalShared} shared</span>
          <span class="gp-cmp-added-count">+${totalAdded} added</span>
          <span class="gp-cmp-removed-count">−${totalRemoved} removed</span>
        </div>
      </div>
      <div class="gp-cmp-rows">${rowsHtml || `<p class="gp-cmp-empty">Both plans are identical.</p>`}</div>
    </div>`.replace(/\n\s+/g, " ");
  showModal(html, { title: "🔄 Plan Comparison", icon: "🔄" });
}

/* -------------------------------------------------------------------------
   Load saved game plan snapshot → Playbook tag filter
   Lets coaches pick a named saved plan and apply it as game plan tags so
   the Playbook "Game Plan Only" filter shows exactly those plays.
   ------------------------------------------------------------------------- */

async function loadGamePlanSnapshotToPlaybook() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : {};
  const opponentKey = (gw && gw.opponentName) ? gw.opponentName : "__unassigned__";

  if (!gw.opponentName) {
    const ok = await showConfirm(
      "No active opponent is set. Set one in the Dashboard (Game Week) to link this plan to an opponent.\n\nContinue loading anyway?",
      { title: "No Opponent Set", icon: "⚠️" }
    );
    if (!ok) return;
  }

  const all = typeof _gpLoadAllSnapshots === "function" ? _gpLoadAllSnapshots() : {};
  const snaps = Array.isArray(all[opponentKey]) ? all[opponentKey] : [];

  if (snaps.length === 0) {
    showToast("No saved plans for this opponent. Save one from the Game Plan tab first.", { duration: 4000, type: "info" });
    return;
  }

  const items = snaps.slice().reverse().map((s) => {
    const when = new Date(s.savedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const total = Object.values(s.board?.assignments || {}).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
    return { value: s.id, label: `${s.name} \u2022 ${total} plays \u2022 ${when}` };
  });

  const snapId = await showListPicker(
    "Pick a saved plan to load into the Playbook filter:",
    items,
    { title: "📂 Load Plan into Playbook", icon: "📂" }
  );
  if (!snapId) return;

  const snap = snaps.find((s) => s.id === snapId);
  if (!snap) return;

  const oppLabel = escapeHtml(opponentKey === "__unassigned__" ? "this session" : opponentKey);
  const action = await showChoice(
    `Load \u201c${escapeHtml(snap.name)}\u201d into the Playbook Game Plan filter?`,
    {
      title: "Load Plan",
      icon: "📂",
      option1: `Replace \u2014 clear existing ${oppLabel} tags and use this plan`,
      option2: `Append \u2014 add this plan\u2019s plays to existing tags`,
    }
  );
  if (!action) return;

  // Collect all play signatures from every box in the snapshot
  const assignments = snap.board?.assignments || {};
  const snapSigs = new Set();
  Object.values(assignments).forEach((playList) => {
    if (!Array.isArray(playList)) return;
    playList.forEach((play) => {
      if (play) snapSigs.add(playSignature(play));
    });
  });

  if (snapSigs.size === 0) {
    showToast("That plan has no plays assigned to boxes yet.", { type: "info" });
    return;
  }

  const tags = getGamePlanTags();
  if (action === "option1") {
    tags[opponentKey] = [...snapSigs];
  } else {
    const existing = new Set(Array.isArray(tags[opponentKey]) ? tags[opponentKey] : []);
    snapSigs.forEach((sig) => existing.add(sig));
    tags[opponentKey] = [...existing];
  }
  storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, tags);

  // Enable the game plan filter so the user sees the result immediately
  const gpFilter = document.getElementById("pbGamePlanFilter");
  if (gpFilter && !gpFilter.checked) gpFilter.checked = true;
  if (typeof filterPlays === "function") filterPlays();
  if (typeof savePlaybookState === "function") savePlaybookState();

  const verb = action === "option1" ? "Loaded" : "Appended";
  showToast(`${verb} ${snapSigs.size} plays from \u201c${snap.name}\u201d`, { type: "success", duration: 3000 });
}

/* -------------------------------------------------------------------------
   Send active wristband card → game plan boxes
   Reverse direction of sendGamePlanToWristbandCard() in gameplan-actions.js.
   Reads all non-null plays from the current wristband card and lets the
   user auto-route by play type or choose a specific game plan box.
   ------------------------------------------------------------------------- */

async function sendWristbandToGamePlan() {
  if (typeof wristbandCards === "undefined" || !Array.isArray(wristbandCards) || wristbandCards.length === 0) {
    showToast("No wristband card loaded.", { type: "warning" });
    return;
  }
  const cardIdx = typeof currentCardIndex !== "undefined" ? currentCardIndex : 0;
  const card = wristbandCards[cardIdx];
  if (!card) {
    showToast("No active wristband card.", { type: "warning" });
    return;
  }
  const wbPlays = (card.data || []).filter(Boolean);
  if (wbPlays.length === 0) {
    showToast("No plays on this wristband card.", { type: "warning" });
    return;
  }
  const board = _gpEnsureBoard();
  const eligiblePlays = wbPlays.filter(
    (play) => _gpPlayAllowedOnBoard(play, board),
  );
  const restricted = wbPlays.length - eligiblePlays.length;
  if (eligiblePlays.length === 0) {
    showToast("This game plan template accepts passing play types only.", {
      type: "warning",
    });
    return;
  }

  const routeChoice = await showChoice(
    `<p>Send <strong>${eligiblePlays.length}</strong> play${eligiblePlays.length === 1 ? "" : "s"} from <strong>${escapeHtml(card.name || "Card")}</strong> to the game plan?</p>${restricted ? `<p>${restricted} non-passing play${restricted === 1 ? "" : "s"} will be skipped.</p>` : ""}`,
    {
      title: "📋 Send to Game Plan",
      icon: "📋",
      option1: "Auto-route by play type",
      option2: "Pick a box",
    }
  );
  if (!routeChoice) return;

  let added = 0;
  let skipped = restricted;

  if (routeChoice === "option1") {
    const typeMap = {};
    eligiblePlays.forEach((p) => {
      const boxId = _gpAutoDestinationForPlay(p, board);
      if (!typeMap[boxId]) typeMap[boxId] = [];
      typeMap[boxId].push(p);
    });

    _gpUpdateBoard((board) => {
      Object.entries(typeMap).forEach(([boxId, plays]) => {
        if (!Array.isArray(board.assignments[boxId])) board.assignments[boxId] = [];
        const existing = new Set(board.assignments[boxId].map((p) => _gpAssignmentIdentity(p)));
        plays.forEach((p) => {
          const sig = _gpAssignmentIdentity(p);
          if (
            existing.has(sig) ||
            !_gpPlayAllowedOnBoard(p, board)
          ) {
            skipped++;
            return;
          }
          board.assignments[boxId].push({ ...p });
          existing.add(sig);
          added++;
        });
      });
    });
  } else {
    // Pick a specific box
    const items = _gpGetBoardBoxes(board, { includeHolding: true }).map((b) => ({
      value: b.id,
      label: b.label,
    }));
    const choice = await showListPicker("Choose a game plan box:", items, {
      title: "📋 Send to Box",
      icon: "📋",
    });
    if (!choice) return;

    _gpUpdateBoard((board) => {
      if (!Array.isArray(board.assignments[choice])) board.assignments[choice] = [];
      const existing = new Set(board.assignments[choice].map((p) => _gpAssignmentIdentity(p)));
      eligiblePlays.forEach((p) => {
        const sig = _gpAssignmentIdentity(p);
        if (
          existing.has(sig) ||
          !_gpPlayAllowedOnBoard(p, board)
        ) {
          skipped++;
          return;
        }
        board.assignments[choice].push({ ...p });
        existing.add(sig);
        added++;
      });
    });
  }

  if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
  else if (typeof renderGamePlan === "function") renderGamePlan();

  const msg = added > 0
    ? `Sent ${added} play${added === 1 ? "" : "s"} to the Game Plan${skipped ? ` (${skipped} skipped)` : ""}.`
    : `No plays added \u2014 ${skipped} skipped.`;
  showToast(msg, {
    duration: 4000, type: added > 0 ? "success" : "warning",
    ...(added > 0 ? { actionLabel: "→ Game Plan", action: () => showTab("gameplan") } : {}),
  });
  if (added > 0 && typeof showTab === "function") showTab("gameplan");
}
