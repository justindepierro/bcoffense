/* Coach-reviewed folder matching. Files stay on this device until confirmed. */
const _pbMediaBatchSize = 100;
const _pbMediaConcurrency = 3;
let _pbMediaCleanup = null;

function _pbMediaNormalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function _pbMediaCall(play, includeLineCall = true) {
  return [
    play.formation, play.formTag1, play.formTag2, play.under, play.back,
    play.shift, play.motion, play.protection, includeLineCall && play.lineCall,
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
    // Diagram titles omit the separate line call. Keep older inline names
    // and the bracketed line call at the end of a displayed full call.
    const call = _pbMediaNormalize(_pbMediaCall(play, false));
    const legacyCall = _pbMediaNormalize(_pbMediaCall(play));
    const exact = normalized === call || normalized === _pbMediaNormalize(play.oneWord) ||
      Boolean(play.lineCall && (
        normalized === legacyCall ||
        normalized === _pbMediaNormalize([call, play.lineCall].join(" "))
      ));
    const callTokens = new Set(legacyCall.split(" ").filter(Boolean));
    const shared = [...tokens].filter((token) => callTokens.has(token)).length;
    const score = exact ? 1 : shared / Math.max(tokens.size, callTokens.size, 1);
    return { play, score, exact };
  }).filter((match) => match.score >= 0.5)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || _pbMediaCall(a.play).localeCompare(_pbMediaCall(b.play)))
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

function _pbMediaTarget(state, entry) {
  const play = state.plays.find((item) => item.id === entry.playId);
  return play ? playClips.sigForPlay(play) : "";
}

function _pbMediaReconcileDuplicates(state) {
  const copies = new Map();
  state.entries.forEach((entry) => {
    if (entry.skipReason === "identical") {
      entry.skipReason = "";
      entry.result = "";
      entry.resultKind = "";
    }
  });
  // Keep an explicitly approved copy first; identical diagrams may still be
  // intentionally assigned to different plays.
  const ordered = [...state.entries].sort((a, b) => Number(b.approved) - Number(a.approved));
  ordered.forEach((entry) => {
    if (entry.done || !entry.hash) return;
    const key = JSON.stringify([_pbMediaTarget(state, entry), entry.hash]);
    const original = copies.get(key);
    if (!original) {
      copies.set(key, entry);
      return;
    }
    entry.overwrite = null;
    entry.approved = false;
    entry.skipReason = "identical";
    entry.resultKind = "skipped";
    entry.result = `Identical copy of ${original.file.webkitRelativePath || original.file.name}; skipped, not deleted. Choose another play to reuse this diagram.`;
  });
}

function _pbMediaConflicts(state) {
  const targets = new Map();
  state.entries.forEach((entry) => {
    const target = _pbMediaTarget(state, entry);
    if (!target || entry.blocked || entry.done || entry.skipReason === "identical") return;
    if (!targets.has(target)) targets.set(target, []);
    targets.get(target).push(entry);
  });
  return [...targets.values()].filter((entries) => entries.length > 1);
}

function _pbMediaEntryLabel(entry, existing = false) {
  if (entry.skipReason) return "Duplicate skipped";
  if (entry.approved && entry.overwrite) return "Overwrite approved";
  return entry.resultKind === "uploaded" ? "Uploaded" : entry.resultKind === "queued" ? "Queued for upload" :
    entry.resultKind === "error" ? "Needs attention" : entry.resultKind === "skipped" || existing ? "Already has image" :
      entry.done ? "Saved locally" : entry.approved ? "Approved" :
        entry.candidates.filter((candidate) => candidate.exact).length > 1 ? "Choose a match" :
          entry.playId ? "Review match" : "Choose a play";
}

