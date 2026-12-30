// Shared landscape play presenter for the Playbook and Practice Script.

const PLAY_PRESENTATION_MODES = new Set(["minimum", "player", "coaches"]);
const PLAY_PRESENTATION_SAMPLE_MAX = 480;
const PLAY_PRESENTATION_MAX_RENDER_PIXELS = 10_000_000;
const PLAY_PRESENTATION_MAX_RENDER_EDGE = 4096;
const PLAY_PRESENTATION_SWIPE_MIN_DISTANCE = 44;
const PLAY_PRESENTATION_SWIPE_MAX_MS = 900;
const PLAY_PRESENTATION_ROTATE_OVERFLOW = 24;
const PLAY_PRESENTATION_RESUME_KEY = "bc.play-presentation-resume/v1";
const PLAY_PRESENTATION_CALL_OPTIONS = Object.freeze({
  showEmoji: true,
  showLineCall: true,
  boldShifts: true,
  italicMotions: true,
});

let playPresentationState = {
  source: "playbook",
  sourceLabel: "",
  items: [],
  index: 0,
  mode: "minimum",
  position: "respQ",
  positionLocked: false,
  autoPositionItemKey: "",
  imageToken: 0,
  returnFocus: null,
  returnContext: null,
};
let playPresentationResumeRestorePromise = null;

function getPlayPresentationResumeOwner() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return {
    seasonId: window.workspaceScope?.origin?.seasonId ??
      storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, null)?.workspaceSeasonOrigin?.seasonId ?? null,
    username: String(user?.username || "").trim(),
    teamId: String(user?.teamId || "").trim(),
  };
}

// Row IDs distinguish repeated calls in a script. Never store call text or
// infer identity from a mutable list position.
function playPresentationResumeId(play) {
  const id = play?.id ?? play?.mediaId ?? play?.originalPlayId;
  if (id == null || id === "") return "";
  return JSON.stringify([String(id), String(play.originalPlayId ?? ""), play.personnelVariantId || "base"]);
}

// A phone can suspend the browser while the swipe viewer is open, then learn
// that its secure cookie expired when a media request resumes. Preserve only
// a small, owner-bound route snapshot before the auth shell takes over. The
// presentation list is rebuilt from freshly authorized workspace data after
// sign-in; no play data is persisted as a resume shortcut.
function capturePlayPresentationResume() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open") || !playPresentationState.items.length ||
      playPresentationState.source === "team-stream") return false;
  const owner = getPlayPresentationResumeOwner();
  if (!owner.username) return false;
  try {
    const current = playPresentationState.items[playPresentationState.index];
    const itemId = playPresentationResumeId(current.play);
    if (!itemId) {
      clearPlayPresentationResume();
      return false;
    }
    // Published scripts can repeat the same canonical play ID. Only use
    // its occurrence number within the same saved revision.
    const repetitions = playPresentationState.items
      .filter((item) => playPresentationResumeId(item.play) === itemId)
      .sort((a, b) => a.sourceIndex - b.sourceIndex);
    const snapshot = {
      ...owner,
      tab: String(currentActiveTab || ""),
      source: playPresentationState.source === "script" ? "script" : "playbook",
      // The list itself is rebuilt only from a freshly authorized release,
      // but the stable published-script ID lets a suspended player resume the
      // exact packet instead of falling back to a generic workspace page.
      scriptId: playPresentationState.source === "script"
        ? String(typeof activeScriptSaveId !== "undefined" ? activeScriptSaveId || "" : "")
        : "",
      itemId,
      repetitions: repetitions.length,
      occurrence: repetitions.indexOf(current),
      scriptRevision: playPresentationState.source === "script" ? String(activeScriptSavedAt || "") : "",
      single: playPresentationState.source === "playbook" && playPresentationState.items.length === 1,
      order: playPresentationOptions.order,
      mode: playPresentationCleanView ? "minimum" : String(playPresentationState.mode || "minimum"),
      savedAt: Date.now(),
    };
    sessionStorage.setItem(PLAY_PRESENTATION_RESUME_KEY, JSON.stringify(snapshot));
    if (typeof appDiagnostics !== "undefined") {
      appDiagnostics.mark("player-swipe:resume-captured", { source: snapshot.source, scriptId: snapshot.scriptId });
    }
    return true;
  } catch (_err) {
    return false;
  }
}

function clearPlayPresentationResume() {
  try {
    sessionStorage.removeItem(PLAY_PRESENTATION_RESUME_KEY);
  } catch (_err) {
    // Session storage is an optional convenience only.
  }
}

function restorePlayPresentationResume() {
  let snapshot = null;
  try {
    snapshot = JSON.parse(sessionStorage.getItem(PLAY_PRESENTATION_RESUME_KEY) || "null");
  } catch (_err) {
    clearPlayPresentationResume();
    return false;
  }
  if (!snapshot || typeof snapshot !== "object") return false;

  const owner = getPlayPresentationResumeOwner();
  const matchesOwner = owner.username && owner.username === String(snapshot.username || "") &&
    owner.teamId === String(snapshot.teamId || "") && owner.seasonId === snapshot.seasonId;
  const isFresh = Date.now() - Number(snapshot.savedAt || 0) < 30 * 60 * 1000;
  if (!matchesOwner || !isFresh) {
    clearPlayPresentationResume();
    return false;
  }

  const source = snapshot.source === "script" ? "script" : "playbook";
  let items;
  if (source === "script") {
    const loadedId = String(activeScriptSaveId ?? "");
    const restored = snapshot.scriptId && isPlayerPresentationRole()
      ? loadPublishedPlayerScript(String(snapshot.scriptId), { skipToast: true })
      : loadedId === snapshot.scriptId;
    items = restored ? getPlayPresentationItemsFromScript() : [];
  } else if (snapshot.single) {
    items = plays.filter((play) => play && playPresentationResumeId(play) === snapshot.itemId)
      .map((play) => ({ play, number: 1 }));
  } else {
    items = getPlayPresentationItemsFromPlaybook();
  }
  const matches = items.filter((item) => playPresentationResumeId(item.play) === snapshot.itemId);
  const sameRevision = source === "script" && snapshot.scriptId && snapshot.scriptRevision &&
    snapshot.scriptRevision === String(activeScriptSavedAt || "");
  const match = matches.length === 1 && snapshot.repetitions === 1
    ? matches[0]
    : sameRevision && matches.length === snapshot.repetitions && Number.isInteger(snapshot.occurrence)
      ? matches[snapshot.occurrence] : null;
  if (!snapshot.itemId || !match) items = [];
  if (!items.length) {
    clearPlayPresentationResume();
    const returnedToPractice = source === "script" && typeof showPlayerPracticeLanding === "function"
      ? showPlayerPracticeLanding()
      : false;
    if (!returnedToPractice) {
      const fallbackTab = typeof canAccessTab === "function" && canAccessTab("dashboard")
        ? "dashboard"
        : "playbook";
      if (typeof showTab === "function") showTab(fallbackTab);
    }
    showToast("That play could not be restored. Choose a play to continue.", { type: "warning" });
    return false;
  }
  const tab = String(snapshot.tab || "");
  if (tab && typeof canAccessTab === "function" && canAccessTab(tab) && typeof showTab === "function") {
    showTab(tab);
  }
  const resumeMode = PLAY_PRESENTATION_MODES.has(snapshot.mode) ? snapshot.mode : null;
  if (["listed", "reverse"].includes(snapshot.order)) playPresentationOptions.order = snapshot.order;
  const opened = openPlayPresentation(
    items,
    items.indexOf(match),
    source,
    { resumeMode, returnContext: tab ? { tab, scrollY: Number(window.scrollY || 0) } : null },
  );
  clearPlayPresentationResume();
  if (typeof appDiagnostics !== "undefined") {
    appDiagnostics.mark("player-swipe:resume-restored", { source, scriptId: snapshot.scriptId || "", opened });
  }
  return opened;
}

async function restorePlayPresentationAfterMobileWake() {
  if (playPresentationResumeRestorePromise) return playPresentationResumeRestorePromise;
  const overlay = document.getElementById("playPresentationOverlay");
  if (overlay?.classList.contains("is-open")) return false;
  const currentUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (currentUser?.role !== "player") return false;

  playPresentationResumeRestorePromise = (async () => {
    // Rebuild from the current authorized release after a phone wake; never
    // reopen a suspended in-memory script that could now be stale or revoked.
    if (typeof refreshPlayerRelease === "function") {
      await refreshPlayerRelease({ force: true, navigate: false }).catch(() => null);
    }
    return restorePlayPresentationResume();
  })().finally(() => {
    playPresentationResumeRestorePromise = null;
  });
  return playPresentationResumeRestorePromise;
}

let playPresentationSourceImage = null;
// The full source image rectangle in normalized frame coordinates, including
// offscreen portions of a smart crop. Ink lives in source coordinates.
let playPresentationImageRect = null;
let playPresentationHeaderObserver = null;
let playPresentationDiagramResizeObserver = null;
let playPresentationDiagramResizeFrame = 0;
let playPresentationDiagramSizeKey = "";
let playPresentationSwipeStart = null;

let playPresentationViewportSyncFrame = 0;
let playPresentationViewportKey = "";
let playPresentationRotateHintDismissed = false;
let playPresentationFullscreenPending = null;
let playPresentationWasNativeFullscreen = false;
let playPresentationFullscreenExitRequested = false;
let playPresentationAutoAdvanceTimer = 0;

// M-042 — Projector Clean View + HUD auto-hide (session-local, reset on open)
const PLAY_PRESENTATION_HUD_IDLE_MS = 3500;
let playPresentationCleanView = false;
let playPresentationHudTimer = 0;
// Session-only dismissal for the in-landscape projector install prompt.
let playPresentationProjectorPromptDismissed = false;

// M-042 — Screen Wake Lock (session-local, explicit user action)
let playPresentationWakeLock = null;
let playPresentationWakeRequest = null;
let playPresentationWakeLockDesired = false;

// M-042 — Diagram zoom / pan (session-local, resets on play change)
const PLAY_PRESENTATION_ZOOM_MIN = 1;
const PLAY_PRESENTATION_ZOOM_MAX = 4;
const PLAY_PRESENTATION_ZOOM_STEP = 0.5;
let playPresentationZoom = { scale: 1, x: 0, y: 0 };
let playPresentationPan = null;

// M-042 — Telestrator (session-local, drawings clear on play change)
const PLAY_PRESENTATION_TELE_TOOLS = new Set(["pen", "arrow", "circle", "eraser"]);
const PLAY_PRESENTATION_TELE_MAX_HISTORY_ACTIONS = 120;
const PLAY_PRESENTATION_TELE_MAX_POINTS_PER_STROKE = 900;
let playPresentationTeleEnabled = false;
let playPresentationTeleTool = "pen";
let playPresentationTeleColor = "#ffd400";
let playPresentationTeleWidth = 5;
let playPresentationTeleStrokes = [];
// The action cursor makes Clear Board as reversible as an individual stroke.
// Nothing is persisted; this is only the current presenter session.
let playPresentationTeleHistory = [];
let playPresentationTeleHistoryIndex = 0;
let playPresentationTeleHistoryBaseStrokes = [];
let playPresentationTeleActive = null;
let playPresentationRenderPending = false;
let playPresentationTeleCanvas = null;
let playPresentationTeleCtx = null;

// M-042 — Optional detail panel (session-local, side panel on landscape /
// bottom sheet on portrait). Shows full play detail without leaving the
// diagram-focused mode.
let playPresentationDetailOpen = false;

const PLAY_PRESENTATION_DEFAULT_OPTIONS = {
  order: "listed", // "listed" | "reverse"
  showPersonnel: true,
  showDefense: true,
  showAssignment: true,
  showNotes: true,
  autoAdvanceSeconds: 0, // 0 = off
  theme: "auto", // "auto" | "dark" | "light"
};

let playPresentationOptions = { ...PLAY_PRESENTATION_DEFAULT_OPTIONS };

function loadPlayPresentationOptions() {
  if (typeof storageManager === "undefined") return;
  const saved = storageManager.get(
    STORAGE_KEYS.PRESENTATION_SETUP,
    null,
  );
  if (saved && typeof saved === "object") {
    playPresentationOptions = {
      ...PLAY_PRESENTATION_DEFAULT_OPTIONS,
      ...saved,
    };
  }
}

function savePlayPresentationOptions() {
  if (typeof storageManager === "undefined") return;
  storageManager.set(STORAGE_KEYS.PRESENTATION_SETUP, playPresentationOptions);
}

// ---- Theme override (scoped to the presentation overlay) --------------------
function resolvePlayPresentationTheme() {
  const choice = playPresentationOptions.theme;
  if (choice === "dark" || choice === "light") return choice;
  // "auto" follows the app theme.
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

function applyPlayPresentationTheme() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay) return;
  if (playPresentationOptions.theme === "auto") {
    overlay.removeAttribute("data-pp-theme");
  } else {
    overlay.dataset.ppTheme = resolvePlayPresentationTheme();
  }
}

// ---- Auto-advance -----------------------------------------------------------
let playPresentationTimerObserver = null;

function playPresentationBusy(overlay) {
  return document.hidden || getActiveLayerState()?.element !== overlay ||
    playPresentationTeleEnabled || playPresentationDetailOpen ||
    document.getElementById("ppDiscDrawer")?.hidden === false ||
    document.getElementById("playPresentationMore")?.getAttribute("aria-expanded") === "true";
}

function stopPlayPresentationAutoAdvance() {
  playPresentationTimerObserver?.disconnect();
  playPresentationTimerObserver = null;
  document.removeEventListener("visibilitychange", startPlayPresentationAutoAdvance);
  if (playPresentationAutoAdvanceTimer) {
    clearInterval(playPresentationAutoAdvanceTimer);
    playPresentationAutoAdvanceTimer = 0;
  }
}

function startPlayPresentationAutoAdvance() {
  stopPlayPresentationAutoAdvance();
  const seconds = Number(playPresentationOptions.autoAdvanceSeconds) || 0;
  if (seconds <= 0 || playPresentationState.source === "team-stream") return;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  // Re-arm for a full interval after drawers and child layers close.
  playPresentationTimerObserver = new MutationObserver(startPlayPresentationAutoAdvance);
  playPresentationTimerObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-layer-open"] });
  for (const id of ["ppDiscDrawer", "playPresentationTeleBar", "playPresentationDetailPanel", "playPresentationMore"]) {
    playPresentationTimerObserver.observe(document.getElementById(id), { attributes: true, attributeFilter: ["hidden", "aria-expanded"] });
  }
  document.addEventListener("visibilitychange", startPlayPresentationAutoAdvance);
  if (playPresentationBusy(overlay)) return;
  playPresentationAutoAdvanceTimer = setInterval(() => {
    if (playPresentationBusy(overlay) || playPresentationZoom.scale > 1.001) return;
    if (
      playPresentationState.index >=
      playPresentationState.items.length - 1
    ) {
      stopPlayPresentationAutoAdvance();
      return;
    }
    showPlayPresentationSlide(playPresentationState.index + 1);
  }, seconds * 1000);
}

// Reset the running timer whenever the user navigates manually so they keep
// full dwell time on the play they jumped to.
function restartPlayPresentationAutoAdvance() {
  if (playPresentationOptions.autoAdvanceSeconds > 0) startPlayPresentationAutoAdvance();
}

// ---- Projector Clean View + HUD auto-hide (M-042) ---------------------------
// Clean View strips the projected output down to the diagram + call: it hides
// the mode switcher, footer touch hints, source label, and coach-only notes,
// suppresses non-critical toasts, and auto-hides the header after a short idle.
// Any tap or pointer move re-reveals the HUD so controls stay reachable.
function schedulePlayPresentationHudHide() {
  clearTimeout(playPresentationHudTimer);
  if (!playPresentationCleanView) return;
  playPresentationHudTimer = setTimeout(() => {
    const overlay = document.getElementById("playPresentationOverlay");
    if (overlay && playPresentationCleanView && !playPresentationBusy(overlay)) {
      overlay.dataset.ppHudHidden = "1";
    }
  }, PLAY_PRESENTATION_HUD_IDLE_MS);
}

function revealPlayPresentationHud(autoHide = true) {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay) return;
  overlay.removeAttribute("data-pp-hud-hidden");
  if (autoHide && playPresentationCleanView) {
    schedulePlayPresentationHudHide();
  } else {
    clearTimeout(playPresentationHudTimer);
  }
}

