const bulkSelectedRows = new Set();
let scriptKeyboardShortcutsInitialized = false;

function getScriptRowIndices(rows = bulkSelectedRows) {
  const indices = [];
  if (!rows.size) return indices;
  script.forEach((item, index) => {
    if (!item.isSeparator && rows.has(item)) indices.push(index);
  });
  return indices;
}

function isScriptBulkEditRow(index) {
  return bulkSelectedRows.size > 1 && bulkSelectedRows.has(script[index]);
}

function toggleBulkSelect(index) {
  const play = script[index];
  if (!play || play.isSeparator) return;
  const playLabel = getScriptPlaySummaryText(play);
  if (bulkSelectedRows.delete(play)) {
    announceScriptA11y(`${playLabel} deselected`);
  } else {
    bulkSelectedRows.add(play);
    announceScriptA11y(`${playLabel} selected`);
  }
  updateBulkSelectUI();
}

function selectAllScriptItems() {
  setAllScriptRowsSelected(document.getElementById("bulkSelectAll")?.checked);
}

function setAllScriptRowsSelected(checked) {
  bulkSelectedRows.clear();
  if (checked) script.forEach((item) => { if (!item.isSeparator) bulkSelectedRows.add(item); });
  updateBulkSelectUI();
  announceScriptA11y(checked ? `Selected all ${bulkSelectedRows.size} plays` : "Cleared script selection");
}

function selectPeriodPlays(separatorIndex) {
  const periodPlays = [];
  for (let index = separatorIndex + 1; index < script.length; index++) {
    if (script[index].isSeparator) break;
    periodPlays.push(script[index]);
  }
  if (!periodPlays.length) return;

  const allSelected = periodPlays.every((play) => bulkSelectedRows.has(play));

  if (allSelected) {
    periodPlays.forEach((play) => bulkSelectedRows.delete(play));
    announceScriptA11y(`Cleared selection for ${script[separatorIndex].label || "period"}`);
  } else {
    periodPlays.forEach((play) => bulkSelectedRows.add(play));
    announceScriptA11y(
      `Selected ${periodPlays.length} plays in ${script[separatorIndex].label || "period"}`,
    );
  }

  updateBulkSelectUI();
}

function updateBulkSelectUI() {
  const currentRows = new Set(script.filter((item) => !item.isSeparator));
  for (const item of bulkSelectedRows) {
    if (!currentRows.has(item)) bulkSelectedRows.delete(item);
  }
  document.querySelectorAll(".bulk-select-cb").forEach((checkbox) => {
    const index = parseInt(checkbox.dataset.index, 10);
    const isSelected = bulkSelectedRows.has(script[index]);
    checkbox.checked = isSelected;
    checkbox.closest(".script-item")?.classList.toggle("bulk-selected", isSelected);
  });

  const selectAll = document.getElementById("bulkSelectAll");
  const playCount = currentRows.size;
  const count = bulkSelectedRows.size;
  if (selectAll) {
    selectAll.checked = count === playCount && playCount > 0;
    selectAll.indeterminate = count > 0 && count < playCount;
  }

  const indicator = document.getElementById("bulkEditIndicator");
  if (indicator) {
    if (count > 0) {
      indicator.classList.add("active");
      indicator.textContent = `${count} selected`;
    } else {
      indicator.classList.remove("active");
      indicator.textContent = "";
    }
  }
}

function applyBulkEdit(field, value) {
  const indices = getScriptRowIndices();
  if (indices.length <= 1) return false;

  saveScriptState();
  indices.forEach((index) => { script[index][field] = value; });

  clearBulkSelection();
  requestRenderScript();
  return true;
}

function clearBulkSelection() {
  bulkSelectedRows.clear();
  updateBulkSelectUI();
  announceScriptA11y("Selection cleared");
}

function getScriptReorderDisplayLabel(play, orderIndex) {
  const prefix = `${orderIndex + 1}.`;
  const summary = getScriptPlaySummaryText(play);
  const meta = [play.type, play.hash, play.tempo].filter(Boolean).join(" • ");
  return `${prefix} ${summary}${meta ? ` — ${meta}` : ""}`;
}

