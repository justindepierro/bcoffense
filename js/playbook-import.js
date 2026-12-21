function showUpload() {
  if (typeof canManageSettings === "function" && !canManageSettings()) {
    showToast("Admin access is required for settings and imports.", {
      type: "warning",
      duration: 3000,
    });
    return;
  }

  const returnTab =
    typeof getCurrentWorkspaceSurfaceTab === "function"
      ? getCurrentWorkspaceSurfaceTab()
      : "";
  if (typeof setWorkspaceSurface === "function") {
    setWorkspaceSurface("upload", { returnTab });
  } else {
    document.getElementById("mainApp").classList.add("hidden");
    document.getElementById("uploadSection").classList.remove("hidden");
  }

  const backBtn = document.getElementById("backToAppBtn");
  const canReturnToEmptyShell =
    typeof canReturnToEmptyWorkspaceShell === "function" &&
    canReturnToEmptyWorkspaceShell();
  if (backBtn && (plays.length > 0 || canReturnToEmptyShell)) {
    backBtn.classList.remove("hidden");
  }
}

function backToApp() {
  const canReturnToEmptyShell =
    typeof canReturnToEmptyWorkspaceShell === "function" &&
    canReturnToEmptyWorkspaceShell();
  if (plays.length > 0 || canReturnToEmptyShell) {
    const returnTab =
      typeof getWorkspaceSurfaceReturnTab === "function"
        ? getWorkspaceSurfaceReturnTab()
        : "";
    if (typeof setWorkspaceSurface === "function") {
      setWorkspaceSurface("app", {
        initModules: plays.length === 0,
        clearReturnTab: true,
      });
      if (returnTab && typeof showTab === "function") showTab(returnTab);
      if (plays.length === 0 && typeof ensureMobileStartupSurface === "function") {
        ensureMobileStartupSurface();
      }
      return;
    }
    document.getElementById("uploadSection").classList.add("hidden");
    document.getElementById("mainApp").classList.remove("hidden");
    if (returnTab && typeof showTab === "function") showTab(returnTab);
  }
}

function showLoadingOverlay(message) {
  hideLoadingOverlay();
  const overlay = document.createElement("div");
  overlay.className = "loading-overlay";
  overlay.id = "globalLoadingOverlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "assertive");
  overlay.innerHTML = `
    <div class="loading-overlay-content">
      <div class="loading-spinner loading-spinner-lg"></div>
      <span class="loading-overlay-text">${escapeHtml(message || "Loading\u2026")}</span>
    </div>`;
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("visible"));
  return overlay;
}

function hideLoadingOverlay() {
  const el = document.getElementById("globalLoadingOverlay");
  if (el) el.remove();
}

// Plans an append-only import without changing either playbook. Entries without
// a stable source identity need manual review rather than inferred media links.
function _pbPlanSeasonImport(currentPlays, archivedPlays, selectedIndices, archivedSeasonId, archivedRevision) {
  if (!Array.isArray(currentPlays) || !Array.isArray(archivedPlays) || !Array.isArray(selectedIndices)) {
    throw new Error("Season import requires playbooks and a selection.");
  }
  if (typeof archivedSeasonId !== "string" || !archivedSeasonId || archivedSeasonId !== archivedSeasonId.trim()) {
    throw new Error("Season import requires an archived season ID.");
  }
  if (typeof archivedRevision !== "string" || !/^[0-9a-f]{64}$/.test(archivedRevision)) {
    throw new Error("Season import requires a verified archive revision.");
  }
  const isRecord = (play) => play && typeof play === "object" && !Array.isArray(play);
  if (!currentPlays.every(isRecord)) {
    throw new Error("The current playbook contains an invalid play.");
  }
  const selected = new Set();
  for (const index of selectedIndices) {
    if (!Number.isInteger(index) || index < 0 || index >= archivedPlays.length || selected.has(index)) {
      throw new Error("The season import selection is invalid.");
    }
    selected.add(index);
  }

  const sourceIds = new Set();
  const playIds = new Set();
  const mediaIds = new Set();
  const importedSources = new Set();
  const archivedIds = new Set();
  archivedPlays.filter(isRecord).forEach((play) => {
    [play.id, play.playbookId, play.sourcePlayId, play.originalPlayId, play.mediaId, getPlayMediaId(play)]
      .forEach((value) => {
        const id = String(value == null ? "" : value).trim();
        if (id) archivedIds.add(id);
      });
  });
  const legacyCalls = new Set();
  currentPlays.forEach((play) => {
    const sourceId = getStablePlaySourceId(play);
    if (sourceId) sourceIds.add(sourceId);
    else if (!play.seasonMediaIsolated) legacyCalls.add(workflowCallKey(play));
    const id = String(play.id == null ? "" : play.id).trim();
    const mediaId = getPlayMediaId(play);
    if (id) playIds.add(id);
    if (mediaId) mediaIds.add(mediaId);
    if (play.seasonImportOrigin?.seasonId === archivedSeasonId && typeof play.seasonImportOrigin?.sourceId === "string") {
      importedSources.add(play.seasonImportOrigin.sourceId);
    }
  });

  const added = [];
  const skipped = [];
  for (const index of selected) {
    const source = archivedPlays[index];
    if (!isRecord(source)) {
      skipped.push({ index, reason: "invalid-play" });
      continue;
    }
    const sourceId = getStablePlaySourceId(source);
    if (!sourceId) {
      skipped.push({ index, reason: "missing-identity" });
      continue;
    }
    if (sourceIds.has(sourceId) || importedSources.has(sourceId) || (!source.seasonMediaIsolated && legacyCalls.has(workflowCallKey(source)))) {
      skipped.push({ index, reason: "duplicate" });
      continue;
    }
    if (typeof crypto === "undefined" || typeof crypto.randomUUID !== "function") {
      throw new Error("Season import requires secure ID generation.");
    }
    const id = `season-play_${crypto.randomUUID()}`;
    if (playIds.has(id) || mediaIds.has(id) || sourceIds.has(id) || archivedIds.has(id)) {
      throw new Error("A new season play ID conflicted with existing data. Try again.");
    }

    const copy = JSON.parse(JSON.stringify(source));
    copy.id = id;
    copy.mediaId = id;
    copy.seasonMediaIsolated = true;
    copy.seasonImportOrigin = { seasonId: archivedSeasonId, workspaceRevision: archivedRevision, sourceIndex: index, sourceId };
    copy.keyPlayerName1 = "";
    copy.keyPlayerName2 = "";
    copy.keyPlayerName3 = "";
    delete copy.keyPlayerRosterId1;
    delete copy.keyPlayerRosterId2;
    delete copy.keyPlayerRosterId3;
    delete copy.playerAssignments;
    delete copy.playerSubPackageId;
    delete copy.subPackageId;
    delete copy._id;
    delete copy.playbookId;
    delete copy.sourcePlayId;
    delete copy.originalPlayId;
    delete copy.sourceIdentityKey;
    delete copy.sourceGamePlanKey;
    delete copy.legacyDiagramSourceKey;
    delete copy.legacyImageSourceKey;
    delete copy.diagramSourceKey;
    delete copy.diagramKey;
    delete copy.diagramMediaId;
    normalizePlayPersonnelVariants(copy);
    added.push(copy);
    sourceIds.add(sourceId);
    importedSources.add(sourceId);
    playIds.add(id);
    mediaIds.add(id);
  }
  return { added, skipped };
}

// Inactive until the caller can hold a lossless writer barrier and supply
// authenticated, integrity-checked reads. The durable hold is never released here.
async function _pbApplyArchivedSeasonImport(input, operations = {}) {
  const { assertSession, assertDrained, readArchive, readCurrent } = operations;
  if ([assertSession, assertDrained, readArchive, readCurrent].some((fn) => typeof fn !== "function")) {
    throw new Error("Season import requires a checked session, drained writers, and verified workspace reads.");
  }
  const request = JSON.parse(JSON.stringify(input));
  if (!request || request.confirmed !== true ||
      typeof request.teamId !== "string" || !request.teamId || request.teamId !== request.teamId.trim() ||
      typeof request.actorId !== "string" || !request.actorId || request.actorId !== request.actorId.trim() ||
      typeof request.seasonId !== "string" || !request.seasonId || request.seasonId !== request.seasonId.trim() ||
      typeof request.archivedSeasonId !== "string" || !request.archivedSeasonId ||
      request.archivedSeasonId !== request.archivedSeasonId.trim() || request.seasonId === request.archivedSeasonId ||
      ![request.workspaceRevision, request.playerReleaseRevision, request.archiveRevision]
        .every((revision) => typeof revision === "string" && /^[0-9a-f]{64}$/.test(revision)) ||
      !Array.isArray(request.selectedIndices) || !request.selectedIndices.length) {
    throw new Error("The confirmed season import request is invalid.");
  }
  const check = _seasonTransitionContextCheck(assertSession, assertDrained);
  const verifyHead = (remote) => {
    if (!remote || remote.teamId !== request.teamId || remote.seasonId !== request.seasonId ||
        remote.workspaceRevision !== request.workspaceRevision ||
        remote.playerReleaseRevision !== request.playerReleaseRevision) {
      throw new Error("The team workspace has moved. Reopen the import.");
    }
    return _seasonTransitionWorkspaceComparable(remote.workspace);
  };
  check();
  const archive = await readArchive(request);
  check();
  if (!archive || archive.teamId !== request.teamId || archive.seasonId !== request.archivedSeasonId ||
      archive.workspaceRevision !== request.archiveRevision) {
    throw new Error("The archived workspace could not be verified.");
  }
  _seasonTransitionWorkspaceComparable(archive.workspace);
  const rawArchive = archive.workspace[STORAGE_KEYS.PLAYBOOK];
  const archivedPlays = typeof rawArchive === "string" ? JSON.parse(rawArchive) : rawArchive;
  const remote = await readCurrent(request);
  check();
  const comparable = verifyHead(remote);
  const local = window.buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
  check();
  if (_seasonTransitionWorkspaceComparable(local) !== comparable) {
    throw new Error("This device has different local work. Review it before importing.");
  }
  const rawPlaybook = local[STORAGE_KEYS.PLAYBOOK];
  const baseline = typeof rawPlaybook === "string" ? JSON.parse(rawPlaybook) : rawPlaybook;
  if (!Array.isArray(baseline) || typeof plays === "undefined" ||
      JSON.stringify(plays) !== JSON.stringify(baseline)) {
    throw new Error("The active playbook has changed. Reopen the import.");
  }
  const plan = _pbPlanSeasonImport(baseline, archivedPlays, request.selectedIndices,
    request.archivedSeasonId, request.archiveRevision);
  if (!plan.added.length) return { added: [], skipped: plan.skipped };
  if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error("Secure random IDs are required for season import.");
  const importId = crypto.randomUUID();
  const holdIntentId = crypto.randomUUID().replace(/-/g, "");
  const record = {
    key: _SEASON_IMPORT_KEY_PREFIX + request.teamId,
    schema: "bcoffense.season-playbook-import/v1",
    teamId: request.teamId, actorId: request.actorId, importId, holdIntentId,
    seasonId: request.seasonId, workspaceRevision: request.workspaceRevision,
    playerReleaseRevision: request.playerReleaseRevision,
    archivedSeasonId: request.archivedSeasonId, archiveRevision: request.archiveRevision,
    selectedIndices: request.selectedIndices, baseline, added: plan.added, phase: "writing",
  };
  _seasonImportStoredRecord(record, request.teamId);
  await _seasonTransitionTransaction(request.teamId, (transition, journal, migrated, existingImport, videoRecord) => {
    if (!migrated) throw new Error("The pending team-sync journal must be migrated before importing.");
    if (transition || existingImport || videoRecord || journal) {
      throw new Error("Pending team work or season recovery must be resolved before importing.");
    }
    const now = new Date().toISOString();
    return { importRecord: record, journal: {
      v: 1, teamId: request.teamId, baseRevision: request.workspaceRevision,
      seasonOrigin: { teamId: request.teamId, seasonId: request.seasonId },
      seasonOriginConflict: false, reviewRequired: true, generation: 1,
      intentId: holdIntentId, keys: [STORAGE_KEYS.PLAYBOOK], queuedAt: now, updatedAt: now, lastAttemptAt: "",
    } };
  }, { blockOnEditorEvidence: true });
  check();
  const latest = await readCurrent(request);
  check();
  if (verifyHead(latest) !== comparable || JSON.stringify(plays) !== JSON.stringify(baseline)) {
    throw new Error("The workspace changed before import. Keep this device for recovery.");
  }
  const expectedRecord = JSON.stringify(record);
  await _seasonTransitionTransaction(request.teamId, (transition, journal, migrated, current) => {
    _seasonImportAssertUnchangedHold(current, journal, importId);
    if (transition || JSON.stringify(current) !== expectedRecord) {
      throw new Error("The season import changed. Keep this device for recovery.");
    }
    return { result: true };
  }, { blockOnEditorEvidence: true });
  check();
  await _idbSetPlaybookIfUnchanged(baseline.concat(plan.added), JSON.stringify(baseline));
  check();
  return _seasonTransitionTransaction(request.teamId, (transition, journal, migrated, current) => {
    _seasonImportAssertUnchangedHold(current, journal, importId);
    if (transition || JSON.stringify(current) !== expectedRecord) {
      throw new Error("The season import changed after writing. Keep this device for recovery.");
    }
    const applied = { ...current, phase: "applied" };
    return { importRecord: applied, result: { added: applied.added, skipped: plan.skipped } };
  }, { blockOnEditorEvidence: true });
}

