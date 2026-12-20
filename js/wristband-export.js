const WRISTBAND_DEFAULT_PRINT_PROFILE = "standard";
const WRISTBAND_PRINT_PROFILES = Object.freeze({
  standard: Object.freeze({
    id: "standard",
    label: "Standard wristband",
    width: "4.5in",
    height: "2.6in",
    sizeLabel: "4.5 x 2.6 in",
    cardsPerSheet: 3,
    copiesPerPage: 3,
    positionsPerPage: 3,
  }),
  // Three paired columns need a wider card to keep each call readable.
  wide: Object.freeze({
    id: "wide",
    label: "Wide 3-column wristband",
    width: "6.6in",
    height: "2.6in",
    sizeLabel: "6.6 x 2.6 in",
    cardsPerSheet: 3,
    copiesPerPage: 3,
    positionsPerPage: 3,
  }),
  // 6 x 4 in index card, landscape. Twenty rows leave 0.2in per row, so the
  // text can be larger than on the 2.6in wristband stock.
  indexCard: Object.freeze({
    id: "indexCard",
    label: "Index card 6 x 4 (cut from letter)",
    width: "6in",
    height: "4in",
    sizeLabel: "6 x 4 in",
    cardsPerSheet: 2,
    copiesPerPage: 2,
    positionsPerPage: 1,
    classicOnly: true,
  }),
  indexCardDirect: Object.freeze({
    id: "indexCardDirect",
    label: "Index card 6 x 4 (print on card stock)",
    width: "6in",
    height: "4in",
    sizeLabel: "6 x 4 in",
    cardsPerSheet: 1,
    copiesPerPage: 1,
    positionsPerPage: 1,
    classicOnly: true,
    page: Object.freeze({ width: "6in", height: "4in" }),
  }),
  flag: Object.freeze({
    id: "flag",
    label: "Flag wristband note card",
    width: "4.4in",
    height: "2.1in",
    sizeLabel: "4.4 x 2.1 in",
    cardsPerSheet: 4,
    copiesPerPage: 4,
    positionsPerPage: 4,
  }),
});
const WRISTBAND_PRINT_WIDTH = WRISTBAND_PRINT_PROFILES.standard.width;
const WRISTBAND_PRINT_HEIGHT = WRISTBAND_PRINT_PROFILES.standard.height;
const WRISTBAND_PRINT_SIZE_LABEL = WRISTBAND_PRINT_PROFILES.standard.sizeLabel;
const WRISTBAND_PRINT_CARDS_PER_SHEET = WRISTBAND_PRINT_PROFILES.standard.cardsPerSheet;

function _getWbPrintProfile(profileId) {
  const key = String(profileId || "").trim();
  return WRISTBAND_PRINT_PROFILES[key] || WRISTBAND_PRINT_PROFILES[WRISTBAND_DEFAULT_PRINT_PROFILE];
}

function _getSelectedWbPrintProfile() {
  return _getWbPrintProfile(document.getElementById("wbPrintSizeMode")?.value);
}

function _applyWristbandPrintDimensions(profileId = null) {
  const profile = _getWbPrintProfile(profileId);
  const previousWidth = document.body.style.getPropertyValue("--wristband-print-width");
  const previousHeight = document.body.style.getPropertyValue("--wristband-print-height");
  const hadPreviousSize = Object.prototype.hasOwnProperty.call(
    document.body.dataset,
    "wbPrintSize",
  );
  const previousSize = document.body.dataset.wbPrintSize;

  document.body.style.setProperty("--wristband-print-width", profile.width);
  document.body.style.setProperty("--wristband-print-height", profile.height);
  document.body.dataset.wbPrintSize = profile.id;

  return function restoreWristbandPrintDimensions() {
    if (previousWidth) {
      document.body.style.setProperty("--wristband-print-width", previousWidth);
    } else {
      document.body.style.removeProperty("--wristband-print-width");
    }
    if (previousHeight) {
      document.body.style.setProperty("--wristband-print-height", previousHeight);
    } else {
      document.body.style.removeProperty("--wristband-print-height");
    }
    if (hadPreviousSize) {
      document.body.dataset.wbPrintSize = previousSize;
    } else {
      delete document.body.dataset.wbPrintSize;
    }
  };
}

function _buildWristbandPrintSheets(cardHtml, repeatSingleCard = false, profileId = null) {
  const profile = _getWbPrintProfile(profileId);
  const cardsPerSheet = Math.max(1, profile.cardsPerSheet || WRISTBAND_PRINT_CARDS_PER_SHEET);
  const cards = repeatSingleCard
    ? Array.from({ length: cardsPerSheet }, () => cardHtml[0])
    : cardHtml;
  const sheets = [];

  for (let i = 0; i < cards.length; i += cardsPerSheet) {
    sheets.push(
      `<section class="wristband-print-sheet">${cards
        .slice(i, i + cardsPerSheet)
        .join("")}</section>`,
    );
  }

  return sheets.join("");
}

function printWristband() {
  openWristbandPrintPreview(wbPlayerCardMode ? "player-all" : "classic");
}

function _buildClassicWristbandPrintCard(card, cardIdx, opts, printDisplayCache, profileId) {
  const { highlightHuddle, highlightCandy } = opts;
  const columns = getWristbandColumnCount();
  const cellsPerCard = getActiveWristbandCellCount();
  const absorbedCells = getWristbandCardAbsorbedSet(cardIdx);
  const anchorCells = getWristbandCardAnchorSet(cardIdx);
  const cardColor = card.cardColor || "";
  const columnColors = normalizeWbColumnColors(card.columnColors);
  const standard = profileId === "standard" && columns === 2;
  let html = `<div class="wristband-card${standard ? " wb-print-classic-standard" : ""}"><div class="wristband-grid${columns === 3 ? " wb-columns-3" : ""}" style="grid-template-rows: var(--wb-print-classic-rows, repeat(${WB_ROWS}, 1fr));">`;

  const getPrintDisplay = (play, custom) => {
    let variants = printDisplayCache.get(play);
    if (!variants) {
      variants = new Map();
      printDisplayCache.set(play, variants);
    }
    const variantKey = JSON.stringify(custom || {});
    if (variants.has(variantKey)) return variants.get(variantKey);
    const rendered = renderWristbandCellCall(play, custom, opts);
    variants.set(variantKey, rendered);
    return rendered;
  };

  for (let row = 0; row < WB_ROWS; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      if (absorbedCells.has(index)) continue;
      const num = getWristbandCellNumber(cardIdx, index, cellsPerCard);
      const play = card.data[index];
      const custom = cellCustomizations[`${cardIdx}-${index}`] || {};
      const isHuddle = highlightHuddle && play?.tempo?.toLowerCase() === "huddle";
      const isCandy = highlightCandy && play?.tempo?.toLowerCase() === "candy";
      const bg = getCellBgColor(custom, isHuddle, isCandy, row, cardColor, columnColors[column]);
      let style = bg ? `background:${bg};` : "";
      style += custom.borderColor ? `border:2px solid ${custom.borderColor};` : "";
      style += custom.textColor ? `color:${custom.textColor};` : "";
      if (anchorCells.has(index)) style += "grid-column: span 3;";
      const numBg = bg || wristbandHeaderColor;
      const numFg = bg
        ? (isColorDark(bg) ? "white" : UI_COLORS.textDark)
        : (wristbandHeaderColor === "transparent" ? UI_COLORS.textDark : "white");
      html += `<div class="wristband-cell num-cell" style="background: ${numBg}; color: ${numFg};">${num}</div>`;
      const cellInner = play
        ? `${getPrintDisplay(play, custom)}${renderWristbandCellWriteIn(custom, { displayOptions: opts })}`
        : renderWristbandCellWriteIn(custom, { forceStandalone: true, displayOptions: opts });
      html += `<div class="wristband-cell${play ? " filled" : ""}" data-print-row="${row}" style="${style}"><span class="cell-play">${cellInner}</span></div>`;
    }
  }

  return html + "</div></div>";
}

