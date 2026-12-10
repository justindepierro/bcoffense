let mobileEmptyShellInitialized = false;
let pendingRestoredStartupTab = "";
let workspaceSurfaceReturnTab = "";
let _bootstrapEmptySeason = null;

function _bootstrapCurrentSeason() {
  const user = window.getCurrentAuthUser?.();
  if (!user?.teamId || !["admin", "coach", "assistant_coach"].includes(user.role)) return null;
  const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, null, { throwOnError: true });
  const origin = settings?.workspaceSeasonOrigin;
  if (settings?.workspaceTeamId !== user.teamId || origin?.teamId !== user.teamId ||
      !origin.seasonId || !/^[a-f0-9]{64}$/.test(settings.lastWorkspaceRevision)) return null;
  if (user.role !== "admin" && !window.workspaceScope?.matches(origin)) return null;
  return { teamId: user.teamId, seasonId: origin.seasonId, revision: settings.lastWorkspaceRevision,
    session: _pbPlaybookWriteSession() };
}

function _bootstrapHasScopedSeason() {
  // Reading a known season must not depend on admission to edit its first play.
  const season = _bootstrapCurrentSeason();
  return Boolean(season && window.workspaceScope?.matches(season));
}

function _bootstrapIsConfirmedEmptySeason(season = _bootstrapEmptySeason) {
  if (!season) return false;
  const current = _bootstrapCurrentSeason();
  return current?.teamId === season.teamId && current.seasonId === season.seasonId &&
    current.revision === season.revision && current.session === season.session;
}

async function _bootstrapCheckEmptySeason(season = _bootstrapEmptySeason) {
  return _bootstrapIsConfirmedEmptySeason(season) && await storageManager.hasEditableSeasonCheckpoint(season) &&
    _bootstrapIsConfirmedEmptySeason(season);
}

async function _bootstrapConfirmEmptySeason() {
  const current = _bootstrapCurrentSeason();
  _bootstrapEmptySeason = await _bootstrapCheckEmptySeason(current) ? current : null;
  return Boolean(_bootstrapEmptySeason);
}

// Inactive startup preflight. It is not a substitute for gating the other
// DOMContentLoaded handlers or for fencing older clients and other devices.
async function _bootstrapCheckSeasonAdmission() {
  const user = window.getCurrentAuthUser();
  const generation = blockedArtifactReviewAuthGeneration;
  const teamId = String(user?.teamId || "").trim();
  const actorId = String(user?.d1UserId || user?.username || "").trim();
  const role = String(user?.role || "");
  const assertContext = () => {
    const current = window.getCurrentAuthUser();
    if (!user || !teamId || !actorId || !role || current !== user ||
        String(current?.teamId || "").trim() !== teamId ||
        String(current?.d1UserId || current?.username || "").trim() !== actorId ||
        String(current?.role || "") !== role || blockedArtifactReviewAuthGeneration !== generation) {
      throw new Error("The signed-in account changed during startup admission. Keep this device and sign in again.");
    }
  };
  const assertLease = () => {
    window.workspaceTabCoordinator.assertWorkspaceMutationReady();
    window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
  };
  assertContext();
  await window.workspaceTabCoordinator.startWorkspaceTabLease();
  assertContext();
  assertLease();
  const hasRecovery = await storageManager.hasSeasonRecoveryRecords();
  assertContext();
  assertLease();
  if (hasRecovery) {
    const error = new Error("This device has season or editor recovery records that need review. Keep this device and do not replace its workspace.");
    error.code = "BC_STARTUP_RECOVERY_REQUIRED";
    throw error;
  }
  await window.workspaceTabCoordinator.revalidateWorkspaceTabLease();
  assertContext();
  assertLease();
}

function isRestorableWorkspaceSurfaceTab(tabName) {
  const tab = String(tabName || "").trim();
  if (!tab || !document.getElementById(tab)?.classList.contains("panel")) {
    return false;
  }
  return typeof canAccessTab !== "function" || canAccessTab(tab);
}

function getCurrentWorkspaceSurfaceTab() {
  const current =
    typeof currentActiveTab !== "undefined"
      ? currentActiveTab
      : document.body?.dataset.activeTab || "";
  return isRestorableWorkspaceSurfaceTab(current) ? current : "";
}

function rememberWorkspaceSurfaceReturnTab(tabName = "") {
  const tab = isRestorableWorkspaceSurfaceTab(tabName)
    ? String(tabName).trim()
    : "";
  if (!tab) return "";
  workspaceSurfaceReturnTab = tab;
  if (document.body) document.body.dataset.workspaceReturnTab = tab;
  return tab;
}

