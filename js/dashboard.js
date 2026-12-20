// Dashboard and game-week runtime helpers

let dashSearchTerm = "";
let _dashNotesTimer = null;
let _dashLastAnimatedValues = {}; // card key -> last animated value, prevents re-replay
const DASH_STALE_ARTIFACT_MS = 14 * 24 * 60 * 60 * 1000;

// Pick black/white text for a category background based on relative luminance.
// Used for the call sheet category headers in the dashboard print view.


// Build a single scouting-card column. Used by both the dashboard scouting
// summary and the printable game-plan scouting report.


/**
 * Render the Game Week Dashboard panel
 */


/**
 * Handle game week notes change
 */
function onDashNotesChange(value, sourceId = "dashNotesArea") {
  _dashSyncNotesTextareas(value, sourceId);
  const gw = getGameWeek();
  gw.notes = value;
  if (!storageManager.set(STORAGE_KEYS.GAME_WEEK, gw)) return;
  clearTimeout(_dashNotesTimer);
  _dashNotesTimer = setTimeout(() => {
    if (currentActiveTab === "dashboard" && !isPlayerDashboardRole()) {
      renderGameWeekCommandCenter(getGameWeek(), storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []));
    }
  }, 120);
}

function onMobileCoachNotesChange(value) {
  onDashNotesChange(value, "mobileCoachNotesArea");
}

function focusMobileCoachNotes() {
  const mobileEl = document.getElementById("mobileCoachNotesArea");
  const desktopEl = document.getElementById("dashNotesArea");
  const mobileVisible = mobileEl && mobileEl.offsetParent !== null;
  const el = mobileVisible ? mobileEl : desktopEl || mobileEl;
  if (!el) return;
  el.focus();
  if (typeof el.setSelectionRange === "function") {
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }
}

function focusDashOpponentSelect() {
  if (typeof showTab === "function") showTab("dashboard");
  requestAnimationFrame(() => {
    const select = document.getElementById("dashOpponentSelect");
    const target = select?.disabled
      ? document.querySelector('#dashCommandCenter [data-action="showCurrentGameWeekWork"]')
      : select;
    target?.focus();
    if (document.body.classList.contains("shell-phone")) target?.scrollIntoView({ block: "center" });
  });
}

function onDashSearchInput(value) {
  dashSearchTerm = value || "";
  requestRenderDashboard();
}

const debouncedOnDashSearchInput =
  typeof debounce === "function" ? debounce(onDashSearchInput, 120) : onDashSearchInput;
window.debouncedOnDashSearchInput = debouncedOnDashSearchInput;

