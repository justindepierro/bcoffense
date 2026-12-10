// wristband-chrome.js — Wristband mode management and player card UI
// Extracted from wristband-export.js

function checkShowWbLanding() {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("check landing start", { action: "checkShowWbLanding" });
  }
  if (wristbandType) {
    syncWristbandModeSurface(wristbandType);
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("check landing existing type", {
        action: "checkShowWbLanding",
      });
    }
    return; // type already chosen
  }
  const isEmpty = wristbandCards.every((c) => !c.data?.some(Boolean));
  if (isEmpty) {
    showWbTypeChoice();
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("check landing show choice", {
        action: "checkShowWbLanding",
        isEmpty,
      });
    }
    return;
  }
  wristbandType = "classic";
  wbPlayerCardMode = false;
  syncWristbandModeSurface("classic");
  // Hard guarantee matching startClassicWristband — ensure card is unblocked.
  document.getElementById("wristbandCard")?.classList.remove("wb-hidden");
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("check landing default classic", {
      action: "checkShowWbLanding",
      isEmpty,
    });
  }
}

function updateWristbandModeChrome(mode) {
  const badge = document.getElementById("wbModeBadge");
  if (!badge) return;
  if (mode === "classic") {
    badge.textContent = `Classic · ${WB_ROWS * normalizeWristbandColumns(wbClassicColumns)} plays/card`;
  } else if (mode === "player") {
    badge.textContent = "Player · 20 plays/card";
  } else {
    badge.textContent = "Choose a format";
  }
}

function syncWristbandModeSurface(mode = wristbandType || "") {
  const normalizedMode = mode === "player" || mode === "classic" ? mode : "";
  const hasMode = Boolean(normalizedMode);
  const isPlayer = normalizedMode === "player";
  const typeChoice = document.getElementById("wbTypeChoice");
  const toolbar = document.querySelector(".wb-cmd-bar");
  const stats = document.querySelector(".wb-stats-bar");
  const cardTabs = document.querySelector(".card-tabs");
  const cardControls = document.querySelector(".wb-card-controls");
  const card = document.getElementById("wristbandCard");
  const grid = document.getElementById("wristbandGrid");
  const playerBar = document.getElementById("pcModeBar");

  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("mode surface before", {
      action: "syncWristbandModeSurface",
      requestedMode: mode,
      normalizedMode,
    });
  }

  updateWristbandModeChrome(normalizedMode);
  typeChoice?.classList.toggle("hidden", hasMode);
  // The unified command bar (identity + Save/Library/Actions/Colors) stays
  // visible whenever a mode is active — classic AND player. Only the type-choice
  // landing hides it.
  toolbar?.classList.toggle("wb-toolbar-hidden", !hasMode);
  // A blank starter card is only an implementation placeholder. Do not show
  // its 1-card / 40-empty totals before the coach has selected a format.
  stats?.classList.toggle("wb-hidden", !hasMode);
  cardTabs?.classList.toggle("wb-hidden", !hasMode);
  // Zoom and card tabs are meaningful only after a format is active. Keeping
  // them visible on the landing screen creates a detached control row.
  cardControls?.classList.toggle("wb-hidden", !hasMode);
  card?.classList.toggle("wb-hidden", !hasMode);
  playerBar?.classList.toggle("visible", isPlayer);
  playerBar?.setAttribute("aria-hidden", isPlayer ? "false" : "true");
  grid?.classList.toggle("pc-grid-active", isPlayer);
  card?.classList.toggle("pc-card-active", isPlayer);
  const threeColumns = hasMode && !isPlayer && getWristbandColumnCount() === 3;
  grid?.classList.toggle("wb-columns-3", threeColumns);
  card?.classList.toggle("wb-card-columns-3", threeColumns);

  if (typeof traceWristbandAction === "function") {
    const level = hasMode && card?.classList.contains("wb-hidden") ? "warn" : "info";
    traceWristbandAction("mode surface after", {
      action: "syncWristbandModeSurface",
      requestedMode: mode,
      normalizedMode,
      hasMode,
      isPlayer,
    }, level);
  }
}