function _pbMediaUpdateSummary(state) {
  const approved = state.entries.filter((entry) => entry.approved && !entry.done).length;
  const replacements = state.entries.filter(entry => entry.approved && entry.overwrite && !entry.done).length;
  const unmatched = state.entries.filter((entry) => !entry.playId && !entry.done && !entry.skipReason).length;
  const counts = { uploaded: 0, queued: 0, skipped: 0, error: 0 };
  state.entries.forEach((entry) => {
    if (Object.hasOwn(counts, entry.resultKind)) counts[entry.resultKind] += 1;
  });
  state.overlay.querySelector("#pbMediaSummary").textContent = state.entries.length
    ? `${state.entries.length} files · ${approved} approved${replacements ? ` (${replacements} to overwrite)` : ""} · ${unmatched} need a play · ${counts.uploaded} uploaded · ${counts.queued} queued · ${counts.skipped} skipped · ${counts.error} need attention`
    : "Choose a folder or image files to begin. Nothing uploads until you approve it.";
  state.overlay.querySelector("#pbMediaApply").textContent = approved > _pbMediaBatchSize
    ? `Attach next ${_pbMediaBatchSize} approved (${approved} total)`
    : `Attach approved images (${approved})`;
}

function _pbMediaUpdateProgress(state, completed, total, entry) {
  state.progress = `Attaching images: ${completed} of ${total} completed (up to ${_pbMediaConcurrency} at a time).`;
  state.overlay.querySelector("#pbMediaSummary").textContent = `${state.progress} Keep this tab open.`;
  state.overlay.querySelector("#pbMediaStatus").textContent = `${state.progress} Keep this tab open.`;
  if (!entry) return;
  const row = state.overlay.querySelector(`[data-media-entry="${state.entries.indexOf(entry)}"]`);
  if (!row) return; // The active review filter can hide approved files.
  row.className = `pb-media-match pb-media-match-${entry.resultKind || "review"}`;
  row.querySelector(".pb-media-file-status").textContent = _pbMediaEntryLabel(entry);
  row.querySelector("p").textContent = entry.result;
  row.querySelector("input").checked = entry.approved;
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
    return [play.id, { image, video, version: remote?.published ? remote.version : "", published: !!remote?.published }];
  }));
  for (const entry of state.entries) {
    if (entry.overwrite || state.availability.get(entry.playId)?.image === "has") {
      entry.overwrite = null;
      entry.approved = false;
      entry.retryable = false;
    }
  }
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
          Files are matched by filename, not by reading the diagram. To replace images, review Existing and approve each overwrite individually.</p>
        <div class="pb-media-controls">
          <button class="btn btn-sm" id="pbMediaApproveExact" data-action="approvePlaybookMediaExactMatches">Approve exact matches without images</button>
          <span>Upload up to ${_pbMediaBatchSize} approved images per action.</span>
        </div>
        <p>Identical copies for the same target are skipped, not deleted.
          Different files targeting one play need a choose-one review.</p>
        <div class="pb-media-controls">
          <label>Review files <select id="pbMediaReviewFilter" data-onchange="renderPlaybookMediaCleanup">
            <option value="all">All files</option><option value="ready">Ready</option>
            <option value="unmatched">Unmatched</option><option value="conflict">Conflicting</option>
            <option value="duplicate">Duplicates</option><option value="similar">Similar images</option>
            <option value="existing">Existing – review overwrites</option><option value="unknown">Unknown</option>
            <option value="blocked">Blocked</option><option value="failed">Failed</option>
            <option value="completed">Completed</option>
          </select></label>
          <button class="btn btn-sm" data-action="applyPlaybookMediaBatch" data-arg="retry" id="pbMediaRetry">Retry failed attachments</button>
          <button class="btn btn-sm" data-action="downloadPlaybookMediaReport">Download report</button>
        </div>
        <p id="pbMediaPreflight" role="status"></p>
        <div id="pbMediaDuplicates"></div>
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
  coverageToggle.textContent = state.showCoverage ? "Hide play coverage" : `Show play coverage (${visible.length} ${visible.length === 1 ? "play" : "plays"})`;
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
  const conflicts = _pbMediaConflicts(state);
  state.overlay.querySelector("#pbMediaDuplicates").innerHTML = conflicts.length
    ? `<h4>Choose one diagram per play</h4>` + conflicts.map((entries, group) => {
      const play = state.plays.find((item) => item.id === entries[0].playId);
      const existing = state.availability.get(play.id)?.image === "has";
      const approved = entries.filter((entry) => existing ? !entry.skipReason : entry.approved);
      return `<fieldset class="pb-media-duplicates">
        <legend>${escapeHtml(_pbMediaCall(play) || play.oneWord || "Unnamed play")}</legend>
        <p>${existing ? "Choose one file, then approve its overwrite below." : "Choose and approve one file. Other choices stay listed and will be skipped."}</p>
        ${entries.map((entry) => `<label class="pb-media-duplicate-choice">
          <input type="radio" name="pbMediaDuplicate${group}" data-onchange="resolvePlaybookMediaDuplicate"
            data-pass="event" data-media-choice="${state.entries.indexOf(entry)}"
            ${approved.length === 1 && entry.approved ? "checked" : ""}>
          <img src="${escapeHtml(entry.url)}" loading="lazy" alt="">
          <span>${existing ? "Choose" : "Approve and use"} ${escapeHtml(entry.file.webkitRelativePath || entry.file.name)}</span>
        </label>`).join("")}
      </fieldset>`;
    }).join("") : "";
  const filter = state.overlay.querySelector("#pbMediaReviewFilter").value;
  const conflicting = new Set(conflicts.flat());
  const counts = {};
  const statuses = state.entries.map(entry => {
    const status = _pbMediaFileStatus(state, entry, conflicting);
    counts[status] = (counts[status] || 0) + 1;
    return status;
  });
  state.overlay.querySelector("#pbMediaPreflight").textContent = state.entries.length
    ? ["ready", "duplicate", "existing", "unknown", "blocked", "conflict", "unmatched", "failed", "completed"]
      .map(key => (counts[key] || 0) + " " + key).join(" · ") : "";
  state.overlay.querySelector("#pbMediaMatches").innerHTML = state.entries.length
    ? state.entries.map((entry, index) => {
        if (filter !== "all" && (filter === "similar" ? !entry.similar : filter !== statuses[index])) return "";
        const selectedPlay = state.plays.find((play) => play.id === entry.playId);
        const choices = entry.candidates.map((candidate) => candidate.play).filter((play) => visible.includes(play));
        if (selectedPlay && !choices.includes(selectedPlay)) choices.push(selectedPlay);
        const existing = !entry.done && !entry.blocked && selectedPlay && state.availability.get(selectedPlay.id)?.image === "has";
        const label = _pbMediaEntryLabel(entry, existing);
        return `<div class="pb-media-match pb-media-match-${entry.resultKind || "review"}" data-media-entry="${index}">
          ${entry.url ? `<img src="${escapeHtml(entry.url)}" loading="lazy" alt="Preview of ${escapeHtml(entry.file.name)}">` : "<span>Unavailable</span>"}
          <div><strong>${escapeHtml(entry.file.webkitRelativePath || entry.file.name)}</strong>
            <small>${escapeHtml(entry.sizeLabel || "")}</small>
            ${entry.similar ? `<details><summary>Compare similar images</summary>
              <div class="pb-media-compare">${[entry.similar, entry].map(item => `<figure><img loading="lazy" src="${escapeHtml(item.url)}" alt=""><figcaption>${escapeHtml(item.file.name)}</figcaption></figure>`).join("")}</div>
              <small>Possible visual match. Review both files before approving.</small></details>` : ""}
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
            ${existing ? `<div class="pb-media-overwrite"><strong>Warning</strong> · This will replace the existing diagram for
              <strong>${escapeHtml(_pbMediaCall(selectedPlay, false) || selectedPlay.oneWord || "this play")}</strong>.
              <label><input type="checkbox" data-onchange="approvePlaybookMediaMatch" data-pass="event" data-overwrite
                ${entry.approved && entry.overwrite ? "checked" : ""}> I approve overwriting this diagram</label></div>` :
              `<label><input type="checkbox" data-onchange="approvePlaybookMediaMatch" data-pass="event"
              ${entry.approved ? "checked" : ""} ${entry.done || state.busy ? "disabled" : ""}> Approve attachment</label>`}
          </div>
        </div>`;
      }).join("") : `<p class="pb-media-empty">No files selected. PNG, JPEG, and WebP are supported.</p>`;
  state.overlay.querySelectorAll("button, select, input").forEach((control) => {
    const row = control.closest("[data-media-entry]");
    const entry = row && state.entries[Number(row.dataset.mediaEntry)];
    control.disabled = state.busy || Boolean(entry && (entry.done || entry.blocked ||
      (control.type === "checkbox" && entry.skipReason === "identical")));
  });
  state.overlay.querySelector("#pbMediaRetry").disabled = state.busy || !state.entries.some(e => e.retryable && !e.done);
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

