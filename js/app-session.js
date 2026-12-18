// App session state helpers: draft restore gating, dirty flags, and unload protection.

let scriptDirty = false;
let scriptEditorRevision = 0;
let wristbandDirty = false;
let blockedArtifactReviewAuthGeneration = 0;
const blockedEditorCaptureQueues = new Map();
const blockedEditorCaptureTimers = new Map();
const BLOCKED_EDITOR_AUTO_CAPTURE_ENABLED = false;
const BLOCKED_EDITOR_CAPTURE_DEBOUNCE_MS = 1000;
const BLOCKED_EDITOR_CAPTURE_MAX_HOLD_MS = 5000;
let callSheetCaptureStartedAt = 0;
const draftRestoreChecksRun = new Set();
const draftRestoreChecksPending = new Set();

// Legacy per-tab drafts were allowed to overwrite the current primary record
// during normal startup. Recovery must be an explicit review operation, never
// an automatic prompt that competes with today's saved workspace.
const LEGACY_DRAFT_AUTO_RESTORE_ENABLED = false;

// These records predate the current save/publish lifecycle. They are kept
// only as quarantined evidence until a coach reviews or discards them; they
// must never be applied by startup, tab navigation, or an autosave callback.
const LEGACY_RECOVERY_DRAFTS = [
  { key: "SCRIPT_DRAFT", label: "Practice Script", icon: "📋" },
  { key: "WRISTBAND_DRAFT", label: "Wristband", icon: "🃏" },
  { key: "CALLSHEET_DRAFT", label: "Call Sheet", icon: "📞" },
  { key: "TENDENCIES_DRAFT", label: "Opponent Scout", icon: "📊" },
];

function legacyRecoveryDraftSummary(key, draft) {
  if (key === "SCRIPT_DRAFT") {
    const plays = Array.isArray(draft?.plays)
      ? draft.plays.filter((item) => !item?.isSeparator).length
      : 0;
    return `${plays} play${plays === 1 ? "" : "s"}${draft?.name ? ` · ${draft.name}` : ""}`;
  }
  if (key === "WRISTBAND_DRAFT") {
    const cards = Array.isArray(draft?.cards) ? draft.cards : [];
    const plays = cards.reduce((total, card) => total + (Array.isArray(card?.data)
      ? card.data.filter((play) => play !== null).length
      : 0), 0);
    return `${plays} play${plays === 1 ? "" : "s"} across ${cards.length} card${cards.length === 1 ? "" : "s"}`;
  }
  if (key === "CALLSHEET_DRAFT") {
    const categories = Object.values(draft?.callSheet || {}).filter((bucket) =>
      Array.isArray(bucket?.left) || Array.isArray(bucket?.right),
    );
    const indexCards = Array.isArray(draft?.settings?.indexCards)
      ? draft.settings.indexCards.length
      : 0;
    return `${categories.length} category record${categories.length === 1 ? "" : "s"}${indexCards ? ` · ${indexCards} index card${indexCards === 1 ? "" : "s"}` : ""}`;
  }
  if (key === "TENDENCIES_DRAFT") {
    const filled = Object.values(draft?.play || {}).filter((value) =>
      typeof value === "string" ? value.trim() : Boolean(value),
    ).length;
    return `${filled} filled field${filled === 1 ? "" : "s"}`;
  }
  return "Legacy browser draft";
}

