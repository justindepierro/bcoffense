function setHeaderColor(color, btn) {
  wristbandHeaderColor = color;
  document
    .querySelectorAll(".color-picker:not(#cardColorPicker) .color-btn")
    .forEach((button) => button.classList.remove("active"));
  if (btn) btn.classList.add("active");
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function applyWristbandColorScheme(presetId) {
  setActiveColorPreset(presetId || "");
  const preset = presetId
    ? TEAM_COLOR_PRESETS.find(function (p) { return p.id === presetId; })
    : null;
  setHeaderColor(preset ? preset.primary : "transparent");
  // Sync the scheme select to reflect the active preset
  const sel = document.getElementById("wbColorSchemeSelect");
  if (sel) sel.value = presetId || "";
}

function setCardColor(color, btn) {
  if (!wristbandCards[currentCardIndex]) return;
  wristbandCards[currentCardIndex].cardColor = color === "transparent" ? "" : color;
  document
    .querySelectorAll("#cardColorPicker .card-color-btn")
    .forEach((button) => button.classList.remove("active"));
  btn.classList.add("active");
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function updateCardColorPicker() {
  const cardColor =
    (wristbandCards[currentCardIndex] && wristbandCards[currentCardIndex].cardColor) || "";
  document.querySelectorAll("#cardColorPicker .card-color-btn").forEach((button) => {
    const isTransparentBtn = button.classList.contains("color-btn-transparent");
    const btnColor = button.getAttribute("data-arg");
    const isMatch = !cardColor || cardColor === "transparent"
      ? isTransparentBtn
      : btnColor === cardColor;
    button.classList.toggle("active", isMatch);
  });
}

// Column tints: each column of a classic card can have its own color; alternate
// rows within a column are offset slightly so rows stay easy to tell apart.
function setWristbandColumnColor(column, color) {
  const card = wristbandCards[currentCardIndex];
  const index = Number(column);
  if (!card || !Number.isInteger(index) || index < 0 || index > 2) return;
  const colors = normalizeWbColumnColors(card.columnColors);
  colors[index] = normalizeWbColumnColors([color, color, color])[0];
  card.columnColors = colors;
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function applyWristbandColumnTint() {
  const card = wristbandCards[currentCardIndex];
  if (!card) return;
  card.columnColors = [...WB_COLUMN_TINT_PRESET];
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function clearWristbandColumnColors() {
  const card = wristbandCards[currentCardIndex];
  if (!card) return;
  delete card.columnColors;
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function copyWristbandColumnColorsToAllCards() {
  const source = wristbandCards[currentCardIndex];
  if (!source) return;
  const colors = normalizeWbColumnColors(source.columnColors);
  wristbandCards.forEach((card) => {
    if (colors.some(Boolean)) card.columnColors = [...colors];
    else delete card.columnColors;
  });
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
  showToast("Column colors applied to every card.", { duration: 2500 });
}

// With more than one card, each card is lettered (A11, B11...) or the numbers
// keep counting across cards. Saved with the wristband.
function setWristbandNumberStyle(style) {
  wbNumberStyle = normalizeWristbandNumberStyle(style);
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
}

function updateWristbandNumberStyleControl() {
  const select = document.getElementById("wbNumberStyleSelect");
  if (select) select.value = normalizeWristbandNumberStyle(wbNumberStyle);
  // Keep the text-size variable and its control in step with the card on every render.
  const adjust = normalizeWristbandFontAdjust(wbFontAdjust);
  document.documentElement.style.setProperty("--wb-font-adjust", `${adjust}pt`);
  document.querySelectorAll(".wb-font-adjust-select").forEach((select) => { select.value = String(adjust); });
}

function setWristbandFontAdjust(value) {
  wbFontAdjust = normalizeWristbandFontAdjust(value);
  markWristbandDirty();
  scheduleWristbandAutosave();
  renderWristbandGrid();
  // The print preview shows a copy of the card, so rebuild it with the new size.
  const previewOverlay = document.getElementById("wbPrintPreviewOverlay");
  if (previewOverlay && !previewOverlay.classList.contains("hidden")
    && typeof renderWristbandPrintPreview === "function") {
    renderWristbandPrintPreview();
  }
}

function updateWristbandColumnColorPicker() {
  const picker = document.getElementById("wbColumnColors");
  if (!picker) return;
  const columns = getWristbandColumnCount();
  const colors = normalizeWbColumnColors(wristbandCards[currentCardIndex]?.columnColors);
  picker.querySelectorAll(".wb-column-color-input").forEach((input) => {
    const index = Number(input.dataset.arg);
    input.hidden = index >= columns;
    // A color input cannot show "no color"; mirror the neutral grid shade.
    input.value = colors[index] || "#f4f4f4";
    input.classList.toggle("is-unset", !colors[index]);
  });
}

function getWristbandDisplayOptions() {
  return {
    showEmoji: document.getElementById("wbShowEmoji")?.checked || false,
    useSquares: document.getElementById("wbUseSquares")?.checked || false,
    underEmoji: document.getElementById("wbUnderEmoji")?.checked || false,
    boldShifts: document.getElementById("wbBoldShifts")?.checked || false,
    redShifts: document.getElementById("wbRedShifts")?.checked || false,
    italicMotions: document.getElementById("wbItalicMotions")?.checked || false,
    redMotions: document.getElementById("wbRedMotions")?.checked || false,
    noVowels: document.getElementById("wbRemoveVowels")?.checked || false,
    componentNoVowels: [
      document.getElementById("wbNoVowelsFormation")?.checked && "formation",
      document.getElementById("wbNoVowelsFormTags")?.checked && "form-tag-1",
      document.getElementById("wbNoVowelsFormTags")?.checked && "form-tag-2",
      document.getElementById("wbNoVowelsShift")?.checked && "shift",
      document.getElementById("wbNoVowelsMotion")?.checked && "motion",
      document.getElementById("wbNoVowelsProtection")?.checked && "protection",
      document.getElementById("wbNoVowelsPlayTags")?.checked && "play-tag-1",
      document.getElementById("wbNoVowelsPlayTags")?.checked && "play-tag-2",
    ].filter(Boolean),
    forceUppercase: document.getElementById("wbForceUppercase")?.checked || false,
    joinLeadingNumber: document.getElementById("wbJoinLeadingNumber")?.checked || false,
    showLineCall: document.getElementById("wbShowLineCall")?.checked || false,
    lineCallOnly: document.getElementById("wbLineCallOnly")?.checked || false,
    blankPlayerRules: document.getElementById("wbBlankPlayerRules")?.checked || false,
    cadenceReminder: document.getElementById("wbCadenceReminder")?.checked || false,
    highlightHuddle: document.getElementById("wbHighlightHuddle")?.checked || false,
    highlightCandy: document.getElementById("wbHighlightCandy")?.checked || false,
  };
}

function syncWristbandGridEmptyState(cardData, cellsPerCard) {
  const cardEl = document.getElementById("wristbandCard");
  if (!cardEl) return;

  let emptyOverlay = cardEl.querySelector(".wb-grid-empty-state");
  const visibleCells = Array.isArray(cardData)
    ? cardData.slice(0, cellsPerCard)
    : [];
  const isEmpty = !visibleCells.some(Boolean);

  if (!emptyOverlay && isEmpty) {
    emptyOverlay = document.createElement("div");
    emptyOverlay.className = "wb-grid-empty-state";
    emptyOverlay.innerHTML = `
      <div class="wb-empty-icon">${communicationIcon("device-watch")}</div>
      <div class="wb-empty-title">Empty Card</div>
      <div class="wb-empty-hint">Add from the play library, choose a cell manually, or fill the card from the current filters.</div>
      <div class="wb-empty-actions">
        <button class="btn btn-sm btn-primary" data-action="openFirstEmptyWristbandCell">${communicationIcon("plus")} Choose a Play</button>
        <button class="btn btn-sm" data-action="autoFillWristband">${communicationIcon("bolt")} Auto-Fill</button>
      </div>
    `;
    cardEl.appendChild(emptyOverlay);
  }

  emptyOverlay?.classList.toggle("visible", isEmpty);
}

function openFirstEmptyWristbandCell() {
  const [cellIdx] = getWristbandEmptyCellIndexes(currentCardIndex);
  if (cellIdx === undefined) {
    showToast("No empty cells on this card", { type: "warning" });
    return;
  }
  openCellPopup(currentCardIndex, cellIdx);
}

function getWristbandCellAriaLabel(play, playNumber) {
  if (!play) {
    return `Wristband number ${playNumber}, empty. Press Enter to add a play.`;
  }
  const call = [
    play.personnel,
    play.formation,
    play.protection,
    play.play,
    play.lineCall,
  ]
    .filter(Boolean)
    .join(" ");
  return `Wristband number ${playNumber}, ${call || "assigned play"}. Press Enter to edit.`;
}

function syncWristbandZoom() {
  setWristbandZoom(wbZoomLevel, { silent: true });
}

function setWristbandZoom(level, opts = {}) {
  const allowed = new Set(["fit", "75", "100"]);
  wbZoomLevel = allowed.has(String(level)) ? String(level) : "fit";
  const viewport = document.getElementById("wbCardViewport");
  const card = document.getElementById("wristbandCard");
  if (!viewport || !card) return;

  document.querySelectorAll("[data-wb-zoom]").forEach((button) => {
    const active = button.dataset.wbZoom === wbZoomLevel;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });

  const isFit = wbZoomLevel === "fit";
  const scale = wbZoomLevel === "75" ? 0.75 : 1;
  const desktopZoom = matchMedia("(hover: hover) and (pointer: fine)").matches && CSS.supports("zoom", "0.75");
  viewport.classList.toggle("wb-zoomed", !isFit);
  viewport.style.setProperty("--wb-preview-scale", scale);

  if (isFit || desktopZoom) {
    card.style.removeProperty("transform");
    card.style.removeProperty("transform-origin");
    viewport.style.removeProperty("height");
  } else {
    card.style.transform = `scale(${scale})`;
    card.style.transformOrigin = "top left";
    viewport.style.height = `${Math.ceil(card.offsetHeight * scale) + 20}px`;
  }
  if (!isFit && !opts.silent) {
    showToast(`Preview zoom set to ${wbZoomLevel}%`, { type: "info" });
  }
}

function shouldRenderWristbandPhoneEditor() {
  return Boolean(
    document.body?.classList.contains("shell-phone") &&
    !(typeof wbPlayerCardMode !== "undefined" && wbPlayerCardMode),
  );
}

function setWristbandFullscreenMode(preview, mode) {
  if (mode) preview.dataset.wbFullscreenMode = mode;
  else delete preview.dataset.wbFullscreenMode;
  const expanded = mode === "native" || mode === "fallback";
  preview.classList.toggle("wb-preview-fullscreen", expanded);
  const button = preview.querySelector('[data-action="toggleWristbandFullscreen"]');
  if (!button) return;
  const wasExpanded = button.getAttribute("aria-pressed") === "true";
  const label = expanded ? "Exit card builder full screen" : "Open card builder full screen";
  button.classList.toggle("active", expanded);
  button.setAttribute("aria-pressed", String(expanded));
  button.setAttribute("aria-label", label);
  button.title = label;
  if (expanded !== wasExpanded && document.body.dataset.activeTab === "wristband") focusLayerElement(button);
}

async function toggleWristbandFullscreen() {
  const preview = document.querySelector("#wristband .wristband-preview");
  if (!preview) return;
  const mode = preview.dataset.wbFullscreenMode;
  if (mode === "pending") return;
  if (mode === "native") {
    await document.exitFullscreen().catch(() => {});
    return;
  }
  if (mode === "fallback") {
    setWristbandFullscreenMode(preview, "");
    return;
  }
  // Fullscreen on the document keeps cell editing and other app dialogs in the same surface.
  const root = document.documentElement;
  if (document.fullscreenEnabled && root.requestFullscreen) {
    setWristbandFullscreenMode(preview, "pending");
    try {
      await root.requestFullscreen();
      if (preview.dataset.wbFullscreenMode === "pending") setWristbandFullscreenMode(preview, "native");
      else if (document.fullscreenElement === root) await document.exitFullscreen();
      return;
    } catch (_error) {
      // The builder can still fill the app viewport when native fullscreen is blocked.
    }
  }
  if (document.body.dataset.activeTab === "wristband") {
    setWristbandFullscreenMode(preview, "fallback");
  }
}

document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement === document.documentElement) return;
  const preview = document.querySelector('#wristband [data-wb-fullscreen-mode="native"]');
  if (preview) setWristbandFullscreenMode(preview, "");
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || getActiveLayerState()) return;
  const preview = document.querySelector('#wristband [data-wb-fullscreen-mode="fallback"]');
  if (!preview) return;
  event.preventDefault();
  setWristbandFullscreenMode(preview, "");
});

document.addEventListener("bc:tabchange", (event) => {
  if (event.detail?.tabName === "wristband") return;
  const preview = document.querySelector("#wristband [data-wb-fullscreen-mode]");
  if (!preview) return;
  if (preview.dataset.wbFullscreenMode === "native" && document.fullscreenElement === document.documentElement) {
    document.exitFullscreen().catch(() => {});
  }
  setWristbandFullscreenMode(preview, "");
});

function finalizeWristbandGridRender(grid, cardData, cellsPerCard) {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("finalize grid start", {
      action: "finalizeWristbandGridRender",
      cellsPerCard,
      cardDataLength: Array.isArray(cardData) ? cardData.length : 0,
    });
  }
  syncWristbandGridEmptyState(cardData, cellsPerCard);
  updateWristbandColumnColorPicker();
  updateWristbandNumberStyleControl();
  historyManager.updateButtons("wristband");

  syncWbSelectedCellVisuals(grid);
  updateWbStats();
  syncWristbandZoom();
  if (typeof updateWristbandSaveChrome === "function") {
    updateWristbandSaveChrome();
  }
  if (typeof renderWristbandPlays === "function") {
    renderWristbandPlays();
  }
  if (typeof updateTabBadges === "function") updateTabBadges();
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("finalize grid complete", {
      action: "finalizeWristbandGridRender",
      cellsPerCard,
      cardDataLength: Array.isArray(cardData) ? cardData.length : 0,
    }, grid.children.length === 0 ? "warn" : "info");
  }
}

