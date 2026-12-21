/* =========================================================================
   Practice Script — outbound Game Plan and Wristband integrations
   ========================================================================= */

function _scriptIntegrationPlaySnapshot(scriptPlay) {
  const playbookPlay = resolveWorkflowPlay(scriptPlay);
  const snapshot = {
    ...(playbookPlay || {}),
    ...scriptPlay,
  };
  if (playbookPlay?.id) {
    snapshot.id = playbookPlay.id;
  } else {
    const sourceId = getStablePlaySourceId(scriptPlay);
    if (sourceId) snapshot.playbookId = sourceId;
    delete snapshot.id;
  }
  delete snapshot.oppositeId;
  delete snapshot.sameAsIds;
  delete snapshot.canPlayId;
  delete snapshot.isSeparator;
  delete snapshot._gpFlags;
  return withCurrentPlayPreferences(snapshot);
}

function _getScriptIntegrationSource() {
  const selectedIndices = getScriptRowIndices();
  const sourcePlays = selectedIndices.length
    ? selectedIndices.map((index) => script[index])
    : script.filter((item) => item && !item.isSeparator);
  return {
    plays: sourcePlays.map(_scriptIntegrationPlaySnapshot),
    selected: selectedIndices.length > 0,
  };
}

function _scriptCallSheetHandoffPlay(play) {
  const { scriptPreShift, ...base } = play;
  const call = { ...base, personnelVariantId: getRequestedPersonnelVariantId(play) };
  if (scriptPreShift) call.cellPreShift = scriptPreShift;
  else delete call.cellPreShift;
  return call;
}

function _uniqueScriptIntegrationPlays(sourcePlays, keyForPlay) {
  const seen = new Set();
  const unique = [];
  sourcePlays.forEach((play) => {
    const key = keyForPlay(play);
    if (!key || seen.has(key)) return;
    seen.add(key);
    unique.push(play);
  });
  return unique;
}

async function sendScriptToGamePlan(trigger = document.activeElement) {
  if (
    typeof _gpEnsureBoard !== "function" ||
    typeof _gpUpdateBoard !== "function" ||
    typeof _gpPlanIncomingCalls !== "function"
  ) {
    showToast("Game Plan is not ready yet.", { type: "error" });
    return;
  }
  const source = _getScriptIntegrationSource();
  if (!source.plays.length) {
    showToast("Add plays to the Script first.", { type: "warning" });
    return;
  }

  const scriptRef = script;
  const readScriptState = () => JSON.stringify([
    script, getScriptRowIndices(), source.plays.map((play) => resolveWorkflowPlay(play)),
  ]);
  const scriptState = readScriptState();
  const session = _pbPlaybookWriteSession();
  const opponent = _gpActiveOpponentKey();
  const readBoardState = () => JSON.stringify(_gpLoadBoards()[opponent] || null);
  let boardState = readBoardState();
  const transferIsCurrent = () => session === _pbPlaybookWriteSession() && scriptRef === script &&
    scriptState === readScriptState() && opponent === _gpActiveOpponentKey() &&
    boardState === readBoardState();
  const reportChanged = () => showToast("The Script or Game Plan changed. Review it before sending plays.", { type: "warning" });

  const routeChoice = await showChoice(
    `<p>Send <strong>${source.plays.length}</strong> ${source.selected ? "selected " : ""}Script play${source.plays.length === 1 ? "" : "s"} to the Game Plan?</p>`,
    {
      title: "Send Script to Game Plan",
      icon: "🎯",
      option1: "Auto-route by rules/type",
      option2: "Pick one box",
      returnFocus: trigger,
    },
  );
  if (!routeChoice) return;
  if (!transferIsCurrent()) return reportChanged();

  const board = _gpEnsureBoard();
  boardState = readBoardState();
  let selectedBoxId = null;
  if (routeChoice === "option2") {
    const allBoxItems = _gpGetBoardBoxes(board, { includeHolding: true })
      .map((box) => ({ value: box.id, label: box.label }));
    selectedBoxId = await showListPicker("Choose a Game Plan box:", allBoxItems, {
      title: "Send Script to Box",
      icon: "🎯",
      returnFocus: trigger,
    });
    if (!selectedBoxId) return;
    if (!transferIsCurrent()) return reportChanged();
  }

  const calls = source.plays.map(_scriptCallSheetHandoffPlay);
  const plan = _gpPlanIncomingCalls(board, calls, selectedBoxId);
  const skipped = calls.length - plan.count;
  if (!plan.count) {
    const restricted = calls.every((play) => !_gpPlayAllowedOnBoard(play, board));
    showToast(
      restricted
        ? "This game plan template accepts passing play types only."
        : "Those Script plays are already on the Game Plan.",
      {
        type: restricted ? "warning" : "info",
      },
    );
    return;
  }

  const breakdown = Object.entries(plan.byBox)
    .map(([boxId, boxPlays]) => {
      const label =
        typeof _gpBoxLabel === "function" ? _gpBoxLabel(boxId, board) : boxId;
      return `<li>${escapeHtml(label)}: <strong>${boxPlays.length}</strong></li>`;
    })
    .join("");
  const confirmed = await showConfirm(
    `<p>Send <strong>${plan.count}</strong> play${plan.count === 1 ? "" : "s"} from the Script?</p>
     <ul>${breakdown}</ul>
     ${skipped ? `<p>${skipped} repeated, restricted, or already assigned play${skipped === 1 ? "" : "s"} will be skipped.</p>` : ""}`,
    {
      title: "Send Script to Game Plan",
      icon: "🎯",
      confirmText: "Send",
      returnFocus: trigger,
    },
  );
  if (!confirmed) return;
  if (!transferIsCurrent()) return reportChanged();

  if (!_gpSaveIncomingCalls(plan, "Script")) return;

  if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
  showToast(
    `Sent ${plan.count} Script play${plan.count === 1 ? "" : "s"} to the Game Plan${skipped ? ` (${skipped} skipped)` : ""}.`,
    { type: "success", duration: 4000, actionLabel: "→ Game Plan", action: () => showTab("gameplan") },
  );
  if (typeof showTab === "function") showTab("gameplan");
}

