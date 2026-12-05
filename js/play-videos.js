/* play-videos.js — Play tutorial videos (Cloudflare Stream-backed).
   Browser client for the /videos/* Pages Functions. Tutorial videos are long
   (minutes), keep their audio, and can be portrait or landscape. Bytes go
   browser → Stream through a one-time direct-upload URL; this app's server
   only ever handles authorization and D1 pointers.

   Public API (global window.playVideos):
     playVideos.canManage()                  → bool (admin/coach)
     playVideos.mediaIdFor(play)             → permanent play media ID ("" if none)
     await playVideos.list(play)             → tutorial rows (staff: all statuses; players: ready only)
     await playVideos.listForMediaId(mediaId)
     await playVideos.upload(play, file, { label, onProgress }) → uploaded row stub
     await playVideos.remove(uid)            → updated row list for that play
     await playVideos.playback(uid)          → { token, expiresAt, playback: { hls, dash, thumbnail } }
     await playVideos.loadIndex(force)       → Set of media IDs with ready tutorials
     playVideos.hasForPlay(play)             → bool from the cached index
     playVideos.isIndexLoaded()              → bool
     playVideos.warmIndex(onLoaded)          → lazy one-time index warmup
     playVideos.MAX_UPLOAD_BYTES             → basic direct-upload ceiling (200 MB)
*/

