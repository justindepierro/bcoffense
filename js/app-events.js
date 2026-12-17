// ── Close all open dropdown menus ───────────────────────────────────
function _closeAllOpenMenus(exceptWrap, options) {
  // Close tool-menu-wraps
  document.querySelectorAll(".tool-menu-wrap.open").forEach((el) => {
    if (el === exceptWrap) return;
    if (el.hasAttribute("data-anchored") && typeof closeAnchoredMenu === "function") {
      closeAnchoredMenu(el, options);
    } else {
      el.classList.remove("open");
      const t = el.querySelector("[data-action='toggleParentOpen']");
      if (t) t.setAttribute("aria-expanded", "false");
    }
  });
  // Close more-tools-wraps
  document.querySelectorAll(".more-tools-wrap.open").forEach((el) => {
    if (el === exceptWrap) return;
    if (el.hasAttribute("data-anchored") && typeof closeAnchoredMenu === "function") {
      closeAnchoredMenu(el, options);
    } else {
      el.classList.remove("open");
    }
  });
}

function _getMenuWrapFromEventTarget(target) {
  const wrap = target.closest(".tool-menu-wrap, .more-tools-wrap");
  if (wrap) return wrap;
  const portaledMenu = target.closest(".tool-menu, .more-tools-menu");
  return portaledMenu?._anchoredWrap || null;
}

function _getActionFocusTrigger(element) {
  // The overflow action is hidden as soon as the menu closes.
  return element.closest(".header-overflow-menu")
    ? document.getElementById("headerOverflowToggle") || element
    : element;
}

// Shared dismissal order for the coach-facing control surfaces. Native
// dropdowns already close on click-away; this fills the gap for the floating
// panels that use the same toolbar language (Actions, Display, and drawers).
function dismissOpenCoachControlSurface() {
  if (document.querySelector(".tool-menu-wrap.open, .more-tools-wrap.open")) {
    _closeAllOpenMenus(null);
    return true;
  }

  if (document.getElementById("quickTools")?.classList.contains("open")) {
    if (typeof closeQuickToolsMenu === "function") closeQuickToolsMenu();
    return true;
  }

  const dismissiblePanels = [
    ["pageActionsSheet", "visible", "closePageActions"],
    ["playerPlaybookFilterOverlay", "visible", "closePlayerPlaybookFilters"],
    ["wbSettingsModal", "visible", "closeWbSettingsModal"],
    ["scriptDisplayOverlay", "visible", "closeScriptDisplayPanel"],
    ["helpOverlay", "visible", "closeHelpPanel"],
    ["csDisplayPanel", "visible", "closeDisplayPanel"],
    ["pbPrintPanel", "open", "togglePrintOptionsPanel"],
    ["pbCollectionsPanel", "open", "toggleCollectionsPanel"],
    ["scriptToolsDrawer", "open", "closeScriptToolsDrawer"],
    ["playersAdminOverlay", "visible", "closePlayersAdmin"],
    ["coachAccessOverlay", "visible", "closeCoachAccessManager"],
  ];
  for (const [id, openClass, closeAction] of dismissiblePanels) {
    const panel = document.getElementById(id);
    if (!panel?.classList.contains(openClass)) continue;
    if (typeof window[closeAction] === "function") window[closeAction]();
    return true;
  }

  return false;
}

