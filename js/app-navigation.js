const TAB_INDEX_MAP = {
  playbook: 0,
  signals: 1,
  script: 2,
  wristband: 3,
  tendencies: 4,
  gameplan: 5,
  callsheet: 6,
  installation: 7,
  identity: 8,
  offensebuilder: 9,
  dashboard: 10,
  bulletinboard: 11,
  quiz: 12,
};

// Timer for debounced last-tab persistence per opponent (#28)
let _lastTabSaveTimer = null;

// Supporting utilities surfaced through the Utilities menu rather than as
// equal-weight primary tabs (roadmap immediate fix #7).
const UTILITY_TABS = new Set([
  "dashboard",
  "installation",
  "identity",
  "offensebuilder",
]);

function getMainNavigationTabs(tablist) {
  return Array.from(tablist.querySelectorAll(':scope > [role="tab"]'));
}

function isAvailableMainNavigationTab(tab) {
  if (tab.matches(':disabled, [hidden], [inert], [aria-hidden="true"]')) return false;
  return getComputedStyle(tab).display !== "none";
}

function syncMainNavigationTabStop() {
  const tablist = document.querySelector('#mainApp > .tabs[role="tablist"]');
  if (!tablist) return;
  const tabs = getMainNavigationTabs(tablist);
  const available = tabs.filter(isAvailableMainNavigationTab);
  // Staff utility destinations leave the primary tab group without a selected tab.
  const stop = available.find((tab) => tab.getAttribute("aria-selected") === "true") ||
    available.find((tab) => tab.tabIndex === 0) ||
    available[0];
  tabs.forEach((tab) => {
    const index = tab === stop ? 0 : -1;
    if (tab.getAttribute("tabindex") !== String(index)) tab.tabIndex = index;
  });
}

function scrollTabStripToTab(tab) {
  if (!(tab instanceof HTMLElement)) return;
  const strip = tab.closest(".tabs");
  if (!(strip instanceof HTMLElement)) return;
  const stripRect = strip.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  const left =
    strip.scrollLeft +
    tabRect.left -
    stripRect.left -
    (strip.clientWidth - tabRect.width) / 2;
  strip.scrollTo({
    left: Math.max(0, left),
    behavior:
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
  });
}

function dismissTabControlSurfaces(previousTab) {
  const options = { returnFocus: false, immediate: true };
  if (typeof _closeAllOpenMenus === "function") _closeAllOpenMenus(null, options);
  if (typeof closeQuickToolsMenu === "function") closeQuickToolsMenu();
  const pageActions = document.getElementById("pageActionsSheet");
  if (pageActions && !pageActions.hidden) closePageActions(options);

  // A sheet can be visually hidden by the next panel and still own the body
  // lock. Close through the feature so its trigger and other state reset too.
  if (previousTab === "playbook") {
    if (document.getElementById("pbActionSheet")?.classList.contains("open")) closePbActionSheet(options);
    if (document.getElementById("pbPrintPanel")?.classList.contains("open")) closePrintOptionsPanel(options);
    if (document.getElementById("pbCollectionsPanel")?.classList.contains("open")) toggleCollectionsPanel(options);
    if (document.getElementById("playbook")?.classList.contains("pb-filter-open")) closePbFilterDrawer(options);
    if (typeof closePlayerPlaybookFilters === "function") closePlayerPlaybookFilters(options);
  } else if (previousTab === "script") {
    if (document.getElementById("scriptToolsDrawer")?.classList.contains("open")) closeScriptToolsDrawer(options);
  } else if (previousTab === "callsheet") {
    if (document.getElementById("csDisplayPanel")?.classList.contains("visible")) closeDisplayPanel(options);
    if (document.getElementById("gpDrawer")?.classList.contains("gp-drawer-open")) closeGameplanDrawer(options);
  } else if (previousTab === "gameplan" && typeof closeGamePlanBulkSheet === "function") {
    closeGamePlanBulkSheet(options);
  }
}