function _executeClassicWristbandPrint(cardIndexes, layoutMode = "sheet", profileId = null) {
  try {
    const profile = _getWbPrintProfile(profileId);
    const cellsPerCard = getActiveWristbandCellCount();
    const selectedCards = (Array.isArray(cardIndexes) ? cardIndexes : [])
      .map((cardIdx) => ({ cardIdx, card: wristbandCards[cardIdx] }))
      .filter(({ card }) => card?.data?.slice(0, cellsPerCard).some(Boolean));
    if (selectedCards.length === 0) {
      showToast("No plays on the wristband to print.", { type: "warning" });
      return;
    }

    showToast(`Print at 100% or Actual Size for a ${profile.sizeLabel} wristband.`, {
      duration: 4000,
      type: "info",
    });
    const container = document.getElementById("wristbandPrintCards");
    const opts = getWristbandDisplayOptions();
    const printDisplayCache = new Map();
    const cardHtml = _fitWbClassicPrintJob(selectedCards.map(({ card, cardIdx }) =>
      _buildClassicWristbandPrintCard(card, cardIdx, opts, printDisplayCache, profile.id),
    ), profile.id);

    if (layoutMode === "one-per-page") {
      container.innerHTML = cardHtml
        .map((html) => `<section class="wristband-print-sheet">${html}</section>`)
        .join("");
      container.className = "wristband-print-sheets single-card-layout";
    } else if (layoutMode === "three-copies") {
      const copyCount = Math.max(1, profile.copiesPerPage || profile.cardsPerSheet || 1);
      container.innerHTML = cardHtml
        .map(
          (html) => {
            const copies = Array.from({ length: copyCount }, () => html).join("");
            return `<section class="wristband-print-sheet">${copies}</section>`;
          },
        )
        .join("");
      container.className = "wristband-print-sheets single-card-tripled";
    } else {
      container.innerHTML = _buildWristbandPrintSheets(cardHtml, false, profile.id);
      container.className = "wristband-print-sheets multi-card-layout";
    }

    document.getElementById("wristbandPrint").classList.remove("hidden");
    document.body.dataset.printMode = "wristband";
    const restorePrintDimensions = _applyWristbandPrintDimensions(profile.id);
    setupPrintPageStyle(profile.page
      ? `
      @media print {
        @page { size: ${profile.page.width} ${profile.page.height}; margin: 0; }
        html, body { width: ${profile.page.width} !important; }
      }
    `
      : `
      @media print {
        @page { size: letter portrait; margin: 0; }
        html, body { width: 8.5in !important; }
      }
    `);

    setTimeout(() => {
      const restoreTitle = setPrintTitle("Wristband");
      try {
        window.print();
      } finally {
        restoreTitle();
        restorePrintDimensions();
        document.getElementById("wristbandPrint").classList.add("hidden");
        delete document.body.dataset.printMode;
      }
    }, 100);
  } catch (err) {
    console.error("printWristband error:", err);
    showToast("❌ Error printing wristband.", {
      duration: 4000,
      type: "error",
    });
  }
}

