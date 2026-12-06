/* discussion-outbox.js — recoverable, idempotent discussion delivery. */
(function () {
  const DB_NAME = window.workspaceScope?.databaseName("bcoffense-discussion-outbox") || "bcoffense-discussion-outbox";
  const STORE = "jobs";
  const DRAFTS = "drafts";
  const VERSION = 2;
  const MAX_ATTEMPTS = 8;
  const MAX_DELAY_MS = 5 * 60 * 1000;
  const SEND_LEASE_MS = 45_000;
  const RECENT_RECEIPTS = 20;
  const STAFF_SYNC_KEY = "local:discussion-outbox";
  const inFlight = new Map();
  let dbPromise = null;
  let flushPromise = null;
  let retryTimer = null;
  let retryGeneration = 0;
  let authGeneration = 0;
  let publishedMutation = 0;
  let rerunForAuth = false;

  function _now() { return new Date().toISOString(); }

  function _context() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const owner = String(user?.d1UserId || user?.username || user?.email || "").trim();
    const teamId = String(user?.teamId || "").trim();
    const workspaceTeam = window.workspaceScope?.origin?.teamId;
    if (workspaceTeam && workspaceTeam !== teamId) return null;
    return owner && teamId ? { owner, teamId, role: user.role, generation: authGeneration } : null;
  }

  function _current(context) {
    const active = _context();
    return Boolean(context && active && active.owner === context.owner && active.teamId === context.teamId &&
      active.generation === context.generation);
  }

  function _belongs(job, context, allowLegacy = false) {
    return Boolean(context && job?.owner === context.owner &&
      (job.teamId === context.teamId || (allowLegacy && !job.teamId)));
  }

  function _request(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Message storage request failed."));
    });
  }

  function _db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("Message storage is unavailable."));
      const request = indexedDB.open(DB_NAME, VERSION);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Close other app tabs to save messages on this device."));
      };
      request.onupgradeneeded = () => {
        const store = request.result.objectStoreNames.contains(STORE)
          ? request.transaction.objectStore(STORE)
          : request.result.createObjectStore(STORE, { keyPath: "id" });
        if (!store.indexNames.contains("owner")) store.createIndex("owner", "owner", { unique: false });
        if (!store.indexNames.contains("state")) store.createIndex("state", "state", { unique: false });
        if (!request.result.objectStoreNames.contains(DRAFTS)) request.result.createObjectStore(DRAFTS);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error("Message storage could not be opened."));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
    return dbPromise;
  }

  async function _store(mode, callback, name = STORE) {
    const db = await _db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(name, mode);
      let value;
      try {
        value = Promise.resolve(callback(tx.objectStore(Array.isArray(name) ? name[0] : name), tx));
        value.catch(reject);
      } catch (error) {
        tx.abort();
        reject(error);
        return;
      }
      tx.oncomplete = () => value.then(resolve, reject);
      tx.onerror = () => reject(tx.error || new Error("Could not save the message on this device."));
      tx.onabort = () => reject(tx.error || new Error("Message storage was interrupted."));
    });
  }

  // Read and write in the same IndexedDB transaction. Another tab or a retry
  // can only claim the record if the preceding attempt has stopped or expired.
  function _change(id, change, draftToClear = null) {
    return _store("readwrite", (store, tx) => new Promise((resolve, reject) => {
      const lookup = store.get(id);
      lookup.onerror = () => reject(lookup.error);
      lookup.onsuccess = () => {
        try {
          const result = change(lookup.result);
          if (!result) return resolve(null);
          if (result.remove) store.delete(id);
          if (result.job) {
            store.put(result.job);
            if (draftToClear) {
              const drafts = tx.objectStore(DRAFTS);
              const lookupDraft = drafts.get(draftToClear.key);
              lookupDraft.onsuccess = () => {
                if (lookupDraft.result?.body === draftToClear.body) drafts.delete(draftToClear.key);
              };
            }
          }
          resolve(result.job || lookup.result);
        } catch (error) { reject(error); }
      };
    }), draftToClear ? [STORE, DRAFTS] : STORE);
  }

  function _list(context) {
    return context ? _store("readonly", (store) => _request(store.index("owner").getAll(context.owner))) : [];
  }

  function _emit(name, detail = {}) {
    document.dispatchEvent(new CustomEvent(name, { detail }));
  }

  function _changed(job, previousId = "") {
    publishedMutation += 1;
    _emit("discussion-outbox-changed", { job, previousId });
    _updateStaffSyncStatus(publishedMutation).catch(() => {});
  }

  async function _updateStaffSyncStatus(mutation) {
    const context = _context();
    if (!context || context.role === "player") return;
    const jobs = (await _list(context)).filter((job) => _belongs(job, context) && job.state !== "sent");
    if (!_current(context) || mutation !== publishedMutation) return;
    if (!jobs.length) {
      window.completeWorkspaceSyncJob?.(STAFF_SYNC_KEY, { label: "Messages delivered" });
      return;
    }
    window.queueWorkspaceSyncJob?.("local", "discussion-outbox", {
      queuedLabel: `${jobs.length} message${jobs.length === 1 ? "" : "s"} waiting to send`,
      retry: () => flush({ force: true }),
    });
    if (jobs.some((job) => job.state === "failed" || job.state === "waiting-sign-in")) {
      window.failWorkspaceSyncJob?.(STAFF_SYNC_KEY, new Error("Open the Outbox to review the message."), {
        label: "A message needs attention",
        action: "openPendingDiscussionOutbox",
        actionLabel: "Open Outbox",
      });
    }
  }

  function _isRetryableStatus(status) { return status === 408 || status === 429 || status >= 500; }

  async function _deliver(job, signal) {
    const path = job.legacyRoute ? encodeURIComponent(job.playId) : job.playId;
    const res = await fetch(`/api/threads/${path}`, {
      method: "POST",
      credentials: "same-origin",
      signal,
      headers: {
        "Content-Type": "application/json",
        "X-BC-Expected-Actor": job.owner,
        "X-BC-Expected-Team": job.teamId,
      },
      body: JSON.stringify({
        body: job.body,
        post_type: job.postType,
        question_category: job.questionCategory || null,
        play_signature: job.playSig || "",
        parent_post_id: job.parentPostId || null,
        attachment: job.attachment || undefined,
        client_post_id: job.id,
      }),
    });
    const data = (await res.json().catch(() => null)) || {};
    const acknowledged = data.ok === true && typeof data.post?.id === "string" && Boolean(data.post.id);
    return { ok: res.ok && acknowledged, status: res.status, data, incomplete: res.ok && !acknowledged,
      error: data.error || (res.ok ? "The server hasn’t confirmed delivery." : `HTTP ${res.status}`) };
  }

  async function _run(id, context, { force = false, resumeSignIn = false, adoptLegacy = false, signal } = {}) {
    if (!_current(context) || navigator.onLine === false) return { queued: true, saved: true };
    const token = crypto.randomUUID();
    const job = await _change(id, (record) => {
      if (!_current(context) || !_belongs(record, context, adoptLegacy) || record.state === "sent" ||
          Number(record.leaseUntil) > Date.now()) return null;
      if (!force && (record.state === "failed" || (record.state === "waiting-sign-in" && !resumeSignIn) ||
          Date.parse(record.nextAttemptAt) > Date.now())) return null;
      return { job: { ...record, teamId: context.teamId, state: "queued", editable: false,
        leaseToken: token, leaseUntil: Date.now() + SEND_LEASE_MS, updatedAt: _now() } };
    });
    if (!job) return { queued: true, saved: true };
    _changed(job);

    let outcome;
    let updates;
    try {
      if (!_current(context)) throw new Error("Sign in again to send this message.");
      const result = await _deliver(job, signal);
      const blocked = result.ok && result.data.post?.moderationStatus === "blocked";
      if (result.ok && !blocked) {
        const moderationStatus = result.data.post?.moderationStatus || "";
        const awaitingReview = moderationStatus === "pending" || moderationStatus === "pending_review";
        updates = { state: "sent", lastError: "", body: awaitingReview ? job.body : "", attachment: null,
          sentPostId: result.data.post?.id || id, moderationStatus };
        outcome = { sent: true, saved: true, data: result.data };
      } else if (result.status === 401 || result.data.code === "discussion_account_changed") {
        updates = { state: "waiting-sign-in", lastError: "Sign in again to send this message." };
        outcome = { queued: true, saved: true };
      } else if (blocked || result.data.rateLimited || (!result.incomplete && !_isRetryableStatus(result.status))) {
        const error = blocked ? result.data.moderation?.displayWarning || "This message was blocked." : result.error;
        updates = { state: "failed", lastError: error, editable: blocked || !job.deliveryUncertain };
        outcome = { rejected: true, saved: true, error, data: result.data };
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      if (!_current(context)) {
        // The server may have committed before the phone stopped waiting.
        // Keep its original ID and require a replay before allowing an edit.
        updates = { state: "waiting-sign-in", deliveryUncertain: true,
          lastError: "Sign in again to send this message." };
      } else {
        const attempts = Number(job.attempts || 0) + 1;
        updates = { state: attempts >= MAX_ATTEMPTS ? "failed" : "queued", attempts, deliveryUncertain: true,
          lastError: error instanceof TypeError || error?.name === "AbortError"
            ? "Couldn’t reach the team. Check your connection and try again."
            : String(error?.message || "Could not send message.").slice(0, 500),
          nextAttemptAt: new Date(Date.now() + Math.min(MAX_DELAY_MS, 1000 * (2 ** attempts))).toISOString() };
      }
      outcome = { queued: true, saved: true };
    }

    const updated = await _change(id, (record) => record?.leaseToken === token
      ? { job: { ...record, leaseToken: null, leaseUntil: 0, nextAttemptAt: "", ...updates, updatedAt: _now() } }
      : null);
    if (!_current(context)) return { queued: true, saved: true, job: updated || job };
    if (!updated) return { queued: true, saved: true };
    const detail = { ...outcome, job: updated };
    if (detail.sent) _emit("discussion-outbox-delivered", { job: updated, data: detail.data });
    if (detail.rejected || updated.state === "failed") {
      _emit("discussion-outbox-rejected", { job: updated, error: updated.lastError });
    }
    _changed(updated);
    if (detail.sent) _pruneReceipts(context).catch(() => {});
    return detail;
  }

  function _attempt(id, context, options) {
    const existing = inFlight.get(id);
    if (existing) return existing.promise;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEND_LEASE_MS - 5000);
    const promise = _run(id, context, { ...options, signal: controller.signal }).finally(() => {
      clearTimeout(timeout);
      inFlight.delete(id);
      _scheduleRetry().catch(() => {});
    });
    inFlight.set(id, { promise, controller });
    return promise;
  }

  async function _pruneReceipts(context) {
    const receipts = (await _list(context)).filter((job) => _belongs(job, context) && job.state === "sent" && !job.body)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (receipts.length <= RECENT_RECEIPTS) return;
    await _store("readwrite", (store) => receipts.slice(RECENT_RECEIPTS).forEach((job) => store.delete(job.id)));
  }

  async function send(input = {}) {
    const context = _context();
    const playId = String(input.playId || "").trim();
    const body = String(input.body || "").trim();
    if (!context) throw new Error("Sign in before sending your message.");
    if (!playId || !body) throw new Error("A play and message are required.");
    const id = String(input.id || crypto.randomUUID());
    const parentPostId = String(input.parentPostId || "").trim();
    const savedDraft = typeof input.draftBody === "string"
      ? { key: _draftKey(context, playId, parentPostId), body: input.draftBody }
      : null;
    const job = await _change(id, (existing) => {
      if (!_current(context)) return null;
      if (existing) {
        if (!_belongs(existing, context) || existing.playId !== playId || (existing.body && existing.body !== body)) {
          throw new Error("This message has changed. Open its saved copy to retry.");
        }
        return {};
      }
      return { job: {
        id, owner: context.owner, teamId: context.teamId, playId, body: body.slice(0, 2000),
        postType: input.postType === "question" ? "question" : input.postType === "coach_clarification" ? "coach_clarification" : "comment",
        questionCategory: String(input.questionCategory || "").slice(0, 64),
        playSig: String(input.playSig || "").slice(0, 512),
        parentPostId, rootPostId: String(input.rootPostId || "").trim(),
        source: String(input.source || "").slice(0, 40),
        attachment: input.attachment && typeof input.attachment === "object" ? input.attachment : null,
        state: "queued", attempts: 0, editable: true,
        createdAt: _now(), updatedAt: _now(),
      } };
    }, savedDraft);
    if (!job) throw new Error("Your account changed while saving this message.");
    _changed(job);
    input.onSaved?.(job);
    if (job.state === "sent") return { sent: true, saved: true, job };
    if (navigator.onLine === false) return { queued: true, saved: true, job };
    return _attempt(id, context, { force: true }).catch(() => ({ queued: true, saved: true, job }));
  }

  async function retry(id, { adoptLegacy = false } = {}) {
    const context = _context();
    if (!context) throw new Error("Sign in again to send this message.");
    const job = await _change(id, (record) => {
      if (!_current(context) || !_belongs(record, context, adoptLegacy) || record.state === "sent" ||
          Number(record.leaseUntil) > Date.now()) return null;
      return { job: { ...record, teamId: context.teamId, state: "queued", attempts: 0, nextAttemptAt: "",
        legacyRoute: record.legacyRoute || !record.teamId,
        lastError: "", updatedAt: _now() } };
    });
    if (!job) throw new Error("This message changed. Refresh the Outbox and try again.");
    _changed(job);
    return _attempt(id, context, { force: true });
  }

  async function edit(id, text) {
    const context = _context();
    const body = String(text || "").trim();
    if (!body || body.length > 2000) throw new Error("Write a message between 1 and 2000 characters.");
    const newId = crypto.randomUUID();
    const job = await _change(id, (record) => {
      if (!_current(context) || !_belongs(record, context) || !record.editable ||
          record.state === "sent" || Number(record.leaseUntil) > Date.now()) return null;
      return { remove: true, job: { ...record, id: newId, body, state: "queued", attempts: 0,
        leaseUntil: 0, nextAttemptAt: "", lastError: "", updatedAt: _now() } };
    });
    if (!job) throw new Error("This message can no longer be edited. Refresh the Outbox for its latest status.");
    _changed(job, id);
    return _attempt(newId, context, { force: true });
  }

  async function discard(id) {
    const context = _context();
    const job = await _change(id, (record) => _current(context) && _belongs(record, context, true) &&
      record.state !== "sent" && !(Number(record.leaseUntil) > Date.now()) ? { remove: true } : null);
    if (job) _changed(undefined, id);
    return Boolean(job);
  }

  async function list() {
    const context = _context();
    const jobs = (await _list(context)).filter((job) => _belongs(job, context, true));
    if (!_current(context)) return [];
    return jobs.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async function applyReviewStates(playId, states) {
    const context = _context();
    if (!context || !Array.isArray(states)) return;
    await Promise.all(states.slice(0, 20).map(async ({ id, moderationStatus }) => {
      if (!["approved", "blocked", "hidden", "rejected", "removed"].includes(moderationStatus)) return;
      const updated = await _change(id, (job) => {
        if (!_current(context) || !_belongs(job, context) || job.playId !== playId || job.state !== "sent" ||
            !["pending", "pending_review"].includes(job.moderationStatus)) return null;
        const finished = moderationStatus === "approved" || moderationStatus === "removed";
        return { job: { ...job, body: finished ? "" : job.body, moderationStatus,
          state: finished ? "sent" : "failed", editable: !finished,
          lastError: finished ? "" : "This message was not published after review.", updatedAt: _now() } };
      });
      if (updated && _current(context)) _changed(updated);
    }));
  }

  async function _scheduleRetry() {
    const generation = ++retryGeneration;
    clearTimeout(retryTimer);
    retryTimer = null;
    const context = _context();
    if (!context || navigator.onLine === false || document.visibilityState === "hidden") return;
    const jobs = (await _list(context)).filter((job) => _belongs(job, context) && job.state === "queued");
    if (generation !== retryGeneration || !_current(context) || !jobs.length) return;
    const next = Math.min(...jobs.map((job) => Math.max(Number(job.leaseUntil) || 0,
      Date.parse(job.nextAttemptAt) || Date.now())));
    retryTimer = setTimeout(() => flush().catch(() => {}), Math.max(250, next - Date.now()));
  }

  async function flush(opts = {}) {
    if (flushPromise) {
      if (opts.resumeSignIn) rerunForAuth = true;
      return flushPromise;
    }
    flushPromise = (async () => {
      const context = _context();
      if (!context || navigator.onLine === false) return { sent: 0, pending: (await list()).filter((job) => job.state !== "sent").length };
      const jobs = (await _list(context)).filter((job) => _belongs(job, context) &&
        (job.state === "queued" || (job.state === "waiting-sign-in" && opts.resumeSignIn) ||
          (opts.force && job.state === "failed" && job.deliveryUncertain)))
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      let sent = 0;
      for (const job of jobs) {
        if (!_current(context) || navigator.onLine === false) break;
        const outcome = await _attempt(job.id, context, opts);
        if (outcome.sent) sent += 1;
        if (outcome.job?.state === "waiting-sign-in") break;
      }
      return { sent, pending: (await list()).filter((job) => job.state !== "sent").length };
    })();
    try { return await flushPromise; } finally {
      flushPromise = null;
      if (rerunForAuth) {
        rerunForAuth = false;
        queueMicrotask(() => flush({ resumeSignIn: true }).catch(() => {}));
      } else {
        _scheduleRetry().catch(() => {});
      }
      _changed();
    }
  }

  function _draftKey(context, playId, parentPostId) {
    return JSON.stringify([context.teamId, context.owner, playId, parentPostId]);
  }

  function draft(playId, parentPostId = "") {
    const context = _context();
    if (!context) return null;
    const key = _draftKey(context, playId, parentPostId);
    return {
      async load() {
        const value = await _store("readonly", (store) => _request(store.get(key)), DRAFTS);
        return _current(context) ? value : null;
      },
      save(value) {
        if (!_current(context)) return Promise.resolve();
        return _store("readwrite", (store) => _request(store.put(value, key)), DRAFTS);
      },
      clear() { return _store("readwrite", (store) => _request(store.delete(key)), DRAFTS); },
    };
  }

  window.discussionOutbox = { send, flush, list, retry, edit, discard, draft, applyReviewStates,
    pendingCount: async () => (await list()).filter((job) => job.state !== "sent").length,
    hasDeviceJobs: async () => (await _allDeviceJobs()).some((job) => job.state !== "sent"),
  };
  function _allDeviceJobs() { return _store("readonly", (store) => _request(store.getAll())); }

  window.addEventListener("bc-auth-context-changed", () => {
    authGeneration += 1;
    const interrupted = [...inFlight.values()];
    for (const { controller } of interrupted) controller.abort();
    _changed();
    Promise.allSettled(interrupted.map(({ promise }) => promise))
      .then(() => flush({ resumeSignIn: true })).catch(() => {});
  });
  window.addEventListener("online", () => { flush().catch(() => {}); });
  window.addEventListener("pageshow", () => { flush().catch(() => {}); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") flush().catch(() => {});
  });
  Promise.resolve().then(() => window.whenAuthReady?.())
    .then(() => flush({ resumeSignIn: true })).catch(() => {});
})();
