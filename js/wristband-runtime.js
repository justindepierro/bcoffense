function showWristbandCardActions(event, index, opener) {
  const card = wristbandCards[index];
  if (!card) return;
  const menu = document.createElement("div");
  menu.className = "cs-context-menu";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Wristband card actions");
  const items = [
    { icon: "pencil", label: "Rename Card", action: (cardIndex) => renameCard(cardIndex) },
    { icon: "file-pencil", label: "Edit Description", action: (cardIndex) => editCardDescription(cardIndex) },
    { icon: "arrows-sort", label: "Reorder Cards", disabled: wristbandCards.length < 2,
      action: () => reorderWristbandCards(opener, card) },
  ];

  if (opener?.closest(".wb-preview-fullscreen") && index === currentCardIndex) {
    items.push(
      { icon: "copy", label: "Duplicate Card", disabled: wristbandCards.length >= MAX_CARDS, action: duplicateCard },
      { icon: "trash", label: "Remove Card", disabled: wristbandCards.length < 2, action: removeCurrentCard },
    );
  }
  items.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cs-ctx-item";
    button.innerHTML = `${communicationIcon(item.icon)} <span>${escapeHtml(item.label)}</span>`;
    button.disabled = Boolean(item.disabled);
    button.addEventListener("click", () => {
      menu.remove();
      restoreWristbandCardActionFocus(opener, card);
      const cardIndex = wristbandCards.indexOf(card);
      if (cardIndex >= 0) item.action(cardIndex);
    });
    menu.appendChild(button);
  });

  showContextMenu(event, menu, ".cs-context-menu", {
    initialFocus: "button",
    onEscape: () => restoreWristbandCardActionFocus(opener, card),
  });
}

function openWristbandCardActions() {
  const opener = document.getElementById("wbCardActions");
  if (!opener) return;
  const bounds = opener.getBoundingClientRect();
  showWristbandCardActions({
    clientX: bounds.left,
    clientY: bounds.bottom,
    preventDefault() {},
  }, currentCardIndex, opener);
}