function updatePlayPresentationCleanViewButton() {
  const btn = document.getElementById("playPresentationCleanBtn");
  if (!btn) return;
  const on = playPresentationCleanView;
  btn.classList.toggle("active", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  const label = on ? "Exit Projector Clean View" : "Projector Clean View";
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

function syncPlayPresentationHeaderOffset() {
  const overlay = document.getElementById("playPresentationOverlay");
  const header = overlay?.querySelector(".pp-header");
  if (!overlay || !header) return;
  const height = Math.ceil(header.getBoundingClientRect().height || 62);
  overlay.style.setProperty("--pp-header-offset", `${Math.max(48, height)}px`);
}

function setPlayPresentationCleanView(on) {
  playPresentationCleanView = !!on;
  const overlay = document.getElementById("playPresentationOverlay");
  if (overlay) {
    if (playPresentationCleanView) {
      overlay.dataset.ppClean = "1";
      schedulePlayPresentationHudHide();
    } else {
      overlay.removeAttribute("data-pp-clean");
      overlay.removeAttribute("data-pp-hud-hidden");
      clearTimeout(playPresentationHudTimer);
    }
  }
  updatePlayPresentationCleanViewButton();
}

function togglePlayPresentationCleanView() {
  if (!playPresentationCleanView) {
    setPlayPresentationDetailPanel(false);
    if (typeof closePresentationDiscussion === "function") closePresentationDiscussion({ returnFocus: false });
  }
  setPlayPresentationCleanView(!playPresentationCleanView);
  document.getElementById("playPresentationBody").scrollTop = 0;
  renderPlayPresentation();
  if (typeof showToast === "function" && !playPresentationCleanView) {
    // Confirm exit (suppressed while clean view is active).
    showToast("Projector Clean View off", { duration: 1500 });
  }
}

// M-042 — In-landscape projector install prompt. iPad/iOS Safari cannot hide
// its address bar/tab bar from web code; the only chrome-free projector view is
// the installed PWA. When a coach rotates to landscape in plain Safari we surface
// a dismissible nudge that opens the Add-to-Home-Screen guide.
function shouldShowPlayPresentationProjectorPrompt() {
  // Players enter this as a study flow. A persistent install prompt sits over
  // the diagram and competes with the call/rule panel; the existing fullscreen
  // control still opens the guide when a player explicitly asks for it.
  if (isPlayerPresentationRole()) return false;
  if (playPresentationProjectorPromptDismissed) return false;
  if (isPlayPresentationStandalone()) return false;
  if (!isPlayPresentationIPadOS()) return false;
  if (isPlayPresentationIpadHelpDismissed()) return false;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return false;
  const { width, height } = getPlayPresentationViewportSize();
  return isPlayPresentationMobileViewport() && width > height;
}

function updatePlayPresentationProjectorPrompt() {
  const prompt = document.getElementById("playPresentationProjectorPrompt");
  if (!prompt) return;
  prompt.hidden = !shouldShowPlayPresentationProjectorPrompt();
}

function openPlayPresentationProjectorGuide() {
  openPlayPresentationIpadHelp();
}

function dismissPlayPresentationProjectorPrompt() {
  playPresentationProjectorPromptDismissed = true;
  updatePlayPresentationProjectorPrompt();
}

// M-042 — Optional detail panel -----------------------------------------------
// An on-demand reference panel that shows the full play detail (call structure,
// situation, defensive look, coaching points, notes, and player rules) without
// switching out of the current Minimum/Player/Coaches mode. It renders as a
// right-side panel in landscape and a bottom sheet in portrait, with the panel
// body the only scroll surface.
function getPlayPresentationDetailPanelMarkup(item) {
  if (!item || !item.play) {
    return `<p class="pp-detail-panel-empty">No play selected.</p>`;
  }
  const play = item.play;
  const signalAvailability =
    typeof renderSignalAvailabilityForPlay === "function"
      ? renderSignalAvailabilityForPlay(play, {
        className: "signal-availability--presentation-detail",
        title: "Signals for this play",
        action: "openPlayPresentationSignals",
        buttonLabel: "Watch",
      })
      : "";
  const { callRows, situationRows, defenseRows, coachingRows } =
    getPlayPresentationDetailRowGroups(item);
  const assignmentMarkup = getPlayPresentationPositions()
    .filter((position) => String(play[position.key] || "").trim())
    .map(
      (position) => `
        <div class="pp-assignment-card">
          <strong>${escapeHtml(position.label)}</strong>
          <span>${escapeHtml(play[position.key])}</span>
        </div>
      `,
    )
    .join("");
  const sections = [
    signalAvailability,
    getPlayPresentationCoachSection(
      "Call Structure",
      "Formation, motion, and call mechanics",
      callRows,
      "pp-coach-section-call",
    ),
    getPlayPresentationCoachSection(
      "Situation",
      "When and where this fits",
      situationRows,
      "pp-coach-section-situation",
    ),
    getPlayPresentationCoachSection(
      "Defensive Look",
      "Practice picture and defensive answers",
      defenseRows,
      "pp-coach-section-defense",
    ),
    getPlayPresentationCoachSection(
      "Coaching Points",
      "Keys, complements, alerts, and targets",
      coachingRows,
      "pp-coach-section-tools",
    ),
    assignmentMarkup
      ? `
        <section class="pp-coach-section pp-coach-section-rules" aria-label="Player rules">
          <div class="pp-coach-section-head">
            <h3>Player Rules</h3>
            <span>Assignment by position</span>
          </div>
          <div class="pp-assignment-grid">${assignmentMarkup}</div>
        </section>
      `
      : "",
    getPlayPresentationCoachNotesMarkup(play),
  ]
    .filter(Boolean)
    .join("");
  return sections || `<p class="pp-detail-panel-empty">No extra detail for this play.</p>`;
}

function renderPlayPresentationDetailPanel() {
  const body = document.getElementById("playPresentationDetailBody");
  if (!body) return;
  const item = playPresentationState.items[playPresentationState.index];
  setInnerHTML(body, getPlayPresentationDetailPanelMarkup(item));
  body.scrollTop = 0;
  loadPlayPresentationDetailClips(item, body);
  loadPlayPresentationDetailTutorials(item, body);
}

// Asynchronously fetch and prepend any cloud video clips for the current play.
// Uses a stale token so navigating away mid-fetch never injects the wrong clips.
// Built with direct innerHTML (not setInnerHTML) so coach clip previews can use
// the same fast silent-loop playback contract as player-facing videos.
async function loadPlayPresentationDetailClips(item, body) {
  if (!body || !item || !item.play) return;
  if (typeof window.playClips === "undefined") return;
  const play = item.play;
  const sig = window.playClips.sigForPlay(play);
  if (!sig) return;
  const token = `${sig}#${playPresentationState.index}`;
  body.dataset.ppClipToken = token;
  let clips = [];
  try {
    clips = await window.playClips.list(play);
  } catch (_err) {
    return;
  }
  if (body.dataset.ppClipToken !== token) return;
  if (!Array.isArray(clips) || !clips.length) return;

  const section = document.createElement("section");
  section.className = "pp-coach-section pp-detail-clips";
  section.setAttribute("aria-label", "Video clips");
  const clipMarkup = clips
    .map((clip) => {
      const url = clip.url || window.playClips.fileUrl(play, clip.id);
      return `<figure class="pp-detail-clip">
        <video class="pp-detail-clip-video" autoplay loop muted preload="auto" playsinline disablepictureinpicture controlslist="nodownload noplaybackrate noremoteplayback" src="${escapeHtml(url)}"></video>
        ${clip.label ? `<figcaption class="pp-detail-clip-caption">${escapeHtml(clip.label)}</figcaption>` : ""}
      </figure>`;
    })
    .join("");
  section.innerHTML = `<div class="pp-coach-section-head">
      <h3>🎬 Video Clips</h3>
      <span>${clips.length} clip${clips.length === 1 ? "" : "s"}</span>
    </div>
    <div class="pp-detail-clips-list">${clipMarkup}</div>`;
  body.insertBefore(section, body.firstChild);
  if (typeof window.playClips?.configureLoopPreviewVideo === "function") {
    section.querySelectorAll(".pp-detail-clip-video").forEach((video) => {
      window.playClips.configureLoopPreviewVideo(video);
    });
  }
}

// Asynchronously add a tutorial-videos section for the current play. Players
// only ever receive ready, release-allowed tutorials here (the manifest
// enforces it); checking/unpublished/offline/load-error state messaging lives
// in the tutorial viewer itself, so a failed or empty list simply renders no
// section. Tutorials are long-form streamed video, so rows are Watch buttons
// into the viewer rather than inline autoplaying elements.
async function loadPlayPresentationDetailTutorials(item, body) {
  if (!body || !item || !item.play) return;
  if (typeof window.playVideos === "undefined") return;
  const play = item.play;
  const mediaId = window.playVideos.mediaIdFor(play);
  if (!mediaId) return;
  const token = `${mediaId}#${playPresentationState.index}`;
  body.dataset.ppTutorialToken = token;
  let videos = [];
  try {
    videos = await window.playVideos.list(play);
  } catch (_err) {
    return;
  }
  if (body.dataset.ppTutorialToken !== token) return;
  const ready = (Array.isArray(videos) ? videos : []).filter(
    (video) => video.status === "ready",
  );
  if (!ready.length) return;

  const formatDuration = (seconds) => {
    const total = Math.round(Number(seconds) || 0);
    if (!total) return "";
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  };
  const rowsMarkup = ready
    .map((video) => {
      const duration = formatDuration(video.durationSeconds);
      return `<div class="pp-detail-tutorial-row">
        <span class="pp-detail-tutorial-label">${escapeHtml(video.label || "Tutorial video")}${duration ? ` <span class="pp-detail-tutorial-duration">${escapeHtml(duration)}</span>` : ""}</span>
        <button type="button" class="btn btn-sm btn-secondary" data-action="openPlayPresentationTutorials" data-arg="${escapeHtml(video.uid)}">▶ Watch</button>
      </div>`;
    })
    .join("");
  const section = document.createElement("section");
  section.className = "pp-coach-section pp-detail-tutorials";
  section.setAttribute("aria-label", "Tutorial videos");
  section.innerHTML = `<div class="pp-coach-section-head">
      <h3>🎥 Tutorial Videos</h3>
      <span>${ready.length} video${ready.length === 1 ? "" : "s"}</span>
    </div>
    <div class="pp-detail-tutorials-list">${rowsMarkup}</div>`;
  body.insertBefore(section, body.firstChild);
}

function updatePlayPresentationDetailButton() {
  const btn = document.getElementById("playPresentationDetailBtn");
  if (!btn) return;
  btn.classList.toggle("active", playPresentationDetailOpen);
  btn.setAttribute("aria-pressed", playPresentationDetailOpen ? "true" : "false");
  const label = playPresentationDetailOpen ? "Hide play detail" : "Show play detail";
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

// Show the 🎬 header button only when the current play actually has clips, so
// coaches and players have one obvious tap target to watch video.
function updatePlayPresentationClipsButton() {
  const btn = document.getElementById("playPresentationClipsBtn");
  if (!btn) return;
  const item = playPresentationState.items[playPresentationState.index];
  const hasClips =
    !!item &&
    typeof window.playClips !== "undefined" &&
    typeof window.playClips.hasForPlay === "function" &&
    window.playClips.hasForPlay(item.play);
  btn.hidden = !hasClips;
}

function playPresentationReturnControl(trigger) {
  return trigger?.closest?.(".pp-touch-layout .pp-tools")
    ? document.getElementById("playPresentationMore") : trigger;
}

function openPlayPresentationClips(trigger) {
  trigger = playPresentationReturnControl(trigger);
  const item = playPresentationState.items[playPresentationState.index];
  if (!item || typeof window.openPlayClipViewer !== "function") return;
  window.openPlayClipViewer(item.play, getPlayPresentationSlideLabel(item), trigger);
}

// Show the 🎥 header button only when the current play has a ready tutorial.
// The /videos/manifest index is release-filtered for players, so the button
// never advertises an unpublished tutorial.
function updatePlayPresentationTutorialsButton() {
  const btn = document.getElementById("playPresentationTutorialsBtn");
  if (!btn) return;
  const pv = window.playVideos;
  if (pv && typeof pv.isIndexLoaded === "function" && !pv.isIndexLoaded() &&
    typeof pv.warmIndex === "function") {
    pv.warmIndex(updatePlayPresentationTutorialsButton, "presentation");
  }
  const item = playPresentationState.items[playPresentationState.index];
  const hasTutorial =
    !!item && !!pv && typeof pv.hasForPlay === "function" && pv.hasForPlay(item.play);
  btn.hidden = !hasTutorial;
}

// Opens the deferred tutorial viewer for the current play. `uid` (from a
// detail-panel row) preselects one video; the header button passes none.
function openPlayPresentationTutorials(uidOrTrigger, trigger) {
  const item = playPresentationState.items[playPresentationState.index];
  if (!item || typeof window.openPlayTutorialViewer !== "function") return;
  const uid = typeof uidOrTrigger === "string" ? uidOrTrigger : "";
  window.openPlayTutorialViewer(
    item.play,
    getPlayPresentationSlideLabel(item),
    { uid, returnFocus: playPresentationReturnControl(uid ? trigger : uidOrTrigger) },
  );
}

function updatePlayPresentationSignalsButton() {
  const btn = document.getElementById("playPresentationSignalsBtn");
  if (!btn) return;
  const item = playPresentationState.items[playPresentationState.index];
  const count =
    item && typeof getSignalCountForPlay === "function"
      ? getSignalCountForPlay(item.play)
      : 0;
  btn.hidden = count <= 0;
  btn.setAttribute(
    "aria-label",
    count > 0
      ? `Watch ${count} signal clip${count === 1 ? "" : "s"} for this play`
      : "Watch play signals",
  );
  btn.title =
    count > 0
      ? `Watch ${count} signal clip${count === 1 ? "" : "s"}`
      : "Watch play signals";
}

function openPlayPresentationSignals(trigger) {
  trigger = playPresentationReturnControl(trigger);
  const item = playPresentationState.items[playPresentationState.index];
  if (!item || typeof openSignalSelectorForPlay !== "function") return;
  openSignalSelectorForPlay(item.play, { sourceLabel: "Swipe View Signals", trigger });
}

function setPlayPresentationDetailPanel(on) {
  playPresentationDetailOpen = !!on;
  const overlay = document.getElementById("playPresentationOverlay");
  const panel = document.getElementById("playPresentationDetailPanel");
  if (overlay) overlay.classList.toggle("pp-detail-open", playPresentationDetailOpen);
  if (panel) {
    panel.hidden = !playPresentationDetailOpen;
    panel.setAttribute("aria-hidden", playPresentationDetailOpen ? "false" : "true");
  }
  if (playPresentationDetailOpen) renderPlayPresentationDetailPanel();
  updatePlayPresentationDetailButton();
}

function togglePlayPresentationDetailPanel() {
  if (playPresentationDetailOpen) {
    closePlayPresentationDetailPanel();
    return;
  }
  setPlayPresentationDetailPanel(true);
  if (isPlayPresentationDetailPanelTopmost()) {
    focusLayerElement(document.querySelector("#playPresentationDetailPanel .pp-detail-panel-close"));
  }
}

function closePlayPresentationDetailPanel() {
  if (!playPresentationDetailOpen) return;
  setPlayPresentationDetailPanel(false);
  focusLayerElement(playPresentationReturnControl(document.getElementById("playPresentationDetailBtn")));
}

function isPlayPresentationDetailPanelTopmost() {
  return playPresentationDetailOpen && document.getElementById("ppDiscDrawer")?.hidden !== false;
}

function handlePlayPresentationEscape() {
  if (closePlayPresentationMore()) return;
  if (isPlayPresentationDetailPanelTopmost()) closePlayPresentationDetailPanel();
  else closePlayPresentation();
}

// Non-critical toasts emitted by the presentation route through this so they
// stay silent while Clean View is projecting.
function playPresentationToast(message, opts) {
  if (playPresentationCleanView) return;
  if (typeof showToast === "function") showToast(message, opts);
}

function handlePlayPresentationPointerActivity() {
  if (!playPresentationCleanView) return;
  revealPlayPresentationHud(true);
}

// ---- Screen Wake Lock (M-042) ----------------------------------------------
// Keeps the projector/iPad display awake while presenting. Requires an explicit
// user tap, releases on exit or when the page is hidden, and falls back to a
// toast (never blocking the presentation) when the API is unavailable.
function isPlayPresentationWakeLockSupported() {
  return typeof navigator !== "undefined" && "wakeLock" in navigator;
}

function updatePlayPresentationWakeButton() {
  const btn = document.getElementById("playPresentationWakeBtn");
  if (!btn) return;
  if (!isPlayPresentationWakeLockSupported()) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  const active = !!playPresentationWakeLock;
  btn.classList.toggle("active", active);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
  const label = active ? "Screen stays awake" :
    playPresentationWakeRequest ? "Cancel keep-awake request" : "Keep screen awake";
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

async function requestPlayPresentationWakeLock() {
  if (playPresentationWakeLock || playPresentationWakeRequest) return;
  if (!isPlayPresentationWakeLockSupported()) {
    playPresentationToast(
      "This browser can't keep the screen awake. Adjust the device's auto-lock setting instead.",
      { duration: 4000, type: "error" },
    );
    playPresentationWakeLockDesired = false;
    updatePlayPresentationWakeButton();
    return;
  }
  // The browser may grant a request after the user closes or reopens the
  // presenter. A stale grant must release only its own sentinel.
  const request = {};
  playPresentationWakeRequest = request;
  updatePlayPresentationWakeButton();
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (playPresentationWakeRequest !== request) {
      await lock.release();
      return;
    }
    playPresentationWakeRequest = null;
    playPresentationWakeLock = lock;
    lock.addEventListener("release", () => {
      if (playPresentationWakeLock !== lock) return;
      playPresentationWakeLock = null;
      if (!document.hidden) playPresentationWakeLockDesired = false;
      updatePlayPresentationWakeButton();
    }, { once: true });
  } catch (_err) {
    if (playPresentationWakeRequest !== request) return;
    playPresentationWakeRequest = null;
    playPresentationWakeLockDesired = false;
    playPresentationToast(
      "Couldn't keep the screen awake. Adjust the device's auto-lock setting instead.",
      { duration: 4000, type: "error" },
    );
  }
  updatePlayPresentationWakeButton();
}

async function releasePlayPresentationWakeLock() {
  playPresentationWakeRequest = null;
  const lock = playPresentationWakeLock;
  playPresentationWakeLock = null;
  updatePlayPresentationWakeButton();
  try {
    await lock?.release();
  } catch (_err) {
    // A system release can race the explicit release.
  }
}

function togglePlayPresentationWakeLock() {
  if (playPresentationWakeLockDesired || playPresentationWakeLock) {
    playPresentationWakeLockDesired = false;
    releasePlayPresentationWakeLock();
  } else {
    playPresentationWakeLockDesired = true;
    requestPlayPresentationWakeLock();
  }
}

// Wake Lock is auto-released by the browser when the tab is hidden; re-acquire
// it when the presentation tab becomes visible again and the user still wants it.
function handlePlayPresentationWakeVisibility() {
  if (document.hidden) {
    if (playPresentationWakeLock || playPresentationWakeRequest) releasePlayPresentationWakeLock();
    return;
  }
  if (!playPresentationWakeLockDesired || playPresentationWakeLock) return;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  requestPlayPresentationWakeLock();
}

// ---- Diagram zoom / pan (M-042) --------------------------------------------
// Manual zoom + drag-to-pan on the play diagram. Zoom-to-fit is the default
// (the canvas already fits the frame at scale 1). Panning only engages while
// zoomed in, so it never competes with swipe navigation at fit scale.
function getPlayPresentationDiagramCanvas() {
  return document.querySelector(
    "#playPresentationDiagram .pp-diagram-canvas",
  );
}

function updatePlayPresentationZoomControls() {
  const out = document.getElementById("playPresentationZoomOut");
  const inBtn = document.getElementById("playPresentationZoomIn");
  const reset = document.getElementById("playPresentationZoomReset");
  const z = playPresentationZoom;
  const ready = !!playPresentationImageRect;
  const tele = document.getElementById("playPresentationTeleBtn");
  if (tele) tele.disabled = !ready;
  if (out) out.disabled = !ready || z.scale <= PLAY_PRESENTATION_ZOOM_MIN + 0.001;
  if (inBtn) inBtn.disabled = !ready || z.scale >= PLAY_PRESENTATION_ZOOM_MAX - 0.001;
  if (reset) {
    reset.disabled = !ready || (z.scale <= 1.001 && z.x === 0 && z.y === 0);
    reset.closest(".pp-zoom-controls")?.classList.toggle("pp-can-reset", !reset.disabled);
    reset.textContent = `${Math.round(z.scale * 100)}%`;
  }
}

function applyPlayPresentationZoomTransform() {
  const canvas = getPlayPresentationDiagramCanvas();
  const frame = document.getElementById("playPresentationDiagram");
  const z = playPresentationZoom;
  if (canvas) {
    canvas.style.transformOrigin = "center center";
    canvas.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.scale})`;
  }
  if (frame) {
    frame.classList.toggle("pp-diagram-zoomed", z.scale > 1.001);
  }
  redrawPlayPresentationTele();
  updatePlayPresentationZoomControls();
}

function clampPlayPresentationPan() {
  const frame = document.getElementById("playPresentationDiagram");
  if (!frame) return;
  const z = playPresentationZoom;
  const maxX = ((z.scale - 1) * frame.clientWidth) / 2;
  const maxY = ((z.scale - 1) * frame.clientHeight) / 2;
  z.x = Math.max(-maxX, Math.min(maxX, z.x));
  z.y = Math.max(-maxY, Math.min(maxY, z.y));
}

function setPlayPresentationZoomScale(scale, origin = playPresentationZoom, focalX = 0, focalY = 0) {
  if (!playPresentationImageRect) return;
  const z = playPresentationZoom;
  const next = Math.max(PLAY_PRESENTATION_ZOOM_MIN, Math.min(PLAY_PRESENTATION_ZOOM_MAX, scale));
  if (next <= 1.001) {
    resetPlayPresentationZoom();
    return;
  }
  // Keep the point under the fingers anchored. Button zoom uses the center
  // of the current view, including any existing pan.
  const ratio = next / origin.scale;
  z.x = focalX - ((origin.focalX ?? focalX) - origin.x) * ratio;
  z.y = focalY - ((origin.focalY ?? focalY) - origin.y) * ratio;
  z.scale = next;
  clampPlayPresentationPan();
  applyPlayPresentationZoomTransform();
}

function zoomPlayPresentationIn() {
  setPlayPresentationZoomScale(playPresentationZoom.scale + PLAY_PRESENTATION_ZOOM_STEP);
}

function zoomPlayPresentationOut() {
  setPlayPresentationZoomScale(playPresentationZoom.scale - PLAY_PRESENTATION_ZOOM_STEP);
}

function resetPlayPresentationZoom() {
  if (playPresentationZoom.scale > 1.001 && playPresentationAutoAdvanceTimer) {
    restartPlayPresentationAutoAdvance();
  }
  playPresentationZoom = { scale: 1, x: 0, y: 0 };
  playPresentationPan = null;
  applyPlayPresentationZoomTransform();
}

// Attaches drag-to-pan to a freshly rendered diagram frame. Pointer Events keep
// mouse, touch, and Apple Pencil consistent; panning only runs while zoomed.
// Also adds pinch-to-zoom and double-tap-to-zoom for phones.
function attachPlayPresentationPan(frame) {
  if (!frame) return;
  // A retry can reuse the existing frame.
  if (frame._ppPanBound) return;
  frame._ppPanBound = true;
  frame.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || playPresentationTeleEnabled || playPresentationZoom.scale <= 1.001) return;
    if (event.button && event.button !== 0) return;
    playPresentationPan = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: playPresentationZoom.x,
      originY: playPresentationZoom.y,
    };
    frame.setPointerCapture?.(event.pointerId);
    frame.classList.add("pp-diagram-panning");
    event.preventDefault();
  });
  frame.addEventListener("pointermove", (event) => {
    if (!playPresentationPan || event.pointerId !== playPresentationPan.pointerId) {
      return;
    }
    playPresentationZoom.x =
      playPresentationPan.originX + (event.clientX - playPresentationPan.startX);
    playPresentationZoom.y =
      playPresentationPan.originY + (event.clientY - playPresentationPan.startY);
    clampPlayPresentationPan();
    applyPlayPresentationZoomTransform();
    event.preventDefault();
  });
  const endPan = (event) => {
    if (!playPresentationPan || event.pointerId !== playPresentationPan.pointerId) {
      return;
    }
    playPresentationPan = null;
    frame.classList.remove("pp-diagram-panning");
    if (frame.hasPointerCapture?.(event.pointerId)) frame.releasePointerCapture(event.pointerId);
  };
  frame.addEventListener("pointerup", endPan);
  frame.addEventListener("pointercancel", endPan);
  frame.addEventListener("lostpointercapture", endPan);

  let pinch = null;
  let tap = null;
  let previousTap = null;
  const focalPoint = (a, b = a) => {
    const rect = frame.getBoundingClientRect();
    return {
      focalX: (a.clientX + b.clientX - rect.left - rect.right) / 2,
      focalY: (a.clientY + b.clientY - rect.top - rect.bottom) / 2,
    };
  };
  const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const cancelGesture = () => { pinch = tap = previousTap = null; };
  frame.addEventListener("touchcancel", cancelGesture);
  frame.addEventListener("touchstart", (event) => {
    if (playPresentationTeleEnabled) return cancelGesture();
    const [a, b] = event.touches;
    if (event.touches.length === 1) {
      tap = { clientX: a.clientX, clientY: a.clientY, time: Date.now() };
      return;
    }
    cancelGesture();
    playPresentationPan = null;
    frame.classList.remove("pp-diagram-panning");
    if (event.touches.length !== 2) return;
    pinch = { ...playPresentationZoom, ...focalPoint(a, b), distance: distance(a, b) };
    event.preventDefault();
  }, { passive: false });
  frame.addEventListener("touchmove", (event) => {
    const [a, b] = event.touches;
    if (tap && a && distance(tap, a) > 10) tap = previousTap = null;
    if (!pinch?.distance || event.touches.length !== 2) return;
    const { focalX, focalY } = focalPoint(a, b);
    setPlayPresentationZoomScale(pinch.scale * distance(a, b) / pinch.distance, pinch, focalX, focalY);
    event.preventDefault();
  }, { passive: false });
  frame.addEventListener("touchend", (event) => {
    const touch = event.changedTouches[0];
    const now = Date.now();
    if (!tap || !touch || event.touches.length || playPresentationTeleEnabled ||
        now - tap.time > 300 || distance(tap, touch) > 10) {
      cancelGesture();
      return;
    }
    const doubleTap = previousTap && now - previousTap.time < 320 && distance(previousTap, tap) <= 28;
    previousTap = doubleTap ? null : tap;
    tap = null;
    if (!doubleTap) return;
    event.preventDefault();
    if (playPresentationZoom.scale > 1.001) resetPlayPresentationZoom();
    else {
      const { focalX, focalY } = focalPoint(touch);
      setPlayPresentationZoomScale(2.5, playPresentationZoom, focalX, focalY);
    }
  }, { passive: false });
}

// Telestrator points stay in source coordinates across rotation. Each
// stroke is replayed in order, so Undo just pops the last
// stroke and Clear empties the list. Pointer Events cover mouse, touch, and
// Apple Pencil; the canvas captures pointers so drawing never navigates plays.
function getPlayPresentationTeleNormPoint(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  const { scale, x, y } = playPresentationZoom;
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const pointerX = Math.max(0, Math.min(width, event.clientX - rect.left));
  const pointerY = Math.max(0, Math.min(height, event.clientY - rect.top));
  const image = playPresentationImageRect;
  return {
    x: (0.5 + ((pointerX - x) / width - 0.5) / scale - image.x) / image.width,
    y: (0.5 + ((pointerY - y) / height - 0.5) / scale - image.y) / image.height,
  };
}

function drawPlayPresentationTeleStroke(ctx, stroke, w, h) {
  const pts = stroke.points;
  if (!pts || !pts.length) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ctx.globalCompositeOperation =
    stroke.tool === "eraser" ? "destination-out" : "source-over";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth =
    stroke.tool === "eraser" ? stroke.width * dpr * 4 : stroke.width * dpr;
  const image = playPresentationImageRect;
  const toPx = (p) => ({
    x: (image.x + p.x * image.width) * w,
    y: (image.y + p.y * image.height) * h,
  });

  if (stroke.tool === "arrow" && pts.length >= 2) {
    const a = toPx(pts[0]);
    const b = toPx(pts[pts.length - 1]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const head = Math.max(12 * dpr, ctx.lineWidth * 3);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(
      b.x - head * Math.cos(angle - Math.PI / 6),
      b.y - head * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      b.x - head * Math.cos(angle + Math.PI / 6),
      b.y - head * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath();
    ctx.fill();
  } else if (stroke.tool === "circle" && pts.length >= 2) {
    const a = toPx(pts[0]);
    const b = toPx(pts[pts.length - 1]);
    ctx.beginPath();
    ctx.ellipse(
      (a.x + b.x) / 2,
      (a.y + b.y) / 2,
      Math.max(Math.abs(b.x - a.x) / 2, 2),
      Math.max(Math.abs(b.y - a.y) / 2, 2),
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  } else {
    const first = toPx(pts[0]);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < pts.length; i += 1) {
      const p = toPx(pts[i]);
      ctx.lineTo(p.x, p.y);
    }
    if (pts.length === 1) ctx.lineTo(first.x + 0.1, first.y + 0.1);
    ctx.stroke();
  }
}

function redrawPlayPresentationTele() {
  const ctx = playPresentationTeleCtx;
  const canvas = playPresentationTeleCanvas;
  if (!ctx || !canvas || !playPresentationImageRect) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const { scale, x, y } = playPresentationZoom;
  // Replay marks in diagram coordinates while the pointer canvas stays fixed.
  ctx.setTransform(scale, 0, 0, scale,
    canvas.width * ((1 - scale) / 2 + x / Math.max(1, canvas.clientWidth)),
    canvas.height * ((1 - scale) / 2 + y / Math.max(1, canvas.clientHeight)),
  );
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const strokes = playPresentationTeleActive
    ? playPresentationTeleStrokes.concat([playPresentationTeleActive])
    : playPresentationTeleStrokes;
  for (const stroke of strokes) {
    drawPlayPresentationTeleStroke(ctx, stroke, canvas.width, canvas.height);
  }
  ctx.globalCompositeOperation = "source-over";
}

function applyPlayPresentationTeleAction(strokes, action) {
  if (action?.type === "clear") return [];
  if (action?.type === "stroke" && action.stroke) return [...strokes, action.stroke];
  return strokes;
}

function rebuildPlayPresentationTeleFromHistory() {
  let strokes = playPresentationTeleHistoryBaseStrokes.slice();
  playPresentationTeleHistory.slice(0, playPresentationTeleHistoryIndex).forEach((action) => {
    strokes = applyPlayPresentationTeleAction(strokes, action);
  });
  playPresentationTeleStrokes = strokes;
  updatePlayPresentationTeleControls();
  redrawPlayPresentationTele();
}

function commitPlayPresentationTeleAction(action) {
  if (!action?.type) return;
  playPresentationTeleHistory = playPresentationTeleHistory.slice(0, playPresentationTeleHistoryIndex);
  playPresentationTeleHistory.push(action);
  playPresentationTeleHistoryIndex = playPresentationTeleHistory.length;
  const overflow = playPresentationTeleHistory.length - PLAY_PRESENTATION_TELE_MAX_HISTORY_ACTIONS;
  if (overflow > 0) {
    const retired = playPresentationTeleHistory.splice(0, overflow);
    retired.forEach((retiredAction) => {
      playPresentationTeleHistoryBaseStrokes = applyPlayPresentationTeleAction(
        playPresentationTeleHistoryBaseStrokes,
        retiredAction,
      );
    });
    playPresentationTeleHistoryIndex = Math.max(0, playPresentationTeleHistoryIndex - overflow);
  }
  rebuildPlayPresentationTeleFromHistory();
}

function resetPlayPresentationTeleBoard() {
  playPresentationRenderPending = false;
  playPresentationTeleStrokes = [];
  playPresentationTeleHistory = [];
  playPresentationTeleHistoryIndex = 0;
  playPresentationTeleHistoryBaseStrokes = [];
  playPresentationTeleActive = null;
  updatePlayPresentationTeleControls();
  redrawPlayPresentationTele();
}

function resizePlayPresentationTeleCanvas() {
  const canvas = playPresentationTeleCanvas;
  const frame = document.getElementById("playPresentationDiagram");
  if (!canvas || !frame) return;
  const width = Math.max(1, frame.clientWidth);
  const height = Math.max(1, frame.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  redrawPlayPresentationTele();
}

function attachPlayPresentationTelePointer(canvas) {
  canvas.addEventListener("pointerdown", (event) => {
    if (!playPresentationImageRect || !playPresentationTeleEnabled || !event.isPrimary) return;
    if (event.button && event.button !== 0) return;
    canvas.setPointerCapture?.(event.pointerId);
    playPresentationTeleActive = {
      tool: playPresentationTeleTool,
      color: playPresentationTeleColor,
      width: playPresentationTeleWidth / playPresentationZoom.scale,
      pointerId: event.pointerId,
      points: [getPlayPresentationTeleNormPoint(canvas, event)],
    };
    redrawPlayPresentationTele();
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (
      !playPresentationTeleActive ||
      event.pointerId !== playPresentationTeleActive.pointerId
    ) {
      return;
    }
    const pt = getPlayPresentationTeleNormPoint(canvas, event);
    const tool = playPresentationTeleActive.tool;
    if (tool === "arrow" || tool === "circle") {
      playPresentationTeleActive.points = [
        playPresentationTeleActive.points[0],
        pt,
      ];
    } else if (playPresentationTeleActive.points.length < PLAY_PRESENTATION_TELE_MAX_POINTS_PER_STROKE) {
      playPresentationTeleActive.points.push(pt);
    } else {
      // Preserve the current end point while preventing a long Pencil hold
      // from creating an unbounded in-memory session payload.
      playPresentationTeleActive.points[playPresentationTeleActive.points.length - 1] = pt;
    }
    redrawPlayPresentationTele();
    event.preventDefault();
  });
  const finishStroke = (event) => {
    if (
      !playPresentationTeleActive ||
      event.pointerId !== playPresentationTeleActive.pointerId
    ) {
      return;
    }
    const stroke = playPresentationTeleActive;
    playPresentationTeleActive = null;
    // Release only after clearing the active pointer. Some browsers emit
    // lostpointercapture synchronously, and that must not commit twice.
    canvas.releasePointerCapture?.(event.pointerId);
    if (stroke.points.length) {
      delete stroke.pointerId;
      // A new stroke establishes a new history branch, so previously undone
      // work can no longer be replayed.
      commitPlayPresentationTeleAction({ type: "stroke", stroke });
    }
    if (playPresentationRenderPending) renderPlayPresentation();
  };
  canvas.addEventListener("pointerup", finishStroke);
  canvas.addEventListener("pointercancel", finishStroke);
  canvas.addEventListener("lostpointercapture", finishStroke);
}

function ensurePlayPresentationTeleCanvas() {
  const frame = document.getElementById("playPresentationDiagram");
  if (!frame) {
    playPresentationTeleCanvas = null;
    playPresentationTeleCtx = null;
    return;
  }
  let canvas = frame.querySelector(".pp-telestrator-canvas");
  if (!playPresentationTeleEnabled || !playPresentationImageRect) {
    if (canvas) canvas.remove();
    playPresentationTeleCanvas = null;
    playPresentationTeleCtx = null;
    frame.classList.remove("pp-telestrator-on");
    return;
  }
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.className = "pp-telestrator-canvas";
    canvas.setAttribute("aria-hidden", "true");
    frame.appendChild(canvas);
    attachPlayPresentationTelePointer(canvas);
  }
  playPresentationTeleCanvas = canvas;
  playPresentationTeleCtx = canvas.getContext("2d");
  frame.classList.add("pp-telestrator-on");
  resizePlayPresentationTeleCanvas();
}

function updatePlayPresentationTeleControls() {
  const undo = document.getElementById("playPresentationTeleUndo");
  const redo = document.getElementById("playPresentationTeleRedo");
  const clear = document.getElementById("playPresentationTeleClear");
  const exportButton = document.getElementById("playPresentationTeleExport");
  const empty = playPresentationTeleStrokes.length === 0;
  // Clear Board can leave the visible board empty while still being the last
  // reversible action, so Undo follows the history cursor—not pixel/stroke
  // visibility.
  if (undo) undo.disabled = playPresentationTeleHistoryIndex <= 0;
  if (redo) redo.disabled = playPresentationTeleHistoryIndex >= playPresentationTeleHistory.length;
  if (clear) clear.disabled = empty;
  if (exportButton) exportButton.disabled = empty;
}

function updatePlayPresentationTeleButton() {
  const btn = document.getElementById("playPresentationTeleBtn");
  if (!btn) return;
  btn.classList.toggle("active", playPresentationTeleEnabled);
  btn.setAttribute("aria-pressed", playPresentationTeleEnabled ? "true" : "false");
}

function setPlayPresentationTeleTool(tool) {
  if (!PLAY_PRESENTATION_TELE_TOOLS.has(tool)) return;
  playPresentationTeleTool = tool;
  document.querySelectorAll("[data-pp-tele-tool]").forEach((btn) => {
    const on = btn.dataset.ppTeleTool === tool;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function setPlayPresentationTeleColor(color) {
  if (typeof color !== "string" || !color) return;
  playPresentationTeleColor = color;
  document.querySelectorAll("[data-pp-tele-color]").forEach((btn) => {
    const on = btn.dataset.ppTeleColor === color;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function setPlayPresentationTeleWidth(width) {
  const value = parseInt(width, 10) || 5;
  playPresentationTeleWidth = value;
  document.querySelectorAll("[data-pp-tele-width]").forEach((btn) => {
    const on = parseInt(btn.dataset.ppTeleWidth, 10) === value;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function undoPlayPresentationTele() {
  if (playPresentationTeleHistoryIndex <= 0) return;
  playPresentationTeleActive = null;
  playPresentationTeleHistoryIndex -= 1;
  rebuildPlayPresentationTeleFromHistory();
  const undone = playPresentationTeleHistory[playPresentationTeleHistoryIndex];
  announcePlayPresentationTele(undone?.type === "clear" ? "Board restored." : "Stroke undone.");
}

function redoPlayPresentationTele() {
  if (playPresentationTeleHistoryIndex >= playPresentationTeleHistory.length) return;
  playPresentationTeleActive = null;
  const redone = playPresentationTeleHistory[playPresentationTeleHistoryIndex];
  playPresentationTeleHistoryIndex += 1;
  rebuildPlayPresentationTeleFromHistory();
  announcePlayPresentationTele(redone?.type === "clear" ? "Board cleared again." : "Stroke restored.");
}

function clearPlayPresentationTele() {
  if (!playPresentationTeleStrokes.length) return;
  playPresentationTeleActive = null;
  commitPlayPresentationTeleAction({ type: "clear" });
  announcePlayPresentationTele("Board cleared. Undo is available.");
}

function getPlayPresentationImageBasename() {
  const item = playPresentationState.items[playPresentationState.index];
  const label = getPlayPresentationSlideLabel(item);
  const safeLabel = String(label || "play")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96) || "play";
  return safeLabel;
}

async function downloadPlayPresentationBlob(blob, filename) {
  if ((navigator.maxTouchPoints || matchMedia("(pointer: coarse)").matches) && navigator.share && navigator.canShare) {
    try {
      const files = [new File([blob], filename, { type: blob.type })];
      if (navigator.canShare({ files })) {
        await navigator.share({ files });
        return "shared";
      }
    } catch (error) {
      if (error.name === "AbortError") return "cancelled";
      showToast("Sharing unavailable. Downloading the image instead.", { type: "info" });
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  return "downloaded";
}

async function downloadPlayPresentationImage() {
  const image = playPresentationSourceImage;
  if (!image || isPlayerPresentationRole()) return;
  const filename = `${getPlayPresentationImageBasename()}.png`;
  try {
    // Export the full decoded diagram independently of pan, zoom and ink.
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG encoding failed");
    if (image !== playPresentationSourceImage || isPlayerPresentationRole()) return;
    await downloadPlayPresentationBlob(blob, filename);
  } catch (error) {
    console.warn("Diagram download failed:", error);
    showToast("Could not save the diagram. Please try again.", { type: "error" });
  }
}

async function exportPlayPresentationTeleJpg() {
  if (isPlayerPresentationRole()) return;
  const frame = document.getElementById("playPresentationDiagram");
  const diagram = frame?.querySelector(".pp-diagram-canvas");
  const markup = playPresentationTeleCanvas;
  if (!diagram || !markup || !playPresentationTeleStrokes.length) {
    showToast("Add a telestrator mark before downloading a JPG.", { type: "info" });
    return;
  }

  try {
    const output = document.createElement("canvas");
    output.width = Math.max(1, diagram.width);
    output.height = Math.max(1, diagram.height);
    const context = output.getContext("2d");
    if (!context) throw new Error("Canvas export is unavailable.");
    // Map the zoomed diagram into the visible bounds of the ink canvas.
    const diagramRect = diagram.getBoundingClientRect();
    const markupRect = markup.getBoundingClientRect();
    const sx = output.width / markupRect.width;
    const sy = output.height / markupRect.height;
    const filename = `${getPlayPresentationImageBasename()}-telestration.jpg`;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, output.width, output.height);
    context.drawImage(diagram,
      (diagramRect.left - markupRect.left) * sx,
      (diagramRect.top - markupRect.top) * sy,
      diagramRect.width * sx,
      diagramRect.height * sy,
    );
    context.drawImage(markup, 0, 0, output.width, output.height);
    const blob = await new Promise(resolve => output.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("JPG encoding failed");
    const result = await downloadPlayPresentationBlob(blob, filename);
    if (result === "downloaded") {
      announcePlayPresentationTele("Marked-up diagram downloaded as JPG.");
      playPresentationToast("Marked-up diagram downloaded as JPG", { type: "success" });
    }
  } catch (error) {
    console.warn("telestrator JPG export failed:", error);
    showToast("Could not create the JPG. Please try again.", { type: "error" });
  }
}

function announcePlayPresentationTele(message) {
  const status = document.getElementById("playPresentationTeleStatus");
  if (status) status.textContent = String(message || "");
}

function setPlayPresentationTelestrator(on) {
  playPresentationSwipeStart = null;
  playPresentationTeleEnabled = !!on;
  updatePlayPresentationRotateHint();
  const bar = document.getElementById("playPresentationTeleBar");
  if (bar) bar.hidden = !playPresentationTeleEnabled;
  ensurePlayPresentationTeleCanvas();
  updatePlayPresentationTeleButton();
  updatePlayPresentationTeleControls();
}

function togglePlayPresentationTelestrator() {
  setPlayPresentationTelestrator(!playPresentationTeleEnabled);
}

// ---- Order ------------------------------------------------------------------
function applyPlayPresentationOrder(items, startIndex) {
  if (playPresentationOptions.order !== "reverse") {
    return { items, startIndex };
  }
  const reversed = items.slice().reverse();
  const newStart = items.length - 1 - startIndex;
  return {
    items: reversed,
    startIndex: Math.max(0, Math.min(newStart, reversed.length - 1)),
  };
}

function tracePlayPresentationAction(phase, payload = {}, level = "info") {
  const data = {
    phaseAction: payload.action || "openScriptPresentation",
    source: playPresentationState.source,
    mode: playPresentationState.mode,
    index: playPresentationState.index,
    itemCount: playPresentationState.items.length,
    role:
      typeof getCurrentAuthUser === "function"
        ? getCurrentAuthUser()?.role || ""
        : "",
    activeTab:
      typeof currentActiveTab !== "undefined"
        ? currentActiveTab
        : document.body?.dataset.activeTab || "",
    ...payload,
  };
  if (typeof traceAppAction === "function") {
    traceAppAction(`presentation ${phase}`, data, {}, level);
    return;
  }
  const logger =
    level === "error"
      ? console.error
      : level === "warn"
        ? console.warn
        : console.info;
  logger.call(console, `[BC presentation trace] ${phase}`, data);
}

function isPlayerPresentationRole() {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return currentUser?.role === "player";
}

function getAllowedPlayPresentationModes() {
  return isPlayerPresentationRole()
    ? ["minimum", "player"]
    : ["minimum", "player", "coaches"];
}

function getDefaultPlayPresentationMode(source = playPresentationState.source) {
  if (isPlayerPresentationRole()) {
    return source === "script" ? "player" : "minimum";
  }
  return "minimum";
}

function ensurePlayPresentationModeAllowed(preferredMode) {
  const allowedModes = getAllowedPlayPresentationModes();
  if (allowedModes.includes(preferredMode)) return preferredMode;
  return getDefaultPlayPresentationMode();
}

function getPlayPresentationFooterText() {
  if (isPlayerPresentationRole()) {
    return "←/→ change plays · Home/End first/last · 1 Minimum · 2 Plays · L Lock Position · Esc closes";
  }
  return "←/→ change plays · Home/End first/last · 1 Minimum · 2 Player · 3 Coaches · L Lock Position · Esc closes";
}

function syncPlayPresentationRoleUi() {
  const allowedModes = new Set(getAllowedPlayPresentationModes());
  const playerToggleLabel = isPlayerPresentationRole() ? "Plays" : "Player";
  const footer = document.getElementById("playPresentationFooterHint");
  if (footer) footer.textContent = getPlayPresentationFooterText();

  document.querySelectorAll("[data-presentation-mode]").forEach((button) => {
    const mode = button.dataset.presentationMode;
    const allowed = allowedModes.has(mode);
    button.hidden = !allowed;
    button.setAttribute("aria-hidden", allowed ? "false" : "true");
    if (mode === "player") {
      button.textContent = playerToggleLabel;
    }
  });
}

function getPlayPresentationPositions() {
  if (typeof RESP_POSITIONS !== "undefined" && Array.isArray(RESP_POSITIONS)) {
    return RESP_POSITIONS;
  }
  return [
    { key: "respQ", label: "Q" },
    { key: "respF", label: "F" },
    { key: "respH", label: "H" },
    { key: "respZ", label: "Z" },
    { key: "respX", label: "X" },
    { key: "respY", label: "Y" },
    { key: "respLT", label: "LT" },
    { key: "respLG", label: "LG" },
    { key: "respC", label: "C" },
    { key: "respRG", label: "RG" },
    { key: "respRT", label: "RT" },
  ];
}

function getPlayPresentationPlayLabel(play) {
  return [play?.formation, play?.protection, play?.play]
    .filter(Boolean)
    .join(" ") || "Untitled Play";
}

// The header is intentionally plain text rather than a rendered full call.
// It stays pinned above the portrait scroll surface, so a player can always
// identify the play without returning to the body content.
function getPlayPresentationHeaderTitle(item) {
  // Script rows can add formation tags, shift/motion, custom call text, and
  // other per-practice overrides. Reuse that same text contract in the pinned
  // player header instead of reducing the call to formation/protection/play.
  if (playPresentationState.source === "script") {
    if (item?.callOptions?.hideProtection) {
      return getScriptFullCallText(item.play, item.callOptions).trim() || "Untitled Play";
    }
    const scriptTitle = String(getScriptPlaySummaryText(item?.play) || "").trim();
    if (scriptTitle) return scriptTitle;
  }
  return getPlayPresentationPlayLabel(getPlayPresentationDisplayPlay(item?.play));
}

function getPlayPresentationSlideLabel(item) {
  return playPresentationState.source === "script"
    ? getPlayPresentationHeaderTitle(item)
    : getPlayPresentationPlayLabel(item?.play);
}

function getPlayPresentationCallMarkup(item) {
  if (playPresentationState.source === "script") {
    return getScriptFullCall(item.play, { ...PLAY_PRESENTATION_CALL_OPTIONS, ...item.callOptions });
  }
  return getFullCall(getPlayPresentationDisplayPlay(item.play), PLAY_PRESENTATION_CALL_OPTIONS);
}

// The pinned Swipe header needs to answer both questions a player has while
// moving quickly through a script: "which practice am I in?" and "which call
// is this?"  The period remains useful context, but it is never a substitute
// for the actual published script name.
function getPlayPresentationSourceLabel(item) {
  if (playPresentationState.source === "team-stream") return playPresentationState.sourceLabel || "Bulletin Board";
  if (playPresentationState.source !== "script") return "Playbook";
  const scriptName = String(document.getElementById("scriptName")?.value || "").trim();
  const period = String(item?.context || "").trim();
  if (scriptName && period) return `${scriptName} · ${period}`;
  return scriptName || period || "Practice Script";
}

// A practice script can carry visual-only call adjustments (including a
// personnel color override).  Presentation must honor those adjustments for
// coaches and players, but the original play remains the media identity for
// diagrams, clips, signals, and readiness checks.  Never replace item.play
// with this display clone.
function getPlayPresentationDisplayPlay(play) {
  if (!play || play.isSeparator) return play;
  // A script may hide its lineup assignment (sub package and player names),
  // but that must never remove the play's personnel color/marker from a study
  // surface. The call marker and the lineup are separate concerns.
  return typeof getScriptDisplayPlay === "function"
    ? getScriptDisplayPlay(play)
    : play;
}

function getPlayPresentationItemsFromPlaybook() {
  return (Array.isArray(filteredPlays) ? filteredPlays : [])
    .filter(Boolean)
    .map((play, filteredIndex) => ({
      play,
      sourceIndex: filteredIndex,
      context: "Filtered Playbook",
      number: filteredIndex + 1,
    }));
}

function getPlayPresentationItemsFromScript() {
  const items = [];
  let periodLabel = "Practice Script";
  let callOptions = {};
  let playNumber = 0;

  (Array.isArray(script) ? script : []).forEach((entry, scriptIndex) => {
    if (!entry) return;
    if (entry.isSeparator) {
      periodLabel = entry.label || "Period";
      callOptions = getPeriodCallDisplayOptions(entry);
      return;
    }
    playNumber += 1;
    items.push({
      play: entry,
      sourceIndex: scriptIndex,
      context: periodLabel,
      number: playNumber,
      callOptions,
    });
  });
  return items;
}

function openSelectedPlaybookPresentation(trigger = document.activeElement) {
  const items = getPlayPresentationItemsFromPlaybook();
  if (items.length === 0) {
    tracePlayPresentationAction(
      "open failed",
      {
        action: "openSelectedPlaybookPresentation",
        reason: "no-filtered-playbook-items",
      },
      "warn",
    );
    showToast("No filtered plays are available to present.", { type: "warning" });
    return false;
  }
  const selectedIndex = getVisiblePlaybookSelectedIndex();
  const targetIndex = selectedIndex >= 0 ? selectedIndex : currentPage * PLAYS_PER_PAGE;
  const startIndex = Math.max(
    0,
    items.findIndex((item) => item.sourceIndex === targetIndex),
  );
  return openPlayPresentation(items, startIndex, "playbook", { trigger });
}

function openPlaybookPresentation(filteredIndex, trigger = document.activeElement) {
  const targetIndex = parseInt(filteredIndex, 10);
  const items = getPlayPresentationItemsFromPlaybook();
  const startIndex = items.findIndex((item) => item.sourceIndex === targetIndex);
  if (startIndex < 0) {
    tracePlayPresentationAction(
      "open failed",
      {
        action: "openPlaybookPresentation",
        filteredIndex,
        reason: "playbook-index-not-found",
      },
      "warn",
    );
    return false;
  }
  selectPlaybookRow(targetIndex);
  const play = items[startIndex].play;
  const returnFocus = () => {
    if (trigger?.isConnected && trigger.getClientRects().length) return trigger;
    if (currentActiveTab !== "playbook") return null;
    // Diagram readiness can replace the source row while the presenter is open.
    const index = filteredPlays.findIndex((candidate) => samePlayRef(candidate, play));
    if (index < 0) return null;
    const selector = trigger?.hasAttribute("data-img-play-idx")
      ? `[data-img-play-idx="${index}"]`
      : `[data-action="openPlaybookPresentation"][data-arg="${index}"]`;
    return [...document.querySelectorAll(`#playbook ${selector}`)].find((button) => button.getClientRects().length);
  };
  return openPlayPresentation(items, startIndex, "playbook", { returnContext: { focus: returnFocus } });
}

function getScriptPresentationRowReturnFocus(item, trigger) {
  const grid = trigger?.closest?.("#scriptPlays");
  if (!grid || !item?.play || !trigger.dataset.action) return null;
  const indexAttribute = trigger.hasAttribute("data-arg") ? "data-arg" : "data-idx";
  const action = CSS.escape(trigger.dataset.action);
  const candidates = (index) => [...grid.querySelectorAll(`[data-action="${action}"][${indexAttribute}="${index}"]`)];
  const position = candidates(item.sourceIndex).indexOf(trigger);
  if (position < 0) return null;
  return () => {
    const control = trigger.isConnected ? trigger : candidates(script.indexOf(item.play))[position];
    return control?.getClientRects().length ? control : control?.closest("details")?.querySelector("summary");
  };
}

function openScriptPresentation(scriptIndex, options = {}) {
  const targetIndex = parseInt(scriptIndex, 10);
  const items = getPlayPresentationItemsFromScript();
  if (items.length === 0) {
    tracePlayPresentationAction(
      "open failed",
      {
        action: "openScriptPresentation",
        scriptIndex,
        reason: "no-script-items",
      },
      "warn",
    );
    showToast("Add a play to the script before presenting.", {
      type: "warning",
    });
    return false;
  }
  const requestedIndex = Number.isInteger(targetIndex)
    ? items.findIndex((item) => item.sourceIndex === targetIndex)
    : -1;
  const selectedIndex = items.findIndex((item) => bulkSelectedRows.has(script[item.sourceIndex]));
  const defaultIndex = playPresentationOptions.order === "reverse" ? items.length - 1 : 0;
  const returnFocus = options.returnContext?.focus || getScriptPresentationRowReturnFocus(items[requestedIndex], options.trigger);
  return openPlayPresentation(
    items,
    requestedIndex >= 0 ? requestedIndex : selectedIndex >= 0 ? selectedIndex : defaultIndex,
    "script",
    returnFocus ? { ...options, returnContext: { ...options.returnContext, focus: returnFocus } } : options,
  );
}

function getPlayPresentationViewportSize() {
  const viewport = window.visualViewport;
  return {
    width: Math.max(1, Math.round(viewport?.width || window.innerWidth || 1)),
    height: Math.max(1, Math.round(viewport?.height || window.innerHeight || 1)),
  };
}

function isPlayPresentationMobileViewport() {
  const { width, height } = getPlayPresentationViewportSize();
  const coarsePointer =
    window.matchMedia?.("(pointer: coarse)")?.matches ||
    window.matchMedia?.("(hover: none)")?.matches;
  return Boolean(coarsePointer || Math.min(width, height) <= 760);
}

function resizePlayPresentationDiagram(value) {
  const width = Math.min(65, Math.max(35, Number(value) || 55));
  document.getElementById("playPresentationOverlay").style.setProperty("--pp-split", width + "%");
}

function closePlayPresentationMore() {
  const button = document.getElementById("playPresentationMore");
  if (button?.getAttribute("aria-expanded") !== "true") return false;
  const tools = document.getElementById("playPresentationTools");
  revealPlayPresentationHud();
  if (tools.contains(document.activeElement)) button.focus({ preventScroll: true });
  button.setAttribute("aria-expanded", "false");
  return true;
}

function togglePlayPresentationMore() {
  if (closePlayPresentationMore()) return;
  const button = document.getElementById("playPresentationMore");
  button.setAttribute("aria-expanded", "true");
  const tools = document.getElementById("playPresentationTools");
  tools.scrollTop = 0;
  const first = Array.from(tools.querySelectorAll("button, input")).find((el) => el.getClientRects().length);
  first?.focus({ preventScroll: true });
  revealPlayPresentationHud(false);
}

// Close the disclosure before delegated actions open a nested layer.
document.addEventListener("click", (event) => {
  if (event.target.closest?.("#playPresentationMore")) return;
  if (event.target.closest?.("#playPresentationTools") && !event.target.closest("button")) return;
  closePlayPresentationMore();
}, true);

function syncPlayPresentationMobileLandscape() {
  playPresentationViewportSyncFrame = 0;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;

  const { width, height } = getPlayPresentationViewportSize();
  const isMobile = isPlayPresentationMobileViewport();
  const isLandscape = width > height;
  const sizeKey = `${width}x${height}:${isMobile ? "mobile" : "desktop"}:${isLandscape ? "landscape" : "portrait"}`;
  if (sizeKey === playPresentationViewportKey) return;

  playPresentationViewportKey = sizeKey;
  closePlayPresentationMore();
  const modes = overlay.querySelector(".pp-mode-switcher");
  const tools = document.getElementById("playPresentationTools");
  const compact = isMobile && (width < 900 || matchMedia("(pointer: coarse)").matches);
  overlay.classList.toggle("pp-touch-layout", compact);
  const fullscreen = document.getElementById("playPresentationFullscreenBtn");
  if (compact && width < 400) tools.append(fullscreen);
  else document.getElementById("playPresentationClose").before(fullscreen);
  if (compact && width < 850) tools.prepend(modes);
  else overlay.querySelector(".pp-header-actions").before(modes);
  overlay.classList.toggle("pp-mobile", isMobile);
  overlay.classList.toggle("pp-natural-landscape", isMobile && isLandscape);
  overlay.classList.toggle("pp-natural-portrait", isMobile && !isLandscape);
  document.body.classList.toggle("play-presentation-mobile", isMobile);
  updatePlayPresentationProjectorPrompt();
  updatePlayPresentationRotateHint();
}

// Show a rotate recommendation only when the active mode cannot fit the current
// portrait viewport (the diagram-bearing body overflows). Hidden in landscape,
// on desktop, or once dismissed for the session.
function updatePlayPresentationRotateHint() {
  const hint = document.getElementById("playPresentationRotateHint");
  if (!hint) return;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) {
    hint.hidden = true;
    return;
  }
  const body = document.getElementById("playPresentationBody");
  const { width, height } = getPlayPresentationViewportSize();
  const isLandscape = width > height;
  const overflow =
    body
      ? body.scrollHeight - body.clientHeight > PLAY_PRESENTATION_ROTATE_OVERFLOW
      : false;
  const shouldShow =
    isPlayPresentationMobileViewport() &&
    !isLandscape &&
    playPresentationState.mode !== "player" && !playPresentationBusy(overlay) &&
    !playPresentationRotateHintDismissed &&
    overflow;
  hint.hidden = !shouldShow;
}

