// gameplan-health.js — Game plan health, touch tracker, spotlight, coverage matrix, tendency mirror
// Extracted from gameplan-smart.js

function _gpComputePlanHealth(board, draftedPlays) {
  const drafted = Array.isArray(draftedPlays)
    ? draftedPlays
    : _gpDraftAnswers(_gpAllDraftedPlays(board));
  if (drafted.length === 0) {
    return { score: 0, label: _gpAllDraftedPlays(board).length ? "No linked calls" : "No plan yet", parts: [] };
  }
  const parts = [];

  // 1. Target completion (40%)
  const targets = board.targets || {};
  const targetIds = Object.keys(targets).filter((k) => Number(targets[k]) > 0);
  let targetScore = 100;
  if (targetIds.length > 0) {
    let met = 0;
    targetIds.forEach((k) => {
      const t = Number(targets[k]) || 0;
      const c = (board.assignments[k] || []).length;
      if (c >= t) met += 1;
    });
    targetScore = Math.round((met / targetIds.length) * 100);
  }
  parts.push({
    key: "targets", label: "Targets met", score: targetScore, weight: 0.4,
    detail: targetIds.length === 0 ? "No targets set" : `${targetIds.filter((k) => (board.assignments[k] || []).length >= (Number(targets[k]) || 0)).length} / ${targetIds.length}`
  });

  // 2. Scenario coverage (30%)
  let covered = 0;
  GP_COVERAGE_SCENARIOS.forEach((s) => {
    const count = drafted.filter(s.match).length;
    if (count >= 3) covered += 1;
    else if (count >= 1) covered += 0.5;
  });
  const scenarioScore = Math.round((covered / GP_COVERAGE_SCENARIOS.length) * 100);
  parts.push({
    key: "scenarios", label: "Scenario coverage", score: scenarioScore, weight: 0.3,
    detail: `${covered} / ${GP_COVERAGE_SCENARIOS.length} points · 1–2 calls earn half credit`
  });

  // 3. Type balance (20%)
  const typeCounts = {};
  drafted.forEach((p) => {
    const t = canonicalPlayType(p.type) || "Other";
    typeCounts[t] = (typeCounts[t] || 0) + 1;
  });
  const typesPresent = Object.keys(typeCounts).length;
  const balanceScore = Math.min(100, typesPresent * 20); // 5+ types = 100
  parts.push({
    key: "balance", label: "Type variety", score: balanceScore, weight: 0.2,
    detail: `${typesPresent} types in mix`
  });

  // 4. Holding cleared (10%)
  const holdingCount = (board.assignments[GP_HOLDING_ID] || []).length;
  const holdingScore = holdingCount === 0 ? 100 : Math.max(0, 100 - holdingCount * 10);
  parts.push({
    key: "holding", label: "Holding cleared", score: holdingScore, weight: 0.1,
    detail: holdingCount === 0 ? "Empty" : `${holdingCount} unrouted`
  });

  const score = Math.round(parts.reduce((sum, p) => sum + (p.score * p.weight), 0));
  let label = "Excellent";
  if (score < 40) label = "Needs work";
  else if (score < 65) label = "In progress";
  else if (score < 85) label = "Solid";
  return { score, label, parts };
}

function _gpRenderHealthGauge(board, draftedPlays) {
  const h = _gpComputePlanHealth(board, draftedPlays);
  const status = h.score >= 85 ? "ok" : h.score >= 65 ? "good" : h.score >= 40 ? "warn" : "low";
  // SVG circular progress
  const r = 22;
  const c = 2 * Math.PI * r;
  const offset = c - (h.score / 100) * c;
  return `
    <button class="gp-health" data-action="openGamePlanHealthDetail"
      aria-label="Plan Health ${h.score} of 100, ${h.label}. Review teaching and practice reps"
      title="Plan Health: ${h.score}/100 — review teaching, practice reps and score">
      <svg class="gp-health-svg" viewBox="0 0 50 50" aria-hidden="true">
        <circle class="gp-health-track" cx="25" cy="25" r="${r}" />
        <circle class="gp-health-fill gp-health-${status}" cx="25" cy="25" r="${r}"
          stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" />
      </svg>
      <div class="gp-health-text">
        <div class="gp-health-score">${h.score}</div>
        <div class="gp-health-label">${escapeHtml(h.label)}</div>
      </div>
    </button>`;
}