function getLegacyRecoveryCandidates() {
  if (typeof storageManager === "undefined" || typeof STORAGE_KEYS === "undefined") return [];
  return LEGACY_RECOVERY_DRAFTS.map((entry) => {
    const storageKey = STORAGE_KEYS[entry.key];
    const draft = storageKey ? storageManager.get(storageKey, null) : null;
    if (!draft || typeof draft !== "object" || !getDraftTimestamp(draft)) return null;
    return {
      ...entry,
      storageKey,
      draft,
      expired: isDraftExpired(draft),
      savedAt: formatDraftSavedAt(draft, undefined, {
        fallback: "unknown time",
        formatOptions: { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" },
      }),
      summary: legacyRecoveryDraftSummary(entry.key, draft),
    };
  }).filter(Boolean);
}

function closeRecoveryCenter(options) {
  const overlay = document.getElementById("recoveryCenterOverlay");
  if (!overlay) return;
  closeLayer(overlay, options);
  overlay.remove();
}

function discardLegacyRecoveryCandidate(key) {
  const candidate = getLegacyRecoveryCandidates().find((item) => item.key === key);
  if (!candidate) return;
  discardDraftData(candidate.storageKey);
  openRecoveryCenter();
  if (typeof showToast === "function") showToast(`${candidate.label} legacy draft discarded.`, { type: "success" });
}

function discardAllLegacyRecoveryCandidates() {
  const candidates = getLegacyRecoveryCandidates();
  candidates.forEach((candidate) => discardDraftData(candidate.storageKey));
  openRecoveryCenter();
  if (typeof showToast === "function") showToast("Legacy recovery drafts discarded.", { type: "success" });
}

function openRecoveryCenter(trigger) {
  const active = getActiveLayerState();
  const returnFocus = active?.id === "recoveryCenterOverlay" ? active.returnFocus : trigger;
  closeRecoveryCenter({ returnFocus: false });
  const candidates = getLegacyRecoveryCandidates();
  const overlay = document.createElement("div");
  overlay.id = "recoveryCenterOverlay";
  overlay.className = "custom-modal-overlay visible";
  overlay.setAttribute("data-action", "closeRecoveryCenterOverlay");
  const candidateMarkup = candidates.length
    ? candidates.map((candidate) => `
      <article class="cloud-sync-flow-card" style="align-items:flex-start; gap:6px;">
        <span>${candidate.icon} ${escapeHtml(candidate.label)}</span>
        <strong>${escapeHtml(candidate.summary)}</strong>
        <small>Saved locally ${escapeHtml(candidate.savedAt)}${candidate.expired ? " · older than the 24-hour recovery window" : ""}</small>
        <small>This is a legacy browser-only snapshot. It is quarantined and cannot overwrite the current workspace.</small>
        <button type="button" class="btn btn-secondary custom-modal-btn" data-action="discardLegacyRecoveryCandidate" data-arg="${escapeHtml(candidate.key)}">Discard this draft</button>
      </article>
    `).join("")
    : `<div class="cloud-sync-modal-status cloud-sync-modal-status-info">No legacy recovery drafts are stored on this device.</div>`;
  overlay.innerHTML = `
    <div class="custom-modal custom-modal-wide cloud-sync-modal" role="dialog" aria-modal="true" aria-labelledby="recoveryCenterTitle">
      <div class="custom-modal-header"><span class="custom-modal-icon">🛟</span><h3 class="custom-modal-title" id="recoveryCenterTitle">Review Legacy Recovery</h3></div>
      <div class="custom-modal-body cloud-sync-body">
        <p>These are old, device-only draft records from the retired per-tab recovery system. They do not have a trusted base revision, so restoring one could replace newer work.</p>
        <p class="cloud-sync-warning">Review or discard these drafts here. Use saved libraries and immutable cloud history to recover current work. Cloud Index Card recovery is temporarily paused.</p>
        <div class="cloud-sync-flow-grid" aria-label="Legacy recovery candidates">${candidateMarkup}</div>
      </div>
      <div class="custom-modal-actions cloud-sync-actions">
        <button type="button" class="btn custom-modal-btn custom-modal-cancel" data-action="closeRecoveryCenter">Close</button>
        ${candidates.length ? '<button type="button" class="btn btn-secondary custom-modal-btn" data-action="discardAllLegacyRecoveryCandidates">Discard all legacy drafts</button>' : ""}
      </div>
    </div>`;
  document.body.appendChild(overlay);
  openLayer(overlay, {
    exclusive: false,
    initialFocus: '[data-action="closeRecoveryCenter"]',
    returnFocus,
    scrollElement: overlay.querySelector(".cloud-sync-body"),
    onEscape: () => closeRecoveryCenter(),
  });
}

function runDraftRestoreCheckForTab(tabName) {
  if (!LEGACY_DRAFT_AUTO_RESTORE_ENABLED) {
    draftRestoreChecksRun.add(tabName);
    return;
  }

  const tabDraftCheckMap = {
    script: window.checkScriptDraft,
    wristband: window.checkWristbandDraft,
    callsheet: window.checkCallSheetDraft,
    tendencies: window.checkTendenciesDraft,
  };

  const draftCheck = tabDraftCheckMap[tabName];
  if (typeof draftCheck !== "function") return;
  if (
    draftRestoreChecksRun.has(tabName) ||
    draftRestoreChecksPending.has(tabName)
  ) {
    return;
  }

  draftRestoreChecksPending.add(tabName);
  Promise.resolve()
    .then(() => draftCheck())
    .catch((err) => {
      console.error(`draft restore check failed for ${tabName}:`, err);
    })
    .finally(() => {
      draftRestoreChecksPending.delete(tabName);
      draftRestoreChecksRun.add(tabName);
    });
}

function markScriptDirty() {
  scriptEditorRevision += 1;
  scriptDirty = true;
  updateSaveStatus("unsaved", "script");
  if (typeof updateScriptArtifactStatus === "function") updateScriptArtifactStatus();
  scheduleLocalEditorCopy("script");
  _sessionScheduleBlockedEditorCapture("script");
}

function markScriptClean() {
  scriptEditorRevision += 1;
  scriptDirty = false;
  finishLocalEditorCopy("script");
  updateSaveStatus("saved", "script");
  if (typeof updateScriptArtifactStatus === "function") updateScriptArtifactStatus();
}

function markWristbandDirty() {
  wristbandDirty = true;
  updateSaveStatus("unsaved", "wristband");
  if (typeof updateWristbandSaveChrome === "function") {
    updateWristbandSaveChrome();
  }
  scheduleLocalEditorCopy("wristband");
  _sessionScheduleBlockedEditorCapture("wristband");
}

function markWristbandClean() {
  wristbandDirty = false;
  finishLocalEditorCopy("wristband");
  updateSaveStatus("saved", "wristband");
  if (typeof updateWristbandSaveChrome === "function") {
    updateWristbandSaveChrome();
  }
}

// Script and Wristband editor state is intentionally browser-local, but its
// dirty flags are only meaningful for the authenticated workspace that set
// them.  A secure account transition already resets the sync queue; clear
// these volatile flags as well so Team B never inherits Team A's save warning
// while its own workspace is being hydrated.
window.addEventListener("bc-auth-context-changed", () => {
  blockedArtifactReviewAuthGeneration += 1;
  callSheetCaptureStartedAt = 0;
  if (blockedEditorCaptureTimers.size) {
    blockedEditorCaptureTimers.forEach((state) => clearTimeout(state.timer));
    blockedEditorCaptureTimers.clear();
    console.warn("An account change cancelled a pending blocked editor capture. Keep the previous device and review its work.");
    showToast("An account change interrupted recovery capture. Previous unsaved work may not have been recorded; keep this device.", { type: "error", persistent: true });
  }
  // A debounce belongs to the prior authenticated workspace. Never let its
  // callback write after a shared-device account or team transition.
  if (typeof resetActiveScriptIdentity === "function") resetActiveScriptIdentity();
  if (typeof resetActiveWristbandIdentity === "function") resetActiveWristbandIdentity();
  scriptEditorRevision += 1;
  scriptDirty = false;
  wristbandDirty = false;
});

document.addEventListener("workspace-tab-lease-lost", () => {
  _sessionScheduleBlockedEditorCapture("script");
  _sessionScheduleBlockedEditorCapture("wristband");
});

function _sessionDownloadBlockedEditorCopy(file, filename) {
  const text = typeof file === "string" ? file : JSON.stringify(file, null, 2);
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function _sessionBlockedEditorSnapshot(source) {
  if (source === "callsheet") {
    if (!hasUnsavedCallSheetWrites()) throw new Error("There are no unsaved Call Sheet writes.");
    const records = JSON.parse(JSON.stringify(Object.fromEntries(_csFailedWrites)));
    return storageManager.cloneBlockedEditorData({ records });
  }
  if (source !== "script" && source !== "wristband") {
    throw new Error("A practice script, wristband, or Call Sheet is required.");
  }
  if (!window.workspaceTabCoordinator.hasBlockedWorkspaceWrites() ||
      !(source === "script" ? scriptDirty : wristbandDirty)) {
    throw new Error("There is no blocked unsaved work in this editor.");
  }
  if (source === "script") {
    const plays = storageManager.cloneBlockedEditorData(script);
    return storageManager.cloneBlockedEditorData({
      activeSaveId: activeScriptSaveId,
      name: document.getElementById("scriptName")?.value || "",
      date: document.getElementById("scriptDate")?.value || "",
      plays,
      workspace: getScriptWorkspaceState(),
    });
  }
  const record = buildWristbandSaveRecord(activeWristbandTitle, { clone: storageManager.cloneBlockedEditorData });
  delete record.id;
  delete record.savedAt;
  return storageManager.cloneBlockedEditorData({ activeSaveId: activeWristbandSaveId, ...record });
}

// Inactive capture entry point: callers must treat the returned copy as a
// snapshot, not confirmation that subsequent edits have been preserved.
async function captureBlockedEditorEvidence(source) {
  return storageManager.appendBlockedEditorEvidence(source, _sessionBlockedEditorSnapshot(source));
}

function _sessionBlockedCaptureOwner() {
  const user = window.getCurrentAuthUser();
  return {
    user,
    teamId: String(user?.teamId || "").trim(),
    actorId: String(user?.d1UserId || user?.username || "").trim(),
    role: user?.role,
    generation: blockedArtifactReviewAuthGeneration,
  };
}

function _sessionAssertBlockedCaptureOwner(owner) {
  const current = _sessionBlockedCaptureOwner();
  if (!owner.user || !owner.teamId || !owner.actorId || !["admin", "coach"].includes(owner.role) ||
      current.user !== owner.user || current.teamId !== owner.teamId || current.actorId !== owner.actorId ||
      current.role !== owner.role || current.generation !== owner.generation) {
    throw new Error("The signed-in account changed before blocked editor capture completed. Keep this tab open.");
  }
}

async function _sessionRunBlockedCapture(source, queue, task) {
  try {
    _sessionAssertBlockedCaptureOwner(task.owner);
    const record = await storageManager.appendBlockedEditorEvidence(source, task.editor);
    try {
      _sessionAssertBlockedCaptureOwner(task.owner);
    } catch (error) {
      throw new Error("The account changed after capture was issued. The copy may have been saved under the previous account; keep this device for review.", { cause: error });
    }
    task.resolve({ status: "captured", record });
  } catch (error) {
    task.reject(error);
  } finally {
    const next = queue.pending;
    queue.pending = null;
    if (next) {
      void _sessionRunBlockedCapture(source, queue, next);
    } else {
      blockedEditorCaptureQueues.delete(source);
    }
  }
}

// Callers must handle failures and "superseded" without treating
// either as proof that a particular edit was saved.
async function queueBlockedEditorEvidenceCapture(source) {
  const owner = _sessionBlockedCaptureOwner();
  _sessionAssertBlockedCaptureOwner(owner);
  const editor = _sessionBlockedEditorSnapshot(source);
  _sessionAssertBlockedCaptureOwner(owner);
  return new Promise((resolve, reject) => {
    const task = { owner, editor, resolve, reject };
    const queue = blockedEditorCaptureQueues.get(source);
    if (queue) {
      if (queue.pending) queue.pending.resolve({ status: "superseded" });
      queue.pending = task;
      return;
    }
    const nextQueue = { pending: null };
    blockedEditorCaptureQueues.set(source, nextQueue);
    void _sessionRunBlockedCapture(source, nextQueue, task);
  });
}

function _sessionScheduleBlockedEditorCapture(source) {
  const isCallSheet = source === "callsheet";
  if (isCallSheet) {
    if (!hasUnsavedCallSheetWrites()) return;
  } else if (!BLOCKED_EDITOR_AUTO_CAPTURE_ENABLED ||
      !["script", "wristband"].includes(source) ||
      !window.workspaceTabCoordinator.hasBlockedWorkspaceWrites() ||
      !(source === "script" ? scriptDirty : wristbandDirty)) return;
  let owner;
  try {
    owner = _sessionBlockedCaptureOwner();
    if (isCallSheet) _sessionAssertBlockedCaptureOwner(owner);
  } catch (error) {
    console.error("Blocked editor capture could not start:", error);
    if (isCallSheet) {
      _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved and a review copy could not be confirmed. Keep this page open and retry.");
      return;
    }
    throw error;
  }
  const previous = blockedEditorCaptureTimers.get(source);
  if (previous) {
    try {
      _sessionAssertBlockedCaptureOwner(previous.owner);
    } catch (error) {
      clearTimeout(previous.timer);
      blockedEditorCaptureTimers.delete(source);
      console.error("Blocked editor capture was cancelled after an account change:", error);
      if (isCallSheet) {
        _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved and recovery capture was interrupted by an account change. Keep this device.");
      } else {
        showToast("Recovery capture was interrupted by an account change. Previous unsaved work may not have been recorded; keep this device.", { type: "error", persistent: true });
      }
      return;
    }
    clearTimeout(previous.timer);
  }
  const startedAt = previous?.startedAt || Date.now();
  const delay = isCallSheet && !callSheetCaptureStartedAt ? 0 : Math.max(0, Math.min(
    BLOCKED_EDITOR_CAPTURE_DEBOUNCE_MS,
    BLOCKED_EDITOR_CAPTURE_MAX_HOLD_MS - Math.max(0, Date.now() - startedAt),
  ));
  const state = { owner, startedAt, timer: null };
  state.timer = setTimeout(() => {
    if (blockedEditorCaptureTimers.get(source) !== state) return;
    blockedEditorCaptureTimers.delete(source);
    try {
      _sessionAssertBlockedCaptureOwner(state.owner);
      if (isCallSheet) callSheetCaptureStartedAt = Date.now();
      void queueBlockedEditorEvidenceCapture(source).then((result) => {
        if (isCallSheet && result.status === "captured") {
          _sessionAssertBlockedCaptureOwner(state.owner);
          _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. A review copy was recorded under Actions → Review recovery copies, but may not include newer edits. Keep this page open and retry.");
        }
      }).catch((error) => {
        console.error(`Blocked ${source} editor capture failed:`, error);
        try {
          _sessionAssertBlockedCaptureOwner(state.owner);
          if (isCallSheet) {
            _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved and a review copy could not be confirmed. Keep this page open and retry.");
            return;
          }
          const action = createBlockedArtifactReviewDownload(source);
          const message = error?.code === "BC_EDITOR_EVIDENCE_FULL"
            ? "The recovery-copy limit is full. Existing copies were kept. Keep this tab open and download a review copy of your latest work."
            : "Recovery capture could not be confirmed. Keep this tab open and download a review copy of your latest work.";
          showToast(message, {
            type: "error", persistent: true,
            ...(action ? { actionLabel: "Download review copy", action } : {}),
          });
        } catch (ownerError) {
          console.error("The account changed during blocked editor capture:", ownerError);
          showToast("An account change interrupted recovery capture. Previous unsaved work may not have been recorded; keep this device.", { type: "error", persistent: true });
        }
      });
    } catch (error) {
      console.error("Blocked editor capture could not start:", error);
      if (isCallSheet) {
        _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved and a review copy could not be confirmed. Keep this page open and retry.");
      } else {
        showToast("Recovery capture could not start. Keep this tab open and review your latest work.", { type: "error", persistent: true });
      }
    }
  }, delay);
  blockedEditorCaptureTimers.set(source, state);
}

function _sessionCancelCallSheetCapture() {
  callSheetCaptureStartedAt = 0;
  const state = blockedEditorCaptureTimers.get("callsheet");
  if (!state) return;
  clearTimeout(state.timer);
  blockedEditorCaptureTimers.delete("callsheet");
}

function createBlockedArtifactReviewDownload(source) {
  if (source !== "script" && source !== "wristband") return null;
  const user = window.getCurrentAuthUser();
  if (!user || !["admin", "coach"].includes(user.role)) return null;
  const generation = blockedArtifactReviewAuthGeneration;
  const teamId = String(user.teamId || "");
  const actorId = String(user.d1UserId || user.username || "");
  const role = user.role;
  return () => {
    try {
      if (generation !== blockedArtifactReviewAuthGeneration || window.getCurrentAuthUser() !== user ||
          String(user.teamId || "") !== teamId || String(user.d1UserId || user.username || "") !== actorId ||
          user.role !== role) {
        throw new Error("The signed-in account changed. The previous editor cannot be downloaded from this session.");
      }
      const editor = _sessionBlockedEditorSnapshot(source);
      const file = {
        schema: "bcoffense.blocked-editor-review/v1",
        capturedAt: new Date().toISOString(),
        source,
        context: {
          teamId,
          actorId,
          role,
          provenance: "unverified",
        },
        notice: "Review copy only. Not a complete backup; diagram and video files are not included. Do not automatically restore or publish.",
        editor,
      };
      _sessionDownloadBlockedEditorCopy(file, `bcoffense-${source}-review-${new Date().toISOString().slice(0, 10)}.json`);
      showToast("Download started. Verify the file; it is a review copy, not a complete backup.", { type: "info", duration: 7000 });
    } catch (error) {
      console.error("Could not download blocked editor review:", error);
      showToast(error?.message || "Could not download the review copy. Keep this tab open.", { type: "error", duration: 8000 });
    }
  };
}

function _sessionChooseBlockedEvidenceFile() {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const mid = ++_modalIdCounter;
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}">
        <div class="custom-modal-header"><h3 class="custom-modal-title" id="modalTitle${mid}">Verify Downloaded Copy</h3></div>
        <div class="custom-modal-body">
          <p>Choose the exact JSON review copy downloaded for this record. Keep the file in a safe location; verification does not guarantee future access.</p>
          <label for="blockedEvidenceFile${mid}">Downloaded review copy</label>
          <input id="blockedEvidenceFile${mid}" type="file" accept=".json,application/json">
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn custom-modal-btn custom-modal-cancel">Cancel</button>
          <button type="button" class="btn btn-primary custom-modal-btn">Verify file</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    _openCustomModalLayer(overlay, `custom-modal-${mid}`);
    requestAnimationFrame(() => overlay.classList.add("visible"));
    const input = overlay.querySelector("input");
    const cancel = overlay.querySelector(".custom-modal-cancel");
    const verify = overlay.querySelector(".btn-primary");
    let closed = false;
    function close(file) {
      if (closed) return;
      closed = true;
      window.removeEventListener("bc-auth-context-changed", accountChanged);
      _closeCustomModalLayer(overlay);
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => {
        overlay.remove();
        if (previouslyFocused?.focus) previouslyFocused.focus();
      }, 200);
      resolve(file);
    }
    const accountChanged = () => close(null);
    window.addEventListener("bc-auth-context-changed", accountChanged, { once: true });
    cancel.addEventListener("click", () => close(null));
    verify.addEventListener("click", () => {
      if (!input.files?.length) {
        showToast("Choose a downloaded review copy first.", { type: "warning", duration: 5000 });
        return;
      }
      close(input.files[0]);
    });
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(null); });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); close(null); }
    });
    input.focus();
  });
}

