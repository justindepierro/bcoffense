let _playbookImageKeyRefreshPending = false;
const _playbookRemoteImageBadgeChecks = new Set();
// A single diagram preview downloads that diagram and emits a Playbook render.
// Keep the page's already-confirmed cloud markers through that render instead
// of briefly rebuilding the table with only the just-opened diagram visible.
const _playbookKnownCloudDiagramMediaIds = new Set();
let _playbookRemoteImageBadgeRefreshPending = false;

function renderPlaybookLoadingState(message = "Loading playbook...") {
  const tbody = document.querySelector("#playbookTable tbody");
  if (tbody && tbody.children.length === 0) {
    tbody.innerHTML = Array(6)
      .fill("")
      .map(
        () =>
          `<tr class="pb-loading-row" data-loading-state="playbook">
            <td colspan="${getPlaybookVisibleColumnCount()}">
              <div class="pb-loading-row__content">
                <span class="pb-loading-row__text">${escapeHtml(message)}</span>
                <div class="skeleton-row" aria-hidden="true"></div>
              </div>
            </td>
          </tr>`,
      )
      .join("");
  }

  const container = document.getElementById("playbookContainer");
  if (!container) return;
  let cardsEl = document.getElementById("pbCards");
  if (!cardsEl) {
    cardsEl = document.createElement("div");
    cardsEl.id = "pbCards";
    cardsEl.className = "pb-cards";
    container.insertBefore(cardsEl, container.firstChild);
  }
  if (!cardsEl.innerHTML.trim()) {
    cardsEl.innerHTML = Array(4)
      .fill("")
      .map(
        () =>
          `<div class="pb-card pb-card--loading" data-loading-state="playbook-card">
            <div class="skeleton-row" aria-hidden="true"></div>
            <div class="skeleton-row" aria-hidden="true"></div>
            <span>${escapeHtml(message)}</span>
          </div>`,
      )
      .join("");
  }
}

function ensurePlaybookImageBadgesReady() {
  if (
    typeof window === "undefined" ||
    !window.playImages ||
    typeof window.playImages.loadKeys !== "function"
  ) {
    return;
  }
  if (
    typeof window.playImages.isKeyCacheReady === "function" &&
    window.playImages.isKeyCacheReady()
  ) {
    return;
  }
  if (_playbookImageKeyRefreshPending) return;
  _playbookImageKeyRefreshPending = true;
  window.playImages
    .loadKeys()
    .then(() => {
      _playbookImageKeyRefreshPending = false;
      requestRenderPlaybook();
    })
    .catch(() => {
      _playbookImageKeyRefreshPending = false;
    });
}

function ensurePlaybookRemoteImageBadgesReady(playList = []) {
  if (
    !window.playImages ||
    typeof window.playImages.checkRemoteForPlays !== "function" ||
    typeof window.playImages.getCachedRemoteManifestForPlay !== "function" ||
    typeof getPlayMediaId !== "function"
  ) return;
  const pending = playList.filter((play) => {
    const mediaId = String(getPlayMediaId(play) || "").trim();
    return mediaId && !_playbookRemoteImageBadgeChecks.has(mediaId);
  });
  if (!pending.length || _playbookRemoteImageBadgeRefreshPending) return;
  _playbookRemoteImageBadgeRefreshPending = true;
  window.playImages.checkRemoteForPlays(pending)
    .then(() => {
      let updated = false;
      pending.forEach((play) => {
        const mediaId = String(getPlayMediaId(play) || "").trim();
        if (!mediaId) return;
        const manifest = window.playImages.getCachedRemoteManifestForPlay(play);
        // Only a definitive response should suppress future warming. A
        // transient offline/error response must retry when the next render has
        // a network connection.
        if (manifest && !["offline", "error"].includes(manifest.status)) {
          _playbookRemoteImageBadgeChecks.add(mediaId);
          updated = true;
        }
        if (manifest?.published && manifest?.available !== false) {
          _playbookKnownCloudDiagramMediaIds.add(mediaId);
        }
        if (["unpublished", "unavailable"].includes(manifest?.status)) {
          _playbookKnownCloudDiagramMediaIds.delete(mediaId);
        }
      });
      if (updated) requestRenderPlaybook();
    })
    .catch((err) => console.warn("Unable to check playbook diagram badges:", err))
    .finally(() => { _playbookRemoteImageBadgeRefreshPending = false; });
}

function _renderPlaybookGroupChips(play) {
  const chips = [];
  for (const field of PLAY_GROUP_FIELDS) {
    if (!play[field.key]) continue;
    for (const name of playGroupNames(play[field.key], field.key)) {
      const active = activePlayGroupChips.has(field.key + ":" + name.toLowerCase());
      chips.push(_playGroupChip(field, name, active, false));
    }
  }
  return chips.length ? `<span class="pb-group-chips">${chips.join("")}</span>` : "";
}

