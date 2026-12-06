/* Coach-reviewed folder matching. Files stay on this device until confirmed. */
const _pbMediaBatchSize = 20;
let _pbMediaCleanup = null;

function _pbMediaNormalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function _pbMediaCall(play) {
  return [
    play.formation, play.formTag1, play.formTag2, play.under, play.back,
    play.shift, play.motion, play.protection, play.lineCall,
    play.play, play.playTag1, play.playTag2,
  ].filter(Boolean).join(" ");
}

function _pbMediaFingerprint(play) {
  return JSON.stringify([play.id, playClips.sigForPlay(play), _pbMediaCall(play), play.oneWord]);
}

function _pbMediaRankFile(name, playbook) {
  const normalized = _pbMediaNormalize(name.replace(/\.[^.]+$/, ""));
  if (!normalized) return [];
  const tokens = new Set(normalized.split(" "));
  return playbook.map((play) => {
    const calls = [_pbMediaCall(play), play.oneWord].filter(Boolean).map(_pbMediaNormalize);
    const exact = calls.includes(normalized);
    const call = _pbMediaNormalize(_pbMediaCall(play));
    const callTokens = new Set(call.split(" ").filter(Boolean));
    const shared = [...tokens].filter((token) => callTokens.has(token)).length;
    const score = exact ? 1 : shared / Math.max(tokens.size, callTokens.size, 1);
    return { play, score, exact };
  }).filter((match) => match.score >= 0.5)
    .sort((a, b) => b.score - a.score || _pbMediaCall(a.play).localeCompare(_pbMediaCall(b.play)))
    .slice(0, 5);
}

function _pbMediaContext() {
  const user = getCurrentAuthUser();
  return {
    actor: user?.d1UserId || user?.username || "",
    team: user?.teamId || "",
    origin: mediaUploadOutbox.captureOriginEvidence(),
  };
}

function _pbMediaAssertCurrent(state) {
  const current = _pbMediaContext();
  const sameOrigin = (current.origin === null && state.context.origin === null) ||
    mediaUploadOutbox.sameOriginEvidence(current.origin, state.context.origin);
  if (_pbMediaCleanup !== state || current.actor !== state.context.actor ||
      current.team !== state.context.team || !sameOrigin) {
    throw new Error("The account, team, or season changed. Reopen Media Cleanup before attaching files.");
  }
}

async function _pbMediaReadIndex(url, field, headers = {}) {
  const response = await fetch(url, {
    credentials: "same-origin", cache: "no-store",
    headers: { Accept: "application/json", ...headers },
  });
  if (!response.ok) throw new Error(`Media availability could not be checked (HTTP ${response.status}).`);
  const data = await response.json();
  if (data.ok !== true || !Array.isArray(data[field]) || data[field].some((value) => typeof value !== "string")) {
    throw new Error("The media index returned an invalid response.");
  }
  return new Set(data[field]);
}

async function _pbMediaScan(state) {
  await playImages.ready();
  await playImages.checkRemoteForPlays(state.plays, { fresh: true });
  _pbMediaAssertCurrent(state);
  const indexes = await Promise.allSettled([
    _pbMediaReadIndex("/clips/sigs?readiness=1", "sigs", {
      "X-BC-Readiness-Team": encodeURIComponent(state.context.team),
    }),
    _pbMediaReadIndex("/videos/manifest", "mediaIds"),
  ]);
  _pbMediaAssertCurrent(state);
  indexes.forEach((result) => {
    if (result.status === "rejected") console.warn("Media Cleanup availability check failed:", result.reason);
  });
  state.availability = new Map(state.plays.map((play) => {
    const remote = playImages.getCachedRemoteManifestForPlay(play);
    const local = playImages.hasDisplayForPlayFast(play);
    const image = local || (remote?.published && remote.available !== false) ? "has" :
      ["unpublished", "unavailable"].includes(remote?.status) ? "missing" : "unknown";
    const clip = indexes[0].status === "fulfilled"
      ? indexes[0].value.has(playClips.sigForPlay(play)) : null;
    const tutorial = indexes[1].status === "fulfilled"
      ? indexes[1].value.has(playVideos.mediaIdFor(play)) : null;
    const video = clip || tutorial ? "has" : clip === false && tutorial === false ? "missing" : "unknown";
    return [play.id, { image, video }];
  }));
  state.notice = indexes.some((result) => result.status === "rejected")
    ? "Some video availability could not be verified. Unknown does not mean missing."
    : "Availability checked. Video means a game clip or a ready tutorial.";
}