function getWorkspaceSurfaceReturnTab() {
  const remembered = workspaceSurfaceReturnTab || document.body?.dataset.workspaceReturnTab || "";
  if (isRestorableWorkspaceSurfaceTab(remembered)) return remembered;

  const fallback =
    typeof getDefaultAuthTab === "function" ? getDefaultAuthTab() : "playbook";
  return isRestorableWorkspaceSurfaceTab(fallback) ? fallback : "";
}

function clearWorkspaceSurfaceReturnTab() {
  workspaceSurfaceReturnTab = "";
  if (document.body) delete document.body.dataset.workspaceReturnTab;
}

// The startup restore harness intentionally supplies a very small DOM shim.
// Keep the production accessibility state, while allowing that restore path to
// exercise the surface transition without requiring every Element API.
function setWorkspaceSurfaceBooleanAttribute(element, attribute, enabled) {
  if (!element) return;
  if (typeof element.toggleAttribute === "function") {
    element.toggleAttribute(attribute, Boolean(enabled));
    return;
  }
  if (enabled && typeof element.setAttribute === "function") {
    element.setAttribute(attribute, "");
  } else if (!enabled && typeof element.removeAttribute === "function") {
    element.removeAttribute(attribute);
  }
}

function setWorkspaceSurfaceAriaHidden(element, hidden) {
  if (element && typeof element.setAttribute === "function") {
    element.setAttribute("aria-hidden", hidden ? "true" : "false");
  }
}

function getWorkspaceSurfaceTabLabel(tabName = "") {
  const labels = {
    playbook: "Playbook",
    signals: "Signals",
    script: "Practice Script",
    wristband: "Wristband",
    tendencies: "Opponent Scout",
    gameplan: "Game Plan",
    callsheet: "Call Sheet",
    installation: "Installation",
    identity: "Offensive Identity",
    offensebuilder: "Offense Builder",
    dashboard: "Dashboard",
    bulletinboard: "Bulletin Board",
    quiz: "Quiz",
  };
  return labels[tabName] || "workspace";
}

function closeWorkspaceSurfaceControls() {
  if (typeof closeIpadRailMore === "function") closeIpadRailMore();
  if (typeof closeQuickToolsMenu === "function") closeQuickToolsMenu();
  if (typeof closeGameplanDrawer === "function") closeGameplanDrawer();
  if (typeof closePageActions === "function") closePageActions();
}

function isMobileStartupShell() {
  if (document.body?.classList.contains("is-mobile-screen")) return true;
  const width = window.visualViewport?.width || window.innerWidth || 0;
  return width > 0 && width <= 768;
}

