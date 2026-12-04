/* media-upload-outbox.js — durable binary media upload intents.
   A queued upload owns both its intent metadata and original Blob in one
   IndexedDB record. Cache Storage/localStorage queues from earlier builds are
   read only as compatibility fallbacks by their owners; new work enters here.
*/
(function () {
  const DB_NAME = window.workspaceScope?.databaseName("bcoffense-media-upload-outbox") || "bcoffense-media-upload-outbox";
  const DB_VERSION = 1;
  const STORE = "jobs";
  const RETAIN_COMPLETED_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_RETRY_DELAY_MS = 5 * 60 * 1000;
  const STUCK_UPLOAD_MS = 15 * 60 * 1000;
  const MAX_AUTOMATIC_ATTEMPTS = 8;
  const MEDIA_RETRY_AFTER_PUBLISH_MS = 1500;
  let dbPromise = null;
  let pendingCount = 0;
  const deferredReceipts = new Map();

  const UNREADABLE_BLOB_MESSAGE = "The saved copy of this file on this device can no longer be read (the browser discarded it). It cannot be uploaded; remove it and attach the file again.";

  // Safari can keep an IndexedDB record while its backing file is gone. The
  // record still reports a size, but any read fails (WebKitBlobResource error).
  async function isBlobReadable(blob) {
    if (!(blob instanceof Blob) || !blob.size) return false;
    try {
      const head = await blob.slice(0, 1).arrayBuffer();
      return head.byteLength > 0;
    } catch (_error) {
      return false;
    }
  }

  function _now() { return new Date().toISOString(); }
  function _db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not available for media uploads."));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        const store = db.objectStoreNames.contains(STORE)
          ? request.transaction.objectStore(STORE)
          : db.createObjectStore(STORE, { keyPath: "id" });
        if (!store.indexNames.contains("dedupeKey")) store.createIndex("dedupeKey", "dedupeKey", { unique: true });
        if (!store.indexNames.contains("state")) store.createIndex("state", "state", { unique: false });
        if (!store.indexNames.contains("kind")) store.createIndex("kind", "kind", { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Media outbox could not be opened."));
    });
    return dbPromise;
  }

  function _request(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Media outbox request failed."));
    });
  }

  async function _withStore(mode, callback, assertReady) {
    const db = await _db();
    assertReady?.();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      let value;
      try { value = callback(transaction.objectStore(STORE)); }
      catch (err) { reject(err); return; }
      Promise.resolve(value).catch(reject);
      transaction.oncomplete = async () => {
        try { resolve(await value); } catch (err) { reject(err); }
      };
      transaction.onerror = (event) => reject(event.target?.error || transaction.error || new Error("Media outbox transaction failed."));
      transaction.onabort = () => reject(transaction.error || new Error("Media outbox transaction aborted."));
    });
  }

  function _cleanText(value, max = 1024) {
    return String(value == null ? "" : value).trim().slice(0, max);
  }

  function _normalizeOriginEvidence(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const teamId = value.teamId;
    const seasonId = value.seasonId;
    if (typeof teamId !== "string" || !teamId || teamId !== teamId.trim()
      || teamId.length > 160 || ["__proto__", "prototype", "constructor"].includes(teamId)
      || /[\u0000-\u001f\u007f]/.test(teamId)
      || !Object.prototype.hasOwnProperty.call(value, "seasonId")) return null;
    if (seasonId !== null && (typeof seasonId !== "string" || !seasonId
      || seasonId !== seasonId.trim() || seasonId.length > 512
      || /[\u0000-\u001f\u007f]/.test(seasonId))) return null;
    return { teamId, seasonId };
  }

  function captureDiagramContextEvidence() {
    const user = window.getCurrentAuthUser?.();
    if (!user?.teamId || typeof storageManager === "undefined"
      || typeof STORAGE_KEYS === "undefined" || !STORAGE_KEYS.CLOUD_SYNC_SETTINGS) return null;
    try {
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, { throwOnError: true });
      const evidence = _normalizeOriginEvidence(settings?.workspaceSeasonOrigin);
      if (!evidence || settings.workspaceTeamId !== user.teamId || evidence.teamId !== user.teamId) return null;
      const revision = typeof settings.lastWorkspaceRevision === "string"
        ? settings.lastWorkspaceRevision.trim().toLowerCase() : "";
      return {
        originEvidence: evidence,
        workspaceRevisionEvidence: /^[a-f0-9]{64}$/.test(revision) ? revision : null,
      };
    } catch (error) {
      console.warn("Media upload workspace origin could not be read:", error);
      return null;
    }
  }

  function captureOriginEvidence() {
    return captureDiagramContextEvidence()?.originEvidence || null;
  }

  function sameOriginEvidence(left, right) {
    const a = _normalizeOriginEvidence(left);
    const b = _normalizeOriginEvidence(right);
    return Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
  }

  async function beginWorkspaceMediaWrite(options = {}) {
    if (typeof window.mediaUploadOutbox.createWorkspaceMediaWriteGuard !== "function") {
      const error = new Error("The team-sync journal cannot be checked. Keep this media on this device and try again.");
      error.code = "BC_MEDIA_JOURNAL_UNAVAILABLE";
      error.status = 503;
      throw error;
    }
    return window.mediaUploadOutbox.createWorkspaceMediaWriteGuard(options);
  }

  async function checkWorkspaceMediaWriteAfterRequest(guard) {
    try {
      await guard.check();
    } catch (cause) {
      console.warn("Media write could not be verified after its request:", cause);
      const error = new Error("The media change may have completed, but this device now needs review. Keep the original file and check the team workspace before retrying.");
      error.code = "BC_MEDIA_WRITE_UNCERTAIN";
      error.status = 409;
      error.cause = cause;
      throw error;
    }
  }

  async function checkLocalRetryOrigin(value) {
    const origin = _normalizeOriginEvidence(value);
    if (!origin) {
      return { ok: false, error: "This upload belongs to a different or unverified team or season. Keep this device and ask an administrator to review it." };
    }
    const user = window.getCurrentAuthUser?.();
    if (!user || !["admin", "coach"].includes(user.role)) {
      return { ok: false, retryable: true, error: "Waiting for the secure team session before retrying this upload." };
    }
    if (!sameOriginEvidence(origin, captureOriginEvidence())) {
      return { ok: false, error: "This upload belongs to a different or unverified team or season. Keep this device and ask an administrator to review it." };
    }
    if (typeof window.mediaUploadOutbox.checkWorkspaceJournal !== "function") {
      return { ok: false, retryable: true, error: "The team-sync journal is unavailable. Keep this upload on this device for review." };
    }
    try {
      const valid = await window.mediaUploadOutbox.checkWorkspaceJournal(origin);
      if (valid === "held") {
        return { ok: false, retryable: true, error: "Waiting for held team edits to be reviewed before this upload continues." };
      }
      if (valid && sameOriginEvidence(origin, captureOriginEvidence())) return { ok: true };
    } catch (error) {
      console.warn("Media retry origin could not be checked:", error);
      return { ok: false, retryable: true, error: "The team-sync journal could not be read. Keep this upload on this device for review." };
    }
    return { ok: false, error: "This upload's team or season could not be verified against local work. Keep this device and ask an administrator to review it." };
  }

  function _publicJob(job, includeBlob) {
    if (!job) return null;
    const copy = { ...job };
    delete copy.payload;
    if (!includeBlob) delete copy.blob;
    else if (job.payload && typeof job.payload.byteLength === "number") {
      copy.blob = new Blob([job.payload], { type: job.contentType || "" });
    }
    return copy;
  }

  function _receiptPayload(job, state = "") {
    if (!job?.id || !job?.kind || !job?.target) return null;
    return {
      id: String(job.id),
      kind: String(job.kind),
      target: String(job.target),
      state: state || (job.state === "completed" ? "completed" : job.state === "blocked" ? "blocked" : "queued"),
      attempts: Math.max(0, Number(job.attempts || 0) || 0),
      bytes: Math.max(0, Number(job.bytes || job.blob?.size || job.receipt?.bytes || 0) || 0),
      queuedAt: job.queuedAt || "",
      completedAt: job.completedAt || "",
      lastError: job.lastError || "",
      receipt: job.receipt && typeof job.receipt === "object" ? job.receipt : {},
    };
  }

  function _receiptSession(user) {
    return user ? JSON.stringify([user.teamId || "", user.d1UserId || "", user.username || "", user.role || ""]) : "";
  }

  function _reportRemoteReceipt(job, state = "", expectedSession = "") {
    if (!job?.id || typeof fetch !== "function"
      || (typeof location !== "undefined" && location.protocol === "file:")) return;
    const reload = Boolean(expectedSession);
    const session = expectedSession || _receiptSession(window.getCurrentAuthUser?.());
    if (!reload && (!_receiptPayload(job, state) || !_normalizeOriginEvidence(job.originEvidence)
      || window.getCurrentAuthUser?.()?.teamId !== job.originEvidence.teamId)) return;
    // Receipt reporting is deliberately best-effort. The local outbox and
    // source-specific upload verification remain authoritative; this is only
    // a server-visible health trail and must never make a good local save fail.
    window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      const current = reload ? await get(job.id) : job;
      assertReady();
      if (!current) return;
      const payload = _receiptPayload(current, reload ? "" : state);
      const origin = _normalizeOriginEvidence(current.originEvidence);
      if (!payload || !origin) return;
      const currentUser = window.getCurrentAuthUser?.();
      if (currentUser?.teamId !== origin.teamId || _receiptSession(currentUser) !== session) {
        if (reload) deferredReceipts.set(String(job.id), session);
        return;
      }
      const response = await fetch("/media/receipts", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json", Accept: "application/json", "X-BC-Expected-Team": origin.teamId },
        body: JSON.stringify(payload),
      });
      assertReady();
      if (!response.ok) console.warn("Media health receipt was not accepted:", response.status);
    }).catch((error) => {
      if (error?.code === "BC_TAB_LOCK_BUSY") {
        deferredReceipts.set(String(job.id), session);
      } else {
        console.warn("Media health receipt could not be reported:", error);
      }
    });
  }

  function _resumeDeferredReceipts() {
    const entries = [...deferredReceipts];
    deferredReceipts.clear();
    entries.forEach(([id, session]) => _reportRemoteReceipt({ id }, "", session));
  }

  function _normalizeInput(input = {}) {
    const kind = _cleanText(input.kind, 40);
    const target = _cleanText(input.target || input.identityKey || input.sig, 1024);
    const blob = input.blob;
    const originEvidence = _normalizeOriginEvidence(input.originEvidence);
    if (!/[a-z][a-z0-9-]*/i.test(kind) || !target) throw new Error("A media type and stable target are required.");
    if (!(blob instanceof Blob) || !blob.size) throw new Error("The original media file is required for offline retry.");
    return {
      kind,
      target,
      blob,
      contentType: _cleanText(input.contentType || blob.type || "application/octet-stream", 200),
      bytes: Math.max(0, Number(blob.size || 0) || 0),
      label: _cleanText(input.label, 240),
      duration: Math.max(0, Number(input.duration || 0) || 0),
      checksum: _cleanText(input.checksum, 128).toLowerCase(),
      localSig: _cleanText(input.localSig, 1024),
      originEvidence,
      workspaceRevisionEvidence: originEvidence && typeof input.workspaceRevisionEvidence === "string"
        && /^[a-f0-9]{64}$/.test(input.workspaceRevisionEvidence)
        ? input.workspaceRevisionEvidence : null,
      metadata: input.metadata && typeof input.metadata === "object" ? input.metadata : {},
    };
  }

  function enqueue(input = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _enqueue(input, assertReady));
  }

  async function _enqueue(input, assertReady) {
    const normalized = _normalizeInput(input);
    // iOS Safari keeps IndexedDB Blobs as separate files it may discard while
    // the record survives. Bytes stored inline as an ArrayBuffer stay with the
    // record, so a queued upload cannot silently lose its file.
    const payload = await normalized.blob.slice(0, normalized.blob.size).arrayBuffer();
    assertReady();
    const blocked = input.blocked === true;
    const newId = crypto.randomUUID();
    const dedupeKey = normalized.kind === "diagram" && normalized.originEvidence && input.preserveSeparate !== true
      ? JSON.stringify(["diagram", normalized.originEvidence.teamId, normalized.originEvidence.seasonId, normalized.target])
      : JSON.stringify([normalized.kind, normalized.target, newId]);
    const { previous: existing, updated: job } = await _withStore("readwrite", (store) => new Promise((resolve, reject) => {
      const request = store.index("dedupeKey").get(dedupeKey);
      request.onerror = () => reject(request.error || new Error("Media outbox lookup failed."));
      request.onsuccess = () => {
        try {
          assertReady();
        } catch (error) {
          reject(error);
          return;
        }
        const existing = request.result;
        const heldConflict = existing?.state === "blocked";
        const jobBlocked = blocked || heldConflict;
        const now = _now();
        const job = {
          ...(!heldConflict && existing ? existing : {}),
          ...normalized,
          blob: null,
          payload,
          id: heldConflict ? newId : existing?.id || newId,
          generation: crypto.randomUUID(),
          dedupeKey: heldConflict ? JSON.stringify([normalized.kind, normalized.target, newId]) : dedupeKey,
          state: jobBlocked ? "blocked" : "queued",
          attempts: jobBlocked ? 1 : 0,
          queuedAt: now,
          updatedAt: now,
          lastError: heldConflict
            ? "Another diagram for this target needs review. Both files were kept on this device."
            : blocked ? _cleanText(input.lastError || "Upload needs review.", 1000) : "",
          nextAttemptAt: "",
          receipt: null,
          completedAt: "",
        };
        const write = store.put(job);
        write.onerror = () => reject(write.error || new Error("Media outbox write failed."));
        write.onsuccess = () => resolve({ previous: heldConflict ? null : existing, updated: job });
      };
    }), assertReady);
    assertReady();
    pendingCount += existing && ["queued", "blocked"].includes(existing.state) ? 0 : 1;
    _reportRemoteReceipt(job, job.state === "blocked" ? "blocked" : "queued");
    return _publicJob(job, false);
  }

  async function get(id, opts = {}) {
    const job = await _withStore("readonly", async (store) => _request(store.get(String(id || ""))));
    return _publicJob(job, opts.includeBlob === true);
  }

  async function list(opts = {}) {
    const jobs = await _withStore("readonly", async (store) => _request(store.getAll()));
    const states = Array.isArray(opts.states) ? new Set(opts.states) : null;
    const kind = _cleanText(opts.kind, 40);
    return (Array.isArray(jobs) ? jobs : [])
      .filter((job) => (!kind || job.kind === kind) && (!states || states.has(job.state)))
      .sort((a, b) => String(a.queuedAt || "").localeCompare(String(b.queuedAt || "")))
      .map((job) => _publicJob(job, opts.includeBlob === true));
  }

  function hasUnsettledJobs() {
    return _withStore("readonly", async (store) => {
      const [all, completed] = await Promise.all([
        _request(store.count()), _request(store.index("state").count("completed")),
      ]);
      return all !== completed;
    });
  }

  async function _updateJob(id, generation, update, assertReady) {
    return _withStore("readwrite", (store) => new Promise((resolve, reject) => {
      const request = store.get(String(id || ""));
      request.onerror = () => reject(request.error || new Error("Media outbox lookup failed."));
      request.onsuccess = () => {
        const previous = request.result;
        if (!previous || (generation !== undefined && String(previous.generation || "") !== generation)) {
          resolve(null);
          return;
        }
        let updated;
        try {
          assertReady?.();
          updated = update(previous);
        } catch (error) {
          reject(error);
          return;
        }
        if (!updated) {
          resolve(null);
          return;
        }
        const write = store.put(updated);
        write.onerror = () => reject(write.error || new Error("Media outbox write failed."));
        write.onsuccess = () => resolve({ previous, updated });
      };
    }), assertReady);
  }

  function markRetry(id, error, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _markRetry(id, error, opts, assertReady));
  }

  async function _markRetry(id, error, opts, assertReady) {
    const result = await _updateJob(id, opts.generation, (job) => {
      if (!["queued", "blocked"].includes(job.state)) return null;
      const attempts = Math.max(0, Number(job.attempts || 0)) + (opts.countAttempt === false ? 0 : 1);
      const delay = Math.min(MAX_RETRY_DELAY_MS, Math.max(0, Number(opts.delayMs || (1000 * (2 ** Math.min(attempts, 8))))));
      return {
        ...job,
        state: opts.terminal ? "blocked" : "queued",
        attempts,
        lastError: _cleanText(error?.message || error || "Upload failed", 1000),
        // The HTTP status explains a server-side failure (for example 502)
        // to a coach and to whoever investigates it.
        lastStatus: Math.max(0, Number(opts.status || error?.status || 0) || 0),
        lastAttemptAt: _now(),
        nextAttemptAt: new Date(Date.now() + delay).toISOString(),
        updatedAt: _now(),
      };
    }, assertReady);
    assertReady();
    if (!result) return null;
    const { updated } = result;
    _reportRemoteReceipt(updated, updated.state === "blocked" ? "blocked" : "retrying");
    return _publicJob(updated, false);
  }

  function markComplete(id, receipt = {}, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _markComplete(id, receipt, opts, assertReady));
  }

  async function _markComplete(id, receipt, opts, assertReady) {
    const result = await _updateJob(id, opts.generation, (job) => {
      if (!["queued", "blocked"].includes(job.state)) return null;
      return {
        ...job,
        state: "completed",
        receipt: receipt && typeof receipt === "object" ? receipt : { value: receipt },
        completedAt: _now(),
        updatedAt: _now(),
        lastError: "",
        nextAttemptAt: "",
        blob: null,
        payload: null,
      };
    }, assertReady);
    assertReady();
    if (!result) return null;
    const { previous: job, updated: completed } = result;
    _reportRemoteReceipt(completed, "completed");
    if (["queued", "blocked"].includes(job.state)) pendingCount = Math.max(0, pendingCount - 1);
    if (pendingCount === 0 && typeof window.completeWorkspaceSyncJob === "function") {
      window.completeWorkspaceSyncJob("media:durable-upload-outbox", { label: "Media saved for players" });
    }
    return _publicJob(completed, false);
  }

  function retryNow(opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _retryNow(opts, assertReady));
  }

  async function _retryNow(opts, assertReady) {
    const includeBlocked = opts.includeBlocked === true;
    // `ids` limits the retry to specific files (the held-media review retries
    // only the file the coach chose, never every blocked upload at once).
    const onlyIds = Array.isArray(opts.ids) ? new Set(opts.ids.map(String)) : null;
    const jobs = (await list({ states: includeBlocked ? ["queued", "blocked"] : ["queued"], includeBlob: true }))
      .filter((job) => !onlyIds || onlyIds.has(String(job.id)));
    assertReady();
    const retried = [];
    for (const job of jobs) {
      assertReady();
      const result = await _updateJob(job.id, String(job.generation || ""), (current) => {
        if (!["queued", "blocked"].includes(current.state)) return null;
        if (current.state === "blocked" && !includeBlocked) return null;
        return { ...current, state: "queued", attempts: 0, nextAttemptAt: "", updatedAt: _now() };
      }, assertReady);
      assertReady();
      if (!result) continue;
      const next = result.updated;
      _reportRemoteReceipt(next, "queued");
      retried.push(_publicJob(next, false));
    }
    await pending();
    assertReady();
    return retried;
  }

  function remove(id, opts = {}) {
    return window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => _remove(id, opts, assertReady));
  }

  async function _remove(id, opts, assertReady) {
    const assertBothReady = () => {
      assertReady();
      opts.assertWriterReady?.();
    };
    if (!id) return false;
    const job = await _withStore("readwrite", (store) => new Promise((resolve, reject) => {
      const request = store.get(String(id));
      request.onerror = () => reject(request.error || new Error("Media outbox lookup failed."));
      request.onsuccess = () => {
        const current = request.result;
        if (!current
          || (opts.generation !== undefined && String(current.generation || "") !== opts.generation)
          || (Array.isArray(opts.states) && !opts.states.includes(current.state))) {
          resolve(null);
          return;
        }
        try {
          assertBothReady();
        } catch (error) {
          reject(error);
          return;
        }
        const deletion = store.delete(String(id));
        deletion.onerror = () => reject(deletion.error || new Error("Media outbox removal failed."));
        deletion.onsuccess = () => resolve(current);
      };
    }), assertBothReady);
    assertBothReady();
    if (!job) return false;
    if (job && ["queued", "blocked"].includes(job.state)) pendingCount = Math.max(0, pendingCount - 1);
    return true;
  }

  function clearExpiredCompleted() {
    return window.workspaceTabCoordinator.trackWorkspaceWriter(_clearExpiredCompleted);
  }

  async function _clearExpiredCompleted(assertReady) {
    const completed = await list({ states: ["completed"], includeBlob: false });
    assertReady();
    const cutoff = Date.now() - RETAIN_COMPLETED_MS;
    for (const job of completed) {
      assertReady();
      if (Date.parse(job.completedAt || "") > 0 && Date.parse(job.completedAt) < cutoff) {
        await remove(job.id, {
          generation: String(job.generation || ""), states: ["completed"], assertWriterReady: assertReady,
        });
        assertReady();
      }
    }
  }

  async function pending(kind = "") {
    const jobs = await list({ kind, states: ["queued", "blocked"], includeBlob: true });
    if (!kind) pendingCount = jobs.length;
    return jobs;
  }

  async function getHealth() {
    const jobs = await list({ states: ["queued", "blocked"] });
    const now = Date.now();
    const connectivity = window.workspaceSync?.getConnectivity?.() || {};
    // Time alone is not a failure. A laptop can stay offline through a whole
    // practice, and its original diagram/video blob is still safely retained
    // here. Promote a queued item only after the app has confirmed that the
    // team service is reachable and automatic retries have had a fair chance.
    const serviceReachable = connectivity.reachability === "online" && navigator.onLine !== false;
    const queued = jobs.filter((job) => job.state === "queued");
    const blocked = jobs.filter((job) => job.state === "blocked");
    const stale = jobs.filter((job) => {
      const queuedAt = Date.parse(job.queuedAt || "") || 0;
      return Number(job.attempts || 0) >= MAX_AUTOMATIC_ATTEMPTS
        || (queuedAt > 0 && now - queuedAt >= STUCK_UPLOAD_MS);
    });
    const issueJobs = [...blocked, ...stale.filter((job) => job.state !== "blocked")].slice(0, 5);
    return {
      issues: issueJobs.map((job) => ({
        id: job.id,
        kind: job.kind,
        label: job.label || "",
        state: job.state,
        attempts: Number(job.attempts || 0),
        lastError: job.lastError || "",
        lastStatus: Number(job.lastStatus || 0),
        lastAttemptAt: job.lastAttemptAt || "",
      })),
      pending: jobs.length,
      queued: queued.length,
      blocked: blocked.length,
      stale: stale.length,
      needsAttention: blocked.length > 0 || (serviceReachable && stale.length > 0),
      waitingOffline: !serviceReachable && queued.length > 0,
      oldestQueuedAt: jobs[0]?.queuedAt || "",
    };
  }

  function describeIssues(issues) {
    return (issues || []).map((issue) => {
      const what = `${issue.kind === "clip" ? "Video" : "Diagram"}${issue.label ? ` "${issue.label}"` : ""}`;
      const status = issue.lastStatus ? ` (server said ${issue.lastStatus})` : "";
      const why = issue.lastError || (issue.state === "blocked" ? "needs review" : "has been waiting to upload");
      return `${what}${status}: ${why}${issue.attempts ? ` — tried ${issue.attempts} time${issue.attempts === 1 ? "" : "s"}` : ""}`;
    }).join("\n");
  }

  async function refreshHealth() {
    const health = await getHealth();
    if (typeof window.queueWorkspaceSyncJob !== "function") return health;
    // A previous health check may have created a dock job in this browser
    // session. Clear only that job once the durable outbox is empty; the
    // workspace queue will preserve any separate media error still unresolved.
    if (!health.pending) {
      window.completeWorkspaceSyncJob?.("media:durable-upload-outbox", { label: "Media saved for players" });
      return health;
    }
    const key = window.queueWorkspaceSyncJob("media", "durable-upload-outbox", {
      queuedLabel: health.needsAttention
        ? health.blocked ? "Media needs review — keep this device"
          : `${health.stale} media upload${health.stale === 1 ? " needs" : "s need"} attention`
        : health.waitingOffline
          ? `${health.pending} media upload${health.pending === 1 ? "" : "s"} saved on this device`
          : `${health.pending} media upload${health.pending === 1 ? "" : "s"} saving when online`,
      runningLabel: "Saving media…",
      doneLabel: "Media saved for players",
      errorLabel: "Media upload needs attention",
      retry: async () => {
        await retryNow();
        return Promise.all([
          window.playImages?.flushQueuedDiagramUploads?.(),
          window.playClips?.flushQueuedClipUploads?.(),
        ]);
      },
    });
    if (health.needsAttention && typeof window.failWorkspaceSyncJob === "function") {
      const detail = describeIssues(health.issues);
      window.failWorkspaceSyncJob(key, new Error(`${health.blocked
        ? "One or more media uploads need review; keep the original device."
        : "One or more media uploads have been waiting too long."}${detail ? `\n${detail}` : ""}`), {
        label: health.blocked ? "Media needs review — keep this device"
          : `${health.stale} media upload${health.stale === 1 ? " needs" : "s need"} attention`,
        // A blocked file never retries by itself, so Retry cannot clear it. The
        // review dialog is where the coach retries, downloads, or removes it.
        // A queued upload that keeps failing can also be reviewed: the review
        // shows the server's reason and offers retry, download, or remove.
        ...(health.blocked ? { retry: null, action: "reviewHeldLocalMedia", actionLabel: "Review held media" }
          : { action: "reviewHeldLocalMedia", actionLabel: "Review held media" }),
      });
    }
    return health;
  }

  // Safari can discard a stored file while keeping its record. Find those at
  // startup so the coach is told now, not when an upload eventually runs.
  async function blockUnreadableJobs(jobs) {
    let blocked = 0;
    for (const job of jobs) {
      if (job.state !== "queued" || await isBlobReadable(job.blob)) continue;
      try {
        const marked = await markRetry(job.id, UNREADABLE_BLOB_MESSAGE, {
          terminal: true, generation: String(job.generation || ""),
        });
        if (marked) blocked += 1;
      } catch (error) {
        // Another tab may own the write lock; it will run the same check.
        if (error?.code !== "BC_TAB_LOCK_BUSY") console.warn("Unreadable media job could not be flagged:", error);
      }
    }
    return blocked;
  }

  async function restorePendingWorkspaceStatus() {
    const queued = await pending();
    if (await blockUnreadableJobs(queued)) {
      const refreshed = await pending();
      queued.length = 0;
      queued.push(...refreshed);
    }
    queued.forEach((job) => _reportRemoteReceipt(job, job.state === "blocked" ? "blocked" : "queued"));
    const health = await refreshHealth();
    return health.pending;
  }

  window.mediaUploadOutbox = {
    captureOriginEvidence,
    sameOriginEvidence,
    beginWorkspaceMediaWrite,
    checkWorkspaceMediaWriteAfterRequest,
    checkLocalRetryOrigin,
    captureDiagramContextEvidence,
    UNREADABLE_BLOB_MESSAGE,
    isBlobReadable,
    enqueue,
    get,
    list,
    pending,
    hasUnsettledJobs,
    markRetry,
    markComplete,
    retryNow,
    remove,
    clearExpiredCompleted,
    getHealth,
    describeIssues,
    refreshHealth,
    restorePendingWorkspaceStatus,
    hasPendingCached: () => pendingCount > 0,
  };
  let deferredCompletedCleanup = false;
  function _scheduleCompletedCleanup() {
    clearExpiredCompleted().catch((error) => {
      if (error?.code === "BC_TAB_LOCK_BUSY") deferredCompletedCleanup = true;
      else console.warn("Completed media cleanup could not finish:", error);
    });
  }
  document.addEventListener("workspace-tab-write-ready", () => {
    _resumeDeferredReceipts();
    if (!deferredCompletedCleanup) return;
    deferredCompletedCleanup = false;
    _scheduleCompletedCleanup();
  });
  window.addEventListener("DOMContentLoaded", () => {
    _scheduleCompletedCleanup();
    restorePendingWorkspaceStatus().catch(() => { /* upload owners retry on reconnect */ });
  }, { once: true });
  window.addEventListener("bc-auth-context-changed", _resumeDeferredReceipts);
  window.addEventListener("online", () => {
    refreshHealth().catch(() => { /* upload owners retry separately on reconnect */ });
  });
  document.addEventListener("workspace-connectivity-changed", () => {
    refreshHealth().catch(() => { /* status refresh is best effort */ });
  });
  window.setInterval(() => {
    refreshHealth().catch(() => { /* status refresh is best effort */ });
    retryDueMediaUploads();
  }, 60 * 1000);

  // Queued uploads used to retry only at startup, on the browser "online"
  // event, or on a tap, so a phone that stayed open never drained its queue.
  // Retry whenever work is due and the app is visible with a staff session.
  let mediaRetryInFlight = null;
  let mediaRetryAgain = false;
  function retryDueMediaUploads() {
    if (mediaRetryInFlight) {
      // A publish finished mid-pass; run once more so it is not missed.
      mediaRetryAgain = true;
      return mediaRetryInFlight;
    }
    if (document.visibilityState === "hidden" || navigator.onLine === false) return null;
    const user = window.getCurrentAuthUser?.();
    if (!user || !["admin", "coach"].includes(user.role)) return null;
    mediaRetryInFlight = (async () => {
      const queued = await list({ states: ["queued"] });
      const now = Date.now();
      const due = (kind) => queued.some((job) => job.kind === kind &&
        !(job.nextAttemptAt && Date.parse(job.nextAttemptAt) > now));
      const flushes = [];
      if (due("diagram") && window.playImages?.flushQueuedDiagramUploads) {
        flushes.push(window.playImages.flushQueuedDiagramUploads());
      }
      if (due("clip") && window.playClips?.flushQueuedClipUploads) {
        flushes.push(window.playClips.flushQueuedClipUploads());
      }
      const results = await Promise.allSettled(flushes);
      results.forEach((result) => {
        if (result.status === "rejected" && result.reason?.code !== "BC_TAB_LOCK_BUSY") {
          console.warn("Queued media retry did not finish:", result.reason);
        }
      });
    })().catch((error) => {
      console.warn("Queued media retry could not start:", error);
    }).finally(() => {
      mediaRetryInFlight = null;
      if (mediaRetryAgain) {
        mediaRetryAgain = false;
        setTimeout(retryDueMediaUploads, MEDIA_RETRY_AFTER_PUBLISH_MS);
      }
    });
    return mediaRetryInFlight;
  }
  window.mediaUploadOutbox.retryDueMediaUploads = retryDueMediaUploads;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") retryDueMediaUploads();
  });
  // Uploads waiting on a publish are due about a second after it lands.
  document.addEventListener("bc-team-workspace-published", () => {
    setTimeout(retryDueMediaUploads, MEDIA_RETRY_AFTER_PUBLISH_MS);
  });
  window.addEventListener("DOMContentLoaded", () => {
    window.whenAuthReady?.().then(() => retryDueMediaUploads()).catch(() => { /* sign-in retries later */ });
  }, { once: true });
})();
