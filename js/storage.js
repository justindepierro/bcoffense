function getDraftTimestamp(draft) {
  if (!draft || typeof draft !== "object") return 0;
  if (typeof draft.timestamp === "number" && Number.isFinite(draft.timestamp)) {
    return draft.timestamp;
  }
  if (!draft.savedAt) return 0;

  const parsed = new Date(draft.savedAt).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function isDraftExpired(draft, maxAgeMs = DRAFT_EXPIRY_MS) {
  const timestamp = getDraftTimestamp(draft);
  if (!timestamp) return true;
  return Date.now() - timestamp > maxAgeMs;
}

function formatDraftSavedAt(draft, locale = "en-US", opts = {}) {
  const timestamp = getDraftTimestamp(draft);
  if (!timestamp) return opts.fallback || "unknown time";

  const formatOptions = opts.formatOptions || {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  };

  return new Date(timestamp).toLocaleString(locale, formatOptions);
}

function queueAutosave(existingTimer, saveDraft, opts = {}) {
  if (existingTimer) clearTimeout(existingTimer);
  if (typeof opts.onQueue === "function") opts.onQueue();
  return setTimeout(saveDraft, opts.delay || AUTOSAVE_DEBOUNCE_MS);
}

function persistDraftData(storageKey, draft, opts = {}) {
  if (!storageKey || !draft || typeof draft !== "object") return draft;

  const timestampField = opts.timestampField || "savedAt";
  const payload = {
    ...draft,
    [timestampField]:
      draft[timestampField] ||
      (timestampField === "timestamp" ? Date.now() : new Date().toISOString()),
  };

  storageManager.set(storageKey, payload);
  return payload;
}

function discardDraftData(storageKey, timerId = null) {
  if (timerId) clearTimeout(timerId);
  storageManager.remove(storageKey);
  return null;
}

const STORAGE_VERSION = 3;

const STORAGE_KEYS = {
  PLAYBOOK: "playbook",
  SAVED_SCRIPTS: "savedScripts",
  SAVED_WRISTBANDS: "savedWristbands",
  WRISTBAND_TEMPLATES: "wristbandTemplates",
  SORT_PRESETS: "sortPresets",
  CUSTOM_SORT_ORDERS: "customSortOrders",
  SCRIPT_CUSTOM_SORT_ORDERS: "scriptCustomSortOrders",
  PERIOD_TEMPLATES: "periodTemplates",
  SCRIPT_TEMPLATES: "scriptTemplates",
  CALL_SHEET: "callSheet",
  CALL_SHEET_SETTINGS: "callSheetSettings",
  COLUMN_VISIBILITY: "columnVisibility",
  PLAYBOOK_STATE: "playbookState",
  SCRIPT_DISPLAY_OPTIONS: "scriptDisplayOptions",
  SCRIPT_CONTROLS_MODE: "scriptControlsMode",
  PLAY_READINESS: "playReadiness",
  SCRIPT_DRAFT: "scriptDraft",
  WRISTBAND_DRAFT: "wristbandDraft",
  CALLSHEET_DISPLAY_OPTIONS: "callSheetDisplayOptions",
  CALLSHEET_DISPLAY_PRESETS: "callSheetDisplayPresets",
  CALLSHEET_DRAFT: "callSheetDraft",
  CALLSHEET_TEMPLATES: "callSheetTemplates",
  CALLSHEET_INDEX_CARD_LIBRARY: "callSheetIndexCardLibrary",
  CALLSHEET_CATEGORY_ORDER: "callSheetCategoryOrder",
  CALLSHEET_NOTES: "callSheetNotes",
  CALLSHEET_TARGETS: "callSheetTargets",
  CALLSHEET_COLLAPSED: "callSheetCollapsed",
  CALLSHEET_QUICK_ACTIONS_OPEN: "csQuickActionsOpen",
  CALLSHEET_SNAPSHOTS: "callSheetSnapshots",
  PAGE_HELP_OPEN: "pageHelpOpen",
  DEFENSIVE_TENDENCIES: "defensiveTendencies",
  TENDENCIES_DRAFT: "tendenciesDraft",
  TENDENCIES_SETTINGS: "tendenciesSettings",
  GAME_WEEK: "gameWeek",
  MOBILE_COACH_LOCK: "mobileCoachLock",
  INSTALLATION: "installationData",
  INSTALLATION_TEMPLATES: "installationTemplates",
  CS_SCOUTING_OVERLAY: "csScoutingOverlay",
  PLAY_COLLECTIONS: "playCollections",
  CALLSHEET_CONSTRAINTS: "callSheetConstraints",
  OB_PLAY_RATINGS: "ob_playRatings",
  LAST_ACTIVE_TAB: "lastActiveTab",
  THEME: "theme",
  VISION_MODE: "visionMode",
  SCHEDULE: "schedule",
  GAME_PLAN_TAGS: "gamePlanTags",
  PRINT_STUDIO_SETTINGS: "printStudioSettings",
  PRESENTATION_SETUP: "presentationSetup",
  PRESENTATION_IPAD_HELP_DISMISSED: "presentationIpadHelpDismissed",
  WRISTBAND_SORT_CRITERIA: "wristbandSortCriteria",
  WRISTBAND_FAVORITES: "wristbandFavorites",
  WRISTBAND_RECENT_PLAYS: "wristbandRecentPlays",
  WRISTBAND_LOGO_CARD: "wristbandLogoCard",
  TEAM_ROSTER: "teamRoster",
  TEAM_NAME: "teamName",
  TEAM_PERSONNEL_PACKAGES: "teamPersonnelPackages",
  TEAM_SWAP_GROUPS: "teamSwapGroups",
  TEAM_ASSIGNMENT_LABELS: "teamAssignmentLabels",
  TEAM_SETTINGS_COLLAPSED: "teamSettingsCollapsed",
  GAME_PLAN_BOARDS: "gamePlanBoards",
  GAME_PLAN_SNAPSHOTS: "gamePlanSnapshots",
  GAME_PLAN_TEMPLATES: "gamePlanTemplates",
  CALLSHEET_PRINT_OPTIONS: "callSheetPrintOptions",
  CLOUD_SYNC_SETTINGS: "cloudSyncSettings",
  PUBLISH_ACTIVITY_LOG: "publishActivityLog",
  COLOR_PRESET: "colorPreset",
  AUTH_SESSION: "authSession",
  A2HS_DISMISSED: "a2hsDismissed",
  // Tier 6 — coach-to-player features
  MOTD: "motd",
  PLAYER_READY: "playerReady",
  PLAYER_PORTAL_BRANDING: "playerPortalBranding",
  PLAYER_QUIZ_RESULTS: "playerQuizResults",
  PLAYER_QUIZ_DRAFT: "playerQuizDraft",
  PLAYER_QUIZ_SETTINGS: "playerQuizSettings",
  PLAYER_QUIZ_SOURCE_SETTINGS: "playerQuizSourceSettings",
  QUIZ_ASSIGNMENT_TEMPLATES: "quizAssignmentTemplates",
  PLAYER_GAME_PLAN_QUIZ: "playerGamePlanQuiz",
  PLAYER_SIGNAL_GAME_SETTINGS: "playerSignalGameSettings",
  PLAYER_PUBLISH_STATUS: "playerPublishStatus",
  SIGNALS: "signals",
  PLAYER_REWARD_EVENTS: "playerRewardEvents",
  PLAYER_HELMET_STICKER_TYPES: "playerHelmetStickerTypes",
  PLAYER_HELMET_STICKERS: "playerHelmetStickers",
  PLAYER_LEADERBOARD_REMOTE: "playerLeaderboardRemote",
  PLAYER_RELEASE_STATE: "playerReleaseState",
  PLAYER_DEVICE_OWNER: "playerDeviceOwner",
  DIAGRAM_UPLOAD_QUEUE: "diagramUploadQueue",
  CLIP_UPLOAD_QUEUE: "clipUploadQueue",
  LEGACY_CLIP_MIGRATION_CONTINUATION: "legacyClipMigrationContinuation",
  GAME_WEEK_ARCHIVE: "gameWeekArchive",
  GAME_WEEK_LOCAL_ARCHIVE: "gameWeekLocalArchive",
  TENDENCIES_REPORTS: "tendenciesReports",
  FIRST_USE_DISMISSED: "firstUseDismissed",
  COACH_GRADING_TEST: "coachGradingTest",
  DARK_MODE_TEST: "darkModeTest",
};

// A player release is a server-issued projection, not a browser backup. These
// are the only shared values a player refresh may replace. Everything else is
// either coach-only or player/device-private and is scrubbed or preserved by
// replacePlayerReleaseData() below.
const PLAYER_RELEASE_REMOTE_STORAGE_KEYS = new Set([
  STORAGE_KEYS.SAVED_SCRIPTS,
  STORAGE_KEYS.TEAM_NAME,
  STORAGE_KEYS.MOTD,
  STORAGE_KEYS.PLAYER_PORTAL_BRANDING,
  STORAGE_KEYS.PLAYER_QUIZ_SETTINGS,
  STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS,
  STORAGE_KEYS.PLAYER_GAME_PLAN_QUIZ,
  STORAGE_KEYS.PLAYER_SIGNAL_GAME_SETTINGS,
  STORAGE_KEYS.PLAYER_PUBLISH_STATUS,
  STORAGE_KEYS.PLAYER_HELMET_STICKER_TYPES,
  STORAGE_KEYS.SIGNALS,
  STORAGE_KEYS.PLAYER_RELEASE_STATE,
]);

const PLAYER_DEVICE_PRIVATE_STORAGE_KEYS = new Set([
  STORAGE_KEYS.PLAYER_READY,
  STORAGE_KEYS.PLAYER_QUIZ_RESULTS,
  STORAGE_KEYS.PLAYER_QUIZ_DRAFT,
  STORAGE_KEYS.PLAYER_REWARD_EVENTS,
  STORAGE_KEYS.PLAYER_HELMET_STICKERS,
  STORAGE_KEYS.PLAYER_LEADERBOARD_REMOTE,
]);

function _playerDeviceOwnerIdentity(user) {
  if (String(user?.role || "") !== "player") return null;
  const teamId = String(user.teamId || "").trim();
  const subject = String(user.d1UserId || user.username || "").trim();
  return teamId && subject ? { owner: `${teamId}:${subject}`, teamId } : null;
}

// A player release is a distinct local data product. Keep its projected
// values under a private browser prefix so signing in as a player on a shared
// coach device cannot overwrite the editable coach workspace. The public
// storageManager API routes only allow-listed release fields to this prefix
// while the authenticated role is player.
const PLAYER_RELEASE_STORAGE_PREFIX = "_bcPlayerRelease:";

function _isPlayerStorageRuntime() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return user?.role === "player";
}

function _isPlayerReleaseStorageActive(key) {
  return Boolean(_isPlayerStorageRuntime() && PLAYER_RELEASE_REMOTE_STORAGE_KEYS.has(key));
}

function _localStorageKeyFor(key) {
  if (_isPlayerReleaseStorageActive(key)) return `${PLAYER_RELEASE_STORAGE_PREFIX}${key}`;
  if (_isPlayerStorageRuntime() || key === STORAGE_KEYS.AUTH_SESSION) return key;
  return window.workspaceScope?.key(key) ?? key;
}

function _clearPlayerReleaseStorageValues() {
  PLAYER_RELEASE_REMOTE_STORAGE_KEYS.forEach((key) => {
    localStorage.removeItem(`${PLAYER_RELEASE_STORAGE_PREFIX}${key}`);
  });
}

function _storageKeysForCurrentRole(includePlayerPrivate = false) {
  if (!_isPlayerStorageRuntime()) return Object.values(STORAGE_KEYS);
  const keys = [...PLAYER_RELEASE_REMOTE_STORAGE_KEYS];
  if (includePlayerPrivate) keys.push(...PLAYER_DEVICE_PRIVATE_STORAGE_KEYS);
  return [...new Set(keys)];
}

// Browser recovery snapshots must not copy credentials, drafts, queues, or a
// specific player's progress to another device. The next architecture phase
// replaces the whole snapshot with immutable team revisions; this list closes
// the most harmful leakage in the transitional format immediately.
const TEAM_BACKUP_EXCLUDED_KEYS = new Set([
  STORAGE_KEYS.AUTH_SESSION,
  STORAGE_KEYS.CLOUD_SYNC_SETTINGS,
  STORAGE_KEYS.PUBLISH_ACTIVITY_LOG,
  STORAGE_KEYS.PLAYER_RELEASE_STATE,
  STORAGE_KEYS.PLAYER_GAME_PLAN_QUIZ,
  STORAGE_KEYS.PLAYER_DEVICE_OWNER,
  STORAGE_KEYS.SCRIPT_DRAFT,
  STORAGE_KEYS.WRISTBAND_DRAFT,
  STORAGE_KEYS.CALLSHEET_DRAFT,
  STORAGE_KEYS.TENDENCIES_DRAFT,
  STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE,
  STORAGE_KEYS.DIAGRAM_UPLOAD_QUEUE,
  STORAGE_KEYS.CLIP_UPLOAD_QUEUE,
  STORAGE_KEYS.LEGACY_CLIP_MIGRATION_CONTINUATION,
  STORAGE_KEYS.PLAYER_READY,
  STORAGE_KEYS.PLAYER_QUIZ_RESULTS,
  STORAGE_KEYS.PLAYER_QUIZ_DRAFT,
  STORAGE_KEYS.PLAYER_REWARD_EVENTS,
  STORAGE_KEYS.PLAYER_HELMET_STICKERS,
  STORAGE_KEYS.PLAYER_LEADERBOARD_REMOTE,
  STORAGE_KEYS.CALLSHEET_COLLAPSED,
  STORAGE_KEYS.CALLSHEET_QUICK_ACTIONS_OPEN,
  STORAGE_KEYS.PAGE_HELP_OPEN,
  STORAGE_KEYS.MOBILE_COACH_LOCK,
  STORAGE_KEYS.CS_SCOUTING_OVERLAY,
  STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED,
  STORAGE_KEYS.FIRST_USE_DISMISSED,
  STORAGE_KEYS.LAST_ACTIVE_TAB,
  STORAGE_KEYS.THEME,
  STORAGE_KEYS.VISION_MODE,
  STORAGE_KEYS.COLOR_PRESET,
  STORAGE_KEYS.A2HS_DISMISSED,
]);

const MIGRATIONS = {
  // Example: version 1 → 2 migration (no-op, initial schema)
  // 2: () => { /* transform data from v1 → v2 */ },
  3: () => {
    const raw = localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
    const stored = safeJSONParse(raw, null);
    if (!Array.isArray(stored)) return;
    const changed = ensurePlaybookPlayIds(stored);
    if (changed > 0) {
      localStorage.setItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK), JSON.stringify(stored));
    }
  },
};

function _isPlainStorageObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const BACKUP_ARRAY_KEYS = new Set([
  STORAGE_KEYS.PLAYBOOK,
  STORAGE_KEYS.SAVED_SCRIPTS,
  STORAGE_KEYS.SAVED_WRISTBANDS,
  STORAGE_KEYS.WRISTBAND_TEMPLATES,
  STORAGE_KEYS.PERIOD_TEMPLATES,
  STORAGE_KEYS.SCRIPT_TEMPLATES,
  STORAGE_KEYS.CALLSHEET_TEMPLATES,
  STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY,
  STORAGE_KEYS.CALLSHEET_COLLAPSED,
  STORAGE_KEYS.CALLSHEET_SNAPSHOTS,
  STORAGE_KEYS.DEFENSIVE_TENDENCIES,
  STORAGE_KEYS.INSTALLATION_TEMPLATES,
  STORAGE_KEYS.SCHEDULE,
  STORAGE_KEYS.WRISTBAND_SORT_CRITERIA,
  STORAGE_KEYS.WRISTBAND_FAVORITES,
  STORAGE_KEYS.WRISTBAND_RECENT_PLAYS,
  STORAGE_KEYS.TEAM_ROSTER,
  STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES,
  STORAGE_KEYS.TEAM_SWAP_GROUPS,
  STORAGE_KEYS.GAME_PLAN_SNAPSHOTS,
  STORAGE_KEYS.GAME_PLAN_TEMPLATES,
  STORAGE_KEYS.PLAYER_QUIZ_RESULTS,
  STORAGE_KEYS.PLAYER_REWARD_EVENTS,
  STORAGE_KEYS.PLAYER_HELMET_STICKER_TYPES,
  STORAGE_KEYS.PLAYER_HELMET_STICKERS,
  STORAGE_KEYS.QUIZ_ASSIGNMENT_TEMPLATES,
  STORAGE_KEYS.SIGNALS,
  STORAGE_KEYS.GAME_WEEK_ARCHIVE,
  STORAGE_KEYS.TENDENCIES_REPORTS,
]);

const BACKUP_OBJECT_KEYS = new Set([
  STORAGE_KEYS.SORT_PRESETS,
  STORAGE_KEYS.CUSTOM_SORT_ORDERS,
  STORAGE_KEYS.SCRIPT_CUSTOM_SORT_ORDERS,
  STORAGE_KEYS.CALL_SHEET,
  STORAGE_KEYS.CALL_SHEET_SETTINGS,
  STORAGE_KEYS.COLUMN_VISIBILITY,
  STORAGE_KEYS.PLAYBOOK_STATE,
  STORAGE_KEYS.SCRIPT_DISPLAY_OPTIONS,
  STORAGE_KEYS.PLAY_READINESS,
  STORAGE_KEYS.SCRIPT_DRAFT,
  STORAGE_KEYS.WRISTBAND_DRAFT,
  STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS,
  STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS,
  STORAGE_KEYS.CALLSHEET_DRAFT,
  STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER,
  STORAGE_KEYS.CALLSHEET_NOTES,
  STORAGE_KEYS.CALLSHEET_TARGETS,
  STORAGE_KEYS.PAGE_HELP_OPEN,
  STORAGE_KEYS.TENDENCIES_DRAFT,
  STORAGE_KEYS.TENDENCIES_SETTINGS,
  STORAGE_KEYS.GAME_WEEK,
  STORAGE_KEYS.INSTALLATION,
  STORAGE_KEYS.PLAY_COLLECTIONS,
  STORAGE_KEYS.CALLSHEET_CONSTRAINTS,
  STORAGE_KEYS.OB_PLAY_RATINGS,
  STORAGE_KEYS.GAME_PLAN_TAGS,
  STORAGE_KEYS.PRINT_STUDIO_SETTINGS,
  STORAGE_KEYS.PRESENTATION_SETUP,
  STORAGE_KEYS.WRISTBAND_LOGO_CARD,
  STORAGE_KEYS.TEAM_ASSIGNMENT_LABELS,
  STORAGE_KEYS.TEAM_SETTINGS_COLLAPSED,
  STORAGE_KEYS.GAME_PLAN_BOARDS,
  STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS,
  STORAGE_KEYS.CLOUD_SYNC_SETTINGS,
  STORAGE_KEYS.AUTH_SESSION,
  STORAGE_KEYS.PLAYER_READY,
  STORAGE_KEYS.PLAYER_PORTAL_BRANDING,
  STORAGE_KEYS.PLAYER_QUIZ_DRAFT,
  STORAGE_KEYS.PLAYER_QUIZ_SETTINGS,
  STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS,
  STORAGE_KEYS.PLAYER_GAME_PLAN_QUIZ,
  STORAGE_KEYS.PLAYER_SIGNAL_GAME_SETTINGS,
  STORAGE_KEYS.PLAYER_PUBLISH_STATUS,
  STORAGE_KEYS.PLAYER_LEADERBOARD_REMOTE,
]);

const BACKUP_BOOLEAN_KEYS = new Set([
  STORAGE_KEYS.CALLSHEET_QUICK_ACTIONS_OPEN,
  STORAGE_KEYS.MOBILE_COACH_LOCK,
  STORAGE_KEYS.CS_SCOUTING_OVERLAY,
  STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED,
  STORAGE_KEYS.FIRST_USE_DISMISSED,
]);

const BACKUP_STRING_KEYS = new Set([
  STORAGE_KEYS.SCRIPT_CONTROLS_MODE,
  STORAGE_KEYS.LAST_ACTIVE_TAB,
  STORAGE_KEYS.THEME,
  STORAGE_KEYS.VISION_MODE,
  STORAGE_KEYS.TEAM_NAME,
  STORAGE_KEYS.COLOR_PRESET,
  STORAGE_KEYS.MOTD,
]);

const BACKUP_NUMBER_KEYS = new Set([
  STORAGE_KEYS.A2HS_DISMISSED,
]);

function _restoreWarning(warnings, message) {
  if (Array.isArray(warnings) && !warnings.includes(message)) {
    warnings.push(message);
  }
}

function _normalizeRestoredArrayValue(key, value, warnings) {
  if (Array.isArray(value)) {
    if (key === STORAGE_KEYS.PLAYBOOK) {
      const playsOnly = value.filter((item) => _isPlainStorageObject(item));
      if (playsOnly.length !== value.length) {
        _restoreWarning(
          warnings,
          `${key} contained invalid play records that will be skipped.`,
        );
      }
      return playsOnly;
    }
    return value;
  }

  if (
    _isPlainStorageObject(value) &&
    (
      key === STORAGE_KEYS.SAVED_SCRIPTS ||
      key === STORAGE_KEYS.SAVED_WRISTBANDS ||
      key === STORAGE_KEYS.WRISTBAND_TEMPLATES ||
      key === STORAGE_KEYS.SCRIPT_TEMPLATES ||
      key === STORAGE_KEYS.GAME_PLAN_TEMPLATES
    )
  ) {
    _restoreWarning(warnings, `${key} used legacy object storage and will be converted.`);
    return Object.values(value);
  }

  _restoreWarning(warnings, `${key} was not an array and will be reset.`);
  return [];
}