async function selectPlaybookMediaFiles(event) {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const files = [...event.target.files];
  event.target.value = "";
  const images = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file.name));
  const eligible = _pbMediaVisiblePlays(state);
  state.entries.forEach((entry) => URL.revokeObjectURL(entry.url));
  state.overlay.querySelector("#pbMediaReviewFilter").value = "all";
  state.entries = images.map((file) => {
    const candidates = _pbMediaRankFile(file.name, eligible);
    const exact = candidates.filter((candidate) => candidate.exact);
    return {
      file, url: "", candidates, playId: exact.length === 1 ? exact[0].play.id : "",
      approved: false, done: false, result: "", resultKind: "", hash: "", skipReason: "",
    };
  });
  state.showCoverage = images.length === 0;
  state.busy = true;
  state.progress = "Checking files for identical copies…";
  renderPlaybookMediaCleanup();
  const errors = [];
  try {
    for (const entry of state.entries) {
      _pbMediaAssertCurrent(state);
      try {
        await _pbMediaInspect(entry);
        const digest = await crypto.subtle.digest("SHA-256", await entry.file.arrayBuffer());
        entry.hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      } catch (error) {
        entry.blocked = true;
        if (entry.url) URL.revokeObjectURL(entry.url);
        entry.url = "";
        entry.result = `Blocked image: ${error.message}`;
        entry.resultKind = "error";
        errors.push(`${entry.file.name}: ${entry.result}`);
      }
    }
    _pbMediaAssertCurrent(state);
    _pbMediaReconcileDuplicates(state);
    _pbMediaFindSimilar(state.entries);
    const skipped = state.entries.filter((entry) => entry.skipReason === "identical").length;
    const conflicts = _pbMediaConflicts(state).length;
    state.notice = `${images.length} images ready for review; ${files.length - images.length} non-image files ignored; ${skipped} identical copies skipped.`;
    _pbMediaSetFeedback(state, errors.length ? errors.join("\n") :
      !images.length ? "No supported images found. Choose PNG, JPEG, or WebP files." :
        conflicts ? `${conflicts} targets have different files. Choose one diagram per play below.` : "", "warning");
  } catch (error) {
    console.error("Media Cleanup file review stopped:", error);
    _pbMediaSetFeedback(state, error.message);
  } finally {
    state.busy = false;
    state.progress = "";
    renderPlaybookMediaCleanup();
  }
}

