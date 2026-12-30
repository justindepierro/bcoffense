/* =========================================================================
   Print and Export Studio
   Unified production hub for existing print/export surfaces.
   ========================================================================= */

const PRINT_STUDIO_DEFAULTS = {
  density: "staff",
  columns: "auto",
};

function getPrintStudioStorageKey() {
  return STORAGE_KEYS.PRINT_STUDIO_SETTINGS;
}

function getPrintStudioSettings() {
  const stored = storageManager.get(getPrintStudioStorageKey(), {});
  return {
    ...PRINT_STUDIO_DEFAULTS,
    ...(stored && typeof stored === "object" ? stored : {}),
  };
}

function setPrintStudioSettings(nextSettings = {}) {
  const merged = {
    ...getPrintStudioSettings(),
    ...(nextSettings || {}),
  };
  return storageManager.set(getPrintStudioStorageKey(), merged);
}

function _psWarningsStatus(warnings) {
  if (warnings.some((warning) => warning.level === "error")) return "error";
  if (warnings.length) return "warn";
  return "ready";
}

function _psStatusLabel(status) {
  if (status === "error") return "Needs work";
  if (status === "warn") return "Check";
  return "Ready";
}

function _psMetric(label, value) {
  return { label, value: String(value ?? "-") };
}

function _psScriptStats() {
  const items = Array.isArray(script) ? script : [];
  const periods = items.filter((item) => item?.isSeparator);
  const plays = items.filter((item) => item && !item.isSeparator);
  const notes = items.filter((item) => String(item?.notes || "").trim()).length;
  const displayOpts =
    typeof getScriptDisplayOptions === "function" ? getScriptDisplayOptions() : {};
  const personnelRows =
    !displayOpts.hidePersonnel && typeof getScriptVisiblePlayerLineup === "function"
      ? plays.filter((play) => getScriptVisiblePlayerLineup(play, displayOpts).length > 0).length
      : 0;
  const estimatedRows = plays.length + periods.length + notes + personnelRows;
  const warnings = [];

  if (!plays.length) {
    warnings.push({ level: "error", text: "No script plays are ready to print." });
  }
  if (!periods.length) {
    warnings.push({ level: "warn", text: "Add periods so the printed script has practice structure." });
  }
  if (estimatedRows > 58) {
    warnings.push({ level: "warn", text: "This script may run long on letter paper. Use compact density or split by period." });
  }

  return {
    metrics: [
      _psMetric("Plays", plays.length),
      _psMetric("Periods", periods.length),
      _psMetric("Rows", estimatedRows),
    ],
    warnings,
    filename: buildPrintStudioFilename(
      "Practice-Script",
      document.getElementById("scriptName")?.value || "",
      "pdf",
    ),
    disabled: plays.length === 0,
  };
}

function _psCallSheetStats() {
  const categories = typeof CALLSHEET_CATEGORIES !== "undefined" ? CALLSHEET_CATEGORIES : [];
  let playCount = 0;
  let filledCategories = 0;
  let maxBucket = 0;

  categories.forEach((cat) => {
    const bucket = callSheet?.[cat.id];
    const rows = [bucket?.left, bucket?.right].filter(Array.isArray).flat();
    const calls = rows.filter((row) => row && !row._blank && !row._divider).length;
    if (rows.length > 0) {
      filledCategories += 1;
      playCount += calls;
      maxBucket = Math.max(maxBucket, rows.length);
    }
  });

  const opts =
    typeof getCallSheetPrintOptions === "function" ? getCallSheetPrintOptions() : { columns: 3 };
  const warnings = [];
  if (!playCount) {
    warnings.push({ level: "error", text: "Call sheet is empty." });
  }
  if (maxBucket > 18) {
    warnings.push({ level: "warn", text: opts.smartFit
      ? "Dense buckets may print small. Check the Smart Fit preview before printing."
      : "One or more buckets may overflow. Reduce plays or use more columns." });
  }
  if (filledCategories > (opts.columns || 3) * 8) {
    warnings.push({ level: "warn", text: "Many filled buckets are competing for space on the printed page." });
  }

  return {
    metrics: [
      _psMetric("Calls", playCount),
      _psMetric("Buckets", filledCategories),
      _psMetric("Columns", opts.columns || 3),
    ],
    warnings,
    filename: buildPrintStudioFilename("Call-Sheet", "", "pdf"),
    disabled: playCount === 0,
  };
}