function renderPlaybook() {
  // Guard against early renders (e.g. clip-index warm-up) firing before app.js
  // has declared the `plays` global; a proper render follows once it loads.
  if (typeof plays === "undefined" || !Array.isArray(plays)) return;
  // Tutorial badges come from a lazily loaded media-ID index; the first render
  // proceeds without it and repeats once a non-empty index arrives.
  if (typeof window.playVideos?.warmIndex === "function") {
    window.playVideos.warmIndex(() => renderPlaybook(), "playbook");
  }
  try {
    const tbody = document.querySelector("#playbookTable tbody");
    const searchTerm =
      document.getElementById("searchPlay")?.value?.trim().toLowerCase() || "";
    const currentUser =
      typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const isStudyPortal = currentUser?.role === "player" ||
      (currentUser?.role === "coach" && currentUser?.managedCoach === true);
    const presentTitle = !isStudyPortal && document.body.classList.contains("shell-phone");
    const titleTag = presentTitle ? "button" : "div";
    const isReadOnlyViewer = Boolean(
      currentUser &&
      !(typeof isAdminUser === "function" ? isAdminUser() : false),
    );
    const canTogglePlayerVisibility =
      !currentUser ||
      (typeof canEditUser === "function"
        ? canEditUser()
        : !isReadOnlyViewer);
    const highlight = createSearchHighlighter(searchTerm);
    const renderOptionalCell = (column, value) =>
      `<td class="col-${column}${columnVisibility[column] ? "" : " hidden"}">${highlight(String(value ?? "").trim() || "-")}</td>`;
    const runtimeIndex =
      typeof getPlaybookRuntimeIndex === "function" ? getPlaybookRuntimeIndex() : null;

    // Vision Mode: small picture pill next to play name. Hidden when off.
    const visionOn = typeof isVisionMode === "function" && isVisionMode();
    const PICTURE_PILLS = {
      wideZone: { label: "WZ", title: "Wide Zone", cls: "pb-pic-wz" },
      pullers: { label: "Pull", title: "Pullers / Counter", cls: "pb-pic-pull" },
      downhill: { label: "DH", title: "Downhill / ISO", cls: "pb-pic-dh" },
      antiFront: { label: "AF", title: "Anti-front", cls: "pb-pic-af" },
    };
    const picturePillFor = (play) => {
      if (!visionOn || typeof getPlayPicture !== "function") return "";
      const pic = getPlayPicture(play);
      if (!pic || !PICTURE_PILLS[pic]) return "";
      const def = PICTURE_PILLS[pic];
      return ` <span class="pb-picture-pill ${def.cls}" title="${def.title}">${def.label}</span>`;
    };

    const totalFiltered = filteredPlays.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / PLAYS_PER_PAGE));
    if (currentPage >= totalPages) currentPage = totalPages - 1;
    if (currentPage < 0) currentPage = 0;
    const start = currentPage * PLAYS_PER_PAGE;
    const pageSlice = filteredPlays.slice(start, start + PLAYS_PER_PAGE);
    const gw = typeof getGameWeek === "function" ? getGameWeek() : { opponentName: null };
    const activeOpponent = gw && gw.opponentName ? gw.opponentName : "";
    const activeTags = activeOpponent && typeof getGamePlanTags === "function"
      ? new Set((getGamePlanTags()[activeOpponent] || []))
      : null;
    const flagBoard = _gpEnsureBoard();
    const matchesJv = getGamePlanFlagLookup("jv", flagBoard);
    const wbFlagged = getGamePlanFlagLookup("wb", flagBoard);
    const _relationSummaries = typeof buildPlayRelationSummaries === "function"
      ? buildPlayRelationSummaries(plays)
      : null;
    const usageIndex =
      typeof getPlayUsageIndex === "function" ? getPlayUsageIndex() : null;
    // Player cards hydrate diagram media in place below. Do not rebuild the
    // entire mobile study feed when a local key or remote manifest arrives;
    // that was replacing visible cards mid-scroll and causing a flicker.
    if (!isStudyPortal) {
      ensurePlaybookImageBadgesReady();
      ensurePlaybookRemoteImageBadgesReady(pageSlice);
    }
    const imageSignatureFor = (play, fallbackSig) => {
      if (
        typeof window !== "undefined" &&
        window.playImages &&
        typeof window.playImages.storedDisplaySignatureForPlay === "function"
      ) {
        return window.playImages.storedDisplaySignatureForPlay(play);
      }
      return fallbackSig && window.playImages?.has(fallbackSig)
        ? fallbackSig
        : "";
    };
    const pageItems = pageSlice.map((play, localIdx) => {
      const meta = runtimeIndex && runtimeIndex.byPlay ? runtimeIndex.byPlay.get(play) : null;
      const tagSig = meta
        ? meta.tagSig
        : (typeof playSignature === "function" ? playSignature(play) : "");
      const onWristband = isPlayOnHighlightedWristband(play);
      const readinessSummary =
        !isStudyPortal &&
        typeof getPlayReadinessSummary === "function" &&
          typeof isPlayReadinessCoachRole === "function" &&
          isPlayReadinessCoachRole()
          ? getPlayReadinessSummary(play)
          : null;
      const readinessBadge =
        typeof renderPlayReadinessCompactBadgeFromSummary === "function" && readinessSummary
          ? renderPlayReadinessCompactBadgeFromSummary(readinessSummary, {
            variant: "playbook-table",
            detail: false,
          })
          : "";
      const readinessCardBadge =
        typeof renderPlayReadinessCompactBadgeFromSummary === "function" && readinessSummary
          ? renderPlayReadinessCompactBadgeFromSummary(readinessSummary, {
            variant: "playbook-card",
            detail: true,
          })
          : "";
      const localImageSig = imageSignatureFor(play, tagSig);
      const remoteImage = typeof window.playImages?.getCachedRemoteManifestForPlay === "function"
        ? window.playImages.getCachedRemoteManifestForPlay(play)
        : null;
      const mediaId = typeof getPlayMediaId === "function"
        ? String(getPlayMediaId(play) || "").trim()
        : "";
      if (mediaId && remoteImage?.published && remoteImage?.available !== false) {
        _playbookKnownCloudDiagramMediaIds.add(mediaId);
      }
      if (mediaId && ["unpublished", "unavailable"].includes(remoteImage?.status)) {
        _playbookKnownCloudDiagramMediaIds.delete(mediaId);
      }
      // Do not remove an already-confirmed marker merely because a single
      // diagram click caused a render while this page's manifest batch is
      // still in flight. An explicit unpublished answer remains authoritative.
      const hasCloudDiagram = Boolean(
        (remoteImage?.published && remoteImage?.available !== false) ||
        (mediaId &&
          _playbookKnownCloudDiagramMediaIds.has(mediaId) &&
          !["unpublished", "unavailable"].includes(remoteImage?.status)),
      );
      // Player media is authoritative to the cloud manifest. A cached local
      // object must not make a known-dangling remote record look diagram-ready
      // in the player study feed; staff still retain their local copy for the
      // admin recovery workflow.
      const blockedStatus = isStudyPortal ? _pbBlockedDiagramStatus(remoteImage) : "";
      const localDisplaySig = blockedStatus ? "" : localImageSig;
      const remoteImageSig = hasCloudDiagram && !blockedStatus ? mediaId : "";
      const hasPlayerDiagram = Boolean(localDisplaySig || remoteImageSig);
      const playerDiagramState = blockedStatus || (hasPlayerDiagram ? "ready" : "missing");
      const item = {
        play,
        idx: start + localIdx,
        tagSig,
        onWristband,
        gpActive: !!(activeTags && activeTags.has(tagSig)),
        installBadge: typeof getPlayStarBadge === "function" ? getPlayStarBadge(play) : "",
        picturePill: picturePillFor(play),
        imageSig: localDisplaySig || remoteImageSig,
        hasCloudDiagram,
        playerDiagramState,
        hasClips:
          typeof _playbookHasClipForCurrentViewer === "function"
            ? _playbookHasClipForCurrentViewer(play)
            : false,
        hasTutorial:
          typeof window.playVideos?.hasForPlay === "function"
            ? window.playVideos.hasForPlay(play)
            : false,
        signalCount:
          typeof getSignalCountForPlay === "function"
            ? getSignalCountForPlay(play)
            : 0,
        usagePills: _renderPlayUsagePills(usageIndex?.get(play), usageIndex?.weekLabel),
        playerHidden:
          typeof isPlayHiddenFromPlayers === "function"
            ? isPlayHiddenFromPlayers(play)
            : false,
        readinessSummary,
        readinessBadge,
        readinessCardBadge,
        groupChips: isStudyPortal ? "" : _renderPlaybookGroupChips(play),
        relationBadge: _relationSummaries && typeof renderPlayRelationBadge === "function"
          ? renderPlayRelationBadge(_relationSummaries, play, start + localIdx)
          : "",
      };
      // Table and card share one set of flags and media controls per play.
      const jvBadge = matchesJv(play)
        ? '<span class="pb-jv-badge" title="Marked JV in Game Plan">JV</span>'
        : "";
      const wbFlagBadge = wbFlagged(play)
        ? `<span class="pb-wbflag-badge" role="img" aria-label="Marked for wristband in Game Plan" title="Marked for wristband in Game Plan">${communicationIcon("device-watch")}</span>`
        : "";
      item.statusBadges = jvBadge + wbFlagBadge + _renderPlaybookMediaBadges(item);
      item.stateClasses = (onWristband ? " on-wristband" : "") +
        (item.gpActive ? " in-gameplan" : "") +
        (item.playerHidden ? " is-hidden-from-players" : "");
      item.typeSlug = (play.type || "").toLowerCase().replace(/\s+/g, "-").replace(/[^a-z-]/g, "");
      return item;
    });
    // Distinguish an empty team release from a search with no matches.
    const playerVisiblePlays = isStudyPortal && typeof isPlayHiddenFromPlayers === "function"
      ? plays.filter((play) => !isPlayHiddenFromPlayers(play))
      : plays;
    const emptyStudyBook = isStudyPortal && !playerVisiblePlays.length;
    const panel = document.getElementById("playbook");
    panel.classList.toggle("pb-study-empty", emptyStudyBook);
    panel.classList.toggle("pb-study-no-results", isStudyPortal && !totalFiltered);
    renderPlayerPlaybookSummary({
      playerVisiblePlays,
      searchTerm,
      filteredCount: totalFiltered,
      currentUser,
    });

    // Precompute O(1) membership matchers ONCE per render pass. Without this,
    // _renderWorkflowChips scans the whole script + scout-rec arrays per row
    // (O(rows × arr)) on every filter/sort/page render.
    const _wfScriptLookup =
      Array.isArray(script) && typeof buildWorkflowLookup === "function"
        ? buildWorkflowLookup(script.filter((s) => s && !s.isSeparator))
        : null;
    const _wfScoutLookup =
      typeof _tdPlaybookRecommendations === "function" &&
      typeof buildWorkflowLookup === "function"
        ? buildWorkflowLookup(_tdPlaybookRecommendations().map((r) => r.play))
        : null;

    const view = {
      isStudyPortal, isReadOnlyViewer, canTogglePlayerVisibility, activeOpponent,
      highlight, renderOptionalCell, presentTitle, titleTag,
      scriptLookup: _wfScriptLookup, scoutLookup: _wfScoutLookup,
      sheetContext: !isStudyPortal && canAccessTab("callsheet") ? getWorkingSheetLocationsContext() : null,
    };
    tbody.innerHTML = pageItems.map((item) => _renderPlaybookTableRow(item, view)).join("");

    let cardsEl = document.getElementById("pbCards");
    if (!cardsEl) {
      cardsEl = document.createElement("div");
      cardsEl.id = "pbCards";
      cardsEl.className = "pb-cards";
      const container = document.getElementById("playbookContainer");
      if (container) container.insertBefore(cardsEl, container.firstChild);
    }
    _pbThumbObserver?.disconnect();
    _pbThumbObserver = null;
    cardsEl.innerHTML = pageItems.map((item) => _renderPlaybookCard(item, view)).join("");
    if (isStudyPortal) {
      hydratePlayerPlaybookThumbnails(cardsEl);
    }

    let emptyEl = document.getElementById("pbEmptyState");
    if (!emptyEl) {
      emptyEl = document.createElement("div");
      emptyEl.id = "pbEmptyState";
      emptyEl.className = `empty-state empty-state--bordered${isStudyPortal ? " player-study-state" : ""}`;
      const container = document.getElementById("playbookContainer");
      if (container) container.appendChild(emptyEl);
    }
    if (isStudyPortal && !pageSlice.length) {
      emptyEl.innerHTML = emptyStudyBook ? "" :
        '<p class="empty-state__text" role="status">No plays match your filters.</p>';
    } else if (pageSlice.length === 0) {
      const jvOn = document.getElementById("pbJvFilter")?.checked || false;
      const jvCount =
        typeof getGamePlanFlaggedCount === "function"
          ? getGamePlanFlaggedCount("jv")
          : 0;
      if (plays.length === 0) {
        const currentUser =
          typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
        const canImport =
          !currentUser ||
          (typeof canManageSettings === "function" && canManageSettings());
        emptyEl.innerHTML = _bootstrapIsConfirmedEmptySeason()
          ? '<p class="empty-state__text">Your new season starts with an empty playbook.</p><button class="btn btn-primary" data-action="addNewPlay">Add your first play</button>'
          : _bootstrapHasScopedSeason()
          ? '<p class="empty-state__text">This season has an empty playbook.</p><p class="empty-state__hint">Review the saved local work before adding or importing plays. Your season and local work are retained.</p><button class="btn btn-primary" data-action="reviewLocalSeasonWork">Review local work</button>'
          : canImport
          ? '<p class="empty-state__text">No playbook loaded yet.</p><p class="empty-state__hint">Import a CSV or restore a backup to load your team’s plays.</p><button class="btn btn-primary" data-action="showUpload">Import or Restore</button>'
          : '<p class="empty-state__text">No playbook loaded yet.</p><p class="empty-state__hint">You can still use the navigation below. Ask an admin to import or restore the team playbook.</p>';
      } else if (jvOn && jvCount === 0) {
        emptyEl.innerHTML =
          '<p class="empty-state__text">No plays marked as JV in the Game Plan yet.</p><p class="empty-state__hint">Open the <strong>Game Plan</strong> tab and use the JV control on a play to mark it for the JV / freshmen package.</p><button class="btn btn-secondary" data-action="clearAllFilters">Clear All Filters</button>';
      } else {
        emptyEl.innerHTML =
          '<p class="empty-state__text">No plays match your filters.</p><p class="empty-state__hint">Try removing a filter, broadening your search, or clearing the Type and Personnel chips above.</p><button class="btn btn-sm btn-secondary" data-action="clearAllFilters">✕ Clear All Filters</button>';
      }
    }
    emptyEl.hidden = emptyStudyBook || pageSlice.length > 0;

    const countEl = document.getElementById("playCount");
    if (countEl) {
      if (document.body.classList.contains("shell-phone") && !isStudyPortal) {
        const range = totalFiltered > PLAYS_PER_PAGE
          ? `${start + 1}–${Math.min(start + PLAYS_PER_PAGE, totalFiltered)} of `
          : "";
        countEl.textContent = `${range}${totalFiltered} ${totalFiltered === 1 ? "play" : "plays"}`;
      } else if (totalFiltered <= PLAYS_PER_PAGE) {
        countEl.textContent = `Showing ${totalFiltered} of ${playerVisiblePlays.length} plays`;
      } else {
        countEl.textContent = `Showing ${start + 1}–${Math.min(start + PLAYS_PER_PAGE, totalFiltered)} of ${totalFiltered} plays (${playerVisiblePlays.length} total)`;
      }
    }

    _renderPagination(totalPages, totalFiltered);
    updateStatsBar();

    if (selectedRowIndex >= 0 && selectedRowIndex < filteredPlays.length) {
      const rows = tbody.querySelectorAll("tr");
      const localSel = selectedRowIndex - start;
      if (localSel >= 0 && localSel < rows.length) {
        rows[localSel].classList.add("selected");
        if (cardsEl && cardsEl.children[localSel]) {
          cardsEl.children[localSel].classList.add("selected");
          cardsEl.children[localSel].setAttribute("aria-pressed", "true");
        }
      }
    }

    applyColumnVisibility();
    if (typeof closePlaybookReadinessPanel === "function") closePlaybookReadinessPanel();
  } catch (err) {
    console.error("renderPlaybook error:", err);
    showToast("❌ Error rendering playbook.", {
      duration: 3000,
      type: "error",
    });
  }
}