document.addEventListener("click", (e) => {
  const insideWrap = _getMenuWrapFromEventTarget(e.target);
  if (!insideWrap) {
    // Preserve the focus established by the outside click.
    _closeAllOpenMenus(null, { returnFocus: false });
    return;
  }
  // Clicked inside a menu item (not the toggle button itself) — close that menu
  // Exception: menus with data-keep-open (e.g. Columns) stay open for checkbox interaction
  if (e.target.closest(".tool-menu:not([data-keep-open]), .more-tools-menu")) {
    _closeAllOpenMenus(null);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (dismissOpenCoachControlSurface()) event.preventDefault();
});

/* ── Delegated click handler ─────────────────────────────────────
 * Replaces all inline onclick= attributes in index.html.
 * Each interactive element uses data-action="fnName" (and optionally
 * data-arg / data-target) instead of inline JS.
 * ────────────────────────────────────────────────────────────────── */
const _ELEMENT_FNS = new Set([
  "chooseBackupFile",
  "exportBackup",
  "openStagedRestoreHistory",
  "pullCloudBackup",
  "openCloudSyncModal",
  "openRecoveryCenter",
  "reviewHeldLocalMedia",
  "openSeasonSetupPlan",
  "createNewSeason",
  "openPlayerLeaderboardDetail",
  "toggleFilterSection",
  "toggleCollapsiblePanel",
  "setHeaderColor",
  "setCardColor",
  "csPickerAddPlay",
  "toggleSirCollapse",
  "addSeparator",
  "insertPeriodFromTemplate",
  "openScriptPeriodManager",
  "openScriptPeriodCreatorFromManager",
  "quickPlayReadinessScriptScore",
  "quickPlayReadinessPlaybookScore",
  "quickPlayReadinessPresentationScore",
  "openPlayReadinessLogModal",
  "openPlayReadinessPresentationLogModal",
  "showPlayReadinessHistory",
  "showPlayReadinessPlaybookHistory",
  "showPlayReadinessPresentationHistory",
  "addNewPlay",
  "openPlayEditor",
  "openCoachQuizSourceRepair",
  "openQuizAssignmentDetails",
  "resendQuizAssignment",
  "archiveQuizAssignment",
  "openPlaybookClipViewer",
  "openPlaybookSignalSelector",
  "openPlaybookPresentation",
  "openPlayerPlaybookFilters",
  "openSelectedPlaybookPresentation",
  "openPlaybookTutorialViewer",
  "openScriptClipViewer",
  "openScriptSignalSelector",
  "openScriptTutorialViewer",
  "openScriptDiscussion",
  "scriptAskCoachQuestion",
  "togglePresentationDiscussion",
  "askPresentationQuestion",
  "openPlayPresentationClips",
  "openPlayPresentationSignals",
  "openPlayPresentationTutorials",
  "togglePlayPresentationSetup",
  "updatePlayReadinessReportScore",
  "deletePlayReadinessReport",
  "moveSortCriteria",
  "removeScheduleGame",
  "setScheduleActive",
  "continueToModule",
  "resumeCurrentWeek",
  "showGameWeekArchive",
  "generatePDF",
  "printPeriod",
  "openTendenciesPlayMenu",
  "openSignalComponent",
  "moveInstallItemUp",
  "moveInstallItemDown",
  "toggleIdentityCard",
  "openCallSheetCellMenu",
  "openCallSheetIndexPlayMenu",
  "openGamePlanPlayActionMenu",
  "assignSelectedToGamePlanBox",
  "gpAddAllVisibleToBox",
  "openGamePlanPlayDiscussion",
  "sendScriptToGamePlan",
  "sendScriptToCallSheet",
  "sendScriptToWristband",
  "bulkAddFilteredToWeek",
  "sendFilteredToScript",
  "sendFilteredToCallSheet",
  "clearScript",
  "saveCallSheetIndexCardToLibrary",
  "previewCurrentCallSheetIndexCard",
  "openCallSheetIndexCardPrintModal",
  "openPlayersAdmin",
  "openPrintStudio",
  "refreshAppData",
  "toggleHelpPanel",
  "openAboutBCOffense",
  "openBCOffenseTerms",
  "openAccountSecurity",
  "openCoachAccessManager",
  "openQuestionInbox",
  "openNotifDrawer",
  "toggleNotifDrawer",
  "openTeamAnnouncementComposer",
  "openPlayerNotificationSettings",
  "openDiscModerationQueue",
  "openTeamStream",
  "openTeamStreamComposer",
  "openTeamStreamCreateItem",
  "openTeamStreamPostEditor",
  "openTeamStreamEventEditor",
  "duplicateTeamStreamPost",
  "openTeamStreamReminders",
  "handleTeamEventRsvp",
  "handleTeamPostAcknowledgment",
  "handleTeamPlayReview",
  "handleTeamPoll",
  "teamStreamFormatAction",
  "sharePlayToBulletin",
  "shareCollectionToBulletin",
  "shareSavedPracticeToBulletin",
  "openTeamStreamPost",
  "openTeamStreamSearchResult",
  "copyTeamStreamLink",
  "toggleTeamStreamSaved",
  "openTeamStreamConversationPreference",
  "openTeamStreamThread",
  "openTeamStreamPresentation",
  "playTeamStreamTutorial",
  "retryTeamStreamPost",
  "toggleTeamStreamReactionPicker",
  "selectTeamStreamReaction",
  "toggleTeamStreamEmoji",
  "insertTeamStreamEmoji",
  // Discussion actions (need both arg + element)
  "submitDiscPost",
  "deleteDiscPost",
  "loadMoreDiscussion",
  "submitDiscReply",
  "discInsertComposerLineBreak",
  "loadMoreDiscReplies",
  "setDiscFilter",
  "setDiscQCategory",
  "openDiscReplyComposer",
  "closeDiscReplyComposer",
  "startEditPost",
  "toggleDiscReaction",
  "openDiscReactionPicker",
  "selectDiscReaction",
  "resolveDiscPost",
  "markDiscPostOfficial",
  "openDiscReactionBreakdown",
  "toggleDiscThreadLock",
  "discAskCoachQuestion",
  "switchDiscComposerType",
  "retryDiscussion",
  "discOpenMarkup",
  "openDiscAttachmentViewer",
  "discRemovePendingAttachment",
  "discRetryAttachmentUpload",
  "pportEditOutgoing",
  "pportSaveOutgoing",
  "pportCancelOutgoingEdit",
]);
const _BOOL_FNS = new Set(["toggleAllPbPrintOptions", "csSelectAllFields"]);

function _getPlaybookActionIndex(el) {
  if (!el || !el.dataset) return NaN;
  const raw =
    el.dataset.idx ??
    el.dataset.arg ??
    el.closest("[data-idx]")?.dataset.idx ??
    el.closest("[data-arg]")?.dataset.arg;
  return parseInt(raw, 10);
}

const ACTION_TRACE_ACTIONS = new Set([
  "loadPublishedPlayerScript",
  "presentPublishedPlayerScript",
  "openPlayerCurrentScriptPresentation",
  "openScriptPresentation",
  "openPlaybookPresentation",
  "openSelectedPlaybookPresentation",
  "showTab",
  "startClassicWristband",
  "startPlayerWristband",
]);

function isAppActionFullTraceEnabled() {
  try {
    return window.BC_ACTION_TRACE === true || localStorage.getItem("bcActionTrace") === "1";
  } catch (_err) {
    return window.BC_ACTION_TRACE === true;
  }
}

function getAppActionHitDiagnostics(element) {
  if (!(element instanceof Element)) return {};
  const rect = element.getBoundingClientRect();
  const width = window.innerWidth || document.documentElement.clientWidth || 0;
  const height = window.innerHeight || document.documentElement.clientHeight || 0;
  const centerX = Math.max(0, Math.min(width - 1, rect.left + rect.width / 2));
  const centerY = Math.max(0, Math.min(height - 1, rect.top + rect.height / 2));
  const topElement =
    width > 0 && height > 0 ? document.elementFromPoint(centerX, centerY) : null;
  const computed = window.getComputedStyle(element);
  return {
    actionRect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    actionStyle: {
      display: computed.display,
      visibility: computed.visibility,
      pointerEvents: computed.pointerEvents,
      opacity: computed.opacity,
    },
    topElement: topElement
      ? {
        tag: topElement.tagName.toLowerCase(),
        id: topElement.id || "",
        action: topElement.closest("[data-action]")?.dataset.action || "",
        className: String(topElement.className || "").slice(0, 120),
        receivesPoint:
          topElement === element ||
          element.contains(topElement) ||
          topElement.closest("[data-action]") === element,
      }
      : null,
    hitStack: getAppElementsFromPointDiagnostics(centerX, centerY),
  };
}

function getAppActionTracePayload(el, extra = {}) {
  const element = el instanceof Element ? el : null;
  const includeHitDiagnostics =
    extra.includeHitDiagnostics || isAppActionFullTraceEnabled();
  return {
    action: element?.dataset?.action || "",
    arg: element?.dataset?.arg,
    idx: element?.dataset?.idx,
    sid: element?.dataset?.sid,
    id: element?.id || "",
    className: element?.className || "",
    text: String(element?.textContent || "").trim().slice(0, 80),
    disabled: Boolean(element?.disabled),
    hidden: Boolean(element?.hidden),
    authRole: document.body?.dataset.authRole || "",
    activeTab:
      typeof currentActiveTab !== "undefined"
        ? currentActiveTab
        : document.body?.dataset.activeTab || "",
    ...(includeHitDiagnostics ? getAppActionHitDiagnostics(element) : {}),
    ...extra,
  };
}

function shouldTraceAppAction(action) {
  if (isAppActionFullTraceEnabled()) return true;
  try {
    const targeted = Array.isArray(window.BC_ACTION_TRACE_ACTIONS)
      ? window.BC_ACTION_TRACE_ACTIONS
      : [];
    return targeted.includes(action);
  } catch (_err) {
    return false;
  }
}

function traceAppAction(phase, elOrPayload, extra = {}, level = "info") {
  const payload =
    elOrPayload instanceof Element
      ? getAppActionTracePayload(elOrPayload, extra)
      : { ...(elOrPayload || {}), ...extra };
  const action = payload.action || payload.phaseAction || "";
  if (!shouldTraceAppAction(action) && level === "info") return;
  const logger =
    level === "error"
      ? console.error
      : level === "warn"
        ? console.warn
        : console.info;
  logger.call(console, `[BC action trace] ${phase}`, payload);
  window.__bcLastActionTrace = {
    phase,
    payload,
    timestamp: new Date().toISOString(),
  };
}

function getAppElementDescriptor(element) {
  if (!(element instanceof Element)) return null;
  const computed = window.getComputedStyle(element);
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || "",
    action: element.closest("[data-action]")?.dataset.action || "",
    className: String(element.className || "").slice(0, 140),
    display: computed.display,
    visibility: computed.visibility,
    pointerEvents: computed.pointerEvents,
    opacity: computed.opacity,
    position: computed.position,
    zIndex: computed.zIndex,
  };
}

