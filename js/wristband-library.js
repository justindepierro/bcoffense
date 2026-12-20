function initWristband() {
  try {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("init start", { action: "initWristband" });
    }
    if (wristbandCards.length === 0) {
      wristbandCards = [{ name: "Card 1", data: createEmptyWristbandCardData() }];
    }
    currentCardIndex = 0;
    initCellMarkerPalette();
    populateWristbandCheckboxFilters();
    populateWbPersonnelDatalist();
    populateWbPreShiftDatalist();
    refreshWristbandEditorView();
    loadSavedWristbandsList();
    initSortCriteria();
    setWristbandMobileView(wbMobileView);
    initWristbandLibraryRailViewportSync();
    updateWristbandSaveChrome();
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("init complete", { action: "initWristband" });
    }
  } catch (err) {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("init error", {
        action: "initWristband",
        error: err && err.message ? err.message : String(err),
      }, "error");
    }
    console.error("initWristband error:", err);
    showToast("❌ Error initializing wristband.", {
      duration: 3000,
      type: "error",
    });
  }
}

let wristbandPlayFilterTimer = null;

function scheduleWristbandPlayFilter() {
  clearTimeout(wristbandPlayFilterTimer);
  wristbandPlayFilterTimer = setTimeout(() => {
    wristbandPlayFilterTimer = null;
    filterWristbandPlays();
  }, 120);
}

function populateWristbandCheckboxFilters() {
  const tempos = [
    ...new Set(plays.map((p) => p.tempo).filter((t) => t && t.trim())),
  ].sort();
  const personnel = [
    ...new Set((typeof getTeamPersonnelPackages === "function"
      ? getTeamPersonnelPackages().map((pkg) => pkg?.personnel)
      : plays.flatMap((play) => typeof getPlayPersonnelOptions === "function"
        ? getPlayPersonnelOptions(play).map((option) => option.personnel)
        : [play?.personnel]))
      .map((value) => String(value || "").trim())
      .filter(Boolean)),
  ].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));

  buildCheckboxFilterGroup(
    "wbTempoFilters",
    tempos,
    "tempo",
    "toggleWbCheckbox",
    wbSelectedTempos,
  );
  buildCheckboxFilterGroup(
    "wbPersonnelFilters",
    personnel,
    "personnel",
    "toggleWbCheckbox",
    wbSelectedPersonnel,
  );
}

function toggleWbCheckbox(event) {
  const checkbox = event.target;
  const label = checkbox.closest("label[data-filter-type]");
  const filterType = label.dataset.filterType;
  const value = label.dataset.filterValue;
  label.classList.toggle("checked", checkbox.checked);

  const selection = filterType === "tempo" ? wbSelectedTempos : wbSelectedPersonnel;
  const index = selection.indexOf(value);
  if (checkbox.checked && index === -1) selection.push(value);
  else if (!checkbox.checked && index !== -1) selection.splice(index, 1);

  filterWristbandPlays();
  updateWbActiveFilterCount();
}

function getWristbandFilterState(opts = {}) {
  const searchInputId = opts.searchInputId || "wbSearchPlay";
  const type = document.getElementById("wbFilterType")?.value || "";
  const rawSearch = document.getElementById(searchInputId)?.value || "";

  return {
    type,
    search: rawSearch.toLowerCase().trim(),
    selectedTempos: [...new Set(wbSelectedTempos)],
    selectedPersonnel: [...new Set(wbSelectedPersonnel)],
  };
}

function syncWristbandFilterUi(filterState = getWristbandFilterState()) {
  const clearBtn = document.getElementById("clearWbSearch");
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", !filterState.search);
  }

  const activeCount =
    filterState.selectedPersonnel.length +
    filterState.selectedTempos.length +
    (filterState.type ? 1 : 0) +
    (filterState.search ? 1 : 0);

  const badge = document.getElementById("wbActiveFilterCount");
  if (!badge) return;

  if (activeCount > 0) {
    badge.textContent = String(activeCount);
    badge.setAttribute("aria-label", `${activeCount} active filters`);
    badge.classList.remove("hidden");
  } else {
    badge.removeAttribute("aria-label");
    badge.classList.add("hidden");
  }
}