// Compare the numbered call, independent of rep IDs, coaching notes and
// changes to the linked Playbook wording. Keep practice-only tags distinct.
function _scriptIntegrationCallIdentity(play) {
  const source = workflowLocationKey(play) ||
    [play.seasonMediaIsolated === true, workflowCallKey(play)];
  const tags = (value) => getSharedCustomTagEntries(value)
    .map((entry) => formatSharedCustomTagEntryText(entry).trim().toLowerCase());
  return JSON.stringify([
    source, getRequestedPersonnelVariantId(play), preShiftPrefix(play.scriptPreShift),
    tags(play.scriptFormationTags), tags(play.scriptBackTags),
    normalizeScriptPersonnelOverride(play.scriptPersonnelOverride),
  ]);
}

function uniqueScriptWristbandCalls(rows) {
  return _uniqueScriptIntegrationPlays(rows.map(getScriptDisplayPlay), _scriptIntegrationCallIdentity);
}

function _scriptWristbandCardName(baseName, cardNumber, cardCount) {
  const cleanName = String(baseName || "Practice Script").trim() || "Practice Script";
  return cardCount > 1
    ? `${cleanName} ${cardNumber}/${cardCount}`
    : cleanName;
}

async function _confirmScriptWristbandTrim(playCount, capacity, returnFocus) {
  if (playCount <= capacity) return true;
  return showConfirm(
    `The Script has ${playCount} unique plays, but this option has room for ${capacity}. Continue with the first ${capacity}?`,
    {
      title: "Wristband Capacity",
      icon: "🃏",
      confirmText: "Continue",
      cancelText: "Cancel",
      returnFocus,
    },
  );
}

