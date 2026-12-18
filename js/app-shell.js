// App shell runtime helpers: theme, chrome, global shortcuts, and page-level listeners.

// ── Global error surfacing (Hardening #28) ──
// The app is global-scope with fragile load order, so a single uncaught error
// or unhandled promise rejection can silently kill a feature. This normalizes
// those into a clear console log + a rolling buffer (window.__bcErrors) for
// debugging, and shows a dev toast ONLY when a trace flag is enabled so end
// users never see noise. Purely additive — cannot change existing behavior.
(function installGlobalErrorSurfacing() {
  if (typeof window === "undefined" || window.__bcErrorHandlerInstalled) return;
  window.__bcErrorHandlerInstalled = true;
  window.__bcErrors = window.__bcErrors || [];

  function bcErrorTraceEnabled() {
    try {
      return (
        window.BC_ACTION_TRACE === true ||
        window.BC_ERROR_TRACE === true ||
        localStorage.getItem("bcActionTrace") === "1" ||
        localStorage.getItem("bcErrorTrace") === "1"
      );
    } catch (_e) {
      return window.BC_ACTION_TRACE === true || window.BC_ERROR_TRACE === true;
    }
  }

  function record(kind, message, detail) {
    const entry = { kind, message, detail, at: new Date().toISOString() };
    window.__bcErrors.push(entry);
    if (window.__bcErrors.length > 50) window.__bcErrors.shift();
    console.error(`[BC ${kind}]`, message, detail || "");
    if (bcErrorTraceEnabled() && typeof showToast === "function") {
      showToast(`⚠️ ${kind}: ${String(message).slice(0, 120)}`, {
        type: "error",
        duration: 6000,
      });
    }
  }

  window.addEventListener("error", (event) => {
    // Ignore benign resource-load errors (img/script 404s) — those are not JS bugs.
    if (event && event.target && event.target !== window && event.target.tagName) return;
    record("uncaught error", event?.message || "Unknown error", {
      source: event?.filename,
      line: event?.lineno,
      col: event?.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    record(
      "unhandled promise rejection",
      (reason && (reason.message || reason)) || "Unknown rejection",
      reason && reason.stack ? { stack: String(reason.stack).slice(0, 400) } : null,
    );
  });

  window.bcErrors = function bcErrors() {
    console.table(window.__bcErrors);
    return window.__bcErrors;
  };
})();

// ── Global integrity check (Hardening #2/#4/#9/#10) ──
// The codebase has ~1000 `typeof fn === "function"` guards because global load
// order is fragile. Their danger: when a function is genuinely missing (typo,
// wrong load order, deleted export) the guard silently no-ops — a loud bug
// becomes a dead feature. Rather than rewrite 1000 call sites (high risk), this
// verifies a manifest of critical globals exists after load and screams LOUDLY
// for any that are missing. Converts the silent-no-op failure mode into a
// visible one. Purely additive — only probes global identifiers.
const BC_CRITICAL_GLOBALS = [
  // Foundation utils (utils.js — always script #1)
  "escapeHtml", "sanitizeHTML", "setInnerHTML", "showToast", "showModal",
  "showConfirm", "showPrompt", "showListPicker", "debounce", "safeDeepClone",
  "parseCSV", "getFullCall", "playsMatch", "trapFocus", "showContextMenu",
  // Storage + history
  "storageManager", "STORAGE_KEYS", "historyManager",
  // Navigation / shell
  "showTab", "getGameWeek",
  // Core module renderers (absence = a whole tab is dead)
  "renderPlaybook", "renderScript", "renderCallSheet", "renderWristbandGrid",
  "renderGamePlan", "initTendencies", "initGamePlan", "initCallSheet",
  // Cross-module integration seams (the ones most guarded elsewhere)
  "_gpPlaySignature", "getCategoryDisplayName", "getCurrentAuthUser",
];

// Every name in this manifest is part of the intentional public global
// contract: declarations are functions or explicitly exported to window.
// Keep this probe CSP-safe—using new Function here produces a blocked-eval
// console violation on a correctly hardened production site.
function bcGlobalExists(name) {
  return typeof window !== "undefined" && window[name] != null;
}

function bcIntegrityCheck(opts = {}) {
  const missing = BC_CRITICAL_GLOBALS.filter((name) => !bcGlobalExists(name));
  if (missing.length > 0) {
    console.error(
      `[BC integrity] ${missing.length} critical global(s) MISSING after load — features depending on them will silently fail:`,
      missing,
    );
    if (Array.isArray(window.__bcErrors)) {
      window.__bcErrors.push({
        kind: "integrity",
        message: `${missing.length} critical globals missing`,
        detail: missing,
        at: new Date().toISOString(),
      });
    }
  } else if (opts.verbose) {
    console.info(`[BC integrity] all ${BC_CRITICAL_GLOBALS.length} critical globals present.`);
  }
  return { ok: missing.length === 0, missing };
}
if (typeof window !== "undefined") {
  window.bcIntegrityCheck = bcIntegrityCheck;
  // Auto-run once after everything settles (app.js is the last script). A short
  // delay lets deferred init and DOMContentLoaded handlers register their globals.
  window.addEventListener("load", () => {
    setTimeout(() => bcIntegrityCheck(), 800);
  });
}

// ── One-shot self-check (Hardening #31) ──
// Aggregates the app's diagnostics into a single console command so a coach or
// dev can sanity-check the running app without knowing each subsystem's helper.
if (typeof window !== "undefined") {
  window.bcSelfCheck = function bcSelfCheck() {
    const result = { at: new Date().toISOString() };
    result.integrity = typeof bcIntegrityCheck === "function"
      ? bcIntegrityCheck({ verbose: true })
      : { ok: false, missing: ["bcIntegrityCheck"] };
    result.recentErrors = Array.isArray(window.__bcErrors) ? window.__bcErrors.slice(-10) : [];
    result.wristband = typeof window.bcAuditWristband === "function"
      ? window.bcAuditWristband()
      : null;
    result.ok = result.integrity.ok && result.recentErrors.length === 0;
    console.info(
      `[BC self-check] ${result.ok ? "✅ healthy" : "⚠️ issues found"}`,
      result,
    );
    return result;
  };
}

// ── Startup loading cover ──
let startupLoadingHeld = false;

function setStartupLoadingHold(held = true) {
  startupLoadingHeld = Boolean(held);
  const loader = document.getElementById("startupLoader");
  if (loader) loader.setAttribute("aria-busy", startupLoadingHeld ? "true" : "false");
}

function isStartupLoadingHeld() {
  return startupLoadingHeld;
}

function setStartupLoadingMessage(message) {
  const el = document.getElementById("startupLoaderStatus");
  if (el && message) el.textContent = message;
}

function setStartupLoadingDetail(message) {
  const el = document.getElementById("startupLoaderDetail");
  if (el && typeof message === "string") el.textContent = message;
}

function finishStartupLoading(opts = {}) {
  if (window.__startupLoaderFinished) return;
  window.__startupLoaderFinished = true;
  setStartupLoadingHold(false);

  const loader = document.getElementById("startupLoader");
  const reveal = () => {
    document.body.classList.remove("app-booting");
    document.body.classList.add("app-ready");
    if (!loader) return;
    if (opts.error) {
      setStartupLoadingMessage("Startup hit an error. Showing the app anyway.");
      setStartupLoadingDetail("");
    }
    if (window.appStartup && typeof window.appStartup.markFirstPaintReleased === "function") {
      window.appStartup.markFirstPaintReleased({ error: Boolean(opts.error) });
    }
    loader.classList.add("is-hiding");
    loader.setAttribute("aria-hidden", "true");
    setTimeout(() => loader.remove(), 300);
  };

  const delay = Number.isFinite(opts.delay) ? opts.delay : 80;
  setTimeout(() => {
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  }, Math.max(0, delay));
}

window.addEventListener("load", () => {
  setTimeout(() => {
    if (document.body.classList.contains("app-booting") && !isStartupLoadingHeld()) {
      finishStartupLoading({ delay: 0 });
    }
  }, 6000);
});

// Keep CSS in sync with the actual mobile viewport and sticky shell heights.
// This avoids iOS URL-bar jumps and keeps the tab rail attached to the header.
// Visual viewport scroll fires constantly while mobile browser chrome animates;
// don't rewrite layout-critical vars on every one of those events.
// The initial shell sync clears the editing selection before coach tools load.
let _mobileEditingCall = null;
let _mobileShellFrame = 0;
let _mobileShellScrollTimer = 0;
let _mobileShellLastStateKey = "";
let _mobileShellResizeObserver = null;
let _mobileOverflowTraceTimer = 0;
let _desktopShellScrollRepairFrame = 0;
const APP_DISPLAY_MODE_MEDIA_QUERIES = [
  "(display-mode: standalone)",
  "(display-mode: fullscreen)",
  "(display-mode: minimal-ui)",
  "(display-mode: window-controls-overlay)",
];

const MOBILE_OVERFLOW_APPROVED_SELECTORS = [
  ".table-wrapper",
  ".table-scroll",
  ".playbook-table-wrap",
  ".playbook-table-container",
  ".callsheet-table-wrapper",
  ".wristband-grid",
  ".wristband-grid-wrapper",
  ".tabs",
  ".tab-scroll",
  ".script-play-rail",
  ".available-plays-container",
];

function setMobileShellCssVar(root, name, value) {
  if (root.style.getPropertyValue(name) === value) return;
  root.style.setProperty(name, value);
}

function removeMobileShellCssVar(root, name) {
  if (!root.style.getPropertyValue(name)) return;
  root.style.removeProperty(name);
}

function isDesktopShellPanelScrollOwner() {
  const body = document.body;
  if (!body) return false;
  return (
    body.classList.contains("app-ready") &&
    !body.classList.contains("is-mobile-screen") &&
    !body.classList.contains("app-layer-locked") &&
    body.dataset.scrollOwner === "panel"
  );
}

function getDocumentScrollPosition() {
  const doc = document.documentElement;
  const body = document.body;
  return {
    x: Math.round(window.scrollX || doc?.scrollLeft || body?.scrollLeft || 0),
    y: Math.round(window.scrollY || doc?.scrollTop || body?.scrollTop || 0),
    docTop: Math.round(doc?.scrollTop || 0),
    bodyTop: Math.round(body?.scrollTop || 0),
  };
}

function getShellElementSnapshot(selector) {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    selector,
    display: style.display,
    position: style.position,
    overflowY: style.overflowY,
    top: Math.round(rect.top),
    bottom: Math.round(rect.bottom),
    height: Math.round(rect.height),
    scrollTop: element.scrollTop || 0,
    scrollHeight: element.scrollHeight || 0,
    clientHeight: element.clientHeight || 0,
  };
}

function getDesktopShellScrollSnapshot(extra = {}) {
  const activePanel = document.querySelector("#mainApp .panel.active");
  return {
    timestamp: new Date().toISOString(),
    activeTab: document.body?.dataset.activeTab || "",
    scrollOwner: document.body?.dataset.scrollOwner || "",
    documentScroll: getDocumentScrollPosition(),
    header: getShellElementSnapshot(".app-header"),
    tabs: getShellElementSnapshot("#mainApp .tabs"),
    gameWeekBar: getShellElementSnapshot("#gameWeekBar"),
    mainApp: getShellElementSnapshot("#mainApp"),
    activePanel: activePanel ? getShellElementSnapshot(`#${activePanel.id}`) : null,
    gamePlanBoardScroll: getShellElementSnapshot("#gameplan .gp-board-scroll"),
    ...extra,
  };
}

function isDesktopShellScrollTraceEnabled() {
  try {
    return (
      window.BC_SHELL_SCROLL_TRACE === true ||
      window.BC_ACTION_TRACE === true ||
      localStorage.getItem("bcShellScrollTrace") === "1" ||
      localStorage.getItem("bcActionTrace") === "1"
    );
  } catch (_err) {
    return window.BC_SHELL_SCROLL_TRACE === true || window.BC_ACTION_TRACE === true;
  }
}

function traceDesktopShellScrollRepair(reason, snapshot) {
  if (isDesktopShellScrollTraceEnabled()) {
    console.warn("[BC shell scroll repair]", reason, snapshot);
  }
  if (typeof traceAppAction === "function") {
    traceAppAction("desktop shell scroll repair", {
      phaseAction: "repairDesktopDocumentScroll",
      reason,
      ...snapshot,
    }, {}, "warn");
  }
}

function repairDesktopDocumentScroll(reason = "scroll") {
  if (!isDesktopShellPanelScrollOwner()) return false;
  const before = getDocumentScrollPosition();
  // Also check #mainApp — scrollIntoView on elements inside overflow:hidden
  // containers can set mainApp.scrollTop which hides the tab bar.
  const mainApp = document.getElementById("mainApp");
  const mainAppScrolled = mainApp && (mainApp.scrollTop !== 0 || mainApp.scrollLeft !== 0);
  if (before.x === 0 && before.y === 0 && before.docTop === 0 && before.bodyTop === 0 && !mainAppScrolled) {
    return false;
  }
  if (mainAppScrolled) {
    mainApp.scrollTop = 0;
    mainApp.scrollLeft = 0;
  }
  const snapshot = getDesktopShellScrollSnapshot({ reason, before });
  if (document.documentElement) {
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
  }
  if (document.body) {
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
  }
  window.scrollTo(0, 0);
  snapshot.after = getDocumentScrollPosition();
  traceDesktopShellScrollRepair(reason, snapshot);
  return true;
}

function queueDesktopDocumentScrollRepair(reason = "scroll") {
  if (_desktopShellScrollRepairFrame) return;
  _desktopShellScrollRepairFrame = requestAnimationFrame(() => {
    _desktopShellScrollRepairFrame = 0;
    repairDesktopDocumentScroll(reason);
  });
}

// ── Safe in-panel scrolling (Hardening #21/#23) ──
// scrollIntoView walks EVERY scrollable ancestor including #mainApp (overflow:
// hidden but scriptable), which pushes the desktop tab bar off-screen. This
// helper scrolls the nearest genuine inner scroll container instead, and never
// touches the shell. On mobile (document is the scroll owner) it falls back to
// native scrollIntoView, which is safe there. If no inner container is found on
// desktop it no-ops — a row that fails to auto-scroll is a far better failure
// than a vanished tab bar.
function scrollElementWithinPanel(el, opts = {}) {
  if (!el || typeof el.getBoundingClientRect !== "function") return;
  const behavior = opts.behavior || "smooth";
  const block = opts.block || "nearest";

  const isDesktopPanel = isDesktopShellPanelScrollOwner();
  if (!isDesktopPanel) {
    try {
      el.scrollIntoView({ behavior, block });
    } catch (_e) {
      /* benign: some detached nodes throw on scrollIntoView */
    }
    return;
  }

  let container = el.parentElement;
  while (container && container !== document.body) {
    if (container.id === "mainApp") break; // never scroll the shell
    const style = getComputedStyle(container);
    const oy = style.overflowY;
    if (
      (oy === "auto" || oy === "scroll") &&
      container.scrollHeight > container.clientHeight + 4
    ) {
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      let target;
      if (block === "center") {
        target =
          container.scrollTop +
          (eRect.top - cRect.top) -
          container.clientHeight / 2 +
          eRect.height / 2;
      } else if (block === "start") {
        target = container.scrollTop + (eRect.top - cRect.top) - 8;
      } else {
        const above = eRect.top < cRect.top;
        const below = eRect.bottom > cRect.bottom;
        if (!above && !below) return; // already fully visible
        target = above
          ? container.scrollTop + (eRect.top - cRect.top) - 8
          : container.scrollTop + (eRect.bottom - cRect.bottom) + 8;
      }
      container.scrollTo({ top: Math.max(0, target), behavior });
      return;
    }
    container = container.parentElement;
  }
  // No inner scroll container found on desktop — intentionally do nothing.
}

if (typeof window !== "undefined") {
  window.bcDebugShellScroll = function bcDebugShellScroll() {
    const snapshot = getDesktopShellScrollSnapshot({ manual: true });
    console.info("[BC shell scroll]", snapshot);
    return snapshot;
  };
  window.bcRepairShellScroll = function bcRepairShellScroll() {
    return repairDesktopDocumentScroll("manual");
  };
  window.bcEnableShellScrollTrace = function bcEnableShellScrollTrace() {
    try {
      localStorage.setItem("bcShellScrollTrace", "1");
    } catch (_err) {
      window.BC_SHELL_SCROLL_TRACE = true;
    }
    window.BC_SHELL_SCROLL_TRACE = true;
    return window.bcDebugShellScroll();
  };
}

function isMobileOverflowTraceEnabled() {
  try {
    return window.BC_MOBILE_OVERFLOW_TRACE === true ||
      localStorage.getItem("bcMobileOverflowTrace") === "1";
  } catch (_err) {
    return window.BC_MOBILE_OVERFLOW_TRACE === true;
  }
}

function describeMobileOverflowElement(el) {
  if (!el) return "";
  if (el.id) return `#${el.id}`;
  const classes = Array.from(el.classList || []).slice(0, 3).join(".");
  const action = el.getAttribute?.("data-action");
  return `${el.tagName.toLowerCase()}${classes ? `.${classes}` : ""}${action ? `[${action}]` : ""}`;
}

function collectMobileOverflowDiagnostics(opts = {}) {
  const viewport = window.visualViewport;
  const viewportWidth = Math.round(viewport?.width || window.innerWidth || 0);
  const viewportHeight = Math.round(viewport?.height || window.innerHeight || 0);
  const tolerance = Number.isFinite(opts.tolerance) ? opts.tolerance : 1;
  const approvedSelectors = opts.approvedSelectors || MOBILE_OVERFLOW_APPROVED_SELECTORS;
  const results = [];
  if (!viewportWidth || !viewportHeight || !document.body) return results;

  document.querySelectorAll("body *").forEach((el) => {
    if (approvedSelectors.some((selector) => el.closest(selector))) return;
    const style = getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (rect.bottom <= 0 || rect.top >= viewportHeight) return;
    const leftOverflow = Math.max(0, -rect.left);
    const rightOverflow = Math.max(0, rect.right - viewportWidth);
    if (leftOverflow <= tolerance && rightOverflow <= tolerance) return;
    results.push({
      selector: describeMobileOverflowElement(el),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
      leftOverflow: Math.round(leftOverflow),
      rightOverflow: Math.round(rightOverflow),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
    });
  });
  return results;
}

function bcDebugMobileOverflow(opts = {}) {
  const results = collectMobileOverflowDiagnostics(opts);
  if (typeof console.table === "function") console.table(results);
  else console.log(results);
  return results;
}

function queueMobileOverflowTrace() {
  if (!isMobileOverflowTraceEnabled()) return;
  window.clearTimeout(_mobileOverflowTraceTimer);
  _mobileOverflowTraceTimer = window.setTimeout(() => {
    const results = collectMobileOverflowDiagnostics();
    if (results.length) {
      console.warn("[BC mobile overflow]", results);
    }
  }, 180);
}

window.bcDebugMobileOverflow = bcDebugMobileOverflow;

function getAppDisplayMode() {
  if (document.fullscreenElement) return "fullscreen";
  if (window.matchMedia?.("(display-mode: fullscreen)")?.matches) {
    return "fullscreen";
  }
  if (
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    navigator.standalone === true
  ) {
    return "standalone";
  }
  if (window.matchMedia?.("(display-mode: minimal-ui)")?.matches) {
    return "minimal-ui";
  }
  if (window.matchMedia?.("(display-mode: window-controls-overlay)")?.matches) {
    return "window-controls-overlay";
  }
  return "browser";
}

function isLikelyIPadOSDevice() {
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  return (
    /\biPad\b/.test(ua) ||
    (platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1)
  );
}

function getMobileShellLayoutViewport() {
  const root = document.documentElement;
  return {
    width: Math.round(window.innerWidth || root?.clientWidth || 0),
    height: Math.round(window.innerHeight || root?.clientHeight || 0),
  };
}

function getMobileShellVisualViewport(layoutViewport) {
  const viewport = window.visualViewport;
  return {
    width: Math.round(viewport?.width || layoutViewport.width || 0),
    height: Math.round(viewport?.height || layoutViewport.height || 0),
    offsetTop: Math.round(viewport?.offsetTop || 0),
  };
}

function getMobileShellDeviceViewport(layoutViewport) {
  const width = Math.round(Number(window.screen?.width) || 0);
  const height = Math.round(Number(window.screen?.height) || 0);
  if (width > 0 && height > 0) return { width, height };
  return layoutViewport;
}

function getStableShellOrientation(layoutViewport, deviceViewport, useDeviceOrientation) {
  if (useDeviceOrientation) {
    const type = String(window.screen?.orientation?.type || "");
    if (type.includes("landscape")) return "landscape";
    if (type.includes("portrait")) return "portrait";

    const legacyOrientation = Number(window.orientation);
    if (Number.isFinite(legacyOrientation)) {
      return Math.abs(legacyOrientation) === 90 ? "landscape" : "portrait";
    }

    if (deviceViewport.width && deviceViewport.height) {
      return deviceViewport.width > deviceViewport.height ? "landscape" : "portrait";
    }
  }
  return layoutViewport.width > layoutViewport.height ? "landscape" : "portrait";
}

function getMobileShellKeyboardInset(layoutViewport, visualViewport) {
  return Math.max(
    0,
    layoutViewport.height - visualViewport.height - Math.max(0, visualViewport.offsetTop || 0),
  );
}

const STUDY_BOTTOM_NAV_MEDIA_QUERY =
  "(max-width: 640px), (pointer: coarse) and (max-width: 820px), (pointer: coarse) and (max-height: 640px)";

function usesStudyBottomNavigation(isStudyPortal, isMobile) {
  if (!isStudyPortal || !isMobile) return false;
  return Boolean(window.matchMedia?.(STUDY_BOTTOM_NAV_MEDIA_QUERY)?.matches);
}

function syncMobileShellState() {
  _mobileShellFrame = 0;
  const layoutViewport = getMobileShellLayoutViewport();
  const visualViewport = getMobileShellVisualViewport(layoutViewport);
  const deviceViewport = getMobileShellDeviceViewport(layoutViewport);
  const width = layoutViewport.width;
  const height = layoutViewport.height;
  const visualWidth = visualViewport.width;
  const visualHeight = visualViewport.height;
  const shortSide = Math.min(deviceViewport.width, deviceViewport.height);
  const longSide = Math.max(deviceViewport.width, deviceViewport.height);
  const root = document.documentElement;
  const body = document.body;
  if (!body) return;

  const isTouch =
    window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const isIPadOS = isLikelyIPadOSDevice();
  const isTouchPhone = (isTouch || isIPadOS) && shortSide <= 560;
  const isTouchTablet =
    (isTouch || isIPadOS) && shortSide > 560 && shortSide <= 1024 && longSide <= 1366;
  const isMobile =
    width <= 768 ||
    isTouchTablet ||
    isTouchPhone;
  const phoneShortSide = isTouch || isIPadOS ? shortSide : Math.min(width, height);
  const isPhone = phoneShortSide <= 560;
  const isCompact = phoneShortSide <= 420;
  const keyboardInset = getMobileShellKeyboardInset(layoutViewport, visualViewport);
  const isKeyboardOpen = keyboardInset > 80;
  const isShort = visualHeight <= 620;
  const hardwareOrientation = getStableShellOrientation(
    layoutViewport,
    deviceViewport,
    Boolean(isTouch || isIPadOS),
  );
  const isTabletCompactLayout =
    isTouchTablet && hardwareOrientation === "landscape" && width < 821;
  const orientation = isTabletCompactLayout ? "portrait" : hardwareOrientation;
  const isLandscape = orientation === "landscape";
  const shellPhone = isPhone;
  const shellCompact = isMobile && (shellPhone || (!isTouchTablet && width <= 768));
  const shellTablet = isMobile && !shellPhone && (width <= 1024 || isTouchTablet);
  const shellSize = shellPhone
    ? "phone"
    : shellCompact
      ? "compact"
      : shellTablet
        ? "tablet"
        : "desktop";
  const authRole = body.dataset.authRole || "";
  const isStudyPortal =
    authRole === "player" || body.dataset.authStudyPortal === "true";
  const playerBottomNavActive = usesStudyBottomNavigation(isStudyPortal, isMobile);
  const workspaceSurface = body.dataset.workspaceSurface || "app";
  const layoutProfile = shellTablet
    ? isTabletCompactLayout
      ? "tablet-compact"
      : `tablet-${orientation}`
    : shellPhone
      ? "phone"
      : shellCompact
        ? "compact"
        : "desktop";
  const displayMode = getAppDisplayMode();
  const fullscreenApiActive = Boolean(document.fullscreenElement);
  const isStandaloneDisplay =
    displayMode === "standalone" ||
    displayMode === "fullscreen" ||
    displayMode === "window-controls-overlay";
  const presentationActive = body.classList.contains("play-presentation-open");
  const appDevice = shellPhone ? "phone" : shellTablet ? "tablet" : "desktop";
  const activeTab =
    body.dataset.activeTab ||
    (typeof currentActiveTab !== "undefined" ? currentActiveTab : "");
  const previousShellSize = body.dataset.shellSize || "";
  const previousShellOrientation = body.dataset.shellOrientation || "";
  const shellOrientation = isLandscape ? "landscape" : "portrait";
  const shellGeometryChanged =
    Boolean(previousShellSize) &&
    (previousShellSize !== shellSize ||
      previousShellOrientation !== shellOrientation);
  const header = document.querySelector(".app-header");
  const tabs = document.querySelector(".tabs");
  const coachDock = document.getElementById("mobileCoachDock");
  const headerHeight = header
    ? Math.ceil(header.getBoundingClientRect().height)
    : 0;
  const tabsHeight = tabs
    ? Math.ceil(tabs.getBoundingClientRect().height)
    : 0;
  const coachDockHeight = coachDock
    ? Math.ceil(coachDock.getBoundingClientRect().height)
    : 0;
  const stateKey = [
    width,
    height,
    visualWidth,
    visualHeight,
    keyboardInset,
    deviceViewport.width,
    deviceViewport.height,
    headerHeight,
    tabsHeight,
    coachDockHeight,
    isTouch ? "touch" : "pointer",
    authRole,
    isStudyPortal ? "study" : "workspace",
    playerBottomNavActive ? "study-bottom-nav" : "study-top-nav",
    activeTab,
    workspaceSurface,
    isMobile ? "mobile" : "desktop",
    shellSize,
    appDevice,
    layoutProfile,
    hardwareOrientation,
    isTabletCompactLayout ? "tablet-compact" : "tablet-roomy",
    isShort ? "short" : "tall",
    isKeyboardOpen ? "keyboard" : "no-keyboard",
    isLandscape ? "landscape" : "portrait",
    displayMode,
    fullscreenApiActive ? "fullscreen-api" : "windowed",
    isStandaloneDisplay ? "standalone" : "browser",
    isIPadOS ? "ipados" : "not-ipados",
    presentationActive ? "presentation" : "app",
  ].join(":");
  if (stateKey === _mobileShellLastStateKey) return;
  _mobileShellLastStateKey = stateKey;

  setMobileShellCssVar(root, "--app-vh", `${Math.max(visualHeight * 0.01, 1)}px`);
  setMobileShellCssVar(root, "--app-vw", `${Math.max(visualWidth * 0.01, 1)}px`);
  setMobileShellCssVar(root, "--app-layout-vh", `${Math.max(height * 0.01, 1)}px`);
  setMobileShellCssVar(root, "--app-layout-vw", `${Math.max(width * 0.01, 1)}px`);
  setMobileShellCssVar(root, "--app-keyboard-inset", `${keyboardInset}px`);

  if (header) setMobileShellCssVar(root, "--app-header-height", `${headerHeight}px`);
  if (tabs) {
    setMobileShellCssVar(root, "--app-tabs-height", `${playerBottomNavActive ? 0 : tabsHeight}px`);
    setMobileShellCssVar(
      root,
      "--player-bottom-nav-height",
      `${playerBottomNavActive ? tabsHeight : 0}px`
    );
  }

  [root, body].forEach((el) => {
    el.classList.toggle("is-mobile-screen", isMobile);
    el.classList.toggle("is-phone-screen", isPhone);
    el.classList.toggle("is-compact-screen", isCompact);
    el.classList.toggle("is-short-screen", isShort);
    el.classList.toggle("is-keyboard-open", isKeyboardOpen);
    el.classList.toggle("is-tablet-compact-layout", isTabletCompactLayout);
    el.classList.toggle("is-landscape-screen", isLandscape);
    el.classList.toggle("is-portrait-screen", !isLandscape);
    el.classList.toggle("is-touch-screen", Boolean(isTouch));
    el.classList.toggle("shell-phone", shellPhone);
    el.classList.toggle("shell-compact", shellCompact);
    el.classList.toggle("shell-tablet", shellTablet);
    el.classList.toggle("shell-desktop", shellSize === "desktop");
    el.classList.toggle("shell-short", isShort);
    el.classList.toggle("shell-landscape", isLandscape);
    el.classList.toggle("shell-portrait", !isLandscape);
    el.classList.toggle("shell-touch", Boolean(isTouch));
    el.classList.toggle("shell-ipados", isIPadOS);
    el.classList.toggle("display-mode-browser", displayMode === "browser");
    el.classList.toggle("display-mode-standalone", displayMode === "standalone");
    el.classList.toggle("display-mode-fullscreen", displayMode === "fullscreen");
    el.classList.toggle("display-mode-minimal-ui", displayMode === "minimal-ui");
    el.classList.toggle(
      "display-mode-window-controls-overlay",
      displayMode === "window-controls-overlay",
    );
    el.classList.toggle("display-mode-installed", isStandaloneDisplay);
    el.classList.toggle("app-presentation-active", presentationActive);
  });
  body.classList.toggle("is-player-mobile-shell", isMobile && isStudyPortal);
  body.classList.toggle(
    "is-staff-mobile-shell",
    isMobile && Boolean(authRole) && !isStudyPortal && authRole !== "locked",
  );
  if (isStudyPortal) {
    body.dataset.studyNavigation = playerBottomNavActive ? "bottom" : "top";
  } else {
    delete body.dataset.studyNavigation;
  }
  if (coachDockHeight > 0) {
    setMobileShellCssVar(root, "--coach-dock-height", `${coachDockHeight + 12}px`);
  } else {
    removeMobileShellCssVar(root, "--coach-dock-height");
  }
  body.dataset.screenSize = isPhone ? "phone" : isMobile ? "mobile" : "desktop";
  body.dataset.screenOrientation = isLandscape ? "landscape" : "portrait";
  [root, body].forEach((el) => {
    el.dataset.device = appDevice;
    el.dataset.orientation = isLandscape ? "landscape" : "portrait";
    el.dataset.displayMode = displayMode;
    el.dataset.standaloneDisplay = isStandaloneDisplay ? "true" : "false";
    el.dataset.fullscreenApi = fullscreenApiActive ? "true" : "false";
    el.dataset.ipados = isIPadOS ? "true" : "false";
    el.dataset.presentation = presentationActive ? "true" : "false";
    el.dataset.layoutProfile = layoutProfile;
    el.dataset.hardwareOrientation = hardwareOrientation;
  });
  body.dataset.shellSize = shellSize;
  body.dataset.shellWidth = String(width);
  body.dataset.shellHeight = String(height);
  body.dataset.shellShort = isShort ? "true" : "false";
  body.dataset.shellOrientation = orientation;
  body.dataset.shellPointer = isTouch ? "coarse" : "fine";
  body.dataset.hardwareOrientation = hardwareOrientation;
  body.dataset.keyboardOpen = isKeyboardOpen ? "true" : "false";
  body.dataset.keyboardInset = String(keyboardInset);
  body.dataset.visualViewportWidth = String(visualWidth);
  body.dataset.visualViewportHeight = String(visualHeight);
  const staffTabletPanelShell =
    shellTablet &&
    layoutProfile === "tablet-landscape" &&
    width >= 821 &&
    Boolean(authRole) &&
    !isStudyPortal &&
    authRole !== "locked";
  if (staffTabletPanelShell && typeof closeQuickToolsMenu === "function") {
    closeQuickToolsMenu();
  }
  if (width > 560 && document.getElementById("mobilePrimaryMoreOverlay")) {
    closeMobilePrimaryMore();
    if (!hasBlockingAppLayer()) focusActiveAppNavigation({ preventScroll: false });
  }
  body.dataset.scrollOwner = body.classList.contains("app-layer-locked")
    ? "layer"
    : workspaceSurface === "upload"
      ? "workspace"
      : staffTabletPanelShell
        ? "panel"
        : isMobile
          ? "document"
          : "panel";
  if (body.dataset.scrollOwner === "panel") {
    queueDesktopDocumentScrollRepair("shell sync");
  }
  const isStaffPhoneScript =
    shellPhone &&
    isMobile &&
    activeTab === "script" &&
    Boolean(authRole) &&
    !isStudyPortal &&
    authRole !== "locked";
  if (!isStaffPhoneScript) {
    body.classList.remove("mobile-script-editing");
  }
  body.dataset.mobileScriptMode = body.classList.contains("mobile-script-editing")
    ? "edit"
    : "run";
  syncMobileScriptEditMode();
  if (
    activeTab === "callsheet" &&
    shellGeometryChanged &&
    typeof scheduleRenderCallSheet === "function"
  ) {
    scheduleRenderCallSheet();
  }
  if (
    activeTab === "wristband" &&
    shellGeometryChanged &&
    typeof renderWristbandGrid === "function"
  ) {
    renderWristbandGrid();
  }
  window.dispatchEvent(new CustomEvent("bc:layoutchange", {
    detail: {
      device: appDevice,
      orientation,
      hardwareOrientation,
      profile: layoutProfile,
      shellSize,
      keyboardOpen: isKeyboardOpen,
      keyboardInset,
      layoutViewport: { width, height },
      visualViewport: { width: visualWidth, height: visualHeight },
    },
  }));
  queueMobileOverflowTrace();
  updateMobileCoachDock();
  applyMobileCoachLockUi();
  syncMobilePrimaryNav();
}

function syncMobilePrimaryNav() {
  const nav = document.getElementById("mobilePrimaryNav");
  if (!nav) return;
  const isPhone = document.body?.classList.contains("shell-phone");
  const isPresentation = document.body?.classList.contains("play-presentation-open");
  nav.hidden = !isPhone || isPresentation;
  if (nav.hidden) return;
  const activeTab = document.body?.dataset.activeTab || "";
  const isPlayer = document.body?.dataset?.authRole === "player";
  nav.setAttribute("aria-label", isPlayer ? "Player study navigation" : "Mobile coach navigation");
  nav.querySelectorAll("[data-mobile-tab]").forEach((button) => {
    const tab = button.dataset.mobileTab;
    const allowed = typeof canAccessTab !== "function" || canAccessTab(tab);
    button.hidden = !allowed;
    button.classList.toggle("active", tab === activeTab);
    button.setAttribute("aria-current", tab === activeTab ? "page" : "false");
  });
  const playerQuiz = nav.querySelector("[data-mobile-player-quiz]");
  if (playerQuiz) {
    playerQuiz.hidden = !isPlayer;
    playerQuiz.classList.toggle("active", isPlayer && activeTab === "quiz");
    playerQuiz.setAttribute("aria-current", isPlayer && activeTab === "quiz" ? "page" : "false");
  }
  const playerSignals = nav.querySelector("[data-mobile-player-signals]");
  if (playerSignals) {
    playerSignals.hidden = !isPlayer;
    playerSignals.classList.toggle("active", isPlayer && activeTab === "signals");
    playerSignals.setAttribute("aria-current", isPlayer && activeTab === "signals" ? "page" : "false");
  }
  const more = nav.querySelector("[data-mobile-more]");
  if (more) {
    const hasPrimaryTab = nav.querySelector("[data-mobile-tab].active:not([hidden])");
    const isCurrent = !isPlayer && Boolean(activeTab) && !hasPrimaryTab;
    more.hidden = isPlayer;
    more.classList.toggle("active", isCurrent);
    more.setAttribute("aria-current", isCurrent ? "page" : "false");
  }
}

function focusActiveAppNavigation({ preventScroll = true } = {}) {
  const destinations = document.querySelectorAll(
    '#mobilePrimaryNav [aria-current="page"], #ipadRail [aria-current="page"], .tab[aria-selected="true"], .tabs-utilities-menu [aria-current="page"]',
  );
  const visible = [...destinations].find((element) => !element.hidden && element.getClientRects().length > 0);
  const target = visible || document.querySelector("#utilitiesMenuBtn.active");
  target?.focus({ preventScroll });
}

function openMobilePrimaryMore() {
  closeMobilePrimaryMore();
  const tabBar = document.querySelector("#mainApp > .tabs");
  const utilityMenu = tabBar?.querySelector(".tabs-utilities-menu");
  const moreButton = document.querySelector("#mobilePrimaryNav [data-mobile-more]");
  if (!utilityMenu || !moreButton || moreButton.hidden) return;
  const primaryTabs = new Set([...document.querySelectorAll("#mobilePrimaryNav [data-mobile-tab]")]
    .map((button) => button.dataset.mobileTab));
  const overlay = document.createElement("div");
  overlay.id = "mobilePrimaryMoreOverlay";
  overlay.className = "mobile-primary-more-overlay";
  overlay.dataset.action = "closeMobilePrimaryMoreOverlay";
  overlay.innerHTML = `<section class="mobile-primary-more-sheet" role="dialog" aria-modal="true"
      aria-labelledby="mobilePrimaryMoreTitle">
    <header class="mobile-primary-more-header">
      <h2 id="mobilePrimaryMoreTitle">More tools</h2>
      <button type="button" class="mobile-primary-more-close" data-action="closeMobilePrimaryMore"
        aria-label="Close more tools">×</button>
    </header>
    <div class="mobile-primary-more-list"></div>
  </section>`;

  const list = overlay.querySelector(".mobile-primary-more-list");
  const utilities = utilityMenu.cloneNode(true);
  utilities.querySelectorAll("button").forEach((button) => {
    if (primaryTabs.has(button.dataset.arg)) {
      button.remove();
      return;
    }
    button.removeAttribute("id");
    button.removeAttribute("data-testid");
    button.removeAttribute("role");
    button.removeAttribute("aria-current");
    button.classList.remove("active");
  });
  utilities.querySelector(".tool-divider:first-child")?.remove();
  const utilityTabs = new Set([...utilities.querySelectorAll("[data-arg]")]
    .map((button) => button.dataset.arg));
  const extraTabs = [...tabBar.querySelectorAll(":scope > button[data-action='showTab']")]
    .filter(({ dataset: { arg } }) => !primaryTabs.has(arg) && !utilityTabs.has(arg) &&
      (typeof canAccessTab !== "function" || canAccessTab(arg)));
  if (extraTabs.length) {
    const heading = document.createElement("h3");
    heading.className = "tool-menu-section-label";
    heading.textContent = "Coaching";
    list.appendChild(heading);
    extraTabs.forEach((tab) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = "showTab";
      button.dataset.arg = tab.dataset.arg;
      button.textContent = tab.dataset.shortLabel || tab.textContent.trim();
      list.appendChild(button);
    });
  }
  list.append(...utilities.children);
  const currentTab = document.body.dataset.activeTab;
  list.querySelectorAll("[data-action='showTab']").forEach((button) => {
    if (button.dataset.arg === currentTab) button.setAttribute("aria-current", "page");
  });
  document.body.appendChild(overlay);
  moreButton.setAttribute("aria-expanded", "true");
  // Apply the same role and action visibility as the source navigation.
  if (typeof applyRoleUi === "function") applyRoleUi();
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "mobile-primary-more",
      scrollElement: list,
      safeArea: true,
      blocking: true,
      initialFocus: ".mobile-primary-more-close",
      returnFocus: moreButton,
      onEscape: () => closeMobilePrimaryMore(),
    });
  }
  // A tool opened from More must not leave an invisible, scroll-blocking
  // clone behind it. Tab navigation closes synchronously; modal tools close
  // after their delegated action has safely started.
  overlay.addEventListener("click", (event) => {
    const action = event.target?.closest?.("[data-action]")?.dataset?.action || "";
    if (action && action !== "closeMobilePrimaryMore" && action !== "closeMobilePrimaryMoreOverlay") {
      requestAnimationFrame(closeMobilePrimaryMore);
    }
  });
  requestAnimationFrame(() => overlay.classList.add("visible"));
}