function dismissPlayPresentationRotateHint() {
  playPresentationRotateHintDismissed = true;
  const hint = document.getElementById("playPresentationRotateHint");
  if (hint) hint.hidden = true;
}

function cleanupPlayPresentationMobileLandscape() {
  const overlay = document.getElementById("playPresentationOverlay");
  overlay?.classList.remove(
    "pp-mobile",
    "pp-natural-landscape",
    "pp-natural-portrait",
  );
  playPresentationViewportKey = "";
  if (playPresentationViewportSyncFrame) {
    cancelAnimationFrame(playPresentationViewportSyncFrame);
    playPresentationViewportSyncFrame = 0;
  }
  document.body.classList.remove("play-presentation-mobile");
  playPresentationSwipeStart = null;
  const rotateHint = document.getElementById("playPresentationRotateHint");
  if (rotateHint) rotateHint.hidden = true;
}

function queuePlayPresentationViewportSync() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  if (playPresentationViewportSyncFrame) return;
  playPresentationViewportSyncFrame = requestAnimationFrame(() => {
    playPresentationViewportSyncFrame = 0;
    syncPlayPresentationMobileLandscape();
    syncPlayPresentationHeaderOffset();
  });
}

function setPlayPresentationOverlayOpen(overlay, open) {
  if (!overlay) return;
  overlay.classList.toggle("show", open);
  overlay.classList.toggle("is-open", open);
  overlay.dataset.presentationOpen = open ? "true" : "false";
  overlay.setAttribute("aria-hidden", open ? "false" : "true");
  if (open) {
    overlay.removeAttribute("hidden");
    overlay.removeAttribute("inert");
    overlay.style.setProperty("display", "flex", "important");
    overlay.style.setProperty("visibility", "visible");
    overlay.style.setProperty("opacity", "1");
    overlay.style.setProperty("pointer-events", "auto");
    overlay.style.setProperty("z-index", "var(--z-skip-link)");
  } else {
    overlay.setAttribute("hidden", "");
    overlay.setAttribute("inert", "");
    overlay.style.removeProperty("display");
    overlay.style.removeProperty("visibility");
    overlay.style.removeProperty("opacity");
    overlay.style.removeProperty("pointer-events");
    overlay.style.removeProperty("z-index");
  }
}

