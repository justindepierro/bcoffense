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

function getGamePlanSourceContextForPlay(play, board, options = {}) {
  const signature = typeof _gpPlaySignature === "function" ? _gpPlaySignature(play) : "";
  const defaultBoxes = typeof GP_DEFAULT_BOXES !== "undefined" ? GP_DEFAULT_BOXES : [];
  const allBoxes = [...defaultBoxes, ...(Array.isArray(board?.customBoxes) ? board.customBoxes : [])];
  const boxes = Array.isArray(options.boxes)
    ? options.boxes
    : (options.box ? [options.box] : allBoxes.filter((box) => (board?.assignments?.[box.id] || []).some((candidate) => {
      const candidateSignature = typeof _gpPlaySignature === "function" ? _gpPlaySignature(candidate) : "";
      return signature && candidateSignature === signature;
    })));
  return getGamePlanScriptSourceContext(play, { ...options, board, boxes });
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

function getPreferredTargetPeriodIndex() {
  const periodChoices = getScriptPeriodChoices();
  if (!periodChoices.length) return null;

  const lastUsedChoice = periodChoices.find(
    (choice) => script[choice.value]?.id === lastScriptTargetPeriodId,
  );
  return lastUsedChoice ? lastUsedChoice.value : periodChoices[0].value;
}

function buildAvailableTargetPeriodSelectMarkup(playIndex) {
  const periodChoices = getScriptPeriodChoices();
  if (!periodChoices.length) return "";

  const preferredTarget = getPreferredTargetPeriodIndex();
  const optionsHtml = periodChoices
    .map((choice) => {
      const optionLabel = `${choice.label} (${choice.sublabel})`;
      const selected = choice.value === preferredTarget ? " selected" : "";
      return `<option value="${escapeAttr(choice.value)}"${selected}>${escapeHtml(optionLabel)}</option>`;
    })
    .join("");

  return `
    <label class="available-target-picker" aria-label="Target period for this play">
      <span class="available-target-picker-label">To</span>
      <select class="available-target-select" data-field="availableTargetPeriod" data-idx="${playIndex}" aria-label="Target period for play ${playIndex + 1}">
        ${optionsHtml}
      </select>
    </label>
  `;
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
  const preferredTarget = getPreferredTargetPeriodIndex();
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

async function addToScript(playIndex, targetSeparatorIndex = null) {
  const play = plays[playIndex];
  if (!play) return false;
  const playSnapshot = JSON.stringify(play);
  const session = _pbPlaybookWriteSession();
  const variantId = getAvailablePersonnelVariantId(playIndex);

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

/* ----- Load Game Plan plays into Script ---------------------------------
   Two entry points: load every play assigned to the current board, or
   load only the JV-marked plays. Both prompt for a target period.
   ----------------------------------------------------------------------- */
async function _addGamePlanPlaysToScriptFlow(label, sourcePlays, sourceContext = null) {
  if (!Array.isArray(sourcePlays) || sourcePlays.length === 0) {
    showToast(`No ${label} plays found in the current game plan.`, {
      type: "warning", duration: 3000,
    });
    return;
  }
  const ok = await showConfirm(
    `Add ${sourcePlays.length} ${label} play${sourcePlays.length === 1 ? "" : "s"} from the game plan to the script?`,
    { title: `Load ${label}`, icon: "🎯", confirmText: "Add" },
  );
  if (!ok) return;
  const targetSeparatorIndex = await pickTargetPeriodForAdd(sourcePlays.length);
  if (targetSeparatorIndex === null) return;
  saveScriptState();
  insertPlaysIntoPeriod(
    targetSeparatorIndex,
    sourcePlays.map((play) => createScriptPlayFromGamePlan(play,
      typeof sourceContext === "function" ? sourceContext(play) : (sourceContext || {}))),
  );
  renderScriptSoon();
  setScriptToolbarStatus(
    `Added ${sourcePlays.length} ${label} play${sourcePlays.length === 1 ? "" : "s"} to ${script[targetSeparatorIndex]?.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
  if (typeof confirmScriptHandoffPersistence === "function") {
    await confirmScriptHandoffPersistence(
      `Added ${sourcePlays.length} ${label} play${sourcePlays.length === 1 ? "" : "s"} to the Script.`,
    );
  }
}

async function loadGamePlanIntoScript() {
  if (typeof getGamePlanBoardSignatures !== "function" || !Array.isArray(plays)) {
    showToast("Game plan not ready.", { type: "error" });
    return;
  }
  const sigs = getGamePlanBoardSignatures();
  if (!sigs || sigs.size === 0) {
    showToast("Game plan board is empty for this opponent.", { type: "warning" });
    return;
  }
  // Pull from playbook so we get the freshest fields, not stale snapshots.
  const sourcePlays = plays.filter((p) => sigs.has(_gpPlaySignature(p)));
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  await _addGamePlanPlaysToScriptFlow(
    "game plan",
    sourcePlays,
    (play) => getGamePlanSourceContextForPlay(play, board),
  );
}

async function loadGamePlanJvIntoScript() {
  if (typeof getGamePlanFlaggedPlays !== "function") {
    showToast("Game plan not ready.", { type: "error" });
    return;
  }
  const flagged = getGamePlanFlaggedPlays("jv");
  if (!flagged.length) {
    showToast("No plays marked 🟡 JV in the game plan yet.", { type: "warning" });
    return;
  }
  // Prefer current playbook copies when sigs match.
  const sigs = new Set(flagged.map((p) => _gpPlaySignature(p)));
  const sourcePlays = Array.isArray(plays)
    ? plays.filter((p) => sigs.has(_gpPlaySignature(p)))
    : flagged;
  // Fall back to flagged snapshots for any sigs the playbook doesn't have.
  if (sourcePlays.length < flagged.length) {
    const havePlaybook = new Set(sourcePlays.map((p) => _gpPlaySignature(p)));
    flagged.forEach((p) => {
      if (!havePlaybook.has(_gpPlaySignature(p))) sourcePlays.push(p);
    });
  }
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  await _addGamePlanPlaysToScriptFlow(
    "JV",
    sourcePlays,
    (play) => getGamePlanSourceContextForPlay(play, board, { jv: true }),
  );
}

async function loadGamePlanBoxIntoScript(boxId) {
  if (!boxId) return;
  if (typeof _gpEnsureBoard !== "function") {
    showToast("Game plan not ready.", { type: "error" });
    return;
  }
  const board = _gpEnsureBoard();
  if (!board) {
    showToast("No game plan board for this opponent.", { type: "warning" });
    return;
  }
  const ordered = _gpBoxTransferPlays(board, boxId);
  if (!ordered.length) {
    showToast("That box is empty.", { type: "warning" });
    return;
  }
  const box = _gpGetBoardBoxes(board, { includeHidden: true }).find(({ id }) => id === boxId) || { id: boxId, label: boxId };
  const sourcePlays = ordered.map((play) => _gpExternalPlayCopy({
    ...play,
    ...findPlaybookSourceForPlay(play),
    personnelVariantId: play.personnelVariantId,
    _gpFlags: play._gpFlags,
  }));
  await _addGamePlanPlaysToScriptFlow(
    box.label,
    sourcePlays,
    { board, box },
  );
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