function matchesWristbandPlayFilters(play, filterState, opts = {}) {
  return !!findWristbandPlayFilterMatch(play, filterState, opts);
}

function findWristbandPlayFilterMatch(play, filterState, opts = {}) {
  if (!play) return undefined;
  const candidates = typeof getPlayFilterVariants === "function" ? getPlayFilterVariants(play) : [play];
  const type = String(filterState.type || "").toLowerCase();
  return candidates.find((candidate) => {
    if (type && !matchesPlayType(candidate.type, [type])) return false;
    if (filterState.selectedTempos.length > 0 && !filterState.selectedTempos.includes(candidate.tempo)) return false;
    if (filterState.selectedPersonnel.length > 0 && !filterState.selectedPersonnel.includes(candidate.personnel)) return false;
    if (!filterState.search) return true;
    if (opts.searchMode === "fullCall") return getFullCall(candidate).toLowerCase().includes(filterState.search);
    if (opts.searchMode === "quickCall" &&
      [candidate.formation, candidate.protection, candidate.play, candidate.type, candidate.personnel]
        .filter(Boolean).join(" ").toLowerCase().includes(filterState.search)) return true;
    return [candidate.play, candidate.formation, candidate.protection, candidate.personnel, candidate.type,
      candidate.oneWord, candidate.basePlay, candidate.lineCall, candidate.playTag1, candidate.playTag2]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(filterState.search));
  });
}

function filterWristbandPlays() {
  resetWristbandLibraryLimit();
  renderWristbandPlays();
  const results = document.getElementById("wbAvailablePlays");
  if (results) results.scrollTop = 0;
}

function clearWbSearch() {
  const input = document.getElementById("wbSearchPlay");
  if (input) input.value = "";
  filterWristbandPlays();
}

// Selection can outlive a Playbook reorder. Never retain a legacy row index.
function getWristbandUsageKey(play) {
  const linked = getStablePlaySourceId(play) ? play : resolveWorkflowPlay(play);
  if (!linked) return "";
  return getStablePlaySourceId(linked) ? workflowLocationKey(linked) : playRefKey(linked);
}

function getWristbandPlayUsageMap() {
  const usage = new Map();
  const cellsPerCard = getActiveWristbandCellCount();
  wristbandCards.forEach((card, cardIdx) => {
    const absorbed = getWristbandCardAbsorbedSet(cardIdx);
    (card?.data || card || []).slice(0, cellsPerCard).forEach((play, index) => {
      if (!play || absorbed.has(index)) return;
      const signature = getWristbandUsageKey(play);
      if (!signature) return;
      usage.set(signature, (usage.get(signature) || 0) + 1);
    });
  });
  return usage;
}

// Capture the proposed calls by value. A coach can change a slot, a filter
// or an editor field without replacing the active card object.
function reviewWristbandFill(readCandidates) {
  const candidates = readCandidates();
  const card = wristbandCards[currentCardIndex];
  const fingerprint = (rows) => JSON.stringify([
    _pbPlaybookWriteSession(), blockedArtifactReviewAuthGeneration,
    _gpWristbandTransferFingerprint(), wbPreventDuplicates, rows,
  ]);
  const before = fingerprint(candidates);
  return {
    candidates,
    isCurrent() {
      if (card === wristbandCards[currentCardIndex] && before === fingerprint(readCandidates())) return true;
      showToast("Wristband or Playbook changed. Review the fill again.", { type: "warning" });
      return false;
    },
  };
}

function getWristbandFillCandidates(candidates) {
  if (!wbPreventDuplicates) return candidates;
  const used = new Set(getWristbandPlayUsageMap().keys());
  return candidates.filter((play) => {
    const key = getWristbandUsageKey(play);
    if (used.has(key)) return false;
    used.add(key);
    return true;
  });
}

