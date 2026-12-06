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

function _pbMediaSetFeedback(state, message, type = "error") {
  state.feedback = { message, type };
  const feedback = state.overlay.querySelector("#pbMediaFeedback");
  feedback.hidden = !message;
  feedback.className = `pb-media-feedback pb-media-feedback-${type}`;
  feedback.textContent = message;
}

function _pbMediaUpdateSummary(state) {
  const approved = state.entries.filter((entry) => entry.approved && !entry.done).length;
  const unmatched = state.entries.filter((entry) => !entry.playId && !entry.done).length;
  const counts = { uploaded: 0, queued: 0, skipped: 0, error: 0 };
  state.entries.forEach((entry) => {
    if (Object.hasOwn(counts, entry.resultKind)) counts[entry.resultKind] += 1;
  });
  state.overlay.querySelector("#pbMediaSummary").textContent = state.entries.length
    ? `${state.entries.length} files · ${approved} approved · ${unmatched} need a play · ${counts.uploaded} uploaded · ${counts.queued} queued · ${counts.skipped} skipped · ${counts.error} need attention`
    : "Choose a folder or image files to begin. Nothing uploads until you approve it.";
  state.overlay.querySelector("#pbMediaApply").textContent = approved > _pbMediaBatchSize
    ? `Attach next ${_pbMediaBatchSize} approved (${approved} total)`
    : `Attach approved images (${approved})`;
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
  const errors = indexes.flatMap((result, index) => result.status === "rejected"
    ? [`${index === 0 ? "Game clips" : "Tutorial videos"}: ${result.reason.message}`] : []);
  if (!state.context.origin) errors.push("The workspace season is not verified. You can review files, but attachments are blocked until you save or refresh the team workspace.");
  _pbMediaSetFeedback(state, errors.join(" "), "warning");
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
      <div id="pbMediaFeedback" class="pb-media-feedback" role="alert" hidden></div>
      <p id="pbMediaSummary" class="pb-media-summary" role="status"></p>
      <div class="custom-modal-body">
        <button class="btn btn-sm" id="pbMediaCoverageToggle" data-action="togglePlaybookMediaCoverage" aria-expanded="true">Hide play coverage</button>
        <div id="pbMediaCoverageSection">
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
        </div>
        <h4>Diagram files</h4>
        <div class="pb-media-controls">
          <button class="btn btn-secondary" data-action="triggerClick" data-target="pbMediaFolder">Choose image folder</button>
          <input type="file" id="pbMediaFolder" webkitdirectory multiple hidden
            data-onchange="selectPlaybookMediaFiles" data-pass="event">
          <button class="btn btn-secondary" data-action="triggerClick" data-target="pbMediaFiles">Choose image files</button>
          <input type="file" id="pbMediaFiles" accept="image/png,image/jpeg,image/webp" multiple hidden
            data-onchange="selectPlaybookMediaFiles" data-pass="event">
        </div>
        <p>Scroll all files below. Choose a play and check Approve attachment.
          Files are matched by filename, not by reading the diagram. Existing images are never replaced.</p>
        <div class="pb-media-controls">
          <button class="btn btn-sm" id="pbMediaApproveExact" data-action="approvePlaybookMediaExactMatches">Approve exact matches without images</button>
          <span>Upload up to ${_pbMediaBatchSize} approved images per action.</span>
        </div>
        <div id="pbMediaMatches"></div>
      </div>
      <div class="custom-modal-actions">
        <button class="btn btn-secondary" data-action="openWorkspaceSyncDetails">View upload queue</button>
        <button class="btn btn-primary" id="pbMediaApply" data-action="applyPlaybookMediaBatch">Attach checked images</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const state = _pbMediaCleanup = {
    overlay, context: _pbMediaContext(), plays: [...plays],
    filteredIds: new Set(filteredPlays.map((play) => play.id)),
    fingerprints: new Map(plays.map((play) => [play.id, _pbMediaFingerprint(play)])),
    availability: new Map(), entries: [], busy: false,
    notice: "Checking availability…", feedback: { message: "", type: "error" }, progress: "", showCoverage: true,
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
  state.entries.forEach((entry) => URL.revokeObjectURL(entry.url));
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
    _pbMediaSetFeedback(state, error.message);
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
  const body = state.overlay.querySelector(".custom-modal-body");
  const scrollTop = body.scrollTop;
  const visible = _pbMediaVisiblePlays(state);
  state.overlay.querySelector("#pbMediaCoverageSection").hidden = !state.showCoverage;
  const coverageToggle = state.overlay.querySelector("#pbMediaCoverageToggle");
  coverageToggle.textContent = state.showCoverage ? "Hide play coverage" : `Show play coverage (${visible.length} plays)`;
  coverageToggle.setAttribute("aria-expanded", String(state.showCoverage));
  state.overlay.querySelector("#pbMediaStatus").textContent = state.busy
    ? `${state.progress || "Checking availability…"} Keep this tab open.` : state.notice;
  state.overlay.querySelector("#pbMediaCoverage").innerHTML = `<p>${visible.length} of ${state.plays.length} plays shown</p>` +
    visible.map((play) => {
      const status = state.availability.get(play.id) || { image: "unknown", video: "unknown" };
      return `<div class="pb-media-coverage-row"><strong>${escapeHtml(_pbMediaCall(play) || play.oneWord || "Unnamed play")}</strong>
        <span>${status.image === "unknown" ? "Image unknown" : status.image === "has" ? "Has image" : "Missing image"} ·
          ${status.video === "unknown" ? "Video unknown" : status.video === "has" ? "Has video" : "Missing video"}</span></div>`;
    }).join("");
  state.overlay.querySelector("#pbMediaMatches").innerHTML = state.entries.length
    ? state.entries.map((entry, index) => {
        const selectedPlay = state.plays.find((play) => play.id === entry.playId);
        const choices = entry.candidates.map((candidate) => candidate.play).filter((play) => visible.includes(play));
        if (selectedPlay && !choices.includes(selectedPlay)) choices.push(selectedPlay);
        const existing = selectedPlay && state.availability.get(selectedPlay.id)?.image === "has";
        const exact = entry.candidates.filter((candidate) => candidate.exact);
        const label = entry.resultKind === "uploaded" ? "Uploaded" : entry.resultKind === "queued" ? "Queued for upload" :
          entry.resultKind === "error" ? "Needs attention" : entry.resultKind === "skipped" || existing ? "Already has image" :
            entry.done ? "Saved locally" : entry.approved ? "Approved" : exact.length > 1 ? "Choose a match" :
              entry.playId ? "Review match" : "Choose a play";
        return `<div class="pb-media-match pb-media-match-${entry.resultKind || "review"}" data-media-entry="${index}">
          <img src="${escapeHtml(entry.url)}" loading="lazy" alt="Preview of ${escapeHtml(entry.file.name)}">
          <div><strong>${escapeHtml(entry.file.webkitRelativePath || entry.file.name)}</strong>
            <span class="pb-media-file-status">${label}</span>
            <p>${escapeHtml(entry.result || (entry.candidates.filter((candidate) => candidate.exact).length > 1 ?
              "Multiple exact matches; choose a play" : entry.candidates[0]?.exact ? "Exact filename match" :
                entry.candidates.length ? "Review suggested matches" : "No filename match. Browse plays to choose a target."))}</p>
            <select aria-label="Play for ${escapeHtml(entry.file.name)}" data-onchange="choosePlaybookMediaMatch" data-pass="event">
              <option value="">Choose a play / leave unmatched</option>
              ${choices.map((play) => {
                const candidate = entry.candidates.find((match) => match.play.id === play.id);
                return `<option value="${escapeHtml(play.id)}" ${entry.playId === play.id ? "selected" : ""}>
                  ${escapeHtml(_pbMediaCall(play) || play.oneWord || "Unnamed play")}${candidate ? ` (${candidate.exact ? "exact" : `${Math.round(candidate.score * 100)}% filename overlap`})` : ""}${!visible.includes(play) ? " (outside current filters)" : ""}</option>`;
              }).join("")}
              <option value="__browse__">Browse all matching plays…</option>
            </select>
            <label><input type="checkbox" data-onchange="approvePlaybookMediaMatch" data-pass="event"
              ${entry.approved ? "checked" : ""} ${entry.done || state.busy ? "disabled" : ""}> Approve attachment</label>
          </div>
        </div>`;
      }).join("") : `<p class="pb-media-empty">No files selected. PNG, JPEG, and WebP are supported.</p>`;
  state.overlay.querySelectorAll("button, select, input").forEach((control) => {
    const row = control.closest("[data-media-entry]");
    control.disabled = state.busy || Boolean(row && state.entries[Number(row.dataset.mediaEntry)].done);
  });
  _pbMediaUpdateSummary(state);
  if (state.busy) state.overlay.querySelector("#pbMediaSummary").textContent =
    `${state.progress || "Checking availability…"} Keep this tab open.`;
  _pbMediaSetFeedback(state, state.feedback.message, state.feedback.type);
  body.scrollTop = scrollTop;
}

function togglePlaybookMediaCoverage() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  state.showCoverage = !state.showCoverage;
  renderPlaybookMediaCleanup();
}