// This identifies the archived row for review, not ownership of its media.
function _pbResolveSeasonImportOrigin(play, seasonId, revision, archivedPlays) {
  const origin = play?.seasonImportOrigin;
  if (play?.seasonMediaIsolated !== true || !getPlayMediaId(play) ||
      !origin || origin.seasonId !== seasonId || origin.workspaceRevision !== revision ||
      typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision) ||
      !Array.isArray(archivedPlays) || !Number.isSafeInteger(origin.sourceIndex) ||
      origin.sourceIndex < 0 || origin.sourceIndex >= archivedPlays.length ||
      typeof origin.sourceId !== "string" || !origin.sourceId) {
    throw new Error("The archived play reference could not be verified.");
  }
  const source = archivedPlays[origin.sourceIndex];
  if (!source || typeof source !== "object" || Array.isArray(source) ||
      getStablePlaySourceId(source) !== origin.sourceId) {
    throw new Error("The archived play reference could not be verified.");
  }
  return source;
}

// Internal only. The caller must supply authenticated reads, the copy
// transport, and an exclusive writer barrier before this can be exposed.
async function _pbReviewSeasonVideoCopy(teamId, operations = {}) {
  const { actorId, assertSession, assertDrained, readCurrent, readArchive,
    readHead, listVideos, readVideo, submit } = operations;
  if (typeof actorId !== "string" || !actorId ||
      [readCurrent, readArchive, readHead, listVideos, readVideo, submit].some((fn) => typeof fn !== "function")) {
    throw new Error("Video review requires authenticated reads and copy transport.");
  }
  const check = _seasonTransitionContextCheck(assertSession, assertDrained);
  check();
  const remote = await readCurrent();
  check();
  if (!remote || remote.teamId !== teamId || typeof remote.seasonId !== "string" || !remote.seasonId ||
      !/^[0-9a-f]{64}$/.test(remote.workspaceRevision || "") ||
      !/^[0-9a-f]{64}$/.test(remote.playerReleaseRevision || "")) {
    throw new Error("The current team workspace could not be verified.");
  }
  const raw = remote.workspace?.playbook;
  let currentPlays;
  try { currentPlays = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (error) {
    throw new Error("The current playbook is invalid.", { cause: error });
  }
  if (!Array.isArray(currentPlays)) throw new Error("The current playbook is invalid.");
  const expectedPlaybook = JSON.stringify(currentPlays);
  const checkPlaybook = async () => {
    check();
    const stored = await _idbGetPlaybook();
    check();
    if (typeof plays === "undefined" || JSON.stringify(plays) !== expectedPlaybook ||
        JSON.stringify(stored) !== expectedPlaybook) {
      throw new Error("The device playbook changed. Save and review it again.");
    }
  };
  await checkPlaybook();
  const candidates = currentPlays.filter((play) => play && typeof play === "object" &&
    !Array.isArray(play) && !play.isSeparator && play.seasonMediaIsolated === true &&
    typeof play.mediaId === "string" && play.mediaId.trim() === play.mediaId &&
    play.mediaId && play.seasonImportOrigin);
  if (!candidates.length) {
    await showModal("There are no imported plays in the current playbook to review.", { title: "Review archived video" });
    check();
    return { cancelled: true };
  }
  let offset = 0;
  let selected = null;
  while (!selected) {
    const items = candidates.slice(offset, offset + 50).map((play, index) => ({
      label: [play.formation, play.play].filter(Boolean).join(" ") || "Unnamed play",
      sublabel: "Imported play in the current season",
      value: { index: offset + index },
    }));
    if (offset > 0) items.push({ label: "Previous plays", value: { offset: Math.max(0, offset - 50) } });
    if (offset + 50 < candidates.length) items.push({ label: "More plays", value: { offset: offset + 50 } });
    const choice = await showListPicker("Choose the current play that should receive a reviewed video.",
      items, { title: "Review archived video" });
    check();
    if (!choice) return { cancelled: true };
    if (Object.prototype.hasOwnProperty.call(choice, "offset") && Number.isSafeInteger(choice.offset) &&
        choice.offset >= 0 && choice.offset < candidates.length) offset = choice.offset;
    else if (Number.isSafeInteger(choice.index) && candidates[choice.index]) selected = candidates[choice.index];
    else throw new Error("The selected play is invalid.");
  }
  const mediaId = selected.mediaId;
  if (currentPlays.filter((play) => play && !play.isSeparator && getPlayMediaId(play) === mediaId).length !== 1) {
    throw new Error("The current play's media identity is ambiguous.");
  }
  const origin = selected.seasonImportOrigin;
  const archive = await readArchive({ archivedSeasonId: origin.seasonId, archiveRevision: origin.workspaceRevision });
  check();
  if (!archive || archive.teamId !== teamId || archive.seasonId !== origin.seasonId ||
      archive.workspaceRevision !== origin.workspaceRevision) {
    throw new Error("The archived playbook could not be verified.");
  }
  let archivedPlays;
  try {
    const archivedRaw = archive.workspace?.playbook;
    archivedPlays = typeof archivedRaw === "string" ? JSON.parse(archivedRaw) : archivedRaw;
  } catch (error) {
    throw new Error("The archived playbook is invalid.", { cause: error });
  }
  const source = _pbResolveSeasonImportOrigin(selected, archive.seasonId, archive.workspaceRevision, archivedPlays);
  const sourceMediaId = getPlayMediaId(source);
  if (!sourceMediaId || sourceMediaId === mediaId) throw new Error("The archived video identity is invalid.");
  const query = { seasonId: archive.seasonId, sourceMediaId };
  const listing = await listVideos(query);
  check();
  if (!listing || listing.ownershipVerified !== false || !Array.isArray(listing.clips) ||
      listing.clips.length > 3 || listing.clips.some((clip) => !clip || typeof clip.id !== "string" ||
        !clip.id || typeof clip.label !== "string" || typeof clip.receiptPresent !== "boolean") ||
      new Set(listing.clips.map((clip) => clip.id)).size !== listing.clips.length) {
    throw new Error("The archived video list is invalid.");
  }
  if (!listing.clips.length) {
    await showModal("No videos were captured for this archived play.", { title: "Review archived video" });
    check();
    return { cancelled: true };
  }
  const chosen = await showListPicker("Choose one video. A captured reference does not prove that it belongs to this play.",
    listing.clips.map((clip, index) => ({
      label: clip.label || "Unnamed video",
      sublabel: clip.receiptPresent ? "Review required" : "Unavailable; use recovery tools",
      value: { index },
    })), { title: "Review archived video" });
  check();
  if (!chosen) return { cancelled: true };
  if (!Number.isSafeInteger(chosen.index) || !listing.clips[chosen.index]) throw new Error("The selected video is invalid.");
  const clip = listing.clips[chosen.index];
  if (!clip.receiptPresent) {
    await showModal("This video cannot be verified. Keep the original and use recovery tools.", { title: "Review archived video" });
    check();
    return { cancelled: true };
  }
  const video = await readVideo({ ...query, clipId: clip.id });
  check();
  if (!video || video.ownershipVerified !== false || !(video.blob instanceof Blob) ||
      video.blob.size <= 0 || video.blob.size > 25 * 1024 * 1024 ||
      !/^video\/[a-z0-9.+-]+$/i.test(video.blob.type) ||
      typeof video.manifestRevision !== "string" || !video.manifestRevision ||
      !/^[0-9a-f]{64}$/.test(video.checksum || "") || !crypto.subtle) {
    throw new Error("The archived video could not be verified.");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await video.blob.arrayBuffer()));
  check();
  if ([...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("") !== video.checksum) {
    throw new Error("The archived video failed its integrity check.");
  }
  const head = await readHead({ target: { mediaId } });
  check();
  if (!head || head.teamId !== teamId || head.seasonId !== remote.seasonId ||
      head.workspaceRevision !== remote.workspaceRevision || head.playerReleaseRevision !== remote.playerReleaseRevision ||
      typeof head.catalogEpoch !== "string" || !head.catalogEpoch ||
      !(head.manifestRevision === null || (typeof head.manifestRevision === "string" && head.manifestRevision))) {
    throw new Error("The team workspace or video list changed. Review it again.");
  }
  await checkPlaybook();
  const url = URL.createObjectURL(video.blob);
  let choice;
  try {
    const sourceLabel = [source.formation, source.play].filter(Boolean).join(" ") || "Unnamed play";
    const targetLabel = [selected.formation, selected.play].filter(Boolean).join(" ") || "Unnamed play";
    const modal = showChoice(
      `Archived play: ${escapeHtml(sourceLabel)}\nCurrent play: ${escapeHtml(targetLabel)}\nVideo: ${escapeHtml(clip.label || "Unnamed video")}\nThe archive does not prove this video belongs to either play. Play it and confirm only if it is correct. The original video will not be changed.\n<div class="pb-archive-diagram-preview"><video controls playsinline preload="metadata" aria-label="Archived video for review" src="${escapeAttr(url)}"></video></div>`,
      { title: "Review archived video", choices: [
        { label: "Cancel", value: "cancel" },
        { label: "I reviewed this video; attach copy", value: "reviewed" },
      ] },
    );
    const overlays = document.querySelectorAll(".custom-modal-overlay");
    const overlay = overlays[overlays.length - 1];
    const player = overlay?.querySelector("video");
    const confirm = overlay?.querySelector('[data-choice-value="reviewed"]');
    if (!player || !confirm) {
      overlay?.querySelector('[data-choice-value="cancel"]')?.click();
      throw new Error("The video review player could not be opened.");
    }
    confirm.disabled = true;
    player.addEventListener("playing", () => { confirm.disabled = false; }, { once: true });
    player.addEventListener("error", () => { confirm.disabled = true; });
    choice = await modal;
    check();
  } finally {
    URL.revokeObjectURL(url);
  }
  if (choice !== "reviewed") return { cancelled: true };
  await checkPlaybook();
  const latest = await readHead({ target: { mediaId } });
  check();
  if (!latest || latest.teamId !== teamId || latest.seasonId !== head.seasonId ||
      latest.workspaceRevision !== head.workspaceRevision || latest.playerReleaseRevision !== head.playerReleaseRevision ||
      latest.catalogEpoch !== head.catalogEpoch || latest.manifestRevision !== head.manifestRevision) {
    throw new Error("The team workspace or video list changed. Review it again.");
  }
  await checkPlaybook();
  const request = {
    confirmed: true, actorId, playerReleaseRevision: remote.playerReleaseRevision,
    target: { teamId, seasonId: remote.seasonId, workspaceRevision: remote.workspaceRevision,
      mediaId, catalogEpoch: head.catalogEpoch, expectedManifestRevision: head.manifestRevision },
    review: { seasonId: archive.seasonId, workspaceRevision: archive.workspaceRevision,
      sourceIndex: origin.sourceIndex, sourceId: origin.sourceId, sourceMediaId,
      sourceClipId: clip.id, sourceManifestRevision: video.manifestRevision, checksum: video.checksum },
  };
  _seasonVideoCopyRequest(request);
  return _resumeSeasonVideoCopy(request, operations);
}

function _pbArchivedSeasonReviewContext(teamId) {
  const initialUser = window.getCurrentAuthUser?.();
  const checkTeam = () => {
    const user = window.getCurrentAuthUser?.();
    if (!user || user.teamId !== teamId || user.username !== initialUser?.username
      || user.role !== initialUser?.role || user.d1UserId !== initialUser?.d1UserId) {
      throw new Error("The team session changed. Reopen the archive to continue.");
    }
  };
  const get = async (url) => {
    checkTeam();
    const response = await fetch(url, {
      credentials: "same-origin", cache: "no-store",
      headers: { "X-BC-Expected-Team": teamId },
    });
    checkTeam();
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      checkTeam();
      throw new Error(payload?.error || "The season archive could not be loaded.");
    }
    return response;
  };
  return { checkTeam, get };
}

