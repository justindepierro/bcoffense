let teamSettingsAutosaveTimer = null;
let teamDepthDragState = null;
let teamSettingsViewState = null;
let teamPortalMotdEditVersion = 0;
const teamPortalMotdDrafts = new Map();
let teamAnnouncementView = null;
const teamAnnouncementDrafts = new Map();
const teamAnnouncementSends = new Set();
const teamRosterBrowseState = { query: "", filter: "all", editingPlayerId: "" };
const TEAM_ROSTER_FILTERS = new Set([
  "all",
  "linked",
  "unlinked",
  "missing-position",
  "skill",
  "linemen",
]);

const TEAM_ROSTER_POSITION_OPTIONS = [
  { value: "Q", label: "Q" },
  { value: "F", label: "F" },
  { value: "H", label: "H" },
  { value: "X", label: "X" },
  { value: "Z", label: "Z" },
  { value: "Y", label: "Y" },
  { value: "LT", label: "LT" },
  { value: "LG", label: "LG" },
  { value: "C", label: "C" },
  { value: "RG", label: "RG" },
  { value: "RT", label: "RT" },
];
const TEAM_SETTINGS_SURFACES = new Set(["home", "identity", "roster", "personnel", "portal"]);

function normalizeTeamSettingsSurface(value = "") {
  const surface = String(value || "").trim().toLowerCase();
  return TEAM_SETTINGS_SURFACES.has(surface) ? surface : "home";
}

function normalizeTeamRosterPosition(value = "") {
  const raw = String(value || "").trim().toUpperCase();
  const aliases = {
    QB: "Q",
    RB: "F",
    TB: "F",
    HB: "F",
    FB: "H",
  };
  const normalized = aliases[raw] || raw;
  return TEAM_ROSTER_POSITION_OPTIONS.some((option) => option.value === normalized)
    ? normalized
    : normalized;
}

function buildTeamRosterPositionOptions(selectedValue = "", blankLabel = "Position") {
  const selected = normalizeTeamRosterPosition(selectedValue);
  return [
    `<option value=""${selected ? "" : " selected"}>${escapeHtml(blankLabel)}</option>`,
    ...TEAM_ROSTER_POSITION_OPTIONS.map((option) => (
      `<option value="${escapeAttr(option.value)}"${option.value === selected ? " selected" : ""}>${escapeHtml(option.label)}</option>`
    )),
  ].join("");
}

function normalizeTeamSettingsCollapsedState(state = {}) {
  return {
    surface: normalizeTeamSettingsSurface(state?.surface),
    roster: Boolean(state?.roster),
    packages: Boolean(state?.packages),
    swaps: Boolean(state?.swaps),
    portal: Boolean(state?.portal),
    expandedPersonnel: Array.isArray(state?.expandedPersonnel)
      ? [...new Set(state.expandedPersonnel.map((value) => String(value || "").trim()).filter(Boolean))]
      : [],
    expandedSubPackages: Array.isArray(state?.expandedSubPackages)
      ? [...new Set(state.expandedSubPackages.map((value) => String(value || "").trim()).filter(Boolean))]
      : [],
  };
}

function getTeamSettingsCollapsedState() {
  return normalizeTeamSettingsCollapsedState(
    storageManager.get(STORAGE_KEYS.TEAM_SETTINGS_COLLAPSED, {}),
  );
}

function saveTeamSettingsCollapsedState(state) {
  const normalized = normalizeTeamSettingsCollapsedState(state);
  storageManager.set(STORAGE_KEYS.TEAM_SETTINGS_COLLAPSED, normalized);
  return normalized;
}

function setTeamSettingsPanelCollapsed(panelKey, isCollapsed) {
  const state = getTeamSettingsCollapsedState();
  state[panelKey] = Boolean(isCollapsed);
  saveTeamSettingsCollapsedState(state);
}

function setTeamSettingsSurface(surface = "home") {
  const nextSurface = normalizeTeamSettingsSurface(surface);
  const state = getTeamSettingsCollapsedState();
  state.surface = nextSurface;
  // Opening a workspace should reveal its first useful control instead of
  // dropping the coach into a second collapsed layer.
  if (nextSurface === "roster") state.roster = false;
  if (nextSurface === "personnel") {
    state.packages = false;
    state.swaps = false;
  }
  if (nextSurface === "portal") state.portal = false;
  saveTeamSettingsCollapsedState(state);
  renderTeamSettings();
}

function getTeamPackageRowStateKey(kind) {
  return kind === "sub-package" ? "expandedSubPackages" : "expandedPersonnel";
}

function isTeamPackageRowExpanded(kind, itemKey) {
  const state = getTeamSettingsCollapsedState();
  return state[getTeamPackageRowStateKey(kind)].includes(String(itemKey || "").trim());
}

function setTeamPackageRowExpanded(kind, itemKey, isExpanded) {
  const key = String(itemKey || "").trim();
  if (!key) return;
  const state = getTeamSettingsCollapsedState();
  const stateKey = getTeamPackageRowStateKey(kind);
  const expanded = new Set(state[stateKey]);
  if (isExpanded) expanded.add(key);
  else expanded.delete(key);
  state[stateKey] = [...expanded];
  saveTeamSettingsCollapsedState(state);
}

function toggleTeamPackageRow(kind, itemKey) {
  setTeamPackageRowExpanded(kind, itemKey, !isTeamPackageRowExpanded(kind, itemKey));
  renderTeamSettings();
}

function formatTeamCountLabel(count, singular, plural = null) {
  return `${count} ${count === 1 ? singular : (plural || `${singular}s`)}`;
}

function captureTeamSettingsViewState() {
  const section = document.querySelector(".team-settings-section");
  if (!section) return null;

  const activeEl = document.activeElement;
  const hasTeamFocus = Boolean(activeEl && section.contains(activeEl));
  const focus = hasTeamFocus
    ? {
      id: activeEl.id || "",
      field: activeEl.dataset.field || "",
      action: activeEl.matches(".team-slot-sub-add") ? activeEl.dataset.action : "",
      playerId: activeEl.dataset.playerId || "",
      depthKind: activeEl.dataset.depthKind || "",
      packageIndex: activeEl.dataset.packageIndex || "",
      groupIndex: activeEl.dataset.groupIndex || "",
      itemIndex: activeEl.dataset.itemIndex || "",
      slot: activeEl.dataset.slot || "",
      depthIndex: activeEl.dataset.depthIndex || "",
      selectionStart:
        typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null,
      selectionEnd:
        typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null,
    }
    : null;

  return {
    scrollY: window.scrollY,
    focus,
  };
}

function findTeamSettingsFocusTarget(focus) {
  if (!focus) return null;
  if (focus.id) {
    const byId = document.getElementById(focus.id);
    if (byId) return byId;
  }

  const selectors = [];
  if (focus.field) selectors.push(`[data-field="${escapeAttr(focus.field)}"]`);
  if (focus.action) selectors.push(`[data-action="${escapeAttr(focus.action)}"]`);
  if (focus.playerId) selectors.push(`[data-player-id="${escapeAttr(focus.playerId)}"]`);
  if (focus.depthKind) selectors.push(`[data-depth-kind="${escapeAttr(focus.depthKind)}"]`);
  if (focus.packageIndex) selectors.push(`[data-package-index="${escapeAttr(focus.packageIndex)}"]`);
  if (focus.groupIndex) selectors.push(`[data-group-index="${escapeAttr(focus.groupIndex)}"]`);
  if (focus.itemIndex) selectors.push(`[data-item-index="${escapeAttr(focus.itemIndex)}"]`);
  if (focus.slot) selectors.push(`[data-slot="${escapeAttr(focus.slot)}"]`);
  if (focus.depthIndex) selectors.push(`[data-depth-index="${escapeAttr(focus.depthIndex)}"]`);
  if (!selectors.length) return null;
  return document.querySelector(selectors.join(""));
}

function restoreTeamSettingsViewState(state) {
  if (!state) return;
  const activeAfterRender = document.activeElement;
  requestAnimationFrame(() => {
    if (document.activeElement !== activeAfterRender) return;
    if (typeof state.scrollY === "number") window.scrollTo(0, state.scrollY);
    const target = findTeamSettingsFocusTarget(state.focus);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (
      typeof state.focus?.selectionStart === "number" &&
      typeof state.focus?.selectionEnd === "number" &&
      typeof target.setSelectionRange === "function"
    ) {
      target.setSelectionRange(state.focus.selectionStart, state.focus.selectionEnd);
    }
  });
}

function buildTeamSettingsRosterSummary(roster) {
  if (!roster.length) return "No roster loaded yet.";
  const positionCounts = new Map();
  const linkedCount = roster.filter((player) => player.accountUsername).length;
  roster.forEach((player) => {
    const key = String(player.primaryPosition || player.position || "UNASSIGNED").trim() || "UNASSIGNED";
    positionCounts.set(key, (positionCounts.get(key) || 0) + 1);
  });
  const topPositions = [...positionCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 3)
    .map(([position, count]) => `${position} ${count}`)
    .join(" | ");
  return `${formatTeamCountLabel(roster.length, "player")} | ${formatTeamCountLabel(linkedCount, "linked account")} | ${topPositions}`;
}

function getTeamRosterBrowseText(player = {}) {
  return [
    player.number,
    player.name,
    player.primaryPosition || player.position,
    player.secondaryPosition,
    player.positionGroup,
    player.accountUsername,
    ...(Array.isArray(player.tags) ? player.tags : []),
  ].join(" ").toLowerCase();
}

function getVisibleTeamRoster(roster = []) {
  const query = String(teamRosterBrowseState.query || "")
    .trim()
    .toLowerCase()
    .replace(/(^|\s)#(?=\S)/g, "$1");
  const filter = String(teamRosterBrowseState.filter || "all");
  return roster.filter((player) => {
    if (query && !getTeamRosterBrowseText(player).includes(query)) return false;
    if (filter === "linked") return Boolean(String(player.accountUsername || "").trim());
    if (filter === "unlinked") return !String(player.accountUsername || "").trim();
    if (filter === "missing-position") return !String(player.primaryPosition || player.position || "").trim();
    if (filter === "skill" || filter === "linemen") return player.positionGroup === filter;
    return true;
  });
}

function setTeamRosterFilter(filter = "all") {
  const nextFilter = TEAM_ROSTER_FILTERS.has(String(filter || ""))
    ? String(filter)
    : "all";
  teamRosterBrowseState.filter = nextFilter;
  teamRosterBrowseState.editingPlayerId = "";
  const filterInput = document.getElementById("teamRosterFilterInput");
  if (filterInput) filterInput.value = nextFilter;
  renderTeamRosterList();
}

function toggleTeamRosterPlayerEdit(playerId = "") {
  const nextId = String(playerId || "").trim();
  teamRosterBrowseState.editingPlayerId = teamRosterBrowseState.editingPlayerId === nextId ? "" : nextId;
  renderTeamRosterList();
  document.querySelector(`#teamRosterList .team-roster-edit-toggle[data-arg="${CSS.escape(nextId)}"]`)
    ?.focus({ preventScroll: true });
}

function buildTeamRosterListMarkup(roster = []) {
  const visible = getVisibleTeamRoster(roster);
  const count = document.getElementById("teamRosterVisibleCount");
  if (count) count.textContent = `${visible.length} of ${roster.length}`;
  if (!roster.length) return '<div class="team-settings-empty">No roster yet. Add players one at a time or paste a roster above.</div>';
  if (!visible.length) return '<div class="team-settings-empty">No players match that roster search or filter.</div>';
  return `<div class="team-roster-grid-head" aria-hidden="true">
      <span>#</span><span>Player</span><span>Position</span><span>Portal account</span><span>Groups</span><span>Tools</span>
    </div>${visible.map((player) => {
      const playerId = escapeAttr(player.id);
      const isEditing = teamRosterBrowseState.editingPlayerId === String(player.id || "");
      const position = [player.primaryPosition || player.position, player.secondaryPosition].filter(Boolean).join(" / ") || "Position not set";
      const tags = Array.isArray(player.tags) ? player.tags : [];
      return `<div class="team-roster-row ${isEditing ? "is-editing" : ""}" data-player-id="${playerId}">
        <span class="team-roster-cell team-roster-cell--num">${escapeHtml(player.number || "—")}</span>
        <div class="team-roster-player"><strong>${escapeHtml(player.name || "Unnamed player")}</strong><small>${escapeHtml(player.positionGroup || "Roster")}</small></div>
        <span class="team-roster-position-summary">${escapeHtml(position)}</span>
        <button type="button" class="team-roster-account-link ${player.accountUsername ? "is-linked" : ""}" data-action="openPlayersAdmin" data-arg="${playerId}" title="Manage ${escapeHtml(player.name)}'s portal account link"><span aria-hidden="true">${player.accountUsername ? "🔗" : "＋"}</span><span>${escapeHtml(player.accountUsername || "Link account")}</span></button>
        <div class="team-roster-tag-chips" aria-label="Current homework groups">${tags.map((tag) => `<span>#${escapeHtml(String(tag).replace(/^#/, ""))}</span>`).join("") || "<small>No groups</small>"}</div>
        <button type="button" class="btn btn-sm team-roster-edit-toggle" data-action="toggleTeamRosterPlayerEdit" data-arg="${playerId}" aria-expanded="${isEditing ? "true" : "false"}">${isEditing ? "Done" : "Edit"}</button>
        <div class="team-roster-editor"${isEditing ? "" : " hidden"}>
          <label><span>#</span><input type="text" class="team-roster-cell" value="${escapeAttr(player.number)}" data-field="teamPlayerNumber" data-player-id="${playerId}" aria-label="Number for ${escapeHtml(player.name)}" /></label>
          <label><span>Name</span><input type="text" class="team-roster-cell" value="${escapeAttr(player.name)}" data-field="teamPlayerName" data-player-id="${playerId}" aria-label="Name for ${escapeHtml(player.name)}" /></label>
          <label><span>Primary</span><select class="team-roster-cell" data-field="teamPlayerPrimaryPosition" data-player-id="${playerId}" aria-label="Primary position for ${escapeHtml(player.name)}">${buildTeamRosterPositionOptions(player.primaryPosition || player.position, "Primary")}</select></label>
          <label><span>Secondary</span><select class="team-roster-cell" data-field="teamPlayerSecondaryPosition" data-player-id="${playerId}" aria-label="Secondary position for ${escapeHtml(player.name)}">${buildTeamRosterPositionOptions(player.secondaryPosition, "Secondary")}</select></label>
          <label><span>Group</span><select class="team-roster-cell" data-field="teamPlayerPositionGroup" data-player-id="${playerId}" aria-label="Position group for ${escapeHtml(player.name)}"><option value="" ${player.positionGroup ? "" : "selected"}>Role type</option><option value="skill" ${player.positionGroup === "skill" ? "selected" : ""}>Skill</option><option value="linemen" ${player.positionGroup === "linemen" ? "selected" : ""}>Linemen</option></select></label>
          <label class="team-roster-editor-tags"><span>Homework groups</span><input type="text" class="team-roster-cell" value="${escapeAttr(tags.map((tag) => `#${String(tag).replace(/^#/, "")}`).join(" "))}" data-field="teamPlayerTags" data-player-id="${playerId}" placeholder="#redzone #varsity" aria-label="Custom homework tags for ${escapeHtml(player.name)}" /></label>
          <button type="button" class="btn btn-sm btn-outline" data-action="openPlayersAdmin" data-arg="${playerId}">Manage portal link</button>
          <button type="button" class="btn btn-sm btn-danger" data-action="removeTeamPlayer" data-player-id="${playerId}" aria-label="Remove ${escapeHtml(player.name)}">Remove player</button>
        </div>
      </div>`;
    }).join("")}`;
}

function renderTeamRosterList() {
  const rosterContainer = document.getElementById("teamRosterList");
  if (!rosterContainer) return;
  const filterInput = document.getElementById("teamRosterFilterInput");
  if (filterInput) filterInput.value = teamRosterBrowseState.filter;
  document.querySelectorAll('#teamRosterHealth [data-action="setTeamRosterFilter"]').forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.arg === teamRosterBrowseState.filter));
  });
  rosterContainer.innerHTML = buildTeamRosterListMarkup(getTeamRoster());
}