function getAppElementsFromPointDiagnostics(x, y) {
  if (!document.elementsFromPoint) return [];
  const width = window.innerWidth || document.documentElement.clientWidth || 0;
  const height = window.innerHeight || document.documentElement.clientHeight || 0;
  const safeX = Math.max(0, Math.min(width - 1, Math.round(Number(x) || 0)));
  const safeY = Math.max(0, Math.min(height - 1, Math.round(Number(y) || 0)));
  return document
    .elementsFromPoint(safeX, safeY)
    .slice(0, 10)
    .map(getAppElementDescriptor)
    .filter(Boolean);
}

function getAppEventClientPoint(event) {
  const touch = event.touches?.[0] || event.changedTouches?.[0];
  return {
    x: Math.round(touch?.clientX ?? event.clientX ?? 0),
    y: Math.round(touch?.clientY ?? event.clientY ?? 0),
  };
}

function traceAppInputEvent(phase, event) {
  if (!isAppActionFullTraceEnabled()) return;
  const target =
    event.target instanceof Element ? event.target.closest("[data-action]") : null;
  const point = getAppEventClientPoint(event);
  const payload = target
    ? getAppActionTracePayload(target, {
      eventType: event.type,
      eventPhase: event.eventPhase,
      pointerType: event.pointerType || "",
      isTrusted: event.isTrusted,
      defaultPrevented: event.defaultPrevented,
      clientX: point.x,
      clientY: point.y,
      includeHitDiagnostics: true,
    })
    : {
      action: "",
      eventType: event.type,
      eventPhase: event.eventPhase,
      pointerType: event.pointerType || "",
      isTrusted: event.isTrusted,
      defaultPrevented: event.defaultPrevented,
      clientX: point.x,
      clientY: point.y,
      hitStack: getAppElementsFromPointDiagnostics(point.x, point.y),
    };
  traceAppAction(phase, payload);
}

function getAppScrollAncestry(targetOrSelector = "#script") {
  const start =
    typeof targetOrSelector === "string"
      ? document.querySelector(targetOrSelector)
      : targetOrSelector;
  const rows = [];
  let element = start instanceof Element ? start : null;
  while (element) {
    const computed = window.getComputedStyle(element);
    rows.push({
      tag: element.tagName.toLowerCase(),
      id: element.id || "",
      className: String(element.className || "").slice(0, 120),
      overflowX: computed.overflowX,
      overflowY: computed.overflowY,
      position: computed.position,
      height: Math.round(element.getBoundingClientRect().height),
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      scrollTop: element.scrollTop,
    });
    element = element.parentElement;
  }
  return rows;
}

if (typeof window !== "undefined") {
  window.bcDebugHitTest = function bcDebugHitTest(x, y) {
    const point =
      Number.isFinite(Number(x)) && Number.isFinite(Number(y))
        ? { x: Number(x), y: Number(y) }
        : {
          x: Math.round((window.innerWidth || 0) / 2),
          y: Math.round((window.innerHeight || 0) / 2),
        };
    const rows = getAppElementsFromPointDiagnostics(point.x, point.y);
    console.table(rows);
    return rows;
  };
  window.bcDebugScrollAncestry = function bcDebugScrollAncestry(targetOrSelector) {
    const rows = getAppScrollAncestry(targetOrSelector || "#script");
    console.table(rows);
    return rows;
  };
}

