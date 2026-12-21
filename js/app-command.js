// app-command.js — Universal command palette
// Extracted from app-shell.js

// ── Universal command palette ──
const COMMAND_PALETTE_LIMIT = 20;
let _commandScope = "All";
let _commandIndex = null;
// Keep search indexes and snapshots briefly for this account. On the first
// lookup after reopening, compare each source with its last indexed contents.
// Live placements, permissions and executable actions are never reused.
let _commandReuse = null;
let _commandExpiry = null;
function _commandSearchIndex() {
  clearTimeout(_commandExpiry);
  const owner = getCurrentAuthUser();
  const study = _isPlayerPlaybookViewer();
  if (!_commandReuse || _commandReuse.owner !== owner || _commandReuse.study !== study) {
    _commandReuse = { owner, study, plays: new WeakMap(), documents: new Map() };
  }
  return { variants: new WeakMap() };
}
let _commandActionMatch = null;
let _commandLimit = COMMAND_PALETTE_LIMIT;
const COMMAND_FIELDS = {
  in: "location", protection: "protection", prot: "protection", base: "basePlay",
  tag: "tags", tags: "tags", family: "playFamily", series: "series",
  formation: "formation", form: "formation", personnel: "personnel", pers: "personnel",
  type: "type", motion: "motion", shift: "shift", pre: "preShifts", "pre-shift": "preShifts",
  down: "preferredDown", distance: "preferredDistance", situation: "preferredSituation",
  zone: "preferredFieldPosition", hash: "preferredHash", concept: "basePlay", play: "play",
};
let _commandPaletteItems = [];
let _commandPaletteActiveIndex = 0;
let _commandPaletteReturnFocus = null;
let _commandPaletteHideTimer = null;
let _commandPaletteOwner = null;

function _commandEscape(text) {
  if (typeof escapeHtml === "function") return escapeHtml(text);
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function _normalizeCommandText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function _canShowCommandTab(tabName) {
  return typeof canAccessTab !== "function" || canAccessTab(tabName);
}

function _canShowCommandAction(action, tabName) {
  return (!tabName || _canShowCommandTab(tabName)) &&
    (typeof isActionAllowedForRole !== "function" || isActionAllowedForRole(action));
}

function _runCommandTabAction(tabName, action, run) {
  if (!_canShowCommandAction(action, tabName)) return;
  const user = getCurrentAuthUser();
  showTab(tabName);
  requestAnimationFrame(() => {
    if (getCurrentAuthUser() === user && currentActiveTab === tabName && _canShowCommandAction(action, tabName)) run();
  });
}

function _canUseMutatingCommand() {
  if (typeof isMobileCoachLockActive === "function" && isMobileCoachLockActive()) {
    return false;
  }
  return typeof isAdminUser !== "function" || isAdminUser();
}

function _buildCommandBaseItems() {
  const study = _isPlayerPlaybookViewer();
  const tabs = [
    ["playbook", "Playbook", study ? "Browse and study published plays" : "Browse, filter, edit, and organize imported plays"],
    ["script", study ? "Practice" : "Practice Script", study ? "Study published practices" : "Build periods, reps, scout looks, and print scripts"],
    ["signals", "Signals", "Browse signal clips and components"],
    ["wristband", "Wristband", "Build, fill, search, and print wristband cards"],
    ["gameplan", "Game Plan", "Plan openers, must-haves, answers, and weekly calls"],
    ["callsheet", "Call Sheet", "Organize calls by situation and game-day category"],
    ["dashboard", study ? "Home" : "Dashboard", study ? "View the latest team updates" : "Review game week status, notes, and scouting links"],
    ["quiz", "Quiz", study ? "Practice play recognition and view results" : "Set up and review practice quizzes"],
    ["bulletinboard", "Bulletin Board", "Read team posts and review shared plays"],
    ["tendencies", "Opponent Scout", "Chart opponents and review defensive tendencies"],
    ["identity", "Identity", "Review offensive identity and team direction"],
    ["offensebuilder", "Offense Builder", "Rate concepts and build offensive packages"],
    ["installation", "Installation", "Track installs, teaching progress, and packages"],
  ];

  const items = tabs
    .filter(([tabName]) => _canShowCommandTab(tabName))
    .map(([tabName, title, subtitle], index) => ({
      kind: "Tab",
      title,
      subtitle,
      keywords: `${tabName} ${title} ${subtitle}`,
      priority: 20 + index,
      run: () => showTab(tabName),
    }));

  if (_canShowCommandTab("playbook")) {
    items.push({
      kind: "Action",
      title: "Focus Playbook Search",
      subtitle: "Jump to the playbook search box",
      keywords: "find search play plays playbook filter",
      priority: 6,
      run: () => _runCommandTabAction("playbook", "openCommandPalette", () => document.getElementById("searchPlay")?.focus()),
    });
  }
  items.push({
    kind: "Action",
    title: "Toggle Dark Mode",
    subtitle: "Switch the app color theme",
    keywords: "dark light theme mode",
    priority: 30,
    run: () => toggleDarkMode(),
  });
  if (_canShowCommandAction("toggleVisionMode")) {
    items.push({
      kind: "Action",
      title: "Toggle Vision Mode",
      subtitle: "Turn the 2026 visual framework on or off",
      keywords: "vision mode framework",
      priority: 31,
      run: () => {
        if (typeof toggleVisionMode === "function") toggleVisionMode();
      },
    });
  }

  if (
    typeof showUpload === "function" &&
    _canUseMutatingCommand() &&
    (typeof canManageSettings !== "function" || canManageSettings())
  ) {
    items.push({
      kind: "Action",
      title: "Import, Export, and Settings",
      subtitle: "Open CSV upload, backup, restore, and team settings",
      keywords: "upload import export backup restore settings csv roster team",
      priority: 32,
      run: () => showUpload(),
    });
  }

  if (
    typeof openCloudSyncModal === "function" &&
    _canUseMutatingCommand() &&
    (typeof isAdminUser === "function" && isAdminUser())
  ) {
    items.push({
      kind: "Action",
      title: "Recovery Tools",
      subtitle: "Admin-only device recovery and publish investigation",
      keywords: "admin recovery cloud sync team workspace publish update status",
      priority: 33,
      run: () => openCloudSyncModal(),
    });
  }

  if (_canShowCommandAction("openPlaybookDataHealth", "playbook") && typeof openPlaybookDataHealth === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Data Health",
      subtitle: "Review duplicate plays, missing fields, vocabulary, categories, and CSV cleanup",
      keywords: "data health duplicate duplicates missing fields vocabulary casing spelling category coverage unused overloaded csv import cleanup playbook quality template",
      priority: 34,
      run: () => _runCommandTabAction("playbook", "openPlaybookDataHealth", openPlaybookDataHealth),
    });
  }

  if (_canShowCommandAction("openPlaybookBalanceReport", "playbook") && typeof openPlaybookBalanceReport === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Balance",
      subtitle: "Review personnel, formation, concept, and play-type balance",
      keywords: "playbook intelligence balance personnel formation concept base play type tendency",
      priority: 34.5,
      run: () => _runCommandTabAction("playbook", "openPlaybookBalanceReport", openPlaybookBalanceReport),
    });
  }

  if (_canShowCommandAction("openPlaybookSituationCoverage", "playbook") && typeof openPlaybookSituationCoverage === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Situation Coverage",
      subtitle: "Review down, distance, field zone, and tempo coverage",
      keywords: "playbook intelligence situation coverage down distance field zone tempo tendency",
      priority: 34.6,
      run: () => _runCommandTabAction("playbook", "openPlaybookSituationCoverage", openPlaybookSituationCoverage),
    });
  }

  if (_canShowCommandAction("openPlaybookTouchReport", "playbook") && typeof openPlaybookTouchReport === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Player Touches",
      subtitle: "Review weighted player touch and opportunity distribution",
      keywords: "playbook intelligence player touch touches opportunity opportunities key player kp1 kp2 kp3 distribution",
      priority: 34.7,
      run: () => _runCommandTabAction("playbook", "openPlaybookTouchReport", openPlaybookTouchReport),
    });
  }

  if (_canShowCommandAction("openPlaybookClassificationAudit", "playbook") && typeof openPlaybookClassificationAudit === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Classification Audit",
      subtitle: "Review labels, unanswered constraints and Call Sheet differences",
      keywords: "playbook audit conflicts classifications editor third down links read only",
      priority: 34.85,
      run: () => _runCommandTabAction("playbook", "openPlaybookClassificationAudit", openPlaybookClassificationAudit),
    });
  }

  if (_canShowCommandAction("openPlaybookConstraintMap", "playbook") && typeof openPlaybookConstraintMap === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Complements",
      subtitle: "Review concept constraint and complement coverage",
      keywords: "playbook intelligence constraints complements constraint complement map concept answers base play",
      priority: 34.8,
      run: () => _runCommandTabAction("playbook", "openPlaybookConstraintMap", openPlaybookConstraintMap),
    });
  }

  if (_canShowCommandAction("openPlaybookIdentityAlignment", "playbook") && typeof openPlaybookIdentityAlignment === "function") {
    items.push({
      kind: "Action",
      title: "Playbook Identity Alignment",
      subtitle: "Score the playbook view against the offensive identity",
      keywords: "playbook intelligence identity alignment score vision pictures wide zone pullers downhill anti front staples constraints install",
      priority: 34.9,
      run: () => _runCommandTabAction("playbook", "openPlaybookIdentityAlignment", openPlaybookIdentityAlignment),
    });
  }

  if (_canShowCommandAction("openWbQuickSearch", "wristband") && typeof openWbQuickSearch === "function") {
    items.push({
      kind: "Action",
      title: "Wristband Quick Search",
      subtitle: "Open the wristband play finder",
      keywords: "wristband quick search find play",
      priority: 35,
      run: () => _runCommandTabAction("wristband", "openWbQuickSearch", openWbQuickSearch),
    });
  }

  if (_canShowCommandAction("openWristbandTemplatesMenu", "wristband") && typeof openWristbandTemplatesMenu === "function") {
    items.push({
      kind: "Action",
      title: "Wristband Templates",
      subtitle: "Load or delete reusable position and group card templates",
      keywords: "wristband template templates position group card cards structure plays",
      priority: 36.5,
      run: () => _runCommandTabAction("wristband", "openWristbandTemplatesMenu", openWristbandTemplatesMenu),
    });
  }

  if (_canShowCommandAction("openGamePlanPrintModal", "gameplan") && typeof openGamePlanPrintModal === "function") {
    items.push({
      kind: "Action",
      title: "Print Game Plan Board",
      subtitle: "Open the board-only game plan print controls",
      keywords: "game plan board print export",
      priority: 36,
      run: () => _runCommandTabAction("gameplan", "openGamePlanPrintModal", openGamePlanPrintModal),
    });
  }

  if (_canShowCommandAction("openPrintStudio") && typeof openPrintStudio === "function") {
    items.push({
      kind: "Action",
      title: "Print and Export Studio",
      subtitle: "Preview, check, name, print, and export all game-week materials",
      keywords: "print export studio preview script call sheet wristband game plan scouting report pdf csv filename",
      priority: 37,
      run: (returnFocus) => openPrintStudio(returnFocus),
    });
  }

  if (_canShowCommandAction("openScriptTemplatesMenu", "script") && typeof openScriptTemplatesMenu === "function") {
    items.push({
      kind: "Action",
      title: "Script Day Templates",
      subtitle: "Load reusable full-script period and play templates",
      keywords: "script practice day week template templates period structure plays install",
      priority: 39,
      run: () => _runCommandTabAction("script", "openScriptTemplatesMenu", openScriptTemplatesMenu),
    });
  }

  if (_canShowCommandAction("openTemplatesModal", "callsheet") && typeof openTemplatesModal === "function") {
    items.push({
      kind: "Action",
      title: "Call Sheet Templates",
      subtitle: "Save or load full sheets and reusable call sheet structures",
      keywords: "call sheet callsheet template templates structure layout saved buckets categories",
      priority: 40,
      run: () => _runCommandTabAction("callsheet", "openTemplatesModal", () => openTemplatesModal("manage")),
    });
  }

  if (_canShowCommandAction("openGamePlanTemplatesMenu", "gameplan") && typeof openGamePlanTemplatesMenu === "function") {
    items.push({
      kind: "Action",
      title: "Game Plan Templates",
      subtitle: "Load or delete reusable game plan board templates",
      keywords: "game plan template templates weekly board saved starter",
      priority: 38,
      run: () => _runCommandTabAction("gameplan", "openGamePlanTemplatesMenu", openGamePlanTemplatesMenu),
    });
  }

  if (_canShowCommandAction("resetCurrentGamePlan", "gameplan") && typeof resetCurrentGamePlan === "function") {
    items.push({
      kind: "Action",
      title: "Reset Current Game Plan",
      subtitle: "Clear Playbook selections and start the active opponent board from scratch",
      keywords: "game plan reset clear current opponent playbook selections tags board scratch",
      priority: 38.5,
      run: () => resetCurrentGamePlan(),
    });
  }

  if (_canShowCommandAction("openInstallationTemplatesMenu", "installation") && typeof openInstallationTemplatesMenu === "function") {
    items.push({
      kind: "Action",
      title: "Installation Templates",
      subtitle: "Apply, replace, or delete reusable installation progress templates",
      keywords: "installation install template templates teaching progress week merge replace",
      priority: 41,
      run: () => _runCommandTabAction("installation", "openInstallationTemplatesMenu", openInstallationTemplatesMenu),
    });
  }

  if (_canShowCommandAction("openPageActions") && typeof getPageActionsCommandItems === "function") {
    getPageActionsCommandItems().forEach((item) => items.push(item));
  }

  return items;
}