function getTeamRosterHealth(roster) {
  const accountCounts = new Map();
  const missingPosition = [];
  const unlinked = [];
  roster.forEach((player) => {
    const account = String(player.accountUsername || "").trim().toLowerCase();
    if (account) accountCounts.set(account, (accountCounts.get(account) || 0) + 1);
    if (!account) unlinked.push(player);
    if (!String(player.primaryPosition || player.position || "").trim()) missingPosition.push(player);
  });
  const duplicateAccounts = [...accountCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([account]) => account);
  return {
    total: roster.length,
    linked: roster.length - unlinked.length,
    unlinked,
    missingPosition,
    duplicateAccounts,
  };
}

function buildTeamRosterHealthMarkup(roster) {
  if (!roster.length) {
    return `
      <span class="team-roster-health-chip team-roster-health-chip--empty">No active roster yet</span>
      <span class="team-roster-health-copy">Add players here first. Quiz rewards and stickers will pull from this roster.</span>
      <button type="button" class="team-roster-health-link" data-action="openPlayersAdmin">Manage player links</button>
    `;
  }
  const health = getTeamRosterHealth(roster);
  const linkedState = health.unlinked.length ? "warning" : "good";
  const duplicateState = health.duplicateAccounts.length ? "danger" : "good";
  const positionState = health.missingPosition.length ? "warning" : "good";
  return `
    <button type="button" class="team-roster-health-chip team-roster-health-chip--action team-roster-health-chip--${linkedState}" data-action="setTeamRosterFilter" data-arg="${health.unlinked.length ? "unlinked" : "linked"}" aria-pressed="${teamRosterBrowseState.filter === (health.unlinked.length ? "unlinked" : "linked") ? "true" : "false"}" title="Show ${health.unlinked.length ? "players needing an account link" : "linked players"}">
      ${escapeHtml(`${health.linked}/${health.total} linked`)}
    </button>
    <span class="team-roster-health-chip team-roster-health-chip--${duplicateState}">
      ${health.duplicateAccounts.length ? escapeHtml(`${health.duplicateAccounts.length} duplicate login${health.duplicateAccounts.length === 1 ? "" : "s"}`) : "Unique logins"}
    </span>
    <button type="button" class="team-roster-health-chip team-roster-health-chip--action team-roster-health-chip--${positionState}" data-action="setTeamRosterFilter" data-arg="${health.missingPosition.length ? "missing-position" : "all"}" aria-pressed="${teamRosterBrowseState.filter === (health.missingPosition.length ? "missing-position" : "all") ? "true" : "false"}" title="Show ${health.missingPosition.length ? "players missing a position" : "all players"}">
      ${health.missingPosition.length ? escapeHtml(`${health.missingPosition.length} missing POS`) : "Positions set"}
    </button>
    <span class="team-roster-health-copy">Link each portal account once so roster identity carries into player views, quizzes, and leaderboards.</span>
    <button type="button" class="team-roster-health-link" data-action="openPlayersAdmin">Manage player links</button>
  `;
}

function buildTeamSettingsPackagesSummary(packages) {
  if (!packages.length) return "No personnel packages configured yet.";
  const autoPrepared = packages.filter((pkg) => pkg.isAutoPrepared).length;
  const subCount = packages.reduce(
    (sum, pkg) => sum + Object.values(normalizeTeamDepthChart(pkg.depthChart, pkg.assignments))
      .reduce((slotSum, playerIds) => slotSum + Math.max(playerIds.length - 1, 0), 0),
    0,
  );
  const labels = packages.slice(0, 4).map((pkg) => pkg.personnel).filter(Boolean).join(", ");
  return `${formatTeamCountLabel(packages.length, "package")} | ${formatTeamCountLabel(autoPrepared, "auto-prepped", "auto-prepped")} | ${formatTeamCountLabel(subCount, "sub")} | ${labels}`;
}

function buildTeamSettingsSwapSummary(groups) {
  if (!groups.length) return "No sub packages configured yet.";
  const assignedCount = groups.reduce(
    (sum, group) => sum + Object.values(normalizeTeamDepthChart(group.depthChart, group.assignments))
      .filter((playerIds) => playerIds.length > 0).length,
    0,
  );
  const backupCount = groups.reduce(
    (sum, group) => sum + Object.values(normalizeTeamDepthChart(group.depthChart, group.assignments))
      .reduce((slotSum, playerIds) => slotSum + Math.max(playerIds.length - 1, 0), 0),
    0,
  );
  const names = groups.slice(0, 3).map((group) => group.name).filter(Boolean).join(", ");
  return `${formatTeamCountLabel(groups.length, "sub package")} | ${formatTeamCountLabel(assignedCount, "assigned slot")} | ${formatTeamCountLabel(backupCount, "backup")} | ${names}`;
}

// Settings is also the first screen a coach reaches after opening the admin
// surface. Treat an imported playbook, a configured roster, team metadata, or
// a saved practice as a live workspace. A truly blank device still leads with
// CSV import, while a real team lands on the work coaches return to every day.
function getTeamWorkspaceState(roster = [], packages = [], swapGroups = []) {
  const playbookCount = typeof plays !== "undefined" && Array.isArray(plays) ? plays.length : 0;
  const savedScripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
  const savedTeamName = String(storageManager.get(STORAGE_KEYS.TEAM_NAME, "") || "").trim();
  const motd = String(storageManager.get(STORAGE_KEYS.MOTD, "") || "").trim();
  const branding = storageManager.get(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, {});
  const hasBranding = Boolean(
    branding && typeof branding === "object" &&
    [branding.welcomeMessage, branding.accent, branding.logoUrl].some((value) => String(value || "").trim()),
  );
  const hasSavedScripts = Array.isArray(savedScripts) && savedScripts.length > 0;
  const hasTeamName = Boolean(savedTeamName && savedTeamName !== "My Team Football");
  const populated = Boolean(
    playbookCount || roster.length || packages.length || swapGroups.length ||
    hasSavedScripts || hasTeamName || motd || hasBranding,
  );
  return populated ? "populated" : "empty";
}

function getTeamSettingsDisplaySurface(settingsState, workspaceState) {
  // `home` was the old implicit initial state and has no direct navigation
  // target. Preserve deliberate surface choices, but upgrade that legacy
  // landing to Roster once a real team workspace exists.
  if (settingsState?.surface === "home" && workspaceState === "populated") return "roster";
  return settingsState?.surface || "home";
}

function buildTeamSettingsReadinessSummary(roster = [], packages = [], swapGroups = []) {
  const workspaceState = getTeamWorkspaceState(roster, packages, swapGroups);
  if (workspaceState === "empty") {
    return "Start by importing a playbook. Team Ops will be ready for your roster and packages next.";
  }

  const health = getTeamRosterHealth(roster);
  const parts = [
    formatTeamCountLabel(health.total, "player"),
    `${health.linked}/${health.total} linked`,
    formatTeamCountLabel(packages.length, "personnel package"),
  ];
  if (swapGroups.length) parts.push(formatTeamCountLabel(swapGroups.length, "preset lineup"));
  if (health.unlinked.length) parts.push(`${health.unlinked.length} account link${health.unlinked.length === 1 ? "" : "s"} needed`);
  if (health.missingPosition.length) parts.push(`${health.missingPosition.length} position${health.missingPosition.length === 1 ? "" : "s"} needed`);
  return parts.join(" · ");
}

function applyTeamSettingsCollapsedState() {
  const state = getTeamSettingsCollapsedState();
  document
    .querySelectorAll(".team-settings-panel-header--toggle[data-panel-key]")
    .forEach((headerEl) => {
      const panelKey = headerEl.dataset.panelKey;
      const content = headerEl.nextElementSibling;
      if (!panelKey || !content) return;
      const isCollapsed = Boolean(state[panelKey]);
      content.classList.toggle("collapsed", isCollapsed);
      headerEl.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
      const icon = headerEl.querySelector(".toggle-icon");
      if (icon) icon.textContent = isCollapsed ? "▶" : "▼";
    });
}

function updateTeamSettingsAutosaveStatus(saved = true) {
  const el = document.getElementById("teamSettingsSaveStatus");
  if (!el) return;

  clearTimeout(teamSettingsAutosaveTimer);
  if (!saved) {
    el.className = "team-settings-chip team-settings-chip--status";
    el.textContent = "Could not save changes";
    return;
  }

  el.className = "team-settings-chip team-settings-chip--status is-saved";
  el.textContent = "Autosaved just now";

  teamSettingsAutosaveTimer = setTimeout(() => {
    const nextEl = document.getElementById("teamSettingsSaveStatus");
    if (!nextEl) return;
    nextEl.className = "team-settings-chip team-settings-chip--status";
    nextEl.textContent = "Autosave on";
  }, 2200);
}

function refreshTeamSettingsSelectionUI() {
  document
    .querySelectorAll(".team-slot-player-select")
    .forEach((selectEl) => {
      const currentValue = selectEl.value;
      selectEl.innerHTML = buildTeamPlayerOptionMarkup(currentValue);

      const slotEl = selectEl.closest(".team-package-slot");
      const previewEl = slotEl?.querySelector(".team-slot-selection");
      if (previewEl) {
        const depthValues = Array.from(
          slotEl.querySelectorAll(".team-slot-player-select"),
        )
          .map((el) => el.value)
          .filter(Boolean);
        previewEl.textContent = formatTeamDepthChartDisplay(depthValues);
      }
    });
}

function importTeamRosterFromText(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) return [];

  return lines
    .map((line) => {
      const parts = line.split(/[\t,|]/).map((part) => part.trim());
      if (parts.length >= 3) {
        return normalizeTeamPlayer({
          number: parts[0],
          name: parts[1],
          position: parts[2],
        });
      }
      if (parts.length === 2) {
        return normalizeTeamPlayer({
          name: parts[0],
          position: parts[1],
        });
      }
      return normalizeTeamPlayer({ name: line });
    })
    .filter((player) => player.name);
}

function syncTeamSettingsDependents(focus) {
  renderTeamSettings(focus);
  if (typeof renderScript === "function") {
    renderScript();
  }
}