["pointerdown", "pointerup", "touchstart", "touchend", "click"].forEach(
  (eventName) => {
    document.addEventListener(
      eventName,
      (event) => traceAppInputEvent(`${eventName} capture`, event),
      { capture: true, passive: true },
    );
  },
);

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "selectPlaybookRow" && e.target.closest("[data-img-sig]")) return;
  traceAppAction("click received", el, {
    nativeEvent: e.type,
    isTrusted: e.isTrusted,
    defaultPrevented: e.defaultPrevented,
    includeHitDiagnostics: window.BC_ACTION_TRACE === true,
  });

  if (action.endsWith("Overlay") && action !== "closePeriodOverlay") {
    if (e.target !== el) return;
    const fn = window[action.slice(0, -7)];
    if (typeof fn === "function") fn();
    return;
  }

  if (action === "triggerClick") {
    const t = el.dataset.target;
    if (t) document.getElementById(t)?.click();
    return;
  }

  if (action === "toggleParentOpen") {
    const wrap = el.parentElement;
    const willOpen = !wrap.classList.contains("open");
    // Close all other open menus before opening this one (#190)
    if (willOpen) _closeAllOpenMenus(wrap);
    wrap.classList.toggle("open");
    const triggerBtn = wrap.querySelector("[data-action='toggleParentOpen']");
    if (triggerBtn) triggerBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    if (wrap.hasAttribute("data-anchored")) {
      if (willOpen && typeof positionAnchoredMenu === "function") {
        positionAnchoredMenu(wrap);
        const menu = wrap._anchoredMenu;
        if (menu?.hasAttribute("data-keep-open")) {
          menu.querySelector('input[type="checkbox"]:not([disabled])')?.focus({ preventScroll: true });
        } else if (wrap.hasAttribute("data-menu-initial-focus")) {
          menu?.querySelector('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
        }
      } else if (!willOpen && typeof closeAnchoredMenu === "function") closeAnchoredMenu(wrap);
    }
    return;
  }
  if (action === "removeParentOpen") {
    const wrap = el.parentElement;
    if (wrap.hasAttribute("data-anchored") && typeof closeAnchoredMenu === "function") {
      closeAnchoredMenu(wrap);
    } else {
      wrap.classList.remove("open");
      const triggerBtn = wrap.querySelector("[data-action='toggleParentOpen']");
      if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "false");
    }
    return;
  }
  if (action === "reloadPage") {
    location.reload();
    return;
  }

  switch (action) {
    case "availPagePrev":
    case "availPageNext":
      if (action === "availPagePrev") availPagePrev();
      else availPageNext();
      // Keyboard activation keeps the pager focused for repeated paging.
      if (e.detail > 0) {
        scrollElementWithinPanel(document.querySelector("#availablePlays .script-library-row"), {
          block: "start", behavior: "auto",
        });
      }
      return;
    case "openCommandPalette": {
      openCommandPalette("", _getActionFocusTrigger(el));
      return;
    }
    case "addPlayPersonnelVariant":
      window.addPlayPersonnelVariant?.();
      return;
    case "renamePlayPersonnelVariant":
      window.renamePlayPersonnelVariant?.();
      return;
    case "removePlayPersonnelVariant":
      window.removePlayPersonnelVariant?.();
      return;
    case "resetPlayPersonnelVariantOverrides":
      window.resetPlayPersonnelVariantOverrides?.();
      return;
    case "setPeriodPreset": {
      const input = document.getElementById("newPeriodName");
      if (input) input.value = el.dataset.preset;
      return;
    }
    case "closePeriodOverlay": {
      closePeriod(el.closest(".period-create-overlay"));
      return;
    }
    case "doInsertTemplate": {
      doInsertTemplate(parseInt(el.dataset.idx, 10));
      closePeriod(el.closest(".period-create-overlay"));
      return;
    }
    case "doDeleteTemplate":
      doDeleteTemplate(parseInt(el.dataset.idx, 10));
      return;
    case "doImportFromCallSheet": {
      const modal = el.closest(".cs-import-modal");
      if (modal) doImportFromCallSheet(parseInt(el.dataset.idx, 10), modal);
      return;
    }
    case "csImportSelectAll": {
      const modal = el.closest(".cs-import-modal");
      if (modal)
        modal
          .querySelectorAll(".cs-import-cat-cb")
          .forEach((cb) => (cb.checked = true));
      return;
    }
    case "csImportClearAll": {
      const modal = el.closest(".cs-import-modal");
      if (modal)
        modal
          .querySelectorAll(".cs-import-cat-cb")
          .forEach((cb) => (cb.checked = false));
      return;
    }
    case "loadScript":
      loadScript(el.dataset.sid);
      return;
    case "loadPublishedPlayerScript":
      traceAppAction("dispatch loadPublishedPlayerScript", el);
      loadPublishedPlayerScript(el.dataset.arg);
      return;
    case "presentPublishedPlayerScript":
      traceAppAction("dispatch presentPublishedPlayerScript", el);
      presentPublishedPlayerScript(el.dataset.arg);
      return;
    case "openPlayerCurrentScriptPresentation":
      traceAppAction("dispatch openPlayerCurrentScriptPresentation", el);
      openPlayerCurrentScriptPresentation(el.dataset.arg || "");
      return;
    case "closeMobilePrimaryMoreOverlay":
      if (e.target === el && typeof closeMobilePrimaryMore === "function") closeMobilePrimaryMore();
      return;
    case "openScriptPresentation": {
      const idx = parseInt(el.dataset.idx, 10);
      traceAppAction("dispatch openScriptPresentation", el, { idx });
      openScriptPresentation(Number.isNaN(idx) ? undefined : idx, { trigger: el });
      return;
    }
    case "renameSavedScript":
      renameSavedScript(el.dataset.sid, el);
      return;
    case "overwriteSavedScript":
      overwriteSavedScript(parseInt(el.dataset.sid, 10));
      return;
    case "duplicateSavedScript":
      duplicateSavedScript(el.dataset.sid);
      return;
    case "deleteSavedScript":
      deleteSavedScript(el.dataset.sid, el);
      return;
    case "openSavedScriptsArchive":
      openSavedScriptsArchive(el.dataset.sid || "", el);
      return;
    case "closeSavedScriptsArchive":
      closeSavedScriptsArchive();
      return;
    case "openCloudSavedScriptRecovery":
      openCloudSavedScriptRecovery(el);
      return;
    case "closeCloudSavedScriptRecovery":
      closeCloudSavedScriptRecovery();
      return;
    case "searchCloudSavedScripts":
      searchCloudSavedScripts();
      return;
    case "restoreCloudSavedScript":
      restoreCloudSavedScript(el.dataset.sourceRevision || "", el.dataset.sid || "");
      return;
    case "restoreDeletedSavedScript":
      restoreDeletedSavedScript(el.dataset.sid);
      return;
    case "restoreSavedScriptVersion":
      restoreSavedScriptVersion(el.dataset.sid, el.dataset.versionId);
      return;
    case "removeFilter":
      removeFilter(el.dataset.layer, el.dataset.filterValue);
      return;
    case "openCustomOrderModal":
      openCustomOrderModal(el.dataset.sortField || el.dataset.arg, el);
      return;
    case "loadCollection":
      loadCollection(parseInt(el.dataset.idx, 10));
      return;
    case "toggleCollectionSavedPlays":
      toggleCollectionSavedPlays(parseInt(el.dataset.idx, 10), el);
      return;
    case "renamePlayCollection":
      renamePlayCollection(parseInt(el.dataset.idx, 10), el);
      return;
    case "sendCollectionToScript":
      sendCollectionToScript(parseInt(el.dataset.idx, 10));
      return;
    case "sendCollectionToCallSheet":
      sendCollectionToCallSheet(parseInt(el.dataset.idx, 10));
      return;
    case "deleteCollection":
      deleteCollection(parseInt(el.dataset.idx, 10), el);
      return;
    case "_pbSortToggleDir":
      _pbSortToggleDir(parseInt(el.dataset.idx, 10));
      return;
    case "_pbSortRemove":
      _pbSortRemove(parseInt(el.dataset.idx, 10));
      return;
    case "swapPlayHash":
      swapPlayHash(
        el.dataset.category,
        el.dataset.hash,
        parseInt(el.dataset.index, 10),
      );
      return;
    case "removeCallSheetPlay":
      removeCallSheetPlay(
        el.dataset.category,
        el.dataset.hash,
        parseInt(el.dataset.index, 10),
      );
      return;
    case "openCallSheetPlayPicker":
      openCallSheetPlayPicker(el.dataset.cat, el.dataset.hash, el);
      return;
    case "openCategoryMenu":
      openCategoryMenu(e, el.dataset.arg);
      return;
    case "csPickerAddPlay":
      csPickerAddPlay(el);
      return;
    case "loadTemplate":
      loadTemplate(parseInt(el.dataset.idx, 10));
      return;
    case "deleteTemplate":
      deleteTemplate(parseInt(el.dataset.idx, 10));
      return;
    case "toggleCsSortDirection":
      toggleCsSortDirection(parseInt(el.dataset.idx, 10));
      return;
    case "removeCsSortCriteria":
      removeCsSortCriteria(parseInt(el.dataset.idx, 10));
      return;
    case "addSuggestionToSheet":
      addSuggestionToSheet(
        el.dataset.cat,
        el.dataset.hash,
        parseInt(el.dataset.idx, 10),
      );
      return;
    case "selectTendenciesOpponent":
      selectTendenciesOpponent(parseInt(el.dataset.idx, 10));
      return;
    case "renameTendenciesOpponent":
      renameTendenciesOpponent(parseInt(el.dataset.idx, 10));
      return;
    case "deleteTendenciesOpponent":
      deleteTendenciesOpponent(parseInt(el.dataset.idx, 10));
      return;
    case "exportSingleOpponentCSV":
      exportSingleOpponentCSV(parseInt(el.dataset.idx, 10));
      return;
    case "setAsActiveOpponent":
      setAsActiveOpponent(parseInt(el.dataset.idx, 10));
      return;
    case "editTendenciesPlay":
      editTendenciesPlay(parseInt(el.dataset.idx, 10));
      return;
    case "duplicateTendenciesPlay":
      duplicateTendenciesPlay(parseInt(el.dataset.idx, 10));
      return;
    case "deleteTendenciesPlay":
      deleteTendenciesPlay(parseInt(el.dataset.idx, 10));
      return;
    case "toggleTdFilter":
      toggleTdFilter(el.dataset.key, el.dataset.val);
      return;
    case "goToWizardStep":
      goToWizardStep(parseInt(el.dataset.idx, 10));
      return;
    case "setWizardField":
      setWizardField(el.dataset.key, el.dataset.val, el);
      return;
    case "switchCard":
      switchCard(parseInt(el.dataset.idx, 10));
      return;
    case "toggleSortDirection":
      toggleSortDirection(parseInt(el.dataset.idx, 10));
      return;
    case "removeSortCriteria":
      removeSortCriteria(parseInt(el.dataset.idx, 10));
      return;
    case "selectPlayForCell":
      selectPlayForCell(parseInt(el.dataset.idx, 10));
      return;
    case "openSavedWristbandManager":
      openSavedWristbandManager({ returnFocus: el });
      return;
    case "openWristbandTemplatesMenu":
      openWristbandTemplatesMenu({ returnFocus: el });
      return;
    case "loadWristband":
      loadWristband(el.dataset.idx, el);
      return;
    case "duplicateSavedWristband":
      duplicateSavedWristband(el.dataset.idx, el);
      return;
    case "renameSavedWristband":
      renameSavedWristband(el.dataset.idx, el);
      return;
    case "overwriteSavedWristband":
      overwriteSavedWristband(el.dataset.idx, el);
      return;
    case "deleteSavedWristband":
      deleteSavedWristband(el.dataset.idx, el);
      return;
    case "toggleWbFavorite":
      toggleWbFavorite(parseInt(el.dataset.idx, 10));
      return;
    case "removeTeamPlayer":
      removeTeamPlayer(el.dataset.playerId, el);
      return;
    case "removeTeamPersonnelPackage":
      removeTeamPersonnelPackage(parseInt(el.dataset.packageIndex, 10));
      return;
    case "removeTeamSwapGroup":
      removeTeamSwapGroup(parseInt(el.dataset.groupIndex, 10));
      return;
    case "toggleTeamPackageRow":
      toggleTeamPackageRow(el.dataset.kind, el.dataset.itemKey);
      return;
  }

  // Don't fire toggleCollapsiblePanel when the click originated inside a
  // form control (e.g. the preset <select> inside .cs-unified-header).
  if (action === "toggleCollapsiblePanel" && e.target !== el &&
    e.target.closest("select, input, textarea")) {
    return;
  }

  const fn = window[action];
  if (typeof fn !== "function") {
    traceAppAction(
      "missing action handler",
      getAppActionTracePayload(el, { handlerType: typeof fn }),
      {},
      "warn",
    );
    return;
  }

  const arg = el.dataset.arg;
  let result;
  if (_ELEMENT_FNS.has(action)) {
    const trigger = _getActionFocusTrigger(el);
    result = arg !== undefined ? fn(arg, trigger) : fn(trigger);
  } else if (arg !== undefined && _BOOL_FNS.has(action)) {
    result = fn(arg === "true");
  } else if (arg !== undefined) {
    result = fn(arg);
  } else {
    result = fn();
  }

  if (result === false || result === null) {
    traceAppAction(
      "action returned no-op",
      el,
      { result },
      "warn",
    );
  } else {
    traceAppAction("action dispatched", el, { result });
  }

  if (el.dataset.ctxClose) {
    el.closest(".cs-context-menu")?.remove();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target.closest(
    "[data-action='toggleCollapsiblePanel'][role='button']",
  );
  if (!el) return;
  e.preventDefault();
  toggleCollapsiblePanel(el);
});