function _pbSeasonPlanChecklist(fieldset, labels, selected = new Set()) {
  fieldset.append(document.getElementById("pbSeasonPlanSelection").content.cloneNode(true));
  const search = fieldset.querySelector('[type="search"]');
  const all = fieldset.querySelector("[data-season-matches]");
  const list = fieldset.querySelector(".pb-season-plan-list");
  const pages = fieldset.querySelector("select");
  const status = fieldset.querySelector('[role="status"]');
  const pageSize = 50;
  let matches = [];
  const updateCount = () => {
    const marked = matches.filter((i) => selected.has(i)).length;
    all.disabled = !matches.length;
    all.checked = matches.length > 0 && marked === matches.length;
    all.indeterminate = marked > 0 && marked < matches.length;
    status.textContent = `${selected.size} selected · ${matches.length} matching`;
  };
  function renderPage() {
    const start = Number(pages.value) * pageSize;
    list.replaceChildren(...matches.slice(start, start + pageSize).map((i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = String(i);
      input.checked = selected.has(i);
      label.append(input, ` ${labels[i]}`);
      return label;
    }));
    list.scrollTop = 0;
    updateCount();
  }
  function filter() {
    const needle = search.value.trim().toLowerCase();
    matches = [];
    labels.forEach((text, i) => { if (text.toLowerCase().includes(needle)) matches.push(i); });
    const pageCount = Math.ceil(matches.length / pageSize);
    pages.replaceChildren(...Array.from({ length: pageCount }, (_, i) =>
      new Option(`Page ${i + 1} of ${pageCount}`, String(i))));
    pages.hidden = pageCount <= 1;
    renderPage();
  }
  list.addEventListener("change", ({ target }) => {
    const i = Number(target.value);
    if (target.checked) selected.add(i);
    else selected.delete(i);
    updateCount();
  });
  all.addEventListener("change", () => {
    matches.forEach((i) => { if (all.checked) selected.add(i); else selected.delete(i); });
    renderPage();
  });
  search.addEventListener("input", filter);
  pages.addEventListener("change", renderPage);
  filter();
  return selected;
}

function _pbSeasonPlanPlayLabel(play) {
  return [play?.formation, play?.play, play?.personnel].filter(Boolean).join(" · ") || "Unnamed play";
}

async function _pbReviewNewSeasonPlan(remote, actorId, signal, assertSession, saved, create = false) {
  const readRows = (key) => {
    const raw = remote.workspace[key];
    if (raw === undefined && key === STORAGE_KEYS.TEAM_ROSTER) return [];
    const rows = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(rows)) throw new Error("The published roster or playbook could not be read.");
    return rows;
  };
  const roster = readRows(STORAGE_KEYS.TEAM_ROSTER);
  const playbook = readRows(STORAGE_KEYS.PLAYBOOK);
  const ids = new Set();
  for (const player of roster) {
    if (typeof player?.id !== "string" || !player.id || player.id.trim() !== player.id || ids.has(player.id)) {
      throw new Error("The published roster has missing or duplicate player IDs. Review the roster before planning a season.");
    }
    ids.add(player.id);
  }
  const form = document.getElementById("pbSeasonPlanForm").content.firstElementChild.cloneNode(true);
  const previous = form.elements.previousSeasonName;
  const next = form.elements.nextSeasonName;
  const selectedRoster = new Set();
  const selectedPlays = new Set();
  const planCarryover = (indices) => _pbPlanSeasonImport([], playbook, indices,
    remote.seasonId || "pending-archive", remote.workspaceRevision);
  if (saved !== undefined) {
    if (saved?.schema !== "bcoffense.season-plan/v1" || !Array.isArray(saved.carryover) ||
        !Array.isArray(saved.skipped)) throw new Error("Choose a season plan file, not a backup or playbook.");
    const request = _seasonTransitionRequest(saved.transition);
    if (request.teamId !== remote.teamId || request.actorId !== actorId || request.expectedSeasonId !== remote.seasonId ||
        request.expectedWorkspaceRevision !== remote.workspaceRevision || request.expectedPlayerReleaseRevision !== remote.playerReleaseRevision) {
      throw new Error("This plan belongs to a different account, season, or published revision. Start a new plan.");
    }
    const returning = new Set(request.selectedPlayerIds);
    roster.forEach((player, index) => { if (returning.has(player.id)) selectedRoster.add(index); });
    const indices = [...saved.carryover.map((row) => row?.sourceIndex), ...saved.skipped.map((row) => row?.index)]
      .sort((a, b) => a - b);
    const { added, skipped } = planCarryover(indices);
    if (selectedRoster.size !== returning.size || added.length !== saved.carryover.length ||
        added.some(({ seasonImportOrigin: row }, i) => row.sourceIndex !== saved.carryover[i]?.sourceIndex ||
          row.sourceId !== saved.carryover[i]?.sourceId) ||
        skipped.length !== saved.skipped.length || skipped.some((row, i) =>
          row.index !== saved.skipped[i]?.index || row.reason !== saved.skipped[i]?.reason)) {
      throw new Error("The selections in this plan do not match the published roster or playbook.");
    }
    indices.forEach((i) => selectedPlays.add(i));
    previous.value = request.previousSeasonName;
    next.value = request.nextSeasonName;
  }
  if (remote.seasonId !== null) {
    previous.disabled = true;
    previous.closest("label").hidden = true;
  }
  form.addEventListener("submit", (event) => event.preventDefault());
  const players = _pbSeasonPlanChecklist(form.elements.roster, roster.map(formatTeamPlayerLabel), selectedRoster);
  const playsToKeep = _pbSeasonPlanChecklist(form.elements.plays, playbook.map(_pbSeasonPlanPlayLabel), selectedPlays);
  form.elements.plays.hidden = create;
  while (true) {
    const choice = await showChoice(
      "Use the published team workspace, not unsynced device edits. Start with zero plays; select any plays you would bring back afterward. Leave both lists empty for a clean start.",
      { title: create ? "Create a new season" : "Plan a new season", form, signal, choices: [
        { label: "Review plan", value: "review" }, { label: "Cancel", value: "cancel" },
      ] },
    );
    if (choice !== "review") return null;
    assertSession();
    const transition = _seasonTransitionRequest({
      teamId: remote.teamId, actorId, expectedSeasonId: remote.seasonId,
      expectedWorkspaceRevision: remote.workspaceRevision, expectedPlayerReleaseRevision: remote.playerReleaseRevision,
      previousSeasonName: previous.disabled ? "Existing season" : previous.value.trim(),
      nextSeasonName: next.value.trim(), selectedPlayerIds: [...players].map((i) => roster[i].id),
      ...(create ? { mediaPolicy: "preserve-and-reattach" } : {}),
    });
    // On the first transition the archive ID is assigned by the server, not by this planner.
    const indices = [...playsToKeep].sort((a, b) => a - b);
    const { added, skipped } = planCarryover(indices);
    const carryover = added.map(({ seasonImportOrigin: { sourceIndex, sourceId } }) =>
      ({ sourceIndex, sourceId, label: _pbSeasonPlanPlayLabel(playbook[sourceIndex]) }));
    const outcome = await showChoice(
      `New season: ${escapeHtml(transition.nextSeasonName)}\n` +
      `Archive: ${playbook.length} published plays. Start with 0 plays and ${players.size} of ${roster.length} roster players. Team name and branding colors/logo carry forward; scripts, wristbands, and call sheets do not.\n` +
      `Optional carryover after reset: ${added.length} eligible; ${skipped.length} skipped (duplicate, invalid, or missing identity). Old player assignments and media are not brought forward. Review notes and player rules before reusing a play.\n` +
      (create
        ? "Old diagrams and videos are retained for recovery, not automatically attached to the new season. Import selected archived plays afterward and attach new media as needed. Other open tabs and old saved device work stay in the old season."
        : "Keep the downloaded plan with your team files. You can reopen it here under this account while the published revision is unchanged. This is not a backup. Nothing will be archived, reset, or published."),
      { title: "Review season plan", signal, choices: [
        { label: create ? "Create season" : "Download plan", value: "download" }, { label: "Edit selections", value: "edit" }, { label: "Close", value: "cancel" },
      ] },
    );
    if (!outcome || outcome === "cancel") return null;
    assertSession();
    if (outcome === "download") return {
      schema: "bcoffense.season-plan/v1", transition, carryover, skipped,
    };
  }
}

async function _pbChooseArchivedPlaybook(context, title) {
  const { get, checkTeam } = context;
  let offset = 0;
  let season;
  while (!season) {
    const response = await get(`/workspace/seasons?offset=${offset}`);
    const page = await response.json();
    checkTeam();
    if (!page.ok || !Array.isArray(page.seasons)
      || page.seasons.some((item) => !item || typeof item.id !== "string" || !item.id)
      || (page.nextOffset !== null && (!Number.isInteger(page.nextOffset) || page.nextOffset <= offset))) {
      throw new Error("The season list is invalid.");
    }
    const items = page.seasons.map((item) => ({
      label: String(item.name || "Unnamed season"),
      value: { seasonId: item.id },
    }));
    if (offset > 0) items.push({ label: "Previous seasons", value: { offset: Math.max(0, offset - 50) } });
    if (page.nextOffset !== null) items.push({ label: "More seasons", value: { offset: page.nextOffset } });
    if (!items.length) {
      await showModal("No archived seasons are available.", { title });
      return null;
    }
    const chosen = await showListPicker("Choose an archived season.", items, { title });
    checkTeam();
    if (!chosen) return null;
    if (Object.prototype.hasOwnProperty.call(chosen, "offset")) offset = chosen.offset;
    else season = chosen.seasonId;
  }
  const response = await get(`/workspace/seasons?seasonId=${encodeURIComponent(season)}`);
  const archive = await response.json();
  checkTeam();
  if (!archive.ok || !archive.workspace) throw new Error("The archived workspace is invalid.");
  const raw = archive.workspace.playbook;
  const archivedPlays = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(archivedPlays)) throw new Error("The archived playbook is invalid.");
  return { season, archivedPlays, archiveSeason: archive.season };
}