// Review and verified removal only; recorded evidence is never applied or published.
async function reviewBlockedEditorEvidence() {
  const user = window.getCurrentAuthUser();
  const generation = blockedArtifactReviewAuthGeneration;
  const teamId = String(user?.teamId || "").trim();
  const actorId = String(user?.d1UserId || user?.username || "").trim();
  const role = user?.role;
  const assertOwner = () => {
    const current = window.getCurrentAuthUser();
    if (!user || !teamId || !actorId || !["admin", "coach"].includes(role) ||
        generation !== blockedArtifactReviewAuthGeneration || current !== user ||
        String(current?.teamId || "").trim() !== teamId ||
        String(current?.d1UserId || current?.username || "").trim() !== actorId ||
        current?.role !== role) {
      throw new Error("The signed-in account changed or cannot review this work. Keep this device and sign in again.");
    }
  };
  try {
    assertOwner();
    const records = await storageManager.listBlockedEditorEvidence();
    assertOwner();
    if (!records.length) {
      await showModal("No recorded blocked editor copies are available for this account on this device. Other accounts, unrecorded edits, and media files are not included. Keep this device if work is missing.", {
        title: "Blocked Editor Review", icon: "⚠️",
      });
      return;
    }
    const pageSize = 100;
    let page = 0;
    let selectedId;
    do {
      const items = records.slice(page * pageSize, (page + 1) * pageSize).map((record) => ({
        value: record.id,
        label: record.source === "script" ? "Practice script" : record.source === "wristband" ? "Wristband" : "Call Sheet",
        sublabel: `Recorded ${record.capturedAt}`,
        meta: "Device-recorded origin; not verified",
      }));
      if (page > 0) items.unshift({ value: { page: page - 1 }, label: "Previous page" });
      if ((page + 1) * pageSize < records.length) items.push({ value: { page: page + 1 }, label: "Next page" });
      selectedId = await showListPicker(
        `Choose a recorded editor copy (page ${page + 1} of ${Math.ceil(records.length / pageSize)}). Downloading does not restore, publish, or remove it. Diagram and video files are not included.`,
        items, { title: "Blocked Editor Review", icon: "⚠️" },
      );
      assertOwner();
      if (selectedId && typeof selectedId === "object") page = selectedId.page;
    } while (selectedId && typeof selectedId === "object");
    if (selectedId === null) return;
    const selected = records.find((record) => record.id === selectedId);
    if (!selected) throw new Error("The selected copy is unavailable. Review it again.");
    const label = selected.source === "script" ? "Practice script" : selected.source === "wristband" ? "Wristband" : "Call Sheet";
    const summary = selected.source === "script" ? `${selected.editor.plays.length} plays` :
      selected.source === "wristband" ? `${selected.editor.cards.length} cards` :
        `${Object.keys(selected.editor.records).length} unsaved records`;
    const choice = await showChoice(
      `${label} recorded ${escapeHtml(selected.capturedAt)}\n${summary}\n\nThe recorded origin is unverified. This copy is not a complete backup and does not contain diagram or video files. Downloading does not restore, publish, or remove it. Store the file securely, verify the download, and keep this device.`,
      { title: "Download Editor Copy", icon: "⚠️", choices: [
        { label: "Download review copy", value: "download" },
        { label: "Verify file and remove device copy", value: "remove" },
        { label: "Keep on this device", value: "cancel" },
      ] },
    );
    assertOwner();
    if (choice !== "download" && choice !== "remove") return;
    const current = (await storageManager.listBlockedEditorEvidence()).find((record) => record.id === selected.id);
    assertOwner();
    if (!current || JSON.stringify(current) !== JSON.stringify(selected)) {
      throw new Error("The recorded copy changed or is unavailable. Nothing was changed; review it again.");
    }
    if (choice === "remove") {
      const file = await _sessionChooseBlockedEvidenceFile();
      assertOwner();
      if (!file) return;
      await storageManager.verifyBlockedEditorEvidenceFile(current, file);
      assertOwner();
      const confirmed = await showConfirm(
        "The selected file matches this device copy. Verification cannot guarantee that the file will remain accessible. Make sure it is safely stored elsewhere. This removes only this device copy; it does not restore or publish edits, include media files, or preserve later edits.",
        { title: "Remove Device Copy", icon: "⚠️", confirmText: "Remove device copy", cancelText: "Keep device copy", danger: true },
      );
      assertOwner();
      if (!confirmed) return;
      await storageManager.removeVerifiedBlockedEditorEvidence(current, file);
      assertOwner();
      showToast("Device copy removed. Keep the verified file safe; it is not a complete backup.", { type: "info", duration: 7000 });
      return;
    }
    const text = storageManager.getBlockedEditorEvidenceReviewText(current);
    _sessionDownloadBlockedEditorCopy(text, `bcoffense-${current.source}-review-${current.id}.json`);
    showToast("Download started. Verify the file and keep this device; the recorded copy remains here.", { type: "info", duration: 7000 });
  } catch (error) {
    console.error("Could not review blocked editor evidence:", error);
    await showModal(escapeHtml(error?.message || "The recorded copy could not be reviewed. Nothing was changed; keep this device."), {
      title: "Blocked Editor Review", icon: "⚠️",
    });
  }
}