// A blank production staff workspace must stop at import so it cannot look
// like a ready-to-use team. Loopback preview is different: it is explicitly a
// disposable local test surface, where opening the Dashboard is more useful
// than trapping a tester in the import screen. Keep this host check here (and
// not in the shared production auth policy) so deployed behavior is unchanged.
function isLocalWorkspacePreviewHost() {
  const host = String(window.location?.hostname || "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1";
}

function canReturnToEmptyWorkspaceShell() {
  return isMobileStartupShell() || isLocalWorkspacePreviewHost() ||
    _bootstrapIsConfirmedEmptySeason() || _bootstrapHasScopedSeason();
}

function setWorkspaceSurface(surface, opts = {}) {
  const uploadSection = document.getElementById("uploadSection");
  const mainApp = document.getElementById("mainApp");
  if (!uploadSection || !mainApp) return;

  const showApp = surface === "app";
  const wasUploadSurface = document.body?.dataset.workspaceSurface === "upload";
  if (!showApp && !wasUploadSurface) {
    const returnTab = opts.returnTab || getCurrentWorkspaceSurfaceTab();
    rememberWorkspaceSurfaceReturnTab(returnTab);
    closeWorkspaceSurfaceControls();
    uploadSection.scrollTop = 0;
  }

  uploadSection.classList.toggle("hidden", showApp);
  mainApp.classList.toggle("hidden", !showApp);
  setWorkspaceSurfaceBooleanAttribute(uploadSection, "inert", showApp);
  setWorkspaceSurfaceBooleanAttribute(mainApp, "inert", !showApp);
  setWorkspaceSurfaceAriaHidden(uploadSection, showApp);
  setWorkspaceSurfaceAriaHidden(mainApp, !showApp);
  document.body.dataset.workspaceSurface = showApp ? "app" : "upload";

  const backBtn = document.getElementById("backToAppBtn");
  if (backBtn) {
    const canBackToEmptyShell = canReturnToEmptyWorkspaceShell() && showApp === false;
    backBtn.classList.toggle("hidden", !(plays.length > 0 || canBackToEmptyShell));
    if (!showApp) {
      const returnTab = getWorkspaceSurfaceReturnTab();
      backBtn.textContent = `← Back to ${getWorkspaceSurfaceTabLabel(returnTab)}`;
    }
  }

  if (showApp && opts.initModules) {
    if (plays.length > 0 || !mobileEmptyShellInitialized) {
      initAllModules();
      mobileEmptyShellInitialized = plays.length === 0;
    }
  }

  if (showApp && opts.clearReturnTab !== false) {
    clearWorkspaceSurfaceReturnTab();
  }

  if (typeof queueMobileShellMeasuredSync === "function") {
    queueMobileShellMeasuredSync();
  } else if (typeof queueMobileShellStateSync === "function") {
    queueMobileShellStateSync();
  }
}

function ensureMobileStartupSurface() {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const isPlayer = currentUser?.role === "player";
  const isLocalStaffPreview = Boolean(
    currentUser && !isPlayer && isLocalWorkspacePreviewHost(),
  );
  const storedTab = getRestorableStoredTab();
  const boardStartup = Boolean(currentUser && (getRequestedStartupTab() || storedTab) === "bulletinboard");
  const shouldShowEmptyApp = isPlayer || isMobileStartupShell() || isLocalStaffPreview || boardStartup;
  if (!shouldShowEmptyApp || (!isPlayer && plays.length > 0)) return;

  const mainApp = document.getElementById("mainApp");
  const needsInit = Boolean(mainApp?.classList.contains("hidden")) || plays.length === 0;
  setWorkspaceSurface("app", { initModules: needsInit });

  if (!currentUser || typeof showTab !== "function") return;

  const defaultTab =
    typeof getDefaultAuthTab === "function" ? getDefaultAuthTab() : "playbook";
  // A freshly blank loopback preview starts on Dashboard, but a reload may
  // already have a valid saved tab waiting for IndexedDB hydration. Respect
  // that tab now so the preview shell cannot overwrite it with Dashboard
  // before restoreStoredPlaybookSession gets a chance to apply it.
  const localPreviewTab = isLocalStaffPreview
    ? storedTab || "dashboard"
    : "";
  const targetTab = boardStartup ? "bulletinboard" : currentUser.role === "player"
    ? defaultTab
    : localPreviewTab || "playbook";
  const canUseTarget =
    typeof canAccessTab !== "function" || canAccessTab(targetTab);
  if (!canUseTarget) return;

  if (
    typeof currentActiveTab === "undefined" ||
    currentActiveTab === "playbook" ||
    (typeof canAccessTab === "function" && !canAccessTab(currentActiveTab))
  ) {
    showTab(targetTab);
  }
}

function getRequestedStartupTab() {
  const tabName = new URLSearchParams(window.location?.search).get("tab");
  // The manifest links to the three coach workbenches, and Bulletin Board
  // shares use this same parameter to open posts and messages.
  return ["bulletinboard", "callsheet", "playbook", "script"].includes(tabName) ? tabName : "";
}

function initRequestedBulletinBoardItem() {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  if (params.get("tab") !== "bulletinboard" || (!params.has("post") && !params.has("message"))) return;

  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const posts = params.getAll("post");
  const messages = params.getAll("message");
  const postId = posts.length === 1 && uuid.test(posts[0]) ? posts[0].toLowerCase() : "";
  const messageId = messages.length === 1 && uuid.test(messages[0]) ? messages[0].toLowerCase() : "";
  const validTarget = postId && (!messages.length || messageId);
  let opening = false;

  const open = async () => {
    const user = getCurrentAuthUser();
    if (opening || !user || window.workspaceScope?.navigating || !document.body.classList.contains("app-ready") ||
        document.body.classList.contains("auth-locked") || document.getElementById("authLoginOverlay")) return;

    opening = true;
    const isCurrent = () => getCurrentAuthUser() === user && !window.workspaceScope?.navigating;
    try {
      // Sign-in restores focus to the tab rail on the next frame. Let that
      // finish before moving focus to the exact destination.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!isCurrent()) return;
      if (!validTarget || !canAccessTab("bulletinboard")) {
        showToast("This Bulletin Board link is unavailable.", { type: "info" });
      } else if (messageId) {
        await openTeamStreamThreadMessage(postId, messageId, { isCurrent });
      } else {
        await openTeamStreamPost(postId, null, { isCurrent });
      }
    } catch (error) {
      if (isCurrent()) {
        console.warn("Could not open Bulletin Board link", error);
        showToast("Couldn’t open this Bulletin Board link. Try again.", { type: "warning" });
      }
    } finally {
      opening = false;
      // Keep the target through a season reload or reauthentication. After
      // opening it, leave the address at the Bulletin Board as users navigate.
      if (isCurrent()) {
        startup.disconnect();
        const current = new URL(window.location.href);
        current.searchParams.delete("post");
        current.searchParams.delete("message");
        window.history.replaceState(window.history.state, "", `${current.pathname}${current.search}${current.hash}`);
      } else {
        void open();
      }
    }
  };

  const startup = new MutationObserver(open);
  startup.observe(document.body, { attributes: true, attributeFilter: ["class"], childList: true });
  void open();
}

function getRestorableStoredTab() {
  const lastTab = storageManager.get(STORAGE_KEYS.LAST_ACTIVE_TAB);
  if (
    lastTab &&
    lastTab !== "installation" &&
    typeof TAB_INDEX_MAP !== "undefined" &&
    TAB_INDEX_MAP[lastTab] !== undefined
  ) {
    return lastTab;
  }
  return "";
}

function refreshHydratedStartupSurfaces(tabName = "") {
  const activeTab =
    tabName ||
    (typeof currentActiveTab !== "undefined"
      ? currentActiveTab
      : document.body?.dataset.activeTab || "");
  if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
  if (activeTab === "dashboard" && typeof requestRenderDashboard === "function") {
    requestRenderDashboard();
  }
  if (activeTab === "bulletinboard" && typeof initBulletinBoard === "function") {
    initBulletinBoard();
  }
  if (activeTab === "gameplan" && typeof requestRenderGamePlan === "function") {
    requestRenderGamePlan();
  }
}

function applyPendingRestoredStartupTab(tabName = getRequestedStartupTab() || pendingRestoredStartupTab) {
  if (!tabName) return false;
  if (
    tabName === "installation" ||
    typeof TAB_INDEX_MAP === "undefined" ||
    TAB_INDEX_MAP[tabName] === undefined
  ) {
    pendingRestoredStartupTab = "";
    return false;
  }

  let targetTab = tabName;
  if (typeof canAccessTab === "function" && !canAccessTab(targetTab)) {
    const fallback =
      typeof getDefaultAuthTab === "function" ? getDefaultAuthTab() : "playbook";
    if (fallback !== targetTab && canAccessTab(fallback)) {
      targetTab = fallback;
    } else {
      pendingRestoredStartupTab = tabName;
      return false;
    }
  }
  if (targetTab !== "bulletinboard" && document.getElementById("mainApp")?.classList.contains("hidden")) {
    pendingRestoredStartupTab = tabName;
    return false;
  }

  pendingRestoredStartupTab = "";
  if (typeof showTab === "function") {
    showTab(targetTab);
  } else {
    refreshHydratedStartupSurfaces(targetTab);
  }
  return true;
}

function queueRestoredStartupTab(tabName) {
  if (!tabName) return;
  pendingRestoredStartupTab = tabName;
  if (typeof whenAuthReady === "function") {
    whenAuthReady()
      .then(() => applyPendingRestoredStartupTab(tabName))
      .catch(() => { });
  } else {
    setTimeout(() => applyPendingRestoredStartupTab(tabName), 0);
  }
}

if (typeof window !== "undefined") {
  window.applyPendingRestoredStartupTab = applyPendingRestoredStartupTab;
}

async function restoreStoredPlaybookSession(storedPlaybook, hydrationContext) {
  plays = await normalizeHydratedPlaybook(storedPlaybook, hydrationContext);
  if (typeof reloadWbLibraryReferences === "function") reloadWbLibraryReferences();
  // Backfill stable IDs on existing opponents (#34)
  if (typeof ensureOpponentIds === "function") {
    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    if (ensureOpponentIds(opponents) > 0) {
      storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents, { skipCloudAutoPush: true });
    }
  }
  invalidateFilterCache();
  filteredPlays = [...plays];
  selectedRowIndex = -1;
  setWorkspaceSurface("app");

  initAllModules();
  _syncSortUI();

  const lastTab = getRequestedStartupTab() || getRestorableStoredTab();
  if (lastTab) {
    if (!applyPendingRestoredStartupTab(lastTab)) {
      queueRestoredStartupTab(lastTab);
      refreshHydratedStartupSurfaces(currentActiveTab);
    }
  } else {
    refreshHydratedStartupSurfaces(currentActiveTab);
    runDraftRestoreCheckForTab(currentActiveTab);
  }
}