async function reviewArchivedSeasonPlays() {
  const teamId = window.getCurrentAuthUser?.()?.teamId;
  if (!teamId) {
    showToast("Sign in to your team before reviewing archived plays.", { type: "warning", duration: 5000 });
    return;
  }
  const context = _pbArchivedSeasonReviewContext(teamId);
  try {
    const archive = await _pbChooseArchivedPlaybook(context, "Archived plays");
    if (!archive) return;
    const { archivedPlays } = archive;
    if (!archivedPlays.every((play) => play && typeof play === "object" && !Array.isArray(play))) {
      throw new Error("The archived playbook contains an invalid play.");
    }
    if (!archivedPlays.length) {
      await showModal("This archived playbook is empty.", { title: "Archived plays" });
      return;
    }
    let offset = 0;
    while (true) {
      const items = archivedPlays.slice(offset, offset + 50).map((play, index) => ({
        label: [play.formation, play.play].filter(Boolean).join(" ") || "Unnamed play",
        sublabel: String(play.personnel || ""),
        value: { index: offset + index },
      }));
      if (offset > 0) items.push({ label: "Previous plays", value: { offset: Math.max(0, offset - 50) } });
      if (offset + 50 < archivedPlays.length) items.push({ label: "More plays", value: { offset: offset + 50 } });
      const chosen = await showListPicker(
        "Choose a play to review. This does not import or change anything.",
        items,
        { title: "Archived plays" },
      );
      context.checkTeam();
      if (!chosen) return;
      if (Object.prototype.hasOwnProperty.call(chosen, "offset")) {
        offset = chosen.offset;
        continue;
      }
      const play = archivedPlays[chosen.index];
      if (!play) throw new Error("The archived play selection is invalid.");
      const fields = [
        ["Type", "type"], ["Personnel", "personnel"], ["Formation", "formation"],
        ["Formation tags", "formTag1", "formTag2"], ["Back", "back"],
        ["Pre-Shift", "preShifts"], ["Shift", "shift"], ["Motion", "motion"], ["Protection", "protection"],
        ["Line call", "lineCall"], ["Play", "play"], ["Play tags", "playTag1", "playTag2"],
        ["Base play", "basePlay"], ["One-word call", "oneWord"],
        ["Key positions", "keyPlayer1", "keyPlayer2", "keyPlayer3"],
        ["Notes", "notes"],
      ];
      const details = fields.map(([label, ...keys]) => {
        const values = keys.map((key) => String(play[key] || "").trim()).filter(Boolean);
        return values.length ? `${label}: ${escapeHtml(values.join(" / "))}` : "";
      }).filter(Boolean);
      await showModal(
        ["Read-only review. Plays and media are not imported.", ...details].join("\n"),
        { title: "Archived play" },
      );
      context.checkTeam();
    }
  } catch (error) {
    console.warn("Archived play review failed:", error);
    showToast(error?.message || "The archived plays could not be reviewed.", { type: "error", duration: 6000 });
  }
}

async function previewArchivedSeasonImport(importSelected = false) {
  const teamId = window.getCurrentAuthUser?.()?.teamId;
  if (!teamId) {
    showToast("Sign in to your team before previewing archived plays.", { type: "warning", duration: 5000 });
    return;
  }
  const context = _pbArchivedSeasonReviewContext(teamId);
  try {
    const archive = await _pbChooseArchivedPlaybook(context, "Preview season import");
    if (!archive) return;
    if (typeof plays === "undefined" || !Array.isArray(plays)) {
      throw new Error("The current playbook is unavailable. Reopen this preview after it loads.");
    }
    const originalPlaybook = JSON.stringify(plays);
    const session = importSelected ? _pbPlaybookWriteSession() : null;
    if (importSelected) {
      if (!isActionAllowedForRole("savePlayEditor")) {
        throw new Error("Workspace edit access is required to import archived plays.");
      }
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
      if (!window.workspaceScope.matches(settings.workspaceSeasonOrigin)) {
        throw new Error("Open the current season before importing archived plays.");
      }
    }
    const { season, archivedPlays, archiveSeason } = archive;
    if (archiveSeason?.id !== season) throw new Error("The archived season could not be verified.");
    if (!archivedPlays.length) {
      await showModal("This archived playbook is empty.", { title: "Preview season import" });
      return;
    }
    if (!/^[0-9a-f]{64}$/.test(archiveSeason.workspaceRevision || "")) {
      throw new Error("Season import requires a verified archive revision.");
    }
    const form = document.createElement("form");
    form.className = "pb-season-plan";
    const group = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Archived plays";
    group.append(legend);
    form.append(group);
    form.addEventListener("submit", (event) => event.preventDefault());
    const selected = _pbSeasonPlanChecklist(group, archivedPlays.map(_pbSeasonPlanPlayLabel));
    const choice = await showChoice(importSelected
      ? "Select archived plays to add to this season. Old player assignments, diagrams, and videos will not be attached."
      : "Select plays to compare with the current playbook. Nothing is imported.", {
      title: importSelected ? "Import previous plays" : "Preview season import", form, choices: [
        { label: "Preview selected plays", value: "preview" }, { label: "Cancel", value: "cancel" },
      ],
    });
    context.checkTeam();
    if (choice !== "preview") return;
    if (JSON.stringify(plays) !== originalPlaybook) {
      throw new Error("The current playbook changed. Reopen the preview before selecting plays.");
    }
    const plan = _pbPlanSeasonImport(plays, archivedPlays, [...selected].sort((a, b) => a - b), season, archiveSeason.workspaceRevision);
    plan.added.forEach((play) =>
      _pbResolveSeasonImportOrigin(play, season, archiveSeason.workspaceRevision, archivedPlays));
    const count = (reason) => plan.skipped.filter((item) => item.reason === reason).length;
    if (importSelected && plan.added.length) {
      const confirmed = await showConfirm(
        `Add ${plan.added.length} plays to this season? ${plan.skipped.length} were skipped. Existing plays stay unchanged. Review notes and player rules before using the imported plays.`,
        { title: "Import previous plays", confirmText: "Import plays" },
      );
      context.checkTeam();
      if (!confirmed) return;
      const stored = await storageManager.getPlaybook({ requireReliableRead: true });
      if (JSON.stringify(stored) !== originalPlaybook) throw new Error("The saved playbook changed. Reopen the import.");
      const candidate = plays.concat(plan.added);
      const options = {};
      if (!plays.length) {
        if (!await _bootstrapCheckEmptySeason()) throw new Error("The new season must finish loading before importing plays.");
        options.assertFirstSeason = () => {
          if (!_bootstrapIsConfirmedEmptySeason() || appStartup.shouldSuppressCloudAutoPush(STORAGE_KEYS.PLAYBOOK, "first-season-play")) {
            throw new Error("The season or startup state changed before importing plays.");
          }
        };
      }
      await _pbCommitCsvImport(candidate, originalPlaybook, originalPlaybook, session, options);
      plays = candidate;
      filteredPlays = [...plays];
      selectedRowIndex = -1;
      invalidateFilterCache();
      filterPlays();
      showToast(`${plan.added.length} plays imported. Assign current roster players and attach media before use.`, {
        type: "success", duration: 6000,
      });
      return;
    }
    await showModal(
      `${plan.added.length} could be imported; ${count("duplicate")} already present, ${count("missing-identity")} missing identity, ${count("invalid-play")} invalid.\n\nThis is a preview only: no plays or media were imported. Player names and lineup assignments would be cleared; notes and player rules still need review.`,
      { title: "Preview season import" },
    );
    context.checkTeam();
  } catch (error) {
    console.warn("Season import preview failed:", error);
    showToast(error?.message || "The season import could not be previewed.", { type: "error", duration: 6000 });
  }
}

function importArchivedSeasonPlays() {
  return previewArchivedSeasonImport(true);
}

async function reviewArchivedSeasonDiagram() {
  const teamId = window.getCurrentAuthUser?.()?.teamId;
  if (!teamId) {
    showToast("Sign in to your team before reviewing archived diagrams.", { type: "warning", duration: 5000 });
    return;
  }
  const context = _pbArchivedSeasonReviewContext(teamId);
  const { get, checkTeam } = context;
  try {
    const archive = await _pbChooseArchivedPlaybook(context, "Archived diagrams");
    if (!archive) return;
    const { season, archivedPlays } = archive;
    const candidates = archivedPlays.filter((play) => play && typeof play === "object"
      && typeof play.mediaId === "string" && play.mediaId.trim());
    if (!candidates.length) {
      await showModal("This archived playbook has no recorded media IDs. Keep the original data for recovery.", { title: "Archived diagrams" });
      return;
    }
    let offsetPlays = 0;
    let selected;
    while (!selected) {
      const items = candidates.slice(offsetPlays, offsetPlays + 50).map((play) => ({
        label: [play.formation, play.play].filter(Boolean).join(" ") || "Unnamed play",
        sublabel: "Recorded media ID; diagram ownership is unverified",
        value: { play },
      }));
      if (offsetPlays > 0) items.push({ label: "Previous plays", value: { offset: Math.max(0, offsetPlays - 50) } });
      if (offsetPlays + 50 < candidates.length) items.push({ label: "More plays", value: { offset: offsetPlays + 50 } });
      const chosen = await showListPicker("Choose a recorded play to review its captured diagram. The link may be incorrect.", items, { title: "Archived diagrams" });
      checkTeam();
      if (!chosen) return;
      if (Object.prototype.hasOwnProperty.call(chosen, "offset")) offsetPlays = chosen.offset;
      else selected = chosen.play;
    }
    const diagram = await get(`/workspace/season-diagram?seasonId=${encodeURIComponent(season)}&mediaId=${encodeURIComponent(selected.mediaId)}`);
    if (diagram.headers.get("X-BC-Archive-Ownership") !== "unverified") {
      throw new Error("The archived diagram response could not be verified.");
    }
    const blob = await diagram.blob();
    checkTeam();
    if (!blob.size || !["image/jpeg", "image/png", "image/webp"].includes(blob.type)) {
      throw new Error("The archived diagram response is invalid.");
    }
    const url = URL.createObjectURL(blob);
    let downloadStarted = false;
    try {
      const label = [selected.formation, selected.play].filter(Boolean).join(" ") || "Unnamed play";
      const choice = await showChoice(
        `Selected archived play: ${escapeHtml(label)}\nThis is a captured diagram reference, not proof it belongs to this play. Verify it visually before using it. Downloading does not attach or publish the diagram.\n<div class="pb-archive-diagram-preview"><img src="${escapeAttr(url)}" alt="Archived diagram for review"></div>`,
        {
          title: "Archived diagram review",
          choices: [
            { label: "Close", value: "close" },
            { label: "Download image", value: "download" },
          ],
        },
      );
      checkTeam();
      if (choice === "download") {
        const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[blob.type];
        const link = document.createElement("a");
        link.href = url;
        link.download = `bcoffense-archived-diagram.${extension}`;
        document.body.appendChild(link);
        try {
          link.click();
          downloadStarted = true;
        } finally {
          link.remove();
        }
      }
    } finally {
      if (downloadStarted) setTimeout(() => URL.revokeObjectURL(url), 1000);
      else URL.revokeObjectURL(url);
    }
  } catch (error) {
    console.warn("Archived diagram review failed:", error);
    showToast(error?.message || "The archived diagram could not be reviewed.", { type: "error", duration: 6000 });
  }
}