function _renderPlaybookTableRow(item, view) {
  const { play, idx, onWristband, gpActive } = item;
  const { activeOpponent, isReadOnlyViewer, canTogglePlayerVisibility,
    highlight, renderOptionalCell, scriptLookup, scoutLookup } = view;
  const wbIndicator = onWristband
    ? `<span class="wb-indicator" role="img" aria-label="On wristband" title="On wristband">${communicationIcon("device-watch")}</span>`
    : "";
  const playerHiddenBadge = item.playerHidden
    ? '<span class="pb-player-hidden-badge" title="Hidden from player playbook">Hidden</span>'
    : "";

  const gpToggle = activeOpponent
    ? `<button type="button" class="gp-toggle-btn${gpActive ? " gp-active" : ""}" data-action="togglePlaybookGamePlan" data-idx="${idx}" data-arg="${idx}" title="${gpActive ? "Remove from" : "Add to"} game plan" aria-label="${gpActive ? "Remove from" : "Add to"} game plan">${communicationIcon("target")}</button>`
    : "";
  const rowTitle = isReadOnlyViewer
    ? "Click to select and use Present to study this play"
    : "Click to select, double-click to edit";
  const editButton = isReadOnlyViewer
    ? ""
    : `<button type="button" class="pb-edit-btn" data-action="openPlayEditor" data-idx="${idx}" data-arg="${idx}" title="Edit this play" aria-label="Edit ${escapeHtml(play.play)}">${communicationIcon("pencil")}</button>`;
  const playerVisibilityButton = canTogglePlayerVisibility
    ? `<button type="button" class="pb-player-visibility-btn${item.playerHidden ? " is-hidden" : ""}" data-action="togglePlayPlayerVisibility" data-idx="${idx}" data-arg="${idx}" title="${item.playerHidden ? "Show this play to players" : "Hide this play from players"}" aria-label="${item.playerHidden ? "Show" : "Hide"} ${escapeHtml(play.play || "this play")} ${item.playerHidden ? "in" : "from"} the player playbook">${communicationIcon(item.playerHidden ? "eye-off" : "eye")}</button>`
    : "";
  const readinessButton = item.readinessSummary
    ? `<button type="button" class="pb-readiness-btn" data-action="showPlayReadinessPlaybookHistory" data-arg="${idx}" title="Open readiness for this play" aria-label="Open readiness for ${escapeHtml(play.play || "this play")}">${communicationIcon("activity")} Readiness</button>`
    : "";
  const shareButton = _renderPlaybookShareButton(play, { compact: true });
  const playLabel = escapeHtml(getPlayPresentationPlayLabel(play));
  const askCoachButton = typeof askCoachAboutPlay === "function"
    ? `<button type="button" class="pb-ask-coach-btn" data-action="askCoachAboutPlay" data-arg="${idx}" title="Ask a question about this play" aria-label="Ask a question about ${playLabel}">${communicationIcon("help-circle")}</button>`
    : "";

  return `
      <tr class="${item.stateClasses}" data-action="selectPlaybookRow" data-idx="${idx}" data-arg="${idx}"
          title="${rowTitle}">
          <td class="col-gameplan">${gpToggle}</td>
          <td class="col-install">${item.installBadge}</td>
          <td class="col-type col-type--${item.typeSlug}">${wbIndicator}${item.statusBadges}${playerHiddenBadge}<span class="play-type-chip">${highlight(play.type)}</span></td>
          ${renderOptionalCell("personnel", play.personnel)}
          <td class="col-formation">${highlight(play.formation)}</td>
          <td class="col-tags">${highlight([play.formTag1, play.formTag2].filter(Boolean).join(", ") || "-")}</td>
          ${renderOptionalCell("under", play.under)}
          <td class="col-back">${highlight(play.back || "-")}</td>
          ${renderOptionalCell("shift", play.shift)}
          <td class="col-motion">${highlight(play.motion || "-")}</td>
          <td class="col-protection">${highlight(play.protection || "-")}</td>
          ${renderOptionalCell("lineCall", play.lineCall)}
          <td class="col-play play-cell" data-action="copyPlayName" data-play="${escapeHtml(play.play)}">
            <strong>${highlight(play.play)}</strong> ${highlight([play.playTag1, play.playTag2].filter(Boolean).join(" "))}${item.relationBadge}${item.picturePill}${item.usagePills}${view.isStudyPortal ? "" : _renderWorkflowChips(play, idx, scriptLookup, scoutLookup, view.sheetContext)}${item.readinessBadge}
            ${item.groupChips}
            <span class="pb-row-actions" role="group" aria-label="Actions for ${playLabel}">
              <button type="button" class="pb-present-btn" data-action="openPlaybookPresentation" data-idx="${idx}" data-arg="${idx}" title="Present this play" aria-label="Present ${playLabel}">${communicationIcon("player-play")}</button>
              ${editButton}${playerVisibilityButton}${readinessButton}
              <button type="button" class="pb-add-week-btn" data-action="addPlayToWeek" data-arg="${idx}" title="Add to week — Game Plan, Script, Wristband, or Call Sheet" aria-label="Add ${playLabel} to week">${communicationIcon("plus")}</button>
              ${shareButton}${askCoachButton}
            </span>
          </td>
          <td class="col-basePlay">${escapeHtml(play.basePlay || "-")}</td>
          ${renderOptionalCell("oneWord", play.oneWord)}
          ${renderOptionalCell("keyPlayers", getPlaybookKeyPlayerSummary(play))}
          ${renderOptionalCell("preferredSituation", play.preferredSituation)}
          ${renderOptionalCell("preferredDown", play.preferredDown)}
          ${renderOptionalCell("preferredDistance", play.preferredDistance)}
          ${renderOptionalCell("preferredHash", play.preferredHash)}
          ${renderOptionalCell("preferredFieldPosition", play.preferredFieldPosition)}
          <td class="col-tempo">${escapeHtml(play.tempo || "-")}</td>
          ${renderOptionalCell("notes", play.notes)}
      </tr>
  `;
}

function _renderPlaybookCard(item, view) {
  const { play, idx, imageSig } = item;
  const { activeOpponent, isStudyPortal, isReadOnlyViewer, canTogglePlayerVisibility,
    highlight, presentTitle, titleTag } = view;
  const hasCoachNotes = String(play.playerNotes || "").trim();
  const studyBadges = [
    item.playerHidden && !isStudyPortal
      ? '<span class="pb-card-study-badge pb-card-study-badge--hidden">Hidden from players</span>'
      : "",
    imageSig
      ? '<span class="pb-card-study-badge pb-card-study-badge--diagram" data-pb-diagram-badge data-pb-diagram-state="ready">Diagram</span>'
      : `<span class="pb-card-study-badge ${item.playerDiagramState === "unavailable" ? "pb-card-study-badge--unavailable" : "pb-card-study-badge--empty"}" data-pb-diagram-badge data-pb-diagram-state="${escapeAttr(item.playerDiagramState)}">${escapeHtml(_playerPlaybookDiagramStatusCopy(item.playerDiagramState).badge)}</span>`,
    item.hasClips ? '<span class="pb-card-study-badge pb-card-study-badge--film">Film</span>' : "",
    item.signalCount ? '<span class="pb-card-study-badge pb-card-study-badge--signals">Signals</span>' : "",
    hasCoachNotes ? '<span class="pb-card-study-badge pb-card-study-badge--notes">Coach note</span>' : "",
  ].filter(Boolean).join("");
  const gpCardToggle = activeOpponent && !isStudyPortal
    ? `<button type="button" class="gp-toggle-btn gp-card-btn${item.gpActive ? " gp-active" : ""}" data-action="togglePlaybookGamePlan" data-idx="${idx}" data-arg="${idx}" title="${item.gpActive ? "Remove from" : "Add to"} game plan" aria-label="${item.gpActive ? "Remove from" : "Add to"} game plan">${communicationIcon("target")}</button>`
    : "";
  const cardEditButton = isReadOnlyViewer
    ? ""
    : `<button type="button" class="pb-card-action pb-card-action--edit" data-action="openPlayEditor" data-idx="${idx}" data-arg="${idx}" title="Edit this play" aria-label="Edit ${escapeHtml(play.play)}">${communicationIcon("pencil")} Edit</button>`;
  const cardReadinessButton = item.readinessCardBadge
    ? `<button type="button" class="pb-card-action" data-action="showPlayReadinessPlaybookHistory" data-arg="${idx}" title="Open readiness for this play">${communicationIcon("activity")} Readiness</button>`
    : "";
  const cardPlayerVisibilityButton = canTogglePlayerVisibility
    ? `<button type="button" class="pb-card-action pb-card-action--visibility${item.playerHidden ? " is-hidden" : ""}" data-action="togglePlayPlayerVisibility" data-idx="${idx}" data-arg="${idx}" title="${item.playerHidden ? "Show this play to players" : "Hide this play from players"}" aria-label="${item.playerHidden ? "Show" : "Hide"} ${escapeHtml(play.play || "this play")} ${item.playerHidden ? "in" : "from"} the player playbook">${communicationIcon(item.playerHidden ? "eye-off" : "eye")} ${item.playerHidden ? "Hidden" : "Players"}</button>`
    : "";
  const staffCardActions = isStudyPortal
    ? ""
    : `<div class="pb-card-actions pb-card-actions--staff" aria-label="Coach play actions">
        <button type="button" class="pb-card-action pb-card-action--study" data-action="openPlaybookPresentation" data-arg="${idx}" title="Present this play" aria-label="Present ${escapeHtml(getPlayPresentationPlayLabel(play))}">${communicationIcon("player-play")} Present</button>
        ${cardReadinessButton}
        ${cardPlayerVisibilityButton}
        <button type="button" class="pb-card-action" data-action="addPlayToWeek" data-arg="${idx}" title="Add to week — Game Plan, Script, Wristband, or Call Sheet" aria-label="Add ${escapeHtml(play.play)} to week">${communicationIcon("plus")} Add Week</button>
        ${_renderPlaybookShareButton(play)}
        ${cardEditButton}
      </div>`;
  const pills = ["type", "back", "motion", "tempo"]
    .filter((key) => play[key])
    .map((key) => `<span class="pb-card-pill pb-card-pill--${key}">${escapeHtml(play[key])}</span>`)
    .join("");
  const playerCardMedia =
    isStudyPortal ? _renderPlayerPlaybookCardMedia(item) : "";
  const playerCardNote =
    isStudyPortal ? _renderPlayerPlaybookCardNote(play) : "";
  // Both views show the complete call, including motion and tags.
  const cardTitleCall = typeof getFullCall === "function"
    ? getFullCall(play, { showEmoji: false, showLineCall: false })
    : "";
  const personnelEmoji = play.personnel && typeof getPersonnelEmoji === "function"
    ? getPersonnelEmoji(play.personnel)
    : "";
  // Staff cards show type, back, motion, and tempo as pills, so no
  // duplicate text line is needed for them.
  const playerCardSub = isStudyPortal
    ? [play.type, play.personnel, play.oneWord]
      .filter(Boolean)
      .map((value) => highlight(value))
      .join(" · ")
    : "";
  const playTypeAttr = item.typeSlug ? ` data-play-type="${item.typeSlug}"` : "";
  const cardTitleText = (cardTitleCall || [play.formation, play.protection, play.play].filter(Boolean).join(" ")).replace(/<[^>]*>/g, "");
  // Long calls step the title down one more size so they still fit the card band.
  const cardTitleClass = cardTitleText.length > 28 ? " pb-card-play--long" : "";
  const titleAttrs = presentTitle
    ? ` type="button" data-action="openPlaybookPresentation" data-arg="${idx}" title="Present this play"`
    : "";
  return `
    <div class="pb-card${item.stateClasses}"${playTypeAttr} data-action="selectPlaybookRow" data-idx="${idx}" data-arg="${idx}"
         tabindex="0" role="button" aria-pressed="false"
         aria-label="${escapeHtml(play.formation)} ${escapeHtml(play.play)}">
      <${titleTag}${titleAttrs} class="pb-card-play${isStudyPortal ? " pb-card-play--study" : ""}${cardTitleClass}">${personnelEmoji ? `<span class="pb-card-personnel" aria-hidden="true">${personnelEmoji}</span> ` : ""}${cardTitleCall || `${highlight(play.formation)} ${highlight(play.protection || "")} ${highlight(play.play)}`}</${titleTag}>
      ${playerCardMedia}
      <div class="pb-card-icons">${isStudyPortal ? "" : `<button type="button" class="btn btn-xs pb-card-workflow" data-action="openPlayWorkflowPanel" data-arg="${idx}" aria-label="Workflow" title="Play workflow">${communicationIcon("clipboard-list")}<span>Workflow</span></button>`}${gpCardToggle}${item.installBadge}${item.relationBadge}${item.statusBadges}${item.picturePill}</div>
      ${isStudyPortal ? `<div class="pb-card-sub">${playerCardSub}</div>` : ""}
      <div class="pb-card-study-row">${studyBadges}${isStudyPortal ? "" : `<div class="pb-card-pills">${pills}</div>`}</div>
      ${item.groupChips}
      ${playerCardNote}
      ${item.usagePills}
      ${!isStudyPortal ? item.readinessCardBadge : ""}
      ${isStudyPortal ? `<div class="pb-card-pills">${pills}</div>` : ""}
      ${staffCardActions}
      ${_renderPlayerPlaybookCardActions(item)}
    </div>
  `;
}