async function sendScriptToWristband(trigger = document.activeElement) {
  if (
    typeof wristbandCards === "undefined" ||
    !Array.isArray(wristbandCards) ||
    typeof mutateWristbandState !== "function"
  ) {
    showToast("Wristband is not ready yet.", { type: "error" });
    return;
  }
  if (_storageArtifactHeldForReview("wristband", true)) return;
  const source = _getScriptIntegrationSource();
  if (!source.plays.length) {
    showToast("Add plays to the Script first.", { type: "warning" });
    return;
  }
  const uniquePlays = uniqueScriptWristbandCalls(source.plays);
  const repeatedCount = source.plays.length - uniquePlays.length;
  const user = getCurrentAuthUser();
  const sourceState = JSON.stringify(source);
  const wristbandState = _gpWristbandTransferFingerprint();
  const preventDuplicates = wbPreventDuplicates;
  const checkTransferContext = () => {
    if (user !== getCurrentAuthUser() || preventDuplicates !== wbPreventDuplicates || sourceState !== JSON.stringify(_getScriptIntegrationSource()) ||
        wristbandState !== _gpWristbandTransferFingerprint()) {
      showToast("The Practice Script or Wristband changed. Review the transfer again.", { type: "warning" });
      return false;
    }
    return !_storageArtifactHeldForReview("wristband", true);
  };
  const mode = await showChoice(
    `<p>Send <strong>${uniquePlays.length}</strong> unique ${source.selected ? "selected " : ""}Script play${uniquePlays.length === 1 ? "" : "s"} to the Wristband?</p>
     ${repeatedCount ? `<p>${repeatedCount} repeated Script call${repeatedCount === 1 ? "" : "s"} will be skipped.</p>` : ""}`,
    {
      title: "Send Script to Wristband",
      icon: "🃏",
      option1: "Build new card(s)",
      option2: "Fill empty cells",
      returnFocus: trigger,
    },
  );
  if (!mode || !checkTransferContext()) return;

  const cellsPerCard = getActiveWristbandCellCount();
  const cellOrder = getWristbandCellIndexesInNumberOrder(cellsPerCard);
  const maxCards = MAX_CARDS;
  const scriptName =
    document.getElementById("scriptName")?.value || "Practice Script";
  let added = 0;
  let alreadyPresent = 0;

  if (mode === "option1") {
    const reusableStarter =
      wristbandCards.length === 1 &&
      !(wristbandCards[0]?.data || []).some(Boolean);
    const starterSlots = reusableStarter
      ? getWristbandEmptyCellIndexes(0)
      : [];
    const capacity = Math.max(0, maxCards - wristbandCards.length) * cellsPerCard + starterSlots.length;
    if (capacity === 0) {
      showToast(
        `Maximum ${maxCards} Wristband cards reached. Use Fill Empty Cells or remove a card first.`,
        { type: "warning", duration: 4000 },
      );
      return;
    }
    const shouldContinue = await _confirmScriptWristbandTrim(
      uniquePlays.length,
      capacity,
      trigger,
    );
    if (!shouldContinue || !checkTransferContext()) return;
    const playsToAdd = uniquePlays.slice(0, capacity);
    const cardCount = (reusableStarter ? 1 : 0) +
      Math.ceil(Math.max(0, playsToAdd.length - starterSlots.length) / cellsPerCard);

    mutateWristbandState(() => {
      let playOffset = 0;
      let lastCardIndex = currentCardIndex;
      for (let cardNumber = 1; cardNumber <= cardCount; cardNumber += 1) {
        const data = createEmptyWristbandCardData();
        const reuseStarter = reusableStarter && cardNumber === 1;
        const slots = reuseStarter ? starterSlots : cellOrder;
        playsToAdd
          .slice(playOffset, playOffset + slots.length)
          .forEach((play, index) => {
            placeWristbandCall(data, reuseStarter ? 0 : wristbandCards.length, slots[index], play);
            added += 1;
          });
        const card = {
          name: _scriptWristbandCardName(scriptName, cardNumber, cardCount),
          data,
        };
        if (reuseStarter) {
          wristbandCards[0] = { ...wristbandCards[0], ...card };
          lastCardIndex = 0;
        } else {
          wristbandCards.push(card);
          lastCardIndex = wristbandCards.length - 1;
        }
        playOffset += slots.length;
      }
      currentCardIndex = lastCardIndex;
    }, { updateCardColorPicker: true });
  } else {
    const existingCards = wristbandCards.length || 1;
    const cardOrder = Array.from(
      { length: existingCards },
      (_, offset) => (currentCardIndex + offset) % existingCards,
    );
    const existing = preventDuplicates
      ? new Set(_gpVisibleWristbandCalls(cardOrder).map(_scriptIntegrationCallIdentity))
      : new Set();
    const missing = uniquePlays.filter((play) => !existing.has(_scriptIntegrationCallIdentity(play)));
    alreadyPresent = uniquePlays.length - missing.length;
    if (!missing.length) {
      showToast("All selected calls are already on the Wristband.", { type: "info" });
      return;
    }
    const emptyCells = wristbandCards.length
      ? cardOrder.reduce(
          (total, cardIndex) => total + getWristbandEmptyCellIndexes(cardIndex).length,
        0,
      )
      : cellsPerCard;
    if (emptyCells === 0) {
      showToast("No empty Wristband cells are available.", {
        type: "warning",
      });
      return;
    }
    const shouldContinue = await _confirmScriptWristbandTrim(
      missing.length,
      emptyCells,
      trigger,
    );
    if (!shouldContinue || !checkTransferContext()) return;
    const playsToAdd = missing.slice(0, emptyCells);

    mutateWristbandState(() => {
      if (wristbandCards.length === 0) {
        wristbandCards.push({
          name: _scriptWristbandCardName(scriptName, 1, 1),
          data: createEmptyWristbandCardData(),
        });
        currentCardIndex = 0;
      }
      const orderedCardIndices = Array.from(
        { length: wristbandCards.length },
        (_, offset) => (currentCardIndex + offset) % wristbandCards.length,
      );
      let playIndex = 0;
      for (const cardIndex of orderedCardIndices) {
        const cardData = wristbandCards[cardIndex].data;
        for (const cellIndex of getWristbandEmptyCellIndexes(cardIndex)) {
          if (playIndex >= playsToAdd.length) break;
          placeWristbandCall(cardData, cardIndex, cellIndex, playsToAdd[playIndex]);
          playIndex += 1;
          added += 1;
        }
        if (playIndex >= playsToAdd.length) {
          currentCardIndex = cardIndex;
          break;
        }
      }
    }, { updateCardColorPicker: true });
  }

  if (typeof showTab === "function") showTab("wristband");
  if (
    typeof wristbandType !== "undefined" &&
    !wristbandType &&
    typeof startClassicWristband === "function"
  ) {
    startClassicWristband();
  }
  if (added > 0 && typeof confirmWristbandHandoffPersistence === "function") {
    await confirmWristbandHandoffPersistence(
      `Sent ${added} Script play${added === 1 ? "" : "s"} to the Wristband.`,
    );
  }
  showToast(
    `Sent ${added} Script play${added === 1 ? "" : "s"} to the Wristband.` +
      (repeatedCount ? ` ${repeatedCount} repeat${repeatedCount === 1 ? "" : "s"} skipped.` : "") +
      (alreadyPresent ? ` ${alreadyPresent} already on the Wristband.` : ""),
    { type: "success", duration: 4000, actionLabel: "→ Wristband", action: () => showTab("wristband") },
  );
}