function exportWristbandCSV() {
  const includeShift = Object.values(cellCustomizations).some((custom) => custom?.playPreShift);
  const rows = [
    [
      "Card",
      "Cell#",
      "Formation",
      "Protection",
      "Play",
      "Type",
      "Personnel",
      "BgColor",
      "Markers",
      "Marker Placement",
      ...(includeShift ? ["PreShift"] : []),
    ],
  ];

  const cellsPerCard = getActiveWristbandCellCount();
  const cellIndexes = getWristbandCellIndexesInNumberOrder(cellsPerCard);
  wristbandCards.forEach((card, cardIdx) => {
    const absorbedCells = getWristbandCardAbsorbedSet(cardIdx);
    cellIndexes.forEach((cellIdx) => {
      const saved = (card.data || card)[cellIdx];
      if (!saved || absorbedCells.has(cellIdx)) return;
      const cellNum = getWristbandCellNumber(cardIdx, cellIdx, cellsPerCard);
      const key = `${cardIdx}-${cellIdx}`;
      const custom = cellCustomizations[key] || {};
      const play = getWristbandOutputPlay(saved, custom);
      rows.push([
        card.name,
        cellNum,
        play.formation || "",
        play.protection || "",
        play.play || "",
        play.type || "",
        play.personnel || "",
        custom.bgColor || "",
        getCellMarkerValues(custom).join(" "),
        getCellMarkerValues(custom).length > 0
          ? getCellMarkerPlacement(custom, getWristbandDisplayOptions())
          : "",
        ...(includeShift ? [custom.playPreShift || ""] : []),
      ]);
    });
  });

  const csvContent = rows
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = typeof getPrintStudioExportName === "function"
    ? getPrintStudioExportName("Wristband", "", "csv")
    : `wristband-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("📥 CSV exported");
}

// ─── Wristband Type Choice ────────────────────────────────────────────────

/**
 * Show the landing overlay if the wristband is completely empty
 * and no type has been chosen. Called on tab switch and after clear-all.
 */


async function startNewWristband() {
  const hasPlays = wristbandCards.some((card) => card.data?.some(Boolean));
  if (hasPlays) {
    const confirmed = await showConfirm(
      "Start a new wristband? The current workspace will be cleared.",
      {
        title: "New Wristband",
        icon: "📋",
        confirmText: "Start New",
        danger: true,
      },
    );
    if (!confirmed) return;
  }

  wristbandCards = [
    { name: "Card 1", data: createEmptyWristbandCardData() },
  ];
  cellCustomizations = {};
  currentCardIndex = 0;
  clearBatchSelect();
  wbSelectionMode = false;
  document.getElementById("wristband")?.classList.remove("wb-selection-mode");
  historyManager.clear("wristband");
  discardDraftData(STORAGE_KEYS.WRISTBAND_DRAFT);
  markWristbandClean();
  showWbTypeChoice();
  renderCardTabs();
  renderWristbandGrid();
}


// ─── Player Wristband Print ────────────────────────────────────────────────


// ─── Player Wristband Print Helpers ────────────────────────────────────────

/**
 * Build a single player wristband block for print.
 * 3-column grid: [num | play | responsibility] × 20 rows.
 * Returns a .pc-print-card-wrap div.
 */
function _buildPlayerPrintCard(card, cardIdx, posKey, opts, printOpts = {}) {
  const { highlightHuddle, highlightCandy } = opts;
  const blankRules = Boolean(printOpts.blankRules);
  const pCardColor = card.cardColor || "";

  let cells = "";
  for (let i = 0; i < WB_ROWS; i++) {
    const play = card.data[i];
    const playNum = getWristbandCellNumber(cardIdx, i, WB_ROWS);
    const custom = cellCustomizations[`${cardIdx}-${i}`] || {};
    const writeIn = renderWristbandCellWriteIn(custom, { forceStandalone: !play, displayOptions: opts });
    const respText = blankRules ? "" : getPlayerAssignmentText(play, custom, posKey);

    const isHuddle = highlightHuddle && play && play.tempo && play.tempo.toLowerCase() === "huddle";
    const isCandy = highlightCandy && play && play.tempo && play.tempo.toLowerCase() === "candy";
    const bg = getCellBgColor(custom, isHuddle, isCandy, i, pCardColor);
    const numBg = bg || (wristbandHeaderColor === "transparent" ? "transparent" : wristbandHeaderColor);
    const numFg = bg
      ? (isColorDark(bg) ? "white" : UI_COLORS.textDark)
      : (wristbandHeaderColor === "transparent" ? UI_COLORS.textDark : "white");

    cells += `<div class="wristband-cell num-cell" style="background:${numBg};color:${numFg};">${playNum}</div>`;

    if (play) {
      let cellStyle = bg ? `background:${bg};` : "";
      cellStyle += custom.borderColor ? `border:2px solid ${custom.borderColor};` : "";
      cellStyle += custom.textColor ? `color:${custom.textColor};` : "";
      const cellInner = renderWristbandCellCall(play, custom, opts);
      cells += `<div class="wristband-cell filled" style="${cellStyle}"><span class="cell-play">${cellInner} ${writeIn}</span></div>`;
    } else {
      cells += `<div class="wristband-cell" style="${custom.borderColor ? `border:2px solid ${custom.borderColor};` : ""}">${writeIn ? `<span class="cell-play">${writeIn}</span>` : ""}</div>`;
    }

    cells += blankRules
      ? '<div class="wristband-cell pc-print-assignment pc-print-assignment-blank"><span aria-hidden="true"></span></div>'
      : `<div class="wristband-cell pc-print-assignment">${escapeHtml(respText)}</div>`;
  }

  return `<div class="pc-print-card-wrap">
    <div class="wristband-card">
      <div class="wristband-grid" style="grid-template-columns:22px 1fr 1fr;grid-template-rows:repeat(${WB_ROWS},1fr);">
        ${cells}
      </div>
    </div>
  </div>`;
}

let wbPrintPreviewMode = "classic-sheet";

function _getWbPrintScriptPageMeta(card) {
  const name = String(card?.name || "").trim();
  const match = name.match(/^(.+?)\s+(\d+)\/(\d+)$/);
  if (!match) return null;
  const page = parseInt(match[2], 10);
  const total = parseInt(match[3], 10);
  if (!Number.isInteger(page) || !Number.isInteger(total) || page < 1 || total < page) {
    return null;
  }
  return {
    title: match[1].trim(),
    page,
    total,
  };
}

function _getWbPrintCardPlayCount(card) {
  return (card?.data || [])
    .slice(0, getActiveWristbandCellCount())
    .filter(Boolean).length;
}

function _getWbDefaultPrintCardIndexes(isPlayer) {
  const playableIndexes = wristbandCards
    .map((card, cardIdx) => ({ card, cardIdx, count: _getWbPrintCardPlayCount(card) }))
    .filter((entry) => entry.count > 0);
  if (playableIndexes.length === 0) return [];

  if (isPlayer) {
    const scriptGroups = new Map();
    playableIndexes.forEach(({ card, cardIdx }) => {
      const meta = _getWbPrintScriptPageMeta(card);
      if (!meta) return;
      const key = `${meta.title}::${meta.total}`;
      if (!scriptGroups.has(key)) {
        scriptGroups.set(key, { title: meta.title, total: meta.total, entries: [] });
      }
      scriptGroups.get(key).entries.push({ cardIdx, page: meta.page });
    });

    if (scriptGroups.size > 0) {
      const activeGroup = Array.from(scriptGroups.values()).find((group) =>
        group.entries.some((entry) => entry.cardIdx === currentCardIndex),
      );
      const groups = Array.from(scriptGroups.values());
      const group = activeGroup || groups[groups.length - 1];
      return group.entries
        .slice()
        .sort((left, right) => left.page - right.page)
        .map((entry) => entry.cardIdx);
    }
  }

  const activeEntry = playableIndexes.find((entry) => entry.cardIdx === currentCardIndex);
  return [activeEntry?.cardIdx ?? playableIndexes[0].cardIdx];
}

function _getWbPrintCardLabel(card, cardIdx, count) {
  const meta = _getWbPrintScriptPageMeta(card);
  if (meta) {
    return {
      primary: `Page ${meta.page} of ${meta.total}`,
      secondary: `${meta.title} · ${count} play${count === 1 ? "" : "s"}`,
      isScriptPage: true,
    };
  }
  return {
    primary: card?.name || `Card ${cardIdx + 1}`,
    secondary: `${count} play${count === 1 ? "" : "s"}`,
    isScriptPage: false,
  };
}

function openWristbandPrintPreview(requestedMode = "classic") {
  const hasPlays = wristbandCards.some((card) =>
    card.data?.slice(0, getActiveWristbandCellCount()).some(Boolean),
  );
  if (!hasPlays) {
    showToast("No plays on the wristband to print.", { type: "warning" });
    return;
  }

  const isPlayer = String(requestedMode).startsWith("player");
  const layoutSelect = document.getElementById("wbPrintLayoutMode");
  if (!layoutSelect) return;
  const sizeSelect = document.getElementById("wbPrintSizeMode");
  if (sizeSelect) {
    const previousSize = _getWbPrintProfile(sizeSelect.value).id;
    sizeSelect.innerHTML = Object.values(WRISTBAND_PRINT_PROFILES)
      .filter((profile) => !(isPlayer && profile.classicOnly))
      .map(
        (profile) =>
          `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.label)} (${escapeHtml(profile.sizeLabel)})</option>`,
      )
      .join("");
    // A 3-column card reads best on the 6 x 4 index card; offer it by default.
    const defaultSize = !isPlayer && getWristbandColumnCount() === 3 && previousSize === WRISTBAND_DEFAULT_PRINT_PROFILE
      ? "indexCard"
      : previousSize;
    sizeSelect.value = sizeSelect.querySelector(`option[value="${defaultSize}"]`) ? defaultSize : WRISTBAND_DEFAULT_PRINT_PROFILE;
  }
  layoutSelect.innerHTML = isPlayer
    ? `
      <option value="player-one">One wristband per page</option>
      <option value="player-three">Copies per page</option>
      <option value="player-all">Selected positions per page</option>
    `
    : `
      <option value="classic-one">One wristband per page</option>
      <option value="classic-sheet">Cards per page</option>
      <option value="classic-three">Copies of each card per page</option>
    `;
  wbPrintPreviewMode = isPlayer
    ? (requestedMode === "player" ? "player-all" : requestedMode)
    : "classic-sheet";
  layoutSelect.value = wbPrintPreviewMode;

  const defaultCardIndexes = new Set(_getWbDefaultPrintCardIndexes(isPlayer));
  const previewCardSelect = document.getElementById("wbPrintPreviewCard");
  if (previewCardSelect) previewCardSelect.value = "";
  const hasScriptPages = wristbandCards.some((card) => _getWbPrintScriptPageMeta(card));
  const cardLegend = document.getElementById("wbPrintCardLegend");
  const cardHelp = document.getElementById("wbPrintCardHelp");
  if (cardLegend) {
    cardLegend.textContent = isPlayer && hasScriptPages ? "Script Pages" : "Cards";
  }
  if (cardHelp) {
    if (isPlayer && hasScriptPages) {
      cardHelp.textContent = "Defaults to the active script page group when available. Use Default, All, or Clear to change the print target.";
    } else if (defaultCardIndexes.has(currentCardIndex)) {
      cardHelp.textContent = "Defaults to the current card. Select more cards for a multi-card print.";
    } else {
      cardHelp.textContent = "The current card is empty in this format. Defaults to the first card with plays.";
    }
  }

  const cardChoices = document.getElementById("wbPrintCardChoices");
  if (cardChoices) {
    cardChoices.innerHTML = wristbandCards
      .map((card, cardIdx) => {
        const count = _getWbPrintCardPlayCount(card);
        const label = _getWbPrintCardLabel(card, cardIdx, count);
        return `<label class="wb-print-card-choice-row${label.isScriptPage ? " is-script-page" : ""}">
          <input type="checkbox" class="wb-print-card-choice" value="${cardIdx}" ${defaultCardIndexes.has(cardIdx) ? "checked" : ""} ${count > 0 ? "" : "disabled"}
            data-onchange="renderWristbandPrintPreview" />
          <span class="wb-print-choice-copy">
            <span class="wb-print-choice-title">${escapeHtml(label.primary)}</span>
            <small>${escapeHtml(label.secondary)}</small>
          </span>
        </label>`;
      })
      .join("");
  }

  const positionChoices = document.getElementById("wbPrintPositionChoices");
  if (positionChoices) {
    positionChoices.innerHTML = PLAYER_WRISTBAND_POSITIONS.map(
      (position) => `<label>
        <input type="checkbox" class="wb-print-position-choice" value="${escapeHtml(position.key)}"
          ${wbPrintPreviewMode === "player-all" || position.key === wbPlayerCardPos ? "checked" : ""}
          data-onchange="renderWristbandPrintPreview" />
        <span>${escapeHtml(position.label)}</span>
      </label>`,
    ).join("");
  }

  const blankRulesToggle = document.getElementById("wbPrintBlankRules");
  if (blankRulesToggle) {
    blankRulesToggle.checked = Boolean(
      isPlayer && getWristbandDisplayOptions().blankPlayerRules,
    );
  }

  const overlay = setWristbandOverlayVisibility(
    "wbPrintPreviewOverlay",
    true,
    { visibilityClass: "show", openClass: true },
  );
  renderWristbandPrintPreview();
  if (overlay) {
    openLayer(overlay, {
      exclusive: false,
      safeArea: false,
      scrollElement: overlay.querySelector(".wb-print-preview-modal"),
      onEscape: closeWristbandPrintPreview,
    });
  }
}

function closeWristbandPrintPreview() {
  closeLayer("wbPrintPreviewOverlay");
  setWristbandOverlayVisibility(
    "wbPrintPreviewOverlay",
    false,
    { visibilityClass: "show", openClass: true },
  );
}

function _getSelectedWbPrintCards() {
  return Array.from(document.querySelectorAll(".wb-print-card-choice:checked"))
    .map((input) => parseInt(input.value, 10))
    .filter((cardIdx) => Number.isInteger(cardIdx) && wristbandCards[cardIdx]);
}

function _getSelectedWbPrintPositions() {
  return Array.from(
    document.querySelectorAll(".wb-print-position-choice:checked"),
  ).map((input) => input.value);
}

function _getWbPrintBlankRules() {
  return Boolean(document.getElementById("wbPrintBlankRules")?.checked);
}

function _setWbPrintChoices(selector, checked) {
  document.querySelectorAll(selector).forEach((input) => {
    if (!input.disabled) input.checked = checked;
  });
  renderWristbandPrintPreview();
}

function selectAllWbPrintCards() {
  _setWbPrintChoices(".wb-print-card-choice", true);
}

function clearAllWbPrintCards() {
  _setWbPrintChoices(".wb-print-card-choice", false);
}

function selectCurrentWbPrintCard() {
  const current = _getWbDefaultPrintCardIndexes(
    String(wbPrintPreviewMode).startsWith("player"),
  );
  const currentSet = new Set(current);
  document.querySelectorAll(".wb-print-card-choice").forEach((input) => {
    const cardIdx = parseInt(input.value, 10);
    input.checked = currentSet.has(cardIdx) && !input.disabled;
  });
  renderWristbandPrintPreview();
}

function selectAllWbPrintPositions() {
  _setWbPrintChoices(".wb-print-position-choice", true);
}

function clearAllWbPrintPositions() {
  _setWbPrintChoices(".wb-print-position-choice", false);
}

function _getWristbandPrintWarnings(cardIndexes, positionKeys, isPlayer, blankRules = false) {
  const warnings = [];
  const signatures = new Map();
  let longCalls = 0;
  let longAssignments = 0;
  cardIndexes.forEach((cardIdx) => {
    const card = wristbandCards[cardIdx];
    if (!card) return;
    card.data.slice(0, isPlayer ? WB_ROWS : getActiveWristbandCellCount()).forEach((play, cellIdx) => {
      if (!play) return;
      const signature = playSignature(play);
      signatures.set(signature, (signatures.get(signature) || 0) + 1);
      const callLength = [
        play.personnel,
        play.formation,
        play.protection,
        play.play,
        play.lineCall,
      ].filter(Boolean).join(" ").length;
      if (callLength > 70) longCalls += 1;
      if (isPlayer && !blankRules) {
        const custom = cellCustomizations[`${cardIdx}-${cellIdx}`] || {};
        positionKeys.forEach((positionKey) => {
          if (getPlayerAssignmentText(play, custom, positionKey).length > 70) {
            longAssignments += 1;
          }
        });
      }
    });
    if (isPlayer && card.data.slice(WB_ROWS).some(Boolean)) {
      warnings.push(`${card.name || `Card ${cardIdx + 1}`} has saved calls hidden in Player format.`);
    }
  });
  const duplicateCount = Array.from(signatures.values()).filter((count) => count > 1).length;
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} repeated play${duplicateCount === 1 ? "" : "s"} found in the selected cards.`);
  }
  if (longCalls > 0) {
    warnings.push(`${longCalls} long play call${longCalls === 1 ? "" : "s"} may print tightly.`);
  }
  if (longAssignments > 0) {
    warnings.push(`${longAssignments} long assignment${longAssignments === 1 ? "" : "s"} may wrap.`);
  }
  return warnings;
}