function _getCommandPlayTitle(play) {
  return play?.play || play?.basePlay || play?.formation || "Unnamed play";
}

function _getCommandPlaySubtitle(play, study) {
  const downs = !study && playPreferenceLabels("preferredDown", play.preferredDown);
  return [
    play.type, play.personnel && play.personnel + " pers", play.formation,
    play.motion, play.basePlay !== play.play && play.basePlay,
    downs?.length && downs.map((d) => (["", "1st", "2nd", "3rd", "4th"][d] || d)).join("/"),
    !study && play.preferredDistance, !study && play.preferredSituation,
    !study && play.preferredFieldPosition,
    !study && play.preShifts?.length && "Pre-Shift " + play.preShifts,
  ].filter(Boolean).join(" · ");
}

function _commandParseQuery(text, study) {
  const fields = [];
  const phrases = [];
  const bands = new Set();
  let rest = text.replace(/(?:^|\s)(?:([a-z-]+):\s*)?(?:"([^"]+)"|(\S+))/g, (chunk, name, quoted, word) => {
    if (name && Object.hasOwn(COMMAND_FIELDS, name)) {
      fields.push([COMMAND_FIELDS[name], quoted || word]);
      return " ";
    }
    if (!name && quoted) {
      phrases.push(quoted);
      return " ";
    }
    return chunk;
  });
  if (!study) {
    // Interpret explicit football phrases after extracting quoted text. A
    // bare number is still free text. Keep both constraints on one package.
    rest = rest.replace(/\b(\d{2})[- ]+(?:personnel|pers)\b/g, (_, personnel) => {
      fields.push(["personnel", personnel]);
      return " ";
    }).replace(/\bpre[- ]?shift\s+([^\s]+)/g, (_, shift) => {
      fields.push(["preShifts", shift]);
      return " ";
    }).replace(/\b(shot plays?|[24][- ]minute|(?:hi|high|lo|low) (?:rz|red zone)|pa|p\.a\.)(?=\s|$)/g, (phrase) => {
      const key = phrase.includes("red zone") || phrase.endsWith("rz") ? "preferredFieldPosition" :
        phrase.startsWith("p") ? "type" : "preferredSituation";
      fields.push([key, phrase]);
      return " ";
    }).replace(/\b(1st|2nd|3rd|4th|first|second|third|fourth|[1-4])(?:\s+down)?\s*(?:&|and\b)\s*(1-3|4-6|7\+|[1-9]\d?|short|medium|long)(?:\s+(?:yds?|yards?))?(?=\s|$)/g,
      (_, down, distance) => {
        const category = playDistanceBand(distance);
        if (/^\d/.test(distance)) bands.add(category);
        const ordinal = ["", "1st", "2nd", "3rd", "4th"][playPreferenceLabel("preferredDown", down)];
        return ordinal + " & " + category.toLowerCase();
      });
  }
  const parsed = study ? { terms: rest.split(/\s+/).filter(Boolean), downs: [], distances: [] } : parsePlaySearch(rest);
  return { ...parsed, terms: parsed.terms.concat(phrases), fields, bands };
}

// Read actual placements once per search session. A preference or a same-name
// play is never sufficient evidence of membership.
function _commandLocations(name, fresh = false) {
  const locations = new Map();
  const add = (row, label) => {
    const source = resolveWorkflowPlay(row);
    if (!source) return;
    const key = _gpAssignmentVariantId(row);
    if (!locations.has(source)) locations.set(source, new Map());
    const versions = locations.get(source);
    if (!versions.has(key)) versions.set(key, new Set());
    versions.get(key).add((name === "plan" ? "Plan · " : "Sheet · ") + label);
  };
  _visitCommandPlacements(name, fresh, add);
  return locations;
}

