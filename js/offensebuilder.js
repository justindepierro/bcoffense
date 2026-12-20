// ============ Offense Builder ============
// Play-focused brainstorming tab — rate plays, explore constraints, find gaps.
// The left panel lists unique play names (grouped from CSV rows).
// The right panel shows detail, related plays, and smart recommendations.

// ── Storage ────────────────────────────────────────────────────────
const OB_STORAGE_KEY = STORAGE_KEYS.OB_PLAY_RATINGS;

function obLoadRatings() {
  try {
    return Object.assign(Object.create(null), storageManager.get(OB_STORAGE_KEY, {}));
  } catch (err) {
    console.error("obLoadRatings error:", err);
    return Object.create(null);
  }
}

function obSaveRatings(ratings) {
  return storageManager.set(OB_STORAGE_KEY, ratings);
}

// ── Play Map ───────────────────────────────────────────────────────
/**
 * Group all CSV rows by play name.
 * @returns {Map<string, Object>} playName → aggregated data
 */
function obBuildPlayMap(concepts = playNameVocabulary({ key: "basePlay" })) {
  try {
    const map = new Map();
    if (!plays || plays.length === 0) return map;

    plays.forEach((p) => {
      const name = (p.play || "").trim();
      if (!name) return;

      let entry = map.get(name);
      if (!entry) {
        entry = {
          name,
          rows: [],
          basePlays: new Set(),
          types: new Set(),
          formations: new Set(),
          personnel: new Set(),
          motions: new Set(),
          shifts: new Set(),
          protections: new Set(),
          tempos: new Set(),
          constraints: new Set(),
          deadVs: new Set(),
          keyPositions: new Set(),
          keyPlayers: new Map(), // position → Set<playerName>
          hitCharts: {}, // area → count
        };
        map.set(name, entry);
      }

      entry.rows.push(p);
      const concept = concepts.get(playConceptKey(p.basePlay));
      if (concept) entry.basePlays.add(concept);
      if (p.type) entry.types.add(p.type.trim());
      if (p.formation) entry.formations.add(p.formation.trim());
      if (p.personnel) entry.personnel.add(p.personnel.trim());
      if (p.motion) entry.motions.add(p.motion.trim());
      if (p.shift) entry.shifts.add(p.shift.trim());
      if (p.protection) entry.protections.add(p.protection.trim());
      if (p.tempo) entry.tempos.add(p.tempo.trim());

      [p.constraint1, p.constraint2, p.constraint3]
        .filter(Boolean)
        .forEach((c) => entry.constraints.add(c.trim()));

      if (p.deadVs) entry.deadVs.add(p.deadVs.trim());

      [
        { pos: p.keyPlayer1, name: p.keyPlayerName1 },
        { pos: p.keyPlayer2, name: p.keyPlayerName2 },
        { pos: p.keyPlayer3, name: p.keyPlayerName3 },
      ].forEach(({ pos, name: playerName }) => {
        if (pos && pos.trim()) {
          const posKey = pos.trim();
          entry.keyPositions.add(posKey);
          if (playerName && playerName.trim()) {
            if (!entry.keyPlayers.has(posKey))
              entry.keyPlayers.set(posKey, new Set());
            entry.keyPlayers.get(posKey).add(playerName.trim());
          }
        }
      });

      [p.hitChart1, p.hitChart2, p.hitChart3].filter(Boolean).forEach((hc) => {
        const key = hc.trim();
        if (key) entry.hitCharts[key] = (entry.hitCharts[key] || 0) + 1;
      });
    });

    return map;
  } catch (err) {
    console.error("obBuildPlayMap error:", err);
    return new Map();
  }
}

// ── Concept Map (for constraint / gap analysis) ────────────────────
/**
 * Lightweight concept map keyed by basePlay.
 * Used to check whether constraints exist in the playbook.
 */
function obBuildConceptMap(concepts = playNameVocabulary({ key: "basePlay" })) {
  const map = new Map();
  if (!plays || plays.length === 0) return map;

  plays.forEach((p) => {
    const base = concepts.get(playConceptKey(p.basePlay));
    if (!base) return;

    let entry = map.get(base);
    if (!entry) {
      entry = {
        name: base,
        plays: [],
        types: new Set(),
        constraints: new Set(),
        deadVs: new Set(),
        playNames: new Set(),
      };
      map.set(base, entry);
    }
    entry.plays.push(p);
    if (p.type) entry.types.add(p.type);
    if (p.play) entry.playNames.add(p.play.trim());
    [p.constraint1, p.constraint2, p.constraint3]
      .filter(Boolean)
      .forEach((c) => entry.constraints.add(c.trim()));
    if (p.deadVs) entry.deadVs.add(p.deadVs.trim());
  });

  return map;
}

// ── Gap Analysis ───────────────────────────────────────────────────
function obRatedPlayNames(playMap, ratings) {
  return Array.from(playMap.keys()).filter((name) => ratings[name] >= 1);
}

function obIsRunType(type) {
  return classifyRunPass(type) === "run";
}

function obIsPassType(type) {
  return classifyRunPass(type) === "pass";
}