function _getWbPrintCallRects(call, range) {
  range.selectNodeContents(call);
  return Array.from(range.getClientRects());
}

function _wbPrintCallClipped(call, range, checkHeight = false) {
  if (!call.clientWidth) return false;
  const cellBounds = call.closest(".wristband-cell").getBoundingClientRect();
  const callBounds = call.getBoundingClientRect();
  const left = Math.max(callBounds.left, cellBounds.left);
  const right = Math.min(callBounds.right, cellBounds.right);
  return _getWbPrintCallRects(call, range).some((rect) =>
    rect.left < left - 1 || rect.right > right + 1 ||
    (checkHeight && (rect.top < cellBounds.top - 1 || rect.bottom > cellBounds.bottom + 1)),
  );
}

function _countWbClippedPreviewCells(card) {
  const range = document.createRange();
  const checkHeight = card.classList.contains("wb-print-classic-standard");
  return Array.from(card.querySelectorAll(".cell-play")).filter((call) =>
    _wbPrintCallClipped(call, range, checkHeight),
  ).length;
}

function _getWbPrintRowMinimum(calls, range) {
  return Math.max(0, ...calls.map((call) => {
    const cell = call.parentElement;
    const cellStyle = getComputedStyle(cell);
    const edges = parseFloat(cellStyle.borderTopWidth) + parseFloat(cellStyle.borderBottomWidth);
    const box = call.getBoundingClientRect();
    const ink = _getWbPrintCallRects(call, range);
    const overhang = Math.max(0, ...ink.map((rect) => Math.max(box.top - rect.top, rect.bottom - box.bottom)));
    const height = Math.max(parseFloat(cellStyle.lineHeight), box.height + 2 * overhang) + edges;
    return Math.ceil(height * 10) / 10;
  }));
}

