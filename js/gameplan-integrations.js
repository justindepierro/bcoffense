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

function _gpBoxTransferPlays(board, boxId) {
  return _gpSortedBoxList((board.assignments[boxId] || []).filter(Boolean), board.sort?.[boxId]);
}

function _gpCallSheetTransferEntries(board, boxId) {
  return _gpBoxTransferPlays(board, boxId).map((play) => ({
    play,
    sourceBoxId: boxId,
    wristbandNumber: board.loadedWristband ? _gpWristbandNumberFor(play, board) : play.wristbandNumber,
  }));
}

// Match the linked snapshot shape used when the sheet opens. This prevents
// board-only fields and synthesized empty preferences creating a second Undo.
function _csDraftedCall(play) {
  const current = resolveWorkflowPlay(play);
  if (!current) return play;
  return play.personnelVariantId
    ? { ...current, personnelVariantId: play.personnelVariantId }
    : current;
}

// Dashboard and suggestions read a single saved board without initializing it.
// Keep distinct personnel versions, and retain each box for explicit destinations.
function _csDraftedSource(opponent = _gpActiveOpponentKey()) {
  const board = _gpLoadBoards()[opponent || "__unassigned__"];
  const entries = [];
  const unique = new Map();
  if (board) {
    for (const { id } of _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true })) {
      for (const play of board.assignments?.[id] || []) {
        if (!play || play._blank || play._divider) continue;
        entries.push({ play, sourceBoxId: id, sourceBoard: board });
        const key = callSheetVariantKey(play) || _gpAssignmentIdentity(play);
        if (!unique.has(key)) unique.set(key, _csDraftedCall(play));
      }
    }
  }
  return { entries, calls: [...unique.values()], holding: board?.assignments?.[GP_HOLDING_ID]?.length || 0 };
}

function _gpRenderHandoffReview(groups) {
  return `<ul class="gp-handoff-review">${groups.map(({ label, plays }) =>
    `<li><strong>${escapeHtml(label)}</strong><ul>${plays.map((play) => `<li>${escapeHtml(play.play || play.oneWord || "Unnamed play")}</li>`).join("")}</ul></li>`).join("")}</ul>`;
}

// Resolve the editor fields used for a new placement without editing either
// the saved source or the coach's existing Call Sheet rows.
function _csRoutingPlay(play) {
  const current = resolveWorkflowPlay(play);
  if (!current || current === play) return play;
  return { ...withCurrentPlayPreferences(play), type: current.type || "" };
}

// A box only contributes a destination when the coach configured one.
// Its name and ID are never evidence of play type or situation.
function _gpComputeCallSheetTargets(play, sourceBoxId, sourceBoard, explicitTargets) {
  if (!isCallSheetPlayAllowed(play)) return new Set();
  const targets = new Set(findMatchingCategories(play));
  if (sourceBoxId) {
    const board = sourceBoard || _gpEnsureBoard();
    const id = _gpGetBoxMeta(board, sourceBoxId).callSheetCategoryId;
    if (id && !getHiddenCallSheetCategoryIds().has(id) && CALLSHEET_CATEGORIES.some((cat) => cat.id === id)) {
      targets.add(id);
      explicitTargets?.add(id);
    }
  }
  return targets;
}

/**
 * Push a single play entry into a call sheet category, deduped, and
 * routed to left/right by preferredHash (alternating when unspecified).
 * An unlinked sheet can keep the number supplied by a wristband handoff.
 * Returns true if pushed, false if it was a duplicate.
 */