function obAnalyzeGaps(playMap, conceptMap, ratings) {
  const recs = [];
  if (!playMap || !conceptMap) return recs;

  const ratedPlayNames = obRatedPlayNames(playMap, ratings);
  if (ratedPlayNames.length === 0) return recs;

  // Collect base concepts that have at least one rated play
  const activeConcepts = new Set();
  ratedPlayNames.forEach((name) => {
    playMap.get(name).basePlays.forEach((base) => activeConcepts.add(base));
  });

  // Constraint coverage
  const answers = constraintAnswerIndex(plays);
  const missing = new Map();
  const check = (play, label) => {
    for (const term of playConstraintTerms(play)) {
      if (matchingConstraintAnswers(answers, play, term).length) continue;
      const key = playConceptKey(term);
      if (!missing.has(key)) missing.set(key, { term, sources: new Set() });
      missing.get(key).sources.add(label);
    }
  };
  for (const name of ratedPlayNames) {
    for (const play of playMap.get(name).rows) {
      if (!playConceptKey(play.basePlay)) check(play, name);
    }
  }
  activeConcepts.forEach((conceptName) => {
    const concept = conceptMap.get(conceptName);
    if (!concept) return;
    concept.plays.forEach((play) => check(play, conceptName));

    concept.deadVs.forEach((dv) => {
      recs.push({
        type: "dead-vs",
        severity: "warn",
        concept: conceptName,
        message: '"' + conceptName + '" is dead vs ' + dv,
        suggestion:
          "Make sure you have a constraint or check-with-me for " + dv,
      });
    });
  });

  missing.forEach(({ term, sources }) => {
    recs.push({
      type: "missing-constraint",
      severity: "critical",
      concept: [...sources].join(", "),
      message: `Constraint "${term}" has no matching answer in the playbook`,
      suggestion: "Check the answer’s Play Name, Base Play or One Word in the editor.",
    });
  });

  // Per-play analysis for rated plays
  ratedPlayNames.forEach((playName) => {
    let entry = playMap.get(playName);
    if (!entry) return;

    // Key player single-point-of-failure
    entry.keyPlayers.forEach((names, pos) => {
      if (names.size === 1) {
        const pName = Array.from(names)[0];
        recs.push({
          type: "depth",
          severity: "info",
          concept: playName,
          message:
            '"' + playName + '" depends on one player at ' + pos + ": " + pName,
          suggestion: "Consider who backs up " + pName + " at " + pos,
        });
      }
    });

    // Formation diversity for highly-rated plays
    const rating = ratings[playName] || 0;
    if (rating >= 4 && entry.formations.size <= 1) {
      recs.push({
        type: "variety",
        severity: "info",
        concept: playName,
        message:
          '"' +
          playName +
          '" is rated ' +
          rating +
          " stars but only runs from " +
          entry.formations.size +
          " formation",
        suggestion: "Consider adding another formation look",
      });
    }
  });

  // Run / pass balance among rated plays
  let runCount = 0;
  let passCount = 0;
  ratedPlayNames.forEach((playName) => {
    const types = Array.from(playMap.get(playName).types);
    if (types.some(obIsRunType)) runCount++;
    if (types.some(obIsPassType)) passCount++;
  });
  const total = runCount + passCount;
  if (total > 0) {
    const runPct = Math.round((runCount / total) * 100);
    if (runPct > 70) {
      recs.push({
        type: "balance",
        severity: "warn",
        message:
          "Your rated plays skew heavily run (" +
          runPct +
          "%). Consider adding more passing plays.",
      });
    } else if (runPct < 30) {
      recs.push({
        type: "balance",
        severity: "warn",
        message:
          "Your rated plays skew heavily pass (" +
          (100 - runPct) +
          "%). Consider adding more run plays.",
      });
    }
  }

  return recs;
}

// ── State ──────────────────────────────────────────────────────────
let obActivePlayName = null;
let obSearchTerm = "";
let obFilterType = ""; // "" | "run" | "pass"
let obShowRatedOnly = false;
const OB_SEARCH_DEBOUNCE_MS = 120;
const debouncedObSearchRender = debounce(obRenderPlayList, OB_SEARCH_DEBOUNCE_MS);

// Cached maps (rebuilt on init)
let _obPlayMap = null;
let _obConceptMap = null;

function _obRebuildMaps() {
  const concepts = playNameVocabulary({ key: "basePlay" });
  _obPlayMap = obBuildPlayMap(concepts);
  _obConceptMap = obBuildConceptMap(concepts);
  const index = constraintAnswerIndex(plays);
  for (const entry of _obPlayMap.values()) {
    const groups = new Map();
    for (const source of entry.rows) {
      for (const term of playConstraintTerms(source)) {
        const key = playConceptKey(term);
        if (!groups.has(key)) groups.set(key, { term, answers: new Set() });
        for (const answer of matchingConstraintAnswers(index, source, term)) {
          groups.get(key).answers.add(answer);
        }
      }
    }
    entry.answerGroups = [...groups.values()];
  }
}

// ── Filtering ──────────────────────────────────────────────────────
function obGetFilteredPlays() {
  if (!_obPlayMap) _obRebuildMaps();
  const ratings = obLoadRatings();
  let entries = Array.from(_obPlayMap.values());

  const q = obSearchTerm.trim().toLowerCase();
  if (q) {
    entries = entries.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        Array.from(e.basePlays).some((bp) => bp.toLowerCase().includes(q)) ||
        Array.from(e.formations).some((f) => f.toLowerCase().includes(q)) ||
        Array.from(e.personnel).some((p) => p.toLowerCase().includes(q)),
    );
  }

  if (obFilterType === "run") {
    entries = entries.filter((e) =>
      Array.from(e.types).some((type) => obIsRunType(type) || canonicalPlayType(type) === "RPO"),
    );
  } else if (obFilterType === "pass") {
    entries = entries.filter((e) =>
      Array.from(e.types).some((type) => obIsPassType(type) || canonicalPlayType(type) === "RPO"),
    );
  }

  if (obShowRatedOnly) {
    entries = entries.filter((e) => (ratings[e.name] || 0) >= 1);
  }

  // Sort: rated first (highest), then alphabetical
  entries.sort((a, b) => {
    const ra = ratings[a.name] || 0;
    const rb = ratings[b.name] || 0;
    if (rb !== ra) return rb - ra;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });

  return entries;
}