function setWbLibraryQuickFilter(filterName) {
  const allowed = new Set(["all", "pinned", "recent", "not-on-card"]);
  wbLibraryQuickFilter = allowed.has(filterName) ? filterName : "all";
  document.querySelectorAll("[data-wb-library-filter]").forEach((button) => {
    const active = button.dataset.wbLibraryFilter === wbLibraryQuickFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  filterWristbandPlays();
}

function loadMoreWristbandPlays() {
  const firstNewIndex = wbLibraryLimit;
  wbLibraryLimit += WB_LIBRARY_PAGE_SIZE;
  renderWristbandPlays();
  if (!document.getElementById("wbLoadMore")?.classList.contains("hidden")) return;

  const firstNewRow = document.getElementById("wbAvailablePlays")?.children[firstNewIndex];
  const addButton = firstNewRow?.querySelector(".wb-add-play-btn");
  if (focusLayerElement(addButton)) scrollElementWithinPanel(addButton, { behavior: "auto" });
}

function handleWbPreventDuplicatesChange() {
  const control = document.getElementById("wbPreventDuplicates");
  wbPreventDuplicates = control ? control.checked : true;
  renderWristbandPlays();
}

let wristbandLibraryRailViewportBound = false;

function isWristbandLandscapeLibraryRail() {
  const body = document.body;
  return Boolean(
    body &&
      body.classList.contains("shell-tablet") &&
      body.classList.contains("is-mobile-screen") &&
      body.classList.contains("is-staff-mobile-shell") &&
      body.classList.contains("is-landscape-screen") &&
      body.dataset.authRole !== "player",
  );
}

function syncWristbandLibraryRailChrome() {
  const panel = document.getElementById("wristband");
  const pane = document.getElementById("wbLibraryPane");
  const toggle = document.getElementById("wbLibraryRailToggle");
  if (!panel || !pane) return;

  const isTabletRail = isWristbandLandscapeLibraryRail();
  // A desktop collapse should not carry into the tablet rail: the landscape
  // workspace deliberately starts with source context beside the builder.
  if (isTabletRail) panel.classList.remove("wb-library-collapsed");

  const collapsedClass = isTabletRail
    ? "wb-tablet-library-collapsed"
    : "wb-library-collapsed";
  const isOpen = window.matchMedia("(max-width: 640px)").matches
    ? wbMobileView === "library"
    : !panel.classList.contains(collapsedClass);

  pane.setAttribute("aria-hidden", isOpen ? "false" : "true");
  if (toggle) {
    toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      isOpen ? "Collapse play library" : "Open play library",
    );
    toggle.title = isOpen ? "Collapse play library" : "Open play library";
  }
}

function initWristbandLibraryRailViewportSync() {
  if (!wristbandLibraryRailViewportBound && typeof window !== "undefined") {
    wristbandLibraryRailViewportBound = true;
    window.addEventListener("resize", syncWristbandLibraryRailChrome, { passive: true });
    window.addEventListener("orientationchange", syncWristbandLibraryRailChrome, { passive: true });
  }
  syncWristbandLibraryRailChrome();
}

function toggleWristbandLibraryRail(requestedState) {
  const panel = document.getElementById("wristband");
  if (!panel) return;

  const isTabletRail = isWristbandLandscapeLibraryRail();
  const collapsedClass = isTabletRail
    ? "wb-tablet-library-collapsed"
    : "wb-library-collapsed";
  const request = String(requestedState || "").toLowerCase();
  const isCurrentlyOpen = !panel.classList.contains(collapsedClass);
  const shouldOpen = request === "open" || request === "true"
    ? true
    : request === "closed" || request === "false"
      ? false
      : !isCurrentlyOpen;

  panel.classList.toggle(collapsedClass, !shouldOpen);
  if (isTabletRail) panel.classList.remove("wb-library-collapsed");
  syncWristbandLibraryRailChrome();

  // Closing the rail removes the focused close control from the layout. Move
  // focus to the persistent builder toggle instead of leaving it on hidden UI.
  if (!shouldOpen) {
    const toggle = document.getElementById("wbLibraryRailToggle");
    if (toggle) {
      try {
        toggle.focus({ preventScroll: true });
      } catch (_err) {
        toggle.focus();
      }
    }
  }
}

function setWristbandMobileView(viewName) {
  const previousView = wbMobileView;
  wbMobileView = viewName === "library" ? "library" : "builder";
  const panel = document.getElementById("wristband");
  if (panel) {
    panel.classList.toggle("wb-mobile-view-library", wbMobileView === "library");
    panel.classList.toggle("wb-mobile-view-builder", wbMobileView === "builder");
  }
  document.querySelectorAll("[data-wb-mobile-view]").forEach((button) => {
    const active = button.dataset.wbMobileView === wbMobileView;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  syncWristbandLibraryRailChrome();
  // Switching from a deep card row must reveal the new pane's controls.
  if (previousView !== wbMobileView && panel?.classList.contains("active") &&
      window.matchMedia("(max-width: 640px)").matches) {
    const tabs = panel.querySelector(".wb-mobile-view-toggle");
    if (tabs && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start" });
  }
}

// Library plays that match the current search, filters and quick filter, in
// the order the library shows them (pinned first). Select-all uses the full
// list, not just the rows currently loaded on screen.
function getWristbandLibraryMatches(filterState = getWristbandFilterState()) {
  migrateWbLibraryReferences();
  const favoriteSet = new Set(wbFavorites);
  const recentOrder = new Map(
    wbRecentPlayKeys.map((key, order) => [key, order]),
  );
  const usageMap = getWristbandPlayUsageMap();

  const filtered = plays
    .map((play, index) => ({ play, index, key: getWbLibraryPlayKey(play) }))
    .filter(({ play, key }) => {
      if (!matchesWristbandPlayFilters(play, filterState)) return false;
      if (wbLibraryQuickFilter === "pinned") return favoriteSet.has(key);
      if (wbLibraryQuickFilter === "recent") return recentOrder.has(key);
      if (wbLibraryQuickFilter === "not-on-card") {
        return !usageMap.has(getWristbandUsageKey(play));
      }
      return true;
    });

  filtered.sort((left, right) => {
    if (wbLibraryQuickFilter === "recent") {
      return (
        recentOrder.get(left.key) - recentOrder.get(right.key)
      );
    }
    const leftFav = favoriteSet.has(left.key);
    const rightFav = favoriteSet.has(right.key);
    if (leftFav && !rightFav) return -1;
    if (!leftFav && rightFav) return 1;
    return left.index - right.index;
  });
  return filtered;
}

function renderWristbandPlays() {
  const filterState = getWristbandFilterState();
  syncWristbandFilterUi(filterState);
  const filtered = getWristbandLibraryMatches(filterState);
  const favoriteSet = new Set(wbFavorites);
  const usageMap = getWristbandPlayUsageMap();
  const displayOptions = getWristbandDisplayOptions();

  const container = document.getElementById("wbAvailablePlays");
  if (!container) return;
  const visible = filtered.slice(0, wbLibraryLimit);
  container.innerHTML = visible
    .map(({ play, index, key }) => {
      const isFav = favoriteSet.has(key);
      const onCardCount = usageMap.get(getWristbandUsageKey(play)) || 0;
      const duplicateBlocked = wbPreventDuplicates && onCardCount > 0;
      const emoji =
        displayOptions.showEmoji && play.personnel
          ? `${getPersonnelEmoji(play.personnel, displayOptions.useSquares)} `
          : "";
      const lineCallDisplay = play.lineCall
        ? ` [${escapeHtml(play.lineCall)}]`
        : "";
      const typeKey = play.type
        ? String(play.type).trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z-]/g, "")
        : "untyped";
      const selected = wbLibrarySelectMode && wbLibrarySelected.has(getWristbandUsageKey(play));
      const selectBox = wbLibrarySelectMode
        ? `<input type="checkbox" class="wb-select-check" data-onchange="toggleWbLibraryPlaySelected" data-arg="${index}" data-pass="event" ${selected ? "checked" : ""} aria-label="Select ${escapeAttr(play.play || "play")}" />`
        : "";
      return `
        <div class="play-item wb-play-item wb-library-row app-library-row${selected ? " is-selected" : ""}" data-play-idx="${index}" data-wb-type="${escapeAttr(typeKey)}" title="${wbLibrarySelectMode ? "Click to select" : "Double-click to add to the next empty cell"}">
          ${selectBox}<button class="wb-pin-btn${isFav ? " pinned" : ""}" data-action="toggleWbFavorite" data-idx="${index}" title="${isFav ? "Unpin" : "Pin"} play" aria-label="${isFav ? "Unpin" : "Pin"} play" aria-pressed="${isFav}">★</button>
          <div class="play-info">
            <div class="play-name">${emoji}${escapeHtml(play.formation)} ${escapeHtml(play.protection)} ${escapeHtml(play.play)}</div>
            <div class="play-details">${play.type ? `<span class="wb-type-chip" data-type="${escapeAttr(typeKey)}">${escapeHtml(play.type)}</span> ` : ""}${escapeHtml([play.personnel].filter(Boolean).join(" · "))}${lineCallDisplay}
              ${onCardCount > 0 ? `<span class="wb-on-card-badge">On card${onCardCount > 1 ? ` ×${onCardCount}` : ""}</span>` : ""}
            </div>
          </div>
          <button class="wb-add-play-btn${duplicateBlocked ? " duplicate-blocked" : ""}" data-action="addPlayToNextEmpty" data-arg="${index}"
            title="${duplicateBlocked ? "Already on a card. Select to add another copy." : "Add to next empty cell"}"
            aria-label="Add ${escapeHtml(play.play || "play")} to next empty cell">${duplicateBlocked ? "Added" : "Add"}</button>
        </div>
      `;
    })
    .join("");
  if (visible.length === 0) {
    container.innerHTML =
      '<div class="wb-avail-empty">No plays match the current search and filters.</div>';
  }

  updateWristbandLibraryBulkBar(filtered.length);
  const playCount = document.getElementById("wbPlayCount");
  if (playCount) playCount.textContent = filtered.length;
  const status = document.getElementById("wbLibraryStatus");
  if (status) {
    status.textContent =
      filtered.length > visible.length
        ? `Showing ${visible.length} of ${filtered.length} plays`
        : `${filtered.length} play${filtered.length === 1 ? "" : "s"} available`;
  }
  const loadMoreButton = document.getElementById("wbLoadMore");
  if (loadMoreButton) {
    const remaining = Math.max(0, filtered.length - visible.length);
    loadMoreButton.classList.toggle("hidden", remaining === 0);
    loadMoreButton.textContent =
      remaining > 0
        ? `Load ${Math.min(WB_LIBRARY_PAGE_SIZE, remaining)} more`
        : "All plays loaded";
  }
}

function _addPlayToNextEmpty(playIndex) {
  const play = plays[playIndex];
  if (!play) return;

  const [emptyIdx] = getWristbandEmptyCellIndexes(currentCardIndex);
  if (emptyIdx === undefined) {
    showToast("⚠️ No empty cells! Clear some or switch to another card", {
      type: "warning",
    });
    return;
  }

  const library = document.getElementById("wbLibraryPane");
  const hadLibraryFocus = library?.contains(document.activeElement);
  saveWristbandState();
  setCurrentCardData(emptyIdx, play);
  recordRecentWristbandPlays([play]);
  // Adding before choosing a format uses the existing populated-card default.
  if (!wristbandType) checkShowWbLanding();
  renderCardTabs();
  renderWristbandGrid();
  setWristbandMobileView("builder");

  // WebKit touch activation can leave focus on the document.
  if ((hadLibraryFocus || document.body.classList.contains("shell-phone")) &&
      library && !library.getClientRects().length) {
    const cell = document.querySelector(`#wristbandGrid [data-cell-idx="${emptyIdx}"]`);
    if (focusLayerElement(cell)) scrollElementWithinPanel(cell, { behavior: "auto", block: "center" });
  }
}

function addPlayToNextEmpty(playIndex, opts = {}) {
  const play = plays[playIndex];
  if (!play) return;
  const key = getWristbandUsageKey(play);
  const isDuplicate = getWristbandPlayUsageMap().has(key);
  if (wbPreventDuplicates && isDuplicate && !opts.forceDuplicate) {
    showToast("This play is already on a wristband card.", {
      type: "warning",
      duration: 5000,
      actionLabel: "Add anyway",
      action: () => _addPlayToNextEmpty(plays.findIndex((candidate) => getWristbandUsageKey(candidate) === key)),
    });
    return;
  }
  _addPlayToNextEmpty(playIndex);
}

function toggleWbFiltersCollapse() {
  const container = document.getElementById("wbFiltersContainer");
  const btn = document.getElementById("toggleWbFiltersBtn");
  const label = document.getElementById("toggleWbFiltersLabel");
  if (!container || !btn || !label) return;
  wbFiltersCollapsed = !wbFiltersCollapsed;

  if (wbFiltersCollapsed) {
    container.classList.add("collapsed");
    label.textContent = "Filters";
    btn.setAttribute("aria-expanded", "false");
    btn.title = "Show play filters";
  } else {
    container.classList.remove("collapsed");
    label.textContent = "Hide Filters";
    btn.setAttribute("aria-expanded", "true");
    btn.title = "Hide play filters";
    revealFilterControls(btn, container);
  }
}

function clearAllWbFilters() {
  wbSelectedPersonnel = [];
  wbSelectedTempos = [];
  document
    .querySelectorAll("#wbPersonnelFilters label, #wbTempoFilters label")
    .forEach((label) => {
      label.classList.remove("checked");
      const checkbox = label.querySelector('input[type="checkbox"]');
      if (checkbox) checkbox.checked = false;
    });
  const typeFilter = document.getElementById("wbFilterType");
  if (typeFilter) typeFilter.value = "";
  const searchBox = document.getElementById("wbSearchPlay");
  if (searchBox) searchBox.value = "";
  setWbLibraryQuickFilter("all");
  updateWbActiveFilterCount();
}

function updateWbActiveFilterCount() {
  syncWristbandFilterUi();
}

function updateWbStats() {
  const cardsEl = document.getElementById("wbStatCards");
  const playsEl = document.getElementById("wbStatPlays");
  const emptyEl = document.getElementById("wbStatEmpty");
  const runEl = document.getElementById("wbStatRun");
  const passEl = document.getElementById("wbStatPass");
  const formatEl = document.getElementById("wbStatFormat");

  if (!cardsEl) return;

  let totalPlays = 0;
  let totalEmpty = 0;
  let runCount = 0;
  let passCount = 0;
  const activeCellCount = getActiveWristbandCellCount();

  wristbandCards.forEach((card, cardIdx) => {
    const absorbed = getWristbandCardAbsorbedSet(cardIdx);
    const cells = (card.data || card || []).slice(0, activeCellCount);
    cells.forEach((cell, index) => {
      if (absorbed.has(index)) return;
      if (cell) {
        totalPlays += 1;
        const custom = cellCustomizations[getWristbandCellCustomizationKey(cardIdx, index)];
        const balance = classifyRunPass(getWristbandOutputPlay(cell, custom).type);
        if (balance === "run") runCount += 1;
        else if (balance === "pass") passCount += 1;
      } else {
        totalEmpty += 1;
      }
    });
  });

  cardsEl.textContent = wristbandCards.length;
  playsEl.textContent = totalPlays;
  emptyEl.textContent = totalEmpty;
  runEl.textContent = runCount;
  passEl.textContent = passCount;
  const formatLabel = !wbPlayerCardMode && getWristbandColumnCount() === 3
    ? WRISTBAND_PRINT_PROFILES.wide.sizeLabel
    : WRISTBAND_PRINT_SIZE_LABEL;
  if (formatEl) formatEl.textContent = formatLabel;
  const sizeBadge = document.querySelector(".wb-size-badge");
  if (sizeBadge) sizeBadge.textContent = formatLabel.replace(" x ", " × ");
}

// ---- Bulk selection: select plays in the library and add them together ----
// Selection is keyed by the play's identity, never its position, so a playbook
// edit (delete, reorder, import) cannot silently retarget it.
let wbLibrarySelectMode = false;
const wbLibrarySelected = new Set();

function updateWristbandLibraryBulkBar(matchCount) {
  // Drop selected plays that no longer exist in the playbook.
  if (wbLibrarySelected.size) {
    const live = new Set(plays.map((play) => getWristbandUsageKey(play)));
    [...wbLibrarySelected].forEach((key) => {
      if (!live.has(key)) wbLibrarySelected.delete(key);
    });
  }
  const toggle = document.getElementById("wbLibrarySelectToggle");
  const controls = document.getElementById("wbLibraryBulkControls");
  if (toggle) {
    toggle.setAttribute("aria-pressed", wbLibrarySelectMode ? "true" : "false");
    toggle.classList.toggle("active", wbLibrarySelectMode);
  }
  controls?.classList.toggle("hidden", !wbLibrarySelectMode);
  if (!wbLibrarySelectMode) return;
  const matches = Number.isInteger(matchCount) ? matchCount : getWristbandLibraryMatches().length;
  const allSelected = matches > 0 && getWristbandLibraryMatches().every(({ play }) => wbLibrarySelected.has(getWristbandUsageKey(play)));
  const selectAll = document.getElementById("wbSelectAllBtn");
  if (selectAll) {
    selectAll.textContent = allSelected ? "Deselect all" : `Select all ${matches}`;
    selectAll.disabled = matches === 0;
  }
  const add = document.getElementById("wbAddSelectedBtn");
  if (add) {
    add.textContent = `Add selected (${wbLibrarySelected.size})`;
    add.disabled = wbLibrarySelected.size === 0;
  }
  const clear = document.getElementById("wbClearSelectionBtn");
  if (clear) clear.disabled = wbLibrarySelected.size === 0;
}

function toggleWbLibrarySelectMode() {
  wbLibrarySelectMode = !wbLibrarySelectMode;
  if (!wbLibrarySelectMode) wbLibrarySelected.clear();
  renderWristbandPlays();
}

function toggleWbLibraryPlaySelected(arg, event) {
  const index = parseInt(arg, 10);
  if (!Number.isInteger(index) || !plays[index]) return;
  const key = getWristbandUsageKey(plays[index]);
  const shouldSelect = event?.target && "checked" in event.target
    ? event.target.checked
    : !wbLibrarySelected.has(key);
  if (shouldSelect) wbLibrarySelected.add(key);
  else wbLibrarySelected.delete(key);
  renderWristbandPlays();
  // The list re-renders; keep keyboard focus on the box that was just used.
  document.querySelector(`.wb-select-check[data-arg="${index}"]`)?.focus({ preventScroll: true });
}

function selectAllWbLibraryPlays() {
  const matches = getWristbandLibraryMatches();
  const everySelected = matches.length > 0 && matches.every(({ play }) => wbLibrarySelected.has(getWristbandUsageKey(play)));
  matches.forEach(({ play }) => {
    if (everySelected) wbLibrarySelected.delete(getWristbandUsageKey(play));
    else wbLibrarySelected.add(getWristbandUsageKey(play));
  });
  renderWristbandPlays();
  const status = document.getElementById("wbLibraryStatus");
  if (status && !everySelected) status.textContent = `Selected all ${matches.length} matching plays`;
}

function clearWbLibrarySelection() {
  const hadClearFocus = document.activeElement?.id === "wbClearSelectionBtn";
  wbLibrarySelected.clear();
  renderWristbandPlays();
  if (hadClearFocus) {
    const nextAction = document.querySelector("#wbSelectAllBtn:enabled") || document.getElementById("wbLibrarySelectToggle");
    focusLayerElement(nextAction);
  }
}

function getSelectedWristbandFill() {
  const onScreen = getWristbandLibraryMatches().filter(({ play }) => wbLibrarySelected.has(getWristbandUsageKey(play)));
  const onScreenKeys = new Set(onScreen.map(({ play }) => getWristbandUsageKey(play)));
  // Selected plays hidden by a later search or filter follow, in playbook order.
  const hidden = plays
    .map((play, index) => ({ play, index }))
    .filter(({ play }) => wbLibrarySelected.has(getWristbandUsageKey(play)) && !onScreenKeys.has(getWristbandUsageKey(play)));
  const usage = getWristbandPlayUsageMap();
  const seen = new Set();
  const chosen = [];
  let skipped = 0;
  [...onScreen, ...hidden].forEach((entry) => {
    const key = getWristbandUsageKey(entry.play);
    if ((wbPreventDuplicates && usage.has(key)) || seen.has(key)) {
      skipped += 1;
      return;
    }
    seen.add(key);
    chosen.push(entry);
  });
  return { chosen, skipped };
}

async function addSelectedWbLibraryPlays() {
  if (!wbLibrarySelected.size) return;
  const review = reviewWristbandFill(getSelectedWristbandFill);
  const { chosen, skipped } = review.candidates;
  if (!chosen.length) {
    showToast("Those plays are already on a wristband card. Turn off Prevent duplicates to add copies.", { type: "warning", duration: 5000 });
    return;
  }

  const card = wristbandCards[currentCardIndex];
  if (!card) return;
  const emptySlots = getWristbandEmptyCellIndexes(currentCardIndex);
  const slotOrder = getWristbandCellIndexesInNumberOrder();
  let continueOnNewCards = false;
  if (chosen.length > emptySlots.length) {
    const spare = MAX_CARDS - wristbandCards.length;
    const choice = await showChoice(
      `You selected ${chosen.length} plays, but ${escapeHtml(card.name || "this card")} has ${emptySlots.length} empty cell${emptySlots.length === 1 ? "" : "s"}.`,
      {
        title: "Not enough room",
        icon: "🃏",
        option1: spare > 0 ? "Fill this card, continue on new cards" : "Fill this card only",
        option2: spare > 0 ? "Fill this card only" : "Cancel",
      },
    );
    if (!choice || !review.isCurrent()) return;
    if (spare > 0) continueOnNewCards = choice === "option1";
    else if (choice === "option2") return;
  }

  let placed = 0;
  let overflow = 0;
  const cardsTouched = [];
  mutateWristbandState(() => {
    let cursor = 0;
    emptySlots.forEach((slot) => {
      if (cursor >= chosen.length) return;
      placeWristbandCall(card.data, currentCardIndex, slot, chosen[cursor].play);
      cursor += 1;
      placed += 1;
    });
    cardsTouched.push(card.name || `Card ${currentCardIndex + 1}`);
    while (continueOnNewCards && cursor < chosen.length && wristbandCards.length < MAX_CARDS) {
      const next = { name: `Card ${wristbandCards.length + 1}`, data: createEmptyWristbandCardData() };
      for (const slot of slotOrder) {
        if (cursor >= chosen.length) break;
        placeWristbandCall(next.data, wristbandCards.length, slot, chosen[cursor].play);
        cursor += 1;
        placed += 1;
      }
      wristbandCards.push(next);
      cardsTouched.push(next.name);
    }
    overflow = chosen.length - cursor;
    recordRecentWristbandPlays(chosen.slice(0, cursor).map(({ play }) => play));
    wbLibrarySelected.clear();
    if (placed && !wristbandType) checkShowWbLanding();
  });

  const parts = [`Added ${placed} play${placed === 1 ? "" : "s"}${cardsTouched.length > 1 ? ` across ${cardsTouched.length} cards` : ""}`];
  if (skipped) parts.push(`${skipped} already on a card or repeated, skipped`);
  if (overflow) parts.push(`${overflow} didn't fit`);
  showToast(`${parts.join(" · ")}.`, { type: overflow ? "warning" : "success", duration: 5000 });
}
