/* play-video-viewer.js — Deferred tutorial video viewer (Cloudflare Stream).
   Loaded on demand through feature-loader bridges (openPlayTutorialViewer,
   openPlaybookTutorialViewer, openScriptTutorialViewer); it is intentionally
   NOT part of the eager shell or the service worker precache. Playback uses
   short-lived signed tokens from /videos/token. Safari plays HLS natively;
   other engines lazily load the vendored js/hls.min.js. Tutorials are
   online-only: the service worker bypasses /videos/ and Stream segments are
   never cached, so every state message below assumes a live connection. */

// Refresh the signed token when it is within this margin of expiry so a long
// pause never resumes into a dead manifest URL.
const _PTV_TOKEN_MARGIN_SECONDS = 60;

let _ptvViewer = null;

function _ptvIsStaff() {
  return typeof window.playVideos?.canManage === "function"
    ? window.playVideos.canManage()
    : false;
}

function _ptvFormatDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return "";
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function _ptvSupportsNativeHls(video) {
  return Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
}

async function _ptvEnsureHlsLib() {
  if (window.Hls) return window.Hls;
  if (typeof loadDeferredHlsEngine !== "function") {
    throw new Error("The video engine loader is unavailable.");
  }
  return loadDeferredHlsEngine();
}

function _ptvBuildViewer() {
  const overlay = document.createElement("div");
  overlay.className = "ptv-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Tutorial video viewer");
  overlay.hidden = true;

  const panel = document.createElement("div");
  panel.className = "ptv-viewer";

  const head = document.createElement("div");
  head.className = "ptv-head";
  const title = document.createElement("div");
  title.className = "ptv-title";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ptv-close";
  closeBtn.setAttribute("aria-label", "Close tutorial viewer");
  closeBtn.title = "Close";
  closeBtn.textContent = "\u2715";
  head.appendChild(title);
  head.appendChild(closeBtn);

  const stage = document.createElement("div");
  stage.className = "ptv-stage";
  const video = document.createElement("video");
  video.className = "ptv-video";
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.setAttribute("controlslist", "nodownload noremoteplayback");
  video.disablePictureInPicture = false;
  const message = document.createElement("div");
  message.className = "ptv-message";
  message.hidden = true;
  const messageText = document.createElement("p");
  messageText.className = "ptv-message-text";
  messageText.setAttribute("role", "status");
  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "btn btn-sm btn-secondary ptv-retry";
  retryBtn.textContent = "Try Again";
  retryBtn.hidden = true;
  message.appendChild(messageText);
  message.appendChild(retryBtn);
  stage.appendChild(video);
  stage.appendChild(message);

  const controls = document.createElement("div");
  controls.className = "ptv-controls";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "ptv-nav";
  prevBtn.setAttribute("aria-label", "Previous tutorial");
  prevBtn.title = "Previous tutorial";
  prevBtn.textContent = "\u2039";
  const select = document.createElement("select");
  select.className = "ptv-select";
  select.setAttribute("aria-label", "Choose tutorial video");
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "ptv-nav";
  nextBtn.setAttribute("aria-label", "Next tutorial");
  nextBtn.title = "Next tutorial";
  nextBtn.textContent = "\u203a";
  controls.appendChild(prevBtn);
  controls.appendChild(select);
  controls.appendChild(nextBtn);

  const caption = document.createElement("div");
  caption.className = "ptv-caption";

  panel.appendChild(head);
  panel.appendChild(stage);
  panel.appendChild(controls);
  panel.appendChild(caption);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  const state = {
    play: null,
    label: "",
    videos: [],
    index: 0,
    token: null,
    expiresAt: 0,
    hls: null,
    loadSeq: 0,
    recoveredMediaError: false,
    retriedNetworkError: false,
  };

  const detachEngine = () => {
    if (state.hls) {
      try { state.hls.destroy(); } catch (_err) { /* already torn down */ }
      state.hls = null;
    }
    video.pause();
    video.removeAttribute("src");
    video.load();
  };

  // kind: "checking" | "offline" | "unpublished" | "unconfigured" | "error" |
  // "processing". Each state keeps its own copy so a player can tell "not
  // published yet" apart from "you are offline" and "this failed to load".
  const showMessage = (kind, text, { retry = null } = {}) => {
    if (document.activeElement === retryBtn && typeof focusLayerElement === "function") focusLayerElement(closeBtn);
    video.hidden = true;
    detachEngine();
    controls.hidden = state.videos.length <= 1;
    if (!state.videos.length) caption.textContent = "";
    message.hidden = false;
    message.dataset.kind = kind;
    messageText.textContent = text;
    retryBtn.hidden = typeof retry !== "function";
    retryBtn.onclick = typeof retry === "function" ? retry : null;
  };

  const showVideo = () => {
    message.hidden = true;
    message.dataset.kind = "";
    video.hidden = false;
    controls.hidden = state.videos.length <= 1;
  };

  const tokenNeedsRefresh = () =>
    !state.token ||
    Date.now() / 1000 >= Number(state.expiresAt || 0) - _PTV_TOKEN_MARGIN_SECONDS;

  const applyOrientation = (portrait) => {
    panel.classList.toggle("ptv-portrait", Boolean(portrait));
  };

  const updateCaption = (row) => {
    const parts = [row.label || `Tutorial ${state.index + 1}`];
    const duration = _ptvFormatDuration(row.durationSeconds);
    if (duration) parts.push(duration);
    if (row.orientation === "portrait") parts.push("Portrait");
    else if (row.orientation === "landscape") parts.push("Landscape");
    caption.textContent = parts.join("  \u2022  ");
  };

  const loadCurrent = async ({ resumeAt = 0, resumePlaying = false } = {}) => {
    const row = state.videos[state.index];
    if (!row) return;
    const seq = ++state.loadSeq;
    state.recoveredMediaError = false;
    state.retriedNetworkError = false;
    showMessage("checking", "Loading tutorial video\u2026");
    applyOrientation(row.orientation === "portrait");
    updateCaption(row);
    select.value = String(state.index);
    prevBtn.disabled = state.index <= 0;
    nextBtn.disabled = state.index >= state.videos.length - 1;

    let playback;
    try {
      playback = await window.playVideos.playback(row.uid);
    } catch (err) {
      if (seq !== state.loadSeq) return;
      showMessage(..._ptvDescribePlaybackError(err), { retry: () => loadCurrent({ resumeAt, resumePlaying }) });
      return;
    }
    if (seq !== state.loadSeq) return;
    state.token = playback.token;
    state.expiresAt = Number(playback.expiresAt) || 0;
    const urls = playback.playback || {};
    video.poster = urls.thumbnail || "";

    try {
      if (!urls.hls) throw new Error("The tutorial playback link is unavailable.");
      if (_ptvSupportsNativeHls(video)) {
        video.src = urls.hls;
      } else {
        const Hls = await _ptvEnsureHlsLib();
        if (seq !== state.loadSeq) return;
        if (!Hls.isSupported()) {
          // Last resort: some engines expose MSE oddly; try native anyway.
          video.src = urls.hls;
        } else {
          const hls = new Hls({ enableWorker: true });
          state.hls = hls;
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (seq !== state.loadSeq || !data?.fatal) return;
            if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) {
              showMessage("error", "This browser cannot play this tutorial's video or audio format. Try another browser.");
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !state.recoveredMediaError) {
              state.recoveredMediaError = true;
              hls.recoverMediaError();
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              if (tokenNeedsRefresh()) {
                loadCurrent({ resumeAt: video.currentTime, resumePlaying: !video.paused });
                return;
              }
              if (!state.retriedNetworkError) {
                state.retriedNetworkError = true;
                hls.startLoad();
                return;
              }
            }
            showMessage(
              navigator.onLine === false ? "offline" : "error",
              navigator.onLine === false
                ? "Tutorial videos stream online-only. Reconnect to the internet and try again."
                : "This tutorial couldn\u2019t load. Check the connection and try again.",
              { retry: () => loadCurrent({ resumeAt: video.currentTime, resumePlaying: true }) },
            );
          });
          hls.loadSource(urls.hls);
          hls.attachMedia(video);
        }
      }
    } catch (err) {
      if (seq !== state.loadSeq) return;
      showMessage(
        navigator.onLine === false ? "offline" : "error",
        navigator.onLine === false
          ? "Tutorial videos stream online-only. Reconnect to the internet and try again."
          : err?.message || "The video player could not start.",
        { retry: () => loadCurrent({ resumeAt, resumePlaying }) },
      );
      return;
    }

    showVideo();
    if (resumeAt > 0) {
      const seekOnce = () => {
        video.removeEventListener("loadedmetadata", seekOnce);
        if (seq === state.loadSeq) video.currentTime = resumeAt;
      };
      video.addEventListener("loadedmetadata", seekOnce);
    }
    if (resumePlaying) {
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") attempt.catch(() => { });
    }
  };

  // Real pixel dimensions beat the recorded orientation hint once known.
  video.addEventListener("loadedmetadata", () => {
    if (video.videoWidth && video.videoHeight) {
      applyOrientation(video.videoHeight > video.videoWidth);
    }
  });
  // Resuming after a long pause can outlive the 6 h token; swap it quietly.
  video.addEventListener("play", () => {
    if (!video.hidden && tokenNeedsRefresh()) {
      loadCurrent({ resumeAt: video.currentTime, resumePlaying: true });
    }
  });
  // Native HLS (Safari) reports token-expiry and network loss here.
  video.addEventListener("error", () => {
    if (video.hidden || !video.currentSrc || state.hls) return;
    if (tokenNeedsRefresh()) {
      loadCurrent({ resumeAt: video.currentTime, resumePlaying: !video.paused });
      return;
    }
    showMessage(
      navigator.onLine === false ? "offline" : "error",
      navigator.onLine === false
        ? "Tutorial videos stream online-only. Reconnect to the internet and try again."
        : "This tutorial couldn\u2019t load. Check the connection and try again.",
      { retry: () => loadCurrent({ resumeAt: video.currentTime, resumePlaying: true }) },
    );
  });

  const showIndex = (i) => {
    if (!state.videos.length) return;
    state.index = Math.max(0, Math.min(i, state.videos.length - 1));
    loadCurrent();
  };

  const close = () => {
    state.loadSeq += 1;
    video.hidden = true;
    detachEngine();
    overlay.classList.remove("visible");
    overlay.hidden = true;
    if (typeof closeLayer === "function") closeLayer(overlay);
  };

  const onKeyNav = (e) => {
    if (e.key === "Escape" && typeof openLayer !== "function") {
      close();
      return;
    }
    if (e.target.closest?.("select, video") || controls.hidden) return;
    if (e.key === "ArrowRight" && !nextBtn.disabled) {
      e.preventDefault();
      showIndex(state.index + 1);
    } else if (e.key === "ArrowLeft" && !prevBtn.disabled) {
      e.preventDefault();
      showIndex(state.index - 1);
    }
  };

  closeBtn.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  prevBtn.addEventListener("click", () => showIndex(state.index - 1));
  nextBtn.addEventListener("click", () => showIndex(state.index + 1));
  select.addEventListener("change", () => showIndex(Number(select.value) || 0));
  overlay.addEventListener("keydown", onKeyNav);

  return {
    overlay,
    panel,
    title,
    select,
    controls,
    video,
    state,
    showMessage,
    showIndex,
    loadCurrent,
    open(returnFocus) {
      const host = document.fullscreenElement || document.body;
      if (overlay.parentElement !== host) host.appendChild(overlay);
      overlay.hidden = false;
      overlay.classList.add("visible");
      if (typeof openLayer === "function") {
        openLayer(overlay, {
          id: "play-tutorial-viewer",
          exclusive: false,
          initialFocus: closeBtn,
          returnFocus,
          scrollElement: panel,
          onEscape: close,
        });
      } else {
        closeBtn.focus();
      }
    },
    close,
  };
}