// Compare only real board assignments. Holding, week tags, recommendations
// and preferred situations are not drafted calls. Count a Script row once
// even when its call appears in more than one bucket.
function _gpPracticeKey(source, variant, personnel, shift) {
  return JSON.stringify([workflowLocationKey(source), variant, getPersonnelVariantComparisonKey(personnel), preShiftPrefix(shift)]);
}

function _gpScriptPracticeKey(row) {
  const call = resolveScriptPracticeCall(row);
  return call ? _gpPracticeKey(call.source, call.variant, call.play.personnel, row.scriptPreShift) : "";
}

function _gpPlannedReps() {
  const counts = new Map();
  for (const row of script) {
    const key = _gpScriptPracticeKey(row);
    if (key) counts.set(key, (counts.get(key) || 0) + getScriptRepCount(row));
  }
  return counts;
}

function _gpPracticeCoverage(board, { boxId, includeHolding = false, jv = false, sorted = false } = {}) {
  let repeated = 0;
  const groups = new Map();
  const unmatched = [];
  const canPlan = canAccessTab("script") && Array.isArray(script);
  const planned = canPlan ? _gpPlannedReps() : new Map();
  for (const box of _gpGetBoardBoxes(board, { includeHolding, includeHidden: true })) {
    if (boxId && box.id !== boxId) continue;
    const label = box.label + (board.hiddenBoxes?.includes(box.id) ? " (hidden)" : "");
    const copies = sorted ? _gpBoxTransferPlays(board, box.id) : board.assignments[box.id] || [];
    for (const copy of copies) {
      if (!copy || copy._blank || copy._divider || (jv && !_gpHasFlag(copy, "jv"))) continue;
      const source = resolveWorkflowPlay(copy);
      const variant = _gpAssignmentVariantId(copy);
      if (!source || (variant !== "base" && !getPlayPersonnelVariant(source, variant))) {
        unmatched.push({ play: copy, boxes: new Set([label]) });
        continue;
      }
      // Free-text board labels stay local. Compare approved personnel versions
      // against what a transfer would actually put into the Script.
      const transfer = _gpExternalPlayCopy({ ...source, personnelVariantId: variant, _gpFlags: copy._gpFlags });
      if (copy.cellPreShift) transfer.cellPreShift = copy.cellPreShift;
      const play = _gpBoxDisplayPlay(transfer, source);
      const key = _gpPracticeKey(source, variant, play.personnel, copy.cellPreShift);
      if (groups.has(key)) repeated++;
      else groups.set(key, { play, source, transfer, boxes: new Set(), origins: [], variant, planned: planned.get(key) || 0 });
      const group = groups.get(key);
      group.boxes.add(label);
      if (!group.origins.includes(box)) group.origins.push(box);
    }
  }
  return { groups, unmatched, canPlan, repeated };
}