// iPadOS can freeze or terminate a backgrounded page without a reliable
// beforeunload turn. Named artifacts already have an exact local destination,
// so make their pending short debounce durable as soon as the page leaves the
// foreground. Unnamed work remains explicitly dirty because it has no safe
// automatic destination.
function flushActiveArtifactAutosavesForLifecycle() {
  const scriptFlushed = typeof flushPendingScriptAutosaveBeforeWorkspaceChange !== "function" ||
    flushPendingScriptAutosaveBeforeWorkspaceChange();
  const wristbandFlushed = typeof flushPendingWristbandAutosaveBeforeWorkspaceChange !== "function" ||
    flushPendingWristbandAutosaveBeforeWorkspaceChange();
  return Boolean(scriptFlushed && wristbandFlushed);
}

// One completion boundary for normal artifact Save actions. Storage remains
// module-owned, but clean state, draft retirement, and revision tracking do
// not drift among the coach workspaces.
function completeArtifactSaveLifecycle(type, opts = {}) {
  const artifact = String(type || "");
  if (opts.markClean !== false && (artifact === "script" || artifact === "wristband")) {
    finishLocalEditorCopy(artifact, true);
  }
  if (artifact === "script" && opts.markClean !== false) markScriptClean();
  if (artifact === "wristband" && opts.markClean !== false) markWristbandClean();
  if (opts.discardDraftKey && typeof discardDraftData === "function") discardDraftData(opts.discardDraftKey);
  if (opts.recordModified !== false && typeof recordArtifactModified === "function") recordArtifactModified(artifact);
  return artifact;
}