async function openPlaybookMediaCleanup() {
  const user = getCurrentAuthUser();
  if (!user || user.role === "player") {
    showToast("Coach access is required for Media Cleanup.", { type: "error" });
    return;
  }
  if (!plays.length) {
    showToast("Load a playbook before opening Media Cleanup.", { type: "error" });
    return;
  }
  if (_pbMediaCleanup) return;
  const overlay = document.createElement("div");
  overlay.id = "playbookMediaCleanupOverlay";
  overlay.className = "custom-modal-overlay visible";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "pbMediaTitle");
  overlay.innerHTML = `
    <div class="custom-modal pb-media-modal">
      <div class="custom-modal-header">
        <h3 id="pbMediaTitle">Media Cleanup</h3>
        <button class="btn btn-sm" data-action="closePlaybookMediaCleanup" aria-label="Close">Close</button>
      </div>
      <div class="custom-modal-body">
        <p>Review image and video coverage, then match a folder of diagrams to plays.
          Files are matched by filename, not by reading the diagram. Existing images are never replaced.</p>
        <div class="pb-media-controls">
          <label>Image <select id="pbMediaImageFilter" data-onchange="renderPlaybookMediaCleanup">
            <option value="all">All</option><option value="has">Has image</option>
            <option value="missing">Missing image</option><option value="unknown">Unknown</option>
          </select></label>
          <label>Video <select id="pbMediaVideoFilter" data-onchange="renderPlaybookMediaCleanup">
            <option value="all">All</option><option value="has">Has video</option>
            <option value="missing">Missing video</option><option value="unknown">Unknown</option>
          </select></label>
          <label><input id="pbMediaFiltered" type="checkbox" data-onchange="renderPlaybookMediaCleanup"> Only filtered plays</label>
          <button class="btn btn-sm" data-action="refreshPlaybookMediaCleanup">Refresh availability</button>
        </div>
        <p id="pbMediaStatus" role="status">Checking availability…</p>
        <div id="pbMediaCoverage" class="pb-media-coverage"></div>
        <div class="pb-media-controls">
          <button class="btn btn-secondary" data-action="triggerClick" data-target="pbMediaFolder">Choose image folder</button>
          <input type="file" id="pbMediaFolder" webkitdirectory multiple hidden
            data-onchange="selectPlaybookMediaFiles" data-pass="event">
          <button class="btn btn-secondary" data-action="triggerClick" data-target="pbMediaFiles">Choose image files</button>
          <input type="file" id="pbMediaFiles" accept="image/png,image/jpeg,image/webp" multiple hidden
            data-onchange="selectPlaybookMediaFiles" data-pass="event">
        </div>
        <p>PNG, JPEG, and WebP. Review up to ${_pbMediaBatchSize} files at a time.
          Exact names are suggested; ambiguous matches require choosing a play.
          Check each attachment you approve.</p>
        <div id="pbMediaMatches"></div>
      </div>
      <div class="custom-modal-actions">
        <button class="btn btn-secondary" data-action="changePlaybookMediaBatch" data-arg="-1">Previous batch</button>
        <button class="btn btn-secondary" data-action="changePlaybookMediaBatch" data-arg="1">Next batch</button>
        <button class="btn btn-primary" id="pbMediaApply" data-action="applyPlaybookMediaBatch">Attach checked images</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const state = _pbMediaCleanup = {
    overlay, context: _pbMediaContext(), plays: [...plays],
    filteredIds: new Set(filteredPlays.map((play) => play.id)),
    fingerprints: new Map(plays.map((play) => [play.id, _pbMediaFingerprint(play)])),
    availability: new Map(), entries: [], page: 0, busy: false,
    notice: "Checking availability…", urls: [],
  };
  openLayer(overlay, { id: overlay.id, blocking: true, scrollElement: overlay, onEscape: closePlaybookMediaCleanup });
  await refreshPlaybookMediaCleanup();
  if (_pbMediaCleanup === state) overlay.querySelector("#pbMediaImageFilter").focus();
}

function closePlaybookMediaCleanup() {
  const state = _pbMediaCleanup;
  if (!state) return;
  if (state.busy) {
    showToast("Wait for the current media operation to finish before closing.", { type: "warning" });
    return;
  }
  state.urls.forEach((url) => URL.revokeObjectURL(url));
  closeLayer(state.overlay.id);
  state.overlay.remove();
  _pbMediaCleanup = null;
}

async function refreshPlaybookMediaCleanup() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  state.busy = true;
  renderPlaybookMediaCleanup();
  try {
    await _pbMediaScan(state);
  } catch (error) {
    console.error("Media Cleanup scan failed:", error);
    state.notice = error.message;
    showToast(error.message, { type: "error" });
  } finally {
    state.busy = false;
    if (_pbMediaCleanup === state) renderPlaybookMediaCleanup();
  }
}

function _pbMediaVisiblePlays(state) {
  const image = state.overlay.querySelector("#pbMediaImageFilter").value;
  const video = state.overlay.querySelector("#pbMediaVideoFilter").value;
  const filtered = state.overlay.querySelector("#pbMediaFiltered").checked;
  return state.plays.filter((play) => {
    const status = state.availability.get(play.id) || { image: "unknown", video: "unknown" };
    return (!filtered || state.filteredIds.has(play.id)) &&
      (image === "all" || status.image === image) && (video === "all" || status.video === video);
  });
}

function renderPlaybookMediaCleanup() {
  const state = _pbMediaCleanup;
  if (!state) return;
  const visible = _pbMediaVisiblePlays(state);
  state.overlay.querySelector("#pbMediaStatus").textContent = state.busy ? "Working… Keep this tab open." : state.notice;
  state.overlay.querySelector("#pbMediaCoverage").innerHTML = `<p>${visible.length} of ${state.plays.length} plays shown</p>` +
    visible.map((play) => {
      const status = state.availability.get(play.id) || { image: "unknown", video: "unknown" };
      return `<div class="pb-media-coverage-row"><strong>${escapeHtml(_pbMediaCall(play) || play.oneWord || "Unnamed play")}</strong>
        <span>${status.image === "unknown" ? "Image unknown" : status.image === "has" ? "Has image" : "Missing image"} ·
          ${status.video === "unknown" ? "Video unknown" : status.video === "has" ? "Has video" : "Missing video"}</span></div>`;
    }).join("");
  state.urls.forEach((url) => URL.revokeObjectURL(url));
  state.urls = [];
  const start = state.page * _pbMediaBatchSize;
  state.overlay.querySelector("#pbMediaMatches").innerHTML = state.entries.length
    ? `<p>Files ${start + 1}–${Math.min(start + _pbMediaBatchSize, state.entries.length)} of ${state.entries.length}</p>` +
      state.entries.slice(start, start + _pbMediaBatchSize).map((entry, offset) => {
        const index = start + offset;
        const url = URL.createObjectURL(entry.file);
        state.urls.push(url);
        const selectedPlay = state.plays.find((play) => play.id === entry.playId);
        const choices = selectedPlay && !visible.includes(selectedPlay) ? [...visible, selectedPlay] : [...visible];
        return `<div class="pb-media-match" data-media-entry="${index}">
          <img src="${escapeHtml(url)}" alt="Preview of ${escapeHtml(entry.file.name)}">
          <div><strong>${escapeHtml(entry.file.webkitRelativePath || entry.file.name)}</strong>
            <p>${escapeHtml(entry.result || (entry.candidates.filter((candidate) => candidate.exact).length > 1 ?
              "Multiple exact matches; choose a play" : entry.candidates[0]?.exact ? "Exact filename match" : "Review suggested matches"))}</p>
            <select aria-label="Play for ${escapeHtml(entry.file.name)}" data-onchange="choosePlaybookMediaMatch" data-pass="event">
              <option value="">Choose a play / leave unmatched</option>
              ${choices.sort((a, b) => {
                const rank = (play) => {
                  const index = entry.candidates.findIndex((match) => match.play.id === play.id);
                  return index < 0 ? Infinity : index;
                };
                return rank(a) - rank(b) || _pbMediaCall(a).localeCompare(_pbMediaCall(b));
              }).map((play) => {
                const candidate = entry.candidates.find((match) => match.play.id === play.id);
                return `<option value="${escapeHtml(play.id)}" ${entry.playId === play.id ? "selected" : ""}>
                  ${escapeHtml(_pbMediaCall(play) || play.oneWord || "Unnamed play")}${candidate ? ` (${candidate.exact ? "exact" : `${Math.round(candidate.score * 100)}% filename overlap`})` : ""}${!visible.includes(play) ? " (outside current filters)" : ""}</option>`;
              }).join("")}
            </select>
            <label><input type="checkbox" data-onchange="approvePlaybookMediaMatch" data-pass="event"
              ${entry.approved ? "checked" : ""} ${entry.done || state.busy ? "disabled" : ""}> Approve attachment</label>
          </div>
        </div>`;
      }).join("") : "";
  state.overlay.querySelectorAll("button, select, input").forEach((control) => {
    const row = control.closest("[data-media-entry]");
    control.disabled = state.busy || Boolean(row && state.entries[Number(row.dataset.mediaEntry)].done);
  });
  state.overlay.querySelector('[data-arg="-1"]').disabled = state.busy || state.page === 0;
  state.overlay.querySelector('[data-arg="1"]').disabled = state.busy || start + _pbMediaBatchSize >= state.entries.length;
}

function selectPlaybookMediaFiles(event) {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const files = [...event.target.files];
  event.target.value = "";
  const images = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file.name));
  const eligible = _pbMediaVisiblePlays(state);
  state.entries = images.map((file) => {
    const candidates = _pbMediaRankFile(file.name, eligible);
    const exact = candidates.filter((candidate) => candidate.exact);
    return {
      file, candidates, playId: exact.length === 1 ? exact[0].play.id : "",
      approved: false, done: false, result: "",
    };
  });
  state.page = 0;
  state.notice = `${images.length} images ready for review; ${files.length - images.length} non-image files ignored.`;
  renderPlaybookMediaCleanup();
}

function choosePlaybookMediaMatch(event) {
  const entry = _pbMediaCleanup?.entries[Number(event.target.closest("[data-media-entry]").dataset.mediaEntry)];
  if (entry) {
    entry.playId = event.target.value;
    entry.approved = false;
    event.target.closest("[data-media-entry]").querySelector("input").checked = false;
  }
}

function approvePlaybookMediaMatch(event) {
  const entry = _pbMediaCleanup?.entries[Number(event.target.closest("[data-media-entry]").dataset.mediaEntry)];
  if (entry) entry.approved = event.target.checked;
}

function changePlaybookMediaBatch(delta) {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  state.page = Math.max(0, Math.min(Math.ceil(state.entries.length / _pbMediaBatchSize) - 1, state.page + Number(delta)));
  renderPlaybookMediaCleanup();
}

async function applyPlaybookMediaBatch() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const batch = state.entries.slice(state.page * _pbMediaBatchSize, (state.page + 1) * _pbMediaBatchSize)
    .filter((entry) => entry.approved && !entry.done);
  if (!batch.length) {
    showToast("Check the images you want to attach in this batch.", { type: "warning" });
    return;
  }
  if (batch.some((entry) => !entry.playId) || new Set(batch.map((entry) => entry.playId)).size !== batch.length) {
    showToast("Choose a different play for every checked image. Duplicate targets cannot be attached in one batch.", { type: "error" });
    return;
  }
  if (!await showConfirm(`Attach ${batch.length} reviewed images? Existing diagrams will be skipped.`, { title: "Attach batch" })) return;
  state.busy = true;
  renderPlaybookMediaCleanup();
  try {
    _pbMediaAssertCurrent(state);
    for (const entry of batch) {
      _pbMediaAssertCurrent(state);
      const original = state.plays.find((play) => play.id === entry.playId);
      const play = plays.find((item) => item.id === entry.playId);
      try {
        if (!play || play !== original || _pbMediaFingerprint(play) !== state.fingerprints.get(play.id)) {
          throw new Error("This play changed since review. Reopen Media Cleanup.");
        }
        await workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
          const remote = await playImages.checkRemoteForPlay(play, { fresh: true });
          assertReady();
          _pbMediaAssertCurrent(state);
          if (playImages.hasDisplayForPlayFast(play) || remote.published) {
            entry.result = "Skipped: this play already has an image.";
            entry.approved = false;
            return;
          }
          if (remote.status !== "unpublished") throw new Error("Could not verify that this play has no cloud image. Retry when online.");
          const evidence = mediaUploadOutbox.captureDiagramContextEvidence();
          if (!evidence?.originEvidence) throw new Error("The workspace season is not verified. Save or refresh the team workspace before attaching images.");
          const blob = await playImages.compress(entry.file, { maxDim: 2400, quality: 0.92 });
          assertReady();
          _pbMediaAssertCurrent(state);
          if (plays.find((item) => item.id === play.id) !== play ||
              _pbMediaFingerprint(play) !== state.fingerprints.get(play.id)) {
            throw new Error("This play changed while preparing its image. Reopen Media Cleanup.");
          }
          if (playImages.hasDisplayForPlayFast(play)) {
            entry.result = "Skipped: this play already has an image.";
            entry.approved = false;
            return;
          }
          if (!await playImages.set(playClips.sigForPlay(play), blob)) throw new Error("The diagram could not be saved locally.");
          entry.done = true;
          entry.approved = false;
          entry.result = "Saved locally; cloud upload not yet confirmed.";
          state.availability.set(play.id, { ...state.availability.get(play.id), image: "has" });
          const result = await playImages.pushRemote(play, blob, {
            originEvidence: evidence.originEvidence,
            workspaceRevisionEvidence: evidence.workspaceRevisionEvidence,
            createOnly: true,
          });
          assertReady();
          _pbMediaAssertCurrent(state);
          entry.done = true;
          entry.approved = false;
          entry.result = result.blocked ? `Saved locally; review required: ${result.error}` :
            result.ok ? (result.queued ? "Saved locally; cloud upload queued." : "Attached and uploaded.") :
              `Saved locally; cloud upload failed: ${result.error || "Unknown error"}`;
          if (!result.ok) console.warn("Media Cleanup diagram upload needs attention:", result);
          state.availability.set(play.id, { ...state.availability.get(play.id), image: "has" });
        });
      } catch (error) {
        console.error("Media Cleanup attachment failed:", error);
        entry.result = `${entry.done ? "Saved locally; cloud upload not confirmed" : "Not confirmed"}: ${error.message}`;
        entry.approved = false;
        _pbMediaAssertCurrent(state);
      }
    }
    state.notice = "Batch finished. Review each result; skipped and failed files remain available.";
  } catch (error) {
    console.error("Media Cleanup batch stopped:", error);
    state.notice = error.message;
    showToast(error.message, { type: "error" });
  } finally {
    state.busy = false;
    renderPlaybookMediaCleanup();
  }
}
