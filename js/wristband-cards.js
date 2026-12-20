function renderCardTabs() {
  const container = document.getElementById("cardTabs");
  if (!container) return;
  const activeCellCount = getActiveWristbandCellCount();
  let html = wristbandCards
    .map((card, i) => {
      const total = Math.min(activeCellCount, card.data.length);
      const count = card.data.slice(0, total).filter((p) => p !== null).length;
      const descHtml = card.description
        ? `<span class="card-tab-desc" title="${escapeHtml(card.description)}">${escapeHtml(card.description)}</span>`
        : "";
      return `
        <button type="button" role="tab" aria-selected="${i === currentCardIndex}" class="card-tab ${i === currentCardIndex ? "active" : ""}" data-action="switchCard" data-idx="${i}" title="Double-click to rename">
          <span class="card-tab-name">${escapeHtml(card.name)}</span>
          ${descHtml}
          <span class="card-count">${count}/${total}</span>
        </button>
      `;
    })
    .join("");

  if (wristbandCards.length < MAX_CARDS) {
    html += `<button class="add-card-btn" data-action="addNewCard" title="Add new card">${communicationIcon("plus")} Add Card</button>`;
    html += `<button class="btn btn-sm wb-duplicate-card-btn" data-action="duplicateCard" title="Duplicate current card">${communicationIcon("copy")} Duplicate</button>`;
  }

  if (wristbandCards.length > 1) {
    html += `<button class="btn btn-danger btn-sm wb-remove-card-btn" data-action="removeCurrentCard" title="Remove current card">${communicationIcon("trash")} Remove</button>`;
  }

  html += `<button id="wbCardActions" class="btn btn-sm" data-action="openWristbandCardActions">${communicationIcon("dots")} Card Actions</button>`;
  container.innerHTML = html;
  if (typeof syncWbBatchMoveTargets === "function") {
    syncWbBatchMoveTargets();
  }
}

function refreshWristbandCardView(opts = {}) {
  if (opts.renderTabs !== false) renderCardTabs();
  renderWristbandGrid();
  if (typeof updateWristbandSourceBadge === "function") updateWristbandSourceBadge();
  if (opts.updateCardColorPicker) {
    updateCardColorPicker();
  }
}

function focusWristbandCardTab(index = currentCardIndex) {
  focusLayerElement(document.querySelector(`#cardTabs .card-tab[data-idx="${index}"]`));
}

function restoreWristbandCardActionFocus(opener, card) {
  if (opener?.id === "wbCardActions") {
    focusLayerElement(document.getElementById("wbCardActions"));
  } else {
    const index = wristbandCards.indexOf(card);
    focusWristbandCardTab(index >= 0 ? index : currentCardIndex);
  }
}

