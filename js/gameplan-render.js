/* =========================================================================
   Game Plan — rendering (header, library, boxes, chips, scoreboard, scenarios)
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

// The Game Plan board renders densely, so it must never probe Cloudflare once
// per row.  Warm every unknown diagram identity in one batch after the board
// has rendered, then let the normal render path read the short-lived manifest
// cache synchronously. This keeps the completion score accurate on a new
// coach device without downloading every diagram blob into IndexedDB.
let _gpMediaManifestWarmScope = "";
let _gpMediaManifestWarmAt = 0;
let _gpMediaManifestWarmPending = false;
const GP_MEDIA_MANIFEST_RETRY_MS = 30000;

function _gpUniqueFilterValues(fields) {
  const sourceFields = Array.isArray(fields) ? fields : [fields];
  const values = new Map();
  if (typeof plays === "undefined" || !Array.isArray(plays)) return [];
  plays.flatMap(playLibraryVariants).forEach((play) => {
    sourceFields.forEach((field) => {
      const options = /^constraint[123]$/.test(field)
        ? [playConceptLabel(play?.[field])]
        : field === "basePlay" || PLAY_GROUP_FIELDS.some(({ key }) => key === field)
        ? playClassificationValues(play, field)
        : Object.hasOwn(PLAY_PREFERENCES, field)
        ? playPreferenceLabels(field, play?.[field])
        : [String(play?.[field] ?? "").trim()];
      for (const value of options) {
        const key = _gpFilterNorm(value);
        if (key && !values.has(key)) values.set(key, value);
      }
    });
  });
  return [...values.values()].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true }),
  );
}

function _gpRenderAdvancedSelect(field, label, opts = {}) {
  const values = Array.isArray(opts.values)
    ? opts.values
    : _gpUniqueFilterValues(opts.sourceFields || field);
  const current = String(_gpFilters[field] || "");
  const title = opts.title || label;
  return `
    <select id="gpFilter-${escapeAttr(field)}" aria-label="${escapeAttr(title)}"
      data-onchange="updateGamePlanFilter" data-arg="${escapeHtml(field)}" data-pass="value" title="${escapeHtml(title)}">
      <option value="">Any ${escapeHtml(label)}</option>
      ${values.map((value) => `<option value="${escapeHtml(value)}" ${current && _gpFilterValueMatches(value, current) ? "selected" : ""}>${escapeHtml(value)}</option>`).join("")}
    </select>`;
}

function _gpRenderAdvancedText(field, label, title) {
  return `
    <input id="gpFilter-${escapeAttr(field)}" type="search" class="gp-filter-input" aria-label="${escapeAttr(label)}" placeholder="${escapeHtml(label)}"
      value="${escapeHtml(_gpFilters[field] || "")}"
      data-oninput="updateGamePlanFilter" data-arg="${escapeHtml(field)}" data-pass="value"
      title="${escapeHtml(title || label)}" />`;
}

function _gpRenderAdvancedToggle(field, label, title) {
  return `
    <label class="gp-filter-toggle" title="${escapeHtml(title || label)}">
      <input id="gpFilter-${escapeAttr(field)}" type="checkbox" ${_gpFilters[field] ? "checked" : ""}
        data-onchange="updateGamePlanFilter" data-arg="${escapeHtml(field)}" data-pass="event" />
      ${label}
    </label>`;
}

function _gpRenderAdvancedGroup(title, controls) {
  return `
    <section class="gp-filter-group">
      <div class="gp-filter-group-title">${escapeHtml(title)}</div>
      <div class="gp-filter-grid">${controls.join("")}</div>
    </section>`;
}

function _gpMultiFilterValues(field) {
  return typeof _gpFilterValueList === "function"
    ? _gpFilterValueList(_gpFilters[field])
    : [];
}

function _gpFormatMultiFilterLabel(label, selected) {
  if (!selected || selected.length === 0) return `Any ${label}`;
  if (selected.length === 1) return selected[0];
  return `${selected.length} ${label} selected`;
}

function _gpFormatChipMultiLabel(field) {
  const selected = _gpMultiFilterValues(field);
  if (selected.length <= 2) return selected.join(", ");
  return `${selected.slice(0, 2).join(", ")} +${selected.length - 2}`;
}

function _gpRenderMultiFilterDropdown(field, label, values) {
  const selected = _gpMultiFilterValues(field);
  const selectedSet = new Set(selected);
  const isOpen = _gpOpenMultiFilter === field;
  const countText = selected.length ? `${selected.length}` : "multi";
  const triggerId = `gpMultiFilter-${escapeHtml(field)}`;
  return `
    <div class="gp-multi-filter ${isOpen ? "is-open" : ""}">
      <button id="${triggerId}" class="gp-multi-filter-btn app-control-trigger" type="button"
        data-action="toggleGamePlanMultiFilterMenu" data-arg="${escapeHtml(field)}"
        title="Choose one or more ${escapeHtml(label.toLowerCase())}"
        aria-expanded="${isOpen ? "true" : "false"}">
        <span>${escapeHtml(_gpFormatMultiFilterLabel(label, selected))}</span>
        <span class="gp-multi-filter-count">${escapeHtml(countText)}</span>
      </button>
      ${isOpen ? `
        <div class="gp-multi-filter-menu app-control-menu">
          <div class="gp-multi-filter-menu-head">
            <span>${escapeHtml(label)}</span>
            <button class="gp-multi-filter-clear" type="button"
              data-action="clearGamePlanMultiFilter" data-arg="${escapeHtml(field)}"
              ${selected.length === 0 ? "disabled" : ""}>Clear</button>
          </div>
          <div class="gp-multi-filter-options">
            ${values.map((value, index) => `
              <label class="gp-multi-filter-option">
                <input id="${triggerId}-${index}" type="checkbox"
                  data-onchange="updateGamePlanMultiFilter" data-arg="${escapeHtml(field)}" data-pass="event"
                  data-value="${escapeHtml(value)}"
                  ${selectedSet.has(value) ? "checked" : ""} />
                <span>${escapeHtml(value)}</span>
              </label>`).join("")}
          </div>
        </div>` : ""}
    </div>`;
}


function _gpCaptureLibraryFocus(active) {
  if (!active?.closest("#gpLibraryPane")) return null;
  const selector = active.matches(".gp-play-row-checkbox")
    ? `.gp-play-row-checkbox[data-arg="${CSS.escape(active.dataset.arg)}"]`
    : active.id && `#${CSS.escape(active.id)}`;
  if (!selector) return null;
  return {
    selector,
    value: active.value,
    start: active.selectionStart,
    end: active.selectionEnd,
    direction: active.selectionDirection,
  };
}

function _gpRestoreLibraryFocus(root, focus) {
  if (!focus) return;
  const target = root.querySelector(focus.selector);
  if (!target || target.disabled || target.hidden) {
    if (focus.selector === "#gpPhoneAssign" && focusLayerElement(root.querySelector("#gpBulkSheetTrigger"))) return;
    root.querySelector("#gpLibrarySearch")?.focus({ preventScroll: true });
    return;
  }
  target.focus({ preventScroll: true });
  if (target.value === focus.value && Number.isInteger(focus.start)) {
    target.setSelectionRange(focus.start, focus.end, focus.direction);
  }
}

let _gpRenderedLibraryCriteria = "";
const GP_PHONE_LIBRARY_BATCH = 48;

// The full filtered array drives search, counts and bulk actions. Only the
// row markup is incremental. Listeners belong to this render's scrollport.
function _gpBindPhoneLibrary(list, matches, renderRow) {
  function appendThrough(end) {
    const start = list.childElementCount;
    if (start >= end || start >= matches.length || !list.isConnected) return;
    list.insertAdjacentHTML("beforeend", matches.slice(start, end).map(renderRow).join(""));
  }
  function appendBatch() {
    appendThrough(list.childElementCount + GP_PHONE_LIBRARY_BATCH);
  }
  list.addEventListener("scroll", () => {
    if (list.childElementCount < matches.length &&
        list.scrollHeight - list.scrollTop <= 2 * list.clientHeight) appendBatch();
  }, { passive: true });
  // Native Tab and screen-reader focus can reach the end before a scroll event.
  list.addEventListener("focusin", event => {
    if (list.lastElementChild?.contains(event.target)) appendBatch();
  });
  list.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = event.target.closest(".gp-play-row");
    if (!row) return;
    let target;
    switch (event.key) {
      case "Home": target = list.firstElementChild; break;
      case "End":
        appendThrough(matches.length);
        target = list.lastElementChild;
        break;
      case "ArrowDown":
        if (!row.nextElementSibling) appendBatch();
        target = row.nextElementSibling;
        break;
      case "ArrowUp": target = row.previousElementSibling; break;
      default: return;
    }
    event.preventDefault();
    target?.querySelector(".gp-play-row-checkbox")?.focus();
  });
}

function _gpLibraryCountText(count) {
  return count + " of " + plays.length + (_gpSelected.size ? " • " + _gpSelected.size + " selected" : "");
}

// Keep the loaded rows and the focused checkbox intact even after a long scroll.
function _gpRefreshPhoneSelection() {
  const list = document.getElementById("gpLibraryList");
  if (!list?.dataset.matchCount) return false;
  for (const row of list.children) {
    const checked = _gpSelected.has(row.dataset.sig);
    row.classList.toggle("is-selected", checked);
    row.querySelector(".gp-play-row-checkbox").checked = checked;
  }
  const pane = list.closest("#gpLibraryPane");
  pane.querySelector(".gp-library-count").textContent = _gpLibraryCountText(list.dataset.matchCount);
  pane.querySelector("#gpAddSelected").disabled = !_gpSelected.size;
  const assign = pane.querySelector("#gpPhoneAssign");
  assign.hidden = !_gpSelected.size;
  assign.textContent = "Add (" + _gpSelected.size + ")…";
  syncGamePlanBulkSheetForViewport();
  return true;
}

function renderGamePlan() {
  const root = document.getElementById("gameplan");
  if (!root) return;
  const active = document.activeElement;
  const focusedSpotlightButton = active?.closest('button[data-action="filterGamePlanByPlayer"], button[data-action="applyGamePlanScenario"]');
  const touchTrackerOpen = root.querySelector(".gp-touch-tracker")?.open;
  const focusedDisclosureId = active?.closest(".gp-box-more-toggle, .gp-box-title, #gpBoardActions")?.id;
  const focusedHoldingRoute = root.contains(active) && active?.matches('[data-action="autoRouteHoldingBox"]');
  const libraryFocus = _gpCaptureLibraryFocus(active);
  // A selection or drawer redraw should keep the same place. A new set
  // of play criteria starts at the first result without moving the board.
  const criteria = JSON.stringify([
    ...GP_PLAY_FILTER_KEYS.map((key) => _gpFilters[key]),
    _gpFilters.hideAssigned, _gpFilters.spotlight,
  ]);
  const libraryScrollports = [".gp-board-scroll", "#gpLibraryPane", "#gpLibraryFilters", "#gpLibraryList", ".gp-multi-filter-options"].map((selector) => ({
    selector,
    scrollTop: root.querySelector(selector)?.scrollTop || 0,
  }));
  const libraryCollapsed = root.classList.contains("gp-library-collapsed");
  if (typeof plays === "undefined" || !Array.isArray(plays) || plays.length === 0) {
    // The phone Bulk sheet is portaled to <body>, so a playbook reset cannot
    // leave a stale blocking layer above this empty-state render.
    if (typeof closeGamePlanBulkSheet === "function") {
      closeGamePlanBulkSheet({ returnFocus: false, immediate: true });
    }
    root.innerHTML = `
      <div class="gp-header">
        <div class="gp-header-meta">
          <div class="gp-header-title">${communicationIcon("target")} Game Plan</div>
          <div class="gp-header-empty">Import a playbook CSV to start drafting your game plan.</div>
        </div>
      </div>`;
    return;
  }

  const board = _gpEnsureBoard();
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw && gw.opponentName ? gw.opponentName : null;
  const weekLabel = gw && gw.weekLabel ? gw.weekLabel : "";

  const allBoxes = _gpGetBoardBoxes(board);
  const assignedSigs = _gpAllAssignedSigs(board);
  const draftedPlays = _gpAllDraftedPlays(board);
  const answers = _gpDraftAnswers(draftedPlays);
  const renderCtx = _gpCreateRenderContext();
  const totalAssigned = assignedSigs.size;

  const canPickOpponent = !opponent && typeof canAccessTab === "function" && canAccessTab("dashboard");
  const headerHtml = `
    <div class="gp-cmd-bar page-header-surface app-command-toolbar coach-grid-command-strip${totalAssigned ? "" : " gp-cmd-empty"}">
      <div class="gp-cmd-main page-header-row">
        <div class="gp-cmd-identity toolbar-status">
          <span class="gp-cmd-kicker">Current board</span>
          <strong class="gp-cmd-title">${escapeHtml(board.sheetTitle || "Game Plan")}</strong>
          ${opponent
      ? `<span class="gp-header-opponent">vs ${escapeHtml(opponent)}</span>`
      : `<span class="gp-header-empty">No opponent — set one in Dashboard</span>
            ${canPickOpponent ? '<button type="button" class="btn btn-sm btn-secondary gp-phone-opponent" data-action="focusDashOpponentSelect">Pick opponent</button>' : ""}`}
          ${weekLabel ? `<span class="gp-header-week">${escapeHtml(weekLabel)}</span>` : ""}
          <span class="gp-cmd-count">${totalAssigned} unique ${totalAssigned === 1 ? "play" : "plays"} · ${allBoxes.length} ${allBoxes.length === 1 ? "box" : "boxes"}</span>
          ${_gpRenderHealthGauge(board, answers)}
        </div>
        <div class="gp-cmd-actions toolbar-secondary">
          <div class="gp-command-group">
            <span class="gp-command-group-label">Build</span>
            <div class="gp-command-group-actions">
              <button class="btn btn-sm btn-primary" data-action="openSmartGamePlanBuilder" title="Recommend a first-draft plan from the playbook">
                ${communicationIcon("brain")} Build Plan
              </button>
              <button class="btn btn-sm" data-action="openGamePlanSortAllBuckets" title="Choose one sort order for every Game Plan bucket">
                ${communicationIcon("arrows-sort")} Sort All
              </button>
            </div>
          </div>
          <div class="gp-command-group gp-command-group-primary">
            <span class="gp-command-group-label">Workspace</span>
            <button id="gpBoardActions" class="btn btn-sm btn-outline page-actions-open-btn" data-action="openPageActions" title="Save, print, load plans, send, and open advanced Game Plan tools" aria-haspopup="dialog">
              ${communicationIcon("bolt")} Actions
            </button>
          </div>
        </div>
      </div>
    </div>`;

  const toolbarHtml = _gpRenderLibraryFilters(opponent);
  const onBoard = getGamePlanBoardMembership(board);
  const view = _gpLibraryView(board, onBoard, answers);
  const filtered = view.visible;
  const batchRows = document.body.classList.contains("shell-phone") && filtered.length > GP_PHONE_LIBRARY_BATCH;
  const previousList = root.querySelector("#gpLibraryList");
  const keepRows = criteria === _gpRenderedLibraryCriteria && previousList?.dataset.matchCount &&
    (previousList.scrollTop > 0 || previousList.contains(active));
  const initialCount = batchRows ? Math.max(GP_PHONE_LIBRARY_BATCH, keepRows ? previousList.childElementCount : 0) : filtered.length;
  const renderRow = play => _gpRenderLibraryRow(play, onBoard, renderCtx);
  const libraryHtml = `
    <aside class="gp-library app-library-pane" id="gpLibraryPane" role="region"
      aria-label="Game Plan play library" aria-hidden="${libraryCollapsed ? "true" : "false"}">
      <div class="gp-library-header">
        <button type="button" class="btn btn-primary btn-sm gp-phone-assign" id="gpPhoneAssign" data-action="assignSelectedToGamePlanBox" ${_gpSelected.size ? "" : "hidden"}>Add (${_gpSelected.size})…</button>
        <span class="gp-library-title">${_gpFilters.spotlight?.kind === "scenario" ? (_gpFilters.spotlight.libraryOnly ? "Undrafted" : "Drafted") : "Library"}</span>
        <span class="gp-library-count">${_gpLibraryCountText(filtered.length)}</span>
        <button type="button" class="btn btn-sm btn-secondary gp-bulk-trigger" id="gpBulkSheetTrigger"
          data-action="openGamePlanBulkSheet" title="Bulk selection actions" aria-haspopup="dialog"
          aria-controls="gpBulkSheetOverlay" aria-expanded="${_gpShowBulkSheet ? "true" : "false"}">⋯ Bulk</button>
        <button type="button" class="btn btn-sm gp-library-rail-close" id="gpLibraryRailClose"
          data-action="toggleGamePlanLibraryRail" data-arg="close" title="Hide play library"
          aria-label="Hide play library">✕</button>
      </div>
      <div class="gp-library-refine">
        <label class="sr-only" for="gpLibrarySearch">Search Game Plan library</label>
        <input type="search" id="gpLibrarySearch" data-play-search enterkeyhint="search" class="gp-library-search" placeholder="Search library…"
          value="${escapeHtml(_gpFilters.search || "")}" data-oninput="updateGamePlanFilter" data-arg="search" data-pass="value" />
        <button id="gpLibraryFilterToggle" type="button" class="btn btn-sm gp-library-filters${_gpFilters.showFilters ? " is-active" : ""}" data-action="toggleGamePlanFilters"
          title="Filter this library by type, formation, personnel, and more" aria-controls="gpLibraryFilters" aria-expanded="${_gpFilters.showFilters ? "true" : "false"}">${communicationIcon("filter")} Filter${_gpActiveFilterCount() > 0 ? ` (${_gpActiveFilterCount()})` : ""}</button>
      </div>
      ${toolbarHtml}
      <div class="gp-library-bulk">
        <button id="gpLibrarySelectAll" type="button" class="btn btn-sm btn-secondary" data-action="gpSelectAllVisible" title="Check every play matching current filters">${communicationIcon("checks")} All visible</button>
        <button id="gpLibrarySelectNone" type="button" class="btn btn-sm btn-secondary" data-action="gpClearLibrarySelection" title="Uncheck all">▢ None</button>
        <button id="gpLibraryInvertSelection" type="button" class="btn btn-sm btn-secondary" data-action="gpInvertVisibleSelection" title="Invert selection within visible">⇄ Invert</button>
        <button id="gpAddSelected" type="button" class="btn btn-sm" data-action="assignSelectedToGamePlanBox" title="Add selected plays to a box you choose" ${_gpSelected.size ? "" : "disabled"}>${communicationIcon("plus")} Add selected to…</button>
        <button id="gpAddAllVisible" type="button" class="btn btn-sm" data-action="gpAddAllVisibleToBox" title="Add every visible play to a box you pick">${communicationIcon("plus")} Add all visible to…</button>
      </div>
      <div class="gp-library-list app-library-list" id="gpLibraryList"
        data-approved-scroller="gameplan-library-results" ${batchRows ? `data-match-count="${filtered.length}"` : ""}>
        ${filtered.length === 0
      ? `<div class="gp-box-empty">No plays match the current filters.</div>`
      : (batchRows ? filtered.slice(0, initialCount) : filtered).map(renderRow).join("")}
      </div>
    </aside>`;

  const boxesHtml = `
    <div class="gp-boxes gp-density-${escapeHtml(_gpFilters.density)}" id="gpBoxes"
      data-approved-scroller="gameplan-board-boxes">
      ${allBoxes.map((b) => _gpRenderBox(b, board, renderCtx)).join("")}
    </div>`;

  setInnerHTML(root, "");
  // Header contains <button> elements which sanitizeHTML strips.
  // Toolbar + boxes contain <input>/<select>/<button>/<textarea>, which
  // sanitizeHTML strips. Build them directly via innerHTML — every
  // user-derived value above already passes through escapeHtml().
  const wrapper = document.createElement("div");
  const distHtml = _gpRenderDistributionStrip(board, answers);
  const scoreboardHtml = _gpRenderScoreboard(board, answers);
  const mediaScoreHtml = _gpRenderMediaCompletionScore(board, draftedPlays);
  const touchHtml = _gpRenderTouchTracker(board, draftedPlays);
  const chipsHtml = _gpRenderFilterChips();
  const jumpBarHtml = _gpRenderJumpPills(allBoxes, board);
  const libraryRailToggleHtml = `
    <button type="button" class="btn gp-library-rail-toggle" id="gpLibraryRailToggle"
      data-action="toggleGamePlanLibraryRail" aria-controls="gpLibraryPane"
      aria-expanded="${libraryCollapsed ? "false" : "true"}" title="${libraryCollapsed ? "Show" : "Hide"} play library">
      ${communicationIcon("books")}
      <span class="gp-library-rail-toggle-label">${libraryCollapsed ? "Show Library" : "Hide Library"}</span>
    </button>`;
  const trashZoneHtml = `<div class="gp-trash-zone" id="gpTrashZone" data-trash="1">Drag here to send to Holding · Drag to remove</div>`;
  // Sticky spotlight banner — appears when a coverage tile or touch tile is active.
  let spotlightBannerHtml = "";
  if (_gpFilters.spotlight) {
    const spot = _gpFilters.spotlight;
    let label = "";
    if (spot.kind === "scenario") {
      const sc = GP_COVERAGE_SCENARIOS.find((s) => s.id === spot.id);
      label = sc ? sc.label : spot.id;
    } else if (spot.kind === "player") {
      label = spot.name;
    }
    const matchCount = (spot.kind === "scenario" ? answers : draftedPlays).filter(_gpPlayMatchesSpotlight).length;
    const libraryOnly = view.libraryOnly ?? filtered.filter((play) => !onBoard(play)).length;
    spotlightBannerHtml = `
      <div class="gp-spotlight-banner" role="status">
        <span class="gp-spotlight-icon">${communicationIcon("target")}</span>
        <span class="gp-spotlight-text"><strong>${spot.kind === "scenario" ? "Preference" : "Touches"} · ${escapeHtml(label)}</strong> — ${matchCount} matching play${matchCount === 1 ? "" : "s"} in drafted buckets · ${libraryOnly} library only</span>
        ${spot.kind === "scenario" ? `<button type="button" class="btn btn-sm btn-secondary" aria-controls="gpLibraryList" data-action="toggleGamePlanScenarioScope">${spot.libraryOnly ? "Back to Drafted" : `Find More Plays (${libraryOnly})`}</button>` : ""}
        <button class="gp-spotlight-clear" data-action="clearGamePlanSpotlight" title="Clear spotlight (Esc)">✕ Clear</button>
      </div>`;
  }
  const statsBarHtml = (distHtml || scoreboardHtml || mediaScoreHtml || touchHtml)
    ? `<div class="gp-stats-bar">${distHtml}${scoreboardHtml}${mediaScoreHtml}${touchHtml}</div>`
    : "";
  wrapper.innerHTML =
    `<div class="gp-command-zone">${headerHtml}</div>` +
    `<div class="gp-board-scroll">${statsBarHtml}${chipsHtml}${jumpBarHtml}${spotlightBannerHtml}${trashZoneHtml}${libraryRailToggleHtml}<div class="gp-layout">${libraryHtml}${boxesHtml}</div></div>`;
  while (wrapper.firstChild) root.appendChild(wrapper.firstChild);
  if (touchTrackerOpen) {
    const touchTracker = root.querySelector(".gp-touch-tracker");
    if (touchTracker) touchTracker.open = true;
  }
  if (focusedSpotlightButton) {
    const { action, arg } = focusedSpotlightButton.dataset;
    root.querySelector(`button[data-action="${action}"][data-arg="${CSS.escape(arg)}"]`)?.focus({ preventScroll: true });
  }
  _gpWireDnd();
  if (batchRows) _gpBindPhoneLibrary(root.querySelector("#gpLibraryList"), filtered, renderRow);
  _gpAttachBoxHandlers();
  libraryScrollports.forEach(({ selector, scrollTop }) => {
    const scrollport = root.querySelector(selector);
    if (selector === "#gpLibraryList" && criteria !== _gpRenderedLibraryCriteria) return;
    if (scrollport) scrollport.scrollTop = scrollTop;
  });
  _gpRenderedLibraryCriteria = criteria;
  _gpRestoreLibraryFocus(root, libraryFocus);
  // Background media checks can redraw the board after an action returns focus.
  if (focusedDisclosureId) {
    document.getElementById(focusedDisclosureId)?.focus({ preventScroll: true });
  }
  if (focusedHoldingRoute) {
    const holding = root.querySelector(".gp-box-holding");
    if (holding) {
      const targets = [
        ...holding.querySelectorAll('[data-action="autoRouteHoldingBox"]'),
        holding.querySelector(".gp-box-more-toggle"),
        holding.querySelector(".gp-box-title"),
      ];
      focusLayerElement(targets.find((target) => target?.getClientRects().length));
    }
  }
  if (typeof syncGamePlanBulkSheetForViewport === "function") {
    syncGamePlanBulkSheetForViewport();
  }
  _gpWarmMediaCompletionRemote(draftedPlays);
  if (typeof loadGamePlanDiscussionCounts === "function") {
    setTimeout(loadGamePlanDiscussionCounts, 150);
  }
}

function _gpRenderLibraryFilters(opponent) {
  // Closed filters still affect matches, but need no dropdown options.
  if (!_gpFilters.showFilters) return "";
  const types = [...new Set(_gpUniqueFilterValues("type").map(_gpCanonicalFilterType))].sort();
  const formations = _gpUniqueFilterValues("formation");
  const personnel = [...new Set(plays.flatMap((play) => (
    typeof _gpPersonnelChoicesForPlay === "function"
      ? _gpPersonnelChoicesForPlay(play)
      : [play?.personnel]
  )).filter(Boolean))].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  const advBadge = _gpAdvancedFilterCount();
  const advancedHtml = _gpFilters.showAdvanced ? `
    <div class="gp-toolbar-advanced">
      ${_gpRenderAdvancedGroup("Concept, families and series", [
        _gpRenderAdvancedSelect("basePlay", "Base Play", { title: "Base Play (concept)" }),
        ...PLAY_GROUP_FIELDS.map(({ key, label }) => _gpRenderAdvancedSelect(key, label)),
      ])}
      ${_gpRenderAdvancedGroup("Situation", [
    _gpRenderAdvancedSelect("tempo", "Tempo"),
    _gpRenderAdvancedSelect("preferredDown", "Down", { values: ["1", "2", "3", "4"] }),
    _gpRenderAdvancedSelect("preferredDistance", "Distance", { values: ["Short", "Medium", "Long"] }),
    _gpRenderAdvancedSelect("preferredSituation", "Situation"),
    _gpRenderAdvancedSelect("preferredFieldPosition", "Field Pos", { title: "Field position" }),
    _gpRenderAdvancedSelect("preferredHash", "Hash", { values: ["Left", "Middle", "Right"], title: "Preferred hash" }),
  ])}
      ${_gpRenderAdvancedGroup("Formation & Call", [
    _gpRenderAdvancedSelect("formTag1", "Form Tag 1"),
    _gpRenderAdvancedSelect("formTag2", "Form Tag 2"),
    _gpRenderAdvancedSelect("under", "Under"),
    _gpRenderAdvancedSelect("back", "Back"),
    _gpRenderAdvancedSelect("shift", "Shift"),
    _gpRenderAdvancedSelect("motion", "Motion"),
    _gpRenderAdvancedSelect("protection", "Protection"),
    _gpRenderAdvancedSelect("lineCall", "Line Call"),
  ])}
      ${_gpRenderAdvancedGroup("Tags & Players", [
    _gpRenderAdvancedText("playName", "Play name contains", "Filter by text in the play name only"),
    _gpRenderAdvancedSelect("playTag1", "Play Tag 1"),
    _gpRenderAdvancedSelect("playTag2", "Play Tag 2"),
    _gpRenderAdvancedSelect("oneWord", "One Word"),
    _gpRenderAdvancedSelect("keyPlayer", "Key Pos", {
      sourceFields: ["keyPlayer1", "keyPlayer2", "keyPlayer3"],
      title: "Key player position",
    }),
    _gpRenderAdvancedSelect("keyPlayerName", "Key Player", {
      sourceFields: ["keyPlayerName1", "keyPlayerName2", "keyPlayerName3"],
      title: "Key player name",
    }),
    _gpRenderAdvancedSelect("constraint", "Constraint", {
      sourceFields: ["constraint1", "constraint2", "constraint3"],
      title: "Constraint or complement",
    }),
    _gpRenderAdvancedSelect("hitChart", "Hit Chart", {
      sourceFields: ["hitChart1", "hitChart2", "hitChart3"],
      title: "Hit chart target",
    }),
  ])}
      ${_gpRenderAdvancedGroup("Defense & Notes", [
    _gpRenderAdvancedSelect("practiceFront", "Front"),
    _gpRenderAdvancedSelect("practiceDefense", "Defense"),
    _gpRenderAdvancedSelect("practiceCoverage", "Coverage"),
    _gpRenderAdvancedSelect("practiceBlitz", "Blitz"),
    _gpRenderAdvancedSelect("practiceStunt", "Stunt"),
    _gpRenderAdvancedSelect("opponent", "Opponent"),
    _gpRenderAdvancedText("deadVs", "Dead vs contains", "Filter by text in Dead Vs"),
    _gpRenderAdvancedText("notes", "Notes contain", "Filter by text in notes"),
  ])}
      ${_gpRenderAdvancedGroup("Output", [
    _gpRenderAdvancedToggle("onlyOpponentTagged", opponent ? `Only tagged for ${escapeHtml(opponent)}` : "Only opponent-tagged", "Only show plays tagged for the current opponent"),
    _gpRenderAdvancedToggle("filterBoxes", "Filter bucket plays", "Apply active filters to plays already drafted in buckets"),
  ])}
    </div>` : "";

  return `
    <div id="gpLibraryFilters" class="gp-filters-drawer" role="region" aria-label="Play filters">
    <div class="gp-toolbar toolbar-surface toolbar-surface--compact app-command-toolbar coach-grid-command-strip">
      ${_gpRenderMultiFilterDropdown("type", "Play Types", types)}
      <select id="gpFilterFormation" aria-label="Formation" data-onchange="updateGamePlanFilter" data-arg="formation" data-pass="value">
        <option value="">All Formations</option>
        ${formations.map((f) => `<option value="${escapeHtml(f)}" ${_gpFilters.formation && _gpFilterValueMatches(f, _gpFilters.formation) ? "selected" : ""}>${escapeHtml(f)}</option>`).join("")}
      </select>
      ${_gpRenderMultiFilterDropdown("personnel", "Personnel Groups", personnel)}
      <label class="gp-toolbar-toggle" ${_gpFilters.spotlight?.kind === "scenario" ? "hidden" : ""}>
        <input id="gpHideAssigned" type="checkbox" ${_gpFilters.hideAssigned ? "checked" : ""}
          data-onchange="updateGamePlanFilter" data-arg="hideAssigned" data-pass="event" />
        Hide already drafted
      </label>
      <span class="gp-toolbar-spacer"></span>
      <span class="gp-matchup-chip-row">
        <button id="gpMatchupMan" type="button" class="gp-matchup-chip ${_gpFilters.goodVsMan ? "is-on" : ""}" aria-pressed="${_gpFilters.goodVsMan}"
          data-action="toggleGamePlanMatchupFilter" data-arg="goodVsMan"
          title="Show only plays marked Good vs. Man">Man</button>
        <button id="gpMatchupBear" type="button" class="gp-matchup-chip ${_gpFilters.goodVsBear ? "is-on" : ""}" aria-pressed="${_gpFilters.goodVsBear}"
          data-action="toggleGamePlanMatchupFilter" data-arg="goodVsBear"
          title="Show only plays marked Good vs. Bear">Bear</button>
        <button id="gpMatchupOkie" type="button" class="gp-matchup-chip ${_gpFilters.goodVsOkie ? "is-on" : ""}" aria-pressed="${_gpFilters.goodVsOkie}"
          data-action="toggleGamePlanMatchupFilter" data-arg="goodVsOkie"
          title="Show only plays marked Good vs. Okie">Okie</button>
      </span>
      <button id="gpResetLibraryFilters" type="button" class="btn btn-sm btn-secondary" data-action="clearGamePlanFilters" title="Reset all filters">Reset</button>
      <button id="gpAdvancedFiltersToggle" type="button" class="btn btn-sm btn-secondary" data-action="toggleGamePlanAdvancedFilters"
        aria-expanded="${_gpFilters.showAdvanced ? "true" : "false"}"
        title="Toggle advanced filters">
        ${communicationIcon("settings")} Advanced${advBadge > 0 ? ` <span class="gp-adv-badge">${advBadge}</span>` : ""}
      </button>
    </div>
    ${advancedHtml}
    </div>`;
}

function _gpCreateRenderContext() {
  return {
    runtimeIndex: typeof getPlaybookRuntimeIndex === "function"
      ? getPlaybookRuntimeIndex()
      : null,
    scoutByPlay: new Map(_tdActiveRecommendations().map((rec) => [rec.play, rec])),
    sigCache: new WeakMap(),
    callHtmlCache: new WeakMap(),
  };
}

function _gpRenderSig(play, ctx) {
  if (!play || typeof play !== "object") return _gpPlaySignature(play);
  if (ctx && ctx.sigCache && ctx.sigCache.has(play)) return ctx.sigCache.get(play);
  const meta = ctx && ctx.runtimeIndex && ctx.runtimeIndex.byPlay
    ? ctx.runtimeIndex.byPlay.get(play)
    : null;
  const sig = meta && meta.gpSig ? meta.gpSig : _gpPlaySignature(play);
  if (ctx && ctx.sigCache) ctx.sigCache.set(play, sig);
  return sig;
}

// The starting shift belongs to this assignment, including when the
// approved personnel wording comes from a fresh Playbook projection.
function _gpFullCall(play, options) {
  const prefix = preShiftPrefix(play?.cellPreShift);
  return (prefix ? escapeHtml(prefix) + " " : "") + getFullCall(play, options);
}

function _gpRenderCallHtml(play, ctx) {
  if (!play || typeof play !== "object") return escapeHtml(play?.play || "");
  if (ctx && ctx.callHtmlCache && ctx.callHtmlCache.has(play)) {
    return ctx.callHtmlCache.get(play);
  }
  const html = typeof getFullCall === "function"
    ? _gpFullCall(play, { showLineCall: false, showEmoji: true })
    : escapeHtml(play.play || "");
  if (ctx && ctx.callHtmlCache) ctx.callHtmlCache.set(play, html);
  return html;
}

function _gpRenderLibraryRow(play, onBoard, renderCtx) {
  const sig = _gpLibraryKey(play);
  const checked = _gpSelected.has(sig);
  const assigned = onBoard(play);
  const callHtml = _gpRenderCallHtml(play, renderCtx);
  const meta = [play.type, play.personnel, play.formation].filter(Boolean).join(" • ");
  const selectionLabel = [play.formation, play.play, play.personnel].filter(Boolean).join(" ");
  return `
    <div class="gp-play-row app-library-row ${checked ? "is-selected" : ""} ${assigned ? "is-assigned" : ""}"
         draggable="true" data-sig="${escapeHtml(sig)}">
      <label class="gp-library-select-target">
        <input type="checkbox" class="gp-play-row-checkbox" aria-label="Select ${escapeAttr(selectionLabel)}" ${checked ? "checked" : ""}
          data-action="toggleGamePlanLibrarySelect" data-arg="${escapeHtml(sig)}" />
      </label>
      <div class="gp-play-row-body">
        <div class="gp-play-row-call">${callHtml}${_gpMatchupBadges(play)}</div>
        ${meta ? `<div class="gp-play-row-meta">${escapeHtml(meta)}</div>` : ""}
      </div>
      ${play.type ? `<span class="gp-play-row-type-badge">${escapeHtml(play.type)}</span>` : ""}
    </div>`;
}

function _gpNormalizeHashLabel(raw) {
  const label = _gpNormalizeHashFilterValue(raw);
  return ["Left", "Middle", "Right"].includes(label) ? label : null;
}

function _gpRenderBoxHashBar(list) {
  if (!Array.isArray(list) || list.length === 0) return "";
  let left = 0, middle = 0, right = 0, undecided = 0;
  for (const play of list) {
    const hashes = new Set(playPreferenceLabels("preferredHash", play.preferredHash).map(_gpNormalizeHashLabel));
    if (hashes.has("Left")) left++;
    if (hashes.has("Middle")) middle++;
    if (hashes.has("Right")) right++;
    if (!hashes.size || (hashes.size === 1 && hashes.has(null))) undecided++;
  }
  const decided = left + middle + right;
  if (decided === 0) return "";
  const pctL = Math.round((left / decided) * 100);
  const pctM = Math.round((middle / decided) * 100);
  const pctR = 100 - pctL - pctM;
  const tooltip = `Hash split (${decided} declared sides${undecided ? `, ${undecided} unset` : ""}): `
    + `Left ${left} (${pctL}%) · Middle ${middle} (${pctM}%) · Right ${right} (${pctR}%)`;
  const segs = [];
  if (left > 0) segs.push(`<span class="gp-hash-seg gp-hash-left" style="flex:${left} 0 0" title="Left ${left}">L ${pctL}%</span>`);
  if (middle > 0) segs.push(`<span class="gp-hash-seg gp-hash-middle" style="flex:${middle} 0 0" title="Middle ${middle}">M ${pctM}%</span>`);
  if (right > 0) segs.push(`<span class="gp-hash-seg gp-hash-right" style="flex:${right} 0 0" title="Right ${right}">R ${pctR}%</span>`);
  return `
    <div class="gp-hash-bar" title="${escapeHtml(tooltip)}">
      <span class="gp-hash-bar-label">Hash</span>
      <div class="gp-hash-bar-track">${segs.join("")}</div>
      ${undecided > 0 ? `<span class="gp-hash-bar-unset" title="${undecided} play${undecided === 1 ? "" : "s"} with no hash preference">${undecided} unset</span>` : ""}
    </div>`;
}

/* -------------------------------------------------------------------------
   Box info popup — describes what a box is for and shows stats
   ------------------------------------------------------------------------- */

