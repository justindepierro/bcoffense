// Tendencies Render Functions
// Owns: `renderTendenciesLoading`, `renderTendenciesError`,
// `renderTendenciesHome`, `syncTendenciesActiveOpponentBadges`,
// `renderScoutOverview`, `renderOpponentDetail`,
// `renderPlayLog`, `renderStatsDashboard`, `renderRapidChart`, `renderWizard`,
// `filterPlaybookForScout`, `sendScoutRecsToGamePlan`,
// `createPracticeFromTendency`, `addScoutNoteToCallSheet`.

function renderTendenciesLoading() {
  const container = document.getElementById("tendenciesContent");
  if (!container) return;
  container.innerHTML = `
    <div class="td-home coach-grid-tendencies-workspace">
      <div class="td-state td-state--loading" role="status" aria-live="polite">
        <span class="td-state__spinner" aria-hidden="true"></span>
        <p class="td-state__text">Loading Opponent Scout…</p>
      </div>
    </div>
  `;
}

function renderTendenciesError(err, retryAction = "initTendencies") {
  const container = document.getElementById("tendenciesContent");
  if (!container) return;
  const detail = err && err.message ? escapeHtml(String(err.message)) : "";
  container.innerHTML = `
    <div class="td-home">
      <div class="td-state td-state--error" role="alert">
        <span class="td-state__icon" aria-hidden="true">⚠️</span>
        <h2 class="td-state__title">Opponent Scout couldn't load</h2>
        <p class="td-state__text">Something went wrong while building this page. Your saved scouting data is safe.</p>
        ${detail ? `<p class="td-state__detail">${detail}</p>` : ""}
        <button class="btn btn-primary" data-action="${escapeHtml(retryAction)}">↻ Retry</button>
      </div>
    </div>
  `;
}

function _tdComputeCompleteness(opp) {
  const KEY_FIELDS = [
    "down", "distance", "hash", "situation",
    "offenseFormation", "offensePlayType", "offensePersonnel",
    "defFront", "defCoverage", "defBlitz",
  ];
  const TARGET_SAMPLE = 20;
  const plays = opp.plays || [];
  if (plays.length === 0) return { score: 0, pct: 0, label: "No data", level: "empty" };
  const samplePts = Math.min(plays.length / TARGET_SAMPLE, 1) * 40;
  const fieldPts = plays.length > 0
    ? (plays.reduce((sum, play) => {
      const filled = KEY_FIELDS.filter((k) => play[k] && String(play[k]).trim()).length;
      return sum + (filled / KEY_FIELDS.length);
    }, 0) / plays.length) * 60
    : 0;
  const score = Math.round(samplePts + fieldPts);
  const level = score >= 80 ? "high" : score >= 50 ? "med" : "low";
  const label = score >= 80 ? "Strong" : score >= 50 ? "Developing" : "Thin";
  return { score, pct: score, label, level };
}

function syncTendenciesActiveOpponentBadges(cards) {
  if (!cards.length) return;
  const { index } = resolveGameWeekOpponent(tendenciesOpponents);
  cards.forEach((card) => {
    card.querySelector(".td-opp-badge--active").hidden = Number(card.dataset.idx) !== index;
  });
}

function refreshTendenciesHome() {
  const section = document.querySelector("#tendenciesContent .td-opponent-section");
  if (!section) return;
  const cards = section.querySelectorAll(".td-opponent-card");
  if (cards.length !== tendenciesOpponents.length) {
    renderTendenciesHome();
    return;
  }
  syncTendenciesActiveOpponentBadges(cards);
}

function renderTendenciesHome() {
  const container = document.getElementById("tendenciesContent");
  if (!container) return;

  try {
    const opponentList = tendenciesOpponents
      .map((opp, i) => {
        const safeName = escapeHtml(opp.name);
        const playLabel = `${opp.plays.length} play${opp.plays.length !== 1 ? "s" : ""}`;
        const gameCnt = typeof _tdGetGameGroups === "function"
          ? _tdGetGameGroups(opp.plays).filter((g) => g.label !== "No Game Label").length
          : 0;
        const lastGame = (() => {
          const labeled = opp.plays.filter((p) => p.game || p.week)
            .map((p) => [p.week, p.game].filter(Boolean).join(" – "))
            .filter(Boolean);
          return labeled.length > 0 ? labeled[labeled.length - 1] : "";
        })();
        const comp = _tdComputeCompleteness(opp);
        return `
    <div class="td-opponent-card" data-idx="${i}">
      <button type="button" class="td-opponent-card-main" data-action="selectTendenciesOpponent" data-idx="${i}" aria-label="Open scouting report for ${safeName}">
        <span class="td-opponent-card-info">
          <span class="td-opp-name-row">
            <span class="td-opponent-name">${safeName}</span>
            <span class="td-opp-badge td-opp-badge--active" hidden>✅ Active</span>
          </span>
          <span class="td-opp-meta">
            <span class="td-opponent-count">${playLabel}</span>
            ${gameCnt > 0 ? `<span class="td-opp-sep">·</span><span class="td-opp-games">${gameCnt} game${gameCnt !== 1 ? "s" : ""}</span>` : ""}
            ${lastGame ? `<span class="td-opp-sep">·</span><span class="td-opp-last-game">${escapeHtml(lastGame)}</span>` : ""}
          </span>
          ${opp.plays.length > 0 ? `
          <span class="td-opp-completeness" title="${comp.label} scout — ${comp.score}% complete">
            <span class="td-opp-completeness-bar">
              <span class="td-opp-completeness-fill td-comp-${comp.level}" style="width:${comp.pct}%"></span>
            </span>
            <span class="td-opp-completeness-label">${comp.score}% complete</span>
          </span>` : ""}
        </span>
        <span class="td-opponent-card-chevron" aria-hidden="true">›</span>
      </button>
      <div class="td-opponent-card-menu tool-menu-wrap" data-anchored data-menu-initial-focus>
        <button type="button" class="td-opponent-menu-btn" data-action="toggleParentOpen" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${safeName}">
          <span aria-hidden="true">⋯</span>
        </button>
        <div class="tool-menu" data-action="removeParentOpen" aria-label="Actions for ${safeName}">
          <button type="button" data-action="renameTendenciesOpponent" data-idx="${i}">✏️ Rename</button>
          <button type="button" data-action="exportSingleOpponentCSV" data-idx="${i}">📄 Export CSV</button>
          <button type="button" class="tool-menu-danger" data-action="deleteTendenciesOpponent" data-idx="${i}">🗑️ Delete</button>
        </div>
      </div>
    </div>
  `;
      })
      .join("");

    container.innerHTML = `
    <div class="td-home coach-grid-tendencies-workspace">
      <div class="td-home-header">
        <h2>🎯 Opponent Scout</h2>
        <p class="td-subtitle">Chart defensive plays while watching film. Build opponent scouting reports and export for analysis.</p>
      </div>
      <div class="td-opponent-section">
        <div class="td-section-header app-command-toolbar coach-grid-command-strip">
          <h3>📋 Opponents</h3>
          <button class="btn btn-primary" data-action="addTendenciesOpponent">＋ New Opponent</button>
        </div>
        ${tendenciesOpponents.length === 0
        ? '<div class="empty-state empty-state--bordered empty-state--spaced"><span class="empty-state__icon">🏈</span><p class="empty-state__text">No opponents yet. Add one to start charting!</p></div>'
        : `<div class="td-opponent-list">${opponentList}</div>`
      }
      </div>
      ${tendenciesOpponents.length > 0
        ? `<div class="td-export-section">
            <div class="td-section-header"><h3>📤 Export / Import</h3></div>
            <div class="td-export-buttons action-grid">
              <button class="btn btn-secondary" data-action="exportTendenciesCSV">📄 Export All (CSV)</button>
              <button class="btn btn-secondary" data-action="exportTendenciesJSON">💾 Export All (JSON)</button>
              <button class="btn btn-secondary" data-action="importTendenciesJSON">📥 Import JSON</button>
              <button class="btn btn-secondary" data-action="importTendenciesCSV">📥 Import CSV</button>
            </div>
          </div>`
        : `<div class="td-export-section">
            <div class="td-section-header"><h3>📥 Import</h3></div>
            <div class="td-export-buttons action-grid">
              <button class="btn btn-secondary" data-action="importTendenciesJSON">📥 Import JSON</button>
              <button class="btn btn-secondary" data-action="importTendenciesCSV">📥 Import CSV</button>
            </div>
          </div>`
      }
    </div>
  `;
    syncTendenciesActiveOpponentBadges(container.querySelectorAll(".td-opponent-card"));
  } catch (err) {
    console.error("renderTendenciesHome failed", err);
    renderTendenciesError(err, "initTendencies");
  }
}

// ── Scout Overview screen (roadmap fix #10) ─────────────────────────────────
// Shown by default when selecting an opponent with charted plays.
// Summarises run/pass split, top fronts, coverages, blitz rate, and
// formations so a coach sees intel before diving into the raw table.
let tdShowScoutOverview = true;

// Playbook plays that match the current opponent's top tendencies (#79-82)
let _tdScoutRecs = [];
let _tdScoutReviewKey = "";

// Ratings use the charted term, never an arbitrary substring of a label.
// Treat common numbered coverage abbreviations as the same look.
function scoutMatchesTerm(raw, term, category) {
  const normalize = (value) => {
    const key = String(value || "").toLowerCase().trim().replace(/\s+/g, " ");
    return category === "coverage" ? key.replace(/^(?:cover|cov|c)\s*(\d+)\b/, "cover $1") : key;
  };
  const target = normalize(term);
  if (!target) return false;
  return String(raw || "").split(/[,;|/]+/).some((value) => {
    const text = normalize(value);
    return (" " + text + " ").includes(" " + target + " ");
  });
}

