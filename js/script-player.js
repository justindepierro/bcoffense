// script-player.js — Saved script management and player-facing script loading
// Extracted from script-storage.js

let playerScriptImageStatusRefreshPending = false;
let playerScriptImageKeysLoaded = false;

function _isScriptStudyPortalUser() {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return currentUser?.role === "player" ||
    (currentUser?.role === "coach" && currentUser?.managedCoach === true);
}

const PLAYER_SCRIPT_RESP_KEYS = [
  ...RESP_POSITIONS.map((pos) => pos.key),
  ...LEGACY_RESP_POSITIONS.map((pos) => pos.key),
];

function isSavedScriptPlayerVisible(record) {
  return (
    record?.playerVisible === true ||
    record?.playerVisible === "true" ||
    record?.playerVisible === 1 ||
    record?.playerVisible === "1"
  );
}

function isSavedScriptDeleted(record) {
  return Boolean(record?.deletedAt);
}

// A practice is identified by its coach-facing title and date. The numeric
// record id remains its stable storage id, but this key lets us repair the
// historic "Save as Copy" behavior that created two indistinguishable
// practices for the same day.
function getSavedScriptDocumentKey(record) {
  const name = String(record?.name || "").trim().toLocaleLowerCase();
  const date = String(record?.date || "").trim();
  return name ? `${name}\u001f${date}` : "";
}

function getSavedScriptRecordTime(record) {
  return Math.max(
    Date.parse(record?.updatedAt || "") || 0,
    Date.parse(record?.playerPublishedAt || "") || 0,
    Date.parse(record?.savedAt || "") || 0,
  );
}

function savedScriptDocumentSnapshot(record, reason) {
  const copy = typeof safeDeepClone === "function"
    ? safeDeepClone(record)
    : JSON.parse(JSON.stringify(record || {}));
  if (copy && typeof copy === "object") copy.versions = [];
  return {
    versionId: `${record?.id || "script"}-${Date.now()}-${reason}`,
    savedAt: record?.updatedAt || record?.savedAt || new Date().toISOString(),
    reason,
    record: copy,
  };
}

// Old builds could create same-name/same-date records through "Save as Copy".
// Keep the newest record as the living practice, preserve the older record in
// its local history, and carry forward its player availability. This is a
// one-time, recoverable consolidation: the older record is moved to Trash,
// never erased.
function reconcileDuplicateSavedScriptDocuments(records) {
  const active = Array.isArray(records) ? records.filter((record) => !isSavedScriptDeleted(record)) : [];
  const byDocument = new Map();
  active.forEach((record) => {
    const key = getSavedScriptDocumentKey(record);
    if (!key) return;
    const group = byDocument.get(key) || [];
    group.push(record);
    byDocument.set(key, group);
  });

  let changed = false;
  let latestPublished = null;
  byDocument.forEach((group) => {
    if (group.length < 2) return;
    const ordered = [...group].sort((left, right) => {
      const delta = getSavedScriptRecordTime(right) - getSavedScriptRecordTime(left);
      return delta || String(right?.id || "").localeCompare(String(left?.id || ""));
    });
    const primary = ordered[0];
    const wasPublished = ordered.some((record) => isSavedScriptPlayerVisible(record));
    const timestamp = new Date().toISOString();

    if (wasPublished && !isSavedScriptPlayerVisible(primary)) {
      primary.playerVisible = true;
      primary.playerPublishedAt = timestamp;
      primary.updatedAt = timestamp;
      latestPublished = primary;
      changed = true;
    }

    ordered.slice(1).forEach((duplicate) => {
      const snapshot = savedScriptDocumentSnapshot(duplicate, "merged duplicate copy");
      const priorVersions = Array.isArray(primary.versions) ? primary.versions : [];
      primary.versions = [snapshot, ...priorVersions]
        .filter((entry, index, list) => entry?.versionId && list.findIndex((candidate) => candidate?.versionId === entry.versionId) === index)
        .slice(0, 20);
      duplicate.playerVisible = false;
      duplicate.deletedAt = timestamp;
      duplicate.deletedBy = "document-consolidation";
      duplicate.updatedAt = timestamp;
      changed = true;
    });
  });

  return { changed, latestPublished };
}

function getActiveSavedScripts(options = {}) {
  return getSavedScripts(options).filter((record) => !isSavedScriptDeleted(record));
}

function getDeletedSavedScripts(options = {}) {
  return getSavedScripts(options).filter((record) => isSavedScriptDeleted(record));
}

function normalizeSavedScriptRecord(record, index = 0) {
  const normalized = record && typeof record === "object" ? record : {};
  return {
    id: normalized.id ?? Date.now() + index,
    name: String(normalized.name || `Saved Script ${index + 1}`),
    date: String(normalized.date || ""),
    period: String(normalized.period || ""),
    tempo: String(normalized.tempo || ""),
    playerVisible: isSavedScriptPlayerVisible(normalized),
    plays: Array.isArray(normalized.plays) ? normalized.plays : [],
    workspace:
      normalized.workspace && typeof normalized.workspace === "object"
        ? normalized.workspace
        : null,
    savedAt: normalized.savedAt || "",
    updatedAt: normalized.updatedAt || normalized.savedAt || "",
    deletedAt: normalized.deletedAt || "",
    deletedBy: normalized.deletedBy || "",
    versions: Array.isArray(normalized.versions) ? normalized.versions : [],
    playerPublishedAt: normalized.playerPublishedAt || "",
    playerUnpublishedAt: normalized.playerUnpublishedAt || "",
  };
}

function getSavedScripts(options = {}) {
  const stored = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [], { throwOnError: options.throwOnError === true });
  if (options.throwOnError && (!stored || typeof stored !== "object")) {
    throw new Error("Saved scripts are invalid.");
  }
  const rawScripts = Array.isArray(stored)
    ? stored
    : stored && typeof stored === "object"
      ? Object.values(stored)
      : [];
  const normalizedScripts = rawScripts.map((record, index) =>
    normalizeSavedScriptRecord(record, index),
  );
  const reconciliation = reconcileDuplicateSavedScriptDocuments(normalizedScripts);
  const needsRepair =
    reconciliation.changed ||
    !Array.isArray(stored) ||
    rawScripts.some((record, index) => {
      const normalized = normalizedScripts[index];
      return (
        normalized.id !== record?.id ||
        normalized.name !== record?.name ||
        normalized.date !== (record?.date || "") ||
        normalized.period !== (record?.period || "") ||
        normalized.tempo !== (record?.tempo || "") ||
        normalized.playerVisible !== isSavedScriptPlayerVisible(record) ||
        normalized.plays !== record?.plays ||
        normalized.workspace !== record?.workspace ||
        normalized.savedAt !== (record?.savedAt || "") ||
        normalized.updatedAt !== (record?.updatedAt || record?.savedAt || "") ||
        normalized.deletedAt !== (record?.deletedAt || "") ||
        normalized.deletedBy !== (record?.deletedBy || "") ||
        normalized.versions !== record?.versions ||
        normalized.playerPublishedAt !== (record?.playerPublishedAt || "") ||
        normalized.playerUnpublishedAt !== (record?.playerUnpublishedAt || "")
      );
    });

  const shouldRepair = options?.repair !== false;
  if (needsRepair && shouldRepair) {
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, normalizedScripts);
  }

  // The repaired document should reach players like any other meaningful
  // script update. Delay this until the current stack has finished reading
  // storage so this normalizer never re-enters itself synchronously.
  if (shouldRepair && reconciliation.latestPublished) {
    const published = reconciliation.latestPublished;
    setTimeout(() => {
      recordPlayerPublishStatus("scripts", {
        updatedAt: published.playerPublishedAt || published.updatedAt || new Date().toISOString(),
        label: published.name || "Practice script",
        id: published.id || "",
        visibility: "published",
      }).catch(() => {});
    }, 0);
  }

  return normalizedScripts;
}