// #142: Quiz keyboard shortcuts (← → Space/Enter)
document.addEventListener("keydown", (e) => {
  const overlay = document.getElementById("scriptQuizOverlay");
  if (!overlay || overlay.classList.contains("hidden")) return;
  if (e.target.matches("input, textarea, select, button")) return;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    e.preventDefault();
    if (typeof nextScriptQuizPlay === "function") nextScriptQuizPlay();
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    e.preventDefault();
    if (typeof prevScriptQuizPlay === "function") prevScriptQuizPlay();
  } else if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    if (typeof isScriptQuizAwaitingAnswer === "function" && isScriptQuizAwaitingAnswer()) {
      document.querySelector(".script-quiz-choice:not([disabled])")?.focus();
      return;
    }
    const answerEl = document.getElementById("scriptQuizAnswer");
    if (answerEl && answerEl.classList.contains("hidden")) {
      if (typeof revealScriptQuizAnswer === "function") revealScriptQuizAnswer();
    } else {
      if (typeof nextScriptQuizPlay === "function") nextScriptQuizPlay();
    }
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (typeof closeScriptQuiz === "function") closeScriptQuiz();
  }
});

document.addEventListener("DOMContentLoaded", () => {
  if (typeof initScriptEvents === "function") {
    initScriptEvents();
  }

  const pbBody = document.querySelector("#playbookTable tbody");
  if (pbBody) {
    const isPlaybookRowBody = (target) => {
      const action = target.closest("[data-action], [data-img-sig]")?.dataset.action;
      return action === "selectPlaybookRow" || action === "copyPlayName";
    };
    pbBody.addEventListener("click", (e) => {
      if (e.target.closest("[data-img-sig]")) return;
      const presentBtn = e.target.closest(
        "[data-action='openPlaybookPresentation']",
      );
      if (presentBtn) {
        e.stopPropagation();
        openPlaybookPresentation(_getPlaybookActionIndex(presentBtn), presentBtn);
        return;
      }
      const gpBtn = e.target.closest("[data-action='togglePlaybookGamePlan']");
      if (gpBtn) {
        e.stopPropagation();
        togglePlaybookGamePlan(_getPlaybookActionIndex(gpBtn));
        return;
      }
      const clipBtn = e.target.closest("[data-action='openPlaybookClipViewer']");
      if (clipBtn) {
        e.stopPropagation();
        if (typeof openPlaybookClipViewer === "function") {
          openPlaybookClipViewer(clipBtn.dataset.arg, clipBtn);
        }
        return;
      }
      const signalBtn = e.target.closest("[data-action='openPlaybookSignalSelector']");
      if (signalBtn) {
        e.stopPropagation();
        if (typeof openPlaybookSignalSelector === "function") {
          openPlaybookSignalSelector(signalBtn.dataset.arg, signalBtn);
        }
        return;
      }
      const row = e.target.closest("tr[data-action]");
      if (!row) return;
      const idx = parseInt(row.dataset.idx, 10);
      const cell = e.target.closest("[data-action='copyPlayName']");
      const nestedAction = e.target.closest("[data-action]");
      if (nestedAction && nestedAction !== row && nestedAction !== cell) {
        return;
      }
      if (cell) {
        e.stopPropagation();
        copyPlayName(cell.dataset.play);
        return;
      }
      selectPlaybookRow(idx);
      e.stopPropagation();
    });
    pbBody.addEventListener("dblclick", (e) => {
      if (!isPlaybookRowBody(e.target)) return;
      const row = e.target.closest("tr[data-idx]");
      if (!row) return;
      const rowIdx = parseInt(row.dataset.idx, 10);
      if (typeof isAdminUser === "function" && !isAdminUser()) {
        openPlaybookPresentation(rowIdx);
        e.stopPropagation();
        return;
      }
      if (typeof openPlayEditor === "function") {
        openPlayEditor(rowIdx);
      }
      e.stopPropagation();
    });
    // Mobile: touchend double-tap detection (dblclick rarely fires on touch)
    let _pbLastTap = 0;
    let _pbLastTapRow = null;
    pbBody.addEventListener("touchend", (e) => {
      const row = e.target.closest("tr[data-idx]");
      if (!row || !isPlaybookRowBody(e.target)) {
        _pbLastTapRow = null;
        return;
      }
      const now = Date.now();
      const gap = now - _pbLastTap;
      const sameRow = row === _pbLastTapRow;
      _pbLastTap = now;
      _pbLastTapRow = row;
      if (sameRow && gap > 50 && gap < 350) {
        _pbLastTapRow = null;
        const rowIdx = parseInt(row.dataset.idx, 10);
        if (typeof isAdminUser === "function" && !isAdminUser()) {
          openPlaybookPresentation(rowIdx);
        } else if (typeof openPlayEditor === "function") {
          openPlayEditor(rowIdx);
        }
        e.preventDefault();
      }
    }, { passive: false });
    // Phone cards: double-tap a card to present it. Nested buttons and badges
    // keep their own actions, so only taps on the card body count.
    let _pbCardLastTap = 0;
    let _pbCardLastEl = null;
    document.addEventListener(
      "touchend",
      (e) => {
        if (!document.body?.classList.contains("is-mobile-screen")) return;
        const card = e.target.closest?.("#pbCards .pb-card[data-idx]");
        if (!card) return;
        const nested = e.target.closest("[data-action], [data-img-sig]");
        if (nested && nested !== card) {
          _pbCardLastEl = null;
          return;
        }
        const now = Date.now();
        const gap = now - _pbCardLastTap;
        const sameCard = card === _pbCardLastEl;
        _pbCardLastTap = now;
        _pbCardLastEl = card;
        if (!sameCard || gap <= 50 || gap >= 350) return;
        _pbCardLastTap = 0;
        _pbCardLastEl = null;
        openPlaybookPresentation(parseInt(card.dataset.idx, 10));
        e.preventDefault();
      },
      { passive: false },
    );
    pbBody.addEventListener("contextmenu", (e) => {
      const row = e.target.closest("tr[data-idx]");
      if (!row) return;
      const filteredIdx = parseInt(row.dataset.idx, 10);
      if (isNaN(filteredIdx)) return;
      _showPlaybookRowContextMenu(e, filteredIdx, e.target.closest("button[data-action]"));
    });
    pbBody.closest("#playbookContainer")?.addEventListener("keydown", (e) => {
      if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
      const row = e.target.closest("tr[data-idx]") || pbBody.querySelector("tr.selected");
      if (!row) return;
      const trigger = row.contains(e.target) ? e.target : row.querySelector(".pb-present-btn");
      const bounds = (trigger || row).getBoundingClientRect();
      e.preventDefault();
      _showPlaybookRowContextMenu({
        clientX: bounds.left,
        clientY: bounds.bottom,
        preventDefault() {},
      }, Number(row.dataset.idx), trigger);
    });
    if (typeof addLongPress === "function") {
      addLongPress(pbBody, (ev) => {
        const row = ev.target?.closest && ev.target.closest("tr[data-idx]");
        if (!row) return;
        const filteredIdx = parseInt(row.dataset.idx, 10);
        if (isNaN(filteredIdx)) return;
        _showPlaybookRowContextMenu(ev, filteredIdx);
      });
    }
  }

  document.body.addEventListener("dragstart", (e) => {
    const el = e.target.closest("[data-drag='pbSort']");
    if (el && typeof _pbSortDragStart === "function") {
      _pbSortDragStart(e, parseInt(el.dataset.idx, 10));
    }
  });
  document.body.addEventListener("dragover", (e) => {
    const el = e.target.closest("[data-drag='pbSort']");
    if (el && typeof _pbSortDragOver === "function") _pbSortDragOver(e);
  });
  document.body.addEventListener("drop", (e) => {
    const el = e.target.closest("[data-drag='pbSort']");
    if (el && typeof _pbSortDrop === "function") {
      _pbSortDrop(e, parseInt(el.dataset.idx, 10));
    }
  });
  document.body.addEventListener("dragend", (e) => {
    const el = e.target.closest("[data-drag='pbSort']");
    if (el && typeof _pbSortDragEnd === "function") {
      _pbSortDragEnd(e);
    }
  });

  const tdContent = document.getElementById("tendenciesContent");
  if (tdContent) {
    tdContent.addEventListener("contextmenu", (e) => {
      const row = e.target.closest("tr[data-orig]");
      if (!row) return;
      e.preventDefault();
      const origIdx = parseInt(row.dataset.orig, 10);
      if (isNaN(origIdx)) return;
      _showTdPlayContextMenu(e, origIdx);
    });
  }

  const obContent = document.getElementById("offenseBuilderContent");
  if (obContent) {
    obContent.addEventListener("contextmenu", (e) => {
      const card = e.target.closest(".ob-card[data-play]");
      if (!card) return;
      e.preventDefault();
      _showObCardContextMenu(e, card.dataset.play);
    });
  }

  // The Game Plan library replaces its search field when the board redraws.
  document.body.addEventListener("keydown", (e) => {
    if (e.isComposing || (e.key !== "Escape" && e.key !== "Enter")) return;
    const input = e.target;
    if (!input.matches("input[data-play-search]")) return;
    if (e.key === "Enter" && document.body.classList.contains("shell-phone")) {
      e.preventDefault();
      input.blur();
    }
    if (e.key === "Escape" && input.value) {
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
});

function _showScriptPlayContextMenu(e, idx) {
  if (isNaN(idx) || !script[idx] || script[idx].isSeparator) return;
  if (
    typeof getCurrentAuthUser === "function" &&
    getCurrentAuthUser()?.role === "player"
  ) {
    return;
  }
  const play = script[idx];
  const { lowerBound, upperBound } = getPlayMoveBounds(idx);
  const rowMenuSelector = ".script-move-menu-btn";
  const hasCustomTags =
    getSharedCustomTagEntries(play.scriptFormationTags).length > 0 ||
    getSharedCustomTagEntries(play.scriptBackTags).length > 0;
  const menuItems = [
    {
      label: "▶ Present Play",
      action: () => openScriptPresentation(idx),
    },
    { label: "📋 Duplicate Play", action: () => duplicatePlay(script.indexOf(play), rowMenuSelector) },
    {
      label: "⬆️ Move Up",
      action: () => movePlay(script.indexOf(play), -1, rowMenuSelector),
      disabled: idx === lowerBound,
    },
    {
      label: "⬇️ Move Down",
      action: () => movePlay(script.indexOf(play), 1, rowMenuSelector),
      disabled: idx === upperBound,
    },
    { separator: true },
    {
      label: "🏷️ Edit Formation Tags",
      action: async () => {
        const currentPlay = script[idx];
        if (!currentPlay || currentPlay.isSeparator) return;
        const entries = await showCustomTagEditorModal({
          title: "Script Formation Tags",
          icon: "🏷️",
          message: "Add formation-tag options and set each one to Full, NV, or 1L.",
          placeholder: "Open",
          initialEntries: currentPlay.scriptFormationTags,
        });
        if (entries === null) return;
        saveScriptState();
        currentPlay.scriptFormationTags = entries.length ? entries : undefined;
        markScriptDirty();
        renderScript();
        showToast(entries.length ? "Formation tags saved" : "Formation tags removed");
      },
    },
    {
      label: "🏷️ Edit Back Tags",
      action: async () => {
        const currentPlay = script[idx];
        if (!currentPlay || currentPlay.isSeparator) return;
        const entries = await showCustomTagEditorModal({
          title: "Script Back Tags",
          icon: "🏷️",
          message: "Add back-tag options and set each one to Full, NV, or 1L.",
          placeholder: "Pistol",
          initialEntries: currentPlay.scriptBackTags,
        });
        if (entries === null) return;
        saveScriptState();
        currentPlay.scriptBackTags = entries.length ? entries : undefined;
        markScriptDirty();
        renderScript();
        showToast(entries.length ? "Back tags saved" : "Back tags removed");
      },
    },
    {
      label: "🚫 Clear Custom Tags",
      action: () => {
        const currentPlay = script[idx];
        if (!currentPlay || currentPlay.isSeparator) return;
        saveScriptState();
        delete currentPlay.scriptFormationTags;
        delete currentPlay.scriptBackTags;
        markScriptDirty();
        renderScript();
        showToast("Custom tags removed");
      },
      disabled: !hasCustomTags,
    },
    { separator: true },
    {
      label: "📖 View in Playbook",
      action: () => {
        if (typeof jumpToPlayInPlaybook === "function") jumpToPlayInPlaybook(idx);
      },
    },
    { label: "🗑️ Remove", action: () => removeFromScript(script.indexOf(play), rowMenuSelector), danger: true },
  ];

  const menu = document.createElement("div");
  menu.className = "cs-context-menu";

  menuItems.forEach((item) => {
    if (item.separator) {
      const divider = document.createElement("div");
      divider.className = "cs-ctx-divider";
      menu.appendChild(divider);
      return;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = item.danger ? "cs-ctx-item cs-ctx-clear" : "cs-ctx-item";
    button.textContent = item.label;
    button.disabled = Boolean(item.disabled);
    button.addEventListener("click", async () => {
      menu.remove();
      await item.action();
    });
    menu.appendChild(button);
  });

  showContextMenu(e, menu, ".cs-context-menu", {
    initialFocus: "button:not(:disabled)",
    onEscape: () => focusScriptRowControl(play, rowMenuSelector),
  });
}

function _showPlaybookRowContextMenu(e, filteredIdx, trigger) {
  const play = filteredPlays[filteredIdx];
  if (!play) return;
  const session = _pbPlaybookWriteSession();
  const opponent = getGameWeek().opponentName;
  const resolveIndex = (list) => {
    const index = _pbPlaybookWriteSession() === session ? list.indexOf(play) : -1;
    if (index < 0) showToast("The play or session changed. Refresh the playbook and try again.", { type: "warning", duration: 7000 });
    return index;
  };
  const restoreFocus = () => {
    const index = filteredPlays.indexOf(play);
    const row = document.querySelector(`#playbookTable tr[data-idx="${index}"]`);
    const action = trigger?.dataset.action;
    const replacement = action && row?.querySelector(`[data-action="${CSS.escape(action)}"]`);
    const target = row?.contains(trigger) ? trigger : replacement || row?.querySelector(".pb-present-btn");
    const focusTarget = target || document.getElementById("playbookContainer");
    focusLayerElement(focusTarget);
    return focusTarget;
  };
  const canEditPlaybook = typeof isAdminUser !== "function" || isAdminUser();
  const items = [
    {
      label: "Present Play",
      icon: "player-play",
      action: (opener) => {
        const index = resolveIndex(filteredPlays);
        if (index >= 0) openPlaybookPresentation(index, opener);
      },
    },
    { label: "Copy Play Name", icon: "copy", action: () => {
      if (resolveIndex(filteredPlays) >= 0) return copyPlayName(play.play);
    } },
  ];

  if (canEditPlaybook && typeof openPlayEditor === "function") {
    items.unshift({ label: "Edit Play", icon: "pencil", action: (opener) => {
      const index = resolveIndex(filteredPlays);
      if (index >= 0) openPlayEditor(index, { returnFocus: opener });
    } });
  }

  if (canEditPlaybook && typeof addToScript === "function") {
    items.push({
      label: "Add to Script",
      icon: "clipboard-list",
      action: async () => {
        const index = resolveIndex(plays);
        if (index >= 0 && await addToScript(index)) showToast("Added to script");
      },
    });
  }
  if (canEditPlaybook && typeof togglePlaybookGamePlan === "function") {
    items.push({
      label: isPlayTaggedForOpponent(play, opponent) ? "Remove from Game Plan" : "Add to Game Plan",
      icon: "target",
      action: () => {
        if (getGameWeek().opponentName !== opponent) {
          showToast("The game week changed. Reopen the row actions for the current opponent.", { type: "warning" });
          return;
        }
        const index = resolveIndex(filteredPlays);
        if (index >= 0) {
          togglePlaybookGamePlan(index);
          restoreFocus();
        }
      },
    });
  }

  const menu = document.createElement("div");
  menu.className = "cs-context-menu pb-row-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `Actions for ${play.play || "this play"}`);
  const buttons = items.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cs-ctx-item";
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
    button.innerHTML = `${communicationIcon(item.icon)} <span>${escapeHtml(item.label)}</span>`;
    button.addEventListener("click", () => {
      menu.remove();
      return item.action(restoreFocus());
    });
    menu.appendChild(button);
    return button;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      menu.remove();
      restoreFocus();
      return;
    }
    const index = buttons.indexOf(document.activeElement);
    const last = buttons.length - 1;
    const next = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index <= 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next].focus({ preventScroll: true });
  });
  showContextMenu(e, menu, ".cs-context-menu", { initialFocus: () => buttons[0], onEscape: restoreFocus });
}