document.addEventListener("DOMContentLoaded", () => {
  _initBatchBarSwatches();

  const grid = document.getElementById("wristbandGrid");
  if (grid) {
    grid.addEventListener("click", (e) => {
      if (e.ctrlKey) return;
      // The related-play buttons act on their own; they must not open the editor.
      if (e.target.closest(".wb-cell-relate")) return;
      const cell = e.target.closest("[data-drag='wbCell']");
      if (!cell) {
        if (typeof traceWristbandAction === "function") {
          traceWristbandAction("grid click outside cell", {
            action: "wristbandGridClick",
            targetTag: e.target?.tagName || "",
            targetClassName: String(e.target?.className || "").slice(0, 120),
          });
        }
        return;
      }
      const cardIdx = parseInt(cell.dataset.card, 10);
      const cellIdx = parseInt(cell.dataset.cellIdx, 10);
      if (typeof traceWristbandAction === "function") {
        traceWristbandAction("grid cell click", {
          action: "wristbandGridClick",
          cardIdx,
          cellIdx,
          shiftKey: e.shiftKey,
          selectionMode: wbSelectionMode,
        });
      }

      if (e.shiftKey || wbSelectionMode) {
        e.preventDefault();
        toggleBatchSelect(cardIdx, cellIdx);
        return;
      }

      openCellPopup(cardIdx, cellIdx, e);
    });

    grid.addEventListener("contextmenu", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (!cell) return;
      e.preventDefault();
      const cardIdx = parseInt(cell.dataset.card, 10);
      const cellIdx = parseInt(cell.dataset.cellIdx, 10);
      openCellPopup(cardIdx, cellIdx, e);
    });

    grid.addEventListener("dragstart", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (cell) handleCellDragStart(e, cell);
    });

    grid.addEventListener("dragover", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (cell) handleCellDragOver(e, cell);
    });

    grid.addEventListener("dragleave", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (cell) handleCellDragLeave(e, cell);
    });

    grid.addEventListener("drop", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (cell) handleCellDrop(e, cell);
    });

    grid.addEventListener("dragend", clearWristbandCellDrag);
  }

  document.body.addEventListener("dragstart", (e) => {
    const el = e.target.closest("[data-drag='wbSort']");
    if (el) handleSortDragStart(e, parseInt(el.dataset.idx, 10));
  });
  document.body.addEventListener("dragover", (e) => {
    const el = e.target.closest("[data-drag='wbSort']");
    if (el) handleSortDragOver(e);
  });
  document.body.addEventListener("drop", (e) => {
    const el = e.target.closest("[data-drag='wbSort']");
    if (el) handleSortDrop(e, parseInt(el.dataset.idx, 10));
  });
  document.body.addEventListener("dragend", (e) => {
    const el = e.target.closest("[data-drag='wbSort']");
    if (el) handleSortDragEnd(e);
  });

  const cardTabsEl = document.getElementById("cardTabs");
  if (cardTabsEl) {
    cardTabsEl.addEventListener("dblclick", (e) => {
      const tab = e.target.closest(".card-tab");
      if (tab && tab.dataset.idx !== undefined) {
        renameCard(parseInt(tab.dataset.idx, 10));
      }
    });

    cardTabsEl.addEventListener("contextmenu", (e) => {
      const tab = e.target.closest(".card-tab");
      if (!tab || tab.dataset.idx === undefined) return;
      showWristbandCardActions(e, Number(tab.dataset.idx), tab);
    });
  }

  const wbAvailEl = document.getElementById("wbAvailablePlays");
  if (wbAvailEl) {
    // In select mode a click anywhere on a row toggles it.
    wbAvailEl.addEventListener("click", (e) => {
      if (!wbLibrarySelectMode || e.target.closest("button, input, a")) return;
      const item = e.target.closest("[data-play-idx]");
      if (item) toggleWbLibraryPlaySelected(item.dataset.playIdx);
    });
    wbAvailEl.addEventListener("dblclick", (e) => {
      if (wbLibrarySelectMode || e.target.closest("button")) return;
      const item = e.target.closest("[data-play-idx]");
      if (item) addPlayToNextEmpty(parseInt(item.dataset.playIdx, 10));
    });
  }

  const tabsContainer = document.getElementById("cardTabs");
  if (tabsContainer) {
    tabsContainer.addEventListener("dragover", (e) => {
      if (draggedCellIndex === null) return;
      const tab = e.target.closest(".card-tab");
      if (tab && Number(tab.dataset.idx) !== draggedCellCardIdx) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        tab.classList.add("drag-over");
      }
    });
    tabsContainer.addEventListener("dragleave", (e) => {
      const tab = e.target.closest(".card-tab");
      if (tab && !tab.contains(e.relatedTarget)) tab.classList.remove("drag-over");
    });
    tabsContainer.addEventListener("drop", (e) => {
      const tab = e.target.closest(".card-tab");
      if (!tab || draggedCellIndex === null) return;
      e.preventDefault();
      const targetCardIdx = Number(tab.dataset.idx);
      const sourceCardIdx = draggedCellCardIdx;
      const sourceCellIdx = draggedCellIndex;
      clearWristbandCellDrag();
      if (targetCardIdx === sourceCardIdx) return;

      const play = wristbandCards[sourceCardIdx]?.data[sourceCellIdx];
      if (!play) return;

      const [emptyIdx] = getWristbandEmptyCellIndexes(targetCardIdx);
      if (emptyIdx === undefined) {
        showToast("No empty cells on that card");
        return;
      }

      mutateWristbandState(() => {
        wristbandCards[targetCardIdx].data[emptyIdx] = play;
        wristbandCards[sourceCardIdx].data[sourceCellIdx] = null;
        moveWristbandCellCustomization(
          sourceCardIdx,
          sourceCellIdx,
          targetCardIdx,
          emptyIdx,
        );
      });
      showToast(`Moved to ${wristbandCards[targetCardIdx].name}`);
    });
  }

  if (grid) {
    grid.addEventListener("keydown", (e) => {
      const cell = e.target.closest("[data-drag='wbCell']");
      if (!cell) return;
      const cellIdx = parseInt(cell.dataset.cellIdx, 10);
      const cardIdx = parseInt(cell.dataset.card, 10);

      if ((e.ctrlKey || e.metaKey) && e.key === "a") {
        e.preventDefault();
        e.stopPropagation();
        const selectedCount = selectAllWbCellsOnCurrentCard(grid);
        showToast(`Selected ${selectedCount} cells`);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "c") {
        e.preventDefault();
        e.stopPropagation();
        copyWbCell(cardIdx, cellIdx);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "v") {
        e.preventDefault();
        e.stopPropagation();
        pasteWbCell(cardIdx, cellIdx);
        return;
      }

      if (e.target.matches("select, textarea, input, button")) return;

      const activeCount = getActiveWristbandCellCount();
      let nextCellIdx = null;
      if (e.key === "ArrowLeft") {
        nextCellIdx = wbPlayerCardMode ? cellIdx - 1 : cellIdx - 1;
      } else if (e.key === "ArrowRight") {
        nextCellIdx = wbPlayerCardMode ? cellIdx + 1 : cellIdx + 1;
      } else if (e.key === "ArrowUp") {
        nextCellIdx = cellIdx - (wbPlayerCardMode ? 1 : getWristbandColumnCount());
      } else if (e.key === "ArrowDown") {
        nextCellIdx = cellIdx + (wbPlayerCardMode ? 1 : getWristbandColumnCount());
      } else if (e.key === "Home") {
        nextCellIdx = 0;
      } else if (e.key === "End") {
        nextCellIdx = activeCount - 1;
      }

      if (nextCellIdx !== null) {
        e.preventDefault();
        const boundedIdx = Math.max(0, Math.min(activeCount - 1, nextCellIdx));
        grid.querySelector(`[data-cell-idx="${boundedIdx}"]`)?.focus();
        return;
      }

      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (wbSelectionMode) {
          toggleBatchSelect(cardIdx, cellIdx);
        } else {
          openCellPopup(cardIdx, cellIdx, e);
        }
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        clearWristbandCell(cardIdx, cellIdx);
        return;
      }

      if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleBatchSelect(cardIdx, cellIdx);
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const play = wristbandCards[cardIdx]?.data[cellIdx];
        if (!play) {
          openCellPopup(cardIdx, cellIdx, e);
          document.getElementById("cellPlaySearch").value = e.key;
          filterCellPlays();
        }
      }
    });
  }

  // The Wristband scheme follows its saved header. The Script scheme is shared team branding.
  const _savedPresetId = storageManager.get(STORAGE_KEYS.COLOR_PRESET, "");
  const _scriptSel = document.getElementById("scriptColorSchemeSelect");
  if (_scriptSel) _scriptSel.value = _savedPresetId;
});
