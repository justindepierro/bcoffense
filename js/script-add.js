function createScriptPlayFromPlaybook(play, options = {}) {
  const scriptFields = {
    reps: 1,
    notes: "",
    hash: "",
    defFront: "",
    defCoverage: "",
    defStunt: "",
    defBlitz: "",
    playerAssignments: createScriptPlayerAssignments(play),
    id: Date.now() + Math.random(),
  };
  const copy = typeof copyPlayWithSourceIdentity === "function"
    ? copyPlayWithSourceIdentity(play, scriptFields)
    : {
      ...play,
      playbookId: play.playbookId || play.sourcePlayId || play.id || null,
      mediaId: typeof getPlayMediaId === "function"
        ? getPlayMediaId(play)
        : String(play?.mediaId || "").trim(),
      ...scriptFields,
    };
  const personnelVariantId = String(options.personnelVariantId || "base").trim() || "base";
  if (personnelVariantId !== "base") copy.scriptPersonnelVariantId = personnelVariantId;
  return copy;
}

function getAvailablePersonnelVariantId(playIndex) {
  const entry = (currentFilteredPlayEntries || []).find(
    (candidate) => Number(candidate?.playIdx) === Number(playIndex),
  );
  return String(entry?.personnelVariantId || "base").trim() || "base";
}

function createScriptPlaysFromAvailableEntries(entries) {
  if (!entries.every(isCurrentAvailablePlayEntry)) return [];
  return entries.map(({ play, personnelVariantId }) =>
    createScriptPlayFromPlaybook(play, { personnelVariantId }),
  );
}

/* Game Plan → Script provenance stays with the copied Script record.  A plain
   boolean was enough to reconcile a play, but not enough for a coach to know
   why it is on this period or which JV/board bucket it came from. */
function getGamePlanScriptSourceContext(play, options = {}) {
  const board = options.board && typeof options.board === "object" ? options.board : null;
  const opponentKey = typeof _gpActiveOpponentKey === "function"
    ? _gpActiveOpponentKey()
    : ((typeof getGameWeek === "function" ? getGameWeek()?.opponentName : "") || "__unassigned__");
  const allBoxes = Array.isArray(options.boxes)
    ? options.boxes
    : (options.box ? [options.box] : []);
  const boxes = allBoxes
    .filter((box) => box && typeof box === "object")
    .map((box) => ({
      id: String(box.id || ""),
      label: String(board?.boxLabels?.[box.id] || box.label || box.id || ""),
    }))
    .filter((box) => box.id || box.label);
  const jv = options.jv === true || (typeof _gpHasFlag === "function" && _gpHasFlag(play, "jv"));

  return {
    kind: "gameplan",
    boardKey: opponentKey,
    boardTitle: String(options.boardTitle || board?.sheetTitle || "").trim(),
    opponent: opponentKey === "__unassigned__" ? "" : opponentKey,
    boxes,
    jv,
  };
}

function createScriptPlayFromGamePlan(play, options = {}) {
  const copy = createScriptPlayFromPlaybook(play, {
    personnelVariantId: String(play?.personnelVariantId || "base").trim() || "base",
  });
  if (play.cellPreShift) copy.scriptPreShift = play.cellPreShift;
  delete copy.cellPreShift;
  copy._gpSource = getGamePlanScriptSourceContext(play, options);
  return copy;
}

function getScriptGamePlanSourceDisplay(play) {
  const source = play && typeof play === "object" ? play._gpSource : null;
  if (!source) return null;
  // Old scripts stored a boolean. Keep those rows readable while new copies
  // receive the richer source object above.
  if (source === true || typeof source !== "object") {
    return { label: "GP", title: "Added from Game Plan", jv: false };
  }

  const boxes = Array.isArray(source.boxes) ? source.boxes : [];
  const labels = boxes.map((box) => String(box?.label || box?.id || "").trim()).filter(Boolean);
  const boxText = labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : labels[0];
  const boardText = String(source.boardTitle || "").trim();
  const opponentText = String(source.opponent || "").trim();
  const titleParts = ["Added from Game Plan", boardText, opponentText ? `vs ${opponentText}` : "", labels.length ? `Box: ${labels.join(", ")}` : "", source.jv ? "JV" : ""].filter(Boolean);
  return {
    label: boxText ? `GP · ${boxText}` : "GP",
    title: titleParts.join(" · "),
    jv: source.jv === true,
  };
}