function closeMobilePrimaryMore() {
  const overlay = document.getElementById("mobilePrimaryMoreOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("mobile-primary-more");
  document.querySelector("#mobilePrimaryNav [data-mobile-more]")?.setAttribute("aria-expanded", "false");
  overlay.remove();
}

function queueMobileShellStateSync() {
  if (_mobileShellFrame) return;
  _mobileShellFrame = requestAnimationFrame(syncMobileShellState);
}

function queueMobileShellMeasuredSync() {
  _mobileShellLastStateKey = "";
  queueMobileShellStateSync();
}

function queueMobileShellSettledSync() {
  window.clearTimeout(_mobileShellScrollTimer);
  _mobileShellScrollTimer = window.setTimeout(queueMobileShellStateSync, 240);
}

function observeMobileShellChrome() {
  if (_mobileShellResizeObserver || typeof ResizeObserver !== "function") return;
  const targets = [
    document.querySelector(".app-header"),
    document.querySelector(".tabs"),
    document.getElementById("mobileCoachDock"),
  ].filter(Boolean);
  if (!targets.length) return;
  _mobileShellResizeObserver = new ResizeObserver(queueMobileShellMeasuredSync);
  targets.forEach((target) => _mobileShellResizeObserver.observe(target));
}

// Run synchronously at parse time so is-mobile-screen is set before first paint.
// The rAF version below handles subsequent resize/orientation changes.
syncMobileShellState();

// ── iPad app rail (left icon sidebar) runtime ──────────────────────────────
// The rail buttons route through the standard showTab() nav; these helpers only
// drive the "More" popover and let a selection close it.
function _shellSyncIpadRailState() {
  const rail = document.getElementById("ipadRail");
  if (!rail) return;

  const activeTab = document.body?.dataset.activeTab || "";
  rail.querySelectorAll("[data-rail-tab]").forEach((button) => {
    const isActive = button.dataset.railTab === activeTab;
    button.setAttribute("aria-current", isActive ? "page" : "false");
  });

  const activeMoreRoute = Array.from(
    document.querySelectorAll("#ipadRailMore [data-rail-more-tab]"),
  ).find((button) => button.dataset.railMoreTab === activeTab);
  const moreButton = rail.querySelector(".ipad-rail-more-btn");
  if (moreButton) {
    const isMoreActive = Boolean(activeMoreRoute);
    moreButton.classList.toggle("is-active", isMoreActive);
    if (isMoreActive) {
      moreButton.dataset.activeDestination = activeTab;
      moreButton.setAttribute(
        "aria-label",
        `More destinations, current: ${activeMoreRoute.textContent.trim()}`,
      );
      moreButton.setAttribute("aria-current", "page");
    } else {
      delete moreButton.dataset.activeDestination;
      moreButton.setAttribute("aria-label", "More destinations");
      moreButton.setAttribute("aria-current", "false");
    }
  }

  document
    .querySelectorAll("#ipadRailMore [data-rail-more-tab]")
    .forEach((button) => {
      const isActive = button.dataset.railMoreTab === activeTab;
      button.classList.toggle("is-active", isActive);
      if (isActive) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
}

document.addEventListener("bc:tabchange", _shellSyncIpadRailState);
document.addEventListener("DOMContentLoaded", _shellSyncIpadRailState);

function toggleIpadRailMore() {
  const el = document.getElementById("ipadRailMore");
  if (!el) return;
  const open = el.classList.toggle("visible");
  document
    .querySelector(".ipad-rail-more-btn")
    ?.setAttribute("aria-expanded", open ? "true" : "false");
}
function closeIpadRailMore() {
  document.getElementById("ipadRailMore")?.classList.remove("visible");
  document
    .querySelector(".ipad-rail-more-btn")
    ?.setAttribute("aria-expanded", "false");
}
function ipadRailGo(tab) {
  if (typeof showTab === "function") showTab(tab);
  closeIpadRailMore();
}

// Explicit refresh restarts the app and asks startup to check the team head.
let refreshAppDataPending = false;

async function refreshAppData(trigger = document.activeElement) {
  if (refreshAppDataPending) return;
  refreshAppDataPending = true;
  const user = window.getCurrentAuthUser?.();
  try {
    if (typeof hasUnsavedWorkspaceEditorWork === "function" && hasUnsavedWorkspaceEditorWork()) {
      const confirmed = await showConfirm("Save your work before refreshing if you want to keep your unsaved edits.", {
        title: "Refresh data?",
        iconName: "refresh",
        confirmText: "Refresh anyway",
        cancelText: "Keep editing",
        danger: true,
        returnFocus: trigger ? _getActionFocusTrigger(trigger) : undefined,
      });
      if (!confirmed) return;
    }
    if (window.getCurrentAuthUser?.() !== user || window.workspaceScope?.navigating) return;
    showToast("Refreshing latest data…", { duration: 1400 });
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (window.getCurrentAuthUser?.() !== user || window.workspaceScope?.navigating) return;
    if (user && user.role !== "player") window.resetCloudSyncAutoPull?.();
    location.reload();
  } finally {
    refreshAppDataPending = false;
  }
}

queueMobileShellStateSync();
document.addEventListener("DOMContentLoaded", () => {
  observeMobileShellChrome();
  queueMobileShellMeasuredSync();
  // Bulletproof nav-bar guard: #mainApp is overflow:hidden on desktop and must
  // never scroll (panels own their own scroll). But programmatic scrollTop
  // (scrollIntoView, focus, etc.) can still push it, hiding the tab bar +
  // game-week bar. Reset it SYNCHRONOUSLY the instant it moves — no rAF delay,
  // so there is no visible flash. Runs only when the panel is the scroll owner.
  const mainApp = document.getElementById("mainApp");
  if (mainApp) {
    mainApp.addEventListener(
      "scroll",
      () => {
        if (
          isDesktopShellPanelScrollOwner() &&
          (mainApp.scrollTop !== 0 || mainApp.scrollLeft !== 0)
        ) {
          mainApp.scrollTop = 0;
          mainApp.scrollLeft = 0;
        }
      },
      { passive: true },
    );
  }
});
window.addEventListener("load", queueMobileShellMeasuredSync);
window.addEventListener("resize", queueMobileShellStateSync, { passive: true });
window.addEventListener("scroll", () => queueDesktopDocumentScrollRepair("window scroll"), {
  passive: true,
  capture: true,
});
window.visualViewport?.addEventListener("resize", queueMobileShellStateSync, {
  passive: true,
});
window.visualViewport?.addEventListener("scroll", queueMobileShellSettledSync, {
  passive: true,
});
window.addEventListener("orientationchange", queueMobileShellStateSync, {
  passive: true,
});
APP_DISPLAY_MODE_MEDIA_QUERIES.forEach((query) => {
  const matcher = window.matchMedia?.(query);
  matcher?.addEventListener?.("change", queueMobileShellMeasuredSync);
});
document.addEventListener("fullscreenchange", queueMobileShellMeasuredSync);
document.addEventListener("fullscreenerror", queueMobileShellMeasuredSync);

// ── Dark mode (admin TEST gate) ──
// Dark mode is hidden from everyone until it is reworked. It only applies when
// an admin has switched the team-wide DARK_MODE_TEST flag on.
function isDarkModeTestEnabled() {
  if (typeof isAdminUser !== "function" || !isAdminUser()) return false;
  return storageManager.get(STORAGE_KEYS.DARK_MODE_TEST, false) === true;
}

function updateDarkModeIcons(isDark) {
  const markup = communicationIcon(isDark ? "sun" : "moon");
  document.querySelectorAll("#darkModeIcon, #headerOverflowThemeIcon").forEach((icon) => {
    icon.innerHTML = markup;
  });
}

function _applyDarkModeGate() {
  const enabled = isDarkModeTestEnabled();
  const btn = document.getElementById("headerThemeToggleBtn");
  if (btn) btn.hidden = !enabled;
  const overflowBtn = document.getElementById("headerOverflowTheme");
  if (overflowBtn) overflowBtn.hidden = !enabled;
  if (!enabled) {
    document.documentElement.removeAttribute("data-theme");
    return;
  }
  const savedPreference = storageManager.get(STORAGE_KEYS.THEME);
  const isPhone = window.matchMedia?.("(max-width: 820px)")?.matches;
  // Mobile stays light by default until the dark palette is fully hardened.
  // A coach/player can still deliberately choose and retain Dark mode.
  const saved = savedPreference || (isPhone
    ? "light"
    : (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  document.documentElement.setAttribute("data-theme", saved === "dark" ? "dark" : "");
  updateDarkModeIcons(saved === "dark");
}

function toggleDarkMode() {
  if (!isDarkModeTestEnabled()) return;
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  document.documentElement.setAttribute("data-theme", isDark ? "" : "dark");
  storageManager.set(STORAGE_KEYS.THEME, isDark ? "light" : "dark");
  updateDarkModeIcons(!isDark);
}

function toggleDarkModeTest() {
  if (typeof isAdminUser !== "function" || !isAdminUser()) return;
  const next = !isDarkModeTestEnabled();
  storageManager.set(STORAGE_KEYS.DARK_MODE_TEST, next);
  renderDarkModeTestToggle();
  _applyDarkModeGate();
  if (typeof showToast === "function") {
    showToast(next ? "Dark mode TEST is on for the team" : "Dark mode TEST is off for the team", { type: "info" });
  }
}

function renderDarkModeTestToggle() {
  const btn = document.getElementById("darkModeTestToggle");
  if (!btn) return;
  const on = isDarkModeTestEnabled();
  btn.setAttribute("aria-pressed", String(on));
  btn.textContent = on ? "Dark mode TEST: On" : "Dark mode TEST: Off";
}

document.addEventListener("DOMContentLoaded", () => {
  renderDarkModeTestToggle();
  _applyDarkModeGate();
});
// Admin status resolves after the session check, so re-run the gate then.
Promise.resolve(window.whenAuthReady?.()).then(() => {
  renderDarkModeTestToggle();
  _applyDarkModeGate();
});

// Runtime OS theme change (only when the gate is on and the user hasn't set a manual preference)
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", (e) => {
    if (!isDarkModeTestEnabled()) return;
    if (!storageManager.get(STORAGE_KEYS.THEME) && !window.matchMedia("(max-width: 820px)").matches) {
      document.documentElement.setAttribute(
        "data-theme",
        e.matches ? "dark" : "",
      );
      updateDarkModeIcons(e.matches);
    }
  });

// (command palette lives in app-command.js)

// ── Global keyboard shortcuts: Undo/Redo (Ctrl/Cmd+Z, Ctrl/Cmd+Y / Shift+Z) ──
document.addEventListener("keydown", (e) => {
  if (document.body.classList.contains("play-presentation-open")) return;
  const inInput =
    e.target.tagName === "INPUT" ||
    e.target.tagName === "TEXTAREA" ||
    e.target.isContentEditable;

  const mod = e.ctrlKey || e.metaKey;

  if (mod && e.key.toLowerCase() === "k") {
    if (e.defaultPrevented || !isActionAllowedForRole("openCommandPalette")) return;
    e.preventDefault();
    if (
      e.shiftKey &&
      currentActiveTab === "wristband" &&
      canAccessTab("wristband") &&
      isActionAllowedForRole("openWbQuickSearch") &&
      typeof openWbQuickSearch === "function"
    ) {
      openWbQuickSearch();
    } else {
      openCommandPalette();
    }
    return;
  }

  if (typeof isCommandPaletteOpen === "function" && isCommandPaletteOpen()) {
    return;
  }

  // Offense Builder shortcuts (when on OB tab)
  if (
    currentActiveTab === "offensebuilder" &&
    !mod &&
    !e.altKey &&
    !e.shiftKey
  ) {
    if (e.key === "/" && !inInput) {
      e.preventDefault();
      const searchInput = document.getElementById("obSearchInput");
      if (searchInput) searchInput.focus();
      return;
    }
    if (e.key === "Escape") {
      if (inInput) {
        const searchInput = document.getElementById("obSearchInput");
        if (searchInput && document.activeElement === searchInput) {
          if (searchInput.value) {
            searchInput.value = "";
            obSearchTerm = "";
            obRenderPlayList();
          } else {
            searchInput.blur();
          }
        }
      } else if (obActivePlayName) {
        obActivePlayName = null;
        obRenderPlayList();
        obRenderSidebar();
      }
      return;
    }
    if (e.key === "r" && !inInput) {
      e.preventDefault();
      const checkbox = document.getElementById("obShowRated");
      if (checkbox) {
        checkbox.checked = !checkbox.checked;
        obShowRatedOnly = checkbox.checked;
        obRenderPlayList();
      }
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !inInput) {
      e.preventDefault();
      const cards = document.querySelectorAll("#obPlayList .ob-card");
      if (!cards.length) return;
      const names = Array.from(cards).map((card) => card.dataset.play);
      const index = obActivePlayName ? names.indexOf(obActivePlayName) : -1;
      let nextIndex;
      if (e.key === "ArrowDown") {
        nextIndex = index < names.length - 1 ? index + 1 : 0;
      } else {
        nextIndex = index > 0 ? index - 1 : names.length - 1;
      }
      obActivePlayName = names[nextIndex];
      obRenderPlayList();
      obRenderSidebar();
      const activeCard = document.querySelector("#obPlayList .ob-card.ob-card-active");
      if (activeCard) scrollElementWithinPanel(activeCard, { block: "nearest" });
      return;
    }
  }

  // Close any open script readiness panels on Escape
  if (e.key === "Escape" && !mod && !e.altKey) {
    const openPanel = document.querySelector(".script-item--readiness-open");
    if (openPanel) {
      document.querySelectorAll(".script-item--readiness-open").forEach((el) =>
        el.classList.remove("script-item--readiness-open")
      );
      e.preventDefault();
      return;
    }
    // Close the playbook readiness panel on Escape
    const pbPanel = document.getElementById("playbookReadinessPanel");
    if (pbPanel && !pbPanel.hidden) {
      if (typeof closePlaybookReadinessPanel === "function") closePlaybookReadinessPanel();
      e.preventDefault();
      return;
    }
  }

  if (inInput) return;

  if (
    !mod && !e.altKey && !e.defaultPrevented && !hasBlockingAppLayer() &&
    e.key === "?" &&
    currentActiveTab === "script" &&
    typeof showScriptShortcutsModal === "function"
  ) {
    e.preventDefault();
    showScriptShortcutsModal();
    return;
  }

  if (!mod && !e.altKey && !e.shiftKey && e.key >= "1" && e.key <= "8") {
    const tabNames = [
      "playbook",
      "script",
      "wristband",
      "tendencies",
      "callsheet",
      "installation",
      "offensebuilder",
      "dashboard",
    ];
    const tab = tabNames[parseInt(e.key, 10) - 1];
    if (tab) {
      e.preventDefault();
      showTab(tab);
    }
    return;
  }

  if (!mod) return;

  const historyKey = currentActiveTab === "script" ? e.key.toLowerCase() : e.key;
  if (historyKey === "z" && !e.shiftKey) {
    if (currentActiveTab === "script" && typeof undoScript === "function") {
      e.preventDefault();
      undoScript();
    } else if (
      currentActiveTab === "wristband" &&
      typeof undoWristband === "function"
    ) {
      e.preventDefault();
      undoWristband();
    } else if (
      currentActiveTab === "tendencies" &&
      typeof undoTendencies === "function"
    ) {
      e.preventDefault();
      undoTendencies();
    }
    return;
  }

  if (historyKey === "y" || (historyKey === "z" && e.shiftKey)) {
    if (currentActiveTab === "script" && typeof redoScript === "function") {
      e.preventDefault();
      redoScript();
    } else if (
      currentActiveTab === "wristband" &&
      typeof redoWristband === "function"
    ) {
      e.preventDefault();
      redoWristband();
    } else if (
      currentActiveTab === "tendencies" &&
      typeof redoTendencies === "function"
    ) {
      e.preventDefault();
      redoTendencies();
    }
  }
});

const localArtifactSaveStates = {
  script: "idle",
  wristband: "idle",
  callsheet: "idle",
  generic: "idle",
};

function getLocalArtifactSaveSource(source = "generic") {
  return ["script", "wristband", "callsheet"].includes(source) ? source : "generic";
}

function getAggregateLocalSaveState() {
  const states = Object.values(localArtifactSaveStates);
  if (states.includes("unsaved")) return "unsaved";
  if (states.includes("saving")) return "saving";
  if (states.includes("saved")) return "saved";
  if (states.includes("draft")) return "draft";
  return "idle";
}

function updateSaveStatus(state, source = "generic") {
  const normalizedState = ["saved", "draft", "saving", "unsaved"].includes(state)
    ? state
    : "idle";
  localArtifactSaveStates[getLocalArtifactSaveSource(source)] = normalizedState;
  const aggregateState = getAggregateLocalSaveState();
  const el = document.getElementById("saveStatus");
  if (el) {
    el.className = "save-status " + aggregateState;
    el.textContent =
      aggregateState === "saved"
        ? "✓ Saved"
        : aggregateState === "draft"
          ? "✓ Draft saved"
        : aggregateState === "saving"
          ? "⏳ Saving…"
          : "● Unsaved";
  }
  if (typeof window.setWorkspaceSyncStatus !== "function") return;
  if (aggregateState === "saved") {
    window.setWorkspaceSyncStatus("local", "saved", { label: "Saved locally" });
  } else if (aggregateState === "draft") {
    window.setWorkspaceSyncStatus("local", "saved", { label: "Recovery draft saved locally" });
  } else if (aggregateState === "saving") {
    window.setWorkspaceSyncStatus("local", "saving", { label: "Saving workspace..." });
  } else if (aggregateState === "unsaved") {
    window.setWorkspaceSyncStatus("local", "dirty", { label: "Unsaved local changes" });
  } else {
    window.setWorkspaceSyncStatus("local", "idle");
  }
}

window.addEventListener("bc-auth-context-changed", () => {
  Object.keys(localArtifactSaveStates).forEach((key) => {
    localArtifactSaveStates[key] = "idle";
  });
});

// Connectivity status is owned by workspace-sync.js. Keeping that state in
// one place avoids the old full-width offline banner disagreeing with the
// shared save/retry dock.

// ── Mobile Coach Mode dock ──
const MOBILE_COACH_LOCK_ALLOWED_ACTIONS = new Set([
  "showTab",
  "dashGoToTab",
  "toggleMobileCoachLock",
  "coachFocusScriptCall",
  "coachNextScriptCall",
  "coachPrevScriptCall",
  "toggleMobileScriptEditMode",
  "mobileCoachJumpPeriod",
  "mobileCoachScoreScriptCall",
  "mobileCoachLogScriptCall",
  "mobileCoachPresentScriptCall",
  "openScriptPresentation",
  "openPlaybookPresentation",
  "openSelectedPlaybookPresentation",
  "openPlayerCurrentScriptPresentation",
  "loadPublishedPlayerScript",
  "presentPublishedPlayerScript",
  "setPlayPresentationMode",
  "setPlayPresentationPosition",
  "togglePlayPresentationPositionLock",
  "togglePlayPresentationMore",
  "movePlayPresentation",
  "quickPlayReadinessScriptScore",
  "quickPlayReadinessPlaybookScore",
  "quickPlayReadinessPresentationScore",
  "openPlayReadinessRepModal",
  "openPlayReadinessActionModal",
  "openPlayReadinessPlaybookRepModal",
  "openPlayReadinessPlaybookActionModal",
  "openPlayReadinessPresentationActionModal",
  "showPlayReadinessHistory",
  "showPlayReadinessPlaybookHistory",
  "showPlayReadinessPresentationHistory",
  "updatePlayReadinessReportScore",
  "deletePlayReadinessReport",
  "openCommandPalette",
  "closeCommandPalette",
  "toggleDarkMode",
  "logoutAuth",
]);
const MOBILE_COACH_LOCK_SAFE_INPUT_RE =
  /search|filter|sort|highlight|commandpalette/i;
let _mobileCoachLockToastAt = 0;

function isMobileCoachLockEnabled() {
  if (typeof storageManager === "undefined" || typeof STORAGE_KEYS === "undefined") {
    return false;
  }
  return storageManager.get(STORAGE_KEYS.MOBILE_COACH_LOCK, false) === true;
}

function isMobileCoachLockRole() {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const role = currentUser?.role || document.body?.dataset.authRole || "";
  return role === "admin" || role === "coach";
}

function isMobileCoachLockActive() {
  const body = document.body;
  return Boolean(
    body &&
    body.classList.contains("is-mobile-screen") &&
    body.classList.contains("mobile-coach-locked") &&
    isMobileCoachLockRole(),
  );
}

function _isMobileCoachLockSafeInput(el) {
  if (!el || !el.matches?.("input, select, textarea")) return false;
  if (el.closest(".command-palette-overlay")) return true;
  if (el.type === "hidden") return true;
  if (el.type === "search") return true;
  const haystack = [
    el.id,
    el.name,
    el.className,
    el.placeholder,
    el.dataset?.oninput,
    el.dataset?.onchange,
    el.dataset?.action,
  ]
    .filter(Boolean)
    .join(" ");
  return MOBILE_COACH_LOCK_SAFE_INPUT_RE.test(haystack);
}

function _isMobileCoachLockAllowedControl(el) {
  if (!el) return false;
  if (
    el.closest(
      "#mobileCoachDock, #mobileScriptCoachNow, #authLoginOverlay, .command-palette-overlay, [data-mobile-lock-allow='true']",
    )
  ) {
    return true;
  }
  // Review lock protects play/script edits, not team communication. Coaches
  // still need to acknowledge questions, react, and reply while reviewing a
  // practice on a phone. Keep every shared discussion surface interactive.
  if (
    el.closest(
      ".disc-section, .pp-disc-drawer, #discReplySheet, #discReactionPicker, #gpDiscModalBody",
    )
  ) {
    return true;
  }
  if (el.classList?.contains("tab") || el.closest?.(".tab")) return true;
  if (_isMobileCoachLockSafeInput(el)) return true;

  const actionEl = el.closest?.("[data-action]");
  const action = actionEl?.dataset?.action || "";
  if (!action) return false;
  return (
    MOBILE_COACH_LOCK_ALLOWED_ACTIONS.has(action) ||
    action.endsWith("Overlay") ||
    action.startsWith("close")
  );
}

function _showMobileCoachLockToast() {
  const now = Date.now();
  if (now - _mobileCoachLockToastAt < 1200) return;
  _mobileCoachLockToastAt = now;
  showToast("Mobile coach lock is on. Unlock to edit.", {
    type: "warning",
    duration: 2500,
  });
}

function _shouldBlockMobileCoachLockedEvent(e) {
  if (!isMobileCoachLockActive()) return false;
  const target = e.target instanceof Element ? e.target : null;
  if (!target || _isMobileCoachLockAllowedControl(target)) return false;

  if (e.type === "beforeinput" || e.type === "input" || e.type === "change") {
    return Boolean(
      target.matches("input, select, textarea") &&
      target.closest("#mainApp, .custom-modal-overlay, .modal-overlay"),
    );
  }

  if (e.type === "submit" || e.type === "dragstart" || e.type === "drop") {
    return Boolean(target.closest("#mainApp, .custom-modal-overlay, .modal-overlay"));
  }

  if (e.type === "click") {
    const control = target.closest(
      "button, a, input, select, textarea, label, [role='button'], [data-action], [draggable='true']",
    );
    if (!control || _isMobileCoachLockAllowedControl(control)) return false;
    return Boolean(control.closest("#mainApp, .custom-modal-overlay, .modal-overlay"));
  }

  return false;
}

function handleMobileCoachLockedInteraction(e) {
  if (!_shouldBlockMobileCoachLockedEvent(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  _showMobileCoachLockToast();
}

function _setMobileCoachLockDisabled(control, locked) {
  if (!control || !("disabled" in control)) return;

  if (locked && !_isMobileCoachLockAllowedControl(control)) {
    if (control.dataset.mobileLockDisabled !== "true") {
      control.dataset.mobileLockWasDisabled = control.disabled ? "true" : "false";
    }
    control.disabled = true;
    control.dataset.mobileLockDisabled = "true";
    control.setAttribute("aria-disabled", "true");
    return;
  }

  if (control.dataset.mobileLockDisabled === "true") {
    if (
      control.dataset.mobileLockWasDisabled !== "true" &&
      control.dataset.authDisabled !== "true"
    ) {
      control.disabled = false;
    }
    delete control.dataset.mobileLockDisabled;
    delete control.dataset.mobileLockWasDisabled;
    control.removeAttribute("aria-disabled");
  }
}

function applyMobileCoachLockUi() {
  const body = document.body;
  if (!body) return;

  const locked = isMobileCoachLockEnabled();
  const canUseCoachLock = isMobileCoachLockRole();
  const activeOnMobile =
    canUseCoachLock && locked && body.classList.contains("is-mobile-screen");
  body.classList.toggle("mobile-coach-locked", activeOnMobile);
  body.dataset.mobileCoachLocked = activeOnMobile ? "true" : "false";

  const toggle = document.getElementById("mobileCoachLockToggle");
  const icon = document.querySelector("#coachDockLockIcon use");
  const label = document.getElementById("coachDockLockLabel");
  if (toggle) {
    toggle.hidden = !canUseCoachLock;
    toggle.setAttribute("aria-pressed", activeOnMobile ? "true" : "false");
    toggle.title = activeOnMobile ? "Unlock mobile coach mode" : "Lock mobile coach mode";
    toggle.setAttribute(
      "aria-label",
      activeOnMobile ? "Unlock mobile coach mode" : "Lock mobile coach mode",
    );
  }
  // Replacing the SVG retriggers the body child-list observer every frame.
  const href = activeOnMobile
    ? "./icons/communication-v2.svg#lock"
    : "./icons/communication-v2.svg#lock-open";
  if (icon && icon.getAttribute("href") !== href) icon.setAttribute("href", href);
  const lockText = activeOnMobile ? "Locked" : "Lock";
  if (label && label.textContent !== lockText) label.textContent = lockText;

  const lockPill = document.getElementById("mobileScriptCoachLock");
  const lockPillLabel = document.getElementById("mobileScriptCoachLockLabel");
  if (lockPill) {
    lockPill.classList.toggle("is-on", activeOnMobile);
    lockPill.setAttribute("aria-pressed", activeOnMobile ? "true" : "false");
    lockPill.title = activeOnMobile
      ? "Unlock review mode"
      : "Lock practice for review";
    lockPill.setAttribute(
      "aria-label",
      activeOnMobile ? "Unlock review mode" : "Lock practice for review",
    );
  }
  if (lockPillLabel && lockPillLabel.textContent !== lockText) {
    lockPillLabel.textContent = lockText;
  }

  const banner = document.getElementById("mobileCoachLockBanner");
  if (banner) banner.hidden = !activeOnMobile;

  // While unlocked only controls previously disabled by this lock need work.
  // Include inactive panels so a tab switch cannot strand a disabled control.
  const controls = activeOnMobile
    ? "#mainApp .panel.active :is(input, select, textarea, button), :is(.custom-modal-overlay, .modal-overlay) :is(input, select, textarea, button)"
    : '[data-mobile-lock-disabled="true"]';
  document.querySelectorAll(controls).forEach((control) => {
    _setMobileCoachLockDisabled(control, activeOnMobile);
  });
}

function setMobileCoachLock(locked, options = {}) {
  if (typeof storageManager !== "undefined" && typeof STORAGE_KEYS !== "undefined") {
    storageManager.set(STORAGE_KEYS.MOBILE_COACH_LOCK, Boolean(locked));
  }
  if (locked && typeof closeCommandPalette === "function") {
    closeCommandPalette({ restoreFocus: false });
  }
  applyMobileCoachLockUi();
  if (!options.silent) {
    showToast(locked ? "Mobile coach lock on." : "Mobile coach lock off.", {
      type: locked ? "warning" : "success",
      duration: 2200,
    });
  }
}

function toggleMobileCoachLock() {
  setMobileCoachLock(!isMobileCoachLockEnabled());
}

["beforeinput", "input", "change", "click", "submit", "dragstart", "drop"].forEach(
  (eventName) => {
    document.addEventListener(eventName, handleMobileCoachLockedInteraction, true);
  },
);
document.addEventListener("DOMContentLoaded", applyMobileCoachLockUi);

function _setMobileCoachCount(id, count) {
  const el = document.getElementById(id);
  if (!el) return;
  const safeCount = Math.max(0, Number(count) || 0);
  el.textContent = safeCount > 0 ? (safeCount > 99 ? "99+" : String(safeCount)) : "";
}

function _getMobileCoachCounts() {
  const scriptCount = Array.isArray(script)
    ? script.filter((play) => play && !play.isSeparator).length
    : 0;
  const wristbandCount =
    typeof wristbandCards !== "undefined" && Array.isArray(wristbandCards)
      ? wristbandCards.reduce(
        (sum, card) => sum + (Array.isArray(card.data) ? card.data.filter(Boolean).length : 0),
        0,
      )
      : 0;
  const callSheetCount =
    typeof callSheet !== "undefined" && callSheet
      ? Object.values(callSheet).reduce(
        (sum, category) =>
          sum +
          (Array.isArray(category?.left) ? category.left.length : 0) +
          (Array.isArray(category?.right) ? category.right.length : 0),
        0,
      )
      : 0;
  let gamePlanCount = 0;
  try {
    if (typeof getGamePlanBoardSignatures === "function") {
      gamePlanCount = getGamePlanBoardSignatures().size;
    }
  } catch (_err) {
    gamePlanCount = 0;
  }

  return { scriptCount, wristbandCount, callSheetCount, gamePlanCount };
}

function updateMobileCoachDock() {
  const dock = document.getElementById("mobileCoachDock");
  if (!dock) return;
  const activeTab =
    typeof currentActiveTab !== "undefined"
      ? currentActiveTab
      : document.body?.dataset.activeTab || "playbook";

  dock.querySelectorAll("[data-coach-tab]").forEach((button) => {
    if (typeof canAccessTab === "function" && !canAccessTab(button.dataset.coachTab)) {
      button.hidden = true;
      button.classList.remove("active");
      button.removeAttribute("aria-current");
      return;
    }
    button.hidden = false;
    const isActive = button.dataset.coachTab === activeTab;
    button.classList.toggle("active", isActive);
    if (isActive) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });

  const counts = _getMobileCoachCounts();
  _setMobileCoachCount("coachDockScriptCount", counts.scriptCount);
  _setMobileCoachCount("coachDockSheetCount", counts.callSheetCount);
  _setMobileCoachCount("coachDockWristCount", counts.wristbandCount);
  _setMobileCoachCount("coachDockPlanCount", counts.gamePlanCount);
}

document.addEventListener("DOMContentLoaded", updateMobileCoachDock);

let _mobileCoachScriptIndex = null;

function _getMobileScriptPlayableIndices() {
  if (!Array.isArray(script)) return [];
  return script
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item && !item.isSeparator)
    .map(({ index }) => index);
}

function _normalizeMobileCoachScriptIndex(preferredIndex = _mobileCoachScriptIndex) {
  const playable = _getMobileScriptPlayableIndices();
  if (!playable.length) return null;
  if (Number.isInteger(preferredIndex) && playable.includes(preferredIndex)) {
    return preferredIndex;
  }
  if (Number.isInteger(preferredIndex)) {
    const next = playable.find((index) => index > preferredIndex);
    if (next !== undefined) return next;
  }
  return playable[0];
}

function _getMobileScriptOrdinal(scriptIndex) {
  const playable = _getMobileScriptPlayableIndices();
  const ordinal = playable.indexOf(scriptIndex);
  return {
    current: ordinal >= 0 ? ordinal + 1 : 0,
    total: playable.length,
    nextIndex: playable[ordinal + 1],
  };
}

function _getMobileScriptPeriodLabel(scriptIndex) {
  if (typeof findOwningPeriodIndex === "function") {
    const periodIndex = findOwningPeriodIndex(scriptIndex);
    if (periodIndex >= 0 && script[periodIndex]) {
      return script[periodIndex].label || `Period ${periodIndex + 1}`;
    }
  }

  for (let index = scriptIndex - 1; index >= 0; index--) {
    if (script[index]?.isSeparator) return script[index].label || `Period ${index + 1}`;
  }
  return "Script";
}

function _getMobileScriptCallTitle(play) {
  if (!play) return "No call selected";
  if (typeof getScriptPlaySummaryText === "function") {
    return getScriptPlaySummaryText(play);
  }
  return [play.formation, play.play].filter(Boolean).join(" ") || "Unnamed play";
}

function _getMobileScriptCallDetail(play) {
  if (!play) return "";
  return [
    play.type,
    play.personnel ? `${play.personnel} pers` : "",
    play.hash ? `Hash ${play.hash}` : play.preferredHash ? `Pref ${play.preferredHash}` : "",
    play.reps ? `${play.reps} rep${Number(play.reps) === 1 ? "" : "s"}` : "",
    play.practiceFront,
    play.practiceCoverage,
  ]
    .filter(Boolean)
    .join(" • ");
}

function _getMobileScriptAssignments(play) {
  if (!play) return "";
  try {
    const opts =
      typeof getScriptDisplayOptions === "function" ? getScriptDisplayOptions() : {};
    if (typeof getScriptVisiblePlayerSummary === "function") {
      return getScriptVisiblePlayerSummary(play, opts);
    }
  } catch (_err) {
    return "";
  }
  return "";
}

function _getMobileScriptLastScore(play) {
  if (
    !play ||
    typeof getPlayReadinessSummary !== "function" ||
    typeof isPlayReadinessCoachRole !== "function" ||
    !isPlayReadinessCoachRole()
  ) {
    return 0;
  }
  const summary = getPlayReadinessSummary(play);
  return parseInt(summary?.lastLogScore, 10) || 0;
}

function _renderMobileScriptPeriodOptions(selectedIndex) {
  const select = document.getElementById("mobileScriptCoachPeriodJump");
  if (!select) return;

  const periods = Array.isArray(script)
    ? script
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item?.isSeparator)
    : [];
  if (!periods.length) {
    select.innerHTML = '<option value="">No periods</option>';
    select.value = "";
    select.disabled = true;
    return;
  }

  const selectedPeriodIndex =
    typeof findOwningPeriodIndex === "function"
      ? findOwningPeriodIndex(selectedIndex)
      : -1;
  select.innerHTML = periods
    .map(({ item, index }, ordinal) => {
      const label = item.label || `Period ${ordinal + 1}`;
      return `<option value="${index}">${escapeHtml(label)}</option>`;
    })
    .join("");
  select.value =
    selectedPeriodIndex >= 0 ? String(selectedPeriodIndex) : String(periods[0].index);
  select.disabled = false;
}

function _updateMobileScriptScoreButtons(activeScore) {
  document
    .querySelectorAll("#mobileScriptCoachNow .mobile-script-coach-now__score button")
    .forEach((button) => {
      const isActive = parseInt(button.dataset.arg, 10) === activeScore;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
}

function syncMobileScriptEditMode() {
  const body = document.body;
  const button = document.getElementById("mobileScriptEditToggle");
  if (!body || !button) return;
  const isEditing = body.classList.contains("mobile-script-editing");
  // A phone edit session can temporarily reveal Build without changing
  // the saved Field/Run preference. Leaving the tab also ends the session.
  if (!isEditing) _mobileEditingCall = null;
  if (!isEditing && button.dataset.restoreScriptView) {
    delete button.dataset.restoreScriptView;
    applyScriptControlsMode();
  }
  button.textContent = isEditing ? "Run Mode" : "Edit Sheet";
  button.setAttribute("aria-pressed", isEditing ? "true" : "false");
  button.title = isEditing
    ? "Return to the mobile run view"
    : "Show the full script editor on this phone";
  body.dataset.mobileScriptMode = isEditing ? "edit" : "run";
}

function setMobileScriptEditMode(enabled, opts = {}) {
  const body = document.body;
  if (!body) return;
  const shouldEdit = Boolean(enabled);
  body.classList.toggle("mobile-script-editing", shouldEdit);
  syncMobileScriptEditMode();

  if (!shouldEdit) {
    if (typeof closeScriptToolsDrawer === "function") closeScriptToolsDrawer();
    if (typeof closeScriptDisplayPanel === "function") closeScriptDisplayPanel();
    if (opts.focusCurrent !== false) {
      requestAnimationFrame(_focusMobileCoachScriptRow);
    }
  }
}

function toggleMobileScriptEditMode() {
  const body = document.body;
  if (!body) return;
  const nextEditing = !body.classList.contains("mobile-script-editing");
  if (nextEditing && body.classList.contains("is-staff-mobile-shell") &&
      ["field", "run"].includes(document.getElementById("script")?.dataset.controlsMode)) {
    document.getElementById("mobileScriptEditToggle").dataset.restoreScriptView = "true";
    applyScriptControlsMode("basic");
  }
  setMobileScriptEditMode(nextEditing, { focusCurrent: !nextEditing });
  if (nextEditing) requestAnimationFrame(() => {
    if (body.classList.contains("mobile-script-editing") && body.dataset.activeTab === "script") {
      _focusMobileCoachScriptRow();
    }
  });
}

function _setMobileScriptCoachControlsDisabled(disabled) {
  document
    .querySelectorAll(
      "#mobileScriptCoachNow button:not(#mobileScriptEditToggle), #mobileScriptCoachNow select",
    )
    .forEach((control) => {
      control.disabled = disabled;
    });
}

function _findMobileCoachCurrentSavedScript() {
  if (typeof getSavedScripts !== "function") return null;
  const name = (document.getElementById("scriptName")?.value || "").trim();
  if (!name) return null;
  const date = document.getElementById("scriptDate")?.value || "";
  const saved = getSavedScripts({ repair: false });
  const byName = saved.filter(
    (record) =>
      String(record?.name || "").trim().toLowerCase() === name.toLowerCase(),
  );
  if (!byName.length) return null;
  return byName.find((record) => (record.date || "") === date) || null;
}

function _isMobileCoachScriptPlayerVisible(record) {
  if (!record) return false;
  return typeof isSavedScriptPlayerVisible === "function"
    ? isSavedScriptPlayerVisible(record)
    : Boolean(record.playerVisible);
}

let mobileCoachPublishInFlight = false;

function _updateMobileCoachPublishStatus() {
  const button = document.getElementById("mobileScriptCoachPublish");
  const label = document.getElementById("mobileScriptCoachPublishLabel");
  if (!button || !label) return;
  const record = _findMobileCoachCurrentSavedScript();
  const visible = _isMobileCoachScriptPlayerVisible(record);
  const pending = isPlayerScriptPublishPending(record);
  const published = visible && !pending;
  button.disabled = mobileCoachPublishInFlight;
  button.setAttribute("aria-busy", String(mobileCoachPublishInFlight));
  button.classList.toggle("is-on", published);
  button.setAttribute("aria-pressed", published ? "true" : "false");
  if (mobileCoachPublishInFlight) {
    label.textContent = "Saving…";
    button.title = "Waiting for Team Sync confirmation";
    button.setAttribute("aria-label", button.title);
  } else if (pending) {
    label.textContent = visible ? "Retry publish" : "Retry removal";
    button.title = "Saved on this device. Tap to retry Team Sync.";
    button.setAttribute("aria-label", `${label.textContent}. ${button.title}`);
  } else if (published) {
    label.textContent = "Published";
    button.title = "Players can load this practice. Tap to unpublish.";
    button.setAttribute("aria-label", "Unpublish this practice from players");
  } else if (record) {
    label.textContent = "Publish";
    button.title = "Publish this practice to player logins";
    button.setAttribute("aria-label", "Publish this practice to player logins");
  } else {
    label.textContent = "Publish";
    button.title = "Save this practice to publish it to players";
    button.setAttribute(
      "aria-label",
      "Save this practice to publish it to players",
    );
  }
}

async function mobileCoachTogglePublish() {
  if (mobileCoachPublishInFlight || typeof getSavedScripts !== "function") return;
  mobileCoachPublishInFlight = true;
  _updateMobileCoachPublishStatus();
  try {
    let record = _findMobileCoachCurrentSavedScript();
    if (!record) {
      const ok = await showConfirm("Save this practice before publishing it to players?", {
        title: "Publish Practice", icon: "📣", confirmText: "Save & Publish",
      });
      if (!ok || !await saveScript()) return;
      record = _findMobileCoachCurrentSavedScript();
      if (!record) return;
    }
    const visible = _isMobileCoachScriptPlayerVisible(record);
    return await togglePlayerScriptAccess(record.id, {
      target: { checked: isPlayerScriptPublishPending(record) ? visible : !visible },
    });
  } finally {
    mobileCoachPublishInFlight = false;
    _updateMobileCoachPublishStatus();
  }
}

document.addEventListener("bc-team-workspace-published", _updateMobileCoachPublishStatus);

function updateMobileCoachScriptNow() {
  const panel = document.getElementById("mobileScriptCoachNow");
  if (!panel) return;

  // Reorders keep row objects intact, even when two calls have the same name.
  // Explicit Next/Prev commands change the index and take precedence.
  const editing = document.body.classList.contains("mobile-script-editing");
  if (editing && _mobileEditingCall && _mobileEditingCall.index === _mobileCoachScriptIndex) {
    const moved = script.indexOf(_mobileEditingCall.row);
    if (moved >= 0) _mobileCoachScriptIndex = moved;
  }
  const currentIndex = _normalizeMobileCoachScriptIndex();
  _mobileCoachScriptIndex = currentIndex;
  _mobileEditingCall = editing && currentIndex !== null
    ? { index: currentIndex, row: script[currentIndex] } : null;

  const periodEl = document.getElementById("mobileScriptCoachPeriod");
  const progressEl = document.getElementById("mobileScriptCoachProgress");
  const callEl = document.getElementById("mobileScriptCoachCall");
  const nextEl = document.getElementById("mobileScriptCoachNext");
  const detailEl = document.getElementById("mobileScriptCoachDetail");
  const assignmentsEl = document.getElementById("mobileScriptCoachAssignments");

  document
    .querySelectorAll("#scriptPlays .script-item.coach-current")
    .forEach((item) => item.classList.remove("coach-current"));

  if (currentIndex === null) {
    if (periodEl) periodEl.textContent = "No period";
    if (progressEl) progressEl.textContent = "0 / 0";
    if (callEl) callEl.textContent = "Add plays to start coach mode.";
    if (nextEl) nextEl.textContent = "";
    if (detailEl) detailEl.textContent = "";
    if (assignmentsEl) assignmentsEl.textContent = "";
    _renderMobileScriptPeriodOptions(-1);
    _updateMobileScriptScoreButtons(0);
    _setMobileScriptCoachControlsDisabled(true);
    _updateMobileCoachPublishStatus();
    return;
  }

  const play = script[currentIndex];
  const ordinal = _getMobileScriptOrdinal(currentIndex);
  if (periodEl) periodEl.textContent = _getMobileScriptPeriodLabel(currentIndex);
  if (progressEl) progressEl.textContent = `${ordinal.current} / ${ordinal.total}`;
  if (callEl) callEl.textContent = _getMobileScriptCallTitle(play);
  if (nextEl && !panel.hidden) {
    const preview = ordinal.nextIndex === undefined
      ? "End of practice"
      : "Next · " + _getMobileScriptCallTitle(script[ordinal.nextIndex]);
    if (nextEl.textContent !== preview) nextEl.textContent = preview;
  }
  if (detailEl) detailEl.textContent = _getMobileScriptCallDetail(play);
  const assignments = _getMobileScriptAssignments(play);
  if (assignmentsEl) {
    assignmentsEl.textContent = assignments ? `Personnel: ${assignments}` : "";
  }
  _renderMobileScriptPeriodOptions(currentIndex);
  _updateMobileScriptScoreButtons(_getMobileScriptLastScore(play));
  _setMobileScriptCoachControlsDisabled(false);
  _updateMobileCoachPublishStatus();

  const row = document.querySelector(`#scriptPlays .script-item[data-idx="${currentIndex}"]`);
  if (row) row.classList.add("coach-current");
}

function _focusMobileCoachScriptRow() {
  const currentIndex = _normalizeMobileCoachScriptIndex();
  if (currentIndex === null) {
    updateMobileCoachScriptNow();
    return;
  }
  _mobileCoachScriptIndex = currentIndex;

  const periodIndex =
    typeof findOwningPeriodIndex === "function"
      ? findOwningPeriodIndex(currentIndex)
      : -1;
  const period = periodIndex >= 0 ? script[periodIndex] : null;
  if (period?.id && typeof collapsedPeriods !== "undefined" && collapsedPeriods.has(period.id)) {
    collapsedPeriods.delete(period.id);
    if (typeof renderScript === "function") renderScript();
  }

  updateMobileCoachScriptNow();
  requestAnimationFrame(() => {
    const row = document.querySelector(`#scriptPlays .script-item[data-idx="${currentIndex}"]`);
    if (row) {
      scrollElementWithinPanel(row, {
        block: "center",
        behavior:
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
      });
    }
  });
}

function coachFocusScriptCall() {
  if (typeof showTab === "function") showTab("script");
  requestAnimationFrame(_focusMobileCoachScriptRow);
}

function coachNextScriptCall() {
  const playable = _getMobileScriptPlayableIndices();
  if (!playable.length) {
    updateMobileCoachScriptNow();
    return;
  }
  const currentIndex = _normalizeMobileCoachScriptIndex();
  const currentPosition = playable.indexOf(currentIndex);
  const nextPosition =
    currentPosition >= 0 && currentPosition < playable.length - 1
      ? currentPosition + 1
      : 0;
  _mobileCoachScriptIndex = playable[nextPosition];
  coachFocusScriptCall();
}

function coachPrevScriptCall() {
  const playable = _getMobileScriptPlayableIndices();
  if (!playable.length) {
    updateMobileCoachScriptNow();
    return;
  }
  const currentIndex = _normalizeMobileCoachScriptIndex();
  const currentPosition = playable.indexOf(currentIndex);
  const prevPosition =
    currentPosition > 0
      ? currentPosition - 1
      : playable.length - 1;
  _mobileCoachScriptIndex = playable[prevPosition];
  coachFocusScriptCall();
}

function mobileCoachJumpPeriod(separatorIndex) {
  const startIndex = parseInt(separatorIndex, 10);
  if (!Number.isInteger(startIndex) || !Array.isArray(script)) return;
  let nextPlayable = null;
  for (let index = startIndex + 1; index < script.length; index++) {
    if (script[index]?.isSeparator) break;
    if (script[index]) {
      nextPlayable = index;
      break;
    }
  }
  if (nextPlayable === null) {
    showToast("That period has no plays yet.", {
      type: "warning",
      duration: 1800,
    });
    updateMobileCoachScriptNow();
    return;
  }
  _mobileCoachScriptIndex = nextPlayable;
  coachFocusScriptCall();
}

function mobileCoachScoreScriptCall(score) {
  const currentIndex = _normalizeMobileCoachScriptIndex();
  if (currentIndex === null) {
    updateMobileCoachScriptNow();
    return;
  }
  const play = script[currentIndex];
  if (typeof quickScorePlayReadiness === "function") {
    quickScorePlayReadiness(play, score, { source: "script", index: currentIndex });
  } else if (typeof quickPlayReadinessScriptScore === "function") {
    quickPlayReadinessScriptScore(score, { dataset: { idx: String(currentIndex) } });
  }
  updateMobileCoachScriptNow();
}

function mobileCoachLogScriptCall() {
  const currentIndex = _normalizeMobileCoachScriptIndex();
  if (currentIndex === null) {
    updateMobileCoachScriptNow();
    return;
  }
  if (typeof openPlayReadinessLogModal === "function") {
    openPlayReadinessLogModal(currentIndex);
  } else if (typeof openPlayReadinessRepModal === "function") {
    openPlayReadinessRepModal(currentIndex);
  }
}

function mobileCoachPresentScriptCall() {
  const currentIndex = _normalizeMobileCoachScriptIndex();
  if (currentIndex === null) {
    updateMobileCoachScriptNow();
    return;
  }
  if (typeof openScriptPresentation === "function") {
    openScriptPresentation(currentIndex);
  }
}

// ── Tab badge counts ──
function updateTabBadges() {
  const badges = {
    "tab-playbook": typeof plays !== "undefined" ? plays.length : 0,
    "tab-script": Array.isArray(script)
      ? script.filter((play) => !play.isSeparator).length
      : 0,
    "tab-wristband":
      typeof wristbandCards !== "undefined"
        ? wristbandCards.reduce(
          (sum, card) => sum + (card.data ? card.data.filter(Boolean).length : 0),
          0,
        )
        : 0,
    "tab-tendencies":
      typeof tendenciesOpponents !== "undefined" ? tendenciesOpponents.length : 0,
  };

  Object.entries(badges).forEach(([id, count]) => {
    const tab = document.getElementById(id);
    if (!tab) return;
    let badge = tab.querySelector(".tab-badge");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "badge badge-muted tab-badge";
        tab.appendChild(badge);
      }
      badge.textContent = count;
    } else if (badge) {
      badge.remove();
    }
  });
  updateMobileCoachDock();
  updateMobileCoachScriptNow();
}

// ── Scroll-to-top FAB ──
let scrollToTopPanelTarget = null;

function getActiveScrollToTopPanel() {
  // Some workbenches are siblings of #mainApp. The active tab names the owning panel.
  const panel = document.getElementById(document.body.dataset.activeTab);
  return panel?.matches(".panel.active") ? panel : null;
}

function getScrollToTopTarget() {
  if (!isDesktopShellPanelScrollOwner()) return window;
  const panel = getActiveScrollToTopPanel();
  return panel?.contains(scrollToTopPanelTarget) ? scrollToTopPanelTarget : panel;
}

function scrollToTop() {
  getScrollToTopTarget()?.scrollTo({
    top: 0,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
  });
}

const _scrollFab = document.getElementById("scrollTopFab");
function updateScrollTopFab() {
  const target = getScrollToTopTarget();
  _scrollFab?.classList.toggle("visible", (target?.scrollY ?? target?.scrollTop ?? 0) > 400);
}

if (_scrollFab) {
  let scrollFabQueued = false;
  const scheduleScrollTopFabUpdate = () => {
    if (scrollFabQueued) return;
    scrollFabQueued = true;
    requestAnimationFrame(() => {
      scrollFabQueued = false;
      updateScrollTopFab();
    });
  };
  window.addEventListener("scroll", scheduleScrollTopFabUpdate, { passive: true });
  document.addEventListener("scroll", (event) => {
    const target = event.target;
    if (!isDesktopShellPanelScrollOwner() || !(target instanceof HTMLElement) ||
        !getActiveScrollToTopPanel()?.contains(target) || target.scrollHeight <= target.clientHeight) return;
    scrollToTopPanelTarget = target;
    scheduleScrollTopFabUpdate();
  }, { capture: true, passive: true });
}

// ── Floating Quick Tools tray ──
function setQuickToolsOpen(isOpen, { returnFocus = false } = {}) {
  const tray = document.getElementById("quickTools");
  const menu = document.getElementById("quickToolsMenu");
  const trigger = document.getElementById("quickToolsFab");
  if (!tray) return;
  const restoreFocus = !isOpen && (returnFocus || menu?.contains(document.activeElement));
  tray.classList.toggle("open", Boolean(isOpen));
  menu?.setAttribute("aria-hidden", isOpen ? "false" : "true");
  menu?.toggleAttribute("inert", !isOpen);
  trigger?.setAttribute("aria-expanded", isOpen ? "true" : "false");
  if (isOpen && menu) {
    updateScrollTopFab();
    focusLayerElement(getLayerFocusableElements(menu)[0]);
  } else if (restoreFocus) {
    focusLayerElement(trigger);
  }
}

document.getElementById("quickToolsMenu")?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const items = getLayerFocusableElements(event.currentTarget);
  const active = items.indexOf(document.activeElement);
  if (active < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const step = event.key === "ArrowDown" ? 1 : -1;
  focusLayerElement(items[(active + step + items.length) % items.length]);
});

function toggleQuickToolsMenu() {
  const tray = document.getElementById("quickTools");
  setQuickToolsOpen(!tray?.classList.contains("open"));
}

function closeQuickToolsMenu(options) {
  setQuickToolsOpen(false, options);
}

function quickToolHelp() {
  closeQuickToolsMenu({ returnFocus: true });
  if (typeof toggleHelpPanel === "function") toggleHelpPanel();
}

function quickToolPrint() {
  closeQuickToolsMenu();
  if (typeof openPrintStudio === "function") openPrintStudio(document.getElementById("quickToolsFab"));
}

function quickToolScriptDisplay() {
  closeQuickToolsMenu({ returnFocus: true });
  if (typeof toggleScriptDisplayPanel === "function") toggleScriptDisplayPanel();
}

function quickToolScrollTop() {
  closeQuickToolsMenu({ returnFocus: true });
  scrollToTop();
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("#quickTools") && !e.target.closest("#teamStreamCreate")) return;
  closeQuickToolsMenu();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeQuickToolsMenu();
});