// ── Init & Render Shell ────────────────────────────────────────────
function initOffenseBuilder() {
  _obRebuildMaps();
  renderOffenseBuilder();
}

/**
 * Render the full page shell (header, toolbar, empty body containers).
 * Sub-panels (play list, sidebar) are rendered separately so toolbar
 * inputs are never destroyed and never lose focus.
 */
function renderOffenseBuilder() {
  try {
    const container = document.getElementById("offenseBuilderContent");
    if (!container) return;

    if (!plays || plays.length === 0) {
      container.innerHTML =
        '<div class="empty-state">' +
        '<span class="empty-state__icon">\u{1F9E0}</span>' +
        '<h3 class="empty-state__heading">No playbook loaded</h3>' +
        '<p class="empty-state__text">Upload a playbook CSV first \u2014 the Offense Builder will map out your plays.</p>' +
        "</div>";
      return;
    }

    if (!_obPlayMap) _obRebuildMaps();
    const ratings = obLoadRatings();
    const totalPlays = _obPlayMap.size;
    const ratedCount = obRatedPlayNames(_obPlayMap, ratings).length;
    const recs = obAnalyzeGaps(_obPlayMap, _obConceptMap, ratings);
    const criticalRecs = recs.filter((r) => r.severity === "critical");

    container.innerHTML =
      '<div class="ob-container">' +
      '<div class="ob-header">' +
      '<div class="ob-header-left">' +
      '<h2 class="ob-title">\u{1F9E0} Offense Builder</h2>' +
      '<p class="ob-subtitle">Rate your plays, explore constraints, and find gaps</p>' +
      "</div>" +
      '<div class="ob-header-right">' +
      '<div class="ob-stat"><span class="ob-stat-num" id="obStatTotal">' +
      totalPlays +
      '</span><span class="ob-stat-label">Plays</span></div>' +
      '<div class="ob-stat"><span class="ob-stat-num" id="obStatRated">' +
      ratedCount +
      '</span><span class="ob-stat-label">Rated</span></div>' +
      '<div class="ob-stat ob-stat-alert"><span class="ob-stat-num" id="obStatGaps">' +
      criticalRecs.length +
      '</span><span class="ob-stat-label">Gaps</span></div>' +
      "</div>" +
      "</div>" +
      '<div class="ob-toolbar">' +
      '<input type="search" class="ob-search" id="obSearchInput" aria-label="Search offense plays, concepts, and formations" placeholder="Search plays, concepts, formations..." value="' +
      obEscapeAttr(obSearchTerm) +
      '">' +
      '<select class="ob-filter-select" id="obFilterType" aria-label="Play type">' +
      '<option value=""' +
      (obFilterType === "" ? " selected" : "") +
      ">All Types</option>" +
      '<option value="run"' +
      (obFilterType === "run" ? " selected" : "") +
      ">\u{1F3C3} Run Game</option>" +
      '<option value="pass"' +
      (obFilterType === "pass" ? " selected" : "") +
      ">\u{1F3AF} Pass Game</option>" +
      "</select>" +
      '<label class="ob-toggle-label">' +
      '<input type="checkbox" id="obShowRated" ' +
      (obShowRatedOnly ? "checked" : "") +
      ">" +
      "<span>Rated only</span>" +
      "</label>" +
      '<div class="ob-tools">' +
      (_obCanSaveCollection() ? '<button type="button" class="btn btn-sm btn-primary" data-action="obReviewShortlist">Build shortlist</button>' : "") +
      '<button class="btn btn-sm" data-action="exportOffenseBuilderCSV" title="Export all plays as CSV">📄 Export</button></div>' +
      "</div>" +
      '<div class="ob-body">' +
      '<aside class="ob-source-rail" aria-label="Play library">' +
      '<div class="ob-source-rail-heading">Play Library</div>' +
      '<div class="ob-play-list" id="obPlayList"></div>' +
      "</aside>" +
      '<div class="ob-sidebar" id="obSidebar"></div>' +
      "</div>" +
      "</div>";

    // Attach toolbar event listeners (no inline handlers = input keeps focus)
    const searchInput = document.getElementById("obSearchInput");
    const filterSelect = document.getElementById("obFilterType");
    const ratedCheckbox = document.getElementById("obShowRated");

    if (searchInput) {
      searchInput.addEventListener("input", function () {
        obSearchTerm = this.value;
        debouncedObSearchRender();
      });
    }
    if (filterSelect) {
      filterSelect.addEventListener("change", function () {
        obFilterType = this.value;
        obRenderPlayList();
      });
    }
    if (ratedCheckbox) {
      ratedCheckbox.addEventListener("change", function () {
        obShowRatedOnly = this.checked;
        obRenderPlayList();
      });
    }

    // Render sub-panels
    obRenderPlayList();
    obRenderSidebar();
  } catch (err) {
    console.error("renderOffenseBuilder error:", err);
    showToast("❌ Error rendering offense builder.", {
      duration: 3000,
      type: "error",
    });
  }
}