function _computeScoutRecs(intel) {
  if (!Array.isArray(plays) || !intel.total) return [];
  const looks = [
    [intel.topFront[0], "front", ["practiceFront", "practiceDefense"]],
    [intel.topCoverage[0], "coverage", ["practiceCoverage"]],
    [intel.blitzRate >= 20 && intel.topBlitz[0], "blitz", ["practiceBlitz"]],
  ].filter(([look]) => look);
  const sample = scoutSampleLabel(intel);
  return plays.map((play, idx) => {
    const matches = looks.filter(([look, kind, fields]) =>
      fields.some((field) => scoutMatchesTerm(play[field], look.term, kind)));
    if (!matches.length) return null;
    const reasons = matches.map(([look, kind]) => look.term + (kind === "blitz" ? " blitz" : ""));
    const evidence = matches.map(([look, kind]) => `${kind} · ${look.term} · ${look.count}/${intel.total}`);
    return { play, idx, reasons, evidence, sample };
  }).filter(Boolean);
}

// A coach may explicitly inspect a different report in Playbook. Honor
// that handoff only while the same report and game week are still selected.
function _tdPlaybookRecommendations() {
  if (!_tdScoutReviewKey) return _tdScoutRecs;
  const report = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!report || scoutReviewKey(report) !== _tdScoutReviewKey) return [];
  _tdScoutRecs = _computeScoutRecs(queryTendencies(report, {}));
  return _tdScoutRecs;
}

function _tdActiveRecommendations() {
  return _computeScoutRecs(queryTendencies(getActiveOpponent(), {}));
}

function renderScoutOverview() {
  const container = document.getElementById("tendenciesContent");
  if (!container || tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  tdShowScoutOverview = true;

  const totalPlays = opp.plays.length;
  const isActive = isActiveGameWeekOpponent(tendenciesCurrentOpponent);

  // Compute full-data summary (no filters)
  const intel =
    typeof queryTendencies === "function"
      ? queryTendencies(opp, {})
      : { topFront: [], topCoverage: [], topBlitz: [], blitzRate: 0, total: 0 };

  const runPlays = opp.plays.filter((p) =>
    ["Run", "Draw", "QB Run", "Option"].includes(p.offensePlayType),
  ).length;
  const passPlays = opp.plays.filter((p) =>
    ["Pass", "Screen", "PA"].includes(p.offensePlayType),
  ).length;
  const runPct = totalPlays > 0 ? Math.round((runPlays / totalPlays) * 100) : 0;
  const passPct = totalPlays > 0 ? Math.round((passPlays / totalPlays) * 100) : 0;

  // Top formations
  const formCounts = {};
  opp.plays.forEach((p) => {
    if (p.offenseFormation) formCounts[p.offenseFormation] = (formCounts[p.offenseFormation] || 0) + 1;
  });
  const topFormations = Object.entries(formCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, count]) => ({ name, count, pct: Math.round((count / totalPlays) * 100) }));

  // Down distribution
  const _dnKey = { "1": "1st Down", "2": "2nd Down", "3": "3rd Down", "4": "4th Down" };
  const _dnCounts = {};
  opp.plays.forEach((p) => {
    const k = _dnKey[String(p.down || "").trim()];
    if (k) _dnCounts[k] = (_dnCounts[k] || 0) + 1;
  });
  const downItems = ["1st Down", "2nd Down", "3rd Down", "4th Down"]
    .filter((k) => _dnCounts[k])
    .map((name) => ({ name, count: _dnCounts[name], pct: Math.round((_dnCounts[name] / totalPlays) * 100) }));

  // Non-normal situations
  const _sitCounts = {};
  opp.plays.forEach((p) => {
    const s = (p.situation || "").trim();
    if (s && s !== "Normal") _sitCounts[s] = (_sitCounts[s] || 0) + 1;
  });
  const topSituations = Object.entries(_sitCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count, pct: Math.round((count / totalPlays) * 100) }));

  // Hash tendency
  const _hashKey = { L: "Left", M: "Middle", R: "Right" };
  const _hashCounts = {};
  opp.plays.forEach((p) => {
    const k = _hashKey[(p.hash || "").trim().toUpperCase()];
    if (k) _hashCounts[k] = (_hashCounts[k] || 0) + 1;
  });
  const _hashTotal = Object.values(_hashCounts).reduce((a, b) => a + b, 0);
  const hashItems = ["Left", "Middle", "Right"]
    .filter((k) => _hashCounts[k])
    .map((name) => ({ name, count: _hashCounts[name], pct: _hashTotal > 0 ? Math.round((_hashCounts[name] / _hashTotal) * 100) : 0 }));

  // Personnel distribution (#72)
  const personnelCounts = {};
  opp.plays.forEach((p) => {
    if (p.offensePersonnel) personnelCounts[p.offensePersonnel] = (personnelCounts[p.offensePersonnel] || 0) + 1;
  });
  const topPersonnel = Object.entries(personnelCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count, pct: Math.round((count / totalPlays) * 100) }));

  // Field position distribution (#76)
  const fieldPosCounts = {};
  opp.plays.forEach((p) => {
    if (p.fieldPosition) fieldPosCounts[p.fieldPosition] = (fieldPosCounts[p.fieldPosition] || 0) + 1;
  });
  const topFieldPos = Object.entries(fieldPosCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count, pct: Math.round((count / totalPlays) * 100) }));

  // Sample-size warning
  const SAMPLE_MIN = 20;
  const sampleWarning = totalPlays < SAMPLE_MIN && totalPlays > 0
    ? `<div class="td-overview-warning" role="alert">
        ⚠️ Small sample size (${totalPlays} play${totalPlays !== 1 ? "s" : ""}) — tendencies below may not be reliable. Chart at least ${SAMPLE_MIN} plays for confident analysis.
       </div>`
    : "";

  const noData = totalPlays === 0;

  // sampleSize enables confidence dots: ≥15 high, ≥5 moderate, <5 low
  function barHtml(items, label, sampleSize) {
    if (!items || items.length === 0) return `<p class="td-ov-empty">No ${label} data charted yet.</p>`;
    return items.map((item) => {
      let confClass = "", confTitle = "";
      if (sampleSize) {
        if (item.count >= 15) { confClass = "td-ov-conf--high"; confTitle = "High confidence"; }
        else if (item.count >= 5) { confClass = "td-ov-conf--med"; confTitle = "Moderate confidence"; }
        else { confClass = "td-ov-conf--low"; confTitle = "Low sample — chart more plays"; }
      }
      const confDot = confClass
        ? `<span class="td-ov-conf ${confClass}" title="${confTitle}" aria-label="${confTitle}">●</span>`
        : "";
      return `<div class="td-ov-row">
        <span class="td-ov-label">${escapeHtml(item.term || item.name)}</span>
        <div class="td-ov-bar-wrap"><div class="td-ov-bar" style="width:${item.pct}%"></div></div>
        <span class="td-ov-pct">${item.pct}%</span>
        <span class="td-ov-count">(${item.count})</span>
        ${confDot}
      </div>`;
    }).join("");
  }

  // Compute recommendations from playbook (#79-82)
  _tdScoutReviewKey = scoutReviewKey(opp);
  _tdScoutRecs = _computeScoutRecs(intel);
  const recsCardHtml = (() => {
    if (_tdScoutRecs.length === 0 || noData) return "";
    const termList = [intel.topFront[0]?.term, intel.topCoverage[0]?.term, intel.blitzRate >= 20 && intel.topBlitz[0]?.term]
      .filter(Boolean)
      .map((t) => `<strong>${escapeHtml(t)}</strong>`)
      .join(" / ");
    const recItems = _tdScoutRecs.slice(0, 6).map((r) =>
      `<div class="td-ov-rec">
        <span class="td-ov-rec-call">${getFullCall(r.play, {})}</span>
        <span class="td-ov-rec-tags">${r.evidence.map((t) => `<span class="td-ov-rec-tag">${escapeHtml(t)}</span>`).join("")}</span>
        <button class="btn btn-sm btn-primary" data-action="sendOneRecToGamePlan" data-arg="${r.idx}" title="Send to Game Plan">+ Plan</button>
      </div>`,
    ).join("");
    const moreHtml = _tdScoutRecs.length > 6
      ? `<p class="td-ov-recs-more">+${_tdScoutRecs.length - 6} more match in your playbook</p>`
      : "";
    return `
      <div class="td-ov-card td-ov-card--full td-ov-card--recs">
        <h3 class="td-ov-title">💡 What This Means For Us</h3>
        <p class="td-ov-recs-sub">${_tdScoutRecs.length} play${_tdScoutRecs.length !== 1 ? "s" : ""} matching ${termList}</p>
        <p class="td-ov-recs-sub">${escapeHtml(scoutSampleLabel(intel))}</p>
        <div class="td-ov-recs-list">${recItems}${moreHtml}</div>
        <div class="td-ov-recs-footer action-grid">
          <button class="btn btn-secondary" data-action="filterPlaybookForScout">🔍 All ${_tdScoutRecs.length} in Playbook</button>
          <button class="btn btn-primary" data-action="sendScoutRecsToGamePlan">📋 Send All to Game Plan</button>
        </div>
      </div>`;
  })();

  container.innerHTML = `
    <div class="td-detail coach-grid-tendencies-workspace">
      <div class="td-detail-header app-command-toolbar coach-grid-command-strip">
        <div class="td-detail-nav">
          <button class="btn btn-secondary" data-action="tendenciesGoHome">← Back</button>
          <button class="btn btn-secondary td-tablet-landscape-only" data-action="showTdFilmLog">📋 Film Log</button>
        </div>
        <h2 tabindex="-1">${escapeHtml(opp.name)}</h2>
        <div class="td-detail-actions td-detail-actions--desktop action-grid">
          <button class="btn btn-primary" data-action="startNewPlay">＋ Chart Play</button>
          <button class="btn btn-secondary" data-action="showTdFilmLog">📋 Film Log</button>
          <button class="btn btn-secondary" data-action="exportSingleOpponentCSV" data-idx="${tendenciesCurrentOpponent}">📄 CSV</button>
          <button class="btn btn-secondary" data-action="previewScoutReport">Preview</button>
          <button class="btn btn-secondary" data-action="printTendencies">🖨️ Print</button>
          <button class="btn ${isActive ? "btn-success" : "btn-secondary"}" data-action="setAsActiveOpponent" data-idx="${tendenciesCurrentOpponent}" aria-pressed="${isActive}"
            title="${isActive ? "Active opponent for this week" : "Set as this week's opponent"}">
            ${isActive ? "✅ Active" : "🏈 Set Active"}
          </button>
        </div>
        <div class="td-tablet-landscape-only td-tablet-header-actions">
          <button class="btn btn-primary td-new-play-btn" data-action="startNewPlay">＋ Chart Play</button>
          <div class="tool-menu-wrap td-tablet-more-wrap" data-anchored>
            <button type="button" class="btn btn-secondary td-tablet-more-trigger" data-action="toggleParentOpen"
              aria-haspopup="true" aria-expanded="false" aria-label="More opponent actions">⋯ More</button>
            <div class="tool-menu td-tablet-landscape-menu" data-action="removeParentOpen" aria-label="More opponent actions">
              <button type="button" data-action="exportSingleOpponentCSV" data-idx="${tendenciesCurrentOpponent}">📄 Export CSV</button>
              <button type="button" data-action="previewScoutReport">Preview report</button>
              <button type="button" data-action="printTendencies">🖨️ Print report</button>
              <button type="button" data-action="setAsActiveOpponent" data-idx="${tendenciesCurrentOpponent}">
                ${isActive ? "✅ Active opponent" : "🏈 Set active opponent"}
              </button>
            </div>
          </div>
        </div>
      </div>

      ${sampleWarning}

      ${noData
      ? `<div class="empty-state empty-state--bordered empty-state--spaced">
           <span class="empty-state__icon">📋</span>
           <p class="empty-state__text">No plays charted yet. Start by adding your first play.</p>
           <button class="btn btn-primary" data-action="startNewPlay">＋ Chart First Play</button>
         </div>`
      : `
      <div class="td-overview-grid">
        <div class="td-ov-card td-ov-card--split">
          <h3 class="td-ov-title">🏃 Run / Pass Split</h3>
          <div class="td-ov-split">
            <div class="td-ov-split-bar">
              <div class="td-ov-split-run" style="width:${runPct}%"></div>
              <div class="td-ov-split-pass" style="width:${passPct}%"></div>
            </div>
            <div class="td-ov-split-labels">
              <span class="td-ov-split-label td-ov-split-label--run">🏃 Run ${runPct}% (${runPlays})</span>
              <span class="td-ov-split-label td-ov-split-label--pass">🎯 Pass ${passPct}% (${passPlays})</span>
            </div>
          </div>
          <div class="td-ov-totals">
            <span>${totalPlays} plays charted</span>
            ${(() => {
        const groups = typeof _tdGetGameGroups === "function" ? _tdGetGameGroups(opp.plays) : [];
        const gc = groups.filter((g) => g.label !== "No Game Label").length;
        return gc > 0 ? `<span>📅 ${gc} game${gc !== 1 ? "s" : ""}</span>` : "";
      })()}
            ${intel.blitzSample ? `<span>⚡ Blitz ${intel.blitzRate}% · ${intel.blitzCount}/${intel.blitzSample} marked</span>` : "<span>Blitz uncharted</span>"}
          </div>
        </div>

        <div class="td-ov-card">
          <h3 class="td-ov-title">🛡️ Top Fronts</h3>
          ${barHtml(intel.topFront, "defensive front", totalPlays)}
        </div>

        <div class="td-ov-card">
          <h3 class="td-ov-title">🔭 Top Coverages</h3>
          ${barHtml(intel.topCoverage, "coverage", totalPlays)}
        </div>

        ${intel.topBlitz && intel.topBlitz.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">⚡ Blitz Types</h3>
          ${barHtml(intel.topBlitz.filter((b) => b.term !== "None"), "blitz", totalPlays)}
        </div>` : ""}

        ${topFormations.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">🏟️ Off. Formations Faced</h3>
          ${barHtml(topFormations, "formation", totalPlays)}
        </div>` : ""}

        ${downItems.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">📊 Down Distribution</h3>
          ${barHtml(downItems, "down", totalPlays)}
        </div>` : ""}

        ${topSituations.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">🎯 Situational</h3>
          ${barHtml(topSituations, "situation", totalPlays)}
        </div>` : ""}

        ${hashItems.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">📍 Hash Tendency</h3>
          ${barHtml(hashItems, "hash", _hashTotal)}
        </div>` : ""}

        ${topPersonnel.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">👥 Off. Personnel</h3>
          ${barHtml(topPersonnel, "personnel", totalPlays)}
        </div>` : ""}

        ${topFieldPos.length > 0 ? `
        <div class="td-ov-card">
          <h3 class="td-ov-title">📌 Field Position</h3>
          ${barHtml(topFieldPos, "field position", totalPlays)}
        </div>` : ""}

        ${recsCardHtml}
      </div>

      <div class="td-ov-actions action-grid">
        <button class="btn btn-primary full-width-primary" data-action="showTdFilmLog">
          📋 View Full Film Log (${totalPlays} plays)
        </button>
        <button class="btn btn-secondary" data-action="startNewPlay">＋ Chart Another Play</button>
        <button class="btn btn-secondary" data-action="openGamePlanFromScout">🎯 View in Game Plan</button>
        <button class="btn btn-secondary" data-action="createPracticeFromTendency">📋 Create Practice Period</button>
        <button class="btn btn-secondary" data-action="addScoutNoteToCallSheet">📝 Scout Note → Call Sheet</button>
      </div>
      `}
    </div>
  `;
}