function isPlayPresentationOverlayVisible(overlay) {
  if (!overlay?.classList.contains("is-open")) return false;
  const computed = window.getComputedStyle(overlay);
  return Boolean(
    computed.display !== "none" &&
    computed.visibility !== "hidden" &&
    computed.opacity !== "0" &&
    computed.pointerEvents !== "none",
  );
}

function ensurePlayPresentationOverlayDisplayed(overlay, phase = "open") {
  if (!overlay?.classList.contains("is-open")) return false;
  const computed = window.getComputedStyle(overlay);
  if (isPlayPresentationOverlayVisible(overlay)) return true;
  overlay.style.setProperty("display", "flex", "important");
  overlay.style.setProperty("visibility", "visible");
  overlay.style.setProperty("opacity", "1");
  overlay.style.setProperty("pointer-events", "auto");
  tracePlayPresentationAction(
    "display repaired",
    {
      action: "openScriptPresentation",
      phase,
      className: overlay.className,
      computedDisplay: computed.display,
      computedVisibility: computed.visibility,
      computedOpacity: computed.opacity,
      computedPointerEvents: computed.pointerEvents,
    },
    "warn",
  );
  return isPlayPresentationOverlayVisible(overlay);
}

function openPlayPresentation(items, startIndex, source, options = {}) {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay || !Array.isArray(items) || items.length === 0) {
    tracePlayPresentationAction(
      "open failed",
      {
        action:
          source === "playbook"
            ? "openPlaybookPresentation"
            : "openScriptPresentation",
        reason: !overlay ? "overlay-missing" : "no-items",
        requestedStartIndex: startIndex,
        requestedSource: source,
        requestedItemCount: Array.isArray(items) ? items.length : -1,
      },
      "warn",
    );
    return false;
  }

  const requestedReturn = options?.returnContext || null;
  const requestedFocus = requestedReturn?.focus || options?.trigger;
  playPresentationState.returnFocus =
    requestedFocus instanceof HTMLElement || typeof requestedFocus === "function"
      ? requestedFocus
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  playPresentationState.returnContext = requestedReturn?.tab
    ? {
      tab: String(requestedReturn.tab),
      scrollY: Number.isFinite(Number(requestedReturn.scrollY))
        ? Math.max(0, Number(requestedReturn.scrollY))
        : null,
    }
    : null;
  const isTeamStream = source === "team-stream";
  playPresentationWasNativeFullscreen = document.fullscreenElement === overlay;
  playPresentationFullscreenExitRequested = false;
  const closeButton = document.getElementById("playPresentationClose");
  if (closeButton) {
    const label = isTeamStream ? options.backLabel || "Back to Bulletin Board" : "Close presentation";
    closeButton.textContent = isTeamStream ? "← Back" : "✕";
    closeButton.title = label;
    closeButton.setAttribute("aria-label", label);
    closeButton.toggleAttribute("data-team-stream-return", isTeamStream);
  }
  const safeStart = Math.max(0, Math.min(parseInt(startIndex, 10) || 0, items.length - 1));
  const ordered = isTeamStream ? { items, startIndex: safeStart } : applyPlayPresentationOrder(items, safeStart);
  document.getElementById("playPresentationBody").scrollTop = 0;
  playPresentationState.items = ordered.items;
  playPresentationState.index = ordered.startIndex;
  playPresentationState.source = isTeamStream ? "team-stream" : source === "script" ? "script" : "playbook";
  playPresentationState.sourceLabel = isTeamStream ? String(options.sourceLabel || "Bulletin Board") : "";
  playPresentationState.mode = ensurePlayPresentationModeAllowed(
    playPresentationState.mode,
  );
  if (isTeamStream) clearPlayPresentationResume();
  if (!isTeamStream && getAllowedPlayPresentationModes().includes(options.resumeMode)) {
    playPresentationState.mode = options.resumeMode;
  } else if (isTeamStream || (isPlayerPresentationRole() && playPresentationState.source === "script")) {
    playPresentationState.mode = "player";
  } else if (
    playPresentationState.source === "script" &&
    playPresentationState.mode === "minimum" &&
    getAllowedPlayPresentationModes().includes("coaches")
  ) {
    playPresentationState.mode = "coaches";
  }
  playPresentationState.imageToken += 1;
  playPresentationRotateHintDismissed = false;

  setPlayPresentationOverlayOpen(overlay, true);
  // Late media can wrap the toolbar after the initial viewport measurement.
  if (!playPresentationHeaderObserver && typeof ResizeObserver === "function") {
    playPresentationHeaderObserver = new ResizeObserver(syncPlayPresentationHeaderOffset);
    playPresentationHeaderObserver.observe(overlay.querySelector(".pp-header"));
  }
  document.body.classList.add("play-presentation-open");
  setPlayPresentationCleanView(false);
  playPresentationProjectorPromptDismissed = false;
  resetPlayPresentationZoom();
  setPlayPresentationTelestrator(false);
  resetPlayPresentationTeleBoard();
  setPlayPresentationDetailPanel(false);
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "play-presentation",
      blocking: true,
      safeArea: false,
      trapFocus: false,
      returnFocus: false,
      scrollElement: "playPresentationBody",
      onEscape: handlePlayPresentationEscape,
    });
  }
  if (typeof queueMobileShellMeasuredSync === "function") {
    queueMobileShellMeasuredSync();
  }
  syncPlayPresentationMobileLandscape();
  renderPlayPresentation();
  applyPlayPresentationTheme();
  startPlayPresentationAutoAdvance();
  const overlayVisible = ensurePlayPresentationOverlayDisplayed(
    overlay,
    "after-render",
  );
  if (!overlay.dataset.focusTrapReady) {
    trapFocus(overlay);
    overlay.dataset.focusTrapReady = "true";
  }
  closeButton?.focus({ preventScroll: true });
  updatePlayPresentationFullscreenButton();
  updatePlayPresentationWakeButton();
  maybeShowPlayPresentationIpadHelp();

  if (
    !isTeamStream &&
    !isPlayPresentationMobileViewport() &&
    overlay.requestFullscreen &&
    !document.fullscreenElement
  ) {
    requestPlayPresentationFullscreen(overlay, false);
  }
  const openTracePayload = {
    action:
      playPresentationState.source === "playbook"
        ? "openPlaybookPresentation"
        : "openScriptPresentation",
    requestedStartIndex: startIndex,
    requestedSource: source,
    itemCount: items.length,
  };
  if (overlayVisible) {
    tracePlayPresentationAction("opened", openTracePayload);
  } else {
    tracePlayPresentationAction(
      "opened but hidden",
      {
        ...openTracePayload,
        className: overlay.className,
        computedDisplay: window.getComputedStyle(overlay).display,
      },
      "warn",
    );
  }
  return overlayVisible;
}

