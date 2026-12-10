let wbSortCriteria = [];
let draggedSortItem = null;
let wbCustomSortOrders = storageManager.get(STORAGE_KEYS.CUSTOM_SORT_ORDERS, {});
let wbSortAcrossCards = false;
let savedSortPresets = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {});
let wbSortPresetPending = false;

const WB_SORT_FIELDS = [
  { value: "personnel", label: "Personnel" },
  { value: "type", label: "Play Type" },
  { value: "tempo", label: "Tempo" },
  { value: "formation", label: "Formation" },
  { value: "basePlay", label: "Base Play" },
  { value: "play", label: "Play Name" },
  { value: "back", label: "Back" },
  { value: "protection", label: "Protection" },
];

function initSortCriteria() {
  if (wbSortCriteria.length === 0) {
    const saved = storageManager.get(
      STORAGE_KEYS.WRISTBAND_SORT_CRITERIA,
      null,
    );
    wbSortCriteria = saved || [{ field: "personnel", direction: "asc" }];
  }
  renderSortCriteria();
  renderSortPresetDropdown();
}

function updateSortPresetControls() {
  const dropdown = document.getElementById("sortPresetDropdown");
  const toolbar = dropdown?.closest(".wb-sort-toolbar");
  if (!toolbar) return;
  toolbar.querySelector('[data-action="saveSortPreset"]').disabled = wbSortPresetPending;
  toolbar.querySelector('[data-action="deleteSortPreset"]').disabled = wbSortPresetPending || !dropdown.value;
}

function renderSortPresetDropdown(selectedName) {
  const dropdown = document.getElementById("sortPresetDropdown");
  if (!dropdown) return;

  const previousName = selectedName ?? dropdown.value;
  const presetNames = Object.keys(savedSortPresets);
  dropdown.innerHTML =
    '<option value="">-- Select Preset --</option>' +
    presetNames
      .map(
        (name) =>
          `<option value="${escapeAttr(name)}">${escapeHtml(name)}</option>`,
      )
      .join("");
  dropdown.value = Object.hasOwn(savedSortPresets, previousName) ? previousName : "";
  updateSortPresetControls();
}

function writeWristbandSortPreference(key, value) {
  try {
    return storageManager.set(key, value);
  } catch (error) {
    console.warn("Could not write Wristband sort preference:", error);
    return false;
  }
}

async function saveSortPreset() {
  if (wbSortPresetPending) return;
  const dropdown = document.getElementById("sortPresetDropdown");
  const trigger = dropdown.closest(".wb-sort-toolbar").querySelector('[data-action="saveSortPreset"]');
  wbSortPresetPending = true;
  updateSortPresetControls();
  try {
    const name = (await showPrompt("Enter a name for this sort preset:", "", {
      title: "Save Sort Preset",
      icon: "💾",
    }))?.trim();
    if (!name) return;

    if (Object.hasOwn(savedSortPresets, name)) {
      const ok = await showConfirm(
        `A preset named "${escapeHtml(name)}" already exists. Overwrite?`,
        { title: "Overwrite Preset", icon: "⚠️", confirmText: "Overwrite", danger: true },
      );
      if (!ok) return;
    }
    const nextPresets = {
      ...savedSortPresets,
      [name]: {
        criteria: wbSortCriteria.map((criterion) => ({ ...criterion })),
        customOrders: safeDeepClone(wbCustomSortOrders),
        acrossCards: wbSortAcrossCards,
      },
    };
    if (!writeWristbandSortPreference(STORAGE_KEYS.SORT_PRESETS, nextPresets)) {
      showToast("Could not save the sort preset. Try again.", { type: "error", duration: 5000, persistent: false });
      return;
    }
    savedSortPresets = nextPresets;
    renderSortPresetDropdown(name);
    showToast(`Sort preset "${name}" saved!`);
  } finally {
    wbSortPresetPending = false;
    updateSortPresetControls();
    focusLayerElement(trigger);
  }
}

function loadSortPreset() {
  const dropdown = document.getElementById("sortPresetDropdown");
  const presetName = dropdown.value;
  updateSortPresetControls();
  if (!presetName || !Object.hasOwn(savedSortPresets, presetName)) return;

  const preset = savedSortPresets[presetName];

  if (Array.isArray(preset)) {
    wbSortCriteria = [...preset.map((criteria) => ({ ...criteria }))];
  } else {
    wbSortCriteria = [...(preset.criteria || []).map((criteria) => ({ ...criteria }))];
    wbCustomSortOrders = safeDeepClone(preset.customOrders || {});
    wbSortAcrossCards = preset.acrossCards || false;

    const checkbox = document.getElementById("sortAcrossCardsCheckbox");
    if (checkbox) checkbox.checked = wbSortAcrossCards;
  }

  renderSortCriteria();
}