function _renderWorkflowChips(play, idx, scriptLookup, scoutLookup, sheetContext) {
  const chips = [];
  // Script membership (#105). Prefer the precomputed O(1) matcher; fall back to
  // the per-row scan if a caller did not supply one.
  if (scriptLookup) {
    if (scriptLookup(play)) {
      chips.push(`<span class="pb-wf-chip pb-wf-script" title="In current practice script">${communicationIcon("clipboard-list")} Script</span>`);
    }
  } else if (Array.isArray(script) && typeof matchesWorkflowPlay === "function") {
    if (script.some((s) => !s.isSeparator && matchesWorkflowPlay(s, play))) {
      chips.push(`<span class="pb-wf-chip pb-wf-script" title="In current practice script">${communicationIcon("clipboard-list")} Script</span>`);
    }
  }
  // Call Sheet location (#107)
  if (sheetContext !== null && typeof getCallSheetPlayLocations === "function") {
    const locs = getCallSheetPlayLocations(play, matchesWorkflowPlay, sheetContext);
    if (locs.length > 0) {
      const label = locs[0].replace(/ - (Left|Right)$/, "");
      const allNames = [...new Set(locs.map((l) => l.replace(/ - (Left|Right)$/, "")))].join(", ");
      chips.push(`<span class="pb-wf-chip pb-wf-sheet" title="On call sheet: ${escapeHtml(allNames)}">${communicationIcon("file")} Call Sheet · ${escapeHtml(label)}</span>`);
    }
  }
  // Scout recommended (#108)
  if (scoutLookup) {
    if (scoutLookup(play)) {
      chips.push(`<span class="pb-wf-chip pb-wf-scout" title="${escapeAttr(_tdScoutRecs[0]?.sample || "Scout recommendation")}">${communicationIcon("search")} Scout</span>`);
    }
  } else if (typeof _tdScoutRecs !== "undefined" && Array.isArray(_tdScoutRecs) && _tdScoutRecs.length > 0 && typeof matchesWorkflowPlay === "function") {
    if (_tdScoutRecs.some((r) => matchesWorkflowPlay(r.play, play))) {
      chips.push(`<span class="pb-wf-chip pb-wf-scout" title="${escapeAttr(_tdScoutRecs[0]?.sample || "Scout recommendation")}">${communicationIcon("search")} Scout</span>`);
    }
  }
  if (!chips.length) chips.push('<span class="pb-wf-chip pb-wf-empty">Workflow</span>');
  if (idx === undefined) return `<span class="pb-wf-chips">${chips.join("")}</span>`;
  return `<button type="button" class="pb-wf-chips" data-action="openPlayWorkflowPanel" data-arg="${idx}"
    title="View workflow status" aria-label="Play workflow for ${escapeAttr(play.play || "this call")}">${chips.join("")}</button>`;
}

function _renderPlayerPlaybookCardActions(item) {
  const currentUser =
    typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const isStudyPortal = currentUser?.role === "player" ||
    (currentUser?.role === "coach" && currentUser?.managedCoach === true);
  if (!isStudyPortal || !item) return "";
  const playLabel =
    typeof getPlayPresentationPlayLabel === "function"
      ? getPlayPresentationPlayLabel(item.play)
      : item.play?.play || "play";
  const askButton =
    typeof askCoachAboutPlay === "function"
      ? `<button type="button" class="pb-card-action pb-card-action--ask" data-action="askCoachAboutPlay" data-arg="${item.idx}" aria-label="Ask coach about ${escapeHtml(playLabel)}">Ask</button>`
      : "";
  const filmButton = item.hasClips
    ? `<button type="button" class="pb-card-action pb-card-action--film" data-action="openPlaybookClipViewer" data-arg="${item.idx}" aria-label="Watch film for ${escapeHtml(playLabel)}">Film</button>`
    : "";
  const signalButton = item.signalCount
    ? `<button type="button" class="pb-card-action pb-card-action--signals" data-action="openPlaybookSignalSelector" data-arg="${item.idx}" aria-label="Watch signals for ${escapeHtml(playLabel)}">Signals</button>`
    : "";
  return `
    <div class="pb-card-actions" aria-label="Player study actions">
      <button type="button" class="pb-card-action pb-card-action--study" data-action="openPlaybookPresentation" data-arg="${item.idx}" aria-label="Open ${escapeHtml(playLabel)} in Swipe View">Swipe View</button>
      ${askButton}
      ${filmButton}
      ${signalButton}
      ${_renderPlaybookShareButton(item.play)}
    </div>`;
}

function _renderPlaybookMediaBadges({ idx, imageSig, hasCloudDiagram, hasClips, hasTutorial, signalCount }) {
  const imageBadge = imageSig
    ? `<span class="pb-img-badge${hasCloudDiagram ? " is-cloud" : ""}" data-img-sig="${escapeHtml(imageSig)}" data-img-play-idx="${idx}" role="button" tabindex="0" aria-label="Preview play diagram" title="Preview play diagram">${communicationIcon("photo")}</span>`
    : "";
  const clipBadge = hasClips
    ? `<button type="button" class="pb-clip-badge" data-action="openPlaybookClipViewer" data-arg="${idx}" title="Watch video clips" aria-label="Watch video clips">${communicationIcon("video")}</button>`
    : "";
  const tutorialBadge = hasTutorial
    ? `<button type="button" class="pb-tutorial-badge" data-action="openPlaybookTutorialViewer" data-arg="${idx}" title="Watch tutorial video" aria-label="Watch tutorial video">${communicationIcon("books")}</button>`
    : "";
  const signalBadge = signalCount
    ? `<button type="button" class="pb-signal-badge" data-action="openPlaybookSignalSelector" data-arg="${idx}" title="Watch play signals" aria-label="Watch ${signalCount} signal clips">Signals</button>`
    : "";
  return `${imageBadge}${clipBadge}${tutorialBadge}${signalBadge}`;
}

function _renderPlaybookShareButton(play, { compact = false } = {}) {
  if (typeof canPublishTeamStream !== "function" || !canPublishTeamStream()) return "";
  const id = getPlayMediaId(play);
  if (!id) return "";
  const label = getPlayPresentationPlayLabel(play);
  return `<button type="button" class="${compact ? "pb-share-btn" : "pb-card-action"}" data-action="sharePlayToBulletin"
    data-arg="${escapeAttr(id)}" title="Share to Bulletin Board" aria-label="Share ${escapeAttr(label)} to Bulletin Board">${communicationIcon("send")}${compact ? "" : " Share"}</button>`;
}

function _playerPlaybookDiagramTypeMeta(play) {
  const label = String(play?.type || "").trim() || "Play";
  const normalized = label.toLowerCase().replace(/\s+/g, " ");
  const typeKeys = {
    run: "run",
    pass: "pass",
    rpo: "rpo",
    screen: "screen",
    quick: "quick",
    "play action": "play-action",
    "play pass": "play-action",
    movement: "movement",
    "run option": "run-option",
    option: "run-option",
    drop: "pass",
  };
  const context = [label, String(play?.back || "").trim()]
    .filter(Boolean)
    .join(" · ");
  return {
    label,
    context: context || "Play",
    key: typeKeys[normalized] || "default",
  };
}

function _playerPlaybookDiagramStatusCopy(status) {
  if (status === "ready") {
    return { badge: "Diagram", label: "Diagram ready", stateClass: "diagram" };
  }
  if (status === "unavailable") {
    return {
      badge: "Diagram unavailable",
      label: "Diagram unavailable",
      stateClass: "unavailable",
    };
  }
  if (status === "offline") {
    return { badge: "Offline", label: "Offline", stateClass: "offline" };
  }
  if (status === "auth-required") {
    return {
      badge: "Sign in to view",
      label: "Sign in to view diagram",
      stateClass: "unavailable",
    };
  }
  if (status === "load-error" || status === "error") {
    return {
      badge: "Diagram unavailable",
      label: "Diagram unavailable",
      stateClass: "unavailable",
    };
  }
  // `unpublished` is the authoritative no-player-diagram result. `missing`
  // is the local/legacy equivalent. Both are an intentional, calm empty
  // study state—not a recovery warning.
  return { badge: "No diagram", label: "No diagram yet", stateClass: "empty" };
}