function renderScriptSoon(afterPaint) {
  if (typeof requestRenderScript === "function") {
    requestRenderScript();
    if (typeof afterPaint === "function") {
      requestAnimationFrame(() => {
        try {
          afterPaint();
        } catch (err) {
          console.error("renderScriptSoon callback error:", err);
        }
      });
    }
    return;
  }

  renderScript();
  if (typeof afterPaint === "function") afterPaint();
}

function getScriptPeriodChoices(excludeSeparatorIndex = null) {
  return script
    .map((item, index) => ({ item, index }))
    .filter(
      ({ item, index }) => item?.isSeparator && index !== excludeSeparatorIndex,
    )
    .map(({ item, index }) => {
      let playCount = 0;
      for (
        let cursor = index + 1;
        cursor < script.length && !script[cursor].isSeparator;
        cursor++
      ) {
        playCount++;
      }
      return {
        label: item.label || `Period ${index + 1}`,
        sublabel: `${playCount} ${playCount === 1 ? "play" : "plays"}`,
        value: index,
      };
    });
}

function getPreferredTargetPeriodIndex(periodChoices = getScriptPeriodChoices()) {
  if (!periodChoices.length) return null;

  const lastUsedChoice = periodChoices.find(
    (choice) => script[choice.value]?.id === lastScriptTargetPeriodId,
  );
  return lastUsedChoice ? lastUsedChoice.value : periodChoices[0].value;
}

function getAvailableAddSelection(playIndex) {
  pruneAvailablePlaySelections();
  const entry = currentFilteredPlayEntries.find((candidate) => candidate.playIdx === playIndex);
  if (!entry) return [];
  if (selectedAvailablePlays.size > 1 && isAvailablePlaySelected(entry)) {
    return [...selectedAvailablePlays.values()].sort((a, b) => a.playIdx - b.playIdx);
  }
  return [entry];
}

function insertPlaysIntoPeriod(targetSeparatorIndex, playsToInsert) {
  if (!Array.isArray(playsToInsert) || playsToInsert.length === 0) return [];
  const separator = script[targetSeparatorIndex];
  if (!separator || !separator.isSeparator) return [];

  let insertAt = targetSeparatorIndex + 1;
  while (insertAt < script.length && !script[insertAt].isSeparator) insertAt++;

  script.splice(insertAt, 0, ...playsToInsert);
  return playsToInsert.map((_, offset) => insertAt + offset);
}

function addAvailableSelectionToScript(entries, targetSeparatorIndex) {
  const selectedPlays = createScriptPlaysFromAvailableEntries(entries);
  if (!selectedPlays.length || !script[targetSeparatorIndex]?.isSeparator) return [];

  lastScriptTargetPeriodId =
    script[targetSeparatorIndex]?.id || lastScriptTargetPeriodId;
  saveScriptState();
  const insertedIndices = insertPlaysIntoPeriod(targetSeparatorIndex, selectedPlays);

  for (const entry of entries) {
    if (isAvailablePlaySelected(entry)) selectedAvailablePlays.delete(entry.playIdx);
  }

  renderScriptSoon(() => {
    if (insertedIndices.length) flashScriptPlayAtIndex(insertedIndices[0]);
  });
  renderAvailablePlays();
  return insertedIndices;
}

function handleDragStart(event, playIndex) {
  event.dataTransfer.setData("playIndex", playIndex);
  event.dataTransfer.setData("source", "available");
}

let draggedScriptRow = null;

function handleScriptDragStart(event, scriptIndex) {
  const play = script[scriptIndex];
  if (!play || play.isSeparator) {
    event.preventDefault();
    return;
  }
  draggedScriptRow = play;
  event.target.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("source", "script");
  announceScriptA11y(`Dragging ${getScriptPlaySummaryText(play)}`);
}

function handleDragEnd(event) {
  draggedScriptRow = null;
  event.target.classList.remove("dragging");
}

function handleDragOver(event) {
  event.preventDefault();
  event.currentTarget.classList.add("drag-over");
}

function handleDragLeave(event) {
  event.currentTarget.classList.remove("drag-over");
}