function showWbTypeChoice() {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("show type choice start", { action: "showWbTypeChoice" });
  }
  resetActiveWristbandIdentity();
  wbNumberStyle = "letters";
  wbFontAdjust = 0;
  wristbandType = "";
  // Deactivate player mode if it was on
  if (wbPlayerCardMode) {
    wbPlayerCardMode = false;
  }
  syncWristbandModeSurface("");
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("show type choice complete", { action: "showWbTypeChoice" });
  }
}

// `columns` (2 or 3) is only passed when a coach picks a layout; every other
// caller (undo, hydration, tab switches) keeps the current layout.
function startClassicWristband(columns) {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("classic start", { action: "startClassicWristband" });
  }
  wristbandType = "classic";
  wbPlayerCardMode = false;
  if (columns !== undefined && columns !== null && typeof columns !== "object") {
    wbClassicColumns = normalizeWristbandColumns(columns);
  }
  // A card created for another layout keeps every play and gains empty slots.
  wristbandCards.forEach((card) => {
    if (card && typeof card === "object") card.data = padWristbandCardData(card.data);
  });
  syncWristbandModeSurface("classic");
  renderCardTabs();
  renderWristbandGrid();
  // Hard guarantee: wb-hidden must not survive into classic mode regardless of
  // any ordering quirk in the render pipeline above.
  document.getElementById("wristbandCard")?.classList.remove("wb-hidden");
  document.getElementById("wbCardViewport")?.classList.remove("wb-hidden");
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("classic complete", { action: "startClassicWristband" });
  }
}

function renderPlayerCardPosSelect() {
  const posSelect = document.getElementById("pcPosSelect");
  if (!posSelect) return;
  const previous = posSelect.value;
  posSelect.innerHTML = PLAYER_WRISTBAND_POSITIONS.map(
    (position) =>
      `<option value="${escapeHtml(position.key)}">${escapeHtml(position.label)}</option>`,
  ).join("");
  posSelect.value = PLAYER_WRISTBAND_POSITION_KEYS.has(previous)
    ? previous
    : PLAYER_WRISTBAND_POSITIONS[0]?.key;
}

function startPlayerWristband(opts = {}) {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("player start", { action: "startPlayerWristband" });
  }
  const hiddenPlayCount = wristbandCards.reduce(
    (sum, card) =>
      sum + (card.data || []).slice(WB_ROWS).filter(Boolean).length,
    0,
  );
  if (hiddenPlayCount > 0 && !opts.suppressHiddenWarning) {
    showToast(
      `${hiddenPlayCount} play${hiddenPlayCount === 1 ? "" : "s"} in cells 21-${WB_ROWS * normalizeWristbandColumns(wbClassicColumns)} will be hidden in Player mode but remain saved.`,
      { type: "warning", duration: 6000 },
    );
  }
  wristbandType = "player";
  // Activate player wristband mode
  wbPlayerCardMode = true;
  renderPlayerCardPosSelect();
  const posSelect = document.getElementById("pcPosSelect");
  wbPlayerCardPos = posSelect ? posSelect.value || "respQ" : "respQ";
  syncWristbandLineCallOnlyControls("classic");
  syncWristbandModeSurface("player");
  renderCardTabs();
  renderPlayerCardGrid();
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("player complete", {
      action: "startPlayerWristband",
      hiddenPlayCount,
    });
  }
}