function openPlayReorderModal(startIndex, endIndex, title, successMessage, { returnFocus, afterRender } = {}) {
  const sliceStart = Math.max(0, startIndex);
  const sliceEnd = Math.min(script.length, endIndex);
  const playsToReorder = script
    .slice(sliceStart, sliceEnd)
    .filter((item) => item && !item.isSeparator);

  if (playsToReorder.length < 2) {
    setScriptToolbarStatus("Need at least 2 plays to reorder", "error");
    return;
  }

  const reorderEntries = playsToReorder.map((play, index) => ({
    label: getScriptReorderDisplayLabel(play, index),
    play,
  }));

  showReorderModal(reorderEntries.map((entry) => entry.label), {
    title,
    note: "Drag plays into the exact order you want, then apply the new sequence.",
    saveLabel: "✅ Apply Order",
    returnFocus,
    onSave(order) {
      const currentStart = script.indexOf(playsToReorder[0]);
      if (currentStart < 0 || playsToReorder.some((play, index) => script[currentStart + index] !== play)) {
        setScriptToolbarStatus("The plays changed. Reopen Reorder to review their latest order.", "error");
        return;
      }
      const reorderedPlays = order
        .map((label) => {
          const originalIndex = parseInt(label, 10) - 1;
          return reorderEntries[originalIndex]?.play;
        })
        .filter(Boolean);
      if (reorderedPlays.every((play, index) => play === playsToReorder[index])) return;
      saveScriptState();
      script.splice(currentStart, playsToReorder.length, ...reorderedPlays);
      requestRenderScript();
      if (afterRender) requestAnimationFrame(afterRender);
      setScriptToolbarStatus(successMessage, "success", AUTOSAVE_DEBOUNCE_MS);
    },
  });
}

function openPeriodReorderModal(separatorIndex, trigger) {
  const sepIdx = parseInt(separatorIndex, 10);
  const separator = script[sepIdx];
  if (!separator || !separator.isSeparator) return;

  let endIndex = sepIdx + 1;
  while (endIndex < script.length && !script[endIndex].isSeparator) endIndex++;

  const periodLabel = separator.label || "Period";
  const afterRender = trigger?.closest(".period-tools-menu") ? () => {
    const periodId = getPeriodSelectorId(separator.id);
    document.querySelector(`#scriptPlays [data-separator-id="${periodId}"] .period-tools-menu > summary`)?.focus({ preventScroll: true });
  } : undefined;
  openPlayReorderModal(
    sepIdx + 1,
    endIndex,
    `Reorder ${periodLabel}`,
    `${periodLabel} reordered`,
    { returnFocus: trigger, afterRender },
  );
}

async function openScriptReorderModal() {
  const periodChoices = script
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item?.isSeparator)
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
        sublabel: `${playCount} plays`,
        value: index,
      };
    })
    .filter((choice) => !choice.sublabel.startsWith("0 plays"));

  if (!periodChoices.length) {
    openPlayReorderModal(0, script.length, "Reorder Script", "Script reordered");
    return;
  }

  if (periodChoices.length === 1) {
    openPeriodReorderModal(periodChoices[0].value);
    return;
  }

  const selectedPeriod = await showListPicker(
    "Choose the period you want to reorder.",
    periodChoices,
    { title: "🗂️ Reorder Plays", icon: "🗂️" },
  );

  if (selectedPeriod === null) return;
  // showListPicker completes its visual close and restores its trigger focus
  // after a short transition. Let that teardown finish before the managed
  // reorder layer captures focus, otherwise the picker can steal focus back
  // from the new dialog in a multi-period Script flow.
  await new Promise((resolve) => setTimeout(resolve, 210));
  openPeriodReorderModal(selectedPeriod);
}

// Color operations also change the team print scheme. Keep that metadata on
// the bounded history snapshots without changing ordinary Script history.
const scriptColorSchemeHistory = new WeakMap();

function undoScript() {
  endScriptEditHistoryWindow();
  const previousState = historyManager.undo("script", script);
  if (previousState) applyScriptHistoryState(previousState, historyManager.script.future.at(-1));
}

