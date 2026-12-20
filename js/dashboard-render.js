// dashboard-render.js — Dashboard render helpers and HTML generators
// Extracted from dashboard.js

function _dashCategoryTextColor(hex) {
  if (!hex || typeof hex !== "string") return UI_COLORS.textWhite;
  const m = hex.replace("#", "");
  const r = parseInt(m.length === 3 ? m[0] + m[0] : m.slice(0, 2), 16);
  const g = parseInt(m.length === 3 ? m[1] + m[1] : m.slice(2, 4), 16);
  const b = parseInt(m.length === 3 ? m[2] + m[2] : m.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return UI_COLORS.textWhite;
  // Relative luminance (sRGB simplified)
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? UI_COLORS.textBlack : UI_COLORS.textWhite;
}

function _dashBuildScoutCard(label, data, opts = {}) {
  const limitFront = opts.limitFront || 3;
  const limitCov = opts.limitCov || 3;
  const fronts = (data.topFront || [])
    .slice(0, limitFront)
    .map(
      (f) =>
        `<div class="dash-scout-row"><span>Front:</span> <b>${escapeHtml(f.term)}</b> <span class="dash-scout-pct">${f.pct}%</span></div>`,
    )
    .join("");
  const covs = (data.topCoverage || [])
    .slice(0, limitCov)
    .map(
      (c) =>
        `<div class="dash-scout-row"><span>Cov:</span> <b>${escapeHtml(c.term)}</b> <span class="dash-scout-pct">${c.pct}%</span></div>`,
    )
    .join("");
  return `<div class="dash-scout-card">
    <div class="dash-scout-card-title">${escapeHtml(label)} (${data.total} plays)</div>
    <div class="dash-scout-items">
      ${fronts}
      ${covs}
      <div class="dash-scout-row"><span>Blitz Rate:</span> <b>${scoutBlitzLabel(data)}</b></div>
    </div>
  </div>`;
}

function _dashboardLoadingCard(label, cls = "") {
  return `<div class="dash-card dash-card--loading ${cls}" data-loading-state="dashboard-card">
    <div class="dash-card-icon" aria-hidden="true"><div class="dash-loading-dot"></div></div>
    <div class="dash-card-info">
      <div class="dash-card-value dash-card-value--loading"><div class="skeleton-row" aria-hidden="true"></div></div>
      <div class="dash-card-label">${escapeHtml(label)}</div>
      <div class="dash-card-sub">Restoring workspace</div>
    </div>
  </div>`;
}

function renderDashboardLoadingState(message = "Restoring dashboard...") {
  const commandEl = document.getElementById("dashCommandCenter");
  if (commandEl && !commandEl.innerHTML.trim()) {
    commandEl.innerHTML = `<div class="dash-loading-panel" data-loading-state="dashboard-command">
      <div class="dash-loading-panel__title">${escapeHtml(message)}</div>
      <div class="dash-loading-panel__grid">
        <div class="skeleton-row" aria-hidden="true"></div>
        <div class="skeleton-row" aria-hidden="true"></div>
        <div class="skeleton-row" aria-hidden="true"></div>
      </div>
    </div>`;
  }

  const cardsEl = document.getElementById("dashCards");
  if (cardsEl && !cardsEl.innerHTML.trim()) {
    cardsEl.innerHTML = [
      _dashboardLoadingCard("Plays Loaded", "dash-card-playbook"),
      _dashboardLoadingCard("On Script", "dash-card-script"),
      _dashboardLoadingCard("Wristband Cards", "dash-card-wristband"),
      _dashboardLoadingCard("Scouting Plays", "dash-card-tendencies"),
      _dashboardLoadingCard("On Call Sheet", "dash-card-callsheet"),
    ].join("");
  }

  const scheduleEl = document.getElementById("dashScheduleBody");
  if (scheduleEl && !scheduleEl.innerHTML.trim()) {
    scheduleEl.innerHTML = `<div class="dash-loading-panel" data-loading-state="dashboard-schedule">
      <div class="skeleton-row" aria-hidden="true"></div>
      <div class="skeleton-row" aria-hidden="true"></div>
    </div>`;
  }

  [
    "dashGamePlanSection",
    "dashCleanupSection",
    "dashScoutingSection",
    "dashQuickLinks",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el || el.innerHTML.trim()) return;
    el.innerHTML = `<div class="dash-loading-panel" data-loading-state="${id}">
      <div class="skeleton-row" aria-hidden="true"></div>
      <div class="skeleton-row" aria-hidden="true"></div>
    </div>`;
  });
}

function _dashFindGameWeekOpponent(gw, opponents) {
  if (!gw || !Array.isArray(opponents)) return null;
  return resolveGameWeekOpponent(opponents, gw).opponent;
}

function _dashSheetStats() {
  try {
    const sheet = callSheetNeedsInit ? _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET, {}) : callSheet;
    const counts = Object.values(sheet).map(_dashSheetCount);
    return { count: counts.reduce((sum, value) => sum + value, 0), filled: counts.filter(Boolean).length };
  } catch (error) {
    console.warn("Dashboard Call Sheet count unavailable", error);
    return { count: 0, filled: 0 };
  }
}

function _dashCountCallSheetPlays() {
  return _dashSheetStats().count;
}

function _dashSheetCount(bucket) {
  return ["left", "right"].reduce((sum, side) => sum + (Array.isArray(bucket?.[side])
    ? bucket[side].filter((p) => p && !p._blank && !p._divider).length : 0), 0);
}

function _dashGetBoardGamePlanCount() {
  return _csDraftedSource().calls.length;
}

function _dashGetScriptPlayCount() {
  return Array.isArray(script)
    ? script.filter((play) => play && !play.isSeparator && !play.isBlank).length
    : 0;
}

function _dashGetPlaybookCount() {
  return Array.isArray(plays) ? plays.length : 0;
}

function _dashGetWristbandPlayCount() {
  if (!Array.isArray(wristbandCards)) return 0;
  return countWristbandRecordPlays({
    cards: wristbandCards, wristbandColumns: wbClassicColumns,
    wristbandType: wbPlayerCardMode ? "player" : "classic",
  });
}

function _dashGetTimestamp(value) {
  if (!value) return 0;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function _dashFormatRelativeTime(value) {
  const ts = _dashGetTimestamp(value);
  if (!ts) return "";
  const ms = Date.now() - ts;
  if (ms < 0) return "";
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function _dashGetAppShellVersion() {
  const scriptEl = document.querySelector('script[src*="app.js?v="]');
  const match = String(scriptEl?.getAttribute("src") || "").match(/[?&]v=([^&]+)/);
  return match ? `v${match[1]}` : "";
}

function _dashGetCloudFreshnessTime() {
  const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
  if (!settings || typeof settings !== "object") return "";
  return (
    settings.lastPullAt ||
    settings.lastRemoteExportDate ||
    settings.lastRemoteUpdatedAt ||
    settings.lastPushAt ||
    ""
  );
}

function _dashGetScriptPlayerVersionTime(savedScript) {
  if (!savedScript) return "";
  return savedScript.playerPublishedAt || savedScript.savedAt || "";
}

function _dashRenderPlayerFreshnessStrip(featuredScript, publishedScripts = []) {
  const state = window.playerTeamRefreshState || {};
  const checking = Boolean(state.busy) || state.tone === "checking";
  const needsRetry = state.tone === "warn" || state.tone === "offline";
  if (!checking) return "";
  const label = "Checking for coach updates";
  const tone = checking ? "neutral" : needsRetry ? "warn" : "ready";
  const steps = Array.isArray(state.steps) && state.steps.length
    ? state.steps
    : [
      { label: "Coach update", status: checking ? "checking" : needsRetry ? "warn" : "ready" },
      { label: "App shell", status: checking ? "checking" : "ready" },
      { label: "Media manifest", status: checking ? "checking" : "ready" },
    ];
  const stepRows = steps.map((step) => {
    const stepStatus = step.status || "pending";
    const stepTone =
      stepStatus === "ready" ? "ready" :
        stepStatus === "warn" || stepStatus === "error" ? "warn" :
          stepStatus === "skipped" ? "neutral" : "neutral";
    const statusLabel =
      stepStatus === "ready" ? "Ready" :
        stepStatus === "warn" || stepStatus === "error" ? "Needs retry" :
          stepStatus === "skipped" ? "Queued" : "Checking";
    return `
      <div class="player-home-freshness__item player-home-freshness__item--${escapeHtml(stepTone)}">
        <span>${escapeHtml(step.label || "Update")}</span>
        <strong>${escapeHtml(statusLabel)}</strong>
      </div>`;
  }).join("");
  return `<section class="player-home-freshness" aria-label="Coach updates">
    <div class="player-home-freshness__head">
      <strong>${escapeHtml(label)}</strong>
      <span>This should only take a moment.</span>
    </div>
    <div class="player-home-freshness__grid">
      ${stepRows}
    </div>
  </section>`;
}

function _dashRenderPlayerRefreshAction(featuredScript, loadedScript) {
  const state = window.playerTeamRefreshState || {};
  const tone = state.tone || "idle";
  const busy = Boolean(state.busy);
  const needsRetry = tone === "warn" || tone === "offline";
  const waitingForPractice = state.result?.data?.status === "waiting";
  // A successful background refresh is proof, not a task. The command center
  // already shows the daily practice state, while Practice details retains a
  // deliberate manual check. Reserve this full-width card for something the
  // player actually needs to act on.
  if (!busy && !needsRetry && !waitingForPractice) return "";
  const installState =
    typeof getPlayerA2HSActionState === "function"
      ? getPlayerA2HSActionState()
      : { available: false };
  const installAction = installState.available
    ? `<button type="button" class="player-home-refresh__install" data-action="installPlayerA2HS">${escapeHtml(installState.label || "Install app")}</button>`
    : "";
  const releaseState = storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {});
  const latestCoachUpdate = state.result?.freshness?.data?.updatedAt ||
    releaseState?.updatedAt || state.result?.data?.updatedAt || "";
  const releaseRevision = String(state.result?.revision || releaseState?.revision || "").trim();
  const releaseScriptCount = Math.max(0, Number(state.result?.scriptCount ?? releaseState?.scriptCount ?? 0) || 0);
  const releaseProof = releaseRevision
    ? `Release ${releaseRevision.slice(0, 12)} · ${releaseScriptCount} ${releaseScriptCount === 1 ? "script" : "scripts"}. `
    : "Latest coach release is loaded. ";
  const checkedAt = state.updatedAt || state.result?.finishedAt || "";
  const actionClass = installAction
    ? "player-home-refresh__actions"
    : "player-home-refresh__actions player-home-refresh__actions--single";
  const title = busy
    ? "Checking for coach updates"
    : waitingForPractice
      ? "Waiting for coach to publish"
    : needsRetry
      ? tone === "offline" ? "Updates wait for connection" : "Update check paused"
      : "Practice is current";
  const body = busy
    ? "Refreshing your latest practice and quiz state."
    : waitingForPractice
      ? featuredScript || loadedScript
        ? "No current coach release was found at the last check. Previously loaded practice is still available on this device."
        : "No practice is published to your team yet. Check again after your coach posts it."
    : needsRetry
      ? tone === "offline"
        ? "Your loaded practice still works. Reconnect when you want the newest alerts."
        : "Home and Practice still work. Retry when your connection is ready."
      : `${releaseProof}${latestCoachUpdate ? `Published ${_dashFormatRelativeTime(latestCoachUpdate) || "recently"}. ` : ""}${checkedAt ? `Checked ${_dashFormatRelativeTime(checkedAt) || "just now"}.` : "Check now before practice if you need to confirm."}`;
  return `<section class="player-home-refresh player-home-refresh--${escapeAttr(tone)}" aria-label="Coach updates">
    <div class="player-home-refresh__copy">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(body)}</span>
    </div>
    <div class="${actionClass}">
      ${installAction}
      ${navigator.onLine === false ? "" : `<button type="button" class="player-home-refresh__btn" data-action="refreshPlayerTeamApp"${busy ? ' aria-disabled="true"' : ""}>
        ${escapeHtml(busy ? "Checking..." : needsRetry ? "Retry" : "Check now")}
      </button>`}
    </div>
  </section>`;
}

function _dashFormatDiagnosticDate(value) {
  const ts = _dashGetTimestamp(value);
  if (!ts) return "Not recorded";
  const rel = _dashFormatRelativeTime(value);
  const absolute = new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return rel ? `${absolute} (${rel})` : absolute;
}

function _dashLatestPlayerPublish(savedScripts = []) {
  const ledger = typeof getPublishActivityLog === "function" ? getPublishActivityLog() : [];
  const latestLedger = (Array.isArray(ledger) ? ledger : [])
    .filter((entry) =>
      entry &&
      entry.result !== "failed" &&
      Array.isArray(entry.domains) &&
      entry.domains.some((domain) => ["scripts", "diagrams", "clips", "quizzes", "signals"].includes(String(domain))),
    )
    .sort((a, b) => _dashGetTimestamp(b.timestamp) - _dashGetTimestamp(a.timestamp))[0];
  if (latestLedger) {
    return {
      kind: "Ledger",
      label: latestLedger.summary || (latestLedger.domains || []).join(", ") || "Player publish",
      updatedAt: latestLedger.timestamp || "",
    };
  }
  const scriptLatest = (Array.isArray(savedScripts) ? savedScripts : [])
    .filter((savedScript) => savedScript?.playerVisible)
    .map((savedScript) => ({
      kind: "Script",
      label: savedScript.name || "Practice script",
      updatedAt: savedScript.playerPublishedAt || savedScript.savedAt || "",
    }));
  const publishStatus = typeof getPlayerPublishStatus === "function"
    ? getPlayerPublishStatus()
    : storageManager.get(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {});
  const mediaLatest = Object.entries(
    publishStatus && typeof publishStatus === "object" ? publishStatus : {},
  ).map(([kind, entry]) => ({
    kind: kind.charAt(0).toUpperCase() + kind.slice(1),
    label: entry?.label || kind,
    updatedAt: entry?.updatedAt || "",
  }));
  return [...scriptLatest, ...mediaLatest]
    .filter((entry) => _dashGetTimestamp(entry.updatedAt))
    .sort((a, b) => _dashGetTimestamp(b.updatedAt) - _dashGetTimestamp(a.updatedAt))[0] || null;
}

function _dashDiagnosticItem(label, value, detail = "", tone = "") {
  return `<div class="dash-diagnostic-item${tone ? ` dash-diagnostic-item--${escapeAttr(tone)}` : ""}">
    <span>${escapeHtml(label)}</span>
    <strong>${escapeHtml(value)}</strong>
    ${detail ? `<small>${escapeHtml(detail)}</small>` : ""}
  </div>`;
}

function _dashGetPlayerBootstrapDiagnostic() {
  const state = window.playerTeamRefreshState || {};
  const result = state.result || {};
  const steps = Array.isArray(state.steps) && state.steps.length
    ? state.steps
    : Array.isArray(result.steps) ? result.steps : [];
  if (!steps.length && !result.status) {
    return {
      value: "Not run yet",
      detail: "Player bootstrap has not reported on this device.",
      tone: "warn",
    };
  }
  const warnCount = steps.filter((step) => step.status === "warn" || step.status === "error").length;
  const checkingCount = steps.filter((step) => step.status === "checking" || step.status === "pending").length;
  const readyCount = steps.filter((step) => step.status === "ready").length;
  const freshness = result.freshness && typeof result.freshness === "object" ? result.freshness : {};
  const domains = Object.entries(freshness)
    .filter(([, entry]) => entry && typeof entry === "object")
    .map(([key, entry]) => `${key}:${entry.status || "checked"}`);
  const value = state.busy || result.status === "checking"
    ? "Checking"
    : warnCount ? "Needs review" : "Ready";
  const detailParts = [
    `${readyCount}/${steps.length || readyCount} steps ready`,
    domains.length ? domains.join(", ") : "",
    result.finishedAt ? `finished ${_dashFormatDiagnosticDate(result.finishedAt)}` : "",
  ].filter(Boolean);
  return {
    value,
    detail: detailParts.join(" | "),
    tone: warnCount ? "warn" : checkingCount ? "neutral" : "ready",
  };
}

function renderAdminDiagnosticsTile() {
  const section = document.getElementById("dashDiagnosticsSection");
  if (!section) return;
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (user?.role !== "admin") {
    section.hidden = true;
    section.innerHTML = "";
    return;
  }
  section.hidden = false;
  const cloud = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}) || {};
  const savedScripts = typeof getSavedScripts === "function"
    ? getSavedScripts({ repair: false })
    : storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
  const latestPublish = _dashLatestPlayerPublish(savedScripts);
  const appVersion = _dashGetAppShellVersion() || "Unknown";
  const serviceWorkerSupported = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const controllerState = serviceWorkerSupported
    ? (navigator.serviceWorker.controller ? "Active" : "Not controlling")
    : "Unsupported";
  const cloudDetail = [
    cloud.lastRemoteExportDate ? `remote ${_dashFormatDiagnosticDate(cloud.lastRemoteExportDate)}` : "",
    cloud.lastRemoteUpdatedAt ? `updated ${_dashFormatDiagnosticDate(cloud.lastRemoteUpdatedAt)}` : "",
  ].filter(Boolean).join(" | ");
  const bootstrapDiagnostic = _dashGetPlayerBootstrapDiagnostic();
  section.innerHTML = `
    <div class="dash-diagnostics-card">
      <div class="dash-diagnostics-head">
        <div>
          <span>Admin diagnostics</span>
          <h3>Player update health</h3>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-action="renderAdminDiagnosticsTile">
          Refresh
        </button>
      </div>
      <div class="dash-diagnostics-grid">
        ${_dashDiagnosticItem("App cache", appVersion, "Current loaded asset version", appVersion === "Unknown" ? "warn" : "ready")}
        ${_dashDiagnosticItem("Service worker", controllerState, "Checking registration...", controllerState === "Active" ? "ready" : "warn")}
        ${_dashDiagnosticItem("Last recovery update", _dashFormatDiagnosticDate(cloud.lastPullAt), cloudDetail || "No recovery update recorded on this device", cloud.lastPullAt ? "ready" : "warn")}
        ${_dashDiagnosticItem("Player bootstrap", bootstrapDiagnostic.value, bootstrapDiagnostic.detail, bootstrapDiagnostic.tone)}
        ${_dashDiagnosticItem(
    "Last player publish",
    latestPublish ? _dashFormatDiagnosticDate(latestPublish.updatedAt) : "Not recorded",
    latestPublish ? `${latestPublish.kind}: ${latestPublish.label}` : "Publish a script, diagram, clip, or quiz source to populate this.",
    latestPublish ? "ready" : "warn",
  )}
      </div>
    </div>
  `;
  _dashUpdateServiceWorkerDiagnostics();
}