function _gpTeachingReview(board, review = { record: readTeachingRecord() }) {
  if (!canAccessTab("gameplan")) return "";
  const { groups, unmatched, canPlan } = _gpPracticeCoverage(board);
  if (!groups.size && !unmatched.length) {
    return '<p class="gp-health-explainer">Draft a call outside Holding to review teaching and practice reps.</p>';
  }
  const hasPractice = canPlan && script.some((row) => row && !row.isSeparator && !row._blank && !row._divider);
  const notes = [];
  const checklist = review.record?.checklist;
  if (!checklist) notes.push("Installation checklist unavailable or not started.");
  if (hasPractice) {
    const name = document.getElementById("scriptName")?.value.trim();
    notes.push(name ? `Planned reps from the open Script “${name}”.` : "Planned reps from the open Script.");
  } else {
    notes.push(canPlan ? "Open a practice with calls to compare planned reps." : "Practice unavailable.");
  }
  let records = null;
  if (isPlayReadinessCoachRole()) {
    try {
      records = storageManager.get(STORAGE_KEYS.PLAY_READINESS, { records: {} }, { throwOnError: true })?.records;
    } catch {
      // Keep the checklist and planned counts available on a grading read error.
    }
    notes.push(records ? "Logged reps cover all practices and personnel versions of each play." : "Rep history unavailable.");
  }

  const gaps = [];
  const covered = [];
  const unknown = [];
  const noLogs = new Map();
  function renderRow({ play, boxes }, status, reps = []) {
    return `<li><strong>${escapeHtml(play.personnel || "")} ${_gpFullCall(play) || "Unnamed call"}</strong>
      <span>${escapeHtml([...boxes].join(" · "))}</span>
      <span class="gp-teaching-status">${escapeHtml(status)}</span>
      ${reps.length ? `<span>${escapeHtml(reps.join(" · "))}</span>` : ""}</li>`;
  }
  for (const group of groups.values()) {
    const { play, source, planned } = group;
    const rating = reviewTeachingCall(review, play);
    group.rating = rating;
    const missing = rating?.details.filter((item) => !item.installed) || [];
    const reps = [];
    if (hasPractice) reps.push(`${planned} planned rep${planned === 1 ? "" : "s"}`);
    if (records) {
      const logged = getReadOnlyLoggedRepCount(source, records);
      if (!logged) noLogs.set(source, `<li>${getFullCall(source) || "Unnamed call"}</li>`);
      reps.push(logged ? `${logged} logged rep${logged === 1 ? "" : "s"}` : "No reps logged");
    }
    if (!rating?.maxStars) {
      unknown.push(renderRow(group, "Teaching status unknown", reps));
    } else if (missing.length) {
      gaps.push(renderRow(group, missing.map((item) => `${item.category} · ${item.value}`).join(" / "), reps));
    } else {
      covered.push(renderRow(group, "All listed components taught", reps));
    }
  }
  const section = (label, rows) => rows.length ? `
    <details><summary tabindex="0">${label} (${rows.length})</summary>
    <ul>${rows.join("")}</ul></details>` : "";
  return `<section>
    <h4>Needs teaching${gaps.length || covered.length ? ` · ${gaps.length} of ${gaps.length + covered.length} checked` : ""}</h4>
    <p>Each drafted call counts once per personnel version. Holding is excluded. ${escapeHtml(notes.join(" "))}</p>
    ${canPlan && groups.size ? _gpPracticePanel(groups) : ""}
    ${section("No logged reps across any personnel version", [...noLogs.values()])}
    ${section("Missing components", gaps)}
    ${section("Checklist complete", covered)}
    ${section("Unchecked", unknown)}
    ${section("Unmatched copies", unmatched.map((row) => renderRow(row, "No unique current Playbook match")))}
  </section>`;
}

function _gpPracticePanel(groups) {
  const lines = [...groups.values()].map(({ play, boxes, planned, rating }) => {
    let status = "Teaching unknown";
    if (rating?.maxStars) {
      if (rating.stars === rating.maxStars) status = planned ? "Installed" : "Installed · unscheduled";
      else if (planned) status = "Scheduled · needs teaching";
      else status = rating.stars ? "Partly taught · unscheduled" : "Untouched";
    }
    return `<div class="gp-practice-row" data-teaching="${status}" data-planned="${planned}">
      <strong>${escapeHtml(play.personnel || "")} ${_gpFullCall(play) || "Unnamed call"}</strong>
      <small>${escapeHtml([...boxes].join(" · "))}</small>
      <span>${status} · <b></b></span></div>`;
  });
  const scheduled = [...groups.values()].filter((group) => group.planned).length;
  return `<details class="gp-practice"><summary tabindex="0">Practice coverage (${scheduled}/${groups.size} scheduled)</summary>
    <p>Compare planned reps in the open Script. Untouched means no components marked taught and no planned reps.</p>
    <div class="gp-practice-controls">
      <label>Rep target for this review <input type="number" min="1" step="1" value="3" data-oninput="updatePracticeCoverage" data-pass="event"></label>
      <label>Show <select data-onchange="updatePracticeCoverage" data-pass="event">
        <option value="all">All calls</option><option value="zero">Unscheduled</option>
        <option value="under">Under target</option><option value="over">Over target</option>
        <option value="met">At target</option>
        <option>Installed · unscheduled</option><option>Scheduled · needs teaching</option>
        <option>Partly taught · unscheduled</option><option>Untouched</option><option>Teaching unknown</option>
      </select></label>
    </div><p role="note" aria-live="polite"></p>${lines.join("")}
    <p>Use To Period on a bucket to schedule selected calls.</p></details>`;
}