async function reviewArchivedSeasonVideo() {
  const teamId = window.getCurrentAuthUser?.()?.teamId;
  if (!teamId) {
    showToast("Sign in to your team before reviewing archived videos.", { type: "warning", duration: 5000 });
    return;
  }
  const context = _pbArchivedSeasonReviewContext(teamId);
  const { get, checkTeam } = context;
  try {
    const archive = await _pbChooseArchivedPlaybook(context, "Archived videos");
    if (!archive) return;
    const candidates = archive.archivedPlays.filter((play) => play && typeof play === "object"
      && typeof play.mediaId === "string" && play.mediaId.trim());
    if (!candidates.length) {
      await showModal("This archived playbook has no recorded media IDs. Keep the original data for recovery.", { title: "Archived videos" });
      return;
    }
    let offset = 0;
    let selected;
    while (!selected) {
      const items = candidates.slice(offset, offset + 50).map((play) => ({
        label: [play.formation, play.play].filter(Boolean).join(" ") || "Unnamed play",
        sublabel: "Recorded media ID; video ownership is unverified",
        value: { play },
      }));
      if (offset > 0) items.push({ label: "Previous plays", value: { offset: Math.max(0, offset - 50) } });
      if (offset + 50 < candidates.length) items.push({ label: "More plays", value: { offset: offset + 50 } });
      const chosen = await showListPicker(
        "Choose a recorded play to review captured videos. The link may be incorrect.",
        items, { title: "Archived videos" },
      );
      checkTeam();
      if (!chosen) return;
      if (Object.prototype.hasOwnProperty.call(chosen, "offset")) offset = chosen.offset;
      else selected = chosen.play;
    }
    const base = `/workspace/season-clip?seasonId=${encodeURIComponent(archive.season)}&sig=${encodeURIComponent(selected.mediaId)}`;
    const response = await get(base);
    const listing = await response.json();
    checkTeam();
    if (!listing.ok || listing.ownershipVerified !== false || !Array.isArray(listing.clips)
      || listing.clips.some((clip) => !clip || typeof clip.id !== "string"
        || typeof clip.label !== "string" || typeof clip.receiptPresent !== "boolean")) {
      throw new Error("The archived video list is invalid.");
    }
    if (!listing.clips.length) {
      await showModal("No videos were captured for this media ID.", { title: "Archived videos" });
      return;
    }
    const chosen = await showListPicker(
      "A receipt does not prove ownership or guarantee the video is available. Videos without receipts require manual recovery.",
      listing.clips.map((clip) => ({
        label: clip.label || "Unnamed video",
        sublabel: clip.receiptPresent ? "Receipt present; ownership unverified" : "No verifiable receipt; use recovery tools",
        value: clip,
      })),
      { title: "Archived videos" },
    );
    checkTeam();
    if (!chosen) return;
    if (!chosen.receiptPresent) {
      await showModal("This video cannot be previewed from its archived reference. Keep the original files and use recovery tools.", { title: "Archived videos" });
      return;
    }
    const video = await get(`${base}&id=${encodeURIComponent(chosen.id)}`);
    if (video.headers.get("X-BC-Archive-Ownership") !== "unverified") {
      throw new Error("The archived video response could not be verified.");
    }
    const blob = await video.blob();
    checkTeam();
    if (!blob.size || !/^video\/[a-z0-9.+-]+$/i.test(blob.type)) {
      throw new Error("The archived video response is invalid.");
    }
    const url = URL.createObjectURL(blob);
    try {
      const label = [selected.formation, selected.play].filter(Boolean).join(" ") || "Unnamed play";
      await showModal(
        `Selected archived play: ${escapeHtml(label)}\nThis is a captured video reference, not proof it belongs to this play. Verify it visually before using it. Reviewing does not attach or publish the video.\n<div class="pb-archive-diagram-preview"><video controls playsinline preload="metadata" src="${escapeAttr(url)}"></video></div>`,
        { title: "Archived video review" },
      );
      checkTeam();
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (error) {
    console.warn("Archived video review failed:", error);
    showToast(error?.message || "The archived video could not be reviewed.", { type: "error", duration: 6000 });
  }
}

const _CSV_COLUMN_MAP = {
  playtype: "type",
  type: "type",
  personnel: "personnel",
  formation: "formation",
  formtag1: "formTag1",
  formtag2: "formTag2",
  under: "under",
  back: "back",
  preshift: "preShifts",
  preshifts: "preShifts",
  shift: "shift",
  motion: "motion",
  protection: "protection",
  linecall: "lineCall",
  play: "play",
  playtag1: "playTag1",
  playtag2: "playTag2",
  baseplay: "basePlay",
  formationtype: "formationFamily",
  formationfamily: "formationFamily",
  playfamily: "playFamily",
  playsubfamily: "playSubfamily",
  series: "series",
  oneword: "oneWord",
  preferredsituation: "preferredSituation",
  preferreddown: "preferredDown",
  preferreddistance: "preferredDistance",
  preferredhash: "preferredHash",
  preferredfieldposition: "preferredFieldPosition",
  tempo: "tempo",
  practicefront: "practiceFront",
  practicedefense: "practiceDefense",
  practicecoverage: "practiceCoverage",
  practiceblitz: "practiceBlitz",
  practicestunt: "practiceStunt",
  keyplayer1: "keyPlayer1",
  keyplayer2: "keyPlayer2",
  keyplayer3: "keyPlayer3",
  keyplayername1: "keyPlayerName1",
  keyplayername2: "keyPlayerName2",
  keyplayername3: "keyPlayerName3",
  constraint1: "constraint1",
  constraint2: "constraint2",
  constraint3: "constraint3",
  constrant1: "constraint1",
  constrant2: "constraint2",
  constrant3: "constraint3",
  hitchart1: "hitChart1",
  hitchart2: "hitChart2",
  hitchart3: "hitChart3",
  keyplayer1hitchart: "hitChart1",
  keyplayer2hitchart: "hitChart2",
  keyplayer3hitchart: "hitChart3",
  preferredsitutation: "preferredSituation",
  preferredsitution: "preferredSituation",
  deadvs: "deadVs",
  opponent: "opponent",
  notes: "notes",
  opposite: "csvOpposite",
  oppositeplay: "csvOpposite",
  sameas: "csvSameAs",
  sameasplays: "csvSameAs",
  playernotes: "playerNotes",
  playernote: "playerNotes",
  coachnotes: "playerNotes",
  coachesnotes: "playerNotes",
};

const _CSV_POS_KEYS = [
  "type",
  "personnel",
  "formation",
  "formTag1",
  "formTag2",
  "under",
  "back",
  "shift",
  "motion",
  "protection",
  "lineCall",
  "play",
  "playTag1",
  "playTag2",
  "basePlay",
  "oneWord",
  "preferredSituation",
  "preferredDown",
  "preferredDistance",
  "preferredHash",
  "preferredFieldPosition",
  "tempo",
  "practiceFront",
  "practiceDefense",
  "practiceCoverage",
  "practiceBlitz",
  "practiceStunt",
  "keyPlayer1",
  "keyPlayer2",
  "keyPlayer3",
  "keyPlayerName1",
  "keyPlayerName2",
  "keyPlayerName3",
  "constraint1",
  "constraint2",
  "constraint3",
  "hitChart1",
  "hitChart2",
  "hitChart3",
  "deadVs",
  "opponent",
  "notes",
  "playerNotes",
  "formationFamily",
  "playFamily",
  "playSubfamily",
  "series",
  "preShifts",
];

function* _pbCsvRecords(text) {
  const input = text.replace(/^\uFEFF/, "");
  let values = [];
  let field = "";
  let state = "unquoted";
  let reason = "";
  let line = 1;
  let recordLine = 1;

  function finishField() {
    values.push(state === "unquoted" ? field.trim() : field);
    field = "";
    state = "unquoted";
  }

  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    const next = input[index + 1];
    if (state === "quoted") {
      if (char === '"' && next === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        state = "closed";
      } else {
        field += char;
        if (char === "\n" || (char === "\r" && next !== "\n")) line++;
      }
      continue;
    }

    if (char === ",") {
      finishField();
    } else if (char === "\r" || char === "\n") {
      finishField();
      if (reason || values.length > 1 || values[0]) yield { values, line: recordLine, reason };
      if (char === "\r" && next === "\n") index++;
      recordLine = ++line;
      values = [];
      reason = "";
    } else if (state === "closed") {
      if (char.trim()) reason ||= "Unexpected content after a closing quote";
    } else if (char === '"' && !field.trim()) {
      field = "";
      state = "quoted";
    } else {
      if (char === '"') reason ||= "Unexpected quote in an unquoted field";
      field += char;
    }
  }
  if (state === "quoted") reason ||= "Unclosed quoted field";
  finishField();
  if (reason || values.length > 1 || values[0]) yield { values, line: recordLine, reason };
}

function parseCSV(text) {
  const records = _pbCsvRecords(text);
  const firstRecord = records.next().value;
  const headers = firstRecord?.values || [];
  const headerFields = headers.map((name) => {
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return Object.hasOwn(_CSV_COLUMN_MAP, key) ? _CSV_COLUMN_MAP[key] : "";
  });
  const recognized = headerFields.filter(Boolean);
  const useHeaders = !firstRecord?.reason && (recognized.length >= 3 ||
    (headers.length < 10 && recognized.includes("play")));
  const plays = [];
  const skippedRows = [];
  const presentFields = [];
  const groupNames = new Map(PLAY_EDITOR_TAG_FIELDS.map(({ key }) => [key, new Map()]));

  function readPlay({ values, line, reason }) {
    const requiredColumns = useHeaders ? Math.min(headers.length, 3) : 10;
    if (reason || values.length < requiredColumns) {
      skippedRows.push({ line, reason: reason || `Too few columns (${values.length})` });
      return;
    }

    const play = {};
    const positions = useHeaders ? headerFields : _CSV_POS_KEYS;
    const loadedFields = new Set();
    _CSV_POS_KEYS.forEach((key) => { play[key] = ""; });
    for (let column = 0; column < positions.length && column < values.length; column++) {
      const key = positions[column];
      if (!key) continue;
      play[key] = values[column];
      loadedFields.add(key);
    }

    if (![play.formation, play.play, play.type].some((value) => value.trim())) {
      skippedRows.push({ line, reason: "Missing formation, play, and type" });
      return;
    }
    for (const [key, vocabulary] of groupNames) {
      if (!play[key]) continue;
      const names = playGroupNames(play[key], key, vocabulary);
      for (const name of names) vocabulary.set(name.toLowerCase(), name);
      play[key] = names.join(",");
    }
    plays.push(play);
    presentFields.push([...loadedFields]);
  }

  if (firstRecord && !useHeaders) readPlay(firstRecord);
  for (const record of records) readPlay(record);
  if (skippedRows.length > 0) {
    console.warn(`parseCSV: skipped ${skippedRows.length} invalid row(s)`);
  }

  return {
    plays,
    skipped: skippedRows,
    fieldMapping: {
      recognized: useHeaders ? recognized : [],
      unrecognized: useHeaders ? headers.filter((name, index) => name.trim() && !headerFields[index]) : [],
      usedHeaders: useHeaders,
      presentFields,
    },
  };
}

const _MERGE_FIELDS = [
  "type",
  "personnel",
  "formation",
  "formTag1",
  "formTag2",
  "under",
  "back",
  "shift",
  "motion",
  "protection",
  "lineCall",
  "play",
  "playTag1",
  "playTag2",
  "basePlay",
  "oneWord",
  "preferredSituation",
  "preferredDown",
  "preferredDistance",
  "preferredHash",
  "preferredFieldPosition",
  "tempo",
  "practiceFront",
  "practiceDefense",
  "practiceCoverage",
  "practiceBlitz",
  "practiceStunt",
  "keyPlayer1",
  "keyPlayer2",
  "keyPlayer3",
  "keyPlayerName1",
  "keyPlayerName2",
  "keyPlayerName3",
  "constraint1",
  "constraint2",
  "constraint3",
  "hitChart1",
  "hitChart2",
  "hitChart3",
  "deadVs",
  "opponent",
  "notes",
  "playerNotes",
  "formationFamily",
  "playFamily",
  "playSubfamily",
  "series",
  "preShifts",
];

const _MERGE_KEEP = new Set([
  "reps",
  "notes",
  "hash",
  "defFront",
  "defCoverage",
  "defStunt",
  "defBlitz",
  "id",
  "isSeparator",
  "label",
  "isBlank",
]);

function _mKey(play) {
  return (
    (play.formation || "").toLowerCase().trim() +
    "\0" +
    (play.play || "").toLowerCase().trim()
  );
}

function _mFullKey(play) {
  return (
    (play.type || "").toLowerCase().trim() +
    "\0" +
    (play.personnel || "").toLowerCase().trim() +
    "\0" +
    (play.formation || "").toLowerCase().trim() +
    "\0" +
    (play.play || "").toLowerCase().trim()
  );
}

function _smartMerge(existing, incoming, presentFields = null) {
  const eMatched = new Uint8Array(existing.length);
  const nMatched = new Uint8Array(incoming.length);
  const pairs = [];

  // CSV IDs are generated at import. Match only one-to-one groups, from
  // most specific to least specific. Removing a paired row must never turn
  // an ambiguous name into evidence for the remaining row.
  const names = new Set(existing.map(_mKey));
  const ambiguous = [];
  // A truncated row cannot identify a play by an omitted column.
  const callFields = WORKFLOW_CALL_FIELDS.filter((field) =>
    !presentFields || presentFields.every((fields) => fields.includes(field)));
  const identityFields = [...new Set(["formation", "play", ...callFields])];
  const keys = [(play) => workflowCallKey(play, identityFields)];
  if (["type", "personnel"].every((field) => callFields.includes(field))) keys.push(_mFullKey);
  keys.push(_mKey);
  for (const keyFor of keys) {
    const uniqueIndexes = (list) => {
      const indexes = new Map();
      list.forEach((play, index) => {
        const key = keyFor(play);
        indexes.set(key, indexes.has(key) ? null : index);
      });
      return indexes;
    };
    const oldRows = uniqueIndexes(existing);
    for (const [key, ni] of uniqueIndexes(incoming)) {
      const ei = oldRows.get(key);
      if (ni == null || ei == null || eMatched[ei] || nMatched[ni]) continue;
      eMatched[ei] = 1;
      nMatched[ni] = 1;
      pairs.push({ ei, ni });
    }
  }

  const updated = [];
  const unchanged = [];
  for (const pair of pairs) {
    const oldPlay = existing[pair.ei];
    const newPlay = incoming[pair.ni];
    const changes = [];
    const fields = Array.isArray(presentFields?.[pair.ni])
      ? _MERGE_FIELDS.filter((field) => presentFields[pair.ni].includes(field))
      : _MERGE_FIELDS;
    for (const field of fields) {
      const oldValue = String(oldPlay[field] ?? "");
      const newValue = String(newPlay[field] ?? "");
      if (oldValue !== newValue) {
        changes.push({ field, from: oldValue, to: newValue });
      }
    }
    (changes.length ? updated : unchanged).push({ ...pair, changes, fields });
  }

  const added = [];
  incoming.forEach((_, index) => {
    if (nMatched[index]) return;
    if (names.has(_mKey(incoming[index]))) ambiguous.push(incoming[index]);
    else added.push(index);
  });
  const removed = [];
  existing.forEach((_, index) => {
    if (!eMatched[index]) removed.push(index);
  });

  const merged = existing.map((play) => ({ ...play }));
  for (const update of updated) {
    const target = merged[update.ei];
    const source = incoming[update.ni];
    for (const { field } of update.changes) {
      setPlayFieldPreservingRosterIdentity(target, field, source[field] || "");
    }
  }
  const addedPlays = added.map((index) => ({ ...incoming[index] }));
  merged.push(...addedPlays);

  return {
    merged,
    report: {
      updated,
      unchanged,
      added,
      removed,
      addedPlays,
      ambiguous,
      removedPlays: removed.map((index) => existing[index]),
      totalExisting: existing.length,
      totalNew: incoming.length,
      totalMerged: merged.length,
    },
  };
}

function _mergeUpdateRefs(existing, incoming, report) {
  if (report.updated.length === 0) {
    return { wristbands: 0, scripts: 0, callsheet: 0 };
  }

  const sourceIndex = {};
  const updates = new Map(report.updated.map((update) => [
    existing[update.ei],
    {
      next: incoming[update.ni],
      fields: update.changes?.map(({ field }) => field) || update.fields || _MERGE_FIELDS,
    },
  ]));

  let wristbandCount = 0;
  let scriptCount = 0;
  let callSheetCount = 0;

  function applyUpdate(ref, isScript = false) {
    const old = resolveWorkflowReference(ref, existing, sourceIndex);
    const update = updates.get(old);
    if (!update) return false;
    let changed = false;
    for (const field of update.fields) {
      // Preserve local wording, variant adjustments and manual coaching fields.
      if (isScript && _MERGE_KEEP.has(field)) continue;
      if (String(ref[field] ?? "") !== String(old[field] ?? "")) continue;
      const next = update.next[field] ?? "";
      if (String(ref[field] ?? "") === String(next)) continue;
      setPlayFieldPreservingRosterIdentity(ref, field, next);
      changed = true;
    }
    return changed;
  }

  const savedWristbands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [], { throwOnError: true });
  let wristbandsDirty = false;
  for (const wristband of savedWristbands) {
    if (!wristband.cards) continue;
    for (const card of wristband.cards) {
      const cells = Array.isArray(card) ? card : card?.data;
      if (!Array.isArray(cells)) continue;
      for (const cell of cells) {
        if (applyUpdate(cell)) {
          wristbandCount++;
          wristbandsDirty = true;
        }
      }
    }
  }
  if (wristbandsDirty) {
    if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, savedWristbands)) {
      throw new Error("Could not save updated wristband references.");
    }
  }

  if (typeof wristbandCards !== "undefined" && Array.isArray(wristbandCards)) {
    for (const card of wristbandCards) {
      const cells = Array.isArray(card) ? card : card?.data;
      if (!Array.isArray(cells)) continue;
      for (const cell of cells) {
        if (applyUpdate(cell)) {
          wristbandCount++;
        }
      }
    }
  }

  // Leave unrelated documents, historical versions and legacy object keys
  // intact. Normalizing the whole library here would rewrite other records.
  const savedScripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [], { throwOnError: true });
  if (!savedScripts || typeof savedScripts !== "object") throw new Error("Saved scripts are invalid.");
  let scriptsDirty = false;
  for (const savedScript of Object.values(savedScripts)) {
    if (!Array.isArray(savedScript?.plays)) continue;
    for (const item of savedScript.plays) {
      if (applyUpdate(item, true)) {
        scriptCount++;
        scriptsDirty = true;
      }
    }
  }
  if (scriptsDirty) {
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) {
      throw new Error("Could not save updated script references.");
    }
  }

  if (typeof script !== "undefined" && Array.isArray(script)) {
    for (const item of script) {
      if (applyUpdate(item, true)) scriptCount++;
    }
  }

  const savedCallSheet = storageManager.get(STORAGE_KEYS.CALL_SHEET, null, { throwOnError: true });
  let callSheetDirty = false;
  if (savedCallSheet) {
    for (const categoryId of Object.keys(savedCallSheet)) {
      const bucket = savedCallSheet[categoryId];
      for (const side of ["left", "right"]) {
        if (!bucket[side]) continue;
        for (const play of bucket[side]) {
          if (applyUpdate(play)) {
            callSheetCount++;
            callSheetDirty = true;
          }
        }
      }
    }
    if (callSheetDirty) {
      if (!storageManager.set(STORAGE_KEYS.CALL_SHEET, savedCallSheet)) {
        throw new Error("Could not save updated call sheet references.");
      }
      callSheet = savedCallSheet;
    }
  }

  if (!callSheetDirty && typeof callSheet !== "undefined" && callSheet) {
    for (const categoryId of Object.keys(callSheet)) {
      const bucket = callSheet[categoryId];
      for (const side of ["left", "right"]) {
        if (!bucket[side]) continue;
        for (const play of bucket[side]) {
          if (applyUpdate(play)) callSheetCount++;
        }
      }
    }
  }

  return {
    wristbands: wristbandCount,
    scripts: scriptCount,
    callsheet: callSheetCount,
  };
}