function normalizeBackupValueForRestore(key, value, warnings = []) {
  if (value === undefined) return { value, repaired: false };

  if (BACKUP_ARRAY_KEYS.has(key)) {
    const normalized = _normalizeRestoredArrayValue(key, value, warnings);
    return { value: normalized, repaired: normalized !== value };
  }

  if (BACKUP_OBJECT_KEYS.has(key)) {
    if (_isPlainStorageObject(value)) return { value, repaired: false };
    _restoreWarning(warnings, `${key} was not an object and will be reset.`);
    return { value: {}, repaired: true };
  }

  if (BACKUP_BOOLEAN_KEYS.has(key)) {
    if (typeof value === "boolean") return { value, repaired: false };
    if (value === "true" || value === 1 || value === "1") {
      _restoreWarning(warnings, `${key} was normalized to a boolean.`);
      return { value: true, repaired: true };
    }
    if (value === "false" || value === 0 || value === "0" || value === null) {
      _restoreWarning(warnings, `${key} was normalized to a boolean.`);
      return { value: false, repaired: true };
    }
    _restoreWarning(warnings, `${key} was not a boolean and will be reset.`);
    return { value: false, repaired: true };
  }

  if (BACKUP_NUMBER_KEYS.has(key)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return { value, repaired: false };
    }
    const numeric = Number(value || 0);
    if (Number.isFinite(numeric)) {
      _restoreWarning(warnings, `${key} was normalized to a number.`);
      return { value: numeric, repaired: true };
    }
    _restoreWarning(warnings, `${key} was not a number and will be reset.`);
    return { value: 0, repaired: true };
  }

  if (BACKUP_STRING_KEYS.has(key)) {
    if (typeof value === "string") return { value, repaired: false };
    _restoreWarning(warnings, `${key} was normalized to text.`);
    return { value: value == null ? "" : String(value), repaired: true };
  }

  return { value, repaired: false };
}

function validateBackupPayload(backup) {
  const result = {
    valid: true,
    errors: [],
    warnings: [],
    itemCount: 0,
    imageCount: 0,
    exportDate: backup && backup.exportDate ? backup.exportDate : "",
  };

  if (!backup || typeof backup !== "object" || Array.isArray(backup)) {
    result.valid = false;
    result.errors.push("Backup must be a JSON object.");
    return result;
  }

  const knownKeys = Object.values(STORAGE_KEYS);
  knownKeys.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(backup, key)) return;
    const value = backup[key];
    if (value === undefined) return;
    result.itemCount += 1;
    let parsedValue = value;
    if (typeof value === "string") {
      try {
        parsedValue = JSON.parse(value);
      } catch (err) {
        result.valid = false;
        result.errors.push(`${key} is not valid JSON.`);
        parsedValue = undefined;
      }
    } else {
      try {
        JSON.stringify(value);
      } catch (_err) {
        result.valid = false;
        result.errors.push(`${key} cannot be serialized.`);
        parsedValue = undefined;
      }
    }

    if (parsedValue === undefined) return;

    try {
      const beforeWarnings = result.warnings.length;
      normalizeBackupValueForRestore(key, parsedValue, result.warnings);
      if (result.warnings.length > beforeWarnings) {
        result.warnings.push(`${key} will be normalized during restore.`);
      }
    } catch (_err) {
      result.valid = false;
      result.errors.push(`${key} could not be normalized.`);
    }
  });

  if (Object.prototype.hasOwnProperty.call(backup, "playImages")) {
    const imageMap = backup.playImages;
    if (!imageMap || typeof imageMap !== "object" || Array.isArray(imageMap)) {
      result.valid = false;
      result.errors.push("playImages must be an object.");
    } else {
      const imageEntries = Object.entries(imageMap);
      result.imageCount = imageEntries.length;
      const invalidImage = imageEntries
        .slice(0, 50)
        .find(([, value]) => typeof value !== "string" || !value.startsWith("data:image/"));
      if (invalidImage) {
        result.valid = false;
        result.errors.push("playImages contains a non-image data URL.");
      }
    }
  }

  if (result.itemCount === 0 && result.imageCount === 0) {
    result.valid = false;
    result.errors.push("No BCOffense data was found in the backup.");
  }

  if (!backup.version) {
    result.warnings.push("Backup does not include a storage version.");
  }
  if (backup.exportDate && Number.isNaN(new Date(backup.exportDate).getTime())) {
    result.warnings.push("Backup export date could not be read.");
  }

  return result;
}

function runMigrations() {
  const versionKey = _localStorageKeyFor("_storageVersion");
  const saved = parseInt(localStorage.getItem(versionKey) || "0", 10);
  if (saved >= STORAGE_VERSION) return true;
  _storageAssertWriteReady();
  for (let v = saved + 1; v <= STORAGE_VERSION; v++) {
    try {
      if (typeof MIGRATIONS[v] === "function") {
        MIGRATIONS[v]();
        console.debug(`Storage migration v${v} applied`);
      }
      localStorage.setItem(versionKey, String(v));
    } catch (e) {
      console.error(`Storage migration v${v} failed:`, e);
      return false;
    }
  }
  return true;
}

// ── LZ-String compression helpers ─────────────────────────────────────────
// Values written to localStorage are LZ-compressed and prefixed with "LZS:"
// so that existing uncompressed values can still be read without errors.
const _LZS_PREFIX = "LZS:";

function _lzsCompress(jsonString) {
  if (typeof LZString === "undefined") return jsonString;
  try {
    return _LZS_PREFIX + LZString.compressToUTF16(jsonString);
  } catch (e) {
    return jsonString;
  }
}

function _lzsDecompress(raw) {
  if (!raw) return raw;
  if (typeof LZString === "undefined") return raw;
  if (!raw.startsWith(_LZS_PREFIX)) return raw; // legacy uncompressed value
  try {
    return LZString.decompressFromUTF16(raw.slice(_LZS_PREFIX.length));
  } catch (e) {
    return raw; // graceful fallback — parse will fail safely downstream
  }
}

function _isLzsEncoded(raw) {
  return typeof raw === "string" && raw.startsWith(_LZS_PREFIX);
}

function _storageByteSize(value) {
  return new Blob([value || ""]).size;
}

function _parseStoredJson(raw, fallback = null) {
  if (raw === null || raw === undefined) return fallback;
  return safeJSONParse(_lzsDecompress(raw), fallback);
}

function _storedJsonValue(value) {
  return _lzsCompress(JSON.stringify(value));
}

function _isDraftStorageKey(key) {
  return (
    key === STORAGE_KEYS.SCRIPT_DRAFT ||
    key === STORAGE_KEYS.WRISTBAND_DRAFT ||
    key === STORAGE_KEYS.CALLSHEET_DRAFT ||
    key === STORAGE_KEYS.TENDENCIES_DRAFT
  );
}
// ──────────────────────────────────────────────────────────────────────────

// ── IndexedDB Playbook Storage ─────────────────────────────────────────────
// The playbook array is the single largest localStorage consumer (~1-2 MB).
// Moving it to IndexedDB removes it from the 5 MB quota entirely, with a
// transparent localStorage fallback for private browsing or IDB errors.

const _PB_DB_NAME = window.workspaceScope?.databaseName("bcoffense-playbook") || "bcoffense-playbook";
const _PB_DB_VERSION = 1;
const _PB_STORE = "playbook";
const _PB_KEY = "current";
let _pbDbPromise = null;
// Browsers may delete a site's saved data under storage pressure (Safari also
// after a week without a visit). Ask once for persistent storage so unsent
// diagrams, videos and drafts are not evicted; remember the answer so the
// Storage Information screen can tell the coach where they stand.
let _durableStorageStatus = { state: "unknown", persisted: false, checkedAt: "", quotaBytes: 0, usageBytes: 0 };

async function ensureDurableBrowserStorage() {
  const storage = typeof navigator !== "undefined" ? navigator.storage : null;
  if (!storage || typeof storage.persist !== "function") {
    _durableStorageStatus = { ..._durableStorageStatus, state: "unsupported", checkedAt: new Date().toISOString() };
    return _durableStorageStatus;
  }
  try {
    let persisted = typeof storage.persisted === "function" ? await storage.persisted() : false;
    if (!persisted) persisted = await storage.persist();
    const estimate = typeof storage.estimate === "function" ? await storage.estimate().catch(() => ({})) : {};
    _durableStorageStatus = {
      state: persisted ? "persistent" : "best-effort",
      persisted: Boolean(persisted),
      checkedAt: new Date().toISOString(),
      quotaBytes: Number(estimate?.quota || 0),
      usageBytes: Number(estimate?.usage || 0),
    };
  } catch (error) {
    console.warn("Persistent storage could not be requested:", error);
    _durableStorageStatus = { ..._durableStorageStatus, state: "unknown", checkedAt: new Date().toISOString() };
  }
  return _durableStorageStatus;
}

function getDurableStorageStatus() {
  return { ..._durableStorageStatus };
}

let _pbEstimatedBytes = 0; // cached byte size for getStorageInfo()

// A normal team workspace is deliberately kept in the existing browser
// stores. Its small pending-sync journal is different: it is device-only,
// must not enter a portable backup, and needs a true cross-tab mutation
// boundary. localStorage offers no compare-and-swap operation, so two tabs
// updating one JSON map can lose an otherwise durable retry intent. Keep one
// independently transactioned record per team in this tiny IndexedDB database
// instead. It is intentionally separate from the playbook database so this
// safety upgrade cannot block or migrate the large editor store.
const _WORKSPACE_SYNC_LEDGER_STORE = window.workspaceRecoveryLedger.config.pendingStore;
const _WORKSPACE_SYNC_LEDGER_META_STORE = window.workspaceRecoveryLedger.config.metadataStore;
const _WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY = "legacy-map-v1-migrated";
const _SEASON_TRANSITION_KEY_PREFIX = window.workspaceRecoveryLedger.config.transitionPrefix;
const _SEASON_COMPLETED_KEY_PREFIX = "completed-season-transition-v1:";
const _SEASON_IMPORT_KEY_PREFIX = window.workspaceRecoveryLedger.config.importPrefix;
const _SEASON_VIDEO_COPY_KEY_PREFIX = window.workspaceRecoveryLedger.config.videoCopyPrefix;
const _BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX = window.workspaceRecoveryLedger.config.blockedEditorPrefix;
const _BLOCKED_EDITOR_EVIDENCE_MAX_RECORDS = 100;
const _BLOCKED_EDITOR_EVIDENCE_MAX_BYTES = 25 * 1024 * 1024;
let _blockedEditorEvidenceAuthGeneration = 0;
window.addEventListener("bc-auth-context-changed", () => {
  _blockedEditorEvidenceAuthGeneration += 1;
});

// Player releases use a separate IDB database from the editable coach
// workspace. A player-facing active pointer is advanced only after its exact
// server revision has been staged, so a shared device can never interpret the
// coach database's `current` record as a player release.
const _PLAYER_RELEASE_DB_NAME = "bcoffense-player-release";
const _PLAYER_RELEASE_DB_VERSION = 1;
const _PLAYER_RELEASE_STORE = "releases";
let _playerReleaseDbPromise = null;

function _openPlaybookDB() {
  if (_pbDbPromise) return _pbDbPromise;
  _pbDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not available"));
      return;
    }
    const req = indexedDB.open(_PB_DB_NAME, _PB_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(_PB_STORE)) {
        db.createObjectStore(_PB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
  return _pbDbPromise;
}

function _normalizeWorkspaceSyncLedgerTeamId(value) {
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

function _openWorkspaceSyncLedgerDB() {
  return window.workspaceRecoveryLedger.open();
}

function _workspaceSyncLedgerError(message, cause = null) {
  const err = new Error(message);
  err.code = "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE";
  if (cause) err.cause = cause;
  return err;
}

function _workspaceSyncLedgerClone(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_err) {
    return null;
  }
}

function _workspaceSyncLedgerStoredRecord(value) {
  if (value === undefined) return null;
  const record = _workspaceSyncLedgerClone(value);
  if (!record) throw new Error("The pending team-sync journal record is invalid.");
  return record;
}

const _WORKSPACE_ANNOUNCEMENT_PREFIX = "workspace-announcement-v1:";
const _WORKSPACE_ANNOUNCEMENT_LEGACY_KEY = window.workspaceRecoveryLedger.config.legacyAnnouncementKey;
let _workspaceAnnouncementCache = null;
let _workspaceAnnouncementCacheEpoch = 0;

function _workspaceAnnouncementOwner() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (!["admin", "coach", "assistant_coach"].includes(user?.role) ||
      (user.managedCoach === true && !(Array.isArray(user.permissions) &&
        user.permissions.includes("feature:edit_workspace")))) return null;
  const teamId = _normalizeWorkspaceSyncLedgerTeamId(user.teamId);
  const actor = String(user.d1UserId || user.username || "").trim();
  const origin = window.workspaceScope?.origin;
  if (!teamId || !actor || (origin && origin.teamId !== teamId)) return null;
  return {
    teamId,
    identity: JSON.stringify([teamId, origin?.seasonId ?? null, actor, user.role,
      user.loginAt || user.expiresAt || "", user.managedCoach === true, _blockedEditorEvidenceAuthGeneration]),
  };
}

function _assertWorkspaceAnnouncementOwner(owner) {
  if (!owner || _workspaceAnnouncementOwner()?.identity !== owner.identity) {
    throw new Error("The team session changed while checking the announcement.");
  }
}

function _workspaceAnnouncementLegacyValue(record, owner) {
  if (record === undefined) return null;
  if (!record || record.key !== _WORKSPACE_ANNOUNCEMENT_LEGACY_KEY ||
      typeof record.encodedAnnouncement !== "string" ||
      (record.encodedSettings !== null && typeof record.encodedSettings !== "string")) {
    throw new Error("The legacy team announcement migration record is invalid.");
  }
  const settings = _parseStoredJson(record.encodedSettings, null);
  if (settings?.workspaceTeamId !== owner.teamId) return null;
  const encoded = _lzsDecompress(record.encodedAnnouncement);
  const value = typeof encoded === "string" ? JSON.parse(encoded) : null;
  if (typeof value !== "string") throw new Error("The old announcement could not be read reliably.");
  return value;
}

function _workspaceAnnouncementStoredValue(record, legacyRecord, key, owner) {
  if (record === undefined) return _workspaceAnnouncementLegacyValue(legacyRecord, owner);
  if (!record || record.key !== key || (record.value !== null && typeof record.value !== "string")) {
    throw new Error("The saved team announcement is invalid.");
  }
  return record.value;
}

async function _readWorkspaceAnnouncement(owner) {
  const db = await _openWorkspaceSyncLedgerDB();
  _assertWorkspaceAnnouncementOwner(owner);
  const key = _WORKSPACE_ANNOUNCEMENT_PREFIX + owner.teamId;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(_WORKSPACE_SYNC_LEDGER_META_STORE, "readonly");
    const metadata = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
    const legacy = metadata.get(_WORKSPACE_ANNOUNCEMENT_LEGACY_KEY);
    const request = metadata.get(key);
    let value;
    let failure;
    request.onsuccess = () => {
      try {
        _assertWorkspaceAnnouncementOwner(owner);
        value = _workspaceAnnouncementStoredValue(request.result, legacy.result, key, owner);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure || tx.error || new Error("The team announcement could not be read."));
  });
}

function _cacheWorkspaceAnnouncement(owner, value) {
  if (_workspaceAnnouncementOwner()?.identity !== owner.identity) return;
  _workspaceAnnouncementCacheEpoch += 1;
  _workspaceAnnouncementCache = { identity: owner.identity, value };
}

function _openWorkspaceAnnouncementTransaction(db) {
  const stores = [_WORKSPACE_SYNC_LEDGER_META_STORE, _WORKSPACE_SYNC_LEDGER_STORE];
  try {
    return db.transaction(stores, "readwrite", { durability: "strict" });
  } catch (error) {
    if (error.name !== "TypeError" && error.name !== "NotSupportedError") throw error;
    return db.transaction(stores, "readwrite");
  }
}

async function _mutateWorkspaceAnnouncement(owner, mutate, assertReady = null) {
  const db = await _openWorkspaceSyncLedgerDB();
  _assertWorkspaceAnnouncementOwner(owner);
  if (assertReady) assertReady();
  const key = _WORKSPACE_ANNOUNCEMENT_PREFIX + owner.teamId;
  return new Promise((resolve, reject) => {
    const tx = _openWorkspaceAnnouncementTransaction(db);
    const metadata = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
    const journal = tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE);
    const legacy = metadata.get(_WORKSPACE_ANNOUNCEMENT_LEGACY_KEY);
    const stored = metadata.get(key);
    const pending = journal.get(owner.teamId);
    let remaining = 2;
    let result;
    let value;
    let failure;
    const completeRead = () => {
      if (--remaining) return;
      try {
        _assertWorkspaceAnnouncementOwner(owner);
        if (assertReady) assertReady();
        value = _workspaceAnnouncementStoredValue(stored.result, legacy.result, key, owner);
        const existing = _workspaceSyncLedgerStoredRecord(pending.result);
        result = mutate(value, existing);
        if (Object.hasOwn(result, "announcement")) {
          value = result.announcement;
          metadata.put({ key, value });
        }
        if (Object.hasOwn(result, "pending")) journal.put(result.pending);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    stored.onsuccess = completeRead;
    pending.onsuccess = completeRead;
    tx.oncomplete = () => {
      _cacheWorkspaceAnnouncement(owner, value);
      resolve(result);
    };
    tx.onabort = () => reject(failure || tx.error || new Error("The team announcement could not be saved."));
  });
}

async function _getWorkspaceSyncLedgerRecord(teamId) {
  const normalizedTeamId = _normalizeWorkspaceSyncLedgerTeamId(teamId);
  if (!normalizedTeamId) return null;
  try {
    const db = await _openWorkspaceSyncLedgerDB();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(_WORKSPACE_SYNC_LEDGER_STORE, "readonly")
        .objectStore(_WORKSPACE_SYNC_LEDGER_STORE)
        .get(normalizedTeamId);
      request.onsuccess = () => {
        try {
          resolve(_workspaceSyncLedgerStoredRecord(request.result));
        } catch (err) {
          reject(err);
        }
      };
      request.onerror = () => reject(request.error || new Error("Could not read the pending team-sync journal."));
    });
  } catch (err) {
    throw _workspaceSyncLedgerError("This browser could not protect the pending team-sync journal.", err);
  }
}

async function _mutateWorkspaceSyncLedgerRecord(teamId, mutate) {
  const normalizedTeamId = _normalizeWorkspaceSyncLedgerTeamId(teamId);
  if (!normalizedTeamId || typeof mutate !== "function") return null;
  try {
    const db = await _openWorkspaceSyncLedgerDB();
    return await new Promise((resolve, reject) => {
      let result = null;
      let mutationError = null;
      const tx = db.transaction(_WORKSPACE_SYNC_LEDGER_STORE, "readwrite");
      const store = tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE);
      const request = store.get(normalizedTeamId);
      request.onsuccess = () => {
        try {
          const current = _workspaceSyncLedgerStoredRecord(request.result);
          const next = mutate(current);
          if (next === null || next === undefined) {
            store.delete(normalizedTeamId);
            result = null;
            return;
          }
          const normalized = _workspaceSyncLedgerClone(next);
          if (!normalized) throw new Error("Pending team-sync journal data is invalid.");
          result = { ...normalized, teamId: normalizedTeamId };
          store.put(result);
        } catch (err) {
          mutationError = err;
          try { tx.abort(); } catch (_abortErr) { /* transaction will report its failure */ }
        }
      };
      request.onerror = () => {
        mutationError = request.error || new Error("Could not read the pending team-sync journal.");
        try { tx.abort(); } catch (_abortErr) { /* transaction will report its failure */ }
      };
      tx.oncomplete = () => resolve(_workspaceSyncLedgerClone(result));
      tx.onerror = () => reject(mutationError || tx.error || new Error("Could not update the pending team-sync journal."));
      tx.onabort = () => reject(mutationError || tx.error || new Error("Could not update the pending team-sync journal."));
    });
  } catch (err) {
    throw _workspaceSyncLedgerError("This browser could not protect the pending team-sync journal.", err);
  }
}

// v1 kept every team's retry intent inside cloudSyncSettings. Copy those
// records once into the transactional ledger before new writes begin. The
// migration marker lives in the same IndexedDB transaction, so a later clean
// publish cannot resurrect an old map entry after it has been consumed.
async function _migrateWorkspaceSyncLedgerRecords(legacyRecords = []) {
  const rawCandidates = Array.isArray(legacyRecords)
    ? legacyRecords
      .map((record) => _workspaceSyncLedgerClone(record))
      .filter((record) => _normalizeWorkspaceSyncLedgerTeamId(record?.teamId))
    : [];
  const candidatesByTeam = new Map();
  rawCandidates.forEach((record) => {
    const teamId = _normalizeWorkspaceSyncLedgerTeamId(record.teamId);
    if (teamId && !candidatesByTeam.has(teamId)) candidatesByTeam.set(teamId, { ...record, teamId });
  });
  const candidates = [...candidatesByTeam.values()];
  try {
    const db = await _openWorkspaceSyncLedgerDB();
    return await new Promise((resolve, reject) => {
      let migrated = false;
      let migrationError = null;
      const tx = db.transaction(
        [_WORKSPACE_SYNC_LEDGER_STORE, _WORKSPACE_SYNC_LEDGER_META_STORE],
        "readwrite",
      );
      const intents = tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE);
      const metadata = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
      const marker = metadata.get(_WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY);
      marker.onsuccess = () => {
        if (marker.result) return;
        if (!candidates.length) {
          metadata.put({ key: _WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY, migratedAt: new Date().toISOString() });
          migrated = true;
          return;
        }
        let remaining = candidates.length;
        candidates.forEach((candidate) => {
          const teamId = _normalizeWorkspaceSyncLedgerTeamId(candidate.teamId);
          const current = intents.get(teamId);
          current.onsuccess = () => {
            if (!current.result) intents.put({ ...candidate, teamId });
            remaining -= 1;
            if (remaining === 0) {
              metadata.put({ key: _WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY, migratedAt: new Date().toISOString() });
              migrated = true;
            }
          };
          current.onerror = () => {
            migrationError = current.error || new Error("Could not migrate the pending team-sync journal.");
            try { tx.abort(); } catch (_abortErr) { /* transaction will report its failure */ }
          };
        });
      };
      marker.onerror = () => {
        migrationError = marker.error || new Error("Could not read the pending team-sync journal migration.");
        try { tx.abort(); } catch (_abortErr) { /* transaction will report its failure */ }
      };
      tx.oncomplete = () => resolve({ migrated });
      tx.onerror = () => reject(migrationError || tx.error || new Error("Could not migrate the pending team-sync journal."));
      tx.onabort = () => reject(migrationError || tx.error || new Error("Could not migrate the pending team-sync journal."));
    });
  } catch (err) {
    throw _workspaceSyncLedgerError("This browser could not migrate the pending team-sync journal.", err);
  }
}

