/* feature-loader.js - Deferred loading for isolated, opt-in product surfaces.
 *
 * Keep the first paint path limited to the daily workspace. A feature may be
 * registered here only when it has no startup side effects and its public
 * action can wait for the feature script to finish loading. This is not a
 * replacement for the service worker: after its first successful use the
 * normal local-asset cache keeps the feature available offline.
 */

const deferredFeatureLoads = new Map();
// Deferred tools are not present in index.html, so they cannot inherit the
// normal cache-buster check by accident. Read this boot script's own version
// once and reuse it for every deferred asset instead of leaving a stale
// literal behind after a release.
const DEFERRED_FEATURE_ASSET_VERSION = (() => {
  try {
    return new URL(document.currentScript?.src || "", window.location.href)
      .searchParams.get("v") || "";
  } catch (_err) {
    return "";
  }
})();

function deferredFeatureSrc(path) {
  return DEFERRED_FEATURE_ASSET_VERSION ? `${path}?v=${DEFERRED_FEATURE_ASSET_VERSION}` : path;
}

function loadDeferredFeature(name, src) {
  if (deferredFeatureLoads.has(name)) return deferredFeatureLoads.get(name);

  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    script.dataset.deferredFeature = name;
    script.onload = () => resolve();
    script.onerror = () => {
      deferredFeatureLoads.delete(name);
      script.remove();
      reject(new Error(`${name} could not be loaded.`));
    };
    document.head.appendChild(script);
  });

  deferredFeatureLoads.set(name, promise);
  return promise;
}

// These workspace tools have no player entry point. Load them in their
// original order before rendering a staff workspace, including after sign-in
// on a document that previously opened as a player.
const STAFF_WORKSPACE_SCRIPTS = [
  "js/players-admin.js",
  "js/coach-access.js",
  "js/wristband-export.js",
  "js/callsheet-print.js",
  "js/callsheet-templates.js",
  "js/tendencies-print.js",
  "js/installation-print.js",
  "js/identity.js",
  "js/offensebuilder.js",
  "js/gameplan-index-cards.js",
];
let staffWorkspaceAssetsLoad = null;

function loadStaffWorkspaceStylesheet(link) {
  if (link.sheet) return Promise.resolve();
  return new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = () => {
      link.removeAttribute("href");
      reject(new Error(`${link.dataset.staffStylesheet} could not be loaded.`));
    };
    // Leave the link in its original position to preserve cascade order.
    link.href = deferredFeatureSrc(link.dataset.staffStylesheet);
  });
}

function loadStaffWorkspaceAssets(user) {
  if (!user || user.role === "player") return;
  if (!staffWorkspaceAssetsLoad) staffWorkspaceAssetsLoad = loadStaffWorkspaceAssetSet();
  return staffWorkspaceAssetsLoad;
}

async function loadStaffWorkspaceAssetSet() {
  const stylesheets = [...document.querySelectorAll("link[data-staff-stylesheet]")];
  // The loader marks scripts non-async before inserting them, so downloads
  // can overlap while execution still follows insertion order.
  const results = await Promise.allSettled([
    ...stylesheets.map(loadStaffWorkspaceStylesheet),
    ...STAFF_WORKSPACE_SCRIPTS.map((path) => loadDeferredFeature(path, deferredFeatureSrc(path))),
  ]);
  const failures = results.filter(({ status }) => status === "rejected");
  if (failures.length) {
    staffWorkspaceAssetsLoad = null;
    console.warn("Could not load all staff workspace tools:", failures.map(({ reason }) => reason));
    if (typeof showToast === "function") {
      showToast("Some coach tools could not load. Check your connection and reload the app.", { type: "error" });
    }
  }

  // On a first visit the service worker might activate after these assets have
  // already loaded. Warm the active worker for future offline staff visits.
  if (navigator.serviceWorker && DEFERRED_FEATURE_ASSET_VERSION) {
    void navigator.serviceWorker.ready.then((registration) => {
      registration.active?.postMessage({
        type: "PRECACHE_STAFF_ASSETS",
        version: `bcoffense-v${DEFERRED_FEATURE_ASSET_VERSION}`,
        assets: [...STAFF_WORKSPACE_SCRIPTS, ...stylesheets.map((link) => link.dataset.staffStylesheet)],
      });
    }).catch(() => { });
  }
}