// ── Play List (left panel) ─────────────────────────────────────────
function obRenderPlayList() {
  const listEl = document.getElementById("obPlayList");
  if (!listEl) return;

  let entries = obGetFilteredPlays();
  const ratings = obLoadRatings();
  if (entries.length === 0) {
    listEl.innerHTML =
      '<div class="empty-state"><p class="empty-state__text">No plays match your filters</p></div>';
    return;
  }

  let html = "";
  for (let i = 0; i < entries.length; i++) {
    let entry = entries[i];
    const rating = ratings[entry.name] || 0;
    const isActive = obActivePlayName === entry.name;
    const typeLabels = Array.from(entry.types).slice(0, 3).join(", ");
    const formationCount = entry.formations.size;
    const rowCount = entry.rows.length;
    const basePlays = Array.from(entry.basePlays).join(", ");
    const hasGap = entry.answerGroups.some(({ answers }) => !answers.size);

    html +=
      '<article class="ob-card' +
      (isActive ? " ob-card-active" : "") +
      (rating >= 4 ? " ob-card-core" : "") +
      '" data-play="' +
      obEscapeAttr(entry.name) +
      '">';
    html +=
      '<button type="button" class="ob-card-select" data-ob-select-play="' +
      obEscapeAttr(entry.name) +
      '" aria-label="Open details for ' +
      obEscapeAttr(entry.name) +
      '"' +
      (isActive ? ' aria-current="true"' : "") +
      ">";
    html += '<span class="ob-card-name">' + escapeHtml(entry.name) + "</span>";
    if (basePlays) {
      html += '<span class="ob-card-base">' + escapeHtml(basePlays) + "</span>";
    }
    html += '<span class="ob-card-meta">';
    html +=
      '<span class="ob-meta-tag ob-meta-type">' +
      escapeHtml(typeLabels) +
      "</span>";
    html += '<span class="ob-meta-tag">\u{1F4D0} ' + formationCount + "</span>";
    if (rowCount > 1)
      html +=
        '<span class="ob-meta-tag">\u{1F4CB} ' + rowCount + " rows</span>";
    if (entry.answerGroups.length)
      html +=
        '<span class="ob-meta-tag ob-meta-constraint">\u{1F517} ' +
        entry.answerGroups.length +
        "</span>";
    if (hasGap)
      html += '<span class="ob-meta-tag ob-meta-gap">\u26A0\uFE0F Gap</span>';
    html += "</span></button>";
    html +=
      '<div class="ob-card-stars" data-star-target="' +
      obEscapeAttr(entry.name) +
      '" role="group" aria-label="Rating for ' +
      obEscapeAttr(entry.name) +
      ', currently ' +
      rating +
      ' star' +
      (rating === 1 ? "" : "s") +
      '">';
    html += obRenderStarPicker(entry.name, rating);
    html += "</div></article>";
  }

  listEl.innerHTML = html;

  // Event delegation for card clicks & star clicks
  listEl.onclick = function (e) {
    const starEl = e.target.closest(".ob-star");
    const clearEl = e.target.closest(".ob-star-clear");
    if (starEl || clearEl) {
      e.stopPropagation();
      const container = e.target.closest("[data-star-target]");
      if (!container) return;
      const playName = container.dataset.starTarget;
      if (starEl) {
        const val = parseInt(starEl.dataset.value, 10);
        if (!isNaN(val)) obSetRating(playName, val);
      } else if (clearEl) {
        obSetRating(playName, 0);
      }
      return;
    }
    const cardSelect = e.target.closest(".ob-card-select[data-ob-select-play]");
    if (cardSelect) {
      obSelectPlay(cardSelect.dataset.obSelectPlay);
    }
  };

  // Long-press context menu on mobile
  listEl.querySelectorAll(".ob-card[data-play]").forEach((card) => {
    addLongPress(card, (ev) => {
      // A press on a rating control should never be repurposed as the card
      // context menu; those controls have their own explicit action.
      if (ev.target?.closest?.(".ob-star, .ob-star-clear")) return;
      _showObCardContextMenu(ev, card.dataset.play);
    });
  });
}

// ── Star Picker ────────────────────────────────────────────────────
function obRenderStarPicker(playName, current) {
  let html = "";
  const safePlayName = obEscapeAttr(playName);
  for (let i = 1; i <= 5; i++) {
    const filled = i <= current;
    html +=
      '<button type="button" class="ob-star ' +
      (filled ? "ob-star-filled" : "ob-star-empty") +
      '" data-value="' +
      i +
      '" aria-label="Set ' +
      safePlayName +
      " rating to " +
      i +
      " star" +
      (i > 1 ? "s" : "") +
      '" aria-pressed="' +
      (i === current ? "true" : "false") +
      '" title="' +
      i +
      " star" +
      (i > 1 ? "s" : "") +
      '">\u2605</button>';
  }
  if (current > 0) {
    html +=
      '<button type="button" class="ob-star-clear" data-clear-rating="true" aria-label="Clear rating for ' +
      safePlayName +
      '" title="Clear rating">\u2715<span class="ob-star-clear-label"> Clear</span></button>';
  }
  return html;
}

function obSelectPlay(playName) {
  if (!_obPlayMap?.has(playName)) return;
  const list = document.getElementById("obPlayList");
  const previousCard = list?.querySelector(".ob-card-active");
  previousCard?.classList.remove("ob-card-active");
  previousCard?.querySelector(".ob-card-select")?.removeAttribute("aria-current");
  obActivePlayName = playName;
  const card = list?.querySelector(`.ob-card[data-play="${CSS.escape(playName)}"]`);
  card?.classList.add("ob-card-active");
  card?.querySelector(".ob-card-select")?.setAttribute("aria-current", "true");
  obRenderSidebar();
  document.getElementById("obSidebar")?.scrollTo(0, 0);
}