function _seasonTransitionRequest(input) {
  const identifier = (value) => typeof value === "string" && value.length > 0 &&
    value.length <= 512 && value === value.trim() && !/[\u0000-\u001f\u007f/\\]/.test(value) &&
    !value.includes("..");
  const revision = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  const seasonName = (value) => typeof value === "string" && value.length > 0 &&
    value.length <= 200 && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
  const rosterId = (value) => typeof value === "string" && value.length > 0 && value === value.trim();
  if (!input || !identifier(input.teamId) || !identifier(input.actorId) ||
      _normalizeWorkspaceSyncLedgerTeamId(input.teamId) !== input.teamId ||
      !revision(input.expectedWorkspaceRevision) || !revision(input.expectedPlayerReleaseRevision) ||
      !Object.prototype.hasOwnProperty.call(input, "expectedSeasonId") ||
      (input.expectedSeasonId !== null && !rosterId(input.expectedSeasonId)) ||
      !seasonName(input.previousSeasonName) || !seasonName(input.nextSeasonName) ||
      (input.mediaPolicy !== undefined && input.mediaPolicy !== "preserve-and-reattach") ||
      !Array.isArray(input.selectedPlayerIds) || input.selectedPlayerIds.some((id) => !rosterId(id)) ||
      new Set(input.selectedPlayerIds).size !== input.selectedPlayerIds.length) {
    throw new Error("The season creation request is invalid.");
  }
  return {
    teamId: input.teamId,
    actorId: input.actorId,
    expectedWorkspaceRevision: input.expectedWorkspaceRevision,
    expectedPlayerReleaseRevision: input.expectedPlayerReleaseRevision,
    expectedSeasonId: input.expectedSeasonId,
    previousSeasonName: input.previousSeasonName,
    nextSeasonName: input.nextSeasonName,
    selectedPlayerIds: [...input.selectedPlayerIds].sort(),
    ...(input.mediaPolicy === undefined ? {} : { mediaPolicy: input.mediaPolicy }),
  };
}

function _seasonTransitionUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function _seasonTransitionReceipt(value, transitionId, expectedSeasonId) {
  if (!value || value.committed !== true || value.conflict !== false ||
      value.transitionId !== transitionId ||
      typeof value.previousSeasonId !== "string" || !value.previousSeasonId ||
      typeof value.nextSeasonId !== "string" || !value.nextSeasonId ||
      value.nextSeasonId === value.previousSeasonId ||
      (expectedSeasonId !== null && value.previousSeasonId !== expectedSeasonId) ||
      typeof value.workspace?.revision !== "string" || !/^[0-9a-f]{64}$/.test(value.workspace.revision) ||
      typeof value.playerRelease?.revision !== "string" || !/^[0-9a-f]{64}$/.test(value.playerRelease.revision)) {
    throw new Error("The season transition response is invalid. Keep this device and review the result.");
  }
  return {
    transitionId,
    previousSeasonId: value.previousSeasonId,
    nextSeasonId: value.nextSeasonId,
    workspaceRevision: value.workspace.revision,
    playerReleaseRevision: value.playerRelease.revision,
  };
}

function _seasonTransitionStoredRecord(record, teamId) {
  if (record === undefined) return null;
  if (!record || record.schema !== "bcoffense.season-transition-device/v1" ||
      record.key !== _SEASON_TRANSITION_KEY_PREFIX + teamId || record.teamId !== teamId ||
      !_seasonTransitionUuid(record.transitionId) ||
      !/^[0-9a-f]{32}$/.test(record.holdIntentId || "") ||
      !record.request || record.request.teamId !== teamId ||
      JSON.stringify(_seasonTransitionRequest(record.request)) !== JSON.stringify(record.request)) {
    throw new Error("The saved season transition is invalid. Keep this device for recovery.");
  }
  if (record.receipt !== null) {
    const receipt = record.receipt;
    const normalized = _seasonTransitionReceipt({
      committed: true, conflict: false, transitionId: receipt?.transitionId,
      previousSeasonId: receipt?.previousSeasonId, nextSeasonId: receipt?.nextSeasonId,
      workspace: { revision: receipt?.workspaceRevision },
      playerRelease: { revision: receipt?.playerReleaseRevision },
    }, record.transitionId, record.request.expectedSeasonId);
    if (JSON.stringify(normalized) !== JSON.stringify(receipt)) {
      throw new Error("The saved season transition receipt is invalid. Keep this device for recovery.");
    }
  }
  if (record.application !== undefined &&
      (!record.receipt || !record.application ||
       !["applying", "applied", "rollingBack", "rolledBack"].includes(record.application.phase) ||
       !record.application.snapshot || typeof record.application.snapshot !== "object" ||
       Array.isArray(record.application.snapshot) ||
       (["rollingBack", "rolledBack"].includes(record.application.phase) &&
        (!record.application.recoverySnapshot || typeof record.application.recoverySnapshot !== "object" ||
         Array.isArray(record.application.recoverySnapshot))))) {
    throw new Error("The saved season application is invalid. Keep this device for recovery.");
  }
  return record;
}

function _seasonImportStoredRecord(record, teamId) {
  if (record === undefined) return null;
  if (!record || record.schema !== "bcoffense.season-playbook-import/v1" ||
      record.key !== _SEASON_IMPORT_KEY_PREFIX + teamId || record.teamId !== teamId ||
      !_seasonTransitionUuid(record.importId) || !/^[0-9a-f]{32}$/.test(record.holdIntentId || "") ||
      typeof record.actorId !== "string" || !record.actorId ||
      typeof record.seasonId !== "string" || !record.seasonId ||
      typeof record.archivedSeasonId !== "string" || !record.archivedSeasonId ||
      !/^[0-9a-f]{64}$/.test(record.workspaceRevision || "") ||
      !/^[0-9a-f]{64}$/.test(record.playerReleaseRevision || "") ||
      !/^[0-9a-f]{64}$/.test(record.archiveRevision || "") ||
      !Array.isArray(record.selectedIndices) ||
      !Array.isArray(record.baseline) || !Array.isArray(record.added) ||
      !["writing", "applied", "recovering", "rollingBack", "rolledBack"].includes(record.phase) ||
      (["recovering", "rollingBack", "rolledBack"].includes(record.phase) &&
       (!Array.isArray(record.recoverySnapshot) ||
        record.recoveryDecision !== (record.phase === "recovering" ? "complete" : "undo")))) {
    throw new Error("The saved season import is invalid. Keep this device for recovery.");
  }
  return record;
}

function _seasonVideoCopyRequest(input) {
  const valid = (value, max = 512) => typeof value === "string" && value.length > 0 &&
    value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
  const hash = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  const target = input?.target;
  const review = input?.review;
  if (input?.confirmed !== true || !valid(input.actorId) ||
      !valid(target?.teamId) || _normalizeWorkspaceSyncLedgerTeamId(target.teamId) !== target.teamId ||
      !valid(target.seasonId) || !hash(target.workspaceRevision) || !valid(target.mediaId, 400) ||
      !valid(target.catalogEpoch) ||
      !(target.expectedManifestRevision === null || valid(target.expectedManifestRevision)) ||
      !hash(input.playerReleaseRevision) || !valid(review?.seasonId) ||
      review.seasonId === target.seasonId || !hash(review.workspaceRevision) ||
      !Number.isSafeInteger(review.sourceIndex) || review.sourceIndex < 0 ||
      !valid(review.sourceId) || !valid(review.sourceMediaId, 400) ||
      review.sourceMediaId === target.mediaId || !valid(review.sourceClipId, 160) ||
      !valid(review.sourceManifestRevision) || !hash(review.checksum)) {
    throw new Error("The confirmed season video review is invalid.");
  }
  return {
    confirmed: true, actorId: input.actorId, playerReleaseRevision: input.playerReleaseRevision,
    target: { teamId: target.teamId, seasonId: target.seasonId, workspaceRevision: target.workspaceRevision,
      mediaId: target.mediaId, catalogEpoch: target.catalogEpoch, expectedManifestRevision: target.expectedManifestRevision },
    review: { seasonId: review.seasonId, workspaceRevision: review.workspaceRevision, sourceIndex: review.sourceIndex,
      sourceId: review.sourceId, sourceMediaId: review.sourceMediaId, sourceClipId: review.sourceClipId,
      sourceManifestRevision: review.sourceManifestRevision, checksum: review.checksum },
  };
}

function _seasonVideoCopyStoredRecord(record, teamId) {
  if (record === undefined) return null;
  if (!record || record.schema !== "bcoffense.season-video-copy/v1" ||
      record.key !== _SEASON_VIDEO_COPY_KEY_PREFIX + teamId || record.teamId !== teamId ||
      !_seasonTransitionUuid(record.writeId) || !/^[0-9a-f]{32}$/.test(record.holdIntentId || "") ||
      typeof record.reviewedAt !== "string" || !Number.isFinite(Date.parse(record.reviewedAt)) ||
      Date.parse(record.reviewedAt) < 0 || new Date(record.reviewedAt).toISOString() !== record.reviewedAt ||
      record.request?.target?.teamId !== teamId ||
      JSON.stringify(_seasonVideoCopyRequest(record.request)) !== JSON.stringify(record.request) ||
      (record.receipt !== null && (!record.receipt || record.receipt.writeId !== record.writeId ||
        typeof record.receipt.clipId !== "string" || !/^idem-[0-9a-f]{64}$/.test(record.receipt.clipId)))) {
    throw new Error("The saved video review is invalid. Keep this device for recovery.");
  }
  return record;
}

// The transition intent and publish hold share one IDB transaction. This is
// inactive until startup, writer draining, and explicit recovery are wired.
async function _seasonTransitionTransaction(teamId, mutate, opts = {}) {
  if (_normalizeWorkspaceSyncLedgerTeamId(teamId) !== teamId || typeof mutate !== "function") {
    throw new Error("A valid team and season transition operation are required.");
  }
  const db = await _openWorkspaceSyncLedgerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([_WORKSPACE_SYNC_LEDGER_STORE, _WORKSPACE_SYNC_LEDGER_META_STORE], "readwrite");
    const intents = tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE);
    const metadata = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
    const requests = [
      metadata.get(_SEASON_TRANSITION_KEY_PREFIX + teamId),
      intents.get(teamId),
      metadata.get(_WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY),
      metadata.get(_SEASON_IMPORT_KEY_PREFIX + teamId),
      metadata.get(_SEASON_VIDEO_COPY_KEY_PREFIX + teamId),
    ];
    if (opts.finishTransitionId) requests.push(intents.getAllKeys(), metadata.getAllKeys());
    let remaining = requests.length + (opts.blockOnEditorEvidence ? 1 : 0);
    let result;
    let failure;
    function finishRead() {
      remaining -= 1;
      if (remaining) return;
      try {
        const current = _seasonTransitionStoredRecord(requests[0].result, teamId);
        const journal = _workspaceSyncLedgerStoredRecord(requests[1].result);
        const importRecord = _seasonImportStoredRecord(requests[3].result, teamId);
        const videoRecord = _seasonVideoCopyStoredRecord(requests[4].result, teamId);
        if (opts.finishTransitionId && (!current || current.transitionId !== opts.finishTransitionId ||
            requests[5].result.length !== 1 || requests[5].result[0] !== teamId ||
            requests[6].result.some((key) => key !== current.key && window.workspaceRecoveryLedger.isRecoveryKey(key)))) {
          throw new Error("Other pending or recovery work on this device prevents finishing the season.");
        }
        const next = mutate(current, journal, Boolean(requests[2].result), importRecord, videoRecord);
        if (next.completedHandoff === true) {
          if (!opts.finishTransitionId || current?.application?.phase !== "applied") throw new Error("Unverified season completion.");
          metadata.add({ key: _seasonHandoffCheckpointKey(teamId, current.receipt.nextSeasonId),
            record: current, hold: journal });
          metadata.delete(current.key);
          intents.delete(teamId);
        }
        if (next.rejectedTransition === true) {
          if (!current || current.receipt || current.request.mediaPolicy !== "preserve-and-reattach") {
            throw new Error("Only an explicitly rejected, uncommitted season request can be released.");
          }
          metadata.put({ key: `season-transition-rejected:${current.transitionId}`, record: current });
          metadata.delete(current.key);
          intents.delete(teamId);
        }
        if (next.record) metadata.put(next.record);
        if (next.importRecord) metadata.put(next.importRecord);
        if (next.videoRecord) metadata.put(next.videoRecord);
        if (next.journal) intents.put(next.journal);
        result = next.result;
      } catch (error) {
        failure = error;
        tx.abort();
      }
    }
    for (const request of requests) {
      request.onsuccess = finishRead;
      request.onerror = () => { failure = request.error || new Error("Season transition read failed."); };
    }
    if (opts.blockOnEditorEvidence) {
      const request = metadata.openCursor(IDBKeyRange.lowerBound(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor && typeof cursor.key === "string" && cursor.key.startsWith(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX)) {
          failure = new Error("Blocked editor evidence on this device needs review before continuing season work.");
          tx.abort();
          return;
        }
        finishRead();
      };
      request.onerror = () => { failure = request.error || new Error("Season recovery evidence read failed."); };
    }
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Season transition transaction aborted."));
    tx.onerror = () => reject(failure || tx.error || new Error("Season transition transaction failed."));
  });
}

async function _prepareSeasonTransition(input) {
  const request = _seasonTransitionRequest(input);
  if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error("Secure random IDs are required for season creation.");
  const transitionId = crypto.randomUUID();
  const holdIntentId = crypto.randomUUID().replace(/-/g, "");
  if (!_seasonTransitionUuid(transitionId) || !/^[0-9a-f]{32}$/.test(holdIntentId)) {
    throw new Error("Secure season transition IDs could not be created.");
  }
  return _seasonTransitionTransaction(request.teamId, (current, journal, migrated, importRecord, videoRecord) => {
    if (!migrated) throw new Error("The pending team-sync journal must be migrated before season creation.");
    if (importRecord) throw new Error("A season playbook import needs recovery before season creation.");
    if (videoRecord) throw new Error("A season video review needs recovery before season creation.");
    if (current) {
      if (JSON.stringify(current.request) !== JSON.stringify(request)) {
        throw new Error("Another season transition needs recovery before a new one can start.");
      }
      if (!journal || journal.teamId !== request.teamId || journal.intentId !== current.holdIntentId ||
          journal.reviewRequired !== true || journal.generation !== 1 ||
          !Array.isArray(journal.keys) || journal.keys.length !== 0 ||
          journal.seasonOriginConflict || journal.baseRevision !== request.expectedWorkspaceRevision ||
          journal.seasonOrigin?.teamId !== request.teamId ||
          journal.seasonOrigin?.seasonId !== request.expectedSeasonId) {
        throw new Error("The season transition hold is unavailable. Keep this device for recovery.");
      }
      return { result: current };
    }
    if (journal) throw new Error("Pending team work must be resolved before season creation.");
    const now = new Date().toISOString();
    const record = {
      key: _SEASON_TRANSITION_KEY_PREFIX + request.teamId,
      schema: "bcoffense.season-transition-device/v1",
      teamId: request.teamId, transitionId, holdIntentId, request, receipt: null,
    };
    const hold = {
      v: 1, teamId: request.teamId, baseRevision: request.expectedWorkspaceRevision,
      seasonOrigin: { teamId: request.teamId, seasonId: request.expectedSeasonId },
      seasonOriginConflict: false, reviewRequired: true, generation: 1,
      intentId: holdIntentId, keys: [], queuedAt: now, updatedAt: now, lastAttemptAt: "",
    };
    return { record, journal: hold, result: record };
  }, { blockOnEditorEvidence: true });
}

async function _recordSeasonTransitionReceipt(teamId, transitionId, response) {
  return _seasonTransitionTransaction(teamId, (current, journal) => {
    if (!current || current.transitionId !== transitionId || !journal ||
        journal.teamId !== teamId || journal.intentId !== current.holdIntentId ||
        journal.reviewRequired !== true) {
      throw new Error("The season transition or its hold changed. Keep this device for recovery.");
    }
    const receipt = _seasonTransitionReceipt(response, transitionId, current.request.expectedSeasonId);
    if (current.receipt && JSON.stringify(current.receipt) !== JSON.stringify(receipt)) {
      throw new Error("The saved season transition receipt conflicts with the response.");
    }
    const record = { ...current, receipt };
    return { record, result: record };
  });
}

function _seasonTransitionAssertPreparedRecord(current, journal, record) {
  if (!current || JSON.stringify(current) !== JSON.stringify(record) ||
      !journal || journal.teamId !== record.teamId ||
      journal.intentId !== record.holdIntentId || journal.reviewRequired !== true ||
      journal.generation !== 1 || !Array.isArray(journal.keys) || journal.keys.length !== 0 ||
      journal.seasonOriginConflict || journal.baseRevision !== record.request.expectedWorkspaceRevision ||
      journal.seasonOrigin?.teamId !== record.teamId ||
      journal.seasonOrigin?.seasonId !== record.request.expectedSeasonId) {
    throw new Error("The season transition or its hold changed. Keep this device for recovery.");
  }
}

// No network route invokes this yet. The future caller must authenticate,
// drain writers, and supply session-checked transport and fresh head reads.
async function _resumeSeasonTransition(input, { assertSession, submit, readHead } = {}) {
  if (typeof assertSession !== "function" || typeof submit !== "function" || typeof readHead !== "function") {
    throw new Error("Season transition recovery requires a checked session and transport.");
  }
  await assertSession();
  let record = await _prepareSeasonTransition(input);
  await assertSession();
  if (!record.receipt) {
    await _seasonTransitionTransaction(record.teamId, (current, journal) => {
      _seasonTransitionAssertPreparedRecord(current, journal, record);
      return { result: true };
    }, { blockOnEditorEvidence: true });
    await assertSession();
    const response = await submit({ ...record.request, transitionId: record.transitionId });
    if (response?.committed === false && response.conflict === true) {
      await assertSession();
      if (record.request.mediaPolicy === "preserve-and-reattach") {
        await _seasonTransitionTransaction(record.teamId, (current, journal) => {
          _seasonTransitionAssertPreparedRecord(current, journal, record);
          return { rejectedTransition: true };
        }, { blockOnEditorEvidence: true });
        await assertSession();
      }
      return { committed: false, conflict: true, recoveryRequired: record.request.mediaPolicy !== "preserve-and-reattach" };
    }
    record = await _recordSeasonTransitionReceipt(record.teamId, record.transitionId, response);
    await assertSession();
  }
  const head = await readHead();
  await assertSession();
  if (!head || head.teamId !== record.teamId ||
      (head.seasonId !== null && (typeof head.seasonId !== "string" || !head.seasonId)) ||
      typeof head.workspaceRevision !== "string" || !/^[0-9a-f]{64}$/.test(head.workspaceRevision) ||
      typeof head.playerReleaseRevision !== "string" || !/^[0-9a-f]{64}$/.test(head.playerReleaseRevision)) {
    throw new Error("The current team workspace could not be verified. Keep this device for recovery.");
  }
  await _seasonTransitionTransaction(record.teamId, (current, journal) => {
    _seasonTransitionAssertPreparedRecord(current, journal, record);
    return { result: true };
  }, { blockOnEditorEvidence: true });
  await assertSession();
  return {
    committed: true,
    receipt: record.receipt,
    currentHead: head,
    receiptIsCurrent: head.seasonId === record.receipt.nextSeasonId &&
      head.workspaceRevision === record.receipt.workspaceRevision &&
      head.playerReleaseRevision === record.receipt.playerReleaseRevision,
    recoveryRequired: true,
  };
}

async function _getSeasonTransition(teamId) {
  return _seasonTransitionTransaction(teamId, (current, journal) => {
    if (current && (!journal || journal.teamId !== teamId ||
        journal.intentId !== current.holdIntentId || journal.reviewRequired !== true)) {
      throw new Error("The season transition hold is unavailable. Keep this device for recovery.");
    }
    return { result: current };
  });
}

function _seasonTransitionAssertUnchangedHold(current, journal, transitionId) {
  if (!current || current.transitionId !== transitionId || !current.receipt ||
      !journal || journal.teamId !== current.teamId ||
      journal.intentId !== current.holdIntentId || journal.reviewRequired !== true ||
      journal.generation !== 1 || !Array.isArray(journal.keys) || journal.keys.length !== 0 ||
      journal.v !== 1 || journal.seasonOriginConflict !== false ||
      journal.baseRevision !== current.request.expectedWorkspaceRevision ||
      journal.seasonOrigin?.teamId !== current.teamId ||
      journal.seasonOrigin?.seasonId !== current.request.expectedSeasonId) {
    throw new Error("The season transition or local work changed. Keep this device for recovery.");
  }
}