function renderTeamWorkspacePullSummary() {
  const section = document.getElementById("teamWorkspacePullSummary");
  if (!section) return;
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (user?.role === "player") {
    section.hidden = true;
    section.innerHTML = "";
    return;
  }
  const summary = typeof getTeamWorkspacePullSummary === "function"
    ? getTeamWorkspacePullSummary()
    : null;
  if (!summary || !summary.counts) {
    section.hidden = true;
    section.innerHTML = "";
    return;
  }

  const counts = summary.counts || {};
  const countItems = [
    ["Playbook", counts.playbook || 0],
    ["Scripts", counts.scripts || 0],
    ["Call sheet", counts.callSheets || 0],
    ["Wristbands", counts.wristbands || 0],
    ["Game plans", counts.gamePlans || 0],
    ["Diagrams", counts.diagrams || 0],
    ["Clips", counts.clips || 0],
    ["Player data", counts.playerData || 0],
  ];
  const dateText = summary.exportDate || summary.updatedAt
    ? _dashFormatDiagnosticDate(summary.exportDate || summary.updatedAt)
    : "Not recorded";
  const updatedText = summary.pulledAt ? _dashFormatDiagnosticDate(summary.pulledAt) : "";
  const sizeText = summary.size && storageManager?.formatBytes
    ? storageManager.formatBytes(summary.size)
    : "";

  section.hidden = false;
  section.innerHTML = `
    <div class="team-workspace-summary-card">
      <div class="team-workspace-summary-head">
        <div>
          <span>Team Workspace Update</span>
          <h3>This device was updated</h3>
              <p>${escapeHtml(dateText)}${updatedText ? ` • updated ${escapeHtml(updatedText)}` : ""}${sizeText ? ` • ${escapeHtml(sizeText)}` : ""}</p>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-action="dismissTeamWorkspacePullSummary">
          Dismiss
        </button>
      </div>
      <div class="team-workspace-summary-grid">
        ${countItems.map(([label, count]) => `
          <div class="team-workspace-summary-item">
            <strong>${escapeHtml(String(count))}</strong>
            <span>${escapeHtml(label)}</span>
          </div>
        `).join("")}
      </div>
      ${summary.imageWarning ? `<p class="team-workspace-summary-warning">${escapeHtml(summary.imageWarning)}</p>` : ""}
    </div>
  `;
}

function renderTeamPublishLedgerSummary() {
  const section = document.getElementById("teamPublishLedgerSummary");
  if (!section) return;
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (user?.role === "player") {
    section.hidden = true;
    section.innerHTML = "";
    return;
  }
  const latest = typeof getLatestPublishActivity === "function"
    ? getLatestPublishActivity()
    : (storageManager.get(STORAGE_KEYS.PUBLISH_ACTIVITY_LOG, [])[0] || null);
  if (!latest) {
    section.hidden = false;
    section.innerHTML = `
      <div class="team-publish-ledger-card">
        <div class="team-publish-ledger-head">
          <div>
            <span>Latest Published Workspace</span>
            <h3>No publish recorded</h3>
            <p>The save status and publish readiness surfaces create the first team workspace version.</p>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" data-action="openCloudSyncModal" data-auth-admin-only="true">
            Recovery Tools
          </button>
        </div>
      </div>`;
    return;
  }
  const needsAttention = latest.result !== "success";
  const partial = latest.result === "partial";
  const status = partial ? "Published with gaps" : needsAttention ? "Needs retry" : "Ready for players";
  const releaseCaption = partial ? "Review domain" : needsAttention ? "Failed domain" : "Player release";
  const domains = Array.isArray(latest.domains) && latest.domains.length
    ? latest.domains.join(", ")
    : latest.failedDomain || "workspace";
  const releaseRevision = String(latest.releaseRevision || "").trim();
  const releaseScripts = Math.max(0, Number(latest.releaseScriptCount || 0) || 0);
  const releaseDiagrams = Math.max(0, Number(latest.releaseDiagramCount || 0) || 0);
  const releaseLabel = releaseRevision
    ? `${releaseRevision.slice(0, 12)} · ${releaseScripts} ${releaseScripts === 1 ? "script" : "scripts"}`
    : "Not confirmed";
  section.hidden = false;
  section.innerHTML = `
    <div class="team-publish-ledger-card${needsAttention ? " team-publish-ledger-card--failed" : ""}">
      <div class="team-publish-ledger-head">
        <div>
          <span>Latest Published Workspace</span>
          <h3>${escapeHtml(latest.versionId || "Published version")}</h3>
          <p>${escapeHtml(`${status} · ${_dashFormatDiagnosticDate(latest.timestamp)}`)}</p>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-action="openCloudSyncModal" data-auth-admin-only="true">
          Recovery Tools
        </button>
      </div>
      <div class="team-publish-ledger-grid">
        <div class="team-publish-ledger-item">
          <strong>${escapeHtml(latest.actor || "Coach")}</strong>
          <span>Published by</span>
        </div>
        <div class="team-publish-ledger-item">
          <strong>${escapeHtml(needsAttention ? latest.failedDomain || "workspace" : releaseLabel)}</strong>
          <span>${escapeHtml(releaseCaption)}</span>
        </div>
        <div class="team-publish-ledger-item team-publish-ledger-item--wide">
          <strong>${escapeHtml(needsAttention ? domains : `${domains}${releaseDiagrams ? ` · ${releaseDiagrams} diagrams` : ""}`)}</strong>
          <span>${escapeHtml(needsAttention ? "Domains" : "Published content")}</span>
        </div>
      </div>
      ${needsAttention && latest.retryAction ? `<p class="team-publish-ledger-warning">${escapeHtml(latest.retryAction)}</p>` : ""}
    </div>`;
}

async function _dashUpdateServiceWorkerDiagnostics() {
  const section = document.getElementById("dashDiagnosticsSection");
  if (!section || section.hidden) return;
  const item = [...section.querySelectorAll(".dash-diagnostic-item")]
    .find((el) => el.querySelector("span")?.textContent === "Service worker");
  if (!item) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    item.querySelector("strong").textContent = "Unsupported";
    item.querySelector("small").textContent = "Browser does not support service workers.";
    item.classList.add("dash-diagnostic-item--warn");
    return;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration("./");
    const state = reg?.waiting
      ? "Update waiting"
      : reg?.installing
        ? "Installing"
        : reg?.active
          ? "Active"
          : "Registered";
    const detail = [
      navigator.serviceWorker.controller ? "controlling page" : "not controlling page",
      reg?.waiting ? "new version ready" : "",
      reg?.active?.state ? `worker ${reg.active.state}` : "",
    ].filter(Boolean).join(" | ");
    item.querySelector("strong").textContent = state;
    item.querySelector("small").textContent = detail || "Registration found.";
    item.classList.toggle("dash-diagnostic-item--ready", state === "Active");
    item.classList.toggle("dash-diagnostic-item--warn", state !== "Active");
  } catch (err) {
    item.querySelector("strong").textContent = "Check failed";
    item.querySelector("small").textContent = err?.message || "Could not inspect service worker.";
    item.classList.add("dash-diagnostic-item--warn");
  }
}

function _dashBuildActivityFeed(gw) {
  const events = [];

  const addDraftEvent = (key, icon, label, detailFn) => {
    const draft = storageManager.get(key, null);
    if (!draft) return;
    const ts = typeof getDraftTimestamp === "function" ? getDraftTimestamp(draft) : 0;
    if (!ts || (typeof isDraftExpired === "function" && isDraftExpired(draft))) return;
    events.push({ icon, label, detail: detailFn ? detailFn(draft) : "", ts, tab: null });
  };

  // Script draft
  const scriptDraft = storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT, null);
  if (scriptDraft) {
    const ts = typeof getDraftTimestamp === "function" ? getDraftTimestamp(scriptDraft) : 0;
    if (ts && !(typeof isDraftExpired === "function" && isDraftExpired(scriptDraft))) {
      const count = Array.isArray(scriptDraft.plays)
        ? scriptDraft.plays.filter((p) => !p?.isSeparator).length : 0;
      events.push({ icon: "clipboard-list", label: "Script updated", detail: count ? `${count} plays` : "", ts, tab: "script" });
    }
  }

  // Wristband draft
  const wbDraft = storageManager.get(STORAGE_KEYS.WRISTBAND_DRAFT, null);
  if (wbDraft) {
    const ts = typeof getDraftTimestamp === "function" ? getDraftTimestamp(wbDraft) : 0;
    if (ts && !(typeof isDraftExpired === "function" && isDraftExpired(wbDraft))) {
      const count = _dashCountDraftWristbandPlays(wbDraft);
      events.push({ icon: "paperclip", label: "Wristband updated", detail: count ? `${count} calls` : "", ts, tab: "wristband" });
    }
  }

  // Call sheet draft
  const csDraft = storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null);
  if (csDraft) {
    const ts = typeof getDraftTimestamp === "function" ? getDraftTimestamp(csDraft) : 0;
    if (ts && !(typeof isDraftExpired === "function" && isDraftExpired(csDraft))) {
      const count = _dashCountDraftCallSheetPlays(csDraft);
      events.push({ icon: "file", label: "Call Sheet updated", detail: count ? `${count} plays` : "", ts, tab: "callsheet" });
    }
  }

  // Tendencies draft
  const tdDraft = storageManager.get(STORAGE_KEYS.TENDENCIES_DRAFT, null);
  if (tdDraft) {
    const ts = typeof getDraftTimestamp === "function" ? getDraftTimestamp(tdDraft) : 0;
    if (ts && !(typeof isDraftExpired === "function" && isDraftExpired(tdDraft))) {
      events.push({ icon: "search", label: "Scouting draft started", detail: "", ts, tab: "tendencies" });
    }
  }

  // Latest saved script
  const savedScripts = typeof getSavedScripts === "function"
    ? getSavedScripts({ repair: false })
    : storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
  const latestScript = _dashGetLatestSaved(savedScripts);
  if (latestScript) {
    const ts = _dashGetTimestamp(latestScript.savedAt);
    if (ts) events.push({ icon: "device-floppy", label: "Script saved", detail: latestScript.name || "Untitled", ts, tab: "script" });
  }

  // Latest saved wristband
  const savedWB = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  const latestWB = _dashGetLatestSaved(savedWB);
  if (latestWB) {
    const ts = _dashGetTimestamp(latestWB.savedAt);
    if (ts) events.push({ icon: "device-floppy", label: "Wristband saved", detail: latestWB.title || "Untitled", ts, tab: "wristband" });
  }

  // Latest game plan snapshot for this week
  const snapshots = _dashGetGamePlanSnapshotsForWeek(gw);
  const latestSnap = _dashGetLatestSaved(snapshots);
  if (latestSnap) {
    const ts = _dashGetTimestamp(latestSnap.savedAt);
    if (ts) events.push({ icon: "target", label: "Game Plan saved", detail: latestSnap.name || "Untitled", ts, tab: "gameplan" });
  }

  events.sort((a, b) => b.ts - a.ts);
  return events.slice(0, 6);
}