// Aggregate stats from a list of plays — used by the info modal and (optionally) print-detail mode.
function _gpClassificationCounts(list, field) {
  const counts = new Map();
  for (const play of list) {
    for (const label of playClassificationValues(play, field)) {
      const key = label.toLowerCase();
      if (!counts.has(key)) counts.set(key, [label, 0]);
      counts.get(key)[1] += 1;
    }
  }
  return [...counts.values()].sort((a, b) => b[1] - a[1]);
}

function _gpComputeBoxStats(list) {
  const tally = (key) => {
    const counts = new Map();
    list.forEach((p) => {
      const values = Object.hasOwn(PLAY_PREFERENCES, key)
        ? playPreferenceLabels(key, p?.[key])
        : [key === "type" ? canonicalPlayType(p.type) || "—" : String(p?.[key] || "").trim() || "—"];
      for (const value of values.length ? values : ["—"]) {
        counts.set(value, (counts.get(value) || 0) + 1);
      }
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  };
  const touches = new Map();
  list.forEach((p) => {
    [1, 2, 3].map((slot) => resolveKeyPlayerName(p, slot)).forEach((name) => {
      const n = (name || "").trim();
      if (!n) return;
      touches.set(n, (touches.get(n) || 0) + 1);
    });
  });
  const touchList = Array.from(touches.entries()).sort((a, b) => b[1] - a[1]);
  const dd = new Map();
  list.forEach((p) => {
    const downs = playPreferenceLabels("preferredDown", p.preferredDown);
    const distances = playPreferenceLabels("preferredDistance", p.preferredDistance);
    if (!downs.length && !distances.length) return;
    for (const down of downs.length ? downs : [""]) {
      for (const distance of distances.length ? distances : ["—"]) {
        const label = PLAY_PREFERENCES.preferredDown.includes(down) ? formatDownOrdinal(down) : down;
        const key = `${label || "—"} & ${distance}`;
        dd.set(key, (dd.get(key) || 0) + 1);
      }
    }
  });
  return {
    type: tally("type"),
    formation: tally("formation"),
    personnel: tally("personnel"),
    basePlay: _gpClassificationCounts(list, "basePlay"),
    ...Object.fromEntries(PLAY_GROUP_FIELDS.map(({ key }) => [key, _gpClassificationCounts(list, key)])),
    tempo: tally("tempo"),
    situation: tally("preferredSituation"),
    fieldPos: tally("preferredFieldPosition"),
    hash: tally("preferredHash"),
    downDistance: Array.from(dd.entries()).sort((a, b) => b[1] - a[1]),
    touches: touchList,
  };
}

function _gpStatRowHtml(label, entries, opts) {
  const o = opts || {};
  const limit = o.limit || 5;
  const onlyReal = entries.filter(([k]) => k && k !== "—");
  if (onlyReal.length === 0) return "";
  const total = o.total || onlyReal.reduce((s, [, n]) => s + n, 0) || 1;
  const top = onlyReal.slice(0, limit);
  const more = onlyReal.length - top.length;
  const chips = top.map(([k, n]) => {
    const pct = Math.round((n / total) * 100);
    return `<span class="gp-info-chip"><strong>${escapeHtml(k)}</strong>`
      + `<span class="gp-info-chip-count">${n}</span>`
      + `<span class="gp-info-chip-pct">${pct}%</span></span>`;
  }).join("");
  const moreLbl = more > 0 ? `<span class="gp-info-chip-more">+${more} more</span>` : "";
  return `
    <div class="gp-info-row">
      <div class="gp-info-row-label">${escapeHtml(label)}</div>
      <div class="gp-info-row-chips">${chips}${moreLbl}</div>
    </div>`;
}

function _gpRestoreBucketActionFocus(trigger) {
  if (!trigger?.closest(".gp-box-actions") || trigger.getClientRects().length) return;

  // A board refresh can replace the opener while a bucket dialog is on screen.
  const { arg: boxId, action } = trigger.dataset;
  const bucket = document.querySelector(`#gpBoxes [data-box-id="${CSS.escape(boxId)}"]`);
  const opener = Array.from(bucket?.querySelectorAll(`[data-action="${CSS.escape(action)}"]`) || [])
    .find((button) => button.getClientRects().length);
  const fallback = opener || document.getElementById(_gpBoxMoreToggleId(boxId));
  fallback?.focus({ preventScroll: true });
}

function _gpCloseGamePlanBoxInfo(options = {}) {
  const overlay = document.getElementById("gpBoxInfoOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("gpBoxInfoOverlay", options);
  overlay.classList.remove("visible");
  if (options.immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

function showGamePlanBoxInfo(boxId, trigger = document.activeElement) {
  if (!boxId) return;
  const returnFocus = trigger instanceof HTMLElement ? trigger : null;
  // Box Info is a single transient dialog. Replace an old box's view without
  // returning focus to its soon-to-be-removed Close button.
  _gpCloseGamePlanBoxInfo({ returnFocus: false, immediate: true });
  const board = _gpEnsureBoard();
  const box = _gpGetBoardBoxes(board, { includeHidden: true }).find((b) => b.id === boxId);
  if (!box) return;
  const list = (board.assignments[boxId] || []).slice();
  const target = Number(board.targets && board.targets[boxId]) || 0;
  const note = (board.notes && board.notes[boxId]) || "";
  const accent = GP_BOX_ACCENTS[boxId] || "var(--color-primary)";
  const desc = GP_BOX_DESCRIPTIONS[boxId];
  const isHolding = boxId === GP_HOLDING_ID;
  const isCustom = (board.customBoxes || []).some((cb) => cb.id === boxId);
  const answers = _gpDraftAnswers(list);
  const stats = _gpComputeBoxStats(answers);

  const descHtml = desc ? `
    <div class="gp-info-desc">
      <div class="gp-info-desc-row"><strong>Intent:</strong> ${escapeHtml(desc.intent)}</div>
      <div class="gp-info-desc-row"><strong>Use it:</strong> ${escapeHtml(desc.use)}</div>
      <div class="gp-info-desc-row"><strong>Looks like:</strong> ${escapeHtml(desc.looks)}</div>
    </div>` : isHolding ? `
    <div class="gp-info-desc">
      <div class="gp-info-desc-row">Calls without a matching visible bucket land here. Drag them to any box, or use Auto-route to match them by box rules and play type.</div>
    </div>` : isCustom ? `
    <div class="gp-info-desc">
      <div class="gp-info-desc-row">Custom box. Use it for situational packages, opponent-specific menus, or anything outside your default play types.</div>
    </div>` : "";

  const noteHtml = note ? `
    <div class="gp-info-note">
      <strong>Your note:</strong> ${escapeHtml(note)}
    </div>` : "";

  const countHtml = `
    <div class="gp-info-count">
      <span class="gp-info-count-num">${list.length}</span>
      <span class="gp-info-count-lbl">play${list.length === 1 ? "" : "s"} drafted${target > 0 ? ` · target <strong>${target}</strong>` : ""}</span>
    </div>`;

  const statsHtml = list.length === 0
    ? `<div class="gp-info-empty">No plays drafted yet — drag from the library or choose Add Play.</div>`
    : [
      `<p class="gp-health-explainer">${answers.length} distinct linked Playbook calls in this bucket</p>`,
      _gpStatRowHtml("Touches (key player)", stats.touches, { limit: 8 }),
      _gpStatRowHtml("Type", stats.type, { limit: 6 }),
      _gpStatRowHtml("Formation", stats.formation, { limit: 6 }),
      _gpStatRowHtml("Personnel", stats.personnel, { limit: 6 }),
      _gpStatRowHtml("Down & Distance", stats.downDistance, { limit: 8 }),
      _gpStatRowHtml("Situation", stats.situation, { limit: 6 }),
      _gpStatRowHtml("Field position", stats.fieldPos, { limit: 6 }),
      _gpStatRowHtml("Hash", stats.hash, { limit: 4 }),
      _gpStatRowHtml("Base Play (concept)", stats.basePlay, { limit: 8, total: answers.length }),
      ...PLAY_GROUP_FIELDS.map(({ key, label }) => _gpStatRowHtml(label, stats[key], { limit: 8, total: answers.length })),
      _gpStatRowHtml("Tempo", stats.tempo, { limit: 4 }),
    ].filter(Boolean).join("");

  const overlay = document.createElement("div");
  overlay.id = "gpBoxInfoOverlay";
  overlay.className = "custom-modal-overlay gp-modal-layer gp-info-modal-overlay";
  overlay.innerHTML = `
    <div class="custom-modal gp-legacy-modal gp-info-modal" role="dialog" aria-modal="true" aria-labelledby="gpBoxInfoTitle" style="--gp-info-accent:${accent}">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">${communicationIcon("help-circle")}</span>
        <h3 class="custom-modal-title" id="gpBoxInfoTitle">${escapeHtml(box.label)}</h3>
        <button type="button" class="btn gp-legacy-modal-close" data-gp-info-close aria-label="Close box info">×</button>
      </div>
      <div class="custom-modal-body gp-modal-scroll gp-info-modal-body">
        ${countHtml}
        ${descHtml}
        ${noteHtml}
        <div class="gp-info-stats">${statsHtml}</div>
      </div>
      <div class="custom-modal-actions">
        <button class="btn custom-modal-btn custom-modal-cancel" data-gp-info-close>Close</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.classList.add("visible");

  const close = () => {
    _gpCloseGamePlanBoxInfo();
    _gpRestoreBucketActionFocus(returnFocus);
  };
  const closeButton = overlay.querySelector("[data-gp-info-close]");
  overlay.querySelectorAll("[data-gp-info-close]").forEach((button) => {
    button.addEventListener("click", close);
  });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  const managed = typeof openLayer === "function" && openLayer(overlay, {
    id: "gpBoxInfoOverlay",
    scrollElement: overlay.querySelector(".gp-info-modal-body") || overlay,
    blocking: true,
    safeArea: true,
    initialFocus: closeButton || overlay.querySelector(".gp-info-modal") || overlay,
    onEscape: close,
    returnFocus,
  });
  if (!managed) {
    if (typeof trapFocus === "function") trapFocus(overlay);
    closeButton?.focus();
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });
  }
}

function _gpRenderBox(box, board, renderCtx) {
  const list = (board.assignments[box.id] || []).slice();
  const visibleList = _gpFilterBoxList(list, board);
  const boxFilterActive = _gpShouldFilterBoxes();
  const isCustom = (board.customBoxes || []).some((cb) => cb.id === box.id);
  const isHolding = box.id === GP_HOLDING_ID;
  const target = Number(board.targets && board.targets[box.id]) || 0;
  const collapsed = Array.isArray(board.collapsed) && board.collapsed.includes(box.id);
  const accent = GP_BOX_ACCENTS[box.id] || "";
  const note = (board.notes && board.notes[box.id]) || "";
  const sortMode = (board.sort && board.sort[box.id]) || "manual";
  // Per-box variety (unique formations + personnel)
  const uniqForms = new Set();
  const uniqPers = new Set();
  visibleList.forEach((assignment) => {
    const p = _gpBoxDisplayPlay(assignment);
    if (p.formation) uniqForms.add(p.formation);
    if (p.personnel) uniqPers.add(p.personnel);
  });
  const varietyHtml = visibleList.length > 0
    ? `<span class="gp-box-variety">${uniqForms.size} form • ${uniqPers.size} pers</span>`
    : "";

  // Progress bar (only if a target is set)
  let progressHtml = "";
  if (target > 0) {
    const pct = Math.min(100, Math.round((list.length / target) * 100));
    const overflow = list.length > target;
    const status = overflow ? "is-over" : list.length >= target ? "is-met" : "";
    progressHtml = `
      <div class="gp-box-progress ${status}" title="${list.length} of ${target} target">
        <div class="gp-box-progress-bar" style="width:${pct}%"></div>
        <span class="gp-box-progress-label">${list.length}/${target}</span>
      </div>`;
  }

  // Hash distribution bar (Left / Middle / Right) — only renders when at
  // least one play in this box declares a preferred hash.
  const visibleOrFullList = boxFilterActive ? visibleList : list;
  const hashHtml = _gpRenderBoxHashBar(_gpDraftAnswers(visibleOrFullList));

  // Vision Mode: surface variation/directional warnings inline so the
  // staff sees "earned shot" + handedness reminders right in the box.
  let visionWarnHtml = "";
  if (
    typeof isVisionMode === "function" &&
    isVisionMode() &&
    visibleOrFullList.length > 0
  ) {
    const warnings = [];
    try {
      if (typeof _visionVariationWarnings === "function") {
        _visionVariationWarnings(visibleOrFullList).forEach((w) => warnings.push(w));
      }
      if (typeof _visionDirectionalWarnings === "function") {
        _visionDirectionalWarnings(visibleOrFullList).forEach((w) => warnings.push(w));
      }
    } catch (_e) {
      /* ignore */
    }
    if (warnings.length > 0) {
      visionWarnHtml = `
        <div class="gp-vision-warnings" title="Vision Mode reminders">
          ${warnings
          .map(
            (w) =>
              `<div class="gp-vision-warning">⚠️ ${escapeHtml(String(w))}</div>`,
          )
          .join("")}
        </div>`;
    }
  }

  const accentStyle = accent ? `style="--gp-box-accent:${accent}"` : "";
  const countTitle = boxFilterActive
    ? `${visibleList.length} visible of ${list.length} total plays`
    : `${list.length} play${list.length === 1 ? "" : "s"}`;
  const countText = boxFilterActive
    ? `${visibleList.length}/${list.length}`
    : `${list.length}${target > 0 ? `/${target}` : ""}`;
  const filterNote = boxFilterActive && list.length > 0
    ? `<div class="gp-box-filter-note">${visibleList.length} of ${list.length} shown by filters</div>`
    : "";
  const boxTitleId = `gpBoxTitle-${encodeURIComponent(box.id)}`;

  const headerHtml = `
    <div class="gp-box-header">
      <button type="button" class="gp-box-title" id="${escapeAttr(boxTitleId)}" data-action="toggleGamePlanBoxCollapse" data-arg="${escapeAttr(box.id)}" aria-expanded="${!collapsed}" aria-label="${escapeAttr(`${box.label}, ${countTitle}`)}">
        <span class="gp-box-chevron" aria-hidden="true">${collapsed ? "▶" : "▼"}</span>
        <span>${escapeHtml(box.label)}</span>
        <span class="gp-box-count" title="${escapeHtml(countTitle)}">${countText}</span>
        ${varietyHtml}
      </button>
      ${_gpRenderBoxActions(box, board, {
        isHolding, isCustom, playCount: list.length, sortMode, target, note,
      })}
    </div>
    ${progressHtml}
    ${hashHtml}
    ${visionWarnHtml}
    ${filterNote}
    ${note ? `<div class="gp-box-note" title="Edit note"
      data-action="editGamePlanBoxNote" data-arg="${escapeHtml(box.id)}">${escapeHtml(note)}</div>` : ""}`;

  const bodyHtml = collapsed ? "" : _gpRenderBoxBody(box, list, visibleList, {
    sortMode, boxFilterActive, isHolding, renderCtx,
  });

  // Spotlight: highlight boxes that contain at least one matching play; dim others.
  const spot = _gpFilters.spotlight;
  let spotlightClass = "";
  if (spot) {
    const hasMatch = list.some((p) => _gpPlayMatchesSpotlight(p));
    spotlightClass = hasMatch ? " gp-box-spotlight" : " gp-box-dim";
    // Holding never gets dimmed — it's the staging area, always relevant.
    if (isHolding && !hasMatch) spotlightClass = "";
  }

  return `
    <div class="gp-box${isHolding ? " gp-box-holding" : ""}${collapsed ? " is-collapsed" : ""}${spotlightClass}"
         ${accentStyle}
         data-box-id="${escapeHtml(box.id)}">
      ${headerHtml}
      ${bodyHtml}
    </div>`;
}

// Collapsed buckets need neither sorting nor drag-and-drop indexes.
function _gpRenderBoxBody(box, list, visibleList, { sortMode, boxFilterActive, isHolding, renderCtx }) {
  const rawIndexByPlay = new Map();
  list.forEach((play, idx) => rawIndexByPlay.set(play, idx));
  const displayList = _gpSortedBoxList(visibleList, sortMode);

  return `
      <div class="gp-box-body" data-box-drop="${escapeHtml(box.id)}">
        ${displayList.length === 0
      ? `<div class="gp-box-empty">${boxFilterActive && list.length > 0
        ? "No plays in this bucket match the current filters."
        : isHolding
          ? "Calls without a matching visible bucket land here. Drag them out to any box, or choose Auto-route."
          : "Drop plays here, or choose Add Play."}</div>`
      : displayList.map((p, idx) => _gpRenderBoxPlay(
        box.id,
        p,
        idx,
        sortMode === "manual",
        rawIndexByPlay.get(p),
        renderCtx,
      )).join("")}
      </div>`;
}

function _gpRenderBoxActions(box, board, { isHolding, isCustom, playCount, sortMode, target, note }) {
  const holdingAutoBtn = isHolding && playCount > 0
    ? `<button class="btn btn-sm" title="Route plays by box rules, then by play type"
        data-action="autoRouteHoldingBox">${communicationIcon("arrow-forward-up")} Auto-route</button>`
    : "";

  const sortDropdown = `
    <select class="gp-box-sort" title="Sort plays in this box" aria-label="Sort plays in this box"
      data-onchange="setGamePlanBoxSort" data-arg="${escapeHtml(box.id)}" data-pass="value">
      <option value="manual" ${sortMode === "manual" ? "selected" : ""}>Manual</option>
      <option value="type" ${sortMode === "type" ? "selected" : ""}>Type</option>
      <option value="formation" ${sortMode === "formation" ? "selected" : ""}>Formation</option>
      <option value="personnel" ${sortMode === "personnel" ? "selected" : ""}>Personnel</option>
      <option value="basePlay" ${sortMode === "basePlay" ? "selected" : ""}>Base Play</option>
      <option value="hash" ${sortMode === "hash" ? "selected" : ""}>Hash (L/M/R)</option>
      <option value="down" ${sortMode === "down" ? "selected" : ""}>Down</option>
      <option value="distance" ${sortMode === "distance" ? "selected" : ""}>Distance</option>
      <option value="situation" ${sortMode === "situation" ? "selected" : ""}>Situation</option>
      <option value="field" ${sortMode === "field" ? "selected" : ""}>Field Position</option>
      <option value="play" ${sortMode === "play" ? "selected" : ""}>Play Name</option>
    </select>`;
  const addPlayAction = `<button class="btn btn-sm" title="Add a play from the playbook to this box"
          data-action="addPlayToGamePlanBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("plus")} Add Play</button>`;
  const suggestAction = `<button class="btn btn-sm" title="Smart fill — pick from plays that match this box's intent"
          data-action="gpSuggestFillBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("bulb")} Suggest</button>`;
  const callSheetAction = !isHolding && playCount > 0
    ? `<button class="btn btn-sm btn-secondary" title="Push only this box's plays — fans out to all matching call sheet categories"
          data-action="pushGamePlanBoxToCallSheet" data-arg="${escapeHtml(box.id)}">${communicationIcon("arrow-right")} To Call Sheet</button>`
    : "";
  const periodAction = !isHolding && playCount > 0 && canAccessTab("script") && canEditUser()
    ? `<button class="btn btn-sm btn-secondary" title="Choose calls from this bucket to add to a practice period"
          data-action="loadGamePlanBoxIntoScript" data-arg="${escapeHtml(box.id)}">${communicationIcon("clipboard-list")} To Period</button>`
    : "";
  const matchingAction = !isHolding ? (() => {
    const meta = _gpGetBoxMeta(board, box.id);
    const hasRules = _gpHasCriteria(meta.criteria) || !!meta.callSheetCategoryId;
    const summary = _gpFormatBoxMetaSummary(meta);
    return `<button class="btn btn-sm btn-secondary${hasRules ? " gp-btn-active" : ""}" title="${hasRules ? `Matching rules: ${escapeHtml(summary)}` : "Set matching rules — auto-route plays into this box and Push to Call Sheet"}"
          data-action="editGamePlanBoxMatching" data-arg="${escapeHtml(box.id)}">${communicationIcon("puzzle")}<span class="gp-box-more-label"> Matching rules</span></button>`;
  })() : "";
  const targetAction = `<button class="btn btn-sm btn-secondary" title="${target > 0 ? `Edit target (currently ${target})` : "Set target count"}"
          data-action="setGamePlanBoxTarget" data-arg="${escapeHtml(box.id)}">${communicationIcon("target")}<span class="gp-box-more-label"> ${target > 0 ? "Edit target" : "Set target"}</span></button>`;
  const noteAction = `<button class="btn btn-sm btn-secondary" title="${note ? "Edit note" : "Add a note for this box"}"
          data-action="editGamePlanBoxNote" data-arg="${escapeHtml(box.id)}">${communicationIcon(note ? "file-pencil" : "file")}<span class="gp-box-more-label"> ${note ? "Edit note" : "Add note"}</span></button>`;
  const infoAction = `<button class="btn btn-sm btn-secondary" title="What goes in this box? View stats and breakdown"
          data-action="showGamePlanBoxInfo" data-arg="${escapeHtml(box.id)}">${communicationIcon("help-circle")}<span class="gp-box-more-label"> Bucket info</span></button>`;
  const reorderActions = !isHolding ? `
          <button class="btn btn-sm btn-secondary" title="Move up"
            data-action="moveGamePlanBoxUp" data-arg="${escapeHtml(box.id)}">${communicationIcon("arrow-up")}<span class="gp-box-more-label"> Move up</span></button>
          <button class="btn btn-sm btn-secondary" title="Move down"
            data-action="moveGamePlanBoxDown" data-arg="${escapeHtml(box.id)}">${communicationIcon("arrow-down")}<span class="gp-box-more-label"> Move down</span></button>
          <button class="btn btn-sm btn-secondary" title="Rename this box"
            data-action="renameAnyGamePlanBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("pencil")}<span class="gp-box-more-label"> Rename</span></button>
          <button class="btn btn-sm btn-secondary" title="Hide this box (Manage Boxes to restore)"
            data-action="hideGamePlanBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("eye-off")}<span class="gp-box-more-label"> Hide bucket</span></button>
        ` : "";
  const deleteAction = isCustom
    ? `<button class="btn btn-sm btn-danger" title="Delete box"
              data-action="deleteGamePlanBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("trash")}<span class="gp-box-more-label"> Delete bucket</span></button>`
    : "";
  const clearAction = `<button class="btn btn-sm" title="Clear plays in this box"
          data-action="clearGamePlanBox" data-arg="${escapeHtml(box.id)}">${communicationIcon("eraser")}<span class="gp-box-more-label"> Clear plays</span></button>`;
  const moreActions = `
        ${suggestAction}
        ${sortDropdown}
        ${holdingAutoBtn}
        ${callSheetAction}
        ${periodAction}
        ${matchingAction}
        ${targetAction}
        ${noteAction}
        ${infoAction}
        ${reorderActions}
        ${deleteAction}
        ${clearAction}`;
  const boxMoreOpen = _gpOpenBoxMoreId === box.id;
  const boxMoreMenuId = _gpBoxMoreMenuId(box.id);
  const compactHeaderActions = `
      <div class="gp-box-actions gp-box-tablet-actions${boxMoreOpen ? " is-open" : ""}" data-stop-toggle="1">
        <div class="gp-box-tablet-action-row">
          ${addPlayAction}
          <button class="btn btn-sm btn-secondary gp-box-more-toggle" id="${escapeHtml(_gpBoxMoreToggleId(box.id))}"
            type="button" title="More actions for ${escapeHtml(box.label)}" data-action="toggleGamePlanBoxMore"
            data-arg="${escapeHtml(box.id)}" aria-controls="${escapeHtml(boxMoreMenuId)}"
            aria-expanded="${boxMoreOpen ? "true" : "false"}">${communicationIcon("dots")} More</button>
        </div>
          <div class="gp-box-more-menu" id="${escapeHtml(boxMoreMenuId)}" role="group"
            aria-label="More actions for ${escapeHtml(box.label)}"${boxMoreOpen ? "" : " hidden"}>
          ${boxMoreOpen ? moreActions : ""}
          </div>
      </div>`;
  return `
      <div class="gp-box-actions" data-stop-toggle="1">
        ${addPlayAction}
        ${moreActions}
      </div>
      ${compactHeaderActions}`;
}

function _gpBoxDisplayPlay(play, sourcePlay) {
  const variantId = _gpAssignmentVariantId(play);
  const source = sourcePlay || resolveWorkflowPlay(play) || play;
  const effective = variantId !== "base" && getPlayPersonnelVariant(source, variantId)
    ? getEffectivePlayVariant(source, variantId)
    : variantId !== "base" && getPlayPersonnelVariant(play, variantId)
      ? getEffectivePlayVariant(play, variantId)
      : play;
  const personnelOverride = String(play.gamePlanPersonnelOverride || "").trim();
  if (!personnelOverride && (!play.cellPreShift || effective === play)) return effective;
  const display = { ...effective };
  if (play.cellPreShift) display.cellPreShift = play.cellPreShift;
  if (personnelOverride) display.personnel = personnelOverride;
  return display;
}

function _gpRenderBoxPlay(boxId, play, idx, allowReorder, rawIdx, renderCtx) {
  const sig = _gpRenderSig(play, renderCtx);
  const stableRawIdx = _gpNormalizeBoxPlayIndex(rawIdx);
  const actionArg = _gpBuildBoxPlayArg(boxId, sig, stableRawIdx);
  const sourcePlay = resolveWorkflowPlay(play) || play;
  const variantId = _gpAssignmentVariantId(play);
  const gamePlanPersonnelOverride = String(play.gamePlanPersonnelOverride || "").trim();
  const displayPlay = _gpBoxDisplayPlay(play, sourcePlay);
  const callHtml = _gpRenderCallHtml(displayPlay, renderCtx);
  const meta = [displayPlay.formation, displayPlay.personnel].filter(Boolean).join(" • ");
  const variantOptions = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(sourcePlay)
    : [];
  const variantControl = `<button type="button" class="gp-box-play-personnel${variantId !== "base" || gamePlanPersonnelOverride ? " is-variant" : ""}" data-action="openGamePlanPersonnelVariant" data-arg="${escapeHtml(actionArg)}" title="Choose approved or Game Plan-only personnel for this call">${escapeHtml(getPersonnelEmoji(displayPlay.personnel) || "●")} ${escapeHtml(displayPlay.personnel || "Personnel")}${gamePlanPersonnelOverride ? " · GP" : variantId !== "base" ? " *" : ""} ▾</button>`;
  const addVariantsControl = variantOptions.length > 1
    ? `<button type="button" class="gp-box-play-variants" data-action="openGamePlanPersonnelVariantsPicker" data-arg="${escapeHtml(actionArg)}" title="Choose which unused approved personnel versions to add to this box">+ variants</button>`
    : "";
  const matchupBadges = _gpMatchupBadges(play);
  const scoutBadge = _gpScoutBadge(play, renderCtx);
  const sourceStatusBadge =
    typeof renderPlaySourceStatusBadge === "function"
      ? renderPlaySourceStatusBadge(play, { compact: true, className: "gp-source-status-badge" })
      : "";
  const isSpotlit = _gpPlayMatchesSpotlight(play);
  const wbOn = _gpHasFlag(play, "wb");
  const jvOn = _gpHasFlag(play, "jv");
  const flagClasses = `${wbOn ? " gp-flag-wb" : ""}${jvOn ? " gp-flag-jv" : ""}`;
  const discPlayId = typeof getPlayThreadId === "function" ? getPlayThreadId(play) : null;
  const discAttr = discPlayId ? ` data-disc-play-id="${escapeHtml(discPlayId)}"` : "";
  const discBtn = discPlayId
    ? `<button class="gp-box-play-disc" data-action="openGamePlanPlayDiscussion" data-arg="${escapeHtml(discPlayId)}" title="View discussion">${communicationIcon("message-circle")}<span class="gp-disc-badge hidden"></span></button>`
    : "";
  const reorderBtns = allowReorder ? `
    <button class="gp-box-play-btn gp-box-play-up" aria-label="Move up"
      data-action="moveGamePlanPlayUp" data-arg="${escapeHtml(actionArg)}" title="Move up">${communicationIcon("arrow-up")}</button>
    <button class="gp-box-play-btn gp-box-play-down" aria-label="Move down"
      data-action="moveGamePlanPlayDown" data-arg="${escapeHtml(actionArg)}" title="Move down">${communicationIcon("arrow-down")}</button>` : "";
  const flagBtns = `
    <button class="gp-box-play-flag gp-box-play-flag-wb${wbOn ? " is-on" : ""}"
      role="checkbox" aria-checked="${wbOn ? "true" : "false"}" aria-label="Send to wristband"
      data-action="toggleGamePlanPlayFlag" data-arg="${escapeHtml(_gpBuildBoxPlayArg(boxId, sig, stableRawIdx, { flag: "wb" }))}"
      title="Mark for wristband">${communicationIcon("device-watch")}</button>
    <button class="gp-box-play-flag gp-box-play-flag-jv${jvOn ? " is-on" : ""}"
      role="checkbox" aria-checked="${jvOn ? "true" : "false"}" aria-label="JV / freshmen play"
      data-action="toggleGamePlanPlayFlag" data-arg="${escapeHtml(_gpBuildBoxPlayArg(boxId, sig, stableRawIdx, { flag: "jv" }))}"
      title="Mark as JV / freshmen play">${communicationIcon("users")}</button>`;
  return `
    <div class="gp-box-play${isSpotlit ? " is-spotlit" : ""}${flagClasses}" draggable="true"
         data-box-id="${escapeHtml(boxId)}"
         data-sig="${escapeHtml(sig)}"
         data-idx="${idx}"
         data-raw-idx="${stableRawIdx === null ? "" : stableRawIdx}"${discAttr}>
      <span class="gp-box-play-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
      <div class="gp-box-play-body">
        <div class="gp-box-play-call">${callHtml}${matchupBadges}${sourceStatusBadge}</div>
        ${meta || scoutBadge || variantControl ? `<div class="gp-box-play-meta">${variantControl || (meta ? escapeHtml(meta) : "")}${addVariantsControl}${scoutBadge}</div>` : ""}
      </div>
      <div class="gp-box-play-actions">
        <button type="button" class="gp-box-play-tablet-menu" aria-label="Actions for this play"
          data-action="openGamePlanPlayActionMenu" data-arg="${escapeHtml(actionArg)}" title="Actions for this play">${communicationIcon("dots")}<span class="gp-phone-actions-label">Actions</span></button>
        ${discBtn}
        ${flagBtns}
        ${reorderBtns}
        <button class="gp-box-play-btn" aria-label="Move to another box"
          data-action="moveGamePlanPlay" data-arg="${escapeHtml(actionArg)}" title="Move to…">${communicationIcon("arrows-exchange")}</button>
        <button class="gp-box-play-remove" aria-label="Remove from box"
          data-action="removeFromGamePlanBox"
          data-arg="${escapeHtml(actionArg)}" title="Remove">${communicationIcon("x")}</button>
      </div>
    </div>`;
}

function _gpMatchupBadges(play) {
  if (!play) return "";
  const parts = [];
  if (play.goodVsMan) parts.push(`<span class="gp-matchup-badge" title="Good vs. Man">✅</span>`);
  if (play.goodVsBear) parts.push(`<span class="gp-matchup-badge" title="Good vs. Bear">🐻</span>`);
  if (play.goodVsOkie) parts.push(`<span class="gp-matchup-badge" title="Good vs. Okie">🤠</span>`);
  return parts.length ? ` <span class="gp-matchup-badges">${parts.join("")}</span>` : "";
}

// #117-119: Scout source badge — shows if GP play is scout-recommended + why
function _gpScoutBadge(play, ctx) {
  const rec = ctx?.scoutByPlay?.get(resolveWorkflowPlay(play));
  if (!rec) return "";
  const reasons = Array.isArray(rec.reasons) && rec.reasons.length > 0 ? rec.reasons : [];
  // Confidence: 3 = all 3 factors, 2 = 2 factors, 1 = 1 factor
  const conf = reasons.length >= 3 ? "high" : reasons.length === 2 ? "med" : "low";
  const tip = [rec.sample, ...rec.evidence].join(" · ");
  return `<span class="gp-scout-badge gp-scout-${conf}" title="${escapeHtml(tip)}">${communicationIcon("search")}${reasons.length > 0 ? " " + escapeHtml(reasons[0]) : "<span class='sr-only'>Scout recommended</span>"}</span>`;
}

/* Sort helpers for per-box sort modes.
 * mode may be a single string (one field) or an array of field names for
 * tiered sorting (primary, secondary, tertiary, ...). */
function _gpSortedBoxList(list, mode) {
  if (!Array.isArray(list)) return list;
  const tiers = Array.isArray(mode)
    ? mode.filter((m) => m && m !== "manual")
    : (mode && mode !== "manual" ? [mode] : []);
  if (tiers.length === 0) return list;
  const hashRank = (h) => {
    const n = (_gpNormalizeHashLabel(h) || "").toString();
    if (n === "Left") return "1";
    if (n === "Middle") return "2";
    if (n === "Right") return "3";
    return "9";
  };
  const distRank = (d) => {
    const s = _gpFilterNorm(d);
    if (s.startsWith("short")) return "1";
    if (s.startsWith("med")) return "2";
    if (s.startsWith("long")) return "3";
    return "9";
  };
  const getField = (p, m) => {
    if (m === "type") return p.type || "";
    if (m === "formation") return p.formation || "";
    if (m === "personnel") return p.personnel || "";
    if (m === "basePlay") return p.basePlay || p.play || "";
    if (m === "hash") return hashRank(p.preferredHash);
    if (m === "down") return String(p.preferredDown || "9");
    if (m === "distance") return distRank(p.preferredDistance);
    if (m === "situation") return p.preferredSituation || "";
    if (m === "field") return p.preferredFieldPosition || "";
    if (m === "play") return p.play || "";
    return "";
  };
  // Keep the original assignments so rendered rows and moves retain their
  // underlying identity. Compare the same personnel and formation as the chips.
  const display = new Map(list.map((play) => {
    const chip = _gpBoxDisplayPlay(play);
    const source = _gpDraftSource(play);
    if (!source) return [play, chip];
    const fields = { ...chip, type: source.type, basePlay: source.basePlay };
    for (const field of Object.keys(PLAY_PREFERENCES)) fields[field] = source[field];
    return [play, fields];
  }));
  return list.slice().sort((a, b) => {
    for (const m of tiers) {
      const av = String(getField(display.get(a), m)).trim();
      const bv = String(getField(display.get(b), m)).trim();
      const cmp = av.localeCompare(bv, undefined, { numeric: true });
      if (cmp !== 0) return cmp;
    }
    return 0;
  });
}

function _gpAdvancedFilterCount() {
  const f = _gpFilters;
  const keys = typeof GP_ADVANCED_FILTER_KEYS !== "undefined"
    ? GP_ADVANCED_FILTER_KEYS
    : [
      "basePlay", "tempo", "preferredDown", "preferredDistance",
      "preferredSituation", "preferredFieldPosition",
      "onlyOpponentTagged", "filterBoxes",
    ];
  return keys.reduce((total, key) => total + (f[key] ? 1 : 0), 0);
}

// The board redraw replaces the controls. Resolve them after that frame so
// new filter chips and a shorter rail cannot hide the control just used.
function revealGamePlanFilterAfterRender(id, contentSelector = "") {
  requestAnimationFrame(() => {
    const control = document.getElementById(id);
    if (!control || !control.getClientRects().length) return;
    const content = contentSelector && document.querySelector(contentSelector);
    revealFilterControls(control, content || control);
  });
}

function toggleGamePlanAdvancedFilters() {
  _gpFilters.showAdvanced = !_gpFilters.showAdvanced;
  requestRenderGamePlan();
  revealGamePlanFilterAfterRender("gpAdvancedFiltersToggle", "#gpLibraryFilters .gp-toolbar-advanced");
}

function toggleGamePlanFilters() {
  _gpFilters.showFilters = !_gpFilters.showFilters;
  requestRenderGamePlan();
  revealGamePlanFilterAfterRender("gpLibraryFilterToggle", "#gpLibraryFilters");
}

// Total active filters (for the Filters button badge). Counts search, play
// type(s), formation, personnel, matchup chips, hide-drafted, plus advanced.
function _gpActiveFilterCount() {
  const f = _gpFilters;
  let n = 0;
  if (f.search && f.search.trim()) n += 1;
  if (Array.isArray(f.type) && f.type.length) n += f.type.length;
  if (f.formation) n += 1;
  if (Array.isArray(f.personnel) && f.personnel.length) n += f.personnel.length;
  if (f.goodVsMan) n += 1;
  if (f.goodVsBear) n += 1;
  if (f.goodVsOkie) n += 1;
  if (f.hideAssigned) n += 1;
  n += _gpAdvancedFilterCount();
  return n;
}

// Phone-only Bulk Actions are a true blocking layer rather than a piece of
// Game Plan's frequently replaced board DOM.  The inline bulk bar remains the
// desktop/tablet control; this portal only exists at the phone breakpoint.
let _gpBulkSheetCloseTimer = null;

function _gpIsPhoneBulkSheetViewport() {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(max-width: 640px)").matches;
  }
  return Number(window.innerWidth) <= 640;
}

function _gpBulkSheetMarkup() {
  return `
    <section class="gp-bulk-sheet" role="dialog" aria-modal="true" aria-labelledby="gpBulkSheetTitle">
      <div class="gp-bulk-sheet-header">
        <h2 id="gpBulkSheetTitle">Bulk Actions</h2>
        <button type="button" class="btn btn-ghost gp-bulk-close" data-action="closeGamePlanBulkSheet"
          data-layer-close aria-label="Close bulk actions" title="Close bulk actions">✕</button>
      </div>
      <div class="gp-bulk-sheet-body">
        <button class="btn btn-secondary" data-action="gpSelectAllVisible" title="Check every play matching current filters">${communicationIcon("checks")} All visible</button>
        <button class="btn btn-secondary" data-action="gpClearLibrarySelection" title="Uncheck all">▢ None</button>
        <button class="btn btn-secondary" data-action="gpInvertVisibleSelection" title="Invert selection within visible">⇄ Invert</button>
        <button class="btn" data-action="assignSelectedToGamePlanBox" ${_gpSelected.size ? "" : "disabled"}>${communicationIcon("plus")} Add selected to…</button>
        <button class="btn" data-action="gpAddAllVisibleToBox" title="Add every visible play to a box you pick">${communicationIcon("plus")} Add all visible to…</button>
      </div>
    </section>`;
}

function _gpSetBulkSheetTriggerExpanded(isOpen) {
  document.querySelectorAll(".gp-bulk-trigger").forEach((trigger) => {
    trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });
}

function _gpGetBulkSheetReturnTarget(overlay) {
  const original = overlay?._gpBulkSheetReturnFocus;
  if (original?.isConnected) return original;
  return document.getElementById("gpBulkSheetTrigger");
}

function openGamePlanBulkSheet() {
  if (!_gpIsPhoneBulkSheetViewport()) {
    closeGamePlanBulkSheet({ returnFocus: false, immediate: true });
    return false;
  }

  const existing = document.getElementById("gpBulkSheetOverlay");
  if (_gpShowBulkSheet && existing?.dataset.layerOpen === "true") return true;

  const active = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  const trigger = active?.matches(".gp-bulk-trigger")
    ? active
    : document.getElementById("gpBulkSheetTrigger") || active;
  const overlay = existing || document.createElement("div");
  overlay.id = "gpBulkSheetOverlay";
  overlay.className = "gp-bulk-sheet-overlay";
  overlay.setAttribute("aria-hidden", "false");
  overlay.innerHTML = _gpBulkSheetMarkup();
  overlay._gpBulkSheetReturnFocus = trigger || null;
  if (!overlay.parentElement) document.body.appendChild(overlay);

  if (overlay.dataset.gpBulkSheetBackdropBound !== "true") {
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeGamePlanBulkSheet();
    });
    overlay.dataset.gpBulkSheetBackdropBound = "true";
  }

  window.clearTimeout(_gpBulkSheetCloseTimer);
  _gpShowBulkSheet = true;
  overlay.classList.add("visible");
  _gpSetBulkSheetTriggerExpanded(true);

  const closeButton = overlay.querySelector(".gp-bulk-close");
  const scrollBody = overlay.querySelector(".gp-bulk-sheet-body");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "gp-bulk-sheet",
      // The Add-all flow opens the existing shared list picker above this
      // sheet. Keeping both layers nonexclusive preserves that nested path.
      exclusive: false,
      blocking: true,
      safeArea: true,
      scrollElement: scrollBody || overlay,
      initialFocus: closeButton || overlay,
      onEscape: () => closeGamePlanBulkSheet(),
      returnFocus: trigger || true,
    });
  } else {
    overlay.classList.add("app-layer-active", "app-layer-safe-area");
    if (typeof trapFocus === "function") trapFocus(overlay);
    closeButton?.focus({ preventScroll: true });
  }
  return true;
}