function showTdFilmLog() {
  tdShowScoutOverview = false;
  renderOpponentDetail();
  _tdFocusControl(".td-detail-header h2");
}

// The desktop Undo/Redo buttons keep their established ids for the shared
// history manager. The tablet-only controls live inside a portaled anchored
// menu, so mirror that state by data attribute instead of introducing duplicate
// ids or depending on a menu rerender before it can be opened.
function syncTendenciesHistoryControls() {
  if (typeof historyManager === "undefined") return;
  historyManager.updateButtons("tendencies");
  const states = {
    undo: {
      enabled: historyManager.canUndo("tendencies"),
      title: historyManager.canUndo("tendencies") ? "Undo" : "Nothing to undo",
    },
    redo: {
      enabled: historyManager.canRedo("tendencies"),
      title: historyManager.canRedo("tendencies") ? "Redo" : "Nothing to redo",
    },
  };
  document.querySelectorAll("[data-tendencies-history]").forEach((button) => {
    const state = states[button.dataset.tendenciesHistory];
    if (!state) return;
    button.disabled = !state.enabled;
    button.title = state.title;
  });
}

function showTdOverview() {
  tdShowScoutOverview = true;
  renderScoutOverview();
  _tdFocusControl(".td-detail-header h2");
}

function openGamePlanFromScout() {
  // Show a scout brief toast so the coach sees key intel right when game plan opens
  try {
    const opp = tendenciesCurrentOpponent !== null ? tendenciesOpponents[tendenciesCurrentOpponent] : null;
    if (opp && opp.plays.length > 0 && typeof queryTendencies === "function") {
      const intel = queryTendencies(opp, {});
      const parts = [];
      if (intel.topFront && intel.topFront.length) parts.push(`${escapeHtml(intel.topFront[0].term)} ${intel.topFront[0].pct}%`);
      if (intel.topCoverage && intel.topCoverage.length) parts.push(`${escapeHtml(intel.topCoverage[0].term)} ${intel.topCoverage[0].pct}%`);
      if (intel.blitzSample) parts.push(`⚡ Blitz ${scoutBlitzLabel(intel)}`);
      if (parts.length) {
        showToast(`📋 ${escapeHtml(opp.name)}: ${parts.join(" • ")}`, {
          duration: 6000,
          type: "info",
          actionLabel: "← Scout",
          action: () => { if (typeof showTab === "function") showTab("tendencies"); },
        });
      }
    }
  } catch (_) { /* non-critical */ }
  if (typeof showTab === "function") showTab("gameplan");
}