async function switchWristbandFormat() {
  if (!wristbandType) {
    showWbTypeChoice();
    return;
  }

  const switchingToPlayer = wristbandType === "classic";
  const hiddenPlayCount = switchingToPlayer
    ? wristbandCards.reduce(
      (sum, card) => sum + (card.data || []).slice(WB_ROWS).filter(Boolean).length,
      0,
    )
    : 0;

  if (switchingToPlayer && hiddenPlayCount > 0) {
    const ok = await showConfirm(
      `<p>Player format displays the first <strong>${WB_ROWS}</strong> cells on each card.</p><p><strong>${hiddenPlayCount}</strong> play${hiddenPlayCount === 1 ? "" : "s"} in cells 21–${WB_ROWS * normalizeWristbandColumns(wbClassicColumns)} will remain safely saved and reappear when you switch back to Classic.</p>`,
      {
        title: "Switch to Player Format?",
        icon: "🃏",
        confirmText: "Switch Format",
      },
    );
    if (!ok) return;
  }

  saveWristbandState();
  if (switchingToPlayer) {
    startPlayerWristband({ suppressHiddenWarning: true });
  } else {
    startClassicWristband();
  }
  showToast(
    switchingToPlayer
      ? "Switched to Player format. Hidden rows remain saved."
      : `Switched to Classic format. All ${getActiveWristbandCellCount()} cells are available.`,
    { type: "success" },
  );
}

function openPlayerCardPrint() {
  // Legacy entry — redirect through the new type choice flow
  startPlayerWristband();
}

function closePlayerCardPrint() {
  // Go back to the type choice landing
  showWbTypeChoice();
  renderWristbandGrid();
}

function updatePlayerCardPreview() {
  const posSelect = document.getElementById("pcPosSelect");
  if (posSelect) wbPlayerCardPos = posSelect.value || "respQ";
  if (wbPlayerCardMode) renderPlayerCardGrid();
}

function _playerPositionLabel(positionKey) {
  return (
    PLAYER_WRISTBAND_POSITIONS.find(
      (position) => position.key === positionKey,
    )?.label || String(positionKey || "").replace("resp", "")
  );
}

function _buildPlayerRuleSourceOptions(basePosition, selectedPosition) {
  const baseLabel = _playerPositionLabel(basePosition);
  const options = [
    `<option value=""${selectedPosition === basePosition ? " selected" : ""}>${escapeHtml(baseLabel)} Rule</option>`,
  ];
  PLAYER_WRISTBAND_POSITIONS.forEach((position) => {
    if (position.key === basePosition) return;
    options.push(
      `<option value="${escapeHtml(position.key)}"${selectedPosition === position.key ? " selected" : ""}>${escapeHtml(position.label)} Rule</option>`,
    );
  });
  return options.join("");
}

function _updatePlayerCellCustomization(cardIdx, cellIdx, update) {
  if (typeof update !== "function") return;
  const key = getWristbandCellCustomizationKey(cardIdx, cellIdx);
  saveWristbandState();
  const custom = safeDeepClone(cellCustomizations[key] || {});
  update(custom);
  setWristbandCellCustomization(key, custom);
  renderPlayerCardGrid();
}