function selectPlaybookMediaFiles(event) {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const files = [...event.target.files];
  event.target.value = "";
  const images = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file.name));
  const eligible = _pbMediaVisiblePlays(state);
  state.entries.forEach((entry) => URL.revokeObjectURL(entry.url));
  state.entries = images.map((file) => {
    const candidates = _pbMediaRankFile(file.name, eligible);
    const exact = candidates.filter((candidate) => candidate.exact);
    return {
      file, url: URL.createObjectURL(file), candidates, playId: exact.length === 1 ? exact[0].play.id : "",
      approved: false, done: false, result: "", resultKind: "",
    };
  });
  state.notice = `${images.length} images ready for review; ${files.length - images.length} non-image files ignored.`;
  state.showCoverage = images.length === 0;
  _pbMediaSetFeedback(state, images.length ? "" : "No supported images found. Choose PNG, JPEG, or WebP files.", "warning");
  renderPlaybookMediaCleanup();
}

async function choosePlaybookMediaMatch(event) {
  const state = _pbMediaCleanup;
  const row = event.target.closest("[data-media-entry]");
  const entry = state?.entries[Number(row.dataset.mediaEntry)];
  if (entry) {
    let id = event.target.value;
    if (id === "__browse__") {
      const visible = _pbMediaVisiblePlays(state);
      if (!visible.length) {
        _pbMediaSetFeedback(state, "No plays match the current coverage filters. Show play coverage and clear those filters before choosing a play.");
        event.target.value = entry.playId;
        return;
      }
      id = await showListPicker("Choose the play this diagram belongs to.", visible.map((play) => ({
        value: play.id, label: _pbMediaCall(play) || play.oneWord || "Unnamed play",
      })), { title: "Choose diagram play" });
      if (_pbMediaCleanup !== state) return;
      if (id === null) { event.target.value = entry.playId; return; }
    }
    entry.playId = id;
    entry.approved = false;
    entry.result = "";
    entry.resultKind = "";
    _pbMediaSetFeedback(state, "");
    renderPlaybookMediaCleanup();
    state.overlay.querySelector(`[data-media-entry="${row.dataset.mediaEntry}"] select`).focus({ preventScroll: true });
  }
}