// ── Tab bar scroll-fade indicator ──
const _tabBar = document.querySelector(".tabs");
if (_tabBar) {
  const _checkTabScroll = () => {
    const atEnd =
      _tabBar.scrollLeft + _tabBar.clientWidth >= _tabBar.scrollWidth - 2;
    _tabBar.classList.toggle("scrolled-end", atEnd);
  };
  _tabBar.addEventListener("scroll", _checkTabScroll, { passive: true });
  _checkTabScroll();
}

// Global error handlers — surface silent failures to the user
window.addEventListener("unhandledrejection", (e) => {
  console.error("Unhandled promise rejection:", e.reason);
  showToast("⚠️ Something went wrong. Check console.", {
    duration: 4000,
    type: "error",
  });
});

window.addEventListener("error", (e) => {
  console.error("Uncaught error:", e.error || e.message);
});

// Tab bar arrow-key navigation (WCAG 2.1.1)
document.addEventListener("DOMContentLoaded", () => {
  const tablist = document.querySelector('#mainApp > .tabs[role="tablist"]');
  if (!tablist) return;
  syncMainNavigationTabStop();

  tablist.addEventListener("keydown", (e) => {
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || e.altKey || e.ctrlKey || e.metaKey) return;
    const tabs = getMainNavigationTabs(tablist).filter(isAvailableMainNavigationTab);
    const index = tabs.indexOf(e.target);
    if (index < 0) return;

    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (next === e.target) return;
    next.focus({ preventScroll: true });
    next.click();
  });
});