function renderPlayerCardGrid() {
  const grid = document.getElementById("wristbandGrid");
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("player render start", { action: "renderPlayerCardGrid" });
  }
  if (!grid) {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("player render missing grid", {
        action: "renderPlayerCardGrid",
      }, "error");
    }
    return;
  }
  syncWristbandModeSurface("player");

  const card = wristbandCards[currentCardIndex];
  if (!card) {
    grid.innerHTML = "";
    syncWristbandGridEmptyState([], WB_ROWS);
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("player render missing card", {
        action: "renderPlayerCardGrid",
      }, "warn");
    }
    return;
  }

  // Player wristbands use one play per row, half the classic card capacity.
  const opts = getWristbandDisplayOptions();
  const { highlightHuddle, highlightCandy, blankPlayerRules } = opts;
  const pCardColor = card.cardColor || "";

  // 3 columns: [num (32px) | play name (1fr) | responsibility (1fr)] × 20 rows
  // Same on-screen dimensions as classic, with one play and assignment per row.
  let html = "";
  let hasPlayerAssignmentReset = false;
  for (let i = 0; i < WB_ROWS; i++) {
    const play = card.data[i];
    const playNum = getWristbandCellNumber(currentCardIndex, i, WB_ROWS);
    const custom = cellCustomizations[`${currentCardIndex}-${i}`] || {};
    const writeIn = renderWristbandCellWriteIn(custom, { forceStandalone: !play, displayOptions: opts });
    const ruleSource = getPlayerRuleSource(custom, wbPlayerCardPos);
    const respText = blankPlayerRules
      ? ""
      : getPlayerAssignmentText(play, custom, wbPlayerCardPos);

    const isHuddle = highlightHuddle && play && play.tempo && play.tempo.toLowerCase() === "huddle";
    const isCandy = highlightCandy && play && play.tempo && play.tempo.toLowerCase() === "candy";
    const bg = getCellBgColor(custom, isHuddle, isCandy, i, pCardColor);
    const numBg = bg || (wristbandHeaderColor === "transparent" ? "transparent" : wristbandHeaderColor);
    const numFg = bg
      ? (isColorDark(bg) ? "white" : UI_COLORS.textDark)
      : (wristbandHeaderColor === "transparent" ? UI_COLORS.textDark : "white");

    // Number cell
    html += `<div class="wristband-cell num-cell" role="rowheader" style="background:${numBg};color:${numFg};">${playNum}</div>`;

    // Play call cell — data-drag attrs required for click/drag handlers
    if (play) {
      let cellStyle = bg ? `background:${bg};` : "";
      cellStyle += custom.borderColor ? `border:2px solid ${custom.borderColor};` : "";
      cellStyle += custom.textColor ? `color:${custom.textColor};` : "";
      const cellInner = renderWristbandCellCall(play, custom, opts);
      html += `<div class="wristband-cell filled" style="${cellStyle}"
        draggable="true" role="gridcell" tabindex="0"
        aria-label="${escapeHtml(getWristbandCellAriaLabel(play, playNum))}"
        data-drag="wbCell" data-cell-idx="${i}" data-card="${currentCardIndex}">
        <span class="cell-play"><span class="cell-drag-handle">☰</span><span class="cell-play-text">${cellInner}</span></span>${writeIn}
      </div>`;
    } else {
      html += `<div class="wristband-cell" role="gridcell" tabindex="0"
        style="${custom.borderColor ? `border:2px solid ${custom.borderColor};` : ""}"
        aria-label="${escapeHtml(getWristbandCellAriaLabel(null, playNum))}"
        data-drag="wbCell" data-cell-idx="${i}" data-card="${currentCardIndex}">${writeIn}</div>`;
    }

    if (blankPlayerRules) {
      html += `<div class="wristband-cell pc-assignment-cell pc-assignment-blank"
        aria-label="Blank write-in rule line for wristband number ${playNum}">
        <span class="pc-write-in-line" aria-hidden="true"></span>
      </div>`;
      continue;
    }

    // Rule source + responsibility text. Both are wristband-only customizations.
    const hasOverride = hasPlayerAssignmentCustomization(
      custom,
      wbPlayerCardPos,
    );
    if (hasOverride) hasPlayerAssignmentReset = true;
    html += `<div class="wristband-cell pc-assignment-cell${hasOverride ? " pc-assignment-cell--has-reset" : ""}">
      <select class="pc-rule-select${ruleSource !== wbPlayerCardPos ? " is-overridden" : ""}"
        data-base-position="${escapeHtml(wbPlayerCardPos)}"
        data-card="${currentCardIndex}" data-cell="${i}"
        aria-label="Rule source for wristband number ${playNum}" ${play ? "" : "disabled"}>
        ${_buildPlayerRuleSourceOptions(wbPlayerCardPos, ruleSource)}
      </select>
      <textarea class="pc-resp-input" data-base-position="${escapeHtml(wbPlayerCardPos)}"
        data-card="${currentCardIndex}" data-cell="${i}"
        aria-label="Assignment for wristband number ${playNum}"
        placeholder="—" ${play ? "" : "disabled"}>${escapeHtml(respText)}</textarea>
      ${hasOverride ? `<button type="button" class="pc-resp-reset" data-base-position="${escapeHtml(wbPlayerCardPos)}" data-card="${currentCardIndex}" data-cell="${i}" title="Reset to ${escapeHtml(_playerPositionLabel(wbPlayerCardPos))} rule" aria-label="Reset wristband number ${playNum} to ${escapeHtml(_playerPositionLabel(wbPlayerCardPos))} rule">↺</button>` : ""}
    </div>`;
  }

  grid.classList.add("pc-grid-active");
  grid.classList.toggle("pc-grid-has-reset", hasPlayerAssignmentReset);
  document.getElementById("wristbandCard")?.classList.add("pc-card-active");
  grid.style.gridTemplateRows = `repeat(${WB_ROWS}, 1fr)`;
  grid.innerHTML = html;
  finalizeWristbandGridRender(grid, card.data, WB_ROWS);
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("player render complete", {
      action: "renderPlayerCardGrid",
      generatedHTMLLength: html.length,
    }, grid.children.length === 0 ? "warn" : "info");
  }

  // Wire assignment change + reset click events — only once per grid element lifetime
  if (!grid._pcListenerWired) {
    grid._pcListenerWired = true;
    grid.addEventListener("change", function (e) {
      if (!wbPlayerCardMode) return;
      const control = e.target;
      if (
        !control.classList.contains("pc-rule-select") &&
        !control.classList.contains("pc-resp-input")
      ) {
        return;
      }
      const basePosition = control.dataset.basePosition;
      const cardIdx = parseInt(control.dataset.card, 10);
      const cellIdx = parseInt(control.dataset.cell, 10);
      if (
        !PLAYER_WRISTBAND_POSITION_KEYS.has(basePosition) ||
        !Number.isInteger(cardIdx) ||
        !Number.isInteger(cellIdx)
      ) {
        return;
      }
      _updatePlayerCellCustomization(cardIdx, cellIdx, (custom) => {
        if (control.classList.contains("pc-rule-select")) {
          const sourcePosition = control.value;
          custom.playerRuleSources = normalizePlayerRuleSources(
            custom.playerRuleSources,
          );
          if (
            PLAYER_WRISTBAND_POSITION_KEYS.has(sourcePosition) &&
            sourcePosition !== basePosition
          ) {
            custom.playerRuleSources[basePosition] = sourcePosition;
          } else {
            delete custom.playerRuleSources[basePosition];
          }
          custom.playerAssignmentOverrides =
            normalizePlayerAssignmentOverrides(
              custom.playerAssignmentOverrides,
            );
          delete custom.playerAssignmentOverrides[basePosition];
        } else {
          custom.playerAssignmentOverrides =
            normalizePlayerAssignmentOverrides(
              custom.playerAssignmentOverrides,
            );
          custom.playerAssignmentOverrides[basePosition] = control.value;
        }
      });
    });
    grid.addEventListener("click", function (e) {
      if (!wbPlayerCardMode) return;
      const btn = e.target.closest(".pc-resp-reset");
      if (!btn) return;
      e.preventDefault();
      const basePosition = btn.dataset.basePosition;
      const cardIdx = parseInt(btn.dataset.card, 10);
      const cellIdx = parseInt(btn.dataset.cell, 10);
      _updatePlayerCellCustomization(cardIdx, cellIdx, (custom) => {
        if (custom.playerRuleSources) {
          delete custom.playerRuleSources[basePosition];
        }
        if (custom.playerAssignmentOverrides) {
          delete custom.playerAssignmentOverrides[basePosition];
        }
      });
    });
  }
}