async function openDeferredMediaInventory() {
  try {
    await loadDeferredFeature("media-inventory", deferredFeatureSrc("js/media-inventory.js"));
    if (typeof window.openMediaInventoryReport !== "function" || window.openMediaInventoryReport === openDeferredMediaInventory) {
      throw new Error("Media Inventory did not finish starting.");
    }
    return window.openMediaInventoryReport();
  } catch (err) {
    if (typeof showToast === "function") {
      showToast("Media Inventory is unavailable right now. Check your connection and try again.", { type: "error" });
    }
    console.error("Deferred Media Inventory load failed:", err);
    return null;
  }
}

async function openDeferredPrintStudio(trigger) {
  if (!isActionAllowedForRole("openPrintStudio")) return null;
  try {
    await loadDeferredFeature("print-studio", deferredFeatureSrc("js/print-studio.js"));
    if (!isActionAllowedForRole("openPrintStudio")) return null;
    if (typeof window.openPrintStudio !== "function" || window.openPrintStudio === openDeferredPrintStudio) {
      throw new Error("Print Studio did not finish starting.");
    }
    return window.openPrintStudio(trigger);
  } catch (err) {
    if (typeof showToast === "function") {
      showToast("Print Studio is unavailable right now. Check your connection and try again.", { type: "error" });
    }
    console.error("Deferred Print Studio load failed:", err);
    return null;
  }
}

// The delegated action remains stable while the implementation replaces this
// bridge after its script loads. That keeps existing controls and keyboard
// paths working without loading recovery tooling during every startup.
window.openMediaInventoryReport = openDeferredMediaInventory;
// Stable delegated-action bridge; the feature script replaces it when loaded.
window.openPrintStudio = openDeferredPrintStudio;

// ── Deferred print / export tools ──────────────────────────────────────
// These modules only run on explicit print/export/report actions and have no
// boot-time side effects, so they are excluded from the eager script tags and
// loaded on first use. Every externally-reachable action gets a stable bridge
// that loads the owning module (whose top-level function declarations replace
// these bridges) and then forwards the original call with its arguments.
function registerDeferredActions(name, path, actions) {
  const src = deferredFeatureSrc(path);
  actions.forEach((action) => {
    const bridge = function (...args) {
      return loadDeferredFeature(name, src)
        .then(() => {
          const real = window[action];
          if (typeof real !== "function" || real === bridge) {
            throw new Error(`${name} did not finish starting (${action}).`);
          }
          return real.apply(this, args);
        })
        .catch((err) => {
          if (typeof showToast === "function") {
            showToast(
              "That tool is unavailable right now. Check your connection and try again.",
              { type: "error" },
            );
          }
          console.error("Deferred feature load failed:", name, action, err);
          return null;
        });
    };
    window[action] = bridge;
  });
}

registerDeferredActions("playbook-print", "js/playbook-print.js", [
  "printFilteredPlays",
  "togglePrintOptionsPanel",
  "toggleAllPbPrintOptions",
  "addPbPrintSortField",
  "_pbSortRemove",
  "_pbSortToggleDir",
  "syncFromWristbandOptions",
]);
registerDeferredActions("gameplan-print", "js/gameplan-print.js", [
  "openGamePlanPrintModal",
]);
// Tutorial video viewer (Cloudflare Stream playback). The viewer and the
// vendored hls.js engine it lazily pulls in are online-only media surfaces
// with no boot-time callers, so they load on the first watch action.
registerDeferredActions("play-video-viewer", "js/play-video-viewer.js", [
  "openPlayTutorialViewer",
  "openPlaybookTutorialViewer",
  "openScriptTutorialViewer",
]);

// Vendored HLS playback engine for tutorial videos. Pulled in by the deferred
// play-video-viewer only on engines without native HLS support — Safari plays
// HLS natively and never loads this.
async function loadDeferredHlsEngine() {
  await loadDeferredFeature("hls-js", deferredFeatureSrc("js/hls.min.js"));
  if (!window.Hls) throw new Error("The video engine could not be loaded.");
  return window.Hls;
}