function getPlayerScriptStudyStats(scriptPlays = []) {
  const playsForDay = Array.isArray(scriptPlays)
    ? scriptPlays.filter((item) => item && !item.isSeparator)
    : [];
  const stats = {
    playCount: playsForDay.length,
    diagramCount: 0,
    ruleCount: 0,
    noteCount: 0,
  };

  playsForDay.forEach((play) => {
    if (
      window.playImages &&
      typeof window.playImages.hasForPlay === "function" &&
      window.playImages.hasForPlay(play)
    ) {
      stats.diagramCount += 1;
    }
    if (PLAYER_SCRIPT_RESP_KEYS.some((key) => String(play[key] || "").trim())) {
      stats.ruleCount += 1;
    }
    if (String(play.playerNotes || play.respNotes || "").trim()) {
      stats.noteCount += 1;
    }
  });

  return stats;
}

function queuePlayerScriptImageStatusRefresh() {
  if (
    playerScriptImageKeysLoaded ||
    playerScriptImageStatusRefreshPending ||
    !window.playImages ||
    typeof window.playImages.loadKeys !== "function"
  ) {
    return;
  }
  playerScriptImageStatusRefreshPending = true;
  window.playImages
    .loadKeys()
    .then(() => {
      playerScriptImageKeysLoaded = true;
      playerScriptImageStatusRefreshPending = false;
      renderPlayerLoadedScriptBar();
    })
    .catch(() => {
      playerScriptImageStatusRefreshPending = false;
    });
}

function getSavedScriptStats(savedScript) {
  const plays = Array.isArray(savedScript?.plays) ? savedScript.plays : [];
  const playCount = plays.filter((play) => !play.isSeparator).length;
  const periodCount = plays.filter((play) => play.isSeparator).length;
  const totalReps = plays.reduce(
    (sum, play) => sum + (!play.isSeparator ? play.reps || 1 : 0),
    0,
  );
  const runCount = plays.filter(
    (play) => !play.isSeparator && classifyRunPass(play.type) === "run",
  ).length;
  const passCount = plays.filter(
    (play) => !play.isSeparator && classifyRunPass(play.type) === "pass",
  ).length;
  const periods = plays
    .filter((play) => play.isSeparator)
    .map((play) => play.label)
    .join(", ");
  const dateStr = savedScript.date
    ? new Date(savedScript.date + "T00:00:00").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    })
    : "No date";
  const savedTime = savedScript.savedAt
    ? new Date(savedScript.savedAt).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "";

  return {
    playCount,
    periodCount,
    totalReps,
    runCount,
    passCount,
    periods,
    dateStr,
    savedTime,
  };
}

function _playerPublishStatusStorageKey() {
  return typeof STORAGE_KEYS !== "undefined" && STORAGE_KEYS.PLAYER_PUBLISH_STATUS
    ? STORAGE_KEYS.PLAYER_PUBLISH_STATUS
    : "playerPublishStatus";
}

