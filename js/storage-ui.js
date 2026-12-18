function createStorageProgressReporter(label) {
  let lastUpdate = 0;
  return (done, total) => {
    if (!total) return;
    const now = Date.now();
    if (done < total && now - lastUpdate < 600) return;
    lastUpdate = now;
    showToast(`${label}: ${done}/${total}`, {
      duration: done >= total ? 1200 : 1800,
    });
  };
}

function getBackupControlReturnFocus(trigger) {
  if (!trigger) return document.activeElement;
  if (trigger.closest("#pbActionSheet")) return document.getElementById("pbActionSheetToggle");
  return trigger.closest(".tool-menu-wrap")?.querySelector("[data-action='toggleParentOpen']") || trigger;
}

const _backupFileReturnFocus = new WeakMap();

function chooseBackupFile(inputId, trigger) {
  if (getCurrentAuthUser()?.role !== "admin") return;
  const input = document.getElementById(inputId);
  if (!input) return;
  const returnFocus = getBackupControlReturnFocus(trigger);
  _backupFileReturnFocus.set(input, returnFocus);
  returnFocus?.focus({ preventScroll: true });
  input.click();
}

// Portable backup checksums detect file damage. They do not authenticate
// the author. Validate the normal restore schema and permissions separately.
async function portableBackupManifest(backup) {
  const records = [];
  for (const key of Object.keys(backup).sort()) {
    if (key === "backupManifest" || backup[key] === undefined) continue;
    const bytes = new TextEncoder().encode(JSON.stringify(backup[key]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    records.push({ key, bytes: bytes.length, sha256 });
  }
  return { version: 1, diagrams: Object.hasOwn(backup, "playImages") ? "included" : "excluded", records };
}

async function verifyPortableBackupManifest(backup) {
  if (!Object.hasOwn(backup, "backupManifest")) return; // Legacy exports
  const expected = await portableBackupManifest(backup);
  if (JSON.stringify(expected) !== JSON.stringify(backup.backupManifest)) {
    throw new Error("Backup integrity check failed. No changes were made. Use the original export or another verified copy.");
  }
}

async function exportCompleteBackup(trigger) {
  const user = getCurrentAuthUser();
  if (user?.role !== "admin") return false;
  const returnFocus = getBackupControlReturnFocus(trigger);
  let backup;
  let itemCount;
  let imageCount;
  let imageWarning = "\nLocal diagrams were unavailable and are excluded.";

  try {
    backup = await storageManager.getAllData({ requireReliableRead: true });
    if (getCurrentAuthUser() !== user) throw new Error("The account changed during export.");
    if (typeof window.playImages?.exportAll === "function") {
      try {
        showToast("Preparing workspace backup...", { duration: 1200 });
        backup.playImages = await window.playImages.exportAll({
          requireReliableRead: true,
          onProgress: createStorageProgressReporter("Exporting play images"),
        });
        imageWarning = "";
      } catch (err) {
        console.warn("Image backup export failed:", err);
        imageWarning = "\nLocal diagrams could not be read and are excluded.";
      }
    }
    if (getCurrentAuthUser() !== user || window.workspaceScope?.navigating) {
      throw new Error("The account or workspace changed during export.");
    }
    const validation = storageManager.validateBackup(backup);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    ({ itemCount, imageCount } = validation);
    backup.backupManifest = await portableBackupManifest(backup);
    if (getCurrentAuthUser() !== user || window.workspaceScope?.navigating) throw new Error("The workspace changed during verification.");
  } catch (err) {
    console.error("Workspace backup export stopped:", err);
    showModal("The workspace backup could not be verified. Check this device and try again.", {
      title: "Backup Export Stopped",
      icon: "❌",
      returnFocus,
    });
    return false;
  }

  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;

  const date = new Date().toISOString().split("T")[0];
  a.download = `bcoffense-workspace-backup-${date}.json`;

  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  const backupSize = storageManager.formatBytes(blob.size);
  showModal(
    `Workspace backup exported.\n\nBackup size: ${backupSize}\nWorkspace records: ${itemCount}${imageWarning || `\nLocal diagrams: ${imageCount}`}\nCloud video, accounts, drafts, and pending uploads are outside this export.`,
    { title: "Workspace Backup Exported", icon: "✅", returnFocus },
  );
  return true;
}

let _storageBackupImportInProgress = false;

async function importCompleteBackup(event) {
  const input = event.target;
  const file = input.files[0];
  const returnFocus = _backupFileReturnFocus.get(input) || document.activeElement;
  _backupFileReturnFocus.delete(input);
  if (!file) return;
  input.value = "";
  if (_storageBackupImportInProgress) {
    showToast("A backup import is already in progress.", { type: "warning" });
    return;
  }
  _storageBackupImportInProgress = true;
  let restored = false;
  let restoreAttempted = false;
  let identityInvalidationAttempted = false;
  let recoverySnapshotSaved = false;
  try {
    const successMessage = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
      const user = getCurrentAuthUser();
      const session = JSON.stringify([user?.teamId, user?.d1UserId, user?.username, user?.role, user?.loginAt, user?.expiresAt]);
      const currentPlays = JSON.stringify(plays);
      const playRefs = plays.slice();
      const settingsKey = _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS);
      let expectedSettings;
      const assertSession = () => {
        assertReady();
        window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        const current = getCurrentAuthUser();
        if (JSON.stringify([current?.teamId, current?.d1UserId, current?.username, current?.role, current?.loginAt, current?.expiresAt]) !== session) {
          throw new Error("The session changed during import. Review this device before trying again.");
        }
      };
      const assertContext = () => {
        assertSession();
        if ((typeof scriptDirty !== "undefined" && scriptDirty) ||
            (typeof wristbandDirty !== "undefined" && wristbandDirty) ||
            (typeof hasUnsavedPlaybookCleanup === "function" && hasUnsavedPlaybookCleanup())) {
          throw new Error("Save or finish the unsaved script, wristband, or playbook cleanup before importing a backup.");
        }
        if ((typeof _playEditorBaseSnapshot !== "undefined" && _playEditorBaseSnapshot !== null) ||
            (typeof _playEditorSaving !== "undefined" && _playEditorSaving) ||
            (typeof tendenciesCurrentPlay !== "undefined" && tendenciesCurrentPlay !== null)) {
          throw new Error("Save or close the open play editor or scouting play before importing a backup.");
        }
        if (JSON.stringify(plays) !== currentPlays ||
            plays.length !== playRefs.length || plays.some((play, index) => play !== playRefs[index])) {
          throw new Error("The open playbook changed during import. Review this device before trying again.");
        }
        if (expectedSettings !== undefined && localStorage.getItem(settingsKey) !== expectedSettings) {
          throw new Error("The device's cloud sync settings changed during import. Review them before trying again.");
        }
      };
      assertContext();
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error("The backup file could not be read."));
        reader.onabort = () => reject(new Error("Reading the backup file was interrupted."));
        reader.readAsText(file);
      });
      const backup = safeJSONParse(text, null);
      assertContext();
      if (!backup) throw new Error("Invalid JSON");
      const validation = storageManager.validateBackup(backup);
      if (!validation.valid) {
        throw new Error(validation.errors.join(" "));
      }

      await verifyPortableBackupManifest(backup);
      assertContext();
      const portableBackup = { ...backup };
      delete portableBackup.backupManifest;
      const excludedFields = [...TEAM_BACKUP_EXCLUDED_KEYS].filter((key) =>
        Object.prototype.hasOwnProperty.call(portableBackup, key) && portableBackup[key] !== undefined,
      );
      excludedFields.forEach((key) => { delete portableBackup[key]; });
      const portableValidation = storageManager.validateBackup(portableBackup);
      if (!portableValidation.valid) {
        if (excludedFields.length && !portableValidation.itemCount && !portableValidation.imageCount) {
          throw new Error("This file has no importable team data. It contains device-specific fields that cannot be imported automatically. Keep the original file for review.");
        }
        throw new Error(`${portableValidation.errors.join(" ")}${excludedFields.length ? " This file contains device-specific fields that cannot be imported automatically. Keep the original file for review." : ""}`);
      }
      expectedSettings = localStorage.getItem(settingsKey);
      const baseline = await storageManager.captureRestoreBaseline(portableBackup);
      assertContext();
      const confirmed = await storageManager.confirmBackupRestore(portableBackup,
        `Save your work and close other app tabs before continuing. This import cannot detect unsaved work in other tabs. A local team-workspace recovery snapshot will be saved before importing; it excludes diagrams, drafts, queues, and device settings and is not a complete backup. Existing diagrams will be kept; only missing diagrams will be imported. The backup's season and cloud sync identity cannot be verified. Existing cloud sync settings are kept, but the device's season and revision markers will be cleared. Review the restored work before publishing.${excludedFields.length ? `\n\nDevice-specific fields in this file will not be imported: ${excludedFields.join(", ")}. Keep the original backup file for review.` : ""}`,
        { danger: true, returnFocus });
      assertReady();
      if (!confirmed) return null;
      if (typeof window.workspaceSync?.withTeamWorkspaceWriteLock !== "function") {
        throw new Error("Team update coordination is unavailable. Backup import is paused; keep this device's data.");
      }
      const result = await window.workspaceSync.withTeamWorkspaceWriteLock(async () => {
        assertContext();
        if (typeof window.stagedRestore?.savePortableImportSnapshot !== "function") {
          throw new Error("Device recovery snapshots are unavailable. No import was attempted.");
        }
        await window.stagedRestore.savePortableImportSnapshot(portableBackup, baseline, assertContext);
        recoverySnapshotSaved = true;
        assertContext();
        restoreAttempted = true;
        if (!(await storageManager.restoreAllData(portableBackup, {
          confirmOverwrite: false,
          expectedLocalWorkspace: baseline,
          assertRestoreContext: assertContext,
          beforeGuardedRestore: () => {
            assertContext();
            const settings = storageManager.get(settingsKey, {}, { throwOnError: true });
            if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
              throw new Error("The device's cloud sync settings are invalid. No restore was attempted.");
            }
            identityInvalidationAttempted = true;
            if (!storageManager.set(settingsKey, {
              ...settings,
              workspaceSeasonOrigin: null,
              lastWorkspaceRevision: "",
            }, { skipCloudAutoPush: true })) {
              throw new Error("The device's season and revision identity could not be cleared. No workspace restore was attempted.");
            }
            const updated = storageManager.get(settingsKey, null, { throwOnError: true });
            if (!updated || updated.workspaceSeasonOrigin !== null || updated.lastWorkspaceRevision !== "") {
              throw new Error("The device's season and revision identity could not be verified. No workspace restore was attempted.");
            }
            expectedSettings = localStorage.getItem(settingsKey);
          },
        }))) throw new Error("The backup was not restored.");
        restored = true;
        assertContext();
        let restoredImages = 0;
        let preservedImages = 0;
        let imageWarning = "";
        if (Object.prototype.hasOwnProperty.call(backup, "playImages")) {
          if (window.playImages && typeof window.playImages.importAll === "function") {
            try {
              restoredImages = await window.playImages.importAll(backup.playImages || {}, {
                preserveExisting: true,
                assertContext,
                onPreserved: (count) => { preservedImages = count; },
                onProgress: createStorageProgressReporter("Restoring play images"),
              });
            } catch (err) {
              if (["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code)) throw err;
              console.warn("Image backup import failed:", err);
              imageWarning = "\nPlay images could not be restored.";
            }
          } else {
            imageWarning = "\nPlay image storage is not available in this browser.";
          }
        }
        assertContext();
        await reloadAppFromStorage();
        assertSession();
        return { restoredImages, preservedImages, imageWarning };
      });
      assertReady();
      return `Backup restored successfully!${result.restoredImages ? `\nImages imported: ${result.restoredImages}` : ""}${result.preservedImages ? `\nExisting images kept without comparison: ${result.preservedImages}` : ""}${result.imageWarning}${excludedFields.length ? `\nDevice-specific fields not imported: ${excludedFields.join(", ")}. Keep the original backup file for review.` : ""}\nA local team-workspace snapshot is available in Recovery Tools; it does not include diagrams, drafts, queues, or device settings.\nWorkspace updated. Its season and sync identity is unverified; review it before publishing.`;
    });
    if (successMessage === null) return;
    await showModal(successMessage, {
      title: "Restored",
      icon: "✅",
      returnFocus,
    });
  } catch (err) {
    console.error("Backup import failed:", err);
    const message = ["BC_TAB_LOCK_LOST", "BC_TAB_WRITE_CONFLICT"].includes(err?.code) && restoreAttempted
      ? "The import may have changed part of this device while workspace coordination was interrupted. Review this device before trying again."
      : err.message;
    await showModal(`${restored ? "The workspace was restored, but follow-up processing failed: " : "Backup import stopped: "}${message}${identityInvalidationAttempted && !restored ? "\n\nThe device's season and revision identity may have changed; review its sync status." : ""}${recoverySnapshotSaved ? "\n\nA local team-workspace snapshot is available in Recovery Tools. It does not include diagrams, drafts, queues, or device settings." : ""}`, {
      title: "Import Error",
      icon: "❌",
      returnFocus,
    });
  } finally {
    _storageBackupImportInProgress = false;
  }
}