function hasUnsavedWorkspaceEditorWork() {
  return Boolean(
    scriptDirty || wristbandDirty || window.workspaceTabCoordinator?.hasBlockedWorkspaceWrites() ||
    (typeof hasUnsavedCallSheetWrites === "function" && hasUnsavedCallSheetWrites()) ||
    (typeof hasUnsavedCallSheetNoteDraft === "function" && hasUnsavedCallSheetNoteDraft()) ||
    (typeof hasUnsavedCallSheetTargetDraft === "function" && hasUnsavedCallSheetTargetDraft()) ||
    (typeof hasUnsavedPortalMotd === "function" && hasUnsavedPortalMotd()) ||
    (typeof hasUnsavedPlaybookCleanup === "function" && hasUnsavedPlaybookCleanup()) ||
    (document.getElementById("playEditorOverlay")?.classList.contains("visible") &&
      typeof _playEditorHasUnsavedChanges === "function" && _playEditorHasUnsavedChanges())
  );
}

window.addEventListener("beforeunload", (e) => {
  const workspaceSyncPending = typeof window.hasWorkspaceSyncWork === "function" && window.hasWorkspaceSyncWork();
  if (workspaceSyncPending || hasUnsavedWorkspaceEditorWork()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Item 33: re-render player dashboard when the page returns to foreground
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    flushActiveArtifactAutosavesForLifecycle();
    return;
  }
  if (document.visibilityState !== "visible") return;
  if (document.body?.getAttribute("data-auth-role") !== "player") return;
  if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
});

