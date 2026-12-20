const PB_BALANCE_DIMENSIONS = [
  { key: "personnel", label: "Personnel", empty: "No Personnel" },
  { key: "formation", label: "Formation", empty: "No Formation" },
  { key: "basePlay", label: "Concept", empty: "No Base Play" },
];

// The report family is deferred, but these are still real blocking dialogs.
// Keep their layer lifecycle local to the family so report content can remain
// independent of the app-wide modal helpers and every report has one named
// scroll owner on tablet touch shells.
function _pbDiscardReportOverlay(overlayId, layerId) {
  const existing = document.getElementById(overlayId);
  if (!existing) return;
  if (typeof closeLayer === "function") {
    closeLayer(layerId, { returnFocus: false });
  }
  existing.remove();
}

function _pbOpenReportLayer(overlay, options) {
  const { layerId, scrollElement, initialFocus, onEscape, returnFocus } = options;
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: layerId,
      exclusive: !options.nestedLayer,
      scrollElement,
      blocking: true,
      safeArea: true,
      initialFocus,
      onEscape,
      returnFocus,
    });
    return;
  }
  if (typeof trapFocus === "function") trapFocus(overlay);
  initialFocus?.focus?.({ preventScroll: true });
}

function _pbCloseReportLayer(overlay, layerId, options = {}) {
  if (typeof closeLayer === "function") {
    closeLayer(layerId, { returnFocus: options.returnFocus !== false });
  }
  overlay.classList.remove("visible");
  setTimeout(() => overlay.remove(), 180);
}

function _pbReopenReportAfterClearing(close, open) {
  const returnFocus = getActiveLayerState()?.returnFocus;
  clearFilters();
  close({ returnFocus: false });
  requestAnimationFrame(() => open({ returnFocus }));
}

function _pbBalanceHasActiveFilters() {
  const selectIds = [
    "filterFormation",
    "filterBasePlay",
    "pbFilterBack",
    "pbFilterMotion",
    "pbFilterProtection",
    "pbFilterTempo",
    ...PB_PREFERENCE_FILTER_IDS,
  ];
  return (
    (typeof activeTypeChips !== "undefined" && activeTypeChips.size > 0) ||
    (typeof activePlayGroupChips !== "undefined" && activePlayGroupChips.size > 0) ||
    (typeof activePersonnelChips !== "undefined" && activePersonnelChips.size > 0) ||
    (typeof activePictureChips !== "undefined" && activePictureChips.size > 0 && isVisionMode()) ||
    playbookMediaFilters.size > 0 ||
    playerPlaybookStudyFilters.size > 0 ||
    PB_WORKFLOW_FILTERS.some(({ id }) => document.getElementById(id)?.checked) ||
    selectIds.some((id) => document.getElementById(id)?.value) ||
    Boolean(document.getElementById("searchPlay")?.value?.trim())
  );
}

function _pbBalanceScope() {
  const hasFilters = _pbBalanceHasActiveFilters();
  const source = hasFilters
    ? Array.isArray(filteredPlays) ? filteredPlays : []
    : Array.isArray(plays) ? plays : [];
  return {
    plays: source.filter(Boolean),
    label: hasFilters ? "Current View" : "Full Playbook",
    detail: hasFilters
      ? `${source.length} of ${Array.isArray(plays) ? plays.length : 0} plays`
      : `${source.length} plays`,
    hasFilters,
  };
}

function _pbBalanceTypeFamily(play) {
  const balance = classifyRunPass(play?.type);
  if (balance === "run") return "Run";
  if (balance === "pass") return "Pass";
  return canonicalPlayType(play?.type) || "Other";
}

function _pbBalanceRowName(play, def) {
  const raw = play?.[def.key];
  const value = def.key === "basePlay" ? playConceptLabel(raw) : String(raw || "").trim();
  return value || def.empty;
}

function _pbBalanceRows(source, def) {
  const map = new Map();
  source.forEach((play) => {
    const name = _pbBalanceRowName(play, def);
    const key = def.key === "basePlay" ? playConceptKey(name) : name;
    if (!map.has(key)) {
      map.set(key, {
        name,
        count: 0,
        families: { Run: 0, Pass: 0, RPO: 0, Other: 0 },
      });
    }
    const row = map.get(key);
    row.count += 1;
    const family = _pbBalanceTypeFamily(play);
    row.families[family] = (row.families[family] || 0) + 1;
  });
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
}

function _pbBalanceAnalyze(source) {
  const total = source.length;
  const dimensions = PB_BALANCE_DIMENSIONS.map((def) => {
    const rows = _pbBalanceRows(source, def);
    const top = rows[0] || null;
    const emptyRow = rows.find((row) => row.name === def.empty) || null;
    const singletonCount = rows.filter((row) => row.count === 1).length;
    return {
      ...def,
      rows,
      top,
      emptyCount: emptyRow ? emptyRow.count : 0,
      singletonCount,
      uniqueCount: rows.length,
    };
  });
  const typeRows = _pbBalanceRows(source, {
    key: "type",
    label: "Play Type",
    empty: "No Type",
  });
  return { total, dimensions, typeRows };
}

function _pbBalancePct(count, total) {
  if (!total) return 0;
  return Math.round((count / total) * 100);
}

function _pbBalanceTopLabel(section) {
  if (!section?.top) return "None";
  return `${section.top.name} (${_pbBalancePct(section.top.count, section.rows.reduce((sum, row) => sum + row.count, 0))}%)`;
}

function _pbBalanceSignals(analysis) {
  if (analysis.total === 0) {
    return ["No plays in this scope. Clear filters to review playbook balance."];
  }
  const signals = [];
  analysis.dimensions.forEach((section) => {
    const topPct = section.top ? _pbBalancePct(section.top.count, analysis.total) : 0;
    if (topPct >= 40) {
      signals.push(
        `${section.label} leans heavy toward ${section.top.name} at ${topPct}% of this scope.`,
      );
    }
    if (section.emptyCount > 0) {
      signals.push(
        `${section.emptyCount} play${section.emptyCount === 1 ? "" : "s"} missing ${section.label.toLowerCase()} data.`,
      );
    }
    if (section.singletonCount >= 5 && section.singletonCount >= section.uniqueCount * 0.35) {
      signals.push(
        `${section.label} menu is wide: ${section.singletonCount} one-off value${section.singletonCount === 1 ? "" : "s"}.`,
      );
    }
  });
  if (signals.length === 0) {
    signals.push("No obvious personnel, formation, or concept concentration warnings in this scope.");
  }
  return signals;
}