function redoScript() {
  endScriptEditHistoryWindow();
  const futureState = historyManager.redo("script", script);
  if (futureState) applyScriptHistoryState(futureState, historyManager.script.past.at(-1));
}

function getUniqueScriptRowsById(rows) {
  const byId = new Map();
  for (const item of rows) {
    if (item.isSeparator || item.id == null || item.id === "") continue;
    byId.set(item.id, byId.has(item.id) ? null : item);
  }
  return byId;
}

function applyScriptHistoryState(state, reverseState) {
  const colorScheme = scriptColorSchemeHistory.get(state);
  if (colorScheme !== undefined) {
    scriptColorSchemeHistory.set(reverseState, getActiveColorPreset()?.id || "");
    setScriptColorSchemePreference(colorScheme);
  }
  if (bulkSelectedRows.size) {
    const currentById = getUniqueScriptRowsById(script);
    const restoredById = getUniqueScriptRowsById(state);
    const selected = [...bulkSelectedRows];
    bulkSelectedRows.clear();
    for (const row of selected) {
      if (currentById.get(row.id) !== row) continue;
      const restored = restoredById.get(row.id);
      if (restored) bulkSelectedRows.add(restored);
    }
  }
  script = state;
  markScriptDirty();
  scheduleScriptAutosave();
  requestRenderScript();
}

function initScriptKeyboard() {
  const container = document.getElementById("scriptPlays");
  if (!container) return;

  container.setAttribute("tabindex", "0");

  function isTypingTarget(target) {
    return (
      (target instanceof HTMLInputElement && !["checkbox", "radio"].includes(target.type)) ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target?.isContentEditable
    );
  }

  function isScriptTabActive() {
    if (typeof currentActiveTab === "string") {
      return currentActiveTab === "script";
    }

    const tabPanel = document.getElementById("script");
    return !tabPanel?.classList.contains("hidden");
  }

  function getFocusedPeriodIndex(target) {
    if (!(target instanceof Element)) return null;
    const wrapper = target.closest(".period-header-wrapper");
    if (!wrapper) return null;
    const periodIndex = parseInt(wrapper.dataset.periodIndex || "", 10);
    return Number.isInteger(periodIndex) ? periodIndex : null;
  }

  function runPeriodKeyboardShortcut(periodIndex, key) {
    const separator = script[periodIndex];
    if (!separator || !separator.isSeparator) return false;

    const periodLabel = separator.label || "Period";
    switch (key) {
      case "s":
        selectPeriodPlays(periodIndex);
        setScriptToolbarStatus(`${periodLabel} selection updated`, "success");
        return true;
      case "m":
        openPeriodReorderModal(periodIndex);
        return true;
      case "o":
        sortPeriod(periodIndex);
        return true;
      case "r":
        reversePeriod(periodIndex);
        return true;
      case "p":
        applyPreferredForPeriod(periodIndex);
        return true;
      default:
        return false;
    }
  }

  container.addEventListener("keydown", (event) => {
    const target = event.target;
    const targetIsTyping = isTypingTarget(target);

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      if (targetIsTyping) return;
      event.preventDefault();
      setAllScriptRowsSelected(true);
      showToast(`Selected ${getScriptMoveSelectionCountLabel(bulkSelectedRows.size)}`);
      return;
    }

    if (event.key === "Escape" && bulkSelectedRows.size > 0) {
      event.preventDefault();
      clearBulkSelection();
      showToast("Selection cleared");
      announceScriptA11y("Selection cleared");
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      if (!targetIsTyping && bulkSelectedRows.size > 0) {
        const selectedRows = new Set(bulkSelectedRows);
        event.preventDefault();
        showConfirm(`Delete ${selectedRows.size} selected play${selectedRows.size === 1 ? "" : "s"}?`, {
          title: "Delete Plays",
          icon: "🗑️",
          confirmText: "Delete",
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          const indices = getScriptRowIndices(selectedRows);
          if (indices.length !== selectedRows.size) {
            setScriptToolbarStatus("The selected plays changed. Review the script before deleting.", "error");
            return;
          }
          saveScriptState();
          for (const index of indices.reverse()) script.splice(index, 1);
          selectedRows.forEach((row) => bulkSelectedRows.delete(row));
          requestRenderScript();
          container.focus({ preventScroll: true });
        });
      }
    }
  });

  ["scriptSearchBox", "scriptSearchPlay"].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value) {
        event.preventDefault();
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (id === "scriptSearchBox") filterScriptItems();
        else {
          filterScriptPlays();
          if (typeof syncScriptSearchClearButton === "function") {
            syncScriptSearchClearButton();
          }
        }
      }
    });
  });

  if (scriptKeyboardShortcutsInitialized) return;
  scriptKeyboardShortcutsInitialized = true;

  document.addEventListener("keydown", (event) => {
    if (!isScriptTabActive()) return;
    if (isTypingTarget(event.target)) return;

    const key = event.key.toLowerCase();

    if ((event.ctrlKey || event.metaKey) && event.shiftKey && key === "a") {
      event.preventDefault();
      setAllScriptRowsSelected(true);
      showToast(`Selected ${getScriptMoveSelectionCountLabel(bulkSelectedRows.size)}`);
      return;
    }

    if (event.key === "Escape" && bulkSelectedRows.size > 0) {
      event.preventDefault();
      clearBulkSelection();
      showToast("Selection cleared");
      announceScriptA11y("Selection cleared");
      return;
    }

    if (!(event.altKey && event.shiftKey)) return;

    if (key === "c") {
      event.preventDefault();
      collapseAllPeriods();
      setScriptToolbarStatus("All periods collapsed", "success");
      announceScriptA11y("All periods collapsed");
      return;
    }

    if (key === "e") {
      event.preventDefault();
      expandAllPeriods();
      setScriptToolbarStatus("All periods expanded", "success");
      announceScriptA11y("All periods expanded");
      return;
    }

    const periodIndex = getFocusedPeriodIndex(event.target);
    if (periodIndex === null) return;

    if (runPeriodKeyboardShortcut(periodIndex, key)) {
      event.preventDefault();
    }
  });
}
/**
 * Capture the rows named by the menu before another render can reorder them.
 */