function _showTdPlayContextMenu(e, origIdx) {
  const menu = [
    {
      label: "✏️ Edit Play",
      action: () => {
        if (typeof editTendenciesPlay === "function") editTendenciesPlay(origIdx);
      },
    },
    {
      label: "⧉ Duplicate Play",
      action: () => {
        if (typeof duplicateTendenciesPlay === "function") {
          duplicateTendenciesPlay(origIdx);
        }
      },
    },
    { separator: true },
    {
      label: "🗑️ Delete Play",
      action: () => {
        if (typeof deleteTendenciesPlay === "function") deleteTendenciesPlay(origIdx);
      },
      danger: true,
    },
  ];
  showContextMenu(e, menu);
}

function _showObCardContextMenu(e, playName) {
  if (!playName) return;
  const menu = [
    {
      label: "📝 Add to Script",
      action: () => {
        const idx = plays.findIndex((p) => p.play === playName);
        if (idx >= 0 && typeof addToScript === "function") {
          addToScript(idx);
          showToast("Added to script");
        }
      },
    },
    {
      label: "⭐ Rate 5 Stars",
      action: () => {
        if (typeof obSetRating === "function") obSetRating(playName, 5);
      },
    },
    {
      label: "🚫 Clear Rating",
      action: () => {
        if (typeof obSetRating === "function") obSetRating(playName, 0);
      },
    },
  ];
  showContextMenu(e, menu);
}

function _dispatchDataHandler(e, attr) {
  const el = e.target;
  const raw = el.dataset[attr];
  if (!raw) return;
  const fns = raw.split(";").map((name) => name.trim()).filter(Boolean);
  const pass = el.dataset.pass;
  const arg = el.dataset.arg;
  const key = el.dataset.key;
  for (const name of fns) {
    const fn = window[name];
    if (typeof fn !== "function") continue;
    if (key !== undefined && pass === "value") fn(key, el.value);
    else if (arg !== undefined && pass === "value") fn(arg, el.value);
    else if (arg !== undefined && pass === "event") fn(arg, e);
    else if (pass === "value") fn(el.value);
    else if (pass === "event") fn(e);
    else if (arg !== undefined) fn(arg);
    else fn();
  }
}
document.addEventListener("change", (e) => _dispatchDataHandler(e, "onchange"));
document.addEventListener("input", (e) => _dispatchDataHandler(e, "oninput"));

(function _handleTabParam() {
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab && typeof showTab === "function") {
    document.addEventListener("DOMContentLoaded", () => showTab(tab), {
      once: true,
    });
  }
})();