function closeGamePlanBulkSheet(options = {}) {
  const overlay = document.getElementById("gpBulkSheetOverlay");
  _gpShowBulkSheet = false;
  _gpSetBulkSheetTriggerExpanded(false);
  if (!overlay) return false;

  const returnTarget = options.returnFocus === false
    ? null
    : _gpGetBulkSheetReturnTarget(overlay);
  if (typeof closeLayer === "function") {
    closeLayer("gp-bulk-sheet", { returnFocus: options.returnFocus !== false });
  }
  overlay.classList.remove("visible", "app-layer-active", "app-layer-safe-area");
  overlay.setAttribute("aria-hidden", "true");

  // A bulk action can re-render the Game Plan root while the sheet stays
  // open. LayerManager keeps the original trigger, so provide the current
  // stable trigger as a fallback when that old node has been replaced.
  if (returnTarget?.isConnected && document.activeElement !== returnTarget) {
    try { returnTarget.focus({ preventScroll: true }); } catch (_error) { returnTarget.focus(); }
  }

  window.clearTimeout(_gpBulkSheetCloseTimer);
  if (options.immediate) {
    overlay.remove();
  } else {
    _gpBulkSheetCloseTimer = window.setTimeout(() => {
      if (!overlay.classList.contains("visible")) overlay.remove();
    }, 180);
  }
  return true;
}