function _psWristbandStats() {
  const cards = Array.isArray(wristbandCards) ? wristbandCards : [];
  const cellsPerCard =
    typeof getActiveWristbandCellCount === "function"
      ? getActiveWristbandCellCount()
      : CELLS_PER_CARD;
  const filled = cards.reduce((sum, card) => {
    const cells = Array.isArray(card?.data)
      ? card.data
      : Array.isArray(card)
        ? card
        : [];
    return sum + cells.slice(0, cellsPerCard).filter(Boolean).length;
  }, 0);
  const capacity = cards.length * cellsPerCard;
  const warnings = [];

  if (!filled) {
    warnings.push({ level: "error", text: "No wristband plays are filled." });
  }
  if (capacity > 0 && capacity - filled > 20) {
    warnings.push({ level: "warn", text: "Several wristband cells are empty." });
  }
  const printSizeLabel =
    typeof WRISTBAND_PRINT_PROFILES !== "undefined"
      ? Object.values(WRISTBAND_PRINT_PROFILES)
        .map((profile) => profile.sizeLabel)
        .join(" / ")
      : typeof WRISTBAND_PRINT_SIZE_LABEL !== "undefined"
        ? WRISTBAND_PRINT_SIZE_LABEL
        : "4.5 x 2.6 in";

  return {
    metrics: [
      _psMetric("Cards", cards.length),
      _psMetric("Filled", filled),
      _psMetric("Open", Math.max(capacity - filled, 0)),
      _psMetric("Print Size", printSizeLabel),
    ],
    warnings,
    filename: buildPrintStudioFilename("Wristband", "", "pdf"),
    disabled: filled === 0,
  };
}

function _psGamePlanStats() {
  let board = null;
  try {
    board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  } catch (_err) {
    board = null;
  }

  const assignments = board?.assignments || {};
  const boxes = Object.values(assignments).filter((list) => Array.isArray(list) && list.length > 0);
  const playCount = boxes.reduce((sum, list) => sum + list.length, 0);
  const opts = typeof _gpPrintOptions !== "undefined" ? _gpPrintOptions : { columns: 2 };
  const warnings = [];

  if (!playCount) {
    warnings.push({ level: "error", text: "Game plan has no assigned plays." });
  }
  if (playCount > (opts.columns || 2) * 28) {
    warnings.push({ level: "warn", text: "Game plan is dense. Use more columns or hide notes for staff handouts." });
  }

  return {
    metrics: [
      _psMetric("Plays", playCount),
      _psMetric("Boxes", boxes.length),
      _psMetric("Columns", opts.columns || 2),
    ],
    warnings,
    filename: buildPrintStudioFilename("Game-Plan", "", "pdf"),
    disabled: playCount === 0,
  };
}

function _psScoutingStats() {
  const opponent = typeof getActiveOpponent === "function" ? getActiveOpponent() : null;
  const playCount = Array.isArray(opponent?.plays) ? opponent.plays.length : 0;
  const warnings = [];

  if (!opponent) {
    warnings.push({ level: "error", text: "No active opponent is selected on the Dashboard." });
  } else if (!playCount) {
    warnings.push({ level: "error", text: "Active opponent has no charted plays." });
  }
  if (playCount > 140) {
    warnings.push({ level: "warn", text: "Scouting report is large. Filter before printing if you need a tighter handout." });
  }

  return {
    metrics: [
      _psMetric("Opponent", opponent?.name || "-"),
      _psMetric("Charted", playCount),
      _psMetric("Week", getGameWeek()?.weekLabel || "-"),
    ],
    warnings,
    filename: buildPrintStudioFilename("Scouting-Report", opponent?.name || "", "pdf"),
    disabled: !opponent || playCount === 0,
  };
}