function _setPlayerPlaybookDiagramBadge(media, status) {
  const card = media?.closest?.(".pb-card");
  const badge = card?.querySelector?.("[data-pb-diagram-badge]");
  if (!badge) return;
  const copy = _playerPlaybookDiagramStatusCopy(status);
  badge.className = `pb-card-study-badge pb-card-study-badge--${copy.stateClass}`;
  badge.dataset.pbDiagramState = status || "missing";
  badge.textContent = copy.badge;
}

function _renderPlayerPlaybookCardMedia(item) {
  const playLabel =
    typeof getPlayPresentationPlayLabel === "function"
      ? getPlayPresentationPlayLabel(item.play)
      : item.play?.play || "play";
  const thumbSig = item?.imageSig
    ? ` data-pb-thumb-sig="${escapeHtml(item.imageSig)}"`
    : "";
  const typeMeta = _playerPlaybookDiagramTypeMeta(item?.play);
  const initialStatus = item?.playerDiagramState || "missing";
  const initialCopy = _playerPlaybookDiagramStatusCopy(initialStatus);
  const initialClass = initialCopy.stateClass === "empty"
    ? " pb-card-media--empty"
    : initialCopy.stateClass === "unavailable"
      ? " pb-card-media--unavailable"
      : "";
  return `
    <button type="button" class="pb-card-media pb-card-media--diagram${initialClass}" data-action="openPlaybookPresentation"
      data-arg="${item.idx}" data-pb-thumb-idx="${item.idx}"${thumbSig}
      data-pb-diagram-state="${escapeAttr(initialStatus)}" data-pb-diagram-type="${escapeAttr(typeMeta.key)}"
      aria-label="Open ${escapeHtml(playLabel)} in Swipe View">
      <img alt="Diagram for ${escapeHtml(playLabel)}" loading="lazy" decoding="async" hidden />
      <span class="pb-card-media__empty" aria-hidden="true">
        <span class="pb-card-media__empty-icon">${communicationIcon("ball-american-football")}</span>
        <span class="pb-card-media__empty-copy"><strong>${escapeHtml(typeMeta.context)}</strong><span data-pb-thumb-empty-copy>${escapeHtml(initialCopy.label)}</span></span>
      </span>
      <span class="pb-card-media__state sr-only">${escapeHtml(initialCopy.label)}</span>
    </button>`;
}

function _renderPlayerPlaybookCardNote(play) {
  const note = String(play?.playerNotes || "").trim();
  if (!note) return "";
  return `<div class="pb-card-note"><span>Coach</span>${escapeHtml(_truncatePlayerPlaybookText(note, 92))}</div>`;
}