function renderWristbandGrid() {
  const grid = document.getElementById("wristbandGrid");
  const cardEl = document.getElementById("wristbandCard");
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("classic render start", {
      action: "renderWristbandGrid",
      hasGrid: Boolean(grid),
      hasCard: Boolean(cardEl),
    });
  }
  // Only sync mode surface when a type is KNOWN. Passing "" would call
  // syncWristbandModeSurface("") which sets hasMode=false and adds wb-hidden to
  // the card, making the grid invisible even after the HTML is rendered.
  // checkShowWbLanding() handles the no-type case after renderWristbandGrid returns.
  if (wristbandType && typeof syncWristbandModeSurface === "function") {
    syncWristbandModeSurface(wristbandType);
  }
  // If player wristband mode is active, delegate to its renderer.
  if (typeof wbPlayerCardMode !== "undefined" && wbPlayerCardMode) {
    grid?.classList.remove("wb-phone-editor-grid");
    cardEl?.classList.remove("wb-phone-editor-card");
    if (typeof renderPlayerCardGrid === "function") renderPlayerCardGrid();
    return;
  }
  if (!grid) {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("classic render missing grid", {
        action: "renderWristbandGrid",
      }, "error");
    }
    return;
  }
  const cardData = getCurrentCardData();
  const opts = getWristbandDisplayOptions();
  const { highlightHuddle, highlightCandy } = opts;
  const displayCache = new Map();
  const getCachedDisplay = (play, custom) => {
    if (!play) return "";
    let variants = displayCache.get(play);
    if (!variants) {
      variants = new Map();
      displayCache.set(play, variants);
    }
    const variantKey = JSON.stringify(custom || {});
    if (variants.has(variantKey)) return variants.get(variantKey);
    const rendered = renderWristbandCellCall(play, custom, opts);
    variants.set(variantKey, rendered);
    return rendered;
  };

  let html = "";
  const cardColor =
    (wristbandCards[currentCardIndex] && wristbandCards[currentCardIndex].cardColor) || "";
  const columnColors = normalizeWbColumnColors(wristbandCards[currentCardIndex]?.columnColors);
  const columns = getWristbandColumnCount();
  const cellsPerCard = getActiveWristbandCellCount();
  const absorbedCells = getWristbandCardAbsorbedSet(currentCardIndex);
  const anchorCells = getWristbandCardAnchorSet(currentCardIndex);

  const renderPhoneEditor = shouldRenderWristbandPhoneEditor();
  grid.classList.toggle("wb-phone-editor-grid", renderPhoneEditor);
  cardEl?.classList.toggle("wb-phone-editor-card", renderPhoneEditor);

  if (renderPhoneEditor) {
    grid.style.removeProperty("grid-template-rows");
    for (const index of getWristbandCellIndexesInNumberOrder(cellsPerCard)) {
      if (absorbedCells.has(index)) continue;
      const playNum = getWristbandCellNumber(currentCardIndex, index, cellsPerCard);
      const play = cardData[index];
      const key = `${currentCardIndex}-${index}`;
      const custom = cellCustomizations[key] || {};
      const rowIndex = Math.floor(index / columns);
      const isHuddle =
        highlightHuddle &&
        play &&
        play.tempo &&
        play.tempo.toLowerCase() === "huddle";
      const isCandy =
        highlightCandy &&
        play &&
        play.tempo &&
        play.tempo.toLowerCase() === "candy";
      const bg = getCellBgColor(custom, isHuddle, isCandy, rowIndex, cardColor, columnColors[index % columns]);
      let style = bg ? `background:${bg};` : "";
      style += custom.borderColor ? `border:2px solid ${custom.borderColor};` : "";
      style += custom.textColor ? `color:${custom.textColor};` : "";
      const numBg = bg || (wristbandHeaderColor === "transparent" ? "transparent" : wristbandHeaderColor);
      const numFg = bg
        ? (isColorDark(bg) ? "white" : UI_COLORS.textDark)
        : (wristbandHeaderColor === "transparent" ? UI_COLORS.textDark : "white");
      const cellHtml = play ? getCachedDisplay(play, custom) : "";
      const sourceStatusBadge = play && typeof renderPlaySourceStatusBadge === "function"
        ? renderPlaySourceStatusBadge(play, { compact: true, className: "wb-source-status-badge" })
        : "";
      const writeInHtml = renderWristbandCellWriteIn(custom, { forceStandalone: !play, displayOptions: opts });
      const rowClass = play ? "filled" : "empty";
      html += `
        <div class="wristband-cell wb-phone-editor-row ${rowClass}" style="${style}"
             draggable="${play ? "true" : "false"}"
             role="gridcell" tabindex="0"
             aria-label="${escapeHtml(getWristbandCellAriaLabel(play, playNum))}"
             data-drag="wbCell" data-cell-idx="${index}"
             data-card="${currentCardIndex}">
          <span class="wb-phone-editor-num" style="background: ${numBg}; color: ${numFg};">${playNum}</span>
          <span class="wb-phone-editor-main">
            <span class="wb-phone-editor-call">${play ? cellHtml : "Empty cell"}</span>
            ${sourceStatusBadge}
            ${writeInHtml}
          </span>
          <span class="wb-phone-editor-action">${communicationIcon(play ? "pencil" : "plus")} ${play ? "Edit" : "Add"}</span>
        </div>
      `;
    }
    grid.innerHTML = html;
    finalizeWristbandGridRender(grid, cardData, cellsPerCard);
    return;
  }

  grid.style.gridTemplateRows = `repeat(${WB_ROWS}, 1fr)`;
  grid.classList.toggle("wb-columns-3", columns === 3);
  cardEl?.classList.toggle("wb-card-columns-3", columns === 3);

  for (let row = 0; row < WB_ROWS; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      if (absorbedCells.has(index)) continue;
      const num = getWristbandCellNumber(currentCardIndex, index, cellsPerCard);
      const play = cardData[index];
      const custom = cellCustomizations[`${currentCardIndex}-${index}`] || {};
      const isHuddle =
        highlightHuddle && play && play.tempo && play.tempo.toLowerCase() === "huddle";
      const isCandy =
        highlightCandy && play && play.tempo && play.tempo.toLowerCase() === "candy";
      const bg = getCellBgColor(custom, isHuddle, isCandy, row, cardColor, columnColors[column]);
      let style = bg ? `background:${bg};` : "";
      style += custom.borderColor ? `border:2px solid ${custom.borderColor};` : "";
      style += custom.textColor ? `color:${custom.textColor};` : "";
      // The anchor's play track also covers the absorbed column's number and play tracks.
      if (anchorCells.has(index)) style += "grid-column: span 3;";
      const numBg = bg || (wristbandHeaderColor === "transparent" ? "transparent" : wristbandHeaderColor);
      const numFg = bg
        ? (isColorDark(bg) ? "white" : UI_COLORS.textDark)
        : (wristbandHeaderColor === "transparent" ? UI_COLORS.textDark : "white");

      html += `<div class="wristband-cell num-cell" role="rowheader" style="background: ${numBg}; color: ${numFg};">${num}</div>`;

      if (play) {
        const cellHtml = getCachedDisplay(play, custom);
        const writeInHtml = renderWristbandCellWriteIn(custom, { displayOptions: opts });
        const sourceStatusBadge = typeof renderPlaySourceStatusBadge === "function"
          ? renderPlaySourceStatusBadge(play, { compact: true, className: "wb-source-status-badge" })
          : "";
        html += `
        <div class="wristband-cell filled" style="${style}"
             draggable="true"
             role="gridcell" tabindex="0"
             aria-label="${escapeHtml(getWristbandCellAriaLabel(play, num))}"
             data-drag="wbCell" data-cell-idx="${index}"
             data-card="${currentCardIndex}">
          <span class="cell-play"><span class="cell-drag-handle">☰</span><span class="cell-play-text">${cellHtml}${renderWristbandCanLine(play)}</span></span>
          ${sourceStatusBadge}${writeInHtml}${renderWristbandRelateChips(currentCardIndex, index, play)}
        </div>
      `;
      } else {
        html += `<div class="wristband-cell" style="${style}" role="gridcell" tabindex="0"
                    aria-label="${escapeHtml(getWristbandCellAriaLabel(null, num))}"
                    data-drag="wbCell" data-cell-idx="${index}"
                    data-card="${currentCardIndex}">${renderWristbandCellWriteIn(custom, { forceStandalone: true, displayOptions: opts })}</div>`;
      }
    }
  }

  grid.innerHTML = html;
  finalizeWristbandGridRender(grid, cardData, cellsPerCard);
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("classic render complete", {
      action: "renderWristbandGrid",
      generatedHTMLLength: html.length,
    }, grid.children.length === 0 ? "warn" : "info");
  }
}