function getScriptMoveSelection(play) {
  return new Set(bulkSelectedRows.has(play)
    ? script.filter((item) => bulkSelectedRows.has(item))
    : [play]);
}

function getScriptMoveSelectionCountLabel(count) {
  return `${count} play${count === 1 ? "" : "s"}`;
}

function focusScriptRowControl(play, selector) {
  const container = document.getElementById("scriptPlays");
  const index = script.indexOf(play);
  const control = index < 0 ? null : container?.querySelector(`[data-drag="scriptStart"][data-idx="${index}"] ${selector}`);
  (control || container)?.focus({ preventScroll: true });
}

function getScriptMoveSelectionPeriodIndex(indices) {
  if (!indices.length) return -1;
  const firstPeriodIndex = findOwningPeriodIndex(indices[0]);
  return indices.every((idx) => findOwningPeriodIndex(idx) === firstPeriodIndex)
    ? firstPeriodIndex
    : -1;
}

function moveScriptSelectionWithinPeriod(indices, direction) {
  const sortedIndices = [...indices].sort((a, b) => a - b);
  if (!sortedIndices.length) return false;

  const periodIndex = getScriptMoveSelectionPeriodIndex(sortedIndices);
  if (periodIndex < 0) return false;

  const { lowerBound, upperBound } = getPlayMoveBounds(sortedIndices[0]);
  const selectedSet = new Set(sortedIndices);
  const periodIndices = [];
  const periodItems = [];

  for (let idx = lowerBound; idx <= upperBound; idx++) {
    periodIndices.push(idx);
    periodItems.push(script[idx]);
  }

  const selectedFlags = periodIndices.map((idx) => selectedSet.has(idx));
  const selectedItems = [];
  const unselectedItems = [];

  periodItems.forEach((item, itemIndex) => {
    if (selectedFlags[itemIndex]) selectedItems.push(item);
    else unselectedItems.push(item);
  });

  let nextPeriodItems = [...periodItems];
  if (direction === "top") {
    if (selectedFlags.every((isSelected, idx) => !isSelected || idx < selectedItems.length)) {
      return false;
    }
    nextPeriodItems = [...selectedItems, ...unselectedItems];
  } else if (direction === "bottom") {
    if (
      selectedFlags.every(
        (isSelected, idx) => !isSelected || idx >= periodItems.length - selectedItems.length,
      )
    ) {
      return false;
    }
    nextPeriodItems = [...unselectedItems, ...selectedItems];
  } else if (Number(direction) === -1) {
    if (selectedFlags[0]) return false;
    for (let idx = 1; idx < nextPeriodItems.length; idx++) {
      if (selectedFlags[idx] && !selectedFlags[idx - 1]) {
        [nextPeriodItems[idx - 1], nextPeriodItems[idx]] = [
          nextPeriodItems[idx],
          nextPeriodItems[idx - 1],
        ];
        [selectedFlags[idx - 1], selectedFlags[idx]] = [
          selectedFlags[idx],
          selectedFlags[idx - 1],
        ];
      }
    }
  } else if (Number(direction) === 1) {
    if (selectedFlags[selectedFlags.length - 1]) return false;
    for (let idx = nextPeriodItems.length - 2; idx >= 0; idx--) {
      if (selectedFlags[idx] && !selectedFlags[idx + 1]) {
        [nextPeriodItems[idx], nextPeriodItems[idx + 1]] = [
          nextPeriodItems[idx + 1],
          nextPeriodItems[idx],
        ];
        [selectedFlags[idx], selectedFlags[idx + 1]] = [
          selectedFlags[idx + 1],
          selectedFlags[idx],
        ];
      }
    }
  } else {
    return false;
  }

  if (nextPeriodItems.every((item, idx) => item === periodItems[idx])) return false;

  saveScriptState();
  nextPeriodItems.forEach((item, idx) => {
    script[periodIndices[idx]] = item;
  });
  requestRenderScript();
  return true;
}