function _truncatePlayerPlaybookText(text, maxLength) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean || clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trim()}…`;
}

let _pbThumbObserver = null;

function _pbBlockedDiagramStatus(manifest) {
  if (manifest?.status === "unavailable" || (manifest?.published && manifest.available === false)) return "unavailable";
  if (manifest?.status === "unauthorized" || manifest?.status === "auth-required") return "auth-required";
  if (manifest?.status === "unpublished") return "unpublished";
  return "";
}

function hydratePlayerPlaybookThumbnails(root = document) {
  if (
    typeof window === "undefined" ||
    !window.playImages ||
    typeof window.playImages.ensureUrl !== "function"
  ) {
    return;
  }
  const viewer = window.getCurrentAuthUser?.();
  const isCurrent = (media) => {
    const current = window.getCurrentAuthUser?.();
    return media.isConnected && viewer?.role === current?.role &&
      viewer?.d1UserId === current?.d1UserId && viewer?.username === current?.username;
  };
  const hydrateCard = (media) => {
    if (!isCurrent(media)) return;
    if (media.dataset.pbThumbLoading === "true" || media.dataset.pbThumbLoaded === "true") {
      return;
    }
    const sig = media.dataset.pbThumbSig || "";
    const playIdx = parseInt(media.dataset.pbThumbIdx || "", 10);
    const play = Number.isInteger(playIdx) && typeof filteredPlays !== "undefined" && Array.isArray(filteredPlays)
      ? filteredPlays[playIdx]
      : null;
    const img = media.querySelector("img");
    const state = media.querySelector(".pb-card-media__state");
    if (!img) return;

    const setState = (status) => {
      const copy = _playerPlaybookDiagramStatusCopy(status);
      media.classList.remove(
        "pb-card-media--missing",
        "pb-card-media--error",
        "pb-card-media--offline",
        "pb-card-media--unpublished",
        "pb-card-media--empty",
        "pb-card-media--unavailable",
      );
      media.classList.remove("is-loaded");
      media.dataset.pbDiagramState = status || "missing";
      if (copy.stateClass === "empty") media.classList.add("pb-card-media--empty");
      else if (copy.stateClass === "unavailable") media.classList.add("pb-card-media--unavailable");
      else if (status === "unpublished") media.classList.add("pb-card-media--unpublished");
      else if (status === "offline") media.classList.add("pb-card-media--offline");
      else if (status === "load-error" || status === "unavailable" || status === "error") media.classList.add("pb-card-media--error");
      else if (status === "missing") media.classList.add("pb-card-media--missing");
      if (img) {
        img.hidden = true;
        img.removeAttribute("src");
      }
      const emptyCopy = media.querySelector("[data-pb-thumb-empty-copy]");
      if (emptyCopy) emptyCopy.textContent = copy.label;
      if (state) {
        state.textContent = copy.label;
        state.classList.add("sr-only");
      }
      _setPlayerPlaybookDiagramBadge(media, status);
    };

    const setUrl = (url) => {
      if (!url || !media.isConnected) {
        setState("load-error");
        return;
      }
      media.classList.remove(
        "pb-card-media--missing",
        "pb-card-media--error",
        "pb-card-media--offline",
        "pb-card-media--unpublished",
        "pb-card-media--empty",
        "pb-card-media--unavailable",
      );
      media.dataset.pbDiagramState = "ready";
      img.src = url;
      img.hidden = false;
      if (typeof window.playImages.renderSmartDiagramImage === "function") {
        window.playImages
          .renderSmartDiagramImage(img, url, {
            canvasClass: "smart-diagram-canvas pb-card-media__canvas",
            keepSourceVisible: true,
          })
          .catch(() => {
            img.hidden = false;
          });
      }
      media.dataset.pbThumbLoaded = "true";
      media.classList.add("is-loaded");
      if (state) {
        state.textContent = "Open diagram";
        state.classList.remove("sr-only");
      }
      _setPlayerPlaybookDiagramBadge(media, "ready");
    };

    const cachedUrl =
      typeof window.playImages.urlFor === "function" ? window.playImages.urlFor(sig) : null;
    // Recheck the manifest when the card enters view. An earlier object
    // URL must not override a withdrawn diagram or a denied media request.
    const blockedStatus = () => _pbBlockedDiagramStatus(
      play && window.playImages.getCachedRemoteManifestForPlay?.(play),
    );
    const blocked = blockedStatus();
    if (blocked) {
      setState(blocked);
      return;
    }
    if (cachedUrl) {
      setUrl(cachedUrl);
      return;
    }

    media.dataset.pbThumbLoading = "true";
    const readinessPromise =
      play && typeof window.playImages.ensureDisplayReadinessForPlay === "function"
        ? window.playImages.ensureDisplayReadinessForPlay(play)
        : sig
          ? window.playImages.ensureUrl(sig).then((url) => ({ status: url ? "ready" : "missing", url }))
          : Promise.resolve({ status: "missing", url: "" });
    readinessPromise
      .then((readiness) => {
        if (!isCurrent(media)) return;
        const denied = blockedStatus() || _pbBlockedDiagramStatus(readiness);
        if (denied) {
          setState(denied);
          return;
        }
        if (readiness?.url) {
          setUrl(readiness.url);
          return;
        }
        if (readiness?.status === "offline") {
          setState("offline");
        } else if (readiness?.status === "load-error") {
          setState("load-error");
        } else {
          setState("missing");
        }
      })
      .catch(() => {
        if (!isCurrent(media)) return;
        setState("error");
      })
      .finally(() => {
        if (media.isConnected) media.dataset.pbThumbLoading = "false";
      });
  };

  const cards = Array.from(
    root.querySelectorAll("[data-pb-thumb-idx], [data-pb-thumb-sig]"),
  ).filter(
    (media) =>
      media.dataset.pbThumbLoading !== "true" &&
      media.dataset.pbThumbLoaded !== "true",
  );
  if (!cards.length) return;

  // Batch-warm the remote diagram manifest for all uncached cards in ONE
  // /images/batch-manifest request instead of one /images/manifest per card.
  // This only checks WHICH diagrams are published (cheap metadata), not bytes.
  if (
    typeof window.playImages.checkRemoteForPlays === "function" &&
    typeof window.playImages.urlFor === "function" &&
    typeof filteredPlays !== "undefined" &&
    Array.isArray(filteredPlays)
  ) {
    const uncachedPlays = [];
    cards.forEach((media) => {
      const sig = media.dataset.pbThumbSig || "";
      if (sig && window.playImages.urlFor(sig)) return;
      const idx = parseInt(media.dataset.pbThumbIdx || "", 10);
      const play = Number.isInteger(idx) ? filteredPlays[idx] : null;
      if (play) uncachedPlays.push(play);
    });
    if (uncachedPlays.length > 1) {
      Promise.resolve(window.playImages.checkRemoteForPlays(uncachedPlays)).catch(
        () => {},
      );
    }
  }

  // Even cached diagrams require decoding and drawing a canvas. Gate both
  // paths so hidden tabs and distant rows do no thumbnail work.
  if (_pbThumbObserver) _pbThumbObserver.disconnect();
  _pbThumbObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries, obs) => {
            entries.forEach((entry) => {
              if (obs !== _pbThumbObserver || !entry.isIntersecting) return;
              obs.unobserve(entry.target);
              hydrateCard(entry.target);
            });
          },
          { rootMargin: "400px" },
        )
      : null;

  cards.forEach((media) => {
    if (_pbThumbObserver) _pbThumbObserver.observe(media);
    else hydrateCard(media);
  });
}

async function addPlayToWeek(idx) {
  const filteredIdx = parseInt(idx, 10);
  const play =
    Number.isInteger(filteredIdx) && Array.isArray(filteredPlays)
      ? filteredPlays[filteredIdx]
      : null;
  if (!play) return;
  const session = _pbPlaybookWriteSession();
  const playSnapshot = JSON.stringify(play);
  const playLabel = play.play || play.formation || "this play";
  const destinations = [
    { label: "Practice Script", value: "script" },
    { label: "Open Game Plan", value: "gameplan" },
    { label: "Open Wristband", value: "wristband" },
    { label: "Open Call Sheet", value: "callsheet" },
  ];
  const dest = await showListPicker(`Add "${escapeHtml(playLabel)}" to:`, destinations, {
    title: "Add to Week",
    iconName: "plus",
  });
  if (!dest) return;
  const masterIdx = Array.isArray(plays) ? plays.indexOf(play) : -1;
  if (masterIdx < 0 || _pbPlaybookWriteSession() !== session || JSON.stringify(play) !== playSnapshot) {
    showToast("The play or session changed. Review the playbook before adding it to the week.", { type: "warning", duration: 7000 });
    return;
  }
  if (dest === "gameplan") {
    if (typeof showTab === "function") showTab("gameplan");
    showToast("Drag or use ⊕ on a box to add this play", { duration: 3000 });
  } else if (dest === "script") {
    if (typeof addToScript === "function" && masterIdx >= 0) {
      await addToScript(masterIdx);
    } else {
      if (typeof showTab === "function") showTab("script");
      showToast("Add the play from the Available Plays panel");
    }
  } else if (dest === "wristband") {
    if (typeof showTab === "function") showTab("wristband");
    showToast("Find the play in Library and drag or tap to add", { duration: 3000 });
  } else if (dest === "callsheet") {
    if (typeof showTab === "function") showTab("callsheet");
    showToast("Use the call sheet picker to place this play", { duration: 3000 });
  }
}

function _renderPlayUsagePills(usage, weekLabel) {
  if (!usage) return "";
  const scriptCount = Number(usage.script || 0);
  const weekCount = Number(usage.week || 0);
  const seasonCount = Number(usage.season || 0);
  if (scriptCount <= 0 && weekCount <= 0 && seasonCount <= 0) return "";
  const label = weekLabel || "current week";
  return `
    <span class="pb-usage" title="Rep-weighted usage: current script ${scriptCount}, ${label} ${weekCount}, season ${seasonCount}">
      <span class="pb-usage-pill">Script ${scriptCount}</span>
      <span class="pb-usage-pill">Week ${weekCount}</span>
      <span class="pb-usage-pill">Season ${seasonCount}</span>
    </span>`;
}

function renderPlayerPlaybookSummary({ playerVisiblePlays, searchTerm = "", filteredCount = 0, currentUser = null } = {}) {
  const section = document.getElementById("playerPlaybookSummary");
  if (!section) return;

  const isStudyPortal = currentUser?.role === "player" ||
    (currentUser?.role === "coach" && currentUser?.managedCoach === true);
  syncPlaybookFilterTrigger();
  if (!isStudyPortal) {
    section.hidden = true;
    section.innerHTML = "";
    return;
  }

  const publishedScripts =
    typeof getPlayerPublishedScripts === "function" ? getPlayerPublishedScripts() : [];
  const featuredScript = publishedScripts[0] || null;
  const loadedScriptStats = Array.isArray(script) && script.some((item) => item && !item.isSeparator)
    && typeof getSavedScriptStats === "function"
    ? getSavedScriptStats({
      plays: script,
      date: document.getElementById("scriptDate")?.value || "",
      savedAt: "",
    })
    : null;
  const featuredScriptId = featuredScript ? escapeHtml(String(featuredScript.id)) : "";
  const practiceAction = loadedScriptStats
    ? '<button type="button" class="btn btn-primary" data-action="showTab" data-arg="script">Open Practice</button>'
    : featuredScript
      ? `<button type="button" class="btn btn-primary" data-action="loadPublishedPlayerScript" data-arg="${featuredScriptId}">Load Latest Practice</button>`
      : '<button type="button" class="btn btn-secondary" data-action="showTab" data-arg="dashboard">Team Home</button>';
  const focusedAction = section.contains(document.activeElement) ? document.activeElement : null;
  section.hidden = false;
  if (!playerVisiblePlays.length) {
    section.innerHTML = `
      <div class="pb-player-summary__main">
        <div role="status">
          <h2>No plays available yet</h2>
          <p>Plays will appear here when your team shares them.</p>
        </div>
        <div class="pb-player-summary__actions">${practiceAction}</div>
      </div>`;
    if (focusedAction) focusLayerElement(section.querySelector("button"));
    return;
  }
  const hasFilters =
    Boolean(searchTerm) ||
    activeTypeChips.size > 0 ||
    activePersonnelChips.size > 0 ||
    activePictureChips.size > 0 ||
    [
      "filterFormation",
      "filterBasePlay",
      "pbFilterBack",
      "pbFilterMotion",
      "pbFilterProtection",
      "pbFilterTempo",
      ...PB_PREFERENCE_FILTER_IDS,
    ].some((id) => Boolean(document.getElementById(id)?.value)) ||
    (typeof playerPlaybookStudyFilters !== "undefined" && playerPlaybookStudyFilters.size > 0) ||
    Boolean(document.getElementById("pbGamePlanFilter")?.checked) ||
    Boolean(document.getElementById("pbJvFilter")?.checked);
  // Player readiness is a Cloudflare release concern, never a device-cache
  // concern. Start the bounded manifest warm-up when this surface opens so
  // the summary and quick filters converge on the same canonical answer.
  if (typeof _warmPlaybookMediaFilterManifests === "function") {
    _warmPlaybookMediaFilterManifests(playerVisiblePlays);
  }
  if (isStudyPortal && typeof _warmPlaybookClipFilterIndex === "function") {
    _warmPlaybookClipFilterIndex();
  }
  const diagramCount =
    typeof _playbookHasPublishedDiagram === "function"
      ? playerVisiblePlays.filter((play) => _playbookHasPublishedDiagram(play)).length
      : 0;
  const diagramsChecking =
    typeof _hasUnresolvedPlaybookMediaManifests === "function" &&
    _hasUnresolvedPlaybookMediaManifests(playerVisiblePlays);
  const notesCount = playerVisiblePlays.filter((play) => String(play.playerNotes || "").trim()).length;
  const stats = [
    `${filteredCount} showing`,
    diagramsChecking
      ? (_playbookMediaFilterRetryRequired ? "Diagram check unavailable" : "Checking diagrams…")
      : `${diagramCount} diagram${diagramCount === 1 ? "" : "s"} ready`,
    `${notesCount} coach notes`,
    loadedScriptStats
      ? `${loadedScriptStats.playCount} practice plays loaded`
      : `${publishedScripts.length} published practice${publishedScripts.length === 1 ? "" : "s"}`,
  ];
  const playbookFilterAction =
    '<button type="button" class="btn btn-primary" data-action="openPlayerPlaybookFilters" aria-haspopup="dialog">Filters</button>';
  const playbookPresentAction = filteredCount
    ? '<button type="button" class="btn btn-secondary" data-action="openSelectedPlaybookPresentation">View Plays</button>'
    : "";
  const tertiaryAction = hasFilters || !filteredCount
    ? '<button type="button" class="btn btn-secondary" data-action="clearAllFilters">Clear Filters</button>'
    : "";
  const gamePlanOnly = _isPlayerSummaryQuickFilterActive("gamePlan", "current");
  const diagramsOnly = _isPlayerSummaryQuickFilterActive("study", "diagram");
  const notesOnly = _isPlayerSummaryQuickFilterActive("study", "notes");

  section.innerHTML = `
    <div class="pb-player-summary__main">
      <div class="pb-player-summary__copy">
        <span class="pb-player-summary__eyebrow">${currentUser?.managedCoach ? "Team Playbook" : "Player Playbook"}</span>
        <h2>Find the play, study the picture, ask the question.</h2>
        <p>Use quick filters for diagrams, coach notes, game plan calls, personnel, and formations. Choose View Plays to swipe through the results in full screen.</p>
      </div>
      <div class="pb-player-summary__actions">
        ${playbookFilterAction}
        ${playbookPresentAction}
        ${practiceAction}
        ${diagramsChecking && _playbookMediaFilterRetryRequired ? '<button type="button" class="btn btn-secondary" data-action="retryPlaybookMediaFilter">Retry Diagrams</button>' : ""}
        ${tertiaryAction}
      </div>
    </div>
    <div class="pb-player-summary__stats">
      ${stats.map((value) => `<span>${escapeHtml(value)}</span>`).join("")}
    </div>
    <div class="pb-player-summary__filters" aria-label="Suggested player filters">
      <span class="pb-player-summary__filter-label">Quick filters</span>
      <button type="button" class="pb-player-summary__filter-pill${gamePlanOnly ? " is-active" : ""}" aria-pressed="${gamePlanOnly}" data-action="applyPlayerPlaybookFilter" data-arg="gamePlan:current">Game Plan</button>
      <button type="button" class="pb-player-summary__filter-pill pb-player-summary__filter-pill--media${diagramsOnly ? " is-active" : ""}" aria-pressed="${diagramsOnly}" data-action="applyPlayerPlaybookFilter" data-arg="study:diagram">Diagrams</button>
      <button type="button" class="pb-player-summary__filter-pill pb-player-summary__filter-pill--notes${notesOnly ? " is-active" : ""}" aria-pressed="${notesOnly}" data-action="applyPlayerPlaybookFilter" data-arg="study:notes">Coach Notes</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="personnel">Personnel</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="formation">Formation</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="basePlay">Base Play</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="motion">Motion</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="protection">Protection</button>
      <button type="button" class="pb-player-summary__filter-pill" data-action="openPlayerPlaybookFilters" data-arg="tempo">Tempo</button>
    </div>
  `;
  if (focusedAction?.dataset.action) {
    const replacement = Array.from(section.querySelectorAll("button[data-action]")).find((button) =>
      button.dataset.action === focusedAction.dataset.action && button.dataset.arg === focusedAction.dataset.arg);
    const filterTrigger = document.body.classList.contains("shell-phone")
      ? document.getElementById("pbFilterToggleBtn")
      : section.querySelector('button[data-action="openPlayerPlaybookFilters"]');
    focusLayerElement(replacement || filterTrigger);
  }
}

function _isPlayerSummaryQuickFilterActive(key, value) {
  if (key === "study") {
    return (
      typeof playerPlaybookStudyFilters !== "undefined" &&
      playerPlaybookStudyFilters.has(value)
    );
  }
  if (key === "gamePlan") {
    const group =
      typeof PLAYER_PLAYBOOK_FILTER_GROUPS !== "undefined"
        ? PLAYER_PLAYBOOK_FILTER_GROUPS.find((item) => item.key === "gamePlan")
        : null;
    const option = group?.options?.find((item) => item.value === value);
    const input = option?.inputId ? document.getElementById(option.inputId) : null;
    return Boolean(input?.checked);
  }
  return false;
}

function createSearchHighlighter(searchTerm) {
  if (!searchTerm) return (text) => escapeHtml(text);
  const escaped = escapeHtml(searchTerm).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  return (text) => {
    if (!text || text === "-") return escapeHtml(text);
    return escapeHtml(String(text)).replace(regex, '<span class="search-highlight">$1</span>');
  };
}

const _scheduleRenderPlaybook = createRAFRenderer(renderPlaybook);

function requestRenderPlaybook() {
  _scheduleRenderPlaybook();
}

if (typeof window !== "undefined") {
  window.addEventListener("play-images-ready", () => {
    requestRenderPlaybook();
  });
  window.addEventListener("play-images-changed", () => {
    requestRenderPlaybook();
  });
}

function _playbookDocKeydown(e) {
  if (currentActiveTab !== "playbook" || e.defaultPrevented) return;
  // Allow help over the filter sheet without dispatching table shortcuts
  // through other dialogs or swallowing text entry.
  const blocked = hasBlockingAppLayer();
  if (blocked && (e.key !== "?" || getActiveLayerState()?.id !== "pb-filter-drawer")) return;
  const activeEl = document.activeElement;
  const inInput =
    activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.isContentEditable;

  if (e.key === "?" && !e.ctrlKey && !e.metaKey && !inInput) {
    e.preventDefault();
    showKeyboardShortcuts();
    return;
  }
  if (blocked) return;

  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !inInput) {
    e.preventDefault();
    document.getElementById("searchPlay")?.focus();
  }

  if (e.key === "Escape") {
    if (typeof closePbFilterDrawer === "function") closePbFilterDrawer();
    if (typeof closePlayerPlaybookFilters === "function") closePlayerPlaybookFilters();
    hideKeyboardShortcuts();
    hideColumnMenu();
  }
}

function initPlaybookKeyboard() {
  const container = document.getElementById("playbookContainer");
  if (!container) return;

  if (!container._kbInit) {
    const selectAndRevealIndex = (nextIndex) => {
      if (!filteredPlays.length) return;
      const bounded = Math.max(0, Math.min(nextIndex, filteredPlays.length - 1));
      const nextPage = Math.floor(bounded / PLAYS_PER_PAGE);
      selectedRowIndex = bounded;
      if (nextPage !== currentPage) {
        currentPage = nextPage;
        renderPlaybook();
      } else {
        selectPlaybookRow(bounded);
      }
      requestAnimationFrame(() => {
        const row = document.querySelector(`#playbookTable tbody tr[data-idx="${bounded}"]`);
        if (row) scrollElementWithinPanel(row, { block: "nearest" });
      });
    };

    container.addEventListener("keydown", (e) => {
      if (e.target.closest("button, a, input, select, textarea, [data-img-sig]")) return;
      const rows = document.querySelectorAll("#playbookTable tbody tr");
      if (rows.length === 0) return;

      const selectedIndex = getVisiblePlaybookSelectedIndex();
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          selectAndRevealIndex(
            selectedIndex >= 0
              ? selectedIndex + 1
              : currentPage * PLAYS_PER_PAGE,
          );
          break;
        case "ArrowUp":
          e.preventDefault();
          selectAndRevealIndex(
            selectedIndex >= 0
              ? selectedIndex - 1
              : currentPage * PLAYS_PER_PAGE,
          );
          break;
        case "Enter":
          e.preventDefault();
          if (selectedIndex >= 0) {
            if (typeof isAdminUser === "function" && !isAdminUser()) {
              openPlaybookPresentation(selectedIndex);
            } else {
              addPlayFromPlaybook(selectedIndex);
            }
          }
          break;
        case "c":
          if (e.metaKey || e.ctrlKey) {
            if (selectedIndex >= 0) {
              e.preventDefault();
              copyPlayName(filteredPlays[selectedIndex].play);
            }
          }
          break;
      }
    });
    container._kbInit = true;
  }

  document.removeEventListener("keydown", _playbookDocKeydown);
  document.addEventListener("keydown", _playbookDocKeydown);
}