function closePlayPresentation(opts = {}) {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay) return;
  // A deliberate close or tab change must never resurrect Swipe View after a
  // later phone wake. Resume snapshots exist only for an interrupted session.
  clearPlayPresentationResume();
  stopPlayPresentationAutoAdvance();
  closePlayPresentationMore();
  closePlayPresentationSetup();
  setPlayPresentationCleanView(false);
  playPresentationProjectorPromptDismissed = false;
  clearTimeout(playPresentationHudTimer);
  playPresentationWakeLockDesired = false;
  releasePlayPresentationWakeLock();
  resetPlayPresentationZoom();
  setPlayPresentationTelestrator(false);
  resetPlayPresentationTeleBoard();
  setPlayPresentationDetailPanel(false);
  if (typeof closePresentationDiscussion === "function") closePresentationDiscussion({ returnFocus: false });
  playPresentationState.imageToken += 1;
  playPresentationHeaderObserver?.disconnect();
  playPresentationHeaderObserver = null;
  cleanupPlayPresentationDiagramRenderer();
  cleanupPlayPresentationMobileLandscape();
  if (typeof closeLayer === "function") {
    closeLayer("play-presentation", { returnFocus: false });
  }
  // A quick close can beat native fullscreen entry. Wait for it before
  // restoring keyboard focus, without exiting a newly reopened presenter.
  const exitIfActive = () => document.fullscreenElement === overlay && document.exitFullscreen
    ? document.exitFullscreen().catch(() => {}) : null;
  const fullscreenExit = playPresentationFullscreenPending
    ? playPresentationFullscreenPending.then(() => {
        if (!overlay.classList.contains("is-open")) return exitIfActive();
      })
    : exitIfActive();
  setPlayPresentationOverlayOpen(overlay, false);
  document.body.classList.remove("play-presentation-open");
  if (typeof queueMobileShellMeasuredSync === "function") {
    queueMobileShellMeasuredSync();
  }

  const returnContext = playPresentationState.returnContext;
  playPresentationState.returnContext = null;
  const shouldReturnPlayerToPractice = !opts.preserveDestination &&
    playPresentationState.source === "script" &&
    typeof showPlayerPracticeLanding === "function" &&
    showPlayerPracticeLanding();
  if (!shouldReturnPlayerToPractice && returnContext?.tab && typeof showTab === "function" && currentActiveTab !== returnContext.tab) {
    showTab(returnContext.tab);
    if (Number.isFinite(returnContext.scrollY)) {
      requestAnimationFrame(() => window.scrollTo({ top: returnContext.scrollY, behavior: "auto" }));
    }
  }
  const returnFocus = playPresentationState.returnFocus;
  playPresentationState.returnFocus = null;
  const source = playPresentationState.source;
  const restoreFocus = () => {
    if (overlay.classList.contains("is-open")) return;
    const focusTarget = typeof returnFocus === "function" ? returnFocus() : returnFocus;
    if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: source === "team-stream" });
  };
  if (fullscreenExit) fullscreenExit.then(restoreFocus);
  else restoreFocus();
  document.dispatchEvent(new CustomEvent("play-presentation-closed", {
    detail: { source: playPresentationState.source, preserveDestination: opts.preserveDestination === true, fullscreenExit },
  }));
}

function closePlayPresentationOverlay() {
  closePlayPresentation();
}

function setPlayPresentationMode(mode) {
  if (playPresentationCleanView) return;
  if (!PLAY_PRESENTATION_MODES.has(mode)) return;
  if (!getAllowedPlayPresentationModes().includes(mode)) return;
  playPresentationState.mode = mode;
  if (mode === "player" && !playPresentationState.positionLocked) {
    playPresentationState.autoPositionItemKey = "";
  }
  renderPlayPresentation();
}

function getPlayPresentationItemKey(item) {
  if (!item) return "";
  return [
    playPresentationState.source,
    item.sourceIndex,
    typeof playSignature === "function" ? playSignature(item.play) : "",
    item.number,
  ].join(":");
}

function getPreferredPlayPresentationPosition(play) {
  const positions = getPlayPresentationPositions();
  const current = positions.find(
    (position) => position.key === playPresentationState.position,
  );
  if (current && String(play?.[current.key] || "").trim()) return current.key;
  const withRule = positions.find(
    (position) => String(play?.[position.key] || "").trim(),
  );
  return (withRule || current || positions[0])?.key || "respQ";
}

function syncPlayPresentationPlayerPosition(item) {
  if (
    !item ||
    playPresentationState.mode !== "player" ||
    playPresentationState.positionLocked
  ) {
    return;
  }
  const itemKey = getPlayPresentationItemKey(item);
  if (playPresentationState.autoPositionItemKey === itemKey) return;
  playPresentationState.position = getPreferredPlayPresentationPosition(
    item.play,
  );
  playPresentationState.autoPositionItemKey = itemKey;
}

function setPlayPresentationPosition(positionKey) {
  if (
    !getPlayPresentationPositions().some(
      (position) => position.key === positionKey,
    )
  ) {
    return;
  }
  playPresentationState.position = positionKey;
  const item = playPresentationState.items[playPresentationState.index];
  playPresentationState.autoPositionItemKey = getPlayPresentationItemKey(item);
  renderPlayPresentation();
}

function togglePlayPresentationPositionLock() {
  playPresentationState.positionLocked = !playPresentationState.positionLocked;
  if (!playPresentationState.positionLocked) {
    playPresentationState.autoPositionItemKey = "";
  }
  renderPlayPresentation();
}

function showPlayPresentationSlide(index) {
  if (index === playPresentationState.index) return;
  playPresentationState.index = index;
  document.getElementById("playPresentationBody").scrollTop = 0;
  resetPlayPresentationZoom();
  resetPlayPresentationTeleBoard();
  renderPlayPresentation();
  if (playPresentationDetailOpen) renderPlayPresentationDetailPanel();
  if (typeof syncPresentationDiscussion === "function") syncPresentationDiscussion();
}

function movePlayPresentation(direction) {
  const delta = parseInt(direction, 10);
  if (!Number.isInteger(delta) || delta === 0) return false;
  const nextIndex = playPresentationState.index + delta;
  const itemCount = playPresentationState.items.length;
  if (nextIndex >= itemCount && delta > 0 && playPresentationState.source === "script") {
    // A script is one bounded study packet. Reaching its final play must never
    // fall through to another launcher, script, or page-level navigation.
    // Restart the same immutable presentation list from its first play.
    showPlayPresentationSlide(0);
    restartPlayPresentationAutoAdvance();
    tracePlayPresentationAction("script restarted", { action: "movePlayPresentation" });
    return true;
  }
  if (nextIndex < 0 || nextIndex >= itemCount) return false;
  showPlayPresentationSlide(nextIndex);
  restartPlayPresentationAutoAdvance();
  return true;
}

function getPlayPresentationChipMarkup(play) {
  const displayPlay = getPlayPresentationDisplayPlay(play);
  return [
    displayPlay.personnel,
    displayPlay.type,
    displayPlay.tempo,
    displayPlay.preferredDown ? `${displayPlay.preferredDown} Down` : "",
    displayPlay.preferredDistance,
  ]
    .filter(Boolean)
    .map((value) => `<span class="pp-chip">${escapeHtml(value)}</span>`)
    .join("");
}

function getPlayPresentationDiagramMarkup(play) {
  return `
    <div class="pp-diagram-frame" id="playPresentationDiagram">
      <div class="pp-diagram-loading">Loading play diagram...</div>
    </div>
  `;
}

function getPlayPresentationScoreRailMarkup(play) {
  if (
    playPresentationState.mode === "minimum" ||
    typeof renderPlayReadinessPresentationScoreRail !== "function"
  ) {
    return "";
  }
  return renderPlayReadinessPresentationScoreRail(play);
}

function setPlayPresentationDiagramMessage(frame, message, retry, diagnostic = "") {
  resetPlayPresentationZoom();
  if (playPresentationTeleEnabled) setPlayPresentationTelestrator(false);
  if (!frame) return;
  const emptyState = document.createElement("div");
  emptyState.className = "pp-diagram-empty";
  const text = document.createElement("span");
  text.setAttribute("role", "status");
  text.textContent = message;
  emptyState.appendChild(text);
  if (diagnostic && !playPresentationCleanView) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Diagram diagnostics";
    details.append(summary, document.createTextNode(diagnostic));
    emptyState.appendChild(details);
  }
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary pp-diagram-retry";
    button.textContent = "Retry diagram";
    button.addEventListener("click", () => {
      button.disabled = true;
      frame.tabIndex = -1;
      frame.focus({ preventScroll: true });
      retry();
    });
    emptyState.appendChild(button);
  }
  frame.replaceChildren(emptyState);
}

function updatePlayPresentationDiagramStatus(status, label) {
  const statusEl = document.getElementById("playPresentationDiagramStatus");
  if (!statusEl) return;
  const safeStatus = status || "checking";
  statusEl.dataset.status = safeStatus;
  statusEl.textContent = label || "Diagram checking";
}

function getPlayPresentationDiagramStatusCopy(status) {
  if (status === "unpublished") {
    return {
      message: "No diagram has been added to this play yet.",
      label: "No diagram",
      pill: "empty",
    };
  }
  if (status === "offline") {
    return {
      message: "Offline. This diagram will appear if it was already loaded on this device.",
      label: "Offline",
      pill: "offline",
    };
  }
  if (status === "unavailable") {
    const currentUser =
      typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const isPlayerStudyView = currentUser?.role === "player" ||
      (currentUser?.role === "coach" && currentUser?.managedCoach === true);
    if (isPlayerStudyView) {
      return {
        message: "This diagram is not available right now. You can still review the call and ask your coach.",
        label: "Diagram unavailable",
        pill: "error",
      };
    }
    return {
      message: "This diagram is published, but its cloud file needs to be restored by a coach.",
      label: "Diagram needs restore",
      pill: "error",
    };
  }
  if (status === "auth-required") {
    return {
      message: "Sign in to load the latest team diagram.",
      label: "Sign in needed",
      pill: "error",
    };
  }
  if (status === "load-error") {
    return {
      message: "Diagram could not be loaded right now. Try again when you are back online.",
      label: "Diagram issue",
      pill: "error",
    };
  }
  return {
    message: "No diagram has been added to this play yet.",
    label: "No diagram",
    pill: "empty",
  };
}