function _fitWbClassicStandardCard(card) {
  if (!card.classList.contains("wb-print-classic-standard")) return;
  const grid = card.querySelector(".wristband-grid");
  const range = document.createRange();
  const rows = Array.from({ length: WB_ROWS }, () => []);
  for (const cell of grid.querySelectorAll("[data-print-row]")) {
    rows[Number(cell.dataset.printRow)].push(cell.firstElementChild);
  }
  card.classList.add("wb-print-classic-measuring");
  try {
    const overflowing = rows.map((calls) => calls.filter((call) => _wbPrintCallClipped(call, range)));
    if (!overflowing.some((calls) => calls.length)) return;

    const minimums = rows.map((calls) => _getWbPrintRowMinimum(calls, range));
    let available = grid.getBoundingClientRect().height - minimums.reduce((sum, height) => sum + height, 0);
    for (const calls of overflowing) {
      for (const call of calls) call.classList.add("wb-print-wrap-call");
    }

    // Spend spare height on rows that can fit their exact text without
    // shrinking call lettering or removing the adjacent numbered slot.
    overflowing.forEach((calls, row) => {
      if (!calls.length) return;
      const fittingCalls = calls.filter((call) => !_wbPrintCallClipped(call, range));
      for (const call of calls) {
        if (!fittingCalls.includes(call)) call.classList.remove("wb-print-wrap-call");
      }
      if (!fittingCalls.length) return;
      const minimum = _getWbPrintRowMinimum(rows[row], range);
      const extra = Math.max(0, minimum - minimums[row]);
      if (extra <= available) {
        available -= extra;
        minimums[row] = minimum;
      } else {
        for (const call of fittingCalls) call.classList.remove("wb-print-wrap-call");
      }
    });
    if (grid.querySelector(".wb-print-wrap-call")) {
      grid.style.setProperty("--wb-print-classic-rows", minimums.map((height) => `minmax(${height}px, 1fr)`).join(" "));
    }
  } finally {
    card.classList.remove("wb-print-classic-measuring");
  }
}

function _fitWbClassicPrintJob(cardHtml, profileId) {
  if (profileId !== "standard" || getWristbandColumnCount() !== 2) return cardHtml;
  const measurement = document.createElement("div");
  measurement.className = "wb-print-preview-measurement";
  measurement.setAttribute("aria-hidden", "true");
  measurement.innerHTML = cardHtml.join("");
  document.body.appendChild(measurement);
  try {
    return Array.from(measurement.children, (card) => {
      _fitWbClassicStandardCard(card);
      return card.outerHTML;
    });
  } finally {
    measurement.remove();
  }
}

function _getWbPreviewCardIndex(cardIndexes) {
  const select = document.getElementById("wbPrintPreviewCard");
  if (!select) return cardIndexes[0];
  const priorIndex = parseInt(select.value, 10);
  const index = cardIndexes.includes(priorIndex) ? priorIndex : cardIndexes[0];
  select.closest("label").hidden = cardIndexes.length < 2;
  select.replaceChildren(...cardIndexes.map((cardIdx) =>
    new Option(wristbandCards[cardIdx]?.name || `Card ${cardIdx + 1}`, String(cardIdx)),
  ));
  select.value = index == null ? "" : String(index);
  return index;
}