async function choosePlaybookMediaMatch(event) {
  const state = _pbMediaCleanup;
  const row = event.target.closest("[data-media-entry]");
  const entry = state?.entries[Number(row.dataset.mediaEntry)];
  if (entry && !entry.blocked && !state.busy) {
    entry.retryable = false;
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
    entry.overwrite = null;
    entry.approved = false;
    entry.result = "";
    entry.resultKind = "";
    entry.skipReason = "";
    _pbMediaReconcileDuplicates(state);
    _pbMediaSetFeedback(state, "");
    renderPlaybookMediaCleanup();
    state.overlay.querySelector(`[data-media-entry="${row.dataset.mediaEntry}"] select`)?.focus({ preventScroll: true });
  }
}

function approvePlaybookMediaMatch(event) {
  const entry = _pbMediaCleanup?.entries[Number(event.target.closest("[data-media-entry]").dataset.mediaEntry)];
  if (entry && !entry.blocked && !_pbMediaCleanup.busy) {
    entry.retryable = false;
    const status = _pbMediaCleanup.availability.get(entry.playId);
    entry.approved = event.target.checked;
    entry.overwrite = entry.approved && event.target.hasAttribute("data-overwrite") && status?.image === "has"
      ? status : null;
    entry.skipReason = "";
    entry.result = "";
    entry.resultKind = "";
    _pbMediaSetFeedback(_pbMediaCleanup, "");
    _pbMediaReconcileDuplicates(_pbMediaCleanup);
    renderPlaybookMediaCleanup();
    _pbMediaCleanup.overlay.querySelector(`[data-media-entry="${_pbMediaCleanup.entries.indexOf(entry)}"] input`)?.focus({ preventScroll: true });
  }
}