function initUploadDropZone() {
  const uploadBox = document.querySelector(".upload-box");
  if (!uploadBox) return;

  uploadBox.addEventListener("dragover", (e) => {
    e.preventDefault();
    uploadBox.classList.add("dragover");
  });
  uploadBox.addEventListener("dragleave", () => {
    uploadBox.classList.remove("dragover");
  });
  uploadBox.addEventListener("drop", (e) => {
    e.preventDefault();
    uploadBox.classList.remove("dragover");
    const file = e.dataTransfer.files[0];
    if (file && file.name.endsWith(".csv")) {
      document.getElementById("csvFile").files = e.dataTransfer.files;
      handleFileUpload({ target: { files: [file] } });
    }
  });
}

function initScriptDropZone() {
  const scriptContainer = document.getElementById("scriptPlays");
  if (!scriptContainer) return;

  scriptContainer.addEventListener("dragover", handleDragOver);
  scriptContainer.addEventListener("dragleave", handleDragLeave);
  scriptContainer.addEventListener("drop", handleDrop);
}

function initDefaultScriptDate() {
  const scriptDateInput = document.getElementById("scriptDate");
  if (!scriptDateInput) return;

  const today = new Date();
  try {
    scriptDateInput.valueAsDate = today;
  } catch (err) {
    scriptDateInput.value = today.toISOString().slice(0, 10);
  }
}

