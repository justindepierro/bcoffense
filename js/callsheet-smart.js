// ============================================================
// callsheet-smart.js — scouting overlay + smart suggestions
//
// Owns: `toggleScoutingOverlay`, `buildScoutingBadge`,
// `buildDeadVsBadge`, `openSmartSuggestionsModal`, `addSuggestionToSheet`.
//
// Loaded after callsheet.js (depends on callSheet, callSheetSettings,
// CALLSHEET_CATEGORIES, and CALLSHEET_FRONT/BACK globals).
// ============================================================

// ============ Scouting Overlay + Dead Vs Warnings ============

/**
 * Toggle the scouting intel overlay on/off
 */
function toggleScoutingOverlay() {
  const opp = getActiveOpponent();
  if (!opp && !csScoutingOverlayOn) {
    showModal(
      "No active opponent selected.\n\nSelect an opponent in Dashboard or use Set Active in Tendencies.",
      { title: "No Opponent", iconName: "target" },
    );
    return;
  }
  csScoutingOverlayOn = !csScoutingOverlayOn;
  const saved = _csWriteWorkingRecord(STORAGE_KEYS.CS_SCOUTING_OVERLAY, csScoutingOverlayOn);
  const btn = document.getElementById("csScoutingToggle");
  if (btn) btn.classList.toggle("cs-scouting-active", csScoutingOverlayOn);
  renderCallSheet();
  if (!saved) return;
  if (csScoutingOverlayOn) {
    showToast(`🎯 Scouting overlay ON — showing ${opp.name} tendencies`);
  } else {
    showToast("🎯 Scouting overlay OFF");
  }
}

/**
 * Build the scouting intel badge HTML for a category header
 */
function buildScoutingBadge(categoryId) {
  if (!csScoutingOverlayOn) return "";
  const intel = getTendenciesForCategory(categoryId);
  if (!intel || intel.total === 0) return "";

  let parts = [];
  if (intel.topFront.length > 0)
    parts.push(
      `<span class="cs-scout-item">Fr: <b>${escapeHtml(intel.topFront[0].term)}</b> ${intel.topFront[0].pct}%</span>`,
    );
  if (intel.topCoverage.length > 0)
    parts.push(
      `<span class="cs-scout-item">Cov: <b>${escapeHtml(intel.topCoverage[0].term)}</b> ${intel.topCoverage[0].pct}%</span>`,
    );
  if (intel.blitzSample > 0)
    parts.push(
      `<span class="cs-scout-item cs-scout-blitz">Blitz: ${scoutBlitzLabel(intel)}</span>`,
    );
  parts.push(`<span class="cs-scout-n">(n=${intel.total})</span>`);

  return `<div class="cs-scouting-badge" title="${escapeAttr(scoutSampleLabel(intel))}">${parts.join("")}</div>`;
}

/**
 * Build dead-vs warning badge for a play in a call sheet category
 */
function buildDeadVsBadge(play, categoryId) {
  if (!csScoutingOverlayOn) return "";
  const intel = getTendenciesForCategory(categoryId);
  if (!intel || intel.total === 0) return "";
  if (!play.deadVs || !play.deadVs.trim()) return "";

  let allReasons = [];
  // Check vs top coverage
  if (intel.topCoverage.length > 0) {
    const { isDead, reasons } = checkDeadVs(
      play,
      intel.topCoverage[0].term,
      null,
    );
    if (isDead)
      allReasons.push(
        ...reasons.map((r) => `${r} (${intel.topCoverage[0].pct}%)`),
      );
  }
  // Check vs top front
  if (intel.topFront.length > 0) {
    const { isDead, reasons } = checkDeadVs(play, null, intel.topFront[0].term);
    if (isDead)
      allReasons.push(
        ...reasons.map((r) => `${r} (${intel.topFront[0].pct}%)`),
      );
  }

  if (allReasons.length === 0) return "";
  const reason = escapeHtml(allReasons.join(", "));
  return `<span class="cs-dead-vs-badge" role="img" aria-label="Scouting warning: ${reason}" title="${reason}">${communicationIcon("alert-triangle")}</span>`;
}