function resolvePlaybookMediaDuplicate(event) {
  const state = _pbMediaCleanup;
  if (!state || state.busy || !event.target.checked) return;
  const selected = state.entries[Number(event.target.dataset.mediaChoice)];
  const group = _pbMediaConflicts(state).find((entries) => entries.includes(selected));
  if (!group) return;
  group.forEach((entry) => {
    entry.overwrite = null;
    entry.retryable = false;
    entry.approved = entry === selected && state.availability.get(entry.playId)?.image !== "has";
    entry.skipReason = entry === selected ? "" : "target";
    entry.resultKind = entry === selected ? "" : "skipped";
    entry.result = entry === selected ? "" : `Skipped in favor of ${selected.file.name}; not deleted.`;
  });
  _pbMediaSetFeedback(state, "");
  renderPlaybookMediaCleanup();
  state.overlay.querySelector(`[data-media-choice="${state.entries.indexOf(selected)}"]`).focus({ preventScroll: true });
}

function approvePlaybookMediaExactMatches() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  let approved = 0;
  const visible = new Set(_pbMediaVisiblePlays(state).map((play) => play.id));
  const targets = new Set(state.entries.filter((entry) => entry.approved).map((entry) => entry.playId));
  const conflicts = new Set(_pbMediaConflicts(state).flat());
  state.entries.forEach((entry) => {
    const exact = entry.candidates.filter((candidate) => candidate.exact);
    if (entry.done || entry.skipReason || conflicts.has(entry) || entry.resultKind === "error" || exact.length !== 1 ||
        entry.playId !== exact[0].play.id || !visible.has(entry.playId) || targets.has(entry.playId) ||
        state.availability.get(entry.playId)?.image !== "missing") return;
    entry.overwrite = null;
    entry.approved = true;
    targets.add(entry.playId);
    approved += 1;
  });
  _pbMediaSetFeedback(state, conflicts.size ? "Different files target the same play. Choose one diagram per play below; other unique exact matches can still be attached." :
    approved ? "" : "No new unique exact matches without images are available. Choose a play and approve individual files.", "warning");
  renderPlaybookMediaCleanup();
}

