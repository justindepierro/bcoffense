(function () {
  const LEGACY_CLOUD_SYNC_TOKEN_KEY = "_bcCloudSyncToken";
  const LEGACY_CLOUD_SYNC_SESSION_TOKEN_KEY = "_bcCloudSyncSessionToken";
  // Version this guard whenever startup recovery semantics change. A previous
  // build set the old guard before its request and retained it after a 502,
  // which left that tab permanently unable to retry the canonical workspace.
  const CLOUD_SYNC_AUTO_PULL_SESSION_KEY = window.workspaceScope?.key("_bcCloudSyncAutoPullCheckedV3") || "_bcCloudSyncAutoPullCheckedV3";
  const CLOUD_SYNC_AUTO_PULL_APPLIED_KEY = "_bcCloudSyncAutoPullApplied";
  const CLOUD_SYNC_PULL_SUMMARY_KEY = "_bcCloudSyncLastPullSummary";
  const PLAYER_RELEASE_ETAG_KEY = "_bcPlayerReleaseEtag";
  const PLAYER_RELEASE_META_KEY = "_bcPlayerReleaseMeta";
  const MAX_KV_BACKUP_BYTES = 25 * 1024 * 1024;
  const MAX_SEASON_PLAN_BYTES = 4 * 1024 * 1024;
  // Routine saves should feel effectively immediate on a staff sideline
  // device, while still giving rapid field edits one small batching window.
  // Local persistence happens before this timer; the timer only coalesces the
  // canonical team write, so it never puts the edit itself at risk.
  const CLOUD_AUTO_PUSH_DELAY_MS = 2500;
  // Player-facing media and quiz changes are meaningful handoffs, not routine
  // field edits. Give nearby writes a moment to settle, then publish the
  // canonical workspace right away instead of waiting for the normal batch.
  const CLOUD_AUTO_PUSH_CRITICAL_DELAY_MS = 1200;
  // Continuous editing cannot keep a change local forever. Flush a bounded
  // batch after 30 seconds even if new field edits continue arriving.
  const CLOUD_AUTO_PUSH_MAX_HOLD_MS = 30 * 1000;
  const CLOUD_AUTO_PUSH_RETRY_MS = 60 * 1000;
  const CLOUD_AUTO_PUSH_CONFLICT_RETRY_MS = 1500;
  const CLOUD_AUTO_PUSH_TIMEOUT_RETRY_MS = 4000;
  // A short-lived Pages/D1/R2 availability response is different from a
  // failed publish: the local edit remains durable and the server has not
  // accepted a revision. Back off rather than hammering a service that has
  // explicitly reported itself unavailable; the dock remains clear that the
  // work is safely local while the bounded retries run.
  const CLOUD_AUTO_PUSH_SERVER_RETRY_MS = 15 * 1000;
  // After a service-unavailable response has exhausted its bounded retries,
  // wait before accepting another background publish attempt. Every edit is
  // still saved locally; this only prevents one unavailable service from
  // producing a fresh browser-console error for every subsequent field edit.
  const CLOUD_AUTO_PUSH_SERVER_COOLDOWN_MS = 60 * 1000;
  const CLOUD_AUTO_PUSH_MAX_RETRIES = 3;
  // After the fast retries are used up, keep trying quietly instead of
  // stopping: a gym with weak Wi-Fi should recover by itself, not wait for the
  // coach to notice a red banner.
  const CLOUD_AUTO_PUSH_LONG_RETRY_MS = 5 * 60 * 1000;
  const TEAM_FOREGROUND_REFRESH_MIN_MS = 20 * 1000;
  const TEAM_FOREGROUND_REFRESH_INTERVAL_MS = 3 * 60 * 1000;
  // Lets the publishing writer release its tab lock before the catch-up read.
  const TEAM_MERGE_LOCAL_REFRESH_DELAY_MS = 2500;
  const MEDIA_GUARD_PUBLISH_ROUNDS = 4;
  const MEDIA_GUARD_PUBLISH_ROUND_DELAY_MS = 500;
  // A player can keep the installed app open during practice. Revalidate the
  // small ETag-backed release more often than the staff workspace so a coach
  // save becomes visible without teaching players to refresh or reopen.
  // Player-release reads are ETag-backed and return a compact 304 when no
  // coach update exists. Keep an already-open player app close to live
  // practice changes without turning the daily data plane into polling UI.
  const PLAYER_RELEASE_REFRESH_INTERVAL_MS = 15 * 1000;
  // Mobile browsers can leave a fetch pending while the app is backgrounded
  // or its radio changes networks. A stuck release read must never block the
  // next foreground check indefinitely.
  const PLAYER_RELEASE_REQUEST_TIMEOUT_MS = 12 * 1000;
  const WORKSPACE_REVISION_REQUEST_TIMEOUT_MS = 30 * 1000;
  const TEAM_WORKSPACE_LEASE_WAIT_MS = 12 * 1000;
  const TEAM_WORKSPACE_LEASE_RETRY_MS = 1200;
  const LEGACY_PUBLISH_MEDIA_RETRY = "Open Publish Media and retry failed diagrams.";
  const PUBLISH_MEDIA_REVIEW_GUIDANCE = "In Playbook, open Analytics and choose Media Inventory to review the listed gaps.";

  // Daily workspace commits are deliberately narrower than a complete browser
  // backup. Keep this list aligned with the server allowlist in
  // functions/workspace/revision.js: local drafts, auth/session data, theme,
  // queues, player-private progress, and IndexedDB image blobs never cross the
  // normal team sync boundary.
  const CANONICAL_TEAM_WORKSPACE_KEYS = new Set([
    "app", "version", "exportDate",
    STORAGE_KEYS.PLAYBOOK, STORAGE_KEYS.SAVED_SCRIPTS, STORAGE_KEYS.SAVED_WRISTBANDS,
    STORAGE_KEYS.WRISTBAND_TEMPLATES, STORAGE_KEYS.SORT_PRESETS,
    STORAGE_KEYS.CUSTOM_SORT_ORDERS, STORAGE_KEYS.SCRIPT_CUSTOM_SORT_ORDERS,
    STORAGE_KEYS.PERIOD_TEMPLATES, STORAGE_KEYS.SCRIPT_TEMPLATES,
    STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALL_SHEET_SETTINGS,
    STORAGE_KEYS.COLUMN_VISIBILITY, STORAGE_KEYS.PLAYBOOK_STATE,
    STORAGE_KEYS.SCRIPT_DISPLAY_OPTIONS, STORAGE_KEYS.SCRIPT_CONTROLS_MODE,
    STORAGE_KEYS.PLAY_READINESS, STORAGE_KEYS.COACH_GRADING_TEST,
    STORAGE_KEYS.DARK_MODE_TEST,
    STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS,
    STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, STORAGE_KEYS.CALLSHEET_TEMPLATES,
    STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY,
    STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, STORAGE_KEYS.CALLSHEET_NOTES,
    STORAGE_KEYS.CALLSHEET_TARGETS, STORAGE_KEYS.CALLSHEET_SNAPSHOTS,
    STORAGE_KEYS.DEFENSIVE_TENDENCIES, STORAGE_KEYS.TENDENCIES_SETTINGS,
    STORAGE_KEYS.GAME_WEEK, STORAGE_KEYS.INSTALLATION,
    STORAGE_KEYS.INSTALLATION_TEMPLATES, STORAGE_KEYS.PLAY_COLLECTIONS,
    STORAGE_KEYS.CALLSHEET_CONSTRAINTS, STORAGE_KEYS.OB_PLAY_RATINGS,
    STORAGE_KEYS.SCHEDULE, STORAGE_KEYS.GAME_PLAN_TAGS,
    STORAGE_KEYS.PRINT_STUDIO_SETTINGS, STORAGE_KEYS.PRESENTATION_SETUP,
    STORAGE_KEYS.WRISTBAND_SORT_CRITERIA, STORAGE_KEYS.WRISTBAND_FAVORITES,
    STORAGE_KEYS.WRISTBAND_RECENT_PLAYS, STORAGE_KEYS.WRISTBAND_LOGO_CARD,
    STORAGE_KEYS.TEAM_ROSTER, STORAGE_KEYS.TEAM_NAME,
    STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, STORAGE_KEYS.TEAM_SWAP_GROUPS,
    STORAGE_KEYS.TEAM_ASSIGNMENT_LABELS, STORAGE_KEYS.TEAM_SETTINGS_COLLAPSED,
    STORAGE_KEYS.GAME_PLAN_BOARDS, STORAGE_KEYS.GAME_PLAN_SNAPSHOTS,
    STORAGE_KEYS.GAME_PLAN_TEMPLATES, STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS,
    STORAGE_KEYS.MOTD, STORAGE_KEYS.PLAYER_PORTAL_BRANDING,
    STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS,
    STORAGE_KEYS.QUIZ_ASSIGNMENT_TEMPLATES,
    STORAGE_KEYS.PLAYER_SIGNAL_GAME_SETTINGS, STORAGE_KEYS.PLAYER_PUBLISH_STATUS,
    STORAGE_KEYS.SIGNALS, STORAGE_KEYS.PLAYER_HELMET_STICKER_TYPES,
    STORAGE_KEYS.GAME_WEEK_ARCHIVE, STORAGE_KEYS.TENDENCIES_REPORTS,
  ]);

  const DEFAULT_SETTINGS = {
    provider: "cloudflare-d1-r2",
    lastPushAt: "",
    lastPullAt: "",
    lastRemoteExportDate: "",
    lastRemoteUpdatedAt: "",
    lastRemoteSize: 0,
    lastWorkspaceRevision: "",
    // The editable workspace itself is still one browser cache. Remember
    // which authenticated team last hydrated or wrote that cache so an
    // older team's durable retry is never replayed against another team's
    // newly-hydrated local values on a shared device.
    workspaceTeamId: "",
    workspaceSeasonOrigin: null,
    // This is deliberately device-only. It records a local team edit that
    // has reached durable browser storage but has not yet received a matching
    // canonical workspace commit. It must never be included in the team
    // snapshot itself (CLOUD_SYNC_SETTINGS is excluded by storage.js and the
    // workspace route), because it describes this browser's retry work.
    // Kept only as a read-only migration input for the first transactional
    // ledger build. New writes live in storage.js's device-only IndexedDB
    // journal, where one team's record cannot overwrite another tab's intent.
    pendingWorkspaceSync: null,
    pendingWorkspaceSyncByTeam: {},
  };

  // Every field eligible for the canonical snapshot schedules the same shared
  // save work. This prevents a team-safe field from becoming a local-only
  // change merely because its module was added after the original autosave
  // list was written.
  const CLOUD_AUTO_PUSH_KEYS = new Set(["playImages", ...CANONICAL_TEAM_WORKSPACE_KEYS]);
  const PENDING_WORKSPACE_SYNC_VERSION = 1;
  const MAX_PENDING_WORKSPACE_SYNC_KEYS = 128;
  const MAX_PENDING_WORKSPACE_SYNC_TEAMS = 24;

  function normalizeWorkspaceSeasonOrigin(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const teamId = normalizeWorkspaceTeamId(value.teamId);
    if (!teamId || !Object.prototype.hasOwnProperty.call(value, "seasonId")) return null;
    const seasonId = value.seasonId;
    if (seasonId !== null && (
      typeof seasonId !== "string" ||
      !seasonId ||
      seasonId !== seasonId.trim() ||
      seasonId.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(seasonId)
    )) return null;
    return { teamId, seasonId };
  }

  function workspaceSeasonConflictError() {
    const error = new Error("This device's saved work was started in a different or unverified season, so it was not published. Nothing is lost. Tap Review local work to see what is waiting.");
    error.code = "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT";
    return error;
  }

  function workspaceReviewRequiredError() {
    const error = new Error("Your latest edits are saved on this device but held for review because the team version changed. Nothing is lost. Tap Review local work to choose what happens next.");
    error.code = "BC_WORKSPACE_REVISION_REVIEW";
    return error;
  }

  function workspacePendingReviewError(intent) {
    return intent?.seasonOriginConflict ? workspaceSeasonConflictError() : workspaceReviewRequiredError();
  }

  function workspaceSeasonOriginsMatch(left, right) {
    return Boolean(left && right && left.teamId === right.teamId && left.seasonId === right.seasonId);
  }

  function checkWorkspaceSeasonForPublish(origin, remoteOrigin) {
    if (!remoteOrigin) {
      if (origin) throw workspaceSeasonConflictError();
      return;
    }
    if (!origin) {
      if (remoteOrigin.seasonId !== null) throw workspaceSeasonConflictError();
      return;
    }
    if (origin.teamId !== remoteOrigin.teamId || origin.seasonId !== remoteOrigin.seasonId) {
      throw workspaceSeasonConflictError();
    }
  }

  function checkWorkspaceRevisionForPublish(intent, remote, localRevision, journalUnavailable) {
    if (!remote?.seasonOrigin?.seasonId) return;
    if (journalUnavailable) {
      const error = new Error("The pending team-sync journal could not be verified. Your local work is preserved; review it before publishing.");
      error.code = "BC_WORKSPACE_REVISION_REVIEW";
      throw error;
    }
    const baseRevision = intent ? intent.baseRevision : localRevision;
    if (!baseRevision || !remote.revision || baseRevision !== remote.revision) {
      const error = new Error("The team workspace changed since these pending edits were recorded. Your local work is preserved; review it before publishing.");
      error.code = "BC_WORKSPACE_REVISION_REVIEW";
      throw error;
    }
  }

  function workspaceConflictNeedsReview(error) {
    return error?.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT" ||
      error?.code === "BC_WORKSPACE_REVISION_REVIEW" ||
      error?.code === "BC_DESTRUCTIVE_WORKSPACE_REPLACEMENT_BLOCKED" ||
      error?.code === "BC_WORKSPACE_SYNC_UNJOURNALED";
  }

  function normalizePendingWorkspaceSyncIntent(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const teamId = normalizeWorkspaceTeamId(value.teamId);
    const rawKeys = Array.isArray(value.keys) ? value.keys : [];
    const keys = Array.from(new Set(rawKeys
      .map((key) => String(key || "").trim())
      .filter((key) => CLOUD_AUTO_PUSH_KEYS.has(key))))
      .slice(0, MAX_PENDING_WORKSPACE_SYNC_KEYS);
    const generation = Math.max(1, Math.floor(Number(value.generation) || 0));
    if (
      !teamId ||
      (!keys.length && value.reviewRequired !== true)
    ) return null;
    const origin = normalizeWorkspaceSeasonOrigin(value.seasonOrigin);
    return {
      v: PENDING_WORKSPACE_SYNC_VERSION,
      teamId,
      baseRevision: String(value.baseRevision || "").slice(0, 512),
      seasonOrigin: origin?.teamId === teamId ? origin : null,
      seasonOriginConflict: value.seasonOriginConflict === true,
      reviewRequired: value.reviewRequired === true,
      generation,
      ...(typeof value.intentId === "string" && value.intentId ? { intentId: value.intentId } : {}),
      keys,
      queuedAt: String(value.queuedAt || ""),
      updatedAt: String(value.updatedAt || ""),
      lastAttemptAt: String(value.lastAttemptAt || ""),
    };
  }

  function getPendingWorkspaceSyncIntentTime(intent) {
    const timestamp = Date.parse(String(intent?.updatedAt || intent?.queuedAt || ""));
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function normalizePendingWorkspaceSyncByTeam(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const entries = Object.entries(value)
      .map(([teamId, intent]) => {
        const normalized = normalizePendingWorkspaceSyncIntent(intent);
        return normalized && normalized.teamId === String(teamId || "").trim()
          ? [normalized.teamId, normalized]
          : null;
      })
      .filter(Boolean)
      .sort(([, a], [, b]) => getPendingWorkspaceSyncIntentTime(b) - getPendingWorkspaceSyncIntentTime(a))
      .slice(0, MAX_PENDING_WORKSPACE_SYNC_TEAMS);
    return Object.fromEntries(entries);
  }

  let cloudAutoPushTimer = null;
  let cloudAutoPushCriticalTimer = null;
  let cloudAutoPushFirstQueuedAt = 0;
  let cloudAutoPushPending = false;
  let cloudAutoPushSaving = false;
  let cloudAutoPushFlushPromise = null;
  let cloudAutoPushDeferredContext = null;
  let cloudAutoPushLastError = "";
  let cloudAutoPushSeasonConflict = false;
  // Throttles the read-only check that releases a provably safe review hold.
  let cloudAutoPushHoldCheckedAt = 0;
  let workspaceHoldVerdict = null;
  const WORKSPACE_HOLD_RECHECK_MS = 60 * 1000;
  let cloudAutoPushRetryCount = 0;
  let cloudAutoPushServerUnavailableUntil = 0;
  let cloudAutoPushSuppress = false;
  // Browser storage is durable, but these scheduling variables are not. Bind
  // every live timer/run to the authenticated team *and* auth generation so
  // a logout/login cannot let Team A's heap state publish through Team B's
  // newly authenticated request.
  let cloudSyncAuthGeneration = 0;
  let cloudAutoPushContext = null;
  let cloudAutoPushFlushContext = null;
  // A player release replaces the complete read-only study dataset. Never do
  // that destructive-in-memory swap while the player is inside Swipe View.
  // Hold the verified response and commit it immediately after the viewer
  // exits, so notification, Practice, and Swipe all describe one release.
  let pendingPlayerReleaseApply = null;

  function tracePlayerRelease(phase, detail = {}) {
    if (typeof appDiagnostics !== "undefined" && typeof appDiagnostics.mark === "function") {
      appDiagnostics.mark(`player-release:${phase}`, detail);
    }
  }
  let teamForegroundRefreshPromise = null;
  let teamForegroundRefreshAt = 0;
  const cloudAutoPushDirtyKeys = new Set();
  // The device-only journal itself is transactioned in storage.js. These
  // caches only make the normal UI path synchronous after the first read;
  // every flush re-reads the transactioned record so another tab's update is
  // never hidden behind a stale heap copy.
  const pendingWorkspaceSyncLedgerCache = new Map();
  const pendingWorkspaceSyncLedgerMutationTails = new Map();
  const pendingWorkspaceSyncLedgerErrors = new Map();
  const pendingWorkspaceSyncUnjournaledErrors = new Map();
  let pendingWorkspaceSyncLedgerMigrationPromise = null;

  function normalizeWorkspaceTeamId(value) {
    const teamId = String(value || "").trim();
    if (
      !teamId ||
      teamId.length > 160 ||
      teamId === "__proto__" ||
      teamId === "prototype" ||
      teamId === "constructor"
    ) return "";
    return teamId;
  }

  function getWorkspaceAuthContext(user = null) {
    const currentUser = user || (typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null);
    const teamId = normalizeWorkspaceTeamId(currentUser?.teamId);
    const role = String(currentUser?.role || "").trim();
    const subject = String(currentUser?.d1UserId || currentUser?.username || "").trim();
    if (!teamId || !role || !subject) return null;
    const session = String(currentUser?.loginAt || currentUser?.expiresAt || "").trim();
    return {
      teamId,
      role,
      subject,
      session,
      generation: cloudSyncAuthGeneration,
      user: currentUser,
      key: `${teamId}|${role}|${subject}|${session}|${cloudSyncAuthGeneration}`,
    };
  }

  function isWorkspaceAuthContextCurrent(context) {
    if (!context || context.generation !== cloudSyncAuthGeneration) return false;
    const current = getWorkspaceAuthContext();
    return Boolean(current && current.key === context.key);
  }

  function isCloudAutoPushContextActive(context) {
    return Boolean(
      context &&
      cloudAutoPushContext &&
      cloudAutoPushContext.key === context.key &&
      isWorkspaceAuthContextCurrent(context),
    );
  }

  function resetCloudAutoPushVolatileState(opts = {}) {
    if (opts.bumpAuthGeneration === true) cloudSyncAuthGeneration += 1;
    if (cloudAutoPushTimer) clearTimeout(cloudAutoPushTimer);
    if (cloudAutoPushCriticalTimer) clearTimeout(cloudAutoPushCriticalTimer);
    cloudAutoPushTimer = null;
    cloudAutoPushCriticalTimer = null;
    cloudAutoPushFirstQueuedAt = 0;
    cloudAutoPushPending = false;
    cloudAutoPushSaving = false;
    cloudAutoPushFlushPromise = null;
    cloudAutoPushFlushContext = null;
    cloudAutoPushDeferredContext = null;
    cloudAutoPushLastError = "";
    cloudAutoPushSeasonConflict = false;
    cloudAutoPushRetryCount = 0;
    cloudAutoPushServerUnavailableUntil = 0;
    cloudAutoPushSuppress = false;
    teamForegroundRefreshAt = 0;
    cloudAutoPushDirtyKeys.clear();
    cloudAutoPushContext = null;
  }

  function activateCloudAutoPushContext(context) {
    if (!context || !isWorkspaceAuthContextCurrent(context)) return false;
    if (cloudAutoPushContext && cloudAutoPushContext.key !== context.key) {
      // Keep the old team's disk-backed journal, but never carry its live
      // timers, dirty keys, error, or promise into this new auth context.
      resetCloudAutoPushVolatileState();
    }
    cloudAutoPushContext = context;
    return true;
  }

  function rememberWorkspaceReviewForSession(context, error) {
    if (!activateCloudAutoPushContext(context)) return;
    cloudAutoPushSeasonConflict = true;
    cloudAutoPushLastError = error.message;
    renderCloudSyncStatus();
  }

  function workspaceAuthContextChangedError(context, opts = {}) {
    const err = new Error("The secure team session changed before this workspace save finished.");
    err.code = "BC_WORKSPACE_AUTH_CONTEXT_CHANGED";
    err.authContext = context || null;
    err.committed = opts.committed === true;
    return err;
  }

  function assertWorkspaceAuthContext(context, opts = {}) {
    if (!isWorkspaceAuthContextCurrent(context)) {
      throw workspaceAuthContextChangedError(context, opts);
    }
  }

  function buildCanonicalTeamWorkspace(backup) {
    const source = backup && typeof backup === "object" && !Array.isArray(backup) ? backup : {};
    const workspace = {};
    CANONICAL_TEAM_WORKSPACE_KEYS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(source, key)) workspace[key] = source[key];
    });
    return workspace;
  }

  function _cloudQueueJob(channel, id, opts = {}) {
    if (typeof window.queueWorkspaceSyncJob !== "function") return "";
    return window.queueWorkspaceSyncJob(channel, id, {
      retry: () => publishTeamWorkspace({ silent: true, throwOnError: true }),
      ...opts,
    });
  }

  function _cloudStartJob(key, opts = {}) {
    if (key && typeof window.startWorkspaceSyncJob === "function") {
      window.startWorkspaceSyncJob(key, opts);
    }
  }

  function _cloudCompleteJob(key, opts = {}) {
    if (key && typeof window.completeWorkspaceSyncJob === "function") {
      window.completeWorkspaceSyncJob(key, opts);
    }
  }

  function _cloudFailJob(key, err, opts = {}) {
    if (key && typeof window.failWorkspaceSyncJob === "function") {
      window.failWorkspaceSyncJob(key, err, {
        retry: () => publishTeamWorkspace({ silent: true, throwOnError: true }),
        ...opts,
      });
    }
  }

  function getCloudSyncSettings(options) {
    const stored = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, options);
    const source = stored && typeof stored === "object" ? stored : {};
    const pendingWorkspaceSyncByTeam = normalizePendingWorkspaceSyncByTeam(
      source.pendingWorkspaceSyncByTeam,
    );
    // v1 of this client briefly stored one intent directly at
    // pendingWorkspaceSync. Read it once into the map so deploying the
    // shared-device safety fix cannot strand an already-queued staff edit.
    const legacyPendingWorkspaceSync = normalizePendingWorkspaceSyncIntent(
      source.pendingWorkspaceSync,
    );
    if (
      legacyPendingWorkspaceSync &&
      !pendingWorkspaceSyncByTeam[legacyPendingWorkspaceSync.teamId]
    ) {
      pendingWorkspaceSyncByTeam[legacyPendingWorkspaceSync.teamId] = legacyPendingWorkspaceSync;
    }
    return {
      ...DEFAULT_SETTINGS,
      interruptedPull: source.interruptedPull || null,
      pullHistory: Array.isArray(source.pullHistory) ? source.pullHistory.slice(0, 6) : [],
      lastPushAt: source.lastPushAt || "",
      lastPullAt: source.lastPullAt || "",
      lastRemoteExportDate: source.lastRemoteExportDate || "",
      lastRemoteUpdatedAt: source.lastRemoteUpdatedAt || "",
      lastRemoteSize: Number(source.lastRemoteSize || 0) || 0,
      lastWorkspaceRevision: String(source.lastWorkspaceRevision || ""),
      workspaceTeamId: normalizeWorkspaceTeamId(source.workspaceTeamId),
      workspaceSeasonOrigin: normalizeWorkspaceSeasonOrigin(source.workspaceSeasonOrigin),
      workspaceSeasonName: typeof source.workspaceSeasonName === "string" ? source.workspaceSeasonName : "",
      workspaceNeedsLocalRefresh: source.workspaceNeedsLocalRefresh === true,
      // A publish can advance the server revision before this device has
      // applied fields retained from another coach's copy. A missing list is
      // unverified when the refresh flag survives from an older client.
      workspaceUnappliedKeys: Array.isArray(source.workspaceUnappliedKeys)
        ? source.workspaceUnappliedKeys.filter((key) => CANONICAL_TEAM_WORKSPACE_KEYS.has(key))
        : null,
      // Keep the old property null after normalization. The next ordinary
      // settings write persists the map and removes the obsolete single slot.
      pendingWorkspaceSync: null,
      pendingWorkspaceSyncByTeam: normalizePendingWorkspaceSyncByTeam(pendingWorkspaceSyncByTeam),
    };
  }

  function saveCloudSyncSettingsObject(settings = {}) {
    const safeSettings = {
      ...getCloudSyncSettings(),
      ...(settings || {}),
      provider: "cloudflare-d1-r2",
    };
    safeSettings.lastRemoteSize = Number(safeSettings.lastRemoteSize || 0) || 0;
    safeSettings.workspaceTeamId = normalizeWorkspaceTeamId(safeSettings.workspaceTeamId);
    safeSettings.workspaceSeasonOrigin = normalizeWorkspaceSeasonOrigin(safeSettings.workspaceSeasonOrigin);
    if (safeSettings.workspaceSeasonOrigin?.teamId !== safeSettings.workspaceTeamId) {
      safeSettings.workspaceSeasonOrigin = null;
    }
    if (safeSettings.workspaceSeasonOrigin || !safeSettings.lastWorkspaceRevision) safeSettings.interruptedPull = null;
    if (!safeSettings.workspaceSeasonOrigin?.seasonId) safeSettings.workspaceSeasonName = "";
    if (!safeSettings.workspaceNeedsLocalRefresh) safeSettings.workspaceUnappliedKeys = null;
    safeSettings.pendingWorkspaceSyncByTeam = normalizePendingWorkspaceSyncByTeam(
      safeSettings.pendingWorkspaceSyncByTeam,
    );
    // Once the map is saved, clear the legacy single-team source. It is only
    // ever read as a migration input above, never as an active retry record.
    safeSettings.pendingWorkspaceSync = null;
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, safeSettings);
    _cloudRenderSeasonHeader(safeSettings);
    renderCloudSyncStatus();
    return safeSettings;
  }

  function getCurrentWorkspaceSyncTeamId(user = null) {
    const currentUser = user || (typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null);
    return normalizeWorkspaceTeamId(currentUser?.teamId);
  }

  function getLegacyPendingWorkspaceSyncIntents() {
    return Object.values(getCloudSyncSettings().pendingWorkspaceSyncByTeam)
      .map((intent) => normalizePendingWorkspaceSyncIntent(intent))
      .filter(Boolean);
  }

  function ensurePendingWorkspaceSyncLedgerMigrated() {
    if (pendingWorkspaceSyncLedgerMigrationPromise) return pendingWorkspaceSyncLedgerMigrationPromise;
    if (!storageManager || typeof storageManager.migratePendingWorkspaceSyncLedger !== "function") {
      return Promise.reject(new Error("This app version cannot protect the pending team-sync journal."));
    }
    // storage.js places the migration-complete marker in the same IndexedDB
    // transaction as the copied records. After that marker exists, stale v1
    // map data is intentionally ignored so an already-published old intent
    // can never be resurrected by a later reload.
    pendingWorkspaceSyncLedgerMigrationPromise = storageManager
      .migratePendingWorkspaceSyncLedger(getLegacyPendingWorkspaceSyncIntents())
      .catch((err) => {
        pendingWorkspaceSyncLedgerMigrationPromise = null;
        throw err;
      });
    return pendingWorkspaceSyncLedgerMigrationPromise;
  }

  function cachePendingWorkspaceSyncIntent(teamId, intent) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    const normalizedIntent = normalizePendingWorkspaceSyncIntent(intent);
    if (!normalizedTeamId) return null;
    if (!normalizedIntent || normalizedIntent.teamId !== normalizedTeamId) {
      pendingWorkspaceSyncLedgerCache.delete(normalizedTeamId);
      return null;
    }
    pendingWorkspaceSyncLedgerCache.set(normalizedTeamId, normalizedIntent);
    return normalizedIntent;
  }

  function getCachedPendingWorkspaceSyncIntent(teamId) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    return normalizedTeamId
      ? normalizePendingWorkspaceSyncIntent(pendingWorkspaceSyncLedgerCache.get(normalizedTeamId))
      : null;
  }

  function getPendingWorkspaceSyncLedgerError(teamId) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    return normalizedTeamId
      ? pendingWorkspaceSyncUnjournaledErrors.get(normalizedTeamId) || pendingWorkspaceSyncLedgerErrors.get(normalizedTeamId) || null
      : null;
  }

  function assertNoUnjournaledWorkspaceEdit(teamId) {
    const error = pendingWorkspaceSyncUnjournaledErrors.get(normalizeWorkspaceTeamId(teamId));
    if (error) throw error;
  }

  function setPendingWorkspaceSyncLedgerError(teamId, error) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    if (!normalizedTeamId) return;
    if (error) pendingWorkspaceSyncLedgerErrors.set(normalizedTeamId, error);
    else pendingWorkspaceSyncLedgerErrors.delete(normalizedTeamId);
  }

  function validateStoredPendingWorkspaceSyncIntent(value, teamId) {
    if (value === null) return null;
    const intent = normalizePendingWorkspaceSyncIntent(value);
    if (
      !intent || intent.teamId !== teamId ||
      (value.v !== undefined && value.v !== PENDING_WORKSPACE_SYNC_VERSION) ||
      !Number.isSafeInteger(value.generation) || value.generation < 1 ||
      (value.intentId !== undefined && (
        typeof value.intentId !== "string" || !/^[0-9a-f]{32}$/.test(value.intentId)
      )) ||
      (value.seasonOriginConflict !== undefined && typeof value.seasonOriginConflict !== "boolean") ||
      (value.reviewRequired !== undefined && typeof value.reviewRequired !== "boolean") ||
      !Array.isArray(value.keys) || value.keys.length > MAX_PENDING_WORKSPACE_SYNC_KEYS ||
      value.keys.some((key) => typeof key !== "string" || !CLOUD_AUTO_PUSH_KEYS.has(key))
    ) {
      const error = new Error("The pending team-sync journal is invalid or from an unsupported app version. Keep this device and ask an administrator for help.");
      error.code = "BC_WORKSPACE_SYNC_LEDGER_INVALID";
      throw error;
    }
    return intent;
  }

  function _cloudCreateWorkspaceIntentId() {
    if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
      throw new Error("Secure random values are unavailable for the team-sync journal.");
    }
    return Array.from(crypto.getRandomValues(new Uint8Array(16)))
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function buildNextPendingWorkspaceSyncIntent(existing, teamId, key, settings = null) {
    const normalizedExisting = normalizePendingWorkspaceSyncIntent(existing);
    const normalizedKey = String(key || "").trim();
    if (!teamId || !CLOUD_AUTO_PUSH_KEYS.has(normalizedKey)) return null;
    const now = new Date().toISOString();
    const workspaceOrigin = normalizeWorkspaceSeasonOrigin(settings?.workspaceSeasonOrigin);
    const currentOrigin = workspaceOrigin?.teamId === teamId ? workspaceOrigin : null;
    const existingOrigin = normalizedExisting?.seasonOrigin || null;
    const seasonOriginConflict = Boolean(
      normalizedExisting?.seasonOriginConflict ||
      (normalizedExisting && existingOrigin && (
        !currentOrigin ||
        existingOrigin.teamId !== currentOrigin.teamId ||
        existingOrigin.seasonId !== currentOrigin.seasonId
      )),
    );
    const keys = Array.from(new Set([
      ...(normalizedExisting?.keys || []),
      normalizedKey,
    ])).slice(0, MAX_PENDING_WORKSPACE_SYNC_KEYS);
    if (!keys.length) return null;
    const generation = Math.max(0, Number(normalizedExisting?.generation || 0)) + 1;
    if (!Number.isSafeInteger(generation)) throw new Error("The pending team-sync journal generation is exhausted.");
    return {
      v: PENDING_WORKSPACE_SYNC_VERSION,
      teamId,
      baseRevision: normalizedExisting?.baseRevision || settings?.lastWorkspaceRevision || "",
      seasonOrigin: normalizedExisting ? existingOrigin : currentOrigin,
      seasonOriginConflict,
      reviewRequired: normalizedExisting?.reviewRequired === true,
      generation,
      intentId: normalizedExisting?.intentId || _cloudCreateWorkspaceIntentId(),
      keys,
      queuedAt: normalizedExisting?.queuedAt || now,
      updatedAt: now,
      lastAttemptAt: normalizedExisting?.lastAttemptAt || "",
    };
  }

  function getPendingWorkspaceSyncLedgerTail(teamId) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    return normalizedTeamId ? pendingWorkspaceSyncLedgerMutationTails.get(normalizedTeamId) || null : null;
  }

  function queuePendingWorkspaceSyncLedgerMutation(teamId, mutate, options) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    if (!normalizedTeamId || typeof mutate !== "function") return Promise.resolve(null);
    const previous = getPendingWorkspaceSyncLedgerTail(normalizedTeamId) || Promise.resolve();
    const next = previous
      .catch(() => null)
      .then(() => ensurePendingWorkspaceSyncLedgerMigrated())
      .then(() => storageManager.mutatePendingWorkspaceSyncLedger(normalizedTeamId, (current, details) => {
        const normalizedCurrent = validateStoredPendingWorkspaceSyncIntent(current, normalizedTeamId);
        return mutate(normalizedCurrent, details);
      }, options))
      .then((result) => {
        setPendingWorkspaceSyncLedgerError(normalizedTeamId, null);
        if (!options) return cachePendingWorkspaceSyncIntent(normalizedTeamId, result);
        const intent = cachePendingWorkspaceSyncIntent(normalizedTeamId, result.intent);
        return { ...result, intent };
      })
      .catch((err) => {
        // An aborted atomic write did not leave a local edit without an intent.
        if (!options) setPendingWorkspaceSyncLedgerError(normalizedTeamId, err);
        throw err;
      });
    pendingWorkspaceSyncLedgerMutationTails.set(normalizedTeamId, next);
    next.finally(() => {
      if (pendingWorkspaceSyncLedgerMutationTails.get(normalizedTeamId) === next) {
        pendingWorkspaceSyncLedgerMutationTails.delete(normalizedTeamId);
      }
    }).catch(() => null);
    return next;
  }

  // Only the normal editor path creates these markers. Hydration, player
  // releases and restore writes never create a new coach publish.
  storageManager.preparePlaybookRetry = () => {
    const context = getWorkspaceAuthContext();
    if (!context || !canAutoPushCloudBackup() || cloudAutoPushSuppress ||
        window.appStartup?.shouldSuppressCloudAutoPush?.(STORAGE_KEYS.PLAYBOOK, "set")) return null;
    const settings = getCloudSyncSettings();
    return { id: _cloudCreateWorkspaceIntentId(), teamId: context.teamId, subject: context.subject,
      lastWorkspaceRevision: settings.lastWorkspaceRevision || "",
      workspaceSeasonOrigin: normalizeWorkspaceSeasonOrigin(settings.workspaceSeasonOrigin) };
  };

  async function recoverPlaybookRetry(teamId) {
    const context = getWorkspaceAuthContext();
    if (!context || context.teamId !== teamId || !canAutoPushCloudBackup() || !storageManager.playbookOutbox) return;
    const marker = await storageManager.playbookOutbox();
    if (!marker) return;
    assertWorkspaceAuthContext(context);
    if (marker.teamId !== teamId || !marker.id || !marker.subject) {
      throw new Error("This device has a pending playbook from another workspace. Review it before syncing.");
    }
    await queuePendingWorkspaceSyncLedgerMutation(teamId, (current) => {
      assertWorkspaceAuthContext(context);
      const settings = getCloudSyncSettings();
      const next = buildNextPendingWorkspaceSyncIntent(current, teamId, STORAGE_KEYS.PLAYBOOK, marker);
      if (marker.subject !== context.subject ||
          marker.lastWorkspaceRevision !== (settings.lastWorkspaceRevision || "") ||
          JSON.stringify(marker.workspaceSeasonOrigin) !== JSON.stringify(normalizeWorkspaceSeasonOrigin(settings.workspaceSeasonOrigin))) {
        next.reviewRequired = true;
      }
      return next;
    });
    await storageManager.playbookOutbox(marker.id);
  }

  async function loadPendingWorkspaceSyncIntentForTeam(teamId) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    if (!normalizedTeamId) return null;
    try {
      assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
      await ensurePendingWorkspaceSyncLedgerMigrated();
      const tail = getPendingWorkspaceSyncLedgerTail(normalizedTeamId);
      if (tail) await tail;
      if (storageManager.playbookOutbox) await recoverPlaybookRetry(normalizedTeamId);
      const stored = await storageManager.getPendingWorkspaceSyncLedger(normalizedTeamId);
      assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
      let intent = validateStoredPendingWorkspaceSyncIntent(stored, normalizedTeamId);
      if (intent && !intent.intentId) {
        intent = await queuePendingWorkspaceSyncLedgerMutation(normalizedTeamId, (current) => {
          assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
          if (!current || current.intentId) return current;
          return { ...current, intentId: _cloudCreateWorkspaceIntentId() };
        });
      }
      assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
      setPendingWorkspaceSyncLedgerError(normalizedTeamId, null);
      return cachePendingWorkspaceSyncIntent(normalizedTeamId, intent);
    } catch (err) {
      setPendingWorkspaceSyncLedgerError(normalizedTeamId, err);
      throw err;
    }
  }

  async function waitForPendingWorkspaceSyncLedger(teamId) {
    const normalizedTeamId = normalizeWorkspaceTeamId(teamId);
    if (!normalizedTeamId) return null;
    assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
    const tail = getPendingWorkspaceSyncLedgerTail(normalizedTeamId);
    if (tail) await tail;
    assertNoUnjournaledWorkspaceEdit(normalizedTeamId);
    return loadPendingWorkspaceSyncIntentForTeam(normalizedTeamId);
  }

  function getPendingWorkspaceSyncIntentForCurrentTeam(user = null) {
    const teamId = getCurrentWorkspaceSyncTeamId(user);
    return teamId ? getCachedPendingWorkspaceSyncIntent(teamId) : null;
  }

  function getResumablePendingWorkspaceSyncIntent(user = null, context = null) {
    const authContext = context || getWorkspaceAuthContext(user);
    if (!authContext || !isWorkspaceAuthContextCurrent(authContext)) return null;
    const intent = getPendingWorkspaceSyncIntentForCurrentTeam(authContext.user);
    if (!intent || intent.teamId !== authContext.teamId) return null;
    const workspaceTeamId = getCloudSyncSettings().workspaceTeamId;
    // A durable A intent must survive a shared-device handoff, but it cannot
    // borrow Team B's current local cache when A later signs back in.
    if (workspaceTeamId && workspaceTeamId !== authContext.teamId &&
        !intent.reviewRequired && !intent.seasonOriginConflict) return null;
    return intent;
  }

  function preparePendingWorkspaceSyncEdit(context, key) {
    const reviewAtQueueTime = isCloudAutoPushContextActive(context) && cloudAutoPushSeasonConflict;
    return (current, settings) => {
      const intent = buildNextPendingWorkspaceSyncIntent(current, context.teamId, key, settings);
      const needsReview = reviewAtQueueTime || pendingWorkspaceSyncUnjournaledErrors.has(context.teamId) ||
        (isCloudAutoPushContextActive(context) && cloudAutoPushSeasonConflict);
      return intent && needsReview ? { ...intent, reviewRequired: true } : intent;
    };
  }

  // Start the transaction before the debounce begins. The timer remains the
  // same 2.5 seconds, but its eventual flush waits for this tiny IDB commit;
  // an iPad can therefore suspend a tab between a local save and its next
  // timer turn without losing the exact team retry intent. IndexedDB commits
  // are inherently asynchronous: if a browser process is killed before this
  // transaction finishes, the already-persisted local edit remains safe but
  // no Web API can synchronously guarantee its retry journal. We never send
  // a team publish before the transaction resolves, and a rejection stays an
  // explicit local-only warning rather than a false synced state. The record
  // is per-team and serializes cross-tab increment/clear operations.
  function persistPendingWorkspaceSyncIntent(key, user = null, markerId = "") {
    const normalizedKey = String(key || "").trim();
    const context = getWorkspaceAuthContext(user);
    const teamId = context?.teamId || "";
    if (!context || !isWorkspaceAuthContextCurrent(context) || !CLOUD_AUTO_PUSH_KEYS.has(normalizedKey)) return null;

    const settings = getCloudSyncSettings();
    const buildEdit = preparePendingWorkspaceSyncEdit(context, normalizedKey);
    let optimistic = null;
    try {
      optimistic = buildEdit(getCachedPendingWorkspaceSyncIntent(teamId), settings);
    } catch (err) {
      console.warn("Could not prepare an optimistic team-sync journal update:", err);
    }
    if (optimistic) cachePendingWorkspaceSyncIntent(teamId, optimistic);
    const reportUnjournaledEdit = async (err) => {
      if (!pendingWorkspaceSyncUnjournaledErrors.has(teamId)) {
        const failure = new Error("An edit could not be recorded in the team-sync journal. Keep this tab and device open and review the local work before publishing.");
        failure.code = "BC_WORKSPACE_SYNC_UNJOURNALED";
        failure.cause = err;
        pendingWorkspaceSyncUnjournaledErrors.set(teamId, failure);
      }
      // A later successful journal operation cannot prove what the failed
      // write recorded. Persist a conservative hold if storage recovers.
      const hold = markPendingWorkspaceSyncForReview(teamId);
      if (isWorkspaceAuthContextCurrent(context)) {
        cloudAutoPushLastError = pendingWorkspaceSyncUnjournaledErrors.get(teamId).message;
        cloudAutoPushPending = true;
        renderCloudSyncStatus();
      }
      console.warn("Pending team-sync journal write failed:", err);
      try {
        await hold;
      } catch (holdError) {
        console.error("Could not persist a review hold for an unjournaled edit:", holdError);
      }
    };
    window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      try {
        await queuePendingWorkspaceSyncLedgerMutation(teamId, (current) => {
          assertReady();
          return buildEdit(current, settings);
        });
        if (markerId) await storageManager.playbookOutbox(markerId);
        assertReady();
      } catch (err) {
        await reportUnjournaledEdit(err);
        throw err;
      }
    }).catch((err) => {
      if (!pendingWorkspaceSyncUnjournaledErrors.has(teamId)) {
        void reportUnjournaledEdit(err);
      }
    });
    // Preserve the shared-device cache marker without asking cloudSyncSettings
    // to carry the retry record itself.
    saveCloudSyncSettingsObject({ workspaceTeamId: teamId });
    return optimistic;
  }

  // A successful publish may only consume the journal snapshot it started
  // with. The conditional delete happens inside the same IDB transaction as
  // identity and generation read, so a deleted and recreated journal cannot
  // be mistaken for an older snapshot with the same generation.
  async function clearPendingWorkspaceSyncIntentIfMatching(intent, user = null, assertReady = null) {
    const teamId = getCurrentWorkspaceSyncTeamId(user);
    const snapshot = normalizePendingWorkspaceSyncIntent(intent);
    if (!teamId || !snapshot || snapshot.teamId !== teamId || !snapshot.intentId) return false;
    let next;
    try {
      assertNoUnjournaledWorkspaceEdit(teamId);
      next = await queuePendingWorkspaceSyncLedgerMutation(teamId, (current) => {
        assertNoUnjournaledWorkspaceEdit(teamId);
        if (assertReady) assertReady();
        if (!current || current.reviewRequired || current.seasonOriginConflict ||
            current.intentId !== snapshot.intentId || current.generation !== snapshot.generation) return current;
        return null;
      });
    } catch (error) {
      assertNoUnjournaledWorkspaceEdit(teamId);
      throw error;
    }
    return !next;
  }

  async function markPendingWorkspaceSyncForReview(teamId) {
    return queuePendingWorkspaceSyncLedgerMutation(teamId, (current) => {
      if (!current) {
        const now = new Date().toISOString();
        return {
          v: PENDING_WORKSPACE_SYNC_VERSION,
          teamId,
          baseRevision: "",
          seasonOrigin: null,
          seasonOriginConflict: false,
          reviewRequired: true,
          generation: 1,
          intentId: _cloudCreateWorkspaceIntentId(),
          keys: [],
          queuedAt: now,
          updatedAt: now,
          lastAttemptAt: "",
        };
      }
      if (current.reviewRequired) return current;
      const generation = current.generation + 1;
      if (!Number.isSafeInteger(generation)) throw new Error("The pending team-sync journal generation is exhausted.");
      return { ...current, generation, reviewRequired: true, updatedAt: new Date().toISOString() };
    });
  }

  // Every successful publish moves the team head to a revision this device
  // wrote itself. Edits that arrive while that publish is in flight stay
  // queued under the old base, so without this the very next automatic
  // publish compares against a revision we created and holds our own work for
  // "review". Held journals are never rebased here.
  function advancePendingWorkspaceSyncBase(teamId, revision) {
    if (!revision) return Promise.resolve(null);
    return queuePendingWorkspaceSyncLedgerMutation(teamId, (existing) => {
      if (!existing || existing.reviewRequired || existing.seasonOriginConflict ||
          existing.baseRevision === revision) return existing;
      return { ...existing, baseRevision: revision };
    });
  }

  function _cloudStableJson(value) {
    if (Array.isArray(value)) return `[${value.map(_cloudStableJson).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${_cloudStableJson(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
  }

  // A review hold exists so this browser never publishes over team work it has
  // not seen. Two situations are provably safe, so the coach should never see
  // them: (1) the team head is still the revision this device last synced, so
  // nobody else wrote anything; (2) every pending area already matches the
  // team copy, so a publish that "may have completed" did complete.
  // Returns "released", "cleared", or "held".
  async function autoReleaseWorkspaceHold(context, intent, assertReady) {
    if (!intent?.reviewRequired || intent.seasonOriginConflict || !intent.intentId ||
        !intent.keys.length || pendingWorkspaceSyncUnjournaledErrors.has(context.teamId) ||
        typeof window.workspaceSync?.withTeamWorkspaceWriteLock !== "function") return "held";
    try {
      return await window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
        assertReady();
        assertWorkspaceAuthContext(context);
        const current = await waitForPendingWorkspaceSyncLedger(context.teamId);
        const isSame = (record) => record?.reviewRequired && !record.seasonOriginConflict &&
          record.intentId === intent.intentId && record.generation === intent.generation;
        if (!isSame(current)) return "held";
        const settings = getCloudSyncSettings();
        if (settings.workspaceTeamId !== context.teamId) return "held";
        // A previous "still held" verdict for this exact journal and team head
        // needs no new download: probe with the head's ETag and keep waiting
        // when it is unchanged.
        const lastVerdict = workspaceHoldVerdict;
        const sameJournal = lastVerdict && lastVerdict.teamId === context.teamId &&
          lastVerdict.intentId === current.intentId && lastVerdict.generation === current.generation;
        const remote = await fetchCanonicalWorkspace({
          authContext: context, readOnly: true, requireEditor: true,
          ifNoneMatch: sameJournal ? lastVerdict.revision : "",
        });
        assertReady();
        assertWorkspaceAuthContext(context);
        if (!remote?.revision) return "held";
        if (remote.notModified && sameJournal) return "held";
        if (!remote.backup) return "held";
        const localOrigin = settings.workspaceSeasonOrigin?.teamId === context.teamId
          ? settings.workspaceSeasonOrigin : null;
        try {
          if (current.seasonOrigin) checkWorkspaceSeasonForPublish(current.seasonOrigin, localOrigin);
          checkWorkspaceSeasonForPublish(current.seasonOrigin, remote.seasonOrigin);
        } catch (_seasonConflict) {
          return "held";
        }
        const local = await buildCloudBackupPayload({ interactive: false });
        assertReady();
        assertWorkspaceAuthContext(context);
        const verdict = {
          teamId: context.teamId, intentId: current.intentId,
          generation: current.generation, revision: remote.revision,
        };
        const candidate = rebaseCanonicalWorkspaceForAutoPush(local, remote.backup, current.keys);
        // A matching head proves that nobody else edited it. It does not
        // make an empty replacement of a populated team collection safe.
        if (getProtectedWorkspaceCollections(candidate, remote.backup).length) {
          workspaceHoldVerdict = verdict;
          return "held";
        }
        const touchesUnappliedArea = pendingEditsTouchUnappliedAreas(settings, current.keys);
        if (!touchesUnappliedArea && settings.lastWorkspaceRevision && remote.revision === settings.lastWorkspaceRevision) {
          const released = await queuePendingWorkspaceSyncLedgerMutation(context.teamId, (existing) => {
            assertReady();
            assertWorkspaceAuthContext(context);
            if (!isSame(existing)) return existing;
            return {
              ...existing, baseRevision: remote.revision, reviewRequired: false,
              generation: existing.generation + 1, updatedAt: new Date().toISOString(),
            };
          });
          return released && !released.reviewRequired ? "released" : "held";
        }
        if (current.keys.every((key) => key !== "playImages" && CANONICAL_TEAM_WORKSPACE_KEYS.has(key))) {
          const alreadyPublished = current.keys.every((key) =>
            _cloudStableJson(parseBackupField(local, key, null)) ===
            _cloudStableJson(parseBackupField(remote.backup, key, null)));
          if (alreadyPublished) {
            const remaining = await queuePendingWorkspaceSyncLedgerMutation(context.teamId, (existing) => {
              assertReady();
              assertWorkspaceAuthContext(context);
              return isSame(existing) ? null : existing;
            });
            return remaining ? "held" : "cleared";
          }
        }
        // (3) Another device published, but none of the held areas changed
        // since this device's base. Release with the original base so the
        // publish performs its key-level merge and reloads the merged result.
        if (!touchesUnappliedArea && /^[a-f0-9]{64}$/.test(String(current.baseRevision || "")) && current.baseRevision !== remote.revision) {
          let base = null;
          try {
            base = await fetchCanonicalWorkspace({ revision: current.baseRevision, authContext: context });
          } catch (baseError) {
            console.warn("The held edit's base revision could not be read; the hold was kept:", baseError);
          }
          assertReady();
          assertWorkspaceAuthContext(context);
          if (base?.backup && pendingEditsAvoidForeignChanges(base.backup, remote.backup, current.keys)) {
            const released = await queuePendingWorkspaceSyncLedgerMutation(context.teamId, (existing) => {
              assertReady();
              assertWorkspaceAuthContext(context);
              if (!isSame(existing)) return existing;
              return {
                ...existing, reviewRequired: false,
                generation: existing.generation + 1, updatedAt: new Date().toISOString(),
              };
            });
            return released && !released.reviewRequired ? "released" : "held";
          }
        }
        workspaceHoldVerdict = verdict;
        return "held";
      });
    } catch (error) {
      if (error?.code === "BC_TAB_LOCK_LOST" || error?.code === "BC_TAB_LOCK_BUSY" ||
          error?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") throw error;
      console.warn("Automatic review-hold check could not finish; the hold was kept:", error);
      return "held";
    }
  }

  async function markPendingWorkspaceSyncAttempt(intent, user = null, assertReady = null) {
    const teamId = getCurrentWorkspaceSyncTeamId(user);
    const snapshot = normalizePendingWorkspaceSyncIntent(intent);
    if (!teamId || !snapshot || snapshot.teamId !== teamId || !snapshot.intentId) return null;
    return queuePendingWorkspaceSyncLedgerMutation(teamId, (current) => {
      if (assertReady) assertReady();
      if (!current || current.intentId !== snapshot.intentId || current.generation !== snapshot.generation) return current;
      return {
        ...current,
        lastAttemptAt: new Date().toISOString(),
      };
    });
  }

  function getPendingWorkspaceSyncQueuedAt(intent) {
    const timestamp = Date.parse(String(intent?.queuedAt || ""));
    return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now();
  }

  async function hydratePendingWorkspaceSyncIntent(user = null) {
    const context = getWorkspaceAuthContext(user);
    if (!context || !activateCloudAutoPushContext(context)) return null;
    const intent = await waitForPendingWorkspaceSyncLedger(context.teamId);
    if (!isWorkspaceAuthContextCurrent(context)) return null;
    const resumableIntent = getResumablePendingWorkspaceSyncIntent(context.user, context);
    if (!resumableIntent || !intent) return null;
    resumableIntent.keys.forEach((key) => cloudAutoPushDirtyKeys.add(key));
    cloudAutoPushPending = true;
    if (!cloudAutoPushFirstQueuedAt) {
      cloudAutoPushFirstQueuedAt = getPendingWorkspaceSyncQueuedAt(resumableIntent);
    }
    return resumableIntent;
  }

  async function hydrateWorkspaceAnnouncementForContext(context) {
    assertWorkspaceAuthContext(context);
    await storageManager.hydrateWorkspaceAnnouncement();
    assertWorkspaceAuthContext(context);
  }

  async function schedulePendingWorkspaceSyncResume(user = null) {
    const context = getWorkspaceAuthContext(user);
    if (cloudAutoPushSuppress || !context || !activateCloudAutoPushContext(context) || !canAutoPushCloudBackup()) return false;
    const intent = await hydratePendingWorkspaceSyncIntent(context.user);
    if (!intent || cloudAutoPushSaving) return Boolean(intent);
    const age = Math.max(0, Date.now() - getPendingWorkspaceSyncQueuedAt(intent));
    const delay = age >= CLOUD_AUTO_PUSH_MAX_HOLD_MS
      ? 500
      : Math.min(CLOUD_AUTO_PUSH_DELAY_MS, CLOUD_AUTO_PUSH_MAX_HOLD_MS - age);
    _cloudQueueJob("cloud", "auto-push", {
      queuedLabel: "Team update queued — saved here, publishing shortly",
      runningLabel: "Publishing team update...",
      doneLabel: "Team update published",
      errorLabel: "Publish needs attention — saved on this device",
    });
    scheduleCloudAutoPushTimer(delay, context);
    renderCloudSyncStatus();
    return true;
  }

  function getPublishActivityLog() {
    const raw = storageManager.get(STORAGE_KEYS.PUBLISH_ACTIVITY_LOG, []);
    return Array.isArray(raw)
      ? raw
        .filter((entry) => entry && typeof entry === "object")
        .sort((a, b) => (getCloudTime(b.timestamp) || 0) - (getCloudTime(a.timestamp) || 0))
        .slice(0, 25)
        // Existing device receipts can still refer to the retired publish dialog.
        .map((entry) => entry.retryAction === LEGACY_PUBLISH_MEDIA_RETRY
          ? { ...entry, retryAction: PUBLISH_MEDIA_REVIEW_GUIDANCE }
          : entry)
      : [];
  }

  function getLatestPublishActivity() {
    return getPublishActivityLog()[0] || null;
  }

  function getPublishActorLabel() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    return user?.displayName || user?.username || user?.role || "Coach";
  }

  function buildPublishVersionId(timestamp = new Date().toISOString()) {
    const compactTime = String(timestamp).replace(/[^0-9]/g, "").slice(0, 14);
    return `pub-${compactTime || Date.now()}`;
  }

  function getPublishDomainsFromBackup(backup, diagramSyncResult = null, opts = {}) {
    const domains = new Set(Array.isArray(opts.domains) ? opts.domains.filter(Boolean) : []);
    const summary = getCloudBackupSummary(backup || {});
    if (summary.playCount) domains.add("playbook");
    if (summary.scriptCount) domains.add("scripts");
    if (summary.wristbandCount) domains.add("wristbands");
    if (summary.callSheetCount) domains.add("call sheet");
    if (summary.gamePlanCount) domains.add("game plan");
    if (summary.imageCount || diagramSyncResult) domains.add("diagrams");
    if (backup?.[STORAGE_KEYS.PLAYER_PUBLISH_STATUS]) domains.add("player publish");
    if (backup?.[STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS]) domains.add("quizzes");
    if (backup?.[STORAGE_KEYS.SIGNALS]) domains.add("signals");
    return [...domains];
  }

  function recordPublishActivity(patch = {}) {
    const now = new Date().toISOString();
    const entry = {
      id: patch.id || `${buildPublishVersionId(now)}-${Math.random().toString(36).slice(2, 7)}`,
      versionId: patch.versionId || buildPublishVersionId(now),
      timestamp: patch.timestamp || now,
      actor: patch.actor || getPublishActorLabel(),
      result: patch.result || "success",
      domains: Array.isArray(patch.domains) ? patch.domains.filter(Boolean) : [],
      summary: patch.summary || "",
      failedDomain: patch.failedDomain || "",
      retryAction: patch.retryAction || "",
      size: Number(patch.size || 0) || 0,
      releaseRevision: String(patch.releaseRevision || ""),
      releaseScriptCount: Math.max(0, Number(patch.releaseScriptCount || 0) || 0),
      releaseDiagramCount: Math.max(0, Number(patch.releaseDiagramCount || 0) || 0),
    };
    const log = [entry, ...getPublishActivityLog()]
      .filter((item, index, arr) => arr.findIndex((candidate) => candidate.id === item.id) === index)
      .slice(0, 25);
    storageManager.set(STORAGE_KEYS.PUBLISH_ACTIVITY_LOG, log);
    if (typeof renderTeamPublishLedgerSummary === "function") {
      renderTeamPublishLedgerSummary();
    }
    return entry;
  }

  function getPlayerReleaseReceipt(release = {}) {
    const revision = String(release?.revision || "").trim();
    const scriptCount = Math.max(0, Number(release?.scriptCount || 0) || 0);
    const diagramCount = Math.max(0, Number(release?.diagramCount || 0) || 0);
    const shortRevision = revision ? revision.slice(0, 12) : "confirmed";
    const scriptLabel = `${scriptCount} ${scriptCount === 1 ? "script" : "scripts"}`;
    return {
      revision,
      scriptCount,
      diagramCount,
      shortRevision,
      label: `Player release ready · ${scriptLabel} · ${shortRevision}`,
    };
  }

  function renderPublishActivityRows(limit = 4) {
    const rows = getPublishActivityLog().slice(0, limit);
    if (!rows.length) {
      return `<p class="cloud-sync-ledger-empty">No publish activity recorded yet.</p>`;
    }
    return rows.map((entry) => {
      const needsAttention = entry.result !== "success";
      const status = entry.result === "partial" ? "Published with gaps" : needsAttention ? "Needs retry" : "Published";
      const domains = Array.isArray(entry.domains) && entry.domains.length
        ? entry.domains.join(", ")
        : entry.failedDomain || "workspace";
      return `
        <div class="cloud-sync-ledger-row${needsAttention ? " cloud-sync-ledger-row--failed" : ""}">
          <span>${escapeHtml(status)}</span>
          <strong>${escapeHtml(formatCloudDate(entry.timestamp))}</strong>
          <small>${escapeHtml(`${entry.versionId || "version"} by ${entry.actor || "Coach"} · ${domains}`)}</small>
          ${needsAttention && entry.retryAction ? `<em>${escapeHtml(entry.retryAction)}</em>` : ""}
        </div>`;
    }).join("");
  }

  function getStoredPlayerPublishStatus() {
    if (typeof getPlayerPublishStatus === "function") return getPlayerPublishStatus();
    const raw = storageManager.get(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  }

  function buildReadinessItem(domain, status, label, detail = "") {
    return { domain, status, label, detail };
  }

  function publishReadinessHasIssues(report) {
    return (report?.items || []).some((item) => item.status === "warn" || item.status === "error");
  }

  function getPublishReadinessDomains(report) {
    return (report?.items || []).map((item) => item.domain).filter(Boolean);
  }

  function formatPublishReadinessSummary(report) {
    const items = Array.isArray(report?.items) ? report.items : [];
    if (!items.length) return "Readiness checks did not return details.";
    return items
      .map((item) => `${item.label}: ${item.status === "ready" ? "ready" : item.status}${item.detail ? ` - ${item.detail}` : ""}`)
      .join(" | ");
  }

  async function buildTeamPublishReadinessReport(pushResult = {}) {
    const items = [];
    const summary = pushResult.summary || {};
    items.push(buildReadinessItem(
      "data",
      summary.itemCount ? "ready" : "warn",
      "Data",
      summary.itemCount ? `${summary.itemCount} workspace items published` : "No published workspace item count was returned",
    ));

    const publishStatus = getStoredPlayerPublishStatus();
    const metadataDomains = ["scripts", "diagrams", "quizzes", "signals"].filter((kind) => publishStatus[kind]?.updatedAt);
    items.push(buildReadinessItem(
      "player metadata",
      metadataDomains.length ? "ready" : "warn",
      "Player metadata",
      metadataDomains.length ? metadataDomains.join(", ") : "No player publish metadata has been recorded yet",
    ));

    let playerRelease;
    try {
      if (!pushResult.release?.revision) {
        throw new Error("The published player release revision was not returned.");
      }
      playerRelease = await window.playImages.readPlayerReleaseForReadiness(pushResult.release.revision);
    } catch (err) {
      const detail = err?.message || "Could not check the current player release";
      ["Media", "Quizzes", "Signals"].forEach((label) =>
        items.push(buildReadinessItem(label.toLowerCase(), "error", label, detail)),
      );
    }

    if (playerRelease) {
      try {
        const media = await window.playImages.buildPlayerMediaPublishReport({
          publishedScripts: playerRelease.scripts,
          teamId: playerRelease.teamId,
          revision: playerRelease.revision,
        });
        const counts = media?.counts || {};
        const diagramIssues =
          Number(counts.stale || 0) +
          Number(counts.unpublished || 0) +
          Number(counts.missing || 0) +
          Number(counts.failed || 0);
        const clipMissing = Number(counts.clipMissing || 0);
        const total = Array.isArray(media?.rows) ? media.rows.length : 0;
        const status = !total || (!diagramIssues && !clipMissing) ? "ready" : "warn";
        const detail = !total
          ? "No player-visible scripts require media yet"
          : `${Number(counts.ready || 0)}/${total} diagrams ready${clipMissing ? `, ${clipMissing} clip gap${clipMissing === 1 ? "" : "s"}` : ""}`;
        items.push(buildReadinessItem("media", status, "Media", detail));
      } catch (err) {
        items.push(buildReadinessItem("media", "error", "Media", err?.message || "Could not check player media readiness"));
      }
      const quizSources = Object.values(playerRelease.quizSourceSettings)
        .filter((entry) => entry && entry.state && entry.state !== "coach");
      items.push(buildReadinessItem(
        "quizzes",
        quizSources.length ? "ready" : "warn",
        "Quizzes",
        quizSources.length ? `${quizSources.length} player quiz source${quizSources.length === 1 ? "" : "s"} available` : "No player quiz source is currently available",
      ));

      const publishedSignals = playerRelease.signals.filter((record) =>
        record?.visibility === "published" && Number(record?.clipCount || 0) > 0,
      ).length;
      items.push(buildReadinessItem(
        "signals",
        publishedSignals ? "ready" : "warn",
        "Signals",
        publishedSignals ? `${publishedSignals} published signal clip${publishedSignals === 1 ? "" : "s"}` : "No published signal clips recorded",
      ));
    }

    const notificationsReady = typeof notifyPlayersOfTeamUpdate === "function" &&
      (typeof navigator === "undefined" || navigator.onLine !== false);
    items.push(buildReadinessItem(
      "notifications",
      notificationsReady ? "ready" : "warn",
      "Notifications",
      notificationsReady ? "Notification pipeline available" : "Notifications will retry when available",
    ));

    return {
      checkedAt: new Date().toISOString(),
      items,
      hasIssues: items.some((item) => item.status === "warn" || item.status === "error"),
    };
  }

  function isCloudRemoteAlreadyKnown(remote, settings = getCloudSyncSettings()) {
    if (!remote?.summary) return false;
    const remoteTime = getCloudTime(remote.summary.exportDate || remote.updatedAt);
    const knownTime = getCloudTime(
      settings.lastRemoteExportDate ||
      settings.lastRemoteUpdatedAt ||
      settings.lastPullAt ||
      settings.lastPushAt,
    );
    return Number.isFinite(remoteTime) && Number.isFinite(knownTime) && remoteTime <= knownTime + 500;
  }

  function clearLegacyCloudSyncTokens() {
    localStorage.removeItem(LEGACY_CLOUD_SYNC_TOKEN_KEY);
    sessionStorage.removeItem(LEGACY_CLOUD_SYNC_SESSION_TOKEN_KEY);
  }

  function formatCloudDate(value) {
    if (!value) return "never";
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return "unknown";
    return new Date(timestamp).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function getCloudTime(value) {
    if (!value) return NaN;
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : NaN;
  }

  function getLocalRecordTimestamp(record, fields = ["savedAt", "updatedAt", "playerPublishedAt", "timestamp"]) {
    if (!record || typeof record !== "object") return 0;
    return fields.reduce((latest, field) => {
      const value = record[field];
      const timestamp =
        typeof value === "number" && Number.isFinite(value)
          ? value
          : getCloudTime(value);
      return Number.isFinite(timestamp) && timestamp > latest ? timestamp : latest;
    }, 0);
  }

  function getLocalRecordLabel(record, fallback = "Local item") {
    if (!record || typeof record !== "object") return fallback;
    return (
      record.name ||
      record.title ||
      record.label ||
      record.opponentName ||
      record.teamName ||
      fallback
    );
  }

  function getLatestLocalRecord(records, fields) {
    const list = Array.isArray(records)
      ? records
      : records && typeof records === "object"
        ? Object.values(records)
        : [];
    return list.reduce((latest, record) => {
      const timestamp = getLocalRecordTimestamp(record, fields);
      if (!timestamp) return latest;
      if (!latest || timestamp > latest.timestamp) {
        return { record, timestamp };
      }
      return latest;
    }, null);
  }

  function addLocalPullRisk(risks, remoteTime, label, records, fields, fallbackLabel = "Local item") {
    if (!Number.isFinite(remoteTime)) return;
    const latest = getLatestLocalRecord(records, fields);
    if (!latest || latest.timestamp <= remoteTime + 500) return;
    risks.push({
      label,
      detail: `${getLocalRecordLabel(latest.record, fallbackLabel)} saved ${formatCloudDate(latest.timestamp)}`,
      timestamp: latest.timestamp,
    });
  }

  function addLocalSinglePullRisk(risks, remoteTime, label, record, fields, fallbackLabel = "Local draft") {
    if (!Number.isFinite(remoteTime) || !record || typeof record !== "object") return;
    const timestamp = getLocalRecordTimestamp(record, fields);
    if (!timestamp || timestamp <= remoteTime + 500) return;
    risks.push({
      label,
      detail: `${getLocalRecordLabel(record, fallbackLabel)} saved ${formatCloudDate(timestamp)}`,
      timestamp,
    });
  }

  // The one fix a held workspace offers; surfaced as a button in the save dock.
  const REVIEW_LOCAL_WORK_ACTION = Object.freeze({
    actionLabel: "Review local work",
    action: "reviewLocalSeasonWork",
  });

  // Every canonical workspace key has a coach-facing name. A raw storage key
  // such as "wristbandRecentPlays" must never reach a status line or dialog.
  const CLOUD_KEY_LABELS = {
    playImages: "player-visible diagrams",
    [STORAGE_KEYS.PLAYBOOK]: "playbook",
    [STORAGE_KEYS.SAVED_SCRIPTS]: "saved scripts",
    [STORAGE_KEYS.SAVED_WRISTBANDS]: "saved wristbands",
    [STORAGE_KEYS.WRISTBAND_TEMPLATES]: "wristband templates",
    [STORAGE_KEYS.WRISTBAND_RECENT_PLAYS]: "recent wristband plays",
    [STORAGE_KEYS.WRISTBAND_FAVORITES]: "wristband favorites",
    [STORAGE_KEYS.WRISTBAND_SORT_CRITERIA]: "wristband sorting",
    [STORAGE_KEYS.WRISTBAND_LOGO_CARD]: "wristband logo card",
    [STORAGE_KEYS.CALL_SHEET]: "call sheet",
    [STORAGE_KEYS.CALL_SHEET_SETTINGS]: "call sheet settings",
    [STORAGE_KEYS.CALLSHEET_SNAPSHOTS]: "call sheet snapshots",
    [STORAGE_KEYS.CALLSHEET_NOTES]: "call sheet notes",
    [STORAGE_KEYS.CALLSHEET_TARGETS]: "call sheet targets",
    [STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER]: "call sheet layout",
    [STORAGE_KEYS.CALLSHEET_TEMPLATES]: "call sheet templates",
    [STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY]: "index cards",
    [STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS]: "call sheet print options",
    [STORAGE_KEYS.GAME_WEEK]: "game week",
    [STORAGE_KEYS.GAME_WEEK_ARCHIVE]: "game week archive",
    [STORAGE_KEYS.GAME_PLAN_BOARDS]: "game plan boards",
    [STORAGE_KEYS.GAME_PLAN_SNAPSHOTS]: "game plan snapshots",
    [STORAGE_KEYS.GAME_PLAN_TEMPLATES]: "game plan templates",
    [STORAGE_KEYS.DEFENSIVE_TENDENCIES]: "opponent scouting",
    [STORAGE_KEYS.TENDENCIES_REPORTS]: "scouting reports",
    [STORAGE_KEYS.SCHEDULE]: "schedule",
    [STORAGE_KEYS.TEAM_ROSTER]: "roster",
    [STORAGE_KEYS.TEAM_NAME]: "team name",
    [STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES]: "personnel packages",
    [STORAGE_KEYS.SIGNALS]: "signals",
    [STORAGE_KEYS.PLAY_COLLECTIONS]: "play collections",
    [STORAGE_KEYS.INSTALLATION]: "installation guide",
    [STORAGE_KEYS.PLAYER_PUBLISH_STATUS]: "player publish status",
    [STORAGE_KEYS.PLAYER_QUIZ_SETTINGS]: "quiz settings",
    [STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS]: "quiz source settings",
    [STORAGE_KEYS.PRINT_STUDIO_SETTINGS]: "print settings",
  };

  function humanizeCloudKey(key) {
    const words = String(key || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .trim()
      .toLowerCase();
    return words || "team data";
  }

  function getDirtyCloudKeyLabels(keys = cloudAutoPushDirtyKeys) {
    return [...(keys instanceof Set ? keys : new Set(keys || []))]
      .map((key) => CLOUD_KEY_LABELS[key] || humanizeCloudKey(key));
  }

  // Plain-language headline for a held workspace: what is waiting and what to
  // do. Used by the status line, the save dock, and the failed-job label so
  // they can never disagree.
  function workspacePausedLabel() {
    const context = getWorkspaceAuthContext();
    const intent = context ? getCachedPendingWorkspaceSyncIntent(context.teamId) : null;
    const areas = intent?.keys?.length ? getDirtyCloudKeyLabels(intent.keys) : [];
    const shown = areas.slice(0, 3).join(", ");
    const what = areas.length
      ? `${shown}${areas.length > 3 ? ` and ${areas.length - 3} more` : ""}`
      : "your edits";
    return `Publishing paused — ${what} saved on this device. Tap Review local work.`;
  }

  function getTeamWorkspacePullRisks(remote) {
    const remoteTime = getCloudTime(remote?.summary?.exportDate || remote?.updatedAt);
    const risks = [];

    const canUseLiveEditorDirtyState = canCurrentAuthUseLiveEditorDirtyState();
    if (canUseLiveEditorDirtyState && typeof scriptDirty !== "undefined" && scriptDirty) {
      risks.push({
        label: "Unsaved script",
        detail: "Current Practice Script has local edits that have not been saved.",
        timestamp: Date.now(),
      });
    }
    if (canUseLiveEditorDirtyState && typeof wristbandDirty !== "undefined" && wristbandDirty) {
      risks.push({
        label: "Unsaved wristband",
        detail: "Current Wristband has local edits that have not been saved.",
        timestamp: Date.now(),
      });
    }
    if (canUseLiveEditorDirtyState && typeof hasUnsavedCallSheetWrites === "function" && hasUnsavedCallSheetWrites()) {
      risks.push({
        label: "Unsaved call sheet",
        detail: "Call Sheet changes have not been saved on this device.",
        timestamp: Date.now(),
      });
    }
    if (typeof window.hasWorkspaceSyncWork === "function" && window.hasWorkspaceSyncWork()) {
      risks.push({
        label: "Pending workspace work",
        detail: "A local save, cloud publish, media upload, or player update has not finished.",
        timestamp: Date.now(),
      });
    }
    if (hasCloudAutoPushWork()) {
      const labels = getDirtyCloudKeyLabels();
      risks.push({
        label: "Team publish pending",
        detail: labels.length
          ? `Waiting to publish ${labels.slice(0, 4).join(", ")}${labels.length > 4 ? ", and more" : ""}.`
          : "Waiting to finish publishing this device.",
        timestamp: Date.now(),
      });
    }

    addLocalPullRisk(
      risks,
      remoteTime,
      "Saved script newer than cloud",
      storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
      ["savedAt", "playerPublishedAt"],
      "Saved script",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Script template newer than cloud",
      storageManager.get(STORAGE_KEYS.SCRIPT_TEMPLATES, []),
      ["savedAt"],
      "Script template",
    );
    addLocalSinglePullRisk(
      risks,
      remoteTime,
      "Script draft newer than cloud",
      storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT, null),
      ["savedAt", "timestamp"],
      "Script draft",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Saved wristband newer than cloud",
      storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []),
      ["savedAt"],
      "Saved wristband",
    );
    addLocalSinglePullRisk(
      risks,
      remoteTime,
      "Wristband draft newer than cloud",
      storageManager.get(STORAGE_KEYS.WRISTBAND_DRAFT, null),
      ["savedAt", "timestamp"],
      "Wristband draft",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Call sheet snapshot newer than cloud",
      storageManager.get(STORAGE_KEYS.CALLSHEET_SNAPSHOTS, []),
      ["savedAt"],
      "Call sheet snapshot",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Call sheet template newer than cloud",
      storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES, []),
      ["savedAt"],
      "Call sheet template",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Index card library newer than cloud",
      storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, []),
      ["savedAt"],
      "Index card library item",
    );
    addLocalSinglePullRisk(
      risks,
      remoteTime,
      "Call sheet draft newer than cloud",
      storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null),
      ["savedAt", "timestamp"],
      "Call sheet draft",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Game plan snapshot newer than cloud",
      storageManager.get(STORAGE_KEYS.GAME_PLAN_SNAPSHOTS, []),
      ["savedAt"],
      "Game plan snapshot",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Game plan template newer than cloud",
      storageManager.get(STORAGE_KEYS.GAME_PLAN_TEMPLATES, []),
      ["savedAt"],
      "Game plan template",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Player publish status newer than cloud",
      storageManager.get(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {}),
      ["updatedAt"],
      "Player publish",
    );
    addLocalPullRisk(
      risks,
      remoteTime,
      "Quiz source settings newer than cloud",
      storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {}),
      ["updatedAt"],
      "Quiz source",
    );
    addLocalSinglePullRisk(
      risks,
      remoteTime,
      "Player quiz draft newer than cloud",
      storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_DRAFT, null),
      ["savedAt", "timestamp", "updatedAt"],
      "Player quiz draft",
    );

    const seen = new Set();
    const uniqueRisks = risks
      .filter((risk) => {
        const key = `${risk.label}:${risk.detail}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    return {
      hasRisk: uniqueRisks.length > 0,
      remoteTime,
      risks: uniqueRisks,
    };
  }

  function getCurrentRoleLabel() {
    if (typeof getCurrentAuthUser !== "function") return "";
    return getCurrentAuthUser()?.label || "";
  }

  function userCanPushCloudBackup(user = null) {
    const currentUser = user || (typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null);
    if (!["admin", "coach", "assistant_coach"].includes(currentUser?.role)) return false;
    return currentUser.managedCoach !== true ||
      (Array.isArray(currentUser.permissions) && currentUser.permissions.includes("feature:edit_workspace"));
  }

  function userCanOpenRecoveryTools() {
    return typeof isAdminUser === "function" && isAdminUser();
  }

  function canAutoPushCloudBackup() {
    return userCanPushCloudBackup();
  }

  async function hasSubstantiveLocalTeamData() {
    // A new coach device writes harmless preferences and setup defaults before
    // the startup cloud pull runs. Those values must not make the device look
    // like it contains a competing workspace.
    try {
      const playbook = await storageManager.getPlaybook({ requireReliableRead: true });
      if (Array.isArray(playbook) && playbook.length > 0) return true;

      const savedCollectionKeys = [
        STORAGE_KEYS.SAVED_SCRIPTS,
        STORAGE_KEYS.SCRIPT_DRAFT,
        STORAGE_KEYS.SAVED_WRISTBANDS,
        STORAGE_KEYS.WRISTBAND_DRAFT,
        STORAGE_KEYS.GAME_PLAN_BOARDS,
        STORAGE_KEYS.GAME_PLAN_SNAPSHOTS,
        STORAGE_KEYS.GAME_PLAN_TEMPLATES,
        STORAGE_KEYS.TEAM_ROSTER,
        STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES,
        STORAGE_KEYS.TEAM_SWAP_GROUPS,
        STORAGE_KEYS.TEAM_ASSIGNMENT_LABELS,
        STORAGE_KEYS.DEFENSIVE_TENDENCIES,
        STORAGE_KEYS.TENDENCIES_REPORTS,
        STORAGE_KEYS.INSTALLATION,
      ];
      if (savedCollectionKeys.some((key) => hasBackupValue(storageManager.get(key, null)))) {
        return true;
      }

      return countBackupCallSheetPlays(storageManager.get(STORAGE_KEYS.CALL_SHEET, {})) > 0;
    } catch (err) {
      // Preserve the recovery safeguard if this browser cannot reliably read
      // its existing local workspace.
      console.warn("Could not inspect local workspace before cloud auto-pull:", err);
      throw err;
    }
  }

  async function hasLocalCoachWorkspaceContent() {
    // Startup defaults and team setup information are not enough to block a
    // canonical restore. The upload screen in particular can retain a roster
    // or display preference even though it has none of the coach's actual
    // football workspace. Only authored/operational content deserves the
    // conservative "do not overwrite" path.
    try {
      const playbook = await storageManager.getPlaybook({ requireReliableRead: true });
      if (Array.isArray(playbook) && playbook.length > 0) return true;

      const authoredKeys = [
        STORAGE_KEYS.SAVED_SCRIPTS,
        STORAGE_KEYS.SCRIPT_DRAFT,
        STORAGE_KEYS.SAVED_WRISTBANDS,
        STORAGE_KEYS.WRISTBAND_DRAFT,
        STORAGE_KEYS.GAME_PLAN_BOARDS,
        STORAGE_KEYS.GAME_PLAN_SNAPSHOTS,
        STORAGE_KEYS.GAME_PLAN_TEMPLATES,
        STORAGE_KEYS.DEFENSIVE_TENDENCIES,
        STORAGE_KEYS.TENDENCIES_REPORTS,
        STORAGE_KEYS.INSTALLATION,
      ];
      if (authoredKeys.some((key) => hasAuthoredCoachValue(key, storageManager.get(key, null)))) {
        return true;
      }
      return countBackupCallSheetPlays(storageManager.get(STORAGE_KEYS.CALL_SHEET, {})) > 0;
    } catch (err) {
      // If we cannot inspect existing authoring data safely, preserve it.
      console.warn("Could not inspect local coach content before cloud auto-pull:", err);
      throw err;
    }
  }

  function hasKnownCanonicalWorkspaceRevision(settings = {}) {
    return Boolean(String(settings?.lastWorkspaceRevision || "").trim());
  }

  function shouldProtectUntrackedLocalWorkspace(settings = {}, hasLocalWorkspace = false) {
    // A device that has previously restored or published the canonical
    // workspace can safely follow a newer canonical revision when it has no
    // active local work. A substantive browser with no recorded revision is
    // different: it may be an older/offline workspace that was never safely
    // published, so leave it for deliberate recovery instead of overwriting
    // it in the background.
    return Boolean(hasLocalWorkspace && !hasKnownCanonicalWorkspaceRevision(settings));
  }

  function getCloudBackupSummary(backup) {
    const validation = storageManager.validateBackup(backup);
    return {
      valid: validation.valid,
      errors: validation.errors,
      warnings: validation.warnings,
      itemCount: validation.itemCount,
      imageCount: validation.imageCount,
      exportDate: validation.exportDate || backup.exportDate || "",
    };
  }

  function parseBackupField(backup, key, fallback) {
    if (!backup || backup[key] === undefined) return fallback;
    const raw = backup[key];
    return typeof raw === "string" ? safeJSONParse(raw, fallback) : raw;
  }

  function countBackupPlaybookPlays(backup) {
    const plays = parseBackupField(backup, STORAGE_KEYS.PLAYBOOK, []);
    return Array.isArray(plays) ? plays.length : 0;
  }

  function getProtectedWorkspaceCollections(localBackup, remoteBackup) {
    const counts = (backup) => ({
      playbook: countBackupPlaybookPlays(backup),
      savedScripts: countBackupCollection(parseBackupField(backup, STORAGE_KEYS.SAVED_SCRIPTS, [])),
      savedWristbands: countBackupCollection(parseBackupField(backup, STORAGE_KEYS.SAVED_WRISTBANDS, [])),
      callSheetPlays: countBackupCallSheetPlays(parseBackupField(backup, STORAGE_KEYS.CALL_SHEET, {})),
      gamePlanBoards: countBackupCollection(parseBackupField(backup, STORAGE_KEYS.GAME_PLAN_BOARDS, {})),
    });
    const local = counts(localBackup);
    const remote = counts(remoteBackup);
    return Object.keys(remote).filter((key) => remote[key] > 0 && local[key] === 0);
  }

  function protectedWorkspaceCollectionsMessage(collections) {
    return `This update would clear the team's ${getDirtyCloudKeyLabels(collections).join(", ")}. Your edits are saved on this device.`;
  }

  function preventEmptyPlaybookOverwrite(localBackup, remoteBackup, opts = {}) {
    // A blank or half-hydrated browser can carry settings that make it look
    // structurally valid. It must never erase an independently authored team
    // collection. The Worker repeats this invariant so old cached clients
    // cannot bypass it.
    const protectedCollections = getProtectedWorkspaceCollections(localBackup, remoteBackup);
    if (protectedCollections.length && opts.allowDestructiveWorkspaceReplace !== true) {
      const err = new Error(protectedWorkspaceCollectionsMessage(protectedCollections));
      err.code = "BC_DESTRUCTIVE_WORKSPACE_REPLACEMENT_BLOCKED";
      err.protectedCollections = protectedCollections;
      throw err;
    }
  }

  // Saved scripts are independently named artifacts inside the larger
  // workspace document. A complete workspace upload from a device that has
  // not yet hydrated its Script Library must never make a newer server script
  // disappear. Keep this merge deliberately narrow: other workspace surfaces
  // still use their established edit flows, while scripts get record-level
  // protection keyed by their stable id.
  function scriptMergeIdentity(record, index = 0) {
    const id = String(record?.id ?? "").trim();
    if (id) return `id:${id}`;
    return `legacy:${String(record?.name || "").trim().toLowerCase()}|${String(record?.date || "").trim()}|${index}`;
  }

  function scriptMergeTime(record) {
    if (!record || typeof record !== "object") return 0;
    return Math.max(
      Date.parse(record.deletedAt || "") || 0,
      Date.parse(record.updatedAt || "") || 0,
      Date.parse(record.savedAt || "") || 0,
      Date.parse(record.playerPublishedAt || "") || 0,
      Date.parse(record.playerUnpublishedAt || "") || 0,
    );
  }

  function mergeScriptVersions(left, right) {
    const collected = [...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])]
      .filter((entry) => entry && typeof entry === "object");
    const seen = new Set();
    return collected
      .filter((entry) => {
        const key = String(entry.versionId || entry.savedAt || entry.updatedAt || "").trim();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => scriptMergeTime(b) - scriptMergeTime(a))
      .slice(0, 20);
  }

  function mergeSavedScriptCollections(localScripts, remoteScripts) {
    const local = Array.isArray(localScripts) ? localScripts.filter(Boolean) : [];
    const remote = Array.isArray(remoteScripts) ? remoteScripts.filter(Boolean) : [];
    const remoteById = new Map(remote.map((record, index) => [scriptMergeIdentity(record, index), record]));
    const merged = [];
    const seen = new Set();

    // Preserve local ordering for scripts this coach can see, but take the
    // newest record body when both sides know the same script.
    local.forEach((localRecord, index) => {
      const key = scriptMergeIdentity(localRecord, index);
      const remoteRecord = remoteById.get(key);
      const useRemote = remoteRecord && scriptMergeTime(remoteRecord) > scriptMergeTime(localRecord);
      const selected = useRemote ? remoteRecord : localRecord;
      const counterpart = useRemote ? localRecord : remoteRecord;
      merged.push({
        ...selected,
        versions: mergeScriptVersions(selected?.versions, counterpart?.versions),
      });
      seen.add(key);
    });

    // This is the critical stale-device guard: a script absent from local
    // storage is retained from the current canonical workspace unless it is
    // represented by an explicit, newer deletion tombstone.
    remote.forEach((remoteRecord, index) => {
      const key = scriptMergeIdentity(remoteRecord, index);
      if (seen.has(key)) return;
      merged.push({ ...remoteRecord, versions: mergeScriptVersions(remoteRecord?.versions, []) });
    });

    return merged;
  }

  function mergeCanonicalSavedScripts(localBackup, remoteBackup) {
    // A missing library on both devices leaves nothing to merge. Adding an
    // empty field here would record a team change before the publish succeeds.
    if (!Object.hasOwn(localBackup, STORAGE_KEYS.SAVED_SCRIPTS) &&
        !Object.hasOwn(remoteBackup, STORAGE_KEYS.SAVED_SCRIPTS)) return localBackup;
    const localScripts = parseBackupField(localBackup, STORAGE_KEYS.SAVED_SCRIPTS, []);
    const remoteScripts = parseBackupField(remoteBackup, STORAGE_KEYS.SAVED_SCRIPTS, []);
    if (!Array.isArray(localScripts) || !Array.isArray(remoteScripts)) return localBackup;
    const mergedScripts = mergeSavedScriptCollections(localScripts, remoteScripts);
    return {
      ...localBackup,
      [STORAGE_KEYS.SAVED_SCRIPTS]: JSON.stringify(mergedScripts),
    };
  }

  const WORKSPACE_ENVELOPE_KEYS = new Set(["app", "version", "exportDate"]);

  function workspaceValueFingerprint(value) {
    if (typeof value !== "string") return JSON.stringify(value ?? null);
    try { return JSON.stringify(JSON.parse(value)); } catch (_err) { return value; }
  }

  function canonicalWorkspaceChangedKeys(before, after) {
    return [...CANONICAL_TEAM_WORKSPACE_KEYS].filter((key) => !WORKSPACE_ENVELOPE_KEYS.has(key) && (
      Object.hasOwn(before, key) !== Object.hasOwn(after, key) ||
      workspaceValueFingerprint(before[key]) !== workspaceValueFingerprint(after[key])
    ));
  }

  function pendingEditsTouchUnappliedAreas(settings, keys) {
    if (!settings.workspaceNeedsLocalRefresh) return false;
    const unappliedKeys = settings.workspaceUnappliedKeys;
    return [...keys].some((key) => CANONICAL_TEAM_WORKSPACE_KEYS.has(key) &&
      !WORKSPACE_ENVELOPE_KEYS.has(key) &&
      (!Array.isArray(unappliedKeys) || unappliedKeys.includes(key)));
  }

  function recordUnappliedWorkspaceKeys(keys, errorMessage) {
    const saved = getCloudSyncSettings();
    if (saved.workspaceNeedsLocalRefresh && JSON.stringify(saved.workspaceUnappliedKeys) === JSON.stringify(keys)) return;
    saveCloudSyncSettingsObject({ workspaceNeedsLocalRefresh: true, workspaceUnappliedKeys: keys });
    const updated = getCloudSyncSettings();
    if (!updated.workspaceNeedsLocalRefresh || JSON.stringify(updated.workspaceUnappliedKeys) !== JSON.stringify(keys)) {
      throw new Error(errorMessage);
    }
  }

  function scheduleMergedWorkspaceRefresh() {
    setTimeout(() => {
      refreshTeamWorkspaceOnForeground({ force: true, quiet: true });
    }, TEAM_MERGE_LOCAL_REFRESH_DELAY_MS);
  }

  // Three-way check for a season publish whose base revision is no longer the
  // team head. A key-level rebase is lossless only when no pending area was
  // also changed by another device since this device's base. Saved Scripts
  // merge record by record, so they never block the rebase.
  function pendingEditsAvoidForeignChanges(baseBackup, remoteBackup, pendingKeys) {
    for (const key of pendingKeys) {
      if (!CANONICAL_TEAM_WORKSPACE_KEYS.has(key) || WORKSPACE_ENVELOPE_KEYS.has(key)) continue;
      if (key === STORAGE_KEYS.SAVED_SCRIPTS) continue;
      if (workspaceValueFingerprint(baseBackup?.[key]) !== workspaceValueFingerprint(remoteBackup?.[key])) {
        return false;
      }
    }
    return true;
  }

  async function canMergeOverForeignRevision(error, ctx) {
    if (!ctx.auto || error?.code !== "BC_WORKSPACE_REVISION_REVIEW" || ctx.journalUnavailable) return false;
    if (ctx.journalIntent?.reviewRequired || ctx.journalIntent?.seasonOriginConflict) return false;
    const baseRevision = String((ctx.journalIntent ? ctx.journalIntent.baseRevision : ctx.localRevision) || "")
      .trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(baseRevision) || !ctx.remote?.backup || !ctx.remote.revision) return false;
    let base;
    try {
      base = await fetchCanonicalWorkspace({ revision: baseRevision, authContext: ctx.authContext });
    } catch (fetchError) {
      console.warn("The base team workspace could not be read for a merge check; holding edits for review:", fetchError);
      return false;
    }
    if (!base?.backup) return false;
    return pendingEditsAvoidForeignChanges(base.backup, ctx.remote.backup, ctx.pendingKeys);
  }

  /**
   * A browser holds a usable local workspace cache, not an exclusive copy of
   * the team's database. Before an automatic save, start with the newest
   * canonical workspace and apply only the keys that changed in this browser.
   *
   * This keeps a coach editing a script from accidentally writing an older
   * game plan, roster, or signal collection back over another active device.
   * Scripts get their existing record-level merge on top of that key-level
   * protection. Explicit recovery publishes intentionally retain their full
   * snapshot semantics.
   */
  function rebaseCanonicalWorkspaceForAutoPush(localBackup, remoteBackup, dirtyKeys) {
    if (!remoteBackup || typeof remoteBackup !== "object") return localBackup;
    const local = localBackup && typeof localBackup === "object" ? localBackup : {};
    const merged = buildCanonicalTeamWorkspace(remoteBackup);
    const dirty = dirtyKeys instanceof Set ? dirtyKeys : new Set(dirtyKeys || []);

    // The envelope describes this newly-created immutable revision. It is not
    // a user-editable shared surface, so always make it fresh.
    ["app", "version", "exportDate"].forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(local, key)) merged[key] = local[key];
    });

    dirty.forEach((key) => {
      if (!CANONICAL_TEAM_WORKSPACE_KEYS.has(key)) return;
      if (key === STORAGE_KEYS.SAVED_SCRIPTS) return;
      if (Object.prototype.hasOwnProperty.call(local, key)) merged[key] = local[key];
      else delete merged[key];
    });

    if (dirty.has(STORAGE_KEYS.SAVED_SCRIPTS)) {
      return mergeCanonicalSavedScripts({ ...merged, [STORAGE_KEYS.SAVED_SCRIPTS]: local[STORAGE_KEYS.SAVED_SCRIPTS] }, remoteBackup);
    }
    return merged;
  }

  function countBackupCollection(value) {
    if (Array.isArray(value)) return value.length;
    if (value && typeof value === "object") return Object.keys(value).length;
    return 0;
  }

  function countBackupCallSheetPlays(value) {
    if (!value || typeof value !== "object") return 0;
    return Object.values(value).reduce((sum, entry) => {
      const left = Array.isArray(entry?.left) ? entry.left.length : 0;
      const right = Array.isArray(entry?.right) ? entry.right.length : 0;
      return sum + left + right;
    }, 0);
  }

  function hasBackupValue(value) {
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === "object") return Object.keys(value).length > 0;
    return value !== undefined && value !== null && value !== "";
  }

  function hasAuthoredCoachValue(key, value) {
    if (key === STORAGE_KEYS.SCRIPT_DRAFT) {
      return Array.isArray(value?.plays) && value.plays.some((item) => !item?.isSeparator);
    }
    if (key === STORAGE_KEYS.WRISTBAND_DRAFT) {
      return Array.isArray(value?.cards) && value.cards.some((card) =>
        Array.isArray(card?.data) && card.data.some((play) => play !== null && play !== undefined),
      );
    }
    if (key === STORAGE_KEYS.GAME_PLAN_BOARDS) {
      return Object.values(value || {}).some((board) =>
        Object.values(board?.assignments || {}).some((plays) => Array.isArray(plays) && plays.length > 0),
      );
    }
    if (key === STORAGE_KEYS.INSTALLATION) {
      return Object.values(value?.installed || {}).some((plays) => Array.isArray(plays) && plays.length > 0);
    }
    return hasBackupValue(value);
  }

  function buildTeamWorkspacePullSummary(remote, opts = {}) {
    const backup = remote?.backup || {};
    const playerDataKeys = [
      STORAGE_KEYS.PLAYER_READY,
      STORAGE_KEYS.PLAYER_QUIZ_RESULTS,
      STORAGE_KEYS.PLAYER_QUIZ_DRAFT,
      STORAGE_KEYS.PLAYER_REWARD_EVENTS,
      STORAGE_KEYS.PLAYER_HELMET_STICKERS,
      STORAGE_KEYS.PLAYER_LEADERBOARD_REMOTE,
    ];
    const publishStatus = parseBackupField(backup, STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {});
    const playImages = backup.playImages && typeof backup.playImages === "object"
      ? backup.playImages
      : {};
    const playbook = parseBackupField(backup, STORAGE_KEYS.PLAYBOOK, []);
    const savedScripts = parseBackupField(backup, STORAGE_KEYS.SAVED_SCRIPTS, []);
    const callSheet = parseBackupField(backup, STORAGE_KEYS.CALL_SHEET, {});
    const savedWristbands = parseBackupField(backup, STORAGE_KEYS.SAVED_WRISTBANDS, []);
    const gamePlanBoards = parseBackupField(backup, STORAGE_KEYS.GAME_PLAN_BOARDS, []);
    const gamePlanSnapshots = parseBackupField(backup, STORAGE_KEYS.GAME_PLAN_SNAPSHOTS, []);
    const clipStatus = publishStatus && typeof publishStatus === "object"
      ? publishStatus.clips || publishStatus.clip || null
      : null;

    return {
      pulledAt: new Date().toISOString(),
      exportDate: remote?.summary?.exportDate || backup.exportDate || "",
      updatedAt: remote?.updatedAt || "",
      size: Number(remote?.size || 0) || 0,
      restoredImages: Number(opts.restoredImages || 0) || 0,
      imageWarning: String(opts.imageWarning || "").trim(),
      counts: {
        playbook: Array.isArray(playbook) ? playbook.length : 0,
        scripts: countBackupCollection(savedScripts),
        callSheets: countBackupCallSheetPlays(callSheet),
        wristbands: countBackupCollection(savedWristbands),
        gamePlans: countBackupCollection(gamePlanBoards) + countBackupCollection(gamePlanSnapshots),
        diagrams: Number(opts.restoredImages || 0) || countBackupCollection(playImages),
        clips: hasBackupValue(clipStatus) ? 1 : 0,
        playerData: playerDataKeys.filter((key) => hasBackupValue(parseBackupField(backup, key, undefined))).length,
      },
    };
  }

  function saveTeamWorkspacePullSummary(remote, opts = {}) {
    try {
      sessionStorage.setItem(
        CLOUD_SYNC_PULL_SUMMARY_KEY,
        JSON.stringify(buildTeamWorkspacePullSummary(remote, opts)),
      );
    } catch (err) {
      console.warn("Could not save team workspace pull summary:", err);
    }
  }

  function getTeamWorkspacePullSummary() {
    return safeJSONParse(sessionStorage.getItem(CLOUD_SYNC_PULL_SUMMARY_KEY), null);
  }

  function dismissTeamWorkspacePullSummary() {
    sessionStorage.removeItem(CLOUD_SYNC_PULL_SUMMARY_KEY);
    if (typeof requestRenderDashboard === "function") requestRenderDashboard();
  }

  function getProgressReporter(label) {
    if (typeof createStorageProgressReporter === "function") {
      return createStorageProgressReporter(label);
    }
    return null;
  }

  async function buildCloudBackupPayload(opts = {}) {
    const interactive = opts.interactive !== false;
    const completeBrowserBackup = await storageManager.getAllData({ requireReliableRead: true });

    // Canonical workspace revisions contain only structured team data. Diagram
    // bytes already live in their own immutable R2 objects and are saved by
    // play-images.js; embedding browser data URLs here would reintroduce the
    // stale/wrong-image source we are removing. Full image export remains an
    // explicit admin recovery-only option.
    if (opts.includeRecoveryImages === true && window.playImages && typeof window.playImages.exportAll === "function") {
      try {
        if (interactive) showToast("Preparing team workspace...", { duration: 1200 });
        completeBrowserBackup.playImages = await window.playImages.exportAll({
          onProgress: getProgressReporter("Exporting play images"),
        });
      } catch (err) {
        console.warn("Cloud image export failed:", err);
        if (!interactive) {
          throw new Error("Play images could not be included in the cloud autosave.");
        } else {
          const ok = await showConfirm(
            "Play images could not be included in this workspace publish. Publish the rest of your data anyway?",
            {
              title: "Image Export Failed",
              icon: "⚠️",
              confirmText: "Publish Without Images",
            },
          );
          if (!ok) throw err;
        }
      }
    }

    const backup = buildCanonicalTeamWorkspace(completeBrowserBackup);
    const summary = getCloudBackupSummary(backup);
    if (!summary.valid) {
      throw new Error(summary.errors.join(" "));
    }
    return backup;
  }

  function getPayloadSize(payloadText) {
    return new Blob([payloadText]).size;
  }

  function updateCloudSyncModalStatus(message, tone = "info") {
    const el = document.getElementById("cloudSyncModalStatus");
    if (!el) return;
    el.className = `cloud-sync-modal-status cloud-sync-modal-status-${tone}`;
    el.textContent = message;
  }

  function setCloudSyncBusy(isBusy) {
    document.querySelectorAll("[data-cloud-sync-action]").forEach((el) => {
      el.disabled = Boolean(isBusy);
    });
  }

  // Recovery must read the same published revision as startup. The legacy
  // backup can predate the current season and carries no season identity.
  async function fetchRecoveryWorkspace({ allowMissing = false } = {}) {
    const authContext = getWorkspaceAuthContext();
    assertWorkspaceAuthContext(authContext);
    const remote = await fetchCanonicalWorkspace({ authContext, readOnly: true, allowMissing });
    assertWorkspaceAuthContext(authContext);
    if (!remote) return null;
    if (!remote.revision || _cloudNeedsSeasonScope(remote) ||
        (window.workspaceScope?.origin && !window.workspaceScope.matches(remote.seasonOrigin))) {
      throw new Error("Could not verify the published workspace for this tab. Open the current season before recovering this device.");
    }
    return remote;
  }

  async function repairCanonicalWorkspace(remote, opts = {}) {
    if (!remote?.needsCanonicalRepair || !remote?.backup || !remote?.revision) return null;
    const authContext = opts.authContext || getWorkspaceAuthContext();
    assertWorkspaceAuthContext(authContext);
    const payload = JSON.stringify(remote.backup);
    if (remote.seasonOrigin && !remote.playerReleaseRevision) {
      throw new Error("The current player release identity is missing. Workspace repair was not attempted.");
    }
    const result = await workspaceRevisionRequest("PUT", payload, remote.revision, {
      timeoutMs: opts.timeoutMs,
      authContext,
      seasonWrite: remote.seasonOrigin ? {
        seasonId: remote.seasonOrigin.seasonId,
        playerReleaseRevision: remote.playerReleaseRevision,
      } : null,
    });
    // The PUT may have committed under the prior cookie. Never let the new
    // principal consume that receipt or send a follow-up request.
    assertWorkspaceAuthContext(authContext, { committed: true });
    return result;
  }

  function workspaceRequestId(method) {
    const suffix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `workspace-${String(method || "request").toLowerCase()}-${suffix}`;
  }

  async function workspaceFetchWithTimeout(resource, options = {}, opts = {}) {
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs || WORKSPACE_REVISION_REQUEST_TIMEOUT_MS) || WORKSPACE_REVISION_REQUEST_TIMEOUT_MS);
    const controller = typeof AbortController === "undefined" ? null : new AbortController();
    const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : 0;
    const authContext = opts.authContext || null;
    const abortForAuthChange = () => {
      if (controller && authContext && !isWorkspaceAuthContextCurrent(authContext)) {
        controller.abort();
      }
    };
    if (authContext && typeof window !== "undefined") {
      window.addEventListener("bc-auth-context-changed", abortForAuthChange);
    }
    try {
      return await fetch(resource, { ...options, signal: controller?.signal });
    } catch (err) {
      if (authContext && !isWorkspaceAuthContextCurrent(authContext)) {
        throw workspaceAuthContextChangedError(authContext);
      }
      if (controller?.signal?.aborted) {
        const timeoutError = new Error("Team sync timed out. Your changes are saved locally and will retry automatically.");
        timeoutError.code = "BC_WORKSPACE_TIMEOUT";
        timeoutError.retryable = true;
        timeoutError.cause = err;
        throw timeoutError;
      }
      throw err;
    } finally {
      if (timeout) clearTimeout(timeout);
      if (authContext && typeof window !== "undefined") {
        window.removeEventListener("bc-auth-context-changed", abortForAuthChange);
      }
    }
  }

  async function workspaceRevisionRequest(method, bodyText = "", expectedRevision = "", opts = {}) {
    const headers = {
      Accept: "application/json",
      "X-BC-Auth-Mode": "json",
      "X-BC-Request-Id": workspaceRequestId(method),
      "X-BC-Workspace-Transport": "gzip-base64-json-v1",
    };
    if (opts.authContext) headers["X-BC-Expected-Team"] = opts.authContext.teamId;
    if (method === "GET" && opts.readOnly === true) headers["X-BC-Workspace-Read-Only"] = "1";
    if (method === "GET" && opts.requireEditor === true && opts.authContext) {
      headers["X-BC-Expected-Actor"] = opts.authContext.subject;
      headers["X-BC-Require-Edit-Workspace"] = "1";
    }
    if (bodyText) headers["Content-Type"] = "application/json";
    if (method === "PUT" && expectedRevision !== undefined && expectedRevision !== null) {
      headers["X-BC-Expected-Workspace-Revision"] = String(expectedRevision || "");
    }
    if (method === "PUT" && opts.seasonWrite) {
      headers["X-BC-Expected-Workspace-Season"] = encodeURIComponent(JSON.stringify(opts.seasonWrite.seasonId));
      headers["X-BC-Expected-Player-Release-Revision"] = opts.seasonWrite.playerReleaseRevision;
    }
    if (method === "GET" && opts.ifNoneMatch) {
      // The Worker only answers 304 for an exact quoted ETag. Callers hold the
      // bare revision, so quote it here; without this every "unchanged"
      // probe silently became a full workspace download.
      const tag = String(opts.ifNoneMatch);
      headers["If-None-Match"] = /^(W\/)?"/.test(tag) ? tag : `"${tag}"`;
    }
    const revisionQuery = method === "GET" && opts.revision
      ? `?revision=${encodeURIComponent(String(opts.revision))}` : "";
    const response = await workspaceFetchWithTimeout(`/workspace/revision${revisionQuery}`, {
      method,
      credentials: "same-origin",
      headers,
      body: bodyText || undefined,
      cache: "no-store",
    }, { timeoutMs: opts.timeoutMs, authContext: opts.authContext });
    const data = response.status === 304 ? { ok: true, notModified: true } : await response.json().catch(() => ({}));
    if (!response.ok && response.status !== 304) {
      const detail = data.code ? ` (${data.code})` : "";
      const err = new Error(`${data.error || `Workspace request failed with ${response.status}`}${detail}`);
      err.status = response.status;
      err.data = data;
      if (typeof data.code === "string") err.code = data.code;
      // Callers can distinguish an intentionally-ended secure session from
      // a transient workspace outage. auth.js owns the one clear re-login
      // transition; background freshness checks must never surface it again.
      if (response.status === 401) err.code = "BC_AUTH_SESSION_ENDED";
      if (data.code === "BC_WORKSPACE_SEASON_CONFLICT" || data.code === "BC_WORKSPACE_SEASON_REQUIRED") {
        err.code = "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT";
      }
      err.retryable = response.status === 429 || (response.status >= 500 && response.status < 600);
      throw err;
    }
    const seasonHeader = response.headers.get("X-BC-Workspace-Season");
    if (seasonHeader !== null) {
      let seasonId;
      try {
        seasonId = JSON.parse(decodeURIComponent(seasonHeader));
        data.seasonName = JSON.parse(decodeURIComponent(response.headers.get("X-BC-Workspace-Season-Name") || "null"));
      } catch (error) {
        throw new Error("The workspace season identity is invalid.", { cause: error });
      }
      data.seasonOrigin = normalizeWorkspaceSeasonOrigin({
        teamId: opts.authContext?.teamId,
        seasonId,
      });
      if (opts.authContext && !data.seasonOrigin) {
        throw new Error("The workspace season identity is invalid.");
      }
    }
    return {
      ...data,
      etag: response.headers.get("ETag") || "",
      currentPlayerReleaseRevision: response.headers.get("X-BC-Workspace-Release") || "",
      storageScope: response.headers.get("X-BC-Workspace-Storage-Scope") || "",
    };
  }

  async function acquireCloudWorkspaceLease(opts = {}) {
    const coordinator = window.workspaceSync;
    if (!coordinator || typeof coordinator.acquireTeamWorkspaceLease !== "function") return null;
    const lease = await coordinator.acquireTeamWorkspaceLease({
      purpose: "canonical-workspace",
      waitMs: opts.auto ? 0 : TEAM_WORKSPACE_LEASE_WAIT_MS,
      ttlMs: WORKSPACE_REVISION_REQUEST_TIMEOUT_MS * 2 + 10 * 1000,
    });
    if (lease?.acquired) return lease;
    const err = new Error("Another open tab is finishing a team update. This tab will retry with the newest version.");
    err.code = "BC_WORKSPACE_LEASE_BUSY";
    err.retryable = true;
    err.retryAfterMs = Math.max(TEAM_WORKSPACE_LEASE_RETRY_MS, Number(lease?.retryAfterMs || 0) || 0);
    throw err;
  }

  function releaseCloudWorkspaceLease(lease) {
    if (!lease || typeof window.workspaceSync?.releaseTeamWorkspaceLease !== "function") return;
    window.workspaceSync.releaseTeamWorkspaceLease(lease);
  }

  async function fetchCanonicalWorkspace(opts = {}) {
    try {
      const data = await workspaceRevisionRequest("GET", "", "", {
        ifNoneMatch: opts.ifNoneMatch || "",
        revision: opts.revision || "",
        timeoutMs: opts.timeoutMs,
        authContext: opts.authContext,
        readOnly: opts.readOnly,
        requireEditor: opts.requireEditor,
      });
      if (data.notModified) {
        return {
          notModified: true,
          revision: String(data.etag || "").replace(/^"|"$/g, ""),
          playerReleaseRevision: data.currentPlayerReleaseRevision,
          seasonOrigin: data.seasonOrigin || null,
          seasonName: data.seasonName || "",
          storageScope: data.storageScope,
          updatedAt: "",
          size: 0,
        };
      }
      if (data.workspaceTransport === "gzip-base64-json-v1") {
        const encoded = String(data.workspaceCompressed || "");
        if (!encoded || typeof DecompressionStream !== "function") {
          throw new Error("This browser needs an update before it can load the compressed team workspace.");
        }
        const binary = atob(encoded);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        data.workspace = JSON.parse(await new Response(stream).text());
      }
      if (!data.workspace || typeof data.workspace !== "object") {
        throw new Error("Canonical workspace did not include restorable team data.");
      }
      const summary = getCloudBackupSummary(data.workspace);
      if (!summary.valid) throw new Error(summary.errors.join(" "));
      return {
        backup: data.workspace,
        summary,
        revision: String(data.revision || ""),
        playerReleaseRevision: String(data.playerReleaseRevision || data.currentPlayerReleaseRevision || ""),
        seasonName: data.seasonName || "",
        seasonOrigin: data.seasonOrigin || normalizeWorkspaceSeasonOrigin({
          teamId: opts.authContext?.teamId,
          seasonId: data.seasonId,
        }),
        storageScope: data.storageScope,
        updatedAt: data.updatedAt || "",
        size: Number(data.size || 0) || 0,
        needsCanonicalRepair: data.needsCanonicalRepair === true,
        omittedLegacyFieldCount: Math.max(0, Number(data.omittedLegacyFieldCount || 0) || 0),
      };
    } catch (err) {
      if (opts.allowMissing && err.status === 404) return null;
      throw err;
    }
  }

  function _cloudNeedsSeasonScope(remote) {
    return remote?.storageScope === "season-v1" && remote.seasonOrigin?.seasonId &&
      !window.workspaceScope.matches(remote.seasonOrigin);
  }

  async function openCurrentSeasonWorkspace() {
    try {
      const context = getWorkspaceAuthContext();
      if (!context || context.role === "player") throw new Error("Sign in as a staff member to open the season workspace.");
      const remote = await fetchCanonicalWorkspace({ authContext: context, readOnly: true });
      assertWorkspaceAuthContext(context);
      if (remote.storageScope !== "season-v1" || !remote.seasonOrigin?.seasonId) {
        throw new Error("The team has not created a new season yet.");
      }
      await showModal(
        `Your existing tab and saved local work stay intact. Open the current season in a separate tab:\n\n` +
        `<a class="btn btn-primary" href="${escapeHtml(window.workspaceScope.address(remote.seasonOrigin))}" target="_blank" rel="noopener">Open current season</a>`,
        { title: "Current season" },
      );
    } catch (error) {
      console.warn("Could not open the current season:", error);
      showToast(error.message, { type: "error", duration: 6000 });
    }
  }

  async function _cloudResumeSeasonTransition(input, { assertDrained } = {}) {
    const authContext = getWorkspaceAuthContext();
    if (!authContext || !input || input.teamId !== authContext.teamId ||
        input.actorId !== authContext.subject) {
      throw new Error("The season request does not match the current session.");
    }
    const operations = _cloudSeasonImportOperations(input.teamId, assertDrained);
    const assertSession = _seasonTransitionContextCheck(operations.assertSession, assertDrained);
    assertSession();
    return storageManager.resumeSeasonTransition(input, {
      assertSession,
      async submit(payload) {
        assertSession();
        const response = await workspaceFetchWithTimeout("/workspace/seasons", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-BC-Auth-Mode": "json",
            "X-BC-Expected-Team": authContext.teamId,
            "X-BC-Season-Workspace-Protocol": "season-v1",
          },
          body: JSON.stringify(payload),
        }, { authContext });
        assertSession();
        let data;
        try {
          data = await response.json();
        } catch (error) {
          throw new Error("The season response could not be verified. Keep this device and retry the same request.", { cause: error });
        }
        assertSession();
        if (response.status === 409 && data?.committed === false && data?.conflict === true) return data;
        if (!response.ok || data?.ok !== true) {
          const error = new Error(data?.error || `Season request failed with ${response.status}.`);
          error.status = response.status;
          error.code = data?.code || "";
          throw error;
        }
        return data;
      },
      async readHead() {
        const remote = await operations.readCurrent();
        assertSession();
        return {
          teamId: authContext.teamId,
          seasonId: remote.seasonId,
          workspaceRevision: remote.workspaceRevision,
          playerReleaseRevision: remote.playerReleaseRevision,
        };
      },
    });
  }

  async function _cloudReadSeasonPlanningWorkspace(authContext, knownRevision = "") {
    assertWorkspaceAuthContext(authContext);
    const remote = await fetchCanonicalWorkspace({ authContext, readOnly: true, requireEditor: true,
      ifNoneMatch: knownRevision ? `"${knownRevision}"` : "" });
    assertWorkspaceAuthContext(authContext);
    const origin = normalizeWorkspaceSeasonOrigin(remote.seasonOrigin);
    if (origin?.teamId !== authContext.teamId || remote.needsCanonicalRepair ||
        !/^[0-9a-f]{64}$/.test(remote.revision) || !/^[0-9a-f]{64}$/.test(remote.playerReleaseRevision)) {
      throw new Error("The current team workspace could not be verified. Keep this device for recovery.");
    }
    return { teamId: origin.teamId, seasonId: origin.seasonId, storageScope: remote.storageScope, workspaceRevision: remote.revision,
      playerReleaseRevision: remote.playerReleaseRevision, workspace: remote.backup };
  }

  async function _cloudCreatePlannedSeason(request, context) {
    await window.workspaceTabCoordinator.startWorkspaceTabLease();
    const result = await window.workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
      window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
        const check = () => {
          assertDrained();
          assertWorkspaceAuthContext(context);
          assertNoUnjournaledWorkspaceEdit(context.teamId);
          if (cloudAutoPushSaving || scriptDirty || wristbandDirty) {
            throw new Error("Save your script and wristband and wait for team publishing before creating a season.");
          }
        };
        check();
        return _cloudResumeSeasonTransition(request, { assertDrained: check });
      }));
    assertWorkspaceAuthContext(context);
    if (!result.committed) {
      await waitForPendingWorkspaceSyncLedger(context.teamId);
      throw new Error("The published workspace changed. No season was created by this request. Review the latest workspace and try again.");
    }
    const current = await _cloudReadSeasonPlanningWorkspace(context);
    if (current.storageScope !== "season-v1" || !current.seasonId) {
      throw new Error("The season was created, but its new workspace could not be verified. Keep this device and retry.");
    }
    window.workspaceScope.enter({ teamId: context.teamId, seasonId: current.seasonId });
  }

  async function createNewSeason(trigger) {
    return openSeasonSetupPlan(trigger, true);
  }

  let seasonPlanOpen = false;
  async function openSeasonSetupPlan(event, create = false) {
    const input = event?.target;
    const previousFocus = document.activeElement;
    const trigger = event instanceof HTMLElement ? event : input?.type === "file"
      ? document.querySelector('[data-target="pbSeasonPlanFile"]') : previousFocus;
    const file = input?.files?.[0];
    if (input?.type === "file") {
      input.value = "";
      if (!file) return;
    }
    if (seasonPlanOpen) return;
    const context = getWorkspaceAuthContext();
    if (context?.role !== "admin") {
      showToast("Sign in as a team administrator to plan a new season.", { type: "warning" });
      return;
    }
    seasonPlanOpen = true;
    const buttons = document.querySelectorAll('[data-action="openSeasonSetupPlan"], [data-action="createNewSeason"], [data-target="pbSeasonPlanFile"]');
    const status = document.getElementById("pbSeasonPlanStatus");
    const controller = new AbortController();
    const changed = () => controller.abort();
    window.addEventListener("bc-auth-context-changed", changed);
    buttons.forEach((button) => { button.disabled = true; });
    status.textContent = "Reading the published team workspace…";
    let blockedMessage = "";
    try {
      if (create) {
        await waitForPendingWorkspaceSyncLedger(context.teamId);
        const pending = await storageManager.getPendingSeasonTransition(context.teamId);
        assertWorkspaceAuthContext(context);
        if (pending) {
          if (pending.request.actorId !== context.subject || pending.request.mediaPolicy !== "preserve-and-reattach") {
            throw new Error("An earlier season request needs administrator recovery on this device.");
          }
          if (await showConfirm("Retry the saved season request? It uses the same request ID and cannot create a second season.", {
            title: "Resume season creation", confirmText: "Resume",
          })) await _cloudCreatePlannedSeason(pending.request, context);
          return;
        }
        await flushCloudAutoPush();
        assertWorkspaceAuthContext(context);
      }
      let saved;
      if (file) {
        if (file.size > MAX_SEASON_PLAN_BYTES) throw new Error("This season plan is too large to open.");
        try {
          saved = JSON.parse(await file.text());
        } catch (error) {
          throw new Error("The season plan file could not be read as JSON.", { cause: error });
        }
      }
      const source = await _cloudReadSeasonPlanningWorkspace(context);
      status.textContent = "";
      const plan = await _pbReviewNewSeasonPlan(source, context.subject, controller.signal,
        () => assertWorkspaceAuthContext(context), saved, create);
      if (!plan) return;
      status.textContent = "Checking the published revision…";
      const latest = await _cloudReadSeasonPlanningWorkspace(context, source.workspaceRevision);
      assertWorkspaceAuthContext(context);
      if (latest.seasonId !== source.seasonId || latest.workspaceRevision !== source.workspaceRevision ||
          latest.playerReleaseRevision !== source.playerReleaseRevision) {
        throw new Error("The published workspace changed. Reopen the planner to review the latest roster and plays.");
      }
      if (create) {
        const confirmation = await showPrompt(
          "This archives the published season, opens an empty playbook, and clears the published practice workspace. Old media and this device's old saved workspace are retained.\n\nType the new season name to continue.",
          "", { title: "Confirm new season", placeholder: plan.transition.nextSeasonName },
        );
        assertWorkspaceAuthContext(context);
        if (confirmation === null) return;
        if (confirmation.trim() !== plan.transition.nextSeasonName) throw new Error("The season name did not match. Nothing was changed.");
        status.textContent = "Archiving the published season and opening the new workspace…";
        await _cloudCreatePlannedSeason(plan.transition, context);
        return;
      }
      const text = JSON.stringify(plan, null, 2);
      if (new Blob([text]).size > MAX_SEASON_PLAN_BYTES) throw new Error("The plan is too large. Select fewer plays and try again.");
      downloadFile(text, `bcoffense-season-plan-${new Date().toISOString().slice(0, 10)}.json`, "application/json");
    } catch (error) {
      console.warn("Season planning failed:", error.message);
      if (error.code === "BC_SEASON_VIDEO_WORK_PENDING") blockedMessage = error.message;
      showToast(error.status === 404 ? "Publish a team workspace before planning a new season." : error.message,
        { type: blockedMessage ? "warning" : "error", duration: 6000 });
    } finally {
      window.removeEventListener("bc-auth-context-changed", changed);
      seasonPlanOpen = false;
      buttons.forEach((button) => { button.disabled = false; });
      status.textContent = blockedMessage;
      const active = document.activeElement;
      if (!controller.signal.aborted && trigger?.isConnected && (active === document.body || active === previousFocus ||
          active?.closest(".custom-modal-overlay:not(.visible)"))) {
        focusLayerElement(trigger);
      }
    }
  }

  // Inactive until the supplied drain assertion is backed by an exclusive,
  // lossless writer barrier. Reads bind team, actor, and edit permission.
  function _cloudSeasonImportOperations(teamId, assertDrained) {
    const authContext = getWorkspaceAuthContext();
    if (!authContext || authContext.teamId !== teamId || typeof assertDrained !== "function") {
      throw new Error("Season import requires the current team session and drained writers.");
    }
    const assertSession = () => {
      assertWorkspaceAuthContext(authContext);
      const user = getCurrentAuthUser();
      if (user?.role !== "admin" &&
          !(user?.role === "coach" && (user.managedCoach !== true ||
            (Array.isArray(user.permissions) && user.permissions.includes("feature:edit_workspace"))))) {
        throw new Error("Workspace edit access is required for season import.");
      }
    };
    assertSession();
    return {
      actorId: authContext.subject,
      assertSession,
      assertDrained,
      async readArchive(request) {
        assertSession();
        const response = await workspaceFetchWithTimeout(
          `/workspace/seasons?seasonId=${encodeURIComponent(request.archivedSeasonId)}`,
          { method: "GET", credentials: "same-origin", cache: "no-store", headers: {
            Accept: "application/json", "X-BC-Auth-Mode": "json",
            "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": authContext.subject,
            "X-BC-Require-Edit-Workspace": "1",
          } }, { authContext },
        );
        assertSession();
        let data;
        try {
          data = await response.json();
        } catch (error) {
          throw new Error("The archived workspace response is invalid.", { cause: error });
        }
        assertSession();
        if (!response.ok || data?.ok !== true) {
          throw new Error(data?.error || `Archived workspace request failed with ${response.status}.`);
        }
        if (data.season?.id !== request.archivedSeasonId ||
            data.season?.workspaceRevision !== request.archiveRevision ||
            !data.workspace || typeof data.workspace !== "object" || Array.isArray(data.workspace)) {
          throw new Error("The archived workspace could not be verified.");
        }
        return { teamId, seasonId: data.season.id,
          workspaceRevision: data.season.workspaceRevision, workspace: data.workspace };
      },
      async readCurrent() {
        assertSession();
        const remote = await _cloudReadSeasonPlanningWorkspace(authContext);
        assertSession();
        return remote;
      },
    };
  }

  async function _cloudApplyConfirmedSeasonTransition(teamId, { assertDrained } = {}) {
    const operations = _cloudSeasonImportOperations(teamId, assertDrained);
    return storageManager.applyConfirmedSeasonTransition(teamId, {
      ...operations,
      async readArchive(record) {
        if (record.request.teamId !== teamId || record.request.actorId !== operations.actorId) {
          throw new Error("The season transition does not match the current session.");
        }
        return operations.readArchive({
          archivedSeasonId: record.receipt.previousSeasonId,
          archiveRevision: record.request.expectedWorkspaceRevision,
        });
      },
    });
  }

  function _cloudSeasonHandoffOperations(teamId, assertDrained) {
    const operations = _cloudSeasonImportOperations(teamId, assertDrained);
    return {
      ...operations,
      assertSession() {
        operations.assertSession();
        assertNoUnjournaledWorkspaceEdit(teamId);
      },
      async readCurrent(record) {
        if (record.request.teamId !== teamId || record.request.actorId !== operations.actorId) {
          throw new Error("The season transition does not match the current session.");
        }
        return operations.readCurrent();
      },
      readArchive(record) {
        return operations.readArchive({ archivedSeasonId: record.receipt.previousSeasonId,
          archiveRevision: record.request.expectedWorkspaceRevision });
      },
    };
  }

  async function _cloudPreviewSeasonTransitionHandoff(teamId, { assertDrained } = {}) {
    return storageManager.previewSeasonTransitionHandoff(teamId, _cloudSeasonHandoffOperations(teamId, assertDrained));
  }

  // Only a disposable, admission-controlled loopback origin can currently
  // exclude legacy/unadmitted clients. No deployed route or action calls this.
  async function _cloudFinishSeasonTransitionHandoff(teamId, transitionId, checkExclusiveClients) {
    if (location.hostname !== "127.0.0.1" || typeof checkExclusiveClients !== "function" ||
        !_seasonTransitionUuid(transitionId) || typeof plays !== "undefined" || document.getElementById("mainApp")) {
      throw new Error("Season completion requires an isolated, unopened recovery workspace.");
    }
    const initiating = getWorkspaceAuthContext();
    if (initiating?.role !== "admin" || initiating.teamId !== teamId) {
      throw new Error("The original team administrator must finish this season.");
    }
    return window.workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
      window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
        const ops = _cloudSeasonHandoffOperations(teamId, assertDrained);
        const check = () => {
          assertWorkspaceAuthContext(initiating);
          ops.assertSession();
          assertDrained();
          if (cloudAutoPushPending || cloudAutoPushSaving || cloudAutoPushFlushPromise || cloudAutoPushDirtyKeys.size ||
              cloudAutoPushDeferredContext || pendingWorkspaceSyncLedgerMutationTails.size || pendingWorkspaceSyncLedgerErrors.size ||
              pendingWorkspaceSyncUnjournaledErrors.size || window.hasWorkspaceSyncWork()) {
            throw new Error("Pending device writes need review before finishing the season.");
          }
        };
        const checkDevice = async () => {
          check();
          if (await checkExclusiveClients() !== true) throw new Error("Close other app or recovery tabs before finishing the season.");
          check();
          if (await window.mediaUploadOutbox.hasUnsettledJobs() || await window.discussionOutbox.hasDeviceJobs()) {
            throw new Error("Pending uploads or messages need review before finishing the season.");
          }
          const legacyCache = "bcoffense-clip-upload-queue";
          if (await caches.has(legacyCache) && (await (await caches.open(legacyCache)).keys()).length) {
            throw new Error("Review the device's cached clip uploads before finishing the season.");
          }
          check();
        };
        return _verifySeasonTransitionHandoff(teamId, { ...ops, assertDrained: check }, { transitionId, checkDevice });
      }));
  }

  async function _cloudApplyArchivedSeasonImport(input, { assertDrained } = {}) {
    const operations = _cloudSeasonImportOperations(input?.teamId, assertDrained);
    if (input.actorId !== operations.actorId) throw new Error("The season import does not match the current session.");
    return _pbApplyArchivedSeasonImport(input, operations);
  }

  async function _cloudPreviewSeasonImportRecovery(teamId, { assertDrained } = {}) {
    const operations = _cloudSeasonImportOperations(teamId, assertDrained);
    return _previewSeasonPlaybookImportRecovery(teamId, operations);
  }

  async function _cloudRecoverSeasonPlaybookImport(teamId, preview, decision, options = {}) {
    const operations = _cloudSeasonImportOperations(teamId, options.assertDrained);
    return _recoverSeasonPlaybookImport(teamId, preview, decision, {
      ...operations, confirmed: options.confirmed, localOnly: options.localOnly,
    });
  }

  // Internal only: the supplied drain must become an exclusive, lossless
  // writer barrier before any review or copy action is exposed.
  function _cloudSeasonVideoCopyOperations(teamId, assertDrained) {
    const authContext = getWorkspaceAuthContext();
    if (!authContext || teamId !== authContext.teamId || typeof assertDrained !== "function") {
      throw new Error("Video review requires the current staff session and drained writers.");
    }
    const importOperations = _cloudSeasonImportOperations(teamId, assertDrained);
    if (importOperations.actorId !== authContext.subject) {
      throw new Error("Video review requires the current staff session.");
    }
    const assertSession = () => {
      assertWorkspaceAuthContext(authContext);
      importOperations.assertSession();
      const user = getCurrentAuthUser();
      if (user?.role !== "admin" &&
          !(user?.role === "coach" && (user.managedCoach !== true ||
            (Array.isArray(user.permissions) && user.permissions.includes("feature:edit_workspace") &&
             user.permissions.includes("feature:media_upload"))))) {
        throw new Error("Workspace edit and media access are required for video review.");
      }
    };
    const headers = {
      Accept: "application/json", "X-BC-Auth-Mode": "json",
      "X-BC-Expected-Team": authContext.teamId, "X-BC-Expected-Actor": authContext.subject,
    };
    const fetchReview = async (url, options) => {
      assertSession();
      const response = await workspaceFetchWithTimeout(url, {
        credentials: "same-origin", cache: "no-store", ...options,
        headers: { ...headers, ...options.headers },
      }, { authContext });
      assertSession();
      return response;
    };
    const request = async (url, options) => {
      const response = await fetchReview(url, options);
      let data;
      try { data = await response.json(); } catch (error) {
        throw new Error("The video review response could not be verified. Keep this device for recovery.", { cause: error });
      }
      assertSession();
      if (response.status === 409 && data?.committed === false && data?.conflict === true) return data;
      if (!response.ok || data?.ok !== true) {
        const error = new Error(data?.error || `Video review request failed with ${response.status}.`);
        error.status = response.status;
        error.code = data?.code || "";
        throw error;
      }
      return data;
    };
    assertSession();
    return {
      actorId: authContext.subject, assertSession, assertDrained,
      async readCurrent() {
        assertSession();
        const result = await importOperations.readCurrent();
        assertSession();
        return result;
      },
      async readArchive(input) {
        assertSession();
        const result = await importOperations.readArchive(input);
        assertSession();
        return result;
      },
      async listVideos(input) {
        const query = new URLSearchParams({ seasonId: input.seasonId, sig: input.sourceMediaId });
        return request(`/workspace/season-clip?${query}`, {
          method: "GET", headers: { "X-BC-Require-Media-Edit": "1" },
        });
      },
      async readVideo(input) {
        const query = new URLSearchParams({
          seasonId: input.seasonId, sig: input.sourceMediaId, id: input.clipId,
        });
        const response = await fetchReview(`/workspace/season-clip?${query}`, {
          method: "GET", headers: { Accept: "video/*", "X-BC-Require-Media-Edit": "1" },
        });
        if (!response.ok) {
          const error = new Error(`Archived video request failed with ${response.status}.`);
          error.status = response.status;
          throw error;
        }
        const sizeHeader = response.headers.get("Content-Length");
        const size = Number(sizeHeader);
        const contentType = response.headers.get("Content-Type") || "";
        const checksum = response.headers.get("X-BC-Archive-Clip-Checksum") || "";
        const revisionHeader = response.headers.get("X-BC-Archive-Manifest-Revision");
        let manifestRevision;
        try { manifestRevision = decodeURIComponent(revisionHeader || ""); } catch (error) {
          throw new Error("The archived video revision is invalid.", { cause: error });
        }
        if (response.headers.get("X-BC-Archive-Ownership") !== "unverified" ||
            !sizeHeader || !/^[1-9]\d*$/.test(sizeHeader) ||
            !Number.isSafeInteger(size) || size > 25 * 1024 * 1024 ||
            !/^video\/[a-z0-9.+-]+$/i.test(contentType) ||
            !/^[0-9a-f]{64}$/.test(checksum) || !manifestRevision ||
            manifestRevision.length > 512 || manifestRevision !== manifestRevision.trim() ||
            /[\u0000-\u001f\u007f]/.test(manifestRevision) || !response.body) {
          throw new Error("The archived video response is invalid.");
        }
        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;
        let finished = false;
        let timedOut = false;
        const timeout = setTimeout(() => {
          timedOut = true;
          reader.cancel().catch((error) => console.warn("Archived video stream cancellation failed:", error));
        }, WORKSPACE_REVISION_REQUEST_TIMEOUT_MS);
        try {
          while (true) {
            const part = await reader.read();
            assertSession();
            if (timedOut) throw new Error("The archived video download timed out.");
            if (part.done) { finished = true; break; }
            received += part.value.byteLength;
            if (received > size) throw new Error("The archived video size is invalid.");
            chunks.push(part.value);
          }
          if (received !== size) throw new Error("The archived video size is invalid.");
          return { ownershipVerified: false, blob: new Blob(chunks, { type: contentType }),
            checksum, manifestRevision };
        } finally {
          clearTimeout(timeout);
          if (!finished) {
            await reader.cancel().catch((error) => console.warn("Archived video stream cancellation failed:", error));
          }
          reader.releaseLock();
        }
      },
      async readHead(currentRequest) {
        const head = await request(`/workspace/season-clip-copy?mediaId=${encodeURIComponent(currentRequest.target.mediaId)}`, {
          method: "GET",
        });
        if (head.teamId !== authContext.teamId || head.actorId !== authContext.subject ||
            typeof head.seasonId !== "string" || !head.seasonId ||
            !/^[0-9a-f]{64}$/.test(head.workspaceRevision || "") ||
            !/^[0-9a-f]{64}$/.test(head.playerReleaseRevision || "") ||
            typeof head.catalogEpoch !== "string" || !head.catalogEpoch ||
            !(head.manifestRevision === null || (typeof head.manifestRevision === "string" && head.manifestRevision))) {
          throw new Error("The current video review context is invalid. Keep this device for recovery.");
        }
        return head;
      },
      async submit(payload) {
        return request("/workspace/season-clip-copy", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        });
      },
    };
  }

  async function _cloudResumeSeasonVideoCopy(input, { assertDrained } = {}) {
    const operations = _cloudSeasonVideoCopyOperations(input?.target?.teamId, assertDrained);
    if (input.actorId !== operations.actorId) throw new Error("Video review requires the current staff session.");
    return _resumeSeasonVideoCopy(input, operations);
  }

  async function _cloudReviewSeasonVideoCopy(teamId, { assertDrained } = {}) {
    return _pbReviewSeasonVideoCopy(teamId, _cloudSeasonVideoCopyOperations(teamId, assertDrained));
  }

  function getPlayerReleaseSessionMeta() {
    return safeJSONParse(sessionStorage.getItem(PLAYER_RELEASE_META_KEY), {}) || {};
  }

  function savePlayerReleaseSessionMeta(meta = {}) {
    const safe = {
      etag: String(meta.etag || ""),
      revision: String(meta.revision || ""),
      updatedAt: String(meta.updatedAt || ""),
      teamId: String(meta.teamId || ""),
    };
    sessionStorage.setItem(PLAYER_RELEASE_META_KEY, JSON.stringify(safe));
    if (safe.etag) sessionStorage.setItem(PLAYER_RELEASE_ETAG_KEY, safe.etag);
    else sessionStorage.removeItem(PLAYER_RELEASE_ETAG_KEY);
    return safe;
  }

  function playerReleaseSummary(release) {
    const scripts = Array.isArray(release?.scripts) ? release.scripts : [];
    const playbook = Array.isArray(release?.playbook) ? release.playbook : [];
    const diagrams = Array.isArray(release?.media?.diagramMediaIds)
      ? release.media.diagramMediaIds
      : [];
    return {
      itemCount: playbook.length + scripts.length,
      scriptCount: scripts.length,
      playCount: playbook.length,
      imageCount: diagrams.length || Number(release?.release?.diagramCount || 0) || 0,
      exportDate: String(release?.release?.updatedAt || ""),
      updatedAt: String(release?.release?.updatedAt || ""),
      revision: String(release?.release?.revision || ""),
      teamId: String(release?.release?.teamId || ""),
    };
  }

  function isValidPlayerRelease(release) {
    return Boolean(
      release &&
      release.schema === "bcoffense.player-release/v1" &&
      release.release &&
      typeof release.release.teamId === "string" &&
      typeof release.release.revision === "string" &&
      Array.isArray(release.playbook) &&
      Array.isArray(release.scripts) &&
      Array.isArray(release.media?.diagramMediaIds) &&
      Array.isArray(release.media?.diagrams) &&
      Array.isArray(release.media?.clipSigs),
    );
  }

  function playerReleaseAuthContextChangedError(context) {
    const error = workspaceAuthContextChangedError(context);
    error.message = "The player account changed before its practice update finished.";
    error.code = "BC_PLAYER_RELEASE_AUTH_CHANGED";
    return error;
  }

  function assertPlayerReleaseAuthContext(context, release = null) {
    if (
      !context ||
      context.role !== "player" ||
      !isWorkspaceAuthContextCurrent(context)
    ) {
      throw playerReleaseAuthContextChangedError(context);
    }
    if (
      release &&
      String(release.release?.teamId || "").trim() !== context.teamId
    ) {
      const error = new Error("The player release does not match the signed-in team.");
      error.code = "BC_PLAYER_RELEASE_TEAM_MISMATCH";
      throw error;
    }
  }

  async function fetchPlayerRelease(opts = {}) {
    const authContext = opts.authContext || getWorkspaceAuthContext();
    assertPlayerReleaseAuthContext(authContext);
    const meta = getPlayerReleaseSessionMeta();
    const activeTeamId = authContext.teamId;
    const state = storageManager?.get?.(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
    const cachedPlaybook = await storageManager.getPlaybook();
    assertPlayerReleaseAuthContext(authContext);
    const localReleaseReady = Boolean(
      activeTeamId &&
      state &&
      state.schema === "bcoffense.player-release/v1" &&
      state.teamId === activeTeamId &&
      state.revision &&
      Array.isArray(cachedPlaybook),
    );
    const canRevalidate = localReleaseReady && Object.hasOwn(state, "seasonName") &&
      meta.teamId === activeTeamId && Boolean(meta.etag);
    if (!canRevalidate && meta.etag) {
      savePlayerReleaseSessionMeta({});
    }
    const headers = {
      Accept: "application/json",
      "X-BC-Auth-Mode": "json",
    };
    if (!opts.force && canRevalidate) headers["If-None-Match"] = meta.etag;
    tracePlayerRelease("request", {
      force: Boolean(opts.force),
      conditional: Boolean(headers["If-None-Match"]),
      activeTab: String(typeof currentActiveTab !== "undefined" ? currentActiveTab || "" : ""),
    });
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false;
    const timeoutId = controller ? window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, PLAYER_RELEASE_REQUEST_TIMEOUT_MS) : 0;
    const abortForAuthChange = () => {
    if (controller && !isWorkspaceAuthContextCurrent(authContext)) {
      controller.abort();
    }
    };
    window.addEventListener("bc-auth-context-changed", abortForAuthChange);
    let response;
    try {
      response = await fetch("/player/release", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers,
        signal: controller?.signal,
      });
      assertPlayerReleaseAuthContext(authContext);
    } catch (err) {
      if (!isWorkspaceAuthContextCurrent(authContext)) {
        throw playerReleaseAuthContextChangedError(authContext);
      }
      if (timedOut) {
        const timeoutError = new Error("Player update check timed out. It will retry when the app is active.");
        timeoutError.code = "PLAYER_RELEASE_TIMEOUT";
        tracePlayerRelease("timeout", { timeoutMs: PLAYER_RELEASE_REQUEST_TIMEOUT_MS });
        throw timeoutError;
      }
      throw err;
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
      window.removeEventListener("bc-auth-context-changed", abortForAuthChange);
    }
    if (response.status === 304) {
      assertPlayerReleaseAuthContext(authContext);
      tracePlayerRelease("current", { status: 304 });
      return { notModified: true, meta, authContext };
    }
    const data = await response.json().catch(() => ({}));
    assertPlayerReleaseAuthContext(authContext);
    tracePlayerRelease("response", { status: response.status, ok: response.ok });
    if (!response.ok) {
      if (response.status === 401) {
        window.dispatchEvent(new CustomEvent("bc-auth-session-required", {
          detail: { message: "Your secure session ended. Sign in to continue." },
        }));
      }
      const err = new Error(data.error || `Player release request failed with ${response.status}`);
      err.status = response.status;
      throw err;
    }
    if (!data?.ok || !isValidPlayerRelease(data.release)) {
      throw new Error("Player release did not contain valid practice data.");
    }
    assertPlayerReleaseAuthContext(authContext, data.release);
    return {
      notModified: false,
      release: data.release,
      etag: response.headers.get("ETag") || "",
      authContext,
    };
  }

  function getPlayerReleaseReloadTab(opts = {}) {
    if (opts.navigate === false) return "";

    // A release can arrive while a player is studying the Playbook, Signals,
    // or a Script. Rebuild the now-current release in that same allowed
    // surface; sending every refresh to Dashboard feels like an unexpected
    // sign-out and breaks their place in the study flow.
    const activeTab = String(
      (typeof currentActiveTab !== "undefined" && currentActiveTab) ||
      document.body?.dataset?.activeTab ||
      "",
    ).trim();
    if (activeTab && (typeof canAccessTab !== "function" || canAccessTab(activeTab))) {
      return activeTab;
    }
    return "dashboard";
  }

  async function applyPlayerRelease(release, opts = {}, authContext = getWorkspaceAuthContext()) {
    assertPlayerReleaseAuthContext(authContext, release);
    if (!storageManager || typeof storageManager.replacePlayerReleaseData !== "function") {
      throw new Error("This app version cannot safely apply the player release.");
    }
    tracePlayerRelease("apply-start", { revision: String(release?.release?.revision || "") });
    const state = await storageManager.replacePlayerReleaseData(release);
    assertPlayerReleaseAuthContext(authContext, release);
    if (window.playImages) {
      if (typeof window.playImages.clearRemoteManifestCache === "function") {
        window.playImages.clearRemoteManifestCache();
      }
      if (typeof window.playImages.clearPlayerReleaseCache === "function") {
        await window.playImages.clearPlayerReleaseCache();
        assertPlayerReleaseAuthContext(authContext, release);
      }
    }
    if (window.playClips && typeof window.playClips.resetReleaseCache === "function") {
      window.playClips.resetReleaseCache();
    }

    // Never leave an already-open coach script in global memory after the
    // storage scrub. The player can load only a released script again.
    if (typeof script !== "undefined") script = [];
    if (typeof scriptWristband !== "undefined") scriptWristband = null;
    if (typeof activeScriptSaveId !== "undefined") activeScriptSaveId = null;
    if (typeof activeScriptSaveTitle !== "undefined") activeScriptSaveTitle = "";
    if (typeof activeScriptSavedAt !== "undefined") activeScriptSavedAt = "";
    if (typeof collapsedPeriods !== "undefined") collapsedPeriods = new Set();
    if (typeof playerScriptImageKeysLoaded !== "undefined") playerScriptImageKeysLoaded = false;

    const targetTab = getPlayerReleaseReloadTab(opts);
    assertPlayerReleaseAuthContext(authContext, release);
    await reloadAppFromStorage(targetTab ? { targetTab } : {});
    assertPlayerReleaseAuthContext(authContext, release);
    _applyPortalAccentCssVar(getPortalBranding().accent);
    renderTeamNameSubtitle();
    _cloudRenderSeasonHeader();
    if (targetTab === "script" && typeof showPlayerPracticeLanding === "function") {
      showPlayerPracticeLanding();
    }
    if (targetTab && typeof setWorkspaceSurface === "function") {
      setWorkspaceSurface("app", { initModules: false });
    }
    tracePlayerRelease("apply-complete", { revision: String(state?.revision || ""), targetTab });
    return state;
  }

  function saveCloudSyncSettings(opts = {}) {
    saveCloudSyncSettingsObject();
    if (!opts.quiet) showToast("Recovery settings saved", { type: "success" });
  }

  async function testCloudSyncConnection() {
    try {
      setCloudSyncBusy(true);
      updateCloudSyncModalStatus("Checking recovery status...", "info");
      const remote = await fetchRecoveryWorkspace({ allowMissing: true });
      if (!remote) {
        updateCloudSyncModalStatus("Recovery connection is ready. No team workspace has been published yet.", "ok");
        renderCloudSyncStatus();
        return;
      }
      saveCloudSyncSettingsObject({
        lastRemoteExportDate: remote.summary.exportDate,
        lastRemoteUpdatedAt: remote.updatedAt,
        lastRemoteSize: remote.size,
      });
      updateCloudSyncModalStatus(
        `Team workspace found: ${formatCloudDate(remote.summary.exportDate)} (${remote.summary.itemCount} items${remote.summary.imageCount ? `, ${remote.summary.imageCount} diagrams` : ""}).`,
        "ok",
      );
    } catch (err) {
      updateCloudSyncModalStatus(err.message, "error");
      showToast(err.message, { type: "error", duration: 5000 });
    } finally {
      setCloudSyncBusy(false);
    }
  }

  // One-time migration/recovery action. Normal coach saves rebuild the player
  // release as part of the server workspace commit; this does not expose a
  // daily publish button or let a player create a release by refreshing.
  async function rebuildPlayerRelease() {
    const authContext = getWorkspaceAuthContext();
    if (!userCanOpenRecoveryTools()) {
      showToast("Player release recovery is admin-only.", { type: "warning", duration: 3500 });
      return false;
    }
    if (!authContext || !isWorkspaceAuthContextCurrent(authContext)) {
      showToast("Your secure session changed. Sign in again before rebuilding the player release.", {
        type: "warning",
        duration: 3500,
      });
      return false;
    }
    const focusedTrigger = document.querySelector('[data-cloud-sync-action="rebuild-release"]:focus');
    let requestStarted = false;
    let busy = false;
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
        assertReady();
        assertWorkspaceAuthContext(authContext);
        setCloudSyncBusy(true);
        busy = true;
        document.querySelector(".toast[data-rebuild-release-error]")?.remove();
        updateCloudSyncModalStatus("Rebuilding the player release from recovery data...", "info");
        requestStarted = true;
        const response = await workspaceFetchWithTimeout("/admin/player-release", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "X-BC-Auth-Mode": "json",
          },
        }, { authContext });
        assertReady();
        const data = await response.json().catch(() => ({}));
        assertReady();
        assertWorkspaceAuthContext(authContext, { committed: response.ok && data?.ok === true });
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || `Player release rebuild failed (${response.status})`);
        }
        const release = data.release || {};
        updateCloudSyncModalStatus(
          `Player release rebuilt: ${Number(release.scriptCount || 0)} scripts and ${Number(release.diagramCount || 0)} diagram references are ready.`,
          "ok",
        );
        showToast("Player release rebuilt", { type: "success", duration: 3500 });
        return true;
      });
    } catch (err) {
      if (err?.code === "BC_TAB_LOCK_LOST") {
        const message = requestStarted
          ? "The player release rebuild may have reached the server. Keep this device and review the release before retrying."
          : "The tab coordination lock was lost. Keep this device and reload before rebuilding the player release.";
        console.warn("Player release rebuild stopped after tab lock loss:", err);
        if (isWorkspaceAuthContextCurrent(authContext)) {
          updateCloudSyncModalStatus(message, "error");
          showToast(message, { type: "warning", persistent: true });
        }
        return false;
      }
      if (err?.code === "BC_TAB_LOCK_BUSY") {
        const message = "A protected operation is in progress. Try rebuilding the player release afterward.";
        updateCloudSyncModalStatus(message, "error");
        showToast(message, { type: "warning", duration: 5000 });
        return false;
      }
      if (err?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") return false;
      const message = err.message || "Player release rebuild failed.";
      const previousToast = document.querySelector(".toast");
      updateCloudSyncModalStatus(message, "error");
      const toast = showToast(message, { type: "error", duration: 5000 });
      if (toast?.dataset && toast !== previousToast) toast.dataset.rebuildReleaseError = "true";
      return false;
    } finally {
      if (busy) {
        setCloudSyncBusy(false);
        if (focusedTrigger?.isConnected && document.activeElement === document.body &&
            isWorkspaceAuthContextCurrent(authContext) && getActiveLayerState()?.id === "cloudSyncOverlay") {
          focusLayerElement(focusedTrigger);
        }
      }
    }
  }

  function formatDiagramSyncSummary(result) {
    if (!result) return "";
    return `Player-visible diagrams: ${Number(result.pushed || 0)} published, ${Number(result.skipped || 0)} skipped, ${Number(result.failed || 0)} failed.`;
  }

  function formatDiagramSyncDetails(result) {
    if (!result || !Array.isArray(result.errors) || !result.errors.length) return "";
    return result.errors
      .slice(0, 5)
      .map((item) => {
        const sig = item.sig ? `${item.sig}: ` : "";
        const status = item.status ? `${item.status}: ` : "";
        return `- ${sig}${status}${item.error || "Unknown diagram publish issue."}`;
      })
      .join("\n");
  }

  async function reducePayloadIfNeeded(backup, payloadText, payloadSize, opts = {}) {
    const interactive = opts.interactive !== false;
    if (payloadSize <= MAX_KV_BACKUP_BYTES) {
      return { backup, payloadText, payloadSize };
    }

    if (Object.prototype.hasOwnProperty.call(backup, "playImages")) {
      if (interactive) {
        const ok = await showConfirm(
          `This team workspace is ${storageManager.formatBytes(payloadSize)}, which is larger than the current cloud storage limit. Publish the team data without play images?`,
          {
            title: "Backup Too Large",
            icon: "⚠️",
            confirmText: "Push Without Images",
          },
        );
        if (!ok) {
          throw new Error("Team workspace was not published.");
        }
      }
      const smallerBackup = { ...backup };
      delete smallerBackup.playImages;
      const smallerPayload = JSON.stringify(smallerBackup, null, 2);
      const smallerSize = getPayloadSize(smallerPayload);
      if (smallerSize <= MAX_KV_BACKUP_BYTES) {
        return {
          backup: smallerBackup,
          payloadText: smallerPayload,
          payloadSize: smallerSize,
        };
      }
    }

    throw new Error(
      `Team workspace is ${storageManager.formatBytes(payloadSize)}. The current cloud storage limit is 25 MiB per item.`,
    );
  }

  async function pushCloudBackupInternal(opts = {}) {
    const assertReady = opts.assertReady;
    const silent = opts.silent === true;
    const skipActivityLog = opts.skipActivityLog === true;
    const authContext = opts.authContext || getWorkspaceAuthContext();
    const dirtyKeys = opts.dirtyKeys instanceof Set
      ? new Set(opts.dirtyKeys)
      : new Set(cloudAutoPushDirtyKeys);
    // A normal workspace save publishes the small team-data pointer only.
    // Diagram bytes have their own source-specific durable outbox in
    // play-images.js. Do not turn every coach save into a legacy full-library
    // recovery scan, since unmatched archive blobs are review work rather
    // than upload failures and should never pin the save dock red.
    const syncDiagrams = opts.syncDiagrams === true;
    assertWorkspaceAuthContext(authContext);
    if (!userCanPushCloudBackup()) {
      throw new Error("Coach access is required to save the team workspace.");
    }
    assertCallSheetWritesSaved();

    let workspaceLease = null;
    try {
      setCloudSyncBusy(true);
      let diagramSyncResult = null;
      if (!silent) updateCloudSyncModalStatus("Preparing local data...", "info");
      let backup = await buildCloudBackupPayload({ interactive: !silent });
      assertReady();
      assertWorkspaceAuthContext(authContext);
      // Coordinate competing tabs before the read/rebase/write section. A
      // device in another browser still relies on the server CAS below, but
      // tabs sharing this browser now serialize their expensive workspace
      // cycle and receive the finished revision immediately.
      workspaceLease = await acquireCloudWorkspaceLease({ auto: opts.auto === true });
      assertReady();
      assertWorkspaceAuthContext(authContext);
      // Always read the current canonical head before an upload. The revision
      // CAS alone catches simultaneous writers, but cannot tell that this
      // browser's local Script Library predates a script saved elsewhere.
      // Merging the script collection here means a stale device can add or
      // edit its own work without silently erasing newer saved scripts.
      // Most routine edits originate from the same device that just committed
      // this revision. Send that revision as an ETag first: the server can
      // answer 304 from D1 without reopening/decompressing the full team
      // workspace. Only a genuinely newer remote head needs the expensive
      // full read and merge below.
      const localSettings = getCloudSyncSettings();
      const localRevision = localSettings.lastWorkspaceRevision || "";
      const needsLocalRefresh = localSettings.workspaceNeedsLocalRefresh === true;
      const journalKeys = opts.pendingWorkspaceSyncIntent?.keys || [];
      if (needsLocalRefresh && !opts.auto && (opts.replaceWorkspace || !journalKeys.length)) {
        throw new Error("This device still needs to load the merged team workspace. Review any pending changes and refresh the team workspace before republishing it.");
      }
      if (opts.auto || needsLocalRefresh) journalKeys.forEach((key) => dirtyKeys.add(key));
      const remoteBeforePush = await fetchCanonicalWorkspace({
        allowMissing: true,
        ifNoneMatch: needsLocalRefresh || opts.readFullWorkspace ? "" : localRevision,
        authContext,
      });
      assertReady();
      assertWorkspaceAuthContext(authContext);
      if (needsLocalRefresh && !remoteBeforePush?.backup) {
        throw new Error("The team workspace could not be read for a safe merge. Your edits remain on this device.");
      }
      const pendingOrigin = opts.pendingWorkspaceSyncIntent?.seasonOrigin || null;
      const localOrigin = localSettings.workspaceSeasonOrigin?.teamId === authContext.teamId
        ? localSettings.workspaceSeasonOrigin : null;
      if (pendingOrigin) checkWorkspaceSeasonForPublish(pendingOrigin, localOrigin);
      if (remoteBeforePush) {
        checkWorkspaceSeasonForPublish(
          opts.pendingWorkspaceSyncIntent ? pendingOrigin : localOrigin,
          remoteBeforePush.seasonOrigin,
        );
        if (pendingEditsTouchUnappliedAreas(localSettings, dirtyKeys)) {
          throw workspaceReviewRequiredError();
        }
        // The team head equals the revision this device last synced, so no
        // other writer has intervened. An older journal base only means this
        // device's own earlier publish advanced the head; that is not a
        // conflict and must not hold the coach's work.
        const journalIntent = opts.pendingWorkspaceSyncIntent && !needsLocalRefresh &&
          localRevision && remoteBeforePush.revision === localRevision &&
          opts.pendingWorkspaceSyncIntent.baseRevision !== localRevision
          ? { ...opts.pendingWorkspaceSyncIntent, baseRevision: localRevision }
          : opts.pendingWorkspaceSyncIntent;
        try {
          checkWorkspaceRevisionForPublish(
            journalIntent, remoteBeforePush, localRevision, opts.pendingJournalUnavailable,
          );
        } catch (revisionError) {
          const pendingKeys = new Set([...dirtyKeys, ...(journalIntent?.keys || [])]);
          const canMerge = await canMergeOverForeignRevision(revisionError, {
            auto: opts.auto === true || needsLocalRefresh,
            journalIntent,
            localRevision,
            remote: remoteBeforePush,
            journalUnavailable: opts.pendingJournalUnavailable,
            pendingKeys,
            authContext,
          });
          assertReady();
          assertWorkspaceAuthContext(authContext);
          if (!canMerge) throw revisionError;
          pendingKeys.forEach((key) => dirtyKeys.add(key));
        }
      }
      const localBackup = backup;
      if (remoteBeforePush?.backup) {
        backup = opts.auto || needsLocalRefresh
          ? rebaseCanonicalWorkspaceForAutoPush(backup, remoteBeforePush.backup, dirtyKeys)
          : mergeCanonicalSavedScripts(backup, remoteBeforePush.backup);
        preventEmptyPlaybookOverwrite(backup, remoteBeforePush.backup, opts);
      }
      let payloadText = JSON.stringify(backup, null, 2);
      let payloadSize = getPayloadSize(payloadText);
      ({ backup, payloadText, payloadSize } = await reducePayloadIfNeeded(
        backup,
        payloadText,
        payloadSize,
        { interactive: !silent },
      ));
      assertReady();
      assertWorkspaceAuthContext(authContext);
      assertCallSheetWritesSaved();
      const unappliedKeys = backup === localBackup ? [] : canonicalWorkspaceChangedKeys(localBackup, backup);
      const needsCatchUp = unappliedKeys.length > 0;
      if (needsCatchUp) {
        // Record the distinction before the remote write. A lost response or
        // failed revision receipt must still prevent a stale full upload.
        recordUnappliedWorkspaceKeys(unappliedKeys,
          "This device could not record which team changes still need to be loaded. Your edits remain on this device.");
      }

      if (!silent) updateCloudSyncModalStatus("Publishing team workspace...", "info");
      const knownRevision = remoteBeforePush?.revision || getCloudSyncSettings().lastWorkspaceRevision || "";
      let seasonWrite = null;
      if (remoteBeforePush?.seasonOrigin) {
        if (!remoteBeforePush.playerReleaseRevision) {
          throw new Error("The current player release identity is missing. Your work remains on this device.");
        }
        seasonWrite = {
          seasonId: (opts.pendingWorkspaceSyncIntent ? pendingOrigin : localOrigin)?.seasonId ?? remoteBeforePush.seasonOrigin.seasonId,
          playerReleaseRevision: remoteBeforePush.playerReleaseRevision,
        };
      }
      const data = await workspaceRevisionRequest("PUT", payloadText, knownRevision, { authContext, seasonWrite });
      // A request already accepted under the old cookie is safe for that old
      // team, but this new session must not inherit its revision/status or
      // continue into a second authenticated request.
      assertWorkspaceAuthContext(authContext, { committed: true });
      // The server committed this revision. Record it before rechecking the
      // tab lock (an iOS resume revalidates it), or the next publish treats
      // this device's own revision as another coach's and holds the work.
      const summary = getCloudBackupSummary(backup);
      const nextSettings = saveCloudSyncSettingsObject({
        lastPushAt: new Date().toISOString(),
        lastRemoteExportDate: summary.exportDate,
        lastRemoteUpdatedAt: data.updatedAt || "",
        lastRemoteSize: payloadSize,
        lastWorkspaceRevision: data.revision || knownRevision,
        workspaceTeamId: authContext.teamId,
        workspaceSeasonOrigin: remoteBeforePush?.seasonOrigin || null,
        workspaceSeasonName: remoteBeforePush?.seasonName || "",
        workspaceNeedsLocalRefresh: needsCatchUp,
        workspaceUnappliedKeys: needsCatchUp ? unappliedKeys : null,
      });
      try {
        await advancePendingWorkspaceSyncBase(authContext.teamId, data.revision || knownRevision);
      } catch (baseError) {
        console.warn("Published workspace could not advance its pending journal base:", baseError);
      }
      assertReady();
      releaseCloudWorkspaceLease(workspaceLease);
      workspaceLease = null;
      if (typeof window.workspaceSync?.announceTeamWorkspacePublished === "function") {
        window.workspaceSync.announceTeamWorkspacePublished({
          revision: data.revision || knownRevision,
          updatedAt: data.updatedAt || nextSettings.lastPushAt,
        });
      }
      // The legacy all-diagram scan is an explicit recovery action only. New
      // or changed diagrams publish immediately through their durable outbox.
      if (syncDiagrams && window.playImages && typeof window.playImages.syncToRemote === "function") {
        assertWorkspaceAuthContext(authContext, { committed: true });
        const _playsRef = typeof plays !== "undefined" ? plays : [];
        if (!silent) {
          updateCloudSyncModalStatus("Workspace published. Publishing diagrams to player devices...", "info");
        }
        // Do not mark the workspace ready while its player media is still a
        // detached promise. The upload queue/dock remains responsive during
        // this await, and any failure flows into the same retry path.
        diagramSyncResult = await window.playImages.syncToRemote(_playsRef);
        assertReady();
        assertWorkspaceAuthContext(authContext, { committed: true });
      }
      if (!silent) {
        const diagramLine = formatDiagramSyncSummary(diagramSyncResult);
        const modalDetails = formatDiagramSyncDetails(diagramSyncResult);
        const hasDiagramIssues = diagramSyncResult && (diagramSyncResult.failed || diagramSyncResult.skipped);
        if (!skipActivityLog) {
          recordPublishActivity({
            versionId: buildPublishVersionId(nextSettings.lastPushAt),
            timestamp: nextSettings.lastPushAt,
            result: hasDiagramIssues ? "partial" : "success",
            domains: getPublishDomainsFromBackup(backup, diagramSyncResult),
            summary: `Published ${summary.itemCount} workspace items`,
            failedDomain: hasDiagramIssues ? "diagrams" : "",
            retryAction: hasDiagramIssues ? PUBLISH_MEDIA_REVIEW_GUIDANCE : "",
            size: payloadSize,
          });
        }
        updateCloudSyncModalStatus(
          `Published ${summary.itemCount} items${summary.imageCount ? ` and ${summary.imageCount} diagram entries` : ""}.${diagramLine ? ` ${diagramLine}` : ""} Last publish: ${formatCloudDate(nextSettings.lastPushAt)}.`,
          hasDiagramIssues ? "warning" : "ok",
        );
        if (hasDiagramIssues && typeof showToast === "function") {
          showToast(
            `Team update published, but some media needs attention.${modalDetails ? ` ${modalDetails.split("\n")[0]}` : ""}`,
            { type: "warning", duration: 6000 },
          );
        }
      } else {
        if (!skipActivityLog) {
          recordPublishActivity({
            versionId: buildPublishVersionId(nextSettings.lastPushAt),
            timestamp: nextSettings.lastPushAt,
            result: "success",
            domains: getPublishDomainsFromBackup(backup, diagramSyncResult, { domains: getDirtyCloudKeyLabels(dirtyKeys) }),
            summary: `Published ${summary.itemCount} workspace items`,
            size: payloadSize,
          });
        }
      }
      return {
        backup,
        summary,
        size: payloadSize,
        updatedAt: data.updatedAt || "",
        release: data.release || null,
        diagramSyncResult,
        needsLocalRefresh: needsCatchUp,
      };
    } catch (err) {
      assertReady();
      if (!skipActivityLog && err?.code !== "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") {
        recordPublishActivity({
          result: "failed",
          domains: getDirtyCloudKeyLabels(dirtyKeys),
          summary: err.message || "Publish failed",
          failedDomain: dirtyKeys.has("playImages") ? "media" : "workspace",
          retryAction: silent ? "Use Retry from the save status chip." : "Open Recovery Tools and retry the local workspace republish.",
        });
      }
      throw err;
    } finally {
      releaseCloudWorkspaceLease(workspaceLease);
      setCloudSyncBusy(false);
    }
  }

  async function publishTeamWorkspace(opts = {}) {
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
        publishTeamWorkspaceTracked(opts, assertReady));
    } catch (error) {
      if (error?.code !== "BC_TAB_LOCK_BUSY" && error?.code !== "BC_TAB_LOCK_LOST") throw error;
      if (opts.throwOnError === true) throw error;
      const message = error.code === "BC_TAB_LOCK_LOST"
        ? "The team update may have reached the server, but this tab lost its coordination lock. Keep this device and review its sync status before retrying."
        : "A protected operation is in progress. Your local work is preserved; try publishing again afterward.";
      updateCloudSyncModalStatus(message, "error");
      showToast(message, { type: "warning", persistent: true });
      return null;
    }
  }

  async function publishTeamWorkspaceTracked(opts, assertReady) {
    const silent = opts.silent === true;
    const throwOnError = opts.throwOnError === true;
    if (!silent && opts.replaceWorkspace) {
      document.querySelector(".toast[data-republish-error]")?.remove();
    }
    const authContext = opts.authContext || getWorkspaceAuthContext();
    if (!authContext || !isWorkspaceAuthContextCurrent(authContext)) {
      return { authContextChanged: true, committed: false };
    }
    if (hasPendingCallSheetWritesForWorkspace()) {
      const error = new Error("Call Sheet changes are not saved on this device. Retry the local save before publishing.");
      error.code = "BC_CALLSHEET_UNSAVED";
      if (throwOnError) throw error;
      showToast(error.message, { type: "error", duration: 6000 });
      return null;
    }
    if (isCloudAutoPushContextActive(authContext) && cloudAutoPushSeasonConflict) {
      const error = workspaceReviewRequiredError();
      if (throwOnError) throw error;
      showToast(error.message, {
        type: "warning", persistent: true,
        actionLabel: "Review local work", action: "reviewLocalSeasonWork",
      });
      return null;
    }
    let pendingIntentAtStart = normalizePendingWorkspaceSyncIntent(opts.pendingWorkspaceSyncIntent);
    if (!pendingIntentAtStart) {
      try {
        await waitForPendingWorkspaceSyncLedger(authContext.teamId);
        assertReady();
        if (!isWorkspaceAuthContextCurrent(authContext)) {
          return { authContextChanged: true, committed: false };
        }
        pendingIntentAtStart = getResumablePendingWorkspaceSyncIntent(authContext.user, authContext);
      } catch (ledgerError) {
        if (ledgerError?.code === "BC_TAB_LOCK_LOST") throw ledgerError;
        if (opts.auto === true) throw ledgerError;
        console.warn("Pending team-sync journal was unavailable before manual publish:", ledgerError);
        const error = new Error("This browser could not verify the team-sync journal. Publishing is paused; keep this device's local work and ask an administrator for help.");
        error.code = "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE";
        error.cause = ledgerError;
        if (throwOnError) throw error;
        showToast(error.message, { type: "warning", persistent: true });
        return null;
      }
    }
    if (pendingIntentAtStart?.seasonOriginConflict || pendingIntentAtStart?.reviewRequired) {
      const error = workspacePendingReviewError(pendingIntentAtStart);
      rememberWorkspaceReviewForSession(authContext, error);
      if (throwOnError) throw error;
      showToast(error.message, {
        type: "warning", persistent: true,
        actionLabel: "Review local work", action: "reviewLocalSeasonWork",
      });
      return null;
    }
    const jobId = opts.jobId || (opts.auto ? "auto-publish" : "team-publish");
    const publishJobKey = _cloudQueueJob("cloud", jobId, {
      queuedLabel: opts.queuedLabel || "Team update queued — saved here, publishing shortly",
      runningLabel: opts.runningLabel || "Publishing data...",
      doneLabel: "Ready for players",
      errorLabel: "Publish needs attention — saved on this device",
      retry: () => publishTeamWorkspace(opts),
    });
    _cloudStartJob(publishJobKey, { label: opts.runningLabel || "Publishing data..." });
    let publishCommitted = false;
    try {
      if (!silent) updateCloudSyncModalStatus("Publishing team data...", "info");
      if (typeof window.workspaceSync?.withTeamWorkspaceWriteLock !== "function") {
        throw new Error("Team update coordination is unavailable. Publishing is paused; keep this device's data.");
      }
      const result = await window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
        const currentIntent = await waitForPendingWorkspaceSyncLedger(authContext.teamId);
        assertReady();
        assertWorkspaceAuthContext(authContext);
        if (currentIntent?.seasonOriginConflict || currentIntent?.reviewRequired) {
          throw workspacePendingReviewError(currentIntent);
        }
        const pushOptions = {
          silent,
          auto: opts.auto === true,
          replaceWorkspace: opts.replaceWorkspace === true,
          skipActivityLog: true,
          syncDiagrams: opts.syncDiagrams === true,
          authContext,
          dirtyKeys: opts.dirtyKeys,
          pendingWorkspaceSyncIntent: pendingIntentAtStart,
          assertReady,
        };
        try {
          return await pushCloudBackupInternal(pushOptions);
        } catch (error) {
          if (!pushOptions.auto || error.data?.code !== "BC_DESTRUCTIVE_WORKSPACE_REPLACEMENT_BLOCKED") throw error;
          // A 304 leaves the local snapshot in place. Load the team copy
          // once so a missing, untouched collection does not block a save.
          // Pending areas still go through the same revision and data checks.
          const retryIntent = await waitForPendingWorkspaceSyncLedger(authContext.teamId);
          assertReady();
          assertWorkspaceAuthContext(authContext);
          if (retryIntent?.seasonOriginConflict || retryIntent?.reviewRequired) {
            throw workspacePendingReviewError(retryIntent);
          }
          return pushCloudBackupInternal({ ...pushOptions, readFullWorkspace: true });
        }
      });
      publishCommitted = true;
      assertReady();
      assertWorkspaceAuthContext(authContext, { committed: true });
      if (!silent) updateCloudSyncModalStatus("Checking player readiness...", "info");
      const readiness = await buildTeamPublishReadinessReport(result);
      assertReady();
      assertWorkspaceAuthContext(authContext, { committed: true });
      const playerRelease = getPlayerReleaseReceipt(result.release);
      const hasIssues = publishReadinessHasIssues(readiness);
      const domains = getPublishReadinessDomains(readiness);
      const failedItem = readiness.items.find((item) => item.status === "error") ||
        readiness.items.find((item) => item.status === "warn") ||
        null;
      const timestamp = new Date().toISOString();
      if (isCloudAutoPushContextActive(authContext) && cloudAutoPushSeasonConflict) {
        throw workspaceReviewRequiredError();
      }
      if (isCloudAutoPushContextActive(authContext)) {
        cloudAutoPushLastError = "";
        cloudAutoPushRetryCount = 0;
      }
      if (!opts.auto) {
        if (pendingIntentAtStart) {
          assertReady();
          await clearPendingWorkspaceSyncIntentIfMatching(pendingIntentAtStart, authContext.user, () => {
            assertReady();
            assertWorkspaceAuthContext(authContext, { committed: true });
          });
          assertReady();
          assertWorkspaceAuthContext(authContext, { committed: true });
        }
        const currentIntent = await waitForPendingWorkspaceSyncLedger(authContext.teamId);
        assertReady();
        assertWorkspaceAuthContext(authContext, { committed: true });
        if (currentIntent?.seasonOriginConflict || currentIntent?.reviewRequired) {
          throw workspacePendingReviewError(currentIntent);
        }
        const remainingIntent = getResumablePendingWorkspaceSyncIntent(authContext.user, authContext);
        if (remainingIntent) {
          // A new local save can arrive while a coach is waiting on the
          // explicit publish/readiness flow. Its generation did not belong to
          // this request, so leave it queued rather than clearing the timer's
          // only durable recovery record.
          await hydratePendingWorkspaceSyncIntent(authContext.user);
          assertReady();
          assertWorkspaceAuthContext(authContext, { committed: true });
          cloudAutoPushFirstQueuedAt = getPendingWorkspaceSyncQueuedAt(remainingIntent);
          scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_DELAY_MS, authContext);
        } else {
          cloudAutoPushPending = false;
          cloudAutoPushDirtyKeys.clear();
          if (result.needsLocalRefresh) scheduleMergedWorkspaceRefresh();
        }
      } else {
        const currentIntent = await waitForPendingWorkspaceSyncLedger(authContext.teamId);
        assertReady();
        assertWorkspaceAuthContext(authContext, { committed: true });
        if (currentIntent?.seasonOriginConflict || currentIntent?.reviewRequired) {
          throw workspacePendingReviewError(currentIntent);
        }
      }
      const publishActivity = {
        versionId: buildPublishVersionId(timestamp),
        timestamp,
        result: hasIssues ? "partial" : "success",
        domains,
        summary: `${playerRelease.label}. ${formatPublishReadinessSummary(readiness)}`,
        failedDomain: hasIssues ? failedItem?.domain || "readiness" : "",
        // Readiness gaps are content to review, not failed transport work.
        retryAction: hasIssues ? PUBLISH_MEDIA_REVIEW_GUIDANCE : "",
        size: result.size,
        releaseRevision: playerRelease.revision,
        releaseScriptCount: playerRelease.scriptCount,
        releaseDiagramCount: playerRelease.diagramCount,
      };
      // The workspace did publish. A readiness warning must not become a
      // retryable publish failure: that permanently pins the red dock and
      // implies Retry will create media that simply does not exist yet.
      if (!opts.auto) {
        recordPublishActivity(publishActivity);
        _cloudCompleteJob(publishJobKey, {
          label: hasIssues ? "Published; readiness reviewed" : "Ready for players",
        });
      }
      if (!silent) {
        updateCloudSyncModalStatus(
          `${hasIssues ? "Published, but readiness needs attention." : "Published and ready for players."} ${formatPublishReadinessSummary(readiness)}`,
          hasIssues ? "warn" : "ok",
        );
      }
      if (hasIssues) {
        const statusEl = document.getElementById("cloudSyncStatus");
        if (statusEl) {
          statusEl.textContent = "Publish needs attention - readiness checks found gaps";
          statusEl.className = "cloud-sync-status cloud-sync-status-warn";
        }
      } else {
        renderCloudSyncStatus();
      }
      return { ...result, readiness, publishActivity };
    } catch (err) {
      try {
        assertReady();
      } catch (coordinationError) {
        if (isWorkspaceAuthContextCurrent(authContext)) {
          _cloudFailJob(publishJobKey, coordinationError, {
            label: "Team update needs review — saved on this device", retry: null,
          });
        }
        throw coordinationError;
      }
      if (!isWorkspaceAuthContextCurrent(authContext)) {
        return { authContextChanged: true, committed: publishCommitted || err?.committed === true };
      }
      if (err?.code === "BC_TAB_LOCK_LOST" || err?.code === "BC_TAB_LOCK_BUSY") throw err;
      if (err?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") {
        if (err.committed && pendingIntentAtStart) {
          try {
            await clearPendingWorkspaceSyncIntentIfMatching(pendingIntentAtStart, authContext.user, assertReady);
          } catch (ledgerError) {
            console.warn("Published workspace could not clear its pending team-sync journal:", ledgerError);
          }
        }
        return { authContextChanged: true, committed: err.committed === true };
      }
      // A denied manual replacement may have no edits queued for review.
      const needsReview = workspaceConflictNeedsReview(err) &&
        (err.code !== "BC_DESTRUCTIVE_WORKSPACE_REPLACEMENT_BLOCKED" || Boolean(pendingIntentAtStart?.keys.length));
      if (needsReview) {
        rememberWorkspaceReviewForSession(authContext, err);
        try {
          const held = await markPendingWorkspaceSyncForReview(authContext.teamId);
          if (!held) {
            console.warn("Workspace conflict has no pending journal to hold for review.");
            err.message += " The review hold could not be saved; keep this tab open and do not retry publishing.";
          }
        } catch (reviewError) {
          console.error("Could not retain the workspace review requirement in the pending journal:", reviewError);
          err.message += " The review hold could not be saved; keep this tab open and do not retry publishing.";
        }
        rememberWorkspaceReviewForSession(authContext, err);
        if (!isWorkspaceAuthContextCurrent(authContext)) {
          return { authContextChanged: true };
        }
      }
      const deferredToOtherTab = err?.code === "BC_WORKSPACE_LEASE_BUSY";
      // Automatic work is retried by flushCloudAutoPush. Do not briefly pin
      // the red failure dock or raise a toast while that retry is still in
      // flight; it teaches coaches to intervene when the system is handling
      // the transient network issue itself.
      if (!opts.auto) {
        _cloudFailJob(publishJobKey, err, {
          label: err?.code === "BC_CALLSHEET_UNSAVED" ? "Call Sheet changes are not saved" : needsReview
            ? workspacePausedLabel()
            : "Publish needs attention — saved on this device",
          retry: needsReview ? null : () => publishTeamWorkspace(opts),
          ...(needsReview ? REVIEW_LOCAL_WORK_ACTION : {}),
        });
      }
      if (!deferredToOtherTab) {
        recordPublishActivity({
          result: "failed",
          domains: getDirtyCloudKeyLabels(opts.dirtyKeys),
          summary: err.message || "Publish failed",
          failedDomain: (opts.dirtyKeys instanceof Set ? opts.dirtyKeys : cloudAutoPushDirtyKeys).has("playImages") ? "media" : "workspace",
          retryAction: needsReview
            ? "Review local work before publishing."
            : silent ? "Use Retry from the save status chip." : "Open Recovery Tools and retry the local workspace republish.",
        });
        updateCloudSyncModalStatus(err.message, "error");
        if (!silent) {
          const toast = showToast(err.message, needsReview
            ? { type: "warning", persistent: true, actionLabel: "Review local work", action: "reviewLocalSeasonWork" }
            : { type: "error", duration: 6000 });
          if (opts.replaceWorkspace && !needsReview && toast?.dataset) toast.dataset.republishError = "true";
        }
      }
      if (throwOnError) throw err;
      return null;
    }
  }

  async function pushCloudBackup() {
    return publishTeamWorkspace({ silent: false, replaceWorkspace: true });
  }

  async function _cloudCaptureLocalReview(context) {
    assertWorkspaceAuthContext(context);
    const readSettings = () => {
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, { throwOnError: true });
      const teamId = normalizeWorkspaceTeamId(settings?.workspaceTeamId);
      if (!teamId) {
        throw new Error("This device's workspace team is unverified. Keep its local data and ask an administrator for help before exporting it.");
      }
      if (teamId !== context.teamId) {
        throw new Error("This device's workspace belongs to another team. Sign in to that team to review it.");
      }
      return {
        workspaceTeamId: teamId,
        workspaceSeasonOrigin: normalizeWorkspaceSeasonOrigin(settings?.workspaceSeasonOrigin),
      };
    };
    const settings = readSettings();
    let intent = null;
    let journalAvailable = true;
    try {
      intent = await waitForPendingWorkspaceSyncLedger(context.teamId);
    } catch (err) {
      journalAvailable = false;
      console.warn("Local work review could not read the pending sync journal:", err);
    }
    assertWorkspaceAuthContext(context);
    const backup = await storageManager.getAllData({ requireReliableRead: true });
    const workspace = buildCanonicalTeamWorkspace(backup);
    delete workspace.exportDate;
    const drafts = {};
    for (const key of [
      STORAGE_KEYS.SCRIPT_DRAFT,
      STORAGE_KEYS.WRISTBAND_DRAFT,
      STORAGE_KEYS.CALLSHEET_DRAFT,
      STORAGE_KEYS.TENDENCIES_DRAFT,
    ]) {
      const value = storageManager.get(key, null, { throwOnError: true });
      if (value !== null) drafts[key] = value;
    }
    assertWorkspaceAuthContext(context);
    if (JSON.stringify(readSettings()) !== JSON.stringify(settings)) {
      throw new Error("The device workspace identity changed. Review local work again.");
    }
    const recordedOrigin = settings.workspaceTeamId === context.teamId &&
      settings.workspaceSeasonOrigin?.teamId === context.teamId
      ? settings.workspaceSeasonOrigin : null;
    const originStatus = !journalAvailable || !recordedOrigin || intent?.seasonOriginConflict ||
      (intent && !workspaceSeasonOriginsMatch(intent.seasonOrigin, recordedOrigin))
      ? "unknown" : "recorded";
    return {
      source: {
        signedInTeamId: context.teamId,
        workspaceTeamId: settings.workspaceTeamId || null,
        seasonOrigin: originStatus === "recorded" ? recordedOrigin : null,
        originStatus,
        journalAvailable,
        pendingIntent: intent,
      },
      workspace,
      drafts,
    };
  }

  // Compares each area waiting to publish with the team's current copy so a
  // coach sees exactly which areas really differ before choosing.
  async function _cloudCompareHeldAreas(context, intent) {
    if (!intent?.keys?.length) return null;
    const head = await fetchCanonicalWorkspace({ authContext: context, readOnly: true, requireEditor: true });
    assertWorkspaceAuthContext(context);
    if (!head?.backup || !head.revision) return null;
    const local = await buildCloudBackupPayload({ interactive: false });
    assertWorkspaceAuthContext(context);
    const areas = intent.keys
      .filter((key) => key !== "playImages" && CANONICAL_TEAM_WORKSPACE_KEYS.has(key))
      .map((key) => ({
        key,
        label: getDirtyCloudKeyLabels([key])[0],
        differs: _cloudStableJson(parseBackupField(local, key, null)) !== _cloudStableJson(parseBackupField(head.backup, key, null)),
      }));
    const candidate = rebaseCanonicalWorkspaceForAutoPush(local, head.backup, intent.keys);
    const protectedCollections = getProtectedWorkspaceCollections(candidate, head.backup);
    return { head, areas, protectedCollections };
  }

  // After the coach restores the team's version, this device matches the team
  // for the held areas; let the same check that runs every minute clear the
  // hold now instead of leaving the warning up.
  async function _cloudReleaseHoldAfterTeamRestore(context) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      assertReady();
      const intent = await waitForPendingWorkspaceSyncLedger(context.teamId);
      assertReady();
      if (!intent) return "cleared";
      return autoReleaseWorkspaceHold(context, intent, assertReady);
    });
  }

  async function reviewLocalSeasonWork() {
    const context = getWorkspaceAuthContext();
    if (!context || !userCanPushCloudBackup() || context.user?.managedCoach === true) {
      showToast("Sign in as an editing coach or admin to review local work.", { type: "warning", duration: 6000 });
      return;
    }
    try {
      const preview = await _cloudCaptureLocalReview(context);
      const journalText = preview.source.journalAvailable
        ? (preview.source.pendingIntent
          ? `${preview.source.pendingIntent.keys.length ? `Pending areas: ${getDirtyCloudKeyLabels(preview.source.pendingIntent.keys).join(", ")}.` : "No pending areas were recorded."}${preview.source.pendingIntent.reviewRequired ? " This device is held for review." : ""}`
          : "No pending team-sync journal was found.")
        : "The pending team-sync journal could not be read; its origin and pending areas are unverified.";
      const originText = preview.source.originStatus === "recorded"
        ? (preview.source.seasonOrigin.seasonId === null
          ? "This device recorded the work as pre-season."
          : "This device recorded a season for this work.")
        : "The season or team origin of this work is unverified or mixed.";
      let comparison = null;
      if (preview.source.pendingIntent?.reviewRequired && preview.source.journalAvailable) {
        try {
          comparison = await _cloudCompareHeldAreas(context, preview.source.pendingIntent);
        } catch (compareError) {
          if (compareError?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") throw compareError;
          // Offline or unreadable: the choices that do not need the team copy still work.
          console.warn("Held areas could not be compared with the team copy:", compareError);
        }
      }
      const areaText = comparison?.areas?.length
        ? `\n\nCompared with the team's copy right now:\n${comparison.areas.map((area) => `• ${area.label}: ${area.differs ? "different from the team's" : "same as the team's"}`).join("\n")}`
        : "";
      const protectedCollections = comparison?.protectedCollections || [];
      const blockedByReplacement = protectedCollections.length > 0;
      const canKeepLocal = Boolean(comparison?.head && !blockedByReplacement);
      const canUseTeam = Boolean(comparison?.head && comparison.areas.some((area) => area.differs));
      const intro = blockedByReplacement
        ? protectedWorkspaceCollectionsMessage(protectedCollections)
        : "Your edits are safe on this device. They are paused because the team version changed since you started them, and this device cannot tell whether it is safe to overwrite it.";
      const keepLocalText = canKeepLocal
        ? "Keep my changes: publishes your edits over the team version reviewed here. Only the listed areas are replaced.\n"
        : blockedByReplacement
          ? "Add content to the affected area to resume publishing.\n"
          : "Reopen this review when the team version is available to choose what to publish.\n";
      const choice = await showChoice(
        `${intro}\n\n${originText}\n${journalText}${areaText}\n\n${keepLocalText}${canUseTeam ? "Use the team's version: replaces this device's copy with the team's. A snapshot of this device is saved first and the restore can be undone.\n" : ""}Download review file: saves a copy of your work. Nothing is published or removed.\n\nThe file excludes unsaved screen edits, diagrams, videos, and upload queues. Store it securely; it contains team data and cannot be imported as a normal backup.`,
        {
          title: "Review Local Work",
          icon: "🛟",
          choices: [
            ...(canKeepLocal ? [{ label: "Keep my changes", value: "option2", icon: "✅" }] : []),
            ...(canUseTeam ? [{ label: "Use the team's version", value: "option3", icon: "☁️" }] : []),
            { label: "Download review file", value: "option1", icon: "⬇️" },
            { label: "Decide later", value: "cancel" },
          ],
        },
      );
      if (choice !== "option1" && !(choice === "option2" && canKeepLocal) && !(choice === "option3" && canUseTeam)) return;
      assertWorkspaceAuthContext(context);
      const current = await _cloudCaptureLocalReview(context);
      if (JSON.stringify(current) !== JSON.stringify(preview)) {
        throw new Error("The local workspace or sync journal changed during review. Review it again before downloading.");
      }
      assertWorkspaceAuthContext(context);
      if (choice === "option2") {
        if (!preview.source.journalAvailable) {
          throw new Error("The pending sync journal could not be read. The hold was not cleared.");
        }
        if (!preview.source.pendingIntent ||
            (!preview.source.pendingIntent.reviewRequired &&
             !preview.source.pendingIntent.seasonOriginConflict)) {
          throw new Error("This device does not have an active review hold. Nothing was changed.");
        }
        if (pendingWorkspaceSyncUnjournaledErrors.has(context.teamId)) {
          throw new Error("An edit was not durably journaled. The hold was not cleared; keep this device for recovery.");
        }
        const confirmed = await showConfirm(
          "Resolve this local review hold only after the saved workspace has been reviewed and preserved.\n\nThis removes the hold flags, but does not discard pending edits or clear the team-sync journal. Your pending areas will then publish on top of the current team version, replacing the team's copy of those areas only.",
          {
            title: "Resolve Review Hold",
            icon: "🛟",
            confirmText: "Resolve Hold",
            cancelText: "Keep Hold",
          },
        );
        if (!confirmed) return;
        const reviewedAgain = await _cloudCaptureLocalReview(context);
        if (JSON.stringify(reviewedAgain) !== JSON.stringify(preview)) {
          throw new Error("The local workspace or sync journal changed while confirmation was open. The hold was not cleared.");
        }
        await window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
          assertReady();
          assertWorkspaceAuthContext(context);
          const snapshot = preview.source.pendingIntent;
          // The hold was created because the team head moved past this
          // journal's base. Rebase onto the head the coach just reviewed;
          // otherwise the next publish fails the same check and re-holds.
          const head = await fetchCanonicalWorkspace({ authContext: context, readOnly: true, requireEditor: true });
          assertReady();
          assertWorkspaceAuthContext(context);
          if (!head?.revision || !head.backup) throw new Error("The current team version could not be read. The hold was not cleared.");
          if (head.revision !== comparison.head.revision) {
            throw new Error("The team version changed during review. Reopen Review Local Work before keeping your changes.");
          }
          checkWorkspaceSeasonForPublish(snapshot.seasonOrigin, head.seasonOrigin);
          const unappliedKeys = canonicalWorkspaceChangedKeys(reviewedAgain.workspace, head.backup);
          recordUnappliedWorkspaceKeys(unappliedKeys,
            "This device could not record the reviewed team changes. The hold was not cleared.");
          const resolved = await storageManager.mutatePendingWorkspaceSyncLedger(context.teamId, (existing) => {
            assertReady();
            if (!isWorkspaceAuthContextCurrent(context)) {
              throw new Error("The team session changed during hold resolution.");
            }
            const normalized = validateStoredPendingWorkspaceSyncIntent(existing, context.teamId);
            if (!normalized ||
                normalized.intentId !== snapshot.intentId ||
                normalized.generation !== snapshot.generation ||
                (!normalized.reviewRequired && !normalized.seasonOriginConflict)) {
              throw new Error("The review hold changed during resolution. Review it again; nothing was cleared.");
            }
            const generation = normalized.generation + 1;
            if (!Number.isSafeInteger(generation)) {
              throw new Error("The review hold generation is exhausted.");
            }
            return {
              ...normalized,
              generation,
              baseRevision: head.revision,
              reviewRequired: false,
              seasonOriginConflict: false,
              updatedAt: new Date().toISOString(),
            };
          });
          assertReady();
          assertWorkspaceAuthContext(context);
          if (!resolved ||
              resolved.reviewRequired ||
              resolved.seasonOriginConflict ||
              resolved.intentId !== snapshot.intentId) {
            throw new Error("The review hold could not be verified as resolved.");
          }
          // Only the journaled areas the coach reviewed may replace team data.
          // If either write is interrupted, all unapplied keys stay protected.
          recordUnappliedWorkspaceKeys(unappliedKeys.filter((key) => !snapshot.keys.includes(key)),
            "This device could not finish recording the reviewed team changes. Review this device before publishing.");
          cachePendingWorkspaceSyncIntent(context.teamId, resolved);
          cloudAutoPushSeasonConflict = false;
          cloudAutoPushPending = true;
          cloudAutoPushLastError = "";
          renderCloudSyncStatus();
        }));
        showToast("Review hold resolved. Your pending edits are kept and will publish on top of the current team version.", {
          type: "success",
          duration: 7000,
        });
        // Publish now: waiting for the next timer let another device's publish
        // hold the same edits again.
        Promise.resolve(flushCloudAutoPush()).catch((error) => {
          console.warn("Kept edits will publish on the next automatic retry:", error);
        });
        return;
      }
      if (choice === "option3") {
        if (!comparison?.head) throw new Error("The team's version could not be read. Nothing was changed.");
        // The staged recovery preview saves a local snapshot of this device
        // first, applies only server-approved team fields, and offers Undo.
        await restoreCloudBackup(comparison.head, { confirm: false });
        assertWorkspaceAuthContext(context);
        const outcome = await _cloudReleaseHoldAfterTeamRestore(context);
        renderCloudSyncStatus();
        showToast(
          outcome === "held"
            ? "The team's version was not applied, so your edits are still paused. Nothing was lost."
            : "Team version applied. This device matches the team and the warning is cleared.",
          { type: outcome === "held" ? "info" : "success", duration: 7000 },
        );
        return;
      }
      const file = {
        schema: "bcoffense.local-work-review/v1",
        capturedAt: new Date().toISOString(),
        ...current,
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `bcoffense-local-work-review-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        try { link.click(); } finally { link.remove(); }
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      showToast("Download started. Verify the file and keep this device until recovery is complete.", { type: "info", duration: 7000 });
    } catch (err) {
      console.warn("Local work review failed:", err);
      await showModal(err?.message || "Local work could not be reviewed. Nothing was changed.", {
        title: "Local Work Review", icon: "⚠️",
      });
    }
  }

  async function reviewHeldLocalMedia(trigger) {
    const returnFocus = trigger || document.activeElement;
    const context = getWorkspaceAuthContext();
    if (!context || !userCanPushCloudBackup() || context.user?.managedCoach === true) {
      showToast("Sign in as an editing coach or admin to review held media.", { type: "warning", duration: 6000 });
      return;
    }
    const assertReviewTeam = () => {
      assertWorkspaceAuthContext(context);
      if (!userCanPushCloudBackup() || getCurrentAuthUser()?.managedCoach === true) {
        throw new Error("Editing access changed. Sign in again before reviewing held media.");
      }
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, { throwOnError: true });
      if (normalizeWorkspaceTeamId(settings?.workspaceTeamId) !== context.teamId) {
        throw new Error("This device's workspace team is different or unverified. Keep this device and ask an administrator for help.");
      }
    };
    // A file whose recorded team and season match this device can be retried.
    // Another team's files are never shown. Files with no recorded origin
    // (from older versions) are shown to administrators only, who can download
    // or remove them but never upload them blindly.
    const isVerified = (job) => Boolean(job.originEvidence?.teamId === context.teamId
      && window.mediaUploadOutbox.sameOriginEvidence(job.originEvidence, job.originEvidence));
    const matchesCurrentSeason = (job) => window.mediaUploadOutbox.sameOriginEvidence(
      job.originEvidence, window.mediaUploadOutbox.captureOriginEvidence?.(),
    );
    const canSeeUnverified = typeof isAdminUser === "function" && isAdminUser() === true;
    const isListable = (job) => isVerified(job) ||
      (canSeeUnverified && (!job.originEvidence?.teamId || job.originEvidence.teamId === context.teamId));
    const kindLabel = (job) => (job.kind === "diagram" ? "Diagram" : "Video");
    try {
      let handled = 0;
      for (;;) {
        assertReviewTeam();
        const allHeld = (await window.mediaUploadOutbox.list({ states: ["queued", "blocked"] }))
          .filter((job) => ["diagram", "clip"].includes(job.kind));
        const jobs = allHeld.filter(isListable);
        const notShown = allHeld.length - jobs.length;
        assertReviewTeam();
        if (!jobs.length) {
          if (!handled) {
            await showModal(
              notShown
                ? `${notShown} held file${notShown === 1 ? " is" : "s are"} on this device but cannot be shown to this account: ${notShown === 1 ? "it belongs" : "they belong"} to another team, or ${notShown === 1 ? "has" : "have"} no recorded origin. Keep this device and ask an administrator of the original team to review ${notShown === 1 ? "it" : "them"}.`
                : "No held media is waiting on this device. If a warning is still showing, it will clear within a minute.",
              { title: "Review Held Media", icon: "🛟", returnFocus },
            );
          }
          if (window.mediaUploadOutbox?.refreshHealth) await window.mediaUploadOutbox.refreshHealth();
          return;
        }
        const pageSize = 100;
        const pageCount = Math.ceil(jobs.length / pageSize);
        let page = 0;
        let id;
        do {
          const items = jobs.slice(page * pageSize, (page + 1) * pageSize).map((job) => ({
            value: job.id,
            label: `${kindLabel(job)}${job.label ? `: ${job.label}` : ""}`,
            sublabel: isVerified(job)
              ? `Target: ${job.target} · ${job.originEvidence.seasonId === null ? "Recorded pre-season" : `Recorded season: ${job.originEvidence.seasonId}`}`
              : `Target: ${job.target} · Origin not verified (download or remove only)`,
            meta: `${job.state === "blocked" ? "Needs review" : "Waiting to upload"}${job.queuedAt ? ` · ${job.queuedAt}` : ""}`,
          }));
          if (page > 0) items.unshift({ value: { page: page - 1 }, label: "Previous page" });
          if (page + 1 < pageCount) items.push({ value: { page: page + 1 }, label: "Next page" });
          id = await showListPicker(
            `${jobs.length} file${jobs.length === 1 ? " is" : "s are"} waiting on this device (page ${page + 1} of ${pageCount}). Choose one to see what happened and decide what to do. Nothing changes until you pick an action.`,
            items,
            { title: "Review Held Media", icon: "🛟", returnFocus },
          );
          assertReviewTeam();
          if (id && typeof id === "object") page = id.page;
        } while (id && typeof id === "object");
        if (id === null) return;
        assertReviewTeam();
        const selected = jobs.find((job) => job.id === id);
        if (!selected) throw new Error("The selected file is no longer available. Review held media again.");
        const readSelected = async () => {
          const current = await window.mediaUploadOutbox.get(id, { includeBlob: true });
          assertReviewTeam();
          if (!selected.generation || !current || current.state !== selected.state || current.kind !== selected.kind
            || current.target !== selected.target || current.generation !== selected.generation
            || !(current.blob instanceof Blob) || !current.blob.size) {
            throw new Error("The held file changed or is unavailable. Nothing was changed; review it again.");
          }
          return current;
        };
        const current = await readSelected();
        const verified = isVerified(current);
        const canRetry = verified && matchesCurrentSeason(current);
        const extension = {
          "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
          "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
        }[current.blob.type] || "bin";
        const readable = await window.mediaUploadOutbox.isBlobReadable(current.blob);
        assertReviewTeam();
        const url = readable ? URL.createObjectURL(current.blob) : "";
        let downloadStarted = false;
        let action = "cancel";
        try {
          const safeUrl = escapeAttr(url);
          const preview = !readable ? ""
            : current.kind === "diagram" && ["image/png", "image/jpeg", "image/webp"].includes(current.blob.type)
            ? `<img src="${safeUrl}" alt="Pending diagram for review">`
            : current.kind === "clip" && ["video/mp4", "video/webm", "video/quicktime"].includes(current.blob.type)
              ? `<video controls playsinline preload="metadata" src="${safeUrl}"></video>`
              : "";
          const recordedSeason = current.originEvidence?.seasonId === undefined ? "Unknown"
            : current.originEvidence.seasonId === null ? "Pre-season" : current.originEvidence.seasonId;
          const details = [
            current.label ? `Label: ${escapeHtml(current.label)}` : "",
            `What happened: ${escapeHtml(current.lastError || "This file is waiting to upload.")}`,
            `Recorded target: ${escapeHtml(current.target)}`,
            `Recorded season: ${escapeHtml(recordedSeason)}`,
          ].filter(Boolean).join("\n");
          const guidance = !readable
            ? "Safari discarded this file's saved copy, so it cannot be uploaded or downloaded. Remove it to clear the warning, then attach the file to the play again."
            : canRetry
            ? "Try uploading again publishes this file for players (a newer team copy is replaced only if the server accepts it). Remove deletes it from this device for good. Download keeps a copy first; store it securely, it is not a complete backup."
            : verified
            ? "This device could not match the recorded season to the current workspace. You can download a copy or remove it from this device."
            : "This file's origin could not be verified, so it will not be uploaded. Download it if you want a copy (store it securely; it is not a complete backup), or remove it to clear the warning.";
          const choices = [
            ...(canRetry && readable ? [{ label: "Try uploading again", value: "retry", icon: "☁️" }] : []),
            ...(readable ? [{ label: "Download a copy", value: "download", icon: "⬇️" }] : []),
            { label: "Remove from this device…", value: "remove", icon: "🗑️" },
            { label: "Keep for now", value: "cancel" },
          ];
          action = await showChoice(
            `${details}\n\n${guidance}${preview ? `\n<div class="workspace-media-review-preview">${preview}</div>` : readable ? "\nThis file type cannot be previewed here." : ""}`,
            { title: `${kindLabel(current)} needs review`, icon: "🛟", choices, returnFocus },
          ) || "cancel";
          if (action === "download") {
            assertReviewTeam();
            const latest = await readSelected();
            if (latest.blob.size !== current.blob.size || latest.blob.type !== current.blob.type) {
              throw new Error("The held file changed or is unavailable. Nothing was downloaded; review it again.");
            }
            const link = document.createElement("a");
            link.href = url;
            link.download = `bcoffense-held-${current.kind}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
            document.body.appendChild(link);
            try {
              link.click();
              downloadStarted = true;
            } finally { link.remove(); }
            showToast("Download started. The file is still on this device; open Review held media again to retry or remove it.", { type: "info", duration: 7000 });
          }
        } finally {
          if (url && downloadStarted) setTimeout(() => URL.revokeObjectURL(url), 1000);
          else if (url) URL.revokeObjectURL(url);
        }

        if (action === "retry") {
          assertReviewTeam();
          const latest = await readSelected();
          if (!matchesCurrentSeason(latest)) {
            throw new Error("The recorded season no longer matches this workspace. The file was not queued again.");
          }
          await window.mediaUploadOutbox.retryNow({ includeBlocked: true, ids: [current.id] });
          const flush = current.kind === "diagram"
            ? window.playImages?.flushQueuedDiagramUploads
            : window.playClips?.flushQueuedClipUploads;
          if (typeof flush === "function") await flush.call(current.kind === "diagram" ? window.playImages : window.playClips);
          await window.mediaUploadOutbox.refreshHealth();
          const after = await window.mediaUploadOutbox.get(current.id);
          handled += 1;
          if (after && ["queued", "blocked"].includes(after.state)) {
            await showModal(
              after.state === "blocked"
                ? `That upload was not accepted: ${after.lastError || "the server asked for a decision."}\n\nYour file is still safe on this device. You can download it or remove it.`
                : "The upload is queued and will finish when the connection allows. Your file is safe on this device.",
              { title: "Upload not finished", icon: "⚠️", returnFocus },
            );
          } else {
            showToast(`${kindLabel(current)} uploaded and saved for players.`, { type: "success", duration: 5000 });
          }
          continue;
        }
        if (action === "remove") {
          assertReviewTeam();
          const confirmed = await showConfirm(
            `Remove this ${kindLabel(current).toLowerCase()} from this device?\n\nIt will not be uploaded and cannot be recovered unless you downloaded a copy. The play keeps working without it.`,
            { title: "Remove held file", icon: "🗑️", confirmText: "Remove for good", cancelText: "Keep it", danger: true, returnFocus },
          );
          if (!confirmed) continue;
          assertReviewTeam();
          await readSelected();
          const discard = current.kind === "diagram"
            ? window.playImages?.discardQueuedDiagramUpload
            : window.playClips?.discardQueuedClipUpload;
          if (typeof discard !== "function") throw new Error("This browser needs an update before held files can be removed. Nothing was changed.");
          const removed = await discard.call(current.kind === "diagram" ? window.playImages : window.playClips, current.id, current.generation);
          if (!removed) throw new Error("The file changed while removing it. Nothing was removed; review it again.");
          handled += 1;
          showToast("Removed from this device.", { type: "success", duration: 4000 });
          continue;
        }
        return;
      }
    } catch (err) {
      console.warn("Held media review failed:", err);
      await showModal(err?.message || "Held media could not be reviewed. Nothing was changed.", {
        title: "Review Held Media", icon: "⚠️", returnFocus,
      });
    }
  }

  // Keep a device-only checksum, never a second copy of the team's data.
  // A lost season marker alone is NOT proof that a pull was interrupted.
  async function capturePullBaseline() {
    const workspace = buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
    delete workspace.exportDate;
    const bytes = new TextEncoder().encode(JSON.stringify(workspace));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return { workspace, checksum: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") };
  }

  function pullHistoryWith(settings, event) {
    return [{ at: new Date().toISOString(), event }, ...settings.pullHistory].slice(0, 6);
  }

  async function verifyInterruptedPull(settings, remote, context) {
    const marker = settings.interruptedPull;
    if (!marker || settings.workspaceSeasonOrigin || !context || !userCanPushCloudBackup(context.user) ||
        settings.workspaceTeamId !== context.teamId || marker.actor !== context.subject ||
        marker.role !== context.role || !marker.base || marker.base !== settings.lastWorkspaceRevision ||
        !marker.target || marker.target !== remote.revision || !window.workspaceScope?.matches(marker.origin) ||
        !workspaceSeasonOriginsMatch(marker.origin, remote.seasonOrigin) || hasLocalTeamEditInProgress()) return null;
    const baseline = await capturePullBaseline();
    assertWorkspaceAuthContext(context);
    if (baseline.checksum !== marker.checksum) return null;
    return { marker, workspace: baseline.workspace };
  }

  async function applyCloudBackupImmediately(remote, opts = {}) {
    if (_cloudNeedsSeasonScope(remote) ||
        (window.workspaceScope?.origin && remote?.seasonOrigin &&
          !window.workspaceScope.matches(remote.seasonOrigin))) {
      showToast("A different season is current. This tab's work is preserved; open the new season separately.", {
        type: "warning", persistent: true, actionLabel: "Open current season", action: "openCurrentSeasonWorkspace",
      });
      return false;
    }
    let restoreAttempted = false;
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
        const authContext = opts.authContext || getWorkspaceAuthContext();
        const assertRestoreContext = () => {
          assertReady();
          window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
          if (authContext) assertWorkspaceAuthContext(authContext);
          if (typeof opts.assertRestoreContext === "function") opts.assertRestoreContext();
        };
        assertRestoreContext();
        const shouldConfirm = opts.confirm !== false;
        const shouldReload = opts.reload !== false;
        const shouldNotify = opts.notify !== false;
        const requestedTargetTab = String(opts.targetTab || "").trim();
        const targetTab =
          opts.auto || opts.navigate === false
            ? ""
            : requestedTargetTab &&
              (typeof canAccessTab !== "function" || canAccessTab(requestedTargetTab))
              ? requestedTargetTab
              : (typeof canAccessTab !== "function" || canAccessTab("dashboard"))
                ? "dashboard"
                : "";
        // Recovery tooling may read an older retained object. Reapply the same
        // strict team boundary here (including unattended empty-device recovery)
        // rather than trusting a historic browser-shaped backup at restore time.
        const backup = buildCanonicalTeamWorkspace(remote?.backup || {});
        const summary = getCloudBackupSummary(backup);
        if (!summary.valid) throw new Error(summary.errors.join(" "));
        let restoreOnlyKeys;
        if (opts.restoreOnlyKeys !== undefined) {
          const storageKeys = new Set(Object.values(STORAGE_KEYS));
          if (!opts.localRollback || !opts.expectedLocalWorkspace ||
              typeof opts.assertRestoreContext !== "function" ||
              !Array.isArray(opts.restoreOnlyKeys) || !opts.restoreOnlyKeys.length ||
              opts.restoreOnlyKeys.some((key) => !storageKeys.has(key) || !CANONICAL_TEAM_WORKSPACE_KEYS.has(key))) {
            throw new Error("The recovery field selection is invalid. No restore was attempted.");
          }
          restoreOnlyKeys = [...new Set(opts.restoreOnlyKeys)];
        }
        if (shouldConfirm) {
          const pullRisks = getTeamWorkspacePullRisks(remote);
          const riskLines = pullRisks.risks
            .slice(0, 6)
            .map((risk) => `- ${risk.label}: ${risk.detail}`)
            .join("\n");
          const overflowLine = pullRisks.risks.length > 6
            ? `\n- ${pullRisks.risks.length - 6} more local item${pullRisks.risks.length - 6 === 1 ? "" : "s"}`
            : "";
          const riskText = pullRisks.hasRisk
            ? `\n\nLocal work to review before updating:\n${riskLines}${overflowLine}\n\nUpdating anyway will replace this device's local workspace. Publish this device first if those changes should be kept.`
            : "";
          const ok = await showConfirm(
            `Recover this device from the team workspace dated ${formatCloudDate(summary.exportDate)}?\n\nThis refreshes local practice data with the latest published workspace.\n\nItems: ${summary.itemCount}${summary.imageCount ? `\nDiagrams in backup: ${summary.imageCount}` : ""}${riskText}\n\nContinue?`,
            {
              title: pullRisks.hasRisk ? "Review Local Work Before Update" : "Update Team Workspace",
              icon: pullRisks.hasRisk ? "⚠️" : "☁️",
              confirmText: pullRisks.hasRisk ? "Update Anyway" : "Update Device",
              danger: pullRisks.hasRisk,
            },
          );
          if (!ok) return false;
        }

        assertRestoreContext();

        if (typeof window.workspaceSync?.withTeamWorkspaceWriteLock !== "function") {
          throw new Error("Team update coordination is unavailable. Recovery is paused; keep this device's data.");
        }
        return window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
          assertRestoreContext();
          // A background refresh checked for local edits before its download.
          // Check again under the lock: an edit made while the team copy was
          // downloading must be published, never replaced.
          if (opts.skipIfLocalEdits === true) {
            if (hasLocalTeamEditInProgress()) return false;
            if (authContext && userCanPushCloudBackup(authContext.user)) {
              // Another tab can leave a durable edit after our startup read.
              await waitForPendingWorkspaceSyncLedger(authContext.teamId);
              assertRestoreContext();
              if (hasLocalTeamEditInProgress()) return false;
            }
          }
          // A restore can be interrupted after replacing only part of the local
          // workspace. Clear its old origin first so partial or rollback data can
          // never inherit the season of the workspace it replaced.
          const settingsBeforeRestore = getCloudSyncSettings({ throwOnError: true });
          let interruptedPull = null;
          if (opts.retryPull) {
            // Recheck ownership under the writer lock. The guarded storage
            // transaction compares every value again immediately before writing.
            if (JSON.stringify(settingsBeforeRestore.interruptedPull) !== JSON.stringify(opts.retryPull.marker) ||
                settingsBeforeRestore.workspaceTeamId !== authContext.teamId ||
                settingsBeforeRestore.lastWorkspaceRevision !== opts.retryPull.marker.base ||
                settingsBeforeRestore.workspaceSeasonOrigin) return false;
            interruptedPull = opts.retryPull.marker;
          } else if (opts.auto && opts.skipIfLocalEdits && authContext && userCanPushCloudBackup(authContext.user) &&
              settingsBeforeRestore.workspaceTeamId === authContext.teamId &&
              settingsBeforeRestore.lastWorkspaceRevision && remote.revision &&
              window.workspaceScope?.matches(remote.seasonOrigin) &&
              workspaceSeasonOriginsMatch(settingsBeforeRestore.workspaceSeasonOrigin, remote.seasonOrigin)) {
            const { checksum } = await capturePullBaseline();
            assertRestoreContext();
            interruptedPull = { origin: remote.seasonOrigin, actor: authContext.subject, role: authContext.role,
              base: settingsBeforeRestore.lastWorkspaceRevision, target: remote.revision, checksum };
          }
          if (interruptedPull) {
            const pending = await waitForPendingWorkspaceSyncLedger(authContext.teamId);
            assertRestoreContext();
            if (pending || hasLocalTeamEditInProgress() ||
                JSON.stringify(getCloudSyncSettings({ throwOnError: true })) !== JSON.stringify(settingsBeforeRestore)) return false;
          }
          restoreAttempted = true;
          saveCloudSyncSettingsObject({ workspaceSeasonOrigin: null, interruptedPull,
            pullHistory: pullHistoryWith(settingsBeforeRestore, opts.retryPull ? "Retry started" :
              opts.localRollback ? "Undo started" : opts.auto ? "Update started" : "Recovery started") });
          const cleared = getCloudSyncSettings({ throwOnError: true });
          if (cleared.workspaceSeasonOrigin || JSON.stringify(cleared.interruptedPull) !== JSON.stringify(interruptedPull)) {
            throw new Error("This device could not protect its workspace season. No restore was attempted.");
          }
          cloudAutoPushSuppress = true;
          let workspaceRestored = false;
          try {
            const canonicalKeys = Array.from(CANONICAL_TEAM_WORKSPACE_KEYS);
            if (!(await storageManager.restoreAllData(backup, {
              confirmOverwrite: false,
              // A normal recovery source is a complete, server-allowlisted team
              // workspace. Replace only those team fields; drafts, auth, uploads,
              // browser caches, and player-private data stay local.
              replaceMissingKeys: opts.replaceMissingKeys === false ? undefined : (restoreOnlyKeys || canonicalKeys),
              restoreOnlyKeys,
              expectedLocalWorkspace: opts.retryPull?.workspace || opts.expectedLocalWorkspace,
              protectPendingWorkspaceAnnouncement: opts.skipIfLocalEdits === true,
              assertRestoreContext,
            }))) {
              return false;
            }
            workspaceRestored = true;
            assertRestoreContext();

            let restoredImages = 0;
            let preservedImages = 0;
            let imageWarning = "";
            if (Object.prototype.hasOwnProperty.call(backup, "playImages")) {
              if (window.playImages && typeof window.playImages.importAll === "function") {
                try {
                  restoredImages = await window.playImages.importAll(backup.playImages || {}, {
                    preserveExisting: true,
                    assertContext: assertRestoreContext,
                    onPreserved: (count) => { preservedImages = count; },
                    onProgress: getProgressReporter("Restoring play images"),
                  });
                  assertRestoreContext();
                  if (preservedImages) imageWarning += `\nExisting images kept without comparison: ${preservedImages}.`;
                } catch (err) {
                  if (["BC_WORKSPACE_AUTH_CONTEXT_CHANGED", "BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code)) throw err;
                  console.warn("Cloud image import failed:", err);
                  imageWarning = "\nPlay images could not be restored.";
                }
              } else {
                imageWarning = "\nPlay image storage is not available in this browser.";
              }
            }

            assertRestoreContext();
            if (!opts.localRollback) {
              saveCloudSyncSettingsObject({
                interruptedPull: null,
                pullHistory: pullHistoryWith(cleared, opts.retryPull ? "Retry completed" : opts.auto ? "Update completed" : "Recovery completed"),
                lastPullAt: new Date().toISOString(),
                lastRemoteExportDate: summary.exportDate,
                lastRemoteUpdatedAt: remote.updatedAt,
                lastRemoteSize: remote.size,
                workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(),
                workspaceSeasonOrigin: remote.seasonOrigin || null,
                workspaceSeasonName: remote.seasonName || "",
              });
              saveTeamWorkspacePullSummary({ ...remote, backup, summary }, { restoredImages, imageWarning });
            }
            assertRestoreContext();
            await reloadAppFromStorage(targetTab ? { targetTab } : {});
            assertRestoreContext();
            if (!opts.localRollback && opts.replaceMissingKeys !== false && remote.revision) {
              // A view-only coach has the published workspace for study. The
              // next editor still needs to reconcile the editable announcement.
              const user = authContext?.user;
              const needsEditableRefresh = user?.managedCoach === true && !userCanPushCloudBackup(user);
              saveCloudSyncSettingsObject({
                lastWorkspaceRevision: remote.revision,
                workspaceNeedsLocalRefresh: needsEditableRefresh,
                workspaceUnappliedKeys: needsEditableRefresh ? [] : null,
              });
            }
            if (targetTab && typeof setWorkspaceSurface === "function") {
              setWorkspaceSurface("app", { initModules: false });
            }

            if (shouldReload) {
              if (opts.auto) {
                sessionStorage.setItem(
                  CLOUD_SYNC_AUTO_PULL_APPLIED_KEY,
                  summary.exportDate || remote.updatedAt || new Date().toISOString(),
                );
                return true;
              }
              if (shouldNotify) {
                closeCloudSyncModal();
                if (typeof showToast === "function" && imageWarning) {
                  showToast(`Team workspace updated.${imageWarning}`, { type: "warning", duration: 5000 });
                }
              }
              return true;
            }

            if (shouldNotify) {
              showToast(
                `Team workspace updated.${restoredImages ? ` Diagrams restored: ${restoredImages}.` : ""}${imageWarning}`,
                { type: "success", duration: 4000 },
              );
            }
            return true;
          } catch (error) {
            if (!workspaceRestored && opts.skipIfLocalEdits === true &&
                error?.code === "BC_WORKSPACE_ANNOUNCEMENT_PENDING") {
              // The storage transaction rejected before any workspace field changed.
              assertRestoreContext();
              if (settingsBeforeRestore.workspaceSeasonOrigin) {
                saveCloudSyncSettingsObject({
                  workspaceSeasonOrigin: settingsBeforeRestore.workspaceSeasonOrigin,
                  workspaceSeasonName: settingsBeforeRestore.workspaceSeasonName,
                });
              }
              if (authContext) {
                await waitForPendingWorkspaceSyncLedger(authContext.teamId);
                assertRestoreContext();
              }
              return false;
            }
            if (!workspaceRestored && interruptedPull && isWorkspaceAuthContextCurrent(authContext) &&
                !["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(error?.code)) {
              assertRestoreContext();
              const current = getCloudSyncSettings({ throwOnError: true });
              if (JSON.stringify(current.interruptedPull) === JSON.stringify(interruptedPull)) {
                saveCloudSyncSettingsObject({ pullHistory: pullHistoryWith(current, "Update stopped during save") });
                if (typeof showToast === "function") showToast(
                  "Team update stopped during a save. Review this device before replacing its data.",
                  { type: "warning", persistent: true, actionLabel: userCanOpenRecoveryTools() ? "Review options" : "",
                    action: userCanOpenRecoveryTools() ? "openCloudSyncModal" : "" },
                );
              }
            }
            if (!workspaceRestored) throw error;
            console.error("Team workspace was restored but follow-up processing failed:", error);
            const failure = new Error(`The workspace was restored on this device, but follow-up processing failed: ${error.message}`);
            failure.code = error?.code;
            failure.status = error?.status;
            failure.cause = error;
            throw failure;
          } finally {
            cloudAutoPushSuppress = false;
          }
        });
      });
    } catch (error) {
      if (["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(error?.code) && restoreAttempted) {
        const uncertain = new Error("Recovery may have changed part of this device while workspace coordination was interrupted. Keep this device and review it before trying again.");
        uncertain.code = error.code;
        uncertain.cause = error;
        throw uncertain;
      }
      throw error;
    }
  }

  async function restoreCloudBackup(remote, opts = {}) {
    // Manual recovery is intentionally staged once the recovery UI has
    // loaded. Startup pulls still run without a modal because they only occur
    // on an empty device and must finish before the app can continue.
    if (!opts.auto && opts.staged !== false && window.stagedRestore?.open) {
      return window.stagedRestore.open(remote, opts);
    }
    return applyCloudBackupImmediately(remote, opts);
  }

  async function pullCloudBackup(trigger) {
    try {
      setCloudSyncBusy(true);
      updateCloudSyncModalStatus("Fetching team workspace...", "info");
      const currentUser =
        typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      if (currentUser?.role === "player") {
        const result = typeof refreshPlayerTeamApp === "function"
          ? await refreshPlayerTeamApp({ quiet: false, force: true })
          : await refreshPlayerCloudBackup({ navigate: true });
        closeCloudSyncModal();
        if (!result?.ok || result?.status === "needs-retry") {
          showToast("Try Again", {
            type: "warning",
            duration: 4000,
          });
        }
        return result;
      }
      const remote = await fetchRecoveryWorkspace();
      updateCloudSyncModalStatus("Cloud workspace is available for recovery.", "info");
      await restoreCloudBackup(remote, {
        returnFocus: trigger,
        navigate: trigger?.closest("#cloudSyncOverlay") ? false : undefined,
      });
    } catch (err) {
      updateCloudSyncModalStatus(err.message, "error");
      showToast(err.message, { type: "error", duration: 6000 });
    } finally {
      setCloudSyncBusy(false);
      const activeLayer = typeof getActiveLayerState === "function" ? getActiveLayerState() : null;
      if (trigger?.isConnected && activeLayer?.element.contains(trigger)) {
        trigger.focus({ preventScroll: true });
      }
    }
  }

  async function refreshPlayerRelease(opts = {}) {
    try {
      const authContext = getWorkspaceAuthContext();
      assertPlayerReleaseAuthContext(authContext);
      const fetched = await fetchPlayerRelease({
        force: opts.skipIfCurrent === false || opts.force === true,
        authContext,
      });
      assertPlayerReleaseAuthContext(authContext, fetched.release);
      if (fetched.notModified) {
        const state = storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {});
        const playbook = await storageManager.getPlaybook();
        assertPlayerReleaseAuthContext(authContext);
        const summary = playerReleaseSummary({
          release: {
            teamId: state.teamId || fetched.meta.teamId,
            revision: state.revision || fetched.meta.revision,
            updatedAt: state.updatedAt || fetched.meta.updatedAt,
            diagramCount: Number(state.diagramCount || 0),
          },
          scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
          playbook,
          media: { diagramMediaIds: [] },
        });
        return { ok: true, status: "current", ...summary, message: "Ready" };
      }

      const summary = playerReleaseSummary(fetched.release);
      const presentationOpen = document.getElementById("playPresentationOverlay")?.classList.contains("is-open");
      if (presentationOpen) {
        pendingPlayerReleaseApply = {
          release: fetched.release,
          etag: fetched.etag,
          opts: { ...opts },
          authContext,
        };
        tracePlayerRelease("deferred", { revision: summary.revision, reason: "swipe-view-open" });
        document.dispatchEvent(new CustomEvent("player-release-deferred", {
          detail: { revision: summary.revision, updatedAt: summary.updatedAt },
        }));
        return {
          ok: true,
          status: "deferred",
          ...summary,
          message: "New practice will load after Swipe View closes.",
        };
      }

      await applyPlayerRelease(fetched.release, opts, authContext);
      assertPlayerReleaseAuthContext(authContext, fetched.release);
      savePlayerReleaseSessionMeta({
        etag: fetched.etag,
        revision: summary.revision,
        updatedAt: summary.updatedAt,
        teamId: summary.teamId,
      });
      return { ok: true, status: "refreshed", ...summary, message: "Ready" };
    } catch (err) {
      tracePlayerRelease("error", { status: Number(err?.status || 0), message: err?.message || String(err) });
      if (err?.status === 404) {
        // A team with no published release is an ordinary pre-practice state,
        // not a sync failure. Keeping it distinct prevents Player Home from
        // showing a misleading retry warning or routing the player into an
        // empty practice workspace.
        return { ok: true, status: "waiting", message: "No practice published yet" };
      }
      throw err;
    }
  }

  // Compatibility name for the existing player bootstrap. It now performs a
  // player-release refresh and never calls /sync/backup or restoreAllData().
  async function refreshPlayerCloudBackup(opts = {}) {
    return refreshPlayerRelease(opts);
  }

  function _cloudRenderSeasonHeader(settings) {
    const el = document.getElementById("teamSeasonSubtitle");
    if (!el) return;
    const user = window.getCurrentAuthUser?.();
    const scope = window.workspaceScope?.origin;
    let name = "";
    if (user?.role === "player") {
      const state = storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
      if (state?.teamId && state.teamId === user.teamId) {
        name = state.seasonName;
      }
    } else if (user && (!scope || scope.teamId === user.teamId)) {
      const local = settings || getCloudSyncSettings();
      if (!local.workspaceTeamId || local.workspaceTeamId === user.teamId) {
        const origin = local.workspaceSeasonOrigin;
        if (!scope && !origin?.seasonId) name = null;
        else if (origin?.teamId === user.teamId && (!scope || window.workspaceScope.matches(origin))) {
          name = local.workspaceSeasonName;
        }
      }
    }
    // Null identifies the original workspace. Missing metadata is not a year.
    name = name === null ? "2026" : typeof name === "string" ? name.trim() : "";
    const year = name.match(/\b(?:19|20)\d{2}(?:\s*[-–/]\s*(?:\d{4}|\d{2}))?\b/);
    el.textContent = year ? `${year[0]} Season` : name;
    el.title = name;
    el.hidden = !name;
  }

  function renderCloudSyncStatus() {
    const settings = getCloudSyncSettings();
    const statusEl = document.getElementById("cloudSyncStatus");
    if (!statusEl) return;
    if (cloudAutoPushSaving) {
      statusEl.textContent = "Publishing team update...";
      statusEl.className = "cloud-sync-status cloud-sync-status-ready";
      if (typeof window.setWorkspaceSyncStatus === "function") {
        window.setWorkspaceSyncStatus("cloud", "syncing", { label: "Publishing team update..." });
      }
      return;
    }
    const currentContext = getWorkspaceAuthContext();
    const journalUnavailable = Boolean(
      currentContext && getPendingWorkspaceSyncLedgerError(currentContext.teamId),
    );
    const unjournaled = Boolean(
      currentContext && pendingWorkspaceSyncUnjournaledErrors.has(currentContext.teamId),
    );
    if (cloudAutoPushLastError || journalUnavailable) {
      const retrying = !cloudAutoPushSeasonConflict && !journalUnavailable && cloudAutoPushPending && cloudAutoPushRetryCount <= CLOUD_AUTO_PUSH_MAX_RETRIES;
      const waitingForService = !cloudAutoPushSeasonConflict && cloudAutoPushPending && Date.now() < cloudAutoPushServerUnavailableUntil;
      statusEl.textContent = unjournaled
        ? "Automatic team sync needs attention — keep this tab open and review local work."
        : journalUnavailable
        ? "Automatic team sync needs attention — this browser could not protect its local sync receipt."
        : cloudAutoPushSeasonConflict
        ? workspacePausedLabel()
        : retrying
        ? "Team sync retrying automatically..."
        : waitingForService
          ? "Team service reconnecting — changes are saved on this device."
          : `Publish needs attention — saved on this device: ${cloudAutoPushLastError}`;
      statusEl.className = "cloud-sync-status cloud-sync-status-warn";
      if (typeof window.setWorkspaceSyncStatus === "function") {
        window.setWorkspaceSyncStatus(
          "cloud",
          retrying || waitingForService ? "queued" : "error",
          { ...(cloudAutoPushSeasonConflict || unjournaled ? REVIEW_LOCAL_WORK_ACTION : {}), label: unjournaled ? "Local work needs review — keep this tab open" : journalUnavailable ? "Automatic team sync needs attention" : cloudAutoPushSeasonConflict ? workspacePausedLabel() : retrying ? "Team sync retrying automatically" : waitingForService ? "Team service reconnecting — saved on this device" : "Publish needs attention — saved on this device" },
        );
      }
      return;
    }
    if (cloudAutoPushPending) {
      statusEl.textContent = "Team update queued — saved here, publishing shortly.";
      statusEl.className = "cloud-sync-status cloud-sync-status-warn";
      if (typeof window.setWorkspaceSyncStatus === "function") {
        window.setWorkspaceSyncStatus("cloud", "queued", { label: "Team update queued — saved here, publishing shortly" });
      }
      return;
    }
    const lastText = settings.lastPushAt
      ? `last publish ${formatCloudDate(settings.lastPushAt)}`
      : settings.lastPullAt
        ? `this device updated ${formatCloudDate(settings.lastPullAt)}`
        : settings.lastRemoteExportDate
          ? `published workspace ${formatCloudDate(settings.lastRemoteExportDate)}`
          : "not published yet";
    statusEl.textContent = `Publish status ready - ${lastText}`;
    statusEl.className = "cloud-sync-status cloud-sync-status-ready";
    if (typeof window.setWorkspaceSyncStatus === "function") {
      window.setWorkspaceSyncStatus("cloud", "synced", { label: "Ready for players" });
    }
  }

  function shouldAutoPushCloudKey(key) {
    return CLOUD_AUTO_PUSH_KEYS.has(key);
  }

  function scheduleCloudAutoPushTimer(delay, context = cloudAutoPushContext) {
    if (cloudAutoPushTimer) clearTimeout(cloudAutoPushTimer);
    const timerContext = context;
    cloudAutoPushTimer = setTimeout(() => {
      cloudAutoPushTimer = null;
      // A timer belongs to the auth context that created it. Do not let an
      // old private-tab timer become Team B's first write after Team A logs
      // out, even if the browser delayed the callback until after login.
      if (!isCloudAutoPushContextActive(timerContext)) return;
      flushCloudAutoPush();
    }, Math.max(500, delay));
  }

  function getCloudServerRetryDelay(err, retryCount) {
    const hintedSeconds = Math.max(0, Number(err?.data?.retryAfterSeconds || 0) || 0);
    const hintedDelay = hintedSeconds ? hintedSeconds * 1000 : CLOUD_AUTO_PUSH_SERVER_RETRY_MS;
    const exponent = Math.max(0, Math.min(CLOUD_AUTO_PUSH_MAX_RETRIES - 1, Number(retryCount || 1) - 1));
    return Math.min(60 * 1000, hintedDelay * (2 ** exponent));
  }

  function queueCloudAutoPush(key, reason = "change", markerId = "") {
    if (cloudAutoPushSuppress) return false;
    if (
      window.appStartup &&
      typeof window.appStartup.shouldSuppressCloudAutoPush === "function" &&
      window.appStartup.shouldSuppressCloudAutoPush(key, reason)
    ) {
      return false;
    }
    if (!shouldAutoPushCloudKey(key)) return false;
    const context = getWorkspaceAuthContext();
    if (!context || !activateCloudAutoPushContext(context) || !canAutoPushCloudBackup()) return false;

    return scheduleQueuedCloudAutoPush(key, context, persistPendingWorkspaceSyncIntent(key, context.user, markerId));
  }

  function scheduleQueuedCloudAutoPush(key, context, pendingIntent) {
    cloudAutoPushDirtyKeys.add(key);
    cloudAutoPushPending = true;
    if (cloudAutoPushSeasonConflict) {
      if (!cloudAutoPushTimer) scheduleCloudAutoPushTimer(WORKSPACE_HOLD_RECHECK_MS, context);
      renderCloudSyncStatus();
      return true;
    }
    const serviceWaitMs = cloudAutoPushServerUnavailableUntil - Date.now();
    if (serviceWaitMs <= 0 && !getPendingWorkspaceSyncLedgerError(context.teamId)) cloudAutoPushLastError = "";
    _cloudQueueJob("cloud", "auto-push", {
      queuedLabel: "Team update queued — saved here, publishing shortly",
      runningLabel: "Publishing team update...",
      doneLabel: "Team update published",
      errorLabel: "Publish needs attention — saved on this device",
    });
    if (!cloudAutoPushFirstQueuedAt) {
      cloudAutoPushFirstQueuedAt = pendingIntent
        ? getPendingWorkspaceSyncQueuedAt(pendingIntent)
        : Date.now();
    }

    if (cloudAutoPushSaving) {
      renderCloudSyncStatus();
      return true;
    }

    if (serviceWaitMs > 0) {
      scheduleCloudAutoPushTimer(serviceWaitMs, context);
      renderCloudSyncStatus();
      return true;
    }

    const age = Date.now() - cloudAutoPushFirstQueuedAt;
    const delay = age >= CLOUD_AUTO_PUSH_MAX_HOLD_MS ? 1000 : CLOUD_AUTO_PUSH_DELAY_MS;
    scheduleCloudAutoPushTimer(delay, context);
    renderCloudSyncStatus();

    return true;
  }

  function readAnnouncementWriteSettings(context) {
    assertWorkspaceAuthContext(context);
    if (cloudAutoPushSuppress || window.appStartup?.shouldSuppressCloudAutoPush(STORAGE_KEYS.MOTD, "set")) {
      throw new Error("Team announcement saving is paused while this workspace is loading or recovering.");
    }
    window.workspaceScope?.assertWritable();
    const settings = getCloudSyncSettings({ throwOnError: true });
    const scope = window.workspaceScope?.origin;
    if ((settings.workspaceTeamId && settings.workspaceTeamId !== context.teamId) ||
        (settings.workspaceSeasonOrigin && settings.workspaceSeasonOrigin.teamId !== context.teamId) ||
        (scope && (scope.teamId !== context.teamId || !workspaceSeasonOriginsMatch(scope, settings.workspaceSeasonOrigin)))) {
      throw new Error("The current team or season does not match this device's saved workspace.");
    }
    return settings;
  }

  // Announcement content and the matching publish generation commit together.
  async function saveWorkspaceAnnouncement(value) {
    if (typeof value !== "string") throw new TypeError("An announcement must be text.");
    const context = getWorkspaceAuthContext();
    if (!context || context.user.managedCoach === true || !canAutoPushCloudBackup()) {
      throw new Error("A signed-in team workspace editor is required to save this announcement.");
    }
    window.workspaceTabCoordinator.assertWorkspaceMutationReady();
    const { teamId } = context;
    const { workspaceSeasonOrigin: originalOrigin } = readAnnouncementWriteSettings(context);
    if (!activateCloudAutoPushContext(context)) throw workspaceAuthContextChangedError(context);
    const buildEdit = preparePendingWorkspaceSyncEdit(context, STORAGE_KEYS.MOTD);
    let committed = false;
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
        const assertCurrent = () => {
          assertReady();
          const settings = readAnnouncementWriteSettings(context);
          if ((originalOrigin || settings.workspaceSeasonOrigin) &&
              !workspaceSeasonOriginsMatch(originalOrigin, settings.workspaceSeasonOrigin)) {
            throw new Error("The workspace season changed while saving the announcement.");
          }
          return settings;
        };
        const result = await queuePendingWorkspaceSyncLedgerMutation(teamId, (current, { changed }) => {
          const settings = assertCurrent();
          return changed ? buildEdit(current, settings) : current;
        }, { announcement: value, assertReady: assertCurrent });
        committed = result.changed;
        const settings = assertCurrent();
        if (committed) {
          if (!settings.workspaceTeamId) saveCloudSyncSettingsObject({ workspaceTeamId: teamId });
          scheduleQueuedCloudAutoPush(STORAGE_KEYS.MOTD, context, result.intent);
        }
        return { changed: committed };
      });
    } catch (error) {
      if (committed) error.committed = true;
      throw error;
    }
  }

  // Used after a player-visible handoff (diagram, clip, quiz, or published
  // script). This remains one debounced workspace commit for a burst of work;
  // it simply bypasses the short routine-edit delay once the data has
  // settled. Offline and server failures stay in the existing durable retry
  // path, so the dock stays informational unless the system cannot recover.
  function requestImmediateTeamPublish(reason = "substantial-update", opts = {}) {
    if (!canAutoPushCloudBackup()) return false;
    const queued = queueCloudAutoPush(
      STORAGE_KEYS.PLAYER_PUBLISH_STATUS,
      `substantial:${String(reason || "update")}`,
    );
    if (!queued) return false;
    if (cloudAutoPushSeasonConflict) return false;
    const context = cloudAutoPushContext;
    if (!context || !isCloudAutoPushContextActive(context)) return false;
    if (cloudAutoPushCriticalTimer) clearTimeout(cloudAutoPushCriticalTimer);
    if (opts.awaitCompletion === true) {
      cloudAutoPushCriticalTimer = null;
      const joiningInFlight = Boolean(
        cloudAutoPushFlushPromise && cloudAutoPushFlushContext?.key === context.key,
      );
      if (joiningInFlight) {
        return (async () => {
          if (!await flushCloudAutoPush() || !isCloudAutoPushContextActive(context)) return false;
          try {
            await waitForPendingWorkspaceSyncLedger(context.teamId);
          } catch (error) {
            console.warn("Could not verify the pending team-sync journal after publishing:", error);
            return false;
          }
          if (!isCloudAutoPushContextActive(context)) return false;
          if (cloudAutoPushPending || getResumablePendingWorkspaceSyncIntent(context.user, context)) {
            return flushCloudAutoPush();
          }
          return true;
        })();
      }
      return flushCloudAutoPush();
    }
    cloudAutoPushCriticalTimer = setTimeout(() => {
      cloudAutoPushCriticalTimer = null;
      if (!isCloudAutoPushContextActive(context)) return;
      flushCloudAutoPush();
    }, CLOUD_AUTO_PUSH_CRITICAL_DELAY_MS);
    return true;
  }

  // Concurrent callers share the current canonical commit; a player handoff
  // that arrived later must also wait for any remaining journal generation.
  function flushCloudAutoPush() {
    const context = getWorkspaceAuthContext();
    if (!context || !activateCloudAutoPushContext(context)) {
      if (!context) resetCloudAutoPushVolatileState();
      renderCloudSyncStatus();
      return Promise.resolve(false);
    }
    if (cloudAutoPushSeasonConflict) {
      // Re-check (at most once a minute) whether the hold is provably safe to
      // release; a still-held workspace keeps waiting without any new noise.
      if (Date.now() - cloudAutoPushHoldCheckedAt < WORKSPACE_HOLD_RECHECK_MS) {
        if (!cloudAutoPushTimer) scheduleCloudAutoPushTimer(WORKSPACE_HOLD_RECHECK_MS, context);
        renderCloudSyncStatus();
        return Promise.resolve(false);
      }
    }
    if (
      cloudAutoPushFlushPromise &&
      cloudAutoPushFlushContext?.key === context.key
    ) return cloudAutoPushFlushPromise;
    const run = window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
      flushCloudAutoPushInternal(context, assertReady)).catch((error) => {
      if (error?.code === "BC_TAB_LOCK_BUSY") {
        if (isCloudAutoPushContextActive(context)) cloudAutoPushDeferredContext = context;
        return false;
      }
      if (error?.code === "BC_TAB_LOCK_LOST") {
        if (isCloudAutoPushContextActive(context)) {
          cloudAutoPushPending = true;
          cloudAutoPushLastError = "Team update may have reached the server. Keep this device and review its sync status before retrying.";
          _cloudFailJob("cloud:auto-push", error, { label: "Team update needs review — saved on this device", retry: null });
          renderCloudSyncStatus();
          showToast(cloudAutoPushLastError, { type: "warning", persistent: true });
        }
        return false;
      }
      throw error;
    });
    cloudAutoPushFlushPromise = run;
    cloudAutoPushFlushContext = context;
    const clearInFlight = () => {
      if (cloudAutoPushFlushPromise === run) {
        cloudAutoPushFlushPromise = null;
        cloudAutoPushFlushContext = null;
      }
    };
    run.then(clearInFlight, clearInFlight);
    return run;
  }

  // Restarts the automatic publish with a fresh retry budget. Used by the
  // dock's Retry button and by connectivity/foreground wake-ups.
  function retryTeamAutoPushNow() {
    const context = getWorkspaceAuthContext();
    if (!context || !activateCloudAutoPushContext(context) || !canAutoPushCloudBackup()) {
      return Promise.resolve(false);
    }
    cloudAutoPushRetryCount = 0;
    cloudAutoPushServerUnavailableUntil = 0;
    cloudAutoPushHoldCheckedAt = 0;
    // Only retry real pending work; a journal another tab already cleared
    // must not leave this tab believing it still has edits to publish.
    return hydratePendingWorkspaceSyncIntent(context.user)
      .then((intent) => (intent ? flushCloudAutoPush() : false));
  }

  // A pending publish should not sit out a long backoff once the network is
  // back or the coach returns to the app.
  function wakeTeamAutoPush(force = false) {
    if (force !== true && cloudAutoPushTimer && cloudAutoPushRetryCount <= CLOUD_AUTO_PUSH_MAX_RETRIES) return;
    if (!cloudAutoPushPending || cloudAutoPushSeasonConflict || cloudAutoPushSaving || cloudAutoPushSuppress) return;
    const context = getWorkspaceAuthContext();
    if (!context || !isCloudAutoPushContextActive(context) || !canAutoPushCloudBackup()) return;
    // A service that just reported itself unavailable keeps its cooldown; a
    // connectivity flap or tab focus must not hammer it.
    const cooldownMs = cloudAutoPushServerUnavailableUntil - Date.now();
    if (cooldownMs > 0) {
      scheduleCloudAutoPushTimer(cooldownMs, context);
      return;
    }
    cloudAutoPushRetryCount = 0;
    scheduleCloudAutoPushTimer(1500, context);
  }

  function _finishAutoClearedWorkspaceHold() {
    cloudAutoPushSeasonConflict = false;
    cloudAutoPushLastError = "";
    cloudAutoPushRetryCount = 0;
    cloudAutoPushPending = false;
    cloudAutoPushDirtyKeys.clear();
    cloudAutoPushFirstQueuedAt = 0;
    _cloudCompleteJob("cloud:auto-push", { label: "Team copy already matches — nothing to publish" });
    if (typeof window.completePlayerPublishJobs === "function") {
      window.completePlayerPublishJobs({ label: "Team copy already matches" });
    }
    renderCloudSyncStatus();
    // Local data matches the team copy for every pending area; a normal pull
    // brings in anything else that changed while this device was held.
    Promise.resolve(refreshTeamWorkspaceOnForeground({ force: true, quiet: true })).catch((error) => {
      console.warn("Refresh after releasing the review hold failed:", error);
    });
  }

  async function flushCloudAutoPushInternal(context, assertReady) {
    if (!isCloudAutoPushContextActive(context) || cloudAutoPushSuppress || !canAutoPushCloudBackup()) {
      renderCloudSyncStatus();
      return false;
    }
    if (hasPendingCallSheetWritesForWorkspace()) {
      scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_RETRY_MS, context);
      return false;
    }
    // Another tab on the same shared device can advance this team's durable
    // generation while this tab is idle. Rehydrate through the transactional
    // ledger on every attempt so a retry/rebase uses the current full key set
    // rather than an old heap copy.
    try {
      await hydratePendingWorkspaceSyncIntent(context.user);
    } catch (ledgerError) {
      if (!isCloudAutoPushContextActive(context)) return false;
      cloudAutoPushPending = true;
      cloudAutoPushLastError = "This browser could not secure the automatic team-sync journal. Your edit is still saved on this device.";
      renderCloudSyncStatus();
      console.warn("Automatic team publish is waiting for its durable journal:", ledgerError);
      return false;
    }
    assertReady();
    if (!isCloudAutoPushContextActive(context)) return false;
    if (!cloudAutoPushPending) {
      renderCloudSyncStatus();
      return false;
    }
    if (cloudAutoPushSaving) return false;

    const serviceWaitMs = cloudAutoPushServerUnavailableUntil - Date.now();
    if (serviceWaitMs > 0) {
      scheduleCloudAutoPushTimer(serviceWaitMs, context);
      renderCloudSyncStatus();
      return false;
    }

    if (cloudAutoPushTimer) {
      clearTimeout(cloudAutoPushTimer);
      cloudAutoPushTimer = null;
    }

    let pendingIntentAtFlush = getResumablePendingWorkspaceSyncIntent(context.user, context);
    // The journal is shared by every tab. If another tab released or cleared
    // the hold, this tab's remembered conflict is stale and must not block it.
    if (cloudAutoPushSeasonConflict &&
        !(pendingIntentAtFlush?.reviewRequired || pendingIntentAtFlush?.seasonOriginConflict)) {
      cloudAutoPushSeasonConflict = false;
      cloudAutoPushLastError = "";
    }
    if (!pendingIntentAtFlush) {
      cloudAutoPushPending = false;
      cloudAutoPushDirtyKeys.clear();
      renderCloudSyncStatus();
      return false;
    }
    if (pendingIntentAtFlush.reviewRequired) {
      const alreadyReported = cloudAutoPushSeasonConflict;
      cloudAutoPushHoldCheckedAt = Date.now();
      const outcome = await autoReleaseWorkspaceHold(context, pendingIntentAtFlush, assertReady);
      assertReady();
      if (!isCloudAutoPushContextActive(context)) return false;
      if (outcome === "cleared") {
        _finishAutoClearedWorkspaceHold();
        return true;
      }
      if (outcome === "released") {
        cloudAutoPushSeasonConflict = false;
        cloudAutoPushLastError = "";
        cloudAutoPushRetryCount = 0;
        pendingIntentAtFlush = getResumablePendingWorkspaceSyncIntent(context.user, context);
        if (!pendingIntentAtFlush) {
          cloudAutoPushPending = false;
          cloudAutoPushDirtyKeys.clear();
          renderCloudSyncStatus();
          return false;
        }
      } else if (alreadyReported) {
        scheduleCloudAutoPushTimer(WORKSPACE_HOLD_RECHECK_MS, context);
        renderCloudSyncStatus();
        return false;
      }
    }
    try {
      assertReady();
      await markPendingWorkspaceSyncAttempt(pendingIntentAtFlush, context.user, assertReady);
    } catch (ledgerError) {
      assertReady();
      if (ledgerError?.code === "BC_TAB_LOCK_LOST") throw ledgerError;
      cloudAutoPushPending = true;
      cloudAutoPushLastError = "This browser could not secure the automatic team-sync journal. Your edit is still saved on this device.";
      renderCloudSyncStatus();
      console.warn("Automatic team publish could not mark its durable journal:", ledgerError);
      return false;
    }
    assertReady();
    if (!isCloudAutoPushContextActive(context)) return false;
    cloudAutoPushSaving = true;
    cloudAutoPushPending = false;
    cloudAutoPushFirstQueuedAt = 0;
    const cloudJobKey = _cloudQueueJob("cloud", "auto-push", {
      queuedLabel: "Team update queued — saved here, publishing shortly",
      runningLabel: "Publishing team update...",
      doneLabel: "Team update published",
      errorLabel: "Publish needs attention — saved on this device",
    });
    _cloudStartJob(cloudJobKey, { label: "Publishing team update..." });
    renderCloudSyncStatus();
    const dirtyKeysAtFlush = new Set(cloudAutoPushDirtyKeys);

    try {
      const result = await publishTeamWorkspace({
        silent: true,
        auto: true,
        throwOnError: true,
        jobId: "auto-push",
        queuedLabel: "Team update queued — saved here, publishing shortly",
        runningLabel: "Publishing team update...",
        authContext: context,
        dirtyKeys: dirtyKeysAtFlush,
        pendingWorkspaceSyncIntent: pendingIntentAtFlush,
      });
      assertReady();
      if (!isCloudAutoPushContextActive(context) || result?.authContextChanged) return false;
      if (!result) throw new Error("Publish did not complete.");
      if (cloudAutoPushSeasonConflict) throw workspaceReviewRequiredError();
      const playerRelease = getPlayerReleaseReceipt(result.release);
      try {
        assertReady();
        await clearPendingWorkspaceSyncIntentIfMatching(pendingIntentAtFlush, context.user, () => {
          assertReady();
          assertWorkspaceAuthContext(context, { committed: true });
        });
      } catch (ledgerError) {
        assertReady();
        if (!isCloudAutoPushContextActive(context)) return false;
        if (ledgerError?.code === "BC_TAB_LOCK_LOST") throw ledgerError;
        // The workspace commit is already durable on the server, but do not
        // discard the local intent if its transactional acknowledgement could
        // not be written. A later retry may republish harmlessly; claiming it
        // vanished would be the unsafe behavior.
        cloudAutoPushLastError = "Team update published, but this device could not finish its local sync receipt.";
        cloudAutoPushPending = true;
        _cloudFailJob(cloudJobKey, ledgerError, {
          label: "Team updated; local sync receipt needs attention",
        });
        scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_RETRY_MS, context);
        renderCloudSyncStatus();
        console.warn("Published workspace could not clear pending team-sync journal:", ledgerError);
        return false;
      }
      assertReady();
      await waitForPendingWorkspaceSyncLedger(context.teamId);
      assertReady();
      if (!isCloudAutoPushContextActive(context)) return false;
      const remainingIntent = getResumablePendingWorkspaceSyncIntent(context.user, context);
      if (remainingIntent?.seasonOriginConflict || remainingIntent?.reviewRequired) {
        throw workspacePendingReviewError(remainingIntent);
      }
      if (cloudAutoPushSeasonConflict) throw workspaceReviewRequiredError();
      const needsFollowUpPublish = Boolean(cloudAutoPushPending || remainingIntent);
      cloudAutoPushLastError = "";
      cloudAutoPushRetryCount = 0;
      cloudAutoPushServerUnavailableUntil = 0;
      if (!needsFollowUpPublish) {
        cloudAutoPushDirtyKeys.clear();
        if (result.needsLocalRefresh) scheduleMergedWorkspaceRefresh();
      } else {
        if (remainingIntent) {
          await hydratePendingWorkspaceSyncIntent(context.user);
          assertReady();
        }
        else cloudAutoPushPending = true;
        cloudAutoPushFirstQueuedAt = remainingIntent
          ? getPendingWorkspaceSyncQueuedAt(remainingIntent)
          : Date.now();
        scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_DELAY_MS, context);
      }
      if (result.publishActivity) recordPublishActivity(result.publishActivity);
      _cloudCompleteJob(cloudJobKey, { label: "Team update published" });
      if (!needsFollowUpPublish) {
        if (typeof window.completePlayerPublishJobs === "function") {
          window.completePlayerPublishJobs({ label: playerRelease.label });
        }
        if (typeof refreshSavedScriptPublishReceipts === "function") refreshSavedScriptPublishReceipts();
      }
      return true;
    } catch (err) {
      assertReady();
      if (err?.code === "BC_TAB_LOCK_LOST" || err?.code === "BC_TAB_LOCK_BUSY") throw err;
      if (!isCloudAutoPushContextActive(context) || err?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") {
        return false;
      }

      const leaseBusy = err?.code === "BC_WORKSPACE_LEASE_BUSY";
      const callSheetUnsaved = err?.code === "BC_CALLSHEET_UNSAVED";
      const serviceUnavailable = Number(err?.status) === 503;
      cloudAutoPushPending = true;
      cloudAutoPushLastError = leaseBusy || callSheetUnsaved ? "" : (err.message || "Unknown error");
      if (!leaseBusy && !callSheetUnsaved) cloudAutoPushRetryCount += 1;
      if (callSheetUnsaved) {
        _cloudQueueJob("cloud", "auto-push", {
          queuedLabel: "Waiting for Call Sheet local save",
          runningLabel: "Publishing team update...",
          errorLabel: "Call Sheet changes are not saved",
        });
        scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_RETRY_MS, context);
      } else if (leaseBusy) {
        cloudAutoPushFirstQueuedAt = Date.now();
        _cloudQueueJob("cloud", "auto-push", {
          queuedLabel: "Another tab is finishing the team update",
          runningLabel: "Publishing team update...",
          doneLabel: "Team update published",
          errorLabel: "Publish needs attention — saved on this device",
        });
        scheduleCloudAutoPushTimer(Math.min(TEAM_FOREGROUND_REFRESH_MIN_MS, Math.max(
          TEAM_WORKSPACE_LEASE_RETRY_MS,
          Number(err?.retryAfterMs || 0) || 0,
        )), context);
      } else if (err?.code === "BC_WORKSPACE_LOCK_UNAVAILABLE") {
        _cloudFailJob(cloudJobKey, err, { label: "Browser cannot coordinate updates — saved on this device", retry: null });
        if (typeof window.failPlayerPublishJobs === "function") {
          window.failPlayerPublishJobs(err, { label: "Browser cannot coordinate updates — saved on this device", retry: null });
        }
        showToast(err.message, { type: "warning", persistent: true });
      } else if (workspaceConflictNeedsReview(err)) {
        cloudAutoPushSeasonConflict = true;
        cloudAutoPushHoldCheckedAt = Date.now();
        scheduleCloudAutoPushTimer(WORKSPACE_HOLD_RECHECK_MS, context);
        _cloudFailJob(cloudJobKey, err, { label: workspacePausedLabel(), retry: null, ...REVIEW_LOCAL_WORK_ACTION });
        if (typeof window.failPlayerPublishJobs === "function") {
          window.failPlayerPublishJobs(err, { label: workspacePausedLabel(), retry: null, ...REVIEW_LOCAL_WORK_ACTION });
        }
        showToast(err.message, {
          type: "warning", persistent: true,
          actionLabel: "Review local work", action: "reviewLocalSeasonWork",
        });
      } else if (serviceUnavailable) {
        // A 503 is a server-side availability signal, not a conflict that a
        // client retry can resolve. Retrying it three times turned one coach
        // edit into a wall of identical console errors. Keep the change
        // safely queued, show the dock state, and make one calm reconnect
        // attempt after the service cooldown instead.
        cloudAutoPushServerUnavailableUntil = Date.now() + Math.max(
          CLOUD_AUTO_PUSH_SERVER_COOLDOWN_MS,
          getCloudServerRetryDelay(err, cloudAutoPushRetryCount),
        );
        cloudAutoPushFirstQueuedAt = Date.now();
        _cloudQueueJob("cloud", "auto-push", {
          queuedLabel: "Team service reconnecting — saved on this device",
          runningLabel: "Publishing team update...",
          doneLabel: "Team update published",
          errorLabel: "Publish needs attention — saved on this device",
        });
        scheduleCloudAutoPushTimer(cloudAutoPushServerUnavailableUntil - Date.now(), context);
        return false;
      } else if (cloudAutoPushRetryCount <= CLOUD_AUTO_PUSH_MAX_RETRIES) {
        cloudAutoPushFirstQueuedAt = Date.now();
        _cloudQueueJob("cloud", "auto-push", {
          queuedLabel: "Team sync retrying automatically",
          runningLabel: "Publishing team update...",
          doneLabel: "Team update published",
          errorLabel: "Publish needs attention — saved on this device",
        });
        // A revision conflict means another staff device just finished a
        // valid save. Re-fetch and rebase almost immediately; waiting a full
        // minute makes the app look broken while the latest server state is
        // already available. Network failures retain the calmer backoff.
        scheduleCloudAutoPushTimer(
          err?.status === 409
            ? CLOUD_AUTO_PUSH_CONFLICT_RETRY_MS
            : err?.code === "BC_WORKSPACE_TIMEOUT"
              ? CLOUD_AUTO_PUSH_TIMEOUT_RETRY_MS
              : Number(err?.status) >= 500 && Number(err?.status) < 600
                ? getCloudServerRetryDelay(err, cloudAutoPushRetryCount)
                : CLOUD_AUTO_PUSH_RETRY_MS,
          context,
        );
      } else {
        // The dock's Retry must publish the way the automatic path does
        // (rebase onto the newest team copy), not as a full manual snapshot.
        _cloudFailJob(cloudJobKey, err, {
          label: "Publish needs attention — saved on this device",
          retry: retryTeamAutoPushNow,
        });
        if (typeof window.failPlayerPublishJobs === "function") {
          window.failPlayerPublishJobs(err, {
            label: "Player update needs attention — saved on this device",
            retry: retryTeamAutoPushNow,
          });
        }
        scheduleCloudAutoPushTimer(CLOUD_AUTO_PUSH_LONG_RETRY_MS, context);
      }
      return false;
    } finally {
      if (isCloudAutoPushContextActive(context)) {
        cloudAutoPushSaving = false;
        renderCloudSyncStatus();
      }
    }
  }

  document.addEventListener("workspace-tab-write-ready", () => {
    const context = cloudAutoPushDeferredContext;
    cloudAutoPushDeferredContext = null;
    if (context && isCloudAutoPushContextActive(context)) flushCloudAutoPush();
  });

  function hasCloudAutoPushWork() {
    const context = getWorkspaceAuthContext();
    if (!context) return false;
    const hasActiveMemory = isCloudAutoPushContextActive(context) && Boolean(
      cloudAutoPushPending ||
      cloudAutoPushSaving ||
      cloudAutoPushLastError,
    );
    return Boolean(
      hasActiveMemory ||
      getPendingWorkspaceSyncLedgerError(context.teamId) ||
      getResumablePendingWorkspaceSyncIntent(context.user, context),
    );
  }

  function canCurrentAuthUseLiveEditorDirtyState() {
    const workspaceTeamId = getCloudSyncSettings().workspaceTeamId;
    const currentTeamId = getCurrentWorkspaceSyncTeamId();
    // Legacy caches without a marker retain their conservative behavior. A
    // marked Team A cache, however, must not make Team B believe it has an
    // in-progress editor mutation or skip its own initial hydration.
    return !workspaceTeamId || Boolean(currentTeamId && workspaceTeamId === currentTeamId);
  }

  function hasPendingCallSheetWritesForWorkspace() {
    return canCurrentAuthUseLiveEditorDirtyState() &&
      typeof hasUnsavedCallSheetWrites === "function" && hasUnsavedCallSheetWrites();
  }

  function assertCallSheetWritesSaved() {
    if (!hasPendingCallSheetWritesForWorkspace()) return;
    const error = new Error("Call Sheet changes are not saved on this device. Retry the local save before publishing.");
    error.code = "BC_CALLSHEET_UNSAVED";
    throw error;
  }

  function hasLocalTeamEditInProgress() {
    const canUseLiveEditorDirtyState = canCurrentAuthUseLiveEditorDirtyState();
    return Boolean(
      hasCloudAutoPushWork() ||
      (canUseLiveEditorDirtyState && typeof scriptDirty !== "undefined" && scriptDirty) ||
      (canUseLiveEditorDirtyState && typeof wristbandDirty !== "undefined" && wristbandDirty) ||
      hasPendingCallSheetWritesForWorkspace()
    );
  }

  /**
   * Keep an open device current without turning the canonical workspace into
   * a noisy polling UI. Player release reads are ETag-backed. Staff devices
   * make the same light revision check and apply a newer workspace only when
   * this browser has no local edit or upload work to protect.
   */
  async function refreshTeamWorkspaceOnForeground(opts = {}) {
    if (teamForegroundRefreshPromise) return teamForegroundRefreshPromise;
    const now = Date.now();
    if (!opts.force && now - teamForegroundRefreshAt < TEAM_FOREGROUND_REFRESH_MIN_MS) return null;
    teamForegroundRefreshAt = now;

    // Put the recovery handler on the stored promise itself. Several browser
    // resume signals (focus, visibilitychange, pageshow) intentionally call
    // this without awaiting it. A handler only around a later `await` leaves
    // a narrow path for DevTools to report a rejected background promise.
    teamForegroundRefreshPromise = (async () => {
      const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      if (!currentUser) return null;
      const authContext = getWorkspaceAuthContext(currentUser);
      if (currentUser.role === "player") {
        const result = await refreshPlayerRelease({ force: false, navigate: false });
        assertPlayerReleaseAuthContext(authContext);
        if (["current", "refreshed", "waiting"].includes(result.status)) {
          document.dispatchEvent(new CustomEvent("player-release-background-checked", { detail: result }));
        }
        return result;
      }
      const canReadTeamWorkspace = ["admin", "coach", "assistant_coach"].includes(String(currentUser.role || ""));
      if (!canReadTeamWorkspace || hasLocalTeamEditInProgress()) return null;
      // This is a quiet freshness check, never a required save. Respect the
      // shared outage circuit so focus/visibility events cannot hammer a
      // temporarily unavailable revision endpoint.
      if (typeof window.workspaceSync?.canAttemptBackgroundRequest === "function" &&
          !window.workspaceSync.canAttemptBackgroundRequest("team-workspace-refresh")) {
        return null;
      }

      const storedSettings = getCloudSyncSettings();
      const cacheBelongsToAnotherTeam = Boolean(
        authContext &&
        storedSettings.workspaceTeamId &&
        storedSettings.workspaceTeamId !== authContext.teamId,
      );
      // A shared browser may still hold Team A's ETag. Never send that ETag
      // for Team B: a coincidental identical revision must not turn Team B's
      // first foreground read into a false 304 and skip hydration.
      const settings = cacheBelongsToAnotherTeam
        ? { ...storedSettings, lastWorkspaceRevision: "" }
        : storedSettings;
      const needsLocalRefresh = settings.workspaceNeedsLocalRefresh && userCanPushCloudBackup(currentUser);
      let remote = await fetchCanonicalWorkspace({
        allowMissing: true,
        ifNoneMatch: needsLocalRefresh ? "" : (settings.lastWorkspaceRevision || ""),
        authContext,
      });
      if (authContext) assertWorkspaceAuthContext(authContext);
      window.workspaceSync?.recordBackgroundRequestSuccess?.("team-workspace-refresh");
      if (_cloudNeedsSeasonScope(remote)) {
        showToast("A new season is available. Your work in this tab stays in its original season.", {
          type: "warning", persistent: true, actionLabel: "Open current season", action: "openCurrentSeasonWorkspace",
        });
        return remote;
      }
      const needsSeasonRead = remote?.notModified && remote.seasonOrigin && (
        (settings.workspaceSeasonOrigin &&
          !workspaceSeasonOriginsMatch(settings.workspaceSeasonOrigin, remote.seasonOrigin)) ||
        (!settings.workspaceSeasonOrigin && remote.seasonOrigin.seasonId !== null)
      );
      if (needsSeasonRead) {
        remote = await fetchCanonicalWorkspace({ allowMissing: true, authContext });
        if (authContext) assertWorkspaceAuthContext(authContext);
      }
      const seasonChanged = Boolean(settings.workspaceSeasonOrigin && remote?.seasonOrigin &&
        !workspaceSeasonOriginsMatch(settings.workspaceSeasonOrigin, remote.seasonOrigin));
      if (remote?.seasonName && remote.seasonName !== settings.workspaceSeasonName &&
          workspaceSeasonOriginsMatch(settings.workspaceSeasonOrigin, remote.seasonOrigin)) {
        saveCloudSyncSettingsObject({ workspaceSeasonName: remote.seasonName });
      }
      if (!remote || remote.notModified || !remote.revision ||
          (remote.revision === settings.lastWorkspaceRevision && !seasonChanged &&
            !needsLocalRefresh &&
            !(remote.seasonOrigin?.seasonId != null && !settings.workspaceSeasonOrigin))) return remote;

      // A browser with no recorded canonical head may be an older offline
      // workspace, not an empty new device. Preserve that cautious first-run
      // behavior: surface metadata through normal recovery instead of ever
      // replacing substantive untracked coach work in the background.
      const hasLocalWorkspace = await hasSubstantiveLocalTeamData();
      if (authContext) assertWorkspaceAuthContext(authContext);
      const retryPull = await verifyInterruptedPull(settings, remote, authContext);
      if (authContext) assertWorkspaceAuthContext(authContext);
      if (!cacheBelongsToAnotherTeam && !settings.workspaceSeasonOrigin && !retryPull &&
          remote.seasonOrigin?.seasonId != null && (hasLocalWorkspace || settings.interruptedPull)) {
        console.warn("Team workspace refresh preserved local work with an unverified season.");
        if (!opts.quiet) showToast("This device has work from an unverified season. Review it before updating.", {
          type: "warning", persistent: true,
          actionLabel: "Review local work", action: "reviewLocalSeasonWork",
        });
        return remote;
      }
      if (!cacheBelongsToAnotherTeam && shouldProtectUntrackedLocalWorkspace(settings, hasLocalWorkspace)) {
        saveCloudSyncSettingsObject({
          lastRemoteExportDate: remote.summary?.exportDate || "",
          lastRemoteUpdatedAt: remote.updatedAt || "",
          lastRemoteSize: remote.size || 0,
        });
        return remote;
      }

      const restored = await restoreCloudBackup(remote, {
        auto: true,
        confirm: false,
        notify: false,
        navigate: false,
        skipIfLocalEdits: true,
        retryPull,
        authContext,
      });
      if (restored) {
        saveCloudSyncSettingsObject({
          lastWorkspaceRevision: remote.revision,
          lastRemoteExportDate: remote.summary?.exportDate || "",
          lastRemoteUpdatedAt: remote.updatedAt || "",
          lastRemoteSize: remote.size || 0,
          workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(currentUser),
        });
        if (!opts.quiet && typeof showToast === "function") {
          showToast("Latest team update loaded", { type: "success", duration: 2200 });
        }
      }
      return { ...remote, restored };
    })().catch((err) => {
      // Freshness checks are enhancement work. Do not compete with an open
      // practice screen or present a recovery error for a transient poll.
      // A 401 is handled centrally by auth.js, which locks the workspace and
      // opens one clear sign-in prompt. Do not add a misleading sync warning
      // after that deliberate security transition.
      if (err?.status === 401 || err?.code === "BC_AUTH_SESSION_ENDED" || err?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") return null;
      let deferred = null;
      try {
        deferred = window.workspaceSync?.recordBackgroundRequestFailure?.("team-workspace-refresh", err);
      } catch (statusError) {
        // Status reporting must never turn a recoverable background failure
        // into a second unhandled rejection.
        console.warn("Could not record team refresh status:", statusError);
      }
      // Expected transient failures are deliberately quiet: their retry
      // timing and the saved-local status live in the shared sync dock.
      // Preserve a diagnostic warning only for unexpected data/logic faults.
      if (!deferred && !opts.quiet) console.warn("Team foreground refresh deferred:", err);
      return null;
    }).finally(() => {
      teamForegroundRefreshPromise = null;
    });

    return teamForegroundRefreshPromise;
  }

  async function autoPullLatestCloudBackup(opts = {}) {
    const currentUser =
      typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    if (!currentUser) return false;
    const authContext = getWorkspaceAuthContext(currentUser);
    if (authContext) activateCloudAutoPushContext(authContext);

    // Rebuild a durable staff-write intent before the startup read decides
    // whether this browser is safe to replace. A managed coach without
    // workspace edit access follows the published copy and cannot drain it.
    const canResumePendingWorkspaceSync = userCanPushCloudBackup(currentUser);
    let announcementIntentAtHydration = null;
    if (canResumePendingWorkspaceSync) {
      try {
        announcementIntentAtHydration = await hydratePendingWorkspaceSyncIntent(currentUser);
        if (authContext) await hydrateWorkspaceAnnouncementForContext(authContext);
      } catch (ledgerError) {
        // Do not let an automatic startup pull replace local coach work when
        // this browser cannot first read its durable retry ledger. The local
        // edit remains intact; the save surface accurately reports why it is
        // waiting rather than treating an unavailable journal as empty.
        if (authContext && isCloudAutoPushContextActive(authContext)) {
          cloudAutoPushPending = true;
          cloudAutoPushLastError = "This browser could not read the automatic team-sync journal. Your local work was not replaced.";
          renderCloudSyncStatus();
        }
        console.warn("Cloud auto-pull deferred until the pending team-sync journal is available:", ledgerError);
        return false;
      }
    }
    const resumePendingWorkspaceSync = async () => {
      if (!canResumePendingWorkspaceSync || !authContext) return false;
      const intent = getResumablePendingWorkspaceSyncIntent(currentUser, authContext);
      if (!intent) return false;
      try {
        if (intent.keys.includes(STORAGE_KEYS.MOTD) &&
            (intent.intentId !== announcementIntentAtHydration?.intentId ||
             intent.generation !== announcementIntentAtHydration?.generation)) {
          await hydrateWorkspaceAnnouncementForContext(authContext);
          announcementIntentAtHydration = intent;
        }
        return await schedulePendingWorkspaceSyncResume(currentUser);
      } catch (ledgerError) {
        if (authContext && isCloudAutoPushContextActive(authContext)) {
          cloudAutoPushPending = true;
          cloudAutoPushLastError = "This browser could not secure the automatic team-sync journal. Your edit is still saved on this device.";
          renderCloudSyncStatus();
        }
        console.warn("Pending team-sync resume deferred:", ledgerError);
        return false;
      }
    };

    // Do not consume the once-per-tab workspace read before someone has
    // authenticated. A signed-out shell is expected on a shared device; if it
    // claimed this guard, the eventual login could be left on an empty local
    // workspace with no canonical team read.
    // A newly completed login must make its own decision. It can follow a
    // shell-start check in this same tab, but it must never inherit that
    // check's conclusion (especially on a browser that first opened signed
    // out or with an empty, default-only workspace).
    // A reload after a tab was suspended can retain its earlier read flag.
    if (canResumePendingWorkspaceSync && !cloudAutoPushSuppress && getCloudSyncSettings().interruptedPull) {
      sessionStorage.removeItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY);
    }
    if (opts.bootstrap === true) {
      sessionStorage.removeItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY);
    }
    if (sessionStorage.getItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY) === "1") {
      // sessionStorage survives a normal reload. Even when the foreground
      // read was already completed in this tab, a recovered intent still
      // needs its timer re-armed after the JavaScript heap was replaced.
      await resumePendingWorkspaceSync();
      return false;
    }
    sessionStorage.setItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY, "1");

    // Players never fetch the raw recovery snapshot. Their bootstrap uses the
    // narrow server release even when this generic auto-pull hook runs first.
    if (currentUser.role === "player") {
      try {
        const result = await refreshPlayerRelease({ force: false, navigate: false });
        return Boolean(result?.ok);
      } catch (err) {
        console.warn("Player release auto-refresh failed:", err);
        return false;
      }
    }

    try {
      // Normal coach startup reads the revisioned D1/R2 workspace. The old
      // KV backup is deliberately admin-only recovery data and must never win
      // over the canonical team head during a routine device bootstrap.
      let remote = await fetchCanonicalWorkspace({
        allowMissing: true,
        timeoutMs: opts.timeoutMs,
        authContext,
      });
      if (authContext) assertWorkspaceAuthContext(authContext);
      if (!remote) {
        await resumePendingWorkspaceSync();
        return false;
      }
      if (_cloudNeedsSeasonScope(remote)) {
        window.workspaceScope.enter(remote.seasonOrigin);
        return false;
      }

      // A managed coach without workspace edit access always opens the
      // canonical published head so the study surface has current team data.
      if (currentUser.managedCoach === true && !canResumePendingWorkspaceSync) {
        const restored = await restoreCloudBackup(remote, {
          auto: true,
          confirm: false,
          notify: false,
          authContext,
        });
        if (restored) {
          saveCloudSyncSettingsObject({
            lastWorkspaceRevision: remote.revision || "",
            lastRemoteExportDate: remote.summary.exportDate,
            lastRemoteUpdatedAt: remote.updatedAt,
            lastRemoteSize: remote.size,
            workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(currentUser),
          });
        }
        return restored;
      }

      // A pre-data-plane snapshot can be checksum-valid while still carrying
      // old browser-only fields. The server has already removed only its
      // explicit migration set from this response. Commit that sanitized
      // payload with CAS once so future coaches and players read a clean
      // canonical revision without a manual publish or recovery action.
      if (remote.needsCanonicalRepair && canAutoPushCloudBackup()) {
        try {
          if (authContext) assertWorkspaceAuthContext(authContext);
          const repaired = await repairCanonicalWorkspace(remote, {
            timeoutMs: opts.timeoutMs,
            authContext,
          });
          if (authContext) assertWorkspaceAuthContext(authContext, { committed: Boolean(repaired?.ok) });
          if (repaired?.ok) {
            saveCloudSyncSettingsObject({
              lastWorkspaceRevision: repaired.revision || remote.revision,
              lastRemoteUpdatedAt: repaired.updatedAt || remote.updatedAt,
              lastRemoteSize: Number(repaired.size || remote.size) || 0,
              workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(currentUser),
            });
            // A just-repaired legacy workspace is still the startup source.
            // Read its new immutable revision before continuing so a fresh
            // private staff browser does not fall through to an empty shell.
            remote = await fetchCanonicalWorkspace({
              allowMissing: true,
              timeoutMs: opts.timeoutMs,
              authContext,
            });
            if (authContext) assertWorkspaceAuthContext(authContext);
            if (!remote) {
              await resumePendingWorkspaceSync();
              return false;
            }
          }
        } catch (repairError) {
          // A concurrent coach already won the same repair; the next regular
          // fetch sees that current head without turning a harmless CAS race
          // into a scary startup warning.
          if (repairError?.status === 409) {
            await resumePendingWorkspaceSync();
            return false;
          }
          throw repairError;
        }
      }

      const storedSettings = getCloudSyncSettings();
      const cacheBelongsToAnotherTeam = Boolean(
        authContext &&
        storedSettings.workspaceTeamId &&
        storedSettings.workspaceTeamId !== authContext.teamId,
      );
      // Do not treat a previous team's last revision as this team's cache
      // identity. In particular, avoid an If-None-Match 304 or an equal
      // content hash preventing Team B from loading its own workspace.
      const settings = cacheBelongsToAnotherTeam
        ? { ...storedSettings, lastWorkspaceRevision: "" }
        : storedSettings;
      // Active saves always win over a background refresh, including the
      // same-revision branch below. A durable ledger can represent a small
      // scalar update that is not detectable through the broader content
      // scan, so checking it first prevents startup restore from replacing
      // that locally-persisted edit before its rebase/publish runs.
      if (hasLocalTeamEditInProgress()) {
        saveCloudSyncSettingsObject({
          lastRemoteExportDate: remote.summary.exportDate,
          lastRemoteUpdatedAt: remote.updatedAt,
          lastRemoteSize: remote.size,
        });
        await resumePendingWorkspaceSync();
        return false;
      }

      const hasLocalWorkspace = await hasSubstantiveLocalTeamData();
      if (authContext) assertWorkspaceAuthContext(authContext);
      const hasLocalCoachContent = await hasLocalCoachWorkspaceContent();
      if (authContext) assertWorkspaceAuthContext(authContext);
      const retryPull = await verifyInterruptedPull(settings, remote, authContext);
      if (authContext) assertWorkspaceAuthContext(authContext);
      const protectUnknownSeason = Boolean(
        !cacheBelongsToAnotherTeam && !settings.workspaceSeasonOrigin &&
        remote.seasonOrigin?.seasonId != null && (hasLocalWorkspace || settings.interruptedPull) && !retryPull,
      );
      const remoteMatchesKnownRevision = !retryPull && !settings.workspaceNeedsLocalRefresh && hasKnownCanonicalWorkspaceRevision(settings) &&
        remote.revision === settings.lastWorkspaceRevision &&
        !(settings.workspaceSeasonOrigin && remote.seasonOrigin &&
          !workspaceSeasonOriginsMatch(settings.workspaceSeasonOrigin, remote.seasonOrigin));

      if (remoteMatchesKnownRevision && !protectUnknownSeason) {
        // A prior build could record that it had seen the remote workspace
        // without restoring it. Do not let that marker strand an otherwise
        // empty coach device on the upload screen. Revision identity—not a
        // timestamp rounded by different devices—is the authoritative test.
        if (!hasLocalCoachContent) {
          const restored = await restoreCloudBackup(remote, {
            auto: true,
            confirm: false,
            notify: false,
            skipIfLocalEdits: true,
            authContext,
          });
          if (restored) {
            saveCloudSyncSettingsObject({
              lastWorkspaceRevision: remote.revision || "",
              lastRemoteExportDate: remote.summary.exportDate,
              lastRemoteUpdatedAt: remote.updatedAt,
              lastRemoteSize: remote.size,
              workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(currentUser),
            });
          } else {
            await resumePendingWorkspaceSync();
          }
          return restored;
        }
        saveCloudSyncSettingsObject({
          lastRemoteExportDate: remote.summary.exportDate,
          lastRemoteUpdatedAt: remote.updatedAt,
          lastRemoteSize: remote.size,
          lastWorkspaceRevision: remote.revision || settings.lastWorkspaceRevision,
          workspaceSeasonName: remote.seasonName,
        });
        return false;
      }

      // Preserve a browser-only workspace that has never been associated with
      // the canonical head. Once a device has a known revision, however, it is
      // a managed team device and should automatically receive the newer team
      // revision instead of remaining stale until an admin opens Recovery.
      if (protectUnknownSeason || (!cacheBelongsToAnotherTeam && shouldProtectUntrackedLocalWorkspace(settings, hasLocalWorkspace) && hasLocalCoachContent)) {
        saveCloudSyncSettingsObject({
          lastRemoteExportDate: remote.summary.exportDate,
          lastRemoteUpdatedAt: remote.updatedAt,
          lastRemoteSize: remote.size,
        });
        const canReviewWorkspace = userCanOpenRecoveryTools();
        showToast(
          (settings.interruptedPull
            ? "A team update stopped. The local data, account or team version could not be matched. Automatic sync paused."
            : "Newer team workspace found. This device’s saved season or version couldn’t be verified. Automatic sync paused.") +
            (canReviewWorkspace ? " Review options before replacing anything." : " Ask an administrator for help."),
          {
            type: "warning",
            persistent: true,
            actionLabel: canReviewWorkspace ? "Review options" : "",
            action: canReviewWorkspace ? "openCloudSyncModal" : "",
          },
        );
        await resumePendingWorkspaceSync();
        return false;
      }

      const restored = await restoreCloudBackup(remote, {
        auto: true,
        confirm: false,
        notify: false,
        skipIfLocalEdits: true,
        retryPull,
        authContext,
      });
      if (restored) {
        saveCloudSyncSettingsObject({
          lastWorkspaceRevision: remote.revision || "",
          lastRemoteExportDate: remote.summary.exportDate,
          lastRemoteUpdatedAt: remote.updatedAt,
          lastRemoteSize: remote.size,
          workspaceTeamId: authContext?.teamId || getCurrentWorkspaceSyncTeamId(currentUser),
        });
      } else {
        await resumePendingWorkspaceSync();
      }
      return restored;
    } catch (err) {
      // A failed startup check must never consume this tab's single attempt.
      // Keep the guard only after a completed request so a reload—or a later
      // auth-ready retry—can recover from a transient worker/network failure.
      sessionStorage.removeItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY);
      console.warn("Cloud auto-pull failed:", err);
      if (err?.code === "BC_WORKSPACE_AUTH_CONTEXT_CHANGED") return false;
      if (err.status !== 401 && err.status !== 404 && err.code !== "BC_WORKSPACE_TIMEOUT") {
        showToast(currentUser.role === "player" ? "Try Again" : `Team workspace update failed: ${err.message}`, {
          type: "warning",
          duration: 5000,
        });
      }
      await resumePendingWorkspaceSync();
      return false;
    }
  }

  function resetCloudSyncAutoPull() {
    sessionStorage.removeItem(CLOUD_SYNC_AUTO_PULL_SESSION_KEY);
  }

  function openCloudSyncModal(trigger) {
    if (!userCanOpenRecoveryTools()) {
      if (typeof showToast === "function") {
        showToast("Recovery tools are admin-only.", { type: "warning", duration: 3000 });
      }
      return;
    }
    const existing = document.getElementById("cloudSyncOverlay");
    if (existing) return;
    const returnFocus = getBackupControlReturnFocus(trigger);

    const settings = getCloudSyncSettings();
    const canPush = userCanPushCloudBackup();
    const roleLabel = getCurrentRoleLabel();
    const latestPublish = getLatestPublishActivity();
    const overlay = document.createElement("div");
    overlay.id = "cloudSyncOverlay";
    overlay.className = "custom-modal-overlay cloud-sync-overlay visible";
    overlay.setAttribute("data-action", "closeCloudSyncModalOverlay");
    overlay.innerHTML = `
      <div class="custom-modal custom-modal-wide cloud-sync-modal" role="dialog" aria-modal="true" aria-labelledby="cloudSyncTitle">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">🛟</span>
          <h3 class="custom-modal-title" id="cloudSyncTitle">Save & Recovery</h3>
        </div>
        <div class="custom-modal-body cloud-sync-body">
          <p><strong>You normally do not need this screen.</strong> Your work saves on this device as you go. Use it only if something is missing, a device is behind, or you accidentally restored old work.</p>
          <div id="cloudSyncModalStatus" class="cloud-sync-modal-status cloud-sync-modal-status-info">
            Team workspace last published ${escapeHtml(formatCloudDate(settings.lastRemoteExportDate || settings.lastPushAt || settings.lastPullAt))}. This device last updated ${escapeHtml(formatCloudDate(settings.lastPullAt))}.
          </div>
          ${settings.pullHistory.length ? `<details><summary>Recent updates on this device</summary>
            <ul>${settings.pullHistory.map(item => `<li>${escapeHtml(formatCloudDate(item?.at))} · ${escapeHtml(String(item?.event || ""))}</li>`).join("")}</ul>
          </details>` : ""}
          <section class="cloud-sync-explainer" aria-label="How team saving works">
            <div class="cloud-sync-explainer-item"><span>1</span><strong>Saved on this device</strong><small>Your edit is safe here immediately, even when you are offline.</small></div>
            <div class="cloud-sync-explainer-item"><span>2</span><strong>Published for team</strong><small>The latest team workspace is available to other staff devices.</small></div>
            <div class="cloud-sync-explainer-item"><span>3</span><strong>Ready for players</strong><small>Player-safe media and study data have finished publishing.</small></div>
          </section>
          <section class="cloud-sync-flow-grid" aria-label="Recovery choices">
            <div class="cloud-sync-flow-card"><span>Accidentally restored old work?</span><strong>Review old local drafts</strong><small>See and discard old browser-only drafts. They cannot replace current work.</small><button type="button" class="btn btn-secondary custom-modal-btn" data-action="openRecoveryCenter">Review old drafts</button></div>
            <div class="cloud-sync-flow-card"><span>A save or tab conflict blocked editor work?</span><strong>Review blocked editor copies</strong><small>Download a device-recorded practice script, wristband, or Call Sheet copy, or remove it only after matching-file verification. Copies are never restored or published here.</small><button type="button" class="btn btn-secondary custom-modal-btn" data-action="reviewBlockedEditorEvidence">Review blocked copies</button></div>
            <div class="cloud-sync-flow-card"><span>This device is behind?</span><strong>Recover this device</strong><small>Replace this device with the latest published team workspace.</small><button type="button" class="btn btn-secondary custom-modal-btn" data-action="pullCloudBackup" data-cloud-sync-action="pull">Recover this device</button></div>
            <div class="cloud-sync-flow-card"><span>A recovery went wrong?</span><strong>Undo a device recovery</strong><small>Return this device to its protected pre-recovery snapshot.</small><button type="button" class="btn btn-secondary custom-modal-btn" data-action="openStagedRestoreHistory">Undo recovery</button></div>
          </section>
          <span class="cloud-sync-meta">Cloud Index Card history recovery is temporarily paused to protect newer work. Saved cards remain in the Index Card Library.</span>
          <details class="cloud-sync-ledger">
            <summary>Advanced administrator tools</summary>
            <div class="cloud-sync-tools">
              <p class="cloud-sync-warning">These tools can republish data or rebuild the player release. Use them only when you are deliberately repairing the workspace.</p>
              <div class="custom-modal-actions cloud-sync-actions">
                <button type="button" class="btn btn-secondary custom-modal-btn" data-action="testCloudSyncConnection" data-cloud-sync-action="test">Check connection</button>
                ${canPush ? '<button type="button" class="btn btn-secondary custom-modal-btn" data-action="rebuildPlayerRelease" data-cloud-sync-action="rebuild-release">Rebuild player release</button><button type="button" class="btn btn-primary custom-modal-btn" data-action="pushCloudBackup" data-cloud-sync-action="push" data-auth-admin-only="true">Republish local workspace</button>' : ""}
              </div>
            </div>
          </details>
        </div>
        <div class="custom-modal-actions cloud-sync-actions">
          <button type="button" class="btn custom-modal-btn custom-modal-cancel" data-action="closeCloudSyncModal">Close</button>
        </div>
      </div>
    `;
    const tools = overlay.querySelector(".cloud-sync-ledger");
    tools.addEventListener("toggle", () => {
      if (!tools.open) return;
      revealFilterControls(tools.querySelector("summary"), tools.querySelector(".cloud-sync-tools"), Infinity);
    });
    document.body.appendChild(overlay);
    openLayer(overlay, {
      exclusive: false,
      initialFocus: '[data-action="closeCloudSyncModal"]',
      returnFocus,
      scrollElement: overlay.querySelector(".cloud-sync-body"),
      onEscape: closeCloudSyncModal,
    });
  }

  function closeCloudSyncModal() {
    const overlay = document.getElementById("cloudSyncOverlay");
    if (!overlay) return;
    closeLayer(overlay);
    overlay.remove();
  }

  document.addEventListener("DOMContentLoaded", () => {
    clearLegacyCloudSyncTokens();
    renderCloudSyncStatus();
    window.whenAuthReady().then(() => _cloudRenderSeasonHeader());
    const applied = sessionStorage.getItem(CLOUD_SYNC_AUTO_PULL_APPLIED_KEY);
    if (applied) {
      sessionStorage.removeItem(CLOUD_SYNC_AUTO_PULL_APPLIED_KEY);
      showToast(`Latest team workspace applied: ${formatCloudDate(applied)}`, {
        type: "success",
        duration: 4000,
      });
    }
  });

  // auth.js emits this only after its secure principal changes. Retain the
  // disk-backed per-team journal, but invalidate every heap-only timer, dirty
  // set, retry, and in-flight promise so the next account starts clean.
  window.addEventListener("bc-auth-context-changed", () => {
    pendingPlayerReleaseApply = null;
    resetCloudAutoPushVolatileState({ bumpAuthGeneration: true });
  });
  window.addEventListener("bc-auth-context-changed", () => _cloudRenderSeasonHeader());

  window.addEventListener("play-images-changed", () => {
    queueCloudAutoPush("playImages", "play-images");
  });

  // A sibling tab has already committed a new immutable revision. Pull it
  // promptly when this tab is clean; if it has edits, the normal rebase/CAS
  // path protects those changes and the next foreground check will reconcile.
  document.addEventListener("workspace-sync-remote-update", (event) => {
    const revision = String(event?.detail?.revision || "");
    if (!revision || revision === getCloudSyncSettings().lastWorkspaceRevision) return;
    if (hasLocalTeamEditInProgress()) return;
    refreshTeamWorkspaceOnForeground({ force: true, quiet: true });
  });

  document.addEventListener("play-presentation-closed", () => {
    const pending = pendingPlayerReleaseApply;
    if (!pending) return;
    pendingPlayerReleaseApply = null;
    tracePlayerRelease("deferred-apply", { revision: String(pending.release?.release?.revision || "") });
    applyPlayerRelease(pending.release, pending.opts, pending.authContext)
      .then(() => {
        assertPlayerReleaseAuthContext(pending.authContext, pending.release);
        const summary = playerReleaseSummary(pending.release);
        savePlayerReleaseSessionMeta({
          etag: pending.etag,
          revision: summary.revision,
          updatedAt: summary.updatedAt,
          teamId: summary.teamId,
        });
        document.dispatchEvent(new CustomEvent("player-release-background-checked", {
          detail: { ok: true, status: "refreshed", ...summary },
        }));
        if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
      })
      .catch((err) => {
        console.warn("Deferred player release apply failed:", err);
      });
  });

  window.addEventListener("online", () => wakeTeamAutoPush(true));

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && cloudAutoPushPending) {
      flushCloudAutoPush();
    }
    if (document.visibilityState === "visible") {
      wakeTeamAutoPush();
      const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      // A player returning from a locked phone needs the coach's most recent
      // release now. This is an ETag probe, so an unchanged release is a
      // small 304 response rather than a full download.
      refreshTeamWorkspaceOnForeground({ force: currentUser?.role === "player", quiet: true });
    }
  });

  window.addEventListener("focus", () => {
    const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    refreshTeamWorkspaceOnForeground({ force: currentUser?.role === "player", quiet: true });
  });

  // iOS commonly resumes an installed web app through the BFCache path,
  // where pageshow is the reliable resume signal. Revalidate immediately;
  // the same shared foreground promise coalesces this with focus/visibility.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    if (currentUser?.role === "player") {
      refreshTeamWorkspaceOnForeground({ force: true, quiet: true });
    }
  });

  window.setInterval(() => {
    if (document.visibilityState === "visible") {
      const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      if (currentUser?.role !== "player") {
        refreshTeamWorkspaceOnForeground({ quiet: true });
      }
    }
  }, TEAM_FOREGROUND_REFRESH_INTERVAL_MS);

  window.setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    if (currentUser?.role === "player") {
      refreshTeamWorkspaceOnForeground({ quiet: true });
    }
  }, PLAYER_RELEASE_REFRESH_INTERVAL_MS);

  window.addEventListener("beforeunload", (e) => {
    if (!canAutoPushCloudBackup() || !hasCloudAutoPushWork()) return;
    e.preventDefault();
    e.returnValue = "";
  });

  if (window.mediaUploadOutbox) window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async (options = {}) => {
    const context = getWorkspaceAuthContext();
    const origin = window.mediaUploadOutbox.captureOriginEvidence();
    const check = async () => {
      if (!context || !isWorkspaceAuthContextCurrent(context)) {
        const error = new Error("The team session changed. Keep this media on this device and sign in again.");
        error.code = "BC_MEDIA_TEAM_CONTEXT_CHANGED";
        error.status = 409;
        throw error;
      }
      if ((origin && !workspaceSeasonOriginsMatch(origin, window.mediaUploadOutbox.captureOriginEvidence())) ||
          (options.originEvidence && !workspaceSeasonOriginsMatch(options.originEvidence, origin))) {
        const error = new Error("This media belongs to a different season. Keep the original file for review.");
        error.code = "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD";
        error.status = 409;
        throw error;
      }
      if (isCloudAutoPushContextActive(context) && cloudAutoPushSeasonConflict) {
        const error = workspaceReviewRequiredError();
        error.status = 409;
        throw error;
      }
      let intent;
      try {
        intent = await waitForPendingWorkspaceSyncLedger(context.teamId);
      } catch (cause) {
        const error = new Error("The team-sync journal could not be checked. Keep this media on this device and try again.");
        error.code = "BC_MEDIA_JOURNAL_UNAVAILABLE";
        error.status = 503;
        error.cause = cause;
        throw error;
      }
      if (!isWorkspaceAuthContextCurrent(context)) {
        const error = new Error("The team session changed. Keep this media on this device and sign in again.");
        error.code = "BC_MEDIA_TEAM_CONTEXT_CHANGED";
        error.status = 409;
        throw error;
      }
      if ((isCloudAutoPushContextActive(context) && cloudAutoPushSeasonConflict) ||
          intent?.reviewRequired || intent?.seasonOriginConflict) {
        const error = workspacePendingReviewError(intent);
        error.status = 409;
        throw error;
      }
    };
    await check();
    const headers = { "X-BC-Expected-Team": context.teamId };
    if (origin?.seasonId && options.target) {
      // Attaching a diagram is itself an edit, so a new journal generation is
      // often queued while the previous publish is still running. Drain it in
      // a few rounds instead of failing the upload on the first leftover.
      let pending = null;
      for (let round = 0; round < MEDIA_GUARD_PUBLISH_ROUNDS; round += 1) {
        await flushCloudAutoPush();
        await check();
        pending = await waitForPendingWorkspaceSyncLedger(context.teamId);
        if (!pending) break;
        await new Promise((resolve) => setTimeout(resolve, MEDIA_GUARD_PUBLISH_ROUND_DELAY_MS));
      }
      if (pending) {
        const error = new Error("The play or signal is saved on this device. Its workspace must finish publishing before media can upload.");
        error.code = "BC_MEDIA_JOURNAL_UNAVAILABLE";
        error.status = 503;
        throw error;
      }
      const settings = getCloudSyncSettings();
      const remote = await fetchCanonicalWorkspace({ authContext: context, readOnly: true, requireEditor: true,
        ifNoneMatch: settings.lastWorkspaceRevision ? `"${settings.lastWorkspaceRevision}"` : "" });
      await check();
      if (!workspaceSeasonOriginsMatch(origin, remote.seasonOrigin)) {
        const error = new Error("The published season changed. Keep this media on its original device for review.");
        error.code = "BC_MEDIA_SEASON_CONFLICT";
        error.status = 409;
        throw error;
      }
      headers["X-BC-Expected-Actor"] = context.subject;
      headers["X-BC-Expected-Workspace-Season"] = encodeURIComponent(JSON.stringify(origin.seasonId));
      headers["X-BC-Expected-Workspace-Revision"] = remote.revision;
    }
    return { teamId: context.teamId, check, headers };
  };

  // This is a local consistency check, not proof of media ownership or a
  // replacement for a server-side season fence.
  if (window.mediaUploadOutbox) window.mediaUploadOutbox.checkWorkspaceJournal = async (origin) => {
    const context = getWorkspaceAuthContext();
    if (!context || !workspaceSeasonOriginsMatch(origin, normalizeWorkspaceSeasonOrigin(origin)) ||
        origin.teamId !== context.teamId) return false;
    const readOrigin = () => {
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, { throwOnError: true });
      return settings?.workspaceTeamId === context.teamId
        ? normalizeWorkspaceSeasonOrigin(settings.workspaceSeasonOrigin) : null;
    };
    if (!workspaceSeasonOriginsMatch(origin, readOrigin())) return false;
    await waitForPendingWorkspaceSyncLedger(context.teamId);
    const rawIntent = await storageManager.getPendingWorkspaceSyncLedger(context.teamId);
    const intent = validateStoredPendingWorkspaceSyncIntent(rawIntent, context.teamId);
    if (!isWorkspaceAuthContextCurrent(context) || !workspaceSeasonOriginsMatch(origin, readOrigin())) return false;
    if (rawIntent && (!intent || intent.teamId !== context.teamId)) return false;
    if (intent?.seasonOriginConflict) return false;
    // A review hold is temporary: the media waits for it, it does not belong
    // to another season. Reporting it as a mismatch made every queued upload
    // terminal even after the coach resolved the hold.
    if ((isCloudAutoPushContextActive(context) && cloudAutoPushSeasonConflict) || intent?.reviewRequired) {
      return "held";
    }
    return !intent || workspaceSeasonOriginsMatch(intent.seasonOrigin, origin);
  };

  window.openCloudSyncModal = openCloudSyncModal;
  // Settings can open the read-only planner, never the internal transition transport.
  window.openSeasonSetupPlan = openSeasonSetupPlan;
  window.createNewSeason = createNewSeason;
  window.openCurrentSeasonWorkspace = openCurrentSeasonWorkspace;
  // The sync warning and backup settings route both offer this local-only review.
  window.reviewLocalSeasonWork = reviewLocalSeasonWork;
  // Explicit local-only recovery of a selected held media blob.
  window.reviewHeldLocalMedia = reviewHeldLocalMedia;
  window.closeCloudSyncModal = closeCloudSyncModal;
  window.saveCloudSyncSettings = saveCloudSyncSettings;
  window.testCloudSyncConnection = testCloudSyncConnection;
  window.rebuildPlayerRelease = rebuildPlayerRelease;
  window.publishTeamWorkspace = publishTeamWorkspace;
  window.pushCloudBackup = pushCloudBackup;
  window.pullCloudBackup = pullCloudBackup;
  window.applyCloudBackupImmediately = applyCloudBackupImmediately;
  window.buildCanonicalTeamWorkspace = buildCanonicalTeamWorkspace;
  window.getCanonicalTeamWorkspaceKeys = () => Array.from(CANONICAL_TEAM_WORKSPACE_KEYS);
  window.refreshPlayerRelease = refreshPlayerRelease;
  window.refreshPlayerCloudBackup = refreshPlayerCloudBackup;
  window.autoPullLatestCloudBackup = autoPullLatestCloudBackup;
  window.resetCloudSyncAutoPull = resetCloudSyncAutoPull;
  window.getTeamWorkspacePullSummary = getTeamWorkspacePullSummary;
  window.dismissTeamWorkspacePullSummary = dismissTeamWorkspacePullSummary;
  window.getPublishActivityLog = getPublishActivityLog;
  window.getLatestPublishActivity = getLatestPublishActivity;
  window.recordPublishActivity = recordPublishActivity;
  window.queueCloudAutoPush = queueCloudAutoPush;
  window.saveWorkspaceAnnouncement = saveWorkspaceAnnouncement;
  window.requestImmediateTeamPublish = requestImmediateTeamPublish;
  window.flushCloudAutoPush = flushCloudAutoPush;
})();