let _statsBarCache = null;

function invalidateStatsBarCache() {
  _statsBarCache = null;
}

function updateStatsBar() {
  const statsBar = document.getElementById("statsBar");
  if (!statsBar) return;

  if (_statsBarCache && !activeTypeChips?.size && !activePersonnelChips?.size && !activePictureChips?.size) {
    statsBar.innerHTML = _statsBarCache;
    return;
  }

  const typeCounts = {};
  plays.forEach((play) => {
    const type = play.type || "Unknown";
    typeCounts[type] = (typeCounts[type] || 0) + 1;
  });

  const sorted = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]);

  const html = sorted
    .map(([type, count]) => {
      const isActive = activeTypeChips?.has(type);
      return `<button type="button" class="stat-item${isActive ? " stat-item--active" : ""}" data-action="filterByTypeStat" data-arg="${escapeHtml(type)}"><span class="stat-count">${count}</span> ${escapeHtml(type)}</button>`;
    })
    .join("");

  const totalChip = `<button type="button" class="stat-item stat-item--total${activeTypeChips?.size ? '' : ' stat-item--all-active'}" data-action="clearTypeFilters" title="Show all play types"><span class="stat-count">${plays.length}</span> Total</button>`;

  if (!activeTypeChips?.size) _statsBarCache = totalChip + html;
  statsBar.innerHTML = totalChip + html;
}

// ── #115: Workflow Side Panel ─────────────────────────────────────────────
function openPlayWorkflowPanel(idx, discussion = {}) {
  const filteredIdx = parseInt(idx, 10);
  const filteredPlay =
    Number.isInteger(filteredIdx) && Array.isArray(filteredPlays)
      ? filteredPlays[filteredIdx]
      : null;
  const play = discussion.play || filteredPlay;
  if (!play) return;
  const panel = document.getElementById("pbWorkflowPanel");
  const titleEl = document.getElementById("pbWfPanelTitle");
  const body = document.getElementById("pbWfPanelBody");
  if (!panel || !body) return;

  // A workflow change can be initiated from a second play while this panel is
  // already open. Close the prior layer without returning focus into a surface
  // that is immediately being replaced, then register the refreshed panel as
  // one blocking layer below.
  if (panel.classList.contains("visible")) {
    closePlayWorkflowPanel({ returnFocus: false });
  }

  const playLabel = [play.formation, play.motion ? `(${play.motion})` : "", play.play]
    .filter(Boolean).join(" ");
  if (titleEl) titleEl.textContent = playLabel || "Play Workflow";

  const discussionOnly = getCurrentAuthUser()?.role === "player" || getCurrentAuthUser()?.managedCoach ||
    (window.matchMedia("(max-width: 700px)").matches && (discussion.showDiscussion || discussion.composeQuestion || discussion.postId));
  panel.classList.toggle("disc-workflow-conversation", Boolean(discussionOnly));
  const sections = [];
  if (!discussionOnly) {
    const source = resolveWorkflowPlay(play);
    if (source) sections.push(_wfEditorSummary(source));
    const gpInfo = _wfFindInGamePlan(play);
    if (canAccessTab("gameplan")) sections.push(_wfSection("target", "Game Plan", gpInfo.found,
      `<span class="${gpInfo.found ? "pb-wf-s-ok" : "pb-wf-s-empty"}">${escapeHtml(gpInfo.label || "Not in game plan")}</span>` +
      (gpInfo.route ? `<span class="pb-wf-s-meta">Auto-route today · ${escapeHtml(gpInfo.route)}</span>` : "")
    ));

    // ── Script ──
    const scriptMatches = Array.isArray(script)
      ? script.reduce((acc, s, i) => { if (!s.isSeparator && matchesWorkflowPlay(s, play)) acc.push(i); return acc; }, [])
      : [];
    const periodNames = _wfScriptPeriods(scriptMatches);
    const plannedReps = scriptMatches.reduce((sum, i) => sum + getScriptRepCount(script[i]), 0);
    if (scriptMatches.length > 0) {
      sections.push(_wfSection("clipboard-list", "Practice Script", true,
        `<span class="pb-wf-s-ok">${plannedReps} rep${plannedReps > 1 ? "s" : ""} in script</span>` +
        (periodNames ? `<span class="pb-wf-s-meta"> · ${escapeHtml(periodNames)}</span>` : "")
      ));
    } else {
      sections.push(_wfSection("clipboard-list", "Practice Script", false,
        `<span class="pb-wf-s-empty">Not in current script</span>` +
        (play === filteredPlay ? `<button class="btn btn-xs btn-primary" data-action="addPlayToWeek" data-arg="${idx}">Add…</button>` : "")
      ));
    }

    // ── Call Sheet ──
    const context = canAccessTab("callsheet") ? getWorkingSheetLocationsContext() : null;
    const csNames = context ? getCallSheetPlayLocations(play, matchesWorkflowPlay, context) : [];
    if (csNames.length > 0) {
      sections.push(_wfSection("file", "Call Sheet", true,
        `<span class="pb-wf-s-ok">${csNames.map((n) => escapeHtml(n)).join(", ")}</span>`
      ));
    } else {
      sections.push(_wfSection("file", "Call Sheet", false,
        `<span class="pb-wf-s-empty">${context ? "Not on call sheet" : "Call Sheet unavailable"}</span>`
      ));
    }

    // ── Wristband ──
    const wbInfo = _wfFindOnWristband(play);
    sections.push(_wfSection("device-watch", "Wristband", wbInfo.found,
      wbInfo.found
        ? `<span class="pb-wf-s-ok">${escapeHtml(wbInfo.label)}</span>`
        : `<span class="pb-wf-s-empty">Not on active wristband</span>`
    ));

    if (source && canAccessTab("installation")) {
      const rating = reviewTeachingCall({ record: readTeachingRecord() }, source);
      const missing = rating?.details.filter((item) => !item.installed).map((item) => item.value) || [];
      const status = !rating?.maxStars ? "Teaching status unknown" : missing.length
        ? "Still to teach · " + missing.join(", ") : "All listed components taught";
      sections.push(_wfSection("clipboard-list", "Installation", Boolean(rating?.maxStars && !missing.length), escapeHtml(status)));
    }
    if (source && isPlayReadinessCoachRole()) sections.push(_wfReadiness(source));

    // ── Scout ──
    const scoutInfo = _wfGetScoutInfo(play);
    sections.push(_wfSection("search", "Scout", !!scoutInfo,
      scoutInfo
        ? `<span class="pb-wf-s-scout">${escapeHtml(scoutInfo)}</span>`
        : `<span class="pb-wf-s-empty">No recommendation for active opponent</span>`
    ));
  }

  setInnerHTML(body, sections.join(""));
  panel.removeAttribute("inert");
  panel.setAttribute("aria-hidden", "false");
  panel.classList.add("visible");
  const drawer = panel.querySelector(".pb-wf-panel");
  const closeButton = panel.querySelector("#pbWfPanelClose");
  if (typeof openLayer === "function") {
    openLayer(panel, {
      id: "pbWorkflowPanel",
      blocking: true,
      scrollElement: discussionOnly ? body : drawer,
      initialFocus: closeButton,
      onEscape: () => closePlayWorkflowPanel(),
    });
  } else if (typeof trapFocus === "function") {
    // Keep the existing fallback usable if a partial legacy embed omits the
    // shared LayerManager. The normal app always takes the branch above.
    trapFocus(drawer || panel);
    closeButton?.focus?.({ preventScroll: true });
  }

  // Async Discussion section — appended after static sections
  if (typeof renderDiscussionSection === "function") {
    renderDiscussionSection(play, body, discussion);
    if (!discussionOnly && discussion.showDiscussion && !discussion.postId) {
      const section = body.querySelector(".disc-section");
      if (section) scrollElementWithinPanel(section, { behavior: "smooth", block: "start" });
    }
  }

  // Async Like state
  if (!discussionOnly) _wfLoadLikeState(play);
}