function renderTeamSettings(focus) {
  teamSettingsViewState = captureTeamSettingsViewState();
  if (focus && teamSettingsViewState) teamSettingsViewState.focus = focus;
  const rosterContainer = document.getElementById("teamRosterList");
  const packageContainer = document.getElementById("teamPersonnelPackages");
  const swapContainer = document.getElementById("teamSwapGroups");
  if (!rosterContainer || !packageContainer || !swapContainer) return;

  const roster = getTeamRoster();
  const packages = getTeamPersonnelPackages();
  const swapGroups = getTeamSwapGroups();
  const workspaceState = getTeamWorkspaceState(roster, packages, swapGroups);
  const settingsState = getTeamSettingsCollapsedState();
  const activeSurface = getTeamSettingsDisplaySurface(settingsState, workspaceState);
  const shell = document.querySelector(".team-settings-shell");
  const settingsRoot = document.querySelector(".coach-grid-admin-settings");
  if (settingsRoot) settingsRoot.dataset.teamWorkspaceState = workspaceState;
  if (shell) {
    shell.dataset.teamSettingsSurface = activeSurface;
    shell.querySelectorAll("[data-action=\"setTeamSettingsSurface\"]").forEach((button) => {
      const active = button.dataset.arg === activeSurface;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }
  const rosterBadge = document.getElementById("teamRosterCountBadge");
  const packagesBadge = document.getElementById("teamPackagesCountBadge");
  const swapGroupsBadge = document.getElementById("teamSwapGroupsCountBadge");
  const readinessSummary = document.getElementById("teamSettingsReadinessSummary");
  const dataRecoveryNote = document.getElementById("adminSettingsDataRecoveryNote");
  const rosterHealth = document.getElementById("teamRosterHealth");
  const rosterSummary = document.getElementById("teamRosterSummary");
  const packagesSummary = document.getElementById("teamPackagesSummary");
  const swapGroupsSummary = document.getElementById("teamSwapGroupsSummary");
  const totalPackageSubs = packages.reduce(
    (sum, pkg) => sum + Object.values(normalizeTeamDepthChart(pkg.depthChart, pkg.assignments))
      .reduce((slotSum, playerIds) => slotSum + Math.max(playerIds.length - 1, 0), 0),
    0,
  );
  const totalSwapAssignments = swapGroups.reduce(
    (sum, group) => sum + Object.values(normalizeTeamDepthChart(group.depthChart, group.assignments))
      .filter((playerIds) => playerIds.length > 0).length,
    0,
  );
  const totalSwapBackups = swapGroups.reduce(
    (sum, group) => sum + Object.values(normalizeTeamDepthChart(group.depthChart, group.assignments))
      .reduce((slotSum, playerIds) => slotSum + Math.max(playerIds.length - 1, 0), 0),
    0,
  );

  if (rosterBadge) {
    rosterBadge.textContent = formatTeamCountLabel(roster.length, "player");
  }
  if (packagesBadge) {
    packagesBadge.textContent = `${formatTeamCountLabel(packages.length, "package")} | ${formatTeamCountLabel(totalPackageSubs, "sub")}`;
  }
  if (swapGroupsBadge) {
    swapGroupsBadge.textContent = `${formatTeamCountLabel(swapGroups.length, "preset")} | ${formatTeamCountLabel(totalSwapAssignments, "slot")} | ${formatTeamCountLabel(totalSwapBackups, "backup")}`;
  }
  if (rosterSummary) rosterSummary.textContent = buildTeamSettingsRosterSummary(roster);
  if (rosterHealth) rosterHealth.innerHTML = buildTeamRosterHealthMarkup(roster);
  if (packagesSummary) packagesSummary.textContent = buildTeamSettingsPackagesSummary(packages);
  if (swapGroupsSummary) swapGroupsSummary.textContent = buildTeamSettingsSwapSummary(swapGroups);
  if (readinessSummary) readinessSummary.textContent = buildTeamSettingsReadinessSummary(roster, packages, swapGroups);
  if (dataRecoveryNote) {
    dataRecoveryNote.textContent = workspaceState === "empty"
      ? "Start here"
      : "Team Ops stays above";
  }
  const renderAssignmentRow = (
    slots,
    assignments,
    fieldName,
    itemIndex,
    label,
    options = {},
  ) => `
    <div class="team-package-grid ${slots.length === 5 ? "team-package-grid--five" : "team-package-grid--six"}">
      ${slots.map((slot) => `
        <div class="team-package-slot ${options.editableLabels ? "team-package-slot--editable" : ""}">
          <span class="team-package-slot-eyebrow">${slot.defaultLabel}</span>
          ${options.editableLabels
      ? `<input
                type="text"
                class="team-slot-label-input"
                value="${escapeAttr(slot.label)}"
                data-field="${options.labelField || ""}"
                data-item-index="${itemIndex}"
                data-slot="${slot.key}"
                maxlength="4"
                aria-label="${escapeHtml(label)} ${slot.defaultLabel} label"
              />`
      : `<span class="team-package-slot-label">${escapeHtml(slot.label)}</span>`}
          ${(() => {
      const playerIds = options.depthChart
        ? getTeamDepthChartForSlot(assignments, slot.key)
        : [assignments[slot.key] || ""].filter(Boolean);
      const selectIds = playerIds.length ? playerIds : [""];
      const depthKind = options.depthKind || "package";
      const canReorder = playerIds.length > 1;
      const selectsMarkup = selectIds.map((playerId, depthIndex) => `
            <div class="team-slot-player-row ${options.depthChart ? "team-slot-player-row--depth" : ""}" ${options.depthChart ? `draggable="${canReorder}" data-depth-kind="${depthKind}" data-item-index="${itemIndex}" data-slot="${slot.key}" data-depth-index="${depthIndex}"` : ""}>
              ${options.depthChart ? `<button type="button" class="team-slot-drag-handle" data-field="teamDepthReorder" data-depth-kind="${depthKind}" data-item-index="${itemIndex}" data-slot="${slot.key}" data-depth-index="${depthIndex}" aria-label="Reorder ${escapeAttr(slot.label)} ${depthIndex === 0 ? "starter" : `sub ${depthIndex}`}" aria-keyshortcuts="ArrowUp ArrowDown" title="Drag or use the arrow keys to reorder"${canReorder ? "" : " disabled"}>::</button>` : ""}
              <select class="team-slot-player-select" data-field="${fieldName}" data-item-index="${itemIndex}" data-slot="${slot.key}" data-depth-index="${depthIndex}" aria-label="${escapeAttr(label)} ${escapeAttr(slot.label)}${depthIndex === 0 ? " starter" : ` sub ${depthIndex}`}">
                ${buildTeamPlayerOptionMarkup(playerId)}
              </select>
              ${options.depthChart && depthIndex > 0
          ? `<button type="button" class="btn btn-xs btn-danger team-slot-sub-remove" data-action="${options.removeSubAction || "removeTeamPackageSub"}" data-item-index="${itemIndex}" data-slot="${slot.key}" data-depth-index="${depthIndex}" aria-label="Remove ${escapeHtml(slot.label)} sub ${depthIndex}">Remove</button>`
          : ""}
            </div>
          `).join("");
      const addSubButton = options.depthChart
        ? `<button type="button" class="btn btn-xs team-slot-sub-add" data-action="${options.addSubAction || "addTeamPackageSub"}" data-item-index="${itemIndex}" data-slot="${slot.key}" aria-label="Add ${escapeAttr(slot.label)} sub"${playerIds.length ? "" : ' disabled title="Assign a starter first"'}>Add sub</button>`
        : "";
      return `${selectsMarkup}<span class="team-slot-selection">${escapeHtml(formatTeamDepthChartDisplay(playerIds))}</span>${addSubButton}`;
    })()}
        </div>
      `).join("")}
    </div>
  `;

  renderTeamRosterList();

  packageContainer.innerHTML = packages.length
    ? packages.map((pkg, pkgIndex) => {
      const packageSlots = getTeamAssignmentSlots(pkg.personnel);
      const rowOne = packageSlots.filter((slot) => slot.row === 0);
      const rowTwo = packageSlots.filter((slot) => slot.row === 1);
      const depthChart = normalizeTeamDepthChart(pkg.depthChart, pkg.assignments);
      const starterCount = Object.values(depthChart).filter((playerIds) => playerIds.length > 0).length;
      const unassignedCount = Math.max(packageSlots.length - starterCount, 0);
      const subCount = Object.values(depthChart).reduce(
        (sum, playerIds) => sum + Math.max(playerIds.length - 1, 0),
        0,
      );
      const packageKey = String(pkg.personnel || "").trim().toLowerCase();
      const isExpanded = isTeamPackageRowExpanded("personnel", packageKey);
      return `
        <div class="team-package-card team-package-card--row ${isExpanded ? "is-expanded" : ""}" data-package-index="${pkgIndex}">
          <div class="team-package-row">
            <button type="button" class="team-package-toggle" data-action="toggleTeamPackageRow" data-kind="personnel" data-item-key="${escapeAttr(packageKey)}" aria-expanded="${isExpanded ? "true" : "false"}" aria-label="${isExpanded ? "Collapse" : "Expand"} ${escapeHtml(pkg.personnel)} personnel package">
              <span class="team-package-toggle-icon" aria-hidden="true">${isExpanded ? "▼" : "▶"}</span>
              <span class="team-package-row-title">${escapeHtml(pkg.personnel || "Untitled package")}</span>
              ${pkg.isPlaybookPersonnel ? '<span class="team-package-status">Playbook</span>' : '<span class="team-package-status">Custom</span>'}
              <span class="team-package-status ${unassignedCount ? "team-package-status--attention" : "team-package-status--complete"}">${unassignedCount ? `${unassignedCount} open` : "Ready"}</span>
              <span class="team-package-count">${starterCount}/${packageSlots.length} starters</span>
              ${subCount ? `<span class="team-package-count">${formatTeamCountLabel(subCount, "sub")}</span>` : ""}
            </button>
            ${pkg.isPlaybookPersonnel ? '<span class="team-package-row-note">Used in playbook</span>' : `<button type="button" class="btn btn-sm btn-danger team-package-remove" data-action="removeTeamPersonnelPackage" data-package-index="${pkgIndex}" aria-label="Remove ${escapeHtml(pkg.personnel)} package">Remove</button>`}
          </div>
          <div class="team-package-editor"${isExpanded ? "" : " hidden"}>
            <div class="team-package-editor-head">
              <div>
                <span class="team-package-editor-eyebrow">Personnel setup</span>
                <p>Assign the starters and backups that should load for ${escapeHtml(pkg.personnel || "this package")} in a script.</p>
              </div>
              <label class="team-package-name-field">
                <span>Package label</span>
                <input type="text" class="team-package-name" value="${escapeAttr(pkg.personnel)}" data-field="teamPackagePersonnel" data-package-index="${pkgIndex}" placeholder="11" aria-label="Personnel package name"${pkg.isPlaybookPersonnel ? " readonly" : ""} />
              </label>
            </div>
            ${renderAssignmentRow(rowOne, depthChart, "teamPackageSlot", pkgIndex, pkg.personnel || "Package", { editableLabels: true, labelField: "teamPackageLabel", depthChart: true, depthKind: "package" })}
            ${renderAssignmentRow(rowTwo, depthChart, "teamPackageSlot", pkgIndex, pkg.personnel || "Package", { editableLabels: true, labelField: "teamPackageLabel", depthChart: true, depthKind: "package" })}
          </div>
        </div>
      `;
    }).join("")
    : '<div class="team-settings-empty">No personnel packages yet. Add one to preload script lineups by personnel.</div>';

  swapContainer.innerHTML = swapGroups.length
    ? swapGroups.map((group, groupIndex) => {
      const groupSlots = getTeamAssignmentSlots(group.personnel);
      const rowOne = groupSlots.filter((slot) => slot.row === 0);
      const rowTwo = groupSlots.filter((slot) => slot.row === 1);
      const depthChart = normalizeTeamDepthChart(group.depthChart, group.assignments);
      const starterCount = Object.values(depthChart).filter((playerIds) => playerIds.length > 0).length;
      const unassignedCount = Math.max(groupSlots.length - starterCount, 0);
      const subCount = Object.values(depthChart).reduce(
        (sum, playerIds) => sum + Math.max(playerIds.length - 1, 0),
        0,
      );
      const personnelCopy = group.personnel
        ? `Available on ${group.personnel} script rows.`
        : "Available on every script row.";
      const groupKey = String(group.id || "").trim();
      const isExpanded = isTeamPackageRowExpanded("sub-package", groupKey);
      return `
        <div class="team-package-card team-sub-package-card team-package-card--row ${isExpanded ? "is-expanded" : ""}" data-group-index="${groupIndex}">
          <div class="team-package-row">
            <button type="button" class="team-package-toggle" data-action="toggleTeamPackageRow" data-kind="sub-package" data-item-key="${escapeAttr(groupKey)}" aria-expanded="${isExpanded ? "true" : "false"}" aria-label="${isExpanded ? "Collapse" : "Expand"} ${escapeHtml(group.name)} sub package">
              <span class="team-package-toggle-icon" aria-hidden="true">${isExpanded ? "▼" : "▶"}</span>
              <span class="team-package-row-title">${escapeHtml(group.name || "Untitled sub package")}</span>
              <span class="team-package-status">${escapeHtml(group.personnel || "All personnel")}</span>
              <span class="team-package-status ${unassignedCount ? "team-package-status--attention" : "team-package-status--complete"}">${unassignedCount ? `${unassignedCount} open` : "Ready"}</span>
              <span class="team-package-count">${starterCount}/${groupSlots.length} starters</span>
              ${subCount ? `<span class="team-package-count">${formatTeamCountLabel(subCount, "backup")}</span>` : ""}
            </button>
            <button type="button" class="btn btn-sm btn-danger team-package-remove" data-action="removeTeamSwapGroup" data-group-index="${groupIndex}" aria-label="Remove ${escapeHtml(group.name)} sub package">Remove</button>
          </div>
          <div class="team-package-editor"${isExpanded ? "" : " hidden"}>
            <div class="team-package-editor-head">
              <div>
                <span class="team-package-editor-eyebrow">Sub package setup</span>
                <p>${escapeHtml(personnelCopy)} Assign the lineup this preset should apply.</p>
              </div>
              <div class="team-package-name-fields">
                <label class="team-package-name-field"><span>Preset name</span><input type="text" class="team-package-name" value="${escapeAttr(group.name)}" data-field="teamSwapGroupName" data-group-index="${groupIndex}" placeholder="Sub package name" aria-label="Sub package name" /></label>
                <label class="team-package-name-field"><span>Personnel</span><input type="text" class="team-package-name team-package-name--short" value="${escapeAttr(group.personnel)}" data-field="teamSwapGroupPersonnel" data-group-index="${groupIndex}" placeholder="All personnel" aria-label="Personnel for ${escapeHtml(group.name || "sub package")}" /></label>
              </div>
            </div>
            ${renderAssignmentRow(rowOne, depthChart, "teamSwapGroupSlot", groupIndex, group.name || "Sub package", { depthChart: true, depthKind: "swap", addSubAction: "addTeamSwapGroupSub", removeSubAction: "removeTeamSwapGroupSub" })}
            ${renderAssignmentRow(rowTwo, depthChart, "teamSwapGroupSlot", groupIndex, group.name || "Sub package", { depthChart: true, depthKind: "swap", addSubAction: "addTeamSwapGroupSub", removeSubAction: "removeTeamSwapGroupSub" })}
          </div>
        </div>
      `;
    }).join("")
    : '<div class="team-settings-empty">No sub packages yet. Add one to apply preset substitutions from the script.</div>';

  applyTeamSettingsCollapsedState();
  _refreshPortalSettingsFields();
  restoreTeamSettingsViewState(teamSettingsViewState);
}

function getTeamDepthChartCollection(kind) {
  return kind === "swap" ? getTeamSwapGroups() : getTeamPersonnelPackages();
}

function saveTeamDepthChartCollection(kind, collection) {
  if (kind === "swap") return saveTeamSwapGroups(collection);
  return saveTeamPersonnelPackages(collection);
}

function saveTeamDepthChart(kind, collection, itemIndex, depthChart) {
  collection[itemIndex].depthChart = depthChart;
  collection[itemIndex].assignments = getPrimaryAssignmentsFromDepthChart(depthChart);
  return saveTeamDepthChartCollection(kind, collection) !== false;
}

function updateTeamDepthChartSlot(kind, itemIndex, slotKey, depthIndex, playerId) {
  if (!slotKey || !Number.isInteger(itemIndex)) return false;
  const collection = getTeamDepthChartCollection(kind);
  if (!collection[itemIndex]) return false;

  const depthChart = normalizeTeamDepthChart(
    collection[itemIndex].depthChart,
    collection[itemIndex].assignments,
  );
  const slotDepth = getTeamDepthChartForSlot(depthChart, slotKey);
  if (playerId && slotDepth.some((value, index) => value === playerId && index !== depthIndex)) {
    showToast("This player is already assigned here. Reorder the depth chart to change their place.", { type: "warning" });
    return false;
  }
  if (playerId) slotDepth[depthIndex] = playerId;
  else slotDepth.splice(depthIndex, 1);

  const cleanedDepth = [...new Set(
    slotDepth.map((value) => String(value || "").trim()).filter(Boolean),
  )];
  if (cleanedDepth.length) depthChart[slotKey] = cleanedDepth;
  else delete depthChart[slotKey];

  return saveTeamDepthChart(kind, collection, itemIndex, depthChart);
}

function addTeamDepthChartSub(kind, itemIndex, slotKey) {
  if (!slotKey || !Number.isInteger(itemIndex)) return false;
  const collection = getTeamDepthChartCollection(kind);
  if (!collection[itemIndex]) return false;

  const depthChart = normalizeTeamDepthChart(
    collection[itemIndex].depthChart,
    collection[itemIndex].assignments,
  );
  const slotDepth = getTeamDepthChartForSlot(depthChart, slotKey);
  if (!slotDepth.length) return false;
  const fallbackPlayer = getTeamRoster().find(
    (player) => !slotDepth.includes(player.id),
  );
  if (!fallbackPlayer) {
    showToast("Add another roster player first", { duration: 2500, type: "warning" });
    return false;
  }

  slotDepth.push(fallbackPlayer.id);
  depthChart[slotKey] = slotDepth;
  return saveTeamDepthChart(kind, collection, itemIndex, depthChart);
}

function removeTeamDepthChartSub(kind, itemIndex, slotKey, depthIndex) {
  if (!slotKey || !Number.isInteger(itemIndex) || depthIndex <= 0) return false;
  const collection = getTeamDepthChartCollection(kind);
  if (!collection[itemIndex]) return false;

  const depthChart = normalizeTeamDepthChart(
    collection[itemIndex].depthChart,
    collection[itemIndex].assignments,
  );
  const slotDepth = getTeamDepthChartForSlot(depthChart, slotKey);
  slotDepth.splice(depthIndex, 1);
  if (slotDepth.length) depthChart[slotKey] = slotDepth;
  else delete depthChart[slotKey];

  return saveTeamDepthChart(kind, collection, itemIndex, depthChart);
}

function reorderTeamDepthChartEntry(kind, itemIndex, slotKey, fromIndex, toIndex) {
  if (!slotKey || fromIndex === toIndex) return false;
  const collection = getTeamDepthChartCollection(kind);
  if (!collection[itemIndex]) return false;

  const depthChart = normalizeTeamDepthChart(
    collection[itemIndex].depthChart,
    collection[itemIndex].assignments,
  );
  const slotDepth = getTeamDepthChartForSlot(depthChart, slotKey);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= slotDepth.length ||
    toIndex >= slotDepth.length
  ) {
    return false;
  }

  const [movedPlayer] = slotDepth.splice(fromIndex, 1);
  slotDepth.splice(toIndex, 0, movedPlayer);
  depthChart[slotKey] = slotDepth;
  return saveTeamDepthChart(kind, collection, itemIndex, depthChart);
}

function addTeamPlayer() {
  const nameEl = document.getElementById("teamPlayerNameInput");
  const numberEl = document.getElementById("teamPlayerNumberInput");
  const positionEl = document.getElementById("teamPlayerPositionInput");
  const secondaryPositionEl = document.getElementById("teamPlayerSecondaryPositionInput");
  const positionGroupEl = document.getElementById("teamPlayerPositionGroupInput");
  const player = normalizeTeamPlayer({
    name: nameEl?.value,
    number: numberEl?.value,
    primaryPosition: positionEl?.value,
    secondaryPosition: secondaryPositionEl?.value,
    position: positionEl?.value,
    positionGroup: positionGroupEl?.value,
  });

  if (!player.name) {
    showToast("Enter a player name first", { duration: 2500, type: "warning" });
    return;
  }

  const roster = getTeamRoster();
  roster.push(player);
  if (saveTeamRoster(roster) === false) {
    showToast("Could not save roster", { type: "warning" });
    return;
  }

  if (nameEl) nameEl.value = "";
  if (numberEl) numberEl.value = "";
  if (positionEl) positionEl.value = "";
  if (secondaryPositionEl) secondaryPositionEl.value = "";
  if (positionGroupEl) positionGroupEl.value = "";

  syncTeamSettingsDependents();
  showToast(`${player.name} added to roster`);
}

function importTeamRoster() {
  const textarea = document.getElementById("teamRosterBulkInput");
  const imported = importTeamRosterFromText(textarea?.value || "");
  if (!imported.length) {
    showToast("Paste roster lines first", { duration: 2500, type: "warning" });
    return;
  }

  if (saveTeamRoster([...getTeamRoster(), ...imported]) === false) {
    showToast("Could not save roster", { type: "warning" });
    return;
  }
  if (textarea) textarea.value = "";
  syncTeamSettingsDependents();
  showToast(`Imported ${imported.length} player${imported.length === 1 ? "" : "s"}`);
}

async function importTeamRosterFile(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;

  try {
    const rawText = await file.text();
    const imported = importTeamRosterFromText(rawText);
    if (!imported.length) {
      showToast("No players found in roster file", { duration: 2500, type: "warning" });
      return;
    }

    if (saveTeamRoster([...getTeamRoster(), ...imported]) === false) {
      showToast("Could not save roster", { type: "warning" });
      return;
    }
    syncTeamSettingsDependents();
    showToast(`Imported ${imported.length} player${imported.length === 1 ? "" : "s"} from file`);
  } catch (error) {
    console.error("Roster import failed:", error);
    showToast("Could not read roster file", { duration: 3000, type: "error" });
  } finally {
    if (event?.target) event.target.value = "";
  }
}

function addTeamPersonnelPackage() {
  const input = document.getElementById("teamPackagePersonnelInput");
  const personnel = String(input?.value || "").trim();
  if (!personnel) {
    showToast("Enter a personnel group first", { duration: 2500, type: "warning" });
    return;
  }

  const packages = getTeamPersonnelPackages();
  if (packages.some((pkg) => pkg.personnel.toLowerCase() === personnel.toLowerCase())) {
    showToast(`${personnel} is already in Team Settings`, { duration: 2500, type: "info" });
    return;
  }
  packages.push({ personnel, assignments: {} });
  if (saveTeamPersonnelPackages(packages) === false) return;
  setTeamPackageRowExpanded("personnel", personnel.toLowerCase(), true);
  if (input) input.value = "";
  syncTeamSettingsDependents();
  showToast(`${personnel} package added`);
}

function renameTeamPersonnelPackage(input) {
  const index = Number(input.dataset.packageIndex);
  const packages = getTeamPersonnelPackages();
  const current = packages[index];
  if (!current || current.isPlaybookPersonnel) return false;

  const personnel = input.value.trim();
  const currentKey = current.personnel.toLowerCase();
  const nextKey = personnel.toLowerCase();
  if (!personnel || packages.some((pkg, idx) => idx !== index && pkg.personnel.toLowerCase() === nextKey)) {
    input.value = current.personnel;
    showToast(personnel ? `${personnel} is already in Team Settings` : "Enter a personnel group first", {
      duration: 2500,
      type: "warning",
    });
    return false;
  }
  if (personnel === current.personnel) {
    input.value = current.personnel;
    return false;
  }

  packages[index] = { ...current, personnel };
  if (saveTeamPersonnelPackages(packages) === false) {
    input.value = current.personnel;
    return false;
  }
  const view = getTeamSettingsCollapsedState();
  view.expandedPersonnel = view.expandedPersonnel.map((key) => key === currentKey ? nextKey : key);
  saveTeamSettingsCollapsedState(view);
  return true;
}

// Register a personnel label at the team level without opening or depending
// on Team Settings. Editor workflows use this when a coach deliberately adds
// a new approved variant so the label becomes reusable everywhere immediately.
function ensureTeamPersonnelPackage(personnel) {
  const normalizedPersonnel = String(personnel || "").trim().replace(/\s+/g, " ");
  if (!normalizedPersonnel) return false;
  const stored = storageManager.get(STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, [], { throwOnError: true });
  if (!Array.isArray(stored)) throw new Error("Stored personnel packages are invalid.");
  const packages = stored.map((pkg) => normalizePersonnelPackage(pkg)).filter((pkg) => pkg.personnel);
  if (packages.some((pkg) => pkg.personnel.toLowerCase() === normalizedPersonnel.toLowerCase())) {
    return false;
  }
  packages.push(normalizePersonnelPackage({
    personnel: normalizedPersonnel,
    assignments: {},
    labels: getTeamAssignmentLabelMap(normalizedPersonnel),
  }));
  if (saveTeamPersonnelPackages(packages) === false) {
    throw new Error("The personnel package save could not be confirmed.");
  }
  if (typeof invalidateFilterCache === "function") invalidateFilterCache();
  return true;
}

function addTeamSwapGroup() {
  const nameEl = document.getElementById("teamSwapGroupNameInput");
  const personnelEl = document.getElementById("teamSwapGroupPersonnelInput");
  const group = normalizeTeamSwapGroup({
    name: nameEl?.value,
    personnel: personnelEl?.value,
    assignments: {},
  });

  if (!group.name) {
    showToast("Enter a sub package name first", { duration: 2500, type: "warning" });
    return;
  }

  const groups = getTeamSwapGroups();
  groups.push(group);
  if (saveTeamSwapGroups(groups) === false) return;
  setTeamPackageRowExpanded("sub-package", group.id, true);
  if (nameEl) nameEl.value = "";
  if (personnelEl) personnelEl.value = "";
  syncTeamSettingsDependents();
  showToast(`${group.name} sub package added`);
}

async function removeTeamPlayer(playerId, trigger) {
  const player = getTeamRoster().find(({ id }) => id === playerId);
  if (!player) return;
  const user = getCurrentAuthUser();
  const confirmed = await showConfirm(`Remove <strong>${escapeHtml(player.name)}</strong> from the roster and all personnel and sub-package depth charts?`, {
    title: "Remove roster player", iconName: "alert-triangle", confirmText: "Remove player", danger: true, returnFocus: trigger,
  });
  if (!confirmed || user !== getCurrentAuthUser()) return;

  const read = (key) => {
    const records = storageManager.get(key, [], { throwOnError: true });
    if (!Array.isArray(records)) throw new Error(`Invalid ${key} records.`);
    return records;
  };
  const changes = [];
  try {
    const roster = read(STORAGE_KEYS.TEAM_ROSTER);
    const matchesPlayer = (entry) => String(entry?.id || "") === playerId;
    const current = roster.find(matchesPlayer);
    if (!current || JSON.stringify(normalizeTeamPlayer(current)) !== JSON.stringify(player)) {
      showToast("The roster player changed. Review the row before removing them.", { type: "warning" });
      return;
    }
    for (const key of [STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, STORAGE_KEYS.TEAM_SWAP_GROUPS]) {
      const records = read(key);
      const updated = records.map((record) => {
        const depthChart = normalizeTeamDepthChart(record.depthChart, record.assignments);
        if (!Object.values(depthChart).some((ids) => ids.includes(playerId))) return record;
        for (const [slot, ids] of Object.entries(depthChart)) {
          const remaining = ids.filter((id) => id !== playerId);
          if (remaining.length) depthChart[slot] = remaining;
          else delete depthChart[slot];
        }
        return { ...record, depthChart, assignments: getPrimaryAssignmentsFromDepthChart(depthChart) };
      });
      if (updated.some((record, index) => record !== records[index])) changes.push([key, updated]);
    }
    changes.push([STORAGE_KEYS.TEAM_ROSTER, roster.filter((entry) => !matchesPlayer(entry))]);
    if (!storageManager.setLocalRecordsTogether(changes)) {
      updateTeamSettingsAutosaveStatus(false);
      showToast("Could not save roster", { type: "warning" });
      return;
    }
  } catch (error) {
    console.error("Could not complete roster removal:", error);
    _teamInvalidateReadCache();
    updateTeamSettingsAutosaveStatus(false);
    showToast("Could not complete roster removal. Review your saved Team Settings before retrying.", { type: "error" });
    return;
  }

  changes.forEach(([key]) => _teamInvalidateReadCache(key));
  updateTeamSettingsAutosaveStatus(true);
  syncTeamSettingsDependents({ id: "teamRosterSearchInput" });
  changes.forEach(([key]) => window.queueCloudAutoPush?.(key, "set"));
  showToast("Player removed from roster");
}

function removeTeamPersonnelPackage(packageIndex) {
  if (!Number.isInteger(packageIndex)) return;
  const packages = getTeamPersonnelPackages();
  if (!packages[packageIndex]) return;
  if (packages[packageIndex].isPlaybookPersonnel) {
    showToast("This personnel is used in the playbook, so it stays available for assignments.", {
      duration: 3200,
      type: "info",
    });
    return;
  }
  const removedKey = packages[packageIndex].personnel.toLowerCase();
  packages.splice(packageIndex, 1);
  if (saveTeamPersonnelPackages(packages) === false) return;
  setTeamPackageRowExpanded("personnel", removedKey, false);
  syncTeamSettingsDependents({ id: "teamPackagePersonnelInput" });
  showToast("Personnel package removed");
}

function removeTeamSwapGroup(groupIndex) {
  if (!Number.isInteger(groupIndex)) return;
  const groups = getTeamSwapGroups();
  if (!groups[groupIndex]) return;
  const deletedId = groups[groupIndex].id;
  groups.splice(groupIndex, 1);
  if (saveTeamSwapGroups(groups) === false) return;
  setTeamPackageRowExpanded("sub-package", deletedId, false);
  syncTeamSettingsDependents({ id: "teamSwapGroupNameInput" });
  showToast("Sub package removed");
}

function bindTeamDepthChartDragHandlers(container) {
  if (!container) return;

  const matchesDrag = (row) => row && teamDepthDragState &&
    row.dataset.depthKind === teamDepthDragState.kind &&
    Number(row.dataset.itemIndex) === teamDepthDragState.itemIndex &&
    row.dataset.slot === teamDepthDragState.slotKey;
  const move = ({ kind, itemIndex, slotKey, fromIndex }, toIndex) => {
    if (reorderTeamDepthChartEntry(kind, itemIndex, slotKey, fromIndex, toIndex)) {
      syncTeamSettingsDependents({
        field: "teamDepthReorder", depthKind: kind, itemIndex: String(itemIndex),
        slot: slotKey, depthIndex: String(toIndex),
      });
    }
  };

  container.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    const handle = event.target.closest('[data-field="teamDepthReorder"]');
    if (!offset || !handle || handle.disabled) return;
    event.preventDefault();
    const { depthKind: kind, itemIndex, slot: slotKey, depthIndex } = handle.dataset;
    move({ kind, itemIndex: Number(itemIndex), slotKey, fromIndex: Number(depthIndex) }, Number(depthIndex) + offset);
  });

  container.addEventListener("dragstart", (event) => {
    const row = event.target.closest('.team-slot-player-row--depth[draggable="true"]');
    if (!row) return;
    teamDepthDragState = {
      kind: row.dataset.depthKind,
      itemIndex: parseInt(row.dataset.itemIndex, 10),
      slotKey: row.dataset.slot,
      fromIndex: parseInt(row.dataset.depthIndex, 10),
    };
    row.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", JSON.stringify(teamDepthDragState));
    }
  });

  container.addEventListener("dragover", (event) => {
    const row = event.target.closest(".team-slot-player-row--depth");
    if (!matchesDrag(row)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    row.classList.add("is-drop-target");
  });

  container.addEventListener("dragleave", (event) => {
    const row = event.target.closest(".team-slot-player-row--depth");
    if (row) row.classList.remove("is-drop-target");
  });

  container.addEventListener("drop", (event) => {
    const row = event.target.closest(".team-slot-player-row--depth");
    if (!matchesDrag(row)) return;
    event.preventDefault();
    row.classList.remove("is-drop-target");
    move(teamDepthDragState, Number(row.dataset.depthIndex));
    teamDepthDragState = null;
  });

  container.addEventListener("dragend", (event) => {
    event.target.closest(".team-slot-player-row--depth")?.classList.remove("is-dragging");
    container
      .querySelectorAll(".team-slot-player-row--depth.is-drop-target")
      .forEach((row) => row.classList.remove("is-drop-target"));
    teamDepthDragState = null;
  });
}