function initTeamIdentityUi(runOptionalInit) {
  const teamNameInput = document.getElementById("teamNameInput");
  if (teamNameInput) {
    teamNameInput.value = getTeamName();
  }

  runOptionalInit("initTeamSettings", () => initTeamSettings());

  renderTeamNameSubtitle();

  runOptionalInit("initSwatchHandlers", () => initSwatchHandlers());
  runOptionalInit("initScriptKeyboard", () => initScriptKeyboard());
}

/**
 * Show a first-use welcome walkthrough the first time a new user opens the app.
 * Displayed when the playbook is empty and the walkthrough has not been dismissed.
 * (#298)
 */
async function maybeShowFirstUseWalkthrough() {
  if (currentActiveTab === "bulletinboard") return;
  if (storageManager.get(STORAGE_KEYS.FIRST_USE_DISMISSED, false)) return;
  if (Array.isArray(plays) && plays.length > 0) return;
  if (_bootstrapIsConfirmedEmptySeason()) return;
  if (_bootstrapHasScopedSeason()) return;
  // The local preview deliberately opens the blank Dashboard. Do not let the
  // production first-use import walkthrough move a localhost tester back to
  // the upload surface a moment later.
  if (isMobileStartupShell() || isLocalWorkspacePreviewHost()) return;
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (!currentUser || currentUser.role === "player") return;

  const msg = `
    <p>Welcome to <strong>BCOffense</strong> — your football practice management tool.</p>
    <p>Here's the core workflow:</p>
    <ol style="padding-left:1.4em;line-height:1.8;">
      <li><strong>Playbook</strong> — Import your plays from a CSV file.</li>
      <li><strong>Script Builder</strong> — Build and organize a practice script.</li>
      <li><strong>Wristband</strong> — Create a wristband card for signaling plays.</li>
      <li><strong>Call Sheet</strong> — Lay out your game call sheet by situation.</li>
      <li><strong>Game Plan</strong> — Organize the week's plan in flexible boxes.</li>
      <li><strong>Scout</strong> — Chart opponent defensive tendencies from film.</li>
    </ol>
    <p style="margin-top:.75em">Start by importing a playbook CSV on the <strong>Playbook</strong> tab.</p>`;

  await showModal(msg, { title: "👋 Welcome to BCOffense", icon: "🏈" });
  storageManager.set(STORAGE_KEYS.FIRST_USE_DISMISSED, true);

  if (typeof showTab === "function") showTab("playbook");
  if (typeof showUpload === "function") showUpload();
}