function _pbMergeAmbiguityHtml(report) {
  const rows = report.ambiguous;
  if (!rows?.length) return "";
  const labels = rows.slice(0, 10).map((play) =>
    escapeHtml([play.type, play.personnel, play.formation, play.play, play.motion, play.playTag1]
      .filter(Boolean).join(" ")));
  return `<p><strong>Smart Merge skips ${rows.length} ambiguous CSV row${rows.length === 1 ? "" : "s"}.</strong> ` +
    `Check duplicate calls and include distinguishing fields such as personnel, motion or tags before retrying.<br>` +
    labels.join("<br>") + (rows.length > labels.length ? "<br>…" : "") + "</p>";
}

function _buildMergeReportHtml(report, refCounts, existingPlays) {
  const { updated, unchanged, added, removed, addedPlays, removedPlays } =
    report;

  let html = '<div class="merge-report">';
  html += '<div class="merge-report-grid">';
  html += `<span>🔄</span><span><strong>${updated.length}</strong> play${updated.length !== 1 ? "s" : ""} updated</span>`;
  html += `<span>➕</span><span><strong>${added.length}</strong> new play${added.length !== 1 ? "s" : ""} added</span>`;
  html += `<span>📌</span><span><strong>${unchanged.length}</strong> play${unchanged.length !== 1 ? "s" : ""} unchanged</span>`;
  if (removed.length > 0) {
    html += `<span>📁</span><span><strong>${removed.length}</strong> play${removed.length !== 1 ? "s" : ""} kept without a CSV match</span>`;
  }
  html += "</div>";

  html += _pbMergeAmbiguityHtml(report);
  const totalRefs =
    refCounts.wristbands + refCounts.scripts + refCounts.callsheet;
  if (totalRefs > 0) {
    html += '<div class="merge-report-section">';
    html += `<strong>🔗 ${totalRefs} reference${totalRefs !== 1 ? "s" : ""} updated:</strong><br>`;
    const parts = [];
    if (refCounts.wristbands) parts.push(`${refCounts.wristbands} in wristbands`);
    if (refCounts.scripts) parts.push(`${refCounts.scripts} in scripts`);
    if (refCounts.callsheet) parts.push(`${refCounts.callsheet} in call sheet`);
    html += "&nbsp;&nbsp;" + parts.join(", ");
    html += "</div>";
  }

  if (updated.length > 0) {
    html += '<details class="merge-report-details"><summary class="merge-report-summary">Updated plays</summary>';
    html += '<div class="merge-report-list merge-report-list--tall">';
    const shown = updated.slice(0, 20);
    for (const update of shown) {
      const play = existingPlays[update.ei];
      const name = (play.formation || "?") + " " + (play.play || "?");
      const fields = update.changes
        .slice(0, 4)
        .map((change) => change.field)
        .join(", ");
      const more = update.changes.length > 4 ? ", …" : "";
      html += `<div class="merge-report-row">• <strong>${escapeHtml(name)}</strong> — ${update.changes.length} field${update.changes.length !== 1 ? "s" : ""} <span class="merge-report-muted">(${escapeHtml(fields)}${more})</span></div>`;
    }
    if (updated.length > 20) {
      html += `<div class="merge-report-muted">…and ${updated.length - 20} more</div>`;
    }
    html += "</div></details>";
  }

  if (added.length > 0) {
    html += '<details class="merge-report-details"><summary class="merge-report-summary">New plays added</summary>';
    html += '<div class="merge-report-list merge-report-list--medium">';
    const shown = addedPlays.slice(0, 20);
    for (const play of shown) {
      html += `<div class="merge-report-row">• ${escapeHtml((play.formation || "?") + " " + (play.play || "?"))} (${escapeHtml(play.type || "?")})</div>`;
    }
    if (added.length > 20) {
      html += `<div class="merge-report-muted">…and ${added.length - 20} more</div>`;
    }
    html += "</div></details>";
  }

  if (removed.length > 0) {
    html += '<details class="merge-report-details"><summary class="merge-report-summary">Existing plays without a unique CSV match</summary>';
    html += '<div class="merge-report-list merge-report-list--medium">';
    html += '<div class="merge-report-muted-gap">These plays were not in the new CSV but have been kept in your playbook.</div>';
    const shown = removedPlays.slice(0, 20);
    for (const play of shown) {
      html += `<div class="merge-report-row">• ${escapeHtml((play.formation || "?") + " " + (play.play || "?"))} (${escapeHtml(play.type || "?")})</div>`;
    }
    if (removed.length > 20) {
      html += `<div class="merge-report-muted">…and ${removed.length - 20} more</div>`;
    }
    html += "</div></details>";
  }

  html += "</div>";
  return html;
}