// Kept as a compatibility surface for old local sessions or bookmarks. New
// controls intentionally use explicit open/close actions so their lifecycle
// cannot desynchronize after a board render.
function toggleGamePlanBulkSheet() {
  return _gpShowBulkSheet ? closeGamePlanBulkSheet() : openGamePlanBulkSheet();
}

function syncGamePlanBulkSheetForViewport() {
  if (!_gpShowBulkSheet) return;
  if (!_gpIsPhoneBulkSheetViewport()) {
    closeGamePlanBulkSheet({ returnFocus: false, immediate: true });
    return;
  }
  const addSelected = document.querySelector('#gpBulkSheetOverlay [data-action="assignSelectedToGamePlanBox"]');
  if (addSelected) addSelected.disabled = _gpSelected.size === 0;
}

if (typeof window !== "undefined") {
  window.addEventListener("resize", syncGamePlanBulkSheetForViewport, { passive: true });
}

/* -------------------------------------------------------------------------
   Active filter chips
   ------------------------------------------------------------------------- */

const _GP_CHIP_LABELS = {
  search: { icon: "search", label: (v) => `“${v}”` },
  type: { icon: "tag", label: () => _gpFormatChipMultiLabel("type") },
  formation: { icon: "layout-grid", label: (v) => v },
  personnel: { icon: "users", label: () => _gpFormatChipMultiLabel("personnel") },
  basePlay: { icon: "books", label: (v) => `Base Play · ${v}` },
  ...Object.fromEntries(PLAY_GROUP_FIELDS.map(({ key, label }) =>
    [key, { icon: "tag", label: (v) => `${label} · ${v}` }])),
  tempo: { icon: "clock", label: (v) => v },
  preferredDown: { icon: "hash", label: (v) => `Down ${v}` },
  preferredDistance: { icon: "ruler", label: (v) => v },
  preferredSituation: { icon: "clipboard-list", label: (v) => v },
  preferredFieldPosition: { icon: "pin", label: (v) => v },
  preferredHash: { icon: "hash", label: (v) => `Hash ${v}` },
  formTag1: { abbreviation: "F1", label: (v) => v },
  formTag2: { abbreviation: "F2", label: (v) => v },
  under: { abbreviation: "UC", label: (v) => v },
  back: { abbreviation: "B", label: (v) => v },
  shift: { icon: "arrows-exchange", label: (v) => v },
  motion: { icon: "arrow-right", label: (v) => v },
  protection: { abbreviation: "P", label: (v) => v },
  lineCall: { abbreviation: "OL", label: (v) => v },
  playName: { icon: "player-play", label: (v) => `Play: ${v}` },
  playTag1: { abbreviation: "T1", label: (v) => v },
  playTag2: { abbreviation: "T2", label: (v) => v },
  oneWord: { abbreviation: "1W", label: (v) => v },
  practiceFront: { abbreviation: "FR", label: (v) => v },
  practiceDefense: { abbreviation: "D", label: (v) => v },
  practiceCoverage: { abbreviation: "CV", label: (v) => v },
  practiceBlitz: { abbreviation: "BL", label: (v) => v },
  practiceStunt: { abbreviation: "ST", label: (v) => v },
  keyPlayer: { abbreviation: "KP", label: (v) => v },
  keyPlayerName: { icon: "users", label: (v) => v },
  constraint: { icon: "link", label: (v) => v },
  hitChart: { icon: "target", label: (v) => v },
  deadVs: { icon: "alert-triangle", label: (v) => `Dead vs: ${v}` },
  opponent: { abbreviation: "OP", label: (v) => v },
  notes: { icon: "file-pencil", label: (v) => `Notes: ${v}` },
  onlyOpponentTagged: { icon: "target", label: () => "Opponent-tagged" },
  hideAssigned: { icon: "eye-off", label: () => "Hide drafted" },
  filterBoxes: { icon: "filter", label: () => "Filter buckets" },
  goodVsMan: { icon: "shield-check", label: () => "vs. Man" },
  goodVsBear: { icon: "shield-check", label: () => "vs. Bear" },
  goodVsOkie: { icon: "shield-check", label: () => "vs. Okie" },
};