// ── Play Like (Phase 10) ──────────────────────────────────────────────────────

let _wfCurrentLikePlayId = null;  // playId of the play currently in the panel
let _wfLikeGeneration = 0;
let _wfLikeSession = null;
const _wfLikePending = new Map();

async function _wfLoadLikeState(play) {
  const btn = document.getElementById("pbWfLikeBtn");
  if (!btn) return;
  const generation = ++_wfLikeGeneration;
  _wfCurrentLikePlayId = null;
  _wfLikeSession = null;
  btn.hidden = true;
  btn.disabled = true;
  if (!getCurrentAuthUser()) return;

  const playId = typeof getPlayThreadId === "function" ? getPlayThreadId(play) : null;
  if (!playId) { btn.hidden = true; return; }
  _wfCurrentLikePlayId = playId;
  _wfLikeSession = _pbPlaybookWriteSession();

  btn.hidden = false;
  try {
    const pending = _wfLikePending.get(JSON.stringify([_wfLikeSession, playId]));
    if (pending) {
      await pending;
      if (generation !== _wfLikeGeneration) return;
      if (_pbPlaybookWriteSession() !== _wfLikeSession) {
        btn.hidden = true;
        _wfCurrentLikePlayId = null;
        return;
      }
    }
    const res = await fetch(`/api/plays/${encodeURIComponent(playId)}/like`);
    if (!res.ok) throw new Error("Like fetch failed");
    const data = await res.json();
    if (generation !== _wfLikeGeneration) return;
    if (_pbPlaybookWriteSession() !== _wfLikeSession) {
      btn.hidden = true;
      _wfCurrentLikePlayId = null;
      return;
    }
    if (!data.ok) throw new Error(data.error || "Like fetch failed");
    _wfUpdateLikeBtn(btn, data.liked, data.count);
  } catch (error) {
    if (generation !== _wfLikeGeneration) return;
    console.warn("Could not load play like state:", error);
    btn.hidden = true;
    showToast("Could not load this play's like status.", { type: "warning", duration: 4000 });
  }
  if (generation === _wfLikeGeneration) btn.disabled = false;
}

function _wfUpdateLikeBtn(btn, liked, count) {
  const countEl = document.getElementById("pbWfLikeCount");
  if (countEl) countEl.textContent = count || 0;
  btn.setAttribute("aria-pressed", liked ? "true" : "false");
  btn.classList.toggle("pb-wf-like-btn--liked", !!liked);
  btn.title = liked ? "Unlike this play" : "Like this play";
  btn.setAttribute("aria-label", (liked ? "Unlike" : "Like") + " this play");
}

async function togglePlayLike() {
  if (!_wfCurrentLikePlayId) return;
  const btn = document.getElementById("pbWfLikeBtn");
  if (!btn || btn.disabled) return;
  if (_pbPlaybookWriteSession() !== _wfLikeSession) {
    btn.hidden = true;
    _wfCurrentLikePlayId = null;
    showToast("Your session changed. Reopen this play before updating its like.", { type: "warning", duration: 5000 });
    return;
  }
  const playId = _wfCurrentLikePlayId;
  const generation = _wfLikeGeneration;
  const session = _wfLikeSession;
  const pendingKey = JSON.stringify([session, playId]);
  if (_wfLikePending.has(pendingKey)) return;
  let finishPending;
  _wfLikePending.set(pendingKey, new Promise((resolve) => { finishPending = resolve; }));

  btn.disabled = true;
  // Optimistic toggle
  const wasLiked = btn.getAttribute("aria-pressed") === "true";
  const countEl = document.getElementById("pbWfLikeCount");
  const prevCount = parseInt(countEl?.textContent || "0", 10);
  _wfUpdateLikeBtn(btn, !wasLiked, wasLiked ? Math.max(0, prevCount - 1) : prevCount + 1);

  try {
    const res = await fetch(`/api/plays/${encodeURIComponent(playId)}/like`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const data = await res.json();
    if (generation !== _wfLikeGeneration || _pbPlaybookWriteSession() !== session) {
      if (generation === _wfLikeGeneration) {
        btn.hidden = true;
        _wfCurrentLikePlayId = null;
      }
      if (!res.ok || !data.ok) {
        showToast("A previous play's like could not be updated.", { duration: 4000, type: "error" });
      }
      return;
    }
    if (res.ok && data.ok) {
      _wfUpdateLikeBtn(btn, data.liked, data.count);
    } else {
      // Revert on error
      _wfUpdateLikeBtn(btn, wasLiked, prevCount);
      showToast(data.error || "Failed to update like.", { duration: 3000, type: "error" });
    }
  } catch (error) {
    console.warn("Could not update play like:", error);
    if (generation !== _wfLikeGeneration || _pbPlaybookWriteSession() !== session) {
      if (generation === _wfLikeGeneration) {
        btn.hidden = true;
        _wfCurrentLikePlayId = null;
      }
      showToast("A previous play's like could not be updated. Check your connection and try again.", { duration: 4000, type: "error" });
      return;
    }
    _wfUpdateLikeBtn(btn, wasLiked, prevCount);
    showToast("The like update could not be confirmed. Reopen the play to check its status.", { duration: 5000, type: "error" });
  } finally {
    _wfLikePending.delete(pendingKey);
    finishPending();
  }

  btn.disabled = false;
}

function closePlayWorkflowPanel(options = {}) {
  _wfLikeGeneration++;
  _wfCurrentLikePlayId = null;
  _wfLikeSession = null;
  const panel = document.getElementById("pbWorkflowPanel");
  if (!panel) return;
  if (typeof closeLayer === "function") {
    closeLayer(panel, options.returnFocus === false ? { returnFocus: false } : {});
  }
  panel.classList.remove("visible");
  panel.setAttribute("aria-hidden", "true");
  panel.setAttribute("inert", "");
}

function _wfSection(iconName, title, active, content) {
  return `<div class="pb-wf-section${active ? " pb-wf-section--on" : ""}">
    <div class="pb-wf-sh"><span class="pb-wf-dot${active ? " pb-wf-dot--on" : ""}"></span><strong>${communicationIcon(iconName)} ${escapeHtml(title)}</strong></div>
    <div class="pb-wf-sb">${content}</div>
  </div>`;
}

function _wfScriptPeriods(indices) {
  if (!Array.isArray(script) || !indices.length) return "";
  const periods = new Set();
  indices.forEach((i) => {
    for (let j = i - 1; j >= 0; j--) {
      if (script[j]?.isSeparator && script[j].label) { periods.add(script[j].label); break; }
    }
  });
  return [...periods].join(", ");
}

function _wfEditorSummary(source) {
  const labels = { preferredDown: "Down", preferredDistance: "Distance", preferredSituation: "Situation",
    preferredFieldPosition: "Field", preferredHash: "Hash" };
  const values = [canonicalPlayType(source.type), source.basePlay].filter(Boolean);
  for (const [key, label] of Object.entries(labels)) {
    const parts = playPreferenceLabels(key, source[key]);
    if (parts.length) values.push(label + " " + parts.join(" / "));
  }
  return _wfSection("pencil", "Play Editor", values.length > 0,
    `<span>${escapeHtml(values.join(" · ") || "No type, concept or preferences declared")}</span>`);
}

function _wfReadiness(source) {
  try {
    const { records } = storageManager.get(STORAGE_KEYS.PLAY_READINESS, { records: {} }, { throwOnError: true });
    const record = records[getPlayReadinessKey(source)] || records[playSignature(source)];
    const summary = summarizePlayReadinessRecord(source, record || createPlayReadinessRecord(source));
    const logged = summary.repCount;
    const detail = [summary.scoredRepCount && summary.confidenceLabel,
      summary.scoredRepCount && "Average " + summary.avgScore + "/5",
      summary.lastLogDate && "Last logged " + summary.lastLogDate].filter(Boolean);
    return _wfSection("activity", "Practice history", logged > 0,
      `<span>${logged} logged rep${logged === 1 ? "" : "s"} across all personnel versions</span>
       <span class="pb-wf-s-meta">${escapeHtml(detail.join(" · "))}</span>`);
  } catch {
    return _wfSection("activity", "Practice history", false, "Rep history unavailable");
  }
}

function _wfFindOnWristband(play) {
  const record = getOpenWristbandRecord();
  const labels = [];
  record.cards.forEach((card, index) => {
    const numbers = getWristbandRecordCells(record, index)
      .filter((cell) => matchesWorkflowPlay(cell.play, play))
      .map(({ cellIdx }) => "#" + getWristbandRecordCellNumber(record, index, cellIdx));
    if (numbers.length) labels.push((card.name || "Card " + (index + 1)) + " · " + numbers.join(", "));
  });
  return { found: labels.length > 0, label: labels.join(" / ") };
}

function _wfFindInGamePlan(play) {
  if (!canAccessTab("gameplan")) return { found: false };
  try {
    const board = _gpLoadBoards()[_gpActiveOpponentKey()] || _gpCreateEmptyBoard();
    const labels = _gpGetBoardBoxes(board, { includeHidden: true })
      .filter((box) => board.assignments[box.id]?.some((entry) => matchesWorkflowPlay(entry, play)))
      .map((box) => box.label + (board.hiddenBoxes?.includes(box.id) ? " (hidden)" : ""));
    if (!labels.length && isPlayInGamePlan(play)) labels.push("Tagged for this opponent · no board bucket");
    const source = resolveWorkflowPlay(play);
    const route = source && _gpBucketRoute(source, board);
    const reason = !route ? "No unique source" : !route.allowed ? "Type excluded by this plan"
      : route.winner ? route.winner.label + " · " + route.winner.description : "Holding · no matching rule";
    return { found: labels.length > 0, label: labels.join(", "), route: reason };
  } catch (error) {
    console.warn("Game plan lookup failed for play", error);
    return { found: false, label: "Game Plan unavailable" };
  }
}

function _wfGetScoutInfo(play) {
  if (typeof _tdScoutRecs === "undefined" || !Array.isArray(_tdScoutRecs)) return null;
  const rec = _tdPlaybookRecommendations().find((r) => matchesWorkflowPlay(r.play, play));
  if (!rec) return null;
  if (rec.sample) return [rec.sample, ...rec.evidence].join(" · ");
  if (Array.isArray(rec.reasons) && rec.reasons.length > 0) return rec.reasons.slice(0, 2).join(" · ");
  return "Recommended for active opponent";
}