function _seasonTransitionWorkspaceComparable(workspace) {
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) ||
      typeof window.getCanonicalTeamWorkspaceKeys !== "function" ||
      typeof window.buildCanonicalTeamWorkspace !== "function") {
    throw new Error("The season workspace cannot be verified.");
  }
  const keys = window.getCanonicalTeamWorkspaceKeys();
  if (!Array.isArray(keys) || Object.keys(workspace).some((key) => !keys.includes(key))) {
    throw new Error("The season workspace contains unexpected fields.");
  }
  const validation = storageManager.validateBackup(workspace);
  if (!validation.valid) throw new Error("The season workspace is invalid: " + validation.errors.join(" "));
  const comparable = {};
  for (const key of keys.filter((key) => !["app", "version", "exportDate"].includes(key)).sort()) {
    if (!Object.prototype.hasOwnProperty.call(workspace, key)) continue;
    const value = workspace[key];
    comparable[key] = typeof value === "string" ? JSON.parse(value) : value;
  }
  return JSON.stringify(comparable);
}

function _seasonTransitionContextCheck(assertSession, assertDrained) {
  if (typeof assertSession !== "function" || typeof assertDrained !== "function") {
    throw new Error("Season recovery requires a checked session and drained writers.");
  }
  return () => {
    for (const check of [assertSession, assertDrained]) {
      const result = check();
      if (result && typeof result.then === "function") {
        throw new Error("Season recovery context checks must be synchronous.");
      }
      if (result === false) throw new Error("Season recovery context is no longer valid.");
    }
  };
}

function _seasonVideoCopyAssertHold(record, journal) {
  if (!record || !journal || journal.teamId !== record.teamId ||
      journal.intentId !== record.holdIntentId || journal.reviewRequired !== true ||
      journal.generation !== 1 || !Array.isArray(journal.keys) || journal.keys.length !== 0 ||
      journal.seasonOriginConflict || journal.baseRevision !== record.request.target.workspaceRevision ||
      journal.seasonOrigin?.teamId !== record.teamId ||
      journal.seasonOrigin?.seasonId !== record.request.target.seasonId) {
    throw new Error("The video review or local work changed. Keep this device for recovery.");
  }
}

async function _getSeasonVideoCopy(teamId) {
  return _seasonTransitionTransaction(teamId, (transition, journal, migrated, imported, video) => {
    if (video) _seasonVideoCopyAssertHold(video, journal);
    return { result: video };
  });
}

async function _prepareSeasonVideoCopy(input) {
  const request = _seasonVideoCopyRequest(input);
  if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error("Secure random IDs are required for video review.");
  const writeId = crypto.randomUUID();
  const holdIntentId = crypto.randomUUID().replace(/-/g, "");
  const teamId = request.target.teamId;
  return _seasonTransitionTransaction(teamId, (transition, journal, migrated, imported, video) => {
    if (!migrated) throw new Error("The team-sync journal must be migrated before video review.");
    if (transition || imported) throw new Error("Season work needs recovery before video review.");
    if (video) {
      _seasonVideoCopyAssertHold(video, journal);
      if (JSON.stringify(video.request) !== JSON.stringify(request)) {
        throw new Error("Another video review needs recovery before a new one can start.");
      }
      return { result: video };
    }
    if (journal) throw new Error("Pending team work must be resolved before video review.");
    const now = new Date().toISOString();
    const record = {
      key: _SEASON_VIDEO_COPY_KEY_PREFIX + teamId, schema: "bcoffense.season-video-copy/v1",
      teamId, writeId, holdIntentId, reviewedAt: now, request, receipt: null,
    };
    _seasonVideoCopyStoredRecord(record, teamId);
    return { videoRecord: record, journal: {
      v: 1, teamId, baseRevision: request.target.workspaceRevision,
      seasonOrigin: { teamId, seasonId: request.target.seasonId }, seasonOriginConflict: false,
      reviewRequired: true, generation: 1, intentId: holdIntentId, keys: [],
      queuedAt: now, updatedAt: now, lastAttemptAt: "",
    }, result: record };
  }, { blockOnEditorEvidence: true });
}

// Inactive: callers must supply an exclusive writer barrier, authenticated
// transport, current-head reads, and an individual coach confirmation.
async function _resumeSeasonVideoCopy(input, operations = {}) {
  const { assertSession, assertDrained, readHead, submit } = operations;
  const check = _seasonTransitionContextCheck(assertSession, assertDrained);
  if (typeof readHead !== "function" || typeof submit !== "function") {
    throw new Error("Video review requires authenticated transport and current-head reads.");
  }
  const request = _seasonVideoCopyRequest(input);
  if (operations.actorId !== request.actorId) throw new Error("The video review does not match the current staff session.");
  const teamId = request.target.teamId;
  const verifyHead = (head) => {
    if (!head || head.teamId !== teamId || head.seasonId !== request.target.seasonId ||
        head.workspaceRevision !== request.target.workspaceRevision ||
        head.playerReleaseRevision !== request.playerReleaseRevision ||
        head.catalogEpoch !== request.target.catalogEpoch ||
        !(head.manifestRevision === null || (typeof head.manifestRevision === "string" && head.manifestRevision))) {
      throw new Error("The team workspace or video catalog changed. Keep this device for recovery.");
    }
  };
  check();
  const existing = await _getSeasonVideoCopy(teamId);
  check();
  if (!existing) {
    const head = await readHead(request);
    check();
    verifyHead(head);
    if (head.manifestRevision !== request.target.expectedManifestRevision) {
      throw new Error("The video list changed. Review it again.");
    }
  }
  let record = await _prepareSeasonVideoCopy(request);
  check();
  if (!record.receipt) {
    const head = await readHead(request);
    check();
    verifyHead(head);
    await _seasonTransitionTransaction(teamId, (transition, journal, migrated, imported, current) => {
      _seasonVideoCopyAssertHold(current, journal);
      if (transition || imported || JSON.stringify(current) !== JSON.stringify(record)) {
        throw new Error("The video review changed. Keep this device for recovery.");
      }
      return { result: true };
    }, { blockOnEditorEvidence: true });
    check();
    const response = await submit({
      actorId: request.actorId, target: request.target,
      review: { confirmation: "attach-reviewed-video", ...request.review,
        writeId: record.writeId, reviewedAt: record.reviewedAt },
    });
    if (response?.committed === false && response.conflict === true) {
      check();
      return { committed: false, conflict: true, recoveryRequired: true };
    }
    if (!response || response.ok !== true || response.committed !== true ||
        response.writeId !== record.writeId || typeof response.clipId !== "string" ||
        !/^idem-[0-9a-f]{64}$/.test(response.clipId)) {
      throw new Error("The video copy response is invalid. Keep this device for recovery.");
    }
    record = await _seasonTransitionTransaction(teamId, (transition, journal, migrated, imported, current) => {
      _seasonVideoCopyAssertHold(current, journal);
      if (!transition && !imported && current.receipt &&
          JSON.stringify({ ...current, receipt: null }) === JSON.stringify(record) &&
          current.receipt.writeId === response.writeId && current.receipt.clipId === response.clipId) {
        return { result: current };
      }
      if (transition || imported || JSON.stringify(current) !== JSON.stringify(record)) {
        throw new Error("The video review changed. Keep this device for recovery.");
      }
      const saved = { ...current, receipt: { writeId: response.writeId, clipId: response.clipId } };
      return { videoRecord: saved, result: saved };
    });
    check();
  }
  const head = await readHead(request);
  check();
  await _seasonTransitionTransaction(teamId, (transition, journal, migrated, imported, current) => {
    _seasonVideoCopyAssertHold(current, journal);
    if (transition || imported || JSON.stringify(current) !== JSON.stringify(record)) {
      throw new Error("The video review changed. Keep this device for recovery.");
    }
    return { result: true };
  }, { blockOnEditorEvidence: true });
  check();
  return {
    committed: true, receipt: record.receipt,
    receiptIsCurrent: Boolean(head && head.teamId === teamId &&
      head.seasonId === request.target.seasonId &&
      head.workspaceRevision === request.target.workspaceRevision &&
      head.playerReleaseRevision === request.playerReleaseRevision &&
      head.catalogEpoch === request.target.catalogEpoch && head.manifestRevision === record.writeId),
    recoveryRequired: true,
  };
}

function _seasonImportAssertUnchangedHold(record, journal, importId) {
  if (!record || record.importId !== importId || !journal ||
      journal.teamId !== record.teamId || journal.intentId !== record.holdIntentId ||
      journal.reviewRequired !== true || journal.generation !== 1 ||
      !Array.isArray(journal.keys) || journal.keys.length !== 1 ||
      journal.keys[0] !== STORAGE_KEYS.PLAYBOOK || journal.seasonOriginConflict ||
      journal.baseRevision !== record.workspaceRevision ||
      journal.seasonOrigin?.teamId !== record.teamId ||
      journal.seasonOrigin?.seasonId !== record.seasonId) {
    throw new Error("The season import or local work changed. Keep this device for recovery.");
  }
}

async function _getSeasonPlaybookImport(teamId) {
  return _seasonTransitionTransaction(teamId, (transition, journal, migrated, record) => {
    if (record && (!journal || journal.teamId !== teamId ||
        journal.intentId !== record.holdIntentId || journal.reviewRequired !== true)) {
      throw new Error("The season import hold is unavailable. Keep this device for recovery.");
    }
    return { result: record };
  });
}

// These helpers remain inactive until the caller holds an exclusive writer
// barrier, displays the preview, and obtains explicit local-only consent.
async function _previewSeasonPlaybookImportRecovery(teamId, operations = {}) {
  const check = _seasonTransitionContextCheck(operations.assertSession, operations.assertDrained);
  check();
  const record = await _getSeasonPlaybookImport(teamId);
  check();
  if (!record) throw new Error("There is no season import to review.");
  const current = await _idbGetPlaybook();
  check();
  if (!Array.isArray(current)) throw new Error("The local playbook could not be verified. Keep this device for recovery.");
  const planned = record.baseline.concat(record.added);
  const currentJson = JSON.stringify(current);
  return {
    teamId, record, currentPlaybook: current,
    localState: currentJson === JSON.stringify(record.baseline) ? "baseline" :
      currentJson === JSON.stringify(planned) ? "imported" : "diverged",
  };
}

async function _recoverSeasonPlaybookImport(teamId, preview, decision, operations = {}) {
  const { assertSession, assertDrained, readCurrent, confirmed, localOnly } = operations;
  const check = _seasonTransitionContextCheck(assertSession, assertDrained);
  if (confirmed !== true || localOnly !== true || typeof readCurrent !== "function" ||
      !preview || preview.teamId !== teamId || !preview.record ||
      !["complete", "undo"].includes(decision) ||
      !["writing", "applied"].includes(preview.record.phase) ||
      !["baseline", "imported"].includes(preview.localState) ||
      !Array.isArray(preview.currentPlaybook)) {
    throw new Error("Review and confirm the local import recovery; it will not publish or change the server season.");
  }
  check();
  const record = await _seasonTransitionTransaction(teamId, (transition, journal, migrated, current) => {
    _seasonImportAssertUnchangedHold(current, journal, preview.record.importId);
    if (transition || JSON.stringify(current) !== JSON.stringify(preview.record)) {
      throw new Error("The import recovery preview changed. Review it again.");
    }
    return { result: current };
  }, { blockOnEditorEvidence: true });
  check();
  const expectedLocal = JSON.stringify(preview.currentPlaybook);
  const baselineJson = JSON.stringify(record.baseline);
  const planned = record.baseline.concat(record.added);
  const plannedJson = JSON.stringify(planned);
  if ((preview.localState === "baseline" && expectedLocal !== baselineJson) ||
      (preview.localState === "imported" && expectedLocal !== plannedJson)) {
    throw new Error("The import recovery preview is invalid. Review it again.");
  }
  const verifyHead = (remote) => {
    if (!remote || remote.teamId !== teamId || remote.seasonId !== record.seasonId ||
        remote.workspaceRevision !== record.workspaceRevision ||
        remote.playerReleaseRevision !== record.playerReleaseRevision) {
      throw new Error("The team workspace has moved. Keep this device for recovery.");
    }
    const comparable = _seasonTransitionWorkspaceComparable(remote.workspace);
    const raw = remote.workspace[STORAGE_KEYS.PLAYBOOK];
    const serverPlaybook = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(serverPlaybook) || JSON.stringify(serverPlaybook) !== baselineJson) {
      throw new Error("The server playbook does not match the import preimage. Keep this device for recovery.");
    }
    return comparable;
  };
  const remoteComparable = verifyHead(await readCurrent(record));
  check();
  const local = await _idbGetPlaybook();
  check();
  if (JSON.stringify(local) !== expectedLocal || typeof plays === "undefined" ||
      JSON.stringify(plays) !== expectedLocal) {
    throw new Error("The device playbook changed after review. Reload safely and review it again.");
  }
  const staged = await _seasonTransitionTransaction(teamId, (transition, journal, migrated, current) => {
    _seasonImportAssertUnchangedHold(current, journal, record.importId);
    if (transition || JSON.stringify(current) !== JSON.stringify(record)) {
      throw new Error("The import recovery preview changed. Review it again.");
    }
    const next = { ...current, phase: decision === "complete" ? "recovering" : "rollingBack",
      recoveryDecision: decision, recoverySnapshot: local };
    return { importRecord: next, result: next };
  }, { blockOnEditorEvidence: true });
  check();
  const latestComparable = verifyHead(await readCurrent(record));
  check();
  if (latestComparable !== remoteComparable || JSON.stringify(plays) !== expectedLocal) {
    throw new Error("The workspace changed during recovery. Keep this device for review.");
  }
  const verifyStaged = (transition, journal, current) => {
    _seasonImportAssertUnchangedHold(current, journal, record.importId);
    if (transition || JSON.stringify(current) !== JSON.stringify(staged)) {
      throw new Error("The import recovery snapshot changed. Keep this device for recovery.");
    }
  };
  await _seasonTransitionTransaction(teamId, (transition, journal, migrated, current) => {
    verifyStaged(transition, journal, current);
    return { result: true };
  }, { blockOnEditorEvidence: true });
  check();
  const target = decision === "complete" ? planned : record.baseline;
  await _idbSetPlaybookIfUnchanged(target, expectedLocal);
  check();
  const stored = await _idbGetPlaybook();
  check();
  if (JSON.stringify(stored) !== JSON.stringify(target)) {
    throw new Error("The recovered playbook could not be verified. Keep this device for recovery.");
  }
  const completed = await _seasonTransitionTransaction(teamId, (transition, journal, migrated, current) => {
    verifyStaged(transition, journal, current);
    const next = { ...current, phase: decision === "complete" ? "applied" : "rolledBack" };
    return { importRecord: next, result: next };
  }, { blockOnEditorEvidence: true });
  check();
  return completed;
}

async function _seasonTransitionRestoreWorkspace(workspace, baseline, assertContext) {
  const keys = window.getCanonicalTeamWorkspaceKeys().filter((key) =>
    Object.values(STORAGE_KEYS).includes(key));
  const restored = await storageManager.restoreAllData(workspace, {
    confirmOverwrite: false,
    restoreOnlyKeys: keys,
    replaceMissingKeys: keys,
    expectedLocalWorkspace: baseline,
    assertRestoreContext: assertContext,
  });
  if (!restored) throw new Error("The season workspace could not be restored. Keep this device for recovery.");
  assertContext();
  const actual = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  assertContext();
  if (_seasonTransitionWorkspaceComparable(actual) !== _seasonTransitionWorkspaceComparable(workspace)) {
    throw new Error("The restored season workspace could not be verified. Keep this device for recovery.");
  }
}

// This remains inactive: the caller must establish exclusive, lossless writer
// draining and provide authenticated, integrity-checked reads and session checks.
async function _applyConfirmedSeasonTransition(teamId, operations = {}) {
  const { assertSession, assertDrained, readArchive, readCurrent } = operations;
  if ([assertSession, assertDrained, readArchive, readCurrent].some((fn) => typeof fn !== "function")) {
    throw new Error("Season application requires a checked session, drained writers, and verified workspace reads.");
  }
  const assertContext = _seasonTransitionContextCheck(assertSession, assertDrained);
  assertContext();
  const record = await _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, current?.transitionId);
    if (current.application) {
      throw new Error("A local season application needs recovery; it cannot be retried automatically.");
    }
    return { result: current };
  }, { blockOnEditorEvidence: true });
  assertContext();
  const archive = await readArchive(record);
  assertContext();
  if (!archive || archive.teamId !== teamId ||
      archive.seasonId !== record.receipt.previousSeasonId ||
      archive.workspaceRevision !== record.request.expectedWorkspaceRevision) {
    throw new Error("The archived workspace could not be verified. Keep this device for recovery.");
  }
  const archivedComparable = _seasonTransitionWorkspaceComparable(archive.workspace);
  const remote = await readCurrent(record);
  assertContext();
  if (!remote || remote.teamId !== teamId || remote.seasonId !== record.receipt.nextSeasonId ||
      remote.workspaceRevision !== record.receipt.workspaceRevision ||
      remote.playerReleaseRevision !== record.receipt.playerReleaseRevision) {
    throw new Error("The team workspace has moved since this transition. Keep this device for recovery.");
  }
  const targetComparable = _seasonTransitionWorkspaceComparable(remote.workspace);
  const local = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  assertContext();
  if (_seasonTransitionWorkspaceComparable(local) !== archivedComparable) {
    throw new Error("This device has different local work. Keep it for review before changing seasons.");
  }
  const expectedRecord = JSON.stringify(record);
  await _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, record.transitionId);
    if (JSON.stringify(current) !== expectedRecord) throw new Error("The season transition changed before local application.");
    const next = { ...current, application: { phase: "applying", snapshot: local } };
    return { record: next, result: next };
  }, { blockOnEditorEvidence: true });
  assertContext();
  const latest = await readCurrent(record);
  assertContext();
  if (!latest || latest.teamId !== teamId || latest.seasonId !== remote.seasonId ||
      latest.workspaceRevision !== remote.workspaceRevision ||
      latest.playerReleaseRevision !== remote.playerReleaseRevision ||
      _seasonTransitionWorkspaceComparable(latest.workspace) !== targetComparable) {
    throw new Error("The team workspace changed before local application. Keep this device for recovery.");
  }
  await _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, record.transitionId);
    if (current.application?.phase !== "applying" ||
        JSON.stringify(current.application.snapshot) !== JSON.stringify(local)) {
      throw new Error("The season recovery snapshot changed. Keep this device for recovery.");
    }
    return { result: true };
  }, { blockOnEditorEvidence: true });
  assertContext();
  await _seasonTransitionRestoreWorkspace(remote.workspace, local, assertContext);
  return _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, record.transitionId);
    if (current.application?.phase !== "applying" ||
        JSON.stringify(current.application.snapshot) !== JSON.stringify(local)) {
      throw new Error("The season recovery snapshot changed. Keep this device for recovery.");
    }
    const next = { ...current, application: { ...current.application, phase: "applied" } };
    return { record: next, result: next };
  }, { blockOnEditorEvidence: true });
}

function _seasonHandoffCheckpointKey(teamId, seasonId) {
  return _SEASON_COMPLETED_KEY_PREFIX + JSON.stringify([teamId, seasonId]);
}

function _seasonHandoffSettings(record) {
  const { teamId, request, receipt } = record;
  if (localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK)) !== null) {
    throw new Error("Review the device's legacy playbook copy before finishing the season.");
  }
  const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, null, { throwOnError: true });
  const origin = settings?.workspaceSeasonOrigin;
  if (settings?.workspaceTeamId !== teamId || origin?.teamId !== teamId ||
      !(origin.seasonId === request.expectedSeasonId && settings.lastWorkspaceRevision === request.expectedWorkspaceRevision ||
        origin.seasonId === receipt.nextSeasonId && settings.lastWorkspaceRevision === receipt.workspaceRevision)) {
    throw new Error("The device season markers do not match this transition. Keep the device for review.");
  }
  for (const key of Object.values(STORAGE_KEYS).filter(_isDraftStorageKey)) {
    if (storageManager.get(key, null, { throwOnError: true }) !== null) {
      throw new Error("Review the saved practice, wristband, call sheet, or scouting draft before switching seasons. The draft has not been removed.");
    }
  }
  for (const key of [STORAGE_KEYS.DIAGRAM_UPLOAD_QUEUE, STORAGE_KEYS.CLIP_UPLOAD_QUEUE]) {
    const queue = storageManager.get(key, [], { throwOnError: true });
    if (!Array.isArray(queue) || queue.length) throw new Error("Review this device's pending media uploads before switching seasons.");
  }
  if (storageManager.get(STORAGE_KEYS.LEGACY_CLIP_MIGRATION_CONTINUATION, null, { throwOnError: true }) !== null) {
    throw new Error("Finish reviewing the legacy clip migration before switching seasons.");
  }
  return settings;
}