function _pbBalanceFamilyTags(row) {
  const entries = Object.entries(row.families || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  return entries
    .map(([label, count]) => `<span>${escapeHtml(label)} ${count}</span>`)
    .join("");
}

function _pbBalanceRenderRows(section, total) {
  if (!section.rows.length) {
    return '<div class="pb-balance-empty">No plays in this scope.</div>';
  }
  return section.rows
    .slice(0, 10)
    .map((row) => {
      const pct = _pbBalancePct(row.count, total);
      return `
        <div class="pb-balance-row">
          <div class="pb-balance-row-main">
            <strong>${escapeHtml(row.name)}</strong>
            <span>${row.count} play${row.count === 1 ? "" : "s"} • ${pct}%</span>
          </div>
          <div class="pb-balance-meter" style="--bar-width:${pct}%"><i></i></div>
          <div class="pb-balance-tags">${_pbBalanceFamilyTags(row)}</div>
        </div>
      `;
    })
    .join("");
}

function _pbBalanceRenderSection(section, total) {
  const topPct = section.top ? _pbBalancePct(section.top.count, total) : 0;
  return `
    <section class="pb-balance-section">
      <div class="pb-balance-section-head">
        <h4>${escapeHtml(section.label)}</h4>
        <span>${section.uniqueCount} unique • top ${topPct}%</span>
      </div>
      ${_pbBalanceRenderRows(section, total)}
    </section>
  `;
}

function openPlaybookBalanceReport(options = {}) {
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }

  const scope = _pbBalanceScope();
  const analysis = _pbBalanceAnalyze(scope.plays);
  const [personnel, formation, concept] = analysis.dimensions;
  const signals = _pbBalanceSignals(analysis);

  _pbDiscardReportOverlay("playbookBalanceOverlay", "playbook-balance-report");
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = "playbookBalanceOverlay";
  overlay.dataset.action = "closePlaybookBalanceReportOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-balance-modal" role="dialog" aria-modal="true" aria-labelledby="playbookBalanceTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">📊</span>
        <h3 class="custom-modal-title" id="playbookBalanceTitle">Playbook Balance</h3>
        <button class="modal-close" aria-label="Close" data-action="closePlaybookBalanceReport">×</button>
      </div>
      <div class="custom-modal-body pb-balance-body">
        <div class="pb-balance-summary">
          <div class="pb-balance-card">
            <strong>${escapeHtml(scope.label)}</strong>
            <span>${escapeHtml(scope.detail)}</span>
          </div>
          <div class="pb-balance-card">
            <strong>${escapeHtml(_pbBalanceTopLabel(personnel))}</strong>
            <span>Top Personnel</span>
          </div>
          <div class="pb-balance-card">
            <strong>${escapeHtml(_pbBalanceTopLabel(formation))}</strong>
            <span>Top Formation</span>
          </div>
          <div class="pb-balance-card">
            <strong>${escapeHtml(_pbBalanceTopLabel(concept))}</strong>
            <span>Top Concept</span>
          </div>
        </div>
        <div class="pb-balance-guidance">
          ${signals.map((signal) => `<div>${escapeHtml(signal)}</div>`).join("")}
        </div>
        <div class="pb-balance-grid">
          ${analysis.dimensions.map((section) => _pbBalanceRenderSection(section, analysis.total)).join("")}
        </div>
        <section class="pb-balance-section">
          <div class="pb-balance-section-head">
            <h4>Play Type Mix</h4>
            <span>${analysis.typeRows.length} types</span>
          </div>
          ${_pbBalanceRenderRows({ rows: analysis.typeRows }, analysis.total)}
        </section>
      </div>
      <div class="custom-modal-actions">
        ${scope.hasFilters ? '<button type="button" class="btn btn-sm" data-action="clearPlaybookBalanceFilters">Clear Playbook Filters</button>' : ""}
        <button type="button" class="btn btn-sm" data-action="closePlaybookBalanceReport">Done</button>
      </div>
  </div>`;
  document.body.appendChild(overlay);
  const closeButton = overlay.querySelector(".modal-close");
  _pbOpenReportLayer(overlay, {
    layerId: "playbook-balance-report",
    scrollElement: overlay.querySelector(".pb-balance-body") || overlay,
    initialFocus: closeButton || overlay,
    onEscape: () => closePlaybookBalanceReport(),
    returnFocus: options.returnFocus,
  });
}

function closePlaybookBalanceReport(options = {}) {
  const overlay = document.getElementById("playbookBalanceOverlay");
  if (!overlay) return;
  _pbCloseReportLayer(overlay, "playbook-balance-report", options);
}

function clearPlaybookBalanceFilters() {
  _pbReopenReportAfterClearing(closePlaybookBalanceReport, openPlaybookBalanceReport);
}

const PB_SITUATION_DOWNS = PLAY_PREFERENCES.preferredDown;
const PB_SITUATION_DISTANCES = PLAY_PREFERENCES.preferredDistance;
const PB_SITUATION_FIELD_ZONES = PLAY_PREFERENCES.preferredFieldPosition;

function _pbSituationClean(value) {
  return String(value || "").trim();
}

function _pbSituationNormalizeDown(value) {
  return playPreferenceLabel("preferredDown", value) || "No Down";
}

function _pbSituationNormalizeDistance(value) {
  return playPreferenceLabel("preferredDistance", value) || "No Distance";
}

function _pbSituationNormalizeField(value) {
  return playPreferenceLabel("preferredFieldPosition", value) || "No Field Zone";
}

function _pbSituationNormalizeTempo(value) {
  return _pbSituationClean(value) || "No Tempo";
}

function _pbSituationValues(value, normalize) {
  const values = _pbSituationClean(value).split(/[,|;\/]+/).map((item) => item.trim()).filter(Boolean);
  return [...new Set((values.length ? values : [""]).map(normalize))];
}

function _pbSituationFieldFilled(label) {
  return !String(label || "").startsWith("No ");
}

function _pbSituationAddCount(map, key, play) {
  if (!map.has(key)) {
    map.set(key, {
      name: key,
      count: 0,
      families: { Run: 0, Pass: 0, RPO: 0, Other: 0 },
    });
  }
  const row = map.get(key);
  row.count += 1;
  const family = _pbBalanceTypeFamily(play);
  row.families[family] = (row.families[family] || 0) + 1;
  return row;
}

function _pbSituationRowsFromMap(map, preferredOrder = []) {
  const orderIndex = new Map(preferredOrder.map((value, index) => [value, index]));
  return Array.from(map.values()).sort((a, b) => {
    const aOrder = orderIndex.has(a.name) ? orderIndex.get(a.name) : 999;
    const bOrder = orderIndex.has(b.name) ? orderIndex.get(b.name) : 999;
    return aOrder - bOrder || b.count - a.count || a.name.localeCompare(b.name);
  });
}

function _pbSituationAnalyze(source) {
  const total = source.length;
  const downMap = new Map();
  const distanceMap = new Map();
  const fieldMap = new Map();
  const tempoMap = new Map();
  const ddMap = new Map();
  const fieldDownMap = new Map();
  const fillCounts = { down: 0, distance: 0, field: 0, tempo: 0 };

  source.forEach((play) => {
    const downs = _pbSituationValues(play.preferredDown, _pbSituationNormalizeDown);
    const distances = _pbSituationValues(play.preferredDistance, _pbSituationNormalizeDistance);
    const fields = _pbSituationValues(play.preferredFieldPosition, _pbSituationNormalizeField);
    const tempo = _pbSituationNormalizeTempo(play.tempo);

    if (downs.some(_pbSituationFieldFilled)) fillCounts.down += 1;
    if (distances.some(_pbSituationFieldFilled)) fillCounts.distance += 1;
    if (fields.some(_pbSituationFieldFilled)) fillCounts.field += 1;
    if (_pbSituationFieldFilled(tempo)) fillCounts.tempo += 1;

    downs.forEach((down) => {
      _pbSituationAddCount(downMap, down, play);
      distances.forEach((distance) => _pbSituationAddCount(ddMap, `${down}|${distance}`, play));
    });
    distances.forEach((distance) => _pbSituationAddCount(distanceMap, distance, play));
    fields.forEach((field) => {
      _pbSituationAddCount(fieldMap, field, play);
      downs.forEach((down) => _pbSituationAddCount(fieldDownMap, `${field}|${down}`, play));
    });
    _pbSituationAddCount(tempoMap, tempo, play);
  });

  const downRows = _pbSituationRowsFromMap(downMap, [...PB_SITUATION_DOWNS, "No Down"]);
  const distanceRows = _pbSituationRowsFromMap(distanceMap, [...PB_SITUATION_DISTANCES, "No Distance"]);
  const fieldRows = _pbSituationRowsFromMap(fieldMap, [...PB_SITUATION_FIELD_ZONES, "No Field Zone"]);
  const tempoRows = _pbSituationRowsFromMap(tempoMap);

  const expectedDdCells = PB_SITUATION_DOWNS.length * PB_SITUATION_DISTANCES.length;
  const coveredDdCells = PB_SITUATION_DOWNS.reduce((sum, down) => (
    sum + PB_SITUATION_DISTANCES.filter((distance) => ddMap.has(`${down}|${distance}`)).length
  ), 0);
  const coveredFieldZones = PB_SITUATION_FIELD_ZONES.filter((field) => fieldMap.has(field)).length;

  return {
    total,
    fillCounts,
    downRows,
    distanceRows,
    fieldRows,
    tempoRows,
    ddMap,
    fieldDownMap,
    expectedDdCells,
    coveredDdCells,
    coveredFieldZones,
  };
}

function _pbSituationSignals(analysis) {
  const signals = [];
  if (!analysis.total) {
    return ["No plays in this scope. Clear filters or import plays to review situation coverage."];
  }

  const missing = [
    ["down", "preferred down"],
    ["distance", "preferred distance"],
    ["field", "field zone"],
    ["tempo", "tempo"],
  ].filter(([key]) => analysis.total && analysis.fillCounts[key] < analysis.total);

  missing.forEach(([key, label]) => {
    const count = analysis.total - analysis.fillCounts[key];
    signals.push(`${count} play${count === 1 ? "" : "s"} missing ${label} data.`);
  });

  const criticalPairs = [
    ["1", "Short", "1st and short"],
    ["1", "Medium", "1st and medium"],
    ["2", "Long", "2nd and long"],
    ["3", "Short", "3rd and short"],
    ["3", "Medium", "3rd and medium"],
    ["3", "Long", "3rd and long"],
    ["4", "Short", "4th and short"],
  ];
  criticalPairs.forEach(([down, distance, label]) => {
    if (!analysis.ddMap.has(`${down}|${distance}`)) {
      signals.push(`No ${label} calls tagged in this scope.`);
    }
  });

  ["Goal Line", "Backed Up", "Lo-RZ", "Hi-RZ"].forEach((field) => {
    if (!analysis.fieldRows.some((row) => row.name === field && row.count > 0)) {
      signals.push(`No ${field.toLowerCase()} field-zone calls tagged in this scope.`);
    }
  });

  const topCombo = Array.from(analysis.ddMap.values())
    .filter((item) => !item.name.includes("No "))
    .sort((a, b) => b.count - a.count)[0];
  if (topCombo && _pbBalancePct(topCombo.count, analysis.total) >= 25) {
    const [down, distance] = topCombo.name.split("|");
    signals.push(`${down} and ${distance} is ${_pbBalancePct(topCombo.count, analysis.total)}% of this scope.`);
  }

  if (signals.length === 0) {
    signals.push("Situation tags cover the major down, distance, field-zone, and tempo buckets in this scope.");
  }
  return signals.slice(0, 10);
}

function _pbSituationFillPct(analysis, key) {
  return _pbBalancePct(analysis.fillCounts[key] || 0, analysis.total);
}

function _pbSituationMatrixCell(rowKey, colKey, map, total) {
  const item = map.get(`${rowKey}|${colKey}`);
  const count = item?.count || 0;
  const pct = _pbBalancePct(count, total);
  const className = count === 0 ? "is-empty" : count < 3 ? "is-light" : "is-covered";
  const title = count
    ? `${count} play${count === 1 ? "" : "s"} (${pct}%)`
    : "No tagged plays";
  return `<td class="pb-situation-cell ${className}" title="${escapeHtml(title)}">
    <strong>${count}</strong>
    <span>${pct}%</span>
  </td>`;
}

function _pbSituationRenderDownDistance(analysis) {
  const header = PB_SITUATION_DISTANCES
    .map((distance) => `<th>${escapeHtml(distance)}</th>`)
    .join("");
  const rows = PB_SITUATION_DOWNS
    .map((down) => `
      <tr>
        <th>${escapeHtml(down)}</th>
        ${PB_SITUATION_DISTANCES.map((distance) => _pbSituationMatrixCell(down, distance, analysis.ddMap, analysis.total)).join("")}
      </tr>
    `)
    .join("");
  return `
    <section class="pb-balance-section pb-situation-section">
      <div class="pb-balance-section-head">
        <h4>Down / Distance</h4>
        <span>${analysis.coveredDdCells} of ${analysis.expectedDdCells} cells covered</span>
      </div>
      <div class="pb-situation-table-wrap">
        <table class="pb-situation-table">
          <thead><tr><th>Down</th>${header}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function _pbSituationRenderFieldZones(analysis) {
  const rows = analysis.fieldRows
    .slice(0, 10)
    .map((row) => {
      const pct = _pbBalancePct(row.count, analysis.total);
      return `
        <div class="pb-situation-zone">
          <div class="pb-balance-row-main">
            <strong>${escapeHtml(row.name)}</strong>
            <span>${row.count} play${row.count === 1 ? "" : "s"} • ${pct}%</span>
          </div>
          <div class="pb-situation-mini-cells">
            ${PB_SITUATION_DOWNS.map((down) => {
        const item = analysis.fieldDownMap.get(`${row.name}|${down}`);
        const count = item?.count || 0;
        return `<span class="${count ? "is-covered" : "is-empty"}">${escapeHtml(down)}: ${count}</span>`;
      }).join("")}
          </div>
        </div>
      `;
    })
    .join("");
  return `
    <section class="pb-balance-section pb-situation-section">
      <div class="pb-balance-section-head">
        <h4>Field Zones</h4>
        <span>${analysis.coveredFieldZones} of ${PB_SITUATION_FIELD_ZONES.length} core zones covered</span>
      </div>
      ${rows || '<div class="pb-balance-empty">No field-zone data in this scope.</div>'}
    </section>
  `;
}

function _pbSituationRenderTempo(analysis) {
  return `
    <section class="pb-balance-section pb-situation-section">
      <div class="pb-balance-section-head">
        <h4>Tempo</h4>
        <span>${analysis.tempoRows.length} values</span>
      </div>
      ${_pbBalanceRenderRows({ rows: analysis.tempoRows }, analysis.total)}
    </section>
  `;
}

function openPlaybookSituationCoverage(options = {}) {
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }

  const scope = _pbBalanceScope();
  const analysis = _pbSituationAnalyze(scope.plays);
  const signals = _pbSituationSignals(analysis);

  _pbDiscardReportOverlay("playbookSituationOverlay", "playbook-situation-report");
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = "playbookSituationOverlay";
  overlay.dataset.action = "closePlaybookSituationCoverageOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-balance-modal pb-situation-modal" role="dialog" aria-modal="true" aria-labelledby="playbookSituationTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">🧭</span>
        <h3 class="custom-modal-title" id="playbookSituationTitle">Situation Coverage</h3>
        <button class="modal-close" aria-label="Close" data-action="closePlaybookSituationCoverage">×</button>
      </div>
      <div class="custom-modal-body pb-balance-body">
        <div class="pb-balance-summary">
          <div class="pb-balance-card">
            <strong>${escapeHtml(scope.label)}</strong>
            <span>${escapeHtml(scope.detail)}</span>
          </div>
          <div class="pb-balance-card">
            <strong>${_pbSituationFillPct(analysis, "down")}%</strong>
            <span>Down Tagged</span>
          </div>
          <div class="pb-balance-card">
            <strong>${_pbSituationFillPct(analysis, "distance")}%</strong>
            <span>Distance Tagged</span>
          </div>
          <div class="pb-balance-card">
            <strong>${_pbSituationFillPct(analysis, "field")}%</strong>
            <span>Field Zone Tagged</span>
          </div>
          <div class="pb-balance-card">
            <strong>${_pbSituationFillPct(analysis, "tempo")}%</strong>
            <span>Tempo Tagged</span>
          </div>
        </div>
        <div class="pb-balance-guidance">
          ${signals.map((signal) => `<div>${escapeHtml(signal)}</div>`).join("")}
        </div>
        <div class="pb-situation-grid">
          ${_pbSituationRenderDownDistance(analysis)}
          ${_pbSituationRenderFieldZones(analysis)}
          ${_pbSituationRenderTempo(analysis)}
        </div>
      </div>
      <div class="custom-modal-actions">
        ${scope.hasFilters ? '<button type="button" class="btn btn-sm" data-action="clearPlaybookSituationFilters">Clear Playbook Filters</button>' : ""}
        <button type="button" class="btn btn-sm" data-action="closePlaybookSituationCoverage">Done</button>
      </div>
  </div>`;
  document.body.appendChild(overlay);
  const closeButton = overlay.querySelector(".modal-close");
  _pbOpenReportLayer(overlay, {
    layerId: "playbook-situation-report",
    scrollElement: overlay.querySelector(".pb-balance-body") || overlay,
    initialFocus: closeButton || overlay,
    onEscape: () => closePlaybookSituationCoverage(),
    returnFocus: options.returnFocus,
  });
}

function closePlaybookSituationCoverage(options = {}) {
  const overlay = document.getElementById("playbookSituationOverlay");
  if (!overlay) return;
  _pbCloseReportLayer(overlay, "playbook-situation-report", options);
}

function clearPlaybookSituationFilters() {
  _pbReopenReportAfterClearing(closePlaybookSituationCoverage, openPlaybookSituationCoverage);
}

function _pbTouchSlotName(slotIndex) {
  return `keyPlayerName${slotIndex}`;
}

function _pbTouchSlotPosition(slotIndex) {
  return `keyPlayer${slotIndex}`;
}

function _pbTouchPlayHasTarget(play) {
  return [1, 2, 3].some((slot) => (
    _pbSituationClean(play?.[_pbTouchSlotName(slot)]) ||
    _pbSituationClean(play?.[_pbTouchSlotPosition(slot)])
  ));
}

function _pbTouchAnalyze(source) {
  const touchEngineReady = typeof computeTouchAnalysis === "function";
  const analysis = touchEngineReady
    ? computeTouchAnalysis(source)
    : {
      players: {},
      totalPlays: source.length,
      totalWeightedPts: 0,
    };
  const players = analysis?.players ? Object.values(analysis.players) : [];
  const taggedPlays = source.filter(_pbTouchPlayHasTarget).length;
  const missingPlays = Math.max(0, source.length - taggedPlays);
  const topPlayer = players[0] || null;
  const lowPrimaryPlayers = players.filter((player) => player.primaryRate < 25);
  return {
    analysis,
    players,
    total: source.length,
    taggedPlays,
    missingPlays,
    topPlayer,
    lowPrimaryPlayers,
    touchEngineReady,
  };
}

function _pbTouchSignals(report) {
  const signals = [];
  if (!report.total) {
    return ["No plays in this scope. Clear filters or import plays to review player opportunities."];
  }
  if (!report.touchEngineReady) {
    signals.push("Touch analysis engine is not ready yet. Reload the app if this persists.");
  }
  if (!report.players.length) {
    signals.push("No key-player tags found in this scope. Add Key Player 1/2/3 names or positions to see opportunities.");
    return signals;
  }
  if (report.missingPlays > 0) {
    signals.push(`${report.missingPlays} play${report.missingPlays === 1 ? "" : "s"} missing key-player opportunity tags.`);
  }
  if (report.topPlayer && report.topPlayer.pct >= 35) {
    signals.push(`${report.topPlayer.name} owns ${report.topPlayer.pct.toFixed(0)}% of weighted opportunities in this scope.`);
  }
  if (report.players.length < 4 && report.total >= 12) {
    signals.push(`Only ${report.players.length} player${report.players.length === 1 ? "" : "s"} tagged across ${report.total} plays.`);
  }
  if (report.lowPrimaryPlayers.length) {
    const names = report.lowPrimaryPlayers.slice(0, 3).map((player) => player.name).join(", ");
    signals.push(`${names} mostly appear as secondary/tertiary options. Check if that matches the weekly plan.`);
  }
  if (!signals.length) {
    signals.push("Player opportunities are tagged and distributed without an obvious overload in this scope.");
  }
  return signals.slice(0, 8);
}

function _pbTouchPct(part, total) {
  return _pbBalancePct(part || 0, total || 0);
}

function _pbTouchRenderTable(report) {
  if (!report.players.length) {
    return '<div class="pb-balance-empty">No player opportunity data in this scope.</div>';
  }
  const rows = report.players
    .slice(0, 12)
    .map((player) => `
      <tr>
        <td><strong>${escapeHtml(player.name)}</strong></td>
        <td>${player.pct.toFixed(0)}%</td>
        <td>${Number.isInteger(player.weightedPts) ? player.weightedPts : player.weightedPts.toFixed(1)}</td>
        <td>${player.flatCount}</td>
        <td>${player.slots?.kp1 || 0}</td>
        <td>${player.slots?.kp2 || 0}</td>
        <td>${player.slots?.kp3 || 0}</td>
        <td>${(player.primaryRate || 0).toFixed(0)}%</td>
      </tr>
    `)
    .join("");
  return `
    <div class="pb-touch-table-wrap">
      <table class="pb-touch-table">
        <thead>
          <tr>
            <th>Player</th>
            <th>Weighted</th>
            <th>Pts</th>
            <th>Plays</th>
            <th>KP1</th>
            <th>KP2</th>
            <th>KP3</th>
            <th>Primary</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function _pbTouchRenderAnalysis(report) {
  if (
    typeof renderTouchAnalysis === "function" &&
    report.analysis &&
    report.players.length
  ) {
    return renderTouchAnalysis(report.analysis, {
      title: "Weighted Opportunity Distribution",
      idPrefix: "pb-touch-ta",
    });
  }
  return _pbTouchRenderTable(report);
}

function openPlaybookTouchReport(options = {}) {
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }

  const scope = _pbBalanceScope();
  const report = _pbTouchAnalyze(scope.plays);
  const signals = _pbTouchSignals(report);
  const taggedPct = _pbTouchPct(report.taggedPlays, report.total);
  const topName = report.topPlayer?.name || "None";
  const topPct = report.topPlayer ? `${report.topPlayer.pct.toFixed(0)}%` : "0%";

  _pbDiscardReportOverlay("playbookTouchOverlay", "playbook-touch-report");
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = "playbookTouchOverlay";
  overlay.dataset.action = "closePlaybookTouchReportOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-balance-modal pb-touch-modal" role="dialog" aria-modal="true" aria-labelledby="playbookTouchTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">👥</span>
        <h3 class="custom-modal-title" id="playbookTouchTitle">Player Touches & Opportunities</h3>
        <button class="modal-close" aria-label="Close" data-action="closePlaybookTouchReport">×</button>
      </div>
      <div class="custom-modal-body pb-balance-body">
        <div class="pb-balance-summary">
          <div class="pb-balance-card">
            <strong>${escapeHtml(scope.label)}</strong>
            <span>${escapeHtml(scope.detail)}</span>
          </div>
          <div class="pb-balance-card">
            <strong>${taggedPct}%</strong>
            <span>Plays Tagged</span>
          </div>
          <div class="pb-balance-card">
            <strong>${report.players.length}</strong>
            <span>Players</span>
          </div>
          <div class="pb-balance-card">
            <strong>${escapeHtml(topName)} ${escapeHtml(topPct)}</strong>
            <span>Top Share</span>
          </div>
          <div class="pb-balance-card">
            <strong>${report.analysis?.totalWeightedPts || 0}</strong>
            <span>Weighted Pts</span>
          </div>
        </div>
        <div class="pb-balance-guidance">
          ${signals.map((signal) => `<div>${escapeHtml(signal)}</div>`).join("")}
        </div>
        <section class="pb-balance-section pb-touch-section">
          <div class="pb-balance-section-head">
            <h4>Opportunity Summary</h4>
            <span>KP1 = 3 pts • KP2 = 2 pts • KP3 = 1 pt</span>
          </div>
          ${_pbTouchRenderAnalysis(report)}
        </section>
        <section class="pb-balance-section pb-touch-section">
          <div class="pb-balance-section-head">
            <h4>Top Player Table</h4>
            <span>Weighted share, play count, and priority-slot split</span>
          </div>
          ${_pbTouchRenderTable(report)}
        </section>
      </div>
      <div class="custom-modal-actions">
        ${scope.hasFilters ? '<button type="button" class="btn btn-sm" data-action="clearPlaybookTouchFilters">Clear Playbook Filters</button>' : ""}
        <button type="button" class="btn btn-sm" data-action="closePlaybookTouchReport">Done</button>
      </div>
  </div>`;
  document.body.appendChild(overlay);
  const closeButton = overlay.querySelector(".modal-close");
  _pbOpenReportLayer(overlay, {
    layerId: "playbook-touch-report",
    scrollElement: overlay.querySelector(".pb-balance-body") || overlay,
    initialFocus: closeButton || overlay,
    onEscape: () => closePlaybookTouchReport(),
    returnFocus: options.returnFocus,
  });
}

function closePlaybookTouchReport(options = {}) {
  const overlay = document.getElementById("playbookTouchOverlay");
  if (!overlay) return;
  _pbCloseReportLayer(overlay, "playbook-touch-report", options);
}

function clearPlaybookTouchFilters() {
  _pbReopenReportAfterClearing(closePlaybookTouchReport, openPlaybookTouchReport);
}


const PB_IDENTITY_PICTURES = [
  {
    id: "wideZone",
    label: "Wide Zone Picture",
    fallbackTarget: 0.4,
    keywords: [
      "wide zone",
      "widezone",
      "worm",
      "wolf",
      "split wz",
      "slice wz",
      "golden state",
      "warriors",
      "irish",
      "lucky",
      "gang",
      "boot",
      "naked",
      "waggle",
      "sail",
      "flood",
    ],
  },
  {
    id: "pullers",
    label: "Pullers / Counter",
    fallbackTarget: 0.2,
    keywords: [
      "puller",
      "pullers",
      "counter",
      "rebel",
      "bash",
      "rodgers",
      "lamar",
      "trap pass",
      "influence screen",
    ],
  },
  {
    id: "downhill",
    label: "Downhill / ISO / Wrap",
    fallbackTarget: 0.25,
    keywords: [
      "downhill",
      "iso",
      "wrap",
      "beaver",
      "beetle",
      "hulk",
      "cavs",
      "toronto",
      "raptors",
      "batman",
      "deer",
      "golf",
    ],
  },
  {
    id: "antiFront",
    label: "Anti-front",
    fallbackTarget: 0.15,
    keywords: [
      "anti front",
      "anti-front",
      "toledo",
      "maverick",
      "laredo",
      "crunch",
      "san fran",
      "niners",
    ],
  },
];

const PB_IDENTITY_STAPLES = [
  {
    id: "wideZone",
    label: "Wide Zone spine",
    description: "Worm/Wolf, split or slice wide zone, and married movement.",
  },
  {
    id: "qbRun",
    label: "QB run threat",
    description: "Crab, Rebel, Cavs, Bash, keeper, or read-game pressure.",
  },
  {
    id: "conflictThrow",
    label: "Conflict throws",
    description: "Golden State, Warriors, Irish/Lucky, Hulk/Batman, or RPO tags.",
  },
  {
    id: "movementPass",
    label: "Movement pass",
    description: "Naked, Boot, Waggle, Sprint, Roll, or Texas movement calls.",
  },
  {
    id: "screen",
    label: "Screen module",
    description: "Double, tunnel, influence, middle, or named weekly screens.",
  },
];

// Read only. Build the reference indexes from the full Playbook even when
// the report is narrowed to a view. Never hydrate or save a sheet here.
function _pbAuditSheet() {
  if (!callSheetNeedsInit || _csHasPendingAuthoredWrites()) {
    return { sheet: callSheet, categories: CALLSHEET_CATEGORIES, settings: callSheetSettings, label: "Loaded Call Sheet" };
  }
  try {
    const sheet = _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET, null);
    const settings = _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET_SETTINGS, null) || {};
    const { nextFront, nextBack } = buildCallSheetCategoryLists(settings);
    return { sheet: sheet || {}, categories: [...nextFront, ...nextBack], settings, label: sheet ? "Saved Call Sheet" : "No saved Call Sheet" };
  } catch {
    return { sheet: {}, categories: [], settings: {}, label: "Call Sheet unavailable · placements skipped" };
  }
}

function _pbAuditSnapshot() {
  const sheet = _pbAuditSheet();
  const key = _gpActiveOpponentKey();
  const board = _gpLoadBoards()?.[key] || _gpCreateEmptyBoard();
  const plan = key === "__unassigned__" ? "Unassigned" : key;
  return { rows: _pbClassificationAudit(plays, sheet, board), label: sheet.label + " · Game Plan · " + plan };
}

// Valid aliases and incomplete fields are optional views. Neither should
// inflate the count of conflicting declarations or change the health score.
function _pbAuditAliases(play) {
  const aliases = [];
  const compare = (field, raw, normalized) => {
    if (raw && raw.toLowerCase() !== normalized.toLowerCase()) {
      aliases.push({ group: "Aliases", message: field + " “" + raw + "” is read as “" + normalized + "”." });
    }
  };
  const type = String(play.type || "").trim();
  compare("Play Type", type, canonicalPlayType(type));
  for (const [field, label] of Object.entries({
    preferredDown: "Down", preferredDistance: "Distance", preferredSituation: "Situation",
    preferredFieldPosition: "Field", preferredHash: "Hash",
  })) {
    for (const raw of new Set(String(play[field] || "").split(/[,|;\/]+/).map((value) => value.trim()))) {
      compare(label, raw, playPreferenceLabel(field, raw));
    }
  }
  return aliases;
}

function _pbClassificationAudit(list, { categories, sheet, settings }, board) {
  const rules = _gpBucketRules(board);
  const planDifferences = new Map();
  for (const rule of rules) {
    if (rule.hidden || !rule.configured) continue;
    for (const copy of board.assignments?.[rule.id] || []) {
      const source = resolveWorkflowPlay(copy);
      if (!source || rule.matches(source)) continue;
      if (!planDifferences.has(source)) planDifferences.set(source, new Set());
      planDifferences.get(source).add(rule.label + " · " + rule.description);
    }
  }
  const answers = constraintAnswerIndex(list);
  const ids = new Map();
  const calls = new Map();
  const placements = new Map();
  const fields = WORKFLOW_CALL_FIELDS.filter((key) => !["type", "basePlay", "tempo"].includes(key));
  const callKey = (p) => JSON.stringify(fields.map((field) => playConceptKey(p[field])));
  for (const play of list) {
    if (!play) continue;
    const id = _pbRelId(play);
    if (id) ids.set(id, ids.has(id) ? null : play);
    if (!playConceptLabel(play.play)) continue;
    const key = callKey(play);
    if (!calls.has(key)) calls.set(key, { types: new Map(), bases: new Map() });
    const { types, bases } = calls.get(key);
    const type = canonicalPlayType(play.type);
    if (type) types.set(type.toLowerCase(), type);
    if (playConceptKey(play.basePlay)) bases.set(playConceptKey(play.basePlay), playConceptLabel(play.basePlay));
  }

  for (const cat of categories) {
    if (cat.manual) continue;
    const rule = cat.criteria || {
      down: cat.down ? [cat.down] : [],
      distance: cat.distance ? [cat.distance] : [],
    };
    const criteria = {
      down: Array.isArray(rule.down) ? rule.down : [],
      distance: Array.isArray(rule.distance) ? rule.distance : [],
    };
    if (!criteria.down.length && !criteria.distance.length) continue;
    for (const side of ["left", "right"]) {
      const entries = sheet[cat.id]?.[side];
      if (!Array.isArray(entries)) continue;
      for (const copy of entries) {
        const source = resolveWorkflowPlay(copy);
        if (!source) continue;
        if (matchPlayPreferenceCriteria(source, criteria) !== false) continue;
        if (!placements.has(source)) placements.set(source, new Set());
        const expected = [criteria.down.join("/"), criteria.distance.join("/")].filter(Boolean).join(" · ");
        placements.get(source).add((settings.customNames?.[cat.id] || cat.name) + " (" + expected + ")");
      }
    }
  }

  return list.map((play, index) => {
    if (!play) return null;
    const findings = [];
    const add = (group, message) => findings.push({ group, message });
    const type = playConceptLabel(play.type);
    if (!type) add("Labels", "Play Type is blank.");
    else if (!PLAY_TYPE_LOOKUP.has(playTypeLookupKey(type)) && type.toLowerCase() !== "opener") {
      add("Labels", "Custom type “" + type + "” has no built-in run/pass rule.");
    }
    const call = calls.get(callKey(play));
    if (call) {
      for (const [label, values] of [["Play Type", call.types], ["Base Play", call.bases]]) {
        if (values.size > 1) add("Labels", label + " differs on the same call · " + [...values.values()].join(" / "));
      }
    }
    if (playGroupNames(play.playSubfamily, "playSubfamily").length && !playGroupNames(play.playFamily, "playFamily").length) {
      add("Labels", "Subfamily “" + play.playSubfamily + "” has no Play Family.");
    }
    const downs = playPreferenceLabels("preferredDown", play.preferredDown);
    const distances = playPreferenceLabels("preferredDistance", play.preferredDistance);
    const other = downs.filter((down) => !PLAY_PREFERENCES.preferredDown.includes(down));
    if (other.length) add("Labels", "Down filter cannot read “" + other.join(", ") + "” as individual downs.");
    for (const situation of playPreferenceLabels("preferredSituation", play.preferredSituation)) {
      const match = situation.match(/^(first|second|third|fourth|1st|2nd|3rd|4th)\s+down$/i);
      if (!match) continue;
      const down = playPreferenceLabel("preferredDown", match[1]);
      if (!downs.includes(down)) {
        add("Labels", `Situation “${situation}” is separate from Down. Editor down · ${downs.join("/") || "unset"}.`);
      }
    }
    for (const name of placements.get(play) || []) {
      add("Call Sheet", name + " · Editor down " + (downs.join("/") || "unset") + ", distance " + (distances.join("/") || "unset") + ". This placement may be intentional.");
    }

    for (const term of playConstraintTerms(play)) {
      if (matchingConstraintAnswers(answers, play, term).length) continue;
      const self = constraintAnswerKeys(play).includes(playConceptKey(term));
      add("Constraints", "“" + term + "” " + (self ? "matches only this call." : "has no matching Play Name, Base Play or One Word."));
    }

    const id = _pbRelId(play);
    if (id && !ids.get(id)) add("Links", "Multiple plays use ID “" + id + "”.");
    const same = new Set(_pbRelIdList(play));
    const opposite = String(play.oppositeId ?? "").trim();
    if (opposite && same.has(opposite)) add("Links", "The same target is marked Opposite and Same As.");
    for (const [label, raw] of [["Opposite", opposite], ["Can", play.canPlayId], ...[...same].map((target) => ["Same As", target])]) {
      const target = String(raw ?? "").trim();
      if (!target) continue;
      const linked = ids.get(target);
      if (id === target) add("Links", label + " points back to this play.");
      else if (!linked) add("Links", label + " target “" + target + "” is " + (ids.has(target) ? "ambiguous." : "missing."));
      else if (label === "Opposite" && String(linked.oppositeId ?? "").trim() !== id) {
        add("Links", "Opposite “" + (linked.play || target) + "” does not point back.");
      } else if (label === "Same As" && !_pbRelIdList(linked).includes(id)) {
        add("Links", "Same As “" + (linked.play || target) + "” does not point back.");
      }
    }
    const route = _gpBucketRoute(play, board, rules);
    if (route.allowed && !route.winner) {
      add("Game Plan", "No visible bucket matches. Automatic routing would send this play to Holding.");
    }
    for (const label of planDifferences.get(play) || []) {
      add("Game Plan", "Placed in “" + label + "”. Current editor fields do not match this rule. This may be intentional.");
    }
    const missing = PLAYBOOK_HEALTH_CRITICAL_FIELDS.filter(({ key }) => _sanitizeIsEmpty(play, key));
    return { play, index, findings, aliases: _pbAuditAliases(play),
      missing: missing.length ? [{ group: "Missing", message: missing.map(({ label }) => label).join(", ") }] : [],
    };
  }).filter(Boolean);
}

// The editor is earlier in the DOM than deferred reports. Suspend the
// underlying layer while preserving its filters and registered focus trap.
function _pbSuspendAuditParent(parent, suspended) {
  if (!parent?.isConnected) return;
  parent.inert = suspended;
  parent.classList.toggle("visible", !suspended);
}

function openPlaybookClassificationAudit(options = {}) {
  if (!isActionAllowedForRole("openPlaybookClassificationAudit")) return;
  const scope = _pbBalanceScope();
  let current = new Set(scope.plays);
  let snapshot = _pbAuditSnapshot();
  _pbDiscardReportOverlay("playbookClassificationOverlay", "playbook-classification-report");
  const overlay = document.createElement("div");
  overlay.id = "playbookClassificationOverlay";
  overlay.className = "custom-modal-overlay visible";
  overlay.dataset.action = "closePlaybookClassificationAuditOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-balance-modal" role="dialog" aria-modal="true" aria-labelledby="pbAuditTitle">
      <div class="custom-modal-header">
        <h3 id="pbAuditTitle">Classification Audit</h3>
        <button type="button" class="modal-close" aria-label="Close" data-action="closePlaybookClassificationAudit">×</button>
      </div>
      <div class="custom-modal-body pb-balance-body">
        <div class="pb-audit-tools">
          <select aria-label="Audit scope" data-auth-allow-input="true" id="pbAuditScope" data-onchange="filterPlaybookClassificationAudit">
            ${scope.hasFilters ? '<option value="current">Current View</option>' : ""}
            <option value="all">Full Playbook</option>
          </select>
          <input type="search" aria-label="Search audit" placeholder="Search plays or findings" data-auth-allow-input="true" id="pbAuditSearch" data-oninput="filterPlaybookClassificationAudit">
          <select aria-label="Finding category" data-auth-allow-input="true" id="pbAuditCategory" data-onchange="filterPlaybookClassificationAudit"></select>
        </div>
        <div class="pb-audit-summary" role="status"></div>
        <div class="pb-audit-note" id="pbAuditContext"></div>
        <div class="pb-audit-rows"></div>
        <button type="button" class="btn btn-sm" data-action="showMoreClassificationFindings">Show more plays</button>
      </div>
      <div class="custom-modal-actions">
        <span class="pb-audit-note">Review only · Open the editor to make changes</span>
        <button type="button" class="btn btn-sm" data-action="closePlaybookClassificationAudit">Done</button>
      </div>
    </div>`;
  const category = overlay.querySelector("#pbAuditCategory");
  const body = overlay.querySelector(".pb-balance-body");
  const more = overlay.querySelector('[data-action="showMoreClassificationFindings"]');
  const results = overlay.querySelector(".pb-audit-rows");
  let limit = 30;
  const scopePicker = overlay.querySelector("#pbAuditScope");
  if (options.fromHealth) scopePicker.value = "all";
  overlay.renderAudit = (expand, refresh = false) => {
    if (refresh) {
      snapshot = _pbAuditSnapshot();
      current = new Set(_pbBalanceScope().plays);
    }
    const { rows } = snapshot;
    if (!refresh) limit = expand ? limit + 30 : 30;
    const selected = category.value || (!category.options.length && options.category) || "";
    overlay.querySelector("#pbAuditContext").textContent = snapshot.label + (selected === "Aliases"
      ? " · Recognized alternatives work as saved. No correction required."
      : " · Missing fields and recognized aliases are listed separately from findings.");
    const query = playConceptKey(overlay.querySelector("#pbAuditSearch").value);
    const full = overlay.querySelector("#pbAuditScope").value === "all";
    const scoped = full ? rows : rows.filter(({ play }) => current.has(play));
    const totalFlagged = scoped.filter(({ findings }) => findings.length).length;
    const groups = ["", "Labels", "Constraints", "Links", "Call Sheet", "Game Plan", "Missing", "Aliases"];
    const items = (row, group) => {
      if (group === "Missing") return row.missing;
      if (group === "Aliases") return row.aliases;
      return group ? row.findings.filter((item) => item.group === group) : row.findings;
    };
    category.replaceChildren(...groups.map((group) => {
      const count = scoped.filter((row) => items(row, group).length).length;
      const name = group === "Missing" ? "Missing fields" : group || "All findings";
      return new Option(name + " (" + count + ")", group, false, group === selected);
    }));
    const matches = [];
    for (const row of scoped) {
      const { index, play } = row;
      const visible = items(row, selected);
      if (!visible.length) continue;
      const title = [play.personnel, play.formation, play.play || play.basePlay || "Unnamed play"].filter(Boolean).join(" · ");
      const detail = [play.type, play.basePlay, play.oneWord, play.playTag1, play.playTag2].filter(Boolean).join(" · ");
      const text = [title, detail, play.id, play.playFamily, play.playSubfamily, play.series, ...visible.map((item) => item.group + " " + item.message)];
      if (query && !playConceptKey(text.join(" ")).includes(query)) continue;
      matches.push({ index, title, detail, visible });
    }
    overlay.querySelector(".pb-audit-summary").textContent =
      `${scoped.length} play${scoped.length === 1 ? "" : "s"} checked · ${selected ? selected : totalFlagged + " to review"} · Showing ${Math.min(limit, matches.length)} of ${matches.length} results`;
    const start = expand ? limit - 30 : 0;
    const html = matches.slice(start, limit).map(({ index, title, detail, visible }) => `
      <article class="pb-audit-row" tabindex="-1">
        <div class="pb-audit-heading">
          <strong>${escapeHtml(title)}</strong>
          ${isActionAllowedForRole("openPlayEditor") ? `<button type="button" class="btn btn-sm" data-action="editClassificationFinding" data-arg="${index}">Edit Play</button>` : ""}
        </div>
        <div class="pb-audit-note">Playbook #${index + 1}${detail ? " · " + escapeHtml(detail) : ""}</div>
        ${visible.map(({ group, message }) => `<div class="pb-audit-finding"><b>${group}</b><span>${escapeHtml(message)}</span></div>`).join("")}
      </article>`).join("");
    if (expand) {
      results.insertAdjacentHTML("beforeend", html);
      results.children[start]?.focus();
    } else {
      const empty = !rows.length ? "Import plays to run the audit." : !scoped.length ? "No plays in this view." :
        !selected && !totalFlagged ? "No findings for the checks in this view." : "No findings match your search or category.";
      results.innerHTML = html || `<div class="pb-balance-empty">${empty}</div>`;
      body.scrollTop = 0;
    }
    more.hidden = limit >= matches.length;
  };
  overlay.editFinding = (index) => {
    const row = snapshot.rows.find((item) => item.index === index);
    if (!row || !isActionAllowedForRole("openPlayEditor")) return;
    if (!plays.includes(row.play)) {
      overlay.renderAudit(false, true);
      showToast("The Playbook changed. Review the refreshed results.", { type: "warning" });
      return;
    }
    const scroll = body.scrollTop;
    const button = results.querySelector(`[data-arg="${index}"]`);
    const position = Array.from(results.children).indexOf(button?.closest("article"));
    openPlayEditorForPlay(row.play, { nestedLayer: true, returnFocus: button });
    if (!document.getElementById("playEditorOverlay")?.classList.contains("visible")) return;
    _pbSuspendAuditParent(overlay, true);
    document.addEventListener("play-editor-closed", () => {
      if (!overlay.isConnected || !overlay.inert) return;
      _pbSuspendAuditParent(overlay, false);
      overlay.renderAudit(false, true);
      if (options.fromHealth) renderPlaybookDataHealth(snapshot);
      body.scrollTop = scroll;
      const next = results.children[Math.min(position, results.children.length - 1)];
      (next?.querySelector("button") || category).focus({ preventScroll: true });
    }, { once: true });
  };
  overlay.renderAudit(false);
  document.body.appendChild(overlay);
  _pbOpenReportLayer(overlay, {
    layerId: "playbook-classification-report",
    nestedLayer: options.fromHealth,
    scrollElement: body,
    initialFocus: overlay.querySelector(".modal-close"),
    onEscape: () => closePlaybookClassificationAudit(),
    returnFocus: options.returnFocus,
  });
  if (options.fromHealth) {
    overlay.healthParent = document.getElementById("playbookDataHealthOverlay");
    _pbSuspendAuditParent(overlay.healthParent, true);
  }
}

function editClassificationFinding(index) {
  document.getElementById("playbookClassificationOverlay")?.editFinding(Number(index));
}

function filterPlaybookClassificationAudit() {
  document.getElementById("playbookClassificationOverlay")?.renderAudit(false);
}

function showMoreClassificationFindings() {
  document.getElementById("playbookClassificationOverlay")?.renderAudit(true);
}

function closePlaybookClassificationAudit(options = {}) {
  const overlay = document.getElementById("playbookClassificationOverlay");
  _pbSuspendAuditParent(overlay?.healthParent, false);
  if (overlay) _pbCloseReportLayer(overlay, "playbook-classification-report", options);
}