function _dashBuildActivityItem(event) {
  const timeLabel = event.ts
    ? new Date(event.ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "";
  const actionAttr = event.tab ? `data-action="continueToModule" data-arg="${escapeHtml(event.tab)}"` : "";
  const tag = event.tab ? "button" : "div";
  const typeAttr = event.tab ? 'type="button"' : "";
  return `
    <li class="dash-activity-item">
      <${tag} class="dash-activity-row${event.tab ? " dash-activity-link" : ""}" ${actionAttr} ${typeAttr}>
        <span class="dash-activity-icon" aria-hidden="true">${communicationIcon(event.icon)}</span>
        <span class="dash-activity-label">${escapeHtml(event.label)}</span>
        ${event.detail ? `<span class="dash-activity-detail">${escapeHtml(event.detail)}</span>` : ""}
        <span class="dash-activity-time">${escapeHtml(timeLabel)}</span>
      </${tag}>
    </li>`;
}

function _dashFormatSavedAge(value) {
  const timestamp = _dashGetTimestamp(value);
  if (!timestamp) return "no saved date";
  const ageMs = Date.now() - timestamp;
  if (ageMs < 60 * 60 * 1000) return "saved this hour";
  const days = Math.max(1, Math.round(ageMs / (24 * 60 * 60 * 1000)));
  return `saved ${days} day${days === 1 ? "" : "s"} ago`;
}

function _dashIsStaleSavedAt(value) {
  const timestamp = _dashGetTimestamp(value);
  if (!timestamp) return true;
  return Date.now() - timestamp > DASH_STALE_ARTIFACT_MS;
}

function _dashGetLatestSaved(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return items.reduce((latest, item) => {
    if (!latest) return item;
    return _dashGetTimestamp(item?.savedAt) >= _dashGetTimestamp(latest?.savedAt)
      ? item
      : latest;
  }, null);
}

function _dashCountSavedWristbandPlays(record) {
  if (!record) return 0;
  const cards = Array.isArray(record.cards)
    ? record.cards
    : Array.isArray(record.data)
      ? [{ data: record.data }]
      : [];
  return cards.reduce((sum, card) => {
    const cells = Array.isArray(card?.data) ? card.data : [];
    return sum + cells.filter((play) => play !== null && play !== undefined).length;
  }, 0);
}

function _dashCountGamePlanSnapshotPlays(snapshot) {
  const assignments = snapshot?.board?.assignments || {};
  return Object.values(assignments).reduce(
    (sum, assigned) => sum + (Array.isArray(assigned) ? assigned.length : 0),
    0,
  );
}

function _dashCountDraftWristbandPlays(draft) {
  if (!draft) return 0;
  return _dashCountSavedWristbandPlays(draft);
}

function _dashCountDraftCallSheetPlays(draft) {
  const sheet = draft?.callSheet || {};
  return Object.values(sheet).reduce(
    (sum, data) =>
      sum +
      (Array.isArray(data?.left) ? data.left.length : 0) +
      (Array.isArray(data?.right) ? data.right.length : 0),
    0,
  );
}

function _dashGetFreshDraft(storageKey) {
  const draft = storageManager.get(storageKey, null);
  if (!draft || typeof draft !== "object") return null;
  if (typeof isDraftExpired === "function" && isDraftExpired(draft)) return null;
  return draft;
}

function _dashGetGamePlanSnapshotsForWeek(gw) {
  const all = typeof _gpLoadAllSnapshots === "function"
    ? _gpLoadAllSnapshots()
    : storageManager.get(STORAGE_KEYS.GAME_PLAN_SNAPSHOTS, {});
  const key = gw?.opponentName || "__unassigned__";
  return Array.isArray(all?.[key]) ? all[key] : [];
}

function _dashFindScheduleGame(gw, schedule) {
  if (!gw?.opponentName || !Array.isArray(schedule)) return null;
  const opp = String(gw.opponentName || "").toLowerCase().trim();
  const week = String(gw.weekLabel || "").toLowerCase().trim();
  return schedule.find((game) => {
    const gameOpp = String(game?.opponent || "").toLowerCase().trim();
    const gameWeek = String(game?.week || "").toLowerCase().trim();
    if (week) return gameOpp === opp && gameWeek === week;
    return gameOpp === opp;
  }) || null;
}

function _dashBuildGameWeekMetrics(gw, opponents) {
  const opponent = _dashFindGameWeekOpponent(gw, opponents);
  const schedule = typeof getSchedule === "function" ? getSchedule() : [];
  const activeGame = _dashFindScheduleGame(gw, schedule);
  const playbookCount = _dashGetPlaybookCount();
  const scoutCount = opponent?.plays?.length || 0;
  const taggedPlanCount = gw.opponentName ? (getGamePlanTags()[gw.opponentName] || []).length : 0;
  const boardPlanCount = _dashGetBoardGamePlanCount();
  const scriptCount = _dashGetScriptPlayCount();
  const wristbandCount = _dashGetWristbandPlayCount();
  const callSheetCount = _dashCountCallSheetPlays();
  const notesReady = Boolean(String(gw.notes || "").trim());
  const checklist = _dashBuildPrepChecklist({
    playbookCount, scoutCount, taggedPlanCount, boardPlanCount, scriptCount,
    wristbandCount, callSheetCount, notesReady,
  }, gw);
  const readyCount = checklist.filter((item) => item.done).length;
  const readiness = Math.round((readyCount / checklist.length) * 100);
  let status = "Needs setup";
  if (readiness >= 85) status = "Ready";
  else if (readiness >= 50) status = "In progress";
  return {
    opponent,
    schedule,
    activeGame,
    playbookCount,
    scoutCount,
    taggedPlanCount,
    boardPlanCount,
    scriptCount,
    wristbandCount,
    callSheetCount,
    notesReady,
    checklist,
    readiness,
    status,
  };
}

function _dashStatusClass(readiness) {
  if (readiness >= 85) return "is-ready";
  if (readiness >= 50) return "is-progress";
  return "is-setup";
}

function _dashMetricStatus(value) {
  return value > 0 ? "is-good" : "is-empty";
}

function _dashBuildActionAttrs(action, arg) {
  if (!action) return "";
  const dataArg = arg !== undefined ? ` data-arg="${escapeHtml(arg)}"` : "";
  return ` data-action="${escapeHtml(action)}"${dataArg}`;
}

function _dashBuildPrepChecklist(metrics, gw) {
  const gamePlanCount = metrics.boardPlanCount;
  return [
    {
      label: "Playbook loaded",
      detail: `${metrics.playbookCount} play${metrics.playbookCount === 1 ? "" : "s"} available`,
      done: metrics.playbookCount > 0,
      action: metrics.playbookCount > 0 ? "showTab" : "showUpload",
      arg: metrics.playbookCount > 0 ? "playbook" : undefined,
    },
    {
      label: "Opponent selected",
      detail: gw.opponentName || "Choose this week's opponent",
      done: Boolean(gw.opponentName),
      action: "focusDashOpponentSelect",
    },
    {
      label: "Scouting charted",
      detail: `${metrics.scoutCount} tendency play${metrics.scoutCount === 1 ? "" : "s"}`,
      done: metrics.scoutCount > 0,
      action: "continueToModule",
      arg: "tendencies",
    },
    {
      label: "Game plan built",
      detail: `${metrics.taggedPlanCount} tagged / ${metrics.boardPlanCount} board call${metrics.boardPlanCount === 1 ? "" : "s"}`,
      done: gamePlanCount > 0,
      action: "showTab",
      arg: "gameplan",
    },
    {
      label: "Practice script ready",
      detail: `${metrics.scriptCount} script call${metrics.scriptCount === 1 ? "" : "s"}`,
      done: metrics.scriptCount > 0,
      action: "showTab",
      arg: "script",
    },
    {
      label: "Wristband ready",
      detail: `${metrics.wristbandCount} wristband call${metrics.wristbandCount === 1 ? "" : "s"}`,
      done: metrics.wristbandCount > 0,
      action: "showTab",
      arg: "wristband",
    },
    {
      label: "Call sheet filled",
      detail: `${metrics.callSheetCount} sheet call${metrics.callSheetCount === 1 ? "" : "s"}`,
      done: metrics.callSheetCount > 0,
      action: "showTab",
      arg: "callsheet",
    },
    {
      label: "Notes captured",
      detail: metrics.notesReady ? "Game-week notes added" : "Add matchup notes",
      done: metrics.notesReady,
      action: "focusMobileCoachNotes",
    },
  ];
}

function _dashBuildPrepChecklistItem(item) {
  const action = _dashBuildActionAttrs(item.action, item.arg);
  return `<button class="dash-prep-item ${item.done ? "is-done" : "is-open"}" type="button"${action}>
    <span class="sr-only">${item.done ? "Complete" : "Open"}</span>
    <span class="dash-prep-status" aria-hidden="true">${item.done ? communicationIcon("check") : ""}</span>
    <span class="dash-prep-copy">
      <span class="dash-prep-label">${escapeHtml(item.label)}</span>
      <span class="dash-prep-detail">${escapeHtml(item.detail)}</span>
    </span>
  </button>`;
}

function _dashIntegrityCard(report) {
  if (!report) return "";
  const counts = new Map();
  for (const row of report.rows) counts.set(row.kind, (counts.get(row.kind) || 0) + 1);
  const total = report.rows.length;
  const status = report.skipped.length ? "Incomplete" : total ? total + " to review"
    : report.checked || report.sources ? "All clear" : "No calls";
  return `<section id="dashIntegrityCard" class="dash-review-card" aria-labelledby="dashIntegrityHeading">
    <div class="dash-review-head"><h4 id="dashIntegrityHeading">${communicationIcon("shield-check")} Data integrity</h4>
      <span class="dash-review-state${total || report.skipped.length ? " has-issues" : ""}">${status}</span></div>
    <p>${report.sources} Playbook rows · ${report.checked} working copies checked</p>
    ${Object.entries(DASH_INTEGRITY_KINDS).map(([key, [label, icon]]) => `
      <button class="dash-issue-row" data-action="openDashIntegrity" data-arg="${key}">
        ${communicationIcon(icon)}<span>${label}</span><b class="${counts.has(key) ? "has-issues" : ""}">${counts.get(key) || 0}</b>
        ${communicationIcon("chevron-right")}
      </button>`).join("")}
    <button class="dash-review-link" data-action="openDashIntegrity">View full report ${communicationIcon("arrow-right")}</button>
  </section>`;
}


function _dashBuildActionQueue(metrics, gw) {
  const items = [];
  const scriptDraft = _dashGetFreshDraft(STORAGE_KEYS.SCRIPT_DRAFT);
  const scriptDraftCount = Array.isArray(scriptDraft?.plays)
    ? scriptDraft.plays.filter((item) => !item?.isSeparator).length
    : 0;
  if (scriptDraftCount > 0) {
    items.push({
      label: "Finish script draft",
      detail: `${scriptDraft.name || "Untitled script"} • ${scriptDraftCount} calls • ${formatDraftSavedAt(scriptDraft)}`,
      level: "open",
      action: "showTab",
      arg: "script",
    });
  }

  const wristbandDraft = _dashGetFreshDraft(STORAGE_KEYS.WRISTBAND_DRAFT);
  const wristbandDraftCount = _dashCountDraftWristbandPlays(wristbandDraft);
  if (wristbandDraftCount > 0) {
    items.push({
      label: "Finish wristband draft",
      detail: `${wristbandDraftCount} calls • ${formatDraftSavedAt(wristbandDraft)}`,
      level: "open",
      action: "showTab",
      arg: "wristband",
    });
  }

  const callSheetDraft = _dashGetFreshDraft(STORAGE_KEYS.CALLSHEET_DRAFT);
  const callSheetDraftCount = _dashCountDraftCallSheetPlays(callSheetDraft);
  if (callSheetDraftCount > 0) {
    items.push({
      label: "Review call sheet draft",
      detail: `${callSheetDraftCount} calls • ${formatDraftSavedAt(callSheetDraft)}`,
      level: "open",
      action: "showTab",
      arg: "callsheet",
    });
  }

  const tendenciesDraft = _dashGetFreshDraft(STORAGE_KEYS.TENDENCIES_DRAFT);
  const tendencyFieldCount = tendenciesDraft?.play
    ? Object.values(tendenciesDraft.play).filter((value) => value && String(value).trim()).length
    : 0;
  if (tendencyFieldCount > 0) {
    items.push({
      label: "Finish scouting draft",
      detail: `${tendencyFieldCount} fields started • ${formatDraftSavedAt(tendenciesDraft)}`,
      level: "open",
      action: "showTab",
      arg: "tendencies",
    });
  }

  if (typeof scriptDirty !== "undefined" && scriptDirty && metrics.scriptCount > 0) {
    items.push({
      label: "Save current script",
      detail: `${metrics.scriptCount} calls have unsaved changes`,
      level: "open",
      action: "showTab",
      arg: "script",
    });
  }

  if (typeof wristbandDirty !== "undefined" && wristbandDirty && metrics.wristbandCount > 0) {
    items.push({
      label: "Save current wristband",
      detail: `${metrics.wristbandCount} calls have unsaved changes`,
      level: "open",
      action: "showTab",
      arg: "wristband",
    });
  }

  const savedScripts = typeof getSavedScripts === "function"
    ? getSavedScripts({ repair: false })
    : storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
  const latestScript = _dashGetLatestSaved(savedScripts);
  if (latestScript && _dashIsStaleSavedAt(latestScript.savedAt)) {
    items.push({
      label: "Old saved script",
      detail: `${latestScript.name || "Saved script"} • ${_dashFormatSavedAge(latestScript.savedAt)}`,
      level: "stale",
      action: "showTab",
      arg: "script",
    });
  }

  const savedWristbands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  const latestWristband = _dashGetLatestSaved(savedWristbands);
  if (latestWristband && _dashIsStaleSavedAt(latestWristband.savedAt)) {
    items.push({
      label: "Old saved wristband",
      detail: `${latestWristband.title || "Saved wristband"} • ${_dashCountSavedWristbandPlays(latestWristband)} calls • ${_dashFormatSavedAge(latestWristband.savedAt)}`,
      level: "stale",
      action: "showTab",
      arg: "wristband",
    });
  }

  const snapshots = _dashGetGamePlanSnapshotsForWeek(gw);
  const latestSnapshot = _dashGetLatestSaved(snapshots);
  if (latestSnapshot && _dashIsStaleSavedAt(latestSnapshot.savedAt)) {
    items.push({
      label: "Old saved game plan",
      detail: `${latestSnapshot.name || "Saved plan"} • ${_dashCountGamePlanSnapshotPlays(latestSnapshot)} calls • ${_dashFormatSavedAge(latestSnapshot.savedAt)}`,
      level: "stale",
      action: "showTab",
      arg: "gameplan",
    });
  }

  const templates = storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES, []);
  const latestTemplate = _dashGetLatestSaved(templates);
  if (latestTemplate && _dashIsStaleSavedAt(latestTemplate.savedAt)) {
    items.push({
      label: "Old call sheet template",
      detail: `${latestTemplate.name || "Saved template"} • ${latestTemplate.playCount || 0} calls • ${_dashFormatSavedAge(latestTemplate.savedAt)}`,
      level: "stale",
      action: "showTab",
      arg: "callsheet",
    });
  }

  if (items.length === 0) {
    items.push({
      label: "No unfinished or stale artifacts",
      detail: "Drafts and saved weekly materials look current",
      level: "clean",
      action: "showStorageInfo",
    });
  }
  return items.slice(0, 6);
}

function _dashBuildActionQueueItem(item) {
  const action = _dashBuildActionAttrs(item.action, item.arg);
  const marker = item.level === "clean" ? "✓" : item.level === "stale" ? "!" : "↗";
  return `<button class="dash-action-item is-${escapeHtml(item.level)}" type="button"${action}>
    <span class="dash-action-marker" aria-hidden="true">${marker}</span>
    <span class="dash-action-copy">
      <span class="dash-action-label">${escapeHtml(item.label)}</span>
      <span class="dash-action-detail">${escapeHtml(item.detail)}</span>
    </span>
  </button>`;
}