function switchCard(index) {
  if (!wristbandCards[index]) return;
  currentCardIndex = index;
  // Keep the tab nodes mounted so the second click can reach rename and a
  // focused tab stays usable while switching between cards.
  document.querySelectorAll("#cardTabs .card-tab").forEach((tab) => {
    const selected = Number(tab.dataset.idx) === index;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
  syncWbBatchMoveTargets();
  refreshWristbandCardView({ renderTabs: false, updateCardColorPicker: true });
  focusWristbandCardTab(index);
}

function addNewCard() {
  if (wristbandCards.length >= MAX_CARDS) return;
  mutateWristbandState(() => {
    wristbandCards.push({
      id: createPlayId("wb-card"),
      name: `Card ${wristbandCards.length + 1}`,
      data: createEmptyWristbandCardData(),
    });
    currentCardIndex = wristbandCards.length - 1;
  }, { updateCardColorPicker: true });
  focusWristbandCardTab();
}

async function removeCurrentCard() {
  if (wristbandCards.length <= 1) return;
  const card = wristbandCards[currentCardIndex];
  const ok = await showConfirm(
    `Remove ${escapeHtml(card.name)}?`,
    {
      title: "Remove Card", iconName: "trash", confirmText: "Remove", danger: true,
      returnFocus: document.querySelector("#cardTabs .wb-remove-card-btn"),
    },
  );
  if (!ok) return;
  if (wristbandCards.length <= 1 || !wristbandCards.includes(card)) return;
  const keep = wristbandCards.map((_, index) => index).filter((index) => wristbandCards[index] !== card);
  applyWristbandCardOrder(keep);
  focusWristbandCardTab();
}

function duplicateCard() {
  if (wristbandCards.length >= MAX_CARDS) {
    showToast(`Maximum ${MAX_CARDS} cards allowed`);
    return;
  }
  const src = wristbandCards[currentCardIndex];
  const clone = {
    ...safeDeepClone(src),
    id: createPlayId("wb-card"),
    name: `${src.name} (Copy)`,
  };
  // A new card keeps the layout and calls without inheriting Script sync.
  delete clone._source;
  const newIdx = currentCardIndex + 1;
  mutateWristbandState(() => {
    wristbandCards.splice(newIdx, 0, clone);
    shiftWristbandCardCustomizationIndices(newIdx, 1);
    for (let si = 0; si < src.data.length; si++) {
      moveWristbandCellCustomization(
        currentCardIndex,
        si,
        newIdx,
        si,
        { clone: true, removeSource: false },
      );
    }
    clearBatchSelect();
    currentCardIndex = newIdx;
  }, { updateCardColorPicker: true });
  focusWristbandCardTab();
  showToast(`Duplicated as "${clone.name}"`);
}

function applyWristbandCardOrder(order) {
  const nextCards = order.map((index) => wristbandCards[index]);
  const nextPositions = new Map(order.map((index, position) => [index, position]));
  const nextCustomizations = {};
  for (const [key, value] of Object.entries(cellCustomizations)) {
    const [cardIndex, cellIndex] = key.split("-");
    const position = nextPositions.get(Number(cardIndex));
    if (position !== undefined) nextCustomizations[getWristbandCellCustomizationKey(position, cellIndex)] = value;
  }
  const activePosition = nextPositions.get(currentCardIndex);
  mutateWristbandState(() => {
    wristbandCards = nextCards;
    cellCustomizations = nextCustomizations;
    currentCardIndex = activePosition ?? Math.min(currentCardIndex, nextCards.length - 1);
    clearBatchSelect();
  }, { updateCardColorPicker: true });
}

function reorderWristbandCards(opener, card) {
  if (wristbandCards.length < 2) return;
  const original = [...wristbandCards];
  showReorderModal(original.map((_, index) => index), {
    title: "Reorder Wristband Cards",
    note: "The order sets how cards are numbered on this wristband.",
    getLabel: (index) => original[index].name,
    returnFocus: opener,
    onSave: (order) => {
      if (original.length !== wristbandCards.length || original.some((entry, index) => entry !== wristbandCards[index])) {
        showToast("The cards changed. Reopen Reorder Cards to update their order.", { type: "warning" });
        return;
      }
      if (order.some((oldIndex, position) => oldIndex !== position)) applyWristbandCardOrder(order);
    },
    onClose: () => restoreWristbandCardActionFocus(opener, card),
  });
}

async function renameCard(index) {
  const card = wristbandCards[index];
  if (!card) return;
  const opener = document.activeElement;
  const newName = await showPrompt("Rename card:", card.name, {
    title: "Rename Card",
    icon: "✏️",
    placeholder: "Card name",
  });
  const trimmed = newName?.trim();
  if (!trimmed || trimmed === card.name || !wristbandCards.includes(card)) return;
  mutateWristbandState(() => { card.name = trimmed; });
  restoreWristbandCardActionFocus(opener, card);
}

function getCurrentCardData() {
  return wristbandCards[currentCardIndex]?.data || [];
}

function setCurrentCardData(index, play) {
  if (wristbandCards[currentCardIndex]) {
    wristbandCards[currentCardIndex].data[index] = safeDeepClone(play);
  }
}

async function editCardDescription(index) {
  const card = wristbandCards[index];
  if (!card) return;
  const opener = document.activeElement;
  const desc = await showPrompt(
    `Add a description for ${card.name}:`,
    card.description || "",
    {
      title: "Card Description",
      icon: "📝",
      placeholder: "e.g. Run Heavy, Pass Heavy, 2-Minute",
    },
  );
  if (desc === null || desc.trim() === (card.description || "") || !wristbandCards.includes(card)) return;
  mutateWristbandState(() => { card.description = desc.trim(); });
  restoreWristbandCardActionFocus(opener, card);
}