function _csSuggestionPlaced(play, categoryId) {
  const bucket = callSheet[categoryId];
  return [...(bucket?.left || []), ...(bucket?.right || [])].some((row) =>
    row && !row._blank && !row._divider && callSheetTransferCallsMatch(play, row));
}

function openSmartSuggestionsModal(categoryId, libraryOnly = false) {
  const suggestions = getSmartSuggestions(categoryId, 25, libraryOnly);
  const category = [...CALLSHEET_FRONT, ...CALLSHEET_BACK].find(
    (c) => c.id === categoryId,
  );
  if (!category) return;

  const opp = getActiveOpponent();
  const intel = getTendenciesForCategory(categoryId, opp);
  const catName = getCategoryDisplayName(category);

  const context = intel ? scoutSampleLabel(intel)
    : opp ? opp.name + " · No Scout filter for this category" : "No active opponent report";
  const intelHtml = `<div class="cs-suggest-intel${intel?.total ? "" : " cs-suggest-no-intel"}">
    <strong>${communicationIcon("target")} ${escapeHtml(context)}</strong><br>
    ${intel?.total ? escapeHtml(intel.summary) + " · Opponent looks only affect Dead Vs penalties."
      : "Ranked by editor fields only."}
  </div>`;

  let listHtml = "";
  if (suggestions.length === 0) {
    listHtml =
      category.manual && !category.playerSpecific && !category.criteria
        ? '<div class="empty-state">This category is manual. Use Add to choose a call.</div>'
        : '<div class="empty-state">No matching calls in this group.</div>';
  } else {
    listHtml = suggestions
      .map((s, idx) => {
        const fullCall = _gpFullCall(getCallSheetEffectivePlay(s.play), { showEmoji: true });
        const scoreClass =
          s.score >= 50
            ? "cs-score-high"
            : s.score >= 20
              ? "cs-score-med"
              : "cs-score-low";
        const reasonsHtml =
          s.reasons.length > 0
            ? `<span class="cs-suggest-reasons">✓ ${escapeHtml(s.reasons.join(" • "))}</span>`
            : "";
        const warningsHtml =
          s.warnings.length > 0
            ? `<span class="cs-suggest-warnings">${escapeHtml(s.warnings.join(" • "))}</span>`
            : "";
        const deadVsNote = s.play.deadVs
          ? `<span class="cs-suggest-deadvs">Dead vs: ${escapeHtml(s.play.deadVs)}</span>`
          : "";
        const alreadyOnSheet = _csSuggestionPlaced(s.play, categoryId);
        const addedClass = alreadyOnSheet ? "cs-suggest-on-sheet" : "";

        return `<div class="cs-suggest-item ${addedClass}" data-idx="${idx}">
        <span class="cs-suggest-rank">${idx + 1}</span>
        <span class="cs-suggest-score ${scoreClass}">${s.score}</span>
        <div class="cs-suggest-play-info">
          <div class="cs-suggest-call">${fullCall}</div>
          <div class="cs-suggest-meta">${escapeHtml(s.play.type)} ${s.play.personnel ? "• " + escapeHtml(s.play.personnel) : ""} ${escapeHtml(s.play.formation || "")}</div>
          ${reasonsHtml}${warningsHtml}${deadVsNote}
        </div>
        <div class="cs-suggest-actions">
          ${alreadyOnSheet
            ? '<span class="cs-suggest-added">✓ On Sheet</span>'
            : `
          <button class="btn btn-sm btn-primary" data-action="addSuggestionToSheet" data-cat="${escapeAttr(categoryId)}" data-hash="left" data-idx="${idx}">← L</button>
          <button class="btn btn-sm btn-primary" data-action="addSuggestionToSheet" data-cat="${escapeAttr(categoryId)}" data-hash="right" data-idx="${idx}">R →</button>
          `
          }
        </div>
      </div>`;
      })
      .join("");
  }

  const modalHtml = `
    <div id="csSuggestOverlay" class="modal-overlay show">
      <div class="modal-content cs-suggest-modal" role="dialog" aria-modal="true" aria-labelledby="csSuggestTitle">
        <div class="cs-suggest-header">
          <h3 id="csSuggestTitle">${communicationIcon("bulb")} Smart Suggestions — ${escapeHtml(catName)}</h3>
          <button data-action="closeCsSuggest" class="modal-close-btn" aria-label="Close smart suggestions">${communicationIcon("x")}</button>
        </div>
        ${intelHtml}
        <div class="cs-suggest-scope">
          <strong>${libraryOnly ? "Outside Game Plan" : "Drafted calls"}</strong>
          <button type="button" class="btn btn-sm btn-secondary" data-action="toggleCsSuggestionScope">${libraryOnly ? "Back to Drafted" : "Find More Plays"}</button>
        </div>
        <div class="cs-suggest-list">${listHtml}</div>
        <div class="cs-suggest-footer">
          <span class="cs-suggest-legend">Score = preferred field match − dead-vs penalties</span>
          <button data-action="closeCsSuggest" class="btn btn-secondary">Close</button>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", modalHtml);
  // backdrop close
  document
    .getElementById("csSuggestOverlay")
    ?.addEventListener("click", (e) => {
      if (e.target.id === "csSuggestOverlay") closeCsSuggest();
    });
  const overlay = document.getElementById("csSuggestOverlay");
  overlay.suggestionReview = {
    categoryId, libraryOnly, opponent: _gpActiveOpponentKey(), generation: _csAuthGeneration,
    evidence: scoutReviewKey(opp), context,
    calls: suggestions.map((item) => JSON.stringify(item)),
  };
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "csSuggestOverlay",
      scrollElement: overlay.querySelector(".cs-suggest-modal") || overlay,
      blocking: true,
      onEscape: () => closeCsSuggest(),
    });
  }
}

function toggleCsSuggestionScope() {
  const review = document.getElementById("csSuggestOverlay")?.suggestionReview;
  if (!review) return;
  closeCsSuggest({ returnFocus: false });
  openSmartSuggestionsModal(review.categoryId, !review.libraryOnly);
  document.querySelector('[data-action="toggleCsSuggestionScope"]')?.focus();
}

function closeCsSuggest(options = {}) {
  const overlay = document.getElementById("csSuggestOverlay");
  if (typeof closeLayer === "function") closeLayer("csSuggestOverlay", options);
  overlay?.remove();
}

/**
 * Add a suggested play to the call sheet
 */
function addSuggestionToSheet(categoryId, hash, suggestionIdx) {
  const review = document.getElementById("csSuggestOverlay")?.suggestionReview;
  if (!review || review.categoryId !== categoryId || !["left", "right"].includes(hash)) return;
  const s = getSmartSuggestions(categoryId, 25, review.libraryOnly)[suggestionIdx];
  if (!s || review.generation !== _csAuthGeneration || review.opponent !== _gpActiveOpponentKey() ||
      review.evidence !== scoutReviewKey() || JSON.stringify(s) !== review.calls[suggestionIdx] || _csSuggestionPlaced(s.play, categoryId)) {
    closeCsSuggest();
    showToast("Suggestions changed. Reopen the category to review the current calls.", { type: "warning" });
    return;
  }

  if (!callSheet[categoryId]) callSheet[categoryId] = { left: [], right: [] };

  // Clone the play for the call sheet
  const csPlay = typeof copyPlayForCallSheet === "function"
    ? copyPlayForCallSheet(s.play)
    : {
      ...s.play,
      playType: s.play.type,
      wristbandNumber: null,
      highlighted: false,
      highlightColor: null,
      borderColor: null,
      cellBg: null,
      cellTextColor: null,
      cellBold: false,
      cellItalic: false,
      cellUnderline: false,
      cellStrikethrough: false,
      cellFontSize: null,
      cellNote: null,
    };

  const source = review.libraryOnly ? "Playbook" : "Drafted call";
  _csRecordPlacement(csPlay, categoryId, ["Smart Suggestions", source, review.context].join(" · "));
  callSheet[categoryId][hash].push(csPlay);
  const saved = saveCallSheet();
  renderCallSheet();

  // Refresh the modal
  closeCsSuggest({ returnFocus: false });
  openSmartSuggestionsModal(categoryId, review.libraryOnly);
  if (saved && !hasUnsavedCallSheetWrites()) showToast(`💡 Added to ${hash} hash`);
}
