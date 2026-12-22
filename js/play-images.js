/* play-images.js — Play image storage (IndexedDB)
   Stores per-play images keyed by playSignature(). Survives offline,
   no localStorage quota issues, lazy-loaded into a runtime cache so
   render paths stay synchronous.

   Public API (all global):
     await playImages.ready()                    → opens DB
     await playImages.set(sig, blob)             → store/replace image
     await playImages.delete(sig)                → remove
     await playImages.get(sig)                   → returns Blob or null
     await playImages.keys()                     → array of all sigs
     await playImages.exportAll()                → { sig: dataURL, ... }  (for backup)
     await playImages.importAll(map, opts)       → restore from backup
     playImages.urlFor(sig)                      → cached object URL or null (sync)
     playImages.ensureUrl(sig)                   → load one object URL on demand
     playImages.has(sig)                         → bool (from key cache)
     playImages.signaturesForPlay(play)           → current/source/legacy keys
     playImages.storedSignatureForPlay(play)      → first stored compatible key
     playImages.ensureUrlForPlay(play)            → resolve + load compatible image
     playImages.ensureDisplayUrlForPlay(play)     → strict display-safe image
     playImages.loadKeys()                       → load image keys without blobs
     playImages.buildSyncPlan()                  → manual sync scope counts
     playImages.prefetchAll()                    → load every blob into URL cache
     playImages.compress(file, opts)             → Blob (resize + JPEG re-encode)
     playImages.pushRemote(play, blob, opts)      → upload/queue; createOnly forbids replacement, including retries
*/