function _psArtifacts() {
  return [
    {
      id: "script",
      format: "Preview the script or build a diagram packet with your own paper and layout.",
      title: "Practice Script",
      kind: "Script",
      stats: _psScriptStats(),
      actions: [
        ["script-print", "Print", true],
        ["script-packet", "Packet", false],
        ["script-text", "Text", true],
        ["script-csv", "CSV", true],
        ["go-script", "Open", false],
      ],
    },
    {
      id: "callsheet",
      format: "Preview each side at the selected size. Check Smart Fit before printing.",
      title: "Call Sheet",
      kind: "Game Day",
      stats: _psCallSheetStats(),
      actions: [
        ["callsheet-print", "Print", true],
        ["callsheet-csv", "CSV", true],
        ["go-callsheet", "Open", false],
      ],
    },
    {
      id: "wristband",
      format: "Choose the card size and copies, then preview full sheets or direct 6 × 4 stock.",
      title: "Wristband",
      kind: "Players",
      stats: _psWristbandStats(),
      actions: [
        ["wristband-print", "Print", true],
        ["wristband-csv", "CSV", true],
        ["go-wristband", "Open", false],
      ],
    },
    {
      id: "gameplan",
      format: "Preview the board in Print settings or review the full game week packet.",
      title: "Game Plan",
      kind: "Staff",
      stats: _psGamePlanStats(),
      actions: [
        ["gameplan-print", "Board Print", true],
        ["packet-preview", "Preview Packet", false],
        ["dashboard-gameplan-print", "Full Packet", false],
        ["go-gameplan", "Open", false],
      ],
    },
    {
      id: "scouting",
      format: "Preview the landscape report or the portrait summary.",
      title: "Scouting Report",
      kind: "Defense",
      stats: _psScoutingStats(),
      actions: [
        ["report-preview", "Preview", true],
        ["summary-preview", "Summary", true],
        ["scouting-print", "Print", true],
        ["go-tendencies", "Open", false],
      ],
    },
  ];
}

function _psRenderMetrics(metrics) {
  return metrics
    .map(
      (metric) => `
        <span class="print-studio-metric">
          <span>${escapeHtml(metric.label)}</span>
          <strong>${escapeHtml(metric.value)}</strong>
        </span>`,
    )
    .join("");
}

function _psRenderWarnings(warnings) {
  if (!warnings.length) {
    return '<div class="print-studio-check print-studio-check--ready">No print-safe issues found.</div>';
  }
  return warnings
    .map(
      (warning) => `
        <div class="print-studio-check print-studio-check--${escapeHtml(warning.level)}">
          ${escapeHtml(warning.text)}
        </div>`,
    )
    .join("");
}

function _psRenderActions(artifact) {
  const actionButtons = artifact.actions
    .map(([action, label, needsContent]) => {
      const disabled = needsContent && artifact.stats.disabled ? "disabled" : "";
      const primary = action.endsWith("-print") ? "btn-primary" : "";
      return `<button class="btn btn-sm ${primary}" data-action="runPrintStudioAction" data-arg="${escapeHtml(action)}" ${disabled}>${escapeHtml(label)}</button>`;
    })
    .join("");
  return `
    <div class="print-studio-actions">
      ${actionButtons}
      <button class="btn btn-sm" data-action="copyPrintStudioFilename" data-arg="${escapeHtml(artifact.id)}">Copy Name</button>
    </div>`;
}

function _psRenderCard(artifact, profile) {
  const status = _psWarningsStatus(artifact.stats.warnings);
  return `
    <section class="print-studio-card print-studio-card--${status}">
      <div class="print-studio-card-head">
        <div>
          <span class="print-studio-kind">${escapeHtml(artifact.kind)}</span>
          <h4>${escapeHtml(artifact.title)}</h4>
        </div>
        <span class="print-studio-status">${_psStatusLabel(status)}</span>
      </div>
      <div class="print-studio-preview-page" aria-label="${escapeHtml(artifact.title)} print details">
        <div class="print-studio-preview-brand">
          <strong>${escapeHtml(profile.team)}</strong>
          <span>${escapeHtml(profile.context)}</span>
        </div>
        <div class="print-studio-format">${escapeHtml(artifact.format)}</div>
        <div class="print-studio-filename">${escapeHtml(artifact.stats.filename)}</div>
      </div>
      <div class="print-studio-metrics">${_psRenderMetrics(artifact.stats.metrics)}</div>
      <div class="print-studio-checks">${_psRenderWarnings(artifact.stats.warnings)}</div>
      ${_psRenderActions(artifact)}
    </section>`;
}