function _gpPushPlayIntoCategory(play, categoryId, fallbackWristbandNumber = null, method = "Index Card") {
  const externalPlay = _gpExternalPlayCopy(play);
  if (!callSheet[categoryId]) callSheet[categoryId] = { left: [], right: [] };
  const bucket = callSheet[categoryId];
  const matches = (row) => row && !row._blank && !row._divider && gamePlanTransferCallsMatch(row, externalPlay);
  if (bucket.left?.some(matches) || bucket.right?.some(matches)) return false;
  const wb = (
    typeof getWristbandNumberForPlay === "function"
      ? getWristbandNumberForPlay(externalPlay)
      : null
  ) ?? fallbackWristbandNumber;
  _gpAppendCallSheetPlay(externalPlay, categoryId, wb, null, method);
  return true;
}

function _gpAppendCallSheetPlay(play, categoryId, wristbandNumber, placementHash, method) {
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
  _csRecordPlacement(entry, categoryId, method);
  const hash = String(placementHash || externalPlay.preferredHash || "").toLowerCase().trim();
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

function planCallSheetPlayTransfer(entries, { fallbackCategoryId = "", numberSource, autoPopulate = false, method = "Playbook" } = {}) {
  const visibleCategories = getCallSheetTransferCategories();
  const visibleIds = new Set(visibleCategories.map((category) => category.id));
  const eligible = [];
  const excluded = [];
  for (const entry of entries) {
    const play = _csRoutingPlay(entry.play);
    if (isCallSheetPlayAllowed(play)) {
      eligible.push({ ...entry, play });
    } else {
      excluded.push(entry);
    }
  }
  const playerTargets = buildPlayerCategoryAutoFillTargets(eligible, { existingSheet: autoPopulate ? callSheet : null });
  const plays = [];
  // Index identified calls for full-Playbook previews. Only unlinked copies
  // need the legacy comparison against names and adjusted call fields.
  const identified = new Map();
  const legacy = [];
  let activeBoard;
  const linkedWristband = callSheetSettings.loadedWristbandId || callSheetSettings.loadedWristbandName;
  eligible.forEach(({ play, sourceBoxId, sourceBoard, wristbandNumber, wristbandCategory, placementHash }, index) => {
    const id = getStablePlaySourceId(play);
    const key = id && JSON.stringify([id, play.seasonMediaIsolated === true, _gpAssignmentVariantId(play)]);
    let item = identified.get(key) || (key ? legacy : plays).find((candidate) =>
      gamePlanTransferCallsMatch(candidate.play, play));
    if (!item) {
      const linkedNumber = getWristbandNumberForPlay(
        { ...play, wristbandNumber: wristbandNumber ?? play.wristbandNumber },
        callSheetSettings.loadedWristbandPlays || [],
      );
      const sourceNumber = numberSource === "saved" ||
        ((numberSource === "live" || numberSource === "board") && !linkedWristband);
      item = { play, placementHash, wristbandNumber: (sourceNumber ? wristbandNumber : linkedNumber) ?? null, targets: new Set(), explicitTargets: new Set() };
      plays.push(item);
      if (key) identified.set(key, item);
      else legacy.push(item);
    }
    if (wristbandCategory) {
      item.wristbandCategory = wristbandCategory;
      if (visibleIds.has(wristbandCategory)) item.targets.add(wristbandCategory);
      return;
    }
    if (sourceBoxId && !sourceBoard) activeBoard ||= _gpEnsureBoard();
    const targets = _gpComputeCallSheetTargets(play, sourceBoxId, sourceBoard || activeBoard, item.explicitTargets);
    [...targets, ...(playerTargets[index] || [])].forEach((id) => {
      if (visibleIds.has(id)) item.targets.add(id);
    });
  });

  const unmatched = plays.filter(({ targets }) => targets.size === 0);
  const usesFallback = visibleIds.has(fallbackCategoryId);
  if (usesFallback) unmatched.forEach(({ targets }) => targets.add(fallbackCategoryId));

  const added = new Set();
  let addedEntries = 0;
  let deferred = 0;
  const categories = visibleCategories.flatMap((category) => {
    let routed = plays.filter(({ targets }) => targets.has(category.id));
    if (!routed.length) return [];
    const bucket = callSheet[category.id];
    const existing = [...(bucket?.left || []), ...(bucket?.right || [])]
      .filter((play) => play && !play._blank && !play._divider);
    let additions = routed.filter((item) => !existing.some((play) => gamePlanTransferCallsMatch(item.play, play)));
    if (autoPopulate && typeof isVisionMode === "function" && isVisionMode() && typeof getPlayPicture === "function") {
      const limit = (typeof VISION_2026 !== "undefined" && VISION_2026.bucketTargets?.targetMax) || 10;
      const order = { wideZone: 0, pullers: 1, downhill: 2, antiFront: 3 };
      const rank = (item) => order[getPlayPicture(item.play)] ?? 99;
      const room = Math.max(0, limit - existing.length);
      const skipped = new Set(additions.sort((a, b) => rank(a) - rank(b)).slice(room));
      deferred += skipped.size;
      additions = additions.slice(0, room);
      if (skipped.size) {
        for (const item of skipped) item.targets.delete(category.id);
        routed = routed.filter((item) => !skipped.has(item));
        if (!routed.length) return [];
      }
    }
    additions.forEach((item) => added.add(item));
    addedEntries += additions.length;
    return [{ id: category.id, name: getCategoryDisplayName(category), routed, additions }];
  });

  // A call already on the sheet can gain its number without adding another
  // row or discarding its formatting. This also covers manual categories.
  const numberUpdates = [];
  if (numberSource) {
    Object.entries(callSheet).forEach(([categoryId, bucket]) => {
      if (!visibleIds.has(categoryId)) return;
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
    entries, categories, numberUpdates, unmatched, usesFallback, excluded, deferred,
    method: autoPopulate ? "Auto-Populate" : numberSource === "board" ? "Game Plan" :
      ["live", "saved"].includes(numberSource) ? "Wristband" : method,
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
  const playLabel = (entry) => {
    const play = getCallSheetEffectivePlay(entry);
    return [play.personnel, play.formation, play.play || play.oneWord].filter(Boolean).join(" · ") || "Unnamed play";
  };
  const breakdown = plan.categories.map(({ id, name, routed, additions }) => {
    const pending = new Set(additions);
    const rows = routed.map((item) => {
      const { play, wristbandNumber, explicitTargets } = item;
      const number = wristbandNumber == null ? "" : `#${escapeHtml(wristbandNumber)} `;
      const reason = explicitTargets.has(id) ? " · Game Plan target" : "";
      return `<li>${number}${escapeHtml(playLabel(play))} · ${pending.has(item) ? "New" : "Already placed"}${reason}</li>`;
    });
    return `<li><strong>${escapeHtml(name)}</strong> · ${additions.length} new, ${routed.length - additions.length} already placed<ul>${rows.join("")}</ul></li>`;
  });
  const explicit = plan.categories.filter(({ id, routed }) => routed.some((item) => item.explicitTargets.has(id)));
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
      ${plan.unmatched.length ? ` · ${plan.unmatched.length} ${plan.usesFallback ? "routed by fallback" : "without a category"}` : ""}</p>
    ${plan.deferred ? `<p>Vision limits leave ${plan.deferred} additional entries off this sheet.</p>` : ""}
    ${explicit.length ? `<p>Coach-selected Game Plan targets include ${explicit.map(({ name }) => escapeHtml(name)).join(", ")}.</p>` : ""}
    ${breakdown.length ? `<details><summary>Play and category details</summary><ul>${breakdown.join("")}</ul></details>` : ""}`.replace(/\n/g, " ");
}

async function reviewCallSheetPlayTransfer(sources, {
  title, allowReplace = true, numberSource, numberSourceName,
} = {}) {
  const categories = getCallSheetTransferCategories();
  const form = document.createElement("form");
  form.className = "cs-transfer-form";
  form.innerHTML = `
    ${sources.length > 1 ? `<label>Cards<select name="source">${sources.map(({ label }, index) =>
      `<option value="${index}">${escapeHtml(label)}</option>`).join("")}</select></label>` : ""}
    <label data-transfer-fallback>Category for unmatched plays<select name="fallback">
      ${categories.map((category) =>
        `<option value="${escapeAttr(category.id)}">${escapeHtml(getCategoryDisplayName(category))}</option>`).join("")}
      <option value="" selected>Leave unmatched plays on source</option>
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
  const linkedDescription = linkedName ? `Numbers follow the Call Sheet’s linked wristband, ${escapeHtml(linkedName)}.` : "";
  let description = "";
  if (numberSource === "live") description = linkedDescription || "Numbers come from the selected Wristband cards.";
  else if (numberSource === "saved") description = "Numbers come from the selected saved Wristband.";
  else if (numberSource === "board") {
    description = linkedDescription || (numberSourceName ? `Numbers come from ${escapeHtml(numberSourceName)}.` : "");
  }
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
    (replace ? routed : additions).forEach((item) => {
      const { play, wristbandNumber, placementHash } = item;
      const reason = item.explicitTargets.has(id) ? " · Game Plan target" :
        plan.usesFallback && plan.unmatched.includes(item) ? " · Selected fallback" :
          item.wristbandCategory === id ? " · Linked wristband" : "";
      _gpAppendCallSheetPlay(play, id, wristbandNumber, placementHash, plan.method + reason);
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

function finishCallSheetPlayTransfer(plan, replace, undoMessage, toastOptions = 8000) {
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
      toastOptions,
    );
  }
  return saved && !hasUnsavedCallSheetWrites();
}

async function pushGamePlanToCallSheet() {
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const entries = boxes.flatMap(({ id }) => _gpCallSheetTransferEntries(board, id));
  if (!entries.length) {
    showToast("No drafted plays to send.", { type: "warning" });
    return;
  }
  const snapshot = _csPrepareTransfer();
  if (!snapshot) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const transfer = await reviewCallSheetPlayTransfer([{ entries }], {
    title: "Send Game Plan to Call Sheet", numberSource: "board", numberSourceName: board.loadedWristband?.name,
  });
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

async function sendGamePlanToIndexCallSheet() {
  if (typeof createSmartCallSheetIndexCard !== "function") {
    showToast("Index Card builder is unavailable", { type: "warning" });
    return;
  }
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const entries = boxes.flatMap(({ id }) => _gpBoxTransferPlays(board, id).map((play) => ({ play, sourceBoxId: id })));
  if (!entries.length) {
    showToast("Add drafted Game Plan calls before building an Index Card.", { type: "warning" });
    return;
  }
  const snapshot = _csPrepareTransfer();
  if (!snapshot) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const opponent = typeof getGameWeek === "function" ? getGameWeek()?.opponentName : "";
  const name = `${opponent || "Game Day"} Call Card`;
  const plan = _csSmartIndexPlan(entries);
  const repeated = entries.length - plan.playCount - plan.skipped.length;
  if (!plan.playCount) {
    showToast("No drafted calls match a visible Call Sheet category.", { type: "warning" });
    return;
  }
  const confirmed = await showConfirm(
    `<p>Build <strong>${escapeHtml(name)}</strong> in Call Sheet → Index Cards with ${plan.playCount} drafted call${plan.playCount === 1 ? "" : "s"}${repeated ? ` · ${repeated} repeated` : ""}.</p>${_csIndexPlanPreview(plan)}`,
    { title: "Build Index Card", iconName: "cards", confirmText: "Build Card" },
  );
  if (!confirmed) return;
  if (!_csTransferIsCurrent(snapshot) || boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    _csTransferChanged();
    return;
  }
  createSmartCallSheetIndexCard(entries, { name });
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
        _gpRecordPlacement(b, boxId, play, "Automatic · Opponent tags · " + _gpRouteReason(b, boxId, play));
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
  const board = _gpEnsureBoard();
  const entries = _gpCallSheetTransferEntries(board, boxId);
  if (!entries.length) {
    showToast("This box has no plays.", { type: "warning" });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const box = _gpGetBoardBoxes(board, { includeHidden: true }).find(({ id }) => id === boxId);
  const transfer = await reviewCallSheetPlayTransfer([{ label: box?.label || boxId, entries }], {
    title: "Push Box to Call Sheet",
    numberSource: "board",
    numberSourceName: board.loadedWristband?.name,
  });
  if (!transfer) return;
  if (!_csTransferIsCurrent(sheetTransfer) ||
      boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    _csTransferChanged();
    return;
  }
  finishCallSheetPlayTransfer(transfer.plan, transfer.replace, "Call Sheet transfer undone", {
    duration: 8000,
    actionLabel: "→ Call Sheet",
    action: () => showTab("callsheet"),
  });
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

function _gpGetWristbandTransferSources(board, { includeEmptyBoxes = false } = {}) {
  const boxes = _gpGetBoardBoxes(board, { includeHidden: true }).map(({ id, label }) => ({
    id,
    label,
    plays: _gpBoxTransferPlays(board, id),
  }));
  const groups = [
    { value: "all", label: "All drafted plays", plays: boxes.filter(({ id }) => id !== GP_HOLDING_ID).flatMap(({ plays }) => plays) },
    { value: "marked", label: "Marked for Wristband", plays: boxes.flatMap(({ plays }) => plays.filter((play) => _gpHasFlag(play, "wb"))) },
    ...boxes.filter(({ plays }) => includeEmptyBoxes || plays.length).map(({ id, label, plays }) => ({ value: `box:${id}`, label, plays })),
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
  const group = _gpGetWristbandTransferSources(board, { includeEmptyBoxes: true }).find(({ value }) => value === (link?.scope || "all"));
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
    const source = { type: "gameplan", opponent, scope: getSource().value, groupId: createPlayId("wb-source"), ts: Date.now() };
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

// Create Script periods from the drafted boxes in their board order.
async function createScriptFromGamePlan() {
  if (typeof script === "undefined" || !Array.isArray(script)) {
    showToast("Script tab isn't ready yet.", { type: "error" });
    return;
  }
  if (_storageArtifactHeldForReview("script", true)) return;
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opp = gw && gw.opponentName ? gw.opponentName : "";
  const existing = script.filter((row) => row && !row.isSeparator).map((row) => ({
    ...row,
    personnelVariantId: row.scriptPersonnelVariantId || row.personnelVariantId || "base",
  }));
  let pushed = 0;
  let skipped = 0;
  const periods = boxes.flatMap((box) => {
    const plays = _gpBoxTransferPlays(board, box.id).filter((p) => {
      if (existing.some((call) => gamePlanTransferCallsMatch(call, p))) {
        skipped++;
        return false;
      }
      existing.push(p);
      pushed++;
      return true;
    });
    return plays.length ? [{ box, plays, label: opp ? `${box.label} — vs ${opp}` : box.label }] : [];
  });
  if (!periods.length) {
    showToast(skipped ? "All drafted calls are already in this Script." : "No drafted plays in the Game Plan.", { type: "info" });
    return;
  }
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const scriptState = JSON.stringify(script);
  const revision = scriptEditorRevision;
  const destination = activeScriptSaveTitle || document.getElementById("scriptName")?.value.trim() || "the open Script";
  const confirmed = await showConfirm(
    `<p>Append ${pushed} play${pushed === 1 ? "" : "s"} in ${periods.length} new period${periods.length === 1 ? "" : "s"} to <strong>${escapeHtml(destination)}</strong>${skipped ? ` · ${skipped} duplicate${skipped === 1 ? "" : "s"} skipped` : ""}.</p>${_gpRenderHandoffReview(periods)}`,
    { title: "Create Script from Game Plan", iconName: "clipboard-list", confirmText: "Create Periods" },
  );
  if (!confirmed || _storageArtifactHeldForReview("script", true)) return;
  if (revision !== scriptEditorRevision || scriptState !== JSON.stringify(script) ||
      boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    showToast("The Game Plan or Script changed. Review the transfer again.", { type: "warning" });
    return;
  }

  const previous = safeDeepClone(script);
  saveScriptState();
  periods.forEach(({ box, label, plays }) => {
    script.push({ isSeparator: true, label, id: Date.now() + Math.random() });
    plays.forEach((p) => {
      script.push(
        typeof createScriptPlayFromGamePlan === "function"
          ? createScriptPlayFromGamePlan(_gpExternalPlayCopy(p), { board, box })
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
    });
  });
  renderScript();
  const transferredScript = JSON.stringify(script);
  const authGeneration = blockedArtifactReviewAuthGeneration;
  const saved = await confirmScriptHandoffPersistence(`Created ${pushed} Script play${pushed === 1 ? "" : "s"} from the Game Plan.`);
  if (authGeneration !== blockedArtifactReviewAuthGeneration || transferredScript !== JSON.stringify(script)) return;
  const savedId = activeScriptSaveId;
  if (saved) showUndoToast(`Script created: ${pushed} play${pushed === 1 ? "" : "s"} in ${periods.length} period${periods.length === 1 ? "" : "s"}${skipped ? ` · ${skipped} skipped` : ""}`, () => {
    if (authGeneration !== blockedArtifactReviewAuthGeneration || savedId !== activeScriptSaveId || transferredScript !== JSON.stringify(script)) {
      showToast("The Script changed. Review your latest edits before undoing the transfer.", { type: "warning" });
      return false;
    }
    saveScriptState();
    script.splice(0, script.length, ...previous);
    renderScript();
  }, 8000);
  showTab("script");
}

/* -------------------------------------------------------------------------
   Plan Comparison (snapshot diff)
   ------------------------------------------------------------------------- */

async function openGamePlanCompare() {
  const snaps = _gpSnapshotsForOpponent();
  const board = _gpEnsureBoard();
  const totalDrafted = _gpAllAssignedSigs(board).size;
  const sources = new Map([["__current__", { name: "Current board", board }]]);
  const items = [{ value: "__current__", label: `🟢 Current board (${totalDrafted} plays)` }];
  for (const snap of snaps) {
    sources.set(snap.id, snap);
    items.push({ value: snap.id, label: `💾 ${snap.name} — ${new Date(snap.savedAt).toLocaleDateString()}` });
  }
  if (items.length < 2) {
    showToast("Save at least one snapshot to compare. (Use 💾 Save Plan first.)", { type: "warning" });
    return;
  }
  const a = await showListPicker("Pick the FIRST plan:", items, { title: "Compare Plans (1/2)", iconName: "arrows-exchange" });
  if (!a) return;
  const b = await showListPicker("Pick the SECOND plan:", items.filter((x) => x.value !== a),
    { title: "Compare Plans (2/2)", iconName: "arrows-exchange" });
  if (!b) return;
  _gpRenderCompareModal(sources.get(a), sources.get(b));
}

function _gpAssignmentsByBox(board) {
  const map = new Map();
  Object.entries(board.assignments || {}).forEach(([boxId, list]) => {
    map.set(boxId, new Map((list || []).map((play) => [_gpAssignmentIdentity(play), play])));
  });
  return map;
}

function _gpRenderCompareModal(a, b) {
  if (!a?.board || !b?.board) {
    showToast("Couldn't load one of those plans.", { type: "error" });
    return;
  }
  const mapA = _gpAssignmentsByBox(a.board);
  const mapB = _gpAssignmentsByBox(b.board);
  const allBoxIds = new Set([...mapA.keys(), ...mapB.keys()]);
  const labelFor = (id) => {
    if (id === GP_HOLDING_ID) return "📥 Holding";
    for (const board of [b.board, a.board]) {
      const label = board.boxLabels?.[id] || board.customBoxes?.find((box) => box.id === id)?.label;
      if (label) return label;
    }
    const def = GP_DEFAULT_BOXES.find((x) => x.id === id);
    return def ? def.label : id;
  };

  let totalAdded = 0;
  let totalRemoved = 0;
  let totalShared = 0;
  const rows = [];
  allBoxIds.forEach((boxId) => {
    const sa = mapA.get(boxId) || new Map();
    const sb = mapB.get(boxId) || new Map();
    if (sa.size === 0 && sb.size === 0) return;
    const added = [...sb].filter(([identity]) => !sa.has(identity)).map(([, play]) => play);
    const removed = [...sa].filter(([identity]) => !sb.has(identity)).map(([, play]) => play);
    const shared = sa.size - removed.length;
    totalAdded += added.length;
    totalRemoved += removed.length;
    totalShared += shared;
    rows.push({ boxId, added, removed, shared });
  });

  rows.sort((x, y) => (y.added.length + y.removed.length) - (x.added.length + x.removed.length));

  const shortCall = (play) => {
    const variantId = _gpAssignmentVariantId(play);
    const savedVariant = getPlayPersonnelVariant(play, variantId);
    const display = _gpBoxDisplayPlay(play, savedVariant ? play : undefined);
    const call = getFullCall(display, { showLineCall: false, showEmoji: true });
    const personnel = (variantId !== "base" || play.gamePlanPersonnelOverride) && display.personnel;
    return personnel ? `${call} (${escapeHtml(personnel)})` : call;
  };

  const rowsHtml = rows.map((r) => {
    const addedHtml = r.added.length === 0 ? `<li class="gp-cmp-empty">—</li>`
      : r.added.map((play) => `<li class="gp-cmp-added">+ ${shortCall(play)}</li>`).join("");
    const removedHtml = r.removed.length === 0 ? `<li class="gp-cmp-empty">—</li>`
      : r.removed.map((play) => `<li class="gp-cmp-removed">− ${shortCall(play)}</li>`).join("");
    return `
      <div class="gp-cmp-row">
        <div class="gp-cmp-row-head">
          <span class="gp-cmp-row-label">${escapeHtml(labelFor(r.boxId))}</span>
          <span class="gp-cmp-row-stats">
            <span class="gp-cmp-shared">${r.shared} shared</span>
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
  showModal(html, { title: "Plan Comparison", iconName: "arrows-exchange" });
}

/* -------------------------------------------------------------------------
   Load saved game plan snapshot → Playbook tag filter
   Lets coaches pick a named saved plan and apply it as game plan tags so
   the Playbook "Game Plan Only" filter shows exactly those plays.
   ------------------------------------------------------------------------- */

async function loadGamePlanSnapshotToPlaybook() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : {};
  const opponentKey = _gpActiveOpponentKey();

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

  const current = _gpSnapshotsForOpponent().find((entry) => entry.id === snapId);
  if (opponentKey !== _gpActiveOpponentKey() || JSON.stringify(current) !== JSON.stringify(snap)) {
    showToast("The opponent or saved plan changed. Open Load Plan again.", { type: "warning" });
    return;
  }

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
  if (!storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, tags)) {
    showToast("Could not load the plan. Try again.", { type: "warning" });
    return;
  }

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
  const wbPlays = buildCallSheetWristbandPlays(getLiveWristbandTransferRecord(), { cardIndex: cardIdx });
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
          _gpRecordPlacement(board, boxId, p, "Transfer · Wristband · " + _gpRouteReason(board, boxId, p));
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
        _gpRecordPlacement(board, choice, p, "Transfer · Wristband · Selected bucket");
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