function _visitCommandPlacements(name, fresh, add) {
  if (name === "plan" && _canShowCommandTab("gameplan")) {
    const board = fresh ? _gpLoadBoards()?.[_gpActiveOpponentKey()] : _commandBoard();
    if (board?.assignments) {
      for (const box of _gpGetBoardBoxes(board, { includeHidden: true })) {
        const rows = board.assignments[box.id];
        if (Array.isArray(rows)) rows.forEach((row, i) => add(row, box.label, i, { box: box.id, index: i }));
      }
    }
  }
  if (name === "sheet" && _canShowCommandTab("callsheet")) {
    const context = getWorkingSheetLocationsContext();
    if (!context) return false;
    for (const cat of context.categories || []) {
      const name = context.settings?.customNames?.[cat.id] || cat.name;
      for (const side of ["left", "right"]) {
        const rows = context.sheet?.[cat.id]?.[side];
        if (Array.isArray(rows)) rows.forEach((row, i) => add(row, name + " · " + side, i, { category: cat.id, side, index: i }));
      }
    }
  }
}

function _commandVariantMatches(entry, query, study) {
  const { call, text } = entry;
  if (!query.terms.every((term) => text.includes(term))) return false;
  if (!study && !matchesPlaySearchPreferences(call, query)) return false;
  return query.fields.every(([key, value]) => {
    if (key === "location") return !study && ["plan", "sheet"].includes(value) &&
      _commandIndex[value]?.get(entry.source)?.has(call.personnelVariantId || "base");
    if (Object.hasOwn(PLAY_PREFERENCES, key)) return !study && playPreferenceMatches(call, key, [value]);
    if (key === "preShifts") return !study && playGroupNames(call.preShifts, key).some((s) => _normalizeCommandText(s) === value);
    if (key === "type") return matchesPlayType(call.type, [value]);
    if (key === "tags") return [call.formTag1, call.formTag2, call.playTag1, call.playTag2].some((tag) => _normalizeCommandText(tag).includes(value));
    if (study && (key === "playFamily" || key === "series")) return false;
    const field = _normalizeCommandText(call[key]);
    return key === "personnel" ? field === value : field.includes(value);
  });
}

// A query may match one approved package, never fields from two different calls.
function _commandPlayEntries(play, study) {
  const snapshot = JSON.stringify(play);
  const cached = _commandReuse.plays.get(play);
  if (cached?.snapshot === snapshot) return cached.entries;
  const hasVariants = play.personnelVariants?.length || play.approvedPersonnel?.length || play.approvedFilterVariants?.length;
  const variants = !study && hasVariants ? getPlayFilterVariants(play) : [play];
  const entries = variants.map((call) => {
    const fields = study
      ? ["type", "personnel", "formation", "formTag1", "formTag2", "back", "shift", "motion",
        "protection", "lineCall", "play", "playTag1", "playTag2", "basePlay", "oneWord"]
      : PLAYBOOK_RUNTIME_SEARCH_FIELDS;
    const values = fields.map((key) => call[key]);
    if (!study) {
      values.push(canonicalPlayType(call.type), call.preShifts);
      for (const { key } of PLAY_GROUP_FIELDS) {
        if (call[key]) values.push(...playClassificationValues(call, key));
      }
    }
    const subtitle = _getCommandPlaySubtitle(call, study);
    return { source: play, snapshot, call, subtitle, text: _normalizeCommandText([subtitle, ...values].filter(Boolean).join(" ")) };
  });
  _commandReuse.plays.set(play, { snapshot, entries });
  return entries;
}

function _scoreCommandItem(item, tokens) {
  const title = _normalizeCommandText(item.title);
  const haystack = _normalizeCommandText(`${item.title} ${item.subtitle || ""} ${item.keywords || ""}`);
  if (!tokens.every((token) => haystack.includes(token))) return null;

  let score = item.priority || 100;
  tokens.forEach((token) => {
    if (title === token) score -= 40;
    else if (title.startsWith(token)) score -= 24;
    else if (title.includes(token)) score -= 12;
  });
  return score;
}

function _getCommandGamePlanBoxId(play) {
  if (typeof GP_DEFAULT_BOXES === "undefined") return "";
  const mappedType = canonicalPlayType(play?.type);
  const defaultIds = new Set(GP_DEFAULT_BOXES.map((box) => box.id));
  if (mappedType && defaultIds.has(mappedType)) return mappedType;
  return typeof GP_HOLDING_ID !== "undefined" ? GP_HOLDING_ID : "";
}

async function _commandAddPlayToScript(play, variantId) {
  if (!_canUseMutatingCommand()) return;
  if (typeof ensureScriptWorkspaceReady === "function") {
    ensureScriptWorkspaceReady();
  } else if (typeof initScriptWorkspace === "function") {
    initScriptWorkspace();
  }
  if (typeof ensureFirstPeriod === "function") ensureFirstPeriod();

  const playIndex = plays.indexOf(play);
  if (playIndex < 0 || typeof addToScript !== "function") {
    showToast("Could not add that play to the script.", { type: "error" });
    return;
  }

  const targetIndex =
    typeof getPreferredTargetPeriodIndex === "function"
      ? getPreferredTargetPeriodIndex()
      : null;
  if (!await addToScript(playIndex, targetIndex, variantId)) return;
  if (typeof showTab === "function") showTab("script");
}

function _commandAddPlayToGamePlan(play) {
  if (!_canUseMutatingCommand()) return;
  if (typeof _gpPlaySignature !== "function" || typeof _gpAddSigsToBox !== "function") {
    showToast("Game plan tools are not ready yet.", { type: "error" });
    return;
  }

  const boxId = _getCommandGamePlanBoxId(play);
  if (!boxId) {
    showToast("Could not find a game plan box for that play.", { type: "error" });
    return;
  }
  if (_gpFindPlayBySig(_gpLibraryKey(play)) !== play) {
    showToast("Check this play’s source in the Playbook before adding it.", { type: "warning" });
    return;
  }
  _gpAddSigsToBox([_gpLibraryKey(play)], boxId, { method: "Manual · Command" });
  if (typeof showTab === "function") showTab("gameplan");
}

async function _commandAddPlayToCallSheet(play) {
  if (!_canUseMutatingCommand()) return;
  if (typeof _addPlaysToCallSheet !== "function") {
    showToast("Call sheet tools are not ready yet.", { type: "error" });
    return;
  }

  const snapshot = _csPrepareTransfer();
  if (!snapshot) return;
  const plan = planCallSheetPlayTransfer([{ play }], { method: "Command palette" });
  const confirmed = await showConfirm(renderCallSheetPlayTransferPreview(plan), {
    title: "Send to Call Sheet", confirmText: plan.addedEntries ? "Place Plays" : "Close",
  });
  if (!confirmed || !plan.addedEntries || !_canUseMutatingCommand()) return;
  if (!_csTransferIsCurrent(snapshot)) {
    _csTransferChanged();
    return;
  }
  const placed = _addPlaysToCallSheet(plan);
  if (placed === null) return;
  if (placed > 0) {
    showToast(`Placed ${placed} call sheet entr${placed === 1 ? "y" : "ies"}`, {
      type: "success",
    });
    if (typeof showTab === "function") showTab("callsheet");
  } else {
    showToast("No matching call sheet category found for that play.", {
      type: "warning",
    });
  }
}

function _commandCopyPlayName(play) {
  const title = _getCommandPlayTitle(play);
  if (typeof copyPlayName === "function") copyPlayName(title);
  else navigator.clipboard?.writeText(title);
}

function _commandBoard() {
  if (!Object.hasOwn(_commandIndex, "board")) {
    _commandIndex.opponent = _gpActiveOpponentKey();
    _commandIndex.board = _gpLoadBoards()?.[_commandIndex.opponent] || null;
  }
  return _commandIndex.board;
}

function _buildCommandPlayActionItems(match) {
  const { play, title, subtitle, variant } = match;
  const items = [{ kind: "Play", title: "Open " + title, subtitle, run: () => _openCommandPlay(play) }];
  if (_canUseMutatingCommand() && _canShowCommandTab("script")) {
    items.push({ kind: "Script", title: "Add " + title + " to Script",
      subtitle: [match.personnel, "Preferred or selected practice period"].filter(Boolean).join(" · "),
      run: () => _commandAddPlayToScript(play, variant) });
  }
  // These placements currently use the primary call. Never downgrade a
  // personnel-specific hit to the base package to make a shortcut available.
  if (_canUseMutatingCommand() && variant === "base") {
    if (_canShowCommandTab("gameplan")) items.push({
      kind: "Plan", title: "Add " + title + " to Game Plan",
      subtitle: "Routes to " + _gpBoxLabel(_getCommandGamePlanBoxId(play), _commandBoard()) + " box",
      run: () => _commandAddPlayToGamePlan(play),
    });
    if (_canShowCommandTab("callsheet")) items.push({
      kind: "Sheet", title: "Place " + title + " on Call Sheet",
      subtitle: "Preview matching categories", run: () => _commandAddPlayToCallSheet(play),
    });
  }
  items.push({ kind: "Copy", title: "Copy " + title, subtitle: "Copy the play name", run: () => _commandCopyPlayName(play) });
  return items.map((item) => ({ ...item, source: match }));
}