function obSetRating(playName, stars) {
  try {
    const focused = document.activeElement?.closest(".ob-star, .ob-star-clear");
    const group = focused?.closest("[data-star-target]");
    const ratingPane = group?.dataset.starTarget === playName
      ? group.closest("#obPlayList, #obSidebar")
      : null;
    const ratings = obLoadRatings();
    if (stars <= 0) {
      delete ratings[playName];
    } else {
      ratings[playName] = stars;
    }
    if (!obSaveRatings(ratings)) {
      showToast("❌ Error saving rating.", { duration: 3000, type: "error" });
      return;
    }
    _obUpdateHeaderStats();
    obRenderPlayList();
    obRenderSidebar();
    if (ratingPane) {
      const picker = ratingPane.querySelector(`[data-star-target="${CSS.escape(playName)}"]`);
      const selector = focused.dataset.value
        ? `[data-value="${focused.dataset.value}"]`
        : ".ob-star";
      const target = picker?.querySelector(selector) || document.getElementById("obShowRated");
      if (focusLayerElement(target)) scrollElementWithinPanel(target, { behavior: "instant" });
    }
  } catch (err) {
    console.error("obSetRating error:", err);
    showToast("❌ Error saving rating.", { duration: 3000, type: "error" });
  }
}

function _obUpdateHeaderStats() {
  const ratings = obLoadRatings();
  const ratedCount = obRatedPlayNames(_obPlayMap, ratings).length;
  const recs = obAnalyzeGaps(_obPlayMap, _obConceptMap, ratings);
  const criticalRecs = recs.filter(function (r) {
    return r.severity === "critical";
  });

  const ratedEl = document.getElementById("obStatRated");
  const gapsEl = document.getElementById("obStatGaps");
  if (ratedEl) ratedEl.textContent = ratedCount;
  if (gapsEl) gapsEl.textContent = criticalRecs.length;
}

// ── Sidebar (detail + recommendations) ─────────────────────────────
function obRenderSidebar() {
  const sidebarEl = document.getElementById("obSidebar");
  if (!sidebarEl) return;

  const ratings = obLoadRatings();
  const recs = obAnalyzeGaps(_obPlayMap, _obConceptMap, ratings);

  sidebarEl.innerHTML =
    _obBuildDetailHtml() +
    _obBuildTouchDistributionHtml() +
    _obBuildRecommendationsHtml(recs);
  _obAttachDetailHandlers();
}

// ── Touch Distribution Panel (whole playbook) ──────────────────────
/**
 * Compute and render touch distribution across all plays using the
 * global computeTouchAnalysis engine + renderTouchAnalysis renderer.
 */
function _obBuildTouchDistributionHtml() {
  if (!plays || plays.length === 0) return "";
  if (typeof computeTouchAnalysis !== "function") return "";

  const analysis = computeTouchAnalysis(plays);
  if (
    !analysis ||
    !analysis.players ||
    Object.keys(analysis.players).length === 0
  )
    return "";

  // Use the rich renderer from constraints.js if available
  if (typeof renderTouchAnalysis === "function") {
    return (
      '<div class="ob-detail-section"><div class="ob-section-body">' +
      renderTouchAnalysis(analysis, {
        title: "Touch Distribution (All Plays)",
        idPrefix: "ob-ta",
      }) +
      "</div></div>"
    );
  }

  // Fallback: simple text summary
  let html = Object.values(analysis.players)
    .map(function (p) {
      return (
        '<span class="cr-stat cr-touch">\uD83D\uDC64 ' +
        escapeHtml(p.name) +
        ": " +
        p.pct.toFixed(0) +
        "% (" +
        p.weightedPts +
        " pts)</span>"
      );
    })
    .join("");
  return (
    '<div class="ob-detail-section"><div class="ob-section-title">\uD83C\uDFC8 Touch Distribution (All Plays)</div><div class="ob-section-body">' +
    html +
    "</div></div>"
  );
}

