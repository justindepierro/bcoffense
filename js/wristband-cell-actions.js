let draggedCellIndex = null;
let draggedCellCardIdx = null;
let copiedCell = null;
let wbSelectedCells = [];
let wbSelectionMode = false;

function handleCellDragStart(event, cell) {
  draggedCellIndex = Number(cell.dataset.cellIdx);
  draggedCellCardIdx = Number(cell.dataset.card);
  cell.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
}

function handleCellDragOver(event, cell) {
  if (draggedCellIndex === null || draggedCellCardIdx !== Number(cell.dataset.card) ||
      draggedCellIndex === Number(cell.dataset.cellIdx)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  cell.classList.add("drag-over");
}

function handleCellDragLeave(event, cell) {
  if (!cell.contains(event.relatedTarget)) cell.classList.remove("drag-over");
}

function handleCellDrop(event, cell) {
  if (draggedCellIndex === null) return;
  event.preventDefault();
  const fromIdx = draggedCellIndex;
  const cardIdx = draggedCellCardIdx;
  const targetIdx = Number(cell.dataset.cellIdx);
  // A grid refresh detaches the source before dragend can bubble.
  clearWristbandCellDrag();
  if (cardIdx !== Number(cell.dataset.card) || fromIdx === targetIdx || !wristbandCards[cardIdx]) return;

  mutateWristbandState(() => {
    const cardData = wristbandCards[cardIdx].data;

    const temp = cardData[fromIdx];
    cardData[fromIdx] = cardData[targetIdx];
    cardData[targetIdx] = temp;
    swapWristbandCellCustomizations(
      cardIdx,
      fromIdx,
      cardIdx,
      targetIdx,
    );
  });
}

function clearWristbandCellDrag() {
  draggedCellIndex = null;
  draggedCellCardIdx = null;
  document.querySelectorAll("#wristbandGrid .wristband-cell:is(.dragging, .drag-over), #cardTabs .card-tab.drag-over")
    .forEach((element) => element.classList.remove("dragging", "drag-over"));
}

function copyWbCell(cardIdx, cellIdx) {
  const play = wristbandCards[cardIdx]?.data[cellIdx];
  if (!play) {
    showToast("No play to copy");
    return;
  }
  const key = `${cardIdx}-${cellIdx}`;
  copiedCell = {
    play: safeDeepClone(play),
    customization: cellCustomizations[key]
      ? safeDeepClone(cellCustomizations[key])
      : null,
  };
  showToast("📋 Cell copied");
}

function pasteWbCell(cardIdx, cellIdx) {
  if (!copiedCell) {
    showToast("Nothing to paste — copy a cell first");
    return;
  }
  const key = `${cardIdx}-${cellIdx}`;
  mutateWristbandState(() => {
    wristbandCards[cardIdx].data[cellIdx] = safeDeepClone(copiedCell.play);
    setWristbandCellCustomization(
      key,
      copiedCell.customization ? safeDeepClone(copiedCell.customization) : null,
    );
  });
  showToast("📋 Cell pasted");
}

function getWbSelectedCellKey(cardIdx, cellIdx) {
  return `${cardIdx}-${cellIdx}`;
}

function syncWbSelectedCellVisuals(root = document) {
  const selectedKeys = new Set(wbSelectedCells.map((key) => String(key)));
  root.querySelectorAll("[data-drag='wbCell']").forEach((cell) => {
    const cellKey = getWbSelectedCellKey(cell.dataset.card, cell.dataset.cellIdx);
    const selected = selectedKeys.has(cellKey);
    cell.classList.toggle("wb-selected", selected);
    cell.setAttribute("aria-selected", selected ? "true" : "false");
  });
}

function setWbSelectedCells(nextSelection) {
  wbSelectedCells = [...new Set(
    (Array.isArray(nextSelection) ? nextSelection : [])
      .map((key) => String(key))
      .filter((key) => /^\d+-\d+$/.test(key)),
  )];
  syncWbSelectedCellVisuals();
  updateWbBatchBar();
}

function selectAllWbCellsOnCurrentCard(root = document) {
  const nextSelection = Array.from(root.querySelectorAll("[data-drag='wbCell']"))
    .map((cell) => getWbSelectedCellKey(cell.dataset.card, cell.dataset.cellIdx));
  setWbSelectedCells(nextSelection);
  return wbSelectedCells.length;
}

function toggleBatchSelect(cardIdx, cellIdx) {
  const key = getWbSelectedCellKey(cardIdx, cellIdx);
  const nextSelection = wbSelectedCells.includes(key)
    ? wbSelectedCells.filter((selectedKey) => selectedKey !== key)
    : [...wbSelectedCells, key];
  setWbSelectedCells(nextSelection);
}

function toggleWbSelectionMode() {
  wbSelectionMode = !wbSelectionMode;
  document.getElementById("wristband")?.classList.toggle(
    "wb-selection-mode",
    wbSelectionMode,
  );
  document.querySelectorAll("[data-action='toggleWbSelectionMode']").forEach((button) => {
    button.classList.toggle("active", wbSelectionMode);
    button.setAttribute("aria-pressed", wbSelectionMode ? "true" : "false");
    button.textContent = wbSelectionMode ? "Done Selecting" : "Select Cells";
  });
  if (!wbSelectionMode) clearBatchSelect();
}

function clearWristbandCell(cardIdx, cellIdx) {
  const card = wristbandCards[cardIdx];
  if (!card || !card.data?.[cellIdx]) return;
  mutateWristbandState(
    () => {
      card.data[cellIdx] = null;
      delete cellCustomizations[getWbSelectedCellKey(cardIdx, cellIdx)];
      setWbSelectedCells(
        wbSelectedCells.filter(
          (key) => key !== getWbSelectedCellKey(cardIdx, cellIdx),
        ),
      );
    },
    { renderPlays: true },
  );
}

// Merges join a cell with the empty cell to its right in the same row, so one
// long call takes both slots. Only the anchor (left cell) stores the merge.
function wristbandCellHasCan(play) {
  return Boolean(play && getPlayRelations(play).can);
}

function getWristbandMergeBlockReason(cardIdx, cellIdx) {
  if (wbPlayerCardMode) return "Merging is only for classic wristbands.";
  const card = wristbandCards[cardIdx];
  if (!card) return "Choose a card first.";
  const columns = getWristbandColumnCount();
  const anchors = normalizeWristbandMerges(card.merges, columns);
  const absorbed = getWristbandAbsorbedSet(anchors, columns);
  if (absorbed.has(cellIdx)) return "This cell is already part of a merge.";
  if (cellIdx % columns + 1 >= columns) return "No cell to the right to merge with.";
  if (anchors.includes(cellIdx + 1) || anchors.includes(cellIdx - 1)) {
    return "Merges cannot chain. Unmerge the neighbor first.";
  }
  if (card.data?.[cellIdx + 1] && !wristbandCellHasCan(card.data?.[cellIdx])) {
    return "Clear the cell to the right before merging.";
  }
  return "";
}

// A Can call may absorb an occupied neighbor; that neighbor's play is cleared.
function wristbandMergeClearsNeighbor(cardIdx, cellIdx) {
  const card = wristbandCards[cardIdx];
  return Boolean(card?.data?.[cellIdx + 1]) && wristbandCellHasCan(card?.data?.[cellIdx]);
}

function mergeWristbandCell(cardIdx, cellIdx) {
  const reason = getWristbandMergeBlockReason(cardIdx, cellIdx);
  if (reason) {
    showToast(reason, { type: "warning" });
    return false;
  }
  const card = wristbandCards[cardIdx];
  const clearsNeighbor = wristbandMergeClearsNeighbor(cardIdx, cellIdx);
  const absorbedKey = getWbSelectedCellKey(cardIdx, cellIdx + 1);
  mutateWristbandState(
    () => {
      card.merges = normalizeWristbandMerges([...(card.merges || []), cellIdx], getWristbandColumnCount());
      if (clearsNeighbor) card.data[cellIdx + 1] = null;
      delete cellCustomizations[absorbedKey];
      setWbSelectedCells(wbSelectedCells.filter((key) => key !== absorbedKey));
    },
    { renderPlays: true },
  );
  markWristbandDirty();
  scheduleWristbandAutosave();
  return true;
}

function unmergeWristbandCell(cardIdx, cellIdx) {
  const card = wristbandCards[cardIdx];
  if (!card || !normalizeWristbandMerges(card.merges, getWristbandColumnCount()).includes(cellIdx)) return false;
  mutateWristbandState(
    () => {
      card.merges = normalizeWristbandMerges(card.merges, getWristbandColumnCount()).filter((idx) => idx !== cellIdx);
    },
    { renderPlays: true },
  );
  markWristbandDirty();
  scheduleWristbandAutosave();
  return true;
}

function updateWbBatchBar() {
  const bar = document.getElementById("wbBatchBar");
  const countEl = document.getElementById("wbBatchCount");
  if (!bar) return;
  if (!countEl) return;
  const count = wbSelectedCells.length;
  if (count > 0) {
    bar.classList.add("visible");
    bar.setAttribute("aria-hidden", "false");
    countEl.textContent = `${count} cell${count === 1 ? "" : "s"} selected`;
  } else {
    bar.classList.remove("visible");
    bar.setAttribute("aria-hidden", "true");
    document
      .querySelectorAll("#wbBatchSwatches .wb-batch-swatch.active")
      .forEach((swatch) => swatch.classList.remove("active"));
  }
}

function syncWbBatchMoveTargets() {
  const select = document.getElementById("wbBatchMoveCard");
  if (!select) return;
  const previousValue = select.value;
  select.innerHTML = wristbandCards
    .map(
      (card, index) =>
        `<option value="${index}">${escapeHtml(card.name)}</option>`,
    )
    .join("");
  select.value = wristbandCards[previousValue] ? previousValue : String(currentCardIndex);
}

function clearSelectedWbCells() {
  if (wbSelectedCells.length === 0) return;
  const selected = [...wbSelectedCells];
  mutateWristbandState(
    () => {
      selected.forEach((key) => {
        const [cardIdx, cellIdx] = key.split("-").map(Number);
        if (!wristbandCards[cardIdx]) return;
        wristbandCards[cardIdx].data[cellIdx] = null;
        delete cellCustomizations[key];
      });
      setWbSelectedCells([]);
    },
    { renderPlays: true },
  );
  showToast(`Cleared ${selected.length} selected cell${selected.length === 1 ? "" : "s"}`);
}

function moveSelectedWbCellsToCard() {
  if (wbSelectedCells.length === 0) return;
  const targetCardIdx = parseInt(
    document.getElementById("wbBatchMoveCard")?.value,
    10,
  );
  const targetCard = wristbandCards[targetCardIdx];
  if (!targetCard) return;

  const selected = wbSelectedCells
    .map((key) => {
      const [cardIdx, cellIdx] = key.split("-").map(Number);
      return { key, cardIdx, cellIdx, play: wristbandCards[cardIdx]?.data[cellIdx] };
    })
    .filter((entry) => entry.play && entry.cardIdx !== targetCardIdx);
  if (selected.length === 0) {
    showToast("Selected plays are already on that card", { type: "info" });
    return;
  }

  const emptyTargets = getWristbandEmptyCellIndexes(targetCardIdx);
  if (emptyTargets.length < selected.length) {
    showToast(
      `${targetCard.name} needs ${selected.length - emptyTargets.length} more empty cell${selected.length - emptyTargets.length === 1 ? "" : "s"}`,
      { type: "warning" },
    );
    return;
  }

  mutateWristbandState(
    () => {
      selected.forEach((entry, index) => {
        const targetCellIdx = emptyTargets[index];
        targetCard.data[targetCellIdx] = entry.play;
        wristbandCards[entry.cardIdx].data[entry.cellIdx] = null;
        moveWristbandCellCustomization(
          entry.cardIdx,
          entry.cellIdx,
          targetCardIdx,
          targetCellIdx,
        );
      });
      currentCardIndex = targetCardIdx;
      setWbSelectedCells([]);
    },
    { renderPlays: true },
  );
  showToast(`Moved ${selected.length} play${selected.length === 1 ? "" : "s"} to ${targetCard.name}`);
}

function initWbBatchBarSwatches() {
  const container = document.getElementById("wbBatchSwatches");
  if (!container) return;
  container.addEventListener("click", (event) => {
    const swatch = event.target.closest(".wb-batch-swatch");
    if (!swatch) return;
    container
      .querySelectorAll(".wb-batch-swatch")
      .forEach((entry) => entry.classList.remove("active"));
    swatch.classList.add("active");
  });
}

function _initBatchBarSwatches() {
  initWbBatchBarSwatches();
}

function applyBatchEdit() {
  if (wbSelectedCells.length === 0) {
    showToast("No cells selected — Shift+click cells first");
    return;
  }

  const activeSwatch = document.querySelector(
    "#wbBatchSwatches .wb-batch-swatch.active",
  );
  const cadenceVal = document.getElementById("wbBatchCadence").value;
  const personnelVal = document.getElementById("wbBatchPersonnel").value.trim();
  const preShiftVal = document.getElementById("wbBatchPreShift").value.trim();

  const hasColor = activeSwatch !== null;
  const hasCadence = cadenceVal !== "__skip__";
  const hasPersonnel = personnelVal !== "";
  const hasPreShift = preShiftVal !== "";

  if (!hasColor && !hasCadence && !hasPersonnel && !hasPreShift) {
    showToast("Set at least one field (color, marker, personnel, or pre shift) to apply");
    return;
  }

  const count = wbSelectedCells.length;

  mutateWristbandState(() => {
    wbSelectedCells.forEach((key) => {
      const existing = cellCustomizations[key] || {};
      const nextCustom = {
        ...existing,
        markers: Array.isArray(existing.markers) ? [...existing.markers] : [],
        formationTags: Array.isArray(existing.formationTags)
          ? [...existing.formationTags]
          : [],
        backTags: Array.isArray(existing.backTags)
          ? [...existing.backTags]
          : [],
      };

      if (hasColor) {
        const picked = activeSwatch.dataset.color;
        if (picked === "") {
          delete nextCustom.bgColor;
          nextCustom.textColor = UI_COLORS.textBlack;
        } else {
          nextCustom.bgColor = picked;
          nextCustom.textColor = isColorDark(picked)
            ? UI_COLORS.textWhite
            : UI_COLORS.textBlack;
        }
      }

      if (hasCadence) {
        if (cadenceVal === "") {
          delete nextCustom.cadence;
          nextCustom.markers = [];
          delete nextCustom.markerPlacement;
        } else {
          delete nextCustom.cadence;
          nextCustom.markers = [cadenceVal];
          nextCustom.markerPlacement = "prefix";
        }
      }

      if (hasPersonnel) {
        nextCustom.extraPersonnel = personnelVal;
      }

      if (hasPreShift) {
        nextCustom.preShift = preShiftVal;
      }

      setWristbandCellCustomization(key, nextCustom);
    });
  });

  clearBatchSelect();

  const cadenceEl = document.getElementById("wbBatchCadence");
  const personnelEl = document.getElementById("wbBatchPersonnel");
  const preShiftEl = document.getElementById("wbBatchPreShift");
  if (cadenceEl) cadenceEl.value = "__skip__";
  if (personnelEl) personnelEl.value = "";
  if (preShiftEl) preShiftEl.value = "";
  document
    .querySelectorAll("#wbBatchSwatches .wb-batch-swatch.active")
    .forEach((swatch) => swatch.classList.remove("active"));

  const parts = [];
  if (hasColor) parts.push("color");
  if (hasCadence) parts.push("marker");
  if (hasPersonnel) parts.push("personnel");
  if (hasPreShift) parts.push("pre shift");
  showToast(`Applied ${parts.join(", ")} to ${count} cell${count === 1 ? "" : "s"}`);
}

function clearBatchSelect() {
  setWbSelectedCells([]);
}

// ---- Related plays (opposite / same-as) ----
// Small buttons on a filled cell, and matching context-menu items, open the
// shared relation picker (js/play-relations.js) and place the chosen play in
// the next empty cell after this one.
function renderWristbandRelateChips(cardIdx, cellIdx, play) {
  if (!play || typeof pickPlayRelation !== "function") return "";
  let relations = { opposite: null, sameAs: [] };
  try {
    if (typeof getPlayRelations === "function") relations = getPlayRelations(play) || relations;
  } catch (error) {
    console.warn("Could not read play relations for a wristband cell:", error);
  }
  const arg = `${cardIdx}|${cellIdx}`;
  const oppositeLabel = relations.opposite
    ? (typeof getPlayRelationLabel === "function" ? getPlayRelationLabel(relations.opposite) : "") || "linked"
    : "";
  const sameCount = Array.isArray(relations.sameAs) ? relations.sameAs.length : 0;
  const canLabel = relations.can
    ? (typeof getPlayRelationLabel === "function" ? getPlayRelationLabel(relations.can) : "") || "linked"
    : "";
  const oppositeTitle = oppositeLabel ? `Opposite: ${oppositeLabel}. Add or change opposite` : "Add opposite play";
  const sameTitle = sameCount ? `${sameCount} same-as play${sameCount === 1 ? "" : "s"}. Add another` : "Add same-as play";
  const canTitle = canLabel ? `Can: ${canLabel}. Change can play` : "Mark a can (bad-situation) play";
  return `<span class="wb-cell-relate" role="group" aria-label="Related plays">` +
    `<button type="button" class="wb-relate-btn${oppositeLabel ? " is-linked" : ""}" data-action="wbRelateOpposite" data-arg="${escapeHtml(arg)}" title="${escapeHtml(oppositeTitle)}" aria-label="${escapeHtml(oppositeTitle)}">⇄</button>` +
    `<button type="button" class="wb-relate-btn${sameCount ? " is-linked" : ""}" data-action="wbRelateSameAs" data-arg="${escapeHtml(arg)}" title="${escapeHtml(sameTitle)}" aria-label="${escapeHtml(sameTitle)}">＝</button>` +
    `<button type="button" class="wb-relate-btn${canLabel ? " is-linked" : ""}" data-action="wbRelateCan" data-arg="${escapeHtml(arg)}" title="${escapeHtml(canTitle)}" aria-label="${escapeHtml(canTitle)}">🗑️</button>` +
    `</span>`;
}

// Shows the linked Can play under the cell call. Reads the live playbook
// record through getPlayRelations, so it stays current after a relink.
function renderWristbandCanLine(play) {
  return renderPlayCanLine(play);
}

function _wbParseRelateArg(arg) {
  const [cardText, cellText] = String(arg || "").split("|");
  const cardIdx = parseInt(cardText, 10);
  const cellIdx = parseInt(cellText, 10);
  return Number.isInteger(cardIdx) && Number.isInteger(cellIdx) ? { cardIdx, cellIdx } : null;
}

async function wristbandAddRelatedPlay(kind, cardIdx, cellIdx) {
  const sourcePlay = wristbandCards[cardIdx]?.data?.[cellIdx];
  if (!sourcePlay) return null;
  if (typeof pickPlayRelation !== "function") {
    showToast("Play relationships are not available yet. Reload the app and try again.", { type: "warning" });
    return null;
  }
  const related = await pickPlayRelation(sourcePlay, kind);
  if (!related) return null;

  const cardData = wristbandCards[cardIdx]?.data;
  if (!Array.isArray(cardData)) return null;
  const capacity = getActiveWristbandCellCount();
  const cellOrder = getWristbandCellIndexesInNumberOrder(capacity);
  const absorbed = getWristbandCardAbsorbedSet(cardIdx);
  const existingIdx = cellOrder.find((idx) => !absorbed.has(idx) && cardData[idx] && samePlayRef(cardData[idx], related));
  if (existingIdx !== undefined) {
    showToast(`Already on this card in cell ${getWristbandCellNumber(cardIdx, existingIdx, capacity)}.`, { type: "info", duration: 4000 });
    return related;
  }
  // Reading order after the source cell, then wrap to the start of the card.
  const sourcePosition = cellOrder.indexOf(cellIdx);
  const target = [...cellOrder.slice(sourcePosition + 1), ...cellOrder.slice(0, sourcePosition)]
    .find((idx) => !absorbed.has(idx) && !cardData[idx]);
  if (target === undefined) {
    showToast("No empty cell on this card. Clear a cell or use another card, then add it from the Play Library.", { type: "warning", duration: 6000 });
    return related;
  }
  mutateWristbandState(() => {
    wristbandCards[cardIdx].data[target] = safeDeepClone(related);
  }, { refreshCardView: true });
  const label = kind === "sameAs" ? "Same-as" : "Opposite";
  showToast(`${label} play added to cell ${getWristbandCellNumber(cardIdx, target, capacity)}.`, { type: "success", duration: 3500 });
  return related;
}

// The relation picker stays above the editor and returns to its own opener.
async function wbRelateFromPopup(kind) {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null) return null;
  if (kind !== "can" && kind !== "opposite" && kind !== "sameAs") return null;
  focusLayerElement(document.querySelector(`#cellPopupOverlay [data-action="wbRelateFromPopup"][data-arg="${kind}"]`));
  if (kind !== "can") return wristbandAddRelatedPlay(kind, cardIdx, cellIdx);

  const can = await _wbAttachCan(cardIdx, cellIdx);
  if (can && currentEditingCell.cardIdx === cardIdx && currentEditingCell.cellIdx === cellIdx) {
    syncWbCellPopupMergeButton(cardIdx, cellIdx, wristbandCards[cardIdx]?.data[cellIdx]);
  }
  return can;
}

function wbRelateOpposite(arg) {
  const target = _wbParseRelateArg(arg);
  return target ? wristbandAddRelatedPlay("opposite", target.cardIdx, target.cellIdx) : null;
}

// Can attaches to the source play (one-way). It never places a play in a new
// cell, so the cell's own play is the only thing that changes.
async function wbRelateCan(arg) {
  const target = _wbParseRelateArg(arg);
  return target ? _wbAttachCan(target.cardIdx, target.cellIdx) : null;
}

async function _wbAttachCan(cardIdx, cellIdx) {
  const sourcePlay = wristbandCards[cardIdx]?.data?.[cellIdx];
  if (!sourcePlay || typeof pickPlayRelation !== "function") return null;
  const can = await pickPlayRelation(sourcePlay, "can");
  if (can) refreshWristbandCardView();
  return can;
}

function wbRelateSameAs(arg) {
  const target = _wbParseRelateArg(arg);
  return target ? wristbandAddRelatedPlay("sameAs", target.cardIdx, target.cellIdx) : null;
}