function updatePracticeCoverage(event) {
  const panel = event.target.closest(".gp-practice");
  if (!panel) return;
  const target = panel.querySelector("input").valueAsNumber;
  const valid = Number.isInteger(target) && target > 0;
  const filter = panel.querySelector("select").value;
  let visible = 0;
  for (const row of panel.querySelectorAll("[data-planned]")) {
    const count = Number(row.dataset.planned);
    const level = count < target ? "under" : count > target ? "over" : "met";
    const label = level === "met" ? "at target" : level + " target";
    row.querySelector("b").textContent = count + " planned" + (valid ? " · " + label : "");
    if (filter === "all") row.hidden = false;
    else if (filter === "zero") row.hidden = count > 0;
    else if (["under", "over", "met"].includes(filter)) row.hidden = valid && filter !== level;
    else row.hidden = row.dataset.teaching !== filter;
    if (!row.hidden) visible++;
  }
  panel.querySelector('[role="note"]').textContent = valid
    ? visible + (visible === 1 ? " call shown" : " calls shown")
    : "Enter a whole number of reps above zero.";
}

function _gpAnswerReview(answers, copies) {
  const missing = GP_COVERAGE_SCENARIOS.filter((s) => !answers.some(s.match));
  const unlinked = copies.filter((copy) => !_gpDraftSource(copy)).length;
  const breakdown = [["Formation", "formation"], ["Personnel", "personnel"], ["Concept", "basePlay"]]
    .map(([label, field]) => {
      const counts = new Map();
      for (const play of answers) {
        const value = playConceptLabel(play[field]);
        if (!value) continue;
        const key = playConceptKey(value);
        if (!counts.has(key)) counts.set(key, { value, count: 0 });
        counts.get(key).count++;
      }
      const peak = Math.max(0, ...[...counts.values()].map((entry) => entry.count));
      if (!peak) return "";
      const leaders = [...counts.values()].filter((entry) => entry.count === peak);
      const name = leaders.length > 1 ? leaders.length + " tied" : leaders[0].value;
      return `<li><span>${label}</span><strong>${escapeHtml(name)}</strong><b>${peak}/${answers.length}${leaders.length > 1 ? " each" : ""}</b></li>`;
    }).join("");
  return `<section class="gp-answer-review">
    <h4>Situational answers</h4>
    <p>${answers.length} distinct Playbook calls outside Holding. Each source counts once across buckets and personnel versions.
      ${unlinked ? unlinked + " placements excluded because the source or personnel version could not be verified." : ""}</p>
    <strong>${missing.length ? "No declared answer" : "All scenarios covered"}</strong>
    <div>${missing.map((scenario) => `<span>${escapeHtml(scenario.label)}</span>`).join("")}</div>
    ${breakdown ? `<h4>Most common in the Play Editor</h4><ul>${breakdown}</ul>` : ""}
  </section>`;
}

function openGamePlanHealthDetail() {
  const board = _gpLoadBoards()[_gpActiveOpponentKey()] || _gpCreateEmptyBoard();
  const copies = _gpAllDraftedPlays(board);
  const answers = _gpDraftAnswers(copies);
  const h = _gpComputePlanHealth(board, answers);
  const rows = h.parts.map((p) => {
    const status = p.score >= 85 ? "ok" : p.score >= 65 ? "good" : p.score >= 40 ? "warn" : "low";
    return `
      <div class="gp-health-row">
        <div class="gp-health-row-label">
          <strong>${escapeHtml(p.label)}</strong>
          <span class="gp-health-row-detail">${escapeHtml(p.detail)}</span>
        </div>
        <div class="gp-health-row-bar">
          <div class="gp-health-row-fill gp-health-${status}" style="width:${p.score}%"></div>
        </div>
        <div class="gp-health-row-score">${p.score}</div>
      </div>`;
  }).join("");
  const html = `
    <div class="gp-health-detail">
      <div class="gp-health-detail-summary gp-health-${h.score >= 85 ? "ok" : h.score >= 65 ? "good" : h.score >= 40 ? "warn" : "low"}">
        <div class="gp-health-detail-score">${h.score}</div>
        <div class="gp-health-detail-label">${escapeHtml(h.label)}</div>
      </div>
      ${_gpAnswerReview(answers, copies)}
      <div class="gp-teaching teaching-review-gameplan"></div>
      <div class="gp-health-rows">${rows}</div>
      <p class="gp-health-explainer">
        Score is a weighted blend of how many bucket targets are met (40%),
        coverage across the 9 game scenarios (30%), variety of play types (20%),
        and whether the Holding box is cleared (10%).
      </p>
    </div>`.replace(/\n\s+/g, " ");
  // WebKit does not focus a clicked button. Give the modal its return target.
  document.querySelector("#gameplan .gp-health")?.focus({ preventScroll: true });
  showModal(html, { title: "Plan Health Breakdown", icon: "🩺" });
  mountTeachingReview("gameplan");
}