// Runtime accessibility guardrails for generated controls.
function getRuntimeA11yNodes(scope, selector) {
  const nodes = [];
  if (
    scope &&
    scope.nodeType === Node.ELEMENT_NODE &&
    typeof scope.matches === "function" &&
    scope.matches(selector)
  ) {
    nodes.push(scope);
  }
  if (scope && typeof scope.querySelectorAll === "function") {
    nodes.push(...scope.querySelectorAll(selector));
  }
  return nodes;
}

function enhanceRuntimeA11y(root = document) {
  const scope = root || document;
  getRuntimeA11yNodes(
    scope,
    "[data-action]:not(button):not(a):not(input):not(select):not(textarea)",
  ).forEach((el) => {
    const action = el.getAttribute("data-action") || "";
    if (!action || action.endsWith("Overlay") || el.matches("label")) return;
    if (!el.hasAttribute("role")) el.setAttribute("role", "button");
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
  });

  getRuntimeA11yNodes(scope, "button").forEach((button) => {
    const name = button.textContent.trim() || button.getAttribute("aria-label") || "";
    if (name) return;
    const title = button.getAttribute("title");
    const action = button.getAttribute("data-action");
    const label = title || (action ? action.replace(/([A-Z])/g, " $1").trim() : "");
    if (label) button.setAttribute("aria-label", label);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  enhanceRuntimeA11y();
  let queued = false;
  const pendingRoots = new Set();
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (
          node.nodeType === Node.ELEMENT_NODE ||
          node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
        ) {
          pendingRoots.add(node);
        }
      });
    });
    if (!pendingRoots.size) return;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      pendingRoots.forEach((root) => enhanceRuntimeA11y(root));
      pendingRoots.clear();
      if (document.body?.classList.contains("is-mobile-screen")) {
        queueMobileShellSettledSync();
      } else {
        queueMobileShellStateSync();
      }
      applyMobileCoachLockUi();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target.closest && e.target.closest("[data-action]");
  if (!el || el.matches("button,a,input,select,textarea,label")) return;
  const action = el.getAttribute("data-action") || "";
  if (!action || action.endsWith("Overlay")) return;
  e.preventDefault();
  el.click();
});