function _dashTruncateText(value, maxLength = 140) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3).trim()}...`;
}

function _dashBuildInstallPriorities() {
  const report = typeof generateSmartInstallReport === "function"
    ? generateSmartInstallReport()
    : null;
  if (!report) {
    return {
      summary: "No playbook loaded",
      priorities: [],
      readyCount: 0,
      nearCount: 0,
    };
  }
  return {
    summary: `${report.totalGameReady || 0} ready / ${report.totalNearReady || 0} near-ready`,
    priorities: (report.topInstalls || []).slice(0, 3),
    readyCount: report.totalGameReady || 0,
    nearCount: report.totalNearReady || 0,
  };
}

function _dashBuildWeeklyFocus(gw) {
  const notes = String(gw?.notes || "").trim();
  const install = _dashBuildInstallPriorities();
  return {
    notes,
    notesPreview: notes ? _dashTruncateText(notes, 180) : "No weekly notes yet.",
    install,
  };
}

function _dashBuildInstallPriorityRows(priorities) {
  if (!Array.isArray(priorities) || priorities.length === 0) {
    return `<button class="dash-focus-priority is-empty" type="button" data-action="showTab" data-arg="installation">
      <span class="dash-focus-rank">-</span>
      <span class="dash-focus-priority-copy">
        <span class="dash-focus-priority-name">No install priorities</span>
        <span class="dash-focus-priority-detail">Open Installation after loading a playbook.</span>
      </span>
    </button>`;
  }
  return priorities
    .map((priority, idx) => {
      const impact = [];
      if (priority.wouldUnlock > 0) {
        impact.push(`${priority.wouldUnlock} unlock`);
      }
      if (priority.clusterPlays > 0) {
        impact.push(`${priority.clusterPlays} near-ready`);
      }
      if (priority.breadth > 0) {
        impact.push(`${priority.breadth} plays`);
      }
      return `<button class="dash-focus-priority" type="button" data-action="showTab" data-arg="installation">
        <span class="dash-focus-rank">${idx + 1}</span>
        <span class="dash-focus-priority-copy">
          <span class="dash-focus-priority-name">${escapeHtml(priority.value)}</span>
          <span class="dash-focus-priority-detail">${escapeHtml(priority.categoryLabel)}${impact.length ? ` - ${escapeHtml(impact.join(" / "))}` : ""}</span>
        </span>
      </button>`;
    })
    .join("");
}

function _dashBuildMobileCoachReminderAttrs(reminder) {
  if (!reminder?.action) return "";
  const action = escapeHtml(reminder.action);
  const arg = reminder.arg !== undefined ? ` data-arg="${escapeHtml(reminder.arg)}"` : "";
  return ` data-action="${action}"${arg}`;
}

function _dashBuildMobileCoachReminders(gw, metrics) {
  const reminders = [];
  if (!gw.opponentName) {
    reminders.push({
      label: "Select active opponent",
      detail: "Game week setup",
      action: "focusDashOpponentSelect",
      level: "warn",
    });
  } else if (metrics.scoutCount === 0) {
    reminders.push({
      label: "Chart opponent tendencies",
      detail: gw.opponentName,
      action: "showTab",
      arg: "tendencies",
      level: "warn",
    });
  }

  if (gw.opponentName && metrics.gamePlanCount === 0) {
    reminders.push({
      label: "Tag game-plan calls",
      detail: "No calls tied to opponent",
      action: "showTab",
      arg: "gameplan",
      level: "warn",
    });
  }

  if (metrics.scriptCount === 0) {
    reminders.push({
      label: "Build practice script",
      detail: "No calls loaded",
      action: "showTab",
      arg: "script",
      level: "info",
    });
  }

  if (metrics.callSheetCount === 0) {
    reminders.push({
      label: "Fill call sheet",
      detail: "No calls slotted",
      action: "showTab",
      arg: "callsheet",
      level: "info",
    });
  }

  if (!String(gw.notes || "").trim()) {
    reminders.push({
      label: "Add game-week note",
      detail: "Quick reminder",
      action: "focusMobileCoachNotes",
      level: "note",
    });
  }

  if (reminders.length === 0) {
    reminders.push({
      label: "Ready for mobile review",
      detail: "Notes and prep are in place",
      action: "focusMobileCoachNotes",
      level: "ok",
    });
  }
  return reminders;
}

function _dashSyncNotesTextareas(value, sourceId) {
  ["dashNotesArea", "mobileCoachNotesArea"].forEach((id) => {
    if (id === sourceId) return;
    const el = document.getElementById(id);
    if (el && el !== document.activeElement) el.value = value || "";
  });
}

function _dashCategoryStats(catId) {
  const data = (typeof callSheet !== "undefined" && callSheet[catId]) || {};
  const filled = [...(data.left || []), ...(data.right || [])].filter((row) => row && !row._blank && !row._divider).length;
  const target =
    typeof csTargets !== "undefined" && csTargets && csTargets[catId]
      ? Number(csTargets[catId])
      : 0;
  return { filled, target };
}

function _dashDraftedTargets(opponent) {
  const source = _csDraftedSource(opponent);
  const plan = planCallSheetPlayTransfer(source.entries);
  const targets = new Map(plan.categories.map(({ id, routed }) => [id, routed.map((item) => ({
    play: _csDraftedCall(item.play),
    explicit: item.explicitTargets.has(id),
  }))]));
  return { count: source.calls.length, targets };
}

function _animateCountUp(el, target, duration) {
  duration = duration || 600;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = target;
    return;
  }
  const start = performance.now();
  (function tick(now) {
    const p = Math.min((now - start) / duration, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(target * ease);
    if (p < 1) requestAnimationFrame(tick);
  })(start);
}

function isPlayerDashboardRole() {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return currentUser?.role === "player";
}

function _dashLocalDay(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function getPlayerDashboardFeaturedScript(publishedScripts = [], todayValue = _dashLocalDay()) {
  const scripts = Array.isArray(publishedScripts) ? publishedScripts : [];
  if (scripts.length === 0) return null;
  const currentName = document.getElementById("scriptName")?.value || "";
  const currentDate = document.getElementById("scriptDate")?.value || "";
  return scripts.find((savedScript) => savedScript.date === todayValue) ||
    scripts.find((savedScript) => savedScript.name === currentName && (savedScript.date || "") === currentDate) ||
    scripts[0];
}

function getPlayerDashboardLoadedScriptSummary() {
  const playCount = Array.isArray(script)
    ? script.filter((entry) => entry && !entry.isSeparator).length
    : 0;
  if (playCount === 0) return null;
  return {
    name: document.getElementById("scriptName")?.value || "Practice Script",
    stats: typeof getSavedScriptStats === "function"
      ? getSavedScriptStats({
        plays: script,
        date: document.getElementById("scriptDate")?.value || "",
        savedAt: "",
      })
      : null,
  };
}

function getPlayerHomeNotificationStatus() {
  const state = window.playerNotificationState || {};
  const unread = Number(state.unread || 0);
  if (navigator.onLine === false) {
    return {
      icon: "wifi-off",
      tone: "offline",
      title: "Offline Practice",
      body: "Loaded practice works here. New alerts wait until you reconnect.",
    };
  }
  if (unread > 0 && state.verified) {
    return {
      icon: "bell-ringing",
      tone: "on",
      title: `${unread} Coach Update${unread === 1 ? "" : "s"}`,
      body: "Open Updates for practice, coach replies, and homework.",
    };
  }
  return typeof getPlayerPushStatus === "function" ? getPlayerPushStatus() : {
    tone: "muted", title: "Checking alert settings", body: "Coach posts and replies are available in Updates.",
  };
}

function getPlayerHomePracticeStatus(featuredScript, loadedScript, todayValue) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return loadedScript
      ? {
        tone: "offline",
        title: "Offline, practice loaded",
        body: "Swipe View and the loaded script still work. Coach updates will refresh when you reconnect.",
      }
      : {
        tone: "offline",
        title: "Offline mode",
        body: "Reconnect to get the newest practice. Anything already loaded stays available.",
      };
  }
  if (featuredScript?.date === todayValue && !loadedScript) {
    return {
      tone: "new",
      title: "New practice is ready",
      body: "Load it once before practice so Swipe View, Quiz, and Questions start from the right script.",
    };
  }
  // A published script remains a valid study surface after its calendar date.
  // Do not tell a player that nothing is published while simultaneously
  // offering that exact script as the dashboard's primary action.
  if (featuredScript && !loadedScript) {
    return {
      tone: "ready",
      title: "Practice ready to review",
      body: "Your latest published practice is ready. Load it to use Swipe View, Quiz, and Questions from the same script.",
    };
  }
  if (loadedScript) {
    return {
      tone: "loaded",
      title: "Practice loaded",
      body: "You can jump straight into Swipe View or Quiz from here.",
    };
  }
  return {
    tone: "waiting",
    title: "Waiting on practice",
    body: "Your coach has not published a practice yet. Check Home again before the next session.",
  };
}

function _dashPlural(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function _dashGetPlayerPracticePosition() {
  let key = "respQ";
  try {
    if (typeof _getCurrentQuizRosterPositionKeys === "function") {
      const rosterKeys = _getCurrentQuizRosterPositionKeys();
      key = rosterKeys.primary || rosterKeys.secondary || key;
    }
  } catch (_err) {
    key = "respQ";
  }
  const position = typeof _getQuizPosition === "function"
    ? _getQuizPosition(key)
    : null;
  return {
    key,
    label: position?.label || "Q",
  };
}

function _dashGetCurrentPlayerName() {
  try {
    if (typeof _getQuizRosterPlayerForCurrentUser === "function") {
      const rosterPlayer = _getQuizRosterPlayerForCurrentUser();
      if (rosterPlayer?.name) return rosterPlayer.name;
    }
  } catch (_err) {
    // Roster helpers are optional on Home; fall back to the auth label below.
  }
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return String(user?.label || user?.username || "").trim();
}

function _dashBuildPlayerHomeFocus(savedScript, stats) {
  const playsForDay = Array.isArray(savedScript?.plays)
    ? savedScript.plays.filter((play) => play && !play.isSeparator)
    : [];
  const position = _dashGetPlayerPracticePosition();
  const studyStats = typeof getPlayerScriptStudyStats === "function"
    ? getPlayerScriptStudyStats(playsForDay)
    : { diagramCount: 0, ruleCount: 0, noteCount: 0 };
  const positionRuleCount = playsForDay.filter((play) => String(play?.[position.key] || "").trim()).length;
  const playCount = Number(stats?.playCount || playsForDay.length || 0);
  const totalReps = Number(stats?.totalReps || 0);
  const scriptLabel = playCount
    ? `${_dashPlural(playCount, "call")} / ${_dashPlural(totalReps, "rep")}`
    : "No calls loaded";
  const positionLabel = playCount
    ? `${positionRuleCount}/${playCount} ${position.label} rules`
    : `${position.label} rules`;
  const diagramLabel = playCount
    ? `${studyStats.diagramCount}/${playCount} diagrams`
    : "No diagrams";
  const noteLabel = studyStats.noteCount
    ? _dashPlural(studyStats.noteCount, "coach note")
    : "No coach notes";
  return {
    scriptLabel,
    positionLabel,
    diagramLabel,
    noteLabel,
  };
}

const _dashHomeMarkup = new WeakMap();
let _dashPlayerHeroObserver = null;

window.addEventListener("bc-auth-context-changed", () => {
  closeDashIntegrity();
  document.getElementById("dashIntegrityCard")?.remove();
  _dashPlayerHeroObserver?.disconnect();
  _dashPlayerHeroObserver = null;
  for (const id of ["playerDashboardIntro", "playerDashboardStudy"]) {
    const slot = document.getElementById(id);
    if (!slot) continue;
    _dashHomeMarkup.delete(slot);
    slot.replaceChildren();
  }
  for (const id of ["playerDashboardHome", "coachDailyHome"]) {
    const home = document.getElementById(id);
    if (home) home.hidden = true;
  }
});

function _dashSetPlayerHomeSlot(slot, markup) {
  if (_dashHomeMarkup.get(slot) === markup && slot.childElementCount) return false;
  const open = new Set([...slot.querySelectorAll("details[open]")].map((detail) => detail.dataset.homeDetails));
  const active = slot.contains(document.activeElement) ? document.activeElement : null;
  const activeDetails = active?.closest("details")?.dataset.homeDetails;
  const activeTask = active?.closest("[data-daily-task]")?.dataset.dailyTask;
  _dashHomeMarkup.set(slot, markup);
  slot.innerHTML = markup;
  for (const detail of slot.querySelectorAll("details[data-home-details]")) {
    detail.open = open.has(detail.dataset.homeDetails);
  }
  if (active) {
    const focusKey = active.dataset.homeFocus;
    const next = focusKey
      ? slot.querySelector(`[data-home-focus="${CSS.escape(focusKey)}"]`)
      : [...slot.querySelectorAll("summary, [data-action]")].find((element) =>
        element.tagName === active.tagName && element.dataset.action === active.dataset.action &&
        element.dataset.arg === active.dataset.arg && element.closest("details")?.dataset.homeDetails === activeDetails &&
        element.closest("[data-daily-task]")?.dataset.dailyTask === activeTask && element.getClientRects().length);
    const fallback = active.matches(".player-home-refresh__btn")
      ? slot.closest("#playerDashboardHome")?.querySelector('[data-daily-task="practice"] > button')
      : null;
    (next || fallback)?.focus({ preventScroll: true });
    if (focusKey === "practice-review" && !document.body.classList.contains("is-mobile-screen")) {
      next?.scrollIntoView({ block: "nearest" });
    }
  }
  return true;
}

function renderPlayerDashboardHome() {
  const section = document.getElementById("playerDashboardHome");
  const intro = document.getElementById("playerDashboardIntro");
  const study = document.getElementById("playerDashboardStudy");
  if (!section || !intro || !study) return;
  if (!isPlayerDashboardRole()) {
    section.hidden = true;
    intro.replaceChildren();
    study.replaceChildren();
    return;
  }
  const coachHome = document.getElementById("coachDailyHome");
  if (coachHome) coachHome.hidden = true;
  const stream = document.getElementById("teamStreamHome");
  if (stream && stream.parentElement !== section) intro.after(stream);
  if (typeof initTeamStreamHome === "function") initTeamStreamHome();

  const publishedScripts =
    typeof getPlayerPublishedScripts === "function" ? getPlayerPublishedScripts() : [];
  const now = new Date();
  const todayValue = _dashLocalDay(now);
  const featuredScript = getPlayerDashboardFeaturedScript(publishedScripts, todayValue);
  const featuredStats =
    featuredScript && typeof getSavedScriptStats === "function"
      ? getSavedScriptStats(featuredScript)
      : null;
  const loadedScript = getPlayerDashboardLoadedScriptSummary();
  const todayLabel = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(now);
  const teamName =
    (storageManager.get(STORAGE_KEYS.TEAM_NAME, "") || "").trim() ||
    "Player Portal";

  // Item 46: Coach message of the day
  const _motd = (storageManager.get(STORAGE_KEYS.MOTD, "") || "").trim();
  const motdMarkup = _motd
    ? `<div class="player-motd-callout" role="status" aria-label="Message from your coach">
        <span class="player-motd-callout__icon">&#x1F4AC;</span>
        <span class="player-motd-callout__text">${escapeHtml(_motd)}</span>
      </div>`
    : "";

  // Item 50: player portal branding
  const _branding = typeof getPortalBranding === "function" ? getPortalBranding() : {};
  const displayName = (_branding.welcomeMessage || "").trim() || teamName;
  const _logoUrl = (_branding.logoUrl || "").trim();
  const logoMarkup = _logoUrl
    ? `<img class="player-home-hero-logo" src="${escapeAttr(_logoUrl)}" alt="Team logo" />`
    : "";

  // A review is local to this device and applies to this version of practice.
  const _readyData = storageManager.get(STORAGE_KEYS.PLAYER_READY, null);
  const _isReady = featuredScript && _readyData &&
    String(_readyData.scriptId) === String(featuredScript.id) &&
    _readyData.version === getPlayerPracticeReviewVersion(featuredScript);

  // Item 21: time-of-day greeting
  const _hour = now.getHours();
  const playerName = _dashGetCurrentPlayerName();
  const greetingBase =
    _hour < 12 ? "Good morning" : _hour < 17 ? "Good afternoon" : "Good evening";
  const greeting = playerName ? `${greetingBase}, ${playerName}` : greetingBase;

  const focusSource = featuredScript || (loadedScript ? { plays: script } : null);
  const focusStats = featuredStats || loadedScript?.stats || null;
  const focus = _dashBuildPlayerHomeFocus(focusSource, focusStats);

  const homeworkState = typeof getPlayerQuizHomeworkState === "function" ? getPlayerQuizHomeworkState() : {};
  const assignments = homeworkState.assignments || [];
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const { pending, completed } = assignments.length
    ? _playerHomeAssignments(assignments, now.getTime(), tomorrow)
    : { pending: [], completed: [] };
  const pendingHomework = pending[0];
  const deadline = Number(pendingHomework?.dueAt) * 1000;
  const dueToday = deadline >= now && deadline < tomorrow;
  const overdue = deadline > 0 && deadline < now;
  const updatesState = window.playerNotificationState || {};
  const unreadUpdates = Math.max(0, Number(updatesState.unread) || 0);
  const offline = navigator.onLine === false;
  const updatesChecked = !offline && updatesState.verified && !updatesState.error;
  const checkingHomework = !offline && homeworkState.loading;
  const homeworkUnavailable = offline || Boolean(homeworkState.error && !checkingHomework);
  const refresh = window.playerTeamRefreshState || {};
  const hasPractice = Boolean(featuredScript || loadedScript);
  const practiceChecked = refresh.result?.data?.ok === true;
  const practiceCheckFailed = !practiceChecked && (refresh.tone === "warn" || refresh.result?.data?.ok === false);

  // Item 30: relative time helper for script card timestamps
  const _getTimeAgo = (isoStr) => {
    if (!isoStr) return "";
    const ms = Date.now() - new Date(isoStr).getTime();
    if (ms < 0) return "";
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };
  const featuredScriptId = featuredScript ? escapeHtml(String(featuredScript.id)) : "";
  const practiceAction = featuredScript
    ? `data-action="loadPublishedPlayerScript" data-arg="${featuredScriptId}"`
    : loadedScript ? 'data-action="showTab" data-arg="script"' : 'data-action="refreshPlayerTeamApp"';
  const swipeAction = loadedScript
    ? 'data-action="openPlayerCurrentScriptPresentation"'
    : `data-action="openPlayerCurrentScriptPresentation" data-arg="${featuredScriptId}"`;
  const playbookAction = 'data-action="showTab" data-arg="playbook"';
  const quizAction = 'data-action="openPlayerQuizHub"';
  const questionsAction = 'data-action="openPlayerPortal"';
  const practiceMessage = offline ? "Reconnect to check practice"
    : refresh.busy ? "Checking practice…"
    : practiceCheckFailed ? "Practice check unavailable"
    : practiceChecked ? "No practice published yet" : "Practice not checked";
  const statusTitle = featuredScript?.name || loadedScript?.name || practiceMessage;
  const practiceLabel = featuredScript?.date === todayValue ? "Today’s practice"
    : featuredScript ? "Recent practice" : loadedScript ? "Loaded practice" : "Practice";
  const notificationStatus = getPlayerHomeNotificationStatus();
  const practiceStatus = getPlayerHomePracticeStatus(featuredScript, loadedScript, todayValue);
  const refreshMarkup = _dashRenderPlayerRefreshAction(featuredScript, loadedScript);
  const practiceStateMarkup = !refreshMarkup && hasPractice && practiceStatus.tone === "offline"
    ? `<section class="player-home-state player-home-state--${escapeHtml(practiceStatus.tone)}" role="status" aria-live="polite">
        <strong>${escapeHtml(practiceStatus.title)}</strong>
        <span>${escapeHtml(practiceStatus.body)}</span>
      </section>`
    : "";
  const homeworkMarkup = pending.length > 1 || completed.length
    ? renderPlayerQuizHomeworkDashboard([...pending.slice(1), ...completed]) : "";
  const homeworkStatus = pendingHomework
    ? (typeof _quizAssignmentPlayerStatus === "function"
      ? _quizAssignmentPlayerStatus(pendingHomework)
      : { label: "Ready to start", tone: "new" })
    : null;
  const homeworkAction = pendingHomework
    ? `data-action="openPlayerQuizAssignmentDetails" data-arg="${escapeAttr(String(pendingHomework.id))}"`
    : 'data-action="openPlayerQuizHub"';
  const homeworkTitle = pendingHomework ? pendingHomework.title || "Homework quiz"
    : checkingHomework ? "Checking homework…"
    : homeworkUnavailable ? "Homework check unavailable"
    : !homeworkState.loaded ? "Homework not checked"
    : assignments.length ? "Homework complete" : "No homework assigned";
  const dueLabel = dueToday
    ? `Due today at ${new Date(deadline).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
    : deadline && typeof _quizAssignmentDueLabel === "function" ? _quizAssignmentDueLabel(pendingHomework.dueAt) : "";
  const homeworkMeta = pendingHomework ? [
    overdue && homeworkStatus.label !== "Past due" ? "Past due" : "",
    homeworkStatus.label === "Assigned" && dueLabel ? "" : homeworkStatus.label,
    dueLabel,
    pending.length > 1 ? `${pending.length - 1} more` : "",
    homeworkUnavailable ? "Last known assignment" : checkingHomework ? "Checking for changes…" : "",
  ].filter(Boolean).join(" · ") : "";
  const homeworkFirst = Boolean(pendingHomework && (dueToday || overdue || !hasPractice));
  const practiceTask = `<div class="player-home-day-task" data-daily-task="practice">
        <div><span class="player-home-day-task__label">${practiceLabel}</span>
          <strong>${escapeHtml(statusTitle)}</strong>
          ${focusStats ? `<div class="player-home-today-metrics">${escapeHtml(`${focus.scriptLabel} · ${focus.positionLabel}`)}</div>` : ""}
        </div>
        ${hasPractice || !offline ? `<button type="button" data-home-focus="daily-practice" class="btn ${hasPractice && !homeworkFirst ? "btn-primary" : "btn-secondary"} btn-sm" ${practiceAction}${!hasPractice && refresh.busy ? ' aria-disabled="true"' : ""}>${hasPractice ? "Open practice" : refresh.busy ? "Checking…" : "Check practice"}</button>` : ""}
      </div>`;
  const homeworkTask = `<div class="player-home-day-task" data-daily-task="homework">
        <div><span class="player-home-day-task__label">Homework</span>
          <strong>${escapeHtml(homeworkTitle)}</strong>
          ${homeworkMeta ? `<small>${escapeHtml(homeworkMeta)}</small>` : ""}
        </div>
        <button type="button" data-home-focus="daily-homework" class="btn ${homeworkFirst ? "btn-primary" : "btn-secondary"} btn-sm" ${homeworkAction}>${pendingHomework ? "View homework" : "Quiz Center"}</button>
      </div>`;
  const commandCenterMarkup = `<section class="player-home-today-card" aria-labelledby="playerDailyWorkTitle">
    <h3 id="playerDailyWorkTitle">Today's work</h3>
    <div class="player-home-command">
      ${homeworkFirst ? homeworkTask + practiceTask : practiceTask + homeworkTask}
    </div>
  </section>`;
  const recentScriptsMarkup = publishedScripts.length
    ? publishedScripts
      .slice(0, 4)
      .map((savedScript) => {
        const stats =
          typeof getSavedScriptStats === "function"
            ? getSavedScriptStats(savedScript)
            : null;
        const eyebrow =
          savedScript.date === todayValue ? "Today" : "Published";
        const savedScriptId = escapeHtml(String(savedScript.id));
        const timeAgo = _getTimeAgo(savedScript.savedAt);
        const metaText = stats
          ? `${stats.playCount} plays \u2022 ${stats.totalReps} reps`
          : "Open practice";
        return `
          <button class="player-home-script-item" type="button" data-action="loadPublishedPlayerScript"
            data-arg="${savedScriptId}">
            <span class="player-home-script-item__eyebrow">${escapeHtml(eyebrow)}</span>
            <span class="player-home-script-item__title">${escapeHtml(savedScript.name)}</span>
            <span class="player-home-script-item__meta">${escapeHtml(metaText)}</span>
            ${timeAgo ? `<span class="player-home-script-item__updated">${escapeHtml("Updated " + timeAgo)}</span>` : ""}
          </button>
        `;
      })
      .join("")
    : `<div class="player-home-empty-state player-study-state">
        ${communicationIcon("clipboard-list")}
        <strong>Nothing yet</strong>
        <span>Your coach will publish a practice here. Check back before your next session.</span>
      </div>`;

  section.hidden = false;
  const updatedIntro = _dashSetPlayerHomeSlot(intro, `
    ${motdMarkup}
    ${featuredScript ? `<div class="player-sticky-bar" id="playerStickyBar" aria-hidden="true" inert>
      <span class="player-sticky-bar__title">${escapeHtml(featuredScript.name)}</span>
      <button type="button" class="btn btn-sm btn-primary player-sticky-bar__cta" ${practiceAction}>Open</button>
    </div>` : ""}
    <section class="player-home-hero">
      <div class="player-home-hero__copy">
        ${logoMarkup}
        <span class="player-home-eyebrow">${escapeHtml(greeting)}</span>
        <h2>${escapeHtml(displayName)}</h2>
        <time datetime="${todayValue}">${escapeHtml(todayLabel)}</time>
        ${unreadUpdates && updatesChecked ? `<button type="button" class="btn btn-ghost btn-sm player-home-updates" data-action="openNotifDrawer">${communicationIcon("bell-ringing")} ${unreadUpdates} unread ${unreadUpdates === 1 ? "update" : "updates"}</button>` : ""}
      </div>
      ${commandCenterMarkup}
    </section>
  `);
  _dashSetPlayerHomeSlot(study, `
    ${practiceStateMarkup}
    ${refreshMarkup}
    <div class="player-home-section-heading">
      <span>Study tools</span>
    </div>
    <section class="player-home-quick-actions" aria-label="Player study tools">
      ${hasPractice ? `<button type="button" class="player-home-quick-action player-home-quick-action--film" ${swipeAction}>
        <span class="player-home-quick-icon">${communicationIcon("player-play")}</span>
        <strong>Swipe View</strong>
        <small>Diagram plus your rules</small>
      </button>` : ""}
      <button type="button" class="player-home-quick-action player-home-quick-action--quiz${hasPractice ? "" : " player-home-quick-action--primary"}" ${quizAction}>
        <span class="player-home-quick-icon">${communicationIcon("brain")}</span>
        <strong>Quiz</strong>
        <small>Test the call before reveal</small>
      </button>
      <button type="button" class="player-home-quick-action player-home-quick-action--questions" ${questionsAction}>
        <span class="player-home-quick-icon">${communicationIcon("message-question")}</span>
        <strong>Questions</strong>
        <small>Ask, review, and follow up</small>
      </button>
      <button type="button" class="player-home-quick-action player-home-quick-action--playbook" ${playbookAction}>
        <span class="player-home-quick-icon">${communicationIcon("books")}</span>
        <strong>Playbook</strong>
        <small>Search, filter, and study</small>
      </button>
    </section>
    ${homeworkMarkup ? `<details class="player-home-details" data-home-details="homework"><summary><strong>More homework</strong></summary>${homeworkMarkup}</details>` : ""}
    ${featuredScript ? `<div class="player-ready-section">
      ${_isReady
        ? `<div class="player-ready-confirmed" role="status" tabindex="-1" data-home-focus="practice-review">
            <span class="player-ready-icon">&#10003;</span>
            <div>
              <strong>Reviewed on this device</strong>
              <span>${escapeHtml(_getTimeAgo(_readyData.timestamp))}</span>
            </div>
          </div>`
        : `<button type="button" class="player-ready-btn" data-home-focus="practice-review"
            data-action="setPlayerReady" data-arg="${featuredScriptId}">
            <span>Mark practice reviewed</span>
            <small>Saved on this device</small>
          </button>`}
    </div>` : ""}
    <details class="player-home-details" data-home-details="practice">
      <summary>
        <span>
          <strong>Practice details</strong>
          <small>Snapshot, study targets, and update check</small>
        </span>
        <span class="player-home-details__chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="player-home-details__body">
        <div class="player-home-grid player-home-grid--details">
      <article class="player-home-card player-home-card--feature">
        <span class="player-home-card__eyebrow">${escapeHtml(
          featuredScript?.date === todayValue ? "Script Snapshot" : "Published Snapshot",
        )}</span>
        <h3>${escapeHtml(featuredScript?.name || "Waiting on a published practice")}</h3>
        <p>${escapeHtml(
          featuredStats
            ? `${focus.diagramLabel}, ${focus.noteLabel}, and ${focus.positionLabel} are ready to scan.`
            : "When your coach publishes a practice script, it will show up here first.",
        )}</p>
        ${featuredStats
      ? `<div class="player-home-stat-row">
                <span>${escapeHtml(focus.scriptLabel)}</span>
                <span>${escapeHtml(focus.positionLabel)}</span>
                <span>${escapeHtml(focus.diagramLabel)}</span>
              </div>`
      : ""
    }
      </article>
      <article class="player-home-card player-home-card--study">
        <span class="player-home-card__eyebrow">Study Targets</span>
        <h3>Scan before the first rep</h3>
        <div class="player-home-study-list">
          <div><strong>1</strong><span>${escapeHtml(focus.positionLabel)} in this script.</span></div>
          <div><strong>2</strong><span>${escapeHtml(focus.diagramLabel)} available for Swipe View.</span></div>
          <div><strong>3</strong><span>${escapeHtml(focus.noteLabel)} from coach notes.</span></div>
        </div>
      </article>
        </div>
        ${offline ? "" : `<button type="button" class="player-home-details__refresh" data-action="refreshPlayerTeamApp" ${refresh.busy ? 'aria-disabled="true"' : ""}>
          Check for coach updates
        </button>`}
      </div>
    </details>
    <details class="player-home-details player-home-details--library" data-home-details="library">
      <summary>
        <span>
          <strong>Practice library</strong>
          <small>Recent scripts and your resume point</small>
        </span>
        <span class="player-home-details__chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="player-home-details__body">
        <div class="player-home-grid player-home-grid--details">
      <article class="player-home-card player-home-card--recent">
        <span class="player-home-card__eyebrow">Recent Practices</span>
        <h3>Jump back in fast</h3>
        <div class="player-home-script-list">
          ${recentScriptsMarkup}
        </div>
      </article>
      <article class="player-home-card player-home-card--current">
        <span class="player-home-card__eyebrow">Current Work</span>
        <h3>${escapeHtml(loadedScript?.name || "Load a practice to begin")}</h3>
        <p>${escapeHtml(
      loadedScript?.stats
        ? `${_dashPlural(loadedScript.stats.playCount, "call")} are loaded. Use the quick actions above to study or quiz.`
        : "Load the published script once, then this card becomes your resume point.",
    )}</p>
        ${loadedScript?.stats
      ? `<div class="player-home-stat-row">
                <span>${loadedScript.stats.playCount} plays</span>
                <span>${loadedScript.stats.totalReps} reps</span>
                <span>${loadedScript.stats.periodCount} periods</span>
              </div>`
      : ""
    }
        <div class="player-home-card__actions">
          ${loadedScript || featuredScript
      ? `<button type="button" class="btn btn-secondary player-home-action" data-action="showTab" data-arg="script">
            Open Practice Tab
          </button>`
      : offline || refresh.busy ? "" : `<button type="button" class="btn btn-secondary player-home-action" data-action="refreshPlayerTeamApp">
            Check for Practice
          </button>`
    }
          <button type="button" class="btn btn-secondary player-home-action" data-action="showTab" data-arg="playbook">
            Open Playbook
          </button>
          ${loadedScript
      ? `<button type="button" class="btn btn-primary player-home-action" data-action="openPlayerCurrentScriptPresentation">
                  Resume Swipe View
                </button>`
      : featuredScript
        ? `<button type="button" class="btn btn-primary player-home-action" data-action="loadPublishedPlayerScript" data-arg="${featuredScriptId}">
                    Load Today's Script
                </button>`
        : ""
    }
        </div>
      </article>
        </div>
      </div>
    </details>
    <div class="player-notify-row">
      <button type="button" class="player-notify-btn player-notify-btn--${escapeHtml(notificationStatus.tone)}"
        data-action="openPlayerNotificationSettings" aria-label="${escapeHtml(notificationStatus.title)}">
        <span class="player-notify-btn__icon" aria-hidden="true">
          ${communicationIcon(notificationStatus.icon || "bell")}
        </span>
        <span class="player-notify-btn__copy">
          <strong>${escapeHtml(notificationStatus.title)}</strong>
          <small>${escapeHtml(notificationStatus.body)}</small>
        </span>
      </button>
    </div>
  `);

  // Item 37: sticky "Today's Practice" banner — observe hero visibility
  if (updatedIntro) {
    _dashPlayerHeroObserver?.disconnect();
    _dashPlayerHeroObserver = null;
    const hero = section.querySelector(".player-home-hero");
    const stickyBar = document.getElementById("playerStickyBar");
    if (hero && stickyBar && typeof IntersectionObserver === "function") {
      _dashPlayerHeroObserver = new IntersectionObserver(([entry]) => {
        stickyBar.classList.toggle("is-visible", !entry.isIntersecting);
        stickyBar.setAttribute("aria-hidden", String(entry.isIntersecting));
        stickyBar.inert = entry.isIntersecting;
      });
      _dashPlayerHeroObserver.observe(hero);
    }
  }

  // Item 22: Show NEW badge on Practice tab when today's script is available and not yet loaded
  const _newBadge = document.getElementById("scriptTabNewBadge");
  if (_newBadge) {
    const _hasNew = featuredScript && featuredScript.date === todayValue && !loadedScript;
    _newBadge.hidden = !_hasNew;
  }
}