function _gpTouchPlayerName(play, slot) {
  return resolveKeyPlayerName(play, slot) || String(play[`keyPlayer${slot}`] || "").trim();
}

function _gpComputeTouchCounts(board, draftedPlays) {
  const drafted = Array.isArray(draftedPlays)
    ? draftedPlays
    : _gpAllDraftedPlays(board);
  const counts = {}; // { displayName: { count, positions: Set } }
  drafted.forEach((p) => {
    [1, 2, 3].forEach((i) => {
      const pos = p[`keyPlayer${i}`] || "";
      const display = _gpTouchPlayerName(p, i);
      if (!display) return;
      if (!counts[display]) counts[display] = { count: 0, positions: new Set() };
      counts[display].count += 1;
      if (pos) counts[display].positions.add(pos);
    });
  });
  return counts;
}

function _gpRenderTouchTracker(board, draftedPlays) {
  const counts = _gpComputeTouchCounts(board, draftedPlays);
  const entries = Object.entries(counts);
  if (entries.length === 0) return "";
  entries.sort((a, b) => b[1].count - a[1].count);
  const max = entries[0][1].count || 1;
  const spot = _gpFilters.spotlight;
  const tiles = entries.map(([name, info]) => {
    const heat = Math.round((info.count / max) * 100);
    const positions = Array.from(info.positions).join(", ");
    const isActive = spot && spot.kind === "player" && spot.name === name;
    return `
      <button type="button" class="gp-touch-tile${isActive ? " is-active" : ""}" data-action="filterGamePlanByPlayer" aria-pressed="${Boolean(isActive)}"
        data-arg="${escapeHtml(name)}"
        title="${escapeHtml(name)} — ${info.count} touches${positions ? ` • ${escapeHtml(positions)}` : ""}. Click to spotlight buckets featuring this player.">
        <div class="gp-touch-name">${escapeHtml(name)}</div>
        <div class="gp-touch-count">${info.count}</div>
        <div class="gp-touch-bar">
          <div class="gp-touch-bar-fill" style="width:${heat}%"></div>
        </div>
      </button>`;
  }).join("");
  return `
    <details class="gp-touch-tracker">
      <summary>👥 Touch Tracker <span class="gp-touch-hint">${entries.length} player${entries.length === 1 ? "" : "s"} • click a tile to spotlight buckets</span></summary>
      <div class="gp-touch-grid">${tiles}</div>
    </details>`;
}

function filterGamePlanByPlayer(name) {
  if (!name) return;
  const spot = _gpFilters.spotlight;
  const alreadyActive = spot && spot.kind === "player" && spot.name === name;
  _gpResetSpotlightFilters();
  if (!alreadyActive) {
    _gpFilters.spotlight = { kind: "player", name };
  }
  renderGamePlan();
}

function _gpPlayMatchesSpotlight(play) {
  const spot = _gpFilters.spotlight;
  if (!spot || !play) return false;
  if (spot.kind === "scenario") {
    const sc = GP_COVERAGE_SCENARIOS.find((s) => s.id === spot.id);
    const source = _gpDraftSource(play);
    return !!(sc && source && sc.match(source));
  }
  if (spot.kind === "player") {
    const target = (spot.name || "").trim().toLowerCase();
    if (!target) return false;
    return [1, 2, 3].some((slot) => _gpTouchPlayerName(play, slot).toLowerCase() === target);
  }
  return false;
}

function _gpResetSpotlightFilters() {
  if (!_gpFilters.spotlight) return;
  const spot = _gpFilters.spotlight;
  _gpFilters.spotlight = null;
  if (spot.kind === "scenario") {
    const sc = GP_COVERAGE_SCENARIOS.find((s) => s.id === spot.id);
    if (sc) Object.entries(sc.filters).forEach(([key, value]) => {
      if (_gpFilters[key] === value) _gpFilters[key] = "";
    });
  }
}