function _gpRenderFilterChips() {
  const f = _gpFilters;
  const chips = [];
  Object.keys(_GP_CHIP_LABELS).forEach((k) => {
    const v = f[k];
    const hasValue = typeof _gpFilterHasValue === "function"
      ? _gpFilterHasValue(v)
      : Boolean(v);
    if (!hasValue) return;
    const cfg = _GP_CHIP_LABELS[k];
    chips.push(`
      <button class="gp-chip" data-action="clearGamePlanFilterField" data-arg="${escapeHtml(k)}"
        title="Clear this filter">
        <span class="gp-chip-icon">${cfg.icon ? communicationIcon(cfg.icon) : escapeHtml(cfg.abbreviation)}</span>
        <span class="gp-chip-label">${escapeHtml(cfg.label(v))}</span>
        <span class="gp-chip-x">${communicationIcon("x")}</span>
      </button>`);
  });
  if (chips.length === 0) return "";
  return `
    <div class="gp-chip-bar">
      <span class="gp-chip-bar-label">Filters:</span>
      ${chips.join("")}
      <button class="gp-chip gp-chip-clear" data-action="clearGamePlanFilters" title="Clear all filters">
        <span class="gp-chip-x">${communicationIcon("x")}</span> Clear all
      </button>
    </div>`;
}