window.addEventListener("pagehide", () => {
  flushActiveArtifactAutosavesForLifecycle();
}, { passive: true });

// Unnamed work has no team destination. Keep it outside the library, exports
// and the retired automatic draft restore. A different tab cannot silently
// replace a checkpoint it did not create or explicitly resume.
const localEditorCopies = new Map();
function localEditorCopyKey(kind) {
  const user = window.getCurrentAuthUser?.();
  const actor = user?.d1UserId || user?.username;
  if (!["script", "wristband"].includes(kind) || !user?.teamId || !actor ||
      !["coach", "admin", "assistant_coach"].includes(user.role) ||
      (user.managedCoach && !user.permissions?.includes("feature:edit_workspace")) ||
      !window.canAccessTab?.(kind)) return "";
  const season = window.workspaceScope?.origin;
  if (season && season.teamId !== user.teamId) return "";
  return window.workspaceScope?.key("bc-editor-v1:" + JSON.stringify([user.teamId, actor, kind])) || "";
}

function localEditorHasDestination(kind) {
  return kind === "script" ? activeScriptSaveId != null : activeWristbandSaveId != null;
}

function refreshLocalEditorCopy(kind) {
  const bar = document.getElementById(kind + "LocalCopy");
  if (!bar) return;
  bar.hidden = true;
  try {
    const key = localEditorCopyKey(kind);
    const copy = key && JSON.parse(localStorage.getItem(key));
    if (!copy || copy.key !== key || localEditorCopies.get(kind)?.id === copy.id) return;
    bar.querySelector("span").textContent = "Unsaved " + kind + " on this device · " + new Date(copy.time).toLocaleString();
    bar.hidden = false;
  } catch (error) { console.warn("Could not read a local editor copy.", error); }
}

