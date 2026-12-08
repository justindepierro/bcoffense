/* Bulletin Board tutorials get a current, scoped playback token on demand. */
let _teamStreamTutorialPlayer = null;

function _teamStreamTutorialsHtml(entry, postId = entry.id, messageId = "") {
  if (!entry.tutorials?.length) return "";
  return `<div class="team-stream-tutorials" role="group" aria-label="Tutorial attachments">${entry.tutorials.map((tutorial) => {
    const label = escapeHtml(tutorial.label || "Tutorial video");
    const play = tutorial.playLabel ? `<small>${escapeHtml(tutorial.playLabel)}</small>` : "";
    const arg = escapeAttr(JSON.stringify({ postId, messageId, uid: tutorial.uid }));
    const available = !entry.pending && tutorial.available !== false;
    return `<div class="team-stream-tutorial" data-team-stream-tutorial="${escapeAttr(tutorial.uid)}">
      <div class="team-stream-tutorial-head">
        <span class="team-stream-tutorial-title"><strong>${label}</strong>${play}</span>
        ${available ? `<button type="button" class="btn btn-secondary" data-action="playTeamStreamTutorial" data-arg="${arg}"
          aria-expanded="false"><span data-tutorial-icon>${communicationIcon("player-play")}</span> <span data-tutorial-action>Play video</span></button>` :
          `<small>${entry.pending ? "Tutorial video" : "Video unavailable"}</small>`}
      </div>
      ${available ? '<p class="team-stream-tutorial-status" role="status" hidden></p><div data-tutorial-stage></div>' : ""}
    </div>`;
  }).join("")}</div>`;
}

function _teamStreamTutorialCurrent(player) {
  return _teamStreamTutorialPlayer === player && _teamStreamOwner() === player.owner &&
    player.card.isConnected && player.card.getClientRects().length > 0;
}

function _teamStreamTutorialSetStatus(player, text) {
  player.status.textContent = text;
  player.status.hidden = !text;
}

function _teamStreamTutorialDetach(player) {
  player.load?.abort();
  player.load = null;
  player.sourceReady = false;
  player.engine?.destroy();
  player.engine = null;
  player.video.pause();
  player.video.removeAttribute("src");
  player.video.removeAttribute("poster");
  player.video.load();
}

function _teamStreamStopTutorialPlayback(message = "") {
  const player = _teamStreamTutorialPlayer;
  if (!player) return;
  _teamStreamTutorialPlayer = null;
  _teamStreamTutorialDetach(player);
  player.listeners.abort();
  player.stage.replaceChildren();
  player.button.setAttribute("aria-expanded", "false");
  player.button.querySelector("[data-tutorial-icon]").innerHTML = communicationIcon("player-play");
  player.button.querySelector("[data-tutorial-action]").textContent = "Play video";
  _teamStreamTutorialSetStatus(player, message);
}

function _teamStreamPruneTutorialPlayback() {
  const player = _teamStreamTutorialPlayer;
  if (player && !_teamStreamTutorialCurrent(player)) _teamStreamStopTutorialPlayback();
}

function _teamStreamTutorialExpired(player) {
  return player.expiresAt > 0 && Date.now() / 1000 + 60 >= player.expiresAt;
}

function _teamStreamTutorialError(player) {
  if (!_teamStreamTutorialCurrent(player) || !player.sourceReady) return;
  if (!player.refreshing && _teamStreamTutorialExpired(player)) {
    void _teamStreamLoadTutorial(player, player.lastTime, true);
    return;
  }
  _teamStreamStopTutorialPlayback(navigator.onLine === false
    ? "Reconnect to play this video."
    : "Couldn’t play this video. Tap Play video to try again.");
}