function clearGamePlanSpotlight() {
  const spot = _gpFilters.spotlight;
  if (!spot) return;
  const fromClearButton = document.activeElement?.dataset.action === "clearGamePlanSpotlight";
  _gpResetSpotlightFilters();
  renderGamePlan();
  if (fromClearButton) {
    const action = spot.kind === "player" ? "filterGamePlanByPlayer" : "applyGamePlanScenario";
    const arg = spot.kind === "player" ? spot.name : spot.id;
    document.querySelector(`#gameplan button[data-action="${action}"][data-arg="${CSS.escape(arg)}"]`)?.focus({ preventScroll: true });
  }
}

function openGamePlanCoverageMatrix() {
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  // Compute matrix
  let max = 0;
  const matrix = boxes.map((b) => {
    const list = _gpDraftAnswers(board.assignments[b.id] || []);
    const cells = GP_COVERAGE_SCENARIOS.map((s) => {
      const c = list.filter(s.match).length;
      if (c > max) max = c;
      return c;
    });
    return { box: b, cells, total: list.length };
  });
  const headerCells = GP_COVERAGE_SCENARIOS.map((s) =>
    `<th scope="col" class="gp-cmx-col-head" title="${escapeHtml(s.label)}">${escapeHtml(s.shortLabel || s.label)}</th>`,
  ).join("");
  const bodyRows = matrix.map((row) => {
    const cells = row.cells.map((c, i) => {
      const intensity = max > 0 ? c / max : 0;
      const cls = c === 0 ? "gp-cmx-zero" : intensity >= 0.66 ? "gp-cmx-hot" : intensity >= 0.33 ? "gp-cmx-warm" : "gp-cmx-cool";
      return `<td class="gp-cmx-cell ${cls}" title="${escapeHtml(row.box.label)} × ${escapeHtml(GP_COVERAGE_SCENARIOS[i].label)}: ${c}">${c}</td>`;
    }).join("");
    return `
      <tr>
        <th scope="row" class="gp-cmx-row-head">${escapeHtml(row.box.label)}</th>
        ${cells}
        <td class="gp-cmx-total">${row.total}</td>
      </tr>`;
  }).join("");
  const html = `
    <div class="gp-cmx">
      <p class="gp-cmx-help">Rows are actual Game Plan buckets. Each row counts distinct linked calls using current Play Editor preferences. A call in two buckets counts once in each row and once on the scoreboard. A third-down match does not move a play or put it on the Call Sheet.</p>
      <div class="gp-cmx-scroll" role="region" aria-label="Coverage by bucket and scenario" tabindex="0">
        <table class="gp-cmx-table">
          <thead><tr><th scope="col" class="gp-cmx-corner">Bucket</th>${headerCells}<th scope="col" class="gp-cmx-col-head">Total</th></tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    </div>`.replace(/\n\s+/g, " ");
  showModal(html, { title: "Coverage Matrix", icon: "🌡️" });
}

function _gpResolveOpponentTendencies() {
  return getActiveOpponent();
}