async function applyPlaybookMediaBatch(mode) {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  const eligible = entry => !entry.done && !entry.blocked && entry.hash && !entry.skipReason &&
    (mode === "retry" ? entry.retryable : entry.approved);
  const approved = state.entries.filter(eligible);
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
    const target = _pbMediaTarget(state, entry);
    if (!targets.has(target)) targets.set(target, []);
    targets.get(target).push(entry);
  });
  const duplicate = [...targets.values()].find((entries) => entries.length > 1);
  if (duplicate) {
    const play = state.plays.find((play) => play.id === duplicate[0].playId);
    _pbMediaSetFeedback(state, `Duplicate targets cannot be attached. ${duplicate.map((entry) => entry.file.name).join(", ")} all target ${_pbMediaCall(play)}. Choose one diagram per play in the review above.`);
    return;
  }
  const batch = approved.slice(0, _pbMediaBatchSize);
  const reviewedTargets = new Map(batch.map((entry) => [entry, entry.playId]));
  const replacements = batch.filter(entry => entry.overwrite);
  const warning = replacements.length
    ? `This will overwrite ${replacements.length} existing diagram${replacements.length === 1 ? "" : "s"}. Unchecked diagrams stay unchanged.`
    : "Existing diagrams will be skipped.";
  if (!await showConfirm(`Attach ${batch.length} reviewed ${batch.length === 1 ? "image" : "images"}? ${warning}`, { title: "Attach batch" })) return;
  if (state.busy || state !== _pbMediaCleanup) return;
  _pbMediaSetFeedback(state, "");
  state.busy = true;
  renderPlaybookMediaCleanup();
  try {
    _pbMediaAssertCurrent(state);
    if (batch.some((entry) => !state.entries.includes(entry) || !eligible(entry) || entry.playId !== reviewedTargets.get(entry) ||
        replacements.includes(entry) !== Boolean(entry.overwrite))) {
      throw new Error("The file selections changed during confirmation. Review and confirm this batch again.");
    }
    let cursor = 0;
    let completed = 0;
    let stopped = false;
    _pbMediaUpdateProgress(state, completed, batch.length);
    async function worker() {
      while (!stopped && cursor < batch.length) {
        const entry = batch[cursor++];
        try {
          await _pbMediaAttachEntry(state, entry);
        } catch (error) {
          stopped = true;
          throw error;
        } finally {
          completed += 1;
          _pbMediaUpdateProgress(state, completed, batch.length, entry);
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(_pbMediaConcurrency, batch.length) }, worker));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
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

async function _pbMediaAttachEntry(state, entry) {
  _pbMediaAssertCurrent(state);
  entry.retryable = false;
  const overwrite = entry.overwrite;
  let compressing = false;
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
      if (overwrite) {
        if (overwrite !== state.availability.get(play.id) ||
            (overwrite.published ? !remote.published || !remote.version || remote.version !== overwrite.version
              : remote.status !== "unpublished" || !playImages.hasDisplayForPlayFast(play))) {
          throw new Error("The existing diagram changed or could not be verified. Refresh availability and approve it again.");
        }
      } else if (playImages.hasDisplayForPlayFast(play) || remote.published) {
        state.availability.set(play.id, { ...state.availability.get(play.id), image: "has",
          published: !!remote.published, version: remote.version || "" });
        entry.result = "Skipped: this play already has an image. Review the overwrite warning.";
        entry.resultKind = "skipped";
        entry.approved = false;
        return;
      } else if (remote.status !== "unpublished") {
        throw new Error("Could not verify that this play has no cloud image. Retry when online.");
      }
      const evidence = mediaUploadOutbox.captureDiagramContextEvidence();
      if (!evidence?.originEvidence) throw new Error("The workspace season is not verified. Save or refresh the team workspace before attaching images.");
      compressing = true;
      const blob = await playImages.compress(entry.file, { maxDim: 2400, quality: 0.92 });
      compressing = false;
      assertReady();
      _pbMediaAssertCurrent(state);
      if (plays.find((item) => item.id === play.id) !== play ||
          _pbMediaFingerprint(play) !== state.fingerprints.get(play.id)) {
        throw new Error("This play changed while preparing its image. Reopen Media Cleanup.");
      }
      if (!overwrite && playImages.hasDisplayForPlayFast(play)) {
        state.availability.set(play.id, { ...state.availability.get(play.id), image: "has" });
        entry.result = "Skipped: this play already has an image.";
        entry.resultKind = "skipped";
        entry.overwrite = null;
        entry.approved = false;
        return;
      }
      if (!await playImages.set(playClips.sigForPlay(play), blob)) throw new Error("The diagram could not be saved locally.");
      entry.done = true;
      entry.overwrite = null;
      entry.approved = false;
      entry.result = "Saved locally; cloud upload not yet confirmed.";
      entry.resultKind = "local";
      state.availability.set(play.id, { ...state.availability.get(play.id), image: "has" });
      const result = await playImages.pushRemote(play, blob, {
        originEvidence: evidence.originEvidence,
        workspaceRevisionEvidence: evidence.workspaceRevisionEvidence,
        createOnly: !overwrite?.published,
        expectedVersion: overwrite?.published ? overwrite.version : undefined,
      });
      assertReady();
      _pbMediaAssertCurrent(state);
      entry.result = result.blocked ? `Saved locally; review required: ${result.error}` :
        result.ok ? (result.queued ? "Saved locally; cloud upload queued." : "Attached and uploaded.") :
          `Saved locally; cloud upload failed: ${result.error || "Unknown error"}`;
      entry.resultKind = !result.ok || result.blocked ? "error" : result.queued ? "queued" : "uploaded";
      if (entry.resultKind === "error") _pbMediaSetFeedback(state, `${entry.file.name}: ${entry.result} Open View upload queue for details.`);
      if (!result.ok) console.warn("Media Cleanup diagram upload needs attention:", result);
      const latest = playImages.getCachedRemoteManifestForPlay(play);
      state.availability.set(play.id, { ...state.availability.get(play.id), image: "has",
        published: !!latest?.published, version: latest?.version || "" });
    });
  } catch (error) {
    entry.retryable = !overwrite && !compressing && !entry.done && !entry.blocked && !!entry.hash && original === play && !!play &&
      _pbMediaFingerprint(play) === state.fingerprints.get(play.id) && !String(error.code || "").startsWith("BC_TAB_");
    console.error("Media Cleanup attachment failed:", error);
    entry.result = `${entry.done ? "Saved locally; cloud upload not confirmed" : "Not confirmed"}: ${error.message}`;
    entry.resultKind = "error";
    _pbMediaSetFeedback(state, `${entry.file.name}: ${entry.result}`);
    entry.overwrite = null;
    entry.approved = false;
    _pbMediaAssertCurrent(state);
    if (String(error.code || "").startsWith("BC_TAB_")) throw error;
  }
}