function _playerPublishTimestamp(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function isPlayerScriptPublishPending(savedScript) {
  const changedAt = _playerPublishTimestamp(savedScript?.playerVisible
    ? savedScript.playerPublishedAt : savedScript?.playerUnpublishedAt);
  if (!changedAt) return false;
  const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
  return _playerPublishTimestamp(settings?.lastRemoteExportDate) < changedAt;
}

function _formatCoachPublishTime(value) {
  const ts = _playerPublishTimestamp(value);
  if (!ts) return "Not tracked yet";
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function _formatCoachPublishRelative(value) {
  const ts = _playerPublishTimestamp(value);
  if (!ts) return "";
  const delta = Math.max(0, Date.now() - ts);
  const mins = Math.floor(delta / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function getPlayerPublishStatus() {
  if (typeof storageManager === "undefined" || typeof storageManager.get !== "function") return {};
  const raw = storageManager.get(_playerPublishStatusStorageKey(), {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

async function recordPlayerPublishStatus(kind, details = {}, opts = {}) {
  if (!kind || typeof storageManager === "undefined" || typeof storageManager.set !== "function") return false;
  const updatedAt = details.updatedAt || new Date().toISOString();
  const publishJobKey = typeof window.queueWorkspaceSyncJob === "function"
    ? window.queueWorkspaceSyncJob("player", kind, {
      queuedLabel: "Player update queued — publishing shortly",
      runningLabel: "Publishing update to players...",
      doneLabel: "Player update published",
      errorLabel: "Player update needs attention — saved on this device",
    })
    : "";
  if (publishJobKey && typeof window.startWorkspaceSyncJob === "function") {
    window.startWorkspaceSyncJob(publishJobKey, { label: "Publishing update to players..." });
  }
  const status = getPlayerPublishStatus();
  const previous = status[kind] && typeof status[kind] === "object" ? status[kind] : {};
  status[kind] = {
    ...previous,
    ...details,
    updatedAt,
  };
  storageManager.set(_playerPublishStatusStorageKey(), status);
  // The status write above is part of the canonical workspace. Media, quiz,
  // and script handoffs should reach player devices promptly rather than wait
  // for the ordinary edit autosave batch.
  let publishResult = opts.awaitCompletion !== true;
  if (typeof window.requestImmediateTeamPublish === "function") {
    try {
      publishResult = await window.requestImmediateTeamPublish(kind, {
        awaitCompletion: opts.awaitCompletion === true,
      });
    } catch (_err) {
      publishResult = false;
    }
  }
  // A player receipt cannot remain "running" if Cloudflare did not accept or
  // finish the canonical workspace commit. Leaving it green forever makes the
  // coach believe a phone should already have the update when it cannot.
  if (publishResult === false && publishJobKey && typeof window.failWorkspaceSyncJob === "function") {
    const error = new Error("Cloudflare did not confirm the player update. It is saved locally and needs a retry.");
    window.failWorkspaceSyncJob(publishJobKey, error, {
      label: "Player update needs attention — saved on this device",
      retry: () => recordPlayerPublishStatus(kind, details, opts),
    });
  }
  // The canonical publish loop writes the activity entry only after the
  // server returns its immutable release revision. Do not create a premature
  // local “success” row here: this function may merely have queued the work.
  renderCoachPublishStatus();
  // A player alert must describe a release that already committed. A queued
  // background publish can legitimately take a moment, and announcing it
  // first creates a notification whose Practice link cannot resolve yet.
  const releaseConfirmed = publishResult !== false && opts.awaitCompletion === true;
  if (releaseConfirmed && typeof notifyPlayersOfTeamUpdate === "function") {
    notifyPlayersOfTeamUpdate(kind, details).catch(() => { });
  }
  return publishResult !== false;
}

function _savedScriptHasPlays(savedScript) {
  return savedScript.plays.some((play) => play && !play.isSeparator);
}

function _getLatestPlayerScriptPublish() {
  const visible = getActiveSavedScripts({ repair: false }).filter((savedScript) =>
    savedScript.playerVisible &&
    _savedScriptHasPlays(savedScript) &&
    !isPlayerScriptPublishPending(savedScript),
  );
  const latest = visible
    .map((savedScript) => ({
      savedScript,
      updatedAt: savedScript.playerPublishedAt || savedScript.savedAt || "",
    }))
    .filter((entry) => _playerPublishTimestamp(entry.updatedAt))
    .sort((a, b) => _playerPublishTimestamp(b.updatedAt) - _playerPublishTimestamp(a.updatedAt))[0];
  return {
    count: visible.length,
    updatedAt: latest?.updatedAt || "",
    label: latest?.savedScript?.name || "",
  };
}

function _getLatestQuizSourcePublish() {
  let settings = {};
  if (typeof _getPlayerQuizSourceSettings === "function") {
    settings = _getPlayerQuizSourceSettings();
  } else if (typeof storageManager !== "undefined" && typeof storageManager.get === "function") {
    const key = typeof STORAGE_KEYS !== "undefined" && STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS
      ? STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS
      : "playerQuizSourceSettings";
    settings = storageManager.get(key, {});
  }
  const latest = Object.entries(settings && typeof settings === "object" ? settings : {})
    .map(([key, entry]) => ({
      key,
      state: entry?.state || "",
      updatedAt: entry?.updatedAt || "",
    }))
    .filter((entry) => _playerPublishTimestamp(entry.updatedAt))
    .sort((a, b) => _playerPublishTimestamp(b.updatedAt) - _playerPublishTimestamp(a.updatedAt))[0];
  return {
    count: Object.keys(settings && typeof settings === "object" ? settings : {}).length,
    updatedAt: latest?.updatedAt || "",
    label: latest ? `${latest.key.replace(":", " ")} (${latest.state || "set"})` : "",
  };
}

function _coachPublishStatusItem({ kind, title, updatedAt, label, detail, tone }) {
  const hasTime = Boolean(_playerPublishTimestamp(updatedAt));
  const rel = _formatCoachPublishRelative(updatedAt);
  return `<div class="coach-publish-status-item coach-publish-status-item--${escapeAttr(tone || (hasTime ? "ready" : "empty"))}">
    <span class="coach-publish-status-item__kind">${escapeHtml(kind)}</span>
    <strong>${escapeHtml(title)}</strong>
    <span>${escapeHtml(hasTime ? _formatCoachPublishTime(updatedAt) : "Not tracked yet")}</span>
    <small>${escapeHtml(label || detail || (rel ? `Changed ${rel}` : "No player-facing update recorded."))}</small>
  </div>`;
}

function renderCoachPublishStatus() {
  const panel = document.getElementById("coachPublishStatusPanel");
  if (!panel) return;
  if (typeof canEditUser === "function" && !canEditUser()) {
    panel.innerHTML = "";
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const scriptStatus = _getLatestPlayerScriptPublish();
  const mediaStatus = getPlayerPublishStatus();
  const diagramStatus = mediaStatus.diagrams || {};
  const clipStatus = mediaStatus.clips || {};
  const quizStatus = _getLatestQuizSourcePublish();
  const diagramCount = Number(diagramStatus.count) || 0;
  const visibleLabel = scriptStatus.count === 1 ? "1 script visible to players" : `${scriptStatus.count} scripts visible to players`;
  const quizLabel = quizStatus.count === 1 ? "1 quiz source configured" : `${quizStatus.count} quiz sources configured`;
  panel.innerHTML = `
    <section class="coach-publish-status" aria-label="Player publish status">
      <div class="coach-publish-status__head">
        <div>
          <span>Player publish status</span>
          <strong>What players can receive</strong>
        </div>
        <small>Use this to separate old-device cache reports from content that has not been published yet.</small>
      </div>
      <div class="coach-publish-status__grid">
        ${_coachPublishStatusItem({
          kind: "Scripts",
          title: scriptStatus.updatedAt ? "Last script publish" : "No player script publish",
          updatedAt: scriptStatus.updatedAt,
          label: scriptStatus.label ? `${scriptStatus.label} - ${visibleLabel}` : visibleLabel,
        })}
        ${_coachPublishStatusItem({
          kind: "Diagrams",
          title: diagramStatus.updatedAt ? "Last diagram update" : "No diagram update tracked",
          updatedAt: diagramStatus.updatedAt,
          label: diagramStatus.label || (diagramCount > 0
            ? `${diagramCount} diagram${diagramCount === 1 ? "" : "s"} published`
            : "Tracked after next upload."),
        })}
        ${_coachPublishStatusItem({
          kind: "Clips",
          title: clipStatus.updatedAt ? "Last clip update" : "No clip update tracked",
          updatedAt: clipStatus.updatedAt,
          label: clipStatus.label || "Tracked after next clip upload or delete.",
        })}
        ${_coachPublishStatusItem({
          kind: "Quizzes",
          title: quizStatus.updatedAt ? "Last quiz source change" : "No quiz source changes",
          updatedAt: quizStatus.updatedAt,
          label: quizStatus.label ? `${quizLabel} - ${quizStatus.label}` : quizLabel,
        })}
      </div>
    </section>
  `;
}

const SAVED_SCRIPT_PLAYER_BADGE = '<span class="saved-card-badge saved-card-badge-player">Player Login</span>';

function renderSavedScriptPublishMeta(savedScript) {
  const publishedAt = savedScript.playerPublishedAt || "";
  const unpublishedAt = savedScript.playerUnpublishedAt || "";
  if (savedScript.playerVisible && !_savedScriptHasPlays(savedScript)) {
    return '<div class="saved-card-publish-meta"><span>Add plays to publish</span></div>';
  }
  if (isPlayerScriptPublishPending(savedScript)) {
    return `<div class="saved-card-publish-meta" role="status">
      <span>${savedScript.playerVisible ? "Publish pending" : "Removal pending"}</span>
      <strong>Waiting for Team Sync</strong>
    </div>`;
  }
  if (savedScript.playerVisible && publishedAt) {
    return `<div class="saved-card-publish-meta saved-card-publish-meta--visible">
      <span>Published to players</span>
      <strong>${escapeHtml(_formatCoachPublishTime(publishedAt))}</strong>
    </div>`;
  }
  if (!savedScript.playerVisible && unpublishedAt) {
    return `<div class="saved-card-publish-meta">
      <span>Removed from players</span>
      <strong>${escapeHtml(_formatCoachPublishTime(unpublishedAt))}</strong>
    </div>`;
  }
  return "";
}

function refreshSavedScriptPublishReceipts() {
  const pending = document.querySelectorAll("#savedScriptsList .saved-card-publish-meta[role='status']");
  if (!pending.length) return;
  const scripts = new Map(getActiveSavedScripts({ repair: false }).map((script) => [String(script.id), script]));
  for (const receipt of pending) {
    const card = receipt.closest("[data-saved-script-id]");
    const savedScript = scripts.get(card?.dataset.savedScriptId);
    if (!savedScript || isPlayerScriptPublishPending(savedScript)) continue;
    receipt.outerHTML = renderSavedScriptPublishMeta(savedScript);
    if (savedScript.playerVisible && _savedScriptHasPlays(savedScript)) {
      card.querySelector(".saved-card-title-row")?.insertAdjacentHTML("beforeend", SAVED_SCRIPT_PLAYER_BADGE);
    }
  }
}

function getPlayerPublishedScripts() {
  return getActiveSavedScripts({ repair: false })
    .filter((savedScript) => savedScript.playerVisible)
    .sort((a, b) => {
      const aStamp = Math.max(
        Date.parse(`${a.date || ""}T00:00:00`) || 0,
        Date.parse(a.savedAt || "") || 0,
      );
      const bStamp = Math.max(
        Date.parse(`${b.date || ""}T00:00:00`) || 0,
        Date.parse(b.savedAt || "") || 0,
      );
      if (bStamp !== aStamp) return bStamp - aStamp;
      return String(a.name).localeCompare(String(b.name));
    });
}

// Published scripts are snapshots. Older snapshots can predate the permanent
// media ID, even though their source play has since received one. Backfill the
// snapshot before the next automatic team sync so a fresh player device asks
// Cloudflare for the same canonical diagram as the coach workspace.
async function hydratePlayerScriptMediaIds() {
  if (typeof canEditUser === "function" && !canEditUser()) return { changed: 0 };
  if (typeof storageManager === "undefined" || !STORAGE_KEYS?.SAVED_SCRIPTS) return { changed: 0 };
  return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => {
    const savedScripts = getSavedScripts({ repair: false });
    const playbook = typeof plays !== "undefined" && Array.isArray(plays) ? plays : [];
    if (!savedScripts.length || !playbook.length || typeof getPlayMediaId !== "function") {
      return { changed: 0 };
    }
    let changed = 0;
    savedScripts.forEach((savedScript) => {
      if (!savedScript?.playerVisible || !Array.isArray(savedScript.plays)) return;
      savedScript.plays.forEach((scriptPlay) => {
        if (!scriptPlay || scriptPlay.isSeparator) return;
        const source = typeof findPlaybookSourceForPlay === "function"
          ? findPlaybookSourceForPlay(scriptPlay, playbook)
          : null;
        const mediaId = getPlayMediaId(source || scriptPlay);
        if (!mediaId || scriptPlay.mediaId === mediaId) return;
        scriptPlay.mediaId = mediaId;
        changed += 1;
      });
    });
    if (!changed) return { changed: 0 };
    assertReady();
    const shouldQueueCloudAutoPush = typeof queueCloudAutoPush === "function";
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts, {
      skipCloudAutoPush: shouldQueueCloudAutoPush,
    })) {
      throw new Error("Could not save published script media ID updates.");
    }
    if (shouldQueueCloudAutoPush) {
      queueCloudAutoPush(STORAGE_KEYS.SAVED_SCRIPTS, "player-media-id-backfill");
    }
    return { changed };
  });
}

function tracePlayerScriptAction(phase, payload = {}, level = "info") {
  const publishedScripts = getPlayerPublishedScripts();
  const data = {
    phaseAction: payload.action || "loadPublishedPlayerScript",
    role:
      typeof getCurrentAuthUser === "function"
        ? getCurrentAuthUser()?.role || ""
        : "",
    activeTab:
      typeof currentActiveTab !== "undefined"
        ? currentActiveTab
        : document.body?.dataset.activeTab || "",
    publishedCount: publishedScripts.length,
    currentScriptPlays: Array.isArray(script)
      ? script.filter((entry) => entry && !entry.isSeparator).length
      : 0,
    ...payload,
  };
  if (typeof traceAppAction === "function") {
    traceAppAction(`player script ${phase}`, data, {}, level);
    return;
  }
  const logger =
    level === "error"
      ? console.error
      : level === "warn"
        ? console.warn
        : console.info;
  logger.call(console, `[BC player script trace] ${phase}`, data);
}

function renderPlayerScriptLauncher() {
  const section = document.getElementById("playerScriptLauncherSection");
  const list = document.getElementById("playerScriptLauncherList");
  if (!section || !list) return;
  const archive = list.querySelector(".player-practice-archive");
  const archiveWasOpen = archive?.open;
  const focused = document.activeElement;
  const hadArchiveFocus = archive?.querySelector(":scope > summary") === focused;
  const expandedStudyOptions = new Set(Array.from(
    archive?.querySelectorAll(".player-script-card__options[open]") || [],
    (options) => options.closest("[data-practice-id]").dataset.practiceId,
  ));
  const focusedCard = list.contains(focused)
    ? focused.closest("[data-practice-id]")
    : null;
  const focusedPracticeId = focusedCard?.dataset.practiceId;
  const focusedAction = focusedPracticeId ? focused.dataset.action : "";

  const isStudyPortal = _isScriptStudyPortalUser();
  if (!isStudyPortal) {
    section.hidden = true;
    list.innerHTML = "";
    return;
  }

  const publishedScripts = getPlayerPublishedScripts();
  const hasLoadedPlayerPractice = getCurrentAuthUser()?.role === "player" &&
    !section.closest("#script")?.classList.contains("script-player-practice-landing") &&
    activeScriptSaveId !== null;
  const currentName = document.getElementById("scriptName")?.value || "";
  const currentDate = document.getElementById("scriptDate")?.value || "";
  const todayValue = new Date().toISOString().slice(0, 10);
  const headerTitle = section.querySelector(".player-script-launcher-header h4");
  if (headerTitle) {
    // A player always returns to one Practice destination. Calling the rest
    // of the list "other" scripts made the normal resume path feel like an
    // unrelated workspace after leaving Swipe View.
    headerTitle.textContent = "Practice scripts";
  }

  if (publishedScripts.length === 0) {
    section.hidden = false;
    list.innerHTML = `
      <div class="player-script-empty player-study-state">
        No team practice script has been published yet.
      </div>
    `;
    return;
  }

  const visibleScripts = publishedScripts
    .map((savedScript) => {
      const stats = getSavedScriptStats(savedScript);
      const isCurrent = hasLoadedPlayerPractice
        ? String(savedScript.id) === String(activeScriptSaveId)
        : currentName === savedScript.name && currentDate === (savedScript.date || "");
      return { savedScript, stats, isCurrent };
    });

  // A player should have one obvious place to start. Prefer the packet already
  // loaded on this device, then the team's selected/default release. The rest
  // remain available as a quiet archive instead of competing with today's work.
  const defaultScript = getDefaultPlayerPublishedScript();
  const featuredScript =
    visibleScripts.find((entry) => entry.isCurrent) ||
    visibleScripts.find(
      (entry) => String(entry.savedScript.id) === String(defaultScript?.id || ""),
    ) ||
    visibleScripts[0];
  const archivedScripts = visibleScripts.filter(
    (entry) => entry !== featuredScript,
  );
  const showLoadedPractice = hasLoadedPlayerPractice && featuredScript.isCurrent;

  const renderScriptCard = ({ savedScript, stats, isCurrent }, options = {}) => {
    const featured = Boolean(options.featured);
    const eyebrow = featured
      ? (isCurrent ? "Current practice" : "Latest practice")
      : (savedScript.date === todayValue ? "Today" : "Published Script");
    const scriptId = escapeHtml(String(savedScript.id));
    const quizProgress = typeof getPlayerQuizScriptProgress === "function"
      ? getPlayerQuizScriptProgress(savedScript.id, savedScript.name, stats.playCount)
      : null;
    const quizProgressText = quizProgress
      ? `${quizProgress.icon ? `${quizProgress.icon} ` : ""}${quizProgress.points ? `${quizProgress.label} · ${quizProgress.points} pts` : quizProgress.label}`
      : "";

    return `
      <article class="player-script-card${featured ? " player-script-card--featured" : ""}${isCurrent ? " is-current" : ""}" data-practice-id="${scriptId}">
        <div class="player-script-card__body">
          <div class="player-script-card__eyebrow">${escapeHtml(eyebrow)}</div>
          <div class="player-script-card__title-row">
            <div class="player-script-card__title">${escapeHtml(savedScript.name)}</div>
            ${isCurrent ? '<span class="player-script-card__badge">Ready</span>' : ""}
          </div>
          <div class="player-script-card__meta">
            <span>${escapeHtml(stats.dateStr)}</span>
            <span>${stats.playCount} plays</span>
            <span>${stats.totalReps} reps</span>
            ${stats.periodCount > 0 ? `<span>${stats.periodCount} periods</span>` : ""}
          </div>
          ${quizProgress ? `
            <div class="player-script-card__quiz-progress">
              <span class="player-quiz-progress-badge${quizProgress.icon ? " has-icon" : ""}">${escapeHtml(quizProgressText)}</span>
              ${quizProgress.latest ? `<span>${quizProgress.answered}/${quizProgress.total || stats.playCount} questions</span>` : ""}
            </div>
          ` : ""}
        </div>
        <div class="player-script-card__actions">
          <button type="button" class="btn btn-primary btn-sm player-script-card__primary-action"
            data-action="openPlayerCurrentScriptPresentation" data-arg="${scriptId}"
            title="Open this published practice in Swipe View">
            ${featured ? "Open Swipe View" : "Open practice"}
          </button>
          ${_renderSavedPracticeShareButton(savedScript, "btn btn-secondary btn-sm")}
          ${featured ? `
            <button type="button" class="btn btn-secondary btn-sm" data-action="openPlayerQuizHubForScript"
              data-arg="${scriptId}" title="Choose position and quiz type before starting">Quiz setup</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="openPlayerScriptChat"
              data-arg="${scriptId}" title="Ask questions about this practice">Questions</button>
          ` : `
            <details class="player-script-card__options"${expandedStudyOptions.has(String(savedScript.id)) ? " open" : ""}>
              <summary>Study options <span aria-hidden="true">⌄</span></summary>
              <div class="player-script-card__option-list">
                <button type="button" class="btn btn-sm" data-action="openPlayerQuizHubForScript"
                  data-arg="${scriptId}" title="Choose position and quiz type before starting">Quiz setup</button>
                <button type="button" class="btn btn-sm" data-action="openPlayerScriptChat"
                  data-arg="${scriptId}" title="Ask questions about this practice">Questions</button>
              </div>
            </details>
          `}
        </div>
      </article>
    `;
  };

  section.hidden = showLoadedPractice && archivedScripts.length === 0;
  list.innerHTML = `
    ${showLoadedPractice ? "" : `<section class="player-practice-current" aria-label="Current practice">
      ${renderScriptCard(featuredScript, { featured: true })}
    </section>`}
    ${archivedScripts.length ? `
      <details class="player-practice-archive"${archiveWasOpen ? " open" : ""}>
        <summary>
          <span>
            <strong>Previous practices</strong>
            <small>${escapeHtml(archivedScripts[0].savedScript.name || "Published practice")}${archivedScripts.length > 1 ? ` + ${archivedScripts.length - 1} more` : ""}</small>
          </span>
          <span>${archivedScripts.length}</span>
        </summary>
        <div class="player-practice-archive__list">
          ${archivedScripts.map((entry) => renderScriptCard(entry)).join("")}
        </div>
      </details>
    ` : ""}
  `;
  const archiveSummary = list.querySelector(".player-practice-archive > summary");
  if (hadArchiveFocus) {
    focusLayerElement(archiveSummary);
  } else if (focusedPracticeId) {
    const practiceId = CSS.escape(focusedPracticeId);
    const card = list.querySelector(`[data-practice-id="${practiceId}"]`);
    const selector = focusedAction
      ? `[data-action="${CSS.escape(focusedAction)}"]`
      : ".player-script-card__options > summary";
    if (!focusLayerElement(card?.querySelector(selector))) focusLayerElement(archiveSummary);
  }
}

// Player practice is a stable landing surface, never the coach Script
// workbench that happens to sit behind an active packet. Keep the loaded data
// in memory so Resume remains instant, but hide the editable workspace when a
// player exits Swipe View or returns from a suspended phone session.
function showPlayerPracticeLanding() {
  if (!_isScriptStudyPortalUser()) return false;
  const scriptPanel = document.getElementById("script");
  if (!scriptPanel) return false;
  scriptPanel.classList.add("script-player-practice-landing");
  renderPlayerScriptLauncher();
  renderPlayerLoadedScriptBar();
  if (typeof showTab === "function" && currentActiveTab !== "script") showTab("script");
  return true;
}

function openPlayerScriptChat(id = "") {
  const requestedId = String(id ?? "").trim();
  // Swipe View rebuilds the Practice cards when it closes. Find the exact
  // replacement button and reopen its disclosures if the card is archived.
  const returnFocus = () => {
    const control = document.getElementById("playerScriptLauncherList")?.querySelector(
      `[data-action="openPlayerScriptChat"][data-arg="${CSS.escape(requestedId)}"]`,
    );
    const archive = control?.closest(".player-practice-archive");
    const options = control?.closest(".player-script-card__options");
    if (archive) archive.open = true;
    if (options) options.open = true;
    return control;
  };
  const opened = requestedId
    ? presentPublishedPlayerScript(requestedId, { returnFocus })
    : openPlayerCurrentScriptPresentation();
  if (opened) {
    setTimeout(() => {
      if (typeof openPresentationDiscussion === "function") {
        openPresentationDiscussion();
      }
    }, 350);
  }
}

function renderPlayerLoadedScriptBar() {
  const section = document.getElementById("playerScriptNowBar");
  const title = document.getElementById("playerScriptNowTitle");
  const meta = document.getElementById("playerScriptNowMeta");
  const hint = document.getElementById("playerScriptNowHint");
  if (!section || !title || !meta || !hint) return;

  const isPlayer = _isScriptStudyPortalUser();
  const playsForDay = Array.isArray(script) ? script.filter((item) => !item?.isSeparator) : [];
  if (!isPlayer || playsForDay.length === 0) {
    section.hidden = true;
    title.textContent = "";
    meta.textContent = "";
    hint.textContent = "";
    return;
  }

  const stats = getSavedScriptStats({
    plays: script,
    date: document.getElementById("scriptDate")?.value || "",
    savedAt: "",
  });
  section.hidden = false;
  title.textContent = document.getElementById("scriptName")?.value || "Practice Script";
  const progress = getCurrentAuthUser()?.role === "player" && activeScriptSaveId &&
    typeof getPlayerQuizScriptProgress === "function"
    ? getPlayerQuizScriptProgress(activeScriptSaveId, title.textContent, stats.playCount)
    : null;
  meta.innerHTML = [
    stats.dateStr,
    `${stats.playCount} plays`,
    `${stats.totalReps} reps`,
    stats.periodCount > 0 ? `${stats.periodCount} periods` : "",
    progress?.latest ? `${progress.answered}/${progress.total || stats.playCount} quiz questions` : "",
  ]
    .filter(Boolean)
    .map((value) => `<span>${escapeHtml(value)}</span>`)
    .join("");
  hint.innerHTML = `
    <span>Open Swipe View to study the full call, diagram, rules, and questions.</span>
  `;
  queuePlayerScriptImageStatusRefresh();
}

function startPlayerScriptQuiz(id = "", options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const requestedId = id !== undefined && id !== null ? String(id) : "";
  let quizSourceId = requestedId;
  let quizTitle = opts.title || "Practice Script Quiz";
  const loadedPlayCount = Array.isArray(script)
    ? script.filter((entry) => entry && !entry.isSeparator).length
    : 0;
  if (requestedId) {
    if (
      typeof isPlayerQuizSourceAvailable === "function" &&
      !isPlayerQuizSourceAvailable("script", requestedId)
    ) {
      showToast("Coach has not opened that script quiz yet.", { type: "warning" });
      return false;
    }
    const requestedScript = getPlayerPublishedScripts().find((savedScript) => String(savedScript.id) === requestedId);
    if (requestedScript?.name && !opts.title) quizTitle = requestedScript.name;
    const loaded = loadPublishedPlayerScript(requestedId, {
      skipToast: true,
      toastMessage: "Practice loaded for quiz.",
      keepCurrentTab: opts.keepCurrentTab === true,
    });
    if (!loaded) return false;
  } else if (!loadedPlayCount) {
    const fallbackScript = getDefaultPlayerPublishedScript("");
    if (!fallbackScript) {
      showToast("Open a published practice before starting Quiz.", {
        type: "warning",
      });
      if (typeof showTab === "function") showTab("script");
      return false;
    }
    quizSourceId = String(fallbackScript.id || "");
    quizTitle = fallbackScript.name || quizTitle;
    const loaded = loadPublishedPlayerScript(fallbackScript.id, {
      skipToast: true,
      toastMessage: "Practice loaded for quiz.",
      keepCurrentTab: opts.keepCurrentTab === true,
    });
    if (!loaded) return false;
  } else if (typeof showTab === "function") {
    showTab("script");
  }

  if (typeof startScriptQuiz === "function") {
    if (!quizTitle || quizTitle === "Practice Script Quiz") {
      quizTitle = document.getElementById("scriptName")?.value || quizTitle;
    }
    startScriptQuiz({
      items: Array.isArray(opts.items) ? opts.items : undefined,
      sourceType: "script",
      sourceId: quizSourceId,
      title: quizTitle || "Practice Script Quiz",
      positionKey: opts.positionKey,
      positionMode: opts.positionMode,
      mode: opts.mode,
      returnDestination: opts.returnDestination,
    });
    return true;
  }
  showToast("Quiz is not available yet.", { type: "warning" });
  return false;
}

function _renderSavedPracticeShareButton(savedScript, className) {
  if (!savedScript?.id || typeof canPublishTeamStream !== "function" || !canPublishTeamStream()) return "";
  return `<button type="button" class="${className}" data-action="shareSavedPracticeToBulletin"
    data-arg="${escapeAttr(savedScript.id)}" title="Share to Bulletin Board" aria-label="Share ${escapeAttr(savedScript.name)} to Bulletin Board">Share</button>`;
}

function loadSavedScriptsList() {
  const savedScripts = getActiveSavedScripts({ repair: false });
  const deletedScripts = getDeletedSavedScripts({ repair: false });
  const container = document.getElementById("savedScriptsList");
  const section = document.getElementById("savedScriptsSection");
  if (!container || !section) return;
  const focused = document.activeElement;
  const focusedVisibilityId = container.contains(focused) &&
    focused.matches('[data-onchange="togglePlayerScriptAccess"]') ? focused.dataset.arg : "";

  if (savedScripts.length === 0 && deletedScripts.length === 0 && !canEditUser()) {
    section.classList.add("hidden");
    renderCoachPublishStatus();
    loadFullDayScriptList();
    renderPlayerScriptLauncher();
    renderPlayerLoadedScriptBar();
    if (_isScriptStudyPortalUser() &&
      window.playImages && typeof window.playImages.prefetchForPlays === "function") {
      setTimeout(() => window.playImages.prefetchForPlays(script).catch(() => {}), 250);
    }
    return;
  }

  section.classList.remove("hidden");
  container.innerHTML = savedScripts
    .map((savedScript) => {
      const stats = getSavedScriptStats(savedScript);
      const restoresWorkspace = Boolean(savedScript.workspace);
      const isCurrent = String(activeScriptSaveId) === String(savedScript.id);

      return `
            <div class="saved-script-card" data-saved-script-id="${escapeAttr(savedScript.id)}">
                <div class="saved-card-main">
	                  <div class="saved-card-title-row">
	                    <div class="saved-card-title">${escapeHtml(savedScript.name)}</div>
	                    ${isCurrent ? '<span class="saved-card-badge">Current</span>' : ""}
	                      ${savedScript.playerVisible && _savedScriptHasPlays(savedScript) && !isPlayerScriptPublishPending(savedScript) ? SAVED_SCRIPT_PLAYER_BADGE : ""}
	                  </div>
	                  <div class="saved-card-meta">
	                    <span>📅 ${stats.dateStr}</span>
	                    <span>📝 ${stats.playCount} plays</span>
	                    <span>🔁 ${stats.totalReps} reps</span>
	                    ${stats.periodCount > 0 ? `<span>📂 ${stats.periodCount} periods</span>` : ""}
	                  </div>
	                  <div class="saved-card-meta saved-card-meta-secondary">
	                    <span>🏃 ${stats.runCount} run</span>
	                    <span>🎯 ${stats.passCount} pass</span>
	                    ${restoresWorkspace ? '<span>🧭 Restores workspace</span>' : ""}
	                    ${stats.savedTime ? `<span>💾 ${stats.savedTime}</span>` : ""}
	                  </div>
                    ${renderSavedScriptPublishMeta(savedScript)}
	                  ${stats.periods ? `<div class="saved-card-periods">${escapeHtml(stats.periods)}</div>` : ""}
	                </div>
	                <div class="saved-card-actions">
                      <label class="saved-player-toggle" data-auth-edit-only="true"
                        title="Show this script on player logins">
                        <input type="checkbox" data-onchange="togglePlayerScriptAccess"
                          data-arg="${escapeAttr(savedScript.id)}" data-pass="event" ${savedScript.playerVisible ? "checked" : ""} />
                        <span>Player login</span>
                      </label>
	                    <button class="saved-load-btn" data-action="loadScript" data-sid="${savedScript.id}" title="Load this script">Load</button>
                      ${_renderSavedPracticeShareButton(savedScript, "saved-load-btn")}
	                    <button class="saved-copy-btn" data-action="duplicateSavedScript" data-sid="${savedScript.id}" title="Create a separate draft copy">Copy</button>
	                    <button class="saved-rename-btn" data-action="openSavedScriptsArchive" data-sid="${escapeAttr(savedScript.id)}" title="View version history" aria-label="View version history">🛟</button>
	                    <button class="saved-rename-btn" data-action="renameSavedScript" data-sid="${escapeAttr(savedScript.id)}" title="Rename script" aria-label="Rename script">✏️</button>
	                    <button class="saved-del-btn" data-action="deleteSavedScript" data-sid="${escapeAttr(savedScript.id)}" title="Delete script" aria-label="Delete script">✕</button>
	                </div>
            </div>
        `;
    })
    .join("") || "<p>No locally saved scripts yet.</p>";

  const archiveButton = document.getElementById("savedScriptsArchiveBtn");
  if (archiveButton) {
    archiveButton.hidden = false;
    archiveButton.textContent = deletedScripts.length
      ? `🛟 Recovery (${deletedScripts.length})`
      : "🛟 Recovery";
  }

  renderCoachPublishStatus();
  loadFullDayScriptList();
  renderPlayerScriptLauncher();
  renderPlayerLoadedScriptBar();
  if (focusedVisibilityId) {
    focusLayerElement(container.querySelector(
      `[data-onchange="togglePlayerScriptAccess"][data-arg="${CSS.escape(focusedVisibilityId)}"]`,
    ));
  }
}

function openSavedScriptsWorkspace(opts = {}) {
  if (opts.mobile && typeof setMobileScriptEditMode === "function") {
    setMobileScriptEditMode(true, { focusCurrent: false });
  }
  if (typeof openScriptToolsDrawer === "function") {
    openScriptToolsDrawer();
  }
  loadSavedScriptsList();

  requestAnimationFrame(() => {
    const savedSection = document.getElementById("savedScriptsSection");
    const drawerBody = document.querySelector("#scriptToolsDrawer .script-tools-drawer-body");
    if (!savedSection || savedSection.classList.contains("hidden")) {
      showToast("No saved scripts yet.", { duration: 2500, type: "info" });
      return;
    }
    scrollElementWithinPanel(savedSection, { block: "start", behavior: "smooth" });
    if (drawerBody) drawerBody.scrollTop = savedSection.offsetTop;
    savedSection.classList.add("saved-scripts--spotlight");
    setTimeout(() => savedSection.classList.remove("saved-scripts--spotlight"), 1600);
  });
}

function openMobileScriptLoader() {
  openSavedScriptsWorkspace({ mobile: true });
}

function loadSavedScriptRecord(scriptData, opts = {}) {
  if (!scriptData || isSavedScriptDeleted(scriptData)) return false;
  try {
    // Do not replace a named script while its short autosave is still aimed at
    // the old editor state. The flush is local and synchronous; a failed local
    // write keeps this workspace open rather than losing the coach's edit.
    if (
      typeof flushPendingScriptAutosaveBeforeWorkspaceChange === "function" &&
      !flushPendingScriptAutosaveBeforeWorkspaceChange()
    ) {
      showToast("Could not save the current script locally. Keep it open and try again before loading another script.", {
        duration: 5000,
        type: "error",
      });
      return false;
    }
    // `scriptData` was read before the flush. Re-resolve it so choosing Load
    // on the already-open script never hydrates an older in-memory copy over
    // the freshly persisted edit.
    const records = opts.reviewed ? getActiveSavedScripts({ repair: false }) :
      typeof getSavedScripts === "function" ? getSavedScripts() : [];
    if (opts.reviewed && !opts.reviewed(records)) return false;
    const refreshed = records.find((candidate) =>
      String(candidate?.id) === String(scriptData.id) && !isSavedScriptDeleted(candidate));
    if (refreshed) scriptData = refreshed;
    resetActiveScriptIdentity();
    document.getElementById("scriptName").value = scriptData.name;
    document.getElementById("scriptDate").value = scriptData.date;
    script = safeDeepClone(scriptData.plays);
    bulkSelectedRows.clear();
    activeScriptSaveId = scriptData.id ?? null;
    activeScriptSaveTitle = scriptData.name || "Practice Script";
    activeScriptSavedAt = scriptData.savedAt || "";

    const hasPlays = script.some((play) => !play.isSeparator);
    const hasSeparator = script.some((play) => play.isSeparator);
    if (hasPlays && !hasSeparator) {
      script.unshift({
        isSeparator: true,
        label: scriptData.period || scriptData.name || "Period 1",
        minutes: 0,
        color: UI_COLORS.periodDefault,
        id: Date.now() + Math.random(),
      });
    }

    restoreSavedScriptWorkspace(scriptData.workspace);
    if (_isScriptStudyPortalUser()) {
      collapsedPeriods = new Set();
    }
    endScriptEditHistoryWindow();
    historyManager.clear("script");
    renderScript();
    renderAvailablePlays();
    loadSavedScriptsList();
    markScriptClean();
    discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
    if (!opts.skipToast) {
      showToast(opts.toastMessage || `Loaded "${scriptData.name}"`);
    }
    return true;
  } catch (err) {
    console.error("loadSavedScriptRecord error:", err);
    showToast(
      opts.errorMessage || "❌ Error loading script.",
      { duration: 4000, type: "error" },
    );
    return false;
  }
}

async function loadScript(id, { reviewed } = {}) {
  try {
    const savedScripts = reviewed ? getActiveSavedScripts({ repair: false }) : getSavedScripts();
    if (reviewed && !reviewed(savedScripts)) return false;
    const scriptData = savedScripts.find((savedScript) => String(savedScript.id) === String(id) && !isSavedScriptDeleted(savedScript));
    if (!scriptData) return;
    if (
      typeof confirmUnnamedScriptBeforeLibraryLoad === "function" &&
      !(await confirmUnnamedScriptBeforeLibraryLoad())
    ) {
      return false;
    }
    return loadSavedScriptRecord(scriptData, { reviewed });
  } catch (err) {
    console.error("loadScript error:", err);
    showToast("❌ Error loading script.", { duration: 4000, type: "error" });
    return false;
  }
}

async function duplicateSavedScript(id) {
  if (
    typeof confirmUnnamedScriptBeforeLibraryLoad === "function" &&
    !(await confirmUnnamedScriptBeforeLibraryLoad())
  ) {
    return null;
  }
  if (!flushPendingScriptAutosaveBeforeWorkspaceChange()) {
    showToast("Could not save the current script locally. Keep it open and try again before copying.", { type: "error" });
    return null;
  }
  const savedScripts = getSavedScripts();
  const source = savedScripts.find((record) => String(record?.id) === String(id) && !isSavedScriptDeleted(record));
  if (!source) return null;
  const copiedAt = new Date().toISOString();
  const base = String(source.name || "Practice Script").trim() || "Practice Script";
  const name = typeof getUniqueSavedScriptCopyName === "function"
    ? getUniqueSavedScriptCopyName(base, savedScripts)
    : `${base} — Copy`;
  const copy = {
    ...safeDeepClone(source),
    id: Date.now(),
    name,
    playerVisible: false,
    playerPublishedAt: "",
    playerUnpublishedAt: "",
    savedAt: copiedAt,
    updatedAt: copiedAt,
    deletedAt: "",
    deletedBy: "",
    versions: [],
  };
  savedScripts.push(copy);
  if (!persistScriptLibraryChange(savedScripts, "Could not confirm the script copy. Try again.")) return null;
  loadSavedScriptRecord(copy, { toastMessage: `Opened draft copy "${name}"` });
  showToast(`📄 Created a separate draft: "${name}".`);
  return copy;
}

function getPlayerPublishedScriptById(id) {
  const normalizedId = String(id);
  const publishedScripts = getPlayerPublishedScripts();
  const scriptData = publishedScripts.find(
    (savedScript) => String(savedScript.id) === normalizedId,
  ) || null;
  if (!scriptData) {
    tracePlayerScriptAction(
      "lookup miss",
      {
        id: normalizedId,
        availableIds: publishedScripts.map((savedScript) =>
          String(savedScript.id),
        ),
      },
      "warn",
    );
  }
  return scriptData;
}

function getDefaultPlayerPublishedScript(id = "") {
  if (id !== "" && id !== undefined && id !== null) {
    return getPlayerPublishedScriptById(id);
  }
  const publishedScripts = getPlayerPublishedScripts();
  if (publishedScripts.length === 0) return null;
  const todayValue = new Date().toISOString().slice(0, 10);
  const currentName = document.getElementById("scriptName")?.value || "";
  const currentDate = document.getElementById("scriptDate")?.value || "";
  return publishedScripts.find(
    (savedScript) =>
      savedScript.date === todayValue ||
      (savedScript.name === currentName &&
        (savedScript.date || "") === currentDate),
  ) || publishedScripts[0];
}

function loadPublishedPlayerScript(id, opts = {}) {
  tracePlayerScriptAction("load start", { id: String(id) });
  const scriptData = getPlayerPublishedScriptById(id);
  if (!scriptData) {
    tracePlayerScriptAction(
      "load failed",
      { id: String(id), reason: "not-published-or-missing" },
      "warn",
    );
    if (!opts.skipToast) {
      showToast("⚠️ That script is not published for player logins.", {
        type: "warning",
      });
    }
    return null;
  }

  // A normal practice load opens the player practice surface. Quiz launches
  // need the packet without leaving the Quiz page.
  document.getElementById("script")?.classList.remove("script-player-practice-landing");

  if (!opts.keepCurrentTab && typeof showTab === "function") {
    showTab("script");
    tracePlayerScriptAction("show tab", {
      id: String(scriptData.id),
      name: scriptData.name,
    });
  } else if (!opts.keepCurrentTab) {
    tracePlayerScriptAction(
      "show tab skipped",
      { id: String(scriptData.id), reason: "showTab-missing" },
      "warn",
    );
  }
  const loaded = loadSavedScriptRecord(scriptData, {
    skipToast: opts.skipToast,
    toastMessage: opts.toastMessage || `Loaded "${scriptData.name}"`,
    errorMessage: "❌ Error loading published player script.",
  });
  tracePlayerScriptAction(loaded ? "load complete" : "load failed", {
    id: String(scriptData.id),
    name: scriptData.name,
    loaded,
    loadedPlays: Array.isArray(script)
      ? script.filter((entry) => entry && !entry.isSeparator).length
      : 0,
    reason: loaded ? "" : "loadSavedScriptRecord-returned-false",
  }, loaded ? "info" : "warn");
  return loaded ? scriptData : null;
}

function presentPublishedPlayerScript(id, { returnFocus } = {}) {
  const returnContext = {
    tab: typeof currentActiveTab === "string" ? currentActiveTab : "",
    scrollY: Number(window.scrollY || 0),
    focus: returnFocus || (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  };
  tracePlayerScriptAction("present start", {
    action: "presentPublishedPlayerScript",
    id: String(id),
  });
  const scriptData = loadPublishedPlayerScript(id, { skipToast: true });
  if (!scriptData) {
    tracePlayerScriptAction(
      "present failed",
      {
        action: "presentPublishedPlayerScript",
        id: String(id),
        reason: "script-load-failed",
      },
      "warn",
    );
    return false;
  }
  if (typeof setPlayPresentationMode === "function") {
    setPlayPresentationMode("player");
  }
  const opened =
    typeof openScriptPresentation === "function"
      ? openScriptPresentation(undefined, { returnContext })
      : false;
  tracePlayerScriptAction(opened ? "present opened" : "present failed", {
    action: "presentPublishedPlayerScript",
    id: String(scriptData.id),
    name: scriptData.name,
    opened,
    reason: opened ? "" : "openScriptPresentation-returned-false",
  }, opened ? "info" : "warn");
  if (!opened) {
    showToast("Script loaded, but no plays were available to present.", {
      type: "warning",
    });
    return false;
  }
  showToast(`Opened "${scriptData.name}" in swipe view`);
  return true;
}

function openPlayerCurrentScriptPresentation(id = "") {
  const requestedId = id !== undefined && id !== null ? String(id).trim() : "";
  const loadedPlayCount = Array.isArray(script)
    ? script.filter((entry) => entry && !entry.isSeparator).length
    : 0;
  tracePlayerScriptAction("current presentation start", {
    action: "openPlayerCurrentScriptPresentation",
    id: requestedId,
    loadedPlayCount,
  });

  // A launcher card always provides its script ID. Honor that explicit choice
  // before considering whatever script happened to be loaded earlier in this
  // browser session; otherwise a player can reopen an older practice instead
  // of the card they just selected.
  if (requestedId) {
    tracePlayerScriptAction("current presentation requested", {
      action: "openPlayerCurrentScriptPresentation",
      id: requestedId,
      reason: "explicit-published-script",
    });
    return presentPublishedPlayerScript(requestedId);
  }

  if (loadedPlayCount > 0) {
    if (typeof setPlayPresentationMode === "function") {
      setPlayPresentationMode("player");
    }
    const opened =
      typeof openScriptPresentation === "function"
        ? openScriptPresentation()
        : false;
    tracePlayerScriptAction(
      opened ? "current presentation opened" : "current presentation failed",
      {
        action: "openPlayerCurrentScriptPresentation",
        loadedPlayCount,
        opened,
        reason: opened ? "" : "loaded-script-open-failed",
      },
      opened ? "info" : "warn",
    );
    if (opened) return true;
  }

  const fallbackScript = getDefaultPlayerPublishedScript();
  if (!fallbackScript) {
    tracePlayerScriptAction(
      "current presentation failed",
      {
        action: "openPlayerCurrentScriptPresentation",
        id: id !== undefined && id !== null ? String(id) : "",
        loadedPlayCount,
        reason: "no-loaded-or-published-script",
      },
      "warn",
    );
    showToast("Open a published practice before using Swipe View.", {
      type: "warning",
    });
    if (typeof showTab === "function") {
      showTab(typeof canAccessTab === "function" && canAccessTab("dashboard") ? "dashboard" : "playbook");
    }
    return false;
  }

  tracePlayerScriptAction("current presentation fallback", {
    action: "openPlayerCurrentScriptPresentation",
    id: String(fallbackScript.id),
    name: fallbackScript.name,
    reason: loadedPlayCount > 0 ? "loaded-open-failed" : "no-loaded-script",
  });
  return presentPublishedPlayerScript(fallbackScript.id);
}

async function togglePlayerScriptAccess(id, event) {
  const savedScripts = getSavedScripts();
  const savedScript = savedScripts.find(
    (candidate) => String(candidate.id) === String(id) && !isSavedScriptDeleted(candidate),
  );
  if (!savedScript) return false;

  const visible = Boolean(event?.target?.checked);
  if (Boolean(savedScript.playerVisible) !== visible) {
    if (typeof markSavedScriptUpdated === "function") {
      markSavedScriptUpdated(savedScript, visible ? "publish" : "unpublish");
    } else {
      savedScript.updatedAt = new Date().toISOString();
    }
    savedScript.playerVisible = visible;
    if (visible) savedScript.playerPublishedAt = new Date().toISOString();
    else savedScript.playerUnpublishedAt = new Date().toISOString();
    if (storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts) === false) {
      showToast("Could not save the player access change on this device.", {
        type: "error", duration: 6000, persistent: false,
      });
      loadSavedScriptsList();
      return false;
    }
  }
  const publishConfirmed = await recordPlayerPublishStatus("scripts", {
    updatedAt: savedScript.playerVisible ? savedScript.playerPublishedAt : savedScript.playerUnpublishedAt,
    label: savedScript.playerVisible
      ? (savedScript.name || "Practice script")
      : `${savedScript.name || "Practice script"} removed from player logins`,
    id: savedScript.id || "",
    visibility: savedScript.playerVisible ? "published" : "unpublished",
  }, { awaitCompletion: true });
  loadSavedScriptsList();
  if (!publishConfirmed) {
    showToast(
      savedScript.playerVisible
        ? `"${savedScript.name}" is saved here. Player access will update automatically when Team Sync reconnects.`
        : `"${savedScript.name}" is saved here. The player removal will update automatically when Team Sync reconnects.`,
      { type: "warning", duration: 6000, persistent: false },
    );
    return false;
  }
  showToast(
    savedScript.playerVisible
      ? `Players can now load "${savedScript.name}".`
      : `Removed "${savedScript.name}" from player logins.`,
  );
  return true;
}
