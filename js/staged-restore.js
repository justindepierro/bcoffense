(function () {
  // Recovery snapshots live outside localStorage so a restore can safely
  // replace team workspace keys without deleting the rollback point itself.
  // They intentionally contain only the canonical team workspace, never
  // diagrams, media blobs, auth/session state, drafts, or player-private data.
  const DB_NAME = window.workspaceScope?.databaseName("bcoffense-staged-restore") || "bcoffense-staged-restore";
  const DB_VERSION = 1;
  const STORE_NAME = "snapshots";
  const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  const MAX_SNAPSHOTS_PER_TEAM = 5;
  let activeRestore = null;

  function getScope() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const teamId = String(user?.teamId || "").trim();
    return teamId ? `team:${teamId}` : "team:unknown";
  }

  function getSessionIdentity() {
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const teamId = String(user?.teamId || "").trim();
    const role = String(user?.role || "").trim();
    const subject = String(user?.d1UserId || user?.username || "").trim();
    if (!teamId || !role || !subject) return "";
    return JSON.stringify([teamId, role, subject, String(user?.loginAt || user?.expiresAt || "")]);
  }

  function assertLocalWorkspaceTeam(scope) {
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}, { throwOnError: true });
    const workspaceTeamId = String(settings?.workspaceTeamId || "").trim();
    if (workspaceTeamId && `team:${workspaceTeamId}` !== scope) {
      throw new Error("This device's workspace belongs to another team. Sign in to that team to review its local work.");
    }
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Browser recovery storage failed."));
    });
  }

  function getDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? request.transaction.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: "id" });
        if (!store.indexNames.contains("scope")) store.createIndex("scope", "scope", { unique: false });
        if (!store.indexNames.contains("createdAt")) store.createIndex("createdAt", "createdAt", { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Browser recovery storage is unavailable."));
    });
  }

  async function withStore(mode, operation) {
    const db = await getDatabase();
    try {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      const result = await operation(store);
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Browser recovery storage transaction failed."));
        tx.onabort = () => reject(tx.error || new Error("Browser recovery storage transaction was aborted."));
      });
      return result;
    } finally {
      db.close();
    }
  }

  function parseBackupValue(workspace, key, fallback) {
    if (!workspace || workspace[key] === undefined) return fallback;
    const raw = workspace[key];
    return typeof raw === "string" ? safeJSONParse(raw, fallback) : raw;
  }

  function countCollection(workspace, key) {
    const value = parseBackupValue(workspace, key, []);
    if (Array.isArray(value)) return value.length;
    if (value && typeof value === "object") return Object.keys(value).length;
    return 0;
  }

  function countCallSheetPlays(workspace) {
    const value = parseBackupValue(workspace, STORAGE_KEYS.CALL_SHEET, {});
    if (!value || typeof value !== "object") return 0;
    return Object.values(value).reduce((total, entry) => {
      return total + (Array.isArray(entry?.left) ? entry.left.length : 0) + (Array.isArray(entry?.right) ? entry.right.length : 0);
    }, 0);
  }

  function readTeamName(workspace) {
    const value = parseBackupValue(workspace, STORAGE_KEYS.TEAM_NAME, "");
    return String(value || "").trim() || "Unnamed team";
  }

  function workspaceMetrics(workspace) {
    return [
      { label: "Playbook", local: countCollection(workspace, STORAGE_KEYS.PLAYBOOK), unit: "plays" },
      { label: "Practice scripts", local: countCollection(workspace, STORAGE_KEYS.SAVED_SCRIPTS), unit: "scripts" },
      { label: "Call sheet", local: countCallSheetPlays(workspace), unit: "plays" },
      { label: "Game plans", local: countCollection(workspace, STORAGE_KEYS.GAME_PLAN_BOARDS) + countCollection(workspace, STORAGE_KEYS.GAME_PLAN_SNAPSHOTS), unit: "plans" },
      { label: "Signals", local: countCollection(workspace, STORAGE_KEYS.SIGNALS), unit: "records" },
    ];
  }

  function canonicalKeys() {
    return typeof window.getCanonicalTeamWorkspaceKeys === "function"
      ? window.getCanonicalTeamWorkspaceKeys()
      : [];
  }

  function canonicalWorkspace(backup) {
    if (typeof window.buildCanonicalTeamWorkspace !== "function") {
      throw new Error("Team recovery is still initializing. Please try again.");
    }
    return window.buildCanonicalTeamWorkspace(backup);
  }

  function workspaceChanges(local, incoming) {
    const ignored = new Set(["app", "version", "exportDate"]);
    const labels = {
      [STORAGE_KEYS.PLAYBOOK]: "Playbook",
      [STORAGE_KEYS.SAVED_SCRIPTS]: "Saved scripts",
      [STORAGE_KEYS.CALL_SHEET]: "Call sheet",
      [STORAGE_KEYS.GAME_PLAN_BOARDS]: "Game plan boards",
      [STORAGE_KEYS.GAME_PLAN_SNAPSHOTS]: "Game plan snapshots",
      [STORAGE_KEYS.SIGNALS]: "Signals",
      [STORAGE_KEYS.TEAM_ROSTER]: "Team roster",
      [STORAGE_KEYS.TEAM_NAME]: "Team name",
      [STORAGE_KEYS.PLAYER_PUBLISH_STATUS]: "Player publish status",
    };
    const changes = [];
    canonicalKeys().forEach((key) => {
      if (ignored.has(key)) return;
      const hasLocal = Object.prototype.hasOwnProperty.call(local, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incoming, key);
      const localValue = hasLocal ? JSON.stringify(local[key]) : "";
      const incomingValue = hasIncoming ? JSON.stringify(incoming[key]) : "";
      if (localValue === incomingValue) return;
      changes.push({
        key,
        label: labels[key] || key,
        action: !hasLocal && hasIncoming ? "Added" : hasLocal && !hasIncoming ? "Removed" : "Updated",
      });
    });
    return changes;
  }

  function formatDate(value) {
    const date = new Date(value || "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
      : "unknown date";
  }

  function generateId() {
    return `restore_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  async function listAllSnapshots(scope = getScope()) {
    return withStore("readonly", async (store) => {
      const index = store.index("scope");
      return requestResult(index.getAll(scope));
    });
  }

  async function listSnapshots(scope = getScope()) {
    const records = await listAllSnapshots(scope);
    const now = Date.now();
    return (records || [])
      .filter((record) => record && Number(record.expiresAt || 0) > now)
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  }

  async function saveSnapshot(workspace, source = {}, scope = getScope(), preserveId = "") {
    if (scope === "team:unknown" || getScope() !== scope) {
      throw new Error("The team session changed. No recovery snapshot was saved.");
    }
    const validation = storageManager.validateBackup(workspace);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    const record = {
      id: generateId(),
      scope,
      createdAt: Date.now(),
      expiresAt: Date.now() + RETENTION_MS,
      state: "created",
      sourceExportDate: String(source.exportDate || ""),
      sourceUpdatedAt: String(source.updatedAt || ""),
      purpose: source.purpose === "before-undo" || source.purpose === "before-portable-import"
        ? source.purpose : "before-recovery",
      workspace,
    };
    if (source.purpose === "before-portable-import") {
      record.restoreKeys = source.restoreKeys;
    }
    await withStore("readwrite", (store) => requestResult(store.put(record)));
    await pruneSnapshots(record.scope, [record.id, preserveId]);
    return record;
  }

  async function updateSnapshot(id, changes) {
    return withStore("readwrite", async (store) => {
      const record = await requestResult(store.get(id));
      if (!record) throw new Error("This recovery snapshot is no longer available on this device.");
      const next = { ...record, ...changes, updatedAt: Date.now() };
      await requestResult(store.put(next));
      return next;
    });
  }

  async function pruneSnapshots(scope = getScope(), preserveIds = []) {
    const allSnapshots = await listAllSnapshots(scope);
    const liveSnapshots = allSnapshots
      .filter((record) => record && Number(record.expiresAt || 0) > Date.now())
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    const required = new Set(preserveIds.filter(Boolean));
    const keepIds = new Set(liveSnapshots.filter((record) => required.has(record.id)).map((record) => record.id));
    for (const record of liveSnapshots) {
      if (keepIds.size >= MAX_SNAPSHOTS_PER_TEAM) break;
      keepIds.add(record.id);
    }
    const stale = allSnapshots.filter((record) => !keepIds.has(record.id));
    if (!stale.length) return;
    await withStore("readwrite", async (store) => {
      await Promise.all(stale.map((record) => requestResult(store.delete(record.id))));
    });
  }

  async function captureLocalWorkspace() {
    const complete = await storageManager.getAllData({ requireReliableRead: true });
    return canonicalWorkspace(complete);
  }

  async function savePortableImportSnapshot(backup, baseline, assertContext) {
    const scope = getScope();
    const sessionIdentity = getSessionIdentity();
    const assertSnapshotContext = () => {
      assertContext();
      if (scope === "team:unknown" || !sessionIdentity ||
          getScope() !== scope || getSessionIdentity() !== sessionIdentity) {
        throw new Error("A stable team session is required to save a recovery snapshot. No import was attempted.");
      }
      assertLocalWorkspaceTeam(scope);
    };
    assertSnapshotContext();
    const local = await captureLocalWorkspace();
    assertSnapshotContext();
    const keys = new Set(canonicalKeys());
    const restoreKeys = [];
    for (const key of Object.values(STORAGE_KEYS)) {
      if (!Object.prototype.hasOwnProperty.call(backup, key)) continue;
      if (!keys.has(key)) {
        throw new Error(`The recovery snapshot cannot include ${key}. No import was attempted.`);
      }
      restoreKeys.push(key);
      const expected = Object.prototype.hasOwnProperty.call(baseline, key) ? baseline[key] : undefined;
      const actual = Object.prototype.hasOwnProperty.call(local, key) ? local[key] : undefined;
      if (actual !== expected) {
        throw new Error("The device workspace changed before its recovery snapshot. No import was attempted.");
      }
    }
    const snapshotWorkspace = { ...local };
    if (!Object.prototype.hasOwnProperty.call(snapshotWorkspace, STORAGE_KEYS.PLAYBOOK)) {
      snapshotWorkspace[STORAGE_KEYS.PLAYBOOK] = "[]";
    }
    const snapshot = await saveSnapshot(snapshotWorkspace, { purpose: "before-portable-import", restoreKeys }, scope);
    try {
      assertSnapshotContext();
      const current = await captureLocalWorkspace();
      assertSnapshotContext();
      if (workspaceChanges(local, current).length) {
        throw new Error("The device workspace changed while saving the recovery snapshot. No import was attempted.");
      }
    } catch (error) {
      throw new Error(`${error.message} The snapshot was kept in recovery history for the original team.`);
    }
    return snapshot;
  }

  function closeModal(resolveValue = false) {
    if (activeRestore?.applying) return;
    const overlay = document.getElementById("stagedRestoreOverlay");
    if (overlay) {
      if (typeof closeLayer === "function") closeLayer(overlay);
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => overlay.remove(), 180);
    }
    const resolver = activeRestore?.resolve;
    activeRestore = null;
    if (typeof resolver === "function") resolver(resolveValue);
  }

  function syncRestoreLayer(overlay, options = {}) {
    const initialFocus = overlay.querySelector('[data-action="closeStagedRestoreModal"]:not([disabled])') ||
      overlay.querySelector(".custom-modal-title");
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        exclusive: false,
        safeArea: true,
        scrollElement: overlay.querySelector(".custom-modal-body"),
        initialFocus,
        onEscape: () => closeModal(false),
        ...options,
      });
    } else {
      initialFocus?.focus({ preventScroll: true });
    }
  }

  function mountModal(returnFocus) {
    document.getElementById("stagedRestoreOverlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "stagedRestoreOverlay";
    overlay.className = "custom-modal-overlay";
    overlay.dataset.action = "closeStagedRestoreModalOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", activeRestore.historyMode ? "Undo device recovery" : "Review team workspace recovery");
    document.body.appendChild(overlay);
    renderModal();
    requestAnimationFrame(() => {
      if (!overlay.isConnected || overlay.getAttribute("aria-hidden") === "true") return;
      overlay.classList.add("visible");
      syncRestoreLayer(overlay, { returnFocus });
    });
  }

  function renderModal() {
    const state = activeRestore;
    if (!state) return;
    const overlay = document.getElementById("stagedRestoreOverlay");
    if (!overlay) return;
    const { incoming, local, changes, remote, applying, snapshot, result, error, historyMode } = state;
    const localMetrics = workspaceMetrics(local);
    const incomingMetrics = workspaceMetrics(incoming);
    const metrics = localMetrics.map((metric, index) => {
      const remoteMetric = incomingMetrics[index];
      return `<div class="staged-restore-metric"><span>${escapeHtml(metric.label)}</span><strong>${metric.local} → ${remoteMetric.local}</strong><small>${escapeHtml(metric.unit)}</small></div>`;
    }).join("");
    const visibleChanges = changes.slice(0, 8).map((change) => `<li><strong>${escapeHtml(change.action)}</strong> ${escapeHtml(change.label)}</li>`).join("");
    const moreChanges = changes.length > 8 ? `<p class="staged-restore-muted">Plus ${changes.length - 8} additional team-safe field${changes.length - 8 === 1 ? "" : "s"}.</p>` : "";
    const importedAt = remote?.summary?.exportDate || remote?.backup?.exportDate || snapshot?.createdAt || "";

    let body = "";
    let actions = "";
    if (result === "uncertain") {
      body = `<div class="staged-restore-result staged-restore-result-warn"><strong>Recovery needs review.</strong><span>Keep this device and its local recovery snapshots.</span></div>`;
      actions = `<button type="button" class="btn custom-modal-btn custom-modal-cancel" data-action="closeStagedRestoreModal">Close</button>`;
    } else if (result === "applied") {
      body = `
        <div class="staged-restore-result staged-restore-result-ok">
          <strong>Device workspace restored safely.</strong>
          <span>A local recovery snapshot is available until ${escapeHtml(formatDate(snapshot?.expiresAt))}.</span>
        </div>
        <p>Your team workspace was replaced only with server-approved team data. Local drafts, device preferences, upload queues, browser media caches, and player-private progress were not included.</p>`;
      actions = `
        <button type="button" class="btn btn-secondary custom-modal-btn" data-action="rollbackStagedRestore" ${applying ? "disabled" : ""}>Undo This Restore</button>
        <button type="button" class="btn btn-primary custom-modal-btn" data-action="closeStagedRestoreModal" ${applying ? "disabled" : ""}>Done</button>`;
    } else if (result === "rolled-back") {
      body = `<div class="staged-restore-result staged-restore-result-ok"><strong>Restore undone.</strong><span>${snapshot?.purpose === "before-portable-import" && Array.isArray(snapshot.restoreKeys) ? "The imported team fields were restored to their pre-import state." : "This device is back to its pre-recovery team workspace."} A snapshot of the workspace before undo is available in recovery history.</span></div>`;
      actions = `<button type="button" class="btn btn-primary custom-modal-btn" data-action="closeStagedRestoreModal">Done</button>`;
    } else if (historyMode) {
      body = `
        <div class="staged-restore-result staged-restore-result-warn"><strong>Local recovery snapshot</strong><span>Created ${escapeHtml(formatDate(snapshot?.createdAt))}; expires ${escapeHtml(formatDate(snapshot?.expiresAt))}.</span></div>
        <p>${snapshot?.purpose === "before-portable-import" && Array.isArray(snapshot.restoreKeys)
          ? snapshot.restoreKeys.length
            ? "Undoing restores only the team fields included in that backup, including overwriting any later changes to those fields. Other team fields are kept."
            : "This backup did not replace any team fields. Imported diagrams are kept and cannot be undone from this snapshot."
          : "Undoing restores the canonical team workspace captured on this device before the recovery, including overwriting later team changes."} First, the current team workspace is saved as another local snapshot. This does not include drafts or media and does not change the server workspace.</p>`;
      actions = `
        <button type="button" class="btn btn-secondary custom-modal-btn" data-action="rollbackStagedRestore" ${applying || (snapshot?.purpose === "before-portable-import" && Array.isArray(snapshot.restoreKeys) && !snapshot.restoreKeys.length) ? "disabled" : ""}>Undo This Restore</button>
        <button type="button" class="btn custom-modal-btn custom-modal-cancel" data-action="closeStagedRestoreModal" ${applying ? "disabled" : ""}>Close</button>`;
    } else {
      body = `
        <div class="staged-restore-flow">
          <span>1. Review</span><span>2. Snapshot this device</span><span>3. Restore team data</span><span>4. Undo if needed</span>
        </div>
        <p>This cloud workspace was saved ${escapeHtml(formatDate(importedAt))}. Before applying it, BCOffense will save this device’s canonical team workspace locally for 30 days.</p>
        <div class="staged-restore-metrics">${metrics}</div>
        <section class="staged-restore-changes">
          <strong>${changes.length ? `${changes.length} team-safe change${changes.length === 1 ? "" : "s"} detected` : "No team-safe differences detected"}</strong>
          ${changes.length ? `<ul>${visibleChanges}</ul>${moreChanges}` : "<p class=\"staged-restore-muted\">The cloud copy matches this device’s canonical team data.</p>"}
        </section>
        <p class="staged-restore-note">Only server-approved team fields can change. Diagrams and videos remain separately versioned in Cloudflare; browser-only state stays on this device.</p>`;
      actions = `
        <button type="button" class="btn custom-modal-btn custom-modal-cancel" data-action="closeStagedRestoreModal" ${applying ? "disabled" : ""}>Cancel</button>
        <button type="button" class="btn btn-primary custom-modal-btn" data-action="confirmStagedRestore" ${applying ? "disabled" : ""}>${applying ? "Saving safety snapshot…" : "Save Snapshot & Restore"}</button>`;
    }

    overlay.innerHTML = `
      <div class="custom-modal staged-restore-modal" role="document">
        <div class="custom-modal-header"><span class="custom-modal-icon">🛟</span><h2 class="custom-modal-title" tabindex="-1">${historyMode ? "Undo Device Recovery" : "Review Team Workspace Recovery"}</h2></div>
        <div class="custom-modal-body">${body}${error ? `<p class="staged-restore-error">${escapeHtml(error)}</p>` : ""}</div>
        <div class="custom-modal-actions">${actions}</div>
      </div>`;
    if (overlay.classList.contains("visible") &&
        (typeof getActiveLayerState !== "function" || getActiveLayerState()?.element === overlay)) {
      syncRestoreLayer(overlay);
    }
  }

  function open(remote, opts = {}) {
    if (activeRestore?.applying) {
      showToast("Device recovery is still in progress.", { type: "warning" });
      return Promise.resolve(false);
    }
    if (activeRestore) closeModal(false);
    const returnFocus = opts.returnFocus || document.activeElement;
    return new Promise(async (resolve) => {
      try {
        const scope = getScope();
        const sessionIdentity = getSessionIdentity();
        if (scope === "team:unknown" || !sessionIdentity) throw new Error("A team session is required for device recovery.");
        assertLocalWorkspaceTeam(scope);
        const incoming = canonicalWorkspace(remote?.backup || {});
        const validation = storageManager.validateBackup(incoming);
        if (!validation.valid) throw new Error(validation.errors.join(" "));
        const local = await captureLocalWorkspace();
        if (getScope() !== scope || getSessionIdentity() !== sessionIdentity) throw new Error("The team session changed. Reopen recovery for the current team.");
        assertLocalWorkspaceTeam(scope);
        if (activeRestore) return resolve(false);
        activeRestore = {
          resolve,
          remote: { ...remote, backup: incoming },
          opts,
          incoming,
          local,
          scope,
          sessionIdentity,
          changes: workspaceChanges(local, incoming),
          applying: false,
          snapshot: null,
          result: "",
          error: "",
          historyMode: false,
        };
        mountModal(returnFocus);
      } catch (err) {
        showToast(err.message || "Could not prepare the recovery preview.", { type: "error", duration: 6000 });
        resolve(false);
      }
    });
  }

  async function confirm() {
    const state = activeRestore;
    if (!state || state.applying || state.result) return false;
    state.applying = true;
    state.error = "";
    renderModal();
    let restored = false;
    let restoreAttempted = false;
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertWriterReady) => {
        const assertReady = () => {
          assertWriterReady();
          window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        };
        assertReady();
        if (getScope() !== state.scope || getSessionIdentity() !== state.sessionIdentity) throw new Error("The team session changed. Reopen recovery for the current team.");
        assertLocalWorkspaceTeam(state.scope);
        const local = await captureLocalWorkspace();
        assertReady();
        if (getScope() !== state.scope || getSessionIdentity() !== state.sessionIdentity) throw new Error("The team session changed. Reopen recovery for the current team.");
        assertLocalWorkspaceTeam(state.scope);
        if (workspaceChanges(state.local, local).length) {
          throw new Error("The device workspace changed since this preview. Close recovery and review it again.");
        }
        const snapshot = await saveSnapshot(local, {
          exportDate: state.remote?.summary?.exportDate,
          updatedAt: state.remote?.updatedAt,
        }, state.scope);
        state.snapshot = snapshot;
        assertReady();
        const current = await captureLocalWorkspace();
        assertReady();
        if (getScope() !== state.scope || getSessionIdentity() !== state.sessionIdentity) throw new Error("The team session changed. The safety snapshot was kept; no restore was attempted.");
        assertLocalWorkspaceTeam(state.scope);
        if (workspaceChanges(local, current).length) {
          throw new Error("The device workspace changed while saving the snapshot. Close recovery and review it again.");
        }
        restoreAttempted = true;
        restored = await window.applyCloudBackupImmediately(state.remote, {
          ...state.opts,
          confirm: false,
          staged: false,
          reload: false,
          notify: false,
          expectedLocalWorkspace: current,
          assertRestoreContext: () => {
            assertReady();
            if (getScope() !== state.scope || getSessionIdentity() !== state.sessionIdentity) {
              throw new Error("The team session changed during recovery.");
            }
            assertLocalWorkspaceTeam(state.scope);
          },
        });
        if (!restored) throw new Error("The workspace was not restored. Your safety snapshot is still available.");
        assertReady();
        await updateSnapshot(snapshot.id, { state: "applied", appliedAt: Date.now() });
        assertReady();
        state.applying = false;
        state.result = "applied";
        renderModal();
        return true;
      });
    } catch (err) {
      state.applying = false;
      if (["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code) && restoreAttempted) state.result = "uncertain";
      state.error = ["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code) && restoreAttempted
        ? "Recovery may have changed part of this device while workspace coordination was interrupted. Keep the safety snapshot and review this device before trying again."
        : restored
        ? `The workspace was restored, but the recovery snapshot status could not be updated: ${err.message}`
        : err.message || "Could not restore this device.";
      renderModal();
      return false;
    }
  }

  async function rollback() {
    const state = activeRestore;
    if (!state?.snapshot || state.applying || state.result === "rolled-back" || state.result === "uncertain") return false;
    state.applying = true;
    renderModal();
    let restored = false;
    let restoreAttempted = false;
    try {
      return await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertWriterReady) => {
        const assertReady = () => {
          assertWriterReady();
          window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        };
        assertReady();
        if (getScope() !== state.snapshot.scope || getScope() === "team:unknown" || getSessionIdentity() !== state.sessionIdentity) {
          throw new Error("The team session changed. Reopen recovery for the current team.");
        }
        assertLocalWorkspaceTeam(state.snapshot.scope);
        if (state.snapshot.purpose === "before-portable-import" &&
            Object.prototype.hasOwnProperty.call(state.snapshot, "restoreKeys") &&
            !Array.isArray(state.snapshot.restoreKeys)) {
          throw new Error("The backup import snapshot has an invalid field selection. No undo was attempted.");
        }
        const restoreKeys = state.snapshot.purpose === "before-portable-import" &&
          Array.isArray(state.snapshot.restoreKeys) ? state.snapshot.restoreKeys : null;
        if (restoreKeys && !restoreKeys.length) {
          throw new Error("This backup did not replace team fields. Imported diagrams cannot be undone from this snapshot.");
        }
        const snapshotSummary = storageManager.validateBackup(state.snapshot.workspace);
        if (!snapshotSummary.valid) throw new Error(snapshotSummary.errors.join(" "));
        const current = await captureLocalWorkspace();
        assertReady();
        if (getScope() !== state.snapshot.scope || getSessionIdentity() !== state.sessionIdentity) {
          throw new Error("The team session changed. No undo was attempted.");
        }
        assertLocalWorkspaceTeam(state.snapshot.scope);
        await saveSnapshot(current, { purpose: "before-undo" }, state.snapshot.scope, state.snapshot.id);
        assertReady();
        const checked = await captureLocalWorkspace();
        assertReady();
        if (getScope() !== state.snapshot.scope || getSessionIdentity() !== state.sessionIdentity) {
          throw new Error("The team session changed. The safety snapshot was kept; no undo was attempted.");
        }
        assertLocalWorkspaceTeam(state.snapshot.scope);
        if (workspaceChanges(current, checked).length) {
          throw new Error("The device workspace changed while saving the undo snapshot. Close recovery and review it again.");
        }
        restoreAttempted = true;
        restored = await window.applyCloudBackupImmediately({
          backup: state.snapshot.workspace,
          summary: {
            ...snapshotSummary,
            exportDate: state.snapshot.workspace.exportDate || "",
          },
          updatedAt: state.snapshot.createdAt ? new Date(state.snapshot.createdAt).toISOString() : "",
          size: 0,
        }, {
          confirm: false,
          staged: false,
          reload: false,
          notify: false,
          navigate: state.opts?.navigate,
          localRollback: true,
          ...(restoreKeys ? { restoreOnlyKeys: restoreKeys } : {}),
          expectedLocalWorkspace: checked,
          assertRestoreContext: () => {
            assertReady();
            if (getScope() !== state.snapshot.scope || getSessionIdentity() !== state.sessionIdentity) {
              throw new Error("The team session changed during undo.");
            }
            assertLocalWorkspaceTeam(state.snapshot.scope);
          },
        });
        if (!restored) throw new Error("The pre-recovery workspace could not be restored.");
        assertReady();
        await updateSnapshot(state.snapshot.id, { state: "rolled-back", rolledBackAt: Date.now() });
        assertReady();
        state.applying = false;
        state.result = "rolled-back";
        renderModal();
        return true;
      });
    } catch (err) {
      state.applying = false;
      if (["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code) && restoreAttempted) state.result = "uncertain";
      state.error = ["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code) && restoreAttempted
        ? "Undo may have changed part of this device while workspace coordination was interrupted. Keep the safety snapshot and review this device before trying again."
        : restored
        ? `The workspace was restored, but the undo snapshot status could not be updated: ${err.message}`
        : err.message || "Could not undo the restore.";
      renderModal();
      return false;
    }
  }

  async function openHistory(returnFocus = document.activeElement) {
    if (activeRestore) return;
    try {
      const scope = getScope();
      const sessionIdentity = getSessionIdentity();
      if (scope === "team:unknown" || !sessionIdentity) throw new Error("A team session is required for device recovery.");
      assertLocalWorkspaceTeam(scope);
      const snapshots = (await listSnapshots(scope)).filter((record) => record.state === "applied" || record.state === "created");
      if (getScope() !== scope || getSessionIdentity() !== sessionIdentity) throw new Error("The team session changed. Reopen recovery for the current team.");
      assertLocalWorkspaceTeam(scope);
      if (!snapshots.length) {
        showToast("No local recovery snapshot is available on this device.", { type: "info", duration: 4000 });
        return;
      }
      let snapshot = snapshots[0];
      if (activeRestore) return;
      if (snapshots.length > 1) {
        const selectedId = await showListPicker(
          "Choose a local snapshot to restore. The current workspace will be saved first.",
          snapshots.map((record) => ({
            label: `${record.purpose === "before-undo" ? "Before undo" : record.purpose === "before-portable-import" ? "Before backup import" : "Before recovery"} — ${formatDate(record.createdAt)}`,
            sublabel: `Available until ${formatDate(record.expiresAt)}`,
            value: record.id,
          })),
          { title: "Device recovery history", returnFocus },
        );
        if (getScope() !== scope || getSessionIdentity() !== sessionIdentity) {
          throw new Error("The team session changed. Reopen recovery for the current team.");
        }
        assertLocalWorkspaceTeam(scope);
        if (!selectedId) return;
        snapshot = (await listSnapshots(scope)).find((record) => record.id === selectedId &&
          (record.state === "applied" || record.state === "created"));
        if (getScope() !== scope || getSessionIdentity() !== sessionIdentity) {
          throw new Error("The team session changed. Reopen recovery for the current team.");
        }
        assertLocalWorkspaceTeam(scope);
        if (!snapshot) throw new Error("This recovery snapshot is no longer available on this device.");
      }
      if (activeRestore) return;
      activeRestore = {
        resolve: null,
        remote: null,
        opts: { navigate: returnFocus?.closest("#cloudSyncOverlay") ? false : undefined },
        incoming: snapshot.workspace,
        local: snapshot.workspace,
        changes: [],
        applying: false,
        snapshot,
        sessionIdentity,
        result: "",
        error: "",
        historyMode: true,
      };
      mountModal(returnFocus);
    } catch (err) {
      showToast(err.message || "Could not open recovery history.", { type: "error", duration: 6000 });
    }
  }

  window.stagedRestore = { open, listSnapshots, captureLocalWorkspace, savePortableImportSnapshot };
  window.openStagedRestorePreview = open;
  window.openStagedRestoreHistory = openHistory;
  window.confirmStagedRestore = confirm;
  window.rollbackStagedRestore = rollback;
  window.closeStagedRestoreModal = () => closeModal(false);
})();