function clearGamePlanFilterField(field) {
  if (!field) return;
  if (!(field in _gpFilters)) return;
  if (typeof _gpFilters[field] === "boolean") _gpFilters[field] = false;
  else if (Array.isArray(_gpFilters[field])) _gpFilters[field] = [];
  else _gpFilters[field] = "";
  requestRenderGamePlan();
}

/* -------------------------------------------------------------------------
   Distribution stat strip + scoreboard
   ------------------------------------------------------------------------- */

function _gpAllDraftedPlays(board) {
  const out = [];
  Object.entries(board.assignments || {}).forEach(([boxId, arr]) => {
    if (boxId === GP_HOLDING_ID) return; // exclude holding from distribution
    (arr || []).forEach((p) => out.push(p));
  });
  return out;
}

// Placement counts stay local to the board. Coverage and type mix count each
// linked editor call once across buckets and approved personnel versions.
function _gpDraftAnswers(copies) {
  return [...new Set(copies.map(_gpDraftSource).filter(Boolean))];
}

function _gpDraftSource(copy) {
  const source = resolveWorkflowPlay(copy);
  if (!source) return null;
  const variant = _gpAssignmentVariantId(copy);
  return variant === "base" || getPlayPersonnelVariant(source, variant) ? source : null;
}

function _gpRenderDistributionStrip(board, draftedPlays) {
  const drafted = Array.isArray(draftedPlays)
    ? draftedPlays
    : _gpDraftAnswers(_gpAllDraftedPlays(board));
  if (drafted.length === 0) return "";
  const buckets = {
    Run: 0, Pass: 0, Screen: 0, Quick: 0, "Play Action": 0,
    RPO: 0, "Run Option": 0, Movement: 0,
  };
  drafted.forEach((p) => {
    const t = canonicalPlayType(p.type) || "Other";
    if (t in buckets) buckets[t] += 1;
    else buckets[t] = (buckets[t] || 0) + 1;
  });
  const segs = Object.entries(buckets)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => {
      const pct = (count / drafted.length) * 100;
      const accent = GP_BOX_ACCENTS[name] || "var(--color-text-muted)";
      return `
        <span class="gp-dist-seg" style="flex:${count} 0 0;background:${accent}"
          title="${escapeHtml(name)}: ${count} (${pct.toFixed(0)}%)">
          <span class="gp-dist-seg-label">${escapeHtml(name)} ${pct.toFixed(0)}%</span>
        </span>`;
    });
  return `<div class="gp-dist-strip" title="Current type mix across distinct linked calls outside Holding">${segs.join("")}</div>`;
}