function approvePlaybookMediaMatch(event) {
  const entry = _pbMediaCleanup?.entries[Number(event.target.closest("[data-media-entry]").dataset.mediaEntry)];
  if (entry) {
    entry.approved = event.target.checked;
    _pbMediaSetFeedback(_pbMediaCleanup, "");
    _pbMediaUpdateSummary(_pbMediaCleanup);
    event.target.closest("[data-media-entry]").querySelector(".pb-media-file-status").textContent =
      entry.approved ? "Approved" : "Review match";
  }
}

function approvePlaybookMediaExactMatches() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  let approved = 0;
  const visible = new Set(_pbMediaVisiblePlays(state).map((play) => play.id));
  const targets = new Set(state.entries.filter((entry) => entry.approved).map((entry) => entry.playId));
  state.entries.forEach((entry) => {
    const exact = entry.candidates.filter((candidate) => candidate.exact);
    if (entry.done || entry.resultKind === "error" || exact.length !== 1 ||
        entry.playId !== exact[0].play.id || !visible.has(entry.playId) || targets.has(entry.playId) ||
        state.availability.get(entry.playId)?.image !== "missing") return;
    entry.approved = true;
    targets.add(entry.playId);
    approved += 1;
  });
  _pbMediaSetFeedback(state, approved ? "" : "No new unique exact matches without images are available. Choose a play and approve individual files.", "warning");
  renderPlaybookMediaCleanup();
}