// Maps a /videos/token or /videos/manifest failure to a distinct player-facing
// state: offline, unpublished (404), unconfigured (503), or load-error.
function _ptvDescribePlaybackError(err) {
  if (navigator.onLine === false || (!err?.status && err instanceof TypeError)) {
    return ["offline", "Tutorial videos stream online-only. Reconnect to the internet and try again."];
  }
  if (err?.status === 404) {
    return ["unpublished", _ptvIsStaff()
      ? "This tutorial video was not found. It may have been removed."
      : "This play\u2019s tutorial isn\u2019t published to players yet. Your coach controls when tutorials go live."];
  }
  if (err?.status === 503) {
    return ["unconfigured", "Tutorial videos aren\u2019t set up for this team yet."];
  }
  return ["error", err?.message || "This tutorial couldn\u2019t load. It may still be processing \u2014 try again in a moment."];
}

// Opens the tutorial viewer for one play. `opts.uid` preselects a specific
// video when the caller already knows which one (play editor, detail panel).
async function openPlayTutorialViewer(play, label, opts = {}) {
  if (!play || typeof window.playVideos === "undefined") return;
  if (!_ptvViewer) _ptvViewer = _ptvBuildViewer();
  const v = _ptvViewer;
  const seq = ++v.state.loadSeq;
  v.title.textContent =
    label ||
    [play.formation, play.protection, play.play].filter(Boolean).join(" ") ||
    "Tutorial videos";
  v.state.play = play;
  v.state.videos = [];
  v.controls.hidden = true;
  v.open(opts.returnFocus);
  v.showMessage("checking", "Checking tutorial videos\u2026");

  if (navigator.onLine === false) {
    v.showMessage(
      "offline",
      "Tutorial videos stream online-only and can\u2019t be saved for offline practice. Reconnect to the internet and try again.",
      { retry: () => openPlayTutorialViewer(play, label, opts) },
    );
    return;
  }

  let rows = [];
  try {
    rows = await window.playVideos.list(play);
  } catch (err) {
    if (seq !== v.state.loadSeq) return;
    v.showMessage(..._ptvDescribePlaybackError(err), {
      retry: () => openPlayTutorialViewer(play, label, opts),
    });
    return;
  }
  if (seq !== v.state.loadSeq) return;

  const ready = (Array.isArray(rows) ? rows : []).filter((row) => row.status === "ready");
  if (!ready.length) {
    const pending = (Array.isArray(rows) ? rows : []).some(
      (row) => row.status === "uploading" || row.status === "processing",
    );
    if (pending) {
      v.showMessage("processing", "A tutorial for this play is still processing \u2014 check back in a few minutes.", {
        retry: () => openPlayTutorialViewer(play, label, opts),
      });
    } else if (_ptvIsStaff()) {
      v.showMessage("unpublished", "No tutorial videos for this play yet. Add one from the play editor.");
    } else {
      v.showMessage("unpublished", "No published tutorial for this play yet. Your coach controls when tutorials go live.");
    }
    return;
  }

  v.state.videos = ready;
  v.controls.hidden = ready.length <= 1;
  v.select.innerHTML = "";
  ready.forEach((row, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    const duration = _ptvFormatDuration(row.durationSeconds);
    opt.textContent = [row.label || `Tutorial ${i + 1}`, duration].filter(Boolean).join(" \u2014 ");
    v.select.appendChild(opt);
  });
  const requested = String(opts.uid || "");
  const startIndex = requested
    ? Math.max(0, ready.findIndex((row) => row.uid === requested))
    : 0;
  v.showIndex(startIndex);
}

function _ptvResolvePlayFromList(source, idx) {
  const n = Number(idx);
  if (!Array.isArray(source) || !Number.isInteger(n)) return null;
  return source[n] || null;
}

function openPlaybookTutorialViewer(idx, trigger) {
  const source =
    typeof filteredPlays !== "undefined" && Array.isArray(filteredPlays)
      ? filteredPlays
      : typeof plays !== "undefined"
        ? plays
        : [];
  const play = _ptvResolvePlayFromList(source, idx);
  if (play) return openPlayTutorialViewer(play, "", { returnFocus: trigger });
}

function openScriptTutorialViewer(idx, trigger) {
  const source = typeof script !== "undefined" && Array.isArray(script) ? script : [];
  const play = _ptvResolvePlayFromList(source, idx);
  if (play) return openPlayTutorialViewer(play, "", { returnFocus: trigger });
}