function handleDrop(event) {
  event.preventDefault();
  event.currentTarget.classList.remove("drag-over");

  const source = event.dataTransfer.getData("source");

  if (source === "available") {
    const playIndex = parseInt(event.dataTransfer.getData("playIndex"), 10);
    if (isNaN(playIndex)) return;
    addToScript(playIndex);
    return;
  }

  if (source !== "script") return;

  const moved = draggedScriptRow;
  const fromIndex = script.indexOf(moved);
  draggedScriptRow = null;
  // A render can detach the source before dragend reaches the Script grid.
  event.currentTarget.querySelector(".script-item.dragging")?.classList.remove("dragging");
  if (fromIndex < 0) return;

  const itemSelector = '[data-drag="scriptStart"], [data-period-index]';
  const directlyHit = event.target.closest(itemSelector);
  const anchor = event.currentTarget.contains(directlyHit) ? directlyHit
    : [...event.currentTarget.querySelectorAll(itemSelector)].find((item) => {
      const bounds = item.getBoundingClientRect();
      return bounds.height > 0 && event.clientY < bounds.top + bounds.height / 2;
    });

  let toIndex = script.length;
  if (anchor) {
    const index = Number(anchor.dataset.idx ?? anchor.dataset.periodIndex);
    if (!Number.isInteger(index) || !script[index]) return;
    const bounds = anchor.getBoundingClientRect();
    toIndex = index + (event.clientY >= bounds.top + bounds.height / 2 ? 1 : 0);
  }
  // The first period owns the first play slot in a period-based script.
  if (script[0]?.isSeparator) toIndex = Math.max(1, toIndex);

  if (fromIndex === toIndex || fromIndex === toIndex - 1) return;

  saveScriptState();
  script.splice(fromIndex, 1);
  if (toIndex > fromIndex) toIndex--;
  script.splice(toIndex, 0, moved);
  renderScriptSoon();
  const movedTo = script.slice(0, toIndex + 1).filter((item) => !item.isSeparator).length;
  announceScriptA11y(`Moved ${getScriptPlaySummaryText(moved)} to position ${movedTo}`);
}

function openAvailableAddMenu(event, playIndex) {
  const entries = getAvailableAddSelection(playIndex);
  if (!entries.length) return;
  const triggerSelector = `#availablePlays [data-action="openAvailableAddMenu"][data-idx="${playIndex}"]`;
  const trigger = document.querySelector(triggerSelector);
  const returnFocus = () => focusLayerElement(document.querySelector(triggerSelector));

  const hadPeriod = script.some((item) => item?.isSeparator);
  ensureFirstPeriod();
  if (!hadPeriod) renderScriptSoon();

  const periodChoices = getScriptPeriodChoices();
  if (!periodChoices.length) return;

  const selectionLabel = `${entries.length} play${entries.length === 1 ? "" : "s"}`;
  const preferredTarget = getPreferredTargetPeriodIndex(periodChoices);
  const menu = document.createElement("div");
  menu.className = "cs-context-menu available-add-menu";
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-label", "Choose a period");

  periodChoices.forEach((choice) => {
    const target = script[choice.value];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cs-ctx-item";
    button.textContent = `${choice.value === preferredTarget ? "⭐ " : ""}Add ${selectionLabel} to ${choice.label} (${choice.sublabel})`;
    button.addEventListener("click", () => {
      menu.remove();
      const insertedIndices = script[choice.value] === target
        ? addAvailableSelectionToScript(entries, choice.value)
        : [];
      returnFocus();
      if (!insertedIndices.length) {
        setScriptToolbarStatus("Could not add plays to that period", "error");
        return;
      }
      setScriptToolbarStatus(
        `Added ${selectionLabel} to ${script[choice.value]?.label || "selected period"}`,
        "success",
        AUTOSAVE_DEBOUNCE_MS,
      );
    });
    menu.appendChild(button);
  });

  const anchor = trigger?.getBoundingClientRect();
  const position = anchor && event.detail === 0
    ? { clientX: anchor.left, clientY: anchor.bottom, preventDefault: () => event.preventDefault() }
    : event;
  showContextMenu(position, menu, ".cs-context-menu", { initialFocus: "button", onEscape: returnFocus });
}