function moveScriptSelectionToPeriodIndex(indices, targetSeparatorIndex) {
  const sortedIndices = [...indices].sort((a, b) => a - b);
  const selectedPlays = sortedIndices
    .map((idx) => script[idx])
    .filter((play) => play && !play.isSeparator);
  const targetSeparator = script[targetSeparatorIndex];
  if (!selectedPlays.length || !targetSeparator?.isSeparator) return false;

  const targetAlreadyOwnsAll = sortedIndices.every(
    (idx) => findOwningPeriodIndex(idx) === targetSeparatorIndex,
  );
  if (targetAlreadyOwnsAll) return false;

  saveScriptState();
  for (let idx = sortedIndices.length - 1; idx >= 0; idx--) {
    script.splice(sortedIndices[idx], 1);
  }

  const removedBeforeTarget = sortedIndices.filter((idx) => idx < targetSeparatorIndex).length;
  const adjustedTargetSeparatorIndex = targetSeparatorIndex - removedBeforeTarget;
  let insertAt = adjustedTargetSeparatorIndex + 1;
  while (insertAt < script.length && !script[insertAt].isSeparator) insertAt++;

  script.splice(insertAt, 0, ...selectedPlays);
  requestRenderScript();
  return true;
}

async function moveScriptSelectionToPeriod(rows, openingPlay, trigger) {
  const indices = getScriptRowIndices(rows);
  if (indices.length !== rows.size) return;
  const currentPeriodIndex = getScriptMoveSelectionPeriodIndex(indices);
  const periodChoices = getScriptPeriodChoices(currentPeriodIndex).map((choice) => ({
    ...choice,
    value: script[choice.value],
  }));
  if (!periodChoices.length) {
    setScriptToolbarStatus("Need another period before moving this selection", "error");
    return;
  }

  const selectionLabel = getScriptMoveSelectionCountLabel(rows.size);
  const target = await showListPicker(
    `Choose the period that should receive ${selectionLabel}.`,
    periodChoices,
    { title: "↔ Move Selection To Period", icon: "↔", returnFocus: trigger },
  );

  if (!target) return;
  const currentIndices = getScriptRowIndices(rows);
  if (currentIndices.length !== rows.size || !moveScriptSelectionToPeriodIndex(currentIndices, script.indexOf(target))) {
    setScriptToolbarStatus("Could not move that selection to the chosen period", "error");
    return;
  }

  requestAnimationFrame(() => focusScriptRowControl(openingPlay, ".script-move-menu-btn"));
  setScriptToolbarStatus(
    `Moved ${selectionLabel} to ${target.label || "selected period"}`,
    "success",
    AUTOSAVE_DEBOUNCE_MS,
  );
}