// Only the isolated pre-shell adapter supplies completion. Preview never writes.
async function _verifySeasonTransitionHandoff(teamId, operations, completion = null) {
  const { assertSession, assertDrained, readCurrent } = operations;
  if (typeof readCurrent !== "function") {
    throw new Error("Season handoff requires a verified current workspace.");
  }
  const assertContext = _seasonTransitionContextCheck(assertSession, assertDrained);
  if (completion && (location.hostname !== "127.0.0.1" || !_seasonTransitionUuid(completion.transitionId) ||
      typeof completion.checkDevice !== "function" || typeof operations.readArchive !== "function")) {
    throw new Error("Season completion is unavailable outside an isolated recovery workspace.");
  }
  assertContext();
  const record = await _seasonTransitionTransaction(teamId, (current, journal, _migrated, imported, video) => {
    assertContext();
    _seasonTransitionAssertUnchangedHold(current, journal, current?.transitionId);
    if (current.application?.phase !== "applied" || imported || video) {
      throw new Error("The applied season is not ready to finish. Keep this device for recovery.");
    }
    if (completion && (!_migrated || current.transitionId !== completion.transitionId)) {
      throw new Error("The selected season transition no longer matches this device.");
    }
    if (completion) _seasonHandoffSettings(current);
    return { result: current };
  }, { blockOnEditorEvidence: true });
  assertContext();
  const remote = await readCurrent(record);
  assertContext();
  if (!remote || remote.teamId !== teamId || remote.seasonId !== record.receipt.nextSeasonId ||
      remote.workspaceRevision !== record.receipt.workspaceRevision ||
      remote.playerReleaseRevision !== record.receipt.playerReleaseRevision) {
    throw new Error("The team workspace moved before season completion. Keep this device for recovery.");
  }
  const expectedWorkspace = _seasonTransitionWorkspaceComparable(remote.workspace);
  const local = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  assertContext();
  if (_seasonTransitionWorkspaceComparable(local) !== expectedWorkspace) {
    throw new Error("The device workspace changed before season completion. Keep it for review.");
  }
  const rawPlaybook = local[STORAGE_KEYS.PLAYBOOK];
  const localPlaybook = typeof rawPlaybook === "string" ? JSON.parse(rawPlaybook) : rawPlaybook;
  const assertLocalReady = () => {
    assertContext();
    if (completion) {
      if (typeof plays !== "undefined" || document.getElementById("mainApp") || !Array.isArray(localPlaybook) || localPlaybook.length) {
        throw new Error("Finish this transition from a fresh recovery page before opening the new playbook.");
      }
      _seasonHandoffSettings(record);
      return;
    }
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, null, { throwOnError: true });
    if (!settings || settings.workspaceTeamId !== teamId ||
        settings.workspaceSeasonOrigin?.teamId !== teamId ||
        settings.workspaceSeasonOrigin?.seasonId !== record.receipt.nextSeasonId ||
        settings.lastWorkspaceRevision !== record.receipt.workspaceRevision) {
      throw new Error("The device season markers are not ready. Keep the transition hold for recovery.");
    }
    if (!Array.isArray(localPlaybook) || typeof plays === "undefined" ||
        JSON.stringify(plays) !== JSON.stringify(localPlaybook)) {
      throw new Error("The open playbook is not ready for the new season. Keep the transition hold for recovery.");
    }
  };
  assertLocalReady();
  if (completion) {
    const archive = await operations.readArchive(record);
    assertLocalReady();
    if (archive?.teamId !== teamId || archive.seasonId !== record.receipt.previousSeasonId ||
        archive.workspaceRevision !== record.request.expectedWorkspaceRevision ||
        _seasonTransitionWorkspaceComparable(archive.workspace) !== _seasonTransitionWorkspaceComparable(record.application.snapshot)) {
      throw new Error("The previous workspace does not match the season archive. Keep the recovery copy on this device.");
    }
    await completion.checkDevice();
    assertLocalReady();
  }
  const latest = await readCurrent(record);
  assertLocalReady();
  if (!latest || latest.teamId !== teamId || latest.seasonId !== record.receipt.nextSeasonId ||
      latest.workspaceRevision !== record.receipt.workspaceRevision ||
      latest.playerReleaseRevision !== record.receipt.playerReleaseRevision ||
      _seasonTransitionWorkspaceComparable(latest.workspace) !== expectedWorkspace) {
    throw new Error("The team workspace changed during season handoff review.");
  }
  const expectedRecord = JSON.stringify(record);
  if (completion) {
    const checked = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
    assertLocalReady();
    if (_seasonTransitionWorkspaceComparable(checked) !== expectedWorkspace) {
      throw new Error("The device workspace changed during handoff. Keep the recovery copy.");
    }
    await completion.checkDevice();
    assertLocalReady();
  }
  const preview = await _seasonTransitionTransaction(teamId, (current, journal, _migrated, imported, video) => {
    assertLocalReady();
    _seasonTransitionAssertUnchangedHold(current, journal, record.transitionId);
    if (JSON.stringify(current) !== expectedRecord || imported || video) {
      throw new Error("The season recovery record changed before completion.");
    }
    if (completion) {
      if (!_migrated) throw new Error("The device sync journal is not ready.");
      const settings = _seasonHandoffSettings(record);
      if (settings.workspaceSeasonOrigin.seasonId !== record.receipt.nextSeasonId) {
        // This is the protected operation's own device-only write; normal set()
        // would start a competing writer. On IDB abort the hold survives, and
        // retry accepts only the exact old or new marker pair.
        const key = STORAGE_KEYS.CLOUD_SYNC_SETTINGS;
        const updated = { ...settings, lastWorkspaceRevision: record.receipt.workspaceRevision,
          workspaceSeasonOrigin: { teamId, seasonId: record.receipt.nextSeasonId } };
        localStorage.setItem(_localStorageKeyFor(key), _storedJsonValue(updated));
        if (JSON.stringify(storageManager.get(key, null, { throwOnError: true })) !== JSON.stringify(updated)) {
          throw new Error("The new device season markers could not be verified.");
        }
      }
      assertLocalReady();
    }
    return { completedHandoff: Boolean(completion), result: {
      teamId, transitionId: current.transitionId, receipt: current.receipt,
      previousWorkspace: current.application.snapshot,
    } };
  }, { blockOnEditorEvidence: true, finishTransitionId: completion?.transitionId });
  assertContext();
  return preview;
}

// Recovery is local only; it never reverses the server transition or releases
// the publish hold. The caller must display the preview and obtain consent.
async function _previewSeasonTransitionRollback(teamId, operations = {}) {
  const assertContext = _seasonTransitionContextCheck(operations.assertSession, operations.assertDrained);
  assertContext();
  const record = await _getSeasonTransition(teamId);
  assertContext();
  if (!record?.application || !["applying", "applied"].includes(record.application.phase)) {
    throw new Error("There is no season application available for local rollback.");
  }
  _seasonTransitionWorkspaceComparable(record.application.snapshot);
  const currentWorkspace = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  assertContext();
  _seasonTransitionWorkspaceComparable(currentWorkspace);
  return {
    teamId,
    transitionId: record.transitionId,
    phase: record.application.phase,
    previousWorkspace: record.application.snapshot,
    currentWorkspace,
  };
}

async function _rollbackSeasonTransition(teamId, preview, operations = {}) {
  const assertContext = _seasonTransitionContextCheck(operations.assertSession, operations.assertDrained);
  if (operations.confirmed !== true || operations.serverTransitionRemains !== true ||
      !preview || preview.teamId !== teamId || !_seasonTransitionUuid(preview.transitionId) ||
      !["applying", "applied"].includes(preview.phase)) {
    throw new Error("Review and confirm the local rollback; the server season will not change.");
  }
  const expectedPrevious = _seasonTransitionWorkspaceComparable(preview.previousWorkspace);
  const expectedCurrent = _seasonTransitionWorkspaceComparable(preview.currentWorkspace);
  assertContext();
  const record = await _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, preview.transitionId);
    if (current.application?.phase !== preview.phase ||
        _seasonTransitionWorkspaceComparable(current.application.snapshot) !== expectedPrevious) {
      throw new Error("The season recovery preview changed. Review it again.");
    }
    return { result: current };
  }, { blockOnEditorEvidence: true });
  assertContext();
  const local = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  assertContext();
  if (_seasonTransitionWorkspaceComparable(local) !== expectedCurrent) {
    throw new Error("The device workspace changed after review. Review it again.");
  }
  const expectedRecord = JSON.stringify(record);
  await _seasonTransitionTransaction(teamId, (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, preview.transitionId);
    if (JSON.stringify(current) !== expectedRecord) throw new Error("The season recovery preview changed. Review it again.");
    const next = { ...current, application: {
      ...current.application, phase: "rollingBack", recoverySnapshot: local,
    } };
    return { record: next, result: next };
  }, { blockOnEditorEvidence: true });
  assertContext();
  const assertRollbackState = (current, journal) => {
    _seasonTransitionAssertUnchangedHold(current, journal, preview.transitionId);
    if (current.application?.phase !== "rollingBack" ||
        JSON.stringify(current.application.snapshot) !== JSON.stringify(record.application.snapshot) ||
        JSON.stringify(current.application.recoverySnapshot) !== JSON.stringify(local)) {
      throw new Error("The season recovery snapshots changed. Keep this device for recovery.");
    }
  };
  await _seasonTransitionTransaction(teamId, (current, journal) => {
    assertRollbackState(current, journal);
    return { result: true };
  }, { blockOnEditorEvidence: true });
  assertContext();
  await _seasonTransitionRestoreWorkspace(record.application.snapshot, local, assertContext);
  return _seasonTransitionTransaction(teamId, (current, journal) => {
    assertRollbackState(current, journal);
    const next = { ...current, application: { ...current.application, phase: "rolledBack" } };
    return { record: next, result: next };
  }, { blockOnEditorEvidence: true });
}

function _blockedEditorEvidenceOwner() {
  const user = window.getCurrentAuthUser();
  const teamId = _normalizeWorkspaceSyncLedgerTeamId(user?.teamId);
  const actorId = String(user?.d1UserId || user?.username || "").trim();
  const role = String(user?.role || "");
  if (!teamId || !actorId || actorId.length > 160 || !["admin", "coach"].includes(role)) {
    throw new Error("A signed-in team coach or admin is required for blocked editor evidence.");
  }
  return { user, teamId, actorId, role, generation: _blockedEditorEvidenceAuthGeneration };
}

function _blockedEditorEvidenceAssertOwner(owner) {
  const current = _blockedEditorEvidenceOwner();
  if (current.user !== owner.user || current.teamId !== owner.teamId ||
      current.actorId !== owner.actorId || current.role !== owner.role ||
      current.generation !== owner.generation) {
    throw new Error("The signed-in account changed during blocked editor evidence access.");
  }
}

function _blockedEditorEvidenceClone(value) {
  const seen = new Set();
  function validate(item) {
    if (item === null || typeof item === "string" || typeof item === "boolean") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (!item || typeof item !== "object" || seen.has(item)) {
      throw new Error("Blocked editor evidence must contain only JSON data.");
    }
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype &&
        Object.getPrototypeOf(item) !== null) {
      throw new Error("Blocked editor evidence must contain only JSON data.");
    }
    seen.add(item);
    for (const key of Reflect.ownKeys(item)) {
      if (Array.isArray(item) && key === "length") continue;
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor) ||
          (Array.isArray(item) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= item.length))) {
        throw new Error("Blocked editor evidence must contain only JSON data.");
      }
    }
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index += 1) {
        if (!Object.prototype.hasOwnProperty.call(item, index)) throw new Error("Blocked editor evidence cannot contain sparse arrays.");
        validate(item[index]);
      }
    } else {
      Object.keys(item).forEach((key) => validate(item[key]));
    }
    seen.delete(item);
  }
  validate(value);
  return JSON.parse(JSON.stringify(value));
}

function _blockedEditorEvidenceValidate(record) {
  if (!record || record.schema !== "bcoffense.blocked-editor-evidence/v1" ||
      !_seasonTransitionUuid(record.id) || record.key !== _BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX + record.id ||
      _normalizeWorkspaceSyncLedgerTeamId(record.teamId) !== record.teamId ||
      typeof record.actorId !== "string" || !record.actorId.trim() || record.actorId !== record.actorId.trim() ||
      record.actorId.length > 160 || !["admin", "coach"].includes(record.role) ||
      !["script", "wristband", "callsheet"].includes(record.source) || record.provenance !== "unverified" ||
      typeof record.capturedAt !== "string" || !Number.isFinite(Date.parse(record.capturedAt)) ||
      !record.editor || typeof record.editor !== "object" || Array.isArray(record.editor) ||
      (record.source === "script" && !Array.isArray(record.editor.plays)) ||
      (record.source === "wristband" && !Array.isArray(record.editor.cards)) ||
      (record.source === "callsheet" && (!record.editor.records ||
        typeof record.editor.records !== "object" || Array.isArray(record.editor.records) ||
        !Object.keys(record.editor.records).length))) {
    throw new Error("Blocked editor evidence is invalid. Keep this device for review.");
  }
  return _blockedEditorEvidenceClone(record);
}

function _blockedEditorEvidenceReviewText(record) {
  const current = _blockedEditorEvidenceValidate(record);
  return JSON.stringify({
    schema: "bcoffense.blocked-editor-review/v1",
    capturedAt: current.capturedAt,
    source: current.source,
    context: { teamId: current.teamId, actorId: current.actorId, role: current.role, provenance: current.provenance },
    notice: "Review copy only. Not a complete backup; diagram and video files are not included. Do not automatically restore or publish.",
    editor: current.editor,
  }, null, 2);
}

async function _verifyBlockedEditorEvidenceFile(record, file, owner) {
  const current = _blockedEditorEvidenceValidate(record);
  if (current.teamId !== owner.teamId || current.actorId !== owner.actorId || current.role !== owner.role) {
    throw new Error("This recorded copy belongs to a different account.");
  }
  const expected = new TextEncoder().encode(_blockedEditorEvidenceReviewText(current));
  if (!(file instanceof Blob) || file.size !== expected.byteLength) {
    throw new Error("The selected file does not match this recorded copy. Nothing was removed.");
  }
  const actual = new Uint8Array(await file.arrayBuffer());
  _blockedEditorEvidenceAssertOwner(owner);
  if (actual.length !== expected.length || actual.some((byte, index) => byte !== expected[index])) {
    throw new Error("The selected file does not match this recorded copy. Nothing was removed.");
  }
}

async function _removeVerifiedBlockedEditorEvidence(record, file) {
  const owner = _blockedEditorEvidenceOwner();
  const expected = _blockedEditorEvidenceValidate(record);
  await _verifyBlockedEditorEvidenceFile(expected, file, owner);
  _blockedEditorEvidenceAssertOwner(owner);
  const db = await _openWorkspaceSyncLedgerDB();
  _blockedEditorEvidenceAssertOwner(owner);
  return new Promise((resolve, reject) => {
    let failure = null;
    const tx = db.transaction(_WORKSPACE_SYNC_LEDGER_META_STORE, "readwrite");
    const store = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
    const request = store.get(expected.key);
    request.onsuccess = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        const current = _blockedEditorEvidenceValidate(request.result);
        if (JSON.stringify(current) !== JSON.stringify(expected)) {
          throw new Error("The recorded copy changed or is unavailable. Nothing was removed.");
        }
        store.delete(expected.key);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        resolve();
      } catch (error) {
        reject(new Error("The account changed after removal was issued. The copy may have been removed; keep the verified file and check this device.", { cause: error }));
      }
    };
    tx.onabort = () => reject(failure || tx.error || new Error("The recorded copy could not be removed."));
    tx.onerror = () => reject(failure || tx.error || new Error("The recorded copy could not be removed."));
  });
}

async function _appendBlockedEditorEvidence(source, editor) {
  const owner = _blockedEditorEvidenceOwner();
  const id = crypto.randomUUID();
  const record = _blockedEditorEvidenceValidate({
    key: _BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX + id,
    schema: "bcoffense.blocked-editor-evidence/v1",
    id,
    teamId: owner.teamId,
    actorId: owner.actorId,
    role: owner.role,
    source,
    provenance: "unverified",
    capturedAt: new Date().toISOString(),
    editor: _blockedEditorEvidenceClone(editor),
  });
  const db = await _openWorkspaceSyncLedgerDB();
  _blockedEditorEvidenceAssertOwner(owner);
  const encoder = new TextEncoder();
  const recordBytes = encoder.encode(JSON.stringify(record)).byteLength;
  return new Promise((resolve, reject) => {
    let failure = null;
    let count = 0;
    let bytes = 0;
    const tx = db.transaction(_WORKSPACE_SYNC_LEDGER_META_STORE, "readwrite");
    const store = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
    const range = IDBKeyRange.lowerBound(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX);
    const request = store.openCursor(range);
    request.onsuccess = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        const cursor = request.result;
        if (cursor && typeof cursor.key === "string" && cursor.key.startsWith(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX)) {
          const current = _blockedEditorEvidenceValidate(cursor.value);
          count += 1;
          bytes += encoder.encode(JSON.stringify(current)).byteLength;
          cursor.continue();
          return;
        }
        if (count >= _BLOCKED_EDITOR_EVIDENCE_MAX_RECORDS || bytes + recordBytes > _BLOCKED_EDITOR_EVIDENCE_MAX_BYTES) {
          const error = new Error("This device's recovery-copy limit is full. Existing copies were kept; keep this tab open and download the latest work for review.");
          error.code = "BC_EDITOR_EVIDENCE_FULL";
          throw error;
        }
        store.add(record);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        resolve(record);
      } catch (error) {
        reject(new Error("The account changed after the evidence write was issued. It may have been saved under the previous account; keep this device for review.", { cause: error }));
      }
    };
    tx.onabort = () => reject(failure || tx.error || new Error("Blocked editor evidence could not be saved."));
    tx.onerror = () => reject(failure || tx.error || new Error("Blocked editor evidence could not be saved."));
  });
}

async function _listBlockedEditorEvidence() {
  const owner = _blockedEditorEvidenceOwner();
  const db = await _openWorkspaceSyncLedgerDB();
  _blockedEditorEvidenceAssertOwner(owner);
  return new Promise((resolve, reject) => {
    const records = [];
    let failure = null;
    const tx = db.transaction(_WORKSPACE_SYNC_LEDGER_META_STORE, "readonly");
    const range = IDBKeyRange.lowerBound(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX);
    const request = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE).openCursor(range);
    request.onsuccess = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        const cursor = request.result;
        if (!cursor || typeof cursor.key !== "string" || !cursor.key.startsWith(_BLOCKED_EDITOR_EVIDENCE_KEY_PREFIX)) return;
        const record = _blockedEditorEvidenceValidate(cursor.value);
        if (record.teamId === owner.teamId && record.actorId === owner.actorId && record.role === owner.role) {
          records.push(record);
        }
        cursor.continue();
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      try {
        _blockedEditorEvidenceAssertOwner(owner);
        resolve(records);
      } catch (error) {
        reject(error);
      }
    };
    tx.onerror = () => reject(failure || tx.error || new Error("Blocked editor evidence could not be read."));
    tx.onabort = () => reject(failure || tx.error || new Error("Blocked editor evidence could not be read."));
  });
}

function _seasonRecoveryPrefixes() {
  return window.workspaceRecoveryLedger.recoveryPrefixes();
}

function _hasSeasonRecoveryRecords() {
  return window.workspaceRecoveryLedger.hasRecoveryRecords();
}

async function _clearWorkspaceSyncLedgerRecords(assertReady) {
  try {
    const db = await _openWorkspaceSyncLedgerDB();
    if (assertReady) assertReady();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(
        [_WORKSPACE_SYNC_LEDGER_STORE, _WORKSPACE_SYNC_LEDGER_META_STORE],
        "readwrite",
      );
      const metadata = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
      const requests = _seasonRecoveryPrefixes().map((prefix) => metadata.openCursor(IDBKeyRange.lowerBound(prefix)));
      let blocked = false;
      let failure;
      let remaining = requests.length;
      requests.forEach((request) => {
        request.onsuccess = () => {
          try {
            if (assertReady) assertReady();
            if (request.result && window.workspaceRecoveryLedger.isRecoveryKey(request.result.key)) {
              blocked = true;
              tx.abort();
              return;
            }
            if (--remaining === 0) {
              tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE).clear();
              metadata.clear();
            }
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Could not clear the pending team-sync journal."));
      tx.onabort = () => reject(failure || (blocked
        ? new Error("Season or blocked editor evidence needs recovery before the team-sync journal can be cleared.")
        : tx.error || new Error("Could not clear the pending team-sync journal.")));
    });
    return true;
  } catch (err) {
    if (err?.code === "BC_TAB_LOCK_LOST" || err?.code === "BC_TAB_LOCK_BUSY") throw err;
    throw _workspaceSyncLedgerError("This browser could not clear the pending team-sync journal.", err);
  }
}

function _idbGetPlaybook() {
  return _openPlaybookDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db
          .transaction(_PB_STORE, "readonly")
          .objectStore(_PB_STORE)
          .get(_PB_KEY);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      }),
  );
}

// Keep a small outbox in the playbook database. Safari can suspend the page
// after this transaction commits but before the shared retry ledger opens.
const _PB_OUTBOX_KEY = "current:pending-sync-v1";
async function _playbookOutbox(ackId = "") {
  const db = await _openPlaybookDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(_PB_STORE, ackId ? "readwrite" : "readonly");
    const store = tx.objectStore(_PB_STORE);
    const read = store.get(_PB_OUTBOX_KEY);
    read.onsuccess = () => {
      if (ackId && read.result?.id === ackId) store.delete(_PB_OUTBOX_KEY);
    };
    tx.oncomplete = () => resolve(read.result || null);
    tx.onabort = () => reject(tx.error || new Error("Could not verify the playbook retry record."));
  });
}

function _idbSetPlaybook(data, assertReady, marker = null) {
  return _openPlaybookDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PB_STORE, "readwrite");
        if (marker) tx.objectStore(_PB_STORE).put(marker, _PB_OUTBOX_KEY);
        let req;
        try { req = tx.objectStore(_PB_STORE).put(data, _PB_KEY); }
        catch (error) { tx.abort(); reject(error); return; }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || req.error || new Error("Playbook transaction aborted"));
      });
    },
  );
}

function _idbSetPlaybookIfUnchanged(data, expectedJson, assertReady, marker = null) {
  return _openPlaybookDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PB_STORE, "readwrite");
        const store = tx.objectStore(_PB_STORE);
        const request = store.get(_PB_KEY);
        let failure;
        request.onsuccess = () => {
          try {
            if (assertReady) assertReady();
            const missing = request.result === undefined;
            if ((!missing && !Array.isArray(request.result)) ||
                JSON.stringify(missing ? null : request.result) !== expectedJson) {
              failure = new Error("The saved playbook changed before this update.");
              failure.code = "BC_PLAYBOOK_WRITE_CONFLICT";
              tx.abort();
              return;
            }
            if (marker) store.put(marker, _PB_OUTBOX_KEY);
            store.put(data, _PB_KEY);
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
        request.onerror = () => {
          failure = request.error || new Error("Could not check the saved playbook.");
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure || tx.error || new Error("Playbook transaction aborted"));
      });
    },
  );
}