function _renderWbPrintPreviewCards(canvas, cardIndexes, isPlayer, positionKey, blankRules, profileId) {
  const previewIndex = _getWbPreviewCardIndex(cardIndexes);
  const opts = getWristbandDisplayOptions();
  const printDisplayCache = new Map();
  const measurement = document.createElement("div");
  measurement.className = "wb-print-preview-measurement";
  measurement.setAttribute("aria-hidden", "true");
  const cards = cardIndexes.map((cardIdx) => {
    const card = wristbandCards[cardIdx];
    const target = cardIdx === previewIndex ? canvas : measurement;
    target.insertAdjacentHTML("beforeend", isPlayer
      ? _buildPlayerPrintCard(card, cardIdx, positionKey, opts, { blankRules })
      : _buildClassicWristbandPrintCard(card, cardIdx, opts, printDisplayCache, profileId));
    const element = target.lastElementChild;
    if (!isPlayer) element.classList.add("wb-print-preview-classic-card");
    return { cardIdx, element };
  });
  canvas.appendChild(measurement);
  const counts = new Map(cards.map(({ cardIdx, element }) => {
    _fitWbClassicStandardCard(element);
    return [cardIdx, _countWbClippedPreviewCells(element)];
  }));
  measurement.remove();

  const select = document.getElementById("wbPrintPreviewCard");
  for (const option of select?.options || []) {
    const clipped = counts.get(Number(option.value));
    if (clipped) option.textContent += ` (${clipped} clipped)`;
  }
  const warnings = [];
  const inPreview = counts.get(previewIndex) || 0;
  if (inPreview) warnings.push(inPreview === 1
    ? "One call cell is clipped on the previewed card."
    : `${inPreview} call cells are clipped on the previewed card.`);

  counts.delete(previewIndex);
  const otherCards = Array.from(counts.values()).filter(Boolean);
  const outsidePreview = otherCards.reduce((sum, count) => sum + count, 0);
  if (outsidePreview) {
    const cardsLabel = otherCards.length === 1 ? "another selected card" : `${otherCards.length} other selected cards`;
    warnings.push(outsidePreview === 1
      ? `One call cell is clipped on ${cardsLabel}.`
      : `${outsidePreview} call cells are clipped on ${cardsLabel}.`);
  }
  return warnings;
}

function renderWristbandPrintPreview() {
  const layoutSelect = document.getElementById("wbPrintLayoutMode");
  if (!layoutSelect) return;
  wbPrintPreviewMode = layoutSelect.value || wbPrintPreviewMode;
  const isPlayer = wbPrintPreviewMode.startsWith("player");
  const printProfile = _getSelectedWbPrintProfile();
  const cardIndexes = _getSelectedWbPrintCards();
  const positionKeys = _getSelectedWbPrintPositions();
  const blankRules = isPlayer && _getWbPrintBlankRules();
  const positionFieldset = document.getElementById("wbPrintPositionFieldset");
  const learningFieldset = document.getElementById("wbPrintLearningFieldset");
  positionFieldset?.classList.toggle("hidden", !isPlayer);
  learningFieldset?.classList.toggle("hidden", !isPlayer);
  // Text size applies to classic cards only.
  document.getElementById("wbPrintFontAdjustField")?.classList.toggle("hidden", isPlayer);

  let pageCount = 0;
  if (wbPrintPreviewMode === "classic-sheet") {
    pageCount = Math.ceil(cardIndexes.length / Math.max(1, printProfile.cardsPerSheet));
  } else if (wbPrintPreviewMode.startsWith("classic")) {
    pageCount = cardIndexes.length;
  } else if (wbPrintPreviewMode === "player-all") {
    pageCount =
      cardIndexes.length *
      Math.ceil(positionKeys.length / Math.max(1, printProfile.positionsPerPage));
  } else {
    pageCount = cardIndexes.length;
  }

  const summary = document.getElementById("wbPrintPreviewSummary");
  const selectedPlayCount = cardIndexes.reduce((count, cardIdx) => {
    const card = wristbandCards[cardIdx];
    if (!card) return count;
    const printableCells = isPlayer ? WB_ROWS : getActiveWristbandCellCount();
    return count + card.data.slice(0, printableCells).filter(Boolean).length;
  }, 0);
  const coverage = document.getElementById("wbPrintPreviewCoverage");
  if (coverage) {
    const positionCoverage = isPlayer
      ? ` · ${positionKeys.length} position${positionKeys.length === 1 ? "" : "s"}`
      : "";
    coverage.textContent = `${selectedPlayCount} play${selectedPlayCount === 1 ? "" : "s"} selected across ${cardIndexes.length} card${cardIndexes.length === 1 ? "" : "s"}${positionCoverage}`;
  }
  if (summary) {
    const cardNoun = isPlayer && cardIndexes.some((cardIdx) =>
      _getWbPrintScriptPageMeta(wristbandCards[cardIdx]),
    )
      ? "script page"
      : "card";
    let pageDetail = "1 / page";
    if (wbPrintPreviewMode === "classic-sheet") {
      pageDetail = `${printProfile.cardsPerSheet} card${printProfile.cardsPerSheet === 1 ? "" : "s"} / page`;
    } else if (wbPrintPreviewMode === "classic-three" || wbPrintPreviewMode === "player-three") {
      pageDetail = `${printProfile.copiesPerPage} cop${printProfile.copiesPerPage === 1 ? "y" : "ies"} / page`;
    } else if (wbPrintPreviewMode === "player-all") {
      pageDetail = `${printProfile.positionsPerPage} position${printProfile.positionsPerPage === 1 ? "" : "s"} / page`;
    }
    summary.textContent = `${cardIndexes.length} ${cardNoun}${cardIndexes.length === 1 ? "" : "s"} · ${pageCount} print page${pageCount === 1 ? "" : "s"} · ${printProfile.sizeLabel} · ${pageDetail}${blankRules ? " · blank rules" : ""}`;
  }

  const warnings = [];
  if (cardIndexes.length === 0) warnings.push("Select at least one card.");
  if (isPlayer && positionKeys.length === 0) warnings.push("Select at least one position.");
  if (isPlayer && wbPrintPreviewMode !== "player-all" && positionKeys.length > 1) {
    warnings.push("One-position layouts print the first selected position only.");
  }
  if (printProfile.id === "flag") {
    warnings.push("Flag note cards are shorter than standard wristbands; long calls and rules may print tighter.");
  }
  warnings.push(
    ..._getWristbandPrintWarnings(cardIndexes, positionKeys, isPlayer, blankRules),
  );

  const canvas = document.getElementById("wbPrintPreviewCanvas");
  if (canvas) {
    canvas.innerHTML = "";
    canvas.style.setProperty("--wristband-print-width", printProfile.width);
    canvas.style.setProperty("--wristband-print-height", printProfile.height);
    canvas.style.setProperty("--wb-print-preview-rows", String(WB_ROWS));
    canvas.dataset.wbPrintSize = printProfile.id;
    const previewPositionKey = positionKeys.includes(wbPlayerCardPos)
      ? wbPlayerCardPos
      : positionKeys[0] || wbPlayerCardPos || "respQ";
    warnings.push(..._renderWbPrintPreviewCards(canvas, cardIndexes, isPlayer, previewPositionKey, blankRules, printProfile.id));
  }

  const warningContainer = document.getElementById("wbPrintPreviewWarnings");
  if (warningContainer) {
    warningContainer.innerHTML = warnings.length
      ? warnings.map((warning) => `<div>${escapeHtml(warning)}</div>`).join("")
      : "<div class=\"wb-print-ready\">Ready to print at Actual Size / 100%.</div>";
  }

  const executeButton = document.getElementById("wbExecutePrintBtn");
  if (executeButton) {
    executeButton.disabled =
      cardIndexes.length === 0 || (isPlayer && positionKeys.length === 0);
  }
}