function _getCommandSearchablePlays() {
  if (!_canShowCommandTab("playbook") || !Array.isArray(plays)) return [];
  return _isPlayerPlaybookViewer() ? plays.filter((play) => !isPlayHiddenFromPlayers(play)) : plays;
}

function _commandScopes() {
  const scopes = ["All"];
  if (_canShowCommandTab("playbook")) scopes.push("Plays");
  if (!_isPlayerPlaybookViewer() && _canShowCommandAction("openPlaybookDataHealth")) {
    if (_canShowCommandAction("loadScript", "script")) scopes.push("Practices");
    if (_canShowCommandAction("loadWristband", "wristband")) scopes.push("Wristbands");
  }
  return [...scopes, "Commands"];
}

function _commandDocumentRows(scope) {
  const practice = scope === "Practices";
  const records = practice ? getActiveSavedScripts({ repair: false }) : getSavedWristbandRecords();
  const documents = [];
  const previous = _commandReuse.documents.get(scope);
  const current = new Map();
  for (const record of records) {
    if (record?.id == null || (!practice && !Array.isArray(record.cards))) continue;
    const snapshot = _commandDocumentSnapshot(record, practice);
    const cached = previous?.get(record.id);
    if (cached?.snapshot === snapshot) {
      documents.push(cached);
      current.set(record.id, cached);
      continue;
    }
    const title = (practice ? record.name : record.title) || (practice ? "Untitled practice" : "Untitled wristband");
    const rows = [];
    const add = (row, location, selected, variant) => {
      if (!row || row.isSeparator || row.isBlank || row._blank || row._divider) return;
      const call = practice ? getScriptDisplayPlay(row) :
        variant && variant !== "base" && getPlayPersonnelVariant(row, variant) ? getEffectivePlayVariant(row, variant) : row;
      const label = [location, preShiftPrefix(selected), call.formation, call.motion, call.play, call.oneWord,
        row.scriptCallOverride].filter(Boolean).join(" ");
      const text = _normalizeCommandText([label, ...WORKFLOW_CALL_FIELDS.map((key) => call[key]),
        row.scriptCallPrefix, row.scriptCallSuffix].filter(Boolean).join(" "));
      rows.push({ location, text, label });
    };
    if (practice && Array.isArray(record.plays)) {
      record.plays.forEach((row, i) => add(row, "Row " + (i + 1), row?.scriptPreShift, getRequestedPersonnelVariantId(row)));
    } else if (!practice && Array.isArray(record.cards)) {
      record.cards.forEach((card, i) => {
        for (const { play, cellIdx, custom } of getWristbandRecordCells(record, i)) {
          add(play, "#" + getWristbandRecordCellNumber(record, i, cellIdx), custom?.playPreShift, getWristbandVariantId(play, custom));
        }
      });
    }
    const doc = { snapshot, id: record.id, title, date: record.date, rows, text: _normalizeCommandText([title, record.date].join(" ")) };
    documents.push(doc);
    current.set(record.id, doc);
  }
  _commandReuse.documents.set(scope, current);
  return documents;
}

// Practice history and publishing timestamps are not loaded into the editor.
// Read-only duplicate reconciliation can also generate fresh timestamps.
function _commandDocumentSnapshot(record, practice) {
  if (!practice) return JSON.stringify(record);
  const { id, name, date, period, tempo, plays, workspace } = record;
  return JSON.stringify({ id, name, date, period, tempo, plays, workspace });
}

// A saved document may change without changing its ID. Compare again after
// navigation and any draft confirmation, before the loader replaces the editor.
function _commandDocumentGuard(scope, doc) {
  const owner = _commandPaletteOwner;
  return (records) => {
    const matches = records.filter((record) => record?.id != null && String(record.id) === String(doc.id));
    if (owner && owner === getCurrentAuthUser() && _commandScopes().includes(scope) &&
        matches.length === 1 && _commandDocumentSnapshot(matches[0], scope === "Practices") === doc.snapshot) return true;
    showToast("The saved document changed or is unavailable. Review the latest search results.", { type: "warning" });
    return false;
  };
}

function _commandDocumentItems(scope, query, terms) {
  const practice = scope === "Practices";
  const documents = _commandIndex[scope] ||= _commandDocumentRows(scope);
  const items = [];
  for (const doc of documents) {
    const remaining = terms.filter((term) => term.startsWith("#") || !doc.text.includes(term));
    const hits = remaining.length ? doc.rows.filter((row) => remaining.every((term) =>
      term.startsWith("#") ? _normalizeCommandText(row.location) === term : row.text.includes(term))) : [];
    if (remaining.length && !hits.length) continue;
    const count = doc.rows.length;
    const reviewed = _commandDocumentGuard(scope, doc);
    items.push({
      current: () => reviewed(practice ? getActiveSavedScripts({ repair: false }) : getSavedWristbandRecords()),
      kind: practice ? "Practice" : "Wristband", title: doc.title,
      subtitle: [doc.date, hits.length ? hits[0].label : count + (count === 1 ? " call" : " calls"),
        hits.length > 1 && "+" + (hits.length - 1) + " more"].filter(Boolean).join(" · "),
      priority: _normalizeCommandText(doc.title) === query ? -40 : hits.length ? 40 : 10,
      run: () => _runCommandTabAction(practice ? "script" : "wristband", practice ? "loadScript" : "loadWristband", () => {
        if (practice) loadScript(doc.id, { reviewed });
        else loadWristband(doc.id, null, { reviewed });
      }),
    });
  }
  return items;
}

// Lower scores rank first. A direct call or package match outranks a
// substring from notes. Stable ties retain Playbook order and primary personnel.
function _commandPlayScore(entry, phrase, terms) {
  if (!phrase) return 25;
  const { call, source } = entry;
  const title = _normalizeCommandText(_getCommandPlayTitle(source));
  if (title === phrase) return -50;
  if (_normalizeCommandText(call.oneWord) === phrase) return -35;
  if (title.startsWith(phrase + " ")) return -15;
  if (title.startsWith(phrase)) return -10;
  if ((" " + title + " ").includes(" " + phrase + " ")) return -5;
  if (title.includes(phrase)) return 5;
  if (terms.every((term) => title.includes(term))) return 10;
  const detail = entry.detail ??= _normalizeCommandText([call.formation, call.motion, call.play, call.basePlay,
    call.oneWord, call.personnel, call.shift, call.protection, call.playTag1, call.playTag2].filter(Boolean).join(" "));
  if ((" " + detail + " ").includes(" " + phrase + " ")) return 0;
  if (terms.every((term) => detail.includes(term))) return 15;
  return 35;
}

function _buildCommandPlayItems(parsed, searchablePlays, study) {
  const locations = parsed.fields.filter(([key]) => key === "location").map(([, name]) => name);
  if (locations.length && (study || locations.some((name) => !["plan", "sheet"].includes(name)))) return [];
  for (const name of locations) _commandIndex[name] ||= _commandLocations(name);
  const matches = [];
  const phrase = parsed.terms.join(" ");
  for (const play of searchablePlays) {
    let entries = _commandIndex.variants.get(play);
    if (!entries) {
      entries = _commandPlayEntries(play, study);
      _commandIndex.variants.set(play, entries);
    }
    let entry;
    let priority = Infinity;
    for (const candidate of entries) {
      if (!_commandVariantMatches(candidate, parsed, study)) continue;
      const score = _commandPlayScore(candidate, phrase, parsed.terms);
      if (score < priority) {
        entry = candidate;
        priority = score;
      }
      if (!phrase || score === -50) break;
    }
    if (!entry) continue;
    const title = _getCommandPlayTitle(play);
    const where = locations.flatMap((name) => [..._commandIndex[name].get(play).get(entry.call.personnelVariantId || "base")]);
    const subtitle = [...where, entry.subtitle].filter(Boolean).join(" · ");
    const match = { play, title, subtitle, call: entry.call, snapshot: entry.snapshot, locations, where,
      opponent: locations.includes("plan") ? _commandIndex.opponent : null, personnel: entry.call.personnel,
      variant: entry.call.personnelVariantId || "base" };
    matches.push({ kind: "Play", title: "Open " + title, subtitle, priority,
      match, source: match, run: () => _openCommandPlay(play) });
  }
  return matches;
}