function _idbMigrateLegacyPlaybook(data, assertReady) {
  return _openPlaybookDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PB_STORE, "readwrite");
        const store = tx.objectStore(_PB_STORE);
        const request = store.get(_PB_KEY);
        let result;
        let failure;
        request.onsuccess = () => {
          try {
            if (assertReady) assertReady();
            if (request.result === undefined) {
              store.put(data, _PB_KEY);
              result = { data, migrated: true };
            } else if (Array.isArray(request.result)) {
              result = { data: request.result, migrated: false };
            } else {
              throw new Error("The stored playbook is invalid; the legacy copy was preserved.");
            }
          } catch (err) {
            failure = err;
            tx.abort();
          }
        };
        request.onerror = () => {
          failure = request.error || new Error("Could not check the stored playbook.");
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || tx.error || new Error("Playbook migration transaction aborted"));
      });
    },
  );
}

function _idbClearPlaybook(assertReady) {
  return _openPlaybookDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PB_STORE, "readwrite");
        tx.objectStore(_PB_STORE).delete(_PB_OUTBOX_KEY);
        const req = tx.objectStore(_PB_STORE).delete(_PB_KEY);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || req.error || new Error("Playbook clear transaction aborted"));
      });
    },
  );
}

function _openPlayerReleaseDB() {
  if (_playerReleaseDbPromise) return _playerReleaseDbPromise;
  _playerReleaseDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not available"));
      return;
    }
    const req = indexedDB.open(_PLAYER_RELEASE_DB_NAME, _PLAYER_RELEASE_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(_PLAYER_RELEASE_STORE)) {
        db.createObjectStore(_PLAYER_RELEASE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Player release IndexedDB open failed"));
  });
  return _playerReleaseDbPromise;
}

function _playerReleaseRecordKey(teamId, revision) {
  return `${String(teamId || "").trim()}:${String(revision || "").trim()}`;
}

function _idbGetPlayerReleasePlaybook(recordKey) {
  return _openPlayerReleaseDB().then(
    (db) => new Promise((resolve, reject) => {
      const req = db.transaction(_PLAYER_RELEASE_STORE, "readonly")
        .objectStore(_PLAYER_RELEASE_STORE)
        .get(recordKey);
      req.onsuccess = () => {
        const value = req.result;
        resolve(Array.isArray(value?.playbook) ? value.playbook : null);
      };
      req.onerror = () => reject(req.error);
    }),
  );
}

function _idbSetPlayerReleasePlaybook(recordKey, release, assertReady) {
  return _openPlayerReleaseDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PLAYER_RELEASE_STORE, "readwrite");
        const req = tx.objectStore(_PLAYER_RELEASE_STORE).put(release, recordKey);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || req.error || new Error("Player release transaction aborted"));
      });
    },
  );
}

function _idbNormalizePlayerReleasePlaybook(recordKey, playbook, expectedJson, assertReady) {
  return _openPlayerReleaseDB().then(
    (db) => {
      if (assertReady) assertReady();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PLAYER_RELEASE_STORE, "readwrite");
        const store = tx.objectStore(_PLAYER_RELEASE_STORE);
        const request = store.get(recordKey);
        let failure;
        request.onsuccess = () => {
          try {
            if (assertReady) assertReady();
            const record = request.result;
            if (!Array.isArray(record?.playbook) || JSON.stringify(record.playbook) !== expectedJson) {
              failure = new Error("The saved player release changed before normalization.");
              failure.code = "BC_PLAYBOOK_WRITE_CONFLICT";
              tx.abort();
              return;
            }
            store.put({ ...record, playbook }, recordKey);
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
        request.onerror = () => { failure = request.error || new Error("Could not check the player release."); };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure || tx.error || new Error("Player release transaction aborted"));
      });
    },
  );
}

function _idbClearPlayerReleasePlaybooks(assertContext) {
  return _openPlayerReleaseDB().then(
    (db) => {
      if (assertContext) assertContext();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(_PLAYER_RELEASE_STORE, "readwrite");
        const req = tx.objectStore(_PLAYER_RELEASE_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || req.error || new Error("Player release clear transaction aborted"));
      });
    },
  );
}
// ──────────────────────────────────────────────────────────────────────────

let _storageWriteBlockedNoticeAt = 0;

function _storageHandleBlockedAutosave(error, source) {
  if (error?.code !== "BC_TAB_LOCK_BUSY" && error?.code !== "BC_TAB_LOCK_LOST") throw error;
  console.warn(`The ${source} autosave remains unsaved after a coordination block.`, error);
  if (typeof updateSaveStatus === "function") updateSaveStatus("unsaved", source);
  _storageArtifactHeldForReview(source, true);
}

function _storageArtifactHeldForReview(source, notify = false) {
  if (!window.workspaceTabCoordinator.hasBlockedWorkspaceWrites()) return false;
  if (typeof updateSaveStatus === "function") updateSaveStatus("unsaved", source);
  // Session helpers load after storage and can be unavailable during startup.
  if (typeof _sessionScheduleBlockedEditorCapture === "function") _sessionScheduleBlockedEditorCapture(source);
  if (notify || Date.now() - _storageWriteBlockedNoticeAt > 5000) {
    _storageWriteBlockedNoticeAt = Date.now();
    console.warn(`The ${source} save is paused pending workspace review.`);
    if (typeof showToast === "function") {
      const action = typeof createBlockedArtifactReviewDownload === "function"
        ? createBlockedArtifactReviewDownload(source)
        : null;
      showToast("Saving is paused for workspace review. Keep this tab open; unsaved changes may be lost on reload.", {
        type: "error", duration: 15000,
        ...(action ? { actionLabel: "Download review copy", action } : {}),
      });
    }
  }
  return true;
}

function _storageAssertWriteReady(key) {
  // Session changes must remain possible so a protected operation can detect
  // logout or an account switch rather than trapping the old session.
  if (key === STORAGE_KEYS.AUTH_SESSION) return;
  window.workspaceScope?.assertWritable();
  try {
    window.workspaceTabCoordinator.assertWorkspaceMutationReady();
  } catch (error) {
    console.error("Local save blocked by workspace coordination:", error);
    // Both editors can already be dirty when a different workspace write is blocked.
    if (typeof _sessionScheduleBlockedEditorCapture === "function") {
      _sessionScheduleBlockedEditorCapture("script");
      _sessionScheduleBlockedEditorCapture("wristband");
    }
    if (Date.now() - _storageWriteBlockedNoticeAt > 5000 && typeof showToast === "function") {
      _storageWriteBlockedNoticeAt = Date.now();
      showToast("This save was blocked during workspace coordination. Keep this tab open and review your work before continuing.", {
        type: "error", duration: 8000,
      });
    }
    throw error;
  }
}