function _dashGetModuleTimestamps() {
  const fmt = (key) => {
    if (typeof storageManager === "undefined" || typeof formatDraftSavedAt !== "function") return "";
    const draft = storageManager.get(key, null);
    if (!draft) return "";
    return formatDraftSavedAt(draft, "en-US", {
      fallback: "",
      formatOptions: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    });
  };
  return {
    script: fmt(STORAGE_KEYS.SCRIPT_DRAFT),
    wristband: fmt(STORAGE_KEYS.WRISTBAND_DRAFT),
    callsheet: fmt(STORAGE_KEYS.CALLSHEET_DRAFT),
    tendencies: fmt(STORAGE_KEYS.TENDENCIES_DRAFT),
  };
}

const DASH_ARCHIVE_ARTIFACT_NAMES = Object.freeze({
  script: "Practice Script",
  wristband: "Wristband",
  gameplan: "Game Plan",
  callsheet: "Call Sheet",
});

function _dashArchivedArtifactCount(archive, tab) {
  const groups = archive.snapshot?.artifacts?.[tab]?.groups;
  if (!Array.isArray(groups)) return null;
  return groups.reduce((sum, group) => sum + (Array.isArray(group?.calls) ? group.calls.length : 0), 0);
}

function _dashRenderArchivedGameWeek(section, archive) {
  const gw = archive.entry;
  const archivedAt = _dashGetTimestamp(gw.archivedAt);
  const date = archivedAt ? new Date(archivedAt) : null;
  const dateLabel = date?.toLocaleDateString();
  const scheduleMeta = [gw.scheduleDate, gw.scheduleLocation].filter(Boolean).join(" • ");
  const metrics = [
    ["gameplan", "Board Calls"],
    ["script", "Script Calls"],
    ["wristband", "Wristband"],
    ["callsheet", "Sheet Calls"],
  ].filter(([tab]) => canAccessTab(tab)).map(([tab, label]) => {
    const count = _dashArchivedArtifactCount(archive, tab);
    return `<button id="dashArchiveMetric-${tab}" class="dash-command-metric ${count == null ? "" : _dashMetricStatus(count)}"
      type="button" data-action="continueToModule" data-arg="${tab}"><strong>${count ?? "—"}</strong><span>${label}</span></button>`;
  }).join("");
  const { opponent } = resolveGameWeekTaskOpponent(gw);
  const canOpenScouting = Boolean(opponent && canAccessTab("tendencies"));
  const canOpenGamePlan = canAccessTab("gameplan");
  const canOpenCallSheet = canAccessTab("callsheet");
  const scoutCount = opponent?.plays?.length ?? 0;
  const hasNotes = Boolean(String(gw.notes || "").trim());
  section.innerHTML = `
    <div class="dash-command-title-group">
      <span class="dash-command-eyebrow">Game Week Command Center</span>
      <h3>${escapeHtml(gw.opponentName || "No opponent selected")}</h3>
      <div class="dash-command-meta">
        <span>${escapeHtml(gw.weekLabel || "Game week")}</span>
        ${scheduleMeta ? `<span>${escapeHtml(scheduleMeta)}</span>` : ""}
      </div>
    </div>
    <div id="dashArchivedGameWeek" class="dash-archive-strip">
      <div role="status">
        <strong>Archived week</strong>
        ${dateLabel ? `<time datetime="${escapeAttr(gw.archivedAt)}">${escapeHtml(dateLabel)}</time>` : ""}
        <p>${archive.snapshot ? "Review the saved work for this week." : "No archived work is available on this device."}</p>
      </div>
      <button type="button" class="btn btn-sm btn-secondary" data-action="showCurrentGameWeekWork">Show current work</button>
    </div>
    <div class="dash-command-metrics" aria-label="Game week status metrics">
      ${canOpenScouting ? `<button class="dash-command-metric ${_dashMetricStatus(scoutCount)}" type="button"
        data-action="continueToModule" data-arg="tendencies"><strong>${scoutCount}</strong><span>Scout Plays</span></button>` : ""}
      ${metrics}
      <button class="dash-command-metric ${hasNotes ? "is-good" : "is-empty"}" type="button" data-action="focusMobileCoachNotes">
        <strong>${hasNotes ? "Yes" : "No"}</strong><span>Notes</span>
      </button>
    </div>
    <div class="dash-command-actions"${canOpenGamePlan || canOpenScouting || canOpenCallSheet ? "" : " hidden"}>
      ${canOpenGamePlan ? `<button id="dashArchiveOpenGamePlan" type="button" class="btn btn-sm btn-primary" data-action="continueToModule" data-arg="gameplan">Open Game Plan</button>` : ""}
      ${canOpenScouting ? `<button type="button" class="btn btn-sm" data-action="continueToModule" data-arg="tendencies">Scouting</button>` : ""}
      ${canOpenCallSheet ? `<button id="dashArchiveCallSheetButton" type="button" class="btn btn-sm" data-action="continueToModule" data-arg="callsheet">Call Sheet</button>` : ""}
    </div>
    <div class="dash-week-actions">
      <button class="btn btn-sm btn-secondary" data-action="startNewGameWeek">${communicationIcon("calendar")} Start New Week</button>
      ${metrics ? `<button id="dashArchiveResumeWeek" class="btn btn-sm" data-action="resumeCurrentWeek">${communicationIcon("arrow-back-up")} Resume Week</button>` : ""}
    </div>`;
}