function renderPrintStudio({ brandingOnly = false } = {}) {
  const body = document.getElementById("printStudioBody");
  if (!body) return;

  const settings = getPrintStudioSettings();
  const weekParts = getPrintArtifactContext();
  const profile = {
    team: weekParts.team || "BCOffense",
    context: [weekParts.week, weekParts.opponent ? `vs ${weekParts.opponent}` : ""]
      .filter(Boolean)
      .join(" | ") || "Game week not set",
  };

  body.querySelector("#printStudioTeamName").value = profile.team;
  body.querySelector("#printStudioDensity").value = settings.density;
  body.querySelector("#printStudioColumns").value = settings.columns;
  body.querySelector("#printStudioGameContext").textContent = profile.context;
  const artifacts = _psArtifacts();
  const grid = body.querySelector(".print-studio-grid");
  if (!brandingOnly) {
    grid.innerHTML = artifacts.map((artifact) => _psRenderCard(artifact, profile)).join("");
    return;
  }

  artifacts.forEach((artifact, index) => {
    const card = grid.children[index];
    card.querySelector(".print-studio-preview-brand strong").textContent = profile.team;
    card.querySelector(".print-studio-preview-brand span").textContent = profile.context;
    card.querySelector(".print-studio-filename").textContent = artifact.stats.filename;
  });
}