// ── Detail Panel HTML ──────────────────────────────────────────────
function _obBuildDetailHtml() {
  if (!obActivePlayName) {
    return '<div class="ob-detail ob-detail-empty"><p>\u{1F448} Select a play to explore</p></div>';
  }

  let entry = _obPlayMap ? _obPlayMap.get(obActivePlayName) : null;
  if (!entry) {
    return '<div class="ob-detail ob-detail-empty"><p>Play not found</p></div>';
  }

  const ratings = obLoadRatings();
  const rating = ratings[entry.name] || 0;

  const checklist = getTeachingChecklist();

  // Constraints
  const constraintParts = [];
  for (const { term, answers } of entry.answerGroups) {
    if (!answers.size) {
      constraintParts.push(`<span class="ob-constraint-chip ob-constraint-missing" title="No matching answer">${escapeHtml(term)} ⚠️</span>`);
      continue;
    }
    const names = new Set([...answers].map((play) => String(play.play || "").trim()));
    for (const name of names) {
      const label = name ? term + " · " + name : term;
      constraintParts.push(name && name !== entry.name
        ? `<button type="button" class="ob-constraint-chip ob-constraint-found" data-related-play="${obEscapeAttr(name)}" aria-label="Open answer ${obEscapeAttr(label)}">${escapeHtml(label)} ✅</button>`
        : `<span class="ob-constraint-chip ob-constraint-found">${escapeHtml(label)} ✅</span>`);
    }
  }
  const constraintHtml =
    constraintParts.length > 0
      ? constraintParts.join("")
      : '<span class="ob-no-data">None listed</span>';

  // Dead vs
  const deadVsParts = [];
  entry.deadVs.forEach(function (d) {
    deadVsParts.push(
      '<span class="ob-dead-chip">\u{1F6AB} ' + escapeHtml(d) + "</span>",
    );
  });
  const deadVsHtml =
    deadVsParts.length > 0
      ? deadVsParts.join("")
      : '<span class="ob-no-data">None listed</span>';

  // Key players (Jimmys & Joes)
  let keyPlayerHtml = "";
  if (entry.keyPlayers.size > 0) {
    entry.keyPlayers.forEach(function (names, pos) {
      const nameList = Array.from(names).join(", ");
      keyPlayerHtml +=
        '<div class="ob-kp-row"><span class="ob-kp-pos">' +
        escapeHtml(pos) +
        '</span><span class="ob-kp-names">' +
        escapeHtml(nameList) +
        "</span></div>";
    });
  } else if (entry.keyPositions.size > 0) {
    entry.keyPositions.forEach(function (pos) {
      keyPlayerHtml +=
        '<div class="ob-kp-row"><span class="ob-kp-pos">' +
        escapeHtml(pos) +
        '</span><span class="ob-kp-names ob-no-data">\u2014</span></div>';
    });
  } else {
    keyPlayerHtml = '<span class="ob-no-data">None listed</span>';
  }

  // Hit chart
  const hitChartEntries = Object.entries(entry.hitCharts).sort(function (a, b) {
    return b[1] - a[1];
  });
  const hitChartHtml =
    hitChartEntries.length > 0
      ? hitChartEntries
        .map(function (pair) {
          return (
            '<span class="ob-hc-chip">' +
            escapeHtml(pair[0]) +
            " <small>(" +
            pair[1] +
            ")</small></span>"
          );
        })
        .join("")
      : '<span class="ob-no-data">None</span>';

  // Formations
  const formationsHtml =
    Array.from(entry.formations)
      .sort()
      .map(function (f) {
        return '<span class="ob-form-chip">' + escapeHtml(f) + "</span>";
      })
      .join("") || '<span class="ob-no-data">\u2014</span>';

  // Personnel
  const personnelHtml =
    Array.from(entry.personnel)
      .map(function (p) {
        return (
          '<span class="ob-pers-chip">' +
          getPersonnelEmoji(p) +
          " " +
          escapeHtml(p) +
          "</span>"
        );
      })
      .join("") || '<span class="ob-no-data">\u2014</span>';

  // Base concepts
  const basePlaysHtml =
    Array.from(entry.basePlays)
      .map(function (bp) {
        return '<span class="ob-form-chip">' + escapeHtml(bp) + "</span>";
      })
      .join("") || '<span class="ob-no-data">\u2014</span>';

  // Variations table
  const rowHtml = entry.rows
    .map(function (p) {
      const coverage = checklist && getPlayInstallRating(p, checklist);
      const isInstalled = coverage?.maxStars && coverage.stars === coverage.maxStars;
      const status = !coverage?.maxStars ? "Unchecked" : isInstalled ? "Complete"
        : `<details><summary>${coverage.stars}/${coverage.maxStars} taught</summary>${coverage.details
          .filter((item) => !item.installed)
          .map((item) => `<div>${escapeHtml(item.category)} · ${escapeHtml(item.value)}</div>`).join("")}</details>`;
      const tags = [p.playTag1, p.playTag2].filter(Boolean).join(", ");
      return (
        '<tr class="' +
        (isInstalled ? "ob-play-installed" : "") +
        '">' +
        "<td>" +
        status +
        "</td>" +
        "<td>" +
        escapeHtml(p.formation || "") +
        "</td>" +
        "<td>" +
        escapeHtml(p.personnel || "") +
        "</td>" +
        "<td>" +
        escapeHtml(p.motion || "\u2014") +
        "</td>" +
        "<td>" +
        escapeHtml(tags) +
        "</td>" +
        "</tr>"
      );
    })
    .join("");

  // Related plays (same base concept, different play name)
  let relatedHtml = "";
  if (entry.basePlays.size > 0 && _obPlayMap) {
    const relatedNames = [];
    _obPlayMap.forEach(function (otherEntry, otherName) {
      if (otherName === entry.name) return;
      const shared = Array.from(otherEntry.basePlays).some(function (bp) {
        return entry.basePlays.has(bp);
      });
      if (shared) relatedNames.push(otherName);
    });
    relatedNames.sort();
    if (relatedNames.length > 0) {
      const relatedChips = relatedNames
        .slice(0, 20)
        .map(function (rn) {
          const rRating = ratings[rn] || 0;
          return (
            '<button type="button" class="ob-constraint-chip ob-constraint-found ob-related-chip" data-related-play="' +
            obEscapeAttr(rn) +
            '" aria-label="Open related play ' +
            obEscapeAttr(rn) +
            '">' +
            escapeHtml(rn) +
            (rRating > 0 ? " \u2605" + rRating : "") +
            "</button>"
          );
        })
        .join("");
      relatedHtml =
        '<div class="ob-detail-section">' +
        '<div class="ob-section-title">\u{1F500} Related Plays (same base concept)</div>' +
        '<div class="ob-section-body">' +
        relatedChips +
        (relatedNames.length > 20
          ? '<span class="ob-no-data">+' +
          (relatedNames.length - 20) +
          " more</span>"
          : "") +
        "</div>" +
        "</div>";
    }
  }

  // Notes
  const allNotes = entry.rows
    .map(function (p) {
      return (p.notes || "").trim();
    })
    .filter(Boolean);
  const uniqueNotes = [];
  const notesSeen = {};
  allNotes.forEach(function (n) {
    if (!notesSeen[n]) {
      notesSeen[n] = true;
      uniqueNotes.push(n);
    }
  });
  const notesHtml =
    uniqueNotes.length > 0
      ? uniqueNotes
        .map(function (n) {
          return '<div class="ob-note-item">' + escapeHtml(n) + "</div>";
        })
        .join("")
      : '<span class="ob-no-data">None</span>';

  return (
    '<div class="ob-detail" id="obDetailPanel">' +
    '<div class="ob-detail-title">' +
    '<h3 tabindex="-1">' +
    escapeHtml(entry.name) +
    "</h3>" +
    '<div class="ob-detail-stars" data-star-target="' +
    obEscapeAttr(entry.name) +
    '" role="group" aria-label="Rating for ' +
    obEscapeAttr(entry.name) +
    ', currently ' +
    rating +
    ' star' +
    (rating === 1 ? "" : "s") +
    '">' +
    obRenderStarPicker(entry.name, rating) +
    "</div>" +
    "</div>" +
    '<div class="ob-detail-stats">' +
    "<span>" +
    entry.rows.length +
    " variation" +
    (entry.rows.length > 1 ? "s" : "") +
    "</span>" +
    "<span>" +
    entry.formations.size +
    " formation" +
    (entry.formations.size !== 1 ? "s" : "") +
    "</span>" +
    "<span>" +
    escapeHtml(Array.from(entry.types).join(", ")) +
    "</span>" +
    "</div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F4E6} Base Concept</div><div class="ob-section-body">' +
    basePlaysHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F517} Constraints & Counters</div><div class="ob-section-body">' +
    constraintHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F6AB} Dead Vs</div><div class="ob-section-body">' +
    deadVsHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F464} Jimmys & Joes</div><div class="ob-section-body ob-kp-list">' +
    keyPlayerHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F3AF} Hit Chart Areas</div><div class="ob-section-body">' +
    hitChartHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F465} Personnel</div><div class="ob-section-body">' +
    personnelHtml +
    "</div></div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F4D0} Formations</div><div class="ob-section-body">' +
    formationsHtml +
    "</div></div>" +
    relatedHtml +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F4CB} Variations (' +
    entry.rows.length +
    ")</div>" +
    '<p class="ob-checklist-note">Stars rate the play name across variations. ' +
    (checklist ? "Expand a partial count to see missing components." : "Installation checklist unavailable or not started.") + "</p>" +
    '<div class="ob-plays-table-wrap"><table class="ob-plays-table">' +
    "<thead><tr><th>Teaching</th><th>Formation</th><th>Personnel</th><th>Motion</th><th>Tags</th></tr></thead>" +
    "<tbody>" +
    rowHtml +
    "</tbody>" +
    "</table></div>" +
    "</div>" +
    '<div class="ob-detail-section"><div class="ob-section-title">\u{1F4DD} Notes</div><div class="ob-section-body">' +
    notesHtml +
    "</div></div>" +
    "</div>"
  );
}