function setWristbandOverlayVisibility(target, isOpen, opts = {}) {
  const overlay =
    typeof target === "string" ? document.getElementById(target) : target;
  if (!overlay) return null;

  const visibilityClass = opts.visibilityClass || "hidden";
  if (opts.openClass) {
    overlay.classList.toggle(visibilityClass, isOpen);
  } else {
    overlay.classList.toggle(visibilityClass, !isOpen);
  }

  overlay.setAttribute("aria-hidden", isOpen ? "false" : "true");
  if (isOpen) {
    overlay.removeAttribute("inert");
  } else {
    overlay.setAttribute("inert", "");
  }

  return overlay;
}

async function clearWristband() {
  const cardData = getCurrentCardData();
  if (!cardData.some((cell) => cell !== null)) return;

  const snapshot = safeDeepClone(wristbandCards[currentCardIndex].data);
  const custSnapshot = {};
  Object.keys(cellCustomizations).forEach((key) => {
    if (key.startsWith(`${currentCardIndex}-`)) {
      custSnapshot[key] = safeDeepClone(cellCustomizations[key]);
    }
  });
  const cardIdx = currentCardIndex;

  saveWristbandState();
  wristbandCards[currentCardIndex].data = createEmptyWristbandCardData();
  Object.keys(cellCustomizations).forEach((key) => {
    if (key.startsWith(`${currentCardIndex}-`)) {
      delete cellCustomizations[key];
    }
  });
  renderCardTabs();
  renderWristbandGrid();

  showUndoToast(
    `🗑️ ${escapeHtml(wristbandCards[cardIdx].name)} cleared`,
    () => {
      wristbandCards[cardIdx].data = snapshot;
      Object.assign(cellCustomizations, custSnapshot);
      renderCardTabs();
      renderWristbandGrid();
      markWristbandDirty();
      scheduleWristbandAutosave();
    },
  );
}