async function showStorageInfo() {
  const info = storageManager.getStorageInfo();
  let imageStats = null;
  if (window.playImages && typeof window.playImages.stats === "function") {
    try {
      imageStats = await window.playImages.stats();
    } catch (err) {
      console.warn("Image storage stats failed:", err);
    }
  }

  const friendlyNames = {
    playbook: "Playbook",
    savedScripts: "Saved Scripts",
    savedWristbands: "Saved Wristbands",
    wristbandTemplates: "Wristband Templates",
    sortPresets: "Sort Presets",
    customSortOrders: "Custom Sort Orders",
    scriptCustomSortOrders: "Script Sort Orders",
    periodTemplates: "Period Templates",
    scriptTemplates: "Script Templates",
    callSheet: "Call Sheet",
    callSheetSettings: "Call Sheet Settings",
    callSheetTemplates: "Call Sheet Templates",
    columnVisibility: "Column Visibility",
    playbookState: "Playbook Filter State",
    scriptDisplayOptions: "Script Display Options",
    scriptDraft: "Script Autosave Draft",
    wristbandDraft: "Wristband Autosave Draft",
    gamePlanTemplates: "Game Plan Templates",
    installationTemplates: "Installation Templates",
    callSheetDisplayOptions: "Call Sheet Display Options",
    callSheetDisplayPresets: "Call Sheet Display Presets",
    callSheetDraft: "Call Sheet Autosave Draft",
    callSheetSnapshots: "Call Sheet Snapshots",
    callSheetNotes: "Call Sheet Notes",
    callSheetTargets: "Call Sheet Targets",
    defensiveTendencies: "Defensive Tendencies",
    tendenciesDraft: "Tendencies Autosave Draft",
    tendenciesSettings: "Tendencies Settings",
    gameWeek: "Game Week",
    gameWeekArchive: "Game Week Archive",
    gamePlanBoards: "Game Plan Boards",
    gamePlanSnapshots: "Game Plan Snapshots",
    gamePlanTags: "Game Plan Tags",
    playCollections: "Play Collections",
    teamRoster: "Team Roster",
    teamPersonnelPackages: "Personnel Packages",
    teamSwapGroups: "Team Swap Groups",
    playerReady: "Player Readiness",
    playerPortalBranding: "Player Portal Branding",
    tendenciesReports: "Tendency Reports",
    cloudSyncSettings: "Cloud Sync Settings",
  };

  const counts = {};
  try {
    const playbook = await storageManager.getPlaybook();
    counts.playbook = Array.isArray(playbook) ? playbook.length : 0;

    const scripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
    counts.savedScripts = Array.isArray(scripts)
      ? scripts.length
      : Object.keys(scripts).length;

    const wristbands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    counts.savedWristbands = Array.isArray(wristbands) ? wristbands.length : 0;

    const wristbandTemplates = storageManager.get(STORAGE_KEYS.WRISTBAND_TEMPLATES, []);
    counts.wristbandTemplates = Array.isArray(wristbandTemplates)
      ? wristbandTemplates.length
      : 0;

    const presets = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {});
    counts.sortPresets =
      typeof presets === "object" ? Object.keys(presets).length : 0;

    const templates = storageManager.get(STORAGE_KEYS.PERIOD_TEMPLATES, []);
    counts.periodTemplates = Array.isArray(templates) ? templates.length : 0;

    const scriptTemplates = storageManager.get(STORAGE_KEYS.SCRIPT_TEMPLATES, []);
    counts.scriptTemplates = Array.isArray(scriptTemplates)
      ? scriptTemplates.length
      : 0;

    const callSheetTemplates = storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES, []);
    counts.callSheetTemplates = Array.isArray(callSheetTemplates)
      ? callSheetTemplates.length
      : 0;

    const gamePlanTemplates = storageManager.get(STORAGE_KEYS.GAME_PLAN_TEMPLATES, []);
    counts.gamePlanTemplates = Array.isArray(gamePlanTemplates)
      ? gamePlanTemplates.length
      : 0;

    const installationTemplates = storageManager.get(
      STORAGE_KEYS.INSTALLATION_TEMPLATES,
      [],
    );
    counts.installationTemplates = Array.isArray(installationTemplates)
      ? installationTemplates.length
      : 0;
  } catch (err) {
    console.warn("Storage item counts could not be loaded:", err);
  }

  let itemsHtml = "";
  if (info.playbookIDBBytes > 0) {
    itemsHtml += `<tr><td class="si-td">Playbook (IndexedDB)${counts.playbook !== undefined ? ` (${escapeHtml(String(counts.playbook))} plays)` : ""}</td><td class="si-td si-td-right">${escapeHtml(info.playbookIDBFormatted)}</td></tr>`;
  }
  Object.entries(info.itemSizes)
    .sort((a, b) => b[1] - a[1])
    .forEach(([key, size]) => {
    const name = friendlyNames[key] || key;
    const sizeStr = storageManager.formatBytes(size);
    const countStr = counts[key] !== undefined ? ` (${counts[key]} items)` : "";
    itemsHtml += `<tr><td class="si-td">${escapeHtml(name)}${escapeHtml(countStr)}</td><td class="si-td si-td-right">${escapeHtml(sizeStr)}</td></tr>`;
    });
  if (imageStats && imageStats.count > 0) {
    itemsHtml += `<tr><td class="si-td">Play Images (${imageStats.count} images)</td><td class="si-td si-td-right">${escapeHtml(imageStats.totalSizeFormatted)}</td></tr>`;
  }

  const pressureClass =
    info.warningLevel === "danger"
      ? "si-pressure-danger"
      : info.warningLevel === "warning"
        ? "si-pressure-warning"
        : "si-pressure-ok";
  const pressureText =
    info.warningLevel === "danger"
      ? "Storage is almost full. Export a backup and clear old data soon."
      : info.warningLevel === "warning"
        ? "Storage is getting full. Export a backup before adding more data."
        : "Storage pressure looks normal.";

  const durable = typeof getDurableStorageStatus === "function" ? getDurableStorageStatus() : { state: "unknown" };
  const durableText = durable.state === "persistent"
    ? "This browser has agreed to keep your saved data, including diagrams and videos waiting to upload."
    : durable.state === "best-effort"
      ? "This browser may clear saved data if the device runs low on space or the site is unused for a while. Add BCOffense to your Home Screen (iPad) and keep backups."
      : durable.state === "unsupported"
        ? "This browser cannot guarantee saved data is kept. Keep regular backups."
        : "";

  const body = `
    <div class="si-summary">
      <strong>Local Save Space Used:</strong> ${escapeHtml(info.totalSizeFormatted)}
      <div class="si-hint">Estimated localStorage budget: ${escapeHtml(info.estimatedQuotaFormatted)}</div>
      <div class="si-pressure ${pressureClass}">${escapeHtml(pressureText)}</div>
      ${durableText ? `<div class="si-hint">${escapeHtml(durableText)}</div>` : ""}
    </div>
    <table class="si-table">
      <thead><tr class="si-thead-row"><th class="si-th">Data Type</th><th class="si-th si-th-right">Size</th></tr></thead>
      <tbody>${itemsHtml || '<tr><td colspan="2" class="si-empty">No data stored</td></tr>'}</tbody>
    </table>
    <div class="si-actions">
      <button id="siOptimizeBtn" class="btn">🧹 Optimize Storage</button>
      <button id="siExportBtn" class="btn btn-primary">📥 Export Backup</button>
      <button id="siClearBtn" class="btn btn-danger">🗑️ Clear All Data</button>
    </div>`;

  showModal(body, { title: "💾 Storage Information", confirmText: "Close" });

  setTimeout(() => {
    document.getElementById("siOptimizeBtn")?.addEventListener("click", () => {
      const result = storageManager.compactLocalStorage({ removeExpiredDrafts: true });
      const details = [];
      if (result.savedBytes > 0) details.push(`freed ${result.savedFormatted}`);
      if (result.removedDrafts > 0) {
        details.push(`removed ${result.removedDrafts} expired draft${result.removedDrafts === 1 ? "" : "s"}`);
      }
      showToast(
        details.length ? `Storage optimized: ${details.join(", ")}.` : "Storage is already optimized.",
        { type: "success", duration: 3500 },
      );
      document.querySelector(".custom-modal-overlay")?.remove();
      showStorageInfo();
    });
    document
      .getElementById("siExportBtn")
      ?.addEventListener("click", () => exportBackup());
    document.getElementById("siClearBtn")?.addEventListener("click", async () => {
      try {
        const cleared = await storageManager.clearAll();
        if (cleared) location.reload();
      } catch (error) {
        console.error("Clear All was interrupted:", error);
        showToast("Clear All was interrupted. Data may be partially cleared; keep this device and review it before continuing.", {
          type: "error", duration: 9000,
        });
      }
    });
  }, 0);
}