// ─── #141: Send Script Plays to Call Sheet ────────────────────────────────────
async function sendScriptToCallSheet(trigger = document.activeElement) {
  if (typeof callSheet === "undefined" || typeof CALLSHEET_CATEGORIES === "undefined") {
    showToast("Open Call Sheet tab first to initialize it", { type: "warning" });
    return;
  }
  if (typeof planCallSheetPlayTransfer !== "function" || typeof applyCallSheetPlayTransfer !== "function") {
    showToast("Call sheet mapping unavailable", { type: "warning" });
    return;
  }

  const source = _getScriptIntegrationSource();
  if (!source.plays.length) {
    showToast("Script is empty", { type: "warning" });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const scriptRef = script;
  const sourceState = JSON.stringify([script, getScriptRowIndices(), source.plays]);
  const plan = planCallSheetPlayTransfer(
    source.plays.map((play) => ({ play: _scriptCallSheetHandoffPlay(play) })),
    { method: "Practice Script" },
  );
  const filledCatIds = plan.categories.map(({ id }) => id);

  if (!filledCatIds.length) {
    showToast(
      "Script plays don't match any call sheet category. Set Preferred Down/Distance/Type on those plays.",
      { type: "warning", duration: 5000 }
    );
    return;
  }

  const label = source.selected ? `${source.plays.length} selected play${source.plays.length !== 1 ? "s" : ""}` : `${source.plays.length} script play${source.plays.length !== 1 ? "s" : ""}`;
  const choice = await showChoice(
    `<p>Send <strong>${label}</strong> into <strong>${filledCatIds.length}</strong> call sheet categor${filledCatIds.length !== 1 ? "ies" : "y"}?</p>` +
      renderCallSheetPlayTransferPreview(plan) +
      "<p>Replace clears all rows in the listed target categories.</p>",
    { title: "Send Script to Call Sheet", icon: "📄", option1: "Append to existing", option2: "Replace categories", returnFocus: trigger }
  );
  if (!choice) return;
  if (!_csTransferIsCurrent(sheetTransfer) || script !== scriptRef ||
      sourceState !== JSON.stringify([script, getScriptRowIndices(), _getScriptIntegrationSource().plays])) {
    _csTransferChanged();
    return;
  }

  const csPreSnapshot = safeDeepClone(callSheet);
  const replace = choice === "option2";
  const pushed = replace ? plan.totalEntries : plan.addedEntries;
  if (!applyCallSheetPlayTransfer(plan, { replace })) {
    showToast(getCallSheetPlayTransferReceipt(plan, { replace }), { type: "info" });
    return;
  }

  const saved = saveCallSheet();
  if (typeof renderCallSheet === "function") renderCallSheet();
  if (pushed > 0 && typeof showTab === "function") showTab("callsheet");

  const expected = _csTransferSnapshot();
  if (saved && !hasUnsavedCallSheetWrites()) showUndoToast(
    `${pushed} entr${pushed !== 1 ? "ies" : "y"} sent to ${filledCatIds.length} call sheet categor${filledCatIds.length !== 1 ? "ies" : "y"}`,
    () => _csUndoTransfer(csPreSnapshot, expected, "Script → Call Sheet undone"),
    8000
  );
}

async function sendScriptToIndexCallSheet() {
  const source = _getScriptIntegrationSource();
  if (!source.plays.length) {
    showToast("Script is empty", { type: "warning" });
    return;
  }
  if (typeof createSmartCallSheetIndexCard !== "function") {
    showToast("Index Card builder is unavailable", { type: "warning" });
    return;
  }
  const snapshot = _csPrepareTransfer();
  if (!snapshot) return;
  const scriptName = document.getElementById("scriptName")?.value.trim() || "Practice Script";
  const entries = source.plays.map(_scriptCallSheetHandoffPlay);
  const plan = _csSmartIndexPlan(entries);
  if (!plan.playCount) {
    showToast("No Script calls match a visible Call Sheet category.", { type: "warning" });
    return;
  }
  const before = JSON.stringify(entries);
  if (!await showConfirm(_csIndexPlanPreview(plan), { title: "Build Index Card", confirmText: "Build Card" })) return;
  if (!_csTransferIsCurrent(snapshot) || before !== JSON.stringify(_getScriptIntegrationSource().plays.map(_scriptCallSheetHandoffPlay))) {
    _csTransferChanged();
    return;
  }
  createSmartCallSheetIndexCard(entries, {
    name: source.selected ? `${scriptName} Selected Calls` : `${scriptName} Call Card`,
  });
}

// ─── #138/#139: Reconcile Script with Game Plan ───────────────────────────────
function reconcileScriptWithGamePlan() {
  return reviewGamePlanPeriod();
}

// ─── #136: Scout-driven period suggestions ────────────────────────────────────
async function showScoutPeriodSuggestions() {
  const suggestionsSource = _tdActiveRecommendations();
  if (!suggestionsSource.length) {
    showToast("No matching calls for the active opponent’s charted looks.", { type: "info" });
    return;
  }
  const evidence = scoutReviewKey();
  const revision = scriptEditorRevision;
  const changed = () => {
    if (evidence === scoutReviewKey() && revision === scriptEditorRevision) return false;
    showToast("The opponent, film or practice changed. Reopen Scout suggestions.", { type: "warning" });
    return true;
  };

  // Group scout recs by theme to propose period types
  const themes = Object.create(null);
  suggestionsSource.forEach(({ play, reasons }) => {
    reasons.forEach((r) => {
      const key = r.replace(/\s\(.*\)/, "").trim();
      if (!themes[key]) themes[key] = [];
      themes[key].push(play);
    });
  });

  const themeKeys = Object.keys(themes).slice(0, 8);
  if (!themeKeys.length) {
    showToast("No themed recommendations available", { type: "info" });
    return;
  }

  // Known period suggestions by scout theme keyword
  const PERIOD_SUGGESTIONS = {
    "Blitz": "Blitz Pickup",
    "pressure": "Blitz Pickup",
    "Cover 0": "Blitz Pickup",
    "Man": "Man Coverage",
    "Zone": "Zone Coverage",
    "Cover 2": "Cover 2 Beaters",
    "Cover 3": "Cover 3 Attack",
    "Red Zone": "Red Zone",
    "Goal Line": "Goal Line",
    "3rd Down": "3rd Down",
    "2-minute": "2-Minute Drill",
    "Stunt": "Protection Period",
    "Front": "Run Game Period",
    "Run": "Run Game Period",
  };

  const suggestions = themeKeys.map((key) => {
    const periodName = Object.entries(PERIOD_SUGGESTIONS).find(([k]) => key.toLowerCase().includes(k.toLowerCase()))?.[1] || key;
    const playCount = themes[key].length;
    return { key, periodName, playCount };
  });

  const listHtml = suggestions.map((s) =>
    `<li style="padding:var(--space-xs) 0;display:flex;justify-content:space-between;align-items:center;gap:var(--space-sm);">
       <span><strong>${escapeHtml(s.periodName)}</strong> <span style="font-size:var(--font-size-sm);color:var(--color-text-muted);">${escapeHtml(s.key)}</span></span>
       <span style="font-size:var(--font-size-sm);color:var(--color-text-muted);">${s.playCount} play${s.playCount !== 1 ? "s" : ""}</span>
     </li>`
  ).join("");

  const choice = await showChoice(
    `<p>${escapeHtml(suggestionsSource[0].sample)}</p>
     <ul style="list-style:none;padding:0;margin:var(--space-sm) 0;">${listHtml}</ul>
     <p style="font-size:var(--font-size-sm);color:var(--color-text-muted);">Choose an option to add all recommended periods at once, or cancel to add manually.</p>`,
    { title: "Scout Period Suggestions", icon: "🔍", option1: "Add All Suggested Periods", option2: "Let Me Pick" }
  );
  if (!choice || changed()) return;

  if (choice === "option1") {
    // Add all suggested periods directly
    const uniquePeriods = [...new Set(suggestions.map((s) => s.periodName))];
    if (typeof saveScriptState === "function") saveScriptState();
    uniquePeriods.forEach((name) => {
      script.push({
        isSeparator: true,
        label: name,
        minutes: 10,
        color: (typeof UI_COLORS !== "undefined" && UI_COLORS.periodDefault) || "#666",
        id: Date.now() + Math.random(),
      });
    });
    markScriptDirty();
    if (typeof renderScript === "function") renderScript();
    showToast(`Added ${uniquePeriods.length} period${uniquePeriods.length !== 1 ? "s" : ""} from scout suggestions`, { type: "success" });
  } else {
    // Let them pick
    const pickerItems = [...new Set(suggestions.map((s) => s.periodName))].map((name) => ({
      label: name,
      value: name,
    }));
    const picked = await showListPicker("Select a period to add:", pickerItems, {
      title: "Add Suggested Period",
      icon: "📋",
    });
    if (picked && !changed()) {
      if (typeof saveScriptState === "function") saveScriptState();
      script.push({
        isSeparator: true,
        label: picked,
        minutes: 10,
        color: (typeof UI_COLORS !== "undefined" && UI_COLORS.periodDefault) || "#666",
        id: Date.now() + Math.random(),
      });
      markScriptDirty();
      if (typeof renderScript === "function") renderScript();
      showToast(`Period "${picked}" added`, { type: "success" });
    }
  }
}

// ─── #137: Update unscripted GP plays count indicator ────────────────────────
function updateScriptReconcileStatus() {
  const badge = document.getElementById("scriptGpSyncBadge");
  if (!badge) return;

  badge.textContent = "";
  badge.className = "script-gp-sync-badge hidden";
  if (!canAccessTab("gameplan") || !canAccessTab("script") || !canEditUser()) return;
  try {
    const board = _gpLoadBoards()[_gpActiveOpponentKey()];
    if (!board) return;
    const { groups, unmatched } = _gpPracticeCoverage(board);
    if (!groups.size && !unmatched.length) return;
    const missing = [...groups.values()].filter((group) => !group.planned).length;
    const gaps = [];
    if (missing) gaps.push(missing + " unscheduled");
    if (unmatched.length) gaps.push(unmatched.length + " unmatched");
    badge.textContent = gaps.length ? "GP · " + gaps.join(" · ") : "✓ All GP plays scripted";
    badge.className = "script-gp-sync-badge " + (gaps.length ? "warn" : "ok");
  } catch {
    badge.textContent = "";
    badge.className = "script-gp-sync-badge hidden";
  }
}