async function applyPlaybookMediaBatch() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const approved = state.entries.filter((entry) => entry.approved && !entry.done);
  if (!approved.length) {
    _pbMediaSetFeedback(state, "Nothing is approved yet. Choose a play, then check Approve attachment, or use Approve exact matches without images.", "warning");
    return;
  }
  const unmatched = approved.find((entry) => !entry.playId);
  if (unmatched) {
    _pbMediaSetFeedback(state, `${unmatched.file.name} has no play selected. Choose its play before attaching.`);
    return;
  }
  const targets = new Map();
  approved.forEach((entry) => {
    if (!targets.has(entry.playId)) targets.set(entry.playId, []);
    targets.get(entry.playId).push(entry);
  });
  const duplicate = [...targets.values()].find((entries) => entries.length > 1);
  if (duplicate) {
    const play = state.plays.find((play) => play.id === duplicate[0].playId);
    _pbMediaSetFeedback(state, `Duplicate targets cannot be attached. ${duplicate.map((entry) => entry.file.name).join(", ")} all target ${_pbMediaCall(play)}. Choose a different play or uncheck the extra files.`);
    return;
  }
  const batch = approved.slice(0, _pbMediaBatchSize);
  if (!await showConfirm(`Attach ${batch.length} reviewed images? Existing diagrams will be skipped.`, { title: "Attach batch" })) return;
  _pbMediaSetFeedback(state, "");
  state.busy = true;
  renderPlaybookMediaCleanup();
  try {
    _pbMediaAssertCurrent(state);
    for (const entry of batch) {
      _pbMediaAssertCurrent(state);
      state.progress = `Attaching ${batch.indexOf(entry) + 1} of ${batch.length}: ${entry.file.name}.`;
      renderPlaybookMediaCleanup();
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
            entry.resultKind = "skipped";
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
            entry.resultKind = "skipped";
            entry.approved = false;
            return;
          }
          if (!await playImages.set(playClips.sigForPlay(play), blob)) throw new Error("The diagram could not be saved locally.");
          entry.done = true;
          entry.approved = false;
          entry.result = "Saved locally; cloud upload not yet confirmed.";
          entry.resultKind = "local";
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
          entry.resultKind = !result.ok || result.blocked ? "error" : result.queued ? "queued" : "uploaded";
          if (entry.resultKind === "error") _pbMediaSetFeedback(state, `${entry.file.name}: ${entry.result} Open View upload queue for details.`);
          if (!result.ok) console.warn("Media Cleanup diagram upload needs attention:", result);
          state.availability.set(play.id, { ...state.availability.get(play.id), image: "has" });
        });
      } catch (error) {
        console.error("Media Cleanup attachment failed:", error);
        entry.result = `${entry.done ? "Saved locally; cloud upload not confirmed" : "Not confirmed"}: ${error.message}`;
        entry.resultKind = "error";
        _pbMediaSetFeedback(state, `${entry.file.name}: ${entry.result}`);
        entry.approved = false;
        _pbMediaAssertCurrent(state);
      }
    }
    const uploaded = batch.filter((entry) => entry.resultKind === "uploaded").length;
    const queued = batch.filter((entry) => entry.resultKind === "queued").length;
    const errors = batch.filter((entry) => entry.resultKind === "error").length;
    const skipped = batch.filter((entry) => entry.resultKind === "skipped").length;
    state.notice = `Batch finished: ${uploaded} uploaded, ${queued} queued, ${skipped} skipped, ${errors} need attention.`;
    if (!uploaded && !queued && !errors) _pbMediaSetFeedback(state, "No images uploaded. The approved plays already have images; existing diagrams were not replaced.", "warning");
  } catch (error) {
    console.error("Media Cleanup batch stopped:", error);
    state.notice = error.message;
    _pbMediaSetFeedback(state, error.message);
  } finally {
    state.busy = false;
    state.progress = "";
    renderPlaybookMediaCleanup();
  }
}