// ================================================================
// PLAYER MOBILE INTERACTIONS (Tier 4)
// ================================================================

function getPlayerA2HSActionState() {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    !!navigator.standalone;
  if (standalone) return { available: false, reason: "installed" };
  return {
    available: true,
    label: "Install help",
  };
}

function showPlayerA2HSInstallHelp() {
  const isIOS = typeof _pushCanUseHomeScreen === "function"
    ? _pushCanUseHomeScreen()
    : /iPad|iPhone|iPod/.test(navigator.userAgent);
  const msg = isIOS
    ? "On iPhone or iPad, tap Share, then choose Add to Home Screen. That keeps BCOffense available like an app without taking over this page."
    : "In Chrome, use the Install button in the address bar, or open the browser menu and choose Install BCOffense. This uses the browser's normal secure install flow.";
  if (typeof showModal === "function") {
    return showModal(msg, { title: "Install BCOffense", icon: "📱" });
  }
  showToast("Use Share, then Add to Home Screen.", { type: "info", duration: 5000 });
  return Promise.resolve();
}

function installPlayerA2HS() {
  showPlayerA2HSInstallHelp();
}

function dismissPlayerA2HS() {
  storageManager.set(STORAGE_KEYS.A2HS_DISMISSED, Date.now());
}

// Player tabs change only through the visible tab controls. Horizontal swipes
// are reserved for Play Presentation, where the gesture directly maps to the
// next or previous play and never competes with ordinary page scrolling.