function executeWristbandPrintPreview() {
  const cardIndexes = _getSelectedWbPrintCards();
  const positionKeys = _getSelectedWbPrintPositions();
  const blankRules = _getWbPrintBlankRules();
  const printProfile = _getSelectedWbPrintProfile();
  if (cardIndexes.length === 0) return;
  closeWristbandPrintPreview();

  if (wbPrintPreviewMode === "classic-one") {
    _executeClassicWristbandPrint(cardIndexes, "one-per-page", printProfile.id);
  } else if (wbPrintPreviewMode === "classic-three") {
    _executeClassicWristbandPrint(cardIndexes, "three-copies", printProfile.id);
  } else if (wbPrintPreviewMode === "classic-sheet") {
    _executeClassicWristbandPrint(cardIndexes, "sheet", printProfile.id);
  } else if (wbPrintPreviewMode === "player-one") {
    _executePrintOnePlayerCard(cardIndexes, positionKeys[0], {
      blankRules,
      printSize: printProfile.id,
    });
  } else if (wbPrintPreviewMode === "player-three") {
    _executePrintThreePlayerCardCopies(cardIndexes, positionKeys[0], {
      blankRules,
      printSize: printProfile.id,
    });
  } else {
    _executePrintAllPlayerCards(cardIndexes, positionKeys, {
      blankRules,
      printSize: printProfile.id,
    });
  }
}

function printOnePlayerCard() {
  openWristbandPrintPreview("player-one");
}

function printThreePlayerCardCopies() {
  openWristbandPrintPreview("player-three");
}

function printAllPlayerCards() {
  openWristbandPrintPreview("player-all");
}

/** Print one copy of each card for the current position, one wristband per page. */
function _executePrintOnePlayerCard(cardIndexes, positionKey, printOpts = {}) {
  if (!wristbandCards.some((c) => c.data?.slice(0, WB_ROWS).some(Boolean))) {
    showToast("No plays on the wristband to print.", { type: "warning" });
    return;
  }
  const printProfile = _getWbPrintProfile(printOpts.printSize);
  const posKey = positionKey || wbPlayerCardPos || "respQ";
  const posLabel = _playerPositionLabel(posKey);
  const opts = getWristbandDisplayOptions();

  const printContainer = document.getElementById("playerCardPrint");
  const printContent = document.getElementById("playerCardPrintContent");
  if (!printContainer || !printContent) return;

  let allHtml = "";
  (cardIndexes || []).forEach((cardIdx) => {
    const card = wristbandCards[cardIdx];
    if (!card?.data?.slice(0, WB_ROWS).some(Boolean)) return;
    const cardName = card.name || `Card ${cardIdx + 1}`;
    const cardBlock = _buildPlayerPrintCard(card, cardIdx, posKey, opts, printOpts);
    allHtml += `<div class="pc-print-page pc-print-single">
      <div class="pc-print-page-header">
        <span class="pc-print-pos-label">${escapeHtml(posLabel)}</span>
        <span class="pc-print-card-name">${escapeHtml(cardName)}</span>
      </div>
      ${cardBlock}
    </div>`;
  });

  _triggerPlayerPrint(
    printContainer,
    printContent,
    allHtml,
    `Player Wristband \u2014 ${posLabel}`,
    "portrait",
    printProfile.id,
  );
}

/** Print three identical copies of each card for the current position. */
function _executePrintThreePlayerCardCopies(cardIndexes, positionKey, printOpts = {}) {
  if (!wristbandCards.some((c) => c.data?.slice(0, WB_ROWS).some(Boolean))) {
    showToast("No plays on the wristband to print.", { type: "warning" });
    return;
  }
  const printProfile = _getWbPrintProfile(printOpts.printSize);
  const copyCount = Math.max(1, printProfile.copiesPerPage || 1);
  const posKey = positionKey || wbPlayerCardPos || "respQ";
  const posLabel = _playerPositionLabel(posKey);
  const opts = getWristbandDisplayOptions();
  const printContainer = document.getElementById("playerCardPrint");
  const printContent = document.getElementById("playerCardPrintContent");
  if (!printContainer || !printContent) return;

  const allHtml = (cardIndexes || [])
    .map((cardIdx) => {
      const card = wristbandCards[cardIdx];
      if (!card?.data?.slice(0, WB_ROWS).some(Boolean)) return "";
      const cardName = card.name || `Card ${cardIdx + 1}`;
      const cardBlock = _buildPlayerPrintCard(card, cardIdx, posKey, opts, printOpts);
      const cardCopies = Array.from({ length: copyCount }, () => cardBlock).join("");
      return `<div class="pc-print-page">
        <div class="pc-print-page-header">
          <span class="pc-print-pos-label">${escapeHtml(posLabel)}</span>
          <span class="pc-print-card-name">${escapeHtml(cardName)}</span>
        </div>
        ${cardCopies}
      </div>`;
    })
    .join("");

  _triggerPlayerPrint(
    printContainer,
    printContent,
    allHtml,
    `Player Wristband \u2014 ${posLabel} \u2014 ${copyCount} Copies`,
    "portrait",
    printProfile.id,
  );
}

/**
 * "Print All" — all positions, 3 per portrait page.
 * Each page stacks 3 position cards with their assignments.
 */
function _executePrintAllPlayerCards(cardIndexes, positionKeys, printOpts = {}) {
  if (!wristbandCards.some((c) => c.data?.slice(0, WB_ROWS).some(Boolean))) {
    showToast("No plays on the wristband to print.", { type: "warning" });
    return;
  }
  const printProfile = _getWbPrintProfile(printOpts.printSize);
  const positionsPerPage = Math.max(1, printProfile.positionsPerPage || 1);
  const opts = getWristbandDisplayOptions();

  const printContainer = document.getElementById("playerCardPrint");
  const printContent = document.getElementById("playerCardPrintContent");
  if (!printContainer || !printContent) return;

  let allHtml = "";

  // For each wristband card, print positions in groups sized to the selected card profile.
  const positions = PLAYER_WRISTBAND_POSITIONS.filter((position) =>
    (positionKeys || []).includes(position.key),
  );
  (cardIndexes || []).forEach((cardIdx) => {
    const card = wristbandCards[cardIdx];
    if (!card?.data?.slice(0, WB_ROWS).some(Boolean)) return;
    const cardName = card.name || `Card ${cardIdx + 1}`;
    for (let p = 0; p < positions.length; p += positionsPerPage) {
      const group = positions.slice(p, p + positionsPerPage);
      let pageBlocks = "";
      group.forEach((pos) => {
        const posBlock = _buildPlayerPrintCard(card, cardIdx, pos.key, opts, printOpts);
        pageBlocks += `<div class="pc-print-stack-item">
          <div class="pc-print-page-header">
            <span class="pc-print-pos-label">${escapeHtml(pos.label)}</span>
            <span class="pc-print-card-name">${escapeHtml(cardName)}</span>
          </div>
          ${posBlock}
        </div>`;
      });
      allHtml += `<div class="pc-print-page pc-print-stacked">${pageBlocks}</div>`;
    }
  });

  _triggerPlayerPrint(
    printContainer,
    printContent,
    allHtml,
    "Player Wristbands \u2014 All Positions",
    "portrait",
    printProfile.id,
  );
}