const storageManager = {
  _lastPressureWarningAt: 0,
  _compactedThisSession: false,

  // Device-only durable retry ledger for automatic canonical workspace
  // publishes. These methods deliberately bypass storageManager.set(): the
  // records are neither team content nor backup data, and IndexedDB gives the
  // compare-and-swap-like transaction semantics localStorage lacks across
  // two open tabs. Cloud sync owns the intent schema and passes a synchronous
  // mutation function so the read/mutate/write stays inside one transaction.
  playbookOutbox: _playbookOutbox,

  getPendingWorkspaceSyncLedger(teamId) {
    return _getWorkspaceSyncLedgerRecord(teamId);
  },

  async mutatePendingWorkspaceSyncLedger(teamId, mutate, options = {}) {
    if (!Object.hasOwn(options, "announcement")) return _mutateWorkspaceSyncLedgerRecord(teamId, mutate);
    const owner = _workspaceAnnouncementOwner();
    if (!owner || owner.teamId !== _normalizeWorkspaceSyncLedgerTeamId(teamId) ||
        typeof options.announcement !== "string" || typeof mutate !== "function") {
      throw new Error("An active team workspace is required to save this announcement.");
    }
    const assertWriteReady = () => {
      _storageAssertWriteReady(STORAGE_KEYS.MOTD);
      if (typeof options.assertReady === "function") options.assertReady();
    };
    const result = await _mutateWorkspaceAnnouncement(owner, (currentValue, currentIntent) => {
      const changed = currentValue !== options.announcement;
      const next = mutate(currentIntent, { changed });
      if (!changed) return { intent: currentIntent, changed };
      const pending = _workspaceSyncLedgerClone(next);
      if (!Array.isArray(pending?.keys) || !pending.keys.includes(STORAGE_KEYS.MOTD)) {
        throw new Error("The announcement could not be added to the team's pending sync journal.");
      }
      const intent = { ...pending, teamId: owner.teamId };
      return { announcement: options.announcement, pending: intent, intent, changed };
    }, assertWriteReady);
    return { intent: result.intent, changed: result.changed };
  },

  async hydrateWorkspaceAnnouncement() {
    const owner = _workspaceAnnouncementOwner();
    if (!owner) return null;
    const requested = ++_workspaceAnnouncementCacheEpoch;
    const value = await _readWorkspaceAnnouncement(owner);
    _assertWorkspaceAnnouncementOwner(owner);
    if (requested === _workspaceAnnouncementCacheEpoch) _cacheWorkspaceAnnouncement(owner, value);
    return value;
  },

  migratePendingWorkspaceSyncLedger(legacyRecords) {
    return _migrateWorkspaceSyncLedgerRecords(legacyRecords);
  },

  async clearPendingWorkspaceSyncLedger(assertReady) {
    const cleared = await _clearWorkspaceSyncLedgerRecords(assertReady);
    _workspaceAnnouncementCacheEpoch += 1;
    _workspaceAnnouncementCache = null;
    return cleared;
  },

  hasSeasonRecoveryRecords() {
    return _hasSeasonRecoveryRecords();
  },

  async hasEditableSeasonCheckpoint({ teamId, seasonId, revision }) {
    const key = _seasonHandoffCheckpointKey(teamId, seasonId);
    const db = await _openWorkspaceSyncLedgerDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([_WORKSPACE_SYNC_LEDGER_META_STORE, _WORKSPACE_SYNC_LEDGER_STORE], "readonly");
      const meta = tx.objectStore(_WORKSPACE_SYNC_LEDGER_META_STORE);
      const records = meta.getAllKeys();
      const intent = tx.objectStore(_WORKSPACE_SYNC_LEDGER_STORE).get(teamId);
      tx.oncomplete = () => {
        const pending = intent.result;
        resolve((records.result.includes(key) || window.workspaceScope?.matches({ teamId, seasonId })) &&
          !records.result.some(window.workspaceRecoveryLedger.isRecoveryKey) &&
          (!pending || (!pending.reviewRequired && !pending.seasonOriginConflict && pending.baseRevision === revision &&
            pending.seasonOrigin?.teamId === teamId && pending.seasonOrigin.seasonId === seasonId)));
      };
      tx.onabort = () => reject(tx.error || new Error("Could not verify the new season on this device."));
    });
  },

  cloneBlockedEditorData(value) {
    return _blockedEditorEvidenceClone(value);
  },

  getBlockedEditorEvidenceReviewText(record) {
    return _blockedEditorEvidenceReviewText(record);
  },

  verifyBlockedEditorEvidenceFile(record, file) {
    return _verifyBlockedEditorEvidenceFile(record, file, _blockedEditorEvidenceOwner());
  },

  removeVerifiedBlockedEditorEvidence(record, file) {
    return _removeVerifiedBlockedEditorEvidence(record, file);
  },

  appendBlockedEditorEvidence(source, editor) {
    return _appendBlockedEditorEvidence(source, editor);
  },

  listBlockedEditorEvidence() {
    return _listBlockedEditorEvidence();
  },

  resumeSeasonTransition(input, operations) {
    return _resumeSeasonTransition(input, operations);
  },

  getPendingSeasonTransition(teamId) {
    return _getSeasonTransition(teamId);
  },

  applyConfirmedSeasonTransition(teamId, operations) {
    return _applyConfirmedSeasonTransition(teamId, operations);
  },

  previewSeasonTransitionHandoff(teamId, operations) {
    return _verifySeasonTransitionHandoff(teamId, operations);
  },

  previewSeasonTransitionRollback(teamId, operations) {
    return _previewSeasonTransitionRollback(teamId, operations);
  },

  rollbackSeasonTransition(teamId, preview, operations) {
    return _rollbackSeasonTransition(teamId, preview, operations);
  },

  get(key, defaultValue = null, options = {}) {
    try {
      if (key === STORAGE_KEYS.MOTD) {
        const owner = _workspaceAnnouncementOwner();
        if (owner) {
          return _workspaceAnnouncementCache?.identity === owner.identity
            ? _workspaceAnnouncementCache.value ?? defaultValue
            : defaultValue;
        }
      }
      const raw = localStorage.getItem(_localStorageKeyFor(key));
      if (raw === null) return defaultValue;
      const value = _lzsDecompress(raw);
      if (options.throwOnError && typeof value !== "string") {
        throw new Error(`Could not decompress ${key}.`);
      }
      return JSON.parse(value);
    } catch (e) {
      console.error(`Error reading ${key} from localStorage:`, e);
      if (options.throwOnError) throw e;
      return defaultValue;
    }
  },

  set(key, value, options = {}) {
    _storageAssertWriteReady(key);
    try {
      const serialized = _lzsCompress(JSON.stringify(value));
      const storageKey = _localStorageKeyFor(key);
      const playerReleaseValue = _isPlayerReleaseStorageActive(key);
      const previous = localStorage.getItem(storageKey);
      localStorage.setItem(storageKey, serialized);
      if (key !== STORAGE_KEYS.AUTH_SESSION) this.maybeWarnStoragePressure();
      if (
        previous !== serialized &&
        !playerReleaseValue &&
        typeof window !== "undefined" &&
        typeof window.queueCloudAutoPush === "function"
      ) {
        // Some values share a record with team data while carrying a small
        // device-only view preference (for example, an opponent's last open
        // tab). Persist that preference locally without turning a navigation
        // click into a full canonical workspace publish.
        if (options?.skipCloudAutoPush !== true) {
          window.queueCloudAutoPush(key, "set");
        }
      }
      return true;
    } catch (e) {
      console.error(`Error writing ${key} to localStorage:`, e);
      if (e.name === "QuotaExceededError") {
        showModal(
          "Storage is full! Please export a backup and clear some saved data.",
          { title: "Storage Full", icon: "⚠️" },
        );
      }
      return false;
    }
  },

  setLocalRecordsTogether(entries) {
    const records = entries.map(([key, value]) => {
      const storageKey = _localStorageKeyFor(key);
      return { key, value, storageKey, previous: localStorage.getItem(storageKey) };
    });
    let attempted = 0;
    try {
      for (const { key, value } of records) {
        attempted++;
        if (!this.set(key, value, { skipCloudAutoPush: true })) throw new Error(`Could not save ${key}.`);
      }
      return true;
    } catch (error) {
      let restoreError = null;
      for (const { storageKey, previous } of records.slice(0, attempted).reverse()) {
        try {
          // Use the exact previous bytes, including legacy values and absent keys.
          if (localStorage.getItem(storageKey) === previous) continue;
          if (previous === null) localStorage.removeItem(storageKey);
          else localStorage.setItem(storageKey, previous);
        } catch (failedRestore) {
          restoreError ??= failedRestore;
        }
      }
      if (restoreError) throw new Error("The previous local records could not be restored.", { cause: restoreError });
      console.warn("Local record update was rolled back:", error);
      return false;
    }
  },

  remove(key) {
    _storageAssertWriteReady(key);
    const storageKey = _localStorageKeyFor(key);
    const playerReleaseValue = _isPlayerReleaseStorageActive(key);
    const hadValue = localStorage.getItem(storageKey) !== null;
    localStorage.removeItem(storageKey);
    if (
      hadValue &&
      !playerReleaseValue &&
      typeof window !== "undefined" &&
      typeof window.queueCloudAutoPush === "function"
    ) {
      window.queueCloudAutoPush(key, "remove");
    }
  },

  // ── Playbook (IndexedDB) ────────────────────────────────────────────────
  // Reads the stored playbook. On first call after v517→v518 upgrade, auto-
  // migrates data from localStorage to IDB and removes the localStorage copy.
  async getPlaybook(opts = {}) {
    const authUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    if (authUser?.role === "player") {
      const state = this.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
      const teamId = String(authUser.teamId || "").trim();
      if (
        !teamId ||
        !state ||
        state.schema !== "bcoffense.player-release/v1" ||
        state.teamId !== teamId ||
        !state.revision ||
        !state.releaseKey
      ) {
        // A player must never fall through to the editable coach database.
        return null;
      }
      try {
        return await _idbGetPlayerReleasePlaybook(String(state.releaseKey));
      } catch (err) {
        console.error("getPlaybook player release IDB error:", err);
        if (opts.requireReliableRead) throw err;
        return null;
      }
    }
    try {
      let data = await _idbGetPlaybook();
      if (data === null) {
        // First run or IDB empty — migrate from localStorage if data exists there.
        const raw = localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
        if (raw !== null) {
          const json = _lzsDecompress(raw);
          const parsed = safeJSONParse(json, null);
          if (Array.isArray(parsed)) {
            data = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
              const migration = await _idbMigrateLegacyPlaybook(parsed, assertReady);
              assertReady();
              const migratedData = migration.data;
              if (migration.migrated) {
                const stored = await _idbGetPlaybook();
                assertReady();
                if (!Array.isArray(stored)) {
                  throw new Error("The stored playbook could not be verified after migration; the legacy copy was preserved.");
                }
                if (JSON.stringify(parsed) === JSON.stringify(stored) &&
                    localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK)) === raw) {
                  localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
                } else {
                  console.warn("Playbook migration preserved a legacy copy because local data changed during migration or verification.");
                }
                _pbEstimatedBytes = new Blob([JSON.stringify(stored)]).size;
                console.debug(
                  `Playbook migrated to IndexedDB (${this.formatBytes(_pbEstimatedBytes)})`,
                );
                return stored;
              }
              console.warn("Playbook migration preserved a legacy copy because local data changed during migration or verification.");
              _pbEstimatedBytes = new Blob([JSON.stringify(migratedData)]).size;
              return migratedData;
            });
          } else if (opts.requireReliableRead) {
            throw new Error("The local playbook could not be read reliably.");
          }
        }
      } else {
        if (!Array.isArray(data) && opts.requireReliableRead) {
          throw new Error("The stored playbook is invalid.");
        }
        _pbEstimatedBytes = new Blob([JSON.stringify(data)]).size;
      }
      return Array.isArray(data) ? data : null;
    } catch (err) {
      const coordinationFailure = ["BC_TAB_LOCK_LOST", "BC_TAB_LOCK_BUSY", "BC_TAB_LOCK_UNAVAILABLE"].includes(err?.code);
      console.error(opts.requireReliableRead || coordinationFailure
        ? "getPlaybook could not read safely:"
        : "getPlaybook IDB error, falling back to localStorage:", err);
      if (opts.requireReliableRead || coordinationFailure) throw err;
      return this.get(STORAGE_KEYS.PLAYBOOK, null);
    }
  },

  // Returns whether the IndexedDB transaction committed. Existing callers may
  // ignore the promise; callers requiring confirmed persistence must await it.
  setPlaybook(data, opts = {}) {
    try {
      _storageAssertWriteReady(STORAGE_KEYS.PLAYBOOK);
    } catch (error) {
      return Promise.reject(error);
    }
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => this._setPlaybook(data, opts, assertReady));
  },

  _setPlaybook(data, opts, assertReady) {
    // Variant normalization is additive: legacy plays without the field are
    // untouched, while any present variant records are made safe before every
    // local, restore, and cloud-boundary write.
    if (typeof ensurePlaybookPersonnelVariants === "function") {
      ensurePlaybookPersonnelVariants(data);
    }
    const authUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const playerState = this.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
    const isCurrentPlayerRelease = Boolean(
      authUser?.role === "player" &&
      playerState?.schema === "bcoffense.player-release/v1" &&
      playerState?.teamId === String(authUser.teamId || "").trim() &&
      playerState?.releaseKey,
    );
    if (isCurrentPlayerRelease) {
      if (opts.preservePlayerRelease !== true) {
        console.warn("Blocked an attempted player write to the coach playbook store.");
        return false;
      }
      const write = typeof opts.expectedPlaybookJson === "string"
        ? _idbNormalizePlayerReleasePlaybook(String(playerState.releaseKey), data, opts.expectedPlaybookJson, assertReady)
        : _idbSetPlayerReleasePlaybook(String(playerState.releaseKey), {
          playbook: Array.isArray(data) ? data : [],
          teamId: playerState.teamId,
          revision: playerState.revision,
          stagedAt: new Date().toISOString(),
        }, assertReady);
      return write.then(() => {
        assertReady();
        return true;
      }).catch((err) => {
        assertReady();
        if (err?.code === "BC_PLAYBOOK_WRITE_CONFLICT") throw err;
        console.error("setPlaybook player release IDB error:", err);
        return false;
      });
    }
    // All normal editor/import/restore writes invalidate the player-release
    // marker. The release applicator writes IDB directly, and the one
    // normalization path below opts in explicitly after it has already proved
    // its data came from the scoped server release.
    const guardedWrite = typeof opts.expectedPlaybookJson === "string";
    if (opts.preservePlayerRelease !== true && !guardedWrite) {
      localStorage.removeItem(STORAGE_KEYS.PLAYER_RELEASE_STATE);
    }
    if (!guardedWrite) _pbEstimatedBytes = new Blob([JSON.stringify(data)]).size;
    const assertCommitReady = opts.assertFirstSeason ? () => { assertReady(); opts.assertFirstSeason(); } : assertReady;
    const marker = opts.skipCloudAutoPush === true ? null : this.preparePlaybookRetry?.();
    const verifyOwner = () => {
      assertCommitReady();
      if (marker && authUser !== window.getCurrentAuthUser()) throw new Error("The playbook account changed.");
    };
    const write = guardedWrite
      ? _idbSetPlaybookIfUnchanged(data, opts.expectedPlaybookJson, verifyOwner, marker)
      : _idbSetPlaybook(data, verifyOwner, marker);
    let committed = false;
    return write
      .then(async () => {
        committed = true;
        const queuePublish = () => {
          if (!opts.assertFirstSeason && opts.skipCloudAutoPush !== true &&
              typeof window.queueCloudAutoPush === "function") {
            window.queueCloudAutoPush(STORAGE_KEYS.PLAYBOOK, "set", marker?.id);
          }
        };
        try {
          verifyOwner();
        } catch (lockError) {
          // The edit is on disk. An iOS resume pauses writes while the tab lock
          // revalidates (BC_TAB_LOCK_BUSY); still record the publish intent or
          // a later team pull can replace a saved edit. A truly lost lock
          // belongs to another tab, which owns publishing.
          if (lockError?.code === "BC_TAB_LOCK_BUSY") queuePublish();
          throw lockError;
        }
        queuePublish();
        if (guardedWrite) {
          if (opts.preservePlayerRelease !== true) localStorage.removeItem(STORAGE_KEYS.PLAYER_RELEASE_STATE);
          _pbEstimatedBytes = new Blob([JSON.stringify(data)]).size;
        }
        if (opts.assertFirstSeason) {
          if (!window.queueCloudAutoPush(STORAGE_KEYS.PLAYBOOK, "first-season-play", marker?.id)) {
            throw new Error("The new-season play could not be queued for team sync.");
          }
        }
        const legacyRaw = localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
        if (legacyRaw !== null) {
          const legacy = safeJSONParse(_lzsDecompress(legacyRaw), null);
          try {
            const stored = await _idbGetPlaybook();
            assertReady();
            if (
              Array.isArray(legacy) &&
              JSON.stringify(legacy) === JSON.stringify(stored) &&
              localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK)) === legacyRaw
            ) {
              localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
            } else {
              console.warn("Playbook save preserved a different legacy copy for review.");
            }
          } catch (err) {
            if (err?.code === "BC_TAB_LOCK_LOST") throw err;
            console.warn("Playbook save could not verify the legacy copy; it was preserved:", err);
          }
        }
        return true;
      })
      .catch((err) => {
        assertReady();
        if (guardedWrite || marker) {
          if (err?.code === "BC_PLAYBOOK_WRITE_CONFLICT") throw err;
          if (committed) {
            const failure = new Error("The playbook was saved, but post-save processing failed.");
            failure.code = "BC_PLAYBOOK_POST_SAVE_FAILED";
            failure.cause = err;
            throw failure;
          }
          console.error("setPlaybook guarded IDB write failed; the saved playbook was not replaced:", err);
          return false;
        }
        console.error("setPlaybook IDB error, falling back to localStorage:", err);
        this.set(STORAGE_KEYS.PLAYBOOK, data, { skipCloudAutoPush: opts.skipCloudAutoPush });
        // A stale IndexedDB copy may still take precedence over this fallback.
        return false;
      });
  },

  hasPlayerReleaseCache() {
    const state = this.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
    return Boolean(
      state &&
      typeof state === "object" &&
      state.schema === "bcoffense.player-release/v1" &&
      state.teamId &&
      state.revision &&
      state.releaseKey,
    );
  },

  hasPlayerReleaseCacheForTeam(teamId) {
    const expectedTeamId = String(teamId || "").trim();
    const state = this.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null);
    return Boolean(
      expectedTeamId &&
      state &&
      typeof state === "object" &&
      state.schema === "bcoffense.player-release/v1" &&
      state.teamId === expectedTeamId &&
      state.revision &&
      state.releaseKey,
    );
  },

  // Player-specific quiz/reward data must never move between people when a
  // shared phone or tablet signs in to another account. The released team
  // workspace is safe to reuse for a same-team player; only the private
  // progress/cache keys are cleared on an owner change.
  preparePlayerDeviceForUser(user) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(() =>
      this._preparePlayerDeviceForUser(user),
    );
  },

  _preparePlayerDeviceForUser(user) {
    if (!user || String(user.role || "") !== "player") return { changed: false };
    const identity = _playerDeviceOwnerIdentity(user);
    if (!identity) return { changed: false, unresolved: true };
    const { teamId, owner } = identity;
    const previous = this.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER, null);
    const previousOwner = previous && typeof previous === "object" ? String(previous.owner || "") : "";
    const changed = Boolean(previousOwner && previousOwner !== owner);
    if (changed) {
      PLAYER_DEVICE_PRIVATE_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    }
    localStorage.setItem(STORAGE_KEYS.PLAYER_DEVICE_OWNER, _storedJsonValue({
      owner,
      teamId,
      updatedAt: new Date().toISOString(),
    }));
    return { changed, owner };
  },

  // Atomically enough for browser storage: write the new safe playbook and
  // player-facing values first, then remove every coach-only key from this
  // device. This intentionally bypasses regular storageManager.set(), because
  // applying a server release must never queue a player-side cloud publish.
  async replacePlayerReleaseData(release) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      const source = release && typeof release === "object" ? release : null;
      const teamId = String(source?.release?.teamId || "").trim();
      const revision = String(source?.release?.revision || "").trim();
      const playbook = Array.isArray(source?.playbook) ? source.playbook : null;
      if (!source || source.schema !== "bcoffense.player-release/v1" || !teamId || !revision || !playbook) {
        throw new Error("Player release is incomplete or invalid.");
      }

      const authUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      const playerIdentity = _playerDeviceOwnerIdentity(authUser);
      if (!playerIdentity || playerIdentity.teamId !== teamId) {
        const error = new Error("Player release does not match the signed-in player's team.");
        error.code = "BC_PLAYER_RELEASE_TEAM_MISMATCH";
        throw error;
      }
      this._preparePlayerDeviceForUser(authUser);

      const team = source.team && typeof source.team === "object" ? source.team : {};
      const settings = source.settings && typeof source.settings === "object" ? source.settings : {};
      const releaseKey = _playerReleaseRecordKey(teamId, revision);
      const releaseValues = {
        [STORAGE_KEYS.SAVED_SCRIPTS]: Array.isArray(source.scripts) ? source.scripts : [],
        [STORAGE_KEYS.TEAM_NAME]: String(team.name || ""),
        [STORAGE_KEYS.MOTD]: String(team.motd || ""),
        [STORAGE_KEYS.PLAYER_PORTAL_BRANDING]: team.branding && typeof team.branding === "object" ? team.branding : {},
        [STORAGE_KEYS.PLAYER_QUIZ_SETTINGS]: settings.playerQuizSettings && typeof settings.playerQuizSettings === "object" ? settings.playerQuizSettings : {},
        [STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS]: settings.playerQuizSourceSettings && typeof settings.playerQuizSourceSettings === "object" ? settings.playerQuizSourceSettings : {},
        [STORAGE_KEYS.PLAYER_GAME_PLAN_QUIZ]: source.gamePlanQuiz && typeof source.gamePlanQuiz === "object" ? source.gamePlanQuiz : null,
        [STORAGE_KEYS.PLAYER_SIGNAL_GAME_SETTINGS]: settings.playerSignalGameSettings && typeof settings.playerSignalGameSettings === "object" ? settings.playerSignalGameSettings : {},
        [STORAGE_KEYS.PLAYER_PUBLISH_STATUS]: settings.playerPublishStatus && typeof settings.playerPublishStatus === "object" ? settings.playerPublishStatus : {},
        [STORAGE_KEYS.PLAYER_HELMET_STICKER_TYPES]: Array.isArray(settings.playerHelmetStickerTypes) ? settings.playerHelmetStickerTypes : [],
        [STORAGE_KEYS.SIGNALS]: Array.isArray(source.signals) ? source.signals : [],
        [STORAGE_KEYS.PLAYER_RELEASE_STATE]: {
          schema: source.schema,
          teamId,
          revision,
          seasonName: source.seasonName,
          releaseKey,
          updatedAt: String(source.release?.updatedAt || ""),
          diagramCount: Array.isArray(source.media?.diagramMediaIds) ? source.media.diagramMediaIds.length : 0,
          appliedAt: new Date().toISOString(),
        },
      };

      // Stage the immutable revision before moving the active pointer. Keep
      // the lease check after IndexedDB completes and before localStorage moves.
      await _idbSetPlayerReleasePlaybook(releaseKey, {
        teamId,
        revision,
        playbook,
        stagedAt: new Date().toISOString(),
      }, assertReady);
      assertReady();
      const currentIdentity = _playerDeviceOwnerIdentity(
        typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null,
      );
      if (currentIdentity?.owner !== playerIdentity.owner) {
        const error = new Error("The player account changed before the release could be applied.");
        error.code = "BC_PLAYER_RELEASE_AUTH_CHANGED";
        throw error;
      }
      Object.entries(releaseValues).forEach(([key, value]) => {
        localStorage.setItem(_localStorageKeyFor(key), _storedJsonValue(value));
      });

      // Do not scrub generic localStorage here. It can belong to a coach who
      // later signs back into this shared browser; player release values are
      // isolated by the prefix above and the player playbook/diagram caches use
      // their own IndexedDB databases.
      return releaseValues[STORAGE_KEYS.PLAYER_RELEASE_STATE];
    });
  },
  // ──────────────────────────────────────────────────────────────────────────

  async getAllData(opts = {}) {
    const data = {
      app: "BCOffense",
      version: STORAGE_VERSION,
      exportDate: new Date().toISOString(),
    };

    const announcementOwner = _workspaceAnnouncementOwner();
    _storageKeysForCurrentRole(true).forEach((key) => {
      if (TEAM_BACKUP_EXCLUDED_KEYS.has(key) || (key === STORAGE_KEYS.MOTD && announcementOwner)) return;
      const raw = localStorage.getItem(_localStorageKeyFor(key));
      if (raw !== null) {
        // Always store decompressed JSON strings in backups for portability.
        // This ensures backups are readable and restorable on older app versions.
        const value = _lzsDecompress(raw);
        if (opts.requireReliableRead) {
          if (typeof value !== "string") throw new Error(`Could not decompress ${key}.`);
          JSON.parse(value);
        }
        data[key] = value;
      }
    });

    if (announcementOwner) {
      const value = await _readWorkspaceAnnouncement(announcementOwner);
      _assertWorkspaceAnnouncementOwner(announcementOwner);
      if (value !== null) data[STORAGE_KEYS.MOTD] = JSON.stringify(value);
    }

    // Resolve through the active role-aware store. A player export can never
    // reach the separate editable coach database on a shared browser.
    try {
      const pb = await this.getPlaybook({ requireReliableRead: opts.requireReliableRead === true });
      if (Array.isArray(pb)) {
        data[STORAGE_KEYS.PLAYBOOK] = JSON.stringify(pb);
      }
    } catch (err) {
      console.warn("getAllData: could not read playbook from IDB:", err);
      if (opts.requireReliableRead) throw err;
    }

    return data;
  },

  validateBackup(backup) {
    return validateBackupPayload(backup);
  },

  async confirmBackupRestore(backup, warning = "", { danger = false, returnFocus } = {}) {
    const validation = this.validateBackup(backup);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    const warningText = validation.warnings.length
      ? `\n\nWarnings:\n- ${validation.warnings.join("\n- ")}`
      : "";
    const msg = `This will replace your current data with the backup from ${backup.exportDate
      ? new Date(backup.exportDate).toLocaleDateString()
      : "unknown date"
      }.\n\nItems: ${validation.itemCount}${validation.imageCount ? `\nImages: ${validation.imageCount}` : ""}${warningText}${warning ? `\n\n${warning}` : ""}\n\nContinue?`;
    return showConfirm(msg, {
      title: "Restore Backup",
      icon: "📥",
      confirmText: "Restore",
      danger,
      returnFocus,
    });
  },

  async captureRestoreBaseline(backup) {
    const baseline = {};
    const announcementOwner = _workspaceAnnouncementOwner();
    Object.values(STORAGE_KEYS).forEach((key) => {
      if (key === STORAGE_KEYS.PLAYBOOK || backup[key] === undefined ||
          (key === STORAGE_KEYS.MOTD && announcementOwner)) return;
      const raw = localStorage.getItem(_localStorageKeyFor(key));
      if (raw === null) return;
      const value = _lzsDecompress(raw);
      if (typeof value !== "string") throw new Error(`Could not read ${key} before restore.`);
      JSON.parse(value);
      baseline[key] = value;
    });
    if (announcementOwner && backup[STORAGE_KEYS.MOTD] !== undefined) {
      const value = await _readWorkspaceAnnouncement(announcementOwner);
      _assertWorkspaceAnnouncementOwner(announcementOwner);
      if (value !== null) baseline[STORAGE_KEYS.MOTD] = JSON.stringify(value);
    }
    if (backup[STORAGE_KEYS.PLAYBOOK] !== undefined) {
      const playbook = await this.getPlaybook({ requireReliableRead: true });
      if (playbook !== null) baseline[STORAGE_KEYS.PLAYBOOK] = JSON.stringify(playbook);
    }
    return baseline;
  },

  async restoreAllData(backup, options = { confirmOverwrite: true }) {
    const validation = this.validateBackup(backup);
    if (!validation.valid) {
      throw new Error(validation.errors.join(" "));
    }

    if (options.confirmOverwrite) {
      const ok = await this.confirmBackupRestore(backup, options.confirmWarning);
      if (!ok) return false;
    }

    const restoreWarnings = [...validation.warnings];
    const replaceMissingKeys = Array.isArray(options.replaceMissingKeys)
      ? new Set(options.replaceMissingKeys.map((key) => String(key || "")).filter(Boolean))
      : null;
    let restoreOnlyKeys = null;
    if (options.restoreOnlyKeys !== undefined) {
      const knownKeys = new Set(Object.values(STORAGE_KEYS));
      if (!Array.isArray(options.restoreOnlyKeys) || !options.restoreOnlyKeys.length ||
          options.restoreOnlyKeys.some((key) => !knownKeys.has(key))) {
        throw new Error("The recovery field selection is invalid. No restore was attempted.");
      }
      restoreOnlyKeys = new Set(options.restoreOnlyKeys);
      if (replaceMissingKeys && [...replaceMissingKeys].some((key) => !restoreOnlyKeys.has(key))) {
        throw new Error("The recovery field selection is inconsistent. No restore was attempted.");
      }
    }
    const expectedWorkspace = options.expectedLocalWorkspace;
    if (expectedWorkspace !== undefined &&
        (!expectedWorkspace || typeof expectedWorkspace !== "object" || Array.isArray(expectedWorkspace))) {
      throw new Error("The recovery workspace baseline is invalid. No restore was attempted.");
    }
    const guardedRestore = expectedWorkspace && typeof expectedWorkspace === "object" && !Array.isArray(expectedWorkspace);
    if (restoreOnlyKeys && (!guardedRestore || typeof options.assertRestoreContext !== "function")) {
      throw new Error("A guarded recovery context is required for selected fields. No restore was attempted.");
    }
    const announcementOwner = _workspaceAnnouncementOwner();
    const rawAnnouncement = backup[STORAGE_KEYS.MOTD];
    const includesAnnouncement = (!restoreOnlyKeys || restoreOnlyKeys.has(STORAGE_KEYS.MOTD)) &&
      (rawAnnouncement !== undefined || replaceMissingKeys?.has(STORAGE_KEYS.MOTD));
    const restoresAnnouncement = Boolean(announcementOwner && includesAnnouncement);
    const managedCoach = typeof getCurrentAuthUser === "function" && getCurrentAuthUser()?.managedCoach === true;
    if (includesAnnouncement && !restoresAnnouncement && managedCoach) {
      // Read-only managed restore still writes its local view. Upgrade first
      // so it cannot replace the preceding editor's legacy migration input.
      await _openWorkspaceSyncLedgerDB();
      if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
    }
    const expectedAnnouncementRaw = guardedRestore && restoresAnnouncement ? expectedWorkspace[STORAGE_KEYS.MOTD] : undefined;
    const expectedAnnouncement = expectedAnnouncementRaw === undefined ? null :
      (typeof expectedAnnouncementRaw === "string" ? JSON.parse(expectedAnnouncementRaw) : expectedAnnouncementRaw);
    if (expectedAnnouncement !== null && typeof expectedAnnouncement !== "string") {
      throw new Error("The recovery snapshot has an invalid announcement.");
    }
    const assertAnnouncementUnchanged = (current) => {
      if (guardedRestore && current !== expectedAnnouncement) {
        throw new Error("The saved announcement changed during recovery. Close recovery and review it again.");
      }
    };
    const restoreAnnouncement = async () => {
      const value = rawAnnouncement === undefined ? null : normalizeBackupValueForRestore(STORAGE_KEYS.MOTD,
        typeof rawAnnouncement === "string" ? JSON.parse(rawAnnouncement) : rawAnnouncement, restoreWarnings).value;
      return _mutateWorkspaceAnnouncement(announcementOwner, (current, pending) => {
        if (options.protectPendingWorkspaceAnnouncement === true && pending &&
            (!Array.isArray(pending.keys) || pending.keys.includes(STORAGE_KEYS.MOTD) ||
             (pending.reviewRequired && pending.keys.length === 0))) {
          const error = new Error("The device has a pending team announcement. Review or publish it before updating the workspace.");
          error.code = "BC_WORKSPACE_ANNOUNCEMENT_PENDING";
          throw error;
        }
        assertAnnouncementUnchanged(current);
        return { announcement: value, changed: value !== current };
      }, options.assertRestoreContext);
    };
    let guardedPlaybookCommitted = false;
    let guardedWritesStarted = false;
    let guardedPlaybookValue = null;
    const assertRestoreUnchanged = () => {
      if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
      if (!guardedRestore) return;
      Object.values(STORAGE_KEYS).forEach((key) => {
        if ((restoreOnlyKeys && !restoreOnlyKeys.has(key)) || key === STORAGE_KEYS.PLAYBOOK || key === STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE ||
            (key === STORAGE_KEYS.MOTD && announcementOwner) ||
            (backup[key] === undefined && !replaceMissingKeys?.has(key))) return;
        const expected = Object.prototype.hasOwnProperty.call(expectedWorkspace, key)
          ? expectedWorkspace[key] : null;
        const raw = localStorage.getItem(_localStorageKeyFor(key));
        const actual = raw === null ? null : _lzsDecompress(raw);
        if (actual !== expected) {
          throw new Error("The device workspace changed during recovery. Close recovery and review it again.");
        }
      });
    };

    if (guardedRestore) {
      assertRestoreUnchanged();
      const expectedRaw = expectedWorkspace[STORAGE_KEYS.PLAYBOOK];
      const expected = expectedRaw === undefined ? null
        : typeof expectedRaw === "string" ? JSON.parse(expectedRaw) : expectedRaw;
      if (expected !== null && !Array.isArray(expected)) {
        throw new Error("The recovery snapshot has an invalid playbook.");
      }
      if (restoresAnnouncement) {
        assertAnnouncementUnchanged(await _readWorkspaceAnnouncement(announcementOwner));
        assertRestoreUnchanged();
      }
      if (typeof options.beforeGuardedRestore === "function") options.beforeGuardedRestore();
      const raw = backup[STORAGE_KEYS.PLAYBOOK];
      const hasPlaybook = (!restoreOnlyKeys || restoreOnlyKeys.has(STORAGE_KEYS.PLAYBOOK)) &&
        (raw !== undefined || replaceMissingKeys?.has(STORAGE_KEYS.PLAYBOOK));
      if (hasPlaybook) {
        const parsed = raw === undefined ? [] : typeof raw === "string" ? JSON.parse(raw) : raw;
        const normalized = normalizeBackupValueForRestore(STORAGE_KEYS.PLAYBOOK, parsed, restoreWarnings);
        try {
          await _idbSetPlaybookIfUnchanged(normalized.value, JSON.stringify(expected));
        } catch (error) {
          if (error?.code === "BC_PLAYBOOK_WRITE_CONFLICT") {
            throw new Error("The saved playbook changed during recovery. No workspace fields were restored; close recovery and review it again.");
          }
          console.error("restoreAllData: guarded playbook write failed:", error);
          throw new Error("The playbook could not be saved. No workspace fields were restored.");
        }
        guardedPlaybookCommitted = true;
        guardedPlaybookValue = normalized.value;
      }
      try {
        if (guardedPlaybookCommitted &&
            JSON.stringify(await _idbGetPlaybook()) !== JSON.stringify(guardedPlaybookValue)) {
          throw new Error("The saved playbook changed after recovery wrote it.");
        }
        if (guardedPlaybookCommitted) {
          _pbEstimatedBytes = new Blob([JSON.stringify(guardedPlaybookValue)]).size;
        }
        assertRestoreUnchanged();
        if (restoresAnnouncement) guardedWritesStarted = (await restoreAnnouncement()).changed;
      } catch (error) {
        if (!guardedPlaybookCommitted) throw error;
        throw new Error(`${error.message} The playbook was restored, but other workspace fields were not; review this device before trying again.`);
      }
    } else if (restoresAnnouncement) {
      guardedWritesStarted = (await restoreAnnouncement()).changed;
    }

    try {
      if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
      guardedWritesStarted = true;
      // A coach recovery snapshot is deliberately broader than a player
      // release. Never leave a release marker behind that could bless its
      // restored IndexedDB playbook on a shared device.
      localStorage.removeItem(STORAGE_KEYS.PLAYER_RELEASE_STATE);
      _clearPlayerReleaseStorageValues();
      // Recovery normally merges a portable browser backup, but a staged team
      // workspace recovery needs exact replacement semantics for its explicitly
      // allowlisted keys. This is what makes the pre-restore snapshot a real
      // rollback point: data which exists only in the incoming workspace is
      // removed again when rolling back to a snapshot that does not contain it.
      if (replaceMissingKeys) {
        replaceMissingKeys.forEach((key) => {
          if (key === STORAGE_KEYS.PLAYBOOK || key === STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE ||
              (key === STORAGE_KEYS.MOTD && announcementOwner)) return;
          if (!Object.prototype.hasOwnProperty.call(backup, key)) {
            localStorage.removeItem(_localStorageKeyFor(key));
          }
        });
      }

      Object.values(STORAGE_KEYS).forEach((key) => {
        if (key === STORAGE_KEYS.PLAYBOOK || key === STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE ||
            (key === STORAGE_KEYS.MOTD && announcementOwner) ||
            (restoreOnlyKeys && !restoreOnlyKeys.has(key))) return;
        if (backup[key] !== undefined) {
          const value =
            typeof backup[key] === "string"
              ? safeJSONParse(backup[key], undefined)
              : backup[key];
          if (value !== undefined) {
            const normalized = normalizeBackupValueForRestore(key, value, restoreWarnings);
            localStorage.setItem(_localStorageKeyFor(key), _storedJsonValue(normalized.value));
          }
        }
      });

      // Restore playbook to IndexedDB.
      if (guardedRestore && guardedPlaybookCommitted) {
        const legacyRaw = localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
        if (legacyRaw !== null) {
          const legacy = safeJSONParse(_lzsDecompress(legacyRaw), null);
          if (JSON.stringify(legacy) === JSON.stringify(guardedPlaybookValue) &&
              localStorage.getItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK)) === legacyRaw) {
            localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
          } else {
            console.warn("Recovery preserved a different legacy playbook copy for review.");
          }
        }
      } else if ((!restoreOnlyKeys || restoreOnlyKeys.has(STORAGE_KEYS.PLAYBOOK)) &&
          backup[STORAGE_KEYS.PLAYBOOK] !== undefined) {
        try {
          if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
          const raw = backup[STORAGE_KEYS.PLAYBOOK];
          const parsed = typeof raw === "string" ? safeJSONParse(raw, null) : raw;
          const normalized = normalizeBackupValueForRestore(
            STORAGE_KEYS.PLAYBOOK,
            parsed,
            restoreWarnings,
          );
          if (Array.isArray(normalized.value)) {
            await _idbSetPlaybook(normalized.value);
            if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
            _pbEstimatedBytes = new Blob([JSON.stringify(normalized.value)]).size;
            localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
          }
        } catch (err) {
          console.error("restoreAllData: IDB playbook write failed:", err);
          throw new Error("The playbook could not be saved. This device's workspace may be partially restored.");
        }
      } else if (replaceMissingKeys?.has(STORAGE_KEYS.PLAYBOOK)) {
        try {
          if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
          await _idbSetPlaybook([]);
          if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();
          _pbEstimatedBytes = 0;
          localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.PLAYBOOK));
        } catch (err) {
          console.error("restoreAllData: IDB playbook clear failed:", err);
          throw new Error("The playbook could not be cleared. This device's workspace may be partially restored.");
        }
      }

      try {
        await _idbClearPlayerReleasePlaybooks(options.assertRestoreContext);
      } catch (err) {
        if (err?.code === "BC_TAB_LOCK_LOST") throw err;
        console.warn("restoreAllData: player release cache clear failed:", err);
      }
      if (typeof options.assertRestoreContext === "function") options.assertRestoreContext();

      if (restoreWarnings.length && typeof appDiagnostics !== "undefined") {
        appDiagnostics.mark("storage-restore:normalized", {
          warningCount: restoreWarnings.length,
        });
      }

      if (!guardedRestore) this.compactLocalStorage({ removeExpiredDrafts: true });
      return true;
    } catch (error) {
      if (!guardedPlaybookCommitted && !guardedWritesStarted) throw error;
      console.error("restoreAllData: recovery stopped after workspace writes began:", error);
      throw new Error(`${error.message} The workspace may be partially restored; review this device before trying again.`);
    }
  },

  getStorageInfo() {
    let totalSize = 0;
    const itemSizes = {};

    _storageKeysForCurrentRole(true).forEach((key) => {
      if (key === STORAGE_KEYS.PLAYBOOK) return; // stored in IDB, not localStorage
      const value = localStorage.getItem(_localStorageKeyFor(key));
      if (value) {
        const size = new Blob([value]).size;
        itemSizes[key] = size;
        totalSize += size;
      }
    });

    const estimatedQuotaBytes = 5 * 1024 * 1024;
    const usageRatio = totalSize / estimatedQuotaBytes;
    const largestItems = Object.entries(itemSizes)
      .map(([key, size]) => ({ key, size }))
      .sort((a, b) => b.size - a.size);
    return {
      totalSize,
      totalSizeFormatted: this.formatBytes(totalSize),
      itemSizes,
      largestItems,
      itemCount: Object.keys(itemSizes).length,
      estimatedQuotaBytes,
      estimatedQuotaFormatted: this.formatBytes(estimatedQuotaBytes),
      usageRatio,
      warningLevel:
        usageRatio >= 0.9 ? "danger" : usageRatio >= 0.75 ? "warning" : "ok",
      playbookIDBBytes: _pbEstimatedBytes,
      playbookIDBFormatted: this.formatBytes(_pbEstimatedBytes),
    };
  },

  compactLocalStorage(opts = {}) {
    _storageAssertWriteReady();
    const removeExpiredDrafts = opts.removeExpiredDrafts !== false;
    let beforeBytes = 0;
    let afterBytes = 0;
    let compressedCount = 0;
    let removedDrafts = 0;
    let skippedCount = 0;

    _storageKeysForCurrentRole(true).forEach((key) => {
      if (key === STORAGE_KEYS.PLAYBOOK) return; // playbook belongs in IndexedDB
      const storageKey = _localStorageKeyFor(key);
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return;

      beforeBytes += _storageByteSize(raw);
      const parsed = _parseStoredJson(raw, undefined);
      if (parsed === undefined) {
        afterBytes += _storageByteSize(raw);
        skippedCount += 1;
        return;
      }

      if (
        removeExpiredDrafts &&
        _isDraftStorageKey(key) &&
        isDraftExpired(parsed)
      ) {
        localStorage.removeItem(storageKey);
        removedDrafts += 1;
        return;
      }

      const next = _storedJsonValue(parsed);
      if (next !== raw) {
        try {
          localStorage.setItem(storageKey, next);
          if (!_isLzsEncoded(raw) && _isLzsEncoded(next)) compressedCount += 1;
          afterBytes += _storageByteSize(next);
        } catch (err) {
          console.warn(`Storage compaction skipped ${key}:`, err);
          afterBytes += _storageByteSize(raw);
          skippedCount += 1;
        }
        return;
      }

      afterBytes += _storageByteSize(raw);
    });

    this._compactedThisSession = true;
    const savedBytes = Math.max(0, beforeBytes - afterBytes);
    return {
      beforeBytes,
      afterBytes,
      savedBytes,
      savedFormatted: this.formatBytes(savedBytes),
      compressedCount,
      removedDrafts,
      skippedCount,
    };
  },

  maybeWarnStoragePressure() {
    const now = Date.now();
    if (now - this._lastPressureWarningAt < 10 * 60 * 1000) return;
    if (!this._compactedThisSession) {
      this.compactLocalStorage({ removeExpiredDrafts: true });
    }
    const info = this.getStorageInfo();
    if (info.warningLevel === "ok") return;
    this._lastPressureWarningAt = now;
    const largest = info.largestItems && info.largestItems[0];
    const largestText = largest
      ? ` Largest: ${largest.key} (${this.formatBytes(largest.size)}).`
      : "";
    const message =
      info.warningLevel === "danger"
        ? `Storage is almost full: ${info.totalSizeFormatted} of ${info.estimatedQuotaFormatted}.${largestText}`
        : `Storage is getting full: ${info.totalSizeFormatted} of ${info.estimatedQuotaFormatted}.${largestText}`;
    showToast(message, {
      type: "warning",
      duration: 9000,
      actionLabel: "Review",
      action: "showStorageInfo",
    });
  },

  formatBytes(bytes) {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  },

  clearAll(confirmFirst = true) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertWriterReady) => {
      const assertReady = () => {
        assertWriterReady();
        window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
      };
      assertReady();
      return this._clearAll(confirmFirst, assertReady);
    });
  },

  async _clearAll(confirmFirst, assertReady) {
    if (confirmFirst) {
      const ok = await showConfirm(
        "⚠️ This will delete ALL your saved data including playbook, scripts, wristbands, and settings. This cannot be undone!\n\nAre you sure?",
        {
          title: "Clear All Data",
          icon: "⚠️",
          confirmText: "Delete Everything",
          danger: true,
        },
      );
      if (!ok) {
        return false;
      }
    }
    assertReady();

    if (!_isPlayerStorageRuntime()) {
      try {
        if (await _hasSeasonRecoveryRecords()) {
          assertReady();
          showToast("Season or blocked editor evidence needs recovery. Keep this device's data until it is resolved.", {
            type: "error", duration: 8000,
          });
          return false;
        }
      } catch (error) {
        assertReady();
        console.error("clearAll: season recovery could not be checked:", error);
        showToast("Could not check season recovery. No data was cleared.", { type: "error", duration: 8000 });
        return false;
      }
    }

    assertReady();
    if (_isPlayerStorageRuntime()) {
      _clearPlayerReleaseStorageValues();
      PLAYER_DEVICE_PRIVATE_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    } else {
      Object.values(STORAGE_KEYS).forEach((key) => {
        localStorage.removeItem(_localStorageKeyFor(key));
      });
      _clearPlayerReleaseStorageValues();
    }

    // Also clear the playbook from IndexedDB.
    try {
      await _idbClearPlaybook(assertReady);
      assertReady();
      _pbEstimatedBytes = 0;
    } catch (err) {
      assertReady();
      console.error("clearAll: IDB playbook clear failed:", err);
      throw new Error("The playbook could not be cleared; this device may be partially cleared.", { cause: err });
    }
    try {
      await _idbClearPlayerReleasePlaybooks(assertReady);
      assertReady();
    } catch (err) {
      assertReady();
      console.error("clearAll: player release IDB clear failed:", err);
      throw new Error("The player cache could not be cleared; this device may be partially cleared.", { cause: err });
    }
    if (!_isPlayerStorageRuntime()) {
      try {
        await this.clearPendingWorkspaceSyncLedger(assertReady);
        assertReady();
      } catch (err) {
        assertReady();
        console.error("clearAll: pending team-sync journal clear failed:", err);
        throw new Error("The team-sync journal could not be cleared; this device may be partially cleared.", { cause: err });
      }
    }

    return true;
  },
};