// Decode one file at a time. A small grayscale sample is only a review hint.
// Only the full SHA-256 digest can suppress a byte-identical duplicate.
async function _pbMediaInspect(entry) {
  if (!entry.file.size || entry.file.size > 20 * 1024 * 1024) throw new Error("Choose a nonempty image up to 20 MB.");
  const header = new Uint8Array(await entry.file.slice(0, 12).arrayBuffer());
  const prefix = String.fromCharCode(...header);
  const valid = /\.png$/i.test(entry.file.name) ? prefix.startsWith("\x89PNG\r\n\x1a\n") :
    /\.jpe?g$/i.test(entry.file.name) ? prefix.startsWith("\xff\xd8\xff") :
    prefix.startsWith("RIFF") && prefix.slice(8) === "WEBP";
  if (!valid) throw new Error("Image content does not match the filename.");
  entry.url = URL.createObjectURL(entry.file);
  const image = new Image();
  image.src = entry.url;
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  if (!w || !h || w > 8192 || h > 8192 || w * h > 32000000) {
    throw new Error("Resize to 8192 px per side or less and at most 32 megapixels.");
  }
  entry.sizeLabel = w + " × " + h + (Math.max(w, h) > 2400 ? " · will be resized" : "");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 16, 16);
  ctx.drawImage(image, 0, 0, 16, 16);
  const pixels = ctx.getImageData(0, 0, 16, 16).data;
  entry.sample = Uint8Array.from({ length: 256 }, (_, i) =>
    (pixels[4*i] + 2*pixels[4*i+1] + pixels[4*i+2]) / 4);
  entry.aspect = w / h;
}

function _pbMediaFindSimilar(entries) {
  const representatives = new Map();
  for (const entry of entries) {
    if (!entry.sample || !entry.hash || representatives.has(entry.hash)) continue;
    for (const other of representatives.values()) {
      if (Math.abs(entry.aspect / other.aspect - 1) > 0.05) continue;
      let delta = 0;
      for (let i = 0; i < entry.sample.length && delta <= 2048; i++) {
        delta += Math.abs(entry.sample[i] - other.sample[i]);
      }
      if (delta <= 2048) {
        entry.similar = other;
        break;
      }
    }
    representatives.set(entry.hash, entry);
  }
}

function _pbMediaFileStatus(state, entry, conflicts) {
  if (entry.blocked) return "blocked";
  if (entry.resultKind === "error") return "failed";
  if (entry.done) return "completed";
  if (entry.skipReason) return "duplicate";
  if (!entry.playId) return "unmatched";
  if (conflicts.has(entry)) return "conflict";
  const image = state.availability.get(entry.playId)?.image;
  return image === "has" ? "existing" : image === "missing" ? "ready" : "unknown";
}

function downloadPlaybookMediaReport() {
  const state = _pbMediaCleanup;
  if (!state || state.busy) return;
  _pbMediaAssertCurrent(state);
  const conflicts = new Set(_pbMediaConflicts(state).flat());
  const rows = state.entries.map(entry => ({
    filename: entry.file.webkitRelativePath || entry.file.name, playId: entry.playId,
    status: _pbMediaFileStatus(state, entry, conflicts), outcome: entry.resultKind,
    details: entry.result, dimensions: entry.sizeLabel, sha256: entry.hash,
    similarTo: entry.similar?.file.name,
  }));
  const link = document.createElement("a");
  link.download = "diagram-review.json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