function openScriptMoveMenu(event, index) {
  const play = script[index];
  if (!play || play.isSeparator) return;

  const trigger = event.target.closest(".script-move-menu-btn");
  const rows = getScriptMoveSelection(play);
  const indices = getScriptRowIndices(rows);
  const selectionLabel = getScriptMoveSelectionCountLabel(rows.size);
  const sharedPeriodIndex = getScriptMoveSelectionPeriodIndex(indices);
  const { lowerBound, upperBound } = getPlayMoveBounds(indices[0]);
  const atTop = indices.every((idx, offset) => idx === lowerBound + offset);
  const atBottom = indices.every((idx, offset) => idx === upperBound - indices.length + offset + 1);
  const moves = [
    { icon: "⤒", title: "to top", direction: "top", unavailable: atTop },
    { icon: "▲", title: "up", direction: -1, unavailable: indices[0] === lowerBound },
    { icon: "▼", title: "down", direction: 1, unavailable: indices.at(-1) === upperBound },
    { icon: "⤓", title: "to bottom", direction: "bottom", unavailable: atBottom },
  ];
  const menuItems = [
    {
      label: `↔ Move ${selectionLabel} to another period`,
      action: () => moveScriptSelectionToPeriod(rows, play, trigger),
      disabled: !getScriptPeriodChoices(sharedPeriodIndex).length,
    },
    { separator: true },
    ...moves.map(({ icon, title, direction, unavailable }) => ({
      label: `${icon} Move ${selectionLabel} ${title}`,
      action: () => {
        const current = getScriptRowIndices(rows);
        if (current.length !== rows.size || !moveScriptSelectionWithinPeriod(current, direction)) {
          setScriptToolbarStatus(`Could not move that selection ${title}`, "error");
          return;
        }
        setScriptToolbarStatus(
          `Moved ${selectionLabel} ${title}`,
          "success",
          AUTOSAVE_DEBOUNCE_MS,
        );
      },
      disabled: sharedPeriodIndex < 0 || unavailable,
    })),
  ];

  const menu = document.createElement("div");
  menu.className = "cs-context-menu script-move-menu";
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-label", "Move options");
  menuItems.forEach((item) => {
    if (item.separator) {
      const divider = document.createElement("div");
      divider.className = "cs-ctx-divider";
      menu.appendChild(divider);
      return;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = item.danger ? "cs-ctx-item cs-ctx-clear" : "cs-ctx-item";
    button.textContent = item.label;
    button.disabled = Boolean(item.disabled);
    button.addEventListener("click", () => {
      menu.remove();
      focusScriptRowControl(play, ".script-move-menu-btn");
      item.action();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) focusScriptRowControl(play, ".script-move-menu-btn");
      });
    });
    menu.appendChild(button);
  });

  const anchor = trigger?.getBoundingClientRect();
  const position = anchor && event.detail === 0
    ? { clientX: anchor.left, clientY: anchor.bottom, preventDefault: () => event.preventDefault() }
    : event;
  showContextMenu(position, menu, ".cs-context-menu", {
    initialFocus: "button:not(:disabled)",
    onEscape: () => focusScriptRowControl(play, ".script-move-menu-btn"),
  });
}

/**
 * Toggle a single available-play row's bulk-select checkbox.
 * Wired through app-events.js change delegation on #availablePlays.
 */
function toggleAvailablePlaySelect(playIndex, checked) {
  const entry = currentFilteredPlayEntries.find((candidate) => candidate.playIdx === playIndex);
  if (!entry) return;
  if (checked) selectedAvailablePlays.set(playIndex, entry);
  else selectedAvailablePlays.delete(playIndex);
  renderAvailablePlays();
}