async function _teamStreamLoadTutorial(player, resumeAt = 0, refreshing = false) {
  _teamStreamTutorialDetach(player);
  const load = new AbortController();
  player.load = load;
  player.refreshing = refreshing;
  player.video.hidden = true;
  _teamStreamTutorialSetStatus(player, "Loading video…");
  const current = () => _teamStreamTutorialCurrent(player) && player.load === load;
  const { postId, messageId, uid } = player.target;
  const query = new URLSearchParams({ post: postId, tutorial: uid });
  if (messageId) query.set("message", messageId);
  let data;
  try {
    data = await _teamStreamRead(query, load);
    if (!current()) return;
    if (!data.playback?.hls) throw new Error("Signed video URL is missing.");
    const { video } = player;
    player.expiresAt = Number(data.expiresAt) || 0;
    player.refreshing = refreshing && _teamStreamTutorialExpired(player);
    video.poster = data.playback.thumbnail || "";
    video.addEventListener("loadedmetadata", () => {
      if (!current()) return;
      if (resumeAt > 0) video.currentTime = Math.min(resumeAt, video.duration || resumeAt);
      video.play().catch(() => { /* Mobile browsers may require a tap on native playback controls. */ });
    }, { once: true, signal: load.signal });
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      player.sourceReady = true;
      video.src = data.playback.hls;
    } else {
      const Hls = await loadDeferredHlsEngine();
      if (!current()) return;
      if (!Hls.isSupported()) throw new Error("HLS playback is unavailable.");
      const engine = new Hls({ enableWorker: true });
      player.engine = engine;
      engine.on(Hls.Events.ERROR, (_event, error) => {
        if (current() && error?.fatal) _teamStreamTutorialError(player);
      });
      player.sourceReady = true;
      engine.loadSource(data.playback.hls);
      engine.attachMedia(video);
    }
    video.hidden = false;
    _teamStreamTutorialSetStatus(player, "");
  } catch (error) {
    if (!current()) return;
    const unavailable = error.status === 403 || error.status === 404;
    _teamStreamStopTutorialPlayback(unavailable ? "This video is no longer available." :
      navigator.onLine === false ? "Reconnect to play this video." : "Couldn’t load this video. Tap Play video to try again.");
  }
}

function playTeamStreamTutorial(arg, button) {
  const card = button?.closest(".team-stream-tutorial");
  const owner = _teamStreamOwner();
  if (!card || !owner) return;
  if (_teamStreamTutorialPlayer?.card === card) {
    _teamStreamStopTutorialPlayback();
    return;
  }
  let target;
  try { target = JSON.parse(arg); } catch (_) { return; }
  if (!target?.postId || !target.uid) return;
  _teamStreamStopTutorialPlayback();
  const status = card.querySelector("[role=status]");
  if (navigator.onLine === false) {
    status.textContent = "Reconnect to play this video.";
    status.hidden = false;
    return;
  }
  const stage = card.querySelector("[data-tutorial-stage]");
  const video = document.createElement("video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.hidden = true;
  video.setAttribute("aria-label", card.querySelector("strong").textContent);
  video.setAttribute("controlslist", "nodownload noremoteplayback");
  const listeners = new AbortController();
  const player = { owner, target, card, status, button, stage, video, listeners, lastTime: 0, expiresAt: 0 };
  _teamStreamTutorialPlayer = player;
  const options = { signal: listeners.signal };
  video.addEventListener("error", () => _teamStreamTutorialError(player), options);
  video.addEventListener("timeupdate", () => { if (video.currentTime > 0) player.lastTime = video.currentTime; }, options);
  video.addEventListener("play", () => {
    if (_teamStreamTutorialCurrent(player) && !player.refreshing && _teamStreamTutorialExpired(player)) {
      void _teamStreamLoadTutorial(player, player.lastTime, true);
    }
  }, options);
  stage.append(video);
  button.setAttribute("aria-expanded", "true");
  button.querySelector("[data-tutorial-icon]").innerHTML = communicationIcon("x");
  button.querySelector("[data-tutorial-action]").textContent = "Close video";
  void _teamStreamLoadTutorial(player);
}