async function pickTargetPeriodForAdd(playCount, returnFocus) {
  ensureFirstPeriod();
  const periodChoices = getScriptPeriodChoices().map((choice) => {
    const separator = script[choice.value];
    const isLastUsed = separator?.id && separator.id === lastScriptTargetPeriodId;
    const minutes = separator?.minutes
      ? `${separator.minutes} min block`
      : "No time set";
    return {
      ...choice,
      separator,
      eyebrow: isLastUsed ? "Last used" : "Period destination",
      meta: minutes,
      badge: choice.sublabel,
      ctaLabel: isLastUsed ? "Add again" : "Add here",
      recommended: isLastUsed,
      ariaLabel: `${choice.label}, ${choice.sublabel}, ${minutes}`,
    };
  });
  if (!periodChoices.length) return null;
  if (periodChoices.length === 1) {
    lastScriptTargetPeriodId = script[periodChoices[0].value]?.id || null;
    return periodChoices[0].value;
  }

  const selectedPeriod = await showListPicker(
    `Choose where ${playCount === 1 ? "this play" : `these ${playCount} plays`} should go. New plays land at the end of the period you pick.`,
    periodChoices,
    {
      title: "➕ Add To Period",
      icon: "➕",
      modalClass: "custom-modal-add-period",
      returnFocus,
    },
  );

  if (selectedPeriod === null) return null;
  const selected = periodChoices.find((choice) => choice.value === selectedPeriod);
  if (!selected || script[selectedPeriod] !== selected.separator) {
    showToast("The script changed while choosing a period. Review the period list and try again.", { type: "warning" });
    return null;
  }
  lastScriptTargetPeriodId = selected.separator.id || null;

  return selectedPeriod;
}

function flashScriptPlayAtIndex(scriptIndex) {
  if (!Number.isInteger(scriptIndex) || scriptIndex < 0) return;

  const items = document.querySelectorAll(
    "#scriptPlays .script-item:not(.period-header)",
  );
  const rowIndex =
    script
      .slice(0, scriptIndex + 1)
      .filter((item) => item && !item.isSeparator).length - 1;
  const targetItem = items[rowIndex];

  if (!targetItem) return;

  targetItem.classList.add("just-added");
  scrollElementWithinPanel(targetItem, { block: "nearest", behavior: "smooth" });
  setTimeout(() => targetItem.classList.remove("just-added"), 950);
}