function initTeamSettings() {
  const rosterContainer = document.getElementById("teamRosterList");
  const packageContainer = document.getElementById("teamPersonnelPackages");
  const swapContainer = document.getElementById("teamSwapGroups");
  if (
    !rosterContainer ||
    !packageContainer ||
    !swapContainer ||
    rosterContainer.dataset.bound === "true"
  ) {
    renderTeamSettings();
    return;
  }

  rosterContainer.dataset.bound = "true";
  packageContainer.dataset.bound = "true";
  swapContainer.dataset.bound = "true";

  document
    .querySelectorAll(".team-settings-panel-header--toggle[data-panel-key]")
    .forEach((headerEl) => {
      if (headerEl.dataset.bound === "true") return;
      headerEl.dataset.bound = "true";
      headerEl.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        toggleCollapsiblePanel(headerEl);
      });
    });

  applyTeamSettingsCollapsedState();

  const rosterSearchInput = document.getElementById("teamRosterSearchInput");
  const rosterFilterInput = document.getElementById("teamRosterFilterInput");
  if (rosterSearchInput && rosterSearchInput.dataset.bound !== "true") {
    rosterSearchInput.dataset.bound = "true";
    rosterSearchInput.addEventListener("input", () => {
      teamRosterBrowseState.query = rosterSearchInput.value;
      renderTeamRosterList();
    });
  }
  if (rosterFilterInput && rosterFilterInput.dataset.bound !== "true") {
    rosterFilterInput.dataset.bound = "true";
    rosterFilterInput.addEventListener("change", () => {
      teamRosterBrowseState.filter = rosterFilterInput.value;
      renderTeamRosterList();
    });
  }

  const updateRosterField = (control, committed = false) => {
    const input = control?.closest?.("[data-player-id][data-field]");
    if (!input) return false;
    const playerId = input.dataset.playerId;
    const field = input.dataset.field;
    const roster = getTeamRoster();
    const player = roster.find((entry) => entry.id === playerId);
    if (!player) return false;

    if (field === "teamPlayerNumber") player.number = input.value;
    if (field === "teamPlayerName") {
      const name = input.value.trim();
      if (!name) {
        if (committed) {
          input.value = player.name;
          showToast("Enter a player name first", { duration: 2500, type: "warning" });
        }
        return false;
      }
      player.name = name;
    }
    if (field === "teamPlayerPosition" || field === "teamPlayerPrimaryPosition") {
      player.primaryPosition = normalizeTeamRosterPosition(input.value);
      player.position = player.primaryPosition;
    }
    if (field === "teamPlayerSecondaryPosition") {
      player.secondaryPosition = normalizeTeamRosterPosition(input.value);
    }
    if (field === "teamPlayerAccount") player.accountUsername = input.value.trim();
    if (field === "teamPlayerPositionGroup") player.positionGroup = input.value;
    if (field === "teamPlayerTags") {
      player.tags = [...new Set(String(input.value || "").split(/[#,\s]+/).map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
    }

    if (saveTeamRoster(roster) === false) return false;
    refreshTeamSettingsSelectionUI();
    if (typeof currentActiveTab === "string" && currentActiveTab === "script" && typeof renderScript === "function") {
      renderScript();
    }
    return true;
  };

  rosterContainer.addEventListener("input", (event) => {
    updateRosterField(event.target);
  });

  rosterContainer.addEventListener("change", (event) => {
    if (updateRosterField(event.target, true)) {
      renderTeamSettings();
    }
  });

  packageContainer.addEventListener("input", (event) => {
    const input = event.target.closest('[data-field="teamPackageLabel"]');
    if (!input) return;
    const packageIndex = parseInt(
      input.dataset.packageIndex || input.dataset.itemIndex,
      10,
    );
    if (!Number.isInteger(packageIndex)) return;
    const packages = getTeamPersonnelPackages();
    if (!packages[packageIndex]) return;
    const slotKey = input.dataset.slot;
    if (!slotKey) return;
    const previous = packages[packageIndex].labels[slotKey];
    packages[packageIndex].labels = { ...packages[packageIndex].labels, [slotKey]: input.value };
    if (saveTeamPersonnelPackages(packages) === false) {
      input.value = previous;
      return;
    }
    refreshTeamSettingsSelectionUI();
    if (typeof renderScript === "function") renderScript();
  });

  packageContainer.addEventListener("change", (event) => {
    const nameInput = event.target.closest('[data-field="teamPackagePersonnel"]');
    if (nameInput) {
      if (renameTeamPersonnelPackage(nameInput)) {
        syncTeamSettingsDependents();
        if (typeof renderPlaybook === "function") renderPlaybook();
      }
      return;
    }
    const select = event.target.closest('[data-field="teamPackageSlot"]');
    if (!select) {
      renderTeamSettings();
      if (typeof renderPlaybook === "function") renderPlaybook();
      return;
    }
    const packageIndex = parseInt(select.dataset.itemIndex, 10);
    const slotKey = select.dataset.slot;
    const depthIndex = parseInt(select.dataset.depthIndex || "0", 10);
    if (updateTeamDepthChartSlot("package", packageIndex, slotKey, depthIndex, select.value)) {
      syncTeamSettingsDependents();
    } else renderTeamSettings();
  });

  packageContainer.addEventListener("click", (event) => {
    const addButton = event.target.closest('[data-action="addTeamPackageSub"]');
    if (addButton) {
      const packageIndex = parseInt(addButton.dataset.itemIndex, 10);
      const slotKey = addButton.dataset.slot;
      if (addTeamDepthChartSub("package", packageIndex, slotKey)) {
        syncTeamSettingsDependents();
      }
      return;
    }

    const removeButton = event.target.closest('[data-action="removeTeamPackageSub"]');
    if (!removeButton) return;
    const packageIndex = parseInt(removeButton.dataset.itemIndex, 10);
    const slotKey = removeButton.dataset.slot;
    const depthIndex = parseInt(removeButton.dataset.depthIndex || "0", 10);
    if (removeTeamDepthChartSub("package", packageIndex, slotKey, depthIndex)) {
      syncTeamSettingsDependents({ action: "addTeamPackageSub", itemIndex: String(packageIndex), slot: slotKey });
    }
  });

  swapContainer.addEventListener("input", (event) => {
    const input = event.target.closest('[data-field="teamSwapGroupName"], [data-field="teamSwapGroupPersonnel"]');
    if (!input) return;
    const groupIndex = parseInt(input.dataset.groupIndex, 10);
    if (!Number.isInteger(groupIndex)) return;
    const groups = getTeamSwapGroups();
    if (!groups[groupIndex]) return;
    const previous = groups[groupIndex];
    const next = { ...previous };
    if (input.dataset.field === "teamSwapGroupName") {
      const name = input.value.trim();
      if (!name) return;
      next.name = name;
    }
    if (input.dataset.field === "teamSwapGroupPersonnel") {
      next.personnel = input.value;
    }
    groups[groupIndex] = next;
    if (saveTeamSwapGroups(groups) === false) {
      input.value = input.dataset.field === "teamSwapGroupName" ? previous.name : previous.personnel;
      return;
    }
    refreshTeamSettingsSelectionUI();
    if (typeof renderScript === "function") renderScript();
  });

  swapContainer.addEventListener("change", (event) => {
    const nameInput = event.target.closest('[data-field="teamSwapGroupName"]');
    if (nameInput && !nameInput.value.trim()) {
      const group = getTeamSwapGroups()[Number(nameInput.dataset.groupIndex)];
      if (group) nameInput.value = group.name;
      showToast("Enter a sub package name first", { duration: 2500, type: "warning" });
      return;
    }
    const select = event.target.closest('[data-field="teamSwapGroupSlot"]');
    if (!select) {
      renderTeamSettings();
      return;
    }
    const groupIndex = parseInt(select.dataset.itemIndex, 10);
    const slotKey = select.dataset.slot;
    const depthIndex = parseInt(select.dataset.depthIndex || "0", 10);
    if (updateTeamDepthChartSlot("swap", groupIndex, slotKey, depthIndex, select.value)) {
      syncTeamSettingsDependents();
    } else renderTeamSettings();
  });

  swapContainer.addEventListener("click", (event) => {
    const addButton = event.target.closest('[data-action="addTeamSwapGroupSub"]');
    if (addButton) {
      const groupIndex = parseInt(addButton.dataset.itemIndex, 10);
      const slotKey = addButton.dataset.slot;
      if (addTeamDepthChartSub("swap", groupIndex, slotKey)) {
        syncTeamSettingsDependents();
      }
      return;
    }

    const removeButton = event.target.closest('[data-action="removeTeamSwapGroupSub"]');
    if (!removeButton) return;
    const groupIndex = parseInt(removeButton.dataset.itemIndex, 10);
    const slotKey = removeButton.dataset.slot;
    const depthIndex = parseInt(removeButton.dataset.depthIndex || "0", 10);
    if (removeTeamDepthChartSub("swap", groupIndex, slotKey, depthIndex)) {
      syncTeamSettingsDependents({ action: "addTeamSwapGroupSub", itemIndex: String(groupIndex), slot: slotKey });
    }
  });

  bindTeamDepthChartDragHandlers(packageContainer);
  bindTeamDepthChartDragHandlers(swapContainer);

  renderTeamSettings();
}

// ── Moved from utils.js ──────────────────────────
function normalizeTeamAssignmentLabelMap(labelMap = {}, fallbackMap = null) {
  const normalized = {};
  TEAM_ASSIGNMENT_SLOTS.forEach((slot) => {
    const value = String(
      labelMap?.[slot.key] || fallbackMap?.[slot.key] || "",
    )
      .trim()
      .toUpperCase();
    normalized[slot.key] = value || slot.defaultLabel;
  });
  return normalized;
}

// Short-TTL read cache for the team blobs. getTeamRoster / packages / swap /
// labels are each called hundreds of times per script render (per play, per
// slot), and every raw storageManager.get LZ-decompresses the blob. Caching the
// RAW stored value (the getters still normalize into fresh objects, so callers
// can't poison the cache) collapses those to one decompress per blob per render.
// Writes invalidate immediately; the 1s TTL self-heals any external write.
const _teamRawReadCache = new Map();
const TEAM_READ_CACHE_TTL_MS = 1000;

function _teamCachedRawGet(key, fallback) {
  const cached = _teamRawReadCache.get(key);
  if (cached && Date.now() - cached.at < TEAM_READ_CACHE_TTL_MS) return cached.value;
  const value = storageManager.get(key, fallback);
  _teamRawReadCache.set(key, { value, at: Date.now() });
  return value;
}

function _teamInvalidateReadCache(key) {
  if (key) _teamRawReadCache.delete(key);
  else _teamRawReadCache.clear();
}

function getLegacyTeamAssignmentLabelMap() {
  const stored = _teamCachedRawGet(STORAGE_KEYS.TEAM_ASSIGNMENT_LABELS, {});
  return normalizeTeamAssignmentLabelMap(stored);
}

function getTeamAssignmentLabelMap(personnel = "") {
  const legacyLabels = getLegacyTeamAssignmentLabelMap();
  const normalizedPersonnel = String(personnel || "").trim();
  if (!normalizedPersonnel) return legacyLabels;

  const storedPackages = _teamCachedRawGet(STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, []);
  if (!Array.isArray(storedPackages)) return legacyLabels;
  const match = storedPackages.find(
    (pkg) =>
      String(pkg?.personnel || "").trim().toLowerCase() ===
      normalizedPersonnel.toLowerCase(),
  );
  return match
    ? normalizeTeamAssignmentLabelMap(match.labels, legacyLabels)
    : legacyLabels;
}

function saveTeamAssignmentLabelMap(labelMap, personnel = "") {
  const normalizedPersonnel = String(personnel || "").trim();
  if (!normalizedPersonnel) {
    const normalized = normalizeTeamAssignmentLabelMap(labelMap);
    storageManager.set(STORAGE_KEYS.TEAM_ASSIGNMENT_LABELS, normalized);
    _teamInvalidateReadCache();
    updateTeamSettingsAutosaveStatus();
    return normalized;
  }

  const packages = getTeamPersonnelPackages();
  const packageIndex = packages.findIndex(
    (pkg) => pkg.personnel.toLowerCase() === normalizedPersonnel.toLowerCase(),
  );
  const nextLabels = normalizeTeamAssignmentLabelMap(
    labelMap,
    getTeamAssignmentLabelMap(normalizedPersonnel),
  );
  if (packageIndex >= 0) {
    packages[packageIndex].labels = nextLabels;
  } else {
    packages.push(
      normalizePersonnelPackage({
        personnel: normalizedPersonnel,
        assignments: {},
        labels: nextLabels,
      }),
    );
  }
  saveTeamPersonnelPackages(packages);
  return nextLabels;
}

function getTeamAssignmentSlots(personnel = "") {
  const labelMap = getTeamAssignmentLabelMap(personnel);
  return TEAM_ASSIGNMENT_SLOTS.map((slot) => ({
    ...slot,
    label: labelMap[slot.key] || slot.defaultLabel,
  }));
}

function getPlaybookPersonnelValues() {
  if (typeof plays === "undefined" || !Array.isArray(plays)) return [];
  return [...new Set(
    plays
      .flatMap((play) => typeof getPlayPersonnelOptions === "function"
        ? getPlayPersonnelOptions(play).map((option) => option.personnel)
        : [play?.personnel])
      .map((personnel) => String(personnel || "").trim())
      .filter(Boolean),
  )].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

function normalizeTeamPlayer(player = {}) {
  const id = String(player.id || `player-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const name = String(player.name || "").trim();
  const number = String(player.number || "").trim();
  const primaryPosition = normalizeTeamRosterPosition(player.primaryPosition || player.position || "");
  const secondaryPosition = normalizeTeamRosterPosition(player.secondaryPosition || "");
  const position = primaryPosition;
  const accountUsername = String(player.accountUsername || player.username || "").trim().toLowerCase();
  const positionGroup = ["skill", "linemen"].includes(String(player.positionGroup || "").trim().toLowerCase())
    ? String(player.positionGroup || "").trim().toLowerCase()
    : "";
  const personnel = Array.isArray(player.personnel)
    ? player.personnel.map((value) => String(value || "").trim()).filter(Boolean)
    : [];
  const tags = [...new Set((Array.isArray(player.tags) ? player.tags : String(player.tags || "").split(/[#,\s]+/))
    .map((tag) => String(tag || "").replace(/^#/, "").trim())
    .filter(Boolean))].slice(0, 12);

  return {
    id,
    name,
    number,
    primaryPosition,
    secondaryPosition,
    position,
    accountUsername,
    positionGroup,
    personnel,
    tags,
  };
}

// Use the same lifetime as the roster read cache, including save invalidation.
const keyPlayerRosterIndexes = new WeakMap();

function resolveKeyPlayerName(play, slot) {
  const id = String(play?.[`keyPlayerRosterId${slot}`] || "").trim();
  const legacy = String(play?.[`keyPlayerName${slot}`] || "").trim();
  if (!id && !legacy) return "";
  const roster = _teamCachedRawGet(STORAGE_KEYS.TEAM_ROSTER, []);
  if (!Array.isArray(roster)) return id ? "" : legacy;
  let index = keyPlayerRosterIndexes.get(roster);
  if (!index) {
    const byId = new Map();
    const names = new Set();
    const ambiguous = new Set();
    for (const player of roster) {
      const key = String(player?.id || "").trim();
      const name = String(player?.name || "").trim();
      if (key) byId.set(key, byId.has(key) ? "" : name);
      const normalized = name.toLowerCase();
      if (names.has(normalized)) ambiguous.add(normalized);
      names.add(normalized);
    }
    index = { byId, ambiguous };
    keyPlayerRosterIndexes.set(roster, index);
  }
  // Name-based destinations cannot distinguish two players with the same name.
  const name = id ? index.byId.get(id) || "" : legacy;
  return index.ambiguous.has(name.toLowerCase()) ? "" : name;
}

function getTeamRoster() {
  const stored = _teamCachedRawGet(STORAGE_KEYS.TEAM_ROSTER, []);
  return Array.isArray(stored)
    ? stored.map((player) => normalizeTeamPlayer(player)).filter((player) => player.name)
    : [];
}

function saveTeamRoster(roster) {
  const normalized = Array.isArray(roster)
    ? roster.map((player) => normalizeTeamPlayer(player)).filter((player) => player.name)
    : [];
  const saved = storageManager.set(STORAGE_KEYS.TEAM_ROSTER, normalized);
  _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
  updateTeamSettingsAutosaveStatus(saved);
  if (!saved) return false;
  return normalized;
}

function normalizeTeamDepthChart(depthChart = {}, fallbackAssignments = {}) {
  const normalized = {};
  TEAM_ASSIGNMENT_SLOTS.forEach((slot) => {
    const rawValue = depthChart?.[slot.key];
    const values = Array.isArray(rawValue)
      ? rawValue
      : rawValue
        ? [rawValue]
        : fallbackAssignments?.[slot.key]
          ? [fallbackAssignments[slot.key]]
          : [];
    const cleaned = [...new Set(
      values
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    )];
    if (cleaned.length) normalized[slot.key] = cleaned;
  });
  return normalized;
}

function getPrimaryAssignmentsFromDepthChart(depthChart = {}) {
  const normalized = {};
  TEAM_ASSIGNMENT_SLOTS.forEach((slot) => {
    const primary = Array.isArray(depthChart?.[slot.key])
      ? String(depthChart[slot.key][0] || "").trim()
      : "";
    if (primary) normalized[slot.key] = primary;
  });
  return normalized;
}

function getTeamDepthChartForSlot(depthChart = {}, slotKey = "") {
  return Array.isArray(depthChart?.[slotKey])
    ? depthChart[slotKey]
      .map((value) => String(value || "").trim())
      .filter(Boolean)
    : [];
}

function normalizePersonnelPackage(pkg = {}) {
  const personnel = String(pkg.personnel || "").trim();
  const depthChart = normalizeTeamDepthChart(pkg.depthChart, pkg.assignments);
  const assignments = getPrimaryAssignmentsFromDepthChart(depthChart);
  const labels = normalizeTeamAssignmentLabelMap(
    pkg.labels,
    getTeamAssignmentLabelMap(personnel),
  );

  return {
    personnel,
    assignments,
    depthChart,
    labels,
  };
}

function normalizeTeamSwapGroup(group = {}) {
  const id = String(
    group.id || `swap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const name = String(group.name || "").trim();
  const personnel = String(group.personnel || "").trim();
  const depthChart = normalizeTeamDepthChart(group.depthChart, group.assignments);

  return {
    id,
    name,
    personnel,
    assignments: getPrimaryAssignmentsFromDepthChart(depthChart),
    depthChart,
  };
}

function getTeamPersonnelPackages() {
  const stored = _teamCachedRawGet(STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, []);
  const playbookPersonnel = getPlaybookPersonnelValues();
  const normalizedStored = Array.isArray(stored)
    ? stored
      .map((pkg) => normalizePersonnelPackage(pkg))
      .filter((pkg) => pkg.personnel)
    : [];
  const byPersonnel = new Map(
    normalizedStored.map((pkg) => [pkg.personnel.toLowerCase(), pkg]),
  );
  const autoPackages = playbookPersonnel.map((personnel) => {
    const existing = byPersonnel.get(personnel.toLowerCase());
    return existing
      ? { ...existing, isAutoPrepared: false, isPlaybookPersonnel: true }
      : {
        ...normalizePersonnelPackage({
          personnel,
          assignments: {},
          labels: getTeamAssignmentLabelMap(personnel),
        }),
        isAutoPrepared: true,
        isPlaybookPersonnel: true,
      };
  });
  const extras = normalizedStored.filter(
    (pkg) => !playbookPersonnel.some((personnel) => personnel.toLowerCase() === pkg.personnel.toLowerCase()),
  ).map((pkg) => ({ ...pkg, isAutoPrepared: false, isPlaybookPersonnel: false }));
  return [...autoPackages, ...extras];
}

function saveTeamPersonnelPackages(packages) {
  const normalized = Array.isArray(packages)
    ? packages
      .map((pkg) => normalizePersonnelPackage(pkg))
      .filter((pkg) => pkg.personnel)
    : [];
  const saved = storageManager.set(STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES, normalized);
  _teamInvalidateReadCache(STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES);
  updateTeamSettingsAutosaveStatus(saved);
  if (!saved) return false;
  return normalized;
}

function getTeamSwapGroups() {
  const stored = _teamCachedRawGet(STORAGE_KEYS.TEAM_SWAP_GROUPS, []);
  return Array.isArray(stored)
    ? stored
      .map((group) => normalizeTeamSwapGroup(group))
      .filter((group) => group.name)
    : [];
}

function saveTeamSwapGroups(groups) {
  const normalized = Array.isArray(groups)
    ? groups
      .map((group) => normalizeTeamSwapGroup(group))
      .filter((group) => group.name)
    : [];
  const saved = storageManager.set(STORAGE_KEYS.TEAM_SWAP_GROUPS, normalized);
  _teamInvalidateReadCache(STORAGE_KEYS.TEAM_SWAP_GROUPS);
  updateTeamSettingsAutosaveStatus(saved);
  if (!saved) return false;
  return normalized;
}

function getPersonnelPackageAssignments(personnel) {
  const normalizedPersonnel = String(personnel || "").trim();
  if (!normalizedPersonnel) return {};
  const match = getTeamPersonnelPackages().find(
    (pkg) => pkg.personnel.toLowerCase() === normalizedPersonnel.toLowerCase(),
  );
  return match
    ? safeDeepClone(getPrimaryAssignmentsFromDepthChart(match.depthChart || match.assignments))
    : {};
}

function getPersonnelPackageDepthChart(personnel) {
  const normalizedPersonnel = String(personnel || "").trim();
  if (!normalizedPersonnel) return {};
  const match = getTeamPersonnelPackages().find(
    (pkg) => pkg.personnel.toLowerCase() === normalizedPersonnel.toLowerCase(),
  );
  return match ? safeDeepClone(match.depthChart || {}) : {};
}

function normalizePlayerAssignments(assignments = {}) {
  const normalized = {};
  getTeamAssignmentSlots().forEach((slot) => {
    const value = String(assignments?.[slot.key] || "").trim();
    if (value) normalized[slot.key] = value;
  });
  return normalized;
}

function getTeamSwapGroupAssignments(groupId, personnel) {
  const normalizedGroupId = String(groupId || "").trim();
  if (!normalizedGroupId) return {};

  const normalizedPersonnel = String(personnel || "").trim().toLowerCase();
  const match = getTeamSwapGroups().find((group) => {
    if (group.id !== normalizedGroupId) return false;
    if (!group.personnel) return true;
    return group.personnel.toLowerCase() === normalizedPersonnel;
  });

  return match
    ? safeDeepClone(getPrimaryAssignmentsFromDepthChart(match.depthChart || match.assignments))
    : {};
}

function getTeamSwapGroupDepthChart(groupId, personnel) {
  const normalizedGroupId = String(groupId || "").trim();
  if (!normalizedGroupId) return {};

  const normalizedPersonnel = String(personnel || "").trim().toLowerCase();
  const match = getTeamSwapGroups().find((group) => {
    if (group.id !== normalizedGroupId) return false;
    if (!group.personnel) return true;
    return group.personnel.toLowerCase() === normalizedPersonnel;
  });

  return match ? safeDeepClone(match.depthChart || {}) : {};
}

function getPlaySubPackageId(play) {
  return String(play?.playerSubPackageId || play?.subPackageId || "").trim();
}

function getPlaySubPackageAssignments(play) {
  const groupId = getPlaySubPackageId(play);
  if (!groupId) return {};
  return getTeamSwapGroupAssignments(groupId, play?.personnel);
}

function getPlaySubPackageDepthChart(play) {
  const groupId = getPlaySubPackageId(play);
  if (!groupId) return {};
  return getTeamSwapGroupDepthChart(groupId, play?.personnel);
}

function getApplicableTeamSwapGroups(personnel) {
  const normalizedPersonnel = String(personnel || "").trim().toLowerCase();
  return getTeamSwapGroups().filter((group) => {
    if (!group.personnel) return true;
    return group.personnel.toLowerCase() === normalizedPersonnel;
  });
}

function getBasePlayerAssignments(play) {
  const packageAssignments = getPersonnelPackageAssignments(play?.personnel);
  return normalizePlayerAssignments(packageAssignments);
}

function getBasePlayerDepthChart(play) {
  const packageDepthChart = getPersonnelPackageDepthChart(play?.personnel);
  return normalizeTeamDepthChart(packageDepthChart);
}

function getPlayerAssignmentBaseline(play) {
  return normalizePlayerAssignments({
    ...getBasePlayerAssignments(play),
    ...getPlaySubPackageAssignments(play),
  });
}

function getResolvedPlayerDepthChart(play) {
  const baseDepthChart = getBasePlayerDepthChart(play);
  const subPackageDepthChart = getPlaySubPackageDepthChart(play);
  const manualAssignments = normalizePlayerAssignments(play?.playerAssignments);
  const resolved = normalizeTeamDepthChart(baseDepthChart);

  TEAM_ASSIGNMENT_SLOTS.forEach((slot) => {
    const subDepth = getTeamDepthChartForSlot(subPackageDepthChart, slot.key);
    if (!subDepth.length) return;
    const baseDepth = getTeamDepthChartForSlot(resolved, slot.key);
    const mergedDepth = [...new Set([...subDepth, ...baseDepth])];
    if (mergedDepth.length) resolved[slot.key] = mergedDepth;
  });

  TEAM_ASSIGNMENT_SLOTS.forEach((slot) => {
    const manualPlayerId = String(manualAssignments[slot.key] || "").trim();
    if (!manualPlayerId) return;
    const slotDepth = getTeamDepthChartForSlot(resolved, slot.key).filter(
      (playerId) => playerId !== manualPlayerId,
    );
    resolved[slot.key] = [manualPlayerId, ...slotDepth];
  });

  return resolved;
}

function getResolvedPlayerAssignments(play) {
  return {
    ...getPlayerAssignmentBaseline(play),
    ...normalizePlayerAssignments(play?.playerAssignments),
  };
}

function formatTeamPlayerLabel(player) {
  const bits = [];
  const primaryPosition = player.primaryPosition || player.position || "";
  const secondaryPosition = player.secondaryPosition || "";
  if (player.number) bits.push(`#${player.number}`);
  if (player.name) bits.push(player.name);
  if (primaryPosition) {
    bits.push(`(${primaryPosition}${secondaryPosition ? `/${secondaryPosition}` : ""})`);
  }
  if (player.positionGroup) bits.push(player.positionGroup === "linemen" ? "[Linemen]" : "[Skill]");
  return bits.join(" ") || "Unnamed Player";
}

function getTeamPlayerById(playerId) {
  if (!playerId) return null;
  return getTeamRoster().find((player) => player.id === playerId) || null;
}

function getTeamPlayerSelectionDisplay(playerId) {
  const player = getTeamPlayerById(playerId);
  return player ? formatTeamPlayerLabel(player) : "Open slot";
}

function formatTeamDepthChartDisplay(playerIds = []) {
  const ids = Array.isArray(playerIds)
    ? playerIds.map((value) => String(value || "").trim()).filter(Boolean)
    : [];
  if (!ids.length) return "Open slot";
  return ids
    .map((playerId, index) => `${index === 0 ? "Starter" : `Sub ${index}`}: ${getTeamPlayerSelectionDisplay(playerId)}`)
    .join(" | ");
}

function buildTeamPlayerOptionMarkup(selectedId = "", includeBlank = true) {
  const roster = getTeamRoster();
  const blankOption = includeBlank
    ? `<option value="">${roster.length ? "Open" : "Add roster first"}</option>`
    : "";
  return blankOption + roster
    .map((player) => {
      const selected = player.id === selectedId ? " selected" : "";
      return `<option value="${escapeAttr(player.id)}"${selected}>${escapeHtml(formatTeamPlayerLabel(player))}</option>`;
    })
    .join("");
}

function buildTeamSwapGroupOptionMarkup(
  selectedId = "",
  personnel = "",
  includeBlank = true,
) {
  const groups = getApplicableTeamSwapGroups(personnel);
  const blankOption = includeBlank
    ? `<option value="">${groups.length ? "No sub package" : "Add sub packages first"}</option>`
    : "";

  return blankOption + groups
    .map((group) => {
      const selected = group.id === selectedId ? " selected" : "";
      const suffix = group.personnel ? ` (${group.personnel})` : "";
      return `<option value="${escapeAttr(group.id)}"${selected}>${escapeHtml(group.name + suffix)}</option>`;
    })
    .join("");
}

function formatPlayerAssignmentSummary(assignments = {}, options = {}) {
  const includeSlotLabels = options.includeSlotLabels !== false;
  const personnel = String(options.personnel || "").trim();
  const roster = getTeamRoster();
  const rosterMap = new Map(roster.map((player) => [player.id, player]));
  const normalizedAssignments = normalizePlayerAssignments(assignments);

  return getTeamAssignmentSlots(personnel).map((slot) => {
    const playerId = normalizedAssignments[slot.key];
    if (!playerId) return "";
    const player = rosterMap.get(playerId);
    const label = player ? formatTeamPlayerLabel(player) : playerId;
    return includeSlotLabels ? `${slot.label}: ${label}` : label;
  })
    .filter(Boolean)
    .join(", ");
}

function getTeamName() {
  return storageManager.get(STORAGE_KEYS.TEAM_NAME, "My Team Football");
}

function renderTeamNameSubtitle(name = getTeamName()) {
  const teamSub = document.getElementById("teamSubtitle");
  if (teamSub) {
    teamSub.textContent = name && name !== "My Team Football" ? name : "";
  }
}

function saveTeamIdentitySetting(key, value) {
  let saved = false;
  try {
    saved = storageManager.set(key, value);
    return saved;
  } finally {
    updateTeamSettingsAutosaveStatus(saved);
  }
}

function setTeamName(name) {
  if (saveTeamIdentitySetting(STORAGE_KEYS.TEAM_NAME, name)) renderTeamNameSubtitle(name);
}

// ── Player Portal settings (items 46, 50) ──

function getPortalBranding() {
  return storageManager.get(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, {});
}

function _applyPortalAccentCssVar(accent) {
  if (accent) {
    document.documentElement.style.setProperty("--color-primary", accent);
  } else {
    document.documentElement.style.removeProperty("--color-primary");
  }
}

function _refreshPortalSettingsFields() {
  const branding = getPortalBranding();
  const motd = storageManager.get(STORAGE_KEYS.MOTD, "");
  const motdEl = document.getElementById("portalMotdInput");
  const welcomeEl = document.getElementById("portalWelcomeMsgInput");
  const accentEl = document.getElementById("portalAccentInput");
  const accentHexEl = document.getElementById("portalAccentHex");
  const logoEl = document.getElementById("portalLogoUrlInput");
  if (motdEl && motdEl !== document.activeElement) motdEl.value = getCurrentPortalMotdDraft()?.text ?? motd;
  if (welcomeEl && welcomeEl !== document.activeElement) welcomeEl.value = branding.welcomeMessage || "";
  if (accentEl && accentEl !== document.activeElement) accentEl.value = branding.accent || "#1d6cd9";
  if (accentHexEl) accentHexEl.textContent = branding.accent || "#1d6cd9";
  if (logoEl && logoEl !== document.activeElement) logoEl.value = branding.logoUrl || "";
}

function setPortalMotdSaveStatus(message, { retry = false } = {}) {
  const status = document.getElementById("portalMotdSaveStatus");
  if (status) status.textContent = message;
  const retryButton = document.getElementById("portalMotdSaveRetry");
  if (retryButton) retryButton.hidden = !retry;
}

function getPortalMotdDraftOwner() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const actor = user?.d1UserId || user?.username;
  if (!user?.teamId || !actor || !["admin", "coach", "assistant_coach"].includes(user.role)) return null;
  return JSON.stringify([user.teamId, actor, user.role]);
}

function getCurrentPortalMotdDraft() {
  return teamPortalMotdDrafts.get(getPortalMotdDraftOwner());
}

async function savePortalMotd(value) {
  const owner = getPortalMotdDraftOwner();
  if (!owner) return false;
  const edit = ++teamPortalMotdEditVersion;
  const draft = { text: String(value ?? "") };
  const nextValue = draft.text.trim();
  teamPortalMotdDrafts.set(owner, draft);
  const clearDraft = () => {
    if (teamPortalMotdDrafts.get(owner) === draft) teamPortalMotdDrafts.delete(owner);
  };
  setPortalMotdSaveStatus("Saving…");

  try {
    const result = await window.saveWorkspaceAnnouncement(nextValue);
    clearDraft();
    if (edit !== teamPortalMotdEditVersion) return false;
    setPortalMotdSaveStatus("Saved on this device.");
    if (result.changed) updateTeamSettingsAutosaveStatus();
  } catch (error) {
    if (error?.committed) clearDraft();
    if (edit !== teamPortalMotdEditVersion) return false;
    console.warn("Could not save the player Home note:", error);
    if (error?.committed) {
      setPortalMotdSaveStatus("Saved on this device. Check team sync before continuing.");
      return true;
    }
    setPortalMotdSaveStatus("Could not save the Home note.", { retry: true });
    return false;
  }

  return true;
}

function canPublishTeamAnnouncement() {
  const user = getCurrentAuthUser();
  return Boolean(user?.teamId && (user.d1UserId || user.username) &&
    ["admin", "coach", "assistant", "assistant_coach"].includes(user.role) &&
    (!user.managedCoach || user.permissions?.includes("feature:publish_team")));
}

function canPublishTeamStream() {
  return canPublishTeamAnnouncement();
}

function teamAnnouncementOwner() {
  if (!canPublishTeamAnnouncement()) return "";
  const user = getCurrentAuthUser();
  return JSON.stringify([user.teamId, user.d1UserId || user.username, user.role]);
}

function getTeamAnnouncementDraft(owner) {
  if (teamAnnouncementDrafts.has(owner)) return teamAnnouncementDrafts.get(owner);
  let draft = { text: "", id: "" };
  try {
    const stored = JSON.parse(sessionStorage.getItem(`bcoffense:announcement-draft:${owner}`) || "null");
    const retry = !stored && JSON.parse(sessionStorage.getItem(`bcoffense:announcement-send:${owner}`) || "null");
    if (stored) draft = stored;
    else if (retry) draft = { text: retry.body, id: retry.id };
  } catch (_) { /* This tab can still keep its draft in memory. */ }
  teamAnnouncementDrafts.set(owner, draft);
  return draft;
}

function hasUnsavedTeamAnnouncementDraft() {
  const owner = teamAnnouncementOwner();
  return Boolean(owner && getTeamAnnouncementDraft(owner).text.trim());
}

function saveTeamAnnouncementDraft(owner, draft) {
  teamAnnouncementDrafts.set(owner, draft);
  try {
    const key = `bcoffense:announcement-draft:${owner}`;
    if (draft.text) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    sessionStorage.removeItem(`bcoffense:announcement-send:${owner}`);
  } catch (_) { /* The in-memory draft remains available. */ }
}

function updateTeamAnnouncementDraft(value) {
  const owner = teamAnnouncementOwner();
  if (!owner || teamAnnouncementSends.has(owner)) return;
  const draft = getTeamAnnouncementDraft(owner);
  const text = String(value ?? "").slice(0, 2000);
  const sameBody = text.trim() === draft.text.trim();
  saveTeamAnnouncementDraft(owner, sameBody ? { ...draft, text } : { text, id: "" });
  if (teamAnnouncementView?.owner === owner) teamAnnouncementView.statusReceiptId = null;
  if (draft.id && !sameBody) renderTeamAnnouncementHistory();
  const status = document.getElementById("teamAnnouncementStatus");
  if (status) status.textContent = "";
}

function openTeamAnnouncementComposer(trigger) {
  const owner = teamAnnouncementOwner();
  const overlay = document.getElementById("teamAnnouncementOverlay");
  if (!owner || !overlay) return false;
  if (teamAnnouncementView?.owner !== owner) {
    teamAnnouncementView = { owner, records: new Map(), nextCursor: null, request: null, timer: null };
  }

  overlay.hidden = false;
  overlay.removeAttribute("inert");
  overlay.setAttribute("aria-hidden", "false");
  overlay.classList.add("visible");
  const input = document.getElementById("teamAnnouncementInput");
  const draft = getTeamAnnouncementDraft(owner);
  teamAnnouncementView.statusReceiptId = null;
  input.value = draft.text;
  input.readOnly = teamAnnouncementSends.has(owner);
  document.getElementById("teamAnnouncementSend").disabled = input.readOnly;
  document.getElementById("teamAnnouncementStatus").textContent = input.readOnly ? "Sending announcement…"
    : draft.id ? "Send unconfirmed. Checking for a receipt…" : "";
  openLayer(overlay, {
    id: overlay.id,
    exclusive: false,
    safeArea: true,
    initialFocus: ".team-announcement-close",
    returnFocus: trigger,
    scrollElement: document.getElementById("teamAnnouncementBody"),
    onEscape: closeTeamAnnouncementComposer,
  });
  renderTeamAnnouncementHistory();
  resumeTeamAnnouncementComposer();
  return true;
}

function closeTeamAnnouncementComposer({ returnFocus = true } = {}) {
  const overlay = document.getElementById("teamAnnouncementOverlay");
  if (!overlay || overlay.hidden) return;
  if (teamAnnouncementView) {
    teamAnnouncementView.request?.abort();
    teamAnnouncementView.request = null;
    teamAnnouncementView.receiptRequest?.abort();
    teamAnnouncementView.receiptRequest = null;
    clearTimeout(teamAnnouncementView.timer);
  }
  closeLayer(overlay, { returnFocus });
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
  overlay.hidden = true;
  document.getElementById("teamAnnouncementInput").value = "";
  document.getElementById("teamAnnouncementHistoryList").replaceChildren();
}

function renderTeamAnnouncementHistory() {
  const view = teamAnnouncementView;
  if (!view || view.owner !== teamAnnouncementOwner() || document.getElementById("teamAnnouncementOverlay").hidden) return;
  const records = [...view.records.values()];
  const draft = getTeamAnnouncementDraft(view.owner);
  if (draft.id && !view.records.has(draft.id)) {
    records.push({ id: draft.id, body: draft.text, createdAt: draft.createdAt || Date.now() / 1000, local: true });
  }
  records.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  document.getElementById("teamAnnouncementHistoryList").innerHTML = records.map((record) => {
    const date = new Date(record.createdAt * 1000).toLocaleString([], {
      month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });
    const delivery = record.local
      ? (teamAnnouncementSends.has(view.owner) ? "Sending…" : "Send unconfirmed. Tap Send to players to retry.")
      : (record.noRecipients ? "No active player recipients" : record.published ? "Published to Updates" : "Publishing to Updates");
    return `<li><p>${escapeHtml(record.body)}</p><small>${escapeHtml(date)} · ${delivery}</small></li>`;
  }).join("");
  const more = document.getElementById("teamAnnouncementHistoryMore");
  more.hidden = !view.nextCursor;
  more.disabled = Boolean(view.request);
}

function acceptTeamAnnouncementReceipt(view, received) {
  const draft = getTeamAnnouncementDraft(view.owner);
  if (!draft.id || draft.id !== received?.id || draft.text.trim() !== received.body ||
      teamAnnouncementSends.has(view.owner) || teamAnnouncementOwner() !== view.owner ||
      teamAnnouncementView !== view || document.getElementById("teamAnnouncementOverlay").hidden) return;
  saveTeamAnnouncementDraft(view.owner, { id: "", text: "" });
  view.records.set(received.id, received);
  document.getElementById("teamAnnouncementInput").value = "";
  displayTeamAnnouncementReceipt(view, received);
  renderTeamAnnouncementHistory();
  if (!received.published && !view.request) {
    clearTimeout(view.timer);
    view.timer = setTimeout(() => { void refreshTeamAnnouncementHistory(); }, 1200);
  }
}

function displayTeamAnnouncementReceipt(view, received) {
  view.statusReceiptId = received.id;
  document.getElementById("teamAnnouncementStatus").textContent = received.noRecipients
    ? "Announcement saved. There were no active players to receive it."
    : received.published ? "Announcement saved and published to Updates." : "Announcement saved. Publishing to Updates…";
}

async function checkTeamAnnouncementReceipt(view) {
  const draft = getTeamAnnouncementDraft(view.owner);
  if (!draft.id || view.receiptRequest || teamAnnouncementSends.has(view.owner)) return;
  const local = view.records.get(draft.id);
  if (local) {
    acceptTeamAnnouncementReceipt(view, local);
    return;
  }
  const request = new AbortController();
  view.receiptRequest = request;
  const current = () => view.receiptRequest === request && view === teamAnnouncementView &&
    teamAnnouncementOwner() === view.owner && getTeamAnnouncementDraft(view.owner).id === draft.id &&
    !teamAnnouncementSends.has(view.owner) && !document.getElementById("teamAnnouncementOverlay").hidden;
  const timeout = setTimeout(() => request.abort(), 7000);
  try {
    const response = await fetch(`/api/announcements?${new URLSearchParams({ id: draft.id })}`, {
      cache: "no-store", signal: request.signal,
    });
    if (response.ok) {
      const data = await response.json();
      if (current() && data.ok) acceptTeamAnnouncementReceipt(view, data.announcement);
    }
  } catch (_) { /* Leave an unconfirmed send available for a retry. */ }
  finally {
    clearTimeout(timeout);
    if (current() && document.getElementById("teamAnnouncementStatus").textContent.includes("Checking")) {
      document.getElementById("teamAnnouncementStatus").textContent = "Send unconfirmed. Tap Send to players to retry.";
    }
    if (view.receiptRequest === request) view.receiptRequest = null;
  }
}

function resumeTeamAnnouncementComposer() {
  const view = teamAnnouncementView;
  if (!view || view.owner !== teamAnnouncementOwner() || document.visibilityState === "hidden" ||
      document.getElementById("teamAnnouncementOverlay").hidden) return;
  if (navigator.onLine === false) {
    if (getTeamAnnouncementDraft(view.owner).id && !teamAnnouncementSends.has(view.owner)) {
      document.getElementById("teamAnnouncementStatus").textContent = "Send unconfirmed. Reconnect to check the receipt.";
    }
    return;
  }
  void checkTeamAnnouncementReceipt(view);
  void refreshTeamAnnouncementHistory();
}

async function refreshTeamAnnouncementHistory({ append = false } = {}) {
  const view = teamAnnouncementView;
  if (!view || view.owner !== teamAnnouncementOwner() || view.request ||
      document.getElementById("teamAnnouncementOverlay").hidden || (append && !view.nextCursor)) return false;

  const request = new AbortController();
  view.request = request;
  clearTimeout(view.timer);
  const timeout = setTimeout(() => request.abort(), 9000);
  const current = () => teamAnnouncementView === view && view.owner === teamAnnouncementOwner() && view.request === request;
  const status = document.getElementById("teamAnnouncementHistoryStatus");
  const retry = document.getElementById("teamAnnouncementHistoryRetry");
  retry.hidden = true;
  if (!view.records.size) status.textContent = "Loading sent announcements…";
  if (append) document.getElementById("teamAnnouncementHistoryMore").disabled = true;
  try {
    const params = new URLSearchParams({ history: "1" });
    if (append) params.set("before", view.nextCursor);
    const response = await fetch(`/api/announcements?${params}`, { cache: "no-store", signal: request.signal });
    const data = await response.json();
    if (!response.ok || !data.ok || !Array.isArray(data.announcements)) throw new Error("History unavailable");
    if (!current()) return false;
    for (const item of data.announcements) {
      if (!view.records.get(item.id)?.published || item.published) view.records.set(item.id, item);
    }
    acceptTeamAnnouncementReceipt(view, view.records.get(getTeamAnnouncementDraft(view.owner).id));
    const latestReceipt = view.records.get(view.statusReceiptId);
    if (latestReceipt?.published && !teamAnnouncementSends.has(view.owner)) displayTeamAnnouncementReceipt(view, latestReceipt);
    if (append || !view.loadedEarlier) view.nextCursor = data.nextCursor || null;
    if (append) view.loadedEarlier = true;
    status.textContent = view.records.size || getTeamAnnouncementDraft(view.owner).id ? "" : "No announcements yet.";
    // A send may have finished while this history request was already in
    // flight. Include the local receipt when deciding to check again.
    const recent = [...view.records.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
    if (recent.some((item) => !item.published)) {
      view.timer = setTimeout(() => { void refreshTeamAnnouncementHistory(); }, 8000);
    }
    return true;
  } catch (_) {
    if (current()) {
      view.retryAppend = append;
      status.textContent = "Couldn’t load announcement history.";
      retry.hidden = false;
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (current()) {
      view.request = null;
      renderTeamAnnouncementHistory();
    }
  }
}

function loadMoreTeamAnnouncements() {
  return refreshTeamAnnouncementHistory({ append: true });
}

function retryTeamAnnouncementHistory() {
  return refreshTeamAnnouncementHistory({ append: Boolean(teamAnnouncementView?.retryAppend) });
}

async function sendTeamAnnouncement() {
  const owner = teamAnnouncementOwner();
  const user = getCurrentAuthUser();
  const view = teamAnnouncementView;
  if (!owner || view?.owner !== owner || teamAnnouncementSends.has(owner)) return false;
  const status = document.getElementById("teamAnnouncementStatus");
  const button = document.getElementById("teamAnnouncementSend");
  const input = document.getElementById("teamAnnouncementInput");
  const body = input.value.trim();
  if (!body || body.length > 2000) {
    status.textContent = "Enter an announcement of 1 to 2,000 characters.";
    input.focus();
    return false;
  }

  const draft = getTeamAnnouncementDraft(owner);
  let id = draft.text.trim() === body ? draft.id : "";
  let needsReceiptCheck = false;
  let timeout;
  if (navigator.onLine === false) {
    status.textContent = "You’re offline. Your draft is saved. Reconnect to send.";
    return false;
  }
  teamAnnouncementSends.add(owner);
  view.statusReceiptId = null;
  input.readOnly = true;
  try {
    const confirmed = id || await showConfirm("Send this announcement to all active player accounts?", {
      title: "Send team announcement", confirmText: "Send announcement",
      returnFocus: button,
    });
    if (!confirmed || teamAnnouncementOwner() !== owner) return false;
    button.disabled = true;
    id = id || crypto.randomUUID();
    saveTeamAnnouncementDraft(owner, { id, text: body, createdAt: draft.createdAt || Date.now() / 1000 });
    status.textContent = "Sending announcement…";
    const historyStatus = document.getElementById("teamAnnouncementHistoryStatus");
    if (historyStatus.textContent === "No announcements yet.") historyStatus.textContent = "";
    renderTeamAnnouncementHistory();
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 15000);
    const response = await fetch("/api/announcements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, body, teamId: user.teamId, actor: user.d1UserId || user.username }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true || result.announcement?.id !== id) {
      if (response.status === 422) saveTeamAnnouncementDraft(owner, { id: "", text: body });
      throw new Error(result?.error || "Couldn’t confirm the send. Tap Send to players to retry.");
    }
    saveTeamAnnouncementDraft(owner, { id: "", text: "" });
    if (teamAnnouncementOwner() === owner && teamAnnouncementView === view) {
      const previous = view.records.get(id);
      const receipt = previous?.published ? previous : result.announcement;
      view.records.set(id, receipt);
      input.value = "";
      displayTeamAnnouncementReceipt(view, receipt);
      renderTeamAnnouncementHistory();
      if (!receipt.published && !document.getElementById("teamAnnouncementOverlay").hidden) {
        clearTimeout(view.timer);
        view.timer = setTimeout(() => { void refreshTeamAnnouncementHistory(); }, 1200);
      }
    }
    return true;
  } catch (error) {
    if (teamAnnouncementOwner() === owner && teamAnnouncementView === view) {
      status.textContent = error.name === "Error" ? error.message : "Couldn’t confirm the send. Tap Send to players to retry.";
      needsReceiptCheck = Boolean(getTeamAnnouncementDraft(owner).id);
    }
    return false;
  } finally {
    clearTimeout(timeout);
    teamAnnouncementSends.delete(owner);
    if (teamAnnouncementOwner() === owner) {
      button.disabled = false;
      input.readOnly = false;
      renderTeamAnnouncementHistory();
      if (needsReceiptCheck && !document.getElementById("teamAnnouncementOverlay").hidden && navigator.onLine !== false) {
        void checkTeamAnnouncementReceipt(view);
      }
    }
  }
}

window.addEventListener("online", resumeTeamAnnouncementComposer);
document.addEventListener("visibilitychange", resumeTeamAnnouncementComposer);

function hasUnsavedPortalMotd(currentAccountOnly = false) {
  return currentAccountOnly ? Boolean(getCurrentPortalMotdDraft()) : teamPortalMotdDrafts.size > 0;
}

function retryPortalMotdSave() {
  const draft = getCurrentPortalMotdDraft();
  if (!draft) return;
  if (document.activeElement?.id === "portalMotdSaveRetry") {
    document.getElementById("portalMotdInput")?.focus({ preventScroll: true });
  }
  return savePortalMotd(draft.text);
}

window.addEventListener("bc-auth-context-changed", () => {
  teamPortalMotdEditVersion += 1;
  closeTeamAnnouncementComposer({ returnFocus: false });
  teamAnnouncementView = null;
  const draft = getCurrentPortalMotdDraft();
  const input = document.getElementById("portalMotdInput");
  if (input) input.value = draft?.text ?? "";
  setPortalMotdSaveStatus(draft ? "Could not save the Home note." : "", { retry: Boolean(draft) });
});

function savePortalWelcomeMessage(value) {
  const branding = getPortalBranding();
  branding.welcomeMessage = String(value || "").trim();
  saveTeamIdentitySetting(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, branding);
}

function savePortalAccent(value) {
  const color = String(value || "").trim();
  const branding = getPortalBranding();
  branding.accent = color || "";
  if (!saveTeamIdentitySetting(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, branding)) return;
  const hexEl = document.getElementById("portalAccentHex");
  if (hexEl) hexEl.textContent = color || "#1d6cd9";
  // Apply live if currently in player role
  if (document.body.dataset.authRole === "player") _applyPortalAccentCssVar(color);
}

function isSupportedPortalLogoUrl(value) {
  if (/^data:image\/[\w.+-]+(?:;[^,]*)?,/i.test(value)) return true;
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value, document.baseURI);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.origin === location.origin) return /[/.]/.test(value);
    return url.protocol === "https:" && url.hostname.endsWith(".cloudflarestream.com");
  } catch {
    return false;
  }
}

function savePortalLogoUrl(value) {
  const logoUrl = String(value || "").trim();
  const valid = !logoUrl || isSupportedPortalLogoUrl(logoUrl);
  const input = document.getElementById("portalLogoUrlInput");
  if (!valid) {
    input?.setAttribute("aria-invalid", "true");
    updateTeamSettingsAutosaveStatus(false);
    showToast("Enter a logo URL hosted on this site or on Cloudflare Stream.", { type: "warning" });
    return;
  }
  input?.removeAttribute("aria-invalid");
  const branding = getPortalBranding();
  branding.logoUrl = logoUrl;
  saveTeamIdentitySetting(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, branding);
}

function clearPortalAccent() {
  const branding = getPortalBranding();
  delete branding.accent;
  if (!saveTeamIdentitySetting(STORAGE_KEYS.PLAYER_PORTAL_BRANDING, branding)) return;
  const accentEl = document.getElementById("portalAccentInput");
  const hexEl = document.getElementById("portalAccentHex");
  if (accentEl) accentEl.value = "#1d6cd9";
  if (hexEl) hexEl.textContent = "#1d6cd9";
  _applyPortalAccentCssVar("");
  showToast("Accent color reset to default");
}