// ─── #146: Create wristband card from Game Plan ───────────────────────────────
function createWristbandCardFromGamePlan() {
  return pushGamePlanToWristband({ destination: "new" });
}

// ─── #147/#148: Create wristband card from Practice Script ───────────────────
async function createWristbandCardFromScript() {
  if (!Array.isArray(script) || !script.length) {
    showToast("Script is empty", { type: "warning" });
    return;
  }
  const scriptPlays = script.filter((s) => !s.isSeparator);
  if (!scriptPlays.length) {
    showToast("No plays in the current script", { type: "warning" });
    return;
  }
  if (wristbandCards.length >= MAX_CARDS) {
    showToast(`Max ${MAX_CARDS} cards reached — remove a card first`, { type: "warning" });
    return;
  }

  const defaultName = (document.getElementById("scriptName") || {}).value || "From Script";
  const cardName = await showPrompt("Card name:", defaultName, { title: "Create Card from Script", iconName: "clipboard-list" });
  if (!cardName) return;

  // #148: Preserve script order
  const cardData = createEmptyWristbandCardData();
  const cellOrder = getWristbandCellIndexesInNumberOrder();
  scriptPlays.slice(0, cellOrder.length).forEach((p, i) => {
    cardData[cellOrder[i]] = { ...p, _scriptSource: true };
  });

  historyManager.saveState("wristband", getWristbandState());
  wristbandCards.push({
    name: cardName.trim(),
    data: cardData,
    _source: { type: "script", ts: Date.now() },
  });
  currentCardIndex = wristbandCards.length - 1;

  markWristbandDirty();
  scheduleWristbandAutosave();
  if (typeof refreshWristbandCardView === "function") refreshWristbandCardView();
  if (typeof renderWristbandGrid === "function") renderWristbandGrid();
  updateWristbandSourceBadge();

  const capped = Math.min(scriptPlays.length, getActiveWristbandCellCount());
  const overflow = scriptPlays.length - capped;
  showToast(
    `Card "${cardName.trim()}" created — ${capped} play${capped !== 1 ? "s" : ""}${overflow > 0 ? ` (${overflow} didn't fit)` : ""}`,
    { type: "success", duration: 4000 }
  );
}

// ─── #149: Source badge update ────────────────────────────────────────────────
function updateWristbandSourceBadge() {
  const badge = document.getElementById("wbSourceBadge");
  if (!badge) return;
  const card = wristbandCards[currentCardIndex];
  const src = card && card._source;
  if (!src) {
    badge.textContent = "";
    badge.className = "wb-source-badge hidden";
    return;
  }
  const icon = src.type === "gameplan" ? "target" : "clipboard-list";
  const label = src.type === "gameplan"
    ? `From Game Plan${src.opponent ? ` · vs ${escapeHtml(src.opponent)}` : ""}`
    : "From Script";
  const ts = src.ts ? new Date(src.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
  badge.innerHTML = `${communicationIcon(icon)} ${label}${ts ? ` <span class="wb-source-ts">${ts}</span>` : ""}`;
  badge.className = "wb-source-badge";
}

// ─── #151: Show plays not yet on wristband ────────────────────────────────────
async function showWristbandNotYetList() {
  const card = wristbandCards[currentCardIndex];
  const src = card && card._source;
  let sourcePlays = [];
  let sourceLabel = "";
  let matches = gamePlanTransferCallsMatch;

  if (src?.type === "script" && Array.isArray(script)) {
    sourcePlays = script.filter((s) => !s.isSeparator);
    sourceLabel = "Practice Script";
    matches = (left, right) => _gpPlaySignature(left) === _gpPlaySignature(right);
  } else {
    const linked = _gpReadWristbandTransferSource(src?.type === "gameplan" ? src : null);
    if (!linked) {
      showToast("The original Game Plan source is unavailable.", { type: "info" });
      return;
    }
    ({ plays: sourcePlays, label: sourceLabel } = linked);
  }

  if (!sourcePlays.length) {
    showToast(`No plays found in ${sourceLabel}`, { type: "info" });
    return;
  }

  const existing = _gpVisibleWristbandCalls(wristbandCards.map((_, index) => index));
  const notYet = sourcePlays.filter((play) => !existing.some((call) => matches(play, call)));

  if (!notYet.length) {
    showToast(`All ${sourcePlays.length} ${sourceLabel} plays are on the wristband ✓`, { type: "success" });
    return;
  }

  const listHtml = notYet
    .map(
      (p) =>
        `<li style="padding:var(--space-xs) 0;">${escapeHtml([p.formation, p.play].filter(Boolean).join(" — ") || "Unnamed Play")}</li>`
    )
    .join("");

  await showModal(
    `<p style="margin-bottom:var(--space-sm);"><strong>${notYet.length}</strong> of ${sourcePlays.length} ${escapeHtml(sourceLabel)} play${sourcePlays.length !== 1 ? "s" : ""} not yet on wristband:</p>
     <ul style="list-style:disc;margin-left:var(--space-md);max-height:240px;overflow-y:auto;font-size:var(--font-size-sm);">${listHtml}</ul>`,
    { title: `Not Yet on Wristband (${notYet.length})`, iconName: "clipboard-list" }
  );
}

// ─── #152/#153/#154: Reconcile wristband card with source ────────────────────
async function reconcileWristbandWithSource() {
  const cardIdx = currentCardIndex;
  const card = wristbandCards[cardIdx];
  if (!card) { showToast("No active card", { type: "warning" }); return; }

  const src = card._source;
  let sourcePlays = [];
  let sourceLabel = "";
  let matches = gamePlanTransferCallsMatch;

  if (src?.type === "gameplan") {
    const linked = _gpReadWristbandTransferSource(src);
    if (!linked) {
      showToast("The original Game Plan source is unavailable.", { type: "warning" });
      return;
    }
    ({ plays: sourcePlays, label: sourceLabel } = linked);
  } else if (src && src.type === "script" && Array.isArray(script)) {
    sourcePlays = script.filter((s) => !s.isSeparator);
    sourceLabel = "Practice Script";
    matches = (left, right) => _gpPlaySignature(left) === _gpPlaySignature(right);
  } else {
    showToast("No source linked to this card. Create from Game Plan or Script first.", { type: "warning" });
    return;
  }

  if (!sourcePlays.length) {
    showToast(`${sourceLabel} has no plays`, { type: "warning" });
    return;
  }

  const cardIndexes = src.scope ? wristbandCards.map((_, index) => index) : [cardIdx];
  const existing = _gpVisibleWristbandCalls(cardIndexes);
  const newPlays = sourcePlays.filter((play) => !existing.some((call) => matches(play, call)));
  const flag = src.type === "gameplan" ? "_gpSource" : "_scriptSource";
  const absorbed = getWristbandCardAbsorbedSet(cardIdx);
  const removedIndices = getWristbandCellIndexesInNumberOrder().filter((index) => {
    const cell = card.data[index];
    return cell?.[flag] && !absorbed.has(index) && !sourcePlays.some((play) => matches(play, cell));
  });

  if (!newPlays.length && !removedIndices.length) {
    showToast(`Wristband is already in sync with ${escapeHtml(sourceLabel)} ✓`, { type: "success" });
    return;
  }

  const addable = Math.min(newPlays.length, _gpWristbandDestinationSlots(cardIdx).length + removedIndices.filter((index) =>
    !String(cellCustomizations[getWristbandCellCustomizationKey(cardIdx, index)]?.customWriteIn || "").trim()).length);
  const overflow = newPlays.length - addable;
  const parts = [
    addable ? `<strong>${addable}</strong> new play${addable !== 1 ? "s" : ""} to add` : "",
    removedIndices.length ? `<strong>${removedIndices.length}</strong> stale play${removedIndices.length !== 1 ? "s" : ""} to remove` : "",
    overflow ? `<strong>${overflow}</strong> still need${overflow === 1 ? "s" : ""} space` : "",
  ].filter(Boolean).join(" · ");

  if (!addable && !removedIndices.length) {
    showToast(`${overflow} play${overflow === 1 ? " still needs" : "s still need"} space on this card.`, { type: "warning" });
    return;
  }

  const state = _gpWristbandTransferFingerprint();
  const user = getCurrentAuthUser();
  const ok = await showConfirm(
    `<p>${parts}</p><p style="margin-top:var(--space-sm);font-size:var(--font-size-sm);color:var(--color-text-muted);">Manual cell colors and write-ins are preserved. Only source-tagged cells are removed.</p>`,
    { title: `Reconcile with ${sourceLabel}`, iconName: "refresh", confirmText: "Reconcile" }
  );
  if (!ok) return;
  const currentSource = src.type === "gameplan" ? _gpReadWristbandTransferSource(src)?.plays : script.filter((play) => !play.isSeparator);
  if (user !== getCurrentAuthUser() || state !== _gpWristbandTransferFingerprint() ||
      JSON.stringify(sourcePlays) !== JSON.stringify(currentSource)) {
    showToast("The source or Wristband changed. Review it before reconciling.", { type: "warning" });
    return;
  }
  if (_storageArtifactHeldForReview("wristband", true)) return;

  // #154: snapshot for undo — preserves all customizations
  const preSnapshot = safeDeepClone(card.data);
  const previousSourceTime = card._source?.ts;
  historyManager.saveState("wristband", getWristbandState());

  // Remove stale source-tagged plays (#153)
  removedIndices.forEach((i) => { card.data[i] = null; });

  // Fill empty cells with new plays (#152)
  const emptyIndices = _gpWristbandDestinationSlots(cardIdx);
  let added = 0;
  newPlays.forEach((p, pi) => {
    if (pi >= emptyIndices.length) return;
    const play = src.type === "gameplan" ? _gpStripFlags(_gpExternalPlayCopy(p)) : p;
    card.data[emptyIndices[pi]] = copyPlayWithSourceIdentity(play, { [flag]: true });
    added++;
  });

  if (card._source) card._source.ts = Date.now();

  markWristbandDirty();
  scheduleWristbandAutosave();
  if (typeof renderWristbandGrid === "function") renderWristbandGrid();
  updateWristbandSourceBadge();

  const summary = [added > 0 ? `${added} added` : "", removedIndices.length > 0 ? `${removedIndices.length} removed` : "",
    overflow ? `${overflow} still need${overflow === 1 ? "s" : ""} space` : ""].filter(Boolean).join(" · ");
  const applied = _gpWristbandTransferFingerprint();
  showUndoToast(`Reconciled: ${summary}`, () => {
    if (user !== getCurrentAuthUser() || applied !== _gpWristbandTransferFingerprint()) {
      showToast("The Wristband changed. Use Undo to review recent edits.", { type: "warning" });
      return;
    }
    card.data = preSnapshot;
    if (card._source) card._source.ts = previousSourceTime;
    markWristbandDirty();
    scheduleWristbandAutosave();
    if (typeof renderWristbandGrid === "function") renderWristbandGrid();
    updateWristbandSourceBadge();
    showToast("Reconcile undone", { type: "info" });
  }, 8000);
}

function getLiveWristbandTransferRecord() {
  return {
    cards: wristbandCards,
    cellStyles: cellCustomizations,
    wristbandType: wbPlayerCardMode ? "player" : "classic",
    wristbandColumns: getWristbandColumnCount(),
    numberStyle: wbNumberStyle,
  };
}

// ─── #155: Send wristband plays to Call Sheet ───────────────────────────────
async function sendWristbandToCallSheet() {
  const record = getLiveWristbandTransferRecord();
  const cards = record.cards.flatMap((card, cardIndex) => {
    const entries = buildCallSheetWristbandPlays(record, { cardIndex })
      .map((play) => ({ play, wristbandNumber: play.wristbandNumber }));
    // Card position stays visible even when two cards share their name.
    const name = card.name ? ` · ${card.name}` : "";
    return entries.length ? [{ label: `Card ${cardIndex + 1}${name} (${entries.length})`, entries }] : [];
  });
  if (!cards.length) {
    showToast("Add plays to a Wristband card before sending.", { type: "warning" });
    return;
  }
  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const readWristbandState = () => JSON.stringify([getLiveWristbandTransferRecord(), currentCardIndex]);
  const wristbandState = readWristbandState();
  const boardState = JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()]);
  const allEntries = cards.flatMap(({ entries }) => entries);
  const sources = cards.length > 1 ? [{ label: `All cards (${allEntries.length} plays)`, entries: allEntries }, ...cards] : cards;
  const transfer = await reviewCallSheetPlayTransfer(sources, { title: "Send Wristband to Call Sheet", numberSource: "live" });
  if (!transfer) return;
  if (!_csTransferIsCurrent(sheetTransfer) || readWristbandState() !== wristbandState ||
      boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    _csTransferChanged();
    return;
  }
  if (finishCallSheetPlayTransfer(transfer.plan, transfer.replace, "Wristband → Call Sheet undone")) showTab("callsheet");
}