async function addToScript(playIndex, targetSeparatorIndex = null, selectedVariantId = null) {
  const play = plays[playIndex];
  if (!play) return false;
  const playSnapshot = JSON.stringify(play);
  const session = _pbPlaybookWriteSession();
  const variantId = selectedVariantId || getAvailablePersonnelVariantId(playIndex);

  let resolvedTargetIndex = Number.isInteger(targetSeparatorIndex)
    ? targetSeparatorIndex
    : parseInt(targetSeparatorIndex, 10);

  if (
    !Number.isInteger(resolvedTargetIndex) ||
    !script[resolvedTargetIndex]?.isSeparator
  ) {
    ensureFirstPeriod();
    const scriptSnapshot = JSON.stringify(script);
    const scriptRefs = script.slice();
    resolvedTargetIndex = await pickTargetPeriodForAdd(1);
    if (resolvedTargetIndex !== null &&
        (JSON.stringify(script) !== scriptSnapshot || script.length !== scriptRefs.length ||
         script.some((item, index) => item !== scriptRefs[index]))) {
      showToast("The script changed while choosing a period. Review it before adding this play.", { type: "warning", duration: 7000 });
      return false;
    }
  }
  if (resolvedTargetIndex === null) return false;
  if (_pbPlaybookWriteSession() !== session || !plays.includes(play) || JSON.stringify(play) !== playSnapshot ||
      !script[resolvedTargetIndex]?.isSeparator) {
    showToast("The play, script, or session changed. Review them before adding this play.", { type: "warning", duration: 7000 });
    return false;
  }

  lastScriptTargetPeriodId =
    script[resolvedTargetIndex]?.id || lastScriptTargetPeriodId;

  saveScriptState();
  const insertedIndices = insertPlaysIntoPeriod(resolvedTargetIndex, [
    createScriptPlayFromPlaybook(play, { personnelVariantId: variantId }),
  ]);
  maybeAutoCollapseScriptPlayRail();
  renderScriptSoon(() => flashScriptPlayAtIndex(insertedIndices[0]));
  setScriptToolbarStatus(
    `Added play to ${script[resolvedTargetIndex]?.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
  return true;
}

async function addAllFilteredToScript() {
  // The search field renders on a debounce. Confirm the filters in the controls now.
  renderAvailablePlays();
  const entries = currentFilteredPlayEntries;
  if (entries.length === 0) {
    showToast("No plays to add — adjust your filters");
    return;
  }

  const returnFocus = document.getElementById("addAllFilteredBtn");
  const ok = await showConfirm(
    `Add ${entries.length === 1 ? "1 filtered play" : `all ${entries.length} filtered plays`} to the script?`,
    { title: "Add All Plays", icon: "➕", confirmText: "Add All", returnFocus },
  );
  if (!ok) {
    return;
  }

  const targetSeparatorIndex = await pickTargetPeriodForAdd(entries.length, returnFocus);
  if (targetSeparatorIndex === null) return;
  const filteredPlays = createScriptPlaysFromAvailableEntries(entries);
  if (!filteredPlays.length) {
    showToast("The play library changed. Review the filtered plays before adding.", { type: "warning" });
    return;
  }

  saveScriptState();
  insertPlaysIntoPeriod(targetSeparatorIndex, filteredPlays);
  renderScriptSoon();
  setScriptToolbarStatus(
    `Added ${entries.length} play${entries.length === 1 ? "" : "s"} to ${script[targetSeparatorIndex]?.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
}

async function addSelectedToScript() {
  pruneAvailablePlaySelections();
  const entries = [...selectedAvailablePlays.values()];
  if (entries.length === 0) {
    showToast("No plays selected — check the boxes first");
    return;
  }

  const trigger = document.getElementById("addSelectedBtn");
  const targetSeparatorIndex = await pickTargetPeriodForAdd(entries.length, trigger);
  if (targetSeparatorIndex === null) return;
  const restoreFocus = trigger === document.activeElement;
  const insertedIndices = addAvailableSelectionToScript(entries, targetSeparatorIndex);
  if (!insertedIndices.length) {
    showToast("The play library changed. Review the selected plays before adding.", { type: "warning" });
    return;
  }
  if (restoreFocus && trigger.disabled) {
    const addFiltered = document.getElementById("addAllFilteredBtn");
    focusLayerElement(addFiltered.disabled ? document.getElementById("scriptSearchPlay") : addFiltered);
  }

  const addedCount = entries.length;
  setScriptToolbarStatus(
    `Added ${addedCount} play${addedCount === 1 ? "" : "s"} to ${script[targetSeparatorIndex]?.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
}

// One review for bucket transfers, Script Load and add-only reconciliation.
// The full-board and JV library commands intentionally include Holding.
function _gpScriptCandidates(board, options) {
  const { groups, repeated, unmatched } = _gpPracticeCoverage(board, { ...options, sorted: true });
  const calls = [...groups.values()].map(({ transfer, play, origins, planned }) =>
    ({ play: transfer, display: play, boxes: origins, planned }));
  return { calls, repeated, unmatched: unmatched.length };
}

function _gpCanTransferScript() {
  return canAccessTab("gameplan") && canAccessTab("script") && canEditUser() &&
    !_storageArtifactHeldForReview("script", true);
}

function _gpScriptReviewState(board, options) {
  return JSON.stringify([_pbPlaybookWriteSession(), blockedArtifactReviewAuthGeneration,
    _gpActiveOpponentKey(), board, _gpScriptCandidates(board, options), scriptEditorRevision,
    activeScriptSaveId, activeScriptSaveTitle, document.getElementById("scriptName")?.value,
    document.getElementById("scriptDate")?.value, script]);
}

function _gpScriptReviewCurrent(state, options) {
  if (!_gpCanTransferScript()) return false;
  const board = _gpLoadBoards()[_gpActiveOpponentKey()];
  if (board && state === _gpScriptReviewState(board, options)) return true;
  showToast("The Game Plan, Playbook or Script changed. Review the transfer again.", { type: "warning" });
  return false;
}

function selectPracticeCalls(mode) {
  const root = getActiveLayerState()?.element.querySelector(".gp-period-options");
  if (!root) return;
  for (const input of root.querySelectorAll("input")) {
    input.checked = mode === "new" && input.defaultChecked;
  }
}

async function reviewGamePlanPeriod(options = {}) {
  if (!_gpCanTransferScript()) return;
  const board = _gpLoadBoards()[_gpActiveOpponentKey()];
  if (!board) return showToast("No Game Plan for this opponent.");
  const { calls, repeated, unmatched } = _gpScriptCandidates(board, options);
  if (!calls.length) return showToast(unmatched ? "No unique current Playbook matches." : "No matching calls in this Game Plan.");
  const state = _gpScriptReviewState(board, options);
  const label = options.boxId ? calls[0].boxes[0].label : options.jv ? "JV" : "Game Plan";
  const destination = document.getElementById("scriptName")?.value.trim() || activeScriptSaveTitle || "Open Script";
  const opponent = _gpActiveOpponentKey();
  const scheduled = calls.filter((call) => call.planned).length;
  const choices = calls.map(({ display, boxes, planned }) =>
    `<label><input type="checkbox" ${planned ? "" : "checked"}>
      <span><strong>${escapeHtml(display.personnel || "")} ${_gpFullCall(display) || "Unnamed call"}</strong>
      <small>${escapeHtml(boxes.map((box) => box.label).join(" · "))} · ${planned ? planned + " reps planned" : "Unscheduled"}</small></span></label>`).join("");
  const answer = showConfirm(`<div class="gp-period-options">
    <p>${escapeHtml(opponent === "__unassigned__" ? "Unassigned" : opponent)} → ${escapeHtml(destination)}</p>
    <p>${scheduled} already scheduled · ${repeated} repeated · ${unmatched} unmatched</p>
    <p>Choose calls to add once. Check an existing call to repeat it. Board-only labels stay in Game Plan.</p>
    <div class="gp-practice-controls">
      <button type="button" class="btn btn-sm" data-action="selectPracticeCalls" data-arg="new">Select unscheduled</button>
      <button type="button" class="btn btn-sm" data-action="selectPracticeCalls" data-arg="none">Select none</button>
    </div>${choices}</div>`.replace(/\n\s+/g, " "), { title: "Load " + label, confirmText: "Add" });
  const root = getActiveLayerState().element.querySelector(".gp-period-options");
  if (!await answer || !_gpScriptReviewCurrent(state, options)) return;
  const inputs = root.querySelectorAll("input");
  const selected = calls.filter((_, index) => inputs[index]?.checked);
  if (!selected.length) return showToast("No calls selected. Script unchanged.");
  const periods = getScriptPeriodChoices();
  if (!periods.length) periods.push({ label: "Create Period 1", value: -1 });
  const names = selected.map(({ display }) => escapeHtml(display.personnel || "") + " " + (_gpFullCall(display) || "Unnamed call"));
  const target = await showListPicker(
    `<strong>${escapeHtml(destination)} · ${selected.length} to add</strong><p>${names.join(" · ")}</p>Choose a period to append these calls. Existing rows stay in place.`,
    periods.map((period) => ({ ...period, ctaLabel: "Add here" })),
    { title: "Add To Period", modalClass: "custom-modal-add-period" },
  );
  if (target === null || !_gpScriptReviewCurrent(state, options)) return;
  const additions = selected.map(({ play, boxes }) => createScriptPlayFromGamePlan(play, { board, boxes, jv: options.jv }));
  const previous = safeDeepClone(script);
  saveScriptState();
  if (target === -1) ensureFirstPeriod();
  const index = target === -1 ? script.findIndex((row) => row.isSeparator) : target;
  insertPlaysIntoPeriod(index, additions);
  lastScriptTargetPeriodId = script[index].id || null;
  await _gpFinishScriptTransfer(previous, additions.length, calls.length - additions.length + repeated + unmatched,
    script[index].label || "the selected period");
}

function loadGamePlanIntoScript() {
  return reviewGamePlanPeriod({ includeHolding: true });
}

function loadGamePlanJvIntoScript() {
  return reviewGamePlanPeriod({ includeHolding: true, jv: true });
}

function loadGamePlanBoxIntoScript(boxId) {
  if (boxId) return reviewGamePlanPeriod({ boxId });
}

async function compareScripts() {
  const savedScripts = getActiveSavedScripts({ repair: false });
  const returnFocus = document.querySelector("#scriptToolsDrawer.open .more-tools-btn");

  if (savedScripts.length < 2) {
    await showModal("Need at least 2 saved scripts to compare.", {
      title: "Compare Scripts",
      icon: "📊",
      returnFocus,
    });
    return;
  }

  const items = savedScripts.map((scriptItem, index) => ({
    label: scriptItem.name,
    sublabel: `${scriptItem.plays.filter((play) => !play.isSeparator).length} plays`,
    value: index,
  }));

  const idx1 = await showListPicker("Select first script:", items, {
    title: "Compare Scripts",
    icon: "📊",
    returnFocus,
  });
  if (idx1 === null) return;

  const idx2 = await showListPicker(
    "Select second script:",
    items.filter((item) => item.value !== idx1),
    { title: "Compare Scripts", icon: "📊", returnFocus },
  );
  if (idx2 === null) return;

  const s1 = savedScripts[idx1];
  const s2 = savedScripts[idx2];
  const plays1 = s1.plays.filter((play) => !play.isSeparator);
  const plays2 = s2.plays.filter((play) => !play.isSeparator);

  const set1 = new Set(plays1.map((play) => `${play.formation}|${play.play}`));
  const set2 = new Set(plays2.map((play) => `${play.formation}|${play.play}`));

  const onlyIn1 = plays1.filter(
    (play) => !set2.has(`${play.formation}|${play.play}`),
  );
  const onlyIn2 = plays2.filter(
    (play) => !set1.has(`${play.formation}|${play.play}`),
  );
  const common = plays1.filter((play) =>
    set2.has(`${play.formation}|${play.play}`),
  );

  let report = `📊 SCRIPT COMPARISON\n\n`;
  report += `"${s1.name}" vs "${s2.name}"\n`;
  report += `${"=".repeat(40)}\n\n`;
  report += `Total Plays: ${plays1.length} vs ${plays2.length}\n`;
  report += `Common: ${common.length}\n`;
  report += `Only in "${s1.name}": ${onlyIn1.length}\n`;
  report += `Only in "${s2.name}": ${onlyIn2.length}\n\n`;

  if (onlyIn1.length > 0) {
    report += `\n--- Only in "${s1.name}" ---\n`;
    onlyIn1
      .slice(0, 10)
      .forEach((play) => (report += `• ${play.formation} ${play.play}\n`));
    if (onlyIn1.length > 10) {
      report += `... and ${onlyIn1.length - 10} more\n`;
    }
  }

  if (onlyIn2.length > 0) {
    report += `\n--- Only in "${s2.name}" ---\n`;
    onlyIn2
      .slice(0, 10)
      .forEach((play) => (report += `• ${play.formation} ${play.play}\n`));
    if (onlyIn2.length > 10) {
      report += `... and ${onlyIn2.length - 10} more\n`;
    }
  }

  await showModal(escapeHtml(report), { title: "📊 Script Comparison", icon: "📊", returnFocus });
}

async function mergeFromScript() {
  const savedScripts = getActiveSavedScripts({ repair: false });
  const returnFocus = document.querySelector("#scriptToolsDrawer.open .more-tools-btn");

  if (savedScripts.length === 0) {
    await showModal("No saved scripts to merge from.", {
      title: "Merge",
      icon: "🔀",
      returnFocus,
    });
    return;
  }

  const items = savedScripts.map((scriptItem, index) => ({
    label: scriptItem.name,
    sublabel: `${scriptItem.plays.filter((play) => !play.isSeparator).length} plays`,
    value: index,
  }));
  const idx = await showListPicker("Select script to merge plays FROM:", items, {
    title: "Merge From Script",
    icon: "🔀",
    returnFocus,
  });
  if (idx === null) return;

  if (idx < 0 || idx >= savedScripts.length) {
    await showModal("Invalid selection.", { title: "Error", icon: "⚠️", returnFocus });
    return;
  }

  const sourceScript = savedScripts[idx];
  const sourcePlays = sourceScript.plays.filter((play) => !play.isSeparator);

  const mergeChoice = await showChoice(
    `Merge options for "${escapeHtml(sourceScript.name)}" (${sourcePlays.length} plays):`,
    {
      title: "Merge Options",
      icon: "🔀",
      option1: `Merge ALL (${sourcePlays.length})`,
      option2: "Only unique plays",
      returnFocus,
    },
  );
  if (!mergeChoice) return;

  let playsToAdd = sourcePlays;
  if (mergeChoice === "option2") {
    const seenCalls = new Set(
      script
        .filter((play) => !play.isSeparator)
        .map((play) => `${play.formation}|${play.play}`),
    );
    playsToAdd = sourcePlays.filter((play) => {
      const key = `${play.formation}|${play.play}`;
      if (seenCalls.has(key)) return false;
      seenCalls.add(key);
      return true;
    });
  }
  if (!playsToAdd.length) {
    showToast("No new plays to merge.", { type: "info" });
    return;
  }

  saveScriptState();
  playsToAdd.forEach((play) => {
    script.push({
      ...play,
      id: Date.now() + Math.random(),
    });
  });

  renderScriptSoon();
  showToast(`Merged ${playsToAdd.length} plays from "${sourceScript.name}"`);
}

async function removeFromScript(index, focusSelector) {
  const item = script[index];
  if (!item) return;
  let focusRow = null;

  if (item.isSeparator) {
    const plays = getPeriodPlays(index);
    const message = plays.length > 0
      ? `Delete "${item.label || "Period"}" and its ${plays.length} play(s)?`
      : `Delete empty period "${item.label || "Period"}"?`;
    const ok = await showConfirm(message, {
      title: "Delete Period",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;

    index = script.indexOf(item);
    if (index < 0) return;
    saveScriptState();
    let endIndex = index + 1;
    while (endIndex < script.length && !script[endIndex].isSeparator) {
      endIndex++;
    }
    script.splice(index, endIndex - index);
  } else {
    const next = script[index + 1];
    const previous = script[index - 1];
    focusRow = next && !next.isSeparator ? next : previous && !previous.isSeparator ? previous : null;
    saveScriptState();
    script.splice(index, 1);
  }

  renderScriptSoon();
  if (focusSelector) requestAnimationFrame(() => focusScriptRowControl(focusRow, focusSelector));
}

function duplicatePlay(index, focusSelector) {
  const play = script[index];
  if (!play || play.isSeparator) return;

  saveScriptState();
  const copy = {
    ...safeDeepClone(play),
    id: Date.now() + Math.random(),
  };
  delete copy.oppositeId;
  delete copy.sameAsIds;
  script.splice(index + 1, 0, copy);
  renderScriptSoon();
  if (focusSelector) requestAnimationFrame(() => focusScriptRowControl(play, focusSelector));
}

function findOwningPeriodIndex(scriptIndex) {
  for (let index = scriptIndex - 1; index >= 0; index--) {
    if (script[index]?.isSeparator) return index;
  }
  return -1;
}

function getPlayMoveBounds(index) {
  const separatorIndex = findOwningPeriodIndex(index);
  const lowerBound = separatorIndex >= 0 ? separatorIndex + 1 : 0;
  let upperBound = script.length - 1;

  for (let cursor = index + 1; cursor < script.length; cursor++) {
    if (script[cursor]?.isSeparator) {
      upperBound = cursor - 1;
      break;
    }
  }

  return { lowerBound, upperBound };
}

function movePlayToPeriodIndex(index, targetSeparatorIndex) {
  const play = script[index];
  if (!play || play.isSeparator) return false;

  const currentSeparatorIndex = findOwningPeriodIndex(index);
  const targetSeparator = script[targetSeparatorIndex];
  if (!targetSeparator || !targetSeparator.isSeparator) return false;
  if (currentSeparatorIndex === targetSeparatorIndex) return false;

  saveScriptState();
  const [movedPlay] = script.splice(index, 1);
  const adjustedTargetSeparatorIndex =
    index < targetSeparatorIndex ? targetSeparatorIndex - 1 : targetSeparatorIndex;

  let insertAt = adjustedTargetSeparatorIndex + 1;
  while (insertAt < script.length && !script[insertAt].isSeparator) insertAt++;

  script.splice(insertAt, 0, movedPlay);
  renderScriptSoon();
  return true;
}

function movePlay(index, direction, focusSelector) {
  const play = script[index];
  if (!play || play.isSeparator) return;

  const { lowerBound, upperBound } = getPlayMoveBounds(index);
  let targetIndex = index;

  if (direction === "top") targetIndex = lowerBound;
  else if (direction === "bottom") targetIndex = upperBound;
  else {
    const numericDirection = Number(direction);
    if (!Number.isFinite(numericDirection)) return;
    targetIndex = index + numericDirection;
  }

  if (
    targetIndex < lowerBound ||
    targetIndex > upperBound ||
    targetIndex === index
  ) {
    return;
  }

  saveScriptState();
  script.splice(index, 1);
  script.splice(targetIndex, 0, play);
  renderScriptSoon();
  if (focusSelector) requestAnimationFrame(() => focusScriptRowControl(play, focusSelector));
}

async function movePlayToPeriod(index) {
  const play = script[index];
  if (!play || play.isSeparator) return;

  const currentSeparatorIndex = findOwningPeriodIndex(index);
  const periodChoices = getScriptPeriodChoices(currentSeparatorIndex).map((choice) => ({
    ...choice,
    value: script[choice.value],
  }));
  if (!periodChoices.length) {
    setScriptToolbarStatus("Need another period before moving this play", "error");
    return;
  }

  const target = await showListPicker(
    "Choose the period that should receive this play.",
    periodChoices,
    { title: "↔ Move Play To Period", icon: "↔" },
  );

  if (!target) return;
  if (!movePlayToPeriodIndex(script.indexOf(play), script.indexOf(target))) {
    setScriptToolbarStatus("Could not move play to that period", "error");
    return;
  }

  setScriptToolbarStatus(
    `Moved play to ${target.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
}