function showTab(tabName) {
  if (typeof canAccessTab === "function" && !canAccessTab(tabName)) {
    tabName = typeof getDefaultAuthTab === "function" ? getDefaultAuthTab() : "playbook";
    if (typeof canAccessTab === "function" && !canAccessTab(tabName)) return;
  }
  if (tabName === "bulletinboard" && document.getElementById("mainApp")?.classList.contains("hidden") && typeof setWorkspaceSurface === "function") {
    setWorkspaceSurface("app");
  }

  if (currentActiveTab !== tabName) dismissTabControlSurfaces(currentActiveTab);
  document.querySelector("#mainApp > .tabs")?.classList.remove("mobile-more-open");
  if (typeof closeMobilePrimaryMore === "function") closeMobilePrimaryMore();
  closeIpadRailMore();

  // Close presentation overlay when switching tabs
  if (typeof closePlayPresentation === "function") {
    const overlay = document.getElementById("playPresentationOverlay");
    if (overlay?.classList.contains("is-open")) {
      // The user chose a new destination. Do not let the presentation's
      // player-only return route override this deliberate tab change.
      closePlayPresentation({ preserveDestination: true });
    }
  }

  currentActiveTab = tabName;
  if (document.body) document.body.dataset.activeTab = tabName;
  // The player study strip is a persistent shell element. Notify the auth
  // projection after every destination change so a dashboard/Home render or a
  // late role mutation cannot leave a partial tab group behind.
  document.dispatchEvent(
    new CustomEvent("bc:tabchange", { detail: { tabName } }),
  );
  if (typeof syncMobilePrimaryNav === "function") syncMobilePrimaryNav();

  document
    .querySelectorAll(".panel")
    .forEach((panel) => panel.classList.remove("active"));
  document.getElementById(tabName).classList.add("active");

  const tabs = document.querySelectorAll(".tab[role='tab'], .tabs-utilities-menu [data-action='showTab']");
  tabs.forEach((tab) => {
    const isActive = tab.dataset.arg === tabName;
    tab.classList.toggle("active", isActive);
    if (tab.getAttribute("role") === "tab") {
      tab.setAttribute("aria-selected", String(isActive));
      tab.removeAttribute("aria-current");
    } else {
      tab.removeAttribute("aria-selected");
      if (isActive) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
  });
  syncMainNavigationTabStop();

  // Highlight by id (robust to tab reordering and to utility tabs that live
  // inside the Utilities menu rather than the primary strip).
  const activeTabBtn = document.getElementById("tab-" + tabName);
  if (activeTabBtn?.classList.contains("tab")) {
    requestAnimationFrame(() => scrollTabStripToTab(activeTabBtn));
  }

  // Reflect utility-page selection on the Utilities menu trigger.
  const utilitiesBtn = document.getElementById("utilitiesMenuBtn");
  if (utilitiesBtn) {
    utilitiesBtn.classList.toggle("active", UTILITY_TABS.has(tabName));
  }

  // Item 32: haptic feedback on player tab switch
  if (
    document.body?.classList.contains("is-mobile-screen") &&
    document.body?.getAttribute("data-auth-role") === "player" &&
    typeof vibrateHaptic === "function"
  ) {
    vibrateHaptic(5);
  }

  if (tabName === "installation") {
    initInstallation();
  } else if (tabName === "playbook") {
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
  } else if (tabName === "signals") {
    if (typeof initSignals === "function") initSignals();
  } else if (tabName === "identity") {
    if (typeof renderIdentity === "function") renderIdentity();
  } else if (tabName === "script") {
    if (typeof ensureScriptWorkspaceReady === "function") {
      ensureScriptWorkspaceReady();
    } else if (typeof initScriptWorkspace === "function") {
      initScriptWorkspace();
    }
  } else if (tabName === "wristband") {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("tab activation start", {
        action: "showTab",
        tabName,
      });
    }
    if (wristbandCards.length === 0) {
      initWristband();
    } else {
      populateWristbandCheckboxFilters();
      renderWristbandPlays();
      renderCardTabs();
      // Render the card grid on tab activation. On mobile this also happens via
      // syncMobileShellState's shell-size change, but on desktop the size never
      // changes — without this the card diagram stays a blank white pane.
      if (typeof renderWristbandGrid === "function") renderWristbandGrid();
    }
    // Show type-choice landing if wristband is empty and no type chosen yet
    if (typeof checkShowWbLanding === "function") checkShowWbLanding();
    // Safety net: if a type is active, guarantee the card is not hidden by any
    // wb-hidden class left over from a previous syncWristbandModeSurface("") call.
    if (typeof wristbandType !== "undefined" && wristbandType) {
      document.getElementById("wristbandCard")?.classList.remove("wb-hidden");
    }
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("tab activation complete", {
        action: "showTab",
        tabName,
      });
    }
  } else if (tabName === "tendencies") {
    if (typeof ensureTendenciesReady === "function") {
      ensureTendenciesReady();
    } else {
      initTendencies();
    }
  } else if (tabName === "gameplan") {
    if (typeof initGamePlan === "function") initGamePlan();
    // Game plan uses overflow:hidden + internal scroll — ensure body scroll is
    // repaired in case tab activation briefly scrolled the document.
    if (typeof queueDesktopDocumentScrollRepair === "function") {
      queueDesktopDocumentScrollRepair("gameplan-tab");
    }
  } else if (tabName === "callsheet") {
    if (typeof ensureCallSheetReady === "function") {
      ensureCallSheetReady();
    } else if (Object.keys(callSheet).length === 0) {
      initCallSheet();
    }
    if (
      typeof callSheetNeedsInit !== "undefined" &&
      !callSheetNeedsInit &&
      typeof refreshCallSheetFromPlaybook === "function"
    ) {
      refreshCallSheetFromPlaybook();
    }
    if (typeof scheduleRenderCallSheet === "function") {
      scheduleRenderCallSheet();
    } else {
      renderCallSheet();
    }
  } else if (tabName === "offensebuilder") {
    initOffenseBuilder();
  } else if (tabName === "dashboard") {
    // Item 42: defer player dashboard render so tab-switch animation completes first
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => requestRenderDashboard(), { timeout: 250 });
    } else {
      setTimeout(requestRenderDashboard, 0);
    }
  } else if (tabName === "bulletinboard") {
    if (typeof initBulletinBoard === "function") initBulletinBoard();
  } else if (tabName === "quiz") {
    if (typeof renderQuizPage === "function") renderQuizPage();
  }

  runDraftRestoreCheckForTab(tabName);

  const TAB_TITLES = {
    playbook: "Playbook",
    signals: "Signals",
    script: "Script Builder",
    wristband: "Wristband",
    tendencies: "Tendencies",
    gameplan: "Game Plan",
    callsheet: "Call Sheet",
    installation: "Installation",
    identity: "Identity",
    offensebuilder: "Offense Builder",
    dashboard: "Dashboard",
    bulletinboard: "Bulletin Board",
    quiz: "Quiz",
  };
  document.title = `${TAB_TITLES[tabName] || tabName} — Practice Script & Playbook`;

  if (tabName !== "installation") {
    storageManager.set(STORAGE_KEYS.LAST_ACTIVE_TAB, tabName);
  }

  if (typeof updateMobileCoachDock === "function") updateMobileCoachDock();
  if (typeof queueMobileShellStateSync === "function") queueMobileShellStateSync();

  // #28: Persist last active tab per opponent (debounced to avoid excessive writes)
  clearTimeout(_lastTabSaveTimer);
  _lastTabSaveTimer = setTimeout(() => {
    const gw = getGameWeek();
    if (gw.opponentIndex === null) return;
    if (!gw.lastTabs || typeof gw.lastTabs !== "object") gw.lastTabs = {};
    gw.lastTabs[String(gw.opponentIndex)] = tabName;
    // The remembered tab is a device-only convenience. GAME_WEEK also holds
    // shared coach data, so this local navigation preference must never queue
    // a multi-megabyte workspace publish by itself.
    storageManager.set(STORAGE_KEYS.GAME_WEEK, gw, { skipCloudAutoPush: true });
  }, 600);
}