function _buildCommandPaletteItems(rawQuery, searchablePlays, scopes) {
  _commandIndex.distanceHint = "";
  if (_commandActionMatch) return _buildCommandPlayActionItems(_commandActionMatch);
  const query = _normalizeCommandText(rawQuery);
  const tokens = query.split(/\s+/).filter(Boolean);
  const study = _isPlayerPlaybookViewer();
  const intent = query.match(/^(?:add|place) (.+?) (?:to|on) (?:the )?(script|practice|game plan|call sheet)$/);
  const lookup = intent?.[1] || query.replace(/^(?:open|copy)\s+/, "");
  const parsed = _commandParseQuery(lookup, study);
  _commandIndex.highlights = [...parsed.terms, ...parsed.downs, ...parsed.distances,
    ...parsed.fields.filter(([key]) => key !== "location").map(([key, value]) =>
      key === "type" ? canonicalPlayType(value) : Object.hasOwn(PLAY_PREFERENCES, key) ? playPreferenceLabel(key, value) : value)];
  // A numbered lookup in All refers to a visible wristband cell. Notes and
  // names containing the same number are searchable in their own scopes.
  const numbered = _commandScope === "All" && tokens.some((token) => /^#[a-z]?\d+$/.test(token));
  const items = [];
  const include = (name) => scopes.includes(name) &&
    (numbered ? name === "Wristbands" : _commandScope === name || _commandScope === "All");
  const playFilter = include("Plays") && (parsed.fields.length || parsed.downs.length);
  if (playFilter && parsed.bands.size) {
    const labels = { Short: "Short (1–3 yards)", Medium: "Medium (4–6 yards)", Long: "Long (7+ yards)" };
    _commandIndex.distanceHint = " · " + [...parsed.bands].map((key) => labels[key]).join(" / ");
  }
  if (include("Commands") && !playFilter) {
    for (const item of _buildCommandBaseItems()) {
      if (item.title === "Toggle Dark Mode" && !isDarkModeTestEnabled()) continue;
      if (!query && _commandScope === "All" && item.kind !== "Tab" &&
          !["Focus Playbook Search", "Print and Export Studio", "Playbook Data Health"].includes(item.title)) continue;
      const score = _scoreCommandItem(item, tokens);
      if (score !== null) items.push({ ...item, priority: query && _normalizeCommandText(item.title) === query ? -100 : score });
    }
  }
  if (query || _commandScope !== "All") {
    if (include("Plays")) {
      const hits = _buildCommandPlayItems(parsed, searchablePlays, study);
      const action = intent ? ({ script: "Script", practice: "Script", "game plan": "Plan", "call sheet": "Sheet" })[intent[2]]
        : query.startsWith("copy ") ? "Copy" : "";
      for (const hit of hits) {
        const requested = action && _buildCommandPlayActionItems(hit.match).find((item) => item.kind === action);
        items.push(requested ? { ...requested, priority: hit.priority, match: hit.match } : hit);
      }
    }
    for (const scope of ["Practices", "Wristbands"]) {
      if (!include(scope)) continue;
      // In a document-only view even “3rd down” can be a saved title.
      if (_commandScope === scope || numbered) {
        const terms = parsed.fields.length ? tokens : _commandParseQuery(query, true).terms;
        items.push(..._commandDocumentItems(scope, query, terms));
      } else if (!parsed.fields.length && !parsed.downs.length) {
        items.push(..._commandDocumentItems(scope, query, parsed.terms));
      }
    }
  }
  items.sort((a, b) => a.priority - b.priority);
  // Keep a large playbook from burying every other kind of match.
  if (query && _commandScope === "All" && items.length > 5) {
    const first = items.slice(0, 5);
    for (const kind of ["Play", "Practice", "Wristband", "Tab", "Action"]) {
      const hit = items.find((item) => item.kind === kind);
      if (hit && !first.includes(hit)) first.push(hit);
    }
    return first.concat(items.filter((item) => !first.includes(item)));
  }
  return items;
}

function _renderCommandExamples(input, count, scopes) {
  const examples = document.getElementById("commandExamples");
  const suggestions = _commandScope === "Wristbands" ? ["#12"] :
    _commandScope === "Commands" || _commandScope === "Practices" || !scopes.includes("Plays") ? [] :
    _isPlayerPlaybookViewer() ? ["formation:", "motion:"] :
      ["3rd & 2", "formation:", "pers:11", "pre:", 'situation:"shot play"', "in:plan", "in:sheet"];
  if (!count && scopes.includes("Plays") && ["All", "Plays"].includes(_commandScope)) {
    const word = _normalizeCommandText(input.value);
    const field = word.endsWith(":") && COMMAND_FIELDS[word.slice(0, -1)];
    if (["formation", "motion", "personnel", "preShifts"].includes(field) &&
        (!_isPlayerPlaybookViewer() || field !== "preShifts")) {
      const choices = new Set();
      for (const play of _getCommandSearchablePlays()) {
        for (const { call } of _commandIndex.variants.get(play) || []) {
          const values = field === "preShifts" ? playGroupNames(call[field], field) : [call[field]];
          for (const value of values) {
            const text = String(value || "").trim();
            if (text && !text.includes('"')) choices.add(word + (/\s/.test(text) ? '"' + text + '"' : text));
          }
        }
        if (choices.size >= 5) break;
      }
      suggestions.splice(0, suggestions.length, ...[...choices].slice(0, 5));
    } else if (/^[a-z]{4,24}$/.test(word)) {
      const names = new Set();
      for (const play of _getCommandSearchablePlays()) {
        for (const value of [play.play, play.formation, play.oneWord]) {
          for (const token of String(value || "").split(/\s+/)) {
            if (scriptSearchEditDistance(word, _normalizeCommandText(token), 1) === 1) names.add(token);
          }
        }
        if (names.size >= 3) break;
      }
      suggestions.splice(0, suggestions.length, ...names);
    }
  }
  examples.hidden = (!!input.value && count > 0) || !suggestions.length || !!_commandActionMatch;
  examples.innerHTML = examples.hidden ? "" : '<span>Try</span>' + suggestions.map((text) =>
    `<button type="button" data-command-example="${_commandEscape(text)}">${_commandEscape(text)}</button>`).join("");
}

// Match plain text before escaping it, so a term can never split an HTML entity.
// Map folded letters back to the original call for accent-insensitive matches.
function _commandHighlighter(terms) {
  const needles = [...new Set(terms.map(_normalizeCommandText).filter(Boolean))]
    .sort((a, b) => b.length - a.length).slice(0, 24);
  if (!needles.length) return _commandEscape;
  const pattern = new RegExp(needles.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gu");
  return (value) => {
    const text = String(value ?? "");
    const folded = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let offset = 0;
    let out = "";
    let positions;
    for (const hit of folded.matchAll(pattern)) {
      if (!positions && folded.length !== text.length) {
        positions = [];
        let index = 0;
        for (const char of text) {
          const size = char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().length;
          for (let i = 0; i < size; i++) positions.push(index);
          index += char.length;
        }
        positions.push(text.length);
      }
      const start = positions?.[hit.index] ?? hit.index;
      const end = positions?.[hit.index + hit[0].length] ?? hit.index + hit[0].length;
      if (start < offset || end <= start) continue;
      out += _commandEscape(text.slice(offset, start)) + "<mark>" + _commandEscape(text.slice(start, end)) + "</mark>";
      offset = end;
    }
    return out + _commandEscape(text.slice(offset));
  };
}

// Explain an otherwise invisible match on the displayed page only. Never
// project coach notes into the study search surface.
function _commandMatchContext(match, terms) {
  if (!match || !terms.length || _isPlayerPlaybookViewer() ||
      !_canShowCommandAction("openPlaybookDataHealth", "playbook")) return "";
  const visible = _normalizeCommandText(match.title + " " + match.subtitle);
  const hidden = terms.map(_normalizeCommandText).filter((term) => term && !visible.includes(term));
  if (!hidden.length) return "";
  const fields = {
    protection: "Protection", lineCall: "Line call", shift: "Shift", oneWord: "One word",
    formTag1: "Formation tag", formTag2: "Formation tag", playTag1: "Play tag", playTag2: "Play tag",
    playFamily: "Family", series: "Series", practiceCoverage: "Coverage", notes: "Notes",
  };
  for (const [key, label] of Object.entries(fields)) {
    const value = String(match.call[key] || "").trim();
    if (!value) continue;
    const text = _normalizeCommandText(value);
    const term = hidden.find((word) => text.includes(word));
    if (!term) continue;
    const start = Math.max(0, text.indexOf(term) - 24);
    const end = start + Math.max(82, term.length + 24);
    return label + " · " + (start ? "…" : "") + value.slice(start, end) + (end < value.length ? "…" : "");
  }
  return "";
}

// Read live editors separately from saved copies. An open editor takes
// precedence over its library record, including unsaved removals.
function _commandUsage(match, target = null) {
  const liveTab = target?.tab;
  const groups = [];
  const scopes = _commandScopes();
  const source = match.play;
  const scan = (name, tab, visit, doc = null) => {
    if (liveTab && liveTab !== tab) return;
    const rows = [];
    try {
      const available = visit((row, label, shift, variant = getRequestedPersonnelVariantId(row), position) => {
        if (target && Object.keys(position).some((key) => position[key] !== target.position[key])) return;
        if (!row || row.isBlank || resolveWorkflowPlay(row) !== source) return;
        const option = getPlayPersonnelVariant(source, variant);
        const savedPackage = getPlayPersonnelVariant(row, variant);
        const personnel = (variant === "base" && (row.scriptPersonnelOverride || row.gamePlanPersonnelOverride)) ||
          savedPackage?.personnel || option?.personnel || row.personnel;
        if (row.play && row.play !== source.play) label += " · Saved as " + row.play;
        const detail = [personnel && personnel + " pers", variant !== "base" && !option && "Saved package",
          shift && preShiftPrefix(shift)].filter(Boolean).join(" · ");
        rows.push({ label, detail, selected: variant === match.variant, tab, position,
          variant, shift: shift || "", saveId: doc ? doc.id : tab === "script" ? activeScriptSaveId :
            tab === "wristband" ? activeWristbandSaveId : null });
      });
      if (available === false) return groups.push({ name, unavailable: true, rows: [] });
    } catch {
      groups.push({ name, unavailable: true, rows: [] });
      return;
    }
    if (!rows.length) return;
    if (doc) {
      const saved = { id: doc.id, snapshot: _commandDocumentSnapshot(doc, tab === "script") };
      // loadSavedScriptRecord inserts a period header for older flat practices.
      const addHeader = tab === "script" && !doc.plays.some((row) => row?.isSeparator);
      for (const row of rows) {
        row.saved = saved;
        if (addHeader) row.position.index++;
      }
    }
    groups.push({ name, rows: rows.sort((a, b) => Number(b.selected) - Number(a.selected)) });
  };
  for (const [key, title] of [["plan", "Game Plan"], ["sheet", "Call Sheet"]]) {
    if (!_canShowCommandTab(key === "plan" ? "gameplan" : "callsheet")) continue;
    const opponent = key === "plan" && _gpActiveOpponentKey();
    const heading = opponent && opponent !== "__unassigned__" ? title + " · " + opponent : title;
    scan(heading, key === "plan" ? "gameplan" : "callsheet", (add) => _visitCommandPlacements(key, true, (row, label, i, position) =>
      add(row, label + " · " + (i + 1), row?.cellPreShift, _gpAssignmentVariantId(row), { ...position, opponent })));
  }
  function practice(rows, add) {
    let period = "";
    rows.forEach((row, i) => {
      if (row?.isSeparator) { period = row.label || ""; return; }
      if (!row) return;
      const reps = getScriptRepCount(row);
      add(row, [period, "Row " + (i + 1), reps + (reps === 1 ? " rep" : " reps")].filter(Boolean).join(" · "), row.scriptPreShift, undefined, { index: i });
    });
  }
  function wristband(record, add) {
    record.cards.forEach((card, index) => {
      for (const { play, custom, cellIdx } of getWristbandRecordCells(record, index)) {
        const number = getWristbandRecordCellNumber(record, index, cellIdx);
        add(play, (card?.name || "Card " + (index + 1)) + " · #" + number,
          custom?.playPreShift, getWristbandVariantId(play, custom), { card: index, index: cellIdx });
      }
    });
  }
  if (scopes.includes("Practices")) {
    scan("Current practice", "script", (add) => practice(script, add));
    if (!liveTab) try {
      for (const doc of getActiveSavedScripts({ repair: false, throwOnError: true })) {
        if (activeScriptSaveId != null && String(activeScriptSaveId) === String(doc.id)) continue;
        scan(["Practice", doc.name, doc.date].filter(Boolean).join(" · "), "script", (add) => practice(doc.plays, add), doc);
      }
    } catch { groups.push({ name: "Saved practices", unavailable: true, rows: [] }); }
  }
  if (scopes.includes("Wristbands")) {
    scan("Current wristband", "wristband", (add) => wristband(getOpenWristbandRecord(), add));
    if (!liveTab) try {
      for (const doc of storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [], { throwOnError: true })) {
        if (activeWristbandSaveId != null && String(activeWristbandSaveId) === String(doc?.id)) continue;
        scan("Wristband · " + (doc?.title || "Untitled"), "wristband", (add) => wristband(doc, add), doc);
      }
    } catch { groups.push({ name: "Saved wristbands", unavailable: true, rows: [] }); }
  }
  return groups;
}

// Resolve the same source, personnel and starting shift at the original address.
// Only inspect the live editor here, never fall back to another saved copy.
function _commandUsageCurrent(match, target) {
  return _commandUsage(match, target).some(({ rows }) => rows.some((row) =>
    (target.saved || (row.label === target.label && row.detail === target.detail)) &&
    row.saveId === target.saveId && row.variant === target.variant && row.shift === target.shift));
}

function _revealCommandPlacement({ tab, position }) {
  const { index, card, box, category, side } = position;
  if (tab === "script") {
    const period = script.slice(0, index).findLast((row) => row?.isSeparator);
    if (period) collapsedPeriods.delete(period.id);
    renderScript();
    const search = document.getElementById("scriptSearchBox");
    const selector = `#scriptPlays .script-item[data-idx="${index}"]`;
    if (search?.value) {
      filterScriptItems();
      if (document.querySelector(selector)?.classList.contains("hidden")) {
        search.value = "";
        filterScriptItems();
      }
    }
    return selector;
  }
  if (tab === "wristband") {
    if (!wristbandType) {
      if (wbPlayerCardMode) startPlayerWristband();
      else startClassicWristband();
    }
    switchCard(card);
    return `#wristbandGrid .wristband-cell[data-card="${card}"][data-cell-idx="${index}"]`;
  }
  if (tab === "callsheet") {
    const page = ["front", "back"].find((key) =>
      getCallSheetCategoriesForPage(key).some((cat) => cat.id === category));
    if (!page) return;
    csCollapsed.delete(category);
    switchCallSheetPage(page);
    return `#callSheetGrid .callsheet-play[data-category="${CSS.escape(category)}"][data-hash="${side}"][data-index="${index}"]`;
  }
  const selector = `#gpBoxes .gp-box[data-box-id="${CSS.escape(box)}"]`;
  if (document.querySelector(selector)?.classList.contains("is-collapsed")) toggleGamePlanBoxCollapse(box);
  return selector + ` .gp-box-play[data-raw-idx="${index}"]`;
}

function _jumpToCommandUsage(target) {
  const match = _commandActionMatch;
  const owner = _commandPaletteOwner;
  if (!target || !match || !owner || owner !== getCurrentAuthUser() ||
      _isPlayerPlaybookViewer() || !_canShowCommandAction("openPlaybookDataHealth", "playbook")) return;
  const { tab, saved } = target;
  const practice = tab === "script";
  const action = practice ? "loadScript" : tab === "wristband" ? "loadWristband" : "showTab";
  const reviewed = saved && _commandDocumentGuard(practice ? "Practices" : "Wristbands", saved);
  const changed = () => showToast("This placement changed. Search again to see the latest locations.", { type: "warning" });
  if (!_commandMatchCurrent(match) || (!saved && !_commandUsageCurrent(match, target))) {
    changed();
    _commandIndex = _commandSearchIndex();
    _commandRefresh();
    return;
  }
  if (saved) {
    if (isMobileCoachLockActive()) return _showMobileCoachLockToast();
    const openId = practice ? activeScriptSaveId : activeWristbandSaveId;
    if (openId != null && String(openId) === String(saved.id)) return changed();
    if (!reviewed(practice ? getActiveSavedScripts({ repair: false }) : getSavedWristbandRecords())) {
      _commandRefresh(match);
      return;
    }
  }
  const active = () => owner === getCurrentAuthUser() && currentActiveTab === tab && !_commandPaletteOwner &&
    !_isPlayerPlaybookViewer() && _canShowCommandAction("openPlaybookDataHealth", "playbook") &&
    _canShowCommandAction(action, tab) && (!saved || !isMobileCoachLockActive());
  closeCommandPalette({ restoreFocus: false });
  _runCommandTabAction(tab, action, async () => {
    if (!active()) return;
    if (saved) {
      const options = { reviewed: (records) => active() && reviewed(records) };
      const loaded = practice ? await loadScript(saved.id, options) : await loadWristband(saved.id, null, options);
      if (!loaded || !active()) return;
    }
    if (!_commandUsageCurrent(match, target)) return changed();
    const selector = _revealCommandPlacement(target);
    requestAnimationFrame(() => {
      if (!active()) return;
      if (!_commandUsageCurrent(match, target)) return changed();
      const node = selector && document.querySelector(selector);
      if (!node?.getClientRects().length) {
        showToast("This placement is hidden in the current view.", { type: "warning" });
        return;
      }
      if (!node.hasAttribute("tabindex")) node.tabIndex = -1;
      node.focus({ preventScroll: true });
      scrollElementWithinPanel(node, { block: "center", behavior: "auto" });
      node.classList.add("command-placement-target");
      setTimeout(() => node.classList.remove("command-placement-target"), 4000);
    });
  });
}

function _commandWhereUsed(match) {
  const groups = _commandUsage(match);
  const jumps = _commandIndex.jumps = [];
  const count = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const rows = groups.map(({ name, rows, unavailable }) => {
    if (unavailable) return `<p>${_commandEscape(name)} unavailable</p>`;
    return `<details ${rows.length <= 4 ? "open" : ""}>
      <summary>${_commandEscape(name)} <span>${rows.length}</span></summary>
      <ul>${rows.map((row) =>
        `<li><button type="button" data-command-jump="${jumps.push(row) - 1}"
          aria-label="${_commandEscape(["Go to " + name, row.label, row.detail].filter(Boolean).join(" · "))}">
          <span>${_commandEscape(row.label)}</span><small class="${row.selected ? "is-match" : ""}">${_commandEscape(row.detail)}</small>
          <span aria-hidden="true">↗</span></button></li>`).join("")}</ul>
      </details>`;
  }).join("");
  return `<section class="command-usage" aria-label="Where used">
    <details class="command-usage-list" ${matchMedia("(max-width: 740px)").matches ? "" : "open"}>
    <summary>Where used <span>${count}</span></summary>
    <p>All personnel · Current opponent, Call Sheet, practices and wristbands</p>
    ${rows || "<p>No linked placements found.</p>"}</details></section>`;
}

function _renderCommandPreview(match, highlight) {
  const panel = document.getElementById("commandPreview");
  panel.hidden = !match;
  panel.replaceChildren();
  if (!match) return;
  const { call, play } = match;
  const staff = !_isPlayerPlaybookViewer() && _canShowCommandAction("openPlaybookDataHealth", "playbook");
  const template = document.createElement("template");
  template.innerHTML = getFullCall(call);
  const fullCall = template.content.textContent.trim() || match.title;
  const fields = [["One word", call.oneWord], ["Concept", call.basePlay]];
  if (staff) {
    const context = _commandMatchContext(match, _commandIndex.highlights || []);
    if (context) fields.push(["Matched", context]);
    const downs = playPreferenceLabels("preferredDown", call.preferredDown)
      .map((value) => ["", "1st", "2nd", "3rd", "4th"][value] || value);
    fields.push(["Down & distance", [downs.join(" / "), call.preferredDistance].filter(Boolean).join(" · ")],
      ["Situation", call.preferredSituation], ["Field", [call.preferredFieldPosition, call.preferredHash].filter(Boolean).join(" · ")],
      ["Pre-Shift options", playGroupNames(play.preShifts, "preShifts").map(preShiftPrefix)]);
  }
  panel.innerHTML = `<header><div>${[call.type, call.personnel && call.personnel + " personnel"].filter(Boolean).map(highlight).join(" · ")}</div>
    <h3>${highlight(fullCall)}</h3></header>
    <dl>${fields.filter(([, value]) => Array.isArray(value) ? value.length : value).map(([label, value]) =>
      `<dt>${label}</dt><dd>${Array.isArray(value)
        ? value.map((choice) => `<span class="command-shift">${highlight(choice)}</span>`).join(" ")
        : highlight(value)}</dd>`).join("")}</dl>
    ${staff ? _commandWhereUsed(match) : ""}`;
  panel.scrollTop = 0;
  panel.parentElement.scrollTop = 0;
  if (staff && window.playImages?.hasPublishedDiagramForPlay?.(play)) {
    const image = document.createElement("img");
    image.alt = "Play diagram for " + match.title;
    image.hidden = true;
    image.onload = () => { image.hidden = false; };
    panel.querySelector("header").after(image);
    ensurePlayImageUrl(play).then((url) => {
      if (url && image.isConnected && _commandActionMatch === match &&
          _commandPaletteOwner === getCurrentAuthUser() && _commandMatchCurrent(match)) image.src = url;
    }).catch(() => image.remove());
  }
}

function _renderCommandPaletteResults() {
  const input = document.getElementById("commandPaletteInput");
  const results = document.getElementById("commandPaletteResults");
  const meta = document.getElementById("commandPaletteMeta");
  const scopes = _commandScopes();
  input.placeholder = scopes.includes("Practices") ? "Find a play, practice, wristband or command…" : "Search plays and commands…";
  if (!scopes.includes(_commandScope)) _commandScope = "All";
  const all = _buildCommandPaletteItems(input.value, _getCommandSearchablePlays(), scopes);
  _commandPaletteItems = all.slice(0, _commandLimit);
  _commandPaletteActiveIndex = Math.min(_commandPaletteActiveIndex, Math.max(_commandPaletteItems.length - 1, 0));
  const home = !input.value.trim() && _commandScope === "All" && !_commandActionMatch;
  const count = _commandPaletteItems.length;
  const more = document.getElementById("commandMore");
  more.hidden = count >= all.length;
  more.textContent = "Show more · " + (all.length - count) + " remaining";
  document.getElementById("commandScopes").innerHTML = _commandActionMatch
    ? '<button type="button" data-command-back>← Results</button><strong>Play actions</strong>'
    : scopes.map((name) => `<button type="button" aria-pressed="${name === _commandScope}" data-command-scope="${name}">${name}</button>`).join("");
  const terms = _commandIndex.highlights || [];
  const highlight = _commandHighlighter(terms);
  for (const item of _commandPaletteItems) {
    item.context = _commandMatchContext(item.match, terms);
  }
  _renderCommandPreview(_commandActionMatch, highlight);
  _renderCommandExamples(input, count, scopes);
  meta.textContent = _commandActionMatch ? count + " actions" : home ? scopes.includes("Plays") ? "Quick access" : "Type to search app commands" :
    (count < all.length ? count + " of " : "") + all.length + (all.length === 1 ? " result" : " results") + _commandIndex.distanceHint;
  if (!count) {
    results.innerHTML = '<div class="command-palette-empty"><strong>No matches</strong><br>' +
      (_commandScope === "All" ? "Try fewer words or a different spelling." :
        "Try a shorter search or switch to All.") + "</div>";
    input.removeAttribute("aria-activedescendant");
    return;
  }
  results.innerHTML = _commandPaletteItems.map((item, index) => `
    <div class="command-hit" role="presentation" data-kind="${item.kind}">
      <button id="commandPaletteResult-${index}" class="command-palette-result" type="button"
        role="option" aria-selected="${index === _commandPaletteActiveIndex}" data-command-index="${index}">
        <span class="command-palette-result-main">
          <span class="command-palette-result-title">${highlight(item.title)}</span>
          <span class="command-palette-result-subtitle">${highlight(item.subtitle || "")}</span>
          ${item.context ? `<span class="command-palette-result-subtitle">${highlight(item.context)}</span>` : ""}
        </span>
        <span class="command-palette-result-kind">${item.kind}</span>
      </button>
      ${item.match ? `<button type="button" class="command-actions" data-command-actions="${index}"
        aria-label="Preview and actions for ${_commandEscape(item.match.title)}" title="Preview and play actions">Preview</button>` : ""}
    </div>`).join("");
  results.scrollTop = 0;
  input.setAttribute("aria-activedescendant", "commandPaletteResult-" + _commandPaletteActiveIndex);
}

function _commandRefresh(match = null) {
  if (match && !_commandMatchCurrent(match)) {
    _commandIndex = _commandSearchIndex();
    showToast("The play or its placement changed. Review the results again.", { type: "warning" });
    match = null;
  }
  if (match) {
    _commandIndex.returnTo = { play: match.play, limit: _commandLimit };
  }
  _commandActionMatch = match;
  _commandPaletteActiveIndex = 0;
  _commandLimit = COMMAND_PALETTE_LIMIT;
  _renderCommandPaletteResults();
  const input = document.getElementById("commandPaletteInput");
  if (document.activeElement !== input) input.focus();
}

function _commandBackToResults() {
  const previous = _commandIndex.returnTo;
  _commandActionMatch = null;
  _commandLimit = previous?.limit || COMMAND_PALETTE_LIMIT;
  _renderCommandPaletteResults();
  document.getElementById("commandPaletteInput").focus();
  _setCommandPaletteActiveIndex(_commandPaletteItems.findIndex((item) => item.match?.play === previous?.play));
}

function _setCommandPaletteActiveIndex(nextIndex) {
  if (!_commandPaletteItems.length) return;
  const max = _commandPaletteItems.length - 1;
  _commandPaletteActiveIndex = Math.max(0, Math.min(nextIndex, max));
  document.querySelectorAll(".command-palette-result").forEach((button, index) => {
    button.setAttribute("aria-selected", index === _commandPaletteActiveIndex ? "true" : "false");
  });
  const active = document.getElementById(`commandPaletteResult-${_commandPaletteActiveIndex}`);
  const input = document.getElementById("commandPaletteInput");
  if (input) input.setAttribute("aria-activedescendant", active?.id || "");
  if (document.activeElement?.matches("[data-command-index]")) active?.focus({ preventScroll: true });
  if (active) scrollElementWithinPanel(active, { block: "nearest" });
}

function _commandMatchCurrent({ play, snapshot, locations, variant, where, opponent }) {
  if (!_getCommandSearchablePlays().includes(play) || JSON.stringify(play) !== snapshot) return false;
  if (!locations.length) return true;
  if (opponent !== null && opponent !== _gpActiveOpponentKey()) return false;
  const latest = locations.flatMap((name) => [...(_commandLocations(name, true).get(play)?.get(variant) || [])]);
  return JSON.stringify(latest) === JSON.stringify(where);
}

function _runCommandPaletteItem(index = _commandPaletteActiveIndex) {
  if (!_commandPaletteOwner || getCurrentAuthUser() !== _commandPaletteOwner) {
    closeCommandPalette({ restoreFocus: false });
    return;
  }
  const item = _commandPaletteItems[index];
  if (!item || typeof item.run !== "function") return;
  if ((item.current && !item.current()) || (item.source && !_commandMatchCurrent(item.source))) {
    _commandIndex = _commandSearchIndex();
    _commandRefresh();
    if (item.source) showToast("The play or its placement changed. Review the results again.", { type: "warning" });
    return;
  }
  const returnFocus = _commandPaletteReturnFocus;
  closeCommandPalette({ restoreFocus: false });
  item.run(returnFocus);
}

function _openCommandPlay(play) {
  if (!_getCommandSearchablePlays().includes(play)) return;
  const owner = getCurrentAuthUser();
  const stillVisible = () => getCurrentAuthUser() === owner && currentActiveTab === "playbook" &&
    _getCommandSearchablePlays().includes(play);
  showTab("playbook");
  requestAnimationFrame(() => {
    if (!stillVisible()) return;
    const search = document.getElementById("searchPlay");
    const title = _getCommandPlayTitle(play);
    if (search) search.value = title;
    if (typeof filterPlays === "function") filterPlays();

    let filteredIndex = Array.isArray(filteredPlays) ? filteredPlays.indexOf(play) : -1;
    if (filteredIndex < 0 && typeof clearFilters === "function") {
      clearFilters();
      if (search) search.value = title;
      if (typeof filterPlays === "function") filterPlays();
      filteredIndex = Array.isArray(filteredPlays) ? filteredPlays.indexOf(play) : -1;
    }
    if (filteredIndex < 0) return;

    if (typeof PLAYS_PER_PAGE !== "undefined") {
      currentPage = Math.floor(filteredIndex / PLAYS_PER_PAGE);
    }
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    requestAnimationFrame(() => {
      if (!stillVisible() || filteredPlays[filteredIndex] !== play) return;
      if (typeof selectPlaybookRow === "function") selectPlaybookRow(filteredIndex);
      const target =
        document.querySelector(`#playbookTable tr[data-idx="${filteredIndex}"]`) ||
        document.querySelector(`#pbCards .pb-card[data-idx="${filteredIndex}"]`);
      if (target) scrollElementWithinPanel(target, { block: "center", behavior: "smooth" });
    });
  });
}

function isCommandPaletteOpen() {
  const overlay = document.getElementById("commandPaletteOverlay");
  return Boolean(overlay && !overlay.hidden && overlay.classList.contains("visible"));
}

function openCommandPalette(seed = "", returnFocus = document.activeElement) {
  if (!_canShowCommandAction("openCommandPalette")) return;
  const overlay = document.getElementById("commandPaletteOverlay");
  const input = document.getElementById("commandPaletteInput");
  if (!overlay || !input) return;

  if (_commandPaletteHideTimer) {
    clearTimeout(_commandPaletteHideTimer);
    _commandPaletteHideTimer = null;
  }
  _commandScope = "All";
  _commandActionMatch = null;
  _commandLimit = COMMAND_PALETTE_LIMIT;
  _commandIndex = _commandSearchIndex();
  _commandPaletteOwner = getCurrentAuthUser();
  _commandPaletteReturnFocus = returnFocus instanceof HTMLElement ? returnFocus : null;
  overlay.hidden = false;
  input.value = typeof seed === "string" ? seed : "";
  _commandPaletteActiveIndex = 0;
  _renderCommandPaletteResults();
  requestAnimationFrame(() => {
    if (!_commandPaletteOwner || getCurrentAuthUser() !== _commandPaletteOwner || overlay.hidden) return;
    overlay.classList.add("visible");
    input.focus();
    input.select();
    if (typeof trapFocus === "function" && overlay.dataset.focusTrap !== "true") {
      trapFocus(overlay);
      overlay.dataset.focusTrap = "true";
    }
  });
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "command-palette",
      exclusive: false,
      trapFocus: false,
      returnFocus: false,
    });
  }
}