function writeLocalEditorCopy(kind) {
  const state = localEditorCopies.get(kind);
  if (!state?.timer) return;
  clearTimeout(state.timer);
  state.timer = null;
  try {
    if (state.key !== localEditorCopyKey(kind) || localEditorHasDestination(kind) ||
        !(kind === "script" ? scriptDirty : wristbandDirty)) return;
    window.workspaceTabCoordinator.assertWorkspaceMutationReady();
    // Blocked writers use the separate recovery journal.
    if (window.workspaceTabCoordinator.hasBlockedWorkspaceWrites()) return;
    const previous = JSON.parse(localStorage.getItem(state.key));
    if (previous && previous.id !== state.id) {
      refreshLocalEditorCopy(kind);
      throw new Error("A previous local copy is still waiting for review.");
    }
    const data = kind === "script" ? {
      name: document.getElementById("scriptName").value, date: document.getElementById("scriptDate").value,
      plays: storageManager.cloneBlockedEditorData(script),
      workspace: storageManager.cloneBlockedEditorData(getScriptWorkspaceState()),
    } : buildWristbandSaveRecord(activeWristbandTitle, { clone: storageManager.cloneBlockedEditorData });
    localStorage.setItem(state.key, JSON.stringify({ key: state.key, id: state.id, time: Date.now(), data }));
    state.warned = false;
  } catch (error) {
    if (!state.warned) showToast("Local recovery copy unavailable. Save this " + kind + " before leaving.", { type: "warning" });
    state.warned = true;
    console.warn("Local editor checkpoint was not written.", error);
  }
}