async function autoFillWristband() {
  const filterState = getWristbandFilterState();
  const usageMap = getWristbandPlayUsageMap();
  const filtered = plays.filter(
    (play) =>
      matchesWristbandPlayFilters(play, filterState) &&
      (!wbPreventDuplicates || !usageMap.has(playRefKey(play))),
  );

  if (filtered.length === 0) {
    showToast("No plays match the current filters");
    return;
  }

  const cellsPerCard = getActiveWristbandCellCount();
  let totalEmpty = 0;
  for (let cardIdx = currentCardIndex; cardIdx < wristbandCards.length; cardIdx += 1) {
    totalEmpty += getWristbandEmptyCellIndexes(cardIdx).length;
  }

  let extraCardsNeeded = 0;
  if (filtered.length > totalEmpty) {
    const extraPlays = filtered.length - totalEmpty;
    extraCardsNeeded = Math.ceil(extraPlays / cellsPerCard);
    const totalCardsNeeded = wristbandCards.length + extraCardsNeeded;
    if (totalCardsNeeded > MAX_CARDS) {
      extraCardsNeeded = MAX_CARDS - wristbandCards.length;
    }
  }

  const totalAvailable = totalEmpty + extraCardsNeeded * cellsPerCard;
  const toFill = Math.min(filtered.length, totalAvailable);
  const cardsAffected =
    extraCardsNeeded > 0
      ? wristbandCards.length - currentCardIndex + extraCardsNeeded
      : wristbandCards.length - currentCardIndex;

  const msg = extraCardsNeeded > 0
    ? `Will add ${toFill} of ${filtered.length} plays across ${cardsAffected} card(s).\n\n${extraCardsNeeded} new card(s) will be created.\n\nStarting from ${wristbandCards[currentCardIndex].name}.`
    : `Will add ${toFill} of ${filtered.length} plays to ${cardsAffected} card(s).\n\nStarting from ${wristbandCards[currentCardIndex].name}.`;

  const ok = await showConfirm(msg, {
    title: "Auto-Fill Preview",
    icon: "⚡",
    confirmText: `Fill ${toFill} Plays`,
  });
  if (!ok) return;

  if (extraCardsNeeded > 0) {
    for (let i = 0; i < extraCardsNeeded && wristbandCards.length < MAX_CARDS; i += 1) {
      wristbandCards.push({
        name: `Card ${wristbandCards.length + 1}`,
        data: createEmptyWristbandCardData(),
      });
    }
  }

  saveWristbandState();

  let playIndex = 0;
  let filledCount = 0;
  for (let cardIdx = currentCardIndex; cardIdx < wristbandCards.length && playIndex < filtered.length; cardIdx += 1) {
    for (const cellIdx of getWristbandEmptyCellIndexes(cardIdx)) {
      if (playIndex >= filtered.length) break;
      wristbandCards[cardIdx].data[cellIdx] = filtered[playIndex];
      playIndex += 1;
      filledCount += 1;
    }
  }

  if (filledCount === 0) {
    showToast("⚠️ No empty cells available — clear some first", {
      type: "warning",
    });
    return;
  }

  renderCardTabs();
  renderWristbandGrid();
  renderWristbandPlays();
  markWristbandDirty();
  scheduleWristbandAutosave();
  showToast(`✅ Added ${filledCount} play${filledCount !== 1 ? "s" : ""}`);
}

function isColorDark(hex) {
  if (!hex) return false;
  let normalizedHex = hex.replace("#", "");
  if (normalizedHex.length === 3) {
    normalizedHex =
      normalizedHex[0] + normalizedHex[0] +
      normalizedHex[1] + normalizedHex[1] +
      normalizedHex[2] + normalizedHex[2];
  }
  const r = parseInt(normalizedHex.substring(0, 2), 16) / 255;
  const g = parseInt(normalizedHex.substring(2, 4), 16) / 255;
  const b = parseInt(normalizedHex.substring(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.45;
}