(function () {
  // Coach authoring diagrams and player download caches must never share an
  // IndexedDB store. A shared browser can switch roles without letting a
  // player render an old coach blob under a coincidentally matching media ID,
  // and a player release refresh must never erase a coach's local work.
  const COACH_DB_NAME = window.workspaceScope?.databaseName("bcoffense-images") || "bcoffense-images";
  const PLAYER_DB_NAME = "bcoffense-player-images";
  const DB_VERSION = 1;
  const STORE = "playImages";
  const PREFETCH_CONCURRENCY = 4;
  const EXPORT_CONCURRENCY = 3;
  const IMPORT_CONCURRENCY = 3;
  const MAX_SOURCE_BYTES = 14 * 1024 * 1024;
  const BOARD_PREVIEW_DIMENSION = 192;
  const BOARD_PREVIEW_MAX_BYTES = 32 * 1024;
  let activeBoardPreviews = 0;
  const DIAGRAM_UPLOAD_QUEUE_LIMIT = 100;
  const REMOTE_MEDIA_TIMEOUT_MS = 8000;
  // Diagram files can be several MB on cellular; a longer window avoids
  // treating a slow first byte as a failed load.
  const REMOTE_FILE_TIMEOUT_MS = 20000;
  const REMOTE_MANIFEST_TTL_MS = 45 * 1000;
  const REMOTE_MANIFEST_NEGATIVE_TTL_MS = 2500;
  // A full playbook can contain several hundred plays. Keep manifest warming
  // deliberately bounded so a partially unavailable batch endpoint never
  // turns into hundreds of simultaneous per-play requests.
  const REMOTE_MANIFEST_BATCH_CONCURRENCY = 3;
  const REMOTE_MANIFEST_FALLBACK_CONCURRENCY = 4;

  function _piOpenOverlayLayer(overlay, options = {}) {
    document.body.appendChild(overlay);
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        id: overlay.id,
        scrollElement: overlay.id,
        blocking: true,
        ...options,
      });
    } else if (typeof trapFocus === "function") {
      trapFocus(overlay);
    }
  }

  function _piCloseOverlayLayer(id, options = {}) {
    const overlay = document.getElementById(id);
    if (!overlay) return;
    if (typeof closeLayer === "function") closeLayer(overlay, options);
    overlay.remove();
  }

  const PLAY_IMAGE_SOURCE_FIELDS = [
    "type",
    "personnel",
    "formation",
    "formTag1",
    "formTag2",
    "under",
    "back",
    "shift",
    "motion",
    "protection",
    "lineCall",
    "play",
    "playTag1",
    "playTag2",
    "basePlay",
    "oneWord",
    "preferredSituation",
    "preferredDown",
    "preferredDistance",
    "preferredHash",
    "preferredFieldPosition",
    "tempo",
    "practiceFront",
    "practiceDefense",
    "practiceCoverage",
    "practiceBlitz",
    "practiceStunt",
    "keyPlayer1",
    "keyPlayer2",
    "keyPlayer3",
    "keyPlayerName1",
    "keyPlayerName2",
    "keyPlayerName3",
    "constraint1",
    "constraint2",
    "constraint3",
    "hitChart1",
    "hitChart2",
    "hitChart3",
    "deadVs",
    "opponent",
  ];

  const _dbPromises = new Map();
  let _activeDatabaseName = "";
  const _urlCache = new Map(); // sig → object URL
  const _urlPromiseCache = new Map(); // sig → pending object URL Promise
  const _urlVersions = new Map(); // sig → invalidation counter
  const _knownKeys = new Set();
  const _remoteManifestCache = new Map();
  let _remoteAuthBlocked = false;
  let _keysPromise = null;
  let _keysPromiseDatabase = "";
  let _keysLoaded = false;
  let _hoverPreviewInstalled = false;

  function _normalizeSig(sig) {
    return sig === null || sig === undefined ? "" : String(sig);
  }

  function _databaseNameForCurrentRole() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    return user?.role === "player" ? PLAYER_DB_NAME : COACH_DB_NAME;
  }

  function _ensureActiveDatabase() {
    const nextDatabaseName = _databaseNameForCurrentRole();
    if (_activeDatabaseName && _activeDatabaseName !== nextDatabaseName) {
      // Object URLs and key caches belong to the previous role's database.
      // Drop only runtime references; both persistent stores remain intact.
      _revokeAll();
      _knownKeys.clear();
      _keysPromise = null;
      _keysPromiseDatabase = "";
      _keysLoaded = false;
      _remoteManifestCache.clear();
    }
    _activeDatabaseName = nextDatabaseName;
    return nextDatabaseName;
  }

  function _cacheRemoteManifest(identityKey, result) {
    if (!identityKey || !result) return result;
    const value = { ...result, checkedAt: Date.now() };
    _remoteManifestCache.set(identityKey, value);
    return value;
  }

  function _getCachedRemoteManifest(identityKey) {
    const cached = _remoteManifestCache.get(identityKey);
    if (!cached) return null;
    const ttl = cached.published ? REMOTE_MANIFEST_TTL_MS : REMOTE_MANIFEST_NEGATIVE_TTL_MS;
    if (Date.now() - Number(cached.checkedAt || 0) <= ttl) return cached;
    _remoteManifestCache.delete(identityKey);
    return null;
  }

  // A 429/408/5xx from the manifest service means it is temporarily overloaded,
  // not that a diagram is missing. Callers back off on this instead of fanning
  // out one request per play, which would amplify the overload into a cascade.
  function _isTransientOverloadStatus(status) {
    const code = Number(status) || 0;
    return code === 408 || code === 429 || (code >= 500 && code <= 599);
  }

  function _openDB() {
    const databaseName = _ensureActiveDatabase();
    const existing = _dbPromises.get(databaseName);
    if (existing) return existing;
    const promise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not available"));
        return;
      }
      const req = indexedDB.open(databaseName, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
    _dbPromises.set(databaseName, promise);
    return promise;
  }

  function _tx(mode) {
    return _openDB().then((db) => db.transaction(STORE, mode).objectStore(STORE));
  }

  async function ready() {
    _ensureActiveDatabase();
    await _openDB();
    return true;
  }

  async function _put(sig, blob) {
    const store = await _tx("readwrite");
    return new Promise((resolve, reject) => {
      const req = store.put(blob, sig);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function _get(sig) {
    const store = await _tx("readonly");
    return new Promise((resolve, reject) => {
      const req = store.get(sig);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function _del(sig) {
    const store = await _tx("readwrite");
    return new Promise((resolve, reject) => {
      const req = store.delete(sig);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function _clear() {
    const store = await _tx("readwrite");
    return new Promise((resolve, reject) => {
      const req = store.clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function _keys() {
    const store = await _tx("readonly");
    return new Promise((resolve, reject) => {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadKeys() {
    const databaseName = _ensureActiveDatabase();
    if (_keysPromise && _keysPromiseDatabase === databaseName) return _keysPromise;
    _keysPromiseDatabase = databaseName;
    _keysPromise = _keys()
      .then((allKeys) => {
        if (databaseName !== _activeDatabaseName) return loadKeys();
        const normalized = allKeys.map(_normalizeSig).filter(Boolean);
        _knownKeys.clear();
        normalized.forEach((sig) => _knownKeys.add(sig));
        _keysLoaded = true;
        try {
          window.dispatchEvent(
            new CustomEvent("play-images-ready", {
              detail: { count: normalized.length },
            }),
          );
        } catch (_e) { /* ignore */ }
        return normalized;
      })
      .catch((err) => {
        _keysPromise = null;
        _keysPromiseDatabase = "";
        _keysLoaded = false;
        throw err;
      });
    return _keysPromise;
  }

  function isKeyCacheReady() {
    return _keysLoaded;
  }

  function _bumpUrlVersion(sig) {
    const key = _normalizeSig(sig);
    if (!key) return;
    _urlVersions.set(key, (_urlVersions.get(key) || 0) + 1);
  }

  function _revoke(sig) {
    const key = _normalizeSig(sig);
    if (!key) return;
    const url = _urlCache.get(key);
    if (url) {
      try { URL.revokeObjectURL(url); } catch (_e) { /* ignore */ }
    }
    _urlCache.delete(key);
    _urlPromiseCache.delete(key);
    _bumpUrlVersion(key);
  }

  function _revokeAll() {
    const touched = new Set([
      ..._knownKeys,
      ..._urlCache.keys(),
      ..._urlPromiseCache.keys(),
    ]);
    _urlCache.forEach((url) => {
      try { URL.revokeObjectURL(url); } catch (_e) { /* ignore */ }
    });
    _urlCache.clear();
    _urlPromiseCache.clear();
    touched.forEach(_bumpUrlVersion);
  }

  // A downloaded player diagram is immediately useful even when the browser
  // refuses persistent storage (notably Safari Private Browsing and hardened
  // profiles). Keep this runtime-only URL separate from the durable IDB write:
  // it is revoked on role change/pagehide just like every other object URL.
  function _cacheBlobUrl(sig, blob, options = {}) {
    const key = _normalizeSig(sig);
    if (!key || !blob || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
    _revoke(key);
    if (options.persisted === true) {
      _knownKeys.add(key);
      _keysPromise = null;
    }
    const url = URL.createObjectURL(blob);
    _urlCache.set(key, url);
    return url;
  }

  async function _withConcurrency(items, limit, worker) {
    const list = Array.from(items || []);
    if (!list.length) return;
    let index = 0;
    const workers = Array.from(
      { length: Math.max(1, Math.min(limit || 1, list.length)) },
      async () => {
        while (index < list.length) {
          const item = list[index++];
          await worker(item);
        }
      },
    );
    await Promise.all(workers);
  }

  async function set(sig, blob, options = {}) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    if (!key || !blob) return false;
    await _put(key, blob);
    _cacheBlobUrl(key, blob, { persisted: true });
    // Downloading an already-published diagram must not look like a coach
    // edit. Otherwise the cache write broadcasts a change event that can
    // rebuild an open player presentation while it is loading this same file.
    if (options.emit !== false) _emitChange(key);
    return true;
  }

  async function _cacheRemoteBlobForDisplay(sig, blob) {
    try {
      await set(sig, blob, { emit: false });
      return {
        url: _urlCache.get(_normalizeSig(sig)) || null,
        persisted: true,
      };
    } catch (_err) {
      // Persistent storage is an optimization, never a prerequisite for
      // displaying an already-authorized network response. This URL lasts for
      // the current page only and is deliberately not represented as a saved
      // offline cache entry.
      return {
        url: _cacheBlobUrl(sig, blob, { persisted: false }),
        persisted: false,
      };
    }
  }

  async function del(sig) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    if (!key) return false;
    await _del(key);
    _revoke(key);
    _knownKeys.delete(key);
    _keysPromise = null;
    _emitChange(key);
    return true;
  }

  async function get(sig) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    if (!key) return null;
    return _get(key);
  }

  function urlFor(sig) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    if (!key) return null;
    return _urlCache.get(key) || null;
  }

  async function ensureUrl(sig) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    if (!key) return null;
    const existing = urlFor(key);
    if (existing) return existing;
    const pending = _urlPromiseCache.get(key);
    if (pending) return pending;

    const version = _urlVersions.get(key) || 0;
    const promise = _get(key)
      .then(async (blob) => {
        if ((_urlVersions.get(key) || 0) !== version) {
          return _urlCache.get(key) || null;
        }
        if (!blob) {
          _knownKeys.delete(key);
          _keysPromise = null;
          return null;
        }
        // A cached copy whose file Safari discarded would otherwise yield a
        // blob URL that fails on every load. Treat it as missing so the
        // published diagram is fetched again.
        if (typeof window.mediaUploadOutbox?.isBlobReadable === "function"
          && !(await window.mediaUploadOutbox.isBlobReadable(blob))) {
          if ((_urlVersions.get(key) || 0) !== version) return _urlCache.get(key) || null;
          _knownKeys.delete(key);
          _keysPromise = null;
          _del(key).catch((error) => console.warn("Unreadable cached diagram could not be cleared:", error));
          return null;
        }
        if ((_urlVersions.get(key) || 0) !== version) {
          return _urlCache.get(key) || null;
        }
        _knownKeys.add(key);
        const url = URL.createObjectURL(blob);
        _urlCache.set(key, url);
        return url;
      })
      .finally(() => {
        if (_urlPromiseCache.get(key) === promise) _urlPromiseCache.delete(key);
      });
    _urlPromiseCache.set(key, promise);
    return promise;
  }

  function has(sig) {
    _ensureActiveDatabase();
    const key = _normalizeSig(sig);
    return !!key && (_urlCache.has(key) || _knownKeys.has(key));
  }

  function _findSourcePlay(play) {
    if (!play || typeof play !== "object") return null;
    const runtimeIndex =
      typeof getPlaybookRuntimeIndex === "function"
        ? getPlaybookRuntimeIndex()
        : null;

    if (runtimeIndex?.byPlay?.has(play)) return play;

    if (play.seasonMediaIsolated === true) {
      const mediaId = _normalizeSig(play.mediaId);
      const indexed = mediaId && runtimeIndex?.byId?.get(mediaId)?.play;
      return indexed?.seasonMediaIsolated === true && _normalizeSig(indexed.mediaId) === mediaId
        ? indexed
        : null;
    }

    const sourceIds = [
      play.playbookId,
      play.sourcePlayId,
      play.originalPlayId,
      play.id,
    ]
      .map(_normalizeSig)
      .filter(Boolean);
    for (const sourceId of sourceIds) {
      const indexed = runtimeIndex?.byId?.get(sourceId);
      if (indexed?.play) return indexed.play;
    }
    const playbook = typeof plays !== "undefined" && Array.isArray(plays)
      ? plays
      : [];
    if (!playbook.length) return null;

    if (typeof getPlayIdentityKey === "function") {
      const sourceKey = getPlayIdentityKey(
        play,
        PLAY_IMAGE_SOURCE_FIELDS,
        { trim: false },
      );
      if (sourceKey) {
        const exact = playbook.find(
          (candidate) =>
            candidate?.seasonMediaIsolated !== true &&
            getPlayIdentityKey(candidate, PLAY_IMAGE_SOURCE_FIELDS, {
              trim: false,
            }) === sourceKey,
        );
        if (exact) return exact;
      }
    }

    if (typeof playsMatch === "function") {
      return playbook.find((candidate) =>
        candidate?.seasonMediaIsolated !== true && playsMatch(candidate, play),
      ) || null;
    }
    return null;
  }

  function signaturesForPlay(play) {
    if (!play || typeof playSignature !== "function") return [];
    const sourcePlay = _findSourcePlay(play);
    // The cloud media ID is the canonical storage key. Keep it in the shared
    // signature list as well as the legacy/source IDs so an image fetched from
    // R2 can be found immediately by every caller (packet printing, playbook,
    // editor, and presentation) instead of only by the fetch that loaded it.
    const mediaId = typeof getPlayMediaId === "function"
      ? getPlayMediaId(sourcePlay || play)
      : String(sourcePlay?.mediaId || play?.mediaId || "").trim();
    if (play.seasonMediaIsolated === true || sourcePlay?.seasonMediaIsolated === true) {
      return [_normalizeSig((sourcePlay || play).mediaId)].filter(Boolean);
    }
    const candidates = [
      mediaId,
      play.playbookId,
      play.sourcePlayId,
      play.originalPlayId,
      sourcePlay ? playSignature(sourcePlay) : "",
      playSignature(play),
      sourcePlay && typeof getPlayIdentityKey === "function"
        ? getPlayIdentityKey(sourcePlay, "tag")
        : "",
      typeof getPlayIdentityKey === "function"
        ? getPlayIdentityKey(play, "tag")
        : "",
    ]
      .map(_normalizeSig)
      .filter(Boolean);
    return [...new Set(candidates)];
  }

  function _playbookForImageLookup() {
    return typeof plays !== "undefined" && Array.isArray(plays) ? plays : [];
  }

  function _isUniqueIdentityKey(identityKey, targetPlay, mode = "tag") {
    const key = _normalizeSig(identityKey);
    if (!key || typeof getPlayIdentityKey !== "function") return false;
    const playbook = _playbookForImageLookup();
    if (!playbook.length) return true;
    const matches = playbook.filter(
      (candidate) => getPlayIdentityKey(candidate, mode) === key,
    );
    if (matches.length !== 1) return false;
    if (matches[0]?.seasonMediaIsolated === true && matches[0] !== targetPlay) return false;
    if (!targetPlay) return true;
    return (
      matches[0] === targetPlay ||
      (typeof playsMatch === "function" && playsMatch(matches[0], targetPlay))
    );
  }

  function _sourceIdentityKeyForPlay(play) {
    if (!play || typeof getPlayIdentityKey !== "function") return "";
    const sourcePlay = _findSourcePlay(play) || play;
    return getPlayIdentityKey(sourcePlay, PLAY_IMAGE_SOURCE_FIELDS, {
      trim: false,
    });
  }

  function _isSourceIdentityKey(sig) {
    const key = _normalizeSig(sig);
    return Boolean(
      key &&
      key.includes("|") &&
      key.split("|").length === PLAY_IMAGE_SOURCE_FIELDS.length
    );
  }

  function displaySignaturesForPlay(play) {
    if (!play || typeof playSignature !== "function") return [];
    const sourcePlay = _findSourcePlay(play);
    // R2 downloads are cached by this exact key. Omitting it here meant a
    // successful canonical download could still render as "No attached
    // diagram" on a copied script row whose legacy IDs differed from the
    // current playbook record.
    const mediaId = typeof getPlayMediaId === "function"
      ? getPlayMediaId(sourcePlay || play)
      : String(sourcePlay?.mediaId || play?.mediaId || "").trim();
    if (play.seasonMediaIsolated === true || sourcePlay?.seasonMediaIsolated === true) {
      return [_normalizeSig((sourcePlay || play).mediaId)].filter(Boolean);
    }
    const exactCandidates = [
      mediaId,
      play.playbookId,
      play.sourcePlayId,
      play.originalPlayId,
      sourcePlay ? sourcePlay.id : "",
      play.id,
    ]
      .map(_normalizeSig)
      .filter(Boolean);

    const identityCandidates = [];
    const sourceIdentityKey = _sourceIdentityKeyForPlay(sourcePlay || play);
    if (
      sourceIdentityKey &&
      _isUniqueIdentityKey(
        sourceIdentityKey,
        sourcePlay || play,
        PLAY_IMAGE_SOURCE_FIELDS,
      )
    ) {
      identityCandidates.push(sourceIdentityKey);
    }
    if (sourcePlay && typeof getPlayIdentityKey === "function") {
      const sourceTagKey = getPlayIdentityKey(sourcePlay, "tag");
      if (_isUniqueIdentityKey(sourceTagKey, sourcePlay, "tag")) {
        identityCandidates.push(sourceTagKey);
      }
    }
    if (typeof getPlayIdentityKey === "function") {
      const playTagKey = getPlayIdentityKey(play, "tag");
      if (_isUniqueIdentityKey(playTagKey, sourcePlay || play, "tag")) {
        identityCandidates.push(playTagKey);
      }
    }

    return [...new Set([...exactCandidates, ...identityCandidates])];
  }

  function urlForDisplayPlay(play) {
    for (const signature of displaySignaturesForPlay(play)) {
      const url = urlFor(signature);
      if (url) return url;
    }
    return null;
  }

  function urlForPlay(play) {
    for (const signature of signaturesForPlay(play)) {
      const url = urlFor(signature);
      if (url) return url;
    }
    return null;
  }

  // ── Remote (R2-backed) image helpers ───────────────────────────────────
  // Images are pushed to R2 under the stable playbook source ID so all auth
  // roles (including players) resolve the exact diagram selected by a coach.
  // Content-derived keys remain read-only fallbacks for diagrams published by
  // earlier builds; they are not safe as a canonical key because two script
  // copies can normalize to the same content identity.

  function _remoteAvailable() {
    return (
      typeof location !== "undefined" &&
      location.protocol !== "file:" &&
      typeof fetch === "function"
    );
  }

  async function _hasRemoteMediaSession() {
    if (typeof window.whenAuthReady === "function") {
      await window.whenAuthReady().catch(() => null);
    }
    const user = typeof window.getCurrentAuthUser === "function"
      ? window.getCurrentAuthUser()
      : null;
    if (user) {
      _remoteAuthBlocked = false;
      return true;
    }
    return false;
  }

  function _notifyRemoteAuthRequired() {
    if (_remoteAuthBlocked) return;
    _remoteAuthBlocked = true;
    try {
      window.dispatchEvent(new CustomEvent("bc-auth-session-required", {
        detail: { message: "Your secure session ended. Sign in to load team media." },
      }));
    } catch (_err) {
      // The next authenticated startup check will still restore the lock.
    }
  }

  function _remoteUnauthorizedResult(identityKey = "") {
    return {
      ok: false,
      status: "unauthorized",
      published: false,
      sig: identityKey,
      reason: "auth-required",
    };
  }

  async function _remoteFetch(resource, options = {}, timeoutMs = REMOTE_MEDIA_TIMEOUT_MS) {
    if (!(await _hasRemoteMediaSession())) {
      const error = new Error("A verified session is required to load team media.");
      error.code = "BC_MEDIA_AUTH_REQUIRED";
      throw error;
    }
    const controller = typeof AbortController === "undefined" ? null : new AbortController();
    let timer = null;
    const request = fetch(resource, {
      credentials: "same-origin",
      ...options,
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        const error = new Error("Cloud diagram request timed out.");
        error.name = "AbortError";
        reject(error);
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([request, deadline]);
      if (response.status === 401) {
        _notifyRemoteAuthRequired();
        const error = new Error("Your secure session ended while loading team media.");
        error.code = "BC_MEDIA_AUTH_REQUIRED";
        throw error;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  function _remoteIdentityKey(play) {
    const sourcePlay = _findSourcePlay(play) || play;
    if (play?.seasonMediaIsolated === true || sourcePlay?.seasonMediaIsolated === true) {
      return _normalizeSig(sourcePlay?.mediaId);
    }
    const mediaId = typeof getPlayMediaId === "function"
      ? getPlayMediaId(sourcePlay)
      : String(sourcePlay?.mediaId || "").trim();
    if (mediaId) return mediaId;
    return _legacyStableRemoteIdentityKey(sourcePlay);
  }

  function _legacyStableRemoteIdentityKey(play) {
    const sourcePlay = _findSourcePlay(play) || play;
    const sourceId = typeof getStablePlaySourceId === "function"
      ? getStablePlaySourceId(sourcePlay)
      : [
        sourcePlay?.playbookId,
        sourcePlay?.sourcePlayId,
        sourcePlay?.originalPlayId,
        sourcePlay?.id,
      ]
        .map(_normalizeSig)
        .find(Boolean);
    return sourceId ? `play:${sourceId}` : "";
  }

  function _legacyContentRemoteIdentityKey(play) {
    return _sourceIdentityKeyForPlay(play);
  }

  function _legacyRemoteIdentityKey(play) {
    const sourcePlay = _findSourcePlay(play) || play;
    if (!sourcePlay || typeof getPlayIdentityKey !== "function") return "";
    const key = getPlayIdentityKey(sourcePlay, "tag") || "";
    return _isUniqueIdentityKey(key, sourcePlay, "tag") ? key : "";
  }

  function _remoteIdentityKeysForPlay(play) {
    // Player-facing cloud reads are deliberately canonical-only. Legacy keys
    // are recovery evidence, never an alternate way to select a diagram at
    // runtime. That prevents a historic collision from showing another play's
    // media on a fresh device.
    return [_remoteIdentityKey(play)].map(_normalizeSig).filter(Boolean);
  }

  async function _remoteErrorMessage(res, fallback) {
    let detail = "";
    try {
      const data = await res.clone().json();
      detail = data && data.error ? data.error : "";
    } catch (_e) {
      try {
        detail = await res.clone().text();
      } catch (_err) {
        detail = "";
      }
    }
    return detail || fallback || `HTTP ${res.status}`;
  }

  async function _putRemoteImage(identityKey, blob, options = {}) {
    const idempotencyKey = await _blobChecksum(blob);
    let guard;
    try {
      guard = await window.mediaUploadOutbox.beginWorkspaceMediaWrite({ target: identityKey, originEvidence: options.originEvidence });
    } catch (error) {
      return { ok: false, status: error?.status || 503, code: error?.code || "BC_MEDIA_JOURNAL_UNAVAILABLE",
        error: error?.message || "The team-sync journal could not be checked. Keep this diagram on this device." };
    }
    const knownManifest = _getCachedRemoteManifest(identityKey);
    const headers = {
      Accept: "application/json",
      "X-BC-Auth-Mode": "json",
      "Content-Type": blob.type || "image/jpeg",
      "X-BC-Idempotency-Key": idempotencyKey,
    };
    // When this device has already checked the manifest, make that observed
    // version explicit. The server also performs a compare-and-swap for older
    // clients that lack this header, but sending it avoids an unnecessary R2
    // candidate upload when another coach has already replaced the diagram.
    if (options.createOnly === true) {
      headers["X-BC-Expected-Version"] = "";
    } else if (options.expectedVersion) {
      headers["X-BC-Expected-Version"] = options.expectedVersion;
    } else if (knownManifest) {
      headers["X-BC-Expected-Version"] = knownManifest.published
        ? String(knownManifest.version || "")
        : "";
    }
    headers["X-BC-Expected-Team"] = guard.teamId;
    Object.assign(headers, guard.headers);
    // The admin-only Recovery Upload workflow is deliberately repair-only:
    // it may put back the exact missing immutable object, but it must not turn
    // an old browser copy into a silent replacement of the current diagram.
    if (options.recoveryOnly === true) headers["X-BC-Recovery-Upload"] = "1";
    const currentOrigin = window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
    if (Object.prototype.hasOwnProperty.call(options, "originEvidence")
      && (options.originEvidence || currentOrigin)
      && !window.mediaUploadOutbox?.sameOriginEvidence?.(options.originEvidence, currentOrigin)) {
      return {
        ok: false,
        status: 409,
        code: "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD",
        error: "The team or season changed before the diagram upload. Keep this device and review the file before retrying.",
      };
    }
    options.assertWriterReady?.();
    let response;
    try {
      response = await fetch(
        `/images/file?sig=${encodeURIComponent(identityKey)}`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers,
          body: blob,
        },
      );
    } catch (error) {
      try {
        await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      } catch (uncertain) {
        return { ok: false, status: uncertain.status, code: uncertain.code, error: uncertain.message };
      }
      throw error;
    }
    try {
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    } catch (uncertain) {
      return { ok: false, status: uncertain.status, code: uncertain.code, error: uncertain.message };
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      try {
        await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      } catch (uncertain) {
        return { ok: false, status: uncertain.status, code: uncertain.code, error: uncertain.message };
      }
      return {
        ok: false,
        status: response.status,
        error: payload?.error || await _remoteErrorMessage(response, "Play diagram upload failed."),
        code: payload?.code || "",
        current: payload?.current || null,
      };
    }
    const manifest = await response.json().catch(() => null);
    try {
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    } catch (uncertain) {
      return { ok: false, status: uncertain.status, code: uncertain.code, error: uncertain.message };
    }
    if (!manifest?.ok || !manifest.published || !manifest.version) {
      return {
        ok: false,
        status: response.status,
        error: "Diagram upload did not return a valid cloud receipt.",
      };
    }
    if (manifest.sig === identityKey && manifest.checksum === idempotencyKey && manifest.size === blob.size) {
      // The receipt proves which exact Blob became canonical. Generation and
      // delivery are optional and never hold the original upload open.
      void _uploadBoardPreview(identityKey, blob, manifest, guard).catch(() => {});
    }
    return { ok: true, status: response.status, manifest };
  }

  async function _uploadBoardPreview(identityKey, blob, manifest, guard) {
    if (!manifest.checksum || blob.size < 8192 || activeBoardPreviews >= 3) return;
    const user = window.getCurrentAuthUser?.();
    const actor = guard.headers["X-BC-Expected-Actor"] || user?.d1UserId || user?.username;
    if (!actor) return;
    activeBoardPreviews += 1;
    try {
      const preview = await _encodeDiagram(blob, BOARD_PREVIEW_DIMENSION, "image/webp", 0.8);
      if (!["image/webp", "image/png"].includes(preview.type) || !preview.size || preview.size > BOARD_PREVIEW_MAX_BYTES || preview.size >= blob.size) return;
      await guard.check();
      const query = new URLSearchParams({ sig: identityKey, expectedVersion: manifest.version, preview: "1" });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REMOTE_MEDIA_TIMEOUT_MS);
      try {
        await fetch(`/images/file?${query}`, {
          method: "POST", credentials: "same-origin", signal: controller.signal, body: preview,
          headers: {
            "Content-Type": preview.type, "X-BC-Auth-Mode": "json", "X-BC-Expected-Team": guard.teamId,
            "X-BC-Expected-Actor": actor, "X-BC-Diagram-Checksum": manifest.checksum,
            "X-BC-Expected-Workspace-Season": guard.headers["X-BC-Expected-Workspace-Season"] || "null",
          },
        });
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      activeBoardPreviews -= 1;
    }
  }

  async function _blobChecksum(blob) {
    if (!blob || typeof crypto === "undefined" || !crypto.subtle) return "";
    const bytes = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  function _applyRemoteManifest(identityKey, manifest) {
    if (!identityKey || !manifest) return;
    _cacheRemoteManifest(identityKey, _remoteManifestResult(identityKey, manifest));
  }

  function _isRetryableUploadFailure(result) {
    const status = Number(result?.status || 0);
    return result?.code === "BC_MEDIA_WORKSPACE_ADVANCED"
      || !status || status === 408 || status === 425 || status === 429 || status >= 500;
  }

  // Another publish landed between this device's check and the server's.
  // Nothing is wrong with the file, so try again against the new team head.
  // Keep the exact version approved in Media Cleanup through every queue
  // and retry, even if a newer manifest arrives in the meantime.
  function _diagramWriteCondition(options) {
    return {
      createOnly: options?.createOnly === true,
      ...(options?.expectedVersion ? { expectedVersion: options.expectedVersion } : {}),
    };
  }

  async function _putRemoteImageCurrent(identityKey, blob, options = {}) {
    let result = await _putRemoteImage(identityKey, blob, options);
    for (let retry = 0; retry < 2 && result?.code === "BC_MEDIA_WORKSPACE_ADVANCED"; retry += 1) {
      options.assertWriterReady?.();
      result = await _putRemoteImage(identityKey, blob, options);
    }
    return result;
  }

  function _readDiagramUploadQueue() {
    if (typeof storageManager === "undefined" || !STORAGE_KEYS?.DIAGRAM_UPLOAD_QUEUE) return [];
    const value = storageManager.get(STORAGE_KEYS.DIAGRAM_UPLOAD_QUEUE, []);
    return Array.isArray(value) ? value : [];
  }

  function _writeDiagramUploadQueue(entries) {
    if (typeof storageManager === "undefined" || !STORAGE_KEYS?.DIAGRAM_UPLOAD_QUEUE) return;
    let excess = Math.max(0, entries.length - DIAGRAM_UPLOAD_QUEUE_LIMIT);
    // Unlinked legacy entries are the only retry metadata for their blobs.
    const retained = entries.filter((entry) => {
      if (excess > 0 && entry.outboxId) {
        excess -= 1;
        return false;
      }
      return true;
    });
    storageManager.set(STORAGE_KEYS.DIAGRAM_UPLOAD_QUEUE, retained);
  }

  async function _queueDiagramUpload(localSig, identityKey, error, opts = {}) {
    let outboxId = "";
    let outboxGeneration = "";
    let workspaceRevisionEvidence = opts.originEvidence && typeof opts.workspaceRevisionEvidence === "string"
      && /^[a-f0-9]{64}$/.test(opts.workspaceRevisionEvidence) ? opts.workspaceRevisionEvidence : null;
    let blocked = opts.blocked === true;
    let queueError = String(error || "Network unavailable");
    const sourceBlob = opts.blob || await get(localSig).catch(() => null);
    opts.assertWriterReady?.();
    if (sourceBlob && window.mediaUploadOutbox?.enqueue) {
      const job = await window.mediaUploadOutbox.enqueue({
        kind: "diagram",
        target: identityKey,
        localSig,
        blob: sourceBlob,
        contentType: sourceBlob.type || "image/webp",
        checksum: opts.checksum || "",
        originEvidence: opts.originEvidence || null,
        workspaceRevisionEvidence,
        metadata: _diagramWriteCondition(opts),
        preserveSeparate: opts.preserveSeparate === true,
        blocked: opts.blocked === true,
        lastError: error,
      });
      opts.assertWriterReady?.();
      outboxId = job.id;
      outboxGeneration = String(job.generation || "");
      workspaceRevisionEvidence = job.workspaceRevisionEvidence || null;
      blocked = job.state === "blocked";
      if (blocked && job.lastError) queueError = job.lastError;
    }
    const entries = _readDiagramUploadQueue().filter((entry) =>
      !(opts.replaceEntry && entry.localSig === opts.replaceEntry.localSig
        && entry.identityKey === opts.replaceEntry.identityKey
        && entry.outboxId === opts.replaceEntry.outboxId
        && entry.queuedAt === opts.replaceEntry.queuedAt)
      && !(outboxId && entry.outboxId === outboxId
        && window.mediaUploadOutbox?.sameOriginEvidence?.(entry.originEvidence, opts.originEvidence))
    );
    entries.push({
      localSig,
      identityKey,
      outboxId,
      outboxGeneration,
      originEvidence: opts.originEvidence || null,
      workspaceRevisionEvidence,
      ..._diagramWriteCondition(opts),
      queuedAt: new Date().toISOString(),
      lastError: queueError,
      blocked,
    });
    _writeDiagramUploadQueue(entries);
    if (typeof window.queueWorkspaceSyncJob === "function") {
      const key = window.queueWorkspaceSyncJob("media", "diagram-auto-upload", {
        queuedLabel: "Diagram saving when online",
        runningLabel: "Saving diagram…",
        doneLabel: "Diagram saved for players",
        errorLabel: "Diagram upload needs attention",
        retry: () => flushQueuedDiagramUploads(),
      });
      const needsReview = blocked || (window.mediaUploadOutbox?.pending
        && (await window.mediaUploadOutbox.pending("diagram")).some((job) => job.state === "blocked"));
      opts.assertWriterReady?.();
      if (needsReview && typeof window.failWorkspaceSyncJob === "function") {
        window.failWorkspaceSyncJob(key, new Error(queueError), {
          label: "Diagram needs review — keep this device", retry: null,
        });
      }
    }
    return { blocked, error: queueError };
  }

  async function _removeQueuedDiagramUpload(localSig, identityKey = "", snapshot = null, assertReady) {
    const candidates = snapshot || _readDiagramUploadQueue().filter((entry) => entry.localSig === localSig || (identityKey && entry.identityKey === identityKey));
    const removed = [];
    for (const entry of candidates) {
      assertReady?.();
      if (entry.blocked) continue;
      if (entry.outboxId && window.mediaUploadOutbox?.remove) {
        const deleted = await window.mediaUploadOutbox.remove(entry.outboxId, {
          generation: String(entry.outboxGeneration || ""),
          states: ["queued", "completed"],
        });
        assertReady?.();
        if (!deleted) {
          const current = await window.mediaUploadOutbox.get(entry.outboxId);
          assertReady?.();
          if (current) continue;
        }
      }
      removed.push(entry);
    }
    _writeDiagramUploadQueue(_readDiagramUploadQueue().filter((entry) => !removed.some((old) =>
      entry.localSig === old.localSig && entry.identityKey === old.identityKey
      && entry.outboxId === old.outboxId && entry.queuedAt === old.queuedAt
      && String(entry.outboxGeneration || "") === String(old.outboxGeneration || "")
    )));
  }

  // A coach's explicit decision to drop a held diagram upload: removes the
  // durable outbox job and its mirrored retry record together, so no orphan is
  // left to keep the review warning alive.
  function discardQueuedDiagramUpload(outboxId, generation = "") {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      const id = String(outboxId || "");
      if (!id || !window.mediaUploadOutbox?.remove) return false;
      const removed = await window.mediaUploadOutbox.remove(id, {
        generation: String(generation || ""), states: ["queued", "blocked"], assertWriterReady: assertReady,
      });
      assertReady();
      if (!removed) return false;
      _writeDiagramUploadQueue(_readDiagramUploadQueue().filter((entry) => entry.outboxId !== id));
      await window.mediaUploadOutbox.refreshHealth();
      assertReady();
      return true;
    });
  }

  function _flagLegacyDiagramUploadForReview(entry, message) {
    _writeDiagramUploadQueue(_readDiagramUploadQueue().map((current) =>
      current.localSig === entry.localSig && current.identityKey === entry.identityKey &&
      current.outboxId === entry.outboxId && current.queuedAt === entry.queuedAt
        ? { ...current, blocked: true, lastError: message } : current
    ));
    if (typeof window.queueWorkspaceSyncJob === "function" && typeof window.failWorkspaceSyncJob === "function") {
      const key = window.queueWorkspaceSyncJob("media", "diagram-auto-upload", {
        errorLabel: "Diagram needs review — keep this device",
      });
      window.failWorkspaceSyncJob(key, new Error(message), {
        label: "Diagram needs review — keep this device", retry: null,
      });
    }
  }

  let _diagramRetryDeferredForTab = false;

  // One pass at a time. Startup, sign-in, and publish triggers can fire
  // together; overlapping passes sent the same file twice and the losing copy
  // was reported as a conflict. A call during a pass runs one more pass after.
  let _flushQueuedDiagramUploadsInFlight = null;
  let _flushQueuedDiagramUploadsAgain = false;
  function flushQueuedDiagramUploads() {
    if (_flushQueuedDiagramUploadsInFlight) {
      _flushQueuedDiagramUploadsAgain = true;
      return _flushQueuedDiagramUploadsInFlight;
    }
    const run = window.workspaceTabCoordinator.trackWorkspaceWriter(_flushQueuedDiagramUploads).catch((error) => {
      if (error?.code === "BC_TAB_LOCK_BUSY") _diagramRetryDeferredForTab = true;
      throw error;
    });
    _flushQueuedDiagramUploadsInFlight = run;
    const settle = () => {
      if (_flushQueuedDiagramUploadsInFlight !== run) return;
      _flushQueuedDiagramUploadsInFlight = null;
      if (_flushQueuedDiagramUploadsAgain) {
        _flushQueuedDiagramUploadsAgain = false;
        flushQueuedDiagramUploads().catch((error) => console.warn("Queued upload pass could not finish:", error));
      }
    };
    run.then(settle, settle);
    return run;
  }

  document.addEventListener("workspace-tab-write-ready", () => {
    if (!_diagramRetryDeferredForTab) return;
    _diagramRetryDeferredForTab = false;
    flushQueuedDiagramUploads().catch((error) => console.warn("Queued diagram retry could not resume:", error));
  });

  async function _flushQueuedDiagramUploads(assertReady) {
    const entries = _readDiagramUploadQueue();
    if (!_remoteAvailable()) return { pushed: 0, pending: entries.length };
    const durableJobs = window.mediaUploadOutbox?.pending
      ? await window.mediaUploadOutbox.pending("diagram")
      : [];
    assertReady();
    if (!entries.length && !durableJobs.length) return { pushed: 0, pending: 0 };
    let pushed = 0;
    let terminalFailure = false;
    if (durableJobs.length) {
      for (const job of durableJobs) {
        assertReady();
        if (job.state === "blocked") {
          terminalFailure = true;
          continue;
        }
        if (job.nextAttemptAt && Date.parse(job.nextAttemptAt) > Date.now()) continue;
        try {
          const originCheck = await window.mediaUploadOutbox.checkLocalRetryOrigin(job.originEvidence);
          assertReady();
          if (!originCheck.ok) {
            await window.mediaUploadOutbox.markRetry(job.id, originCheck.error, {
              terminal: !originCheck.retryable, generation: String(job.generation || ""),
            });
            assertReady();
            if (originCheck.retryable) break;
            terminalFailure = true;
            continue;
          }
          if (!(await window.mediaUploadOutbox.isBlobReadable(job.blob))) {
            assertReady();
            await window.mediaUploadOutbox.markRetry(job.id, window.mediaUploadOutbox.UNREADABLE_BLOB_MESSAGE, {
              terminal: true, generation: String(job.generation || ""),
            });
            assertReady();
            terminalFailure = true;
            continue;
          }
          const playerBlob = await _playerPublishBlob(job.blob);
          assertReady();
          const result = await _putRemoteImageCurrent(job.target, playerBlob, { originEvidence: job.originEvidence, ..._diagramWriteCondition(job.metadata), assertWriterReady: assertReady });
          assertReady();
          if (!result.ok) {
            const blocked = !_isRetryableUploadFailure(result);
            // Waiting on a team publish (or a publish that just landed) is not
            // a fault with this file: retry within seconds, not minutes.
            const waitingOnTeam = result.code === "BC_MEDIA_JOURNAL_UNAVAILABLE"
              || result.code === "BC_MEDIA_WORKSPACE_ADVANCED";
            const retried = await window.mediaUploadOutbox.markRetry(job.id, result.error || "Cloud upload failed.", {
              terminal: blocked, generation: String(job.generation || ""), status: result.status,
              ...(waitingOnTeam ? { delayMs: 1000, countAttempt: false } : {}),
            });
            assertReady();
            if (!retried) continue;
            if (blocked) {
              terminalFailure = true;
              if (result.current) _applyRemoteManifest(job.target, result.current);
              if (typeof window.failWorkspaceSyncJob === "function") {
                window.failWorkspaceSyncJob("media:diagram-auto-upload", new Error(result.error || "Diagram conflict needs review"), { label: "Diagram conflict needs review" });
              }
            }
            // Only a lost connection or a rate limit affects every queued file.
            // Any other failure backs off this diagram alone, never the rest.
            // A pending team publish holds every file the same way; the next
            // finished publish restarts the queue.
            const status = Number(result.status || 0);
            if (!blocked && (!status || status === 429 || result.code === "BC_MEDIA_JOURNAL_UNAVAILABLE")) break;
            continue;
          }
          const afterUpload = await window.mediaUploadOutbox.checkLocalRetryOrigin(job.originEvidence);
          assertReady();
          if (!afterUpload.ok) {
            await window.mediaUploadOutbox.markRetry(job.id, afterUpload.error, {
              terminal: true, generation: String(job.generation || ""),
            });
            assertReady();
            terminalFailure = true;
            continue;
          }
          const completed = await window.mediaUploadOutbox.markComplete(job.id, {
            manifest: result.manifest || null, uploadedAt: new Date().toISOString(),
          }, { generation: String(job.generation || "") });
          assertReady();
          if (!completed) continue;
          _writeDiagramUploadQueue(_readDiagramUploadQueue().filter((entry) =>
            entry.outboxId !== job.id || String(entry.outboxGeneration || "") !== String(job.generation || "")
          ));
          if (job.localSig && !_readDiagramUploadQueue().some((entry) => entry.identityKey === job.target)) {
            await set(job.target, playerBlob);
            assertReady();
          }
          _applyRemoteManifest(job.target, result.manifest);
          pushed += 1;
        } catch (err) {
          assertReady();
          // A local exception on one blob must not hold back every other pending diagram.
          await window.mediaUploadOutbox.markRetry(job.id, err, { generation: String(job.generation || "") });
          assertReady();
          continue;
        }
      }
    }
    const legacyEntries = _readDiagramUploadQueue().filter((entry) => !entry.outboxId);
    for (const entry of legacyEntries) {
      assertReady();
      if (entry?.blocked) {
        // A conflict needs an explicit coach decision; automatic retries must
        // never overwrite a newer diagram simply because connectivity returns.
        _flagLegacyDiagramUploadForReview(entry, entry.lastError || "Diagram upload needs review.");
        terminalFailure = true;
        continue;
      }
      const originCheck = await window.mediaUploadOutbox.checkLocalRetryOrigin(entry.originEvidence);
      assertReady();
      if (!originCheck.ok) {
        if (originCheck.retryable) break;
        _flagLegacyDiagramUploadForReview(entry, originCheck.error);
        terminalFailure = true;
        continue;
      }
      const blob = await get(entry.localSig);
      assertReady();
      if (!blob) continue;
      try {
        const playerBlob = await _playerPublishBlob(blob);
        assertReady();
        const result = await _putRemoteImageCurrent(entry.identityKey, playerBlob, { originEvidence: entry.originEvidence, ..._diagramWriteCondition(entry), assertWriterReady: assertReady });
        assertReady();
        if (!result.ok) {
          if (_isRetryableUploadFailure(result)) throw new Error(result.error || "Cloud upload failed.");
          if (Number(result.status) === 409) {
            if (result.current) _applyRemoteManifest(entry.identityKey, result.current);
            await _queueDiagramUpload(
              entry.localSig,
              entry.identityKey,
              result.error || "This diagram changed on another device.",
              { blocked: true, originEvidence: entry.originEvidence, workspaceRevisionEvidence: entry.workspaceRevisionEvidence, ..._diagramWriteCondition(entry), replaceEntry: entry, preserveSeparate: true, assertWriterReady: assertReady },
            );
            assertReady();
            terminalFailure = true;
            if (typeof window.failWorkspaceSyncJob === "function") {
              window.failWorkspaceSyncJob("media:diagram-auto-upload", new Error(result.error || "Diagram conflict needs review"), {
                label: "Diagram conflict needs review",
              });
            }
            continue;
          }
          const afterUpload = await window.mediaUploadOutbox.checkLocalRetryOrigin(entry.originEvidence);
          assertReady();
          if (!afterUpload.ok) {
            _flagLegacyDiagramUploadForReview(entry, afterUpload.error);
            terminalFailure = true;
            continue;
          }
          await _queueDiagramUpload(entry.localSig, entry.identityKey, result.error || "Diagram upload needs attention", {
            blocked: true, originEvidence: entry.originEvidence, workspaceRevisionEvidence: entry.workspaceRevisionEvidence, replaceEntry: entry, preserveSeparate: true,
            ..._diagramWriteCondition(entry),
            assertWriterReady: assertReady,
          });
          assertReady();
          terminalFailure = true;
          if (typeof window.failWorkspaceSyncJob === "function") {
            window.failWorkspaceSyncJob("media:diagram-auto-upload", new Error(result.error || "Diagram upload needs attention"), {
              label: "Diagram upload needs attention",
            });
          }
          continue;
        }
        await _removeQueuedDiagramUpload(entry.localSig, entry.identityKey, [entry], assertReady);
        assertReady();
        await set(entry.identityKey, playerBlob);
        assertReady();
        _applyRemoteManifest(entry.identityKey, result.manifest);
        pushed += 1;
      } catch (err) {
        assertReady();
        await _queueDiagramUpload(entry.localSig, entry.identityKey, err?.message || err, {
          originEvidence: entry.originEvidence,
          workspaceRevisionEvidence: entry.workspaceRevisionEvidence,
          ..._diagramWriteCondition(entry),
          replaceEntry: entry,
          assertWriterReady: assertReady,
        });
        assertReady();
        break;
      }
    }
    if (terminalFailure && durableJobs.some((job) => job.state === "blocked")
      && typeof window.failWorkspaceSyncJob === "function") {
      window.failWorkspaceSyncJob("media:diagram-auto-upload", new Error("A diagram needs review."), {
        label: "Diagram needs review — keep this device", retry: null,
      });
    }
    if (!terminalFailure && !_readDiagramUploadQueue().length && typeof window.completeWorkspaceSyncJob === "function") {
      window.completeWorkspaceSyncJob("media:diagram-auto-upload", { label: "Diagram saved for players" });
    }
    // A queued diagram can finish long after the original attach action. Record
    // its player-visible handoff here so that completion immediately advances
    // the canonical workspace/release instead of waiting for another edit.
    if (pushed > 0 && typeof window.recordPlayerPublishStatus === "function") {
      window.recordPlayerPublishStatus("diagrams", {
        count: pushed,
        label: `${pushed} queued diagram${pushed === 1 ? "" : "s"} saved for players`,
      });
    }
    const durablePending = window.mediaUploadOutbox?.pending
      ? (await window.mediaUploadOutbox.pending("diagram")).length
      : 0;
    assertReady();
    if (window.mediaUploadOutbox) await window.mediaUploadOutbox.refreshHealth();
    assertReady();
    return { pushed, pending: durablePending + _readDiagramUploadQueue().filter((entry) => !entry.outboxId).length };
  }

  async function _fetchRemoteForPlayResult(play) {
    if (!_remoteAvailable()) {
      return { url: null, status: "offline", reason: "offline" };
    }
    const identityKeys = _remoteIdentityKeysForPlay(play);
    let lastFailure = {
      url: null,
      status: "load-error",
      reason: "no-stable-key",
    };
    for (const identityKey of identityKeys) {
      try {
        const fileUrl = `/images/file?sig=${encodeURIComponent(identityKey)}`;
        let res;
        try {
          res = await _remoteFetch(fileUrl, {}, REMOTE_FILE_TIMEOUT_MS);
        } catch (firstError) {
          const retryable = firstError?.name === "AbortError" || firstError instanceof TypeError;
          if (!retryable) throw firstError;
          res = await _remoteFetch(fileUrl, {}, REMOTE_FILE_TIMEOUT_MS);
        }
        if (!res.ok) {
          // A successful manifest does not make a later denied file request
          // safe to bypass from cache. The release/session remains
          // authoritative in that case.
          if (res.status === 401 || res.status === 403) {
            return {
              url: null,
              status: "auth-required",
              reason: `http-${res.status}`,
            };
          }
          lastFailure = {
            url: null,
            status: _isTransientOverloadStatus(res.status) ? "transient-error" : "load-error",
            reason: `http-${res.status}`,
          };
          continue;
        }
        const blob = await res.blob();
        if (!blob || blob.size === 0) {
          // A zero-byte or otherwise unreadable response is not a signal
          // that the published release was withdrawn. Keep any current
          // canonical cache usable while the file service recovers.
          lastFailure = {
            url: null,
            status: "transient-error",
            reason: "empty-file",
          };
          continue;
        }
        // Cache under the identity key for future local lookups when possible.
        // Safari Private Browsing may reject the IndexedDB write; a successful
        // authenticated download must still render in the current session.
        const cached = await _cacheRemoteBlobForDisplay(identityKey, blob);
        if (cached.url) {
          return {
            url: cached.url,
            status: "ready",
            reason: cached.persisted ? "remote" : "remote-ephemeral",
          };
        }
        lastFailure = {
          url: null,
          status: "transient-error",
          reason: "cache-unavailable",
        };
      } catch (error) {
        if (error?.code === "BC_MEDIA_AUTH_REQUIRED") {
          return { url: null, status: "auth-required", reason: "auth-required" };
        }
        // A network/timeout/decode failure after an authoritative published
        // manifest is transient. Presentation may use only the exact
        // canonical media ID already stored on this device as a fallback.
        lastFailure = {
          url: null,
          status: "transient-error",
          reason: error?.name === "AbortError" ? "timeout" : "network",
        };
      }
    }
    return lastFailure;
  }

  async function _fetchRemoteForPlay(play) {
    const result = await _fetchRemoteForPlayResult(play);
    return result.url || null;
  }

  async function checkRemoteForPlay(play, options = {}) {
    if (!_remoteAvailable()) {
      return { ok: false, status: "offline", published: false, reason: "offline" };
    }
    const identityKeys = _remoteIdentityKeysForPlay(play);
    if (!identityKeys.length) {
      return { ok: false, status: "unpublished", published: false, reason: "no-stable-key" };
    }
    if (!(await _hasRemoteMediaSession())) {
      return _remoteUnauthorizedResult(identityKeys[0]);
    }
    let lastResult = null;
    for (const identityKey of identityKeys) {
      // A deliberate coach replacement must compare against the version that
      // exists now, not a manifest cached by another tab/device. Normal
      // surfaces still use the short-lived cache to keep dense pages fast.
      if (options.fresh === true) _remoteManifestCache.delete(identityKey);
      const cached = _getCachedRemoteManifest(identityKey);
      if (cached) {
        if (cached.published) return cached;
        lastResult = cached;
        continue;
      }
      try {
        const response = await _remoteFetch(`/images/manifest?sig=${encodeURIComponent(identityKey)}`, {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          // A forbidden manifest is an authorization decision, not a
          // temporary cloud fault. Never let a cached diagram bypass it.
          if (response.status === 403) {
            return _remoteUnauthorizedResult(identityKey);
          }
          const status = response.status === 404 ? "unpublished" : "error";
          const result = {
            ok: false,
            status,
            published: false,
            sig: identityKey,
            reason: `http-${response.status}`,
          };
          _cacheRemoteManifest(identityKey, result);
          lastResult = result;
          if (status === "unpublished") continue;
          continue;
        }
        const data = await response.json().catch(() => null);
        const result = _remoteManifestResult(identityKey, data);
        _cacheRemoteManifest(identityKey, result);
        if (result.published) return result;
        lastResult = result;
      } catch (err) {
        if (err?.code === "BC_MEDIA_AUTH_REQUIRED") {
          return _remoteUnauthorizedResult(identityKey);
        }
        const timedOut = err?.name === "AbortError";
        return {
          ok: false,
          status: timedOut ? "error" : "offline",
          published: false,
          sig: identityKey,
          reason: timedOut ? "timeout" : "network",
        };
      }
    }
    return lastResult || { ok: true, status: "unpublished", published: false, sig: identityKeys[0] || "" };
  }

  function _remoteManifestResult(identityKey, data) {
    const receivedVersion = String(data?.version || "").trim();
    const published = Boolean(data?.published);
    // Older deployed endpoints did not include `available`; treat those
    // responses as usable so a rolling deploy does not create false failures.
    const available = published ? data?.available !== false : false;
    return {
      ok: Boolean(data?.ok),
      status: published ? (available ? "published" : "unavailable") : "unpublished",
      published,
      available,
      sig: identityKey,
      size: Number(data?.size || 0) || 0,
      contentType: data?.contentType || "",
      uploadedAt: data?.uploadedAt || "",
      version: receivedVersion,
      checksum: data?.checksum || "",
      uploadedBy: data?.uploadedBy || "",
    };
  }

  async function checkRemoteForPlays(playsArray, options = {}) {
    const startedAt = _nowMs();
    const result = Object.create(null);
    if (!_remoteAvailable()) {
      _recordPerf("media:image-batch-manifest", startedAt, { requested: 0, method: "unavailable" });
      return result;
    }
    const identityKeys = [...new Set(
      (Array.isArray(playsArray) ? playsArray : [])
        .flatMap((play) => _remoteIdentityKeysForPlay(play))
        .map(_normalizeSig)
        .filter(Boolean),
    )];
    if (options.fresh === true) {
      identityKeys.forEach((identityKey) => {
        const cached = _getCachedRemoteManifest(identityKey);
        if (cached && ["error", "offline", "unauthorized"].includes(cached.status)) {
          _remoteManifestCache.delete(identityKey);
        }
      });
    }
    if (!(await _hasRemoteMediaSession())) {
      identityKeys.forEach((identityKey) => {
        result[identityKey] = _remoteUnauthorizedResult(identityKey);
      });
      _recordPerf("media:image-batch-manifest", startedAt, {
        requested: identityKeys.length,
        method: "auth-blocked",
        published: 0,
      });
      return result;
    }
    const missing = identityKeys.filter((identityKey) => !_getCachedRemoteManifest(identityKey));
    let method = missing.length ? "fallback" : "cache";
    let serverBusy = false;
    if (missing.length > 1 && typeof fetch === "function") {
      try {
        // The API intentionally limits each request to 100 media IDs. Split
        // large Playbook filters so omitted IDs are never mislabeled missing.
        const batches = [];
        for (let index = 0; index < missing.length; index += 100) {
          batches.push(missing.slice(index, index + 100));
        }
        const responses = [];
        await _withConcurrency(batches, REMOTE_MANIFEST_BATCH_CONCURRENCY, async (batch) => {
          try {
            const response = await _remoteFetch("/images/batch-manifest", {
              method: "POST",
              credentials: "same-origin",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "X-BC-Auth-Mode": "json",
              },
              body: JSON.stringify({ sigs: batch }),
            });
            if (!response.ok && _isTransientOverloadStatus(response.status)) {
              serverBusy = true;
            }
            responses.push({ batch, data: response.ok ? await response.json().catch(() => null) : null });
          } catch (_err) {
            // Leave this batch uncached. The bounded fallback below can make a
            // careful attempt, and later calls can retry rather than treating
            // a transient network issue as "no diagram".
            responses.push({ batch, data: null });
          }
        });
        responses.forEach(({ batch, data }) => {
          if (!data?.manifests || typeof data.manifests !== "object") return;
          batch.forEach((identityKey) => {
            const item = data.manifests[identityKey] || { ok: true, sig: identityKey, published: false };
            _cacheRemoteManifest(identityKey, _remoteManifestResult(identityKey, item));
          });
          method = "batch";
        });
      } catch (_err) {
        // Fall back to existing one-at-a-time checks below.
      }
    }
    const unresolvedIdentityKeys = identityKeys.filter((identityKey) => !_getCachedRemoteManifest(identityKey));
    if (_remoteAuthBlocked) {
      identityKeys.forEach((identityKey) => {
        result[identityKey] = _getCachedRemoteManifest(identityKey) || _remoteUnauthorizedResult(identityKey);
      });
      _recordPerf("media:image-batch-manifest", startedAt, {
        requested: identityKeys.length,
        missing: missing.length,
        method: "auth-expired",
        published: Object.values(result).filter((item) => item?.published).length,
      });
      return result;
    }
    if (serverBusy && unresolvedIdentityKeys.length) {
      // The batch manifest endpoint returned a transient overload (HTTP 429/5xx).
      // Fanning out one /images/manifest request per play would amplify that into
      // a cascade of 503s, so record a short-lived transient error and let the
      // 2.5s negative TTL retry once the service recovers.
      unresolvedIdentityKeys.forEach((identityKey) => {
        _cacheRemoteManifest(identityKey, {
          ok: false,
          status: "error",
          published: false,
          sig: identityKey,
          reason: "server-busy",
        });
      });
      identityKeys.forEach((identityKey) => {
        result[identityKey] = _getCachedRemoteManifest(identityKey);
      });
      _recordPerf("media:image-batch-manifest", startedAt, {
        requested: identityKeys.length,
        missing: missing.length,
        method: "server-busy",
        published: Object.values(result).filter((item) => item?.published).length,
      });
      return result;
    }
    await _withConcurrency(unresolvedIdentityKeys, REMOTE_MANIFEST_FALLBACK_CONCURRENCY, async (identityKey) => {
      if (_remoteAuthBlocked) {
        result[identityKey] = _remoteUnauthorizedResult(identityKey);
        return;
      }
      if (!_getCachedRemoteManifest(identityKey)) {
        try {
        const response = await _remoteFetch(`/images/manifest?sig=${encodeURIComponent(identityKey)}`, {
            credentials: "same-origin",
            headers: { Accept: "application/json" },
          });
          if (response.ok) {
            const data = await response.json().catch(() => null);
            _cacheRemoteManifest(identityKey, _remoteManifestResult(identityKey, data));
          } else {
            _cacheRemoteManifest(identityKey, {
              ok: false,
              status: response.status === 403
                ? "unauthorized"
                : response.status === 404
                  ? "unpublished"
                  : "error",
              published: false,
              sig: identityKey,
              reason: response.status === 403 ? "auth-required" : `http-${response.status}`,
            });
          }
        } catch (err) {
          if (err?.code === "BC_MEDIA_AUTH_REQUIRED") {
            result[identityKey] = _remoteUnauthorizedResult(identityKey);
          } else {
            _cacheRemoteManifest(identityKey, {
              ok: false,
              status: "offline",
              published: false,
              sig: identityKey,
              reason: "network",
            });
          }
        }
      }
      result[identityKey] = _getCachedRemoteManifest(identityKey);
    });
    identityKeys.forEach((identityKey) => {
      result[identityKey] = _getCachedRemoteManifest(identityKey);
    });
    _recordPerf("media:image-batch-manifest", startedAt, {
      requested: identityKeys.length,
      missing: missing.length,
      method,
      published: Object.values(result).filter((item) => item?.published).length,
    });
    return result;
  }

  // Cache-only lookup for dense coach surfaces. Callers warm the batch
  // manifest first, then use this result without a network request per row.
  function getCachedRemoteManifestForPlay(play) {
    const identityKeys = _remoteIdentityKeysForPlay(play);
    let fallback = null;
    for (const identityKey of identityKeys) {
      const cached = _getCachedRemoteManifest(identityKey);
      if (!cached) continue;
      // `unavailable` is an authoritative terminal state for this manifest,
      // not a negative-cache fallback that may accidentally yield an older
      // compatible key on a later iteration.
      if (cached.status === "unavailable" || cached.published) return cached;
      fallback = cached;
    }
    return fallback;
  }

  function pushRemote(play, blob, options = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _pushRemote(play, blob, options, assertReady));
  }

  async function _pushRemote(play, blob, options, assertReady) {
    if (!_remoteAvailable()) {
      return { ok: false, skipped: true, error: "Cloud media publish is not available on this page." };
    }
    if (!play || !blob) {
      return { ok: false, skipped: true, error: "Missing play or image data." };
    }
    const identityKey = _remoteIdentityKey(play);
    if (!identityKey) {
      return { ok: false, skipped: true, error: "This play does not have a stable cloud image key." };
    }
    const capturedContext = !Object.prototype.hasOwnProperty.call(options, "originEvidence")
      ? window.mediaUploadOutbox?.captureDiagramContextEvidence?.() : null;
    const originEvidence = Object.prototype.hasOwnProperty.call(options, "originEvidence")
      ? options.originEvidence : (capturedContext?.originEvidence || window.mediaUploadOutbox?.captureOriginEvidence?.() || null);
    const workspaceRevisionEvidence = Object.prototype.hasOwnProperty.call(options, "workspaceRevisionEvidence")
      ? options.workspaceRevisionEvidence : (capturedContext?.workspaceRevisionEvidence || null);
    let localSig;
    let superseded;
    let playerBlob;
    let result;
    try {
      if (options.fresh === true) {
        await checkRemoteForPlay(play, { fresh: true });
        assertReady();
      }
      // Only remove the jobs observed by this action after its upload succeeds.
      localSig = storedDisplaySignatureForPlay(play) || identityKey;
      superseded = _readDiagramUploadQueue().filter((entry) =>
        (entry.localSig === localSig || entry.identityKey === identityKey)
        && window.mediaUploadOutbox?.sameOriginEvidence?.(entry.originEvidence, originEvidence)
      );
      playerBlob = await _playerPublishBlob(blob);
      assertReady();
      result = await _putRemoteImageCurrent(identityKey, playerBlob, { originEvidence, ..._diagramWriteCondition(options), assertWriterReady: assertReady });
      assertReady();
    } catch (err) {
      assertReady();
      const queued = await _queueDiagramUpload(storedDisplaySignatureForPlay(play) || identityKey, identityKey, err?.message || err, { blob, originEvidence, workspaceRevisionEvidence, ..._diagramWriteCondition(options), assertWriterReady: assertReady });
      assertReady();
      if (queued.blocked) return { ok: false, queued: true, blocked: true, error: queued.error };
      return {
        ok: true,
        queued: true,
        error: err && err.message ? err.message : "Network error while uploading play diagram.",
      };
    }
    if (result.code === "BC_DIAGRAM_SEASON_FENCE_REQUIRED" || result.code === "BC_MEDIA_SEASON_CONFLICT" ||
      result.code === "BC_MEDIA_SEASON_REQUIRED" || result.code === "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD" ||
      result.code === "BC_WORKSPACE_REVISION_REVIEW" || result.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT" ||
      result.code === "BC_MEDIA_WRITE_UNCERTAIN" || result.code === "BC_MEDIA_TEAM_CONTEXT_CHANGED" ||
      (originEvidence && ((result.ok || Number(result.status) === 409) && !window.mediaUploadOutbox.sameOriginEvidence(
        originEvidence, window.mediaUploadOutbox.captureOriginEvidence(),
      )))) {
      const error = result.error || "The team or season changed during the diagram upload. Keep this device and review the result before retrying.";
      await _queueDiagramUpload(localSig, identityKey, error, {
        blob: result.code === "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD" ? blob : playerBlob,
        ..._diagramWriteCondition(options),
        originEvidence, workspaceRevisionEvidence, blocked: true, preserveSeparate: true, assertWriterReady: assertReady,
      });
      assertReady();
      return { ok: false, status: 409, queued: true, blocked: true, error };
    }
    if (!result.ok && Number(result.status) === 409 && result.current) {
      _applyRemoteManifest(identityKey, result.current);
    }
    if (!result.ok && _isRetryableUploadFailure(result)) {
      const queued = await _queueDiagramUpload(storedDisplaySignatureForPlay(play) || identityKey, identityKey, result.error || "Network unavailable", { blob: playerBlob, originEvidence, workspaceRevisionEvidence, ..._diagramWriteCondition(options), assertWriterReady: assertReady });
      assertReady();
      if (queued.blocked) return { ok: false, queued: true, blocked: true, error: queued.error };
      if (result.code === "BC_MEDIA_JOURNAL_UNAVAILABLE") {
        return { ok: false, queued: true, retryable: true, error: result.error };
      }
      return { ok: true, queued: true, error: result.error || "Saving when online" };
    }
    if (result.ok) {
      await _removeQueuedDiagramUpload(localSig, identityKey, superseded, assertReady);
      assertReady();
      if (!_readDiagramUploadQueue().some((entry) => entry.identityKey === identityKey)) {
        await set(identityKey, playerBlob);
        assertReady();
      }
      _applyRemoteManifest(identityKey, result.manifest);
    }
    if (result.ok && typeof window.recordPlayerPublishStatus === "function") {
      window.recordPlayerPublishStatus("diagrams", {
        label: "Play diagram uploaded to player devices",
      });
    }
    return result;
  }

  function deleteRemote(play) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _deleteRemote(play, assertReady));
  }

  async function _deleteRemote(play, assertReady) {
    if (!_remoteAvailable() || !play) {
      return { ok: false, status: 0, error: "Cloud diagram removal is not available while this device is offline." };
    }
    const identityKey = _remoteIdentityKey(play);
    if (!identityKey) {
      return { ok: false, status: 400, error: "This play does not have a stable cloud image key." };
    }
    try {
      const teamId = window.getCurrentAuthUser?.()?.teamId;
      if (!teamId) {
        return { ok: false, status: 0, error: "A verified team session is required to remove a diagram. Keep the local image and sign in again." };
      }
      const guard = await window.mediaUploadOutbox.beginWorkspaceMediaWrite({ target: identityKey });
      assertReady();
      if (guard.teamId !== teamId) {
        return { ok: false, status: 409, error: "The team session changed. Keep the local image and check the diagram." };
      }
      const queued = _readDiagramUploadQueue().some((entry) => entry.identityKey === identityKey)
        || (window.mediaUploadOutbox?.pending && (await window.mediaUploadOutbox.pending("diagram"))
          .some((job) => job.target === identityKey));
      assertReady();
      if (queued) {
        return { ok: false, status: 409, error: "This diagram has a pending upload. Keep this device and resolve the upload before removing it." };
      }
      if (window.getCurrentAuthUser?.()?.teamId !== teamId) {
        return { ok: false, status: 409, error: "The team session changed. Keep the local image and check the diagram." };
      }
      let current = _getCachedRemoteManifest(identityKey);
      if (!current) current = await checkRemoteForPlay(play);
      assertReady();
      if (!current?.ok || (!current.published && current.status !== "unpublished")) {
        return { ok: false, status: 0, error: "The cloud diagram could not be checked. Keep the local image and retry when connected." };
      }
      if (current.published && !current.version) {
        return { ok: false, status: 409, error: "This diagram needs a fresh cloud check before it can be removed." };
      }
      const headers = { Accept: "application/json", "X-BC-Auth-Mode": "json" };
      if (current.published) headers["X-BC-Expected-Version"] = String(current.version);
      await guard.check();
      assertReady();
      headers["X-BC-Expected-Team"] = guard.teamId;
      Object.assign(headers, guard.headers);
      let response;
      try {
        response = await fetch(`/images/file?sig=${encodeURIComponent(identityKey)}`, {
          method: "DELETE",
          credentials: "same-origin",
          headers,
        });
      } catch (error) {
        await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
        assertReady();
        throw error;
      }
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      assertReady();
      const payload = await response.json().catch(() => null);
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      assertReady();
      if (window.getCurrentAuthUser?.()?.teamId !== teamId) {
        return { ok: false, status: 409, error: "The team session changed. Cloud removal may have completed; keep this device and check the diagram." };
      }
      if (!response.ok) {
        if (Number(response.status) === 409 && payload?.current) {
          _applyRemoteManifest(identityKey, payload.current);
        }
        if (payload?.ok !== true || payload.published !== false) {
          return { ok: false, status: 502, error: "Cloud removal could not be confirmed. Keep the local image and check the diagram." };
        }
        return {
          ok: false,
          status: response.status,
          error: payload?.error || await _remoteErrorMessage(response, "Play diagram removal failed."),
          current: payload?.current || null,
        };
      }
      _cacheRemoteManifest(identityKey, {
        ok: true,
        status: "unpublished",
        published: false,
        sig: identityKey,
        version: "",
      });
      if (typeof window.recordPlayerPublishStatus === "function") {
        window.recordPlayerPublishStatus("diagrams", {
          label: "Play diagram removed from player devices",
        });
      }
      return { ok: true, status: response.status, manifest: null, idempotent: Boolean(payload?.idempotent) };
    } catch (err) {
      assertReady();
      return {
        ok: false,
        status: 0,
        error: err?.message || "Network error while removing the play diagram.",
      };
    }
  }
  // ────────────────────────────────────────────────────────────────────────

  // Sync locally-stored images to R2 for cross-device access.
  // Defaults to ALL IndexedDB keys, but manual flows can pass a scoped key list
  // so coaches can avoid uploading old/orphaned diagrams.
  // Returns a detailed result so upload/auth/R2 errors are visible to coaches.
  let _remoteSyncDone = false;
  function syncToRemote(playsArray, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _syncToRemote(playsArray, opts, assertReady));
  }

  async function _syncToRemote(playsArray, opts, assertReady) {
    const result = {
      total: 0,
      attempted: 0,
      pushed: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };
    if (!_remoteAvailable()) {
      result.errors.push({ error: "Cloud image sync is not available on this page." });
      return result;
    }
    _remoteSyncDone = true;

    const allKeys = await loadKeys();
    assertReady();
    const requestedKeys = Array.isArray(opts.keys)
      ? opts.keys.map(_normalizeSig).filter(Boolean)
      : allKeys;
    const scopedKeys = [...new Set(requestedKeys)].filter((sig) => allKeys.includes(sig));
    if (!scopedKeys.length) return result;

    // Build a reverse map: localSig → canonical stable source key for R2.
    // A content-derived local key can only be a fallback when it no longer maps
    // to a current play. Matching plays always migrate to their source ID.
    const identityKeyFor = (localSig) => {
      const legacyMatches = new Set();
      if (Array.isArray(playsArray)) {
        for (const play of playsArray) {
          const sigs = [...displaySignaturesForPlay(play), ...signaturesForPlay(play)];
          const legacySourceKeys = play?.seasonMediaIsolated === true ? [] : [
            play?.sourceIdentityKey,
            _sourceIdentityKeyForPlay(play),
          ]
            .map(_normalizeSig)
            .filter(Boolean);
          if (sigs.includes(localSig) || legacySourceKeys.includes(localSig)) {
            const ik = _remoteIdentityKey(play);
            if (!ik) continue;
            if (opts.recoveryOnly !== true || localSig === ik) return ik;
            legacyMatches.add(ik);
          }
        }
      }
      // Repair an exact canonical copy or a legacy key with one destination.
      // A shared legacy key cannot identify which play owned its bytes.
      if (legacyMatches.size > 1) return "";
      if (legacyMatches.size === 1) return legacyMatches.values().next().value;
      return _isSourceIdentityKey(localSig) ? localSig : "";
    };

    const syncEntries = scopedKeys.map((localSig) => ({
      localSig,
      identityKey: identityKeyFor(localSig),
    }));
    // Each successful cloud publish stores the exact player-facing payload at
    // its canonical media ID. During recovery, prefer that byte-for-byte copy
    // over a source/master key so the checksum can repair the immutable R2
    // object without re-encoding it. One fallback source remains only when a
    // device predates the canonical cache entry.
    const recoveryEntries = opts.recoveryOnly === true
      ? (() => {
        const preferredByIdentity = new Map();
        syncEntries.forEach((entry) => {
          if (!entry.identityKey) return;
          const prior = preferredByIdentity.get(entry.identityKey);
          if (!prior || entry.localSig === entry.identityKey) {
            preferredByIdentity.set(entry.identityKey, entry);
          }
        });
        return syncEntries.filter((entry) =>
          !entry.identityKey || preferredByIdentity.get(entry.identityKey) === entry);
      })()
      : syncEntries;
    result.total = recoveryEntries.length;
    const syncJobKey = typeof window.queueWorkspaceSyncJob === "function"
      ? window.queueWorkspaceSyncJob("media", opts.keys ? "diagram-scope" : "diagram-all", {
        queuedLabel: `${result.total} diagram${result.total === 1 ? "" : "s"} queued`,
        runningLabel: `Uploading ${result.total} diagram${result.total === 1 ? "" : "s"}...`,
        doneLabel: `${result.total} diagram${result.total === 1 ? "" : "s"} published`,
        errorLabel: "Some media uploads need retry",
        retry: () => syncToRemote(playsArray, opts),
      })
      : "";
    if (syncJobKey && typeof window.startWorkspaceSyncJob === "function") {
      window.startWorkspaceSyncJob(syncJobKey, {
        label: `Uploading ${result.total} diagram${result.total === 1 ? "" : "s"}...`,
      });
    }

    await _withConcurrency(recoveryEntries, 2, async ({ localSig, identityKey }) => {
      try {
        assertReady();
        if (!identityKey) {
          result.skipped += 1;
          if (result.errors.length < 5) {
            result.errors.push({ sig: localSig, error: "No unique matching play was found for this local diagram. Reattach it from the correct Playbook row, then try again." });
          }
          return;
        }
        const blob = await get(localSig);
        assertReady();
        if (!blob) {
          result.skipped += 1;
          if (result.errors.length < 5) {
            result.errors.push({ sig: localSig, error: "The local diagram blob could not be read." });
          }
          return;
        }
        result.attempted += 1;
        // Avoid re-encoding a local canonical player copy during repair. It
        // is the exact payload whose checksum is in the D1 manifest; changing
        // even one byte would turn a safe restore into an unsafe replacement.
        const exactRecovery = opts.recoveryOnly === true && localSig === identityKey;
        const playerBlob = exactRecovery ? blob : await _playerPublishBlob(blob);
        assertReady();
        const uploaded = await _putRemoteImage(identityKey, playerBlob, {
          recoveryOnly: opts.recoveryOnly === true,
          assertWriterReady: assertReady,
        });
        assertReady();
        if (uploaded.ok) {
          // Rewriting the same IndexedDB Blob can invalidate it in WebKit.
          // A canonical repair already has the exact local bytes at this key.
          if (!exactRecovery) await set(identityKey, playerBlob);
          assertReady();
          _applyRemoteManifest(identityKey, uploaded.manifest);
          if (exactRecovery) _emitChange(identityKey);
          result.pushed += 1;
        } else {
          result.failed += 1;
          if (result.errors.length < 5) {
            result.errors.push({
              sig: localSig,
              status: uploaded.status || 0,
              error: uploaded.error || "Upload failed.",
            });
          }
        }
      } catch (err) {
        try {
          assertReady();
        } catch (_lockError) {
          return;
        }
        result.failed += 1;
        if (result.errors.length < 5) {
          result.errors.push({
            sig: localSig,
            error: err && err.message ? err.message : "Network error while uploading diagram.",
          });
          assertReady();
        }
      }
    });
    if (result.pushed > 0 && typeof window.recordPlayerPublishStatus === "function") {
      window.recordPlayerPublishStatus("diagrams", {
        count: result.pushed,
        label: `${result.pushed} diagram${result.pushed === 1 ? "" : "s"} published to player devices`,
      });
    }
    if (typeof window.setWorkspaceSyncStatus === "function") {
      // Skipped archive blobs need a coach to match or remove them; Retry
      // cannot solve that. Only a transport failure belongs in the retryable
      // workspace status dock.
      const hasRetryableUploadIssues = result.failed > 0;
      const completionLabel = `${result.pushed} diagram${result.pushed === 1 ? "" : "s"} published${
        result.skipped ? `; ${result.skipped} archive item${result.skipped === 1 ? "" : "s"} to review` : ""
      }`;
      if (syncJobKey && hasRetryableUploadIssues && typeof window.failWorkspaceSyncJob === "function") {
        window.failWorkspaceSyncJob(syncJobKey, new Error("Some media uploads need retry"), {
          label: "Some media uploads need retry",
          retry: () => syncToRemote(playsArray, opts),
        });
      } else if (syncJobKey && typeof window.completeWorkspaceSyncJob === "function") {
        window.completeWorkspaceSyncJob(syncJobKey, {
          label: completionLabel,
        });
      } else {
        window.setWorkspaceSyncStatus(
          "media",
          hasRetryableUploadIssues ? "error" : "synced",
          {
            label: hasRetryableUploadIssues
              ? "Some media uploads need retry"
              : completionLabel,
          },
        );
      }
    }
    return result;
  }

  function _playListDiagramKeys(playsArray, allKeys) {
    if (!Array.isArray(playsArray) || !Array.isArray(allKeys) || !allKeys.length) {
      return [];
    }
    const signatures = new Set();
    playsArray
      .filter((play) => play && !play.isSeparator)
      .forEach((play) => {
        displaySignaturesForPlay(play).forEach((sig) => signatures.add(_normalizeSig(sig)));
      });
    return allKeys.filter((sig) => signatures.has(_normalizeSig(sig)));
  }

  function _publishedScriptPlays() {
    if (typeof getPlayerPublishedScripts !== "function") return [];
    return getPlayerPublishedScripts()
      .flatMap((savedScript) => Array.isArray(savedScript?.plays) ? savedScript.plays : [])
      .filter((play) => play && !play.isSeparator);
  }

  async function buildSyncPlan() {
    const allKeys = await loadKeys();
    const currentPlays = typeof plays !== "undefined" && Array.isArray(plays)
      ? plays.filter((play) => play && !play.isSeparator)
      : [];
    const publishedPlays = _publishedScriptPlays();
    const playerKeys = _playListDiagramKeys(publishedPlays, allKeys);
    const currentKeys = _playListDiagramKeys(currentPlays, allKeys);
    const currentOnlyKeys = currentKeys.filter((sig) => !playerKeys.includes(sig));
    const orphanKeys = allKeys.filter((sig) => !currentKeys.includes(sig) && !playerKeys.includes(sig));
    const recommendedScope = playerKeys.length
      ? "player"
      : currentKeys.length
        ? "current"
        : "all";
    return {
      allKeys,
      currentKeys,
      currentOnlyKeys,
      orphanKeys,
      playerKeys,
      currentPlays,
      publishedPlays,
      recommendedScope,
    };
  }

  function _publishMediaTimestamp(value) {
    const parsed = Date.parse(value || "");
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function _publishMediaPlayLabel(play) {
    return [
      play?.formation,
      play?.motion,
      play?.play,
      play?.playTag1,
      play?.playTag2,
    ].filter(Boolean).join(" ") || "Unnamed play";
  }

  function _publishMediaScriptSource(scriptRecord) {
    return scriptRecord?.name || scriptRecord?.date || "Published script";
  }

  function _publishMediaStatusLabel(status) {
    if (status === "ready") return "Ready";
    if (status === "stale") return "Stale";
    if (status === "unpublished") return "Unpublished";
    if (status === "failed") return "Needs fix";
    return "Missing";
  }

  async function readPlayerReleaseForReadiness(expectedRevision = "") {
    const origin = window.workspaceScope?.origin;
    const response = await fetch("/media/player-readiness", {
      credentials: "same-origin",
      cache: "no-store",
      headers: origin ? {
        "X-BC-Readiness-Team": encodeURIComponent(origin.teamId),
        "X-BC-Readiness-Season": encodeURIComponent(origin.seasonId),
      } : {},
    });
    const data = await response.json();
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error || "The current player release could not be checked.");
    }
    if (typeof data.revision !== "string" || !data.revision ||
        !Array.isArray(data.scripts) || !Array.isArray(data.signals) ||
        !Array.isArray(data.mediaIds) || data.mediaIds.some((id) => typeof id !== "string") ||
        !data.quizSourceSettings || typeof data.quizSourceSettings !== "object" ||
        Array.isArray(data.quizSourceSettings)) {
      throw new Error("The current player release readiness response is invalid.");
    }
    const user = window.getCurrentAuthUser?.();
    if (user?.teamId && user.teamId !== data.teamId) {
      throw new Error("The player release belongs to a different team.");
    }
    if (origin && (origin.teamId !== data.teamId || origin.seasonId !== data.seasonId)) {
      throw new Error("The player release belongs to a different team or season.");
    }
    if (expectedRevision && data.revision !== expectedRevision) {
      throw new Error("The player release changed while readiness was being checked.");
    }
    return data;
  }

  async function buildPlayerMediaPublishReport(options = {}) {
    const releaseScope = Array.isArray(options.publishedScripts);
    const allKeys = await loadKeys();
    if (!releaseScope && window.playClips && typeof window.playClips.loadIndex === "function") {
      try { await window.playClips.loadIndex(); } catch (_err) { /* keep report best-effort */ }
    }
    const publishedScripts = options.publishedScripts ||
      (typeof getPlayerPublishedScripts === "function" ? getPlayerPublishedScripts() : []);
    const publishedPlayEntries = publishedScripts.flatMap((savedScript) =>
      (Array.isArray(savedScript?.plays) ? savedScript.plays : [])
        .filter((play) => play && !play.isSeparator)
        .map((play) => ({ play, script: savedScript })),
    );
    let releasedClipSigs = null;
    if (releaseScope && publishedPlayEntries.length) {
      const response = await fetch("/clips/sigs?readiness=1", {
        credentials: "same-origin", cache: "no-store",
        headers: { "X-BC-Readiness-Team": encodeURIComponent(options.teamId || "") },
      });
      const data = await response.json();
      if (!response.ok || !data?.ok || !Array.isArray(data.sigs) ||
          data.sigs.some((sig) => typeof sig !== "string") || data.teamId !== options.teamId) {
        throw new Error(data?.error || "The player clip index could not be checked.");
      }
      releasedClipSigs = new Set(data.sigs);
    }
    const latestScriptAt = publishedScripts.reduce((max, savedScript) => {
      const ts = Math.max(
        _publishMediaTimestamp(savedScript.playerPublishedAt),
        _publishMediaTimestamp(savedScript.savedAt),
        _publishMediaTimestamp(savedScript.date ? `${savedScript.date}T00:00:00` : ""),
      );
      return Math.max(max, ts);
    }, 0);
    const publishStatus = typeof getPlayerPublishStatus === "function"
      ? getPlayerPublishStatus()
      : {};
    const diagramStatus = publishStatus.diagrams || {};
    const lastDiagramPublishAt = _publishMediaTimestamp(diagramStatus.updatedAt);
    const publishableKeys = new Set();
    const remoteManifestMap = typeof checkRemoteForPlays === "function"
      ? await checkRemoteForPlays(publishedPlayEntries.map((entry) => entry.play))
      : {};
    const rows = publishedPlayEntries.map(({ play, script }, index) => {
      const localSig = storedDisplaySignatureForPlay(play);
      const identityKey = releaseScope ? _normalizeSig(play.mediaId) : _remoteIdentityKey(play);
      const remoteStatus = identityKey ? remoteManifestMap[identityKey] : null;
      const remotePublished = Boolean(remoteStatus?.published);
      const remoteAvailable = remoteStatus?.available !== false;
      const hasClip = releaseScope
        ? releasedClipSigs.has(identityKey)
        : Boolean(window.playClips &&
          typeof window.playClips.hasForPlay === "function" &&
          window.playClips.hasForPlay(play));
      let diagramStatusName = "missing";
      let detail = "No local player-safe diagram found on this device.";
      if (releaseScope && (!identityKey || _remoteIdentityKey(play) !== identityKey)) {
        diagramStatusName = "failed";
        detail = "This device's playbook does not match the released play. Refresh before checking its media.";
      } else if (releaseScope && (!remoteStatus || ["error", "offline", "unauthorized"].includes(remoteStatus.status))) {
        diagramStatusName = "failed";
        detail = "The published diagram could not be checked. Try again when online.";
      } else if (localSig && !identityKey) {
        diagramStatusName = "failed";
        detail = "Diagram exists locally, but this play does not have a stable cloud media key.";
      } else if (remotePublished && !remoteAvailable) {
        diagramStatusName = "failed";
        detail = "Diagram pointer is published, but its cloud file is missing. Re-upload it from this device to restore players.";
      } else if (remotePublished) {
        diagramStatusName = "ready";
        detail = "Diagram is published for player devices.";
      } else if (localSig && (releaseScope || !lastDiagramPublishAt)) {
        diagramStatusName = "unpublished";
        detail = "Diagram is local and ready to publish.";
      } else if (localSig && latestScriptAt > lastDiagramPublishAt + 500) {
        diagramStatusName = "stale";
        detail = "Player-visible scripts changed after the last diagram publish.";
      } else if (localSig) {
        diagramStatusName = "ready";
        detail = "Diagram publish is current for the player-visible scripts.";
      }
      const releaseCanPublish = !releaseScope ||
        (_remoteIdentityKey(play) === identityKey &&
          (diagramStatusName !== "failed" || (remotePublished && !remoteAvailable)));
      if (localSig && identityKey && releaseCanPublish &&
          ["unpublished", "stale", "failed"].includes(diagramStatusName)) {
        publishableKeys.add(localSig);
      }
      return {
        index,
        play,
        script,
        source: _publishMediaScriptSource(script),
        label: _publishMediaPlayLabel(play),
        localSig,
        identityKey,
        diagramStatus: diagramStatusName,
        detail,
        hasClip,
      };
    });
    const counts = rows.reduce((acc, row) => {
      acc[row.diagramStatus] = (acc[row.diagramStatus] || 0) + 1;
      if (row.hasClip) acc.clipReady += 1;
      else acc.clipMissing += 1;
      return acc;
    }, {
      ready: 0,
      stale: 0,
      unpublished: 0,
      missing: 0,
      failed: 0,
      clipReady: 0,
      clipMissing: 0,
    });
    if (releaseScope && options.revision) {
      const currentRelease = await readPlayerReleaseForReadiness(options.revision);
      if (currentRelease.teamId !== options.teamId) {
        throw new Error("The team session changed while readiness was being checked.");
      }
    }
    const playerKeys = _playListDiagramKeys(rows.map((row) => row.play), allKeys);
    return {
      publishedScripts,
      rows,
      counts,
      latestScriptAt,
      lastDiagramPublishAt,
      lastDiagramPublishLabel: diagramStatus.label || "",
      publishableKeys: [...publishableKeys],
      allPlayerKeys: playerKeys,
    };
  }

  function _renderPublishMediaRow(row) {
    return `<div class="pb-publish-media-row pb-publish-media-row--${escapeAttr(row.diagramStatus)}">
      <div>
        <strong>${escapeHtml(row.label)}</strong>
        <span>${escapeHtml(row.source)} · ${escapeHtml(_publishMediaStatusLabel(row.diagramStatus))}${row.hasClip ? " · Clip ready" : " · No clip"}</span>
        <small>${escapeHtml(row.detail)}</small>
      </div>
      <span class="pb-publish-media-chip">${escapeHtml(row.hasClip ? "Clip" : "No clip")}</span>
    </div>`;
  }

  function renderPlayerMediaPublishReport(report) {
    const total = report.rows.length;
    const readyPct = total
      ? Math.round((report.counts.ready / total) * 100)
      : 0;
    const scoreClass = readyPct >= 90
      ? "is-good"
      : readyPct >= 65
        ? "is-warn"
        : "is-poor";
    const issueRows = report.rows
      .filter((row) => row.diagramStatus !== "ready" || !row.hasClip)
      .slice(0, 14)
      .map(_renderPublishMediaRow)
      .join("");
    const readyRows = report.rows
      .filter((row) => row.diagramStatus === "ready" && row.hasClip)
      .slice(0, 8)
      .map(_renderPublishMediaRow)
      .join("");
    const latestText = report.latestScriptAt
      ? new Date(report.latestScriptAt).toLocaleString()
      : "No player-visible script";
    const diagramText = report.lastDiagramPublishAt
      ? new Date(report.lastDiagramPublishAt).toLocaleString()
      : "Never published";
    return `
      <div class="pb-health-summary pb-publish-media-summary">
        <div class="pb-health-score ${scoreClass}">
          <strong>${readyPct}%</strong>
          <span>Media readiness</span>
        </div>
        <div class="pb-health-card"><strong>${report.publishedScripts.length}</strong><span>Player scripts</span></div>
        <div class="pb-health-card"><strong>${total}</strong><span>Script plays</span></div>
        <div class="pb-health-card"><strong>${report.counts.ready}</strong><span>Ready diagrams</span></div>
        <div class="pb-health-card"><strong>${report.publishableKeys.length}</strong><span>Diagrams to publish</span></div>
        <div class="pb-health-card"><strong>${report.counts.missing}</strong><span>Missing diagrams</span></div>
        <div class="pb-health-card"><strong>${report.counts.clipReady}</strong><span>Ready clips</span></div>
        <div class="pb-health-card"><strong>${report.counts.clipMissing}</strong><span>No clip</span></div>
      </div>
      <div class="pb-health-guidance">
        Publish Media checks player-visible scripts first. It uploads only local player-safe diagrams that are unpublished or stale. Video clips are already cloud-hosted when uploaded, so this report flags missing clips instead of re-uploading them.
      </div>
      <div class="pb-publish-media-meta">
        <span>Latest player script: <strong>${escapeHtml(latestText)}</strong></span>
        <span>Last diagram publish: <strong>${escapeHtml(diagramText)}</strong></span>
      </div>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Needs Attention</h4>
          <span>${report.publishableKeys.length} publishable · ${report.counts.missing} missing · ${report.counts.failed} failed</span>
        </div>
        ${issueRows || `<div class="pb-health-empty">All player-visible script plays have current diagrams and clips.</div>`}
        ${report.rows.length > 14 ? `<div class="pb-health-more">Showing top 14 media items.</div>` : ""}
      </section>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Ready Sample</h4>
          <span>${report.counts.ready} current diagrams</span>
        </div>
        ${readyRows || `<div class="pb-health-empty">No fully ready play media found yet.</div>`}
      </section>`;
  }

  function _diagramCountLabel(count) {
    return `${count} diagram${count === 1 ? "" : "s"}`;
  }

  function _diagramVerb(count, singular, plural) {
    return count === 1 ? singular : plural;
  }

  function _syncScopeFromChoice(plan, choice) {
    if (choice === "option2") {
      return {
        keys: plan.allKeys,
        plays: typeof plays !== "undefined" && Array.isArray(plays) ? plays : [],
        label: `all ${_diagramCountLabel(plan.allKeys.length)} on this device`,
      };
    }
    if (plan.recommendedScope === "player") {
      return {
        keys: plan.playerKeys,
        plays: plan.publishedPlays,
        label: `${_diagramCountLabel(plan.playerKeys.length)} used by player-visible scripts`,
      };
    }
    if (plan.recommendedScope === "current") {
      return {
        keys: plan.currentKeys,
        plays: plan.currentPlays,
        label: `${_diagramCountLabel(plan.currentKeys.length)} matching the current playbook`,
      };
    }
    return {
      keys: plan.allKeys,
      plays: typeof plays !== "undefined" && Array.isArray(plays) ? plays : [],
      label: `all ${_diagramCountLabel(plan.allKeys.length)} on this device`,
    };
  }

  async function ensureUrlForPlay(play) {
    for (const signature of signaturesForPlay(play)) {
      const url = await ensureUrl(signature);
      if (url) return url;
    }
    // Not found locally — try R2 using the content-derived identity key
    return _fetchRemoteForPlay(play);
  }

  async function ensureDisplayUrlForPlay(play) {
    const readiness = await ensureDisplayReadinessForPlay(play);
    return readiness.url || null;
  }

  async function ensureDisplayReadinessForPlay(play, options = {}) {
    const mediaId = _remoteIdentityKey(play);
    if (!mediaId) {
      return {
        status: "unpublished",
        source: "remote",
        url: "",
        message: "Diagram has not been assigned a permanent media ID.",
      };
    }

    let remote = null;
    let remoteFile = null;
    if (_remoteAvailable()) {
      remote = await checkRemoteForPlay(play, options);
      if (remote.published && remote.available !== false) {
        remoteFile = await _fetchRemoteForPlayResult(play);
        if (remoteFile.url) {
          return { status: "ready", source: "remote", url: remoteFile.url, message: "Diagram ready" };
        }
        if (remoteFile.status === "auth-required") {
          remote = _remoteUnauthorizedResult(mediaId);
        }
      }
    }

    // `available` is false for an unpublished manifest by design. Only a
    // published manifest whose immutable object is missing is a recovery
    // condition; an unpublished play is the normal no-diagram state.
    if (remote?.status === "unavailable" || (remote?.published && remote?.available === false)) {
      return {
        status: "unavailable",
        source: "remote",
        url: "",
        message: "Diagram is published, but its cloud file needs to be restored by a coach.",
      };
    }

    // Only a locally cached copy under this play's permanent media ID may be
    // used as an offline/temporary fallback. Content and historic signature
    // keys are intentionally excluded from player display resolution.
    let cachedUrl = null;
    try {
      cachedUrl = await ensureUrl(mediaId);
    } catch (_err) {
      // IndexedDB can be unavailable in Safari Private Browsing. A remote
      // fetch above may still have supplied an in-memory object URL, and a
      // missing persistent cache should never turn into an uncaught render
      // failure.
      cachedUrl = urlFor(mediaId);
    }
    if (cachedUrl && (
      !remote ||
      remote.status === "offline" ||
      remote.status === "error" ||
      remoteFile?.status === "transient-error"
    )) {
      return {
        status: "ready",
        source: "local",
        url: cachedUrl,
        message: "Diagram ready from offline cache",
      };
    }

    if (!remote) remote = await checkRemoteForPlay(play, options);
    if (remote.status === "unauthorized") {
      return {
        status: "auth-required",
        source: "remote",
        url: "",
        message: "Sign in to load the latest team diagram.",
      };
    }
    if (remote.status === "offline") {
      return {
        status: "offline",
        source: "remote",
        url: "",
        message: "Offline - diagram saved locally only if already loaded on this device.",
      };
    }
    if (!remote.published && remote.status !== "error") {
      return {
        status: "unpublished",
        source: "remote",
        url: "",
        message: "Diagram has not been published for players yet.",
      };
    }
    return {
      status: "load-error",
      source: "remote",
      url: "",
      message: "Diagram is published but could not be loaded.",
    };
  }

  function hasForPlay(play) {
    return signaturesForPlay(play).some(has);
  }

  function hasDisplayForPlay(play) {
    return displaySignaturesForPlay(play).some(has);
  }

  // O(1) diagram-presence check for hot loops (e.g. quiz readiness scoring over
  // every play of every source). Tests only the cheap exact-id keys — media id
  // and the canonical source ids the play already carries — and skips the
  // per-candidate playbook uniqueness scan that makes hasDisplayForPlay too slow
  // in a tight loop. Accurate for canonical-id-keyed diagrams (the modern path);
  // callers needing legacy content-key coverage should use hasDisplayForPlay.
  function hasDisplayForPlayFast(play) {
    if (!play || typeof play !== "object") return false;
    if (play.seasonMediaIsolated === true) return has(play.mediaId);
    const mediaId = typeof getPlayMediaId === "function"
      ? getPlayMediaId(play)
      : String(play?.mediaId || "").trim();
    const candidates = [
      mediaId,
      play.playbookId,
      play.sourcePlayId,
      play.originalPlayId,
      play.id,
    ]
      .map(_normalizeSig)
      .filter(Boolean);
    return candidates.some(has);
  }

  // Remote-aware diagram presence for readiness/reporting: locally cached OR
  // published to the team cloud manifest (as resolved by the last
  // checkRemoteForPlays batch). Sync and cheap; a coach whose diagrams live in
  // the cloud but are not cached on this device still counts as having one.
  function hasPublishedDiagramForPlay(play) {
    const remote = getCachedRemoteManifestForPlay(play);
    if (remote?.available === false || remote?.status === "unavailable") return false;
    if (hasDisplayForPlayFast(play)) return true;
    return Boolean(remote?.published && remote?.available !== false);
  }

  function storedSignatureForPlay(play) {
    return signaturesForPlay(play).find(has) || "";
  }

  function storedDisplaySignatureForPlay(play) {
    return displaySignaturesForPlay(play).find(has) || "";
  }

  async function deleteForPlay(play) {
    const signatures = signaturesForPlay(play);
    if (!signatures.length) return false;
    await Promise.all(signatures.map((signature) => del(signature)));
    return true;
  }

  async function keys() {
    return loadKeys();
  }

  async function retainOnly(allowedKeys = []) {
    const allowed = new Set(
      (Array.isArray(allowedKeys) ? allowedKeys : [])
        .map(_normalizeSig)
        .filter(Boolean),
    );
    const existing = await _keys();
    const removed = [];
    for (const rawKey of existing) {
      const key = _normalizeSig(rawKey);
      if (!key || allowed.has(key)) continue;
      await _del(key);
      _revoke(key);
      _knownKeys.delete(key);
      removed.push(key);
    }
    _keysPromise = null;
    if (removed.length) _emitChange(null);
    return { kept: allowed.size, removed: removed.length, keys: removed };
  }

  // Player downloads live in their own IndexedDB database. Purge only that
  // database when a release changes so an old same-mediaId blob cannot win a
  // render race, while a coach's authoring diagrams remain untouched.
  async function clearPlayerReleaseCache() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    if (user?.role !== "player") return { removed: 0, skipped: true };
    _ensureActiveDatabase();
    const existing = await _keys();
    _revokeAll();
    await _clear();
    _knownKeys.clear();
    _keysPromise = null;
    _remoteManifestCache.clear();
    if (existing.length) _emitChange(null);
    return { removed: existing.length };
  }

  function clearRemoteManifestCache() {
    _remoteManifestCache.clear();
  }

  async function prefetchAll() {
    const allKeys = await loadKeys();
    const missing = allKeys.filter((sig) => !_urlCache.has(sig));
    await _measure("playImages.prefetchAll", () =>
      _withConcurrency(missing, PREFETCH_CONCURRENCY, ensureUrl),
    );
    _emitChange(null);
    return allKeys.length;
  }

  async function prefetchForPlays(playList) {
    const list = (Array.isArray(playList) ? playList : []).filter((play) => play && !play.isSeparator);
    const uniquePlays = [...new Map(
      list
        .map((play) => [_remoteIdentityKey(play), play])
        .filter(([identityKey]) => Boolean(identityKey)),
    ).values()];
    const result = {
      requested: list.length,
      unique: uniquePlays.length,
      ready: 0,
      local: 0,
      remote: 0,
      missing: 0,
      failed: 0,
    };
    if (!uniquePlays.length) return result;

    // Resolve authoritative availability in one bounded batch before fetching
    // binaries. The old implementation performed a manifest request for every
    // play, so a 30-play packet could finish at visibly different times and a
    // redraw (such as changing 4-up to 2-up) appeared to "find" diagrams.
    await checkRemoteForPlays(uniquePlays);

    await _withConcurrency(uniquePlays, PREFETCH_CONCURRENCY, async (play) => {
      const mediaId = _remoteIdentityKey(play);
      const remote = getCachedRemoteManifestForPlay(play);
      if (remote?.status === "unavailable" || (remote?.published && remote?.available === false)) {
        // A D1 pointer without its immutable R2 object is not a packet-ready
        // diagram. Do not warm a stale local cache or make packet completion
        // look successful; the coach must restore or intentionally replace it.
        result.failed += 1;
        return;
      }
      let localUrl = null;
      // Check the current play's compatible local identities without falling
      // through to a second one-at-a-time remote lookup.
      for (const signature of displaySignaturesForPlay(play)) {
        localUrl = await ensureUrl(signature);
        if (localUrl) break;
      }

      try {
        if (remote?.published && remote?.available !== false) {
          // R2 is canonical. Fetch the current immutable object even when a
          // local cache exists so packet output reflects the latest diagram.
          const remoteUrl = await _fetchRemoteForPlay(play);
          if (remoteUrl) {
            result.remote += 1;
            result.ready += 1;
            return;
          }
          if (localUrl) {
            result.local += 1;
            result.ready += 1;
            return;
          }
          result.failed += 1;
          return;
        }
        if (localUrl) {
          result.local += 1;
          result.ready += 1;
          return;
        }
        if (remote?.status === "unpublished") {
          result.missing += 1;
        } else {
          result.failed += 1;
        }
      } catch (_error) {
        if (localUrl) {
          result.local += 1;
          result.ready += 1;
        } else {
          result.failed += 1;
        }
      }
    });
    return result;
  }

  function _emitChange(sig) {
    try {
      window.dispatchEvent(new CustomEvent("play-images-changed", { detail: { sig } }));
    } catch (_e) { /* ignore */ }
  }

  /* Adaptive optimization: retain presentation-grade dimensions and preserve
     lossless PNG line art when its source size is reasonable. */
  async function compress(file, opts = {}) {
    if (!file) throw new Error("No image file selected");
    if (file.type && !file.type.startsWith("image/")) {
      throw new Error("Only image files can be attached");
    }
    if (file.size > MAX_SOURCE_BYTES) {
      throw new Error(`Image is too large (${_formatBytes(file.size)}). Use an image under ${_formatBytes(MAX_SOURCE_BYTES)}.`);
    }
    const maxDim = Math.max(400, Math.min(3200, opts.maxDim || 2400));
    const quality = Math.min(0.96, Math.max(0.7, opts.quality || 0.9));
    const mime = opts.mime || (file.type === "image/png" && file.size <= 4 * 1024 * 1024 ? "image/png" : "image/webp");
    return _measure("playImages.compress", () => _encodeDiagram(file, maxDim, mime, quality), { sourceBytes: file.size || 0 });
  }

  async function _encodeDiagram(file, maxDim, mime, quality) {
    const canvas = document.createElement("canvas");
    const bitmap = await _decodeImage(file);
    try {
      const width = bitmap.width || bitmap.naturalWidth || 0;
      const height = bitmap.height || bitmap.naturalHeight || 0;
      if (!width || !height) throw new Error("Image dimensions could not be read");
      const scale = Math.min(1, maxDim / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Image canvas could not be created");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    } finally {
      if (typeof bitmap.close === "function") bitmap.close();
    }
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      (encoded) => (encoded ? resolve(encoded) : reject(new Error("Image encode failed"))),
      mime,
      quality,
    ));
    blob.originalSize = file.size || 0;
    blob.originalName = file.name || "";
    blob.outputWidth = canvas.width;
    blob.outputHeight = canvas.height;
    blob.outputMime = blob.type || mime;
    return blob;
  }

  // Downscale a stored master diagram to a player-friendly size before cloud
  // upload. Players fetch this copy on phones, so smaller = faster to load;
  // coaches keep their full-res master in local IndexedDB (never re-fetched
  // while present). Best-effort: any failure — or a result that isn't actually
  // smaller — falls back to uploading the original blob unchanged.
  const PLAYER_PUBLISH_MAX_DIM = 1400;
  const PLAYER_PUBLISH_QUALITY = 0.85;
  async function _playerPublishBlob(blob) {
    if (!blob || typeof blob.size !== "number" || blob.size === 0) return blob;
    try {
      const smaller = await compress(blob, {
        maxDim: PLAYER_PUBLISH_MAX_DIM,
        quality: PLAYER_PUBLISH_QUALITY,
      });
      return smaller && smaller.size > 0 && smaller.size < blob.size ? smaller : blob;
    } catch (_e) {
      return blob;
    }
  }

  async function _decodeImage(file) {
    if (typeof createImageBitmap === "function") {
      try { return await createImageBitmap(file); }
      catch (_e) { /* fall through */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Image load failed"));
      };
      img.src = url;
    });
  }

  /* Backup helpers — base64 data URLs so they survive a JSON backup file. */
  async function exportAll(opts = {}) {
    const out = {};
    // Recovery exports enumerate durable records even if the display cache
    // was already warmed. A disappearing record must be reported as omitted.
    const allKeys = await (opts.requireReliableRead ? _keys() : loadKeys());
    const total = allKeys.length;
    let done = 0;
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
    if (onProgress) onProgress(0, total);
    await _measure("playImages.exportAll", () =>
      _withConcurrency(allKeys, EXPORT_CONCURRENCY, async (sig) => {
        const blob = await _get(sig);
        if (blob) {
          out[sig] = await _blobToDataURL(blob);
        } else if (opts.requireReliableRead) {
          throw new Error("A local diagram changed while the backup was being prepared.");
        } else {
          _knownKeys.delete(sig);
        }
        done += 1;
        if (onProgress) onProgress(done, total);
      }),
      { count: total },
    );
    return out;
  }

  async function importAll(map, opts = {}) {
    if (!map || typeof map !== "object") return 0;
    if (opts.preserveExisting === true) {
      const databaseName = _ensureActiveDatabase();
      const entries = Object.entries(map);
      const prepared = new Array(entries.length);
      const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
      let done = 0;
      if (onProgress) onProgress(0, entries.length);
      await _withConcurrency(entries.entries(), IMPORT_CONCURRENCY, async ([index, [rawSig, dataURL]]) => {
        const sig = _normalizeSig(rawSig);
        const blob = await _dataURLToBlob(dataURL);
        if (!sig || !blob || !blob.size) throw new Error("A backup diagram could not be read. No diagrams were imported.");
        prepared[index] = [sig, blob];
        done += 1;
        if (onProgress) onProgress(done, entries.length);
      });
      if (typeof opts.assertContext === "function") opts.assertContext();
      if (_databaseNameForCurrentRole() !== databaseName) {
        throw new Error("The session changed while preparing diagrams. No diagrams were imported.");
      }
      const db = await _openDB();
      if (typeof opts.assertContext === "function") opts.assertContext();
      if (_databaseNameForCurrentRole() !== databaseName) {
        throw new Error("The session changed while preparing diagrams. No diagrams were imported.");
      }
      const result = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const added = [];
        let preserved = 0;
        let failure;
        prepared.forEach(([sig, blob]) => {
          const request = store.getKey(sig);
          request.onsuccess = () => {
            try {
              if (typeof opts.assertContext === "function") opts.assertContext();
              if (request.result !== undefined) {
                preserved += 1;
              } else {
                store.add(blob, sig);
                added.push(sig);
              }
            } catch (error) {
              failure = error;
              tx.abort();
            }
          };
        });
        tx.oncomplete = () => resolve({ added, preserved });
        tx.onabort = () => reject(failure || tx.error || new Error("The diagram import transaction was aborted."));
      });
      if (_ensureActiveDatabase() === databaseName) {
        result.added.forEach((sig) => {
          _revoke(sig);
          _knownKeys.add(sig);
        });
        _keysPromise = null;
        _keysLoaded = false;
        if (result.added.length) _emitChange(null);
      }
      if (typeof opts.onPreserved === "function") opts.onPreserved(result.preserved);
      return result.added.length;
    }
    const replace = opts && opts.replace === true;
    if (replace) {
      await _clear();
      _revokeAll();
      _knownKeys.clear();
      _keysPromise = null;
    }
    let n = 0;
    const entries = Object.entries(map);
    const total = entries.length;
    let done = 0;
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
    if (onProgress) onProgress(0, total);
    await _measure("playImages.importAll", () =>
      _withConcurrency(entries, IMPORT_CONCURRENCY, async ([rawSig, dataURL]) => {
        const sig = _normalizeSig(rawSig);
        try {
          if (!sig || typeof dataURL !== "string") return;
          const blob = await _dataURLToBlob(dataURL);
          if (blob) {
            await _put(sig, blob);
            _revoke(sig);
            _knownKeys.add(sig);
            _keysPromise = null;
            n++;
          }
        } finally {
          done += 1;
          if (onProgress) onProgress(done, total);
        }
      }),
      { count: total },
    );
    _keysPromise = null;
    _emitChange(null);
    return n;
  }

  async function stats() {
    const allKeys = await loadKeys();
    let totalBytes = 0;
    let count = 0;
    await _withConcurrency(allKeys, EXPORT_CONCURRENCY, async (sig) => {
      const blob = await _get(sig);
      if (!blob) return;
      count += 1;
      totalBytes += blob.size || 0;
    });
    return {
      count,
      totalBytes,
      totalSizeFormatted: _formatBytes(totalBytes),
    };
  }

  function describeCompression(sourceFile, blob) {
    const sourceBytes = (sourceFile && sourceFile.size) || blob?.originalSize || 0;
    const outputBytes = (blob && blob.size) || 0;
    const savedBytes = Math.max(0, sourceBytes - outputBytes);
    const savedPct = sourceBytes ? Math.round((savedBytes / sourceBytes) * 100) : 0;
    return {
      sourceBytes,
      outputBytes,
      savedBytes,
      savedPct,
      sourceFormatted: _formatBytes(sourceBytes),
      outputFormatted: _formatBytes(outputBytes),
      savedFormatted: _formatBytes(savedBytes),
      dimensions:
        blob && blob.outputWidth && blob.outputHeight
          ? `${blob.outputWidth}×${blob.outputHeight}`
          : "",
      mime: blob?.outputMime || blob?.type || "",
    };
  }

  function _formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    const units = ["KB", "MB", "GB"];
    let size = value / 1024;
    let unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex += 1;
    }
    return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[unitIndex]}`;
  }

  function _measure(name, fn, meta = {}) {
    if (
      typeof window !== "undefined" &&
      window.perfMonitor &&
      typeof window.perfMonitor.measure === "function"
    ) {
      return window.perfMonitor.measure(name, fn, meta);
    }
    return fn();
  }

  function _nowMs() {
    return typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  }

  function _recordPerf(name, startedAt, meta = {}) {
    if (
      typeof window !== "undefined" &&
      window.perfMonitor &&
      typeof window.perfMonitor.record === "function"
    ) {
      window.perfMonitor.record(name, _nowMs() - startedAt, meta);
    }
  }

  function _blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function _dataURLToBlob(dataURL) {
    try {
      if (typeof dataURL !== "string" || !dataURL.startsWith("data:image/")) {
        return null;
      }
      const res = await fetch(dataURL);
      return await res.blob();
    } catch (_e) {
      return null;
    }
  }

  const SMART_DIAGRAM_SAMPLE_MAX = 480;
  const SMART_DIAGRAM_MAX_RENDER_PIXELS = 4_000_000;
  const SMART_DIAGRAM_MAX_RENDER_EDGE = 2048;

  function _loadSmartDiagramImage(url, alt = "Play diagram") {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.alt = alt;
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Play diagram could not be decoded"));
      img.src = url;
      if (img.complete && img.naturalWidth) resolve(img);
    });
  }

  function _smartDiagramBackgroundColor(data, width, height) {
    const bins = new Map();
    const edgeStep = Math.max(1, Math.floor(Math.min(width, height) / 80));
    const addPixel = (x, y) => {
      const index = (y * width + x) * 4;
      const alpha = data[index + 3];
      if (alpha < 24) return;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const key = `${red >> 5}|${green >> 5}|${blue >> 5}`;
      const bin = bins.get(key) || { count: 0, red: 0, green: 0, blue: 0 };
      bin.count += 1;
      bin.red += red;
      bin.green += green;
      bin.blue += blue;
      bins.set(key, bin);
    };
    for (let x = 0; x < width; x += edgeStep) {
      addPixel(x, 0);
      addPixel(x, height - 1);
    }
    for (let y = 0; y < height; y += edgeStep) {
      addPixel(0, y);
      addPixel(width - 1, y);
    }
    const background = [...bins.values()].sort((a, b) => b.count - a.count)[0];
    if (!background?.count) return { red: 255, green: 255, blue: 255 };
    return {
      red: background.red / background.count,
      green: background.green / background.count,
      blue: background.blue / background.count,
    };
  }

  function getSmartDiagramContentBounds(image) {
    const sourceWidth = image.naturalWidth || image.width || 0;
    const sourceHeight = image.naturalHeight || image.height || 0;
    if (!sourceWidth || !sourceHeight) return null;
    const sampleScale = Math.min(
      1,
      SMART_DIAGRAM_SAMPLE_MAX / Math.max(sourceWidth, sourceHeight),
    );
    const sampleWidth = Math.max(1, Math.round(sourceWidth * sampleScale));
    const sampleHeight = Math.max(1, Math.round(sourceHeight * sampleScale));
    const sample = document.createElement("canvas");
    sample.width = sampleWidth;
    sample.height = sampleHeight;
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, sampleWidth, sampleHeight);
    let pixels;
    try {
      pixels = context.getImageData(0, 0, sampleWidth, sampleHeight).data;
    } catch (_err) {
      return null;
    }
    const background = _smartDiagramBackgroundColor(pixels, sampleWidth, sampleHeight);
    // Foreground (ink) test: opaque enough AND far enough from the paper color.
    const isInk = (x, y) => {
      const index = (y * sampleWidth + x) * 4;
      if (pixels[index + 3] < 24) return false;
      const distance = Math.max(
        Math.abs(pixels[index] - background.red),
        Math.abs(pixels[index + 1] - background.green),
        Math.abs(pixels[index + 2] - background.blue),
      );
      return distance >= 28;
    };
    const rowCounts = new Uint32Array(sampleHeight);
    for (let y = 0; y < sampleHeight; y++) {
      let count = 0;
      for (let x = 0; x < sampleWidth; x++) {
        if (isInk(x, y)) count += 1;
      }
      rowCounts[y] = count;
    }
    const minimumRowPixels = Math.max(3, Math.round(sampleWidth * 0.006));

    // Split the ink into horizontal bands separated by whitespace gaps. Rows
    // with only a tiny gap between them (a diagram's internal whitespace) merge
    // into one band; a clear whitespace gap starts a new band. Player names and
    // sheet titles sit in their own thin band at the extreme top or bottom.
    const mergeGap = Math.max(2, Math.round(sampleHeight * 0.02));
    const bands = [];
    let bandStart = -1;
    let gap = 0;
    for (let y = 0; y < sampleHeight; y++) {
      if (rowCounts[y] >= minimumRowPixels) {
        if (bandStart < 0) bandStart = y;
        gap = 0;
      } else if (bandStart >= 0) {
        gap += 1;
        if (gap > mergeGap) {
          bands.push({ start: bandStart, end: y - gap });
          bandStart = -1;
          gap = 0;
        }
      }
    }
    if (bandStart >= 0) bands.push({ start: bandStart, end: sampleHeight - 1 - gap });

    const kept = bands.filter((band) => band.end >= band.start);
    if (!kept.length) return null;
    kept.forEach((band) => {
      let ink = 0;
      for (let y = band.start; y <= band.end; y++) ink += rowCounts[y];
      band.ink = ink;
      band.height = band.end - band.start + 1;
    });
    const primaryInk = Math.max(...kept.map((band) => band.ink));
    // A text band (name/title) at the outer edge is short, low-ink relative to
    // the play body, and separated by a clear whitespace gap. Trim up to two
    // such bands from the top and from the bottom — never from the interior, so
    // real play content (deep safeties, split receivers) is preserved.
    const isTextEdgeBand = (band, gapToBody) =>
      band.height <= sampleHeight * 0.14 &&
      band.ink <= primaryInk * 0.22 &&
      gapToBody >= sampleHeight * 0.03;
    let topTrims = 2;
    while (topTrims-- > 0 && kept.length > 1) {
      if (isTextEdgeBand(kept[0], kept[1].start - kept[0].end)) kept.shift();
      else break;
    }
    let bottomTrims = 2;
    while (bottomTrims-- > 0 && kept.length > 1) {
      const last = kept[kept.length - 1];
      const prev = kept[kept.length - 2];
      if (isTextEdgeBand(last, last.start - prev.end)) kept.pop();
      else break;
    }

    const top = kept[0].start;
    const bottom = kept[kept.length - 1].end;

    // Horizontal bounds from ONLY the retained rows, so a wide name band can't
    // widen the crop and the play stays centered.
    const columnCounts = new Uint32Array(sampleWidth);
    for (let y = top; y <= bottom; y++) {
      for (let x = 0; x < sampleWidth; x++) {
        if (isInk(x, y)) columnCounts[x] += 1;
      }
    }
    const minimumColumnPixels = Math.max(3, Math.round((bottom - top + 1) * 0.006));
    const left = columnCounts.findIndex((count) => count >= minimumColumnPixels);
    let right = sampleWidth - 1;
    while (right >= 0 && columnCounts[right] < minimumColumnPixels) right -= 1;
    if (top < 0 || left < 0 || bottom <= top || right <= left) return null;
    const scaleX = sourceWidth / sampleWidth;
    const scaleY = sourceHeight / sampleHeight;
    const paddingX = sourceWidth * 0.038;
    const paddingY = sourceHeight * 0.038;
    const bounds = {
      x: Math.max(0, left * scaleX - paddingX),
      y: Math.max(0, top * scaleY - paddingY),
      width: Math.min(sourceWidth, (right + 1) * scaleX + paddingX),
      height: Math.min(sourceHeight, (bottom + 1) * scaleY + paddingY),
    };
    bounds.width -= bounds.x;
    bounds.height -= bounds.y;
    if (bounds.width < sourceWidth * 0.2 || bounds.height < sourceHeight * 0.2) return null;
    return bounds;
  }

  function getSmartDiagramAspectCrop(image, contentBounds, targetAspect) {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    const full = { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
    if (!contentBounds || !targetAspect) return { ...full, smartFit: false };
    const crop = { ...contentBounds };
    const contentAspect = crop.width / crop.height;
    if (contentAspect < targetAspect) {
      const desiredWidth = crop.height * targetAspect;
      if (desiredWidth > sourceWidth) return { ...crop, smartFit: false, whitespaceTrimmed: true };
      crop.x = Math.max(0, Math.min(sourceWidth - desiredWidth, crop.x + crop.width / 2 - desiredWidth / 2));
      crop.width = desiredWidth;
    } else if (contentAspect > targetAspect) {
      const desiredHeight = crop.width / targetAspect;
      if (desiredHeight > sourceHeight) return { ...crop, smartFit: false, whitespaceTrimmed: true };
      crop.y = Math.max(0, Math.min(sourceHeight - desiredHeight, crop.y + crop.height / 2 - desiredHeight / 2));
      crop.height = desiredHeight;
    }
    return { ...crop, smartFit: true };
  }

  function _smartDiagramCanvasSize(frame) {
    const rect = frame.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width || frame.clientWidth || 1));
    const cssHeight = Math.max(1, Math.round(rect.height || frame.clientHeight || 1));
    let scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    scale = Math.min(
      scale,
      SMART_DIAGRAM_MAX_RENDER_EDGE / cssWidth,
      SMART_DIAGRAM_MAX_RENDER_EDGE / cssHeight,
      Math.sqrt(SMART_DIAGRAM_MAX_RENDER_PIXELS / (cssWidth * cssHeight)),
    );
    return {
      cssWidth,
      cssHeight,
      pixelWidth: Math.max(1, Math.round(cssWidth * scale)),
      pixelHeight: Math.max(1, Math.round(cssHeight * scale)),
      pixelRatio: scale,
    };
  }

  function _detectSmartDiagramTitleBand(context, width, height) {
    if (!context || width <= 0 || height <= 0) return null;
    const scanHeight = Math.max(16, Math.min(height * 0.24, 120));
    let imageData;
    try {
      imageData = context.getImageData(0, 0, width, Math.round(scanHeight));
    } catch (_err) {
      return null;
    }
    const rows = [];
    for (let y = 0; y < imageData.height; y += 1) {
      let darkPixels = 0;
      for (let x = 0; x < imageData.width; x += 1) {
        const idx = (y * imageData.width + x) * 4;
        const alpha = imageData.data[idx + 3];
        if (alpha < 180) continue;
        const luminance = (
          imageData.data[idx] * 0.2126 +
          imageData.data[idx + 1] * 0.7152 +
          imageData.data[idx + 2] * 0.0722
        );
        if (luminance < 214) darkPixels += 1;
      }
      rows.push(darkPixels / imageData.width);
    }
    const threshold = 0.018;
    let start = -1;
    let end = -1;
    let gap = 0;
    for (let y = 0; y < rows.length; y += 1) {
      const rowRatio = rows[y];
      if (rowRatio >= threshold) {
        if (start < 0) start = y;
        end = y;
        gap = 0;
        continue;
      }
      if (start >= 0 && end >= 0) {
        gap += 1;
        if (gap >= 4) break;
      }
    }
    if (start < 0 || end < 0) return null;
    return {
      top: Math.max(0, start - 6),
      height: Math.min(height * 0.24, end - start + 16),
    };
  }

  function _applySmartDiagramTitleRedaction(canvas, context, options = {}) {
    if (!canvas || !context) return null;
    const fallbackHeight = Math.max(18, Math.min(canvas.height * 0.12, 44));
    const band = _detectSmartDiagramTitleBand(context, canvas.width, canvas.height) || {
      top: 0,
      height: fallbackHeight,
    };
    const y = Math.max(0, Math.round(band.top || 0));
    const h = Math.max(12, Math.min(canvas.height - y, Math.round(band.height || fallbackHeight)));
    const blurredSource = document.createElement("canvas");
    blurredSource.width = canvas.width;
    blurredSource.height = canvas.height;
    const blurContext = blurredSource.getContext("2d");
    if (!blurContext) return band;
    blurContext.drawImage(canvas, 0, 0);
    context.save();
    context.filter = "blur(10px)";
    context.drawImage(blurredSource, 0, y, canvas.width, h, 0, y, canvas.width, h);
    context.restore();
    context.save();
    context.fillStyle = options.redactFill || "rgba(255,255,255,0.82)";
    context.fillRect(0, y, canvas.width, h);
    context.strokeStyle = options.redactStroke || "rgba(72,108,152,0.32)";
    context.lineWidth = Math.max(1, Math.round(canvas.height * 0.004));
    context.setLineDash([8, 6]);
    context.beginPath();
    context.moveTo(0, y + h);
    context.lineTo(canvas.width, y + h);
    context.stroke();
    context.restore();
    canvas.dataset.redactedTitleBand = `${y}:${h}`;
    return band;
  }

  function drawSmartDiagram(canvas, frame, image, options = {}) {
    const size = _smartDiagramCanvasSize(frame);
    if (canvas.width !== size.pixelWidth || canvas.height !== size.pixelHeight) {
      canvas.width = size.pixelWidth;
      canvas.height = size.pixelHeight;
    }
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Smart diagram canvas could not be created");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = options.background || "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.filter = options.filter || "contrast(1.045) saturate(1.015)";
    const bounds = getSmartDiagramContentBounds(image);
    const targetAspect = size.cssWidth / size.cssHeight;
    const crop = getSmartDiagramAspectCrop(image, bounds, targetAspect);
    const cropAspect = crop.width / crop.height;
    let drawWidth = canvas.width;
    let drawHeight = canvas.height;
    let drawX = 0;
    let drawY = 0;
    if (!crop.smartFit && Math.abs(cropAspect - targetAspect) > 0.01) {
      const containScale = Math.min(canvas.width / crop.width, canvas.height / crop.height);
      drawWidth = crop.width * containScale;
      drawHeight = crop.height * containScale;
      drawX = (canvas.width - drawWidth) / 2;
      drawY = (canvas.height - drawHeight) / 2;
    }
    context.drawImage(image, crop.x, crop.y, crop.width, crop.height, drawX, drawY, drawWidth, drawHeight);
    if (options.redactTitle === "auto") {
      _applySmartDiagramTitleRedaction(canvas, context, options);
    }
    context.filter = "none";
    canvas.dataset.smartFit = crop.smartFit
      ? "fill"
      : crop.whitespaceTrimmed
        ? "trimmed-contain"
        : "contain";
    canvas.dataset.sourceSize = `${image.naturalWidth || image.width}x${image.naturalHeight || image.height}`;
    canvas.dataset.renderSize = `${canvas.width}x${canvas.height}`;
    canvas.dataset.pixelRatio = size.pixelRatio.toFixed(2);
    return crop;
  }

  async function renderSmartDiagramImage(img, url = img?.currentSrc || img?.src || "", options = {}) {
    if (!img || !url || typeof document === "undefined") return null;
    const frame = options.frame || img.parentElement;
    if (!frame) return null;
    const alt = options.alt || img.getAttribute("alt") || "Play diagram";
    const image = await _loadSmartDiagramImage(url, alt);
    const canvas = document.createElement("canvas");
    canvas.className = options.canvasClass || "smart-diagram-canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", alt);
    canvas.dataset.smartDiagramCanvas = "true";
    drawSmartDiagram(canvas, frame, image, {
      ...options,
      redactTitle: options.redactTitle || img.dataset.smartDiagramRedact || "",
    });
    const previous = frame.querySelector(":scope > canvas[data-smart-diagram-canvas='true']");
    if (previous) previous.remove();
    img.dataset.smartDiagramSource = "true";
    if (options.keepSourceVisible || img.dataset.smartDiagramKeepVisible === "true") {
      img.hidden = false;
      img.dataset.smartDiagramKeepVisible = "true";
    } else {
      img.hidden = true;
    }
    frame.appendChild(canvas);
    return canvas;
  }

  function hydrateSmartDiagramImages(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("img[data-smart-diagram='true']").forEach((img) => {
      if (img.dataset.smartDiagramHydrating === "true") return;
      const url = img.currentSrc || img.src || img.getAttribute("src") || "";
      if (!url) return;
      img.dataset.smartDiagramHydrating = "true";
      renderSmartDiagramImage(img, url)
        .catch(() => {
          img.hidden = false;
        })
        .finally(() => {
          img.dataset.smartDiagramHydrating = "false";
        });
    });
  }

  window.playImages = {
    ready,
    set,
    delete: del,
    get,
    keys,
    retainOnly,
    clearPlayerReleaseCache,
    clearRemoteManifestCache,
    has,
    urlFor,
    ensureUrl,
    signaturesForPlay,
    displaySignaturesForPlay,
    urlForPlay,
    urlForDisplayPlay,
    ensureUrlForPlay,
    ensureDisplayUrlForPlay,
    ensureDisplayReadinessForPlay,
    checkRemoteForPlay,
    checkRemoteForPlays,
    getCachedRemoteManifestForPlay,
    hasForPlay,
    hasDisplayForPlay,
    hasDisplayForPlayFast,
    hasPublishedDiagramForPlay,
    storedSignatureForPlay,
    storedDisplaySignatureForPlay,
    deleteForPlay,
    loadKeys,
    isKeyCacheReady,
    buildSyncPlan,
    readPlayerReleaseForReadiness,
    buildPlayerMediaPublishReport,
    prefetchAll,
    prefetchForPlays,
    compress,
    describeCompression,
    stats,
    exportAll,
    importAll,
    pushRemote,
    deleteRemote,
    syncToRemote,
    flushQueuedDiagramUploads,
    discardQueuedDiagramUpload,
    getSmartDiagramContentBounds,
    getSmartDiagramAspectCrop,
    drawSmartDiagram,
    renderSmartDiagramImage,
    hydrateSmartDiagramImages,
  };

  // Convenience helpers that take a Play object directly
  window.getPlayImageUrl = function (play) {
    return urlForDisplayPlay(play);
  };
  window.ensurePlayImageUrl = function (play) {
    return ensureDisplayUrlForPlay(play);
  };
  window.hasPlayImage = function (play) {
    return hasDisplayForPlay(play);
  };
  window.deletePlayImage = async function (play) {
    // A diagram pointer is shared team state. Do not let an offline or stale
    // browser discard its local copy and then silently erase a newer coach's
    // diagram when it reconnects. The server compares the exact version that
    // this device observed before it accepts the delete.
    const remote = await deleteRemote(play);
    if (!remote?.ok) {
      const error = new Error(remote?.error || "The cloud diagram could not be removed.");
      error.status = Number(remote?.status || 0);
      error.current = remote?.current || null;
      throw error;
    }
    return deleteForPlay(play);
  };

  function _diagramHealthPlayLabel(play) {
    return [
      play?.formation,
      play?.motion,
      play?.play,
      play?.playTag1,
      play?.playTag2,
    ].filter(Boolean).join(" ") || "Unnamed play";
  }

  function _diagramHealthPlayMeta(play) {
    return [
      play?.type,
      play?.personnel ? `${play.personnel} pers` : "",
      play?.basePlay ? `Base: ${play.basePlay}` : "",
      play?.preferredDown ? `D${play.preferredDown}` : "",
      play?.preferredDistance,
    ].filter(Boolean).join(" · ");
  }

  function _diagramHealthRow({ play, index, status, detail, sig = "" }) {
    return `<div class="pb-diagram-health-row pb-diagram-health-row--${escapeAttr(status)}">
      <div>
        <button type="button" class="pb-health-play-link" data-action="openPlayDiagramHealthEdit" data-arg="${Number(index)}">
          #${Number(index) + 1} ${escapeHtml(_diagramHealthPlayLabel(play))}
        </button>
        <span>${escapeHtml(_diagramHealthPlayMeta(play) || detail || "No play metadata")}</span>
        ${sig ? `<code>${escapeHtml(sig)}</code>` : ""}
      </div>
      <button type="button" class="btn btn-xs" data-action="openPlayDiagramHealthEdit" data-arg="${Number(index)}">Edit</button>
    </div>`;
  }

  function _diagramHealthKeyRow(item) {
    const label = item.matches.length
      ? item.matches.slice(0, 3).map((match) => `#${match.index + 1} ${_diagramHealthPlayLabel(match.play)}`).join(", ")
      : "No current play match";
    return `<div class="pb-diagram-health-key-row">
      <div>
        <strong>${escapeHtml(item.reason)}</strong>
        <span>${escapeHtml(label)}${item.matches.length > 3 ? ` +${item.matches.length - 3} more` : ""}</span>
        <code>${escapeHtml(item.key)}</code>
      </div>
    </div>`;
  }

  async function buildPlayDiagramHealthReport() {
    const playbook = _playbookForImageLookup();
    const allKeys = await loadKeys();
    const ready = [];
    const missing = [];
    const ambiguousPlays = [];
    const keyMap = new Map();

    playbook.forEach((play, index) => {
      const displaySig = storedDisplaySignatureForPlay(play);
      const broadSig = storedSignatureForPlay(play);
      if (displaySig) {
        ready.push({ play, index, sig: displaySig });
      } else if (broadSig) {
        ambiguousPlays.push({ play, index, sig: broadSig });
      } else {
        missing.push({ play, index });
      }
    });

    allKeys.forEach((key) => {
      const matches = playbook
        .map((play, index) => ({ play, index }))
        .filter(({ play }) => signaturesForPlay(play).includes(key));
      const displayMatches = playbook.filter((play) =>
        displaySignaturesForPlay(play).includes(key),
      );
      if (!displayMatches.length) {
        keyMap.set(key, {
          key,
          matches,
          reason: matches.length > 1
            ? "Ambiguous legacy diagram key"
            : "Diagram key is not player-visible",
        });
      }
    });

    return {
      totalPlays: playbook.length,
      totalKeys: allKeys.length,
      ready,
      missing,
      ambiguousPlays,
      unsafeKeys: Array.from(keyMap.values()),
    };
  }

  function _renderPlayDiagramHealth(report) {
    const healthPct = report.totalPlays
      ? Math.round((report.ready.length / report.totalPlays) * 100)
      : 0;
    const scoreClass = healthPct >= 90
      ? "is-good"
      : healthPct >= 65
        ? "is-warn"
        : "is-poor";
    const ambiguousRows = report.ambiguousPlays.slice(0, 10).map((item) =>
      _diagramHealthRow({
        ...item,
        status: "ambiguous",
        detail: "Has a local diagram key, but it is not safe enough for player display.",
      }),
    ).join("");
    const missingRows = report.missing.slice(0, 12).map((item) =>
      _diagramHealthRow({
        ...item,
        status: "missing",
        detail: "No player-visible diagram found on this device.",
      }),
    ).join("");
    const unsafeRows = report.unsafeKeys.slice(0, 10).map(_diagramHealthKeyRow).join("");
    const readyRows = report.ready.slice(0, 8).map((item) =>
      _diagramHealthRow({
        ...item,
        status: "ready",
        detail: "Player-visible diagram ready.",
      }),
    ).join("");

    return `
      <div class="pb-health-summary pb-diagram-health-summary">
        <div class="pb-health-score ${scoreClass}">
          <strong>${healthPct}%</strong>
          <span>Diagram readiness</span>
        </div>
        <div class="pb-health-card"><strong>${report.ready.length}</strong><span>Ready plays</span></div>
        <div class="pb-health-card"><strong>${report.missing.length}</strong><span>Missing diagrams</span></div>
        <div class="pb-health-card"><strong>${report.ambiguousPlays.length}</strong><span>Needs reattach</span></div>
        <div class="pb-health-card"><strong>${report.unsafeKeys.length}</strong><span>Unsafe local keys</span></div>
      </div>
      <div class="pb-health-guidance">
        Player Swipe View only shows exact or unique diagram matches. Ambiguous old diagram keys are hidden so the wrong diagram does not appear on the wrong play.
      </div>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Needs Reattach</h4>
          <span>${report.ambiguousPlays.length} plays</span>
        </div>
        ${ambiguousRows || `<div class="pb-health-empty">No ambiguous play diagram matches found.</div>`}
        ${report.ambiguousPlays.length > 10 ? `<div class="pb-health-more">Showing 10 of ${report.ambiguousPlays.length} plays.</div>` : ""}
      </section>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Missing Diagrams</h4>
          <span>${report.missing.length} plays</span>
        </div>
        ${missingRows || `<div class="pb-health-empty">Every play has a player-visible diagram on this device.</div>`}
        ${report.missing.length > 12 ? `<div class="pb-health-more">Showing 12 of ${report.missing.length} missing plays.</div>` : ""}
      </section>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Unsafe Local Diagram Keys</h4>
          <span>${report.unsafeKeys.length} keys</span>
        </div>
        ${unsafeRows || `<div class="pb-health-empty">No orphaned or ambiguous local diagram keys found.</div>`}
        ${report.unsafeKeys.length > 10 ? `<div class="pb-health-more">Showing 10 of ${report.unsafeKeys.length} keys.</div>` : ""}
      </section>
      <section class="pb-health-section">
        <div class="pb-health-section-head">
          <h4>Ready Sample</h4>
          <span>${report.ready.length} plays</span>
        </div>
        ${readyRows || `<div class="pb-health-empty">No player-visible diagrams found on this device.</div>`}
      </section>`;
  }

  window.openPlayDiagramHealth = async function () {
    _piCloseOverlayLayer("publishMediaOverlay", { returnFocus: false });
    _piCloseOverlayLayer("playDiagramHealthOverlay", { returnFocus: false });
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay visible";
    overlay.id = "playDiagramHealthOverlay";
    overlay.dataset.action = "closePlayDiagramHealthOverlay";
    overlay.innerHTML = `
      <div class="custom-modal pb-health-modal pb-diagram-health-modal" role="dialog" aria-modal="true" aria-labelledby="playDiagramHealthTitle">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">🩺</span>
          <h3 class="custom-modal-title" id="playDiagramHealthTitle">Diagram Health</h3>
          <button class="modal-close" aria-label="Close" data-action="closePlayDiagramHealth">×</button>
        </div>
        <div class="pb-diagram-health-recovery-status" role="status"></div>
        <div class="custom-modal-body pb-health-body" id="playDiagramHealthBody">
          <div class="pb-health-empty">Checking local diagram keys...</div>
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn btn-sm" data-action="syncPlayImagesToCloud" data-auth-admin-only="true">Admin Recovery: Upload Diagrams</button>
          <button type="button" class="btn btn-sm" data-action="closePlayDiagramHealth">Done</button>
        </div>
      </div>`;
    _piOpenOverlayLayer(overlay, { onEscape: window.closePlayDiagramHealth });
    try {
      const report = await buildPlayDiagramHealthReport();
      const body = document.getElementById("playDiagramHealthBody");
      if (body) body.innerHTML = _renderPlayDiagramHealth(report);
    } catch (err) {
      const body = document.getElementById("playDiagramHealthBody");
      if (body) {
        body.innerHTML = `<div class="pb-health-empty">Diagram health could not be checked: ${escapeHtml(err?.message || "Unknown error")}</div>`;
      }
    }
  };

  window.closePlayDiagramHealth = function () {
    _piCloseOverlayLayer("playDiagramHealthOverlay");
  };

  window.openPlayDiagramHealthEdit = function (index) {
    const idx = Number(index);
    window.closePlayDiagramHealth();
    if (typeof openPlaybookHealthEdit === "function") {
      openPlaybookHealthEdit(idx);
    } else if (typeof editPlay === "function") {
      editPlay(idx);
    }
  };

  async function _renderPublishMediaModalBody() {
    const body = document.getElementById("publishMediaBody");
    if (!body) return null;
    body.innerHTML = `<div class="pb-health-empty">Checking player-visible media...</div>`;
    try {
      const release = await readPlayerReleaseForReadiness();
      const report = await buildPlayerMediaPublishReport({ publishedScripts: release.scripts, teamId: release.teamId, revision: release.revision });
      body.innerHTML = renderPlayerMediaPublishReport(report);
      return report;
    } catch (error) {
      console.warn("Player media readiness could not be checked:", error);
      body.innerHTML = `<div class="pb-health-empty">Media readiness could not be checked: ${escapeHtml(error?.message || "Unknown error")}</div>`;
      return null;
    }
  }

  window.openPublishMediaModal = async function () {
    _piCloseOverlayLayer("playDiagramHealthOverlay", { returnFocus: false });
    _piCloseOverlayLayer("publishMediaOverlay", { returnFocus: false });
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay visible";
    overlay.id = "publishMediaOverlay";
    overlay.dataset.action = "closePublishMediaOverlay";
    overlay.innerHTML = `
      <div class="custom-modal pb-health-modal pb-publish-media-modal" role="dialog" aria-modal="true" aria-labelledby="publishMediaTitle">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">🟢</span>
          <h3 class="custom-modal-title" id="publishMediaTitle">Publish Media</h3>
          <button class="modal-close" aria-label="Close" data-action="closePublishMedia">×</button>
        </div>
        <div class="custom-modal-body pb-health-body" id="publishMediaBody">
          <div class="pb-health-empty">Checking player-visible media...</div>
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="publishPlayerMedia">Publish Needed Media</button>
          <button type="button" class="btn btn-sm" data-action="syncPlayImagesToCloud" data-auth-admin-only="true">Admin Recovery: Upload All Diagrams</button>
          <button type="button" class="btn btn-sm" data-action="closePublishMedia">Done</button>
        </div>
      </div>`;
    _piOpenOverlayLayer(overlay);
    await _renderPublishMediaModalBody();
  };

  window.closePublishMedia = function () {
    _piCloseOverlayLayer("publishMediaOverlay");
  };

  window.publishPlayerMedia = async function () {
    if (!_remoteAvailable()) {
      if (typeof showModal === "function") {
        showModal("Cloud media publish is not available on this page.", { title: "Publish Media", icon: "⚠️" });
      }
      return;
    }
    let report;
    try {
      const release = await readPlayerReleaseForReadiness();
      report = await buildPlayerMediaPublishReport({ publishedScripts: release.scripts, teamId: release.teamId, revision: release.revision });
    } catch (error) {
      console.warn("Player media readiness could not be checked:", error);
      showToast(error?.message || "Player media readiness could not be checked.", { type: "error", duration: 7000 });
      return;
    }
    if (!report.publishedScripts.length) {
      if (typeof showModal === "function") {
        showModal("No practice scripts are currently visible to players. Publish a script first, then publish media.", { title: "Nothing To Publish", icon: "ℹ️" });
      }
      await _renderPublishMediaModalBody();
      return;
    }
    if (!report.publishableKeys.length) {
      const message = report.counts.failed
        ? "Some player media checks need attention. Review the report before publishing."
        : report.counts.missing
        ? `${report.counts.missing} player-visible play${report.counts.missing === 1 ? "" : "s"} still need diagrams attached on this device. Nothing can be uploaded until those diagrams exist locally.`
        : "No stale or unpublished local diagrams were found for player-visible scripts.";
      if (typeof showToast === "function") {
        showToast(message, { type: report.counts.failed || report.counts.missing ? "warning" : "success", duration: 4500 });
      }
      await _renderPublishMediaModalBody();
      return;
    }
    const result = await syncToRemote(report.rows.map((row) => row.play), {
      keys: report.publishableKeys,
    });
    const failedOrSkipped = result.failed + result.skipped;
    if (failedOrSkipped && typeof showToast === "function") {
      const firstIssue = result.errors[0]?.error ? ` ${result.errors[0].error}` : "";
      showToast(
        `${result.pushed} diagram${result.pushed === 1 ? "" : "s"} published. ${failedOrSkipped} need attention.${firstIssue}`,
        { type: "warning", duration: 6500 },
      );
    }
    await _renderPublishMediaModalBody();
  };

  // Admin-triggered recovery upload: preflight scope before publishing images to R2.
  window.syncPlayImagesToCloud = async function (opts = {}) {
    if (typeof isAdminUser === "function" && !isAdminUser()) {
      if (typeof showToast === "function") {
        showToast("Diagram recovery upload is admin-only.", { type: "warning", duration: 3000 });
      }
      return;
    }
    if (!_remoteAvailable()) {
      if (typeof showModal === "function") {
        showModal("Diagram recovery upload is not available. Make sure you are on bcoffense.com (not a file:// URL).", { title: "Recovery Upload", icon: "⚠️" });
      }
      return;
    }
    const reportStatus = document.querySelector("#playDiagramHealthOverlay:not([inert]) .pb-diagram-health-recovery-status");
    const plan = await buildSyncPlan();
    const allKeys = plan.allKeys;
    // eslint-disable-next-line no-console
    console.log("[Diagrams] Recovery upload plan:", plan);
    if (!allKeys.length) {
      if (typeof showModal === "function") {
        showModal(
          "No play diagrams were found on this device.\n\nImages are stored per-device in your browser. Open the app on the computer or device where you originally uploaded your play diagrams, then use Recovery: Upload All Diagrams from there.",
          { title: "No Diagrams Found", icon: "ℹ️" },
        );
      }
      return;
    }
    let scope = _syncScopeFromChoice(plan, "option1");
    if (!opts.skipPrompt && typeof showChoice === "function") {
      const recommendedLabel = plan.recommendedScope === "player"
        ? `Player Visible (${plan.playerKeys.length})`
        : plan.recommendedScope === "current"
          ? `Current Playbook (${plan.currentKeys.length})`
          : `All Local (${plan.allKeys.length})`;
      const allLabel = `All Local (${plan.allKeys.length})`;
      const notes = [
        "This is a recovery upload, not the normal Publish Media workflow.",
        `Found ${_diagramCountLabel(plan.allKeys.length)} stored on this device.`,
        plan.playerKeys.length
          ? `${_diagramCountLabel(plan.playerKeys.length)} ${_diagramVerb(plan.playerKeys.length, "matches", "match")} player-visible scripts.`
          : "No stored diagrams currently match player-visible scripts.",
        plan.currentOnlyKeys.length
          ? `${_diagramCountLabel(plan.currentOnlyKeys.length)} ${_diagramVerb(plan.currentOnlyKeys.length, "matches", "match")} the current playbook but ${_diagramVerb(plan.currentOnlyKeys.length, "is", "are")} not in a player-visible script.`
          : "",
        plan.orphanKeys.length
          ? `${_diagramCountLabel(plan.orphanKeys.length)} ${_diagramVerb(plan.orphanKeys.length, "looks", "look")} old or unmatched and may take extra time.`
          : "",
      ].filter(Boolean).join("\n");
      const choice = await showChoice(notes, {
        title: "Recovery Upload",
        icon: "🖼️",
        option1: recommendedLabel,
        option2: allLabel,
      });
      if (!choice) return;
      scope = _syncScopeFromChoice(plan, choice);
    }
    if (!scope.keys.length) {
      if (typeof showToast === "function") {
        showToast("No diagrams matched that recovery upload scope.", { type: "info", duration: 4500 });
      }
      return;
    }
    if (reportStatus) reportStatus.textContent = "";
    const result = await syncToRemote(scope.plays, {
      keys: scope.keys,
      recoveryOnly: true,
    });
    // eslint-disable-next-line no-console
    console.log("[Diagrams] R2 recovery upload result:", result);
    if (typeof showToast !== "function") return;
    if (result.failed || result.skipped || result.pushed === 0) {
      const firstIssue = result.errors[0]?.error ? ` ${result.errors[0].error}` : "";
      showToast(
        `${result.pushed} of ${scope.keys.length} selected diagram${scope.keys.length === 1 ? "" : "s"} uploaded. ${result.failed + result.skipped} need attention.${firstIssue}`,
        { type: result.pushed ? "warning" : "error", duration: 6500 },
      );
    } else {
      const message = `Recovery upload complete. ${_diagramCountLabel(result.pushed)} uploaded.`;
      // The shared toast keeps a persistent warning visible. Report this
      // successful scope alongside it only in the report that started it.
      if (reportStatus?.isConnected && !reportStatus.closest("[inert]") && document.querySelector('.toast[data-persistent="true"]')) {
        reportStatus.textContent = message;
      } else {
        showToast(message, { type: "success", duration: 4500 });
      }
    }
  };

  // Load only keys on startup so render paths can show badges without turning
  // every stored image into an object URL. Actual blobs load on hover/print/edit.
  if (typeof window !== "undefined") {
    window.addEventListener("DOMContentLoaded", () => {
      loadKeys()
        .then(() => {
          // Re-render any visible playbook now that badge keys are warm.
          if (typeof requestRenderPlaybook === "function") {
            try { requestRenderPlaybook(); } catch (_e) { /* ignore */ }
          } else if (typeof renderPlaybook === "function") {
            try { renderPlaybook(); } catch (_e) { /* ignore */ }
          }
        })
        .catch((err) => {
          // eslint-disable-next-line no-console
          console.warn("playImages key load failed:", err);
        });
      flushQueuedDiagramUploads().catch(() => { /* retry remains durable */ });
      _installHoverPreview();
    });
    window.addEventListener("online", () => {
      flushQueuedDiagramUploads().catch(() => { /* retry remains durable */ });
    });
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) _revokeAll();
    });
  }

  /* Global hover preview — any element with [data-img-sig] gets a floating
     popover with the image while hovered. Touch devices: tap to toggle. */
  function _installHoverPreview() {
    if (_hoverPreviewInstalled) return;
    _hoverPreviewInstalled = true;
    let popover = null;
    let activeEl = null;

    function _ensurePopover() {
      if (popover) return popover;
      popover = document.createElement("div");
      popover.className = "pb-img-popover";
      popover.setAttribute("aria-hidden", "true");
      popover.style.display = "none";
      document.body.appendChild(popover);
      return popover;
    }

    async function _show(el) {
      const sig = el.getAttribute("data-img-sig");
      if (!sig) return;
      activeEl = el;
      const playIdx = parseInt(el.getAttribute("data-img-play-idx") || "", 10);
      const play = Number.isInteger(playIdx) && typeof filteredPlays !== "undefined" && Array.isArray(filteredPlays)
        ? filteredPlays[playIdx]
        : null;
      const readiness = play ? await ensureDisplayReadinessForPlay(play) : null;
      const url = urlFor(sig) || readiness?.url || await ensureUrl(sig);
      if (activeEl !== el) return;
      if (!url) return;
      const pop = _ensurePopover();
      pop.textContent = "";
      const img = document.createElement("img");
      img.alt = "Play diagram";
      img.src = url;
      img.addEventListener("load", () => {
        if (activeEl === el) _position(el);
      }, { once: true });
      pop.appendChild(img);
      pop.style.display = "block";
      _position(el);
    }

    function _hide() {
      activeEl = null;
      if (!popover) return;
      popover.style.display = "none";
      popover.innerHTML = "";
    }

    function _position(el) {
      if (!popover) return;
      const r = el.getBoundingClientRect();
      const pw = popover.offsetWidth || 360;
      const ph = popover.offsetHeight || 240;
      const margin = 8;
      let left = r.right + margin;
      let top = r.top;
      if (left + pw > window.innerWidth - margin) {
        left = Math.max(margin, r.left - pw - margin);
      }
      if (top + ph > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - ph - margin);
      }
      popover.style.left = `${left}px`;
      popover.style.top = `${top}px`;
    }

    function _isTouchPreviewDevice() {
      return Boolean(
        document.body?.classList.contains("shell-tablet") ||
        document.body?.classList.contains("is-mobile-screen") ||
        (window.matchMedia && window.matchMedia("(hover: none), (pointer: coarse)").matches),
      );
    }

    function _openDiagramForTouch(el) {
      const item = el?.closest?.("[data-idx]");
      const idx = item?.dataset?.idx || item?.getAttribute?.("data-idx");
      if (idx != null && typeof window.openPlaybookPresentation === "function") {
        window.openPlaybookPresentation(idx, el);
        return true;
      }
      return false;
    }

    document.addEventListener("mouseover", (e) => {
      if (_isTouchPreviewDevice()) return;
      const target = e.target.closest && e.target.closest("[data-img-sig]");
      if (!target) return;
      _show(target);
    }, { passive: true });
    document.addEventListener("mouseout", (e) => {
      const target = e.target.closest && e.target.closest("[data-img-sig]");
      if (!target) return;
      if (activeEl === target) _hide();
    }, { passive: true });
    document.addEventListener("scroll", _hide, { capture: true, passive: true });
    window.addEventListener("resize", _hide, { passive: true });

    // Touch / click toggle for mobile
    document.addEventListener("click", (e) => {
      const target = e.target.closest && e.target.closest("[data-img-sig]");
      if (!target) {
        if (popover && popover.style.display === "block") _hide();
        return;
      }
      if (_isTouchPreviewDevice()) {
        e.preventDefault();
        _hide();
        _openDiagramForTouch(target);
        return;
      }
      if (popover && popover.style.display === "block" && activeEl === target) {
        e.preventDefault();
        _hide();
      } else {
        e.preventDefault();
        _show(target);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        _hide();
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      const target = e.target.closest && e.target.closest("[data-img-sig]");
      if (!target) return;
      e.preventDefault();
      if (popover && popover.style.display === "block" && activeEl === target) {
        _hide();
      } else {
        _show(target);
      }
    });
  }
})();