function cleanupPlayPresentationDiagramRenderer() {
  playPresentationSourceImage = null;
  playPresentationImageRect = null;
  playPresentationTeleCanvas = null;
  playPresentationTeleCtx = null;
  playPresentationTeleActive = null;
  updatePlayPresentationZoomControls();
  const download = document.getElementById("playPresentationDownload");
  if (download) download.hidden = true;
  if (playPresentationDiagramResizeObserver) {
    playPresentationDiagramResizeObserver.disconnect();
    playPresentationDiagramResizeObserver = null;
  }
  if (playPresentationDiagramResizeFrame) {
    cancelAnimationFrame(playPresentationDiagramResizeFrame);
    playPresentationDiagramResizeFrame = 0;
  }
  playPresentationDiagramSizeKey = "";
}

function loadPlayPresentationImage(imageUrl, label) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.alt = label;
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Play diagram could not be decoded"));
    image.src = imageUrl;
    if (image.complete && image.naturalWidth) resolve(image);
  });
}

function getPlayPresentationBackgroundColor(data, width, height) {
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

function getPlayPresentationContentBounds(image) {
  const sourceWidth = image.naturalWidth || image.width || 0;
  const sourceHeight = image.naturalHeight || image.height || 0;
  if (!sourceWidth || !sourceHeight) return null;

  const sampleScale = Math.min(
    1,
    PLAY_PRESENTATION_SAMPLE_MAX / Math.max(sourceWidth, sourceHeight),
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
  const background = getPlayPresentationBackgroundColor(
    pixels,
    sampleWidth,
    sampleHeight,
  );
  const rowCounts = new Uint32Array(sampleHeight);
  const columnCounts = new Uint32Array(sampleWidth);

  for (let y = 0; y < sampleHeight; y++) {
    for (let x = 0; x < sampleWidth; x++) {
      const index = (y * sampleWidth + x) * 4;
      const alpha = pixels[index + 3];
      if (alpha < 24) continue;
      const distance = Math.max(
        Math.abs(pixels[index] - background.red),
        Math.abs(pixels[index + 1] - background.green),
        Math.abs(pixels[index + 2] - background.blue),
      );
      if (distance < 28) continue;
      rowCounts[y] += 1;
      columnCounts[x] += 1;
    }
  }

  const minimumRowPixels = Math.max(3, Math.round(sampleWidth * 0.006));
  const minimumColumnPixels = Math.max(3, Math.round(sampleHeight * 0.006));
  let top = rowCounts.findIndex((count) => count >= minimumRowPixels);
  let bottom = sampleHeight - 1;
  while (bottom >= 0 && rowCounts[bottom] < minimumRowPixels) bottom -= 1;
  let left = columnCounts.findIndex((count) => count >= minimumColumnPixels);
  let right = sampleWidth - 1;
  while (right >= 0 && columnCounts[right] < minimumColumnPixels) right -= 1;

  if (top < 0 || left < 0 || bottom <= top || right <= left) return null;
  const scaleX = sourceWidth / sampleWidth;
  const scaleY = sourceHeight / sampleHeight;
  const paddingX = sourceWidth * 0.032;
  const paddingY = sourceHeight * 0.032;
  const bounds = {
    x: Math.max(0, left * scaleX - paddingX),
    y: Math.max(0, top * scaleY - paddingY),
    width: Math.min(sourceWidth, (right + 1) * scaleX + paddingX),
    height: Math.min(sourceHeight, (bottom + 1) * scaleY + paddingY),
  };
  bounds.width -= bounds.x;
  bounds.height -= bounds.y;

  if (
    bounds.width < sourceWidth * 0.2 ||
    bounds.height < sourceHeight * 0.2
  ) {
    return null;
  }
  return bounds;
}

function getPlayPresentationAspectCrop(image, contentBounds, targetAspect) {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const full = { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
  if (!contentBounds || !targetAspect) return { ...full, smartFit: false };

  const crop = { ...contentBounds };
  const contentAspect = crop.width / crop.height;
  if (contentAspect < targetAspect) {
    const desiredWidth = crop.height * targetAspect;
    if (desiredWidth > sourceWidth) {
      return { ...crop, smartFit: false, whitespaceTrimmed: true };
    }
    crop.x = Math.max(
      0,
      Math.min(
        sourceWidth - desiredWidth,
        crop.x + crop.width / 2 - desiredWidth / 2,
      ),
    );
    crop.width = desiredWidth;
  } else if (contentAspect > targetAspect) {
    const desiredHeight = crop.width / targetAspect;
    if (desiredHeight > sourceHeight) {
      return { ...crop, smartFit: false, whitespaceTrimmed: true };
    }
    crop.y = Math.max(
      0,
      Math.min(
        sourceHeight - desiredHeight,
        crop.y + crop.height / 2 - desiredHeight / 2,
      ),
    );
    crop.height = desiredHeight;
  }
  return { ...crop, smartFit: true };
}

function getPlayPresentationCanvasSize(frame) {
  const cssWidth = Math.max(1, frame.clientWidth);
  const cssHeight = Math.max(1, frame.clientHeight);
  let scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  scale = Math.min(
    scale,
    PLAY_PRESENTATION_MAX_RENDER_EDGE / cssWidth,
    PLAY_PRESENTATION_MAX_RENDER_EDGE / cssHeight,
    Math.sqrt(
      PLAY_PRESENTATION_MAX_RENDER_PIXELS / (cssWidth * cssHeight),
    ),
  );
  return {
    cssWidth,
    cssHeight,
    pixelWidth: Math.max(1, Math.round(cssWidth * scale)),
    pixelHeight: Math.max(1, Math.round(cssHeight * scale)),
    pixelRatio: scale,
  };
}

function drawPlayPresentationDiagram(canvas, frame, image, contentBounds) {
  if (!canvas.isConnected || !frame.isConnected) return;
  const size = getPlayPresentationCanvasSize(frame);
  if (
    canvas.width !== size.pixelWidth ||
    canvas.height !== size.pixelHeight
  ) {
    canvas.width = size.pixelWidth;
    canvas.height = size.pixelHeight;
  }
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Presentation canvas could not be created");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.filter = "contrast(1.055) saturate(1.02)";

  const targetAspect = size.cssWidth / size.cssHeight;
  const crop = getPlayPresentationAspectCrop(
    image,
    contentBounds,
    targetAspect,
  );
  const cropAspect = crop.width / crop.height;
  let drawWidth = canvas.width;
  let drawHeight = canvas.height;
  let drawX = 0;
  let drawY = 0;
  if (!crop.smartFit && Math.abs(cropAspect - targetAspect) > 0.01) {
    const containScale = Math.min(
      canvas.width / crop.width,
      canvas.height / crop.height,
    );
    drawWidth = crop.width * containScale;
    drawHeight = crop.height * containScale;
    drawX = (canvas.width - drawWidth) / 2;
    drawY = (canvas.height - drawHeight) / 2;
  }
  context.drawImage(
    image,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  );
  context.filter = "none";
  const unitX = drawWidth / (crop.width * canvas.width);
  const unitY = drawHeight / (crop.height * canvas.height);
  playPresentationImageRect = {
    x: drawX / canvas.width - crop.x * unitX,
    y: drawY / canvas.height - crop.y * unitY,
    width: image.naturalWidth * unitX,
    height: image.naturalHeight * unitY,
  };
  canvas.dataset.smartFit = crop.smartFit
    ? "fill"
    : crop.whitespaceTrimmed
      ? "trimmed-contain"
      : "contain";
  canvas.dataset.sourceSize = `${image.naturalWidth}x${image.naturalHeight}`;
  canvas.dataset.renderSize = `${canvas.width}x${canvas.height}`;
  canvas.dataset.pixelRatio = size.pixelRatio.toFixed(2);
}

function isCurrentPlayPresentationDiagram(play, token) {
  const currentItem =
    playPresentationState.items[playPresentationState.index];
  return currentItem?.play === play && token === playPresentationState.imageToken &&
    document.getElementById("playPresentationOverlay")?.classList.contains("is-open");
}

function installPlayPresentationDiagramRenderer(frame, image, token) {
  cleanupPlayPresentationDiagramRenderer();
  const canvas = document.createElement("canvas");
  canvas.className = "pp-diagram-image pp-diagram-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", image.alt);
  const contentBounds = getPlayPresentationContentBounds(image);
  frame.replaceChildren(canvas);
  updatePlayPresentationDiagramStatus("ready", "Diagram ready");
  attachPlayPresentationPan(frame);
  const getFrameSizeKey = () => {
    const rect = frame.getBoundingClientRect();
    return `${Math.round(rect.width)}x${Math.round(rect.height)}`;
  };

  const draw = (force = false) => {
    if (
      token !== playPresentationState.imageToken ||
      document.getElementById("playPresentationDiagram") !== frame
    ) {
      return;
    }
    const nextSizeKey = getFrameSizeKey();
    if (!force && nextSizeKey === playPresentationDiagramSizeKey) return;
    playPresentationDiagramSizeKey = nextSizeKey;
    drawPlayPresentationDiagram(canvas, frame, image, contentBounds);
  };
  draw(true);
  applyPlayPresentationZoomTransform();
  ensurePlayPresentationTeleCanvas();

  if (typeof ResizeObserver === "function") {
    playPresentationDiagramResizeObserver = new ResizeObserver(() => {
      if (getFrameSizeKey() === playPresentationDiagramSizeKey) return;
      if (playPresentationDiagramResizeFrame) {
        cancelAnimationFrame(playPresentationDiagramResizeFrame);
      }
      playPresentationDiagramResizeFrame = requestAnimationFrame(() => {
        playPresentationDiagramResizeFrame = 0;
        draw();
        clampPlayPresentationPan();
        applyPlayPresentationZoomTransform();
        resizePlayPresentationTeleCanvas();
      });
    });
    playPresentationDiagramResizeObserver.observe(frame);
  }
}

async function loadPlayPresentationDiagram(item, token, options = {}) {
  const frame = document.getElementById("playPresentationDiagram");
  if (!frame) return;
  const { play } = item;
  const label = `${getPlayPresentationSlideLabel(item)} diagram`;
  cleanupPlayPresentationDiagramRenderer();
  updatePlayPresentationDiagramStatus("checking", "Diagram checking");
  const retry = () => {
    if (isCurrentPlayPresentationDiagram(play, token)) {
      loadPlayPresentationDiagram(item, playPresentationState.imageToken, { fresh: true });
    }
  };
  if (!window.playImages) {
    const copy = getPlayPresentationDiagramStatusCopy("missing");
    setPlayPresentationDiagramMessage(frame, copy.message);
    updatePlayPresentationDiagramStatus(copy.pill, copy.label);
    return;
  }

  try {
    const readiness =
      window.playImages && typeof window.playImages.ensureDisplayReadinessForPlay === "function"
        ? await window.playImages.ensureDisplayReadinessForPlay(play, options)
        : {
          status: "ready",
          url: typeof window.ensurePlayImageUrl === "function"
            ? await window.ensurePlayImageUrl(play)
            : null,
        };
    // Each render starts its own load. Discard completions from a previous
    // slide, a closed session or a replaced frame, even for the same play.
    if (!isCurrentPlayPresentationDiagram(play, token)) return;
    const currentFrame = document.getElementById("playPresentationDiagram");
    if (!currentFrame) return;
    if (!readiness?.url) {
      const copy = getPlayPresentationDiagramStatusCopy(readiness?.status || "missing");
      const diagnosticUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
      const diagnosticLine = diagnosticUser && diagnosticUser.role !== "player" && !diagnosticUser.managedCoach
        ? `\nDiagnostic: status=${readiness?.status || "none"}, key=${typeof getPlayMediaId === "function" ? getPlayMediaId(play) || "(none)" : "?"}${readiness?.message ? `, ${readiness.message}` : ""}`
        : "";
      const canRetry = readiness?.status === "load-error" || readiness?.status === "offline";
      setPlayPresentationDiagramMessage(currentFrame, copy.message, canRetry ? retry : null, diagnosticLine);
      updatePlayPresentationDiagramStatus(copy.pill, copy.label);
      return;
    }
    const image = await loadPlayPresentationImage(readiness.url, label);
    if (!isCurrentPlayPresentationDiagram(play, token) || !currentFrame.isConnected) return;
    try {
      installPlayPresentationDiagramRenderer(currentFrame, image, playPresentationState.imageToken);
    } catch (renderError) {
      console.warn("smart diagram rendering failed:", renderError);
      cleanupPlayPresentationDiagramRenderer();
      resetPlayPresentationZoom();
      if (playPresentationTeleEnabled) setPlayPresentationTelestrator(false);
      image.className = "pp-diagram-image";
      currentFrame.replaceChildren(image);
      updatePlayPresentationDiagramStatus("ready", "Diagram ready");
    }
    if (!isPlayerPresentationRole()) {
      playPresentationSourceImage = image;
      document.getElementById("playPresentationDownload").hidden = false;
    }
  } catch (err) {
    console.warn("play presentation image load failed:", err);
    if (!isCurrentPlayPresentationDiagram(play, token)) return;
    const currentFrame = document.getElementById("playPresentationDiagram");
    const copy = getPlayPresentationDiagramStatusCopy("load-error");
    setPlayPresentationDiagramMessage(
      currentFrame,
      copy.message,
      retry,
    );
    updatePlayPresentationDiagramStatus(copy.pill, copy.label);
  }
}

function getPlayPresentationPlayerStatusMarkup({ assignment, selected, responsibilityNotes, playerNotes }) {
  const ruleReady = Boolean(assignment);
  return `
    <div class="pp-player-status-row" aria-label="Play study status">
      <span class="pp-player-status-pill${ruleReady ? " is-ready" : " is-missing"}">
        Rule: ${escapeHtml(selected?.label || "Position")}
      </span>
      <span class="pp-player-status-pill is-checking" id="playPresentationDiagramStatus" data-status="checking">
        Diagram checking
      </span>
      ${responsibilityNotes || playerNotes
      ? '<span class="pp-player-status-pill is-note">Coach note</span>'
      : ""
    }
    </div>`;
}

function getPlayPresentationMinimumMarkup(item) {
  const play = item.play;
  return `
    <div class="pp-layout pp-layout-minimum">
      <section class="pp-minimum-top">
        <div class="pp-eyebrow">${escapeHtml(item.context || "")}</div>
        <div class="pp-call pp-minimum-call">${getPlayPresentationCallMarkup(item)}</div>
        ${play.oneWord
      ? `<div class="pp-minimum-one-word"><span>One Word</span>${escapeHtml(play.oneWord)}</div>`
      : '<div class="pp-minimum-one-word is-empty" aria-hidden="true"></div>'
    }
      </section>
      <section class="pp-diagram-panel pp-minimum-diagram">
        ${getPlayPresentationDiagramMarkup(play)}
      </section>
      <section class="pp-minimum-bottom" aria-label="Play details">
        <div class="pp-chips pp-minimum-chips">${getPlayPresentationChipMarkup(play)}</div>
        ${typeof renderPlayReadinessPresentationMinimumDock === "function"
      ? renderPlayReadinessPresentationMinimumDock(play)
      : ""
    }
      </section>
    </div>
  `;
}

function getPlayPresentationSelectedPosition() {
  const positions = getPlayPresentationPositions();
  return (
    positions.find(
      (position) => position.key === playPresentationState.position,
    ) || positions[0]
  );
}

function getPlayPresentationPositionLockCopy(selected) {
  const locked = playPresentationState.positionLocked;
  const label = selected?.label || "position";
  return {
    locked,
    label: locked ? `Locked to ${label}` : `Lock ${label}`,
    hint: locked
      ? `Next and previous plays will keep showing the ${label} rule.`
      : `Unlocked: each new play can auto-pick its first entered rule. Lock ${label} to keep this position.`,
  };
}

function hydratePlayPresentationPlayerControls() {
  const fill = document.querySelector("#playPresentationBody .pp-player-progress-track span");
  if (fill) fill.style.width = ((playPresentationState.index + 1) / playPresentationState.items.length * 100) + "%";
  const picker = document.getElementById("playPresentationPositionPicker");
  const lockMount = document.getElementById(
    "playPresentationPositionLockMount",
  );
  const lockStatus = document.getElementById(
    "playPresentationPositionLockStatus",
  );
  if (!picker || !lockMount || !lockStatus) return;

  const selected = getPlayPresentationSelectedPosition();
  const lockCopy = getPlayPresentationPositionLockCopy(selected);

  picker.replaceChildren();
  getPlayPresentationPositions().forEach((position) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `pp-position-btn${position.key === selected.key ? " active" : ""
      }`;
    button.dataset.action = "setPlayPresentationPosition";
    button.dataset.arg = position.key;
    button.setAttribute(
      "aria-pressed",
      position.key === selected.key ? "true" : "false",
    );
    button.textContent = position.label;
    picker.appendChild(button);
  });

  const lockButton = document.createElement("button");
  lockButton.type = "button";
  lockButton.className = `pp-position-lock-btn${lockCopy.locked ? " active" : ""
    }`;
  lockButton.dataset.action = "togglePlayPresentationPositionLock";
  lockButton.setAttribute("aria-pressed", lockCopy.locked ? "true" : "false");
  lockButton.title = lockCopy.hint;
  lockButton.textContent = `${lockCopy.locked ? "🔒" : "🔓"} ${lockCopy.label}`;
  lockMount.replaceChildren(lockButton);
  lockStatus.textContent = lockCopy.hint;
}

function getPlayPresentationPlayerMarkup(item) {
  const play = item.play;
  const displayPlay = getPlayPresentationDisplayPlay(play);
  const selected = getPlayPresentationSelectedPosition();
  const assignment = String(play[selected.key] || "").trim();
  const responsibilityNotes = String(play.respNotes || "").trim();
  const playerNotes = String(play.playerNotes || "").trim();
  const signalAvailability =
    typeof renderSignalAvailabilityForPlay === "function"
      ? renderSignalAvailabilityForPlay(play, {
        className: "signal-availability--presentation-player",
        title: "Signals ready",
        action: "openPlayPresentationSignals",
        buttonLabel: "Watch",
      })
      : "";
  const playerChips = [
    displayPlay.type,
    displayPlay.personnel ? `${displayPlay.personnel} pers` : "",
    displayPlay.preferredDown && displayPlay.preferredDistance
      ? `${formatDownOrdinal(displayPlay.preferredDown)} & ${displayPlay.preferredDistance}`
      : displayPlay.preferredDown
        ? `${formatDownOrdinal(displayPlay.preferredDown)} down`
        : "",
    displayPlay.preferredFieldPosition,
  ].filter(Boolean);
  const ruleStatusCopy = assignment
    ? `Showing ${selected.label} rule`
    : `No ${selected.label} rule entered`;
  const playNumber = playPresentationState.index + 1;
  const playCount = playPresentationState.items.length;
  const atFirstPlay = playPresentationState.index === 0;
  const atLastPlay = playPresentationState.index >= playCount - 1;
  const practice = playPresentationState.source === "script";
  const progressLabel = practice ? "Practice progress" : "Study progress";

  return `
    <div class="pp-layout pp-layout-player">
      <section class="pp-diagram-panel">
        ${getPlayPresentationDiagramMarkup(play)}
      </section>
      <section class="pp-player-panel">
        <div class="pp-player-overview">
          <div>
            <div class="pp-player-kicker">Swipe Study</div>
            <div class="pp-player-context">${escapeHtml(item.context || getPlayPresentationSourceLabel(item))} • Play ${item.number}</div>
          </div>
          <span class="pp-player-mode-chip">${playPresentationState.positionLocked ? "Position Locked" : "Auto Position"}</span>
        </div>
        <div class="pp-player-study-strip" aria-label="Study steps">
          <span><strong>1</strong> Call</span>
          <span><strong>2</strong> Rule</span>
          <span><strong>3</strong> Ask</span>
        </div>
        ${signalAvailability}
        ${getPlayPresentationPlayerStatusMarkup({
      assignment,
      selected,
      responsibilityNotes,
      playerNotes,
    })}
        <div class="pp-player-call">${getPlayPresentationCallMarkup(item)}</div>
        <section class="pp-player-navigation" aria-label="Study navigation">
          <div class="pp-player-progress-copy">
            <span>${progressLabel}</span>
            <strong>Play ${playNumber} of ${playCount}</strong>
          </div>
          <div class="pp-player-progress-track" role="progressbar" aria-label="${progressLabel}"
            aria-valuemin="0" aria-valuemax="${playCount}" aria-valuenow="${playNumber}">
            <span></span>
          </div>
          ${practice && playCount > 1 ? `<div class="pp-player-navigation-actions">
            <button type="button" class="btn btn-secondary pp-player-nav-btn" data-action="movePlayPresentation"
              data-arg="-1" ${atFirstPlay ? "disabled" : ""} aria-label="Previous play">Previous</button>
            <button type="button" class="btn btn-ghost pp-player-return-btn" data-action="closePlayPresentation"
              aria-label="Return to Practice">Practice</button>
            <button type="button" class="btn btn-primary pp-player-nav-btn" data-action="movePlayPresentation"
              data-arg="1" aria-label="${atLastPlay ? "Start this practice over" : "Next play"}">${atLastPlay ? "Start over" : "Next"}</button>
          </div>` : ""}
        </section>
        ${playerChips.length
      ? `<div class="pp-player-chips">${playerChips
        .map((chip) => `<span>${escapeHtml(chip)}</span>`)
        .join("")}</div>`
      : ""
    }
        <div class="pp-player-rule">
          <div class="pp-player-rule-head">
            <div class="pp-player-rule-title">
              <span class="pp-player-rule-eyebrow">Your Job</span>
              <span class="pp-player-position">${escapeHtml(selected.label)}</span>
            </div>
          </div>
          <div class="pp-player-rule-meta">${escapeHtml(ruleStatusCopy)}</div>
          <div class="pp-player-rule-text">${assignment
      ? escapeHtml(assignment)
      : "No player rule entered for this position."
    }</div>
        </div>
        ${responsibilityNotes
      ? `<div class="pp-resp-notes"><strong>Responsibility Notes</strong>${escapeHtml(responsibilityNotes)}</div>`
      : ""
    }
        ${playerNotes
      ? `<div class="pp-player-notes"><strong>Coach Notes</strong>${escapeHtml(playerNotes)}</div>`
      : ""
    }
        <div class="pp-player-controls-card">
          <div class="pp-player-controls-head">
            <strong>Choose your position</strong>
            <span>Tap your spot once. Lock it when you want the same rule on every play.</span>
          </div>
          <div class="pp-position-picker" id="playPresentationPositionPicker"
            role="group" aria-label="Choose player position"></div>
          <div class="pp-position-lock-row">
            <span id="playPresentationPositionLockMount"></span>
            <span class="pp-position-lock-status"
              id="playPresentationPositionLockStatus"></span>
          </div>
        </div>
        <div class="pp-player-chat-row">
          <button class="btn btn-primary pp-player-chat-btn" data-action="askPresentationQuestion"
            aria-label="Ask the coach a question about this play">
            ${communicationIcon("message-question")} Ask Coach
          </button>
          <button class="btn btn-secondary pp-player-chat-btn" data-action="togglePresentationDiscussion"
            aria-label="Review discussion for this play">
            ${communicationIcon("message-circle")} Review Thread
          </button>
        </div>
      </section>
    </div>
  `;
}

function getPlayPresentationDetailRows(rows) {
  return rows
    .filter((row) => row.values.some(Boolean))
    .map(
      (row) => `
        <div class="pp-detail-card">
          <div class="pp-detail-label">${escapeHtml(row.label)}</div>
          <div class="pp-detail-value">${row.values
          .filter(Boolean)
          .map((value) => escapeHtml(value))
          .join(" / ")}</div>
        </div>
      `,
    )
    .join("");
}

function getPlayPresentationCoachSection(title, subtitle, rows, className) {
  const detailMarkup = getPlayPresentationDetailRows(rows);
  if (!detailMarkup) return "";
  const sectionClass = className ? ` ${className}` : "";

  return `
    <section class="pp-coach-section${sectionClass}" aria-label="${escapeHtml(title)}">
      <div class="pp-coach-section-head">
        <h3>${escapeHtml(title)}</h3>
        ${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ""}
      </div>
      <div class="pp-detail-grid">${detailMarkup}</div>
    </section>
  `;
}

function getPlayPresentationCoachNotesMarkup(play) {
  const notes = [
    { label: "Responsibility Notes", value: play.respNotes },
    { label: "General Notes", value: play.notes },
  ].filter((note) => String(note.value || "").trim());

  if (notes.length === 0) return "";

  return `
    <section class="pp-coach-section pp-coach-section-notes" aria-label="Coach notes">
      <div class="pp-coach-section-head">
        <h3>Coach Notes</h3>
        <span>Reminders and teaching points</span>
      </div>
      <div class="pp-coach-note-list">
        ${notes
      .map(
        (note) => `
              <div class="pp-coach-note-card">
                <strong>${escapeHtml(note.label)}</strong>
                <p>${escapeHtml(note.value)}</p>
              </div>
            `,
      )
      .join("")}
      </div>
    </section>
  `;
}

function getPlayPresentationDetailRowGroups(item) {
  const { play, callOptions } = item;
  const displayPlay = getPlayPresentationDisplayPlay(play);
  const playCall = playPresentationState.source === "script" && hasScriptCallTextOverrides(play)
    ? [getScriptFullCallText(play, callOptions)]
    : [displayPlay.play, [displayPlay.playTag1, displayPlay.playTag2].filter(Boolean).join(", "), displayPlay.basePlay];
  return {
    callRows: [
      {
        label: "Personnel / Type",
        values: [displayPlay.personnel, displayPlay.type],
      },
      {
        label: "Formation",
        values: [
          displayPlay.formation,
          [displayPlay.formTag1, displayPlay.formTag2].filter(Boolean).join(", "),
        ],
      },
      {
        label: "Backfield",
        values: [displayPlay.under, displayPlay.back, displayPlay.shift, displayPlay.motion],
      },
      {
        label: "Protection",
        values: [callOptions?.hideProtection ? "" : displayPlay.protection, displayPlay.lineCall],
      },
      {
        label: "Play Call",
        values: playCall,
      },
    ],
    situationRows: [
      {
        label: "Down / Distance",
        values: [displayPlay.preferredDown, displayPlay.preferredDistance],
      },
      {
        label: "Field / Hash",
        values: [
          displayPlay.hash || displayPlay.preferredHash,
          displayPlay.preferredSituation,
          displayPlay.preferredFieldPosition,
        ],
      },
      {
        label: "Tempo / Word",
        values: [displayPlay.tempo, displayPlay.oneWord],
      },
    ],
    defenseRows: [
      {
        label: "Front / Structure",
        values: [play.defFront || play.practiceFront, play.practiceDefense],
      },
      {
        label: "Coverage",
        values: [play.defCoverage || play.practiceCoverage],
      },
      {
        label: "Pressure",
        values: [
          play.defBlitz || play.practiceBlitz,
          play.defStunt || play.practiceStunt,
        ],
      },
    ],
    coachingRows: [
      {
        label: "Key Players",
        values: [
          [play.keyPlayer1, play.keyPlayerName1].filter(Boolean).join(" "),
          [play.keyPlayer2, play.keyPlayerName2].filter(Boolean).join(" "),
          [play.keyPlayer3, play.keyPlayerName3].filter(Boolean).join(" "),
        ],
      },
      {
        label: "Complements",
        values: [play.constraint1, play.constraint2, play.constraint3],
      },
      {
        label: "Hit Chart",
        values: [play.hitChart1, play.hitChart2, play.hitChart3],
      },
      {
        label: "Alerts",
        values: [play.deadVs, play.opponent],
      },
    ],
  };
}

function getPlayPresentationCoachMarkup(item) {
  const play = item.play;
  const responsibilityMarkup = getPlayPresentationPositions()
    .filter((position) => String(play[position.key] || "").trim())
    .map(
      (position) => `
        <div class="pp-assignment-card">
          <strong>${escapeHtml(position.label)}</strong>
          <span>${escapeHtml(play[position.key])}</span>
        </div>
      `,
    )
    .join("");
  const { callRows, situationRows, defenseRows, coachingRows } =
    getPlayPresentationDetailRowGroups(item);
  const coachSections = [
    playPresentationOptions.showPersonnel
      ? getPlayPresentationCoachSection(
        "Call Structure",
        "Formation, motion, and call mechanics",
        callRows,
        "pp-coach-section-call",
      )
      : "",
    getPlayPresentationCoachSection(
      "Situation",
      "When and where this fits",
      situationRows,
      "pp-coach-section-situation",
    ),
    playPresentationOptions.showDefense
      ? getPlayPresentationCoachSection(
        "Defensive Look",
        "Practice picture and defensive answers",
        defenseRows,
        "pp-coach-section-defense",
      )
      : "",
    playPresentationOptions.showNotes
      ? getPlayPresentationCoachSection(
        "Coaching Points",
        "Keys, complements, alerts, and targets",
        coachingRows,
        "pp-coach-section-tools",
      )
      : "",
  ].join("");

  const playerRulesSection = playPresentationOptions.showAssignment
    ? `
        <section class="pp-coach-section pp-coach-section-rules" aria-label="Player rules">
          <div class="pp-coach-section-head">
            <h3>Player Rules</h3>
            <span>Position-by-position assignments</span>
          </div>
          <div class="pp-assignment-grid">
            ${responsibilityMarkup ||
    '<div class="pp-empty-copy">No player rules entered.</div>'
    }
          </div>
        </section>`
    : "";
  const notes = playPresentationOptions.showNotes ? getPlayPresentationCoachNotesMarkup(play) : "";
  const coachNotesSection = notes && document.getElementById("playPresentationOverlay")?.classList.contains("pp-touch-layout")
    ? `<details class="pp-coach-notes-fold"><summary>Coach notes</summary>${notes}</details>`
    : notes;

  return `
    <div class="pp-layout pp-layout-coaches">
      <section class="pp-coach-visual">
        <div class="pp-coach-call">${getPlayPresentationCallMarkup(item)}</div>
        ${getPlayPresentationDiagramMarkup(play)}
      </section>
      <section class="pp-coach-info">
        ${typeof renderPlayReadinessPresentationCoachCard === "function"
      ? renderPlayReadinessPresentationCoachCard(play)
      : ""
    }
        ${coachSections}
        ${playerRulesSection}
        ${coachNotesSection}
      </section>
    </div>
  `;
}

function renderPlayPresentation() {
  // A readiness refresh must not detach the pointer capture mid-stroke.
  // Slide changes and close reset the board before replacing the frame.
  if (playPresentationTeleActive) {
    playPresentationRenderPending = true;
    return;
  }
  playPresentationRenderPending = false;
  const item = playPresentationState.items[playPresentationState.index];
  const body = document.getElementById("playPresentationBody");
  if (!item || !body) return;

  const focusedPosition = body.querySelector("#playPresentationPositionPicker button:focus")?.dataset.arg;
  const lockHadFocus = Boolean(body.querySelector(".pp-position-lock-btn:focus"));

  // Ensure viewport state is synchronized before render
  syncPlayPresentationMobileLandscape();

  playPresentationState.mode = ensurePlayPresentationModeAllowed(
    playPresentationState.mode,
  );
  const overlay = document.getElementById("playPresentationOverlay");
  // Projection is temporary. Keep the underlying mode and position intact.
  const displayMode = playPresentationCleanView ? "minimum" : playPresentationState.mode;
  if (overlay) overlay.dataset.ppMode = displayMode;
  syncPlayPresentationRoleUi();
  syncPlayPresentationHeaderOffset();

  const sourceLabel = document.getElementById("playPresentationSource");
  const counter = document.getElementById("playPresentationCounter");
  const title = document.getElementById("playPresentationTitle");
  overlay.classList.toggle("pp-single", playPresentationState.items.length === 1);
  const previous = document.getElementById("playPresentationPrev");
  const next = document.getElementById("playPresentationNext");
  if (sourceLabel) {
    sourceLabel.textContent = getPlayPresentationSourceLabel(item);
  }
  if (counter) {
    counter.textContent = `${playPresentationState.index + 1} / ${playPresentationState.items.length}`;
  }
  if (title) title.textContent = getPlayPresentationHeaderTitle(item);
  if (previous) previous.disabled = playPresentationState.index === 0;
  if (next) {
    const atLastScriptPlay =
      playPresentationState.source === "script" &&
      playPresentationState.items.length > 1 &&
      playPresentationState.index >= playPresentationState.items.length - 1;
    next.disabled =
      !atLastScriptPlay &&
      playPresentationState.index >= playPresentationState.items.length - 1;
    next.textContent = atLastScriptPlay ? "↺" : "▶";
    next.setAttribute(
      "aria-label",
      atLastScriptPlay ? "Start this script over" : "Next play",
    );
    next.title = atLastScriptPlay ? "Start this script over" : "Next play";
  }

  document.querySelectorAll("[data-presentation-mode]").forEach((button) => {
    if (button.hidden) return;
    const active =
      button.dataset.presentationMode === playPresentationState.mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });

  syncPlayPresentationPlayerPosition(item);

  let markup = "";
  if (playPresentationCleanView) {
    markup = `<div class="pp-layout pp-projection">
      <div class="pp-call pp-minimum-call">${getPlayPresentationCallMarkup(item)}</div>
      ${getPlayPresentationDiagramMarkup(item.play)}
    </div>`;
  } else if (displayMode === "player") {
    markup = getPlayPresentationPlayerMarkup(item);
  } else if (playPresentationState.mode === "coaches") {
    markup = getPlayPresentationCoachMarkup(item);
  } else {
    markup = getPlayPresentationMinimumMarkup(item);
  }
  if (!playPresentationCleanView) markup += getPlayPresentationScoreRailMarkup(item.play);

  setInnerHTML(body, markup);
  if (playPresentationState.source === "script") {
    const headline = body.querySelector(".pp-minimum-call, .pp-player-call, .pp-coach-call");
    const { prefix, call, suffix, prefixColor, suffixColor } = getScriptCallTextOverrides(item.play);
    if (headline && !isPlayerPresentationRole() && (prefix || call || suffix)) {
      headline.classList.add("pp-script-wording-call");
    }
    // The shared sanitizer removes inline styles. Reapply only the colors
    // validated by the Script wording palette.
    headline?.querySelector(".script-call-prefix")?.style.setProperty("color", prefixColor);
    headline?.querySelector(".script-call-suffix")?.style.setProperty("color", suffixColor);
  }
  if (displayMode === "player") {
    hydratePlayPresentationPlayerControls();
    if (focusedPosition) {
      body.querySelector(`#playPresentationPositionPicker [data-arg="${focusedPosition}"]`)?.focus({ preventScroll: true });
    } else if (lockHadFocus) {
      body.querySelector(".pp-position-lock-btn")?.focus({ preventScroll: true });
    }
  }
  const token = ++playPresentationState.imageToken;
  loadPlayPresentationDiagram(item, token);

  updatePlayPresentationClipsButton();
  updatePlayPresentationTutorialsButton();
  updatePlayPresentationSignalsButton();

  const announcer = document.getElementById("liveAnnouncer");
  if (announcer) {
    announcer.textContent = `Showing ${getPlayPresentationSlideLabel(item)}, slide ${playPresentationState.index + 1} of ${playPresentationState.items.length}`;
  }
  requestAnimationFrame(updatePlayPresentationRotateHint);
  requestAnimationFrame(syncPlayPresentationHeaderOffset);
}

function isPlayPresentationInteractiveSwipeTarget(target) {
  return Boolean(
    target?.closest?.(
      "button, input, select, textarea, a, [role='button'], [contenteditable='true'], .pp-mode-switcher, .pp-nav, .pp-position-picker, .pp-position-lock-row, .pp-readiness-score-rail, .pp-disc-drawer, .pp-detail-panel",
    ),
  );
}

function handlePlayPresentationTouchStart(event) {
  playPresentationSwipeStart = null;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  if (playPresentationZoom.scale > 1.001) return;
  if (event.touches?.length !== 1 || playPresentationBusy(overlay) ||
      !event.target.closest?.("#playPresentationBody")) return;
  if (isPlayPresentationInteractiveSwipeTarget(event.target)) return;

  const touch = event.touches[0];
  playPresentationSwipeStart = {
    x: touch.clientX,
    y: touch.clientY,
    time: Date.now(),
  };
}

function handlePlayPresentationTouchEnd(event) {
  const start = playPresentationSwipeStart;
  playPresentationSwipeStart = null;
  if (playPresentationZoom.scale > 1.001) return;
  const overlay = document.getElementById("playPresentationOverlay");
  if (!start || event.touches?.length || !overlay?.classList.contains("is-open") || playPresentationBusy(overlay)) return;
  const touch = event.changedTouches?.[0];
  if (!touch) return;

  const dx = touch.clientX - start.x;
  const dy = touch.clientY - start.y;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const elapsed = Date.now() - start.time;
  if (elapsed > PLAY_PRESENTATION_SWIPE_MAX_MS) return;

  let direction = 0;
  if (absX >= PLAY_PRESENTATION_SWIPE_MIN_DISTANCE && absX >= absY * 1.1) {
    direction = dx < 0 ? 1 : -1;
  }
  if (!direction) return;

  event.preventDefault();
  movePlayPresentation(direction);
}

function handlePlayPresentationKeydown(event) {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  if (typeof getActiveLayerState === "function" && getActiveLayerState()?.element !== overlay) return;

  // Do not turn ordinary cursor movement or a typed mode number inside a
  // discussion composer into presenter navigation.
  if (event.target?.closest?.("input, textarea, select, [contenteditable='true']")) return;

  const detailBody = event.target?.closest?.(".pp-detail-panel-body");
  if (event.key === "Escape") {
    event.preventDefault();
    handlePlayPresentationEscape();
  } else if (detailBody && (event.key === "PageUp" || event.key === "PageDown")) {
    // Finish paging within this slide before a navigation key can replace it.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const distance = event.key === "PageDown" ? detailBody.clientHeight : -detailBody.clientHeight;
    detailBody.scrollBy({ top: distance, behavior: "instant" });
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && playPresentationTeleEnabled) {
    event.preventDefault();
    if (event.shiftKey) redoPlayPresentationTele();
    else undoPlayPresentationTele();
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y" && playPresentationTeleEnabled) {
    event.preventDefault();
    redoPlayPresentationTele();
  } else if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
    return;
  } else if (playPresentationTeleActive) {
    // A clicker key must not replace the canvas during a stroke.
    return;
  } else if (event.key === "Home" || event.key === "End") {
    if (detailBody || event.target?.closest?.(".pp-disc-drawer, .pp-detail-panel, .pp-touch-layout .pp-tools")) return;
    event.preventDefault();
    showPlayPresentationSlide(event.key === "Home" ? 0 : playPresentationState.items.length - 1);
    restartPlayPresentationAutoAdvance();
  } else if (event.key === "ArrowRight" || event.key === "PageDown") {
    event.preventDefault();
    movePlayPresentation(1);
  } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
    event.preventDefault();
    movePlayPresentation(-1);
  } else if (event.key === "1") {
    setPlayPresentationMode("minimum");
  } else if (event.key === "2") {
    setPlayPresentationMode("player");
  } else if (event.key === "3") {
    setPlayPresentationMode("coaches");
  } else if (
    event.key.toLowerCase() === "l" &&
    playPresentationState.mode === "player"
  ) {
    togglePlayPresentationPositionLock();
  }
}