const PLAYER_BOOTSTRAP_TIMEOUT_MS = 2600;
const PLAYER_BOOTSTRAP_STEPS = [
  { key: "session", label: "Secure session" },
  { key: "local", label: "Saved data" },
  { key: "coach", label: "Coach update" },
  { key: "shell", label: "App shell" },
  { key: "media", label: "Media manifest" },
  { key: "quiz", label: "Quizzes" },
  { key: "homework", label: "Homework" },
  { key: "notifications", label: "Notifications" },
];

function _createPlayerBootstrapSteps() {
  return PLAYER_BOOTSTRAP_STEPS.map((step) => ({
    ...step,
    status: "pending",
    detail: "",
  }));
}

function _clonePlayerBootstrapSteps(steps) {
  const source = Array.isArray(steps) && steps.length ? steps : _createPlayerBootstrapSteps();
  return source.map((step) => ({ ...step }));
}

function _setPlayerBootstrapStep(result, key, status, detail = "") {
  if (!result || !Array.isArray(result.steps)) return result;
  result.steps = result.steps.map((step) => (
    step.key === key ? { ...step, status, detail } : step
  ));
  return result;
}

function _isPlayerBootstrapOk(result) {
  if (!result) return false;
  if (["applying", "deferred", "skipped", "ready"].includes(result.status)) return true;
  if (["missing", "restore-failed", "error", "offline", "needs-retry"].includes(result.status)) return false;
  if (result.data?.ok === false) return false;
  const appStatus = result.app?.status || "current";
  return appStatus === "current" || appStatus === "unsupported" || appStatus === "applying";
}