async function openTeamAnnouncement(id, { isCurrent = () => true } = {}) {
  if (!id || !isCurrent()) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`/api/announcements?id=${encodeURIComponent(id)}`, {
      signal: controller.signal,
    });
    const data = response.ok ? await response.json() : null;
    if (data?.announcement?.id !== id) throw new Error("Announcement unavailable");
    if (!isCurrent()) return false;
    showModal(escapeHtml(data.announcement.body), { title: "Team announcement", iconName: "speakerphone" });
    return true;
  } catch (_) {
    if (isCurrent()) showToast("Could not open this announcement. Try again when you’re connected.", { type: "warning" });
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function getPlayerPracticeReviewVersion(practice) {
  return JSON.stringify([practice?.savedAt || "", practice?.playerPublishedAt || "", practice?.updatedAt || ""]);
}

function setPlayerReady(scriptId) {
  if (getCurrentAuthUser()?.role !== "player") return;
  const scripts = typeof getPlayerPublishedScripts === "function" ? getPlayerPublishedScripts() : [];
  const target = scripts.find((s) => String(s.id) === String(scriptId));
  if (!target) return;
  const saved = storageManager.set(STORAGE_KEYS.PLAYER_READY, {
    scriptId: String(target.id),
    version: getPlayerPracticeReviewVersion(target),
    timestamp: new Date().toISOString(),
  });
  if (saved === false) {
    showToast("Could not save your review on this device.", { type: "error" });
    return;
  }
  if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
  showToast("Practice marked reviewed on this device.", { type: "success", duration: 3000 });
  if (typeof vibrateHaptic === "function") vibrateHaptic("medium");
}

// Item 47: Push notification subscribe/settings entry point
function subscribeToPlayerNotifications() {
  if (typeof openPlayerNotificationSettings === "function") {
    openPlayerNotificationSettings();
    return;
  }
  if (typeof openNotifDrawer === "function") {
    openNotifDrawer();
    return;
  }
  showToast("Open Home before practice for coach posts and replies.", { duration: 3500, type: "info" });
}

/**
 * Render the schedule table in the dashboard
 */


/**
 * Add a game to the schedule via prompt
 */
async function addScheduleGame() {
  const week = await showPrompt("Week label:", "", {
    title: "Add Game",
    iconName: "calendar",
    placeholder: "e.g., Week 1",
  });
  if (week === null) return;
  if (!week.trim()) {
    showToast("Enter a week label before adding a game.", { type: "warning" });
    return;
  }
  const opponent = await showPrompt("Opponent name:", "", {
    title: "Add Game",
    iconName: "ball-american-football",
    placeholder: "e.g., Alabama",
  });
  if (opponent === null) return;
  if (!opponent.trim()) {
    showToast("Enter an opponent name before adding a game.", { type: "warning" });
    return;
  }
  const date = await showPrompt("Game date (optional):", "", {
    title: "Add Game",
    iconName: "calendar",
    placeholder: "e.g., Sep 6",
  });
  if (date === null) return;
  const location = await showPrompt("Location (optional):", "", {
    title: "Add Game",
    iconName: "pin",
    placeholder: "e.g., Home / @ Away",
  });
  if (location === null) return;

  const schedule = getSchedule();
  schedule.push({
    week: week.trim(),
    date: date.trim(),
    opponent: opponent.trim(),
    location: location.trim(),
  });
  if (!saveSchedule(schedule)) return;
  requestRenderDashboard();
  showToast("Game added to schedule", { duration: 2000, type: "success" });
}

function _dashScheduleSelection(element) {
  const index = Number(element.dataset.idx);
  const schedule = getSchedule();
  const game = schedule[index];
  if (game && JSON.stringify(game) === element.closest("tr")?.dataset.scheduleGame) {
    return { index, schedule, game };
  }
  _dashScheduleChanged();
  return null;
}

function _dashScheduleChanged() {
  requestRenderDashboard();
  showToast("The schedule changed. Review the current games and try again.", { type: "warning" });
}

async function removeScheduleGame(element) {
  const selection = _dashScheduleSelection(element);
  if (!selection) return;
  const { index, schedule, game } = selection;
  const baseline = JSON.stringify(schedule);
  const ok = await showConfirm(
    `Remove <strong>${escapeHtml(game.week)} vs ${escapeHtml(game.opponent)}</strong> from the schedule?`,
    { title: "Remove Game", iconName: "trash", confirmText: "Remove", danger: true, returnFocus: element },
  );
  if (!ok) return;
  if (baseline !== JSON.stringify(getSchedule())) {
    _dashScheduleChanged();
    return;
  }
  schedule.splice(index, 1);
  if (!saveSchedule(schedule)) return;
  requestRenderDashboard();
  showToast("Game removed", { duration: 2000 });
}

/**
 * Set a scheduled game as the active game week
 */
function setScheduleActive(element) {
  const selection = _dashScheduleSelection(element);
  if (!selection) return;
  const { game } = selection;

  const oppIdx =
    typeof ensureTendenciesOpponent === "function"
      ? ensureTendenciesOpponent(game.opponent)
      : -1;
  if (oppIdx < 0) return;

  if (!setGameWeek(oppIdx, game.week)) return;
  clearGameWeekArchiveSelection();
  requestRenderDashboard();
  showToast(
    `Active: ${game.week} vs ${getGameWeek().opponentName}`,
    { duration: 2500, type: "success" },
  );
}

/**
 * Render game plan summary in the dashboard
 */


/* -------------------------------------------------------------------------
   Call Sheet Cleanup — list empty / under-target categories with picker
   ------------------------------------------------------------------------- */


function dashOpenCallSheetCategory(categoryId) {
  if (typeof showTab === "function") showTab("callsheet");
  setTimeout(() => {
    const el = document.querySelector(`[data-cs-category="${categoryId}"], #cs-cat-${categoryId}, .cs-category[data-id="${categoryId}"]`);
    if (el) {
      scrollElementWithinPanel(el, { behavior: "smooth", block: "center" });
      el.classList.add("highlighted");
      setTimeout(() => el.classList.remove("highlighted"), 1600);
    }
  }, 250);
}

async function dashFillCategoryFromGamePlan(categoryId) {
  if (!categoryId) return;
  const gw = getGameWeek();
  if (!gw.opponentName) {
    showToast("Select an opponent first.", { type: "warning" });
    return;
  }
  const target = _csPrepareTransfer();
  if (!target) return;
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return;
  const dn =
    typeof getCategoryDisplayName === "function" ? getCategoryDisplayName(cat) : cat.name;

  const draft = _dashDraftedTargets(gw.opponentName);
  if (!draft.count) {
    showToast(`No Game Plan plays drafted for ${gw.opponentName}.`, { type: "warning" });
    return;
  }
  const matches = draft.targets.get(categoryId) || [];
  if (matches.length === 0) {
    showToast(`No Game Plan plays match "${dn}" yet.`, { type: "warning", duration: 3500 });
    return;
  }
  const source = JSON.stringify(matches);

  // Identify which are already in this category to pre-disable
  const cur = callSheet[categoryId] || { left: [], right: [] };
  const already = [...(cur.left || []), ...(cur.right || [])].filter((row) => row && !row._blank && !row._divider);

  const findOpener = () => document.querySelector(
    `#dashCleanupSection [data-action="dashFillCategoryFromGamePlan"][data-arg="${CSS.escape(categoryId)}"]`,
  );
  const opener = findOpener();
  const previous = document.getElementById("dashFillPickerOverlay");
  if (previous) {
    closeLayer(previous, { returnFocus: false });
    previous.remove();
  }

  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = "dashFillPickerOverlay";
  const rows = matches
    .map(({ play: p, explicit }, i) => {
      const isDup = already.some((row) => gamePlanTransferCallsMatch(row, p));
      const call =
        typeof getFullCall === "function"
          ? getFullCall(getCallSheetEffectivePlay(p))
          : escapeHtml(p.play || p.formation || "");
      return `<label class="dash-fill-row" style="display:flex;gap:var(--space-sm);padding:6px 8px;border-bottom:1px solid var(--color-border-light);${isDup ? "opacity:0.5;" : ""}">
        <input type="checkbox" class="dash-fill-check" data-idx="${i}" ${isDup ? "disabled" : "checked"} />
        <span style="flex:1;font-family:var(--font-mono);font-size:var(--font-size-sm);">${call}${explicit ? " · Game Plan target" : ""}</span>
        ${isDup ? `<span style="color:var(--color-text-muted);font-size:var(--font-size-xs);">already added</span>` : ""}
      </label>`;
    })
    .join("");

  overlay.innerHTML = `
    <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="dashFillTitle" style="max-width:720px;">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">${communicationIcon("inbox")}</span>
        <h3 class="custom-modal-title" id="dashFillTitle">Fill "${escapeHtml(dn)}" from Game Plan</h3>
      </div>
      <div class="custom-modal-body" style="max-height:60vh;overflow:auto;">
        <p style="font-size:var(--font-size-sm);color:var(--color-text-muted);margin:0 0 var(--space-sm);">
          ${matches.length} play${matches.length === 1 ? "" : "s"} from <strong>${escapeHtml(gw.opponentName)}</strong>'s Game Plan match this category.
          Hash-routing (left/right) uses each play's preferred hash.
        </p>
        <div style="display:flex;gap:var(--space-xs);margin-bottom:var(--space-sm);">
          <button class="btn btn-sm" id="dashFillSelectAll">Select All</button>
          <button class="btn btn-sm" id="dashFillSelectNone">Select None</button>
        </div>
        <div id="dashFillRows" style="border:1px solid var(--color-border-light);border-radius:var(--radius-sm);">${rows}</div>
      </div>
      <div class="custom-modal-actions">
        <button class="btn btn-sm" id="dashFillCancel">Cancel</button>
        <button class="btn btn-sm btn-primary" id="dashFillAdd">Add Selected</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => {
    closeLayer(overlay);
    overlay.remove();
    if (!opener?.isConnected) {
      focusLayerElement(findOpener() || document.getElementById("dashCleanupTitle"));
    }
  };

  const cancel = overlay.querySelector("#dashFillCancel");
  cancel.addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  openLayer(overlay, {
    scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: cancel,
    returnFocus: opener,
    onEscape: close,
  });

  let emptySelectionWarning = null;
  const clearEmptySelectionWarning = () => {
    if (overlay.querySelector(".dash-fill-check:checked:not(:disabled)")) {
      emptySelectionWarning?.remove();
      emptySelectionWarning = null;
    }
  };
  overlay.addEventListener("change", clearEmptySelectionWarning);
  overlay.querySelector("#dashFillSelectAll").addEventListener("click", () => {
    overlay.querySelectorAll(".dash-fill-check:not(:disabled)").forEach((el) => { el.checked = true; });
    clearEmptySelectionWarning();
  });
  overlay.querySelector("#dashFillSelectNone").addEventListener("click", () => {
    overlay.querySelectorAll(".dash-fill-check").forEach((el) => { el.checked = false; });
  });

  overlay.querySelector("#dashFillAdd").addEventListener("click", () => {
    const checked = Array.from(overlay.querySelectorAll(".dash-fill-check:checked:not(:disabled)"));
    if (checked.length === 0) {
      emptySelectionWarning = showToast("Nothing selected.", { type: "warning" });
      return;
    }

    const currentWeek = getGameWeek();
    if (!_csTransferIsCurrent(target) || getSelectedGameWeekArchive() ||
        currentWeek.opponentId !== gw.opponentId || currentWeek.opponentName !== gw.opponentName ||
        currentWeek.weekLabel !== gw.weekLabel ||
        JSON.stringify(_dashDraftedTargets(gw.opponentName).targets.get(categoryId) || []) !== source) {
      close();
      _csTransferChanged();
      return;
    }

    let added = 0;
    checked.forEach((el) => {
      const item = matches[Number(el.dataset.idx)];
      if (item && _gpPushPlayIntoCategory(item.play, categoryId, null, item.explicit ? "Dashboard · Game Plan target" : "Dashboard · Drafted call")) added += 1;
    });
    if (!added) {
      close();
      showToast("No new plays added (all duplicates).", { type: "warning" });
      return;
    }

    const saved = saveCallSheet();
    renderCallSheet();
    renderDashCallSheetCleanup();
    close();
    if (saved && !hasUnsavedCallSheetWrites()) {
      showToast(`Added ${added} play${added === 1 ? "" : "s"} to "${dn}".`, { type: "success", duration: 2200 });
    }
  });
}

/**
 * Switch to playbook tab with game plan filter active
 */
function filterPlaybookToGamePlan() {
  showTab("playbook");
  const toggle = document.getElementById("pbGamePlanFilter");
  if (toggle && !toggle.checked) {
    toggle.checked = true;
    filterPlays();
  }
}

/**
 * Print Full Game Plan — consolidated print with scouting, call sheet, and notes
 */


/**
 * Handle opponent selection change on dashboard (#27: warn on unsaved state)
 */
async function onDashOpponentChange(value) {
  const selected = value === "" ? null : storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [])[Number(value)];
  const restoreSelection = () => {
    const sel = document.getElementById("dashOpponentSelect");
    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    const { index } = resolveGameWeekOpponent(opponents);
    if (sel) sel.value = index === null ? "" : String(index);
    requestRenderDashboard();
  };
  if (value !== "" && !selected) {
    restoreSelection();
    return;
  }
  if (scriptDirty || wristbandDirty) {
    const proceed = await showConfirm(
      "You have unsaved changes to your script or wristband. Switch opponents anyway?",
      { title: "Unsaved Changes", confirmText: "Switch Anyway", cancelText: "Stay", danger: true },
    );
    if (!proceed) {
      restoreSelection();
      return;
    }
  }
  const idx = selected ? resolveGameWeekOpponent(storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []), {
    opponentId: selected.id,
    opponentName: selected.name,
  }).index : null;
  if (selected && idx === null) {
    restoreSelection();
    showToast("That opponent is no longer available.", { type: "warning" });
    return;
  }
  const weekLabel = document.getElementById("dashWeekLabel")?.value.trim() || "";
  if (!setGameWeek(idx, weekLabel)) {
    restoreSelection();
    return;
  }
  requestRenderDashboard();
  const gw = getGameWeek();
  if (gw.opponentName) {
    showToast(`Active opponent: ${gw.opponentName}`);
    // #28: Restore last active tab for this opponent if recorded
    const savedTab = getGameWeekResumeTab(gw);
    if (savedTab) setTimeout(() => continueToModule(savedTab), 0);
  } else {
    showToast("Opponent cleared");
  }
}

/**
 * Handle week label change on dashboard
 */
function onDashWeekLabelChange(value) {
  const gw = getGameWeek();
  gw.weekLabel = value.trim();
  if (!storageManager.set(STORAGE_KEYS.GAME_WEEK, gw)) return;
  updateGameWeekBar();
  requestRenderDashboard();
}

/**
 * Navigate to a tab from the dashboard quick links
 */
function dashGoToTab(tabName) {
  document.getElementById("tab-" + tabName)?.click();
}

// ── Game Week lifecycle actions (#54-55) ────────────────────────────────────

const GAME_WEEK_WORK_TABS = new Set(["gameplan", "script", "callsheet", "wristband", "tendencies"]);

const GAME_WEEK_ARCHIVE_LIMIT = 20;

function getGameWeekArchiveOwner() {
  const user = getCurrentAuthUser();
  if (user?.role !== "coach" && user?.role !== "admin") return null;
  return JSON.stringify([user.teamId, user.d1UserId || user.username]);
}

function getGameWeekArchiveEntries() {
  const entries = storageManager.get(STORAGE_KEYS.GAME_WEEK_ARCHIVE, []);
  return Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry === "object") : [];
}

function getGameWeekArchiveKey(entry) {
  return entry.archiveId || JSON.stringify([entry.archivedAt, entry.opponentId, entry.opponentName, entry.weekLabel]);
}

// The season namespace is applied by storageManager. Private copies also
// need an account boundary because the original workspace shares one key.
function getSelectedGameWeekArchive() {
  const owner = getGameWeekArchiveOwner();
  if (!owner) return null;
  const local = storageManager.get(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, {})[owner];
  if (!local?.selected) return null;
  const entry = getGameWeekArchiveEntries().find((item) => getGameWeekArchiveKey(item) === local.selected);
  return entry ? { entry, snapshot: local.snapshots?.[local.selected] || null } : null;
}

function selectGameWeekArchive(owner, selected) {
  const local = storageManager.get(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, {});
  if ((local[owner]?.selected ?? null) === selected) return true;
  local[owner] = { ...local[owner], selected };
  return storageManager.set(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, local, { skipCloudAutoPush: true });
}

function clearGameWeekArchiveSelection() {
  const owner = getGameWeekArchiveOwner();
  return !owner || selectGameWeekArchive(owner, null);
}

function showCurrentGameWeekWork() {
  if (!clearGameWeekArchiveSelection()) return;
  requestRenderDashboard();
  focusLayerElement(document.querySelector('#dashboard [data-action="showGameWeekArchive"]'));
}

function captureGameWeekArtifacts() {
  const template = document.createElement("template");
  const plainText = (html) => {
    template.innerHTML = html;
    return template.content.textContent.trim();
  };
  const scriptOptions = getScriptDisplayOptions();
  const scriptGroups = [];
  const opening = { title: "Opening calls", calls: [] };
  let period = opening;
  for (const play of script) {
    if (!play) continue;
    if (play.isSeparator) {
      if (period !== opening || period.calls.length) scriptGroups.push(period);
      period = { title: play.label || "Period", note: play.notes, calls: [] };
      continue;
    }
    const reps = play.reps ?? 1;
    period.calls.push({
      text: getScriptFullCallText(play, scriptOptions) || play.play || play.oneWord || "Unnamed call",
      detail: [`${reps} ${reps === 1 ? "rep" : "reps"}`, play.notes].filter(Boolean).join(" · "),
    });
  }
  if (period !== opening || period.calls.length) scriptGroups.push(period);

  const wristband = getLiveWristbandTransferRecord();
  const wristbandOptions = getWristbandDisplayOptions();
  const cellsPerCard = getWristbandRecordCellCount(wristband);
  const columns = getWristbandRecordColumns(wristband);
  const order = getWristbandCellIndexesInNumberOrder(cellsPerCard, columns);
  const wristbandGroups = wristband.cards.map((card, cardIndex) => {
    const absorbed = getWristbandCardAbsorbedSet(cardIndex);
    const calls = [];
    for (const cellIndex of order) {
      if (absorbed.has(cellIndex)) continue;
      const play = card.data?.[cellIndex];
      const custom = wristband.cellStyles[getWristbandCellCustomizationKey(cardIndex, cellIndex)] || {};
      const call = play ? renderWristbandCellCall(play, custom, wristbandOptions) : "";
      const writeIn = renderWristbandCellWriteIn(custom, { forceStandalone: !play, displayOptions: wristbandOptions });
      const text = plainText(`${call} ${writeIn}`);
      if (text) calls.push({ text, number: getWristbandRecordCellNumber(wristband, cardIndex, cellIndex, cellsPerCard) });
    }
    return { title: card.name || `Card ${cardIndex + 1}`, note: card.description, calls };
  });

  const board = { ..._gpCreateEmptyBoard(), ..._gpLoadBoards()[_gpActiveOpponentKey()] };
  const boardGroups = _gpGetBoardBoxes(board, { includeHidden: true }).map((box) => ({
    title: box.label,
    note: board.notes?.[box.id],
    calls: _gpBoxTransferPlays(board, box.id).map((play) => ({
      text: plainText(_gpRenderCallHtml(_gpBoxDisplayPlay(play))) || play.oneWord || "Unnamed call",
      number: board.loadedWristband ? _gpWristbandNumberFor(play, board) : play.wristbandNumber,
    })),
  }));

  const sheetOptions = getCallSheetDisplayOptions();
  const sheetGroups = ["front", "back"].flatMap((page) => getCallSheetCategoriesForPage(page).flatMap((category) => {
    const name = getCategoryDisplayName(category);
    const data = callSheet[category.id];
    const note = csNotes[category.id];
    const left = data?.left || [];
    const right = data?.right || [];
    const groups = getCallSheetCategoryColumnMode(category.id) === "single"
      ? [{ title: name, rows: [...left, ...right] }]
      : [{ title: `${name} · Left Hash`, rows: left }, { title: `${name} · Right Hash`, rows: right }];
    return groups.map(({ title, rows }) => ({
      title,
      note,
      calls: rows.filter((row) => row && !row._blank && !row._divider).map((row) => {
        const play = getCallSheetEffectivePlay(row);
        const options = getCallSheetPlayDisplayOptions(play, sheetOptions);
        return {
          text: plainText(getCallSheetVisiblePlayText(play, options, "Unnamed call")) || play.play || play.oneWord || "Unnamed call",
          number: play.wristbandNumber,
          detail: play.cellNote,
        };
      }),
    }));
  }));

  return {
    artifacts: {
      script: { title: document.getElementById("scriptName")?.value, groups: scriptGroups },
      wristband: {
        title: document.getElementById("wbActiveSaveTitle")?.textContent,
        groups: wristbandGroups.filter((group) => group.calls.length || group.note),
      },
      gameplan: { title: board.sheetTitle || board.activeSnapshotName, groups: boardGroups.filter((group) => group.calls.length || group.note) },
      callsheet: {
        title: callSheetSettings.activeSavedCallSheetName,
        groups: sheetGroups.filter((group) => group.calls.length || group.note),
      },
    },
  };
}

function getGameWeekResumeTab(gw) {
  const saved = gw.lastTabs?.[gw.opponentId];
  if (GAME_WEEK_WORK_TABS.has(saved)) return saved;
  const legacy = gw.lastTabs?.[String(gw.opponentIndex)];
  return GAME_WEEK_WORK_TABS.has(legacy) ? legacy : "";
}

function resolveGameWeekTaskOpponent({ opponentId, opponentName, opponentIndex }) {
  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  return resolveGameWeekOpponent(opponents, {
    opponentId,
    opponentName,
    // A saved index is only authoritative for legacy records without an identity.
    opponentIndex: opponentId || opponentName ? null : opponentIndex,
  });
}

/**
 * Guided wizard to start a fresh game week (#54).
 * Prompts for week label and opponent, then calls setGameWeek().
 * Does not delete any saved data — only changes the active assignment.
 */
async function startNewGameWeek() {
  const gw = getGameWeek();

  if (gw.opponentName) {
    const ok = await showConfirm(
      `<p>Start a new game week? The current assignment (<strong>${escapeHtml(gw.opponentName)}${gw.weekLabel ? " — " + escapeHtml(gw.weekLabel) : ""}</strong>) will be replaced.</p>
       <p>Your scouting reports, game plan, script, and other saved data are not deleted.</p>`,
      { title: "Start New Game Week", iconName: "calendar", confirmText: "Start New Week", cancelText: "Keep Current" },
    );
    if (!ok) return;
  }

  const weekLabel = await showPrompt(
    "Enter a label for this game week:",
    gw.weekLabel || "",
    { title: "New Game Week", iconName: "calendar", placeholder: "Week 8" },
  );
  if (weekLabel === null) return;

  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  let opponentIndex = null;
  let oppName = "";

  if (opponents.length > 0) {
    const items = [
      { value: "__none__", label: "— No opponent (clear current)" },
      ...opponents.map((opp, i) => ({ value: String(i), label: opp.name })),
    ];
    const picked = await showListPicker(
      "Select the opponent for this week:",
      items,
      { title: "New Game Week — Opponent", iconName: "ball-american-football" },
    );
    if (picked === null) return;
    if (picked !== "__none__") {
      const requested = opponents[Number(picked)];
      const { opponent, index } = resolveGameWeekTaskOpponent({
        opponentId: requested.id,
        opponentName: requested.name,
      });
      if (!opponent) {
        showToast("This opponent is no longer available.", { type: "warning" });
        return;
      }
      opponentIndex = index;
      oppName = opponent.name;
    }
  }

  if (setGameWeek(opponentIndex, weekLabel.trim()) === false) return;
  clearGameWeekArchiveSelection();

  showToast(
    `Game week started${weekLabel.trim() ? ": " + weekLabel.trim() : ""}${oppName ? " vs " + oppName : ""}.`,
    { duration: 3500, type: "success" },
  );

  if (typeof requestRenderDashboard === "function") requestRenderDashboard();
}

/**
 * Duplicate the current game week for a rematch or repeat matchup (#43).
 */
async function duplicateGameWeek() {
  const gw = getGameWeek();
  const defaultLabel = gw.weekLabel ? `${gw.weekLabel} (Rematch)` : "Rematch";
  const weekLabel = await showPrompt(
    "Enter a label for the duplicate game week:",
    defaultLabel,
    { title: "Duplicate Game Week", placeholder: "Week 12 — Rematch" },
  );
  if (weekLabel === null) return;
  const { index } = resolveGameWeekTaskOpponent(gw);
  if (index === null && gw.opponentName) {
    showToast("This opponent is no longer available.", { type: "warning" });
    return;
  }
  if (setGameWeek(index, weekLabel.trim()) === false) return;
  clearGameWeekArchiveSelection();
  showToast("Game week duplicated.", { type: "success" });
  if (typeof requestRenderDashboard === "function") requestRenderDashboard();
}

/**
 * Archive the current game week snapshot (#44).
 */
function archiveGameWeek() {
  const owner = getGameWeekArchiveOwner();
  if (!owner || !canEditUser() || getSelectedGameWeekArchive()) return;
  const gw = getGameWeek();
  if (!gw.opponentName && !gw.weekLabel) {
    showModal("No active game week to archive.", { title: "Archive", iconName: "archive" });
    return;
  }
  const archiveId = createPlayId("week");
  const schedule = _dashFindScheduleGame(gw, getSchedule());
  const entry = {
    ...gw,
    archiveId,
    archivedAt: new Date().toISOString(),
    scheduleDate: schedule?.date,
    scheduleLocation: schedule?.location,
  };
  const archive = [entry, ...getGameWeekArchiveEntries()].slice(0, GAME_WEEK_ARCHIVE_LIMIT);
  const previous = storageManager.get(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, {});
  const snapshots = { ...previous[owner]?.snapshots, [archiveId]: captureGameWeekArtifacts() };
  const kept = Object.entries(snapshots).slice(-GAME_WEEK_ARCHIVE_LIMIT);
  const local = { ...previous, [owner]: { selected: null, snapshots: Object.fromEntries(kept) } };
  // Make the private copy durable before publishing its archive reference.
  const localOptions = { skipCloudAutoPush: true };
  if (!storageManager.set(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, local, localOptions)) return;
  if (!storageManager.set(STORAGE_KEYS.GAME_WEEK_ARCHIVE, archive)) {
    storageManager.set(STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE, previous, localOptions);
    return;
  }
  showToast("Game week archived.", { type: "success" });
}

/**
 * Show the game week archive and optionally restore an entry (#44).
 */
async function showGameWeekArchive(trigger) {
  const owner = getGameWeekArchiveOwner();
  if (!owner) return;
  const archive = getGameWeekArchiveEntries();
  if (archive.length === 0) {
    await showModal("No archived game weeks.", { title: "Game Week Archive", iconName: "archive", returnFocus: trigger });
    return;
  }
  const items = archive.map((entry, i) => {
    const opp = entry.opponentName || "(no opponent)";
    const week = entry.weekLabel || "(no label)";
    const date = entry.archivedAt ? new Date(entry.archivedAt).toLocaleDateString() : "";
    return {
      value: String(i),
      label: `${opp} — ${week}${date ? " (archived " + date + ")" : ""}`,
    };
  });
  const picked = await showListPicker("Restore a game week:", items, {
    title: "Game Week Archive",
    iconName: "archive",
    returnFocus: trigger,
  });
  if (picked === null) return;
  const entry = archive[parseInt(picked, 10)];
  if (!entry) return;
  const ok = await showConfirm(
    `<p>Restore game week: <strong>${escapeHtml(entry.opponentName || "(no opponent)")}</strong>${entry.weekLabel ? " — " + escapeHtml(entry.weekLabel) : ""}?</p><p>The Dashboard opens a read-only copy for review. The current assignment and drafts stay in place.</p>`,
    { title: "Restore Game Week", confirmText: "Restore", cancelText: "Cancel", returnFocus: trigger },
  );
  if (!ok || getGameWeekArchiveOwner() !== owner) return;
  const key = getGameWeekArchiveKey(entry);
  if (!getGameWeekArchiveEntries().some((item) => getGameWeekArchiveKey(item) === key)) {
    showToast("This archived week is no longer available.", { type: "warning" });
    return;
  }
  if (!selectGameWeekArchive(owner, key)) return;
  requestRenderDashboard();
  showToast("Game week restored.", { type: "success" });
}

/**
 * Resume the current game week by navigating to the last active work module (#55).
 * Falls back to the game plan tab if no prior tab is recorded.
 */
function resumeCurrentWeek(trigger) {
  const archive = getSelectedGameWeekArchive();
  if (archive) {
    const saved = getGameWeekResumeTab(archive.entry);
    const preferred = [saved, "gameplan", "script", "callsheet", "wristband"].find((tab) => tab && tab !== "tendencies" && canAccessTab(tab));
    if (preferred) continueToModule(preferred, trigger);
    return;
  }
  const gw = getGameWeek();
  if (!gw.opponentName) {
    showToast("No active game week. Use \"Start New Week\" to begin.", { type: "info", duration: 3000 });
    return;
  }
  continueToModule(getGameWeekResumeTab(gw) || "gameplan", trigger);
}

function continueToModule(tabName, trigger) {
  const archive = currentActiveTab === "dashboard" && GAME_WEEK_WORK_TABS.has(tabName)
    ? getSelectedGameWeekArchive() : null;
  if (archive) {
    if (!canAccessTab(tabName)) return;
    if (tabName !== "tendencies") {
      openArchivedGameWeekArtifact(archive, tabName, trigger);
      return;
    }
    const { index } = resolveGameWeekTaskOpponent(archive.entry);
    if (index === null) return;
    showTab(tabName);
    if (currentActiveTab === "tendencies") selectTendenciesOpponent(index);
    return;
  }
  showTab(tabName);
  if (tabName !== "tendencies" || currentActiveTab !== "tendencies") return;
  const { index } = resolveGameWeekOpponent(tendenciesOpponents);
  if (index !== null) selectTendenciesOpponent(index);
}