// ── Attach interactive handlers in detail panel ────────────────────
function _obAttachDetailHandlers() {
  const panel = document.getElementById("obDetailPanel");
  if (!panel) return;

  // Related play chip -> jump to that play
  const relatedChips = panel.querySelectorAll("[data-related-play]");
  for (let j = 0; j < relatedChips.length; j++) {
    relatedChips[j].addEventListener("click", function () {
      obSelectPlay(this.dataset.relatedPlay);
      focusLayerElement(document.querySelector("#obDetailPanel h3"));
    });
  }

  // Star clicks inside detail panel
  const starContainer = panel.querySelector(
    ".ob-detail-stars[data-star-target]",
  );
  if (starContainer) {
    const playName = starContainer.dataset.starTarget;
    starContainer.addEventListener("click", function (e) {
      const star = e.target.closest(".ob-star");
      const clear = e.target.closest(".ob-star-clear");
      if (star) {
        const val = parseInt(star.dataset.value, 10);
        if (!isNaN(val)) obSetRating(playName, val);
      } else if (clear) {
        obSetRating(playName, 0);
      }
    });
  }
}

// ── Recommendations Panel HTML ─────────────────────────────────────
function _obBuildRecommendationsHtml(recs) {
  if (recs.length === 0) {
    return (
      '<div class="ob-recs">' +
      '<div class="ob-recs-title">\u{1F4A1} Recommendations</div>' +
      '<p class="ob-no-data">Rate some plays (\u2605) to get smart recommendations about gaps, balance, and key player depth.</p>' +
      "</div>"
    );
  }

  const severityOrder = { critical: 0, warn: 1, info: 2 };
  const sorted = recs.slice().sort(function (a, b) {
    return (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
  });
  const icons = { critical: "\u{1F534}", warn: "\u{1F7E1}", info: "\u{1F535}" };

  let rows = "";
  const limit = Math.min(sorted.length, 25);
  for (let i = 0; i < limit; i++) {
    const r = sorted[i];
    rows +=
      '<div class="ob-rec-row ob-rec-' +
      r.severity +
      '">' +
      '<span class="ob-rec-icon">' +
      (icons[r.severity] || "\u2139\uFE0F") +
      "</span>" +
      '<div class="ob-rec-body">' +
      '<div class="ob-rec-msg">' +
      escapeHtml(r.message) +
      "</div>" +
      (r.suggestion
        ? '<div class="ob-rec-sug">' + escapeHtml(r.suggestion) + "</div>"
        : "") +
      "</div>" +
      "</div>";
  }

  return (
    '<div class="ob-recs">' +
    '<div class="ob-recs-title">\u{1F4A1} Recommendations <span class="ob-recs-count">' +
    recs.length +
    "</span></div>" +
    rows +
    (recs.length > 25
      ? '<div class="ob-rec-more">+' + (recs.length - 25) + " more</div>"
      : "") +
    "</div>"
  );
}

// ── Export ──────────────────────────────────────────────────────────
function exportOffenseBuilderCSV() {
  if (!_obPlayMap) _obRebuildMaps();
  if (!_obPlayMap || _obPlayMap.size === 0) {
    showToast("No plays to export", { duration: 3000, type: "error" });
    return;
  }
  const ratings = obLoadRatings();
  const headers = [
    "Play",
    "Rating",
    "Types",
    "Formations",
    "Personnel",
    "Constraints",
    "Dead Vs",
  ];
  const rows = [headers.join(",")];
  const csvField = (v) => '"' + String(v).replace(/"/g, '""') + '"';
  const setToStr = (s) => Array.from(s).join("; ");

  for (const [name, entry] of _obPlayMap) {
    rows.push(
      [
        csvField(name),
        ratings[name] || 0,
        csvField(setToStr(entry.types)),
        csvField(setToStr(entry.formations)),
        csvField(setToStr(entry.personnel)),
        csvField(setToStr(entry.constraints)),
        csvField(setToStr(entry.deadVs)),
      ].join(","),
    );
  }

  downloadFile(rows.join("\n"), "offense_builder.csv", "text/csv");
  showToast("📄 CSV exported");
}

// ── Helpers ─────────────────────────────────────────────────────────
function obEscapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function _obCanSaveCollection() {
  return canAccessTab("offensebuilder") && canAccessTab("playbook") &&
    canEditUser() && isActionAllowedForRole("savePlayCollection");
}

// Keep name-level ratings separate from row-level choices. An answer that
// appears under several names is still just one selectable Playbook row.
function _obShortlistRows() {
  const entries = obGetFilteredPlays();
  const candidates = new Map();
  const index = constraintAnswerIndex(plays);
  const include = (play) => {
    if (!candidates.has(play)) candidates.set(play, new Set());
    return candidates.get(play);
  };
  for (const entry of entries) {
    for (const play of entry.rows) include(play);
  }
  for (const entry of entries) {
    for (const source of entry.rows) {
      for (const term of playConstraintTerms(source)) {
        const answers = matchingConstraintAnswers(index, source, term);
        if (!answers.length) include(source).add("Missing answer · " + term);
        for (const answer of answers) include(answer).add("Answers " + entry.name + " · " + term);
      }
    }
  }
  return candidates;
}

function obReviewShortlist() {
  if (!_obCanSaveCollection() || document.getElementById("obShortlist")) return;
  _obRebuildMaps();
  const candidates = _obShortlistRows();
  if (!candidates.size) {
    showToast("No matching play names. Adjust your Builder filters.", { type: "warning" });
    return;
  }
  const session = _pbPlaybookWriteSession();
  const ratings = obLoadRatings();
  const baseline = JSON.stringify([plays, ratings]);
  const sourceRows = [...candidates.keys()];
  const indexes = new Map(plays.map((play, index) => [play, index]));
  const overlay = document.createElement("div");
  overlay.id = "obShortlist";
  overlay.className = "custom-modal-overlay visible";
  overlay.innerHTML = `
    <div class="custom-modal ob-shortlist" role="dialog" aria-modal="true" aria-labelledby="obShortlistTitle">
      <div class="custom-modal-header"><h3 id="obShortlistTitle">Build a Playbook collection</h3></div>
      <div class="custom-modal-body">
        <p>Choose individual calls from the visible play names and their declared answers. Stars apply to the whole name. Only checked calls will be saved.</p>
        <label>Collection name<input type="text" autocomplete="off" placeholder="Friday calls"></label>
        ${sourceRows.map((play, i) => {
          const stars = ratings[String(play.play || "").trim()] || 0;
          const label = [play.type, play.personnel, play.formation, play.formTag1, play.formTag2,
            play.shift, play.motion, play.back, play.protection, play.play, play.playTag1, play.playTag2].filter(Boolean).join(" · ");
          const notes = ["Playbook #" + (indexes.get(play) + 1), stars ? stars + " ★" : "Unrated", ...candidates.get(play)];
          return `<label class="ob-shortlist-call"><input type="checkbox" value="${i}">
            <span>${escapeHtml(label)}<small>${escapeHtml(notes.join(" · "))}</small></span></label>`;
        }).join("")}
      </div>
      <div class="custom-modal-actions">
        <span role="status">0 selected</span>
        <button type="button" class="btn" data-action="obCloseShortlist">Cancel</button>
        <button type="button" class="btn btn-primary" data-action="obSaveShortlist" disabled>Save collection</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const name = overlay.querySelector('input[type="text"]');
  const selected = () => Array.from(overlay.querySelectorAll("input:checked"), (input) => sourceRows[Number(input.value)]);
  overlay.addEventListener("input", () => {
    const count = selected().length;
    overlay.querySelector('[role="status"]').textContent = count + " selected";
    overlay.querySelector('[data-action="obSaveShortlist"]').disabled = !count || !name.value.trim();
  });
  overlay.saveSelection = () => {
    const calls = selected();
    if (!name.value.trim() || !calls.length || !_obCanSaveCollection()) return;
    if (_pbPlaybookWriteSession() !== session || JSON.stringify([plays, obLoadRatings()]) !== baseline ||
        !calls.every((call) => plays[indexes.get(call)] === call)) {
      showToast("The Playbook, ratings or session changed. Reopen the shortlist.", { type: "warning" });
      return;
    }
    // Require a unique round trip through the same keys used by Collections.
    const resolved = _resolveCollectionPlays({ playKeys: calls.map(_pbCollectionKey) }, { savedOrder: true });
    if (resolved.length !== calls.length || calls.some((call, i) => resolved[i] !== call)) {
      showToast("A selected call has no unique Playbook match. Review duplicates before saving.", { type: "warning" });
      return;
    }
    try {
      if (_pbSaveCollectionSelection(name.value.trim(), calls)) obCloseShortlist();
    } catch {
      showToast("Could not save this collection. Review your saved collections before retrying.", { type: "error" });
    }
  };
  openLayer(overlay, {
    id: overlay.id, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: name, fitVisualViewport: true, onEscape: obCloseShortlist,
    returnFocus: document.querySelector('[data-action="obReviewShortlist"]'),
  });
}

function obSaveShortlist() {
  document.getElementById("obShortlist")?.saveSelection();
}

function obCloseShortlist() {
  closeLayer("obShortlist");
  document.getElementById("obShortlist")?.remove();
}