function _playerBootstrapStepLabel(step) {
  if (!step) return "Checking for coach updates";
  if (step.status === "ready") return `${step.label} ready`;
  if (step.status === "warn" || step.status === "error") return `${step.label} paused`;
  if (step.status === "skipped") return `${step.label} queued`;
  return `Checking ${step.label.toLowerCase()}...`;
}

let playerTeamRefreshRenderTimer = null;

function _queuePlayerTeamRefreshRender(state = {}) {
  if (typeof renderPlayerDashboardHome !== "function") return;
  if (!state.busy) {
    clearTimeout(playerTeamRefreshRenderTimer);
    playerTeamRefreshRenderTimer = null;
    renderPlayerDashboardHome();
    return;
  }
  if (playerTeamRefreshRenderTimer) return;
  // A release check updates several steps. Coalesce those visual writes so
  // mobile Home stays stable rather than re-rendering for every request.
  playerTeamRefreshRenderTimer = setTimeout(() => {
    playerTeamRefreshRenderTimer = null;
    renderPlayerDashboardHome();
  }, 180);
}

function _setPlayerTeamRefreshState(state = {}, opts = {}) {
  window.playerTeamRefreshState = {
    tone: state.tone || "idle",
    title: state.title || "Ready",
    body: state.body || "Ready",
    busy: Boolean(state.busy),
    updatedAt: state.updatedAt || "",
    steps: _clonePlayerBootstrapSteps(state.steps),
    result: state.result || null,
  };
  if (opts.render !== false) _queuePlayerTeamRefreshRender(state);
}

function _refreshPlayerTeamSurfaces() {
  if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
  if (typeof renderPlayerScriptLauncher === "function") renderPlayerScriptLauncher();
  if (typeof renderPlayerLoadedScriptBar === "function") renderPlayerLoadedScriptBar();
  if (typeof requestRenderScript === "function") requestRenderScript();
  // The deferred hub renderer is defined before the rest of its bundle.
  if (quizSuiteReady && typeof _renderPlayerQuizHub === "function") _renderPlayerQuizHub();
  if (document.getElementById("quiz")?.classList.contains("active") &&
    typeof renderQuizPage === "function") {
    renderQuizPage();
  }
}

let playerTeamUpdateCheckStarted = false;
let playerTeamRefreshPromise = null;
let playerBackgroundReleaseSequence = 0;
let playerBackgroundReleaseResult = null;

window.addEventListener("bc-auth-context-changed", () => {
  playerBackgroundReleaseSequence = 0;
  playerBackgroundReleaseResult = null;
});