function openPrintStudio(trigger) {
  if (!isActionAllowedForRole("openPrintStudio")) return null;
  const utilityMenu = trigger?.closest(".tabs-utilities-menu");
  const returnFocus = utilityMenu?.parentElement.querySelector("#utilitiesMenuBtn") || trigger;
  document.getElementById("printStudioOverlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "printStudioOverlay";
  overlay.className = "print-studio-overlay";
  overlay.dataset.action = "closePrintStudioOverlay";
  overlay.dataset.mobileLockAllow = "true";
  overlay.innerHTML = `
    <section class="print-studio" role="dialog" aria-modal="true" aria-labelledby="printStudioTitle">
      <div class="print-studio-head">
        <div>
          <span class="print-studio-eyebrow">Production</span>
          <h3 id="printStudioTitle">Print and Export Studio</h3>
          <p>Preview, check, name, print, and export staff/player materials from one place.</p>
        </div>
        <button class="print-studio-close" data-action="closePrintStudio" aria-label="Close print studio">x</button>
      </div>
      <div id="printStudioBody" class="print-studio-body">
        <div class="print-studio-controls">
          <label>
            <span>Team branding</span>
            <input type="text" id="printStudioTeamName" data-onchange="updatePrintStudioSetting" data-key="teamName" data-pass="value" aria-label="Team name for print branding">
          </label>
          <label>
            <span>Density</span>
            <select id="printStudioDensity" data-onchange="updatePrintStudioSetting" data-key="density" data-pass="value" aria-label="Print density preset">
              <option value="comfortable">Comfortable</option>
              <option value="staff">Staff standard</option>
              <option value="compact">Compact</option>
            </select>
          </label>
          <label>
            <span>Columns</span>
            <select id="printStudioColumns" data-onchange="updatePrintStudioSetting" data-key="columns" data-pass="value" aria-label="Print column preset">
              <option value="auto">Smart</option>
              <option value="2">2 columns</option>
              <option value="3">3 columns</option>
              <option value="4">4 columns</option>
            </select>
          </label>
          <button class="btn btn-primary" data-action="applyPrintStudioPresets">Apply Presets</button>
        </div>
        <p id="printStudioPresetError" class="print-studio-check print-studio-check--error" role="alert" hidden></p>
        <div class="print-studio-context">
          <span id="printStudioGameContext"></span>
          <span>Names use team, opponent, week, material, and date.</span>
        </div>
        <details class="print-studio-guide">
          <summary>Paper sizes &amp; Save as PDF</summary>
          <p>Choose Print, then Save as PDF or the system PDF menu. Disable browser headers and footers. Enable background graphics for team colors and highlights.</p>
          <p>Match Letter (8.5 × 11), Legal (8.5 × 14) or Tabloid (11 × 17) and the orientation in both dialogs. For flexible reports, choose Use system size to let the printer set the paper.</p>
          <p>Use 100% or Actual Size for cards. Call Sheet and Game Plan use upright 4 × 6 stock. Wristband uses 6 × 4 landscape stock or cutouts on Letter. Standard, wide and flag note cards all use Letter. Test one sheet before printing a stack.</p>
        </details>
        <div class="print-studio-grid"></div>
      </div>
    </section>`;
  document.body.appendChild(overlay);
  renderPrintStudio();
  if (typeof openLayer === "function")
    openLayer(overlay, {
      id: "print-studio",
      exclusive: false,
      scrollElement: "printStudioBody",
      onEscape: closePrintStudio,
      returnFocus,
    });
  requestAnimationFrame(() => overlay.classList.add("visible"));
}

function closePrintStudio() {
  const overlay = document.getElementById("printStudioOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("print-studio");
  overlay.classList.remove("visible");
  setTimeout(() => overlay.remove(), 180);
}

function _psShowPresetFeedback(overlay, message = "") {
  const feedback = overlay?.querySelector("#printStudioPresetError");
  if (!feedback) return;
  feedback.textContent = message;
  feedback.hidden = !message;
}

function updatePrintStudioSetting(key, value) {
  if (key === "teamName") {
    if (typeof setTeamName === "function") setTeamName(value || "");
    // Input change fires before a click on a card action finishes.
    renderPrintStudio({ brandingOnly: true });
    return;
  }
  if (key === "density" || key === "columns") {
    const overlay = document.getElementById("printStudioOverlay");
    let saved = false;
    try {
      saved = setPrintStudioSettings({ [key]: value });
    } catch (error) {
      console.error("Print Studio setting could not be saved:", error);
    }
    if (saved) {
      _psShowPresetFeedback(overlay);
      return;
    }
    const select = overlay?.querySelector(`select[data-key="${key}"]`);
    if (select) select.value = getPrintStudioSettings()[key];
    const label = key === "density" ? "print density" : "print column count";
    _psShowPresetFeedback(overlay, `Could not save the ${label}. Choose it again to retry.`);
  }
}

function _psColumnCount(kind, settings) {
  const explicit = parseInt(settings.columns, 10);
  if ([2, 3, 4].includes(explicit)) return explicit;
  if (kind === "callsheet") return settings.density === "compact" ? 4 : 2;
  if (kind === "gameplan") return settings.density === "compact" ? 4 : 2;
  return 2;
}

async function applyPrintStudioPresets() {
  const overlay = document.getElementById("printStudioOverlay");
  const button = overlay?.querySelector('[data-action="applyPrintStudioPresets"]');
  if (!button || button.getAttribute("aria-busy") === "true") return;
  const settings = getPrintStudioSettings();
  const user = getCurrentAuthUser();
  button.setAttribute("aria-busy", "true");
  button.setAttribute("aria-disabled", "true");
  button.textContent = "Applying Presets…";
  _psShowPresetFeedback(overlay);
  try {
    if (typeof _gpPrintOptions === "undefined") {
      try {
        await loadDeferredFeature("gameplan-print", deferredFeatureSrc("js/gameplan-print.js"));
      } catch (error) {
        console.error("Print Studio Game Plan settings failed to load:", error);
        _psShowPresetFeedback(overlay, "Game Plan print settings could not load. Check your connection and retry Apply Presets.");
        return;
      }
    }
    const currentUser = getCurrentAuthUser();
    if (!overlay.isConnected || !overlay.classList.contains("visible") || !isActionAllowedForRole("openPrintStudio") ||
        currentUser?.username !== user?.username || currentUser?.role !== user?.role ||
        currentUser?.teamId !== user?.teamId || currentUser?.d1UserId !== user?.d1UserId) return;
    const current = getPrintStudioSettings();
    if (current.density !== settings.density || current.columns !== settings.columns) {
      _psShowPresetFeedback(overlay, "Print options changed. Select Apply Presets again to use the current choices.");
      return;
    }
    const failed = [];
    const scriptPreset = settings.density === "compact" ? "compact" : "print-match";
    if (typeof applyScriptDisplayPreset === "function" && !applyScriptDisplayPreset(scriptPreset, { notify: false })) {
      failed.push("Script");
    }
    if (typeof setCallSheetPrintOptions === "function") {
      setCallSheetPrintOptions({
        ...getCallSheetPrintOptions(),
        columns: _psColumnCount("callsheet", settings),
        margin: settings.density === "compact" ? "tight" : "normal",
        orientation: settings.density === "compact" ? "landscape" : "portrait",
        pages: "both",
      });
      if (_csFailedWrites.has(STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS)) failed.push("Call Sheet");
    }
    if (typeof _gpPrintOptions !== "undefined") {
      _gpPrintOptions = {
        ..._gpPrintOptions,
        preset: "custom",
        columns: _psColumnCount("gameplan", settings),
        showNotes: settings.density !== "compact",
        showDetail: settings.density === "comfortable",
        orientation: settings.density === "compact" ? "landscape" : "portrait",
      };
    }
    if (failed.length) {
      const label = failed.length === 1 ? "preset" : "presets";
      _psShowPresetFeedback(overlay, `Could not save the ${failed.join(" and ")} print ${label}. Retry Apply Presets.`);
    } else {
      showToast("Print Studio presets applied.", { type: "success" });
    }
    renderPrintStudio();
  } finally {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("aria-busy");
    button.textContent = "Apply Presets";
  }
}

function _psCloseAndRun(fn) {
  closePrintStudio();
  setTimeout(fn, 80);
}

function _psSelectActiveTendenciesOpponent() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  if (!gw) return false;
  let resolved =
    typeof resolveGameWeekOpponent === "function"
      ? resolveGameWeekOpponent(tendenciesOpponents, gw)
      : { opponent: null, index: null };
  if (!resolved.opponent) {
    tendenciesOpponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    resolved =
      typeof resolveGameWeekOpponent === "function"
        ? resolveGameWeekOpponent(tendenciesOpponents, gw)
        : { opponent: null, index: null };
  }
  if (!resolved.opponent) return false;
  tendenciesCurrentOpponent = resolved.index;
  tdFilters = {};
  tdSearchText = "";
  tdSortColumn = null;
  tdSortDirection = "asc";
  return true;
}

function runPrintStudioAction(action) {
  switch (action) {
    case "script-print":
      _psCloseAndRun(() => generatePDF());
      return;
    case "script-packet":
      closePrintStudio();
      showTab("script");
      setTimeout(() => openScriptPacketBuilder(), 100);
      return;
    case "script-text":
      exportScriptAsText();
      return;
    case "script-csv":
      exportScriptCSV();
      return;
    case "callsheet-print":
      _psCloseAndRun(() => printCallSheet());
      return;
    case "callsheet-csv":
      exportCallSheetCSV();
      return;
    case "wristband-print":
      _psCloseAndRun(() => printWristband());
      return;
    case "wristband-csv":
      exportWristbandCSV();
      return;
    case "gameplan-print":
      _psCloseAndRun(() => openGamePlanPrintModal());
      return;
    case "packet-preview":
      _psCloseAndRun(() => printFullGamePlan("preview"));
      return;
    case "dashboard-gameplan-print":
      _psCloseAndRun(() => printFullGamePlan());
      return;
    case "report-preview":
    case "summary-preview":
    case "scouting-print":
      if (!_psSelectActiveTendenciesOpponent()) {
        showToast("Select an active opponent before printing scouting.", { type: "warning" });
        return;
      }
      _psCloseAndRun(() => {
        if (action === "scouting-print") printTendencies();
        else previewScoutReport(action === "summary-preview" ? "summary" : "report");
      });
      return;
    case "go-script":
      closePrintStudio();
      showTab("script");
      return;
    case "go-callsheet":
      closePrintStudio();
      showTab("callsheet");
      return;
    case "go-wristband":
      closePrintStudio();
      showTab("wristband");
      return;
    case "go-gameplan":
      closePrintStudio();
      showTab("gameplan");
      return;
    case "go-tendencies":
      closePrintStudio();
      showTab("tendencies");
      return;
  }
}

function copyPrintStudioFilename(artifactId) {
  const artifact = _psArtifacts().find((item) => item.id === artifactId);
  if (!artifact) return;
  const filename = artifact.stats.filename;
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
    showToast(filename, { duration: 5000 });
    return;
  }
  navigator.clipboard
    .writeText(filename)
    .then(() => showToast("Filename copied.", { type: "success" }))
    .catch(() => showToast(filename, { duration: 5000 }));
}