function renderOpponentDetail() {
  const container = document.getElementById("tendenciesContent");
  if (!container || tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  tdShowScoutOverview = false;

  const totalPlays = opp.plays.length;
  const isActive = isActiveGameWeekOpponent(tendenciesCurrentOpponent);
  const filtered = getFilteredPlays();
  const activeFilters = activeFilterCount();
  const runPlays = opp.plays.filter(
    (p) =>
      p.offensePlayType &&
      ["Run", "Draw", "QB Run", "Option"].includes(p.offensePlayType),
  ).length;
  const passPlays = opp.plays.filter(
    (p) =>
      p.offensePlayType && ["Pass", "Screen", "PA"].includes(p.offensePlayType),
  ).length;
  const pressure = scoutBlitzStats(opp.plays);
  const canUndo = typeof historyManager !== "undefined" && historyManager.canUndo("tendencies");
  const canRedo = typeof historyManager !== "undefined" && historyManager.canRedo("tendencies");

  container.innerHTML = `
    <div class="td-detail coach-grid-tendencies-workspace">
      <div class="td-detail-header app-command-toolbar coach-grid-command-strip">
        <div class="td-detail-nav">
          <button class="btn btn-secondary" data-action="tendenciesGoHome">← Back</button>
          <button class="btn btn-secondary" data-action="showTdOverview">⬅ Overview</button>
        </div>
        <h2 tabindex="-1">📋 ${escapeHtml(opp.name)} — Film Log</h2>
        <div class="td-detail-actions td-detail-actions--desktop">
          <button class="btn" id="tendenciesUndoBtn" data-action="undoTendencies" disabled aria-label="Undo" title="Nothing to undo">↩️</button>
          <button class="btn" id="tendenciesRedoBtn" data-action="redoTendencies" disabled aria-label="Redo" title="Nothing to redo">↪️</button>
          <button class="btn btn-primary td-new-play-btn" data-action="startNewPlay">＋ New Play</button>
          <button class="btn btn-secondary" data-action="exportSingleOpponentCSV" data-idx="${tendenciesCurrentOpponent}">📄 CSV</button>
          <button class="btn btn-secondary" data-action="previewScoutReport">Preview</button>
          <button class="btn btn-secondary" data-action="printTendencies">🖨️ Print</button>
          <button class="btn btn-secondary" data-action="printScoutSummary" title="Print one-page scout report summary">📋 Summary</button>
          <button class="btn btn-secondary" data-action="archiveTendenciesReport" title="Archive this report snapshot by season/week">📦 Archive</button>
          <button class="btn btn-secondary" data-action="showTendenciesReportArchive" title="View and restore archived scout reports">📂 Reports</button>
          <button class="btn btn-secondary" data-action="toggleScoutPresentation" title="Present stats dashboard fullscreen">📊 Present</button>
          <button class="btn btn-secondary" data-action="sendScoutRecsToGamePlan" title="Send scout recommendations to Game Plan boxes">🏈 → GP</button>
          <button class="btn ${isActive ? "btn-success" : "btn-secondary"}" data-action="setAsActiveOpponent" data-idx="${tendenciesCurrentOpponent}" aria-pressed="${isActive}" title="${isActive ? "Active opponent for this week" : "Set as this week's opponent"}">${isActive ? "✅ Active Opponent" : "🏈 Set Active"}</button>
        </div>
        <div class="td-tablet-landscape-only td-tablet-header-actions">
          <button class="btn btn-primary td-new-play-btn" data-action="startNewPlay">＋ New Play</button>
          <div class="tool-menu-wrap td-tablet-more-wrap" data-anchored>
            <button type="button" class="btn btn-secondary td-tablet-more-trigger" data-action="toggleParentOpen"
              aria-haspopup="true" aria-expanded="false" aria-label="More film log actions">⋯ More</button>
            <div class="tool-menu td-tablet-landscape-menu" data-action="removeParentOpen" aria-label="More film log actions">
              <button type="button" data-tendencies-history="undo" data-action="undoTendencies" ${canUndo ? "" : "disabled"} title="${canUndo ? "Undo" : "Nothing to undo"}">↩️ Undo</button>
              <button type="button" data-tendencies-history="redo" data-action="redoTendencies" ${canRedo ? "" : "disabled"} title="${canRedo ? "Redo" : "Nothing to redo"}">↪️ Redo</button>
              <span class="tool-divider" aria-hidden="true"></span>
              <button type="button" data-action="exportSingleOpponentCSV" data-idx="${tendenciesCurrentOpponent}">📄 Export CSV</button>
              <button type="button" data-action="previewScoutReport">Preview report</button>
              <button type="button" data-action="printTendencies">🖨️ Print report</button>
              <button type="button" data-action="previewScoutReport" data-arg="summary">Preview summary</button>
              <button type="button" data-action="printScoutSummary">📋 Print summary</button>
              <button type="button" data-action="archiveTendenciesReport">📦 Archive report</button>
              <button type="button" data-action="showTendenciesReportArchive">📂 Report archive</button>
              <button type="button" data-action="toggleScoutPresentation">📊 Present</button>
              <button type="button" data-action="sendScoutRecsToGamePlan">🏈 Send to Game Plan</button>
              <button type="button" data-action="setAsActiveOpponent" data-idx="${tendenciesCurrentOpponent}">
                ${isActive ? "✅ Active opponent" : "🏈 Set active opponent"}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="td-stats-bar">
        <div class="td-stat"><span class="td-stat-value">${totalPlays}</span><span class="td-stat-label">Plays</span></div>
        <div class="td-stat td-stat-run"><span class="td-stat-value">${runPlays}</span><span class="td-stat-label">Run</span></div>
        <div class="td-stat td-stat-pass"><span class="td-stat-value">${passPlays}</span><span class="td-stat-label">Pass</span></div>
        <div class="td-stat td-stat-blitz"><span class="td-stat-value">${pressure.blitzSample ? pressure.blitzCount : "—"}</span><span class="td-stat-label">Blitz</span></div>
        ${(() => {
      const games = typeof _tdGetGameGroups === "function" ? _tdGetGameGroups(opp.plays) : [];
      const gameCount = games.filter((g) => g.label !== "No Game Label").length;
      return gameCount > 0
        ? `<div class="td-stat td-stat-games"><span class="td-stat-value">${gameCount}</span><span class="td-stat-label">Game${gameCount !== 1 ? "s" : ""}</span></div>`
        : "";
    })()}
        ${totalPlays > 0
      ? `
          <div class="td-stat td-stat-pct"><span class="td-stat-value">${Math.round((runPlays / totalPlays) * 100)}%</span><span class="td-stat-label">Run %</span></div>
          <div class="td-stat td-stat-pct"><span class="td-stat-value">${pressure.blitzSample ? pressure.blitzRate + "%" : "—"}</span><span class="td-stat-label">Blitz % · ${pressure.blitzSample} marked</span></div>
        `
      : ""
    }
      </div>

      <!-- Toolbar -->
      <div class="td-toolbar app-command-toolbar coach-grid-command-strip">
        <div class="td-toolbar-left toolbar-primary">
          <div class="td-search-box search-input-wrap">
            <span class="search-field-icon" aria-hidden="true">${communicationIcon("search")}</span>
            <input type="text" class="td-search-input" id="tdSearchInput" placeholder="Search plays…"
                   aria-label="Search plays" value="${escapeAttr(tdSearchText)}" data-oninput="setTdSearch" data-pass="value">
            <button class="search-clear-btn${tdSearchText ? "" : " hidden"}" data-action="clearTdSearch" aria-label="Clear play search">✕</button>
          </div>
          <button class="btn btn-sm ${tdShowFilters ? "btn-primary" : ""}" id="tdFiltersButton"
                  data-action="toggleTdFilters" aria-expanded="${tdShowFilters}" aria-controls="tdFilterPanel">
            🔽 Filters <span class="td-filter-badge" ${activeFilters ? "" : "hidden"}>${activeFilters}</span>
          </button>
          <div class="td-toolbar-desktop-utilities">
            <button class="btn btn-sm ${tdShowStats ? "btn-primary" : ""}" data-action="toggleTdStats" aria-pressed="${tdShowStats}">📊 Stats</button>
            <button class="btn btn-sm ${tdGroupByGame ? "btn-primary" : ""}" data-action="toggleGroupByGame" aria-pressed="${tdGroupByGame}" title="Group plays by game">📅 By Game</button>
            ${!tdBulkMode
        ? '<button class="btn btn-sm" data-action="enterBulkMode">☑️ Select</button>'
        : '<button class="btn btn-sm btn-primary" data-action="exitBulkMode">✕ Exit Select</button>'
      }
          </div>
          <div class="td-tablet-landscape-only tool-menu-wrap td-toolbar-more-wrap" data-anchored>
            <button type="button" class="btn btn-sm btn-secondary td-tablet-more-trigger" data-action="toggleParentOpen"
              aria-haspopup="true" aria-expanded="false" aria-label="More film log tools">⋯ More</button>
            <div class="tool-menu td-tablet-landscape-menu" data-action="removeParentOpen" aria-label="More film log tools">
              <button type="button" class="${tdShowStats ? "td-menu-active" : ""}" data-action="toggleTdStats" aria-pressed="${tdShowStats}">📊 Stats</button>
              <button type="button" class="${tdGroupByGame ? "td-menu-active" : ""}" data-action="toggleGroupByGame" aria-pressed="${tdGroupByGame}">📅 Group by game</button>
              ${!tdBulkMode
        ? '<button type="button" data-action="enterBulkMode">☑️ Select plays</button>'
        : '<button type="button" class="td-menu-active" data-action="exitBulkMode">✕ Exit select mode</button>'
      }
              <span class="tool-divider" aria-hidden="true"></span>
              <button type="button" data-action="toggleColumnPanel" aria-expanded="${tdShowColumns}" aria-controls="tdColumnPanel">👁️ Columns</button>
              <button type="button" class="${tendenciesRapidMode ? "td-menu-active" : ""}" data-action="toggleRapidMode">⚡ ${tendenciesRapidMode ? "Exit quick chart" : "Quick chart"}</button>
            </div>
          </div>
        </div>
        <div class="td-toolbar-right toolbar-overflow">
          <div class="td-toolbar-desktop-utilities">
            <button class="btn btn-sm" data-action="toggleColumnPanel" title="Column visibility" aria-expanded="${tdShowColumns}" aria-controls="tdColumnPanel">👁️ Columns</button>
            <button class="btn btn-sm ${tendenciesRapidMode ? "btn-primary" : ""}" data-action="toggleRapidMode" title="${tendenciesRapidMode ? 'Return to standard film log view' : 'Switch to all-fields rapid entry'}">⚡ ${tendenciesRapidMode ? "Exit Quick" : "Quick Chart"}</button>
          </div>
          <span class="td-play-count" role="status">${filtered.length === totalPlays ? `${totalPlays} plays` : `${filtered.length} of ${totalPlays}`}</span>
        </div>
      </div>

      <!-- Filter panel (collapsible) -->
      ${tdShowFilters ? renderFilterPanel(opp) : ""}

      <!-- Column visibility -->
      <div id="tdColumnPanel" class="td-column-panel" role="group" aria-label="Film Log columns" ${tdShowColumns ? "" : "hidden"}>${renderColumnToggle()}</div>

      <!-- Stats dashboard -->
      ${tdShowStats ? renderStatsDashboard(opp) : ""}

      <!-- Bulk action bar -->
      ${tdBulkMode
      ? `
        <div class="td-bulk-bar">
          <span class="td-bulk-count" role="status"></span>
          <button class="btn btn-sm" data-action="selectAllVisible">Select All Visible</button>
          <button class="btn btn-sm" data-action="deselectAllBulk">Deselect All</button>
          <button class="btn btn-sm" data-action="bulkEditField">✏️ Bulk Edit Field</button>
          <button class="btn btn-sm btn-danger" data-action="bulkDeletePlays">🗑️ Delete Selected</button>
        </div>
      `
      : ""
    }

      <!-- Play log -->
      <div class="td-play-log" id="tendenciesPlayLog">
        ${renderPlayLogTable(filtered)}
      </div>
    </div>
  `;

  syncTdBulkSelection();
  syncTendenciesHistoryControls();
}

function renderPlayLog() {
  const el = document.getElementById("tendenciesPlayLog");
  if (!el) return;
  const focused = document.activeElement;
  const sortKey = el.contains(focused) && focused.classList.contains("td-sort-button") ? focused.dataset.arg : null;
  const group = sortKey ? focused.closest("table").dataset.game : null;
  const filtered = getFilteredPlays();
  el.innerHTML = renderPlayLogTable(filtered);
  if (sortKey) {
    const nextButton = [...el.querySelectorAll(".td-sort-button")]
      .find((button) => button.dataset.arg === sortKey && button.closest("table").dataset.game === group);
    nextButton?.focus({ preventScroll: true });
  }

  // Long-press context menu on mobile
  el.querySelectorAll("tr[data-orig]").forEach((tr) => {
    const origIdx = parseInt(tr.dataset.orig, 10);
    if (!isNaN(origIdx)) {
      addLongPress(tr, (ev) => _showTdPlayContextMenu(ev, origIdx));
    }
  });

  // Update play count
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  const countEl = document.querySelector(".td-play-count");
  if (countEl && opp) {
    countEl.textContent =
      filtered.length === opp.plays.length
        ? `${opp.plays.length} plays`
        : `${filtered.length} of ${opp.plays.length}`;
  }

  const filterCount = activeFilterCount();
  const filterBadge = document.querySelector("#tdFiltersButton .td-filter-badge");
  if (filterBadge) {
    filterBadge.hidden = !filterCount;
    filterBadge.textContent = filterCount;
  }
  const clear = document.querySelector("#tdFilterPanel [data-action='clearTdFilters']");
  if (clear) clear.hidden = !filterCount;
  document.querySelectorAll("#tdFilterPanel .td-filter-chip").forEach((button) => {
    const active = Boolean(tdFilters[button.dataset.key]?.includes(button.dataset.val));
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  syncTdBulkSelection();
}

function syncTdBulkSelection() {
  if (!tdBulkMode) return;
  const tables = document.querySelectorAll("#tendenciesPlayLog table");
  let visibleSelected = 0;
  tables.forEach((table) => {
    const rows = table.querySelectorAll("tr[data-orig]");
    let selected = 0;
    rows.forEach((row) => {
      const checked = tdSelectedPlays.has(Number(row.dataset.orig));
      row.classList.toggle("td-row-bulk-selected", checked);
      row.querySelector('input[data-onchange="tdToggleBulkSelect"]').checked = checked;
      if (checked) selected++;
    });
    const checkbox = table.querySelector("thead input[type='checkbox']");
    checkbox.checked = selected === rows.length;
    checkbox.indeterminate = selected > 0 && selected < rows.length;
    visibleSelected += selected;
  });
  const bar = document.querySelector("#tendenciesContent .td-bulk-bar");
  if (!bar) return;
  const selected = tdSelectedPlays.size;
  const hidden = selected - visibleSelected;
  bar.querySelector(".td-bulk-count").textContent = `${selected} selected${hidden > 0 ? ` (${hidden} hidden)` : ""}`;
  bar.querySelectorAll("button").forEach((button) => {
    button.disabled = button.dataset.action === "selectAllVisible" ? tables.length === 0 : selected === 0;
  });
}

function renderPlayLogTable(filtered) {
  if (filtered.length === 0) {
    const opp = tendenciesOpponents[tendenciesCurrentOpponent];
    if (opp && opp.plays.length > 0) {
      return '<div class="empty-state empty-state--bordered empty-state--spaced"><span class="empty-state__icon">🔍</span><p class="empty-state__text">No plays match your filters. <button class="btn-link" data-action="clearTdFilters">Clear filters</button></p></div>';
    }
    return '<div class="empty-state empty-state--bordered empty-state--spaced"><span class="empty-state__icon">📹</span><p class="empty-state__text">No plays charted yet. Hit <strong>＋ New Play</strong> or press <strong>N</strong> to start!</p></div>';
  }

  const visibleCols = TD_COLUMNS.filter((c) =>
    (tdVisibleColumns || TD_DEFAULT_VISIBLE).includes(c.key) && (!tdBulkMode || c.key !== "_actions"),
  );

  const headerCells = visibleCols
    .map((c) => {
      if (!c.sortable) return `<th scope="col">${c.label}</th>`;
      const isActive = tdSortColumn === c.key;
      const arrow = tdSortDirection === "asc" ? "▲" : "▼";
      const sort = tdSortDirection === "asc" ? "ascending" : "descending";
      return `<th scope="col" class="td-sortable-th ${isActive ? "td-sorted" : ""}" ${isActive ? `aria-sort="${sort}"` : ""}>
        <button type="button" class="td-sort-button" data-action="sortTdColumn" data-arg="${c.key}">${c.label}${isActive ? ` <span aria-hidden="true">${arrow}</span>` : ""}</button>
      </th>`;
    })
    .join("");

  function selectionHeader(label) {
    return tdBulkMode ? `<th scope="col"><input type="checkbox" data-onchange="tdSelectAllToggle" data-pass="event"
      aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}"></th>` : "";
  }

  let displayIndex = 0;
  function buildRows(plays) {
    return plays.map((play, i) => {
      const isSelected = tdSelectedPlays.has(play._origIndex);
      const cells = visibleCols.map((c) => {
        const raw = renderCellValue(c, play, i);
        // Inject data-label on first <td> for mobile card view (#93)
        if (c.label && c.key !== "_num" && c.key !== "_actions") {
          return raw.replace(/^<td/, `<td data-label="${escapeHtml(c.label)}"`);
        }
        return raw;
      }).join("");
      return `<tr class="${isSelected ? "td-row-bulk-selected" : ""} ${displayIndex++ === tdSelectedRow ? "td-row-selected" : ""}"
                draggable="${!tdBulkMode}"
                data-orig="${play._origIndex}"
                data-drag="tdPlayRow">
              ${tdBulkMode ? `<td><input type="checkbox" ${isSelected ? "checked" : ""} data-onchange="tdToggleBulkSelect" data-arg="${play._origIndex}" aria-label="Select play ${play._origIndex + 1}"></td>` : ""}${cells}
            </tr>`;
    }).join("");
  }

  // Group by game (#87)
  if (tdGroupByGame && typeof _tdGameKey === "function") {
    const groups = new Map();
    filtered.forEach((play) => {
      const key = _tdGameKey(play);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(play);
    });

    const sections = [...groups.entries()].map(([label, groupPlays]) => `
      <div class="td-game-group">
        <div class="td-game-group-header">
          <span class="td-game-group-label">📅 ${escapeHtml(label)}</span>
          <span class="td-game-group-count">${groupPlays.length} play${groupPlays.length !== 1 ? "s" : ""}</span>
        </div>
        <div class="td-table-container">
          <table class="td-table" data-game="${escapeAttr(label)}">
            <thead><tr>${selectionHeader(`Select plays for ${label}`)}${headerCells}</tr></thead>
            <tbody>${buildRows(groupPlays)}</tbody>
          </table>
        </div>
      </div>`).join("");

    return `<div class="td-game-groups">${sections}</div>`;
  }

  const rows = buildRows(filtered);

  return `<div class="td-table-container">
    <table class="td-table">
      <thead><tr>${selectionHeader("Select all visible plays")}${headerCells}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderCellValue(col, play, idx) {
  switch (col.key) {
    case "_num":
      return `<td class="td-play-num">${play._origIndex + 1}</td>`;
    case "_downDist":
      return `<td>${escapeHtml(String(play.down || "—"))}${play.distance ? " &amp; " + escapeHtml(String(play.distance)) : ""}</td>`;
    case "_fieldPos":
      return `<td>${escapeHtml(`${play.fieldPosition ?? ""} ${play.yardLine ?? ""}`.trim())}</td>`;
    case "defFront":
      return `<td><span class="td-tag td-tag-front">${escapeHtml(play.defFront || "—")}</span></td>`;
    case "defCoverage":
      return `<td><span class="td-tag td-tag-cov">${escapeHtml(play.defCoverage || "—")}</span></td>`;
    case "scoreState":
      return `<td>${escapeHtml(play.scoreState || "—")}</td>`;
    case "defBlitz":
      return `<td>${play.defBlitz && play.defBlitz !== "None" ? '<span class="td-tag td-tag-blitz">🔴 ' + escapeHtml(play.defBlitz) + "</span>" : "—"}</td>`;
    case "defStunt":
      return `<td>${play.defStunt && play.defStunt !== "None" ? '<span class="td-tag td-tag-stunt">' + escapeHtml(play.defStunt) + "</span>" : "—"}</td>`;
    case "notes":
      return `<td class="td-notes-cell" title="${escapeHtml(play.notes || "")}">${play.notes ? "📝 " + (play.notes.length > 20 ? escapeHtml(play.notes.substring(0, 20)) + "…" : escapeHtml(play.notes)) : ""}</td>`;
    case "_actions":
      return `<td class="td-play-actions"><div class="td-play-action-group">
        ${tdBulkMode
          ? ""
          : `
          <button class="btn btn-sm td-play-action-btn" data-action="editTendenciesPlay" data-idx="${play._origIndex}" aria-label="Edit play ${play._origIndex + 1}" title="Edit">✏️</button>
          <button class="btn btn-sm td-play-action-btn" data-action="duplicateTendenciesPlay" data-idx="${play._origIndex}" aria-label="Duplicate play ${play._origIndex + 1}" title="Duplicate">⧉</button>
          <button class="btn btn-sm btn-danger td-play-action-btn" data-action="deleteTendenciesPlay" data-idx="${play._origIndex}" aria-label="Delete play ${play._origIndex + 1}" title="Delete">✕</button>
          <button class="btn btn-sm td-play-menu-btn" data-action="openTendenciesPlayMenu" data-arg="${play._origIndex}" aria-label="Actions for play ${play._origIndex + 1}" title="Actions">⋯</button>
        `
        }
      </div></td>`;
    default:
      return `<td>${escapeHtml(play[col.key] || "—")}</td>`;
  }
}

function renderFilterPanel(opp) {
  const sections = TD_FILTER_FIELDS.map((f) => {
    const presetOpts = TENDENCIES_OPTIONS[f.options] || [];
    const dataVals = new Set();
    opp.plays.forEach((p) => {
      const value = String(p[f.key] ?? "");
      if (value) dataVals.add(value);
    });
    const allVals = [...new Set([...presetOpts, ...dataVals])];
    if (allVals.length === 0) return "";

    const activeVals = tdFilters[f.key] || [];
    const chips = allVals
      .map((v) => {
        const count = opp.plays.filter((p) => String(p[f.key] ?? "") === v).length;
        if (count === 0) return "";
        const active = activeVals.includes(v);
        return `<button class="td-filter-chip ${active ? "active" : ""}" aria-pressed="${active}"
                data-action="toggleTdFilter" data-key="${f.key}" data-val="${escapeAttr(v)}">${escapeHtml(v)} <span class="td-chip-count">${count}</span></button>`;
      })
      .filter(Boolean)
      .join("");

    if (!chips) return "";
    return `<div class="td-filter-section">
      <div class="td-filter-label">${f.label}</div>
      <div class="td-filter-chips">${chips}</div>
    </div>`;
  })
    .filter(Boolean)
    .join("");

  return `<div class="td-filter-backdrop" data-action="toggleTdFilters" aria-hidden="true"></div>
  <div class="td-filter-panel" id="tdFilterPanel" role="group" aria-label="Play filters">
    <div class="td-filter-panel-header">
      <span>🔽 Filters</span>
      <div class="td-filter-panel-header-actions">
        <button class="btn btn-sm" data-action="clearTdFilters" ${activeFilterCount() ? "" : "hidden"}>Clear All</button>
        <button class="btn btn-sm td-filter-close" data-action="toggleTdFilters" aria-label="Close filters" title="Close">✕</button>
      </div>
    </div>
    ${sections}
  </div>`;
}

// Mobile row-action menu: opens the same context menu as long-press, anchored
// to the kebab button so touch users get the row actions without hover.
function openTendenciesPlayMenu(idx, el) {
  const origIdx = parseInt(idx, 10);
  if (isNaN(origIdx)) return;
  if (typeof _showTdPlayContextMenu !== "function") return;
  const rect = el?.getBoundingClientRect?.() || { left: 12, bottom: 12 };
  _showTdPlayContextMenu(
    {
      preventDefault() { },
      clientX: rect.left,
      clientY: rect.bottom + 4,
    },
    origIdx,
  );
}

function renderStatsDashboard(opp) {
  if (!opp || opp.plays.length === 0) {
    return '<section class="td-stats-dashboard" aria-label="Scout statistics"><p class="td-stats-empty">Chart some plays to see stats!</p></section>';
  }

  const plays = opp.plays;
  const total = plays.length;

  // Front distribution
  const frontDist = Object.create(null);
  plays.forEach((p) => {
    if (p.defFront) frontDist[p.defFront] = (frontDist[p.defFront] || 0) + 1;
  });

  // Coverage distribution
  const covDist = Object.create(null);
  plays.forEach((p) => {
    if (p.defCoverage)
      covDist[p.defCoverage] = (covDist[p.defCoverage] || 0) + 1;
  });

  // Blitz distribution
  const blitzDist = Object.create(null);
  plays.forEach((p) => {
    if (p.defBlitz && p.defBlitz !== "None")
      blitzDist[p.defBlitz] = (blitzDist[p.defBlitz] || 0) + 1;
  });

  // Down tendencies
  const downStats = Object.create(null);
  plays.forEach((p) => {
    if (!p.down) return;
    if (!downStats[p.down])
      downStats[p.down] = { total: 0, run: 0, pass: 0, snaps: [] };
    downStats[p.down].total++;
    if (["Run", "Draw", "QB Run", "Option"].includes(p.offensePlayType))
      downStats[p.down].run++;
    if (["Pass", "Screen", "PA"].includes(p.offensePlayType))
      downStats[p.down].pass++;
    downStats[p.down].snaps.push(p);
  });

  // Situation tendencies
  const sitStats = Object.create(null);
  plays.forEach((p) => {
    if (!p.situation) return;
    if (!sitStats[p.situation])
      sitStats[p.situation] = { total: 0, fronts: Object.create(null), coverages: Object.create(null) };
    sitStats[p.situation].total++;
    if (p.defFront)
      sitStats[p.situation].fronts[p.defFront] =
        (sitStats[p.situation].fronts[p.defFront] || 0) + 1;
    if (p.defCoverage)
      sitStats[p.situation].coverages[p.defCoverage] =
        (sitStats[p.situation].coverages[p.defCoverage] || 0) + 1;
  });

  // Formation tendencies
  const formStats = Object.create(null);
  plays.forEach((p) => {
    if (!p.offenseFormation) return;
    if (!formStats[p.offenseFormation])
      formStats[p.offenseFormation] = { total: 0, fronts: Object.create(null), coverages: Object.create(null) };
    formStats[p.offenseFormation].total++;
    if (p.defFront)
      formStats[p.offenseFormation].fronts[p.defFront] =
        (formStats[p.offenseFormation].fronts[p.defFront] || 0) + 1;
    if (p.defCoverage)
      formStats[p.offenseFormation].coverages[p.defCoverage] =
        (formStats[p.offenseFormation].coverages[p.defCoverage] || 0) + 1;
  });

  function distBar(dist, color) {
    const sorted = Object.entries(dist).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) return '<span class="td-stat-na">—</span>';
    return sorted
      .map(([k, v]) => {
        const pct = Math.round((v / total) * 100);
        return `<div class="td-dist-row">
        <span class="td-dist-label">${escapeHtml(k)}</span>
        <div class="td-dist-bar-bg"><div class="td-dist-bar-fill ${color}" style="--bar-width:${pct}%"></div></div>
        <span class="td-dist-val">${v} <small>(${pct}%)</small></span>
      </div>`;
      })
      .join("");
  }

  function topN(dist, n) {
    return (
      Object.entries(dist)
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([k, v]) => `${escapeHtml(k)} (${v})`)
        .join(", ") || "—"
    );
  }

  return `<section class="td-stats-dashboard" aria-label="Scout statistics">
    <div class="td-stats-grid">
      <div class="td-stats-card">
        <h4>🛡️ Def Front Distribution</h4>
        ${distBar(frontDist, "td-bar-front")}
      </div>
      <div class="td-stats-card">
        <h4>🔒 Coverage Distribution</h4>
        ${distBar(covDist, "td-bar-cov")}
      </div>
      <div class="td-stats-card">
        <h4>🔴 Blitz Distribution</h4>
        ${Object.keys(blitzDist).length > 0 ? distBar(blitzDist, "td-bar-blitz") : '<span class="td-stat-na">No blitzes charted</span>'}
      </div>
      <div class="td-stats-card">
        <h4>📊 By Down</h4>
        <table class="td-mini-table">
          <thead><tr><th>Down</th><th>Plays</th><th>Run%</th><th>Pass%</th><th>Blitz%</th></tr></thead>
          <tbody>
            ${Object.entries(downStats)
      .sort((a, b) => a[0] - b[0])
      .map(
        ([d, s]) => `
              <tr>
                <td><strong>${escapeHtml(d)}</strong></td>
                <td>${s.total}</td>
                <td>${s.total > 0 ? Math.round((s.run / s.total) * 100) : 0}%</td>
                <td>${s.total > 0 ? Math.round((s.pass / s.total) * 100) : 0}%</td>
                <td>${scoutBlitzLabel(scoutBlitzStats(s.snaps))}</td>
              </tr>
            `,
      )
      .join("")}
          </tbody>
        </table>
      </div>
      <div class="td-stats-card">
        <h4>🏟️ By Situation</h4>
        <table class="td-mini-table">
          <thead><tr><th>Situation</th><th>Plays</th><th>Top Front</th><th>Top Coverage</th></tr></thead>
          <tbody>
            ${Object.entries(sitStats)
      .sort((a, b) => b[1].total - a[1].total)
      .map(
        ([sit, s]) => `
              <tr>
                <td><strong>${escapeHtml(sit)}</strong></td>
                <td>${s.total}</td>
                <td>${topN(s.fronts, 1)}</td>
                <td>${topN(s.coverages, 1)}</td>
              </tr>
            `,
      )
      .join("")}
          </tbody>
        </table>
      </div>
      <div class="td-stats-card">
        <h4>🏈 By Off. Formation</h4>
        <table class="td-mini-table">
          <thead><tr><th>Formation</th><th>Plays</th><th>Top Front</th><th>Top Coverage</th></tr></thead>
          <tbody>
            ${Object.entries(formStats)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 10)
      .map(
        ([form, s]) => `
              <tr>
                <td><strong>${escapeHtml(form)}</strong></td>
                <td>${s.total}</td>
                <td>${topN(s.fronts, 1)}</td>
                <td>${topN(s.coverages, 1)}</td>
              </tr>
            `,
      )
      .join("")}
          </tbody>
        </table>
      </div>
    </div>
  </section>`;
}

function renderColumnToggle() {
  return `<div class="td-col-toggle-panel">
    <span class="td-col-toggle-title">Columns:</span>
    ${TD_COLUMNS.filter((c) => c.key !== "_num" && c.key !== "_actions")
      .map(
        (c) => `
      <label class="td-col-toggle-item">
        <input type="checkbox" ${tdVisibleColumns.includes(c.key) ? "checked" : ""}
               data-onchange="toggleTdColumn" data-arg="${c.key}">
        <span>${c.label}</span>
      </label>
    `,
      )
      .join("")}
  </div>`;
}

function renderRapidChart() {
  const container = document.getElementById("tendenciesContent");
  if (!container || !tendenciesCurrentPlay) return;
  const isEditing = tendenciesEditIndex >= 0;

  const fieldsHtml = TENDENCIES_STEPS.map((step) => {
    const fields = step.fields
      .map((field) => renderFieldHtml(field))
      .join("");
    return `<div class="td-rapid-section">
      <h3 class="td-rapid-section-title">${step.title}</h3>
      <div class="td-fields">${fields}</div>
    </div>`;
  }).join("");

  container.innerHTML = `
    <div class="td-rapid">
      <div class="td-wizard-top">
        <button class="btn btn-secondary" data-action="cancelWizard">✕ Cancel</button>
        <h3 class="td-chart-heading" tabindex="-1">⚡ ${isEditing ? "Edit" : "Rapid Chart"} — All Fields</h3>
        <div></div>
      </div>
      ${typeof renderChartingTemplateBar === "function" ? renderChartingTemplateBar() : ""}
      <div class="td-rapid-body">${fieldsHtml}</div>
      <div class="td-wizard-nav td-rapid-nav">
        <button class="btn btn-primary td-nav-btn td-save-btn" data-action="saveWizardPlay">💾 Save Play</button>
      </div>
    </div>
  `;

  _tdFocusChartHeading(container.querySelector(".td-chart-heading"));
  scheduleTendenciesAutosave();
}

function renderWizard() {
  _enableWizardKeys();
  const container = document.getElementById("tendenciesContent");
  if (!container || !tendenciesCurrentPlay) return;
  const step = TENDENCIES_STEPS[tendenciesWizardStep];
  const totalSteps = TENDENCIES_STEPS.length;
  const isFirst = tendenciesWizardStep === 0;
  const isLast = tendenciesWizardStep === totalSteps - 1;
  const isEditing = tendenciesEditIndex >= 0;

  const stepDots = TENDENCIES_STEPS.map(
    (s, i) => `
    <button type="button" class="td-step-dot ${i === tendenciesWizardStep ? "active" : ""} ${i < tendenciesWizardStep ? "completed" : ""}"
         data-action="goToWizardStep" data-idx="${i}"
         ${i === tendenciesWizardStep ? 'aria-current="step"' : ""}>
      <span class="td-step-icon" aria-hidden="true">${s.icon}</span>
      <span class="td-step-label">${s.title.replace(/^[^\s]+\s/, "")}</span>
    </button>
  `,
  ).join('<span class="td-step-connector" aria-hidden="true"></span>');

  const fieldsHtml = step.fields
    .map((field) => renderFieldHtml(field))
    .join("");

  container.innerHTML = `
    <div class="td-wizard">
      <div class="td-wizard-top">
        <button class="btn btn-secondary" data-action="cancelWizard">✕ Cancel</button>
        <h3>${isEditing ? "Edit" : "New"} Play — Step ${tendenciesWizardStep + 1} of ${totalSteps}</h3>
        <div class="td-wizard-skip">
          ${isLast ? "" : '<button type="button" class="btn btn-sm" data-action="skipStep">Skip →</button>'}
        </div>
      </div>
      <div class="td-step-indicator" role="group" aria-label="Wizard steps">${stepDots}</div>
      <div aria-live="polite" aria-atomic="true" class="sr-only" id="tdWizardLive">
        Step ${tendenciesWizardStep + 1} of ${totalSteps}: ${step.title}
      </div>
      <div class="td-wizard-body">
        <h2 class="td-step-title" tabindex="-1">${step.title}</h2>
        <div class="td-fields">${fieldsHtml}</div>
      </div>
      <div class="td-wizard-nav">
        ${!isFirst ? '<button class="btn btn-secondary td-nav-btn" data-action="wizardPrev">← Back</button>' : "<div></div>"}
        ${isLast
      ? '<button class="btn btn-primary td-nav-btn td-save-btn" data-action="saveWizardPlay">💾 Save Play</button>'
      : '<button class="btn btn-primary td-nav-btn" data-action="wizardNext">Next →</button>'
    }
      </div>
    </div>
  `;

  _tdFocusChartHeading(container.querySelector(".td-step-title"));
  scheduleTendenciesAutosave();
}

function _tdFocusChartHeading(heading) {
  focusLayerElement(heading);
  const top = heading?.closest(".td-rapid, .td-wizard")?.querySelector(".td-wizard-top");
  scrollElementWithinPanel(top, { block: "start", behavior: "instant" });
}

function focusChartingAction(action, index) {
  const container = document.getElementById("tendenciesContent");
  if (!container) return;
  const visible = (selector) => [...container.querySelectorAll(selector)].filter((button) => button.getClientRects().length > 0);
  if (index >= 0) {
    const remaining = visible(`[data-action="${action}"]`);
    const sameRow = remaining.find((button) => Number(button.dataset.idx) === index);
    if (focusLayerElement(sameRow || remaining.at(-1))) return;
  }
  focusLayerElement(visible('[data-action="startNewPlay"]')[0]);
}

function syncChartOptionField(key, focusSelector) {
  const selector = `#tendenciesContent [data-chart-key="${CSS.escape(key)}"]`;
  const group = document.querySelector(selector);
  const field = TENDENCIES_STEPS.flatMap(({ fields }) => fields).find((entry) => entry.key === key);
  if (!group || !field) return;
  group.outerHTML = renderFieldHtml(field);
  if (focusSelector) focusLayerElement(document.querySelector(selector)?.querySelector(focusSelector));
  if (key === "defFront" || key === "defCoverage") syncChartingTemplates();
}

function renderFieldHtml(field) {
  const currentValue = tendenciesCurrentPlay[field.key] || "";

  if (field.type === "textarea") {
    return `
      <div class="td-field-group">
        <label class="td-field-label" for="text_${field.key}">${field.label}</label>
        <textarea class="td-textarea" id="text_${field.key}" placeholder="${field.placeholder || ""}"
                  data-oninput="setWizardFieldDirect" data-key="${field.key}" data-pass="value">${escapeHtml(currentValue)}</textarea>
      </div>
    `;
  }

  if (field.type === "buttons") {
    const opts = TENDENCIES_OPTIONS[field.options] || [];
    const buttons = opts
      .map(
        (opt, btnIdx) => `
      <button type="button" class="td-option-btn ${currentValue === opt ? "selected" : ""}" aria-pressed="${currentValue === opt}"
              ${!tendenciesRapidMode && btnIdx < 9 ? 'data-key-hint="' + (btnIdx + 1) + '"' : ""}
              data-action="setWizardField" data-key="${field.key}" data-val="${escapeHtml(opt)}">
        ${escapeHtml(opt)}
      </button>
    `,
      )
      .join("");
    return `
      <div class="td-field-group" data-chart-key="${field.key}">
        <span class="td-field-label">${field.label}${currentValue ? ` <span class="td-current-val">= ${escapeHtml(currentValue)}</span>` : ""}</span>
        <div class="td-option-grid" role="group" aria-label="${escapeAttr(field.label)}">${buttons}</div>
        <div class="td-field-custom">
          <input type="text" class="td-custom-input" id="custom_${field.key}"
                 aria-label="Custom ${escapeAttr(field.label)}"
                 placeholder="Or type custom…" value="${currentValue && !opts.includes(currentValue) ? escapeAttr(currentValue) : ""}"
                 data-wizard-key="${field.key}">
          <button type="button" class="btn btn-sm" data-action="setWizardFieldFromInput" data-arg="${field.key}" aria-label="Set ${escapeAttr(field.label)}">Set</button>
          ${currentValue ? `<button type="button" class="btn btn-sm td-clear-btn" data-action="clearWizardField" data-arg="${field.key}" aria-label="Clear ${escapeAttr(field.label)}">✕</button>` : ""}
        </div>
      </div>
    `;
  }

  // text input
  return `
    <div class="td-field-group">
      <label class="td-field-label" for="text_${field.key}">${field.label}</label>
      <input type="text" class="td-text-input" id="text_${field.key}"
             placeholder="${field.placeholder || ""}" value="${escapeAttr(currentValue)}"
             data-oninput="setWizardFieldDirect" data-key="${field.key}" data-pass="value">
    </div>
  `;
}

// ── Scout Recommendations: global action functions (#79-82) ─────────────────

function filterPlaybookForScout() {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  _tdScoutReviewKey = scoutReviewKey(opp);
  _tdScoutRecs = _computeScoutRecs(queryTendencies(opp, {}));
  if (!_tdScoutRecs.length) return;
  showTab("playbook");
  if (currentActiveTab !== "playbook") return;
  clearAllFilters();
  const filter = document.getElementById("pbScoutFilter");
  if (filter) {
    filter.checked = true;
    filterPlays();
  }
}

function _tdScoutGamePlanReview() {
  const opponent = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opponent) return null;
  const board = _gpEnsureBoard();
  const key = _gpActiveOpponentKey();
  return {
    opponent,
    source: scoutReviewKey(opponent),
    playbook: JSON.stringify(plays),
    sample: scoutSampleLabel(queryTendencies(opponent, {})),
    key,
    destination: key === "__unassigned__" ? "the unassigned Game Plan" : `the Game Plan for ${key}`,
    board: JSON.stringify(board),
    items: _gpGetBoardBoxes(board).map(({ id, label }) => ({ value: id, label })),
  };
}

function _tdApplyScoutGamePlanReview(review, calls, boxId) {
  if (currentActiveTab !== "tendencies" ||
      tendenciesOpponents[tendenciesCurrentOpponent] !== review.opponent ||
      scoutReviewKey(review.opponent) !== review.source || JSON.stringify(plays) !== review.playbook ||
      review.key !== _gpActiveOpponentKey() || review.board !== JSON.stringify(_gpEnsureBoard()) ||
      !calls.every((play) => plays.includes(play))) {
    showToast("The Scout report, Playbook, or Game Plan changed. Review the current transfer and try again.", { type: "warning" });
    return 0;
  }

  const all = _gpLoadBoards();
  const board = JSON.parse(review.board);
  let added = 0;
  for (const play of calls) {
    const id = boxId || _gpAutoDestinationForPlay(play, board);
    const entries = board.assignments[id] ||= [];
    if (entries.some((entry) => gamePlanTransferCallsMatch(entry, play))) continue;
    entries.push({ ...play });
    const method = boxId ? "Selected bucket" : _gpRouteReason(board, id, play);
    _gpRecordPlacement(board, id, play, ["Transfer", "Scout", method, review.sample].join(" · "));
    added++;
  }
  if (!added) {
    showToast("These calls are already in the selected Game Plan boxes.", { type: "info" });
    return 0;
  }
  all[review.key] = board;
  if (!_gpSaveBoards(all)) {
    showToast("The Game Plan transfer could not be saved. Try again.", { type: "error" });
    return 0;
  }
  requestRenderGamePlan();
  const duplicates = calls.length - added;
  showToast(`Sent ${added} play${added === 1 ? "" : "s"} to ${review.destination}${duplicates ? ` (${duplicates} already there)` : ""}.`, {
    duration: 4000,
    type: "success",
    actionLabel: "→ Game Plan",
    action: () => showTab("gameplan"),
  });
  return added;
}

async function sendOneRecToGamePlan(arg) {
  const review = _tdScoutGamePlanReview();
  const rec = _tdScoutRecs.find(({ idx }) => idx === Number(arg));
  const current = review && _computeScoutRecs(queryTendencies(review.opponent, {}))
    .find(({ idx }) => idx === Number(arg));
  if (!review || !rec || review.source !== _tdScoutReviewKey || current?.play !== rec.play || JSON.stringify(current.evidence) !== JSON.stringify(rec.evidence)) {
    showToast("That recommendation is no longer available. Review the Scout overview.", { type: "warning" });
    return;
  }
  const id = await showListPicker(`${escapeHtml(review.sample)}<br>Choose a box in <strong>${escapeHtml(review.destination)}</strong>.`, review.items, {
    title: "Send to Game Plan", iconName: "clipboard-list",
  });
  if (id) _tdApplyScoutGamePlanReview(review, [rec.play], id);
}

async function sendScoutRecsToGamePlan() {
  const review = _tdScoutGamePlanReview();
  if (!review) return;
  const opp = review.opponent;
  const recommendations = _computeScoutRecs(queryTendencies(opp, {}));
  if (!recommendations.length) {
    showToast("No recommendations match this opponent’s charted tendencies.", { type: "info" });
    return;
  }
  const choice = await showChoice(
    `<p>${escapeHtml(review.sample)}</p><p>Send <strong>${recommendations.length}</strong> recommended play${recommendations.length === 1 ? "" : "s"} to <strong>${escapeHtml(review.destination)}</strong>?</p>`,
    { title: "Send Scout Recs to Game Plan", iconName: "clipboard-list", option1: "Auto-route by rules and type", option2: "Pick a box" },
  );
  if (!choice) return;
  let id = null;
  if (choice === "option2") {
    id = await showListPicker("Choose a game plan box:", review.items, { title: "Send to Box", iconName: "clipboard-list" });
    if (!id) return;
  }

  if (_tdApplyScoutGamePlanReview(review, recommendations.map(({ play }) => play), id)) showTab("gameplan");
}

// ── #84: Create Practice Period from Tendency ─────────────────────────────
async function createPracticeFromTendency() {
  const opp = tendenciesCurrentOpponent !== null ? tendenciesOpponents[tendenciesCurrentOpponent] : null;
  if (!opp) { showToast("No opponent selected", { type: "warning" }); return; }
  if (_storageArtifactHeldForReview("script", true)) return;
  const revision = scriptEditorRevision;
  const scoutKey = scoutReviewKey(opp);
  const scope = blockedArtifactReviewAuthGeneration;
  const intel = typeof queryTendencies === "function" ? queryTendencies(opp, {}) : {};
  const topFront = intel.topFront?.[0]?.term || "";
  const topCov = intel.topCoverage?.[0]?.term || "";
  const defaultName = `vs ${opp.name}${topFront ? " — " + topFront : ""}${topCov ? " / " + topCov : ""}`;
  const name = await showPrompt("Period name:", defaultName, {
    title: "Create Practice Period",
    icon: "📋",
    placeholder: "e.g., vs North — 4-2-5 Cover 3",
  });
  if (!name || !name.trim()) return;
  const minutesStr = await showPrompt("Minutes:", "10", { title: "Period Length", icon: "⏱️", placeholder: "10" });
  if (minutesStr === null || _storageArtifactHeldForReview("script", true)) return;
  const minutes = Number(minutesStr);
  if (!Number.isSafeInteger(minutes) || minutes <= 0) {
    showToast("Enter a positive number of minutes.", { type: "warning" });
    return;
  }
  if (scope !== blockedArtifactReviewAuthGeneration || revision !== scriptEditorRevision || scoutKey !== scoutReviewKey(opp) ||
      tendenciesOpponents[tendenciesCurrentOpponent] !== opp || currentActiveTab !== "tendencies") {
    showToast("The Scout report or Script changed. Review it before creating a period.", { type: "warning" });
    return;
  }
  saveScriptState();
  script.push({
    isSeparator: true,
    label: name.trim(),
    minutes,
    color: (typeof getActiveColorPreset === "function" && getActiveColorPreset()?.primary) || "#3b82f6",
    id: Date.now() + Math.random(),
  });
  requestRenderScript();
  showToast(`Period "${name.trim()}" added to Script`, {
    duration: 3500, type: "success",
    actionLabel: "→ Script", action: () => typeof showTab === "function" && showTab("script"),
  });
}

// ── #85: Add Scout Note to Call Sheet ────────────────────────────────────
async function addScoutNoteToCallSheet() {
  const opp = tendenciesCurrentOpponent !== null ? tendenciesOpponents[tendenciesCurrentOpponent] : null;
  if (!opp || !opp.plays.length) { showToast("No scout data to add", { type: "warning" }); return; }
  const destination = _csPrepareTransfer();
  if (!destination) return;
  const filmState = scoutReviewKey(opp);
  const notesState = JSON.stringify(csNotes);
  const intel = typeof queryTendencies === "function" ? queryTendencies(opp, {}) : {};
  const noteLines = [`Scout: ${opp.name} (${opp.plays.length} plays)`];
  if (intel.topFront?.[0]) noteLines.push(`Front: ${intel.topFront[0].term} ${intel.topFront[0].pct}%`);
  if (intel.topCoverage?.[0]) noteLines.push(`Cov: ${intel.topCoverage[0].term} ${intel.topCoverage[0].pct}%`);
  if (intel.blitzSample) noteLines.push(`Blitz: ${scoutBlitzLabel(intel)}`);
  noteLines.push(scoutSampleLabel(intel));
  const noteText = noteLines.join(" | ");
  const items = getCallSheetTransferCategories()
    .filter((cat) => !cat.manual)
    .map((cat) => ({
      label: typeof getCategoryDisplayName === "function" ? getCategoryDisplayName(cat) : cat.name,
      value: cat.id,
    }));
  if (!items.length) {
    showToast("There are no visible Call Sheet categories for this note.", { type: "warning" });
    return;
  }
  const catId = await showListPicker("Add scout note to which category?", items, {
    title: "Scout → Call Sheet Note", icon: "📝",
  });
  if (!catId) return;
  if (!_csTransferIsCurrent(destination) || JSON.stringify(csNotes) !== notesState ||
      tendenciesOpponents[tendenciesCurrentOpponent] !== opp || scoutReviewKey(opp) !== filmState) {
    showToast("The Scout report or Call Sheet changed. Review it before adding the note.", { type: "warning" });
    return;
  }
  const existing = csNotes[catId] || "";
  if (existing.split("\n").includes(noteText)) {
    showToast("This Scout note is already in the selected category.", { type: "info" });
    return;
  }
  csNotes[catId] = existing ? `${existing}\n${noteText}` : noteText;
  const saved = _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
  scheduleRenderCallSheet();
  if (!saved) return;
  showToast("Scout note added to call sheet", {
    type: "success", duration: 3000,
    actionLabel: "→ Call Sheet",
    action: () => {
      showTab("callsheet");
      if (currentActiveTab !== "callsheet") return;
      const page = ["front", "back", "personnel"].find((face) =>
        getCallSheetCategoriesForPage(face).some((category) => category.id === catId),
      );
      if (!page) return;
      if (callSheetSettings.currentPage !== page) switchCallSheetPage(page);
      const category = document.querySelector(`#callsheet [data-category="${CSS.escape(catId)}"]`);
      scrollElementWithinPanel(category, { block: "start", behavior: "auto" });
    },
  });
}