function closeCommandPalette(options = {}) {
  const overlay = document.getElementById("commandPaletteOverlay");
  const input = document.getElementById("commandPaletteInput");
  if (!overlay || overlay.hidden) return;

  overlay.classList.remove("visible");
  if (typeof closeLayer === "function") {
    closeLayer("command-palette", { returnFocus: false });
  }
  if (input) {
    input.value = "";
    input.removeAttribute("aria-activedescendant");
  }
  _commandPaletteItems = [];
  _commandPaletteActiveIndex = 0;
  _commandPaletteOwner = null;
  _commandIndex = null;
  _commandExpiry = setTimeout(() => { _commandReuse = null; }, 120000);
  document.getElementById("commandExamples").replaceChildren();
  _renderCommandPreview(null);
  _commandActionMatch = null;
  document.getElementById("commandPaletteResults").replaceChildren();
  _commandPaletteHideTimer = setTimeout(() => {
    overlay.hidden = true;
    _commandPaletteHideTimer = null;
  }, 160);

  if (options.restoreFocus !== false && _commandPaletteReturnFocus) {
    _commandPaletteReturnFocus.focus();
  }
  _commandPaletteReturnFocus = null;
}

function _handleCommandPaletteKeydown(e) {
  if (e.isComposing || (e.target.closest("[data-command-actions]") && e.key !== "Escape")) return;
  if (e.key === "Escape" && _commandActionMatch) {
    e.preventDefault();
    e.stopPropagation();
    _commandBackToResults();
    return;
  }
  if (e.key === "Enter" && e.altKey && _commandPaletteItems[_commandPaletteActiveIndex]?.match) {
    e.preventDefault();
    _commandRefresh(_commandPaletteItems[_commandPaletteActiveIndex].match);
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    closeCommandPalette();
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    _setCommandPaletteActiveIndex(_commandPaletteActiveIndex + 1);
    return;
  }
  if (e.key === "ArrowUp") {
    e.preventDefault();
    _setCommandPaletteActiveIndex(_commandPaletteActiveIndex - 1);
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    _runCommandPaletteItem(e.target.matches("[data-command-index]") ? Number(e.target.dataset.commandIndex) : _commandPaletteActiveIndex);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const input = document.getElementById("commandPaletteInput");
  const results = document.getElementById("commandPaletteResults");
  if (!input || !results) return;

  const shortcut = document.querySelector(".command-shortcut");
  if (shortcut && /Mac|iPhone|iPad/.test(navigator.platform)) shortcut.textContent = "⌘ K";
  input.addEventListener("input", () => { if (_commandPaletteOwner) _commandRefresh(); });
  document.getElementById("commandScopes").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-command-back")) return _commandBackToResults();
    if (button.dataset.commandScope) _commandScope = button.dataset.commandScope;
    _commandRefresh();
  });
  document.getElementById("commandExamples").addEventListener("click", (event) => {
    const example = event.target.closest("[data-command-example]")?.dataset.commandExample;
    if (!example) return;
    input.value = example;
    _commandRefresh();
  });
  document.getElementById("commandMore").addEventListener("click", () => {
    _commandPaletteActiveIndex = _commandPaletteItems.length;
    _commandLimit += COMMAND_PALETTE_LIMIT;
    _renderCommandPaletteResults();
    input.focus();
    _setCommandPaletteActiveIndex(_commandPaletteActiveIndex);
  });
  document.getElementById("commandPreview").addEventListener("click", (event) => {
    const button = event.target.closest("[data-command-jump]");
    if (button) _jumpToCommandUsage(_commandIndex?.jumps?.[button.dataset.commandJump]);
  });
  document.getElementById("commandPreview").addEventListener("keydown", (event) => {
    if (event.key === "Escape") _handleCommandPaletteKeydown(event);
  });
  input.addEventListener("keydown", _handleCommandPaletteKeydown);
  results.addEventListener("keydown", _handleCommandPaletteKeydown);
  results.addEventListener("mousemove", (e) => {
    const button = e.target.closest("[data-command-index]");
    if (!button || Number(button.dataset.commandIndex) === _commandPaletteActiveIndex) return;
    _setCommandPaletteActiveIndex(parseInt(button.dataset.commandIndex, 10));
  });
  results.addEventListener("click", (e) => {
    const actions = e.target.closest("[data-command-actions]");
    if (actions) {
      _commandRefresh(_commandPaletteItems[Number(actions.dataset.commandActions)]?.match);
      return;
    }
    const button = e.target.closest("[data-command-index]");
    if (!button) return;
    _runCommandPaletteItem(parseInt(button.dataset.commandIndex, 10));
  });
});

window.addEventListener("bc-auth-context-changed", () => {
  _commandReuse = null;
  if (_commandPaletteOwner) {
    closeCommandPalette({ restoreFocus: false });
  }
});