function scheduleLocalEditorCopy(kind) {
  const key = localEditorCopyKey(kind);
  if (!key || localEditorHasDestination(kind)) return;
  let state = localEditorCopies.get(kind);
  if (state?.key !== key) {
    state = { key, id: crypto.randomUUID?.() || Date.now() + "-" + Math.random() };
    localEditorCopies.set(kind, state);
    // Some callers mark dirty before mutating the row. Capture the first
    // edit once that call stack has finished.
    queueMicrotask(() => {
      if (localEditorCopies.get(kind) === state) writeLocalEditorCopy(kind);
    });
  }
  // Bound the unsaved interval even while a coach keeps typing.
  if (!state.timer) state.timer = setTimeout(() => writeLocalEditorCopy(kind), 400);
}

function finishLocalEditorCopy(kind, saved = false) {
  const state = localEditorCopies.get(kind);
  if (!state) return;
  clearTimeout(state.timer);
  localEditorCopies.delete(kind);
  try {
    if (saved && state.key === localEditorCopyKey(kind) && localEditorHasDestination(kind) &&
        JSON.parse(localStorage.getItem(state.key))?.id === state.id) localStorage.removeItem(state.key);
  } catch (error) { console.warn("Could not retire the editor copy.", error); }
  refreshLocalEditorCopy(kind);
}

async function reviewLocalEditorCopy(arg) {
  const [kind, action] = arg.split("/");
  const key = localEditorCopyKey(kind);
  if (!key || !["resume", "discard"].includes(action)) return;
  const resume = action === "resume";
  const dirty = () => kind === "script" ? scriptDirty : wristbandDirty;
  try {
    const raw = localStorage.getItem(key);
    const copy = JSON.parse(raw);
    const data = copy?.data;
    if (copy?.key !== key || !copy.id || !Array.isArray(kind === "script" ? data?.plays : data?.cards)) {
      throw new Error("The local copy is unavailable.");
    }
    if (resume && dirty()) throw new Error("Save the open " + kind + " before resuming another copy.");
    const generation = blockedArtifactReviewAuthGeneration;
    const label = kind === "script" ? (data.name || "Practice") + " · " + data.plays.length + " rows" :
      data.cards.length + " wristband cards";
    if (!await showConfirm(label + "\n" + (resume ? "Open as new unsaved work? The saved library stays unchanged." :
        "Permanently remove this local copy?"), {
      title: resume ? "Resume local copy" : "Discard local copy", confirmText: resume ? "Resume" : "Discard", danger: !resume,
    })) return;
    window.workspaceTabCoordinator.assertWorkspaceMutationReady();
    if (generation !== blockedArtifactReviewAuthGeneration || key !== localEditorCopyKey(kind) ||
        raw !== localStorage.getItem(key) || (resume && dirty())) throw new Error("The workspace changed. Review the copy again.");
    if (!resume) {
      localStorage.removeItem(key);
      if (dirty()) scheduleLocalEditorCopy(kind);
    } else {
      localEditorCopies.set(kind, { key, id: copy.id });
      if (kind === "script") {
        resetActiveScriptIdentity();
        historyManager.clear("script");
        bulkSelectedRows.clear();
        selectedAvailablePlays.clear();
        script = data.plays;
        document.getElementById("scriptName").value = data.name;
        document.getElementById("scriptDate").value = data.date;
        restoreSavedScriptWorkspace(data.workspace);
        renderScript();
        markScriptDirty();
      } else {
        historyManager.clear("wristband");
        hydrateWristbandState(data, { asNew: true, markDirty: true, preserveFavorites: true });
      }
    }
  } catch (error) { showToast(error.message, { type: "warning" }); }
  refreshLocalEditorCopy(kind);
}

document.addEventListener("bc:tabchange", event => refreshLocalEditorCopy(event.detail.tabName));
function flushLocalEditorCopies() {
  localEditorCopies.forEach((_, kind) => writeLocalEditorCopy(kind));
}
window.addEventListener("pagehide", flushLocalEditorCopies);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flushLocalEditorCopies();
});
window.addEventListener("bc-auth-context-changed", () => {
  localEditorCopies.forEach(state => clearTimeout(state.timer));
  localEditorCopies.clear();
  for (const kind of ["script", "wristband"]) refreshLocalEditorCopy(kind);
});