function openGamePlanTendencyMirror() {
  const opp = _gpResolveOpponentTendencies();
  if (!opp || !Array.isArray(opp.plays) || opp.plays.length === 0) {
    showToast("No defensive tendencies recorded for this opponent. Chart some on the Opponent Scout tab first.", { type: "warning", duration: 4000 });
    return;
  }
  const board = _gpEnsureBoard();
  const drafted = _gpDraftAnswers(_gpAllDraftedPlays(board));

  const tally = (rows, key) => {
    const m = new Map();
    rows.forEach((r) => {
      const v = (r[key] || "").toString().trim();
      if (!v) return;
      m.set(v, (m.get(v) || 0) + 1);
    });
    return m;
  };
  const pct = (count, total) => total === 0 ? 0 : Math.round((count / total) * 100);

  // Defensive front + coverage seen most by opponent
  const dFront = tally(opp.plays, "defFront");
  const dCov = tally(opp.plays, "defCoverage");
  const dBlitz = tally(opp.plays.filter((p) => String(p.defBlitz || "").trim().toLowerCase() !== "none"), "defBlitz");
  const oppTotal = opp.plays.length;
  const topN = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  const intel = queryTendencies(opp, {});
  const planTotal = drafted.length;

  const renderMatchRow = (oppMap, category, planKey, total, totalPlan) => {
    const items = topN(oppMap, 5);
    if (items.length === 0) return `<li class="gp-tm-empty">No data</li>`;
    return items.map(([val, cnt]) => {
      const oppPct = pct(cnt, total);
      const planCnt = drafted.filter((play) => scoutMatchesTerm(play[planKey], val, category)).length;
      const planPct = pct(planCnt, totalPlan);
      const status = planCnt === 0 ? "low" : planPct >= oppPct * 0.6 ? "ok" : "warn";
      return `
        <li class="gp-tm-row gp-tm-${status}">
          <span class="gp-tm-label">${escapeHtml(val)}</span>
          <span class="gp-tm-bars">
            <span class="gp-tm-bar-opp" style="width:${oppPct}%" title="Opp shows ${cnt} (${oppPct}%)"></span>
            <span class="gp-tm-bar-plan" style="width:${planPct}%" title="Plan covers ${planCnt} (${planPct}%)"></span>
          </span>
          <span class="gp-tm-counts">${cnt} / ${planCnt}</span>
        </li>`;
    }).join("");
  };

  // Down/distance run-pass tendencies (opp)
  const ddBuckets = ["1-Any", "2-Short", "2-Medium", "2-Long", "3-Short", "3-Medium", "3-Long"];
  const bucketOf = (down, dist) => {
    const d = String(down || "").trim();
    if (d === "1") return "1-Any";
    const yards = parseFloat(dist);
    const band = Number.isFinite(yards)
      ? yards >= 7 ? "Long" : yards >= 4 ? "Medium" : yards >= 1 ? "Short" : ""
      : playPreferenceLabel("preferredDistance", dist);
    if (!["Short", "Medium", "Long"].includes(band)) return null;
    if (d === "2") return `2-${band}`;
    if (d === "3") return `3-${band}`;
    return null;
  };
  const ddRows = ddBuckets.map((bucket) => {
    const matching = opp.plays.filter((p) => bucketOf(p.down, p.distance) === bucket);
    if (matching.length === 0) return null;
    const { blitzRate: blitzPct, blitzSample } = scoutBlitzStats(matching);
    return `
      <li class="gp-tm-dd-row">
        <span class="gp-tm-dd-label">${escapeHtml(bucket)}</span>
        <span class="gp-tm-dd-count">${matching.length} snaps</span>
        <span class="gp-tm-dd-blitz ${blitzPct >= 40 ? "gp-tm-warn" : ""}">${blitzSample ? `${blitzPct}% blitz · ${blitzSample} marked` : "Blitz uncharted"}</span>
      </li>`;
  }).filter(Boolean).join("");

  const html = `
    <div class="gp-tm">
      <div class="gp-tm-summary">
        <strong>${escapeHtml(opp.name || "Opponent")}</strong> — ${oppTotal} charted snap${oppTotal === 1 ? "" : "s"}
        · Plan has ${planTotal} drafted play${planTotal === 1 ? "" : "s"}
      </div>
      <p class="gp-tm-help">${escapeHtml(scoutSampleLabel(intel))}</p>
      <p class="gp-tm-help">Compares opponent's most-shown defensive looks (top bar) vs how often your drafted plays practice that look (bottom bar). Yellow = under-prepped, red = uncovered.</p>
      <div class="gp-tm-grid">
        <section>
          <h4>🛡️ Fronts seen</h4>
          <ul class="gp-tm-list">${renderMatchRow(dFront, "front", "practiceFront", oppTotal, planTotal)}</ul>
        </section>
        <section>
          <h4>👁️ Coverages seen</h4>
          <ul class="gp-tm-list">${renderMatchRow(dCov, "coverage", "practiceCoverage", oppTotal, planTotal)}</ul>
        </section>
        <section>
          <h4>🔥 Blitz/Pressure</h4>
          <ul class="gp-tm-list">${renderMatchRow(dBlitz, "blitz", "practiceBlitz", oppTotal, planTotal)}</ul>
        </section>
        ${ddRows ? `
        <section>
          <h4>📊 Down & Distance pressure</h4>
          <ul class="gp-tm-dd">${ddRows}</ul>
        </section>` : ""}
      </div>
    </div>`.replace(/\n\s+/g, " ");
  showModal(html, { title: "🪞 Tendency Mirror", icon: "🪞" });
}