document.addEventListener("player-release-background-checked", (event) => {
  playerBackgroundReleaseResult = event.detail;
  playerBackgroundReleaseSequence++;
  const state = window.playerTeamRefreshState;
  if (!state?.result || state.busy) return;
  _setPlayerTeamRefreshState({
    ...state,
    result: { ...state.result, data: playerBackgroundReleaseResult },
  });
});

function _setPlayerBootstrapProgress(result, key, status, opts = {}) {
  _setPlayerBootstrapStep(result, key, status, opts.detail || "");
  const activeStep = result.steps.find((step) => step.key === key);
  const title = opts.title || (status === "ready" ? "Checking for coach updates" : _playerBootstrapStepLabel(activeStep));
  if (opts.startup) {
    setStartupLoadingMessage(title);
  }
  _setPlayerTeamRefreshState({
    tone: status === "error" || status === "warn" ? "warn" : "checking",
    title,
    body: title,
    busy: true,
    steps: result.steps,
    result,
  }, opts.stateOpts || {});
}

function _playerBootstrapTime(value) {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function _playerBootstrapLatest(entries = []) {
  return entries
    .filter((entry) => entry && _playerBootstrapTime(entry.updatedAt))
    .sort((a, b) => _playerBootstrapTime(b.updatedAt) - _playerBootstrapTime(a.updatedAt))[0] || null;
}

function _getPlayerBootstrapDataFreshness(dataResult = null) {
  const status = dataResult?.ok === false ? "warn" : "ready";
  const updatedAt = dataResult?.exportDate || dataResult?.updatedAt || dataResult?.pulledAt || "";
  return {
    status,
    resultStatus: dataResult?.status || "ready",
    itemCount: Number(dataResult?.summary?.itemCount || dataResult?.itemCount || 0),
    updatedAt,
    checkedAt: new Date().toISOString(),
  };
}

function _getPlayerBootstrapAppFreshness(appResult = null) {
  const appStatus = appResult?.status || "current";
  return {
    status: appStatus === "current" || appStatus === "unsupported" || appStatus === "applying" ? "ready" : "warn",
    resultStatus: appStatus,
    version: appResult?.version || appResult?.cacheName || "",
    checkedAt: new Date().toISOString(),
  };
}

function _getPlayerBootstrapMediaFreshness() {
  const publishStatus =
    typeof getPlayerPublishStatus === "function" ? getPlayerPublishStatus() : {};
  const domains = ["diagrams", "clips", "signals"]
    .map((kind) => ({
      kind,
      label: publishStatus?.[kind]?.label || kind,
      updatedAt: publishStatus?.[kind]?.updatedAt || "",
    }))
    .filter((entry) => _playerBootstrapTime(entry.updatedAt));
  const latest = _playerBootstrapLatest(domains);
  return {
    status: domains.length ? "ready" : "lazy",
    domains: domains.map((entry) => entry.kind),
    updatedAt: latest?.updatedAt || "",
    checkedAt: new Date().toISOString(),
  };
}

function _getPlayerBootstrapQuizFreshness() {
  let settings = {};
  if (typeof _getPlayerQuizSourceSettings === "function") {
    settings = _getPlayerQuizSourceSettings();
  } else if (typeof storageManager !== "undefined" && typeof storageManager.get === "function") {
    settings = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {});
  }
  const entries = Object.entries(settings && typeof settings === "object" ? settings : {})
    .map(([key, entry]) => ({
      key,
      state: entry?.state || "",
      updatedAt: entry?.updatedAt || "",
    }));
  const available = entries.filter((entry) => entry.state && entry.state !== "coach");
  const latest = _playerBootstrapLatest(entries);
  return {
    status: available.length ? "ready" : "lazy",
    count: entries.length,
    availableCount: available.length,
    updatedAt: latest?.updatedAt || "",
    checkedAt: new Date().toISOString(),
  };
}

function _getPlayerBootstrapNotificationFreshness(notificationResult = null) {
  const state = notificationResult || window.playerNotificationState || {};
  return {
    status: state.verified && !state.error ? "ready" : "warn",
    unread: Math.max(0, Number(state?.unread) || 0),
    updatedAt: state?.checkedAt || "",
    error: state?.error || "",
    checkedAt: new Date().toISOString(),
  };
}

function _finishPlayerBootstrapState(result) {
  if (result.backgroundReleaseSequence !== undefined &&
      result.backgroundReleaseSequence !== playerBackgroundReleaseSequence &&
      playerBackgroundReleaseResult) {
    result.data = playerBackgroundReleaseResult;
  }
  const ok = _isPlayerBootstrapOk(result);
  const title = ok
    ? "Updates checked"
    : result.status === "offline" ? "Offline practice ready" : "Update check paused";
  result.ok = ok;
  result.status = ok ? (result.status || "ready") : (result.status || "needs-retry");
  result.finishedAt = new Date().toISOString();
  // Home can already be visible when the bounded startup wait ends first.
  _setPlayerTeamRefreshState({
    tone: ok ? "ready" : result.status === "offline" ? "offline" : "warn",
    title,
    body: title,
    updatedAt: result.finishedAt,
    steps: result.steps,
    result,
  });
  return result;
}

async function runPlayerTeamBootstrap(opts = {}) {
  const quiet = Boolean(opts.quiet);
  const startup = Boolean(opts.startup);
  const quietStartup = quiet && startup;
  const checkHomework = !quiet && !startup;
  const stateOpts = quietStartup ? { render: false } : {};
  const result = {
    ok: false,
    status: "checking",
    startedAt: new Date().toISOString(),
    finishedAt: "",
    data: null,
    app: null,
    media: null,
    quiz: null,
    notifications: null,
    freshness: {},
    steps: _createPlayerBootstrapSteps(),
  };

  if (document.body?.getAttribute("data-auth-role") !== "player") {
    result.ok = true;
    result.status = "skipped";
    result.steps = result.steps.map((step) => ({ ...step, status: "skipped" }));
    return result;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    _setPlayerBootstrapStep(result, "session", "ready", "Signed in");
    _setPlayerBootstrapStep(result, "local", "ready", "Local data available");
    result.status = "offline";
    result.steps = result.steps.map((step) => (
      step.status === "pending" ? { ...step, status: "warn", detail: "Reconnect to check" } : step
    ));
    return _finishPlayerBootstrapState(result);
  }

  _setPlayerBootstrapProgress(result, "session", "checking", {
    startup,
    stateOpts,
    title: "Checking secure session...",
  });
  _setPlayerBootstrapProgress(result, "session", "ready", {
    startup,
    stateOpts,
    title: "Secure session ready",
    detail: "Signed in",
  });

  _setPlayerBootstrapProgress(result, "local", "checking", {
    startup,
    stateOpts,
    title: "Checking saved data...",
  });
  _setPlayerBootstrapProgress(result, "local", "ready", {
    startup,
    stateOpts,
    title: "Saved data ready",
    detail: "Saved player release loaded",
  });

  try {
    _setPlayerBootstrapProgress(result, "coach", "checking", {
      startup,
      stateOpts,
      title: "Checking latest coach update...",
    });
    if (typeof window.refreshPlayerRelease === "function" || typeof window.refreshPlayerCloudBackup === "function") {
      const refresh = typeof window.refreshPlayerRelease === "function"
        ? window.refreshPlayerRelease
        : window.refreshPlayerCloudBackup;
      result.backgroundReleaseSequence = playerBackgroundReleaseSequence;
      result.data = await refresh({
        navigate: !quietStartup,
        skipIfCurrent: true,
      });
      if (["current", "refreshed"].includes(result.data?.status)) {
        result.backgroundReleaseSequence = playerBackgroundReleaseSequence;
      }
    }
    _setPlayerBootstrapStep(
      result,
      "coach",
      result.data && result.data.ok === false ? "warn" : "ready",
      result.data?.status || "Ready",
    );
    result.freshness.data = _getPlayerBootstrapDataFreshness(result.data);
    if (!quietStartup) _refreshPlayerTeamSurfaces();

    _setPlayerBootstrapProgress(result, "shell", "checking", {
      startup,
      stateOpts,
      title: "Checking app shell...",
    });
    if (typeof checkForTeamAppUpdate === "function") {
      result.app = await checkForTeamAppUpdate({ apply: true });
      if (result.app?.status === "applying") {
        _setPlayerBootstrapStep(result, "shell", "ready", "Applying update");
        result.freshness.appShell = _getPlayerBootstrapAppFreshness(result.app);
        result.ok = true;
        result.status = "applying";
        _setPlayerTeamRefreshState({
          tone: "checking",
          title: "Checking for coach updates",
          body: "Checking for coach updates",
          busy: true,
          steps: result.steps,
          result,
        });
        if (!quiet) showToast("Checking for coach updates", { type: "info", duration: 2500 });
        return result;
      }
    }
    const appCurrent = !result.app || result.app.status === "current" || result.app.status === "unsupported";
    _setPlayerBootstrapStep(result, "shell", appCurrent ? "ready" : "warn", result.app?.status || "Ready");
    result.freshness.appShell = _getPlayerBootstrapAppFreshness(result.app);

    _setPlayerBootstrapProgress(result, "media", "checking", {
      startup,
      stateOpts,
      title: "Checking media manifest...",
    });
    result.media = _getPlayerBootstrapMediaFreshness();
    result.freshness.media = result.media;
    _setPlayerBootstrapStep(
      result,
      "media",
      "ready",
      result.media.status === "ready" ? "Media manifest ready" : "Media loads on demand",
    );

    _setPlayerBootstrapProgress(result, "quiz", "checking", {
      startup,
      stateOpts,
      title: "Checking quizzes...",
    });
    result.quiz = _getPlayerBootstrapQuizFreshness();
    result.freshness.quiz = result.quiz;
    _setPlayerBootstrapStep(
      result,
      "quiz",
      "ready",
      result.quiz.availableCount ? "Quiz sources ready" : "Quiz sources load on demand",
    );

    _setPlayerBootstrapProgress(result, "notifications", "checking", {
      startup,
      stateOpts,
      title: "Checking notifications...",
    });
    const alertsCheck = typeof refreshNotificationStatus === "function"
      ? refreshNotificationStatus({ render: !quietStartup }).catch((err) => ({ error: err?.message || "Updates will retry later" }))
      : null;
    if (checkHomework) _setPlayerBootstrapStep(result, "homework", "checking", "Checking assignments");
    const homeworkCheck = checkHomework && typeof refreshQuizAssignments === "function"
      ? Promise.race([
        Promise.resolve(refreshQuizAssignments({ quiet: true })).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), PLAYER_BOOTSTRAP_TIMEOUT_MS * 2)),
      ])
      : null;
    [result.notifications, result.homework] = await Promise.all([alertsCheck, homeworkCheck]);
    _setPlayerBootstrapStep(result, "homework", !checkHomework ? "skipped" : result.homework ? "ready" : "warn",
      !checkHomework ? "Loads on demand" : result.homework ? "Assignments checked" : "Could not check assignments");
    result.freshness.notifications = _getPlayerBootstrapNotificationFreshness(result.notifications);
    _setPlayerBootstrapStep(
      result,
      "notifications",
      result.freshness.notifications.status,
      result.freshness.notifications.status === "warn" ? "Could not check Updates" : "Updates checked",
    );

    const dataOk = !result.data || result.data.ok;
    const shellOk = !result.app || result.app.status === "current" || result.app.status === "unsupported";
    const messagesOk = !checkHomework || (result.homework && result.freshness.notifications.status === "ready");
    result.status = dataOk && shellOk && messagesOk ? "ready" : "needs-retry";
    return _finishPlayerBootstrapState(result);
  } catch (err) {
    _refreshPlayerTeamSurfaces();
    result.status = "error";
    result.error = err?.message || "Update check paused";
    result.steps = result.steps.map((step) => (
      step.status === "checking" || step.status === "pending"
        ? { ...step, status: "warn", detail: "Retry when connected" }
        : step
    ));
    return _finishPlayerBootstrapState(result);
  }
}

async function refreshPlayerTeamApp(opts = {}) {
  if (playerTeamRefreshPromise) {
    return playerTeamRefreshPromise;
  }

  const quiet = Boolean(opts.quiet);
  const startup = Boolean(opts.startup);
  if (startup) playerTeamUpdateCheckStarted = true;
  if (document.body?.getAttribute("data-auth-role") !== "player") {
    if (!quiet) showToast("Coach updates are for player logins.", { type: "info", duration: 2500 });
    return;
  }

  const runRefresh = async () => {
    try {
      const result = await runPlayerTeamBootstrap(opts);
      if (!quiet && !_isPlayerBootstrapOk(result)) {
        showToast("Update check paused. Practice still works.", { type: "info", duration: 3000 });
      }
      return result;
    } finally {
      playerTeamRefreshPromise = null;
    }
  };

  playerTeamRefreshPromise = runRefresh();
  return playerTeamRefreshPromise;
}

async function waitForPlayerStartupBootstrap(opts = {}) {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (user?.role !== "player" || typeof refreshPlayerTeamApp !== "function") return null;
  const timeoutMs = Math.max(500, Number(opts.timeoutMs || PLAYER_BOOTSTRAP_TIMEOUT_MS));
  let timedOut = false;
  const timeout = new Promise((resolve) => {
    setTimeout(() => {
      timedOut = true;
      resolve({
        ok: true,
        status: "deferred",
        timedOut: true,
      });
    }, timeoutMs);
  });
  const bootstrap = refreshPlayerTeamApp({ quiet: true, startup: true });
  const result = await Promise.race([bootstrap, timeout]);
  if (timedOut) {
    setStartupLoadingMessage("Opening the player workspace...");
  }
  return result;
}

function schedulePlayerTeamUpdateCheck(opts = {}) {
  if (playerTeamUpdateCheckStarted && !opts.force) return;
  playerTeamUpdateCheckStarted = true;
  const delay = Number(opts.delay ?? (opts.startup ? 700 : 350));
  setTimeout(() => {
    if (document.body?.getAttribute("data-auth-role") !== "player") return;
    refreshPlayerTeamApp({ quiet: true, startup: Boolean(opts.startup) });
  }, Math.max(0, delay));
}

// Item 38: Pull-to-refresh on player dashboard
(function _initPlayerPullToRefresh() {
  let _py = 0, _pa = false;
  document.addEventListener("touchstart", (e) => {
    if (document.body?.getAttribute("data-auth-role") !== "player") return;
    const cur = typeof currentActiveTab !== "undefined" ? currentActiveTab : "";
    if (cur !== "dashboard") return;
    const panel = document.getElementById("dashboard");
    if (!panel || panel.scrollTop > 2) return;
    _py = e.touches[0].clientY;
    _pa = true;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!_pa) return;
    _pa = false;
    const dy = e.changedTouches[0].clientY - _py;
    if (dy > 64) {
      refreshPlayerTeamApp();
    }
  }, { passive: true });
}());