// ── Deferred module bundles ────────────────────────────────────────────
// Some coach-only tools span several interdependent files that must all load
// before any entry runs. Load the whole set on first use of any entry action.
function registerDeferredBundle(name, paths, actions, onReady) {
  let bundlePromise = null;
  const loadBundle = () => {
    if (!bundlePromise) {
      const scripts = paths.reduce(
        (chain, path, i) =>
          chain.then(() =>
            loadDeferredFeature(`${name}#${i}`, deferredFeatureSrc(path)),
          ),
        Promise.resolve(),
      );
      bundlePromise = onReady ? scripts.then(onReady) : scripts;
    }
    return bundlePromise;
  };
  actions.forEach((action) => {
    const bridge = function (...args) {
      return loadBundle()
        .then(() => {
          const real = window[action];
          if (typeof real !== "function" || real === bridge) {
            throw new Error(`${name} did not finish starting (${action}).`);
          }
          return real.apply(this, args);
        })
        .catch((err) => {
          if (typeof showToast === "function") {
            showToast(
              "That tool is unavailable right now. Check your connection and try again.",
              { type: "error" },
            );
          }
          console.error("Deferred bundle load failed:", name, action, err);
          return null;
        });
    };
    window[action] = bridge;
  });
  // Return the loader so a caller can preload the whole bundle (e.g. after
  // first paint) without waiting for a user action.
  return loadBundle;
}

// Coach-only playbook analytics / report tools (no boot side effects, no
// render-path callers; every entry is a guarded user action).
registerDeferredBundle(
  "playbook-analytics",
  [
    "js/playbook-reports.js",
    "js/playbook-reports-identity.js",
    "js/playbook-sanitize.js",
    "js/playbook-analytics.js",
    "js/playbook-analytics-render.js",
    "js/playbook-identity.js",
    "js/playbook-responsibilities-cleanup.js",
    "js/playbook-media-cleanup.js",
  ],
  [
    "openPlaybookBalanceReport",
    "openPlaybookSituationCoverage",
    "openPlaybookTouchReport",
    "openPlaybookConstraintMap",
    "openPlaybookClassificationAudit",
    "openPlaybookIdentityAlignment",
    "openPlaybookDataHealth",
    "openPlaybookSanitize",
    "openPlaybookSanitizeFiltered",
    "openPlaybookRelatedPlaysCleanup",
    "openPlaybookCategoryCleanup",
    "openPlaybookResponsibilitiesCleanup",
    "openPlaybookMediaCleanup",
    "openPlaybookHealthEdit",
  ],
);

// Quiz surfaces (Call Recognition, homework assignments, leaderboard, and the
// server-authoritative session) span nine interdependent files (~346KB). They
// are excluded from the eager shell and loaded on first use of any entry action
// below. app-init preloads the whole bundle after first paint so coach quiz
// tabs open instantly and player homework/hub surfaces hydrate. Only void
// user-action entries are bridged here — render-path functions that return
// markup (renderPlayerQuizHomeworkDashboard, _renderPlayerQuizHub) are left
// unbridged and hydrate on the post-load surface refresh instead.
let quizSuiteReady = false;
const loadQuizSuite = registerDeferredBundle(
  "quiz-suite",
  [
    "js/script-quiz-state.js",
    "js/script-quiz-foundation.js",
    "js/script-quiz.js",
    "js/script-quiz-media.js",
    "js/script-quiz-progress.js",
    "js/script-quiz-leaderboard.js",
    "js/player-quiz-sync.js",
    "js/player-quiz-authoritative.js",
    "js/script-quiz-assignments.js",
  ],
  [
    "renderQuizPage",
    "startScriptQuiz",
    "openPlayerQuizHub",
    "openPlayerQuizHubForScript",
    "openPlayerQuizHubForCurrentScript",
    "openPlayerQuizAssignmentDetails",
    "startPlayerQuizAssignment",
    "startAuthoritativePlayerQuiz",
    "setPlayerQuizSource",
    "refreshQuizAssignments",
    "coachStageDiscussionReward",
  ],
  () => { quizSuiteReady = true; },
);
// Keep the bridge available when the foundation defines the renderer before
// the rest of the suite has loaded.
const renderDeferredQuizPage = window.renderQuizPage;
// Exposed so app-init can preload the bundle after first paint.
window.loadQuizSuite = loadQuizSuite;