document.addEventListener("keydown", handlePlayPresentationKeydown);
document.addEventListener("pointermove", handlePlayPresentationPointerActivity, {
  passive: true,
});
document.addEventListener("pointerdown", handlePlayPresentationPointerActivity, {
  passive: true,
});
document.addEventListener("visibilitychange", handlePlayPresentationWakeVisibility);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") capturePlayPresentationResume();
  if (document.visibilityState === "visible") restorePlayPresentationAfterMobileWake();
});
window.addEventListener("pagehide", () => capturePlayPresentationResume(), { passive: true });
window.addEventListener("freeze", () => capturePlayPresentationResume(), { passive: true });
window.addEventListener("pageshow", (event) => {
  if (event.persisted) restorePlayPresentationAfterMobileWake();
}, { passive: true });
document.addEventListener("touchstart", handlePlayPresentationTouchStart, {
  passive: true,
});
document.addEventListener("touchend", handlePlayPresentationTouchEnd, {
  passive: false,
});
document.addEventListener("touchcancel", () => {
  playPresentationSwipeStart = null;
}, { passive: true });
window.addEventListener("resize", queuePlayPresentationViewportSync, {
  passive: true,
});
window.addEventListener("orientationchange", queuePlayPresentationViewportSync, {
  passive: true,
});
window.visualViewport?.addEventListener(
  "resize",
  queuePlayPresentationViewportSync,
  { passive: true },
);
document.addEventListener("fullscreenchange", () => {
  const overlay = document.getElementById("playPresentationOverlay");
  const nativeFullscreen = Boolean(overlay && document.fullscreenElement === overlay);
  const leftNativeFullscreen = playPresentationWasNativeFullscreen && !nativeFullscreen;
  const browserExitedFullscreen = leftNativeFullscreen && !playPresentationFullscreenExitRequested;
  if (leftNativeFullscreen) playPresentationFullscreenExitRequested = false;
  playPresentationWasNativeFullscreen = nativeFullscreen;
  queuePlayPresentationViewportSync();
  if (overlay?.classList.contains("is-open")) {
    // WebKit can consume Escape to leave fullscreen before dispatching keydown.
    const layer = typeof getActiveLayerState === "function" ? getActiveLayerState() : null;
    if (leftNativeFullscreen && ["play-clip-viewer", "play-tutorial-viewer", "play-presentation-setup"].includes(layer?.id)) {
      layer.onEscape?.();
    } else if (browserExitedFullscreen && ["playReadinessModalOverlay", "signalSelectorOverlay"].includes(layer?.id)) {
      layer.onEscape?.();
    } else if (browserExitedFullscreen && layer?.element === overlay && isPlayPresentationDetailPanelTopmost()) {
      closePlayPresentationDetailPanel();
    } else if (leftNativeFullscreen && !document.fullscreenElement && playPresentationState.source === "team-stream") {
      closePlayPresentation();
      return;
    }
    updatePlayPresentationFullscreenButton();
  }
  if (
    overlay?.classList.contains("is-open") &&
    !document.fullscreenElement &&
    document.body.classList.contains("play-presentation-open")
  ) {
    // Keep the in-app landscape overlay open if a browser exits Full Screen.
    setPlayPresentationOverlayOpen(overlay, true);
    ensurePlayPresentationOverlayDisplayed(overlay, "fullscreenchange");
  }
});