// Supports the CSP-safe integrity probe in app-shell.js. The lexical const
// remains the canonical API; this mirrors its existing cross-file contract.
window.STORAGE_KEYS = STORAGE_KEYS;
window.storageManager = storageManager;

async function storageReviewCrossTabWorkspaceChange() {
  const session = _pbPlaybookWriteSession();
  const choice = await showChoice(
    "This page may not show the latest workspace. Review saved local work and any unsaved screen edits before reloading. The review file does not include unsaved screen edits or media.",
    {
      title: "Workspace Changed in Another Tab",
      option1: "Review local work",
      option2: "Reload page",
    },
  );
  if (_pbPlaybookWriteSession() !== session) {
    await showModal("The signed-in session changed. Review your work again before reloading.", {
      title: "Workspace Changed",
    });
    return;
  }
  if (choice === "option1") {
    const user = getCurrentAuthUser();
    if (!user || !["admin", "coach", "assistant_coach"].includes(user.role) || user.managedCoach === true) {
      await showModal("Local work review is available to an editing coach or admin. Keep this page open and ask an administrator for help.", {
        title: "Review Local Work",
      });
      return;
    }
    document.querySelector('.toast[data-persistent="true"] [data-action="storageReviewCrossTabWorkspaceChange"]')?.closest(".toast")?.remove();
    await window.reviewLocalSeasonWork();
  } else if (choice === "option2") {
    const confirmed = await showConfirm(
      "Reloading can discard unsaved screen edits. Save or review your work first. Continue only if you are ready to reload this page.",
      { title: "Reload Page", confirmText: "Reload", cancelText: "Keep page open", danger: true },
    );
    if (confirmed && _pbPlaybookWriteSession() !== session) {
      await showModal("The signed-in session changed. Review your work again before reloading.", {
        title: "Workspace Changed",
      });
      return;
    }
    if (confirmed) location.reload();
  }
}

(function initCrossTabProtection() {
  let _crossTabToastShown = false;
  let _crossTabNoticeObserver = null;
  function showEmptyWorkspaceCrossTabNotice() {
    if (document.body?.dataset.workspaceSurface !== "upload" ||
        !document.getElementById("backToAppBtn")?.classList.contains("hidden")) {
      _crossTabNoticeObserver?.disconnect();
      _crossTabNoticeObserver = null;
      return;
    }
    if (document.querySelector('.toast [data-action="storageReviewCrossTabWorkspaceChange"]')) return;
    if (document.querySelector('.toast[data-persistent="true"]')) {
      if (!_crossTabNoticeObserver) {
        _crossTabNoticeObserver = new MutationObserver(showEmptyWorkspaceCrossTabNotice);
        _crossTabNoticeObserver.observe(document.body, { childList: true, subtree: true });
      }
      return;
    }
    _crossTabNoticeObserver?.disconnect();
    _crossTabNoticeObserver = null;
    showToast("Team workspace status changed in another tab. This page may be out of date.", {
      type: "warning",
      persistent: true,
      actionLabel: "Review or reload",
      action: "storageReviewCrossTabWorkspaceChange",
    });
  }

  window.addEventListener("storage", (e) => {
    if (!e.key || !Object.values(STORAGE_KEYS).some((key) => _localStorageKeyFor(key) === e.key)) return;
    if (e.key === _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS) &&
        e.newValue !== null &&
        document.body?.dataset.workspaceSurface === "upload" &&
        document.getElementById("backToAppBtn")?.classList.contains("hidden")) {
      showEmptyWorkspaceCrossTabNotice();
      return;
    }
    if (_crossTabToastShown) return;
    _crossTabToastShown = true;
    showToast("⚠️ Data changed in another tab.", {
      duration: 8000,
      actionLabel: "Reload",
      action: "reloadPage",
    });
    setTimeout(() => {
      _crossTabToastShown = false;
    }, 9000);
  });
})();

function _capturePlaybookHydrationContext() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const isPlayer = user?.role === "player";
  return {
    session: _pbPlaybookWriteSession(),
    isPlayer,
    teamId: user?.teamId,
    releaseState: isPlayer ? JSON.stringify(storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null)) : "",
    previousJson: JSON.stringify(plays),
    previousRefs: plays.slice(),
  };
}

function _assertPlaybookHydrationContext(context) {
  if (_pbPlaybookWriteSession() !== context.session ||
      (context.isPlayer && JSON.stringify(storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null)) !== context.releaseState) ||
      JSON.stringify(plays) !== context.previousJson ||
      plays.length !== context.previousRefs.length || plays.some((play, i) => play !== context.previousRefs[i])) {
    const error = new Error("The session or in-memory playbook changed during hydration.");
    error.code = "BC_PLAYBOOK_HYDRATION_CONFLICT";
    throw error;
  }
}

async function normalizeHydratedPlaybook(storedPlaybook, context = _capturePlaybookHydrationContext()) {
  _assertPlaybookHydrationContext(context);
  const expectedJson = JSON.stringify(storedPlaybook);
  const candidate = JSON.parse(expectedJson);
  ensurePlaybookPlayIds(candidate);
  candidate.forEach((play) => migrateLegacyPlayResponsibilities(play));
  if (JSON.stringify(candidate) !== expectedJson) {
    if (context.isPlayer && !storageManager.hasPlayerReleaseCacheForTeam(context.teamId)) {
      throw new Error("The player release changed before playbook normalization.");
    }
    if (await storageManager.setPlaybook(candidate, {
      expectedPlaybookJson: expectedJson,
      preservePlayerRelease: context.isPlayer,
      skipCloudAutoPush: true,
    }) !== true) {
      throw new Error("The normalized playbook could not be saved.");
    }
  }
  _assertPlaybookHydrationContext(context);
  return candidate;
}

async function reloadAppFromStorage(opts = {}) {
  const run = () => _reloadAppFromStorageInternal(opts);
  if (
    window.appStartup &&
    typeof window.appStartup.runCritical === "function"
  ) {
    return window.appStartup.runCritical("storage-reload", run);
  }
  return run();
}

async function _reloadAppFromStorageInternal(opts = {}) {
  const runReloadStep = async (label, callback, required = false) => {
    const run = () => callback();
    try {
      return typeof appDiagnostics !== "undefined"
        ? await appDiagnostics.measure(`storage-reload:${label}`, run)
        : await run();
    } catch (err) {
      console.error(`reloadAppFromStorage step failed: ${label}`, err);
      if (typeof appDiagnostics !== "undefined") {
        appDiagnostics.mark("storage-reload:step-failed", {
          label,
          message: err?.message || String(err),
        });
      }
      if (required) throw err;
      return null;
    }
  };

  if (typeof appDiagnostics !== "undefined") appDiagnostics.mark("storage-reload:start");

  const hydrationContext = _capturePlaybookHydrationContext();
  const storedPlaybook = await runReloadStep("get-playbook", () =>
    storageManager.getPlaybook({ requireReliableRead: true }), true,
  );
  await runReloadStep("playbook-state", async () => {
    if (Array.isArray(storedPlaybook)) {
      plays = await normalizeHydratedPlaybook(storedPlaybook, hydrationContext);
      if (typeof reloadWbLibraryReferences === "function") reloadWbLibraryReferences();
      if (typeof invalidateFilterCache === "function") {
        invalidateFilterCache();
      } else if (typeof invalidatePlaybookRuntimeIndex === "function") {
        invalidatePlaybookRuntimeIndex();
      }
      filteredPlays = [...plays];
      selectedRowIndex = -1;
    }
  }, true);

  await runReloadStep("module-state", () => {
    if (typeof savedSortPresets !== "undefined") {
      savedSortPresets = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {});
    }

    if (typeof periodTemplates !== "undefined") {
      periodTemplates = storageManager.get(STORAGE_KEYS.PERIOD_TEMPLATES, []);
    }

    if (typeof wbCustomSortOrders !== "undefined") {
      wbCustomSortOrders = storageManager.get(
        STORAGE_KEYS.CUSTOM_SORT_ORDERS,
        {},
      );
    }

    if (typeof callSheet !== "undefined") {
      const cs = storageManager.get(STORAGE_KEYS.CALL_SHEET, null);
      if (cs) callSheet = cs;
    }

    if (typeof callSheetSettings !== "undefined") {
      const css = storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS, null);
      if (css) {
        callSheetSettings =
          typeof normalizeCallSheetSettings === "function"
            ? normalizeCallSheetSettings(css)
            : css;
      }
    }

    if (typeof rebuildCallSheetCategoryRegistry === "function") {
      rebuildCallSheetCategoryRegistry();
    }
    if (typeof syncCallSheetCategoryData === "function") {
      syncCallSheetCategoryData();
    }
    if (typeof csCategoryOrder !== "undefined") {
      csCategoryOrder =
        typeof normalizeCallSheetCategoryOrder === "function"
          ? normalizeCallSheetCategoryOrder(
            storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, null),
          )
          : storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, {});
    }
    if (typeof csNotes !== "undefined") {
      csNotes = storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES, {});
    }
    if (typeof csTargets !== "undefined") {
      csTargets = storageManager.get(STORAGE_KEYS.CALLSHEET_TARGETS, {});
    }
    if (typeof csCollapsed !== "undefined") {
      const collapsed = storageManager.get(
        STORAGE_KEYS.CALLSHEET_COLLAPSED,
        [],
      );
      csCollapsed = new Set(Array.isArray(collapsed) ? collapsed : []);
    }

    if (typeof scriptCustomSortOrders !== "undefined") {
      scriptCustomSortOrders = storageManager.get(
        STORAGE_KEYS.SCRIPT_CUSTOM_SORT_ORDERS,
        {},
      );
    }

    if (typeof tendenciesOpponents !== "undefined") {
      tendenciesOpponents = storageManager.get(
        STORAGE_KEYS.DEFENSIVE_TENDENCIES,
        [],
      );
    }

    if (typeof csScoutingOverlayOn !== "undefined") {
      csScoutingOverlayOn = storageManager.get(
        STORAGE_KEYS.CS_SCOUTING_OVERLAY,
        false,
      );
    }
  });

  await runReloadStep("restore-display-state", () => {
    if (typeof restoreCallSheetDisplayOptions === "function") {
      restoreCallSheetDisplayOptions();
    }
    if (typeof resetCallSheetHistoryBaseline === "function") {
      resetCallSheetHistoryBaseline();
    }

    if (typeof restoreScriptDisplayOptions === "function") {
      restoreScriptDisplayOptions();
    }

    if (typeof restoreColumnVisibility === "function") {
      restoreColumnVisibility();
    }

    if (typeof restorePlaybookState === "function") {
      restorePlaybookState();
    }
  });

  await runReloadStep("refresh-derived-state", () => {
    if (typeof renderTeamNameSubtitle === "function") renderTeamNameSubtitle();
    if (typeof populateFilters === "function") {
      populateFilters();
    }
    if (typeof filterPlays === "function") {
      filterPlays({ persistViewState: false });
    } else if (Array.isArray(plays)) {
      filteredPlays = [...plays];
    }
    if (typeof updateGameWeekBar === "function") {
      updateGameWeekBar();
    }
    if (typeof updateTabBadges === "function") {
      updateTabBadges();
    }
  });

  const requestedTab = String(opts.targetTab || "").trim();
  const canUseRequestedTab =
    requestedTab &&
    (typeof canAccessTab !== "function" || canAccessTab(requestedTab));
  const activeTab = canUseRequestedTab
    ? requestedTab
    : (typeof currentActiveTab !== "undefined"
        ? currentActiveTab
        : document.body?.dataset.activeTab);
  await runReloadStep("render-active-surfaces", () => {
    if (opts.refreshActiveTab !== false && activeTab && typeof showTab === "function") {
      showTab(activeTab);
    } else {
      if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
      if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
      if (typeof requestRenderDashboard === "function" && activeTab === "dashboard") {
        requestRenderDashboard();
      }
    }
  });

  if (typeof appDiagnostics !== "undefined") {
    appDiagnostics.mark("storage-reload:done", {
      activeTab: activeTab || "",
      playCount: Array.isArray(plays) ? plays.length : 0,
    });
  }
}
