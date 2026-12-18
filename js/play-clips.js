/* play-clips.js — Remote, player-accessible video clips for plays.
   Blobs live in Cloudflare R2 behind auth-gated Pages Functions; this module is
   the browser-side client. New clips use the permanent play media ID, matching
   diagrams. Historic signature manifests remain read-only staff recovery data.

   Public API (global window.playClips):
     playClips.sigForPlay(play)            → canonical signature string ("" if none)
     await playClips.list(play)            → [{ id, label, contentType, size, duration, uploadedAt }]
     await playClips.upload(play, file, label, opts) → { ok, clip } | throws Error(message)
     await playClips.uploadForSig(sig, file, label, opts) → upload to a stable signature
     await playClips.prepareSilentVideoUpload(file, opts) → processed silent clip preview
     await playClips.uploadPreparedForSig(sig, prepared, label, opts) → upload processed clip
     await playClips.uploadPreparedWithRetryForSig(sig, prepared, label, opts) → upload or retain for retry
     await playClips.listForSig(sig)       → [{ id, label, contentType, size, duration, uploadedAt, url }]
     await playClips.listForSigs(sigs)     → { [sig]: clips[] } using cached manifest reads
     await playClips.removeForSig(sig, id) → { ok, clips }
     await playClips.remove(play, id)      → { ok, clips }
     playClips.fileUrl(play, id)           → streaming URL for a <video> src
     playClips.getManifestCache()          → debug manifest cache snapshot
     playClips.canManage()                 → bool (admin/coach)
     playClips.MAX_CLIPS / MAX_BYTES / MAX_SOURCE_BYTES / MAX_DURATION_SEC
*/

