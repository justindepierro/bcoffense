// Shared journal access for the app and the inactive pre-shell admission prototype.
(function () {
  if (window.workspaceRecoveryLedger) {
    if (window.workspaceRecoveryLedger.protocolVersion !== 3 ||
        !window.workspaceRecoveryLedger.config ||
        typeof window.workspaceRecoveryLedger.open !== "function" ||
        typeof window.workspaceRecoveryLedger.recoveryPrefixes !== "function" ||
        typeof window.workspaceRecoveryLedger.isRecoveryKey !== "function" ||
        typeof window.workspaceRecoveryLedger.hasRecoveryRecords !== "function") {
      throw new Error("The workspace recovery journal version is incompatible. Reload before continuing.");
    }
    return;
  }

  const config = Object.freeze({
    dbName: window.workspaceScope?.databaseName("bcoffense-workspace-sync-ledger") || "bcoffense-workspace-sync-ledger",
    // The coach announcement is now authoritative here. Older app clients
    // must fail closed rather than publish a stale Local Storage value and
    // acknowledge the new journal entry.
    dbVersion: 2,
    pendingStore: "pendingWorkspaceSync",
    metadataStore: "metadata",
    legacyAnnouncementKey: "workspace-announcement-legacy-v1",
    transitionPrefix: "season-transition-v1:",
    importPrefix: "season-playbook-import-v1:",
    videoCopyPrefix: "season-video-copy-v1:",
    blockedEditorPrefix: "blocked-editor-evidence-v1:",
  });
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") {
      return Promise.reject(new Error("IndexedDB is not available for the pending team-sync journal."));
    }
    let request;
    try {
      request = indexedDB.open(config.dbName, config.dbVersion);
    } catch (error) {
      return Promise.reject(error);
    }
    let settled = false;
    let upgradeError;
    const pending = new Promise((resolve, reject) => {
      request.onupgradeneeded = (event) => {
        if (settled) {
          request.transaction.abort();
          return;
        }
        const db = request.result;
        if (!db.objectStoreNames.contains(config.pendingStore)) {
          db.createObjectStore(config.pendingStore, { keyPath: "teamId" });
        }
        if (!db.objectStoreNames.contains(config.metadataStore)) {
          db.createObjectStore(config.metadataStore, { keyPath: "key" });
        }
        if (event.oldVersion < 2) {
          try {
            // A managed coach may replace the generic browser fields before
            // editable staff return. Preserve the one pre-v2 ownership witness
            // before any such restore, without interpreting compressed data.
            const encodedAnnouncement = localStorage.getItem(window.workspaceScope?.key("motd") ?? "motd");
            if (encodedAnnouncement === null) return;
            const encodedSettings = localStorage.getItem(window.workspaceScope?.key("cloudSyncSettings") ?? "cloudSyncSettings");
            request.transaction.objectStore(config.metadataStore).add({
              key: config.legacyAnnouncementKey,
              encodedAnnouncement,
              encodedSettings,
            });
          } catch (error) {
            upgradeError = error;
            request.transaction.abort();
          }
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        db.onversionchange = () => {
          db.close();
          if (dbPromise === pending) dbPromise = null;
        };
        resolve(db);
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        if (dbPromise === pending) dbPromise = null;
        const error = new Error("The pending team-sync journal is blocked by another tab. Keep this device's data and close the other tab before retrying.");
        error.code = "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE";
        reject(error);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        if (dbPromise === pending) dbPromise = null;
        reject(upgradeError || request.error || new Error("Could not open the pending team-sync journal."));
      };
    });
    dbPromise = pending;
    return pending;
  }

  function recoveryPrefixes() {
    return [config.transitionPrefix, config.importPrefix, config.videoCopyPrefix, config.blockedEditorPrefix];
  }

  function isRecoveryKey(key) {
    return typeof key === "string" && recoveryPrefixes().some((prefix) => key.startsWith(prefix));
  }

  async function hasRecoveryRecords() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(config.metadataStore, "readonly");
      let found = false;
      const request = tx.objectStore(config.metadataStore).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (isRecoveryKey(cursor.key)) {
          found = true;
          return;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => reject(tx.error || new Error("Could not check season recovery."));
      tx.onabort = () => reject(tx.error || new Error("Could not check season recovery."));
    });
  }

  // Retained across document.open() so the pre-shell check and app share a connection.
  window.workspaceRecoveryLedger = Object.freeze({
    protocolVersion: 3, config, open, recoveryPrefixes, isRecoveryKey, hasRecoveryRecords,
  });
})();