(function () {
  // Stream's basic (non-tus) direct creator upload accepts up to 200 MB.
  // Resumable tus uploads for longer recordings are a planned follow-up; see
  // STREAM_TUTORIALS_ROADMAP.md Phase 2.
  const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

  let _indexSet = null;
  let _indexPromise = null;
  let _indexWarmed = false;
  let _warmCallbacks = new Map();

  function canManage() {
    return typeof canEditUser === "function" ? Boolean(canEditUser()) : false;
  }

  function mediaIdFor(play) {
    return typeof getPlayMediaId === "function" ? getPlayMediaId(play) : "";
  }

  function _expectedTeamHeaders() {
    const headers = { Accept: "application/json" };
    const teamId = String(window.getCurrentAuthUser?.()?.teamId || "");
    if (teamId) headers["X-BC-Expected-Team"] = teamId;
    return headers;
  }

  async function _readJson(response, fallbackMessage) {
    let payload = null;
    try { payload = await response.json(); } catch (_err) { payload = null; }
    if (!response.ok || payload?.ok === false) {
      const error = new Error(payload?.error || fallbackMessage);
      error.status = response.status;
      error.code = payload?.code || "";
      throw error;
    }
    return payload;
  }

  async function listForMediaId(mediaId) {
    const id = String(mediaId || "").trim();
    if (!id) return [];
    const response = await fetch(`/videos/manifest?mediaId=${encodeURIComponent(id)}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const payload = await _readJson(response, "Tutorial videos could not be loaded.");
    return Array.isArray(payload.videos) ? payload.videos : [];
  }

  async function list(play) {
    return listForMediaId(mediaIdFor(play));
  }

  function _uploadToStream(uploadURL, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", uploadURL);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && typeof onProgress === "function") {
          onProgress(event.loaded / event.total);
        }
      };
      xhr.onerror = () => reject(new Error("The video upload failed. Check the connection and try again."));
      xhr.onabort = () => reject(new Error("The video upload was cancelled."));
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`The video upload was rejected (HTTP ${xhr.status}). Keep the original file and try again.`));
      };
      const form = new FormData();
      form.append("file", file);
      xhr.send(form);
    });
  }

  // Uploads one tutorial video for a play. The pointer row exists (status
  // `uploading`) as soon as the URL is minted; Stream's webhook advances it to
  // `ready` after transcoding, so the caller should re-list to observe status.
  async function upload(play, file, opts = {}) {
    if (!canManage()) throw new Error("Only coaches can add tutorial videos.");
    const mediaId = mediaIdFor(play);
    if (!mediaId) throw new Error("This play needs a stable media ID before a tutorial can be attached. Save the play first.");
    if (!file || !file.size) throw new Error("Choose a video file to upload.");
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error(`This recording is ${(file.size / (1024 * 1024)).toFixed(0)} MB; tutorials currently upload up to 200 MB. Trim or re-record at a lower resolution.`);
    }

    const response = await fetch("/videos/upload-url", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { ..._expectedTeamHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId, label: String(opts.label || "").trim() }),
    });
    const minted = await _readJson(response, "A tutorial upload could not be started.");
    await _uploadToStream(minted.uploadURL, file, opts.onProgress);
    return { uid: minted.uid, mediaId, status: "processing" };
  }

  async function remove(uid) {
    if (!canManage()) throw new Error("Only coaches can remove tutorial videos.");
    const id = String(uid || "").trim();
    if (!id) throw new Error("A video UID is required.");
    const response = await fetch(`/videos/manifest?uid=${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
      headers: _expectedTeamHeaders(),
    });
    const payload = await _readJson(response, "The tutorial video could not be removed.");
    return Array.isArray(payload.videos) ? payload.videos : [];
  }

  async function playback(uid) {
    const id = String(uid || "").trim();
    if (!id) throw new Error("A video UID is required.");
    const response = await fetch(`/videos/token?uid=${encodeURIComponent(id)}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    return _readJson(response, "Tutorial playback is unavailable right now.");
  }

  async function _requestIndex() {
    const response = await fetch("/videos/manifest", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const payload = await _readJson(response, "The tutorial index could not be loaded.");
    return new Set(Array.isArray(payload.mediaIds) ? payload.mediaIds : []);
  }

  async function loadIndex(force) {
    if (_indexPromise && !force) return _indexPromise;
    _indexPromise = (async () => {
      try {
        _indexSet = await _requestIndex();
      } catch (error) {
        // A 503 means Stream secrets are not configured yet; stay quiet and
        // badge nothing rather than warning on every playbook render.
        if (error?.status !== 503) console.warn("Tutorial index could not be loaded:", error);
        _indexSet = _indexSet || new Set();
      }
      return _indexSet;
    })();
    return _indexPromise;
  }

  function isIndexLoaded() {
    return _indexSet instanceof Set;
  }

  function hasForPlay(play) {
    if (!_indexSet) return false;
    const mediaId = mediaIdFor(play);
    return Boolean(mediaId && _indexSet.has(mediaId));
  }

  // Lazy one-time index warmup shared by media-aware surfaces (playbook,
  // script, presentation). Each caller registers one `onLoaded` under its
  // `key` (re-renders before the index lands replace, never stack); callbacks
  // run only when a non-empty index arrives after callers first rendered
  // without one.
  function warmIndex(onLoaded, key = "default") {
    if (isIndexLoaded()) return false;
    if (typeof onLoaded === "function") _warmCallbacks.set(key, onLoaded);
    if (_indexWarmed) return true;
    if (typeof whenAuthReady !== "function") return false;
    _indexWarmed = true;
    whenAuthReady()
      .then(() => loadIndex())
      .then((set) => {
        const callbacks = Array.from(_warmCallbacks.values());
        _warmCallbacks = new Map();
        if (set && set.size) {
          callbacks.forEach((cb) => {
            try { cb(); } catch (err) { console.warn("Tutorial index callback failed:", err); }
          });
        }
      })
      .catch(() => { _warmCallbacks = new Map(); });
    return true;
  }

  function invalidateIndex() {
    _indexSet = null;
    _indexPromise = null;
    _indexWarmed = false;
    _warmCallbacks = new Map();
  }

  window.playVideos = {
    canManage,
    mediaIdFor,
    list,
    listForMediaId,
    upload,
    remove,
    playback,
    loadIndex,
    isIndexLoaded,
    hasForPlay,
    warmIndex,
    invalidateIndex,
    MAX_UPLOAD_BYTES,
  };
})();