function _triggerPlayerPrint(
  printContainer,
  printContent,
  html,
  title,
  orientation,
  printSizeId = null,
) {
  printContent.innerHTML = html;
  document.body.dataset.printMode = "playerCards";
  printContainer.classList.remove("hidden");
  const restorePrintDimensions = _applyWristbandPrintDimensions(printSizeId);

  // Directly hide all other body children so they don't show through Chrome's print dialog
  const _ghostEls = Array.from(document.body.children).filter(el => el !== printContainer);
  _ghostEls.forEach(el => { el.style.visibility = "hidden"; });

  setupPrintPageStyle(`
    @media print {
      @page { size: letter ${orientation}; margin: 0; }
    }
  `);

  setTimeout(() => {
    try {
      const restoreTitle = typeof setPrintTitle === "function" ? setPrintTitle(title) : () => { };
      window.print();
      if (typeof restoreTitle === "function") restoreTitle();
    } finally {
      _ghostEls.forEach(el => { el.style.visibility = ""; });
      restorePrintDimensions();
      printContainer.classList.add("hidden");
      delete document.body.dataset.printMode;
    }
  }, 100);
}


async function _prepareWbLogoDataUrl(file) {
  const dataUrl = await _readWbLogoFileAsDataUrl(file);
  const image = await _loadWbLogoImage(dataUrl);
  const maxSide = 2200;
  const largestSide = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height);
  if (file.size <= 1500000 && largestSide <= maxSide) {
    return dataUrl;
  }

  const scale = Math.min(1, maxSide / Math.max(1, largestSide));
  const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
  const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);

  const outputType = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return outputType === "image/jpeg"
    ? canvas.toDataURL(outputType, 0.88)
    : canvas.toDataURL(outputType);
}


async function _createWbSmartCenteredLogoDataUrl(dataUrl) {
  const image = await _loadWbLogoImage(dataUrl);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = sourceWidth;
  sourceCanvas.height = sourceHeight;
  const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  sourceCtx.clearRect(0, 0, sourceWidth, sourceHeight);
  sourceCtx.drawImage(image, 0, 0, sourceWidth, sourceHeight);

  const bounds = _findWbLogoInkBounds(
    sourceCtx.getImageData(0, 0, sourceWidth, sourceHeight),
  );
  const targetWidth = 1500;
  const targetHeight = Math.round(targetWidth * 2.6 / 4.5);
  const targetCanvas = document.createElement("canvas");
  targetCanvas.width = targetWidth;
  targetCanvas.height = targetHeight;
  const targetCtx = targetCanvas.getContext("2d");
  targetCtx.clearRect(0, 0, targetWidth, targetHeight);

  const margin = 0.08;
  const availableWidth = targetWidth * (1 - margin * 2);
  const availableHeight = targetHeight * (1 - margin * 2);
  const scale = Math.min(
    availableWidth / Math.max(1, bounds.width),
    availableHeight / Math.max(1, bounds.height),
  );
  const drawWidth = bounds.width * scale;
  const drawHeight = bounds.height * scale;
  const drawX = (targetWidth - drawWidth) / 2;
  const drawY = (targetHeight - drawHeight) / 2;

  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = "high";
  targetCtx.drawImage(
    sourceCanvas,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  );
  return targetCanvas.toDataURL("image/png");
}


let wbLogoImageRevision = 0;

async function _refreshWbLogoSmartDataUrl(opts = {}) {
  const settings = _getWbLogoCardSettings();
  const sourceDataUrl = settings.originalDataUrl || settings.dataUrl;
  if (!settings.smartCenter || !sourceDataUrl) return false;
  if (!opts.force && settings.smartDataUrl) return true;
  const revision = wbLogoImageRevision;
  const isCurrentImage = () => {
    const latest = _getWbLogoCardSettings();
    return revision === wbLogoImageRevision && latest.smartCenter &&
      (latest.originalDataUrl || latest.dataUrl) === sourceDataUrl;
  };
  try {
    const smartDataUrl = await _createWbSmartCenteredLogoDataUrl(sourceDataUrl);
    if (!isCurrentImage()) return false;
    const saved = _saveWbLogoCardSettings({ smartDataUrl });
    if (saved) renderWbLogoCardModal();
    return saved;
  } catch (err) {
    if (!isCurrentImage()) return false;
    console.warn("Could not smart-center logo:", err);
    if (opts.showToast) {
      showToast("Could not auto-center that logo. Printing the original image.", {
        type: "warning",
      });
    }
    return false;
  }
}


async function handleWbLogoCardUpload(event) {
  const input = event?.target;
  const file = input?.files?.[0];
  if (!file) return;
  input.value = "";
  if (!file.type || !file.type.startsWith("image/")) {
    showToast("Choose a PNG, JPG, or other image file.", { type: "warning" });
    return;
  }

  const revision = ++wbLogoImageRevision;
  try {
    const dataUrl = await _prepareWbLogoDataUrl(file);
    if (revision !== wbLogoImageRevision) return;
    const saved = _saveWbLogoCardSettings({
      dataUrl,
      originalDataUrl: dataUrl,
      smartDataUrl: "",
      name: file.name || "School logo",
      smartCenter: true,
    });
    if (!saved) {
      showToast("Logo could not be saved. Try a smaller image.", { type: "error" });
      return;
    }
    renderWbLogoCardModal();
    await _refreshWbLogoSmartDataUrl({ force: true, showToast: true });
    if (revision === wbLogoImageRevision) showToast("Logo saved for wristband printing.", { type: "success" });
  } catch (err) {
    if (revision !== wbLogoImageRevision) return;
    console.error("handleWbLogoCardUpload error:", err);
    showToast("Could not load that logo image.", { type: "error" });
  }
}


async function clearWbLogoCard() {
  const settings = _getWbLogoCardSettings();
  if (!settings.dataUrl) return;
  const revision = wbLogoImageRevision;
  const ok = await showConfirm("Remove the saved logo card image?", {
    title: "Remove Logo Card",
    icon: "🖼️",
    confirmText: "Remove",
    danger: true,
    returnFocus: document.getElementById("wbLogoCardRemoveBtn"),
  });
  if (!ok || revision !== wbLogoImageRevision || _getWbLogoCardSettings().dataUrl !== settings.dataUrl) return;
  wbLogoImageRevision++;
  storageManager.remove(STORAGE_KEYS.WRISTBAND_LOGO_CARD);
  renderWbLogoCardModal();
  focusLayerElement(document.querySelector('#wbLogoCardOverlay [data-target="wbLogoCardFileInput"]'));
}