function _pbCsvImportConflict() {
  const error = new Error("The playbook or team session changed while plays were being imported.");
  error.code = "BC_PLAYBOOK_WRITE_CONFLICT";
  return error;
}

async function _pbCommitCsvImport(candidate, baseJson, expectedJson, session, options = {}) {
  if (JSON.stringify(plays) !== baseJson || _pbPlaybookWriteSession() !== session) {
    throw _pbCsvImportConflict();
  }
  const saved = await storageManager.setPlaybook(candidate, { ...options, expectedPlaybookJson: expectedJson });
  if (!saved) throw new Error("The imported playbook could not be saved.");
  if (JSON.stringify(plays) !== baseJson || _pbPlaybookWriteSession() !== session) {
    const error = new Error("The playbook was saved, but local changes occurred during the import.");
    error.code = "BC_PLAYBOOK_POST_SAVE_FAILED";
    throw error;
  }
}

let _pbCsvImportInProgress = false;

function _pbCsvRejectedRowsHtml(rows) {
  if (!rows.length) return "";
  const details = rows.slice(0, 5)
    .map(({ line, reason }) => `Row ${line}: ${escapeHtml(reason)}`)
    .join("<br>");
  const remaining = rows.length > 5 ? `<br>And ${rows.length - 5} more` : "";
  return `<br><br><strong>${rows.length} row${rows.length === 1 ? "" : "s"} skipped</strong><br>${details}${remaining}`;
}

function handleFileUpload(event) {
  const input = event.target;
  const file = input?.files?.[0];
  if (!file) return;
  if (input instanceof HTMLInputElement) input.value = "";
  if (!/\.csv$/i.test(file.name)) {
    showToast("Choose a .csv file to import Playbook data.", { type: "warning" });
    return;
  }
  if (_pbCsvImportInProgress) {
    showToast("Finish the current CSV import before choosing another file.", { type: "warning" });
    return;
  }

  _pbCsvImportInProgress = true;
  let loadingOverlay;
  function finishImport() {
    loadingOverlay?.remove();
    _pbCsvImportInProgress = false;
  }

  try {
    const baseJson = JSON.stringify(plays);
    const session = _pbPlaybookWriteSession();

    loadingOverlay = showLoadingOverlay("Reading Playbook CSV…");
    const reader = new FileReader();
    reader.onload = async function (loadEvent) {
      let playbookSaved = false;
      try {
        const { plays: parsed, skipped: skippedRows, fieldMapping } = parseCSV(loadEvent.target.result);
        const rejectedRows = _pbCsvRejectedRowsHtml(skippedRows);
        if (parsed.length === 0) {
          loadingOverlay.remove();
          await showModal(`Check the CSV format and try again.${rejectedRows}`, {
            title: "No Valid Plays Found",
            icon: "⚠️",
          });
          return;
        }

        if (typeof ensurePlaybookPlayIds === "function") ensurePlaybookPlayIds(parsed);
        const relationResult = applyCsvPlayRelations(parsed);
        const relationNote = relationResult.linked || relationResult.unresolved
          ? `<br><small style="color:var(--color-text-muted)">⇄ Linked ${relationResult.linked} opposite / same-as relation${relationResult.linked === 1 ? "" : "s"}${relationResult.unresolved ? `; ${relationResult.unresolved} reference${relationResult.unresolved === 1 ? "" : "s"} matched no single play and ${relationResult.unresolved === 1 ? "was" : "were"} skipped` : ""}.</small>`
          : "";

        const callCounts = new Map();
        for (const play of parsed) {
          if (!String(play?.play || "").trim()) continue;
          const key = workflowCallKey(play);
          callCounts.set(key, (callCounts.get(key) || 0) + 1);
        }
        const duplicateGroups = [...callCounts.values()].filter((count) => count > 1).length;
        const dupNote = duplicateGroups
          ? ` <span style="color:var(--color-warning)">⚠️ ${duplicateGroups} duplicate call group${duplicateGroups === 1 ? "" : "s"} in the CSV.</span>`
          : "";

        // #94: Field mapping preview
        const mappingNote = (fieldMapping.usedHeaders && fieldMapping.unrecognized.length > 0)
          ? `<br><small style="color:var(--color-text-muted)">⚠️ Unrecognized columns (ignored): ${fieldMapping.unrecognized.slice(0, 5).map((h) => escapeHtml(h)).join(", ")}${fieldMapping.unrecognized.length > 5 ? "…" : ""}</small>`
          : (fieldMapping.usedHeaders && fieldMapping.recognized.length > 0)
            ? `<br><small style="color:var(--color-text-muted)">✓ Mapped: ${fieldMapping.recognized.slice(0, 8).map((h) => escapeHtml(h)).join(", ")}${fieldMapping.recognized.length > 8 ? "…" : ""}</small>`
            : "";

        const sample = parsed
          .slice(0, 3)
          .map(
            (play) =>
              `• ${escapeHtml(play.formation || "?")} ${escapeHtml(play.play || "?")} (${escapeHtml(play.type || "?")})`,
          )
          .join("<br>");

        const existingCount = plays.length;
        const stored = await storageManager.getPlaybook({ requireReliableRead: true });
        if (JSON.stringify(plays) !== baseJson || _pbPlaybookWriteSession() !== session ||
            (stored === null ? baseJson !== "[]" : JSON.stringify(stored) !== baseJson)) {
          throw _pbCsvImportConflict();
        }
        const expectedJson = stored === null ? "null" : baseJson;
        loadingOverlay.remove();
        const found = `Found <strong>${parsed.length}</strong> play${parsed.length === 1 ? "" : "s"}`;
        const sampleNote = `<br><br><em>Sample:</em><br>${sample}${parsed.length > 3 ? "<br>…" : ""}`;

        if (existingCount) {
          const preMerge = JSON.parse(baseJson);
          const { merged, report } = _smartMerge(preMerge, parsed, fieldMapping.presentFields);
          const choiceMsg =
            `${found} in the CSV.${dupNote}${mappingNote}${relationNote}<br>` +
            `The current Playbook has <strong>${existingCount}</strong> play${existingCount === 1 ? "" : "s"}.` +
            `${sampleNote}${rejectedRows}<br><br>` +
            `<strong>🔄 Smart Merge</strong> updates unique matches and adds new calls. ` +
            `Blank cells clear fields in included columns. Linked copies keep local edits.` +
            _pbMergeAmbiguityHtml(report) + "<br><br>" +
            `<strong>🔁 Full Replace</strong> — Replaces entire playbook. Saved wristbands, scripts, and call sheets keep their old play data.`;

          const choice = await showChoice(choiceMsg, {
            title: "Import Playbook CSV",
            icon: "📋",
            choices: [
              { label: "Smart Merge", value: "merge", icon: "🔄" },
              { label: "Full Replace", value: "replace", icon: "🔁" },
              { label: "Cancel", value: "cancel" },
            ],
          });
          if (choice === "cancel" || !choice) return;

          if (choice === "merge") {
            loadingOverlay = showLoadingOverlay("Saving Playbook…");
            if (typeof ensurePlaybookPlayIds === "function") ensurePlaybookPlayIds(merged);
            await _pbCommitCsvImport(merged, baseJson, expectedJson, session);
            playbookSaved = true;
            plays = merged;
            filteredPlays = [...plays];
            selectedRowIndex = -1;
            let refCounts;
            let referenceError = null;
            try {
              refCounts = _mergeUpdateRefs(preMerge, parsed, report);
            } catch (error) {
              referenceError = error;
              console.error("Playbook merge reference update failed:", error);
            }
            invalidateFilterCache();
            if (typeof renderTeamSettings === "function") renderTeamSettings();

            if (typeof setWorkspaceSurface === "function") {
              setWorkspaceSurface("app");
            } else {
              document.getElementById("uploadSection").classList.add("hidden");
              document.getElementById("mainApp").classList.remove("hidden");
            }
            initAllModules();
            loadingOverlay.remove();

            if (referenceError) {
              showToast("Playbook saved, but some linked scripts, wristbands, or call sheets could not be updated. Review them before continuing.", {
                duration: 10000, type: "error",
              });
              return;
            }
            const reportHtml = _buildMergeReportHtml(report, refCounts, preMerge);
            await showModal(reportHtml, {
              title: "Merge Complete",
              icon: "✅",
            });

            return;
          }

          const replaceOk = await showConfirm(
            `This will replace <strong>${existingCount} existing play${existingCount === 1 ? "" : "s"}</strong> with ${parsed.length} new play${parsed.length === 1 ? "" : "s"} from the CSV.<br><br>` +
            `Saved wristbands, scripts, and call sheets will keep their old play data.<br><br>Continue?`,
            {
              title: "⚠️ Full Replace",
              icon: "⚠️",
              confirmText: "Replace All",
              danger: true,
            },
          );
          if (!replaceOk) return;
        } else {
          const msg = `${found}.${dupNote}${mappingNote}${relationNote}${sampleNote}${rejectedRows}`;
          const ok = await showConfirm(msg, {
            title: "Confirm CSV Import",
            icon: "📋",
            confirmText: `Import ${parsed.length} Play${parsed.length === 1 ? "" : "s"}`,
          });
          if (!ok) return;
        }

        loadingOverlay = showLoadingOverlay("Saving Playbook…");
        await _pbCommitCsvImport(parsed, baseJson, expectedJson, session);
        playbookSaved = true;
        plays = parsed;
        filteredPlays = [...plays];
        selectedRowIndex = -1;
        invalidateFilterCache();
        if (typeof renderTeamSettings === "function") renderTeamSettings();

        if (typeof setWorkspaceSurface === "function") {
          setWorkspaceSurface("app");
        } else {
          document.getElementById("uploadSection").classList.add("hidden");
          document.getElementById("mainApp").classList.remove("hidden");
        }
        initAllModules();
        if (!existingCount && typeof applyPendingRestoredStartupTab === "function") {
          applyPendingRestoredStartupTab();
        }
      } catch (err) {
        loadingOverlay.remove();
        console.error("handleFileUpload reader.onload error:", err);
        const message = err?.code === "BC_PLAYBOOK_WRITE_CONFLICT"
          ? "The playbook or team session changed during import. Nothing was imported; review the current workspace and choose the CSV again."
          : err?.code === "BC_TAB_LOCK_LOST"
            ? "The import may have been saved after this tab lost its coordination lock, but may not be queued for team sync. Keep this device and review the playbook before retrying."
          : err?.code === "BC_PLAYBOOK_POST_SAVE_FAILED" || playbookSaved
            ? "The playbook was saved, but follow-up processing failed. Keep this device and review the workspace before continuing."
            : "Could not import the CSV. The playbook was not confirmed saved.";
        showToast(message, {
          duration: 10000,
          type: "error",
        });
      } finally {
        finishImport();
      }
    };
    reader.onerror = reader.onabort = function () {
      finishImport();
      console.error("Could not read the playbook CSV:", reader.error);
      showToast("Could not read the CSV. Choose the file and try again.", {
        duration: 4000, type: "error",
      });
    };
    reader.readAsText(file);
  } catch (err) {
    finishImport();
    console.error("handleFileUpload error:", err);
    showToast("❌ Error uploading file.", { duration: 4000, type: "error" });
  }
}