async function deleteSortPreset() {
  if (wbSortPresetPending) return;
  const dropdown = document.getElementById("sortPresetDropdown");
  const presetName = dropdown.value;
  if (!presetName || !Object.hasOwn(savedSortPresets, presetName)) return;

  const trigger = dropdown.closest(".wb-sort-toolbar").querySelector('[data-action="deleteSortPreset"]');
  wbSortPresetPending = true;
  updateSortPresetControls();
  try {
    const ok = await showConfirm(`Delete sort preset "${escapeHtml(presetName)}"?`, {
      title: "Delete Preset",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;

    const nextPresets = { ...savedSortPresets };
    delete nextPresets[presetName];
    if (!writeWristbandSortPreference(STORAGE_KEYS.SORT_PRESETS, nextPresets)) {
      showToast("Could not delete the sort preset. Try again.", { type: "error", duration: 5000, persistent: false });
      return;
    }
    savedSortPresets = nextPresets;
    renderSortPresetDropdown("");
    showToast(`Preset "${presetName}" deleted`);
  } finally {
    wbSortPresetPending = false;
    updateSortPresetControls();
    focusLayerElement(trigger.disabled ? dropdown : trigger);
  }
}

function renderSortCriteria(focusIdx, focusSelector = "select") {
  const container = document.getElementById("sortCriteriaList");
  if (!container) return;

  container.innerHTML = wbSortCriteria
    .map((criteria, idx) => {
      const fieldOptions = WB_SORT_FIELDS.map(
        (field) =>
          `<option value="${field.value}" ${criteria.field === field.value ? "selected" : ""}>${field.label}</option>`,
      ).join("");

      const dirIcon = criteria.direction === "asc" ? "↑" : "↓";
      const dirTitle =
        criteria.direction === "asc" ? "Ascending (A→Z)" : "Descending (Z→A)";

      const hasCustomOrder =
        wbCustomSortOrders[criteria.field] &&
        wbCustomSortOrders[criteria.field].length > 0;
      const customOrderIcon = hasCustomOrder ? "🎨" : "⚙️";
      const fieldLabel = WB_SORT_FIELDS.find((field) => field.value === criteria.field)?.label || "field";
      const customOrderTitle = `${hasCustomOrder ? "Edit" : "Set"} custom value order for ${fieldLabel}`;

      const moveUpBtn =
        idx > 0
          ? `<button class="sort-move-btn" data-action="moveSortCriteria" data-idx="${idx}" data-arg="-1" title="Move up" aria-label="Move sort field up">▲</button>`
          : `<button class="sort-move-btn" disabled aria-hidden="true">▲</button>`;
      const moveDownBtn =
        idx < wbSortCriteria.length - 1
          ? `<button class="sort-move-btn" data-action="moveSortCriteria" data-idx="${idx}" data-arg="1" title="Move down" aria-label="Move sort field down">▼</button>`
          : `<button class="sort-move-btn" disabled aria-hidden="true">▼</button>`;

      return `
      <div class="sort-criteria-item" draggable="true" data-idx="${idx}"
           data-drag="wbSort" role="listitem" aria-label="Sort by ${fieldLabel}, ${criteria.direction === "asc" ? "ascending" : "descending"}">
        <span class="wb-sort-rank">${idx + 1}</span>
        <span class="drag-handle" aria-hidden="true">☰</span>
        <div class="sort-move-btns">${moveUpBtn}${moveDownBtn}</div>
        <select data-onchange="updateSortField" data-key="${idx}" data-pass="value" aria-label="Sort field">${fieldOptions}</select>
        <button class="sort-dir-btn" data-action="toggleSortDirection" data-idx="${idx}" title="${dirTitle}" aria-label="${dirTitle}">${dirIcon}</button>
        <button class="custom-order-btn custom-order-btn-compact" data-action="openCustomOrderModal" data-arg="${criteria.field}" title="${customOrderTitle}" aria-label="${customOrderTitle}" aria-haspopup="dialog">${customOrderIcon}</button>
        <button class="remove-sort-btn" data-action="removeSortCriteria" data-idx="${idx}" aria-label="Remove sort field"${wbSortCriteria.length <= 1 ? " disabled" : ""}>✕</button>
      </div>
    `;
    })
    .join("");

  if (focusIdx !== undefined) {
    const row = container.children[focusIdx];
    if (!focusLayerElement(row?.querySelector(focusSelector))) {
      focusLayerElement(row?.querySelector("select"));
    }
  }
}

function addSortCriteria() {
  const usedFields = wbSortCriteria.map((criteria) => criteria.field);
  const availableField = WB_SORT_FIELDS.find(
    (field) => !usedFields.includes(field.value),
  );

  if (availableField) {
    wbSortCriteria.push({ field: availableField.value, direction: "asc" });
    persistSortCriteria();
    renderSortCriteria(wbSortCriteria.length - 1);
  } else {
    showToast("All sort fields are already in use");
  }
}

function removeSortCriteria(idx) {
  if (wbSortCriteria.length <= 1) {
    showToast("You must have at least one sort field");
    return;
  }
  wbSortCriteria.splice(idx, 1);
  persistSortCriteria();
  renderSortCriteria(Math.min(idx, wbSortCriteria.length - 1));
}

function updateSortField(idx, newField) {
  wbSortCriteria[parseInt(idx, 10)].field = newField;
  persistSortCriteria();
  renderSortCriteria(idx);
}

function toggleSortDirection(idx) {
  wbSortCriteria[idx].direction =
    wbSortCriteria[idx].direction === "asc" ? "desc" : "asc";
  persistSortCriteria();
  renderSortCriteria(idx, ".sort-dir-btn");
}

function handleSortDragStart(event, idx) {
  draggedSortItem = idx;
  event.target.classList.add("dragging");
}

function handleSortDragOver(event) {
  event.preventDefault();
}

function handleSortDrop(event, targetIdx) {
  event.preventDefault();
  if (draggedSortItem === null || draggedSortItem === targetIdx) return;

  const moved = wbSortCriteria.splice(draggedSortItem, 1)[0];
  wbSortCriteria.splice(targetIdx, 0, moved);
  persistSortCriteria();
  renderSortCriteria();
}

function handleSortDragEnd(event) {
  event.target.classList.remove("dragging");
  draggedSortItem = null;
}

function moveSortCriteria(direction, element) {
  const idx = parseInt(element.dataset.idx, 10);
  const dir = parseInt(direction, 10);
  const newIdx = idx + dir;
  if (newIdx < 0 || newIdx >= wbSortCriteria.length) return;
  const moved = wbSortCriteria.splice(idx, 1)[0];
  wbSortCriteria.splice(newIdx, 0, moved);
  persistSortCriteria();
  renderSortCriteria(newIdx, `.sort-move-btn[data-arg="${dir}"]`);
}

function getUniqueValuesForField(field) {
  const values = new Set();
  getWristbandSortCells().flat().forEach(({ effectivePlay }) => {
    if (effectivePlay?.[field]) values.add(String(effectivePlay[field]).trim());
  });
  if (typeof plays !== "undefined" && Array.isArray(plays)) {
    plays.forEach((play) => {
      if (play && play[field]) {
        values.add(String(play[field]).trim());
      }
    });
  }
  return Array.from(values).sort();
}

function openCustomOrderModal(field, trigger = document.activeElement) {
  const fieldLabel =
    WB_SORT_FIELDS.find((entry) => entry.value === field)?.label || field;
  const uniqueValues = getUniqueValuesForField(field);

  if (uniqueValues.length === 0) {
    showToast(`No values found for "${fieldLabel}" — add some plays first`);
    return;
  }

  const previousOrder = wbCustomSortOrders[field] || [];
  const orderedValues = [
    ...previousOrder.filter((value) => uniqueValues.includes(value)),
    ...uniqueValues.filter((value) => !previousOrder.includes(value)),
  ];
  const list = trigger?.closest("#sortCriteriaList, #pbPrintSortList");
  const rowIndex = trigger?.closest(".sort-criteria-item")?.dataset.idx;
  let orderChanged = false;
  let writeFailed = false;

  function saveOrder(nextOrders) {
    orderChanged = writeWristbandSortPreference(STORAGE_KEYS.CUSTOM_SORT_ORDERS, nextOrders);
    writeFailed = !orderChanged;
    if (orderChanged) wbCustomSortOrders = nextOrders;
  }

  showReorderModal(orderedValues, {
    title: `Custom Sort Order: ${fieldLabel}`,
    returnFocus: trigger,
    onSave(order) {
      saveOrder({ ...wbCustomSortOrders, [field]: order });
    },
    onClear() {
      const nextOrders = { ...wbCustomSortOrders };
      delete nextOrders[field];
      saveOrder(nextOrders);
    },
    onClose() {
      if (writeFailed) {
        showToast("Could not save the custom sort order. Try again.", { type: "error", duration: 5000, persistent: false });
      }
      if (!orderChanged) return;
      renderSortCriteria();
      if (typeof renderPbPrintSort === "function") renderPbPrintSort();
      focusLayerElement(list?.children[rowIndex]?.querySelector(".custom-order-btn"));
    },
  });
}

function toggleSortAcrossCards() {
  const checkbox = document.getElementById("sortAcrossCardsCheckbox");
  wbSortAcrossCards = checkbox ? checkbox.checked : false;
}

function compareWithCustomOrder(valA, valB, field, direction) {
  const customOrder = wbCustomSortOrders[field];

  if (customOrder && customOrder.length > 0) {
    let idxA = customOrder.indexOf(valA);
    let idxB = customOrder.indexOf(valB);

    if (idxA === -1) idxA = customOrder.length + 1;
    if (idxB === -1) idxB = customOrder.length + 1;

    let cmp = idxA - idxB;
    if (direction === "desc") cmp = -cmp;
    return cmp;
  }

  const a = String(valA || "").toLowerCase();
  const b = String(valB || "").toLowerCase();
  let cmp = a.localeCompare(b, undefined, { numeric: true });
  if (direction === "desc") cmp = -cmp;
  return cmp;
}

function persistSortCriteria() {
  storageManager.set(STORAGE_KEYS.WRISTBAND_SORT_CRITERIA, wbSortCriteria);
}

function getWristbandSortCells() {
  const cellOrder = getWristbandCellIndexesInNumberOrder();
  return wristbandCards.map((card, cardIdx) => {
    const absorbed = getWristbandCardAbsorbedSet(cardIdx);
    return cellOrder.flatMap((cellIdx) => {
      if (absorbed.has(cellIdx)) return [];
      const play = card.data[cellIdx];
      const custom = cellCustomizations[getWristbandCellCustomizationKey(cardIdx, cellIdx)];
      if (!play && String(custom?.customWriteIn || "").trim()) return [];
      return [{
        cardIdx,
        cellIdx,
        play,
        effectivePlay: play && getWristbandEffectiveCellPlay(play, custom),
      }];
    });
  });
}

function getWristbandSortMoves(cells) {
  const calls = cells.filter((cell) => cell.play != null).sort((a, b) => {
    for (const criteria of wbSortCriteria) {
      const valA = String(a.effectivePlay?.[criteria.field] || "").trim();
      const valB = String(b.effectivePlay?.[criteria.field] || "").trim();
      const cmp = compareWithCustomOrder(
        valA,
        valB,
        criteria.field,
        criteria.direction,
      );
      if (cmp !== 0) return cmp;
    }
    return 0;
  });

  return cells.flatMap((target, position) => {
    const source = calls[position];
    return source === target || (!source && !target.play) ? [] : [{ source, target }];
  });
}

function applyWristbandSort() {
  if (wbSortCriteria.length === 0) return;

  const cellsByCard = getWristbandSortCells();
  const groups = wbSortAcrossCards ? [cellsByCard.flat()] : cellsByCard;
  const moves = groups.flatMap(getWristbandSortMoves);
  if (moves.length === 0) return;

  saveWristbandState();
  const nextCustomizations = { ...cellCustomizations };
  const mappings = [];
  moves.forEach(({ source, target }) => {
    wristbandCards[target.cardIdx].data[target.cellIdx] = source?.play ?? null;
    delete nextCustomizations[getWristbandCellCustomizationKey(target.cardIdx, target.cellIdx)];
    if (source) {
      mappings.push({
        sourceCardIdx: source.cardIdx,
        sourceCellIdx: source.cellIdx,
        targetCardIdx: target.cardIdx,
        targetCellIdx: target.cellIdx,
      });
    }
  });
  cellCustomizations = { ...nextCustomizations, ...getRemappedWristbandCellCustomizations(mappings) };
  renderCardTabs();
  renderWristbandGrid();
}