function _gpRenderScoreboard(board, draftedPlays) {
  const drafted = Array.isArray(draftedPlays)
    ? draftedPlays
    : _gpDraftAnswers(_gpAllDraftedPlays(board));
  const spot = _gpFilters.spotlight;
  // Desktop: keep the scoreboard open as a thin, always-visible bar.
  const scoreboardOpen = document.body?.classList.contains("is-mobile-screen")
    ? ""
    : " open";
  const tiles = GP_COVERAGE_SCENARIOS.map((s) => {
    const count = drafted.filter(s.match).length;
    let status = "ok";
    if (count === 0) status = "empty";
    else if (count <= 2) status = "warn";
    const isActive = spot && spot.kind === "scenario" && spot.id === s.id;
    return `
      <button type="button" class="gp-score-tile gp-score-${status}${isActive ? " is-active" : ""}" aria-pressed="${Boolean(isActive)}"
        data-action="applyGamePlanScenario" data-arg="${escapeHtml(s.id)}"
        title="Preferred situation · ${count} distinct linked Playbook calls outside Holding. Filter the library and highlight matches without assigning plays.">
        <span class="gp-score-label">${escapeHtml(s.label)}</span>
        <span class="gp-score-count">${count}</span>
      </button>`;
  }).join("");
  return `
    <details class="gp-scoreboard"${scoreboardOpen}>
      <summary>${communicationIcon("clipboard-list")} Coverage</summary>
      <div class="gp-score-grid">${tiles}</div>
    </details>`;
}