function showCSVTemplateModal() {
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay";

  const offenseHeaders = [
    ["PlayType", "Run / Pass / RPO / Screen", "Yes"],
    ["Personnel", "Personnel grouping (e.g. Blue, Red)", "Yes"],
    ["Formation", "Formation name", "Yes"],
    ["FormTag1", "Formation tag 1 (e.g. Rt, Lt)", ""],
    ["FormTag2", "Formation tag 2", ""],
    ["Under", "Under center / Shotgun / Pistol", ""],
    ["Back", "Backfield set (e.g. Strong, Weak)", ""],
    ["PreShift", "Optional starting shifts, separated by commas", ""],
    ["Shift", "Pre-snap shift", ""],
    ["Motion", "Motion call", ""],
    ["Protection", "Protection scheme", ""],
    ["LineCall", "O-Line call", ""],
    ["Play", "Full play call name", "Yes"],
    ["PlayTag1", "Play tag / modifier 1", ""],
    ["PlayTag2", "Play tag / modifier 2", ""],
    ["BasePlay", "Base concept (e.g. Inside Zone, Counter)", ""],
    ["OneWord", "One-word wristband call", ""],
    ["PreferredSituation", "Situation tag (e.g. Openers, Red Zone)", ""],
    ["PreferredDown", "Down preference (1, 2, 3, 4)", ""],
    ["PreferredDistance", "Distance preference (Short, Med, Long)", ""],
    ["PreferredHash", "Hash preference (L, M, R)", ""],
    ["PreferredFieldPosition", "Field position preference", ""],
    ["Tempo", "Tempo call (e.g. Freeze, Sugar, Fire)", ""],
    ["PracticeFront", "Practice rep front", ""],
    ["PracticeDefense", "Practice rep defense look", ""],
    ["PracticeCoverage", "Practice rep coverage", ""],
    ["PracticeBlitz", "Practice rep blitz", ""],
    ["PracticeStunt", "Practice rep stunt", ""],
    ["KeyPlayer1", "Key player to watch 1", ""],
    ["KeyPlayer2", "Key player to watch 2", ""],
    ["KeyPlayer3", "Key player to watch 3", ""],
    ["KeyPlayerName1", "Key player name 1", ""],
    ["KeyPlayerName2", "Key player name 2", ""],
    ["KeyPlayerName3", "Key player name 3", ""],
    ["Constraint1", "Constraint / complement 1", ""],
    ["Constraint2", "Constraint / complement 2", ""],
    ["Constraint3", "Constraint / complement 3", ""],
    ["HitChart1", "Hit chart tag 1", ""],
    ["HitChart2", "Hit chart tag 2", ""],
    ["HitChart3", "Hit chart tag 3", ""],
    ["DeadVs", "Killed vs this defense", ""],
    ["Opponent", "Opponent tag", ""],
    ["Notes", "Free-form notes", ""],
    ["PlayerNotes", "Coach note shown to players in Swipe View", ""],
  ];

  const defenseHeaders = [
    ["Opponent", "Opponent name", "Yes"],
    ["Week", "Week number", ""],
    ["Game", "Game number or name", ""],
    ["Quarter", "Quarter (1-4, OT)", ""],
    ["Time", "Game clock time", ""],
    ["Down", "Down (1-4)", "Yes"],
    ["Distance", "Distance to go", "Yes"],
    ["Hash", "Hash (L, M, R)", ""],
    ["Field Position", "Field position zone", ""],
    ["Yard Line", "Yard line number", ""],
    ["Situation", "Situation tag (e.g. Red Zone, 2-min)", ""],
    ["Offense Play Type", "Off. play type scouted", ""],
    ["Offense Formation", "Off. formation scouted", ""],
    ["Def Front", "Defensive front called", "Yes"],
    ["Def Coverage", "Coverage called", "Yes"],
    ["Def Stunt", "Stunt called", ""],
    ["Def Blitz", "Blitz called", ""],
    ["Blitzer 1", "Blitzing player 1", ""],
    ["Blitzer 2", "Blitzing player 2", ""],
    ["Blitzer 3", "Blitzing player 3", ""],
    ["Tackler 1", "Tackler 1", ""],
    ["Tackler 2", "Tackler 2", ""],
    ["Tackler 3", "Tackler 3", ""],
    ["Front Strength Direction", "Direction of front strength", ""],
    ["Coverage Strength Direction", "Direction of coverage strength", ""],
    ["Person Of Interest 1 Direction", "POI 1 alignment direction", ""],
    ["Person of Interest 2 Direction", "POI 2 alignment direction", ""],
    ["Person of Interest 3 Direction", "POI 3 alignment direction", ""],
    ["Turnover", "Turnover (Y/N)", ""],
    ["Turnover Forcer", "Player who forced turnover", ""],
    ["Turnover Player", "Player who committed turnover", ""],
    ["Tackle for Loss Player", "TFL player", ""],
    ["Penalty", "Penalty (Y/N)", ""],
    ["Penalty Player", "Penalty player", ""],
    ["Notes", "Free-form notes", ""],
  ];

  function buildTable(headers) {
    const rows = headers
      .map(([column, desc, req]) => {
        const badge = req ? '<span class="csv-tpl-req">Required</span>' : "";
        return `<tr><td class="csv-tpl-col">${column}</td><td class="csv-tpl-desc">${desc}</td><td class="csv-tpl-center">${badge}</td></tr>`;
      })
      .join("");
    return `<table class="csv-tpl-table">
      <thead><tr><th>Column Header</th><th>Description</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  overlay.innerHTML = `
    <div class="custom-modal csv-tpl-modal" role="dialog" aria-modal="true" aria-labelledby="csvTplTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">📋</span>
        <h3 class="custom-modal-title" id="csvTplTitle">CSV Column Templates</h3>
      </div>
      <div class="custom-modal-body csv-tpl-body">
        <div class="csv-tpl-section">
          <div class="csv-tpl-section-header">
            <h4>🏈 Offensive Playbook</h4>
            <button class="btn btn-sm btn-primary" data-action="downloadCSVTemplate" data-arg="offense">⬇ Download Template</button>
          </div>
          <p class="csv-tpl-note">${offenseHeaders.length} columns — used by Playbook, Script, Wristband, Call Sheet & Installation.</p>
          ${buildTable(offenseHeaders)}
        </div>
        <div class="csv-tpl-section">
          <div class="csv-tpl-section-header">
            <h4>🛡️ Defensive Tendencies</h4>
            <button class="btn btn-sm btn-primary" data-action="downloadCSVTemplate" data-arg="defense">⬇ Download Template</button>
          </div>
          <p class="csv-tpl-note">35 columns — imported on the Def Tendencies tab.</p>
          ${buildTable(defenseHeaders)}
        </div>
      </div>
      <div class="custom-modal-actions">
        <button type="button" class="btn btn-primary custom-modal-btn" id="csvTplOk">OK</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.classList.add("visible");
  openLayer(overlay, {
    id: "csv-templates",
    exclusive: false,
    initialFocus: '[data-action="downloadCSVTemplate"][data-arg="offense"]',
    scrollElement: overlay.querySelector(".csv-tpl-body"),
    onEscape: close,
  });

  function close() {
    closeLayer(overlay);
    overlay.remove();
  }
  overlay.querySelector("#csvTplOk").addEventListener("click", close);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });
}

function downloadCSVTemplate(type) {
  try {
    let headers;
    let filename;
    if (type === "offense") {
      headers = [
        "PlayType",
        "Personnel",
        "Formation",
        "FormTag1",
        "FormTag2",
        "Under",
        "Back",
        "Shift",
        "Motion",
        "Protection",
        "LineCall",
        "Play",
        "PlayTag1",
        "PlayTag2",
        "BasePlay",
        "OneWord",
        "PreferredSituation",
        "PreferredDown",
        "PreferredDistance",
        "PreferredHash",
        "PreferredFieldPosition",
        "Tempo",
        "PracticeFront",
        "PracticeDefense",
        "PracticeCoverage",
        "PracticeBlitz",
        "PracticeStunt",
        "KeyPlayer1",
        "KeyPlayer2",
        "KeyPlayer3",
        "KeyPlayerName1",
        "KeyPlayerName2",
        "KeyPlayerName3",
        "Constraint1",
        "Constraint2",
        "Constraint3",
        "HitChart1",
        "HitChart2",
        "HitChart3",
        "DeadVs",
        "Opponent",
        "Notes",
        "PlayerNotes",
        "PreShift",
      ];
      filename = "offensive_playbook_template.csv";
    } else {
      headers = [
        "Opponent",
        "Week",
        "Game",
        "Quarter",
        "Time",
        "Down",
        "Distance",
        "Hash",
        "Field Position",
        "Yard Line",
        "Situation",
        "Offense Play Type",
        "Offense Formation",
        "Def Front",
        "Def Coverage",
        "Def Stunt",
        "Def Blitz",
        "Blitzer 1",
        "Blitzer 2",
        "Blitzer 3",
        "Tackler 1",
        "Tackler 2",
        "Tackler 3",
        "Front Strength Direction",
        "Coverage Strength Direction",
        "Person Of Interest 1 Direction",
        "Person of Interest 2 Direction",
        "Person of Interest 3 Direction",
        "Turnover",
        "Turnover Forcer",
        "Turnover Player",
        "Tackle for Loss Player",
        "Penalty",
        "Penalty Player",
        "Notes",
      ];
      filename = "defensive_tendencies_template.csv";
    }
    const csv = headers.join(",") + "\n";
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`⬇️ Downloaded ${filename}`);
  } catch (err) {
    console.error("downloadCSVTemplate error:", err);
    showToast("❌ Error creating template.", { duration: 3000, type: "error" });
  }
}