(function () {
  const MAX_CLIPS = 3;
  // The server accepts a final, player-safe clip of up to 25 MiB.  Allow a
  // larger source file locally so modern phones can be optimized *before* the
  // final-size guard is applied.  Rejecting the source at 25 MiB meant a
  // normal iPhone capture never reached the optimizer.
  const MAX_BYTES = 25 * 1024 * 1024; // final upload: 25 MiB
  const MAX_SOURCE_BYTES = 100 * 1024 * 1024; // local source: 100 MiB
  const MAX_DURATION_SEC = 15;
  const DURATION_GRACE_SEC = 2; // allow slight overage from encoder rounding
  const SILENT_UPLOAD_FPS = 30;
  // Signal/play clips are short shots of a coach or player making a hand signal,
  // so cap the re-encode resolution and bitrate. Smaller frames mean smaller
  // files (faster download) and far cheaper decode on low-end player phones,
  // with no meaningful quality loss for a 4-5s clip.
  const SILENT_UPLOAD_MAX_EDGE = 720; // longest side, px
  const SILENT_UPLOAD_BITS_PER_PIXEL = 0.09; // bits per pixel per frame
  const SILENT_UPLOAD_MAX_BITRATE = 4_000_000; // hard ceiling, bps
  const MANIFEST_CACHE_TTL_MS = 30000;
  const MANIFEST_BATCH_CONCURRENCY = 6;
  const CLIP_UPLOAD_QUEUE_CACHE = window.workspaceScope?.databaseName("bcoffense-clip-upload-queue") || "bcoffense-clip-upload-queue";
  const CLIP_UPLOAD_QUEUE_LIMIT = 20;

  // Cached set of play signatures that have at least one clip, so the playbook
  // table can show a 🎬 indicator synchronously without a request per row.
  let _indexSet = null;
  let _indexPromise = null;
  let _legacyPlayMigrationPromise = null;
  let _legacyPlayMigrationAttempted = false;
  let _legacyPlayMigrationDeferred = false;
  const _manifestCache = new Map();
  // A processed Blob can be retried directly by a caller before it reaches the
  // durable outbox. Keep its request identity in-memory too, so a lost POST
  // response cannot turn a manual retry into a second append.
  const _preparedClipIdempotencyKeys = new WeakMap();
  const CLIP_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/;

  // Normal runtime reads use the permanent media ID exclusively. Historic
  // display-derived keys are recovery evidence, not an alternate selector:
  // using one in ordinary viewing can attach an old clip to the wrong copy of
  // a play after an import or rename. The server-side migration owns the only
  // supported legacy-to-canonical transfer.
  function candidateSigs(play) {
    if (!play) return [];
    if (play.seasonMediaIsolated === true) {
      const mediaId = String(play.mediaId || "").trim();
      return mediaId ? [mediaId] : [];
    }
    const out = [];
    const push = (value) => {
      const v = value ? String(value) : "";
      if (v && !out.includes(v)) out.push(v);
    };
    if (typeof getPlayMediaId === "function") {
      push(getPlayMediaId(play));
    } else {
      push(play?.mediaId);
    }
    return out;
  }

  function sigForPlay(play) {
    const cands = candidateSigs(play);
    return cands.length ? cands[0] : "";
  }

  // Deletes target the same permanent key used for upload and playback. A
  // legacy manifest can be migrated or reviewed, but must never be selected
  // merely because it happens to share an old display signature.
  function resolveStoredSig(play) {
    const cands = candidateSigs(play);
    return cands.length ? cands[0] : "";
  }

  function isReplaceOnlySig(sig) {
    return String(sig || "").trim().startsWith("signals/");
  }

  function canManage() {
    return typeof canEditUser === "function" ? Boolean(canEditUser()) : false;
  }

  function manifestUrl(sig, extra) {
    let url = `/clips/manifest?sig=${encodeURIComponent(sig)}`;
    if (extra) url += extra;
    return url;
  }

  function fileUrl(play, id) {
    return fileUrlForSig(resolveStoredSig(play), id);
  }

  function fileUrlForSig(sig, id) {
    if (!sig || !id) return "";
    return `/clips/file?sig=${encodeURIComponent(sig)}&id=${encodeURIComponent(id)}`;
  }

  function normalizeManifestSig(sig) {
    return String(sig || "").trim();
  }

  function _normalizeClipIdempotencyKey(value) {
    const key = String(value == null ? "" : value).trim();
    return CLIP_IDEMPOTENCY_KEY_PATTERN.test(key) ? key : "";
  }

  function _newClipIdempotencyKey() {
    const randomId = globalThis.crypto?.randomUUID?.();
    if (!randomId) throw new Error("This browser cannot create a safe upload identity.");
    return `clip-${randomId}`;
  }

  function _resolveClipIdempotencyKey(prepared, suppliedKey) {
    const supplied = String(suppliedKey == null ? "" : suppliedKey).trim();
    if (supplied) {
      const normalized = _normalizeClipIdempotencyKey(supplied);
      if (!normalized) throw new Error("This video upload has an invalid retry identity.");
      if (prepared && (typeof prepared === "object" || typeof prepared === "function")) {
        _preparedClipIdempotencyKeys.set(prepared, normalized);
      }
      return normalized;
    }
    if (prepared && (typeof prepared === "object" || typeof prepared === "function")) {
      const remembered = _preparedClipIdempotencyKeys.get(prepared);
      if (remembered) return remembered;
      const created = _newClipIdempotencyKey();
      _preparedClipIdempotencyKeys.set(prepared, created);
      return created;
    }
    return _newClipIdempotencyKey();
  }

  function decorateManifestClips(sig, clips) {
    const key = normalizeManifestSig(sig);
    return (Array.isArray(clips) ? clips : []).map((clip) => ({
      ...clip,
      sig: key,
      url: fileUrlForSig(key, clip.id),
    }));
  }

  function invalidateManifestCache(sig) {
    const key = normalizeManifestSig(sig);
    if (key) {
      _manifestCache.delete(key);
    } else {
      _manifestCache.clear();
    }
  }

  function resetReleaseCache() {
    _indexSet = null;
    _indexPromise = null;
    _manifestCache.clear();
  }

  function getManifestCache() {
    const now = Date.now();
    const entries = [];
    _manifestCache.forEach((entry, sig) => {
      entries.push({
        sig,
        count: Array.isArray(entry.clips) ? entry.clips.length : 0,
        pending: Boolean(entry.promise),
        ageMs: entry.fetchedAt ? now - entry.fetchedAt : 0,
      });
    });
    return {
      ttlMs: MANIFEST_CACHE_TTL_MS,
      size: _manifestCache.size,
      entries,
    };
  }

  function nowMs() {
    return typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  }

  function recordPerf(name, startedAt, meta = {}) {
    if (!window.perfMonitor || typeof window.perfMonitor.record !== "function") return;
    window.perfMonitor.record(name, nowMs() - startedAt, meta);
  }

  async function _requestClipIndex(opts = {}) {
    const requireFresh = opts.requireFresh === true;
    const headers = { Accept: "application/json" };
    if (requireFresh) {
      if (typeof opts.expectedTeam !== "string" || !opts.expectedTeam.trim()
          || opts.expectedTeam !== opts.expectedTeam.trim()
          || typeof opts.expectedActor !== "string" || !opts.expectedActor.trim()
          || opts.expectedActor !== opts.expectedActor.trim()) {
        throw new Error("A team and staff account are required to reconcile signal videos.");
      }
      headers["X-BC-Expected-Team"] = opts.expectedTeam;
      headers["X-BC-Expected-Actor"] = opts.expectedActor;
    }
    const response = await fetch("/clips/sigs", {
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
    if (!response.ok) {
      if (requireFresh) throw new Error(`Signal clip index request failed (${response.status}).`);
      return null;
    }
    const data = await response.json().catch((error) => {
      if (requireFresh) throw error;
      return null;
    });
    if (requireFresh && (!data || data.ok !== true || !Array.isArray(data.sigs)
        || data.sigs.some((sig) => typeof sig !== "string")
        || data.context?.teamId !== opts.expectedTeam || data.context?.actorId !== opts.expectedActor
        || data.context?.season !== "legacy")) {
      throw new Error("Signal clip index response is invalid.");
    }
    return new Set(data && Array.isArray(data.sigs) ? data.sigs : []);
  }

  async function loadIndex(force, opts = {}) {
    if (opts.requireFresh === true) return _requestClipIndex(opts);
    if (_indexPromise && !force) return _indexPromise;
    _indexPromise = (async () => {
      try {
        _indexSet = await _requestClipIndex() || _indexSet || new Set();
      } catch (error) {
        console.warn("Clip index could not be loaded:", error);
        _indexSet = _indexSet || new Set();
      }
      return _indexSet;
    })();
    return _indexPromise;
  }

  function has(sig) {
    return Boolean(_indexSet && sig && _indexSet.has(String(sig)));
  }

  function hasForPlay(play) {
    if (!_indexSet) return false;
    const sig = sigForPlay(play);
    return Boolean(sig && _indexSet.has(sig));
  }

  // Player-facing views must use the immutable media ID only. Historic
  // signature fallbacks remain useful for staff recovery, but can never be a
  // safe answer for a player filter because older play calls may share text.
  function hasCanonicalForPlay(play) {
    return hasForPlay(play);
  }

  function isIndexLoaded() {
    return _indexSet instanceof Set;
  }

  // Historic play clips used display-derived tags instead of permanent media
  // IDs. The server resolves only exact current-workspace matches, copies and
  // verifies those bytes, and retires any unlinked tag as recovery evidence.
  // Keep that maintenance quiet and bounded during an admin warmup.
  async function migrateLegacyPlayClipManifests() {
    if (typeof isAdminUser !== "function" || !isAdminUser()) return 0;
    if (window.mediaUploadOutbox?.captureOriginEvidence()?.seasonId) return 0;
    if (_legacyPlayMigrationPromise) return _legacyPlayMigrationPromise;
    if (_legacyPlayMigrationAttempted) return 0;
    _legacyPlayMigrationPromise = window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      _legacyPlayMigrationAttempted = true;
      const guard = await window.mediaUploadOutbox.beginWorkspaceMediaWrite();
      assertReady();
      let response;
      try {
        response = await fetch("/media/migrate-legacy-play-clip-manifests", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-BC-Auth-Mode": "json",
            "X-BC-Legacy-Migration-Mode": "bounded-v2",
          },
          body: JSON.stringify({
            continuation: storageManager.get(STORAGE_KEYS.LEGACY_CLIP_MIGRATION_CONTINUATION, null),
          }),
        });
      } catch (error) {
        await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
        assertReady();
        throw error;
      }
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      assertReady();
      const data = await response.json().catch(() => null);
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      assertReady();
      if (!response.ok || !data?.ok) {
        console.warn("Legacy play-clip migration failed:", data?.error || response.status);
        return 0;
      }
      const count = Array.isArray(data.migrated) ? data.migrated.length : 0;
      if (!storageManager.set(STORAGE_KEYS.LEGACY_CLIP_MIGRATION_CONTINUATION, data.continuation, { skipCloudAutoPush: true })) {
        console.warn("Legacy play-clip migration continuation could not be saved.");
      }
      if (data.skipped?.length || data.failed?.length || (!data.complete && !data.continuation)) {
        console.warn("Legacy play-clip migration has unresolved items requiring review.");
      }
      if (count) resetReleaseCache();
      return count;
    }).catch((err) => {
      if (err?.code === "BC_TAB_LOCK_BUSY") {
        _legacyPlayMigrationDeferred = true;
        throw err;
      }
      if (err?.code === "BC_TAB_LOCK_LOST") throw err;
      console.warn("Legacy play-clip migration failed:", err);
      return 0;
    }).finally(() => {
      _legacyPlayMigrationPromise = null;
    });
    return _legacyPlayMigrationPromise;
  }

  document.addEventListener("workspace-tab-write-ready", () => {
    if (!_legacyPlayMigrationDeferred) return;
    _legacyPlayMigrationDeferred = false;
    migrateLegacyPlayClipManifests().catch((error) => console.warn("Legacy play-clip migration could not resume:", error));
  });

  function silentMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
    return [
      'video/mp4;codecs="avc1.42E01E"',
      "video/mp4;codecs=h264",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type)) || "";
  }

  function silentExtension(mimeType) {
    return String(mimeType || "").includes("mp4") ? "mp4" : "webm";
  }

  function silentFileName(file, mimeType) {
    const base = String(file?.name || "clip")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "clip";
    return `${base}-silent.${silentExtension(mimeType)}`;
  }

  async function createSilentVideoFile(file, durationSec = 0) {
    if (typeof MediaRecorder === "undefined") {
      throw new Error("This browser cannot remove audio from video clips.");
    }
    const mimeType = silentMimeType();
    if (!mimeType) {
      throw new Error("This browser cannot create a silent video clip.");
    }
    if (typeof document === "undefined") {
      throw new Error("Video processing is not available.");
    }
    const canvas = document.createElement("canvas");
    if (typeof canvas.captureStream !== "function") {
      throw new Error("This browser cannot strip audio before upload.");
    }

    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Could not read the video clip.")), 7000);
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new Error("Could not read the video clip."));
        };
        video.src = objectUrl;
      });

      const sourceWidth = Math.max(2, Math.round(video.videoWidth || 1280));
      const sourceHeight = Math.max(2, Math.round(video.videoHeight || 720));
      // Downscale to the resolution cap (keeping aspect ratio, even dimensions
      // for the encoder) so player phones decode a small signal clip instantly.
      const longEdge = Math.max(sourceWidth, sourceHeight);
      const scale = longEdge > SILENT_UPLOAD_MAX_EDGE ? SILENT_UPLOAD_MAX_EDGE / longEdge : 1;
      const width = Math.max(2, Math.round((sourceWidth * scale) / 2) * 2);
      const height = Math.max(2, Math.round((sourceHeight * scale) / 2) * 2);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not process the video clip.");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      const stream = canvas.captureStream(SILENT_UPLOAD_FPS);
      const targetBitrate = Math.min(
        SILENT_UPLOAD_MAX_BITRATE,
        Math.round(width * height * SILENT_UPLOAD_FPS * SILENT_UPLOAD_BITS_PER_PIXEL),
      );
      const recorderOptions = { mimeType };
      if (targetBitrate > 0) recorderOptions.videoBitsPerSecond = targetBitrate;
      let recorder;
      try {
        recorder = new MediaRecorder(stream, recorderOptions);
      } catch (_err) {
        // Some browsers reject an explicit bitrate for the chosen mimeType.
        recorder = new MediaRecorder(stream, { mimeType });
      }
      const chunks = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data);
      };

      const stopTracks = () => {
        stream.getTracks().forEach((track) => track.stop());
      };
      const recordDone = new Promise((resolve, reject) => {
        recorder.onerror = () => reject(new Error("Could not create a silent video clip."));
        recorder.onstop = () => {
          stopTracks();
          if (!chunks.length) {
            reject(new Error("Silent video processing produced an empty file."));
            return;
          }
          const blob = new Blob(chunks, { type: mimeType });
          resolve(new File([blob], silentFileName(file, mimeType), {
            type: mimeType,
            lastModified: Date.now(),
          }));
        };
      });

      let stopped = false;
      const stopRecorder = () => {
        if (stopped) return;
        stopped = true;
        if (recorder.state !== "inactive") recorder.stop();
      };
      const drawFrame = () => {
        if (stopped) return;
        try {
          ctx.drawImage(video, 0, 0, width, height);
        } catch (_err) {
          /* keep recording; the next decoded frame may draw */
        }
        if (video.ended || (durationSec && video.currentTime >= durationSec)) {
          stopRecorder();
          return;
        }
        requestAnimationFrame(drawFrame);
      };
      const maxMs = Math.max(1500, (Number(durationSec || video.duration || MAX_DURATION_SEC) + 1) * 1000);
      const timeout = setTimeout(stopRecorder, maxMs);
      video.onended = stopRecorder;
      recorder.start(250);
      try {
        await video.play();
      } catch (err) {
        stopRecorder();
        clearTimeout(timeout);
        throw err;
      }
      drawFrame();
      try {
        return await recordDone;
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      try { video.pause(); } catch (_err) { /* ignore */ }
      try { URL.revokeObjectURL(objectUrl); } catch (_err) { /* ignore */ }
    }
  }

  function _emitClipChange(sig) {
    try {
      window.dispatchEvent(new CustomEvent("play-clips-changed", { detail: { sig } }));
    } catch (_err) {
      /* ignore */
    }
  }

  async function fetchManifest(sig) {
    const response = await fetch(manifestUrl(sig), {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Clip list request failed (${response.status}).`);
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.clips)) throw new Error("The clip list response was incomplete.");
    return data.clips;
  }

  async function readManifest(sig, opts = {}) {
    const key = normalizeManifestSig(sig);
    if (!key) return [];
    const now = Date.now();
    const cached = _manifestCache.get(key);
    if (!opts.force && cached) {
      if (cached.promise) return cached.promise;
      if (now - Number(cached.fetchedAt || 0) < MANIFEST_CACHE_TTL_MS) {
        return cached.clips || [];
      }
    }
    const promise = fetchManifest(key)
      .then((clips) => {
        const normalized = Array.isArray(clips) ? clips : [];
        _manifestCache.set(key, {
          clips: normalized,
          fetchedAt: Date.now(),
          promise: null,
        });
        return normalized;
      })
      .catch((err) => {
        _manifestCache.delete(key);
        throw err;
      });
    _manifestCache.set(key, {
      clips: cached?.clips || [],
      fetchedAt: cached?.fetchedAt || 0,
      promise,
    });
    return promise;
  }

  // Returns clips for a play from its permanent media key. Each clip is
  // decorated with the exact canonical `sig` and a ready-to-use player-safe
  // URL. Historic manifests are handled by the one-way migration, not here.
  async function listForSig(sig, opts = {}) {
    const key = normalizeManifestSig(sig);
    if (!key) return [];
    const clips = await readManifest(key, opts);
    return decorateManifestClips(key, clips);
  }

  async function listForSigs(sigs) {
    const startedAt = nowMs();
    const keys = [...new Set(
      (Array.isArray(sigs) ? sigs : [])
        .map(normalizeManifestSig)
        .filter(Boolean),
    )];
    const result = Object.create(null);
    const missing = [];
    const now = Date.now();
    keys.forEach((sig) => {
      const cached = _manifestCache.get(sig);
      if (cached && !cached.promise && now - Number(cached.fetchedAt || 0) < MANIFEST_CACHE_TTL_MS) {
        result[sig] = decorateManifestClips(sig, cached.clips || []);
      } else {
        missing.push(sig);
      }
    });
    if (missing.length > 1 && typeof fetch === "function") {
      try {
        const response = await fetch("/clips/batch-manifest", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-BC-Auth-Mode": "json",
          },
          body: JSON.stringify({ sigs: missing }),
        });
        if (response.ok) {
          const data = await response.json().catch(() => null);
          const manifests = data && data.manifests && typeof data.manifests === "object"
            ? data.manifests
            : {};
          missing.forEach((sig) => {
            const clips = Array.isArray(manifests[sig]) ? manifests[sig] : [];
            _manifestCache.set(sig, {
              clips,
              fetchedAt: Date.now(),
              promise: null,
            });
            result[sig] = decorateManifestClips(sig, clips);
          });
          recordPerf("media:clip-batch-manifest", startedAt, {
            requested: keys.length,
            missing: missing.length,
            method: "batch",
          });
          return result;
        }
      } catch (_err) {
        // Fall back to bounded one-at-a-time manifest reads below.
      }
    }
    let cursor = 0;
    async function worker() {
      while (cursor < missing.length) {
        const sig = missing[cursor];
        cursor += 1;
        try {
          result[sig] = await listForSig(sig);
        } catch (_err) {
          result[sig] = [];
        }
      }
    }
    const workerCount = Math.min(MANIFEST_BATCH_CONCURRENCY, missing.length);
    await Promise.all(Array.from({ length: workerCount }, worker));
    recordPerf("media:clip-batch-manifest", startedAt, {
      requested: keys.length,
      missing: missing.length,
      method: missing.length ? "fallback" : "cache",
    });
    return result;
  }

  async function list(play) {
    const cands = candidateSigs(play);
    if (!cands.length) return [];
    let ordered = cands;
    if (_indexSet) {
      // The index is authoritative for the current session; only probe keys it
      // knows about to avoid needless requests for clip-less plays.
      ordered = cands.filter((s) => _indexSet.has(s));
    }
    for (const sig of ordered) {
      const clips = await readManifest(sig);
      if (clips.length) {
        return decorateManifestClips(sig, clips);
      }
    }
    return [];
  }

  // Best-effort client-side duration probe so we reject long clips before
  // uploading megabytes. Returns seconds, or 0 if it can't be determined.
  function probeDuration(file) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (_err) {
          /* ignore */
        }
        resolve(value);
      };
      const objectUrl = URL.createObjectURL(file);
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.onloadedmetadata = () => {
        const seconds = Number.isFinite(video.duration) ? video.duration : 0;
        finish(seconds);
      };
      video.onerror = () => finish(0);
      // Safety timeout so a non-decodable file never hangs the upload.
      setTimeout(() => finish(0), 5000);
      video.src = objectUrl;
    });
  }

  async function prepareSilentVideoUpload(file, opts = {}) {
    if (!canManage()) {
      throw new Error("Only admin or coach can upload clips.");
    }
    if (!file || !(file instanceof Blob)) {
      throw new Error("No clip file selected.");
    }
    const type = (file.type || "").toLowerCase();
    if (!type.startsWith("video/")) {
      throw new Error("Clip must be a video file.");
    }
    if (file.size > MAX_SOURCE_BYTES) {
      throw new Error(
        `Clip source is ${(file.size / (1024 * 1024)).toFixed(1)} MB — choose a source under ${(MAX_SOURCE_BYTES / (1024 * 1024)).toFixed(0)} MB.`,
      );
    }

    const duration = await probeDuration(file);
    const maxDurationSec = Number(opts.maxDurationSec || MAX_DURATION_SEC);
    const durationGraceSec =
      opts.durationGraceSec == null
        ? DURATION_GRACE_SEC
        : Number(opts.durationGraceSec) || 0;
    const shouldTrimUpload = Boolean(opts.trimToMaxDuration) && duration && duration > maxDurationSec;
    if (duration && duration > maxDurationSec + durationGraceSec && !shouldTrimUpload) {
      throw new Error(
        `Clip is ${Math.round(duration)}s — keep clips to about ${maxDurationSec}s.`,
      );
    }

    if (opts.showProcessingToast !== false && typeof window.showToast === "function") {
      window.showToast(
        shouldTrimUpload
          ? `Trimming to ${maxDurationSec}s and removing audio before upload...`
          : "Removing audio before video upload...",
        { type: "info", duration: 1800 },
      );
    }
    const targetDuration = shouldTrimUpload ? maxDurationSec : duration;
    let uploadFile;
    let processingMode = "optimized";
    try {
      uploadFile = await createSilentVideoFile(file, targetDuration);
    } catch (err) {
      // iOS browsers sometimes do not expose MediaRecorder/canvas capture even
      // though they can play the selected H.264 clip.  A short, already-small
      // source is still safe to publish, so retain it rather than losing the
      // coach's upload.  It is always played muted in the app.
      const canUseOriginalFallback = Boolean(opts.allowOriginalFallback)
        && file.size <= MAX_BYTES
        && !shouldTrimUpload
        && (!duration || duration <= maxDurationSec + durationGraceSec);
      if (!canUseOriginalFallback) {
        if (opts.allowOriginalFallback && file.size > MAX_BYTES) {
          throw new Error(
            `This phone could not optimize the ${Math.round(file.size / (1024 * 1024))} MB source. Record in 1080p/30 fps Most Compatible, or choose an original under 25 MB.`,
          );
        }
        throw err;
      }
      uploadFile = file;
      processingMode = "original-fallback";
    }
    if (uploadFile.size > MAX_BYTES) {
      throw new Error(
        `Silent clip is ${(uploadFile.size / (1024 * 1024)).toFixed(1)} MB — the limit is 25 MB.`,
      );
    }
    const uploadDuration = await probeDuration(uploadFile);
    if (uploadDuration && uploadDuration > maxDurationSec + durationGraceSec) {
      throw new Error(
        `Silent clip is ${Math.round(uploadDuration)}s — keep clips to about ${maxDurationSec}s.`,
      );
    }
    return {
      uploadFile,
      duration,
      uploadDuration,
      shouldTrimUpload,
      maxDurationSec,
      uploadType: (uploadFile.type || type).toLowerCase(),
      processingMode,
      audioRemoved: processingMode === "optimized",
    };
  }

  function uploadPreparedForSig(sig, prepared, label, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
      _uploadPreparedForSig(sig, prepared, label, {
        ...opts, assertWriterReady: () => { assertReady(); opts.assertWriterReady?.(); },
      }));
  }

  async function _uploadPreparedForSig(sig, prepared, label, opts) {
    if (!canManage()) {
      throw new Error("Only admin or coach can upload clips.");
    }
    if (!sig) {
      throw new Error("Missing stable clip signature.");
    }
    const uploadFile = prepared?.uploadFile || prepared;
    if (!uploadFile || !(uploadFile instanceof Blob)) {
      throw new Error("No processed clip file is ready.");
    }
    if (uploadFile.size > MAX_BYTES) {
      throw new Error(
        `Processed clip is ${(uploadFile.size / (1024 * 1024)).toFixed(1)} MB — the limit is 25 MB.`,
      );
    }
    if (!opts.skipExistingCheck && !opts.replaceExisting && !isReplaceOnlySig(sig)) {
      const existing = await listForSig(sig, { force: true });
      opts.assertWriterReady();
      if (existing.length >= MAX_CLIPS) {
        throw new Error(`This play already has the maximum of ${MAX_CLIPS} clips.`);
      }
    }
    const uploadDuration = Number(prepared?.uploadDuration || prepared?.duration || 0);
    const uploadType = String(prepared?.uploadType || uploadFile.type || "video/mp4").toLowerCase();
    const idempotencyKey = _resolveClipIdempotencyKey(prepared || uploadFile, opts.idempotencyKey);
    const headers = { "Content-Type": uploadType };
    if (label) headers["X-Clip-Label"] = encodeURIComponent(String(label));
    if (uploadDuration) headers["X-Clip-Duration"] = String(Math.round(uploadDuration));
    headers["X-BC-Idempotency-Key"] = idempotencyKey;
    const guard = await window.mediaUploadOutbox.beginWorkspaceMediaWrite({ target: sig, originEvidence: opts.originEvidence });
    opts.assertWriterReady();
    headers["X-BC-Expected-Team"] = guard.teamId;
    Object.assign(headers, guard.headers);

    if (opts.originEvidence && !window.mediaUploadOutbox?.sameOriginEvidence?.(
      opts.originEvidence, window.mediaUploadOutbox?.captureOriginEvidence?.(),
    )) {
      const error = new Error("The team or season changed before the video upload. Keep this device and review the file before retrying.");
      error.status = 409;
      error.code = "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD";
      throw error;
    }
    opts.assertWriterReady?.();
    opts.beforeSend?.();
    let response;
    try {
      response = await fetch(manifestUrl(sig), {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: uploadFile,
      });
    } catch (error) {
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      throw error;
    }
    await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    opts.assertWriterReady?.();
    const data = await response.json().catch(() => null);
    await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    opts.assertWriterReady?.();
    if (!response.ok || !data || !data.ok) {
      const error = new Error((data && data.error) || `Upload failed (${response.status}).`);
      error.status = response.status;
      error.code = data?.code || "";
      throw error;
    }
    if (opts.originEvidence && !window.mediaUploadOutbox.sameOriginEvidence(
      opts.originEvidence, window.mediaUploadOutbox.captureOriginEvidence(),
    )) {
      const error = new Error("The team or season changed during the video upload. Keep this device and review the result before retrying.");
      error.status = 409;
      error.code = "BC_MEDIA_ORIGIN_CHANGED_AFTER_UPLOAD";
      throw error;
    }
    if (_indexSet) _indexSet.add(sig);
    invalidateManifestCache(sig);
    if (!data.duplicate && typeof window.recordPlayerPublishStatus === "function") {
      window.recordPlayerPublishStatus(opts.publishType || "clips", {
        updatedAt: data.clip?.uploadedAt || new Date().toISOString(),
        label: data.clip?.label
          ? `Clip uploaded: ${data.clip.label}`
          : "Video clip uploaded to player devices",
      });
    }
    _emitClipChange(sig);
    return data;
  }

  function _readClipUploadQueue() {
    const value = storageManager.get(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, []);
    return Array.isArray(value) ? value : [];
  }

  function _writeClipUploadQueue(entries) {
    let excess = Math.max(0, entries.length - CLIP_UPLOAD_QUEUE_LIMIT);
    const retained = entries.filter((entry) => {
      if (excess > 0 && entry.outboxId) {
        excess -= 1;
        return false;
      }
      return true;
    });
    storageManager.set(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, retained);
  }

  function _clipQueueRequest(id) {
    return new Request(`/__local/clip-upload/${encodeURIComponent(id)}`);
  }

  async function _queuePreparedClip(sig, prepared, label, error, opts = {}) {
    const uploadFile = prepared?.uploadFile || prepared;
    const id = crypto.randomUUID();
    const idempotencyKey = _resolveClipIdempotencyKey(prepared || uploadFile, opts.idempotencyKey);
    let outboxId = "";
    let outboxGeneration = "";
    if (window.mediaUploadOutbox?.enqueue) {
      const job = await window.mediaUploadOutbox.enqueue({
        kind: "clip",
        target: sig,
        blob: uploadFile,
        contentType: uploadFile.type || prepared?.uploadType || "video/mp4",
        label,
        duration: Number(prepared?.uploadDuration || 0),
        originEvidence: opts.originEvidence || null,
        blocked: opts.blocked === true,
        lastError: error,
        metadata: {
          ...(opts.outboxMetadata && typeof opts.outboxMetadata === "object"
            ? opts.outboxMetadata
            : {}),
          idempotencyKey,
        },
      });
      opts.assertWriterReady?.();
      outboxId = job.id;
      outboxGeneration = String(job.generation || "");
    } else {
      // Compatibility only for an older cached app shell. New uploads always
      // keep their blob and intent together in the IndexedDB media outbox.
      const cache = await caches.open(CLIP_UPLOAD_QUEUE_CACHE);
      opts.assertWriterReady?.();
      await cache.put(_clipQueueRequest(id), new Response(uploadFile, {
        headers: { "Content-Type": uploadFile.type || prepared?.uploadType || "video/mp4" },
      }));
      opts.assertWriterReady?.();
    }
    const entries = _readClipUploadQueue();
    entries.push({ id, outboxId, outboxGeneration, originEvidence: opts.originEvidence || null, idempotencyKey, sig, label: String(label || ""), uploadDuration: Number(prepared?.uploadDuration || 0), uploadType: uploadFile.type || "video/mp4", queuedAt: new Date().toISOString(), lastError: String(error || "Network unavailable"), blocked: opts.blocked === true });
    _writeClipUploadQueue(entries);
    if (typeof window.queueWorkspaceSyncJob === "function") {
      window.queueWorkspaceSyncJob("media", "clip-auto-upload", {
        queuedLabel: "Video saving when online", runningLabel: "Saving video…", doneLabel: "Video saved for players", errorLabel: "Video upload needs attention", retry: () => flushQueuedClipUploads(),
      });
    }
  }

  // A coach's explicit decision to drop a held video upload: removes the
  // durable outbox job and its mirrored retry record together.
  function discardQueuedClipUpload(outboxId, generation = "") {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      const id = String(outboxId || "");
      if (!id || !window.mediaUploadOutbox?.remove) return false;
      const removed = await window.mediaUploadOutbox.remove(id, {
        generation: String(generation || ""), states: ["queued", "blocked"], assertWriterReady: assertReady,
      });
      assertReady();
      if (!removed) return false;
      _writeClipUploadQueue(_readClipUploadQueue().filter((entry) => entry.outboxId !== id));
      await window.mediaUploadOutbox.refreshHealth();
      assertReady();
      return true;
    });
  }

  function _flagLegacyClipUploadForReview(entry, message) {
    _writeClipUploadQueue(_readClipUploadQueue().map((current) =>
      current.id === entry.id && !current.outboxId
        ? { ...current, blocked: true, lastError: message } : current
    ));
    if (typeof window.queueWorkspaceSyncJob === "function" && typeof window.failWorkspaceSyncJob === "function") {
      const key = window.queueWorkspaceSyncJob("media", "clip-auto-upload", {
        errorLabel: "Video needs review — keep this device",
      });
      window.failWorkspaceSyncJob(key, new Error(message), {
        label: "Video needs review — keep this device", retry: null,
      });
    }
  }

  let _clipRetryDeferredForTab = false;

  // One pass at a time. Startup, sign-in, and publish triggers can fire
  // together; overlapping passes sent the same file twice and the losing copy
  // was reported as a conflict. A call during a pass runs one more pass after.
  let _flushQueuedClipUploadsInFlight = null;
  let _flushQueuedClipUploadsAgain = false;
  function flushQueuedClipUploads() {
    if (_flushQueuedClipUploadsInFlight) {
      _flushQueuedClipUploadsAgain = true;
      return _flushQueuedClipUploadsInFlight;
    }
    const run = window.workspaceTabCoordinator.trackWorkspaceWriter(_flushQueuedClipUploads).catch((error) => {
      if (error?.code === "BC_TAB_LOCK_BUSY") _clipRetryDeferredForTab = true;
      throw error;
    });
    _flushQueuedClipUploadsInFlight = run;
    const settle = () => {
      if (_flushQueuedClipUploadsInFlight !== run) return;
      _flushQueuedClipUploadsInFlight = null;
      if (_flushQueuedClipUploadsAgain) {
        _flushQueuedClipUploadsAgain = false;
        flushQueuedClipUploads().catch((error) => console.warn("Queued upload pass could not finish:", error));
      }
    };
    run.then(settle, settle);
    return run;
  }

  document.addEventListener("workspace-tab-write-ready", () => {
    if (!_clipRetryDeferredForTab) return;
    _clipRetryDeferredForTab = false;
    flushQueuedClipUploads().catch((error) => console.warn("Queued video retry could not resume:", error));
  });

  async function _flushQueuedClipUploads(assertReady) {
    const entries = _readClipUploadQueue();
    if (!navigator.onLine) return { pushed: 0, pending: entries.length };
    let pushed = 0;
    if (window.mediaUploadOutbox?.pending) {
      const durableJobs = await window.mediaUploadOutbox.pending("clip");
      assertReady();
      for (const job of durableJobs) {
        assertReady();
        if (job.state === "blocked" || (job.nextAttemptAt && Date.parse(job.nextAttemptAt) > Date.now())) continue;
        try {
          const originCheck = await window.mediaUploadOutbox.checkLocalRetryOrigin(job.originEvidence);
          assertReady();
          if (!originCheck.ok) {
            await window.mediaUploadOutbox.markRetry(job.id, originCheck.error, {
              terminal: !originCheck.retryable, generation: String(job.generation || ""),
            });
            assertReady();
            if (originCheck.retryable) break;
            continue;
          }
          if (!(await window.mediaUploadOutbox.isBlobReadable(job.blob))) {
            assertReady();
            await window.mediaUploadOutbox.markRetry(job.id, window.mediaUploadOutbox.UNREADABLE_BLOB_MESSAGE, {
              terminal: true, generation: String(job.generation || ""),
            });
            assertReady();
            continue;
          }
          const receipt = await uploadPreparedForSig(job.target, {
            uploadFile: job.blob,
            uploadDuration: Number(job.duration || 0),
            uploadType: job.contentType,
          }, job.label, {
            skipExistingCheck: true,
            // New durable jobs retain the original preflight key. A job made
            // by an earlier app shell safely falls back to its durable ID.
            idempotencyKey: _normalizeClipIdempotencyKey(job.metadata?.idempotencyKey) || job.id,
            originEvidence: job.originEvidence,
            assertWriterReady: assertReady,
          });
          assertReady();
          const afterUpload = await window.mediaUploadOutbox.checkLocalRetryOrigin(job.originEvidence);
          assertReady();
          if (!afterUpload.ok) {
            await window.mediaUploadOutbox.markRetry(job.id, afterUpload.error, {
              terminal: true, generation: String(job.generation || ""),
            });
            assertReady();
            continue;
          }
          const completed = await window.mediaUploadOutbox.markComplete(job.id, {
            clip: receipt?.clip || null, uploadedAt: new Date().toISOString(),
          }, { generation: String(job.generation || "") });
          assertReady();
          if (!completed) continue;
          _writeClipUploadQueue(_readClipUploadQueue().filter((item) =>
            item.outboxId !== job.id || String(item.outboxGeneration || "") !== String(job.generation || "")
          ));
          try {
            window.dispatchEvent(new CustomEvent("play-clip-uploaded", {
              detail: { sig: job.target, clip: receipt?.clip || null, metadata: job.metadata || {}, queued: true },
            }));
          } catch (_err) { /* non-critical UI update */ }
          pushed += 1;
        } catch (err) {
          assertReady();
          const status = Number(err?.status || 0);
          const blocked = status >= 400 && status < 500 && ![408, 425, 429].includes(status)
            && err?.code !== "BC_MEDIA_WORKSPACE_ADVANCED";
          const retried = await window.mediaUploadOutbox.markRetry(job.id, err, {
            terminal: blocked, generation: String(job.generation || ""),
          });
          assertReady();
          if (blocked && retried) {
            if (typeof window.failWorkspaceSyncJob === "function") {
              window.failWorkspaceSyncJob("media:clip-auto-upload", err, { label: "Video upload needs review" });
            }
            continue;
          }
          // Only a lost connection or a rate limit affects every queued file.
          // Any other failure backs off this file alone, never the rest.
          if (!status || status === 429) break;
        }
      }
    }
    const legacyEntries = _readClipUploadQueue().filter((entry) => !entry.outboxId);
    if (!legacyEntries.length) {
      const pending = window.mediaUploadOutbox?.pending
        ? (await window.mediaUploadOutbox.pending("clip")).length
        : 0;
      assertReady();
      if (!pending && typeof window.completeWorkspaceSyncJob === "function") {
        window.completeWorkspaceSyncJob("media:clip-auto-upload", { label: "Video saved for players" });
      }
      if (window.mediaUploadOutbox) await window.mediaUploadOutbox.refreshHealth();
      assertReady();
      return { pushed, pending };
    }
    const cache = await caches.open(CLIP_UPLOAD_QUEUE_CACHE);
    assertReady();
    for (const entry of legacyEntries) {
      assertReady();
      if (entry.blocked) {
        _flagLegacyClipUploadForReview(entry, entry.lastError || "Video upload needs review.");
        continue;
      }
      const originCheck = await window.mediaUploadOutbox.checkLocalRetryOrigin(entry.originEvidence);
      assertReady();
      if (!originCheck.ok) {
        if (originCheck.retryable) break;
        _flagLegacyClipUploadForReview(entry, originCheck.error);
        continue;
      }
      const response = await cache.match(_clipQueueRequest(entry.id));
      assertReady();
      if (!response) continue;
      try {
        const blob = await response.blob();
        assertReady();
        await uploadPreparedForSig(entry.sig, { uploadFile: blob, uploadDuration: entry.uploadDuration, uploadType: entry.uploadType }, entry.label, {
          skipExistingCheck: true,
          idempotencyKey: _normalizeClipIdempotencyKey(entry.idempotencyKey) || entry.id,
          originEvidence: entry.originEvidence,
          assertWriterReady: assertReady,
        });
        assertReady();
        const afterUpload = await window.mediaUploadOutbox.checkLocalRetryOrigin(entry.originEvidence);
        assertReady();
        if (!afterUpload.ok) {
          _flagLegacyClipUploadForReview(entry, afterUpload.error);
          continue;
        }
        await cache.delete(_clipQueueRequest(entry.id));
        assertReady();
        _writeClipUploadQueue(_readClipUploadQueue().filter((item) => item.id !== entry.id));
        pushed += 1;
      } catch (err) {
        assertReady();
        const status = Number(err?.status || 0);
        if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)
          && err?.code !== "BC_MEDIA_WORKSPACE_ADVANCED") {
          _flagLegacyClipUploadForReview(entry, String(err.message || "Video upload needs review"));
          continue;
        }
        break;
      }
    }
    const pending = (window.mediaUploadOutbox?.pending
      ? (await window.mediaUploadOutbox.pending("clip")).length : 0)
      + _readClipUploadQueue().filter((entry) => !entry.outboxId).length;
    assertReady();
    if (!pending && !_readClipUploadQueue().length && typeof window.completeWorkspaceSyncJob === "function") {
      window.completeWorkspaceSyncJob("media:clip-auto-upload", { label: "Video saved for players" });
    }
    if (window.mediaUploadOutbox) await window.mediaUploadOutbox.refreshHealth();
    assertReady();
    return { pushed, pending };
  }

  function _isRetryableUploadError(err) {
    const message = String(err?.message || err || "").toLowerCase();
    const status = Number(err?.status || 0);
    return navigator.onLine === false
      || err?.code === "BC_MEDIA_WORKSPACE_ADVANCED"
      || status >= 500
      || [408, 425, 429].includes(status)
      || /network|fetch|failed to fetch|upload failed|timeout|temporar|\b5\d\d\b/.test(message);
  }

  function uploadPreparedWithRetryForSig(sig, prepared, label, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
      _uploadPreparedWithRetryForSig(sig, prepared, label, {
        ...opts, assertWriterReady: () => { assertReady(); opts.assertWriterReady?.(); },
      }));
  }

  async function _uploadPreparedWithRetryForSig(sig, prepared, label, opts) {
    // Create this before the first POST, then preserve it in the durable
    // record if the network drops after the server commits the manifest.
    const idempotencyKey = _resolveClipIdempotencyKey(prepared, opts.idempotencyKey);
    const originEvidence = Object.prototype.hasOwnProperty.call(opts, "originEvidence")
      ? opts.originEvidence
      : window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
    try {
      return await uploadPreparedForSig(sig, prepared, label, {
        ...opts,
        skipExistingCheck: true,
        idempotencyKey,
        originEvidence,
      });
    } catch (err) {
      opts.assertWriterReady();
      const needsReview = err?.code === "BC_MEDIA_ORIGIN_CHANGED_BEFORE_UPLOAD"
        || err?.code === "BC_MEDIA_ORIGIN_CHANGED_AFTER_UPLOAD"
        || err?.code === "BC_MEDIA_TEAM_CONTEXT_CHANGED"
        || err?.code === "BC_MEDIA_WRITE_UNCERTAIN"
        || err?.code === "BC_MEDIA_SEASON_CONFLICT"
        || err?.code === "BC_MEDIA_SEASON_REQUIRED"
        || err?.code === "BC_WORKSPACE_REVISION_REVIEW"
        || err?.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT"
        || err?.code === "BC_CLIP_LEGACY_WRITE_FROZEN";
      if (!needsReview && !_isRetryableUploadError(err)) throw err;
      await _queuePreparedClip(sig, prepared, label, err?.message || err, {
        ...opts,
        idempotencyKey,
        originEvidence,
        blocked: needsReview,
      });
      opts.assertWriterReady();
      return needsReview
        ? { ok: false, queued: true, error: err.message }
        : err?.code === "BC_MEDIA_JOURNAL_UNAVAILABLE"
          ? { ok: false, queued: true, retryable: true, error: err.message }
          : { ok: true, queued: true };
    }
  }

  function uploadForSig(sig, file, label, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
      _uploadForSig(sig, file, label, {
        ...opts, assertWriterReady: () => { assertReady(); opts.assertWriterReady?.(); },
      }));
  }

  async function _uploadForSig(sig, file, label, opts) {
    if (!sig) {
      throw new Error("Missing stable clip signature.");
    }
    const originEvidence = Object.prototype.hasOwnProperty.call(opts, "originEvidence")
      ? opts.originEvidence
      : window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
    if (!opts.replaceExisting && !isReplaceOnlySig(sig)) {
      const existing = await listForSig(sig, { force: true });
      opts.assertWriterReady();
      if (existing.length >= MAX_CLIPS) {
        throw new Error(`This play already has the maximum of ${MAX_CLIPS} clips.`);
      }
    }
    const prepared = await prepareSilentVideoUpload(file, opts);
    opts.assertWriterReady();
    return uploadPreparedWithRetryForSig(sig, prepared, label, { ...opts, originEvidence });
  }

  async function upload(play, file, label, opts = {}) {
    return uploadForSig(sigForPlay(play), file, label, opts);
  }

  // KV manifests do not support the conditional replacement needed to keep
  // concurrent changes and failed optimizations from hiding existing clips.
  async function recompressClipForSig() {
    throw new Error(
      "Clip optimization is paused to protect existing videos. Viewing and ordinary uploads are not affected by this pause.",
    );
  }

  async function recompressAllClips() {
    return recompressClipForSig();
  }

  function removeForSig(sig, id, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) =>
      _removeForSig(sig, id, opts, assertReady));
  }

  async function _removeForSig(sig, id, opts, assertReady) {
    if (!canManage()) {
      throw new Error("Only admin or coach can delete clips.");
    }
    if (!sig || !id) {
      throw new Error("Missing clip reference.");
    }
    const guard = await window.mediaUploadOutbox.beginWorkspaceMediaWrite({ target: sig });
    assertReady();
    let response;
    try {
      response = await fetch(
        manifestUrl(sig, `&id=${encodeURIComponent(id)}`),
        { method: "DELETE", credentials: "same-origin", headers: {
          Accept: "application/json", "X-BC-Expected-Team": guard.teamId, ...guard.headers,
        } },
      );
    } catch (error) {
      await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
      assertReady();
      throw error;
    }
    await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    assertReady();
    const data = await response.json().catch(() => null);
    await window.mediaUploadOutbox.checkWorkspaceMediaWriteAfterRequest(guard);
    assertReady();
    if (!response.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "Delete failed.");
    }
    if (_indexSet && Array.isArray(data.clips) && !data.clips.length) {
      _indexSet.delete(sig);
    }
    if (Array.isArray(data.clips)) {
      _manifestCache.set(sig, {
        clips: data.clips,
        fetchedAt: Date.now(),
        promise: null,
      });
    } else {
      invalidateManifestCache(sig);
    }
    if (typeof window.recordPlayerPublishStatus === "function") {
      window.recordPlayerPublishStatus(opts.publishType || "clips", {
        label: "Video clip removed from player devices",
      });
    }
    _emitClipChange(sig);
    return data;
  }

  async function remove(play, id) {
    return removeForSig(resolveStoredSig(play), id);
  }

  // ---------------------------------------------------------------------------
  // Clip viewer modal — a single, intuitive player surface reused everywhere
  // (playbook table/cards, practice script, presentation). Clips behave like
  // quick silent loops so native controls never block the actual rep.
  // ---------------------------------------------------------------------------
  let _viewer = null;

  function configureLoopPreviewVideo(video) {
    if (!video) return;
    video.controls = false;
    video.autoplay = true;
    video.loop = true;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.disablePictureInPicture = true;
    video.removeAttribute("controls");
    video.setAttribute("autoplay", "");
    video.setAttribute("loop", "");
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("preload", "auto");
    video.setAttribute("disablepictureinpicture", "");
    video.setAttribute("controlslist", "nodownload noplaybackrate noremoteplayback");
    const attemptPlay = () => {
      const playPromise = typeof video.play === "function" ? video.play() : null;
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => { });
      }
    };
    if (!video.dataset.clipPreviewBound) {
      video.dataset.clipPreviewBound = "true";
      video.addEventListener("loadeddata", attemptPlay);
      video.addEventListener("canplay", attemptPlay);
    }
  }

  function buildClipViewer() {
    const overlay = document.createElement("div");
    overlay.className = "pc-viewer-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Video clip viewer");
    overlay.hidden = true;

    const panel = document.createElement("div");
    panel.className = "pc-viewer";

    const head = document.createElement("div");
    head.className = "pc-viewer-head";
    const title = document.createElement("div");
    title.className = "pc-viewer-title";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pc-viewer-close";
    closeBtn.setAttribute("aria-label", "Close video viewer");
    closeBtn.title = "Close";
    closeBtn.textContent = "\u2715";
    head.appendChild(title);
    head.appendChild(closeBtn);

    const video = document.createElement("video");
    video.className = "pc-viewer-video";
    configureLoopPreviewVideo(video);
    const message = document.createElement("div");
    message.className = "pc-viewer-message";
    message.hidden = true;
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "btn btn-sm btn-secondary";
    retryButton.textContent = "Try Again";
    message.append(status, retryButton);

    const controls = document.createElement("div");
    controls.className = "pc-viewer-controls";
    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "pc-viewer-nav";
    prevBtn.setAttribute("aria-label", "Previous clip");
    prevBtn.title = "Previous clip";
    prevBtn.textContent = "\u2039";
    const select = document.createElement("select");
    select.className = "pc-viewer-select";
    select.setAttribute("aria-label", "Choose clip");
    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "pc-viewer-nav";
    nextBtn.setAttribute("aria-label", "Next clip");
    nextBtn.title = "Next clip";
    nextBtn.textContent = "\u203a";
    controls.appendChild(prevBtn);
    controls.appendChild(select);
    controls.appendChild(nextBtn);

    const caption = document.createElement("div");
    caption.className = "pc-viewer-caption";

    panel.appendChild(head);
    panel.appendChild(video);
    panel.appendChild(message);
    panel.appendChild(controls);
    panel.appendChild(caption);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    const state = { clips: [], index: 0, request: 0 };

    const clearVideo = () => {
      video.hidden = true;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };

    const showMessage = (text, retry) => {
      if (document.activeElement === retryButton) focusLayerElement(closeBtn);
      clearVideo();
      status.textContent = text;
      retryButton.hidden = !retry;
      retryButton.onclick = retry || null;
      message.hidden = false;
    };

    const show = (i) => {
      if (!state.clips.length) return;
      state.index = Math.max(0, Math.min(i, state.clips.length - 1));
      const clip = state.clips[state.index];
      if (document.activeElement === retryButton) focusLayerElement(closeBtn);
      message.hidden = true;
      video.hidden = false;
      video.pause();
      video.src = clip.url || fileUrl(state.play, clip.id);
      video.load();
      const meta = [];
      if (clip.duration) meta.push(`${clip.duration}s`);
      if (clip.size) meta.push(`${(clip.size / (1024 * 1024)).toFixed(1)} MB`);
      caption.textContent = [clip.label || `Clip ${state.index + 1}`, meta.join(" \u2022 ")]
        .filter(Boolean)
        .join("  \u2014  ");
      select.value = String(state.index);
      prevBtn.disabled = state.index <= 0;
      nextBtn.disabled = state.index >= state.clips.length - 1;
      configureLoopPreviewVideo(video);
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch(() => { });
      }
    };

    const close = () => {
      state.request++;
      clearVideo();
      overlay.classList.remove("visible");
      overlay.hidden = true;
      closeLayer(overlay);
    };

    const onKey = (e) => {
      if (e.target.closest?.("select, video") || controls.hidden) return;
      if (e.key === "ArrowRight" && !nextBtn.disabled) {
        e.preventDefault();
        show(state.index + 1);
      } else if (e.key === "ArrowLeft" && !prevBtn.disabled) {
        e.preventDefault();
        show(state.index - 1);
      }
    };

    video.addEventListener("error", () => {
      if (!overlay.hidden && !video.hidden && video.getAttribute("src")) {
        showMessage("This clip could not be played. Check the connection and try again.", () => show(state.index));
      }
    });
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    prevBtn.addEventListener("click", () => show(state.index - 1));
    nextBtn.addEventListener("click", () => show(state.index + 1));
    select.addEventListener("change", () => show(Number(select.value) || 0));
    overlay.addEventListener("keydown", onKey);

    return {
      overlay,
      title,
      select,
      controls,
      caption,
      state,
      show,
      showMessage,
      open(returnFocus) {
        const host = document.fullscreenElement || document.body;
        if (overlay.parentElement !== host) host.appendChild(overlay);
        overlay.hidden = false;
        overlay.classList.add("visible");
        openLayer(overlay, {
          id: "play-clip-viewer",
          exclusive: false,
          initialFocus: closeBtn,
          returnFocus,
          scrollElement: panel,
          onEscape: close,
        });
      },
    };
  }

  async function openPlayClipViewer(play, label, returnFocus = document.activeElement) {
    if (!play) return;
    if (!_viewer) _viewer = buildClipViewer();
    const v = _viewer;
    const request = ++v.state.request;
    v.state.play = play;
    v.state.clips = [];
    v.title.textContent =
      label ||
      [play.formation, play.protection, play.play].filter(Boolean).join(" ") ||
      "Video clips";
    v.controls.hidden = true;
    v.caption.textContent = "";
    v.open(returnFocus);
    v.showMessage("Checking video clips…");
    let clips;
    try {
      clips = await list(play);
    } catch (_err) {
      if (request !== v.state.request) return;
      v.showMessage("Video clips could not be loaded. Check the connection and try again.", () =>
        openPlayClipViewer(play, label, returnFocus),
      );
      return;
    }
    if (request !== v.state.request) return;
    if (!clips.length) {
      v.showMessage("No video clips for this play yet.");
      return;
    }
    v.state.clips = clips;
    v.controls.hidden = clips.length <= 1;
    v.select.innerHTML = "";
    clips.forEach((clip, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = clip.label || `Clip ${i + 1}`;
      v.select.appendChild(opt);
    });
    v.show(0);
  }

  function _resolvePlayFromList(source, idx) {
    const n = Number(idx);
    if (!Array.isArray(source) || !Number.isInteger(n)) return null;
    return source[n] || null;
  }

  function openPlaybookClipViewer(idx, trigger) {
    const source =
      typeof filteredPlays !== "undefined" && Array.isArray(filteredPlays)
        ? filteredPlays
        : typeof plays !== "undefined"
          ? plays
          : [];
    const play = _resolvePlayFromList(source, idx);
    if (play) return openPlayClipViewer(play, "", trigger);
  }

  function openScriptClipViewer(idx, trigger) {
    const source = typeof script !== "undefined" && Array.isArray(script) ? script : [];
    const play = _resolvePlayFromList(source, idx);
    if (play) return openPlayClipViewer(play, "", trigger);
  }

  window.openPlayClipViewer = openPlayClipViewer;
  window.openPlaybookClipViewer = openPlaybookClipViewer;
  window.openScriptClipViewer = openScriptClipViewer;

  window.playClips = {
    MAX_CLIPS,
    MAX_BYTES,
    MAX_SOURCE_BYTES,
    MAX_DURATION_SEC,
    sigForPlay,
    canManage,
    fileUrl,
    fileUrlForSig,
    getManifestCache,
    resetReleaseCache,
    listForSig,
    listForSigs,
    list,
    prepareSilentVideoUpload,
    uploadForSig,
    uploadPreparedForSig,
    uploadPreparedWithRetryForSig,
    upload,
    flushQueuedClipUploads,
    discardQueuedClipUpload,
    removeForSig,
    remove,
    recompressClipForSig,
    recompressAllClips,
    migrateLegacyPlayClipManifests,
    loadIndex,
    has,
    hasForPlay,
    hasCanonicalForPlay,
    isIndexLoaded,
    configureLoopPreviewVideo,
    openViewer: openPlayClipViewer,
  };

  // Warm the clip index once the page is interactive so the playbook can show
  // its 🎬 indicators on first render. Re-render media-aware surfaces once it lands.
  async function _initClipIndex() {
    flushQueuedClipUploads().catch(() => { /* queue remains durable */ });
    if (typeof window.whenAuthReady === "function") {
      await window.whenAuthReady().catch(() => null);
    }
    try {
      await migrateLegacyPlayClipManifests();
    } catch (error) {
      if (error?.code !== "BC_TAB_LOCK_BUSY") throw error;
      // The write-ready event reschedules migration; index reads can proceed.
    }
    return loadIndex().then(() => {
      if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
      else if (typeof renderPlaybook === "function") renderPlaybook();
      if (typeof requestRenderScript === "function") requestRenderScript();
      else if (typeof renderScript === "function") renderScript();
      if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
      if (typeof refreshPlayReadinessSurfaces === "function") {
        refreshPlayReadinessSurfaces("clips");
      }
    });
  }
  function _scheduleClipIndexWarmup() {
    if (window.appStartup && typeof window.appStartup.queueTask === "function") {
      window.appStartup.queueTask("clip-index-warmup", _initClipIndex, {
        delay: 700,
        priority: 70,
      });
      return;
    }
    _initClipIndex().catch((error) => console.warn("Clip index warmup failed:", error));
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", _scheduleClipIndexWarmup, { once: true });
  } else {
    _scheduleClipIndexWarmup();
  }
  window.addEventListener("online", () => {
    flushQueuedClipUploads().catch(() => { /* queue remains durable */ });
  });
})();