function _gpMediaStatusForPlay(play) {
  const hasLocalDiagram = Boolean(
    play &&
    window.playImages &&
    typeof window.playImages.hasForPlay === "function" &&
    window.playImages.hasForPlay(play)
  );
  const remoteDiagram = window.playImages &&
    typeof window.playImages.getCachedRemoteManifestForPlay === "function"
    ? window.playImages.getCachedRemoteManifestForPlay(play)
    : null;
  return {
    // A canonical R2 pointer is just as player-ready as a local IndexedDB
    // cache only while its immutable object exists. A dangling pointer is
    // definitive player-media failure, even when this coach still has a
    // browser-local authoring blob.
    hasDiagram: Boolean(
      remoteDiagram?.available !== false &&
      (hasLocalDiagram || remoteDiagram?.published),
    ),
    hasVideo: Boolean(
      play &&
      window.playClips &&
      typeof window.playClips.hasForPlay === "function" &&
      window.playClips.hasForPlay(play)
    ),
  };
}

function _gpMediaManifestScopeKey(playsToCheck) {
  return (playsToCheck || [])
    .map((play) => {
      if (typeof getPlayMediaId === "function") return getPlayMediaId(play);
      return _gpPlaySignature(play);
    })
    .filter(Boolean)
    .sort()
    .join("|");
}

function _gpWarmMediaCompletionRemote(draftedPlays) {
  const playImages = window.playImages;
  if (
    !playImages ||
    typeof playImages.checkRemoteForPlays !== "function" ||
    typeof playImages.getCachedRemoteManifestForPlay !== "function"
  ) return;

  const unknownRemotePlays = _gpUniqueDraftedPlays(draftedPlays).filter((play) => {
    return !playImages.getCachedRemoteManifestForPlay(play);
  });
  if (unknownRemotePlays.length === 0) return;

  const scope = _gpMediaManifestScopeKey(unknownRemotePlays);
  const now = Date.now();
  if (
    _gpMediaManifestWarmPending ||
    (scope === _gpMediaManifestWarmScope && now - _gpMediaManifestWarmAt < GP_MEDIA_MANIFEST_RETRY_MS)
  ) return;

  _gpMediaManifestWarmPending = true;
  _gpMediaManifestWarmScope = scope;
  _gpMediaManifestWarmAt = now;
  playImages.checkRemoteForPlays(unknownRemotePlays)
    .then(() => {
      // The batch result is cached by play-images.js. Re-render once so the
      // score uses those verified pointers; no image blobs are fetched here.
      if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
    })
    .catch(() => {
      // The existing local score remains useful offline. The cache/retry
      // policy above prevents a failed network from causing a render loop.
    })
    .finally(() => {
      _gpMediaManifestWarmPending = false;
    });
}

function _gpUniqueDraftedPlays(drafted) {
  const unique = new Map();
  (drafted || []).forEach((play) => {
    if (!play || typeof play !== "object") return;
    const sig = _gpPlaySignature(play) || JSON.stringify([
      play.personnel || "",
      play.formation || "",
      play.play || "",
      play.basePlay || "",
    ]);
    if (!unique.has(sig)) unique.set(sig, play);
  });
  return [...unique.values()];
}

function _gpRenderMediaCompletionScore(board, draftedPlays) {
  const drafted = Array.isArray(draftedPlays)
    ? draftedPlays
    : _gpAllDraftedPlays(board);
  const uniquePlays = _gpUniqueDraftedPlays(drafted);
  const total = uniquePlays.length;
  const media = uniquePlays.reduce(
    (acc, play) => {
      const status = _gpMediaStatusForPlay(play);
      if (status.hasDiagram) acc.diagrams += 1;
      if (status.hasVideo) acc.videos += 1;
      if (status.hasDiagram && status.hasVideo) acc.shown += 1;
      return acc;
    },
    { diagrams: 0, videos: 0, shown: 0 },
  );
  const diagramPct = total ? media.diagrams / total : 0;
  const videoPct = total ? media.videos / total : 0;
  const score = total ? Math.round((diagramPct * 85) + (videoPct * 15)) : 0;
  const status = score >= 85 ? "ok" : score >= 60 ? "warn" : "empty";
  const scoreboardOpen = document.body?.classList.contains("is-mobile-screen")
    ? ""
    : " open";
  const summaryText = total
    ? `Diagrams ${score}`
    : "Diagrams";
  return `
    <details class="gp-scoreboard gp-media-scoreboard"${scoreboardOpen}
      title="Completion uses unique drafted plays and verified Cloudflare-published diagrams; videos add bonus credit.">
      <summary>${communicationIcon("photo")} ${summaryText}</summary>
      <div class="gp-score-grid gp-media-score-grid">
        <div class="gp-score-tile gp-score-${status} gp-score-media-total"
          title="Completion score: diagrams are 85% of the score, videos add a 15% bonus.">
          <span class="gp-score-label">Media Score</span>
          <span class="gp-score-count">${score}</span>
        </div>
        <div class="gp-score-tile ${media.diagrams === total && total ? "gp-score-ok" : media.diagrams ? "gp-score-warn" : "gp-score-empty"}"
          title="${media.diagrams} of ${total} unique drafted plays have a local or verified Cloudflare-published diagram.">
          <span class="gp-score-label">Diagrams</span>
          <span class="gp-score-count">${media.diagrams}/${total}</span>
        </div>
        <div class="gp-score-tile ${media.videos ? "gp-score-ok" : "gp-score-empty"}"
          title="${media.videos} of ${total} unique drafted plays have video clips.">
          <span class="gp-score-label">Video Bonus</span>
          <span class="gp-score-count">${media.videos}</span>
        </div>
        <div class="gp-score-tile ${media.shown ? "gp-score-ok" : "gp-score-empty"}"
          title="${media.shown} unique drafted plays have both a diagram and a video clip.">
          <span class="gp-score-label">Shown</span>
          <span class="gp-score-count">${media.shown}</span>
        </div>
      </div>
    </details>`;
}

function toggleGamePlanScenarioScope() {
  const spot = _gpFilters.spotlight;
  if (spot?.kind !== "scenario") return;
  spot.libraryOnly = !spot.libraryOnly;
  _gpSelected.clear();
  renderGamePlan();
  if (document.getElementById("gpLibraryPane")?.getAttribute("aria-hidden") === "true") {
    toggleGamePlanLibraryRail();
  }
  document.querySelector('[data-action="toggleGamePlanScenarioScope"]')?.focus({ preventScroll: true });
}

function applyGamePlanScenario(id) {
  const sc = GP_COVERAGE_SCENARIOS.find((s) => s.id === id);
  if (!sc) return;
  const alreadyActive = _gpFilters.spotlight
    && _gpFilters.spotlight.kind === "scenario"
    && _gpFilters.spotlight.id === id;
  _gpResetSpotlightFilters();
  if (!alreadyActive) {
    _gpSelected.clear();
    _gpFilters.hideAssigned = false;
    // Apply: set library filters AND turn on spotlight to highlight matching boxes/plays.
    Object.entries(sc.filters).forEach(([k, v]) => { _gpFilters[k] = v; });
    _gpFilters.showAdvanced = true;
    _gpFilters.spotlight = { kind: "scenario", id };
  }
  requestRenderGamePlan();
}

/* -------------------------------------------------------------------------
   Box jump pill bar
   ------------------------------------------------------------------------- */

function _gpRenderJumpPills(allBoxes, board) {
  const pills = allBoxes.map((b) => {
    const list = board.assignments[b.id] || [];
    const target = Number(board.targets && board.targets[b.id]) || 0;
    const accent = GP_BOX_ACCENTS[b.id] || "";
    const accentStyle = accent ? `style="--gp-box-accent:${accent}"` : "";
    const status = target > 0 && list.length >= target ? " is-met" : "";
    return `
      <button class="gp-jump-pill${status}" ${accentStyle}
        data-action="jumpToGamePlanBox" data-arg="${escapeHtml(b.id)}"
        title="Jump to ${escapeHtml(b.label)}">
        <span class="gp-jump-pill-label">${escapeHtml(b.label)}</span>
        <span class="gp-jump-pill-count">${list.length}${target > 0 ? `/${target}` : ""}</span>
      </button>`;
  }).join("");
  return `<div class="gp-jump-bar" id="gpJumpBar">
    <button type="button" class="gp-phone-library btn btn-sm btn-secondary" data-action="openPlayLibrary"
      aria-label="Go to play library">${communicationIcon("search")}</button>${pills}</div>`;
}

function jumpToGamePlanBox(boxId) {
  if (!boxId) return;
  const el = document.querySelector(`.gp-box[data-box-id="${CSS.escape(boxId)}"]`);
  if (!el) return;
  // Wide layouts scroll the board independently. Phones scroll the page.
  const scrollArea = document.querySelector(".gp-board-scroll");
  const doScroll = (target) => {
    if (document.body.classList.contains("shell-phone") && scrollArea?.scrollHeight <= scrollArea?.clientHeight) {
      target.querySelector(".gp-box-title")?.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    } else if (scrollArea) {
      const areaRect = scrollArea.getBoundingClientRect();
      const elRect = target.getBoundingClientRect();
      const targetTop = scrollArea.scrollTop + (elRect.top - areaRect.top) - 12;
      scrollArea.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    }
    target.classList.add("gp-box-flash");
    setTimeout(() => target.classList.remove("gp-box-flash"), 900);
  };
  // If the box is collapsed, expand first so the user actually sees content
  if (el.classList.contains("is-collapsed")) {
    toggleGamePlanBoxCollapse(boxId);
    requestAnimationFrame(() => {
      const re = document.querySelector(`.gp-box[data-box-id="${CSS.escape(boxId)}"]`);
      if (re) doScroll(re);
    });
    return;
  }
  doScroll(el);
}

/* -------------------------------------------------------------------------
   Drag & Drop wiring (native HTML5 dnd) — DELEGATED
   ------------------------------------------------------------------------- */

// All drag listeners are attached ONCE at module init on document, in
// capture phase. Per-render attachment is fragile: a re-render between
// the user's mousedown and the browser's dragstart (e.g. a debounced
// search/filter, or a state autosave that re-renders) replaces the row
// element, so its dragstart listener never fires. Document-level
// delegation can never be lost mid-gesture.