document.addEventListener("fullscreenerror", () => {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay?.classList.contains("is-open")) return;
  notifyPlayPresentationFullscreenFallback();
  updatePlayPresentationFullscreenButton();
});

// ===========================================================================
// M-041 — Fullscreen toggle, iPad Safari help, and presentation setup sheet
// ===========================================================================

function isPlayPresentationFullscreenSupported() {
  const overlay = document.getElementById("playPresentationOverlay");
  return Boolean(
    document.fullscreenEnabled && overlay && overlay.requestFullscreen,
  );
}

function isPlayPresentationIPadOS() {
  return document.body.classList.contains("shell-ipados");
}

function isPlayPresentationStandalone() {
  return (
    document.documentElement.classList.contains("display-mode-standalone") ||
    document.documentElement.classList.contains("display-mode-fullscreen") ||
    navigator.standalone === true
  );
}

function notifyPlayPresentationFullscreenFallback() {
  if (isPlayPresentationIPadOS() && !isPlayPresentationStandalone()) {
    openPlayPresentationIpadHelp();
    return;
  }
  playPresentationToast(
    "Full Screen was blocked by the browser. Try again from a tap, or hide the toolbar manually.",
    { duration: 4000, type: "error" },
  );
}

function enterPlayPresentationFullscreen() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (!overlay) return;
  if (!isPlayPresentationFullscreenSupported()) {
    notifyPlayPresentationFullscreenFallback();
    return;
  }
  requestPlayPresentationFullscreen(overlay, true);
}

function requestPlayPresentationFullscreen(overlay, showFallback) {
  if (playPresentationFullscreenPending) return;
  const onFailure = () => {
    if (!showFallback || !overlay.classList.contains("is-open")) return;
    notifyPlayPresentationFullscreenFallback();
    updatePlayPresentationFullscreenButton();
  };
  try {
    playPresentationFullscreenPending = Promise.resolve(overlay.requestFullscreen({ navigationUI: "hide" }))
      .then(() => {
        if (!overlay.classList.contains("is-open")) return;
        syncPlayPresentationMobileLandscape();
        ensurePlayPresentationOverlayDisplayed(overlay, "fullscreen");
        updatePlayPresentationFullscreenButton();
      })
      .catch(onFailure)
      .finally(() => { playPresentationFullscreenPending = null; });
  } catch (_err) {
    onFailure();
  }
}

function exitPlayPresentationFullscreen() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (document.fullscreenElement === overlay && document.exitFullscreen) {
    playPresentationFullscreenExitRequested = true;
    document.exitFullscreen().catch(() => { playPresentationFullscreenExitRequested = false; });
  }
  updatePlayPresentationFullscreenButton();
}

function togglePlayPresentationFullscreen() {
  const overlay = document.getElementById("playPresentationOverlay");
  if (document.fullscreenElement === overlay) {
    exitPlayPresentationFullscreen();
  } else {
    enterPlayPresentationFullscreen();
  }
}

function updatePlayPresentationFullscreenButton() {
  const button = document.getElementById("playPresentationFullscreenBtn");
  if (!button) return;
  const overlay = document.getElementById("playPresentationOverlay");
  const supported = isPlayPresentationFullscreenSupported();
  // On iPad Safari we keep the button to surface the "Full Screen on iPad"
  // helper sheet rather than hiding the control entirely.
  const showHelper = isPlayPresentationIPadOS() && !isPlayPresentationStandalone();
  button.hidden = !supported && !showHelper;
  const active = document.fullscreenElement === overlay;
  button.classList.toggle("active", active);
  button.setAttribute("aria-pressed", active ? "true" : "false");
  button.title = supported
    ? active
      ? "Exit Full Screen"
      : "Enter Full Screen"
    : "Full Screen on iPad";
  button.setAttribute(
    "aria-label",
    supported
      ? active
        ? "Exit Full Screen"
        : "Enter Full Screen"
      : "How to go Full Screen on iPad",
  );
}

// ---- iPad Safari Full Screen help sheet -------------------------------------
function isPlayPresentationIpadHelpDismissed() {
  if (typeof storageManager === "undefined") return false;
  return storageManager.get(
    STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED,
    false,
  ) === true;
}

function openPlayPresentationIpadHelp() {
  const panel = document.getElementById("playPresentationIpadHelp");
  if (!panel) return;
  panel.hidden = false;
  panel.classList.add("is-open");
  if (typeof openLayer === "function") {
    openLayer(panel, {
      id: "play-presentation-ipad-help",
      exclusive: false,
      trapFocus: true,
      returnFocus: true,
      blocking: true,
      safeArea: true,
      initialFocus: panel.querySelector(".pp-sheet-close") || panel,
      onEscape: () => closePlayPresentationIpadHelp(),
    });
  }
  panel.querySelector(".pp-sheet-close")?.focus();
}

function closePlayPresentationIpadHelp() {
  const panel = document.getElementById("playPresentationIpadHelp");
  if (!panel) return;
  panel.classList.remove("is-open");
  panel.hidden = true;
  if (typeof closeLayer === "function") {
    closeLayer("play-presentation-ipad-help");
  }
}

function closePlayPresentationIpadHelpOverlay() {
  closePlayPresentationIpadHelp();
}

function dismissPlayPresentationIpadHelp() {
  if (typeof storageManager !== "undefined") {
    storageManager.set(STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED, true);
  }
  closePlayPresentationIpadHelp();
}

function maybeShowPlayPresentationIpadHelp() {
  // Never interrupt a player opening Swipe View with browser-install
  // onboarding. Staff retain the existing first-use projector guidance, while
  // players can reach the same instructions from the fullscreen control.
  if (isPlayerPresentationRole()) return;
  if (isPlayPresentationIpadHelpDismissed()) return;
  if (!isPlayPresentationIPadOS() || isPlayPresentationStandalone()) return;
  openPlayPresentationIpadHelp();
}

// ---- Presentation setup sheet ----------------------------------------------
function togglePlayPresentationSetup(trigger) {
  const panel = document.getElementById("playPresentationSetup");
  if (panel?.classList.contains("is-open")) {
    closePlayPresentationSetup();
  } else {
    openPlayPresentationSetup(playPresentationReturnControl(trigger));
  }
}

function openPlayPresentationSetup(trigger) {
  const panel = document.getElementById("playPresentationSetup");
  if (!panel) return;
  renderPlayPresentationSetup();
  panel.hidden = false;
  panel.classList.add("is-open");
  if (typeof openLayer === "function") {
    openLayer(panel, {
      id: "play-presentation-setup",
      exclusive: false,
      trapFocus: true,
      returnFocus: trigger || true,
      blocking: true,
      safeArea: true,
      scrollElement: "playPresentationSetupBody",
      initialFocus: panel.querySelector(".pp-sheet-close") || panel,
      onEscape: () => closePlayPresentationSetup(),
    });
  }
  panel.querySelector(".pp-sheet-close")?.focus();
}

function closePlayPresentationSetup() {
  const panel = document.getElementById("playPresentationSetup");
  if (!panel || !panel.classList.contains("is-open")) return;
  panel.classList.remove("is-open");
  panel.hidden = true;
  if (typeof closeLayer === "function") {
    closeLayer("play-presentation-setup");
  }
}

function closePlayPresentationSetupOverlay() {
  closePlayPresentationSetup();
}

function getPlayPresentationItemLabel(item, index) {
  const number = item?.number ? `${item.number}. ` : `${index + 1}. `;
  return `${number}${getPlayPresentationSlideLabel(item)}`;
}

function renderPlayPresentationSetup() {
  const body = document.getElementById("playPresentationSetupBody");
  if (!body) return;
  const focused = body.contains(document.activeElement) ? document.activeElement : null;
  const opts = playPresentationOptions;
  const isTeamStream = playPresentationState.source === "team-stream";
  const sourceLabel = isTeamStream ? "Bulletin Board" : playPresentationState.source === "script" ? "Practice Script" : "Playbook";

  const startOptions = playPresentationState.items
    .map(
      (item, index) =>
        `<option value="${index}"${index === playPresentationState.index ? " selected" : ""
        }>${escapeHtml(getPlayPresentationItemLabel(item, index))}</option>`,
    )
    .join("");

  const toggleRow = (key, label, hint) => `
    <label class="pp-setup-toggle">
      <input type="checkbox" data-onchange="togglePlayPresentationOption"
        data-arg="${key}"${opts[key] ? " checked" : ""} />
      <span class="pp-setup-toggle-text">
        <strong>${escapeHtml(label)}</strong>
        <span>${escapeHtml(hint)}</span>
      </span>
    </label>
  `;

  const themeBtn = (value, label) => `
    <button type="button"
      class="pp-setup-chip${opts.theme === value ? " active" : ""}"
      data-action="setPlayPresentationThemeOption" data-arg="${value}"
      aria-pressed="${opts.theme === value ? "true" : "false"}">${escapeHtml(label)}</button>
  `;

  const orderBtn = (value, label) => `
    <button type="button"
      class="pp-setup-chip${opts.order === value ? " active" : ""}"
      data-action="setPlayPresentationOrder" data-arg="${value}"
      aria-pressed="${opts.order === value ? "true" : "false"}">${escapeHtml(label)}</button>
  `;

  setInnerHTML(
    body,
    `
    <div class="pp-setup-section">
      <div class="pp-setup-label">Source</div>
      <div class="pp-setup-source">${escapeHtml(sourceLabel)} • ${playPresentationState.items.length} plays</div>
    </div>
    ${isTeamStream ? "" : `<div class="pp-setup-section">
      <div class="pp-setup-label">Order</div>
      <div class="pp-setup-chip-row">
        ${orderBtn("listed", "As listed")}
        ${orderBtn("reverse", "Reverse")}
      </div>
    </div>`}
    <div class="pp-setup-section">
      <label class="pp-setup-label" for="playPresentationStartSelect">Starting play</label>
      <select id="playPresentationStartSelect" class="pp-setup-select"
        data-onchange="setPlayPresentationStartPlay" data-pass="value">
        ${startOptions}
      </select>
    </div>
    <div class="pp-setup-section">
      <div class="pp-setup-label">Coach view sections</div>
      ${toggleRow("showPersonnel", "Call structure", "Personnel, formation, and call mechanics")}
      ${toggleRow("showDefense", "Defensive look", "Practice picture and defensive answers")}
      ${toggleRow("showAssignment", "Player rules", "Position-by-position assignments")}
      ${toggleRow("showNotes", "Coaching points & notes", "Keys, complements, alerts, and notes")}
    </div>
    <div class="pp-setup-section">
      <label class="pp-setup-label" for="playPresentationAutoAdvanceSelect">Auto-advance</label>
      <select id="playPresentationAutoAdvanceSelect" class="pp-setup-select" aria-describedby="playPresentationAutoHint"
        data-onchange="setPlayPresentationAutoAdvance" data-pass="value">
        <option value="0"${opts.autoAdvanceSeconds === 0 ? " selected" : ""}>Off</option>
        <option value="5"${opts.autoAdvanceSeconds === 5 ? " selected" : ""}>Every 5s</option>
        <option value="10"${opts.autoAdvanceSeconds === 10 ? " selected" : ""}>Every 10s</option>
        <option value="15"${opts.autoAdvanceSeconds === 15 ? " selected" : ""}>Every 15s</option>
        <option value="30"${opts.autoAdvanceSeconds === 30 ? " selected" : ""}>Every 30s</option>
      </select>
      <small id="playPresentationAutoHint">Pauses while zoomed in or drawing. Fit the diagram and close drawing tools to resume.</small>
    </div>
    <div class="pp-setup-section">
      <div class="pp-setup-label">Theme</div>
      <div class="pp-setup-chip-row">
        ${themeBtn("auto", "Auto")}
        ${themeBtn("dark", "Dark")}
        ${themeBtn("light", "Light")}
      </div>
    </div>
  `,
  );
  if (focused?.matches("button[data-action][data-arg]")) {
    const { action, arg } = focused.dataset;
    body.querySelector(`button[data-action="${action}"][data-arg="${arg}"]`)?.focus({ preventScroll: true });
  }
}

function setPlayPresentationOrder(value) {
  if (playPresentationState.source === "team-stream") return;
  if (value !== "listed" && value !== "reverse") return;
  if (playPresentationOptions.order === value) return;
  // Re-apply order to the live item list, keeping the same play in view.
  const current = playPresentationState.items[playPresentationState.index];
  playPresentationOptions.order = value;
  savePlayPresentationOptions();
  playPresentationState.items = playPresentationState.items.slice().reverse();
  const newIndex = playPresentationState.items.indexOf(current);
  playPresentationState.index =
    newIndex >= 0 ? newIndex : 0;
  renderPlayPresentation();
  renderPlayPresentationSetup();
}

function setPlayPresentationStartPlay(value) {
  const index = parseInt(value, 10);
  if (!Number.isInteger(index)) return;
  if (index < 0 || index >= playPresentationState.items.length) return;
  showPlayPresentationSlide(index);
  restartPlayPresentationAutoAdvance();
}

function togglePlayPresentationOption(key) {
  if (!(key in playPresentationOptions)) return;
  playPresentationOptions[key] = !playPresentationOptions[key];
  savePlayPresentationOptions();
  renderPlayPresentation();
}

function setPlayPresentationAutoAdvance(value) {
  const seconds = parseInt(value, 10) || 0;
  playPresentationOptions.autoAdvanceSeconds = seconds;
  savePlayPresentationOptions();
  startPlayPresentationAutoAdvance();
}

function setPlayPresentationThemeOption(value) {
  if (value !== "auto" && value !== "dark" && value !== "light") return;
  playPresentationOptions.theme = value;
  savePlayPresentationOptions();
  applyPlayPresentationTheme();
  renderPlayPresentationSetup();
}

loadPlayPresentationOptions();