function openArchivedGameWeekArtifact(archive, tab, trigger) {
  const name = Object.hasOwn(DASH_ARCHIVE_ARTIFACT_NAMES, tab) ? DASH_ARCHIVE_ARTIFACT_NAMES[tab] : "";
  if (!archive || !name || document.getElementById("dashArchivedGameWeekArtifactOverlay")) return false;
  const artifact = archive.snapshot?.artifacts?.[tab];
  const context = [archive.entry.weekLabel, archive.entry.opponentName].filter(Boolean).join(" · ");
  const groups = Array.isArray(artifact?.groups) ? artifact.groups.map((group) => {
    const calls = Array.isArray(group.calls) ? group.calls.map((call) => {
      const number = String(call.number ?? "").replace(/^#/, "");
      return `<li>
        ${number ? `<span class="dash-archive-call-number">#${escapeHtml(number)}</span>` : ""}
        <div><strong>${escapeHtml(call.text)}</strong>${call.detail ? `<small>${escapeHtml(call.detail)}</small>` : ""}</div>
      </li>`;
    }).join("") : "";
    if (!calls && !group.note) return "";
    return `<section class="dash-archive-group">
      <h4>${escapeHtml(group.title)}</h4>
      ${group.note ? `<p>${escapeHtml(group.note)}</p>` : ""}
      ${calls ? `<ul class="dash-archive-calls" role="list">${calls}</ul>` : ""}
    </section>`;
  }).join("") : "";

  const overlay = document.createElement("div");
  overlay.id = "dashArchivedGameWeekArtifactOverlay";
  overlay.className = "custom-modal-overlay visible";
  overlay.innerHTML = `
    <div class="custom-modal dash-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="dashArchiveArtifactTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">${communicationIcon("archive")}</span>
        <h3 id="dashArchiveArtifactTitle" class="custom-modal-title">Archived ${name}</h3>
      </div>
      <div class="custom-modal-body dash-archive-dialog-body" tabindex="0" role="region" aria-label="${name} snapshot">
        ${context ? `<p class="dash-archive-context">${escapeHtml(context)}</p>` : ""}
        ${artifact?.title ? `<p class="dash-archive-artifact-name">${escapeHtml(artifact.title)}</p>` : ""}
        ${artifact ? groups || "<p>No calls were saved for this artifact.</p>" : `<p>This archive has no saved ${name} copy on this device.</p>`}
      </div>
      <div class="custom-modal-actions"><button type="button" class="btn custom-modal-btn custom-modal-cancel">Close</button></div>
    </div>`;
  const closeButton = overlay.querySelector(".custom-modal-cancel");
  const returnFocus = trigger || document.activeElement;
  function close() {
    closeLayer(overlay);
    overlay.remove();
    if (returnFocus?.id && !returnFocus.isConnected) focusLayerElement(document.getElementById(returnFocus.id));
  }
  closeButton.addEventListener("click", close);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  document.body.appendChild(overlay);
  openLayer(overlay, {
    exclusive: false,
    safeArea: true,
    scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: closeButton,
    returnFocus,
    onEscape: close,
  });
  return true;
}

function renderGameWeekCommandCenter(gw, opponents, archive = getSelectedGameWeekArchive()) {
  const section = document.getElementById("dashCommandCenter");
  if (!section) return;
  section.classList.toggle("is-live-week", !archive);
  if (archive) {
    closeDashIntegrity();
    _dashRenderArchivedGameWeek(section, archive);
    return;
  }
  const metrics = _dashBuildGameWeekMetrics(gw, opponents);
  const ts = _dashGetModuleTimestamps();
  const statusClass = _dashStatusClass(metrics.readiness);
  const checklist = metrics.checklist;
  const openItems = checklist.filter((item) => !item.done).length;
  const checklistHtml = checklist.map(_dashBuildPrepChecklistItem).join("");
  const integrity = buildDashIntegrityReport();
  const readinessDoneCount = checklist.length - openItems;
  const queue = _dashBuildActionQueue(metrics, gw);
  const queueHtml = queue.map(_dashBuildActionQueueItem).join("");
  const activeQueueCount = queue.filter((item) => item.level !== "clean").length;
  const activityFeed = _dashBuildActivityFeed(gw);
  const activityHtml = activityFeed.map(_dashBuildActivityItem).join("");
  const weeklyFocus = _dashBuildWeeklyFocus(gw);
  const installPriorityHtml = _dashBuildInstallPriorityRows(
    weeklyFocus.install.priorities,
  );
  const opponentLabel = gw.opponentName || "No opponent selected";
  const weekLabel = gw.weekLabel || "Game week";
  const scheduleMeta = metrics.activeGame
    ? [metrics.activeGame.date, metrics.activeGame.location].filter(Boolean).join(" • ")
    : "No matching schedule entry";
  const primaryAction = gw.opponentName
    ? `<button class="btn btn-sm btn-primary" data-action="showTab" data-arg="gameplan">Open Game Plan</button>`
    : `<button class="btn btn-sm btn-primary" data-action="focusDashOpponentSelect">Pick Opponent</button>`;

  section.innerHTML = `
    <div class="dash-command-main">
      <svg class="dash-play-art" viewBox="0 0 380 168" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
        <path d="M12 119H367" stroke-dasharray="6 7" opacity=".6"/>
        <g stroke-linejoin="round" stroke-linecap="round">
          <path d="M45 124V65L89 21m-14 1 14-1-1 14M127 124V74l65-45m-13-2 13 2-3 13M271 124V70l-48-33m3 13-3-13 13-2M329 124V22m-9 9 9-9 9 9"/>
          <path d="M179 151Q94 146 94 87V54m-9 9 9-9 9 9" stroke="#f3c879"/>
          <circle cx="179" cy="132" r="6"/><circle cx="45" cy="132" r="6"/><circle cx="127" cy="132" r="6"/><circle cx="271" cy="132" r="6"/><circle cx="329" cy="132" r="6"/>
          <path d="M150 127h10v10h-10zM198 127h10v10h-10zM222 127h10v10h-10zM246 127h10v10h-10z"/>
        </g>
      </svg>
      <div class="dash-command-title-group">
        <span class="dash-command-eyebrow">${communicationIcon("ball-american-football")} ${escapeHtml(weekLabel)}</span>
        <h3>${escapeHtml(opponentLabel)}</h3>
        <div class="dash-command-meta">${communicationIcon("calendar")} ${escapeHtml(scheduleMeta)}</div>
        <div class="dash-command-actions">
          ${primaryAction}
          <button class="btn btn-sm" data-action="continueToModule" data-arg="tendencies">Scouting</button>
          <button class="btn btn-sm" data-action="showTab" data-arg="callsheet">Call Sheet</button>
          <button class="btn btn-sm" data-action="printFullGamePlan">${communicationIcon("printer")} Print Packet</button>
        </div>
      </div>
      <div class="dash-week-score ${statusClass}">
        <strong style="--readiness:${metrics.readiness}%">${metrics.readiness}%</strong>
        <div><span>Week readiness</span><b>${readinessDoneCount} of ${checklist.length} checks</b></div>
      </div>
    </div>
    <div class="dash-command-metrics" aria-label="Game week status metrics">
      <button class="dash-command-metric ${_dashMetricStatus(metrics.scoutCount)}" type="button" data-action="continueToModule" data-arg="tendencies">
        ${communicationIcon("eye")}<strong>${metrics.scoutCount}</strong>
        <span>Scout Plays</span>
        ${ts.tendencies ? `<span class="dash-metric-time">${escapeHtml(ts.tendencies)}</span>` : ""}
      </button>
      <button class="dash-command-metric ${_dashMetricStatus(metrics.taggedPlanCount)}" type="button" data-action="continueToModule" data-arg="gameplan">
        ${communicationIcon("tag")}<strong>${metrics.taggedPlanCount}</strong>
        <span>Tagged Calls</span>
      </button>
      <button class="dash-command-metric ${_dashMetricStatus(metrics.boardPlanCount)}" type="button" data-action="continueToModule" data-arg="gameplan">
        ${communicationIcon("layout-grid")}<strong>${metrics.boardPlanCount}</strong>
        <span>Board Calls</span>
      </button>
      <button class="dash-command-metric ${_dashMetricStatus(metrics.scriptCount)}" type="button" data-action="continueToModule" data-arg="script">
        ${communicationIcon("clipboard-list")}<strong>${metrics.scriptCount}</strong>
        <span>Script Calls</span>
        ${ts.script ? `<span class="dash-metric-time">${escapeHtml(ts.script)}</span>` : ""}
      </button>
      <button class="dash-command-metric ${_dashMetricStatus(metrics.wristbandCount)}" type="button" data-action="continueToModule" data-arg="wristband">
        ${communicationIcon("cards")}<strong>${metrics.wristbandCount}</strong>
        <span>Wristband</span>
        ${ts.wristband ? `<span class="dash-metric-time">${escapeHtml(ts.wristband)}</span>` : ""}
      </button>
      <button class="dash-command-metric ${_dashMetricStatus(metrics.callSheetCount)}" type="button" data-action="continueToModule" data-arg="callsheet">
        ${communicationIcon("columns-2")}<strong>${metrics.callSheetCount}</strong>
        <span>Sheet Calls</span>
        ${ts.callsheet ? `<span class="dash-metric-time">${escapeHtml(ts.callsheet)}</span>` : ""}
      </button>
      <button class="dash-command-metric ${metrics.notesReady ? "is-good" : "is-empty"}" type="button" data-action="focusMobileCoachNotes">
        ${communicationIcon("file-pencil")}<strong>${metrics.notesReady ? "Yes" : "No"}</strong>
        <span>Notes</span>
      </button>
    </div>
    <div class="dash-review-grid">
      <section class="dash-review-card" aria-label="Game week prep checklist">
        <div class="dash-review-head"><h4>${communicationIcon("clipboard-list")} Prep checklist</h4>
          <span class="dash-review-state${openItems ? " has-issues" : ""}">${openItems ? openItems + " left" : "Complete"}</span></div>
        <div class="dash-prep-grid">${checklistHtml}</div>
      </section>
      ${_dashIntegrityCard(integrity)}
    </div>
    <div class="dash-week-actions">
      <button class="btn btn-sm btn-secondary" data-action="startNewGameWeek">${communicationIcon("calendar")} Start New Week</button>
      ${gw.opponentName ? `<button class="btn btn-sm" data-action="resumeCurrentWeek">${communicationIcon("arrow-back-up")} Resume Week</button>` : ""}
    </div>
    <details class="dash-action-queue dash-command-disclosure" aria-label="Unfinished work and stale saved artifacts"${activeQueueCount ? " open" : ""}>
      <summary class="dash-action-header">
        <div>
          <span class="dash-command-eyebrow">Action Queue</span>
          <h4>${activeQueueCount === 0 ? "Saved work is current" : `${activeQueueCount} item${activeQueueCount === 1 ? "" : "s"} to review`}</h4>
        </div>
      </summary>
      <div class="dash-action-list">
        ${queueHtml}
      </div>
    </details>
    <details class="dash-activity-feed dash-command-disclosure" aria-label="Recent module activity">
      <summary class="dash-activity-header">
        <span class="dash-command-eyebrow">Recent Activity</span>
        <h4>${activityFeed.length === 0 ? "No recent activity" : "Latest changes across modules"}</h4>
      </summary>
      <ul class="dash-activity-list" role="list">
        ${activityFeed.length > 0
      ? activityHtml
      : `<li class="dash-activity-empty">Start working in any module — activity will appear here.</li>`}
      </ul>
    </details>
    <div class="dash-weekly-focus" aria-label="Weekly notes and install priorities">
      <div class="dash-focus-header">
        <div>
          <span class="dash-command-eyebrow">Weekly Focus</span>
          <h4>Notes and install priorities</h4>
        </div>
        <span class="dash-focus-badge">${escapeHtml(weeklyFocus.install.summary)}</span>
      </div>
      <div class="dash-focus-grid">
        <button class="dash-focus-notes ${weeklyFocus.notes ? "is-filled" : "is-empty"}" type="button" data-action="focusMobileCoachNotes">
          <span class="dash-focus-title">Weekly Notes</span>
          <span class="dash-focus-note-text">${escapeHtml(weeklyFocus.notesPreview)}</span>
          <span class="dash-focus-link">${weeklyFocus.notes ? "Edit notes" : "Add notes"}</span>
        </button>
        <div class="dash-focus-installs">
          <div class="dash-focus-installs-head">
            <span class="dash-focus-title">Install Priorities</span>
            <button class="btn btn-sm" data-action="showSmartInstallReport" type="button">Smart Report</button>
          </div>
          <div class="dash-focus-priority-list">
            ${installPriorityHtml}
          </div>
        </div>
      </div>
    </div>`;
}

function renderMobileCoachNotesCard(gw, opponents, archive) {
  const card = document.getElementById("mobileCoachNotesCard");
  if (!card) return;

  const opponent = archive ? resolveGameWeekTaskOpponent(gw).opponent : _dashFindGameWeekOpponent(gw, opponents);
  const archivedCount = (tab) => canAccessTab(tab) ? _dashArchivedArtifactCount(archive, tab) : null;
  const scoutCount = archive && !canAccessTab("tendencies") ? null : opponent?.plays?.length || 0;
  const scriptCount = archive ? archivedCount("script") : _dashGetScriptPlayCount();
  const callSheetCount = archive ? archivedCount("callsheet") : _dashCountCallSheetPlays();
  const gamePlanCount = archive ? archivedCount("gameplan") : _dashGetBoardGamePlanCount();
  const metrics = { scoutCount, scriptCount, callSheetCount, gamePlanCount };
  const reminders = archive ? [] : _dashBuildMobileCoachReminders(gw, metrics);
  const statusText = gw.opponentName
    ? `${scoutCount ?? "—"} scout / ${gamePlanCount ?? "—"} plan`
    : "Setup needed";
  const title = gw.opponentName || "No opponent selected";
  const subtitle = gw.weekLabel || "Game week";
  const reminderHtml = reminders
    .map(
      (reminder) => `<button class="mobile-coach-notes-card__reminder is-${escapeHtml(
        reminder.level,
      )}" type="button"${_dashBuildMobileCoachReminderAttrs(reminder)}>
        <span class="mobile-coach-notes-card__reminder-label">${escapeHtml(reminder.label)}</span>
        <span class="mobile-coach-notes-card__reminder-detail">${escapeHtml(reminder.detail)}</span>
      </button>`,
    )
    .join("");

  card.innerHTML = `
    <div class="mobile-coach-notes-card__header">
      <div class="mobile-coach-notes-card__title-wrap">
        <span class="mobile-coach-notes-card__eyebrow">Mobile Notes</span>
        <h3 class="mobile-coach-notes-card__title">${escapeHtml(title)}</h3>
        <span class="mobile-coach-notes-card__subtitle">${escapeHtml(subtitle)}</span>
      </div>
      <span class="mobile-coach-notes-card__status">${escapeHtml(statusText)}</span>
    </div>
    <div class="mobile-coach-notes-card__metrics" aria-label="Mobile coach prep counts">
      <span><strong>${scoutCount ?? "—"}</strong> Scout</span>
      <span><strong>${gamePlanCount ?? "—"}</strong> Plan</span>
      <span><strong>${scriptCount ?? "—"}</strong> Script</span>
      <span><strong>${callSheetCount ?? "—"}</strong> Sheet</span>
    </div>
    <label class="mobile-coach-notes-card__label" for="mobileCoachNotesArea">Quick Notes</label>
    <textarea id="mobileCoachNotesArea" class="mobile-coach-notes-card__textarea"
      placeholder="Key matchup, openers, halftime adjustments..."
      data-oninput="onMobileCoachNotesChange" data-pass="value"${archive ? " readonly" : ""}>${escapeHtml(gw.notes || "")}</textarea>
    <div class="mobile-coach-notes-card__reminders" aria-label="Opponent reminders">
      ${reminderHtml}
    </div>`;
}

function renderCoachDailyHome(gameWeek, opponent, archive) {
  const home = document.getElementById("coachDailyHome");
  if (!home) return;
  const user = getCurrentAuthUser();
  const managed = user?.role === "coach" && user.managedCoach === true;
  home.hidden = !user || user.role === "player" || (managed && !canAccessCoachInbox(user));
  if (home.hidden) return;
  const prep = home.querySelector("#coachDailyPrep");
  const publishing = home.querySelector("#coachDailyPublishing");
  const practiceTile = home.querySelector("#coachDailyPractice");
  practiceTile.hidden = managed || Boolean(archive) || !canAccessTab("script");
  prep.hidden = managed;
  if (managed) {
    publishing.hidden = true;
    return;
  }
  const opponentName = opponent?.name || gameWeek.opponentName || "";
  prep.querySelector("h3").textContent = archive ? "Archived prep" : "Current prep";
  home.querySelector("#coachDailyPrepOpponent").textContent = opponentName || "No opponent selected";
  home.querySelector("#coachDailyPrepWeek").textContent = gameWeek.weekLabel || "Game week";
  const prepButton = home.querySelector("#coachDailyPrepButton");
  const canOpenPlan = opponentName && (typeof canAccessTab !== "function" || canAccessTab("gameplan"));
  prepButton.hidden = Boolean(archive && !canOpenPlan);
  prep.classList.toggle("is-awaiting-opponent", !archive && !opponentName);
  prepButton.dataset.action = canOpenPlan ? (archive ? "continueToModule" : "showTab") : "focusDashOpponentSelect";
  if (canOpenPlan) prepButton.dataset.arg = "gameplan";
  else delete prepButton.dataset.arg;
  const prepLabel = canOpenPlan ? "Open game plan" : opponentName ? "View opponent" : "Pick opponent";
  if (prepButton.textContent.trim() !== prepLabel || !prepButton.firstElementChild) {
    prepButton.innerHTML = `${communicationIcon(canOpenPlan ? "target" : "search")} ${prepLabel}`;
  }

  publishing.hidden = Boolean(archive) || typeof canPublishTeamStream !== "function" || !canPublishTeamStream() ||
    (typeof canAccessTab === "function" && !canAccessTab("script"));
  if (publishing.hidden) return;
  const practice = typeof _getLatestPlayerScriptPublish === "function" ? _getLatestPlayerScriptPublish() : null;
  const latest = typeof getLatestPublishActivity === "function" ? getLatestPublishActivity() : null;
  publishing.querySelector("#coachDailyPublishedPractice").textContent = practice?.label ||
    (practice?.count ? _dashPlural(practice.count, "published practice") : "No published practice");
  publishing.querySelector("#coachDailyPublishStatus").textContent = latest && latest.result !== "success"
    ? "Last publish needs attention"
    : practice?.count ? `${_dashPlural(practice.count, "practice")} visible to players` : "Open Practice to review publishing";
}

function renderDashboard() {
  try {
    if (isPlayerDashboardRole()) {
      renderPlayerDashboardHome();
      return;
    }
    const playerHome = document.getElementById("playerDashboardHome");
    if (playerHome) {
      _dashPlayerHeroObserver?.disconnect();
      _dashPlayerHeroObserver = null;
      const stream = document.getElementById("teamStreamHome");
      if (stream && playerHome.contains(stream)) playerHome.before(stream);
      playerHome.hidden = true;
      document.getElementById("playerDashboardIntro")?.replaceChildren();
      document.getElementById("playerDashboardStudy")?.replaceChildren();
    }
    if (typeof initTeamStreamHome === "function") initTeamStreamHome();

    // Populate opponent dropdown
    const select = document.getElementById("dashOpponentSelect");
    const searchInput = document.getElementById("dashSearchInput");
    const weekInput = document.getElementById("dashWeekLabel");
    const badge = document.getElementById("dashActiveOpponentBadge");

    if (!select) return;

    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    const archive = getSelectedGameWeekArchive();
    const gw = archive?.entry || getGameWeek();
    const activeOpponent = archive ? resolveGameWeekTaskOpponent(gw) : resolveGameWeekOpponent(opponents, gw);
    renderCoachDailyHome(gw, activeOpponent.opponent, archive);
    document.querySelectorAll('#dashboard :is([data-action="archiveGameWeek"], [data-action="duplicateGameWeek"])')
      .forEach((button) => { button.hidden = Boolean(archive); });
    const normalizedSearch = dashSearchTerm.trim().toLowerCase();

    if (searchInput && searchInput !== document.activeElement) {
      searchInput.value = dashSearchTerm;
    }

    const filteredOpponents = normalizedSearch
      ? opponents
        .map((opp, idx) => ({ opp, idx }))
        .filter(({ opp }) =>
          opp === activeOpponent.opponent ||
          [opp.name, `${opp.plays?.length || 0}`].join(" ").toLowerCase().includes(normalizedSearch),
        )
      : opponents.map((opp, idx) => ({ opp, idx }));

    let optHtml = '<option value="">— Select Opponent —</option>';
    filteredOpponents.forEach(({ opp, idx }) => {
      const sel = activeOpponent.index === idx ? "selected" : "";
      optHtml += `<option value="${idx}" ${sel}>${escapeHtml(opp.name)} (${_dashPlural(opp.plays?.length ?? 0, "play")})</option>`;
    });
    select.innerHTML = optHtml;
    select.disabled = Boolean(archive);
    if (select.labels[0]) select.labels[0].textContent = archive ? "Archived Opponent:" : "Active Opponent:";

    if (weekInput) {
      weekInput.readOnly = Boolean(archive);
      if (archive || weekInput !== document.activeElement) weekInput.value = gw.weekLabel || "";
    }

    const notesArea = document.getElementById("dashNotesArea");
    if (notesArea) {
      notesArea.readOnly = Boolean(archive);
      if (archive || notesArea !== document.activeElement) notesArea.value = gw.notes || "";
    }

    if (badge) {
      badge.innerHTML = gw.opponentName
        ? `<span class="dash-opp-active">${communicationIcon("ball-american-football")} ${escapeHtml(gw.opponentName)}${gw.weekLabel ? " — " + escapeHtml(gw.weekLabel) : ""}</span>`
        : '<span class="dash-opp-none">No opponent selected</span>';
    }

    renderMobileCoachNotesCard(gw, opponents, archive);
    renderGameWeekCommandCenter(gw, opponents, archive);
    renderTeamWorkspacePullSummary();
    renderTeamPublishLedgerSummary();
    renderAdminDiagnosticsTile();

    const cardsEl = document.getElementById("dashCards");
    if (cardsEl) cardsEl.hidden = Boolean(archive);
    if (cardsEl && !archive) {
      const playCount = typeof plays !== "undefined" ? plays.length : 0;
      const scriptCount = _dashGetScriptPlayCount();
      const savedScripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
      const savedScriptCount = Array.isArray(savedScripts)
        ? savedScripts.length
        : Object.keys(savedScripts).length;
      const wristbandCount =
        typeof wristbandCards !== "undefined" ? wristbandCards.length : 0;
      const savedWristbands = storageManager.get(
        STORAGE_KEYS.SAVED_WRISTBANDS,
        [],
      );

      const { count: csPlayCount, filled: csCatsFilled } = _dashSheetStats();

      const oppPlays = activeOpponent.opponent?.plays?.length || 0;

      const activeScriptName =
        document.getElementById("scriptName")?.value?.trim() ||
        "Practice Script";

      const practiceTile = document.getElementById("coachDailyPractice");
      if (practiceTile && !practiceTile.hidden) {
        document.getElementById("coachDailyPracticeName").textContent = activeScriptName;
        const calls = scriptCount ? _dashPlural(scriptCount, "call") : "No calls yet";
        document.getElementById("coachDailyPracticeCount").textContent = calls;
        document.getElementById("coachDailyCurrentPractice").textContent = `${activeScriptName} · ${calls}`;
      }

      cardsEl.innerHTML = `
      <div class="dash-card dash-card-playbook">
        <div class="dash-card-icon">${communicationIcon("books")}</div>
        <div class="dash-card-info">
          <div class="dash-card-value">${playCount}</div>
          <div class="dash-card-label">Plays Loaded</div>
          <button class="dash-card-link" data-action="showTab" data-arg="playbook">Open →</button>
        </div>
      </div>
      <div class="dash-card dash-card-script">
        <div class="dash-card-icon">${communicationIcon("clipboard-list")}</div>
        <div class="dash-card-info">
          <div class="dash-card-value">${scriptCount}</div>
          <div class="dash-card-label">On Script</div>
          <div class="dash-card-sub">${escapeHtml(activeScriptName)} • ${savedScriptCount} saved</div>
          <button class="dash-card-link" data-action="showTab" data-arg="script">Open →</button>
        </div>
      </div>
      <div class="dash-card dash-card-wristband">
        <div class="dash-card-icon">${communicationIcon("device-watch")}</div>
        <div class="dash-card-info">
          <div class="dash-card-value">${wristbandCount}</div>
          <div class="dash-card-label">Wristband Cards</div>
          <div class="dash-card-sub">${savedWristbands.length} saved</div>
          <button class="dash-card-link" data-action="showTab" data-arg="wristband">Open →</button>
        </div>
      </div>
      <div class="dash-card dash-card-tendencies">
        <div class="dash-card-icon">${communicationIcon("target")}</div>
        <div class="dash-card-info">
          <div class="dash-card-value">${oppPlays}</div>
          <div class="dash-card-label">Scouting Plays</div>
          <div class="dash-card-sub">${opponents.length} opponent${opponents.length !== 1 ? "s" : ""}</div>
          <button class="dash-card-link" data-action="showTab" data-arg="tendencies">Open →</button>
        </div>
      </div>
      <div class="dash-card dash-card-callsheet">
        <div class="dash-card-icon">${communicationIcon("folder")}</div>
        <div class="dash-card-info">
          <div class="dash-card-value">${csPlayCount}</div>
          <div class="dash-card-label">On Call Sheet</div>
          <div class="dash-card-sub">${csCatsFilled} categories</div>
          <button class="dash-card-link" data-action="showTab" data-arg="callsheet">Open →</button>
        </div>
      </div>
    `;

      cardsEl.querySelectorAll(".dash-card-value").forEach((el) => {
        const n = parseInt(el.textContent, 10);
        if (isNaN(n) || n <= 0) return;
        const key = el.parentElement?.parentElement?.className || el.textContent;
        if (_dashLastAnimatedValues[key] === n) {
          el.textContent = n;
          return;
        }
        _dashLastAnimatedValues[key] = n;
        _animateCountUp(el, n, 600);
      });
    }
    updateTabBadges();

    const scoutEl = document.getElementById("dashScoutingSection");
    if (scoutEl) {
      const opp = archive ? activeOpponent.opponent : getActiveOpponent();
      const hideScouting = Boolean(archive && !canAccessTab("tendencies"));
      scoutEl.hidden = hideScouting;
      if (!hideScouting && opp && (opp.plays?.length ?? 0) > 0) {
        const overall = queryTendencies(opp, {});
        const thirdDown = queryTendencies(opp, { down: ["3"] });
        const rz = queryTendencies(opp, { situation: ["Red Zone"] });
        scoutEl.innerHTML = `
        <h3 class="dash-section-title">${communicationIcon("target")} Scouting Summary — ${escapeHtml(opp.name)}</h3>
        <div class="dash-scout-grid">
          ${_dashBuildScoutCard("Overall", overall, { limitFront: 3, limitCov: 3 })}
          ${_dashBuildScoutCard("3rd Down", thirdDown, { limitFront: 2, limitCov: 2 })}
          ${_dashBuildScoutCard("Red Zone", rz, { limitFront: 2, limitCov: 2 })}
        </div>`;
      } else if (!hideScouting) {
        scoutEl.innerHTML = `
        <div class="dash-no-scouting">
          ${archive ? "<p>No scouting plays are available for this opponent.</p>" : `<p>Select an opponent above to see scouting intel here</p>
          <p class="dash-hint">Go to the <strong>Opponent Scout</strong> tab to add opponents and chart plays</p>`}
        </div>
      `;
      }
    }

    const linksEl = document.getElementById("dashQuickLinks");
    if (linksEl) linksEl.hidden = Boolean(archive);
    if (linksEl && !archive) {
      linksEl.innerHTML = `
      <h3 class="dash-section-title">${communicationIcon("bolt")} Quick Actions</h3>
      <div class="dash-links-grid">
        <button class="dash-link-btn" data-action="dashGoToTab" data-arg="script">${communicationIcon("clipboard-list")} Build Script</button>
        <button class="dash-link-btn" data-action="dashGoToTab" data-arg="callsheet">${communicationIcon("file")} Edit Call Sheet</button>
        <button class="dash-link-btn" data-action="dashGoToTab" data-arg="installation">${communicationIcon("archive")} Installation</button>
        <button class="dash-link-btn" data-action="dashGoToTab" data-arg="tendencies">${communicationIcon("chart-bar")} Chart Tendencies</button>
        <button class="dash-link-btn" data-action="dashGoToTab" data-arg="wristband">${communicationIcon("device-watch")} Wristband Maker</button>
        <button class="dash-link-btn dash-link-print" data-action="printFullGamePlan">${communicationIcon("printer")} Print Game Plan Packet</button>
        <button class="dash-link-btn" data-action="showStorageInfo">${communicationIcon("database")} Storage Info</button>
      </div>
    `;
    }

    renderSchedule();
    renderGamePlanSummary(archive);
    renderDashCallSheetCleanup(archive);
    if (typeof refreshQuestionsCard === "function") refreshQuestionsCard();
  } catch (err) {
    console.error("renderDashboard error:", err);
    showToast("Error loading dashboard.", { duration: 3000, type: "error" });
  }
}

const requestRenderDashboard =
  typeof createRAFRenderer === "function"
    ? createRAFRenderer(renderDashboard)
    : renderDashboard;

function renderSchedule() {
  const body = document.getElementById("dashScheduleBody");
  if (!body) return;
  const schedule = getSchedule();
  const gw = getGameWeek();
  const activeGame = _dashFindScheduleGame(gw, schedule);
  const normalizedSearch = dashSearchTerm.trim().toLowerCase();
  const focused = body.contains(document.activeElement) ? document.activeElement : null;
  const focusedGame = focused?.closest("tr")?.dataset.scheduleGame;
  const focusAdd = () => document.querySelector('#dashScheduleSection [data-action="addScheduleGame"]')?.focus({ preventScroll: true });

  if (schedule.length === 0) {
    body.innerHTML = `<div class="dash-schedule-empty">
      <p>No games scheduled yet. Add your season schedule to quickly set the active opponent each week.</p>
    </div>`;
    if (focused) focusAdd();
    return;
  }

  const filteredSchedule = normalizedSearch
    ? schedule
      .map((game, idx) => ({ game, idx }))
      .filter(({ game }) =>
        [game.week, game.date, game.opponent, game.location]
          .join(" ")
          .toLowerCase()
          .includes(normalizedSearch),
      )
    : schedule.map((game, idx) => ({ game, idx }));

  if (filteredSchedule.length === 0) {
    body.innerHTML = `<div class="dash-schedule-empty">
      <p>No schedule entries match "${escapeHtml(dashSearchTerm)}".</p>
    </div>`;
    if (focused) focusAdd();
    return;
  }

  let html = '<table class="dash-schedule-table"><thead><tr>';
  html +=
    "<th>Week</th><th>Date</th><th>Opponent</th><th>Location</th><th></th>";
  html += "</tr></thead><tbody>";
  filteredSchedule.forEach(({ game, idx }) => {
    const isActive = game === activeGame;
    const activeClass = isActive ? " dash-schedule-active" : "";
    const label = escapeAttr(`${game.week} vs ${game.opponent}`);
    html += `<tr class="${activeClass}" data-schedule-game="${escapeAttr(JSON.stringify(game))}">
      <td>${escapeHtml(game.week)}</td>
      <td>${escapeHtml(game.date)}</td>
      <td><strong>${escapeHtml(game.opponent)}</strong></td>
      <td>${escapeHtml(game.location)}</td>
      <td class="dash-schedule-actions">
        <button type="button" class="btn btn-sm btn-primary" data-action="setScheduleActive" data-idx="${idx}" title="Set as active game week" aria-label="Set as active game week for ${label}" aria-pressed="${isActive}">${communicationIcon("ball-american-football")}</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="removeScheduleGame" data-idx="${idx}" title="Remove" aria-label="Remove ${label}">${communicationIcon("trash")}</button>
      </td>
    </tr>`;
  });
  html += "</tbody></table>";
  body.innerHTML = html;
  if (focused) {
    const row = [...body.querySelectorAll("tr[data-schedule-game]")].find((entry) => entry.dataset.scheduleGame === focusedGame);
    const button = row?.querySelector(`button[data-action="${focused.dataset.action}"]`);
    if (button) button.focus({ preventScroll: true });
    else focusAdd();
  }
}

// Read the current workspace without initializing another tab or restoring drafts.
function _dashPlanCoverage(board) {
  if (!board || !canAccessTab("gameplan")) return "";
  const { groups, unmatched, canPlan } = _gpPracticeCoverage(board);
  const calls = [...groups.values()];
  const total = calls.length;
  if (!total && !unmatched.length) return "";
  const tiles = [];
  function tile(tab, label, value, detail) {
    tiles.push(`<button type="button" data-action="showTab" data-arg="${tab}">
      <span>${label}</span><strong>${value}</strong><small>${escapeHtml(detail)}</small></button>`);
  }
  tile("gameplan", "Plan Health", _gpComputePlanHealth(board).score + "%", "Open Game Plan");
  const fraction = (count) => total ? count + "/" + total : "—";
  if (canAccessTab("installation")) {
    const checklist = getTeachingChecklist();
    const ratings = checklist ? calls.map(({ play }) => getPlayInstallRating(play, checklist)) : [];
    tile("installation", "Installed", checklist ? fraction(ratings.filter((r) => r.maxStars && r.stars === r.maxStars).length) : "—",
      checklist ? "All components taught" : "Checklist unavailable or not started");
  }
  if (canPlan) {
    const count = calls.filter((call) => call.planned > 0).length;
    tile("script", "Practice", fraction(count), (total - count) + " unscheduled in open Script");
  }
  function placed(rows) {
    const keys = new Set(rows.filter((row) => resolveWorkflowPlay(row)).map(callSheetVariantKey));
    return fraction(calls.filter(({ source, variant }) =>
      keys.has(callSheetVariantKey({ ...source, personnelVariantId: variant }))).length);
  }
  if (canAccessTab("callsheet")) {
    try {
      const settings = callSheetNeedsInit ? _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET_SETTINGS, {}) : callSheetSettings;
      const sheet = callSheetNeedsInit ? _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET, {}) : callSheet;
      const { nextFront, nextBack } = buildCallSheetCategoryLists(settings);
      const hidden = getHiddenCallSheetCategoryIds(settings);
      const rows = [...nextFront, ...nextBack].filter(({ id }) => !hidden.has(id))
        .flatMap(({ id }) => [...(sheet[id]?.left || []), ...(sheet[id]?.right || [])]);
      tile("callsheet", "Call Sheet", placed(rows), callSheetNeedsInit ? "Visible saved categories" : "Visible categories");
    } catch {
      tile("callsheet", "Call Sheet", "—", "Sheet unavailable");
    }
  }
  if (canAccessTab("wristband")) {
    const rows = _gpVisibleWristbandCalls(wristbandCards.map((_, index) => index));
    tile("wristband", "Wristband", placed(rows), "On current cards");
  }
  return `<section class="dash-plan-coverage"><h4>Game-week coverage</h4>
    <p>${total} matched calls by personnel version · Holding excluded${unmatched.length ? " · " + unmatched.length + " unmatched copies excluded" : ""}</p>
    <div>${tiles.join("")}</div></section>`;
}

function renderGamePlanSummary(archive = getSelectedGameWeekArchive()) {
  const section = document.getElementById("dashGamePlanSection");
  if (!section) return;
  section.hidden = Boolean(archive);
  if (archive) return;
  const gw = getGameWeek();

  if (!gw.opponentName) {
    section.innerHTML = "";
    return;
  }

  const { calls, entries, holding } = _csDraftedSource(gw.opponentName);
  const boardSize = calls.length;
  const typeCounts = new Map();
  for (const play of calls) {
    const type = canonicalPlayType(play.type) || "Other";
    typeCounts.set(type, (typeCounts.get(type) || 0) + 1);
  }
  const breakdownHtml = [...typeCounts]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([type, count]) =>
        `<div class="dash-gp-row"><span>${escapeHtml(type)}</span><strong>${count}</strong></div>`,
    )
    .join("");

  const flagCount = (flag) => new Set(entries.filter(({ play }) => _gpHasFlag(play, flag))
    .map(({ play }) => callSheetVariantKey(play) || _gpAssignmentIdentity(play))).size;
  const wbCount = flagCount("wb");
  const jvCount = flagCount("jv");
  const flagsHtml = `
    <div class="dash-gp-flags">
      <div class="dash-gp-flag dash-gp-flag-board" title="Parked in Holding and excluded from drafted totals">
        <span class="dash-gp-flag-icon">${communicationIcon("target")}</span>
        <span class="dash-gp-flag-num">${holding}</span>
        <span class="dash-gp-flag-label">Holding</span>
      </div>
      <div class="dash-gp-flag dash-gp-flag-wb" title="Plays marked for a wristband">
        <span class="dash-gp-flag-icon">${communicationIcon("device-watch")}</span>
        <span class="dash-gp-flag-num">${wbCount}</span>
        <span class="dash-gp-flag-label">Wristband</span>
      </div>
      <div class="dash-gp-flag dash-gp-flag-jv" title="Plays marked for JV or freshmen">
        <span class="dash-gp-flag-icon">${communicationIcon("users")}</span>
        <span class="dash-gp-flag-num">${jvCount}</span>
        <span class="dash-gp-flag-label">JV</span>
      </div>
    </div>`;

  section.innerHTML = `<div class="dash-gameplan-card">
    <h3 class="dash-section-title">${communicationIcon("target")} Game Plan — ${escapeHtml(gw.opponentName)}</h3>
    <div class="dash-gp-summary">
      <div class="dash-gp-total">
        <div class="dash-gp-total-num">${boardSize}</div>
        <div class="dash-gp-total-label">Drafted Calls</div>
      </div>
      <div class="dash-gp-breakdown">
        <div class="dash-gp-breakdown-title">By Type</div>
        ${breakdownHtml}
      </div>
    </div>
    ${flagsHtml}
    ${_dashPlanCoverage(entries[0]?.sourceBoard)}
    <div class="dash-gameplan-actions">
      <button class="btn btn-sm btn-primary" data-action="filterPlaybookToGamePlan" title="View all board calls, including Holding">${communicationIcon("books")} View in Playbook</button>
      <button class="btn btn-sm btn-success" data-action="sendDashboardGamePlanToBoxes" title="Auto-place tagged plays into the Game Plan boxes">${communicationIcon("target")} Import Tagged Calls</button>
    </div>
  </div>`;
}

function renderDashCallSheetCleanup(archive = getSelectedGameWeekArchive()) {
  const section = document.getElementById("dashCleanupSection");
  if (!section) return;
  section.hidden = Boolean(archive);
  if (archive) return;

  if (typeof CALLSHEET_CATEGORIES === "undefined" || !Array.isArray(CALLSHEET_CATEGORIES)) {
    section.innerHTML = "";
    return;
  }

  const gw = getGameWeek();
  const draft = gw.opponentName ? _dashDraftedTargets(gw.opponentName) : null;

  // Build per-category stats
  const items = getCallSheetTransferCategories().map((cat) => {
    const { filled, target } = _dashCategoryStats(cat.id);
    let status = "ok";
    if (filled === 0) status = "empty";
    else if (target > 0 && filled < target) status = "under";
    return { cat, filled, target, status };
  });

  const toFix = items.filter((i) => i.status !== "ok");
  const empties = items.filter((i) => i.status === "empty").length;
  const unders = items.filter((i) => i.status === "under").length;

  const dn = (cat) =>
    typeof getCategoryDisplayName === "function" ? getCategoryDisplayName(cat) : cat.name;

  if (toFix.length === 0) {
    section.innerHTML = `<div class="dash-cleanup-card">
      <h3 class="dash-section-title" id="dashCleanupTitle" tabindex="-1">Call Sheet Cleanup</h3>
      <div class="dash-cleanup-empty-state">${communicationIcon("circle-check")} Every Call Sheet category has plays.</div>
    </div>`;
    return;
  }

  const oppLabel = gw.opponentName ? escapeHtml(gw.opponentName) : "—";
  const gpLabel = gw.opponentName
    ? `<strong>${draft.count}</strong> drafted Game Plan calls for ${oppLabel}`
    : `<em>No opponent selected — pick one above to fill from a Game Plan.</em>`;

  const itemsHtml = toFix
    .map(({ cat, filled, target, status }) => {
      const matchCount = draft?.targets.get(cat.id)?.length || 0;
      const cls = status === "empty" ? "is-empty" : "";
      const statPill =
        status === "empty"
          ? `<span class="pill-empty">empty</span>`
          : `<span class="pill-under">${filled} / ${target}</span>`;
      const fillBtn = gw.opponentName
        ? `<button class="btn btn-sm btn-primary" data-action="dashFillCategoryFromGamePlan" data-arg="${escapeHtml(cat.id)}" title="${matchCount} matching Game Plan play${matchCount === 1 ? "" : "s"}">${communicationIcon("inbox")} Fill (${matchCount})</button>`
        : `<button class="btn btn-sm" disabled title="Select an opponent above">${communicationIcon("inbox")} Fill</button>`;
      return `<div class="dash-cleanup-item ${cls}">
        <div class="dash-cleanup-item-title">
          <span class="dash-cleanup-swatch" style="background:${escapeHtml(cat.color || "#999")};"></span>
          ${escapeHtml(dn(cat))}
        </div>
        <div class="dash-cleanup-item-stats">${statPill} • ${filled} play${filled === 1 ? "" : "s"}${target > 0 ? ` (target ${target})` : ""}</div>
        <div class="dash-cleanup-item-actions">
          ${fillBtn}
          <button class="btn btn-sm btn-secondary" data-action="dashOpenCallSheetCategory" data-arg="${escapeHtml(cat.id)}" title="Jump to this category in the Call Sheet" aria-label="Jump to this category in the Call Sheet">${communicationIcon("external-link")}</button>
        </div>
      </div>`;
    })
    .join("");

  section.innerHTML = `<div class="dash-cleanup-card">
    <h3 class="dash-section-title" id="dashCleanupTitle" tabindex="-1">Call Sheet Cleanup</h3>
    <div class="dash-cleanup-summary">
      <div><strong>${empties}</strong> empt${empties === 1 ? "y" : "ies"} • <strong>${unders}</strong> under target</div>
      <div>${gpLabel}</div>
    </div>
    <div class="dash-cleanup-grid">${itemsHtml}</div>
  </div>`;
}

function printFullGamePlan() {
  try {
    const gw = getGameWeek();
    const opp = getActiveOpponent();
    let html = '<div class="gp-print-wrap">';

    html += `<div class="gp-print-header">
    <h1>Game Plan${gw.opponentName ? " — vs. " + escapeHtml(gw.opponentName) : ""}${gw.weekLabel ? " (" + escapeHtml(gw.weekLabel) + ")" : ""}</h1>
    <p class="gp-print-date">${new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</p>
  </div>`;

    if (gw.notes && gw.notes.trim()) {
      html += `<div class="gp-print-section">
      <h2 class="gp-print-section-title">Game Week Notes</h2>
      <div class="gp-print-notes">${escapeHtml(gw.notes).replace(/\n/g, "<br>")}</div>
    </div>`;
    }

    if (opp && (opp.plays?.length ?? 0) > 0) {
      const overall = queryTendencies(opp, {});
      const thirdDown = queryTendencies(opp, { down: ["3"] });
      const rz = queryTendencies(opp, { situation: ["Red Zone"] });

      html += `<div class="gp-print-section">
      <h2 class="gp-print-section-title">Scouting Report — ${escapeHtml(opp.name)} (${overall.total} charted plays)</h2>
      <div class="gp-scout-grid">`;

      const sections = [
        { label: "Overall", data: overall },
        { label: "3rd Down", data: thirdDown },
        { label: "Red Zone", data: rz },
      ];

      sections.forEach((section) => {
        html += `<div class="gp-scout-col">
        <h3>${section.label} (${section.data.total})</h3>
        <table class="gp-scout-table">
          <tr><th>Fronts</th><th>%</th></tr>
          ${section.data.topFront
            .slice(0, 4)
            .map(
              (front) =>
                `<tr><td>${escapeHtml(front.term)}</td><td>${front.pct}%</td></tr>`,
            )
            .join("")}
        </table>
        <table class="gp-scout-table">
          <tr><th>Coverages</th><th>%</th></tr>
          ${section.data.topCoverage
            .slice(0, 4)
            .map(
              (coverage) =>
                `<tr><td>${escapeHtml(coverage.term)}</td><td>${coverage.pct}%</td></tr>`,
            )
            .join("")}
        </table>
        <p class="gp-blitz-line">Blitz Rate: <strong>${scoutBlitzLabel(section.data)}</strong></p>
        ${section.data.topStunt && section.data.topStunt.length > 0 ? `<p class="gp-stunt-line">Top Stunt: ${escapeHtml(section.data.topStunt[0].term)} (${section.data.topStunt[0].pct}%)</p>` : ""}
      </div>`;
      });

      html += `</div></div>`;
    }

    if (typeof CALLSHEET_FRONT !== "undefined") {
      ["Front", "Back"].forEach((pageName) => {
        const categories = pageName === "Front" ? CALLSHEET_FRONT : CALLSHEET_BACK;
        const filledCats = categories.filter((cat) => {
          const data = callSheet[cat.id];
          return data && (data.left || []).length + (data.right || []).length > 0;
        });
        if (filledCats.length === 0) return;

        html += `<div class="gp-print-section gp-cs-section">
        <h2 class="gp-print-section-title">Call Sheet — ${pageName} Page</h2>
        <div class="gp-cs-grid">`;

        filledCats.forEach((cat) => {
          const data = callSheet[cat.id] || { left: [], right: [] };
          const displayName =
            typeof getCategoryDisplayName === "function"
              ? getCategoryDisplayName(cat)
              : cat.name;
          const allPlays = [...(data.left || []), ...(data.right || [])];
          const textColor = _dashCategoryTextColor(cat.color);

          html += `<div class="gp-cs-cat">
          <div class="gp-cs-cat-header" style="background:${cat.color};color:${textColor}">${displayName} (${allPlays.length})</div>
          <div class="gp-cs-cat-plays">`;

          if ((data.left || []).length > 0) {
            html += `<div class="gp-cs-hash-group"><span class="gp-cs-hash-label">L:</span> `;
            html += (data.left || [])
              .map(
                (play) =>
                  `<span class="gp-cs-play">${typeof getFullCall === "function" ? getFullCall(play) : escapeHtml(play.play || play.name || "?")}</span>`,
              )
              .join(", ");
            html += `</div>`;
          }
          if ((data.right || []).length > 0) {
            html += `<div class="gp-cs-hash-group"><span class="gp-cs-hash-label">R:</span> `;
            html += (data.right || [])
              .map(
                (play) =>
                  `<span class="gp-cs-play">${typeof getFullCall === "function" ? getFullCall(play) : escapeHtml(play.play || play.name || "?")}</span>`,
              )
              .join(", ");
            html += `</div>`;
          }

          html += `</div></div>`;
        });

        html += `</div></div>`;
      });
    }

    html += "</div>";

    const container = document.getElementById("callSheetPrint");
    const content = document.getElementById("callSheetPrintContent");
    content.innerHTML = html;
    container.classList.remove("hidden");
    document.body.dataset.printMode = "gameplan";

    setupPrintPageStyle(
      "@media print { @page { size: letter; margin: 0.4in; } }",
    );

    setTimeout(() => {
      try {
        const restoreTitle = setPrintTitle("Game Plan", gw.opponentName || "");
        window.print();
        restoreTitle();
      } finally {
        container.classList.add("hidden");
        delete document.body.dataset.printMode;
      }
    }, 100);
  } catch (err) {
    console.error("printFullGamePlan error:", err);
    document.getElementById("callSheetPrint")?.classList?.add("hidden");
    delete document.body.dataset.printMode;
    showToast("Error generating game plan print.", {
      duration: 4000,
      type: "error",
    });
  }
}
