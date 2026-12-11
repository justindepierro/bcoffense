// Script-specific delegated events extracted from app-events.js.
// Keeps global app-events focused on cross-module routing.

function wireScriptPeriodDrag(container) {
  if (!container) return;

  container.addEventListener("dragstart", (e) => {
    const el = e.target.closest("[data-drag]");
    if (!el || el.dataset.drag !== "periodStart") return;
    handlePeriodDragStart(e, el.dataset.periodId);
  });

  container.addEventListener("dragover", (e) => {
    const target = e.target.closest("[data-period-drop-id]");
    if (!target || !container.contains(target)) return;
    handlePeriodDragOver(e, target);
  });

  container.addEventListener("drop", (e) => {
    const target = e.target.closest("[data-period-drop-id]");
    if (!target || !container.contains(target)) return;
    if (handlePeriodDrop(e, target)) {
      e.stopImmediatePropagation();
    }
  });

  container.addEventListener("dragend", (e) => {
    const el = e.target.closest("[data-drag]");
    if (el?.dataset.drag === "periodStart") handlePeriodDragEnd();
  });
}

function initScriptEvents() {
  const scriptEl = document.getElementById("scriptPlays");
  if (scriptEl) {
    const SCRIPT_FIELD_DEBOUNCE_MS = 120;
    const scriptInputTimers = new WeakMap();
    const scriptInputItems = new WeakMap();
    const queueScriptFieldUpdate = (item, field, fn) => {
      let pending = scriptInputTimers.get(item);
      if (!pending) {
        pending = new Map();
        scriptInputTimers.set(item, pending);
      }
      clearTimeout(pending.get(field));
      pending.set(
        field,
        setTimeout(() => {
          pending.delete(field);
          // A reorder can move a row while the input debounce is pending.
          // Only the original row object can receive that edit.
          const currentIdx = script.indexOf(item);
          if (currentIdx >= 0) fn(currentIdx);
        }, SCRIPT_FIELD_DEBOUNCE_MS),
      );
    };
    const flushScriptFieldUpdate = (item, field) => {
      const pending = scriptInputTimers.get(item);
      if (!pending) return;
      clearTimeout(pending.get(field));
      pending.delete(field);
    };

    const scriptChangeFieldHandlers = {
      hash: ({ idx, el }) => updateHash(idx, el.value),
      defFront: ({ idx, el }) => updateDefField(idx, "defFront", el.value),
      defCoverage: ({ idx, el }) => updateDefField(idx, "defCoverage", el.value),
      defStunt: ({ idx, el }) => updateDefField(idx, "defStunt", el.value),
      defBlitz: ({ idx, el }) => updateDefField(idx, "defBlitz", el.value),
      shift: ({ idx, el }) => updateScriptCallField(idx, "shift", el.value),
      motion: ({ idx, el }) => updateScriptCallField(idx, "motion", el.value),
      reps: ({ idx, el }) => updateReps(idx, el.value),
      notes: ({ idx, el }) => updateNotes(idx, el.value),
      playerAssignment: ({ idx, el }) =>
        updateScriptPlayerAssignment(idx, el.dataset.slot, el.value),
      scriptSubPackage: ({ idx, el }) => applyScriptSubPackage(idx, el.value),
      bulkSelect: ({ idx }) => toggleBulkSelect(idx),
      periodColor: ({ idx, el }) => updatePeriodColor(idx, el),
      periodLabel: ({ idx, el }) => updatePeriodLabel(idx, el.value, false),
      periodNotes: ({ idx, el }) => updatePeriodNotes(idx, el.value, false),
      periodMinutes: ({ idx, el }) => updatePeriodMinutes(idx, el),
    };

    const scriptLiveFieldHandlers = {
      notes: ({ idx, el }) => updateNotes(idx, el.value),
      defFront: ({ idx, el }) => updateDefField(idx, "defFront", el.value),
      defCoverage: ({ idx, el }) => updateDefField(idx, "defCoverage", el.value),
      defStunt: ({ idx, el }) => updateDefField(idx, "defStunt", el.value),
      defBlitz: ({ idx, el }) => updateDefField(idx, "defBlitz", el.value),
      shift: ({ idx, el }) => updateScriptCallField(idx, "shift", el.value),
      motion: ({ idx, el }) => updateScriptCallField(idx, "motion", el.value),
      periodLabel: ({ idx, el }) => updatePeriodLabel(idx, el.value, true),
      periodNotes: ({ idx, el }) => updatePeriodNotes(idx, el.value, true),
    };

    scriptEl.addEventListener("click", (e) => {
      const el = e.target.closest("[data-action]");
      if (!el) return;
      const action = el.dataset.action;
      const idx = parseInt(el.dataset.idx, 10);
      const rawDir = el.dataset.dir;
      const dir = parseInt(rawDir, 10);
      switch (action) {
        case "openScriptPresentation":
          traceAppAction("script row open presentation", el, { idx });
          openScriptPresentation(idx, { trigger: el });
          break;
        case "openScriptMoveMenu":
          openScriptMoveMenu(e, idx);
          break;
        case "openScriptPersonnelOverrideModal":
          openScriptPersonnelOverrideModal(idx);
          break;
        case "openScriptCallOverrideModal":
          openScriptCallOverrideModal(idx);
          break;
        case "openScriptPeriodColorPalette":
          openScriptPeriodColorPalette(idx, el);
          break;
        case "movePlay":
          movePlay(idx, Number.isNaN(dir) ? rawDir : dir);
          break;
        case "movePlayToPeriod":
          movePlayToPeriod(idx);
          break;
        case "removeFromScript":
          removeFromScript(idx, el.closest(".script-row-actions") ? ".script-row-actions > summary" : undefined);
          break;
        case "duplicatePlay":
          duplicatePlay(idx, ".script-row-actions > summary");
          break;
        case "togglePeriodCollapse":
          togglePeriodCollapse(el.dataset.periodId);
          break;
        case "movePeriod":
          movePeriod(idx, dir);
          break;
        case "duplicatePeriod":
          duplicatePeriod(idx);
          break;
        case "savePeriodAsTemplate":
          savePeriodAsTemplate(idx);
          break;
        case "togglePeriodProtection":
          togglePeriodProtection(idx, el);
          break;
        case "showPeriodPersonnel":
          setPeriodPersonnelVisibility(idx, true);
          break;
        case "hidePeriodPersonnel":
          setPeriodPersonnelVisibility(idx, false);
          break;
        case "selectPeriodPlays":
          selectPeriodPlays(idx);
          break;
        case "openPeriodReorderModal":
          openPeriodReorderModal(idx, el);
          break;
        case "sortPeriod":
          sortPeriod(idx);
          break;
        case "reversePeriod":
          reversePeriod(idx, el);
          break;
        case "openSmartScriptForPeriod":
          openSmartScriptForPeriod(idx, el);
          break;
        case "applyPreferredForPeriod":
          applyPreferredForPeriod(idx);
          break;
        case "pushPeriodToCallSheet":
          pushPeriodToCallSheet(idx, el);
          break;
        case "promoteScriptDepthPlayer":
          promoteScriptDepthPlayer(idx, el.dataset.slot, el.dataset.playerId);
          break;
        case "resetScriptPlayerOverrides":
          resetScriptPlayerOverrides(idx);
          break;
        case "importFromCallSheet":
          importFromCallSheet(idx, el);
          break;
        case "copyPeriodAsText":
          copyPeriodAsText(idx);
          break;
        default:
          return;
      }
      e.stopPropagation();
    });

    // Field View: tapping a play card (not a button/input) opens the play
    // presentation so a coach can pull it up when a player has a question.
    scriptEl.addEventListener("click", (e) => {
      const scriptPanel = document.getElementById("script");
      if (!scriptPanel || scriptPanel.dataset.controlsMode !== "field") return;
      if (e.target.closest("button, a, input, select, textarea, [data-action]")) return;
      const card = e.target.closest(".script-item:not(.period-header)");
      if (!card) return;
      const idx = parseInt(card.dataset.idx, 10);
      if (Number.isNaN(idx)) return;
      if (typeof openScriptPresentation === "function") {
        openScriptPresentation(idx, { trigger: card.querySelector(".script-present-btn") });
      }
    });

    scriptEl.addEventListener("change", (e) => {
      const el = e.target;
      const field = el.dataset.field;
      if (!field) return;
      const item = scriptInputItems.get(el) || script[parseInt(el.dataset.idx, 10)];
      const idx = item ? script.indexOf(item) : -1;
      if (idx < 0) return;
      flushScriptFieldUpdate(item, field);
      const handler = scriptChangeFieldHandlers[field];
      if (!handler) return;
      handler({ idx, el });
    });

    scriptEl.addEventListener("input", (e) => {
      const el = e.target;
      const field = el.dataset.field;
      if (!field) return;
      const idx = parseInt(el.dataset.idx, 10);
      if (Number.isNaN(idx)) return;

      const isBulkContext = isScriptBulkEditRow(idx);

      if (
        isBulkContext &&
        ["notes", "defFront", "defCoverage", "defStunt", "defBlitz", "shift", "motion"].includes(field)
      ) {
        return;
      }

      const handler = scriptLiveFieldHandlers[field];
      const item = script[idx];
      if (!handler || !item) return;
      // Chromium can dispatch the final change while replacing an input.
      // That event still belongs to the row where the typing began.
      scriptInputItems.set(el, item);
      queueScriptFieldUpdate(item, field, (currentIdx) => {
        handler({ idx: currentIdx, el });
        if (el.isConnected) return;
        const replacement = scriptEl.querySelector(`[data-field="${field}"][data-idx="${currentIdx}"]`);
        if (replacement) replacement.value = el.value;
      });
    });

    scriptEl.addEventListener("dragstart", (e) => {
      const el = e.target.closest("[data-drag]");
      if (!el) return;
      if (el.dataset.drag === "periodStart") {
        handlePeriodDragStart(e, el.dataset.periodId);
      } else if (el.dataset.drag === "scriptStart") {
        handleScriptDragStart(e, parseInt(el.dataset.idx, 10));
      }
    });

    scriptEl.addEventListener("dragend", (e) => {
      const el = e.target.closest("[data-drag]");
      if (!el) return;
      if (el.dataset.drag === "periodStart") handlePeriodDragEnd();
      else handleDragEnd(e);
    });

    scriptEl.addEventListener("dragover", (e) => {
      const target = e.target.closest("[data-period-drop-id]");
      if (!target || !scriptEl.contains(target)) return;
      handlePeriodDragOver(e, target);
    });

    scriptEl.addEventListener("drop", (e) => {
      const target = e.target.closest("[data-period-drop-id]");
      if (!target || !scriptEl.contains(target)) return;
      if (handlePeriodDrop(e, target)) {
        e.stopImmediatePropagation();
      }
    });

    scriptEl.addEventListener("contextmenu", (e) => {
      const playEl = e.target.closest(".script-item:not(.period-header)");
      if (!playEl) return;
      const idx = parseInt(playEl.dataset.idx, 10);
      if (isNaN(idx) || !script[idx] || script[idx].isSeparator) return;
      e.preventDefault();
      _showScriptPlayContextMenu(e, idx);
    });
  }

  wireScriptPeriodDrag(document.getElementById("scriptTimeline"));

  const availEl = document.getElementById("availablePlays");
  if (availEl) {
    availEl.addEventListener("click", (e) => {
      const el = e.target.closest("[data-action]");
      if (!el) return;
      if (el.dataset.action === "openAvailableAddMenu") {
        openAvailableAddMenu(e, parseInt(el.dataset.idx, 10));
        e.stopPropagation();
        return;
      }
      if (el.dataset.action === "addToScript") {
        addToScript(parseInt(el.dataset.idx, 10));
        e.stopPropagation();
      }
    });

    availEl.addEventListener("change", (e) => {
      if (e.target.dataset.field === "availableSelect") {
        toggleAvailablePlaySelect(parseInt(e.target.dataset.idx, 10), e.target.checked);
      }
    });

    availEl.addEventListener("dragstart", (e) => {
      const el = e.target.closest("[data-drag]");
      if (el && el.dataset.drag === "availStart") {
        handleDragStart(e, parseInt(el.dataset.idx, 10));
      }
    });
  }
}

window.initScriptEvents = initScriptEvents;
