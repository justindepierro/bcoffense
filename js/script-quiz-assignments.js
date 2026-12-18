// Private quiz homework. D1 is the delivery source of truth; the coach builds
// one focused assignment from an immutable snapshot of a script, game plan, or
// selected Playbook plays.

const _quizAssignmentState = { assignments: [], players: [], loading: false, loaded: false, draft: null, autosaveTimer: 0, autosaving: false, draftSavePromise: null, publishing: false, lastDraftSaveAt: 0, owner: "", request: null, error: "" };
const QUIZ_ASSIGNMENT_QUESTION_TYPES = [
  ["responsibility", "My responsibility"],
  ["diagram", "What play is this diagram?"],
  ["signal", "What signal belongs to this?"],
  ["call", "What is the call?"],
  ["play_from_rule", "Which play owns this rule?"],
];
const QUIZ_ASSIGNMENT_SOURCE_CHOICES = [
  ["playbook", "Selected Playbook plays"],
  ["script", "Saved practice script"],
  ["gameplan", "Game Plan"],
];

function _quizAssignmentRequest(path, options = {}) {
  return fetch(path, { credentials: "same-origin", cache: "no-store", ...options, headers: { Accept: "application/json", "X-BC-Auth-Mode": "json", ...(options.headers || {}) } })
    .then(async (response) => { const data = await response.json().catch(() => ({})); if (!response.ok || data?.ok !== true) throw new Error(data?.error || `Homework request failed (${response.status})`); return data; });
}
function _isQuizAssignmentStaffClient() { const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null; return ["admin", "coach", "assistant", "assistant_coach"].includes(String(user?.role || "")); }

function _quizAssignmentOwner() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return JSON.stringify([user?.d1UserId || "", user?.role || "", user?.teamId || ""]);
}

function getPlayerQuizHomeworkState() {
  if (_quizAssignmentState.owner !== _quizAssignmentOwner()) {
    return { assignments: [], loaded: false, loading: false, error: "" };
  }
  const { assignments, loaded, loading, error } = _quizAssignmentState;
  return { assignments, loaded, loading, error };
}

async function refreshQuizAssignments(options = {}) {
  if (typeof whenAuthReady === "function") await whenAuthReady();
  const state = _quizAssignmentState;
  const owner = _quizAssignmentOwner();
  if (state.owner !== owner) {
    Object.assign(state, { owner, assignments: [], players: [], loaded: false, request: null, error: "" });
  }
  if (state.request) return state.request;
  state.loading = true;
  const request = _quizAssignmentRequest("/api/quiz-assignments")
    .then((data) => {
      if (state.request !== request || owner !== _quizAssignmentOwner()) return null;
      if (!Array.isArray(data.assignments)) throw new Error("Homework data could not be loaded.");
      state.assignments = data.assignments;
      state.players = Array.isArray(data.players) ? data.players : [];
      state.loaded = true;
      state.error = "";
      return data;
    })
    .catch((err) => {
      if (state.request !== request || owner !== _quizAssignmentOwner()) return null;
      state.error = "Homework could not be checked. Try again when you’re online.";
      if (!options.quiet) showToast(err?.message || state.error, { type: "warning" });
      return null;
    })
    .finally(() => {
      if (state.request !== request) return;
      state.request = null;
      state.loading = false;
      if (owner !== _quizAssignmentOwner()) return;
      if (!_isQuizAssignmentStaffClient()) {
        if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
        renderPlayerQuizHomeworkCenter();
      }
      // Only Homework consumes this response. Rebuilding Settings here
      // would discard a coach's in-progress edits and keyboard focus.
      if (_isQuizAssignmentStaffClient() &&
          typeof _coachQuizActiveTab === "function" && _coachQuizActiveTab() === "homework" &&
          document.getElementById("coachQuizSetupPage")?.offsetParent != null &&
          typeof renderCoachQuizSetupPage === "function") {
        renderCoachQuizSetupPage();
      }
      renderManagedQuizHomework();
      if (state.draft && document.getElementById("quizAssignmentOverlay")?.classList.contains("hidden") === false) _renderQuizAssignmentModal();
    });
  state.request = request;
  // Fast checks settle without an extra Home render. Ignore stale account responses.
  if (!_isQuizAssignmentStaffClient()) {
    setTimeout(() => {
      if (state.request === request && owner === _quizAssignmentOwner() &&
          document.getElementById("dashboard")?.classList.contains("active")) {
        renderPlayerDashboardHome();
      }
    }, 200);
  }
  renderPlayerQuizHomeworkCenter();
  return request;
}

function _quizAssignmentDueLabel(dueAt) {
  if (!dueAt) return "No due date";
  const date = new Date(Number(dueAt) * 1000);
  return Number.isFinite(date.getTime())
    ? `Due ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date)}`
    : "No due date";
}

function _quizAssignmentPlayerStatus(assignment) {
  const recipient = assignment.recipient || {};
  if (assignment.verificationMode !== "verified") {
    return recipient.practiceRecordedAt
      ? { label: "Practice recorded", tone: "done" }
      : { label: "Practice only", tone: "new" };
  }
  if (recipient.completedAt) {
    const late = assignment.dueAt && recipient.completedAt > assignment.dueAt;
    return { label: `Completed${late ? " late" : ""} · ${recipient.bestPercent}%`, tone: "done" };
  }
  if (assignment.dueAt && Number(assignment.dueAt) * 1000 < Date.now()) return { label: "Past due", tone: "late" };
  if (recipient.attemptsCount) return { label: `Best score ${recipient.bestPercent}%`, tone: "progress" };
  if (recipient.startedAt) return { label: "In progress", tone: "progress" };
  return { label: "Assigned", tone: "new" };
}

function _renderPlayerHomeworkItems(assignments) {
  return assignments.map((assignment) => {
    const status = _quizAssignmentPlayerStatus(assignment);
    const verified = assignment.verificationMode === "verified";
    const target = verified ? assignment.requiredScore : 0;
    const meta = [status.label, _quizAssignmentDueLabel(assignment.dueAt), target ? `${target}% required` : ""].filter(Boolean).join(" · ");
    return `<article class="player-homework__item player-homework__item--${status.tone}"><div>
      <strong>${escapeHtml(assignment.title || "Homework quiz")}</strong><small>${escapeHtml(meta)}</small>
      ${assignment.instructions ? `<p class="player-homework__instructions">${escapeHtml(assignment.instructions)}</p>` : ""}
    </div><button type="button" class="btn btn-outline btn-sm" data-action="openPlayerQuizAssignmentDetails" data-arg="${escapeAttr(assignment.id)}" aria-label="${escapeAttr(`View homework: ${assignment.title}`)}">View</button></article>`;
  }).join("");
}

function _quizAssignmentLoadMessage(state) {
  if (state.error) return state.assignments.length ? "Couldn’t check for changes. Showing the last update." : state.error;
  if (state.loading) return "Checking homework…";
  return state.loaded ? "No homework assigned yet." : "Check for homework from your coaches.";
}

function _playerHomeAssignments(assignments, now, tomorrow) {
  const pending = [];
  const completed = [];
  for (const item of assignments) {
    const done = item.verificationMode === "verified"
      ? item.recipient?.completedAt : item.recipient?.practiceRecordedAt;
    (done ? completed : pending).push(item);
  }
  // Today's remaining deadlines, recent overdue work, future dates, then undated.
  // Keep the original response order in Quiz Center.
  const group = (due) => !due ? 3 : due < now ? 1 : due < tomorrow ? 0 : 2;
  pending.sort((a, b) => {
    const left = Number(a.dueAt) * 1000 || 0;
    const right = Number(b.dueAt) * 1000 || 0;
    return group(left) - group(right) ||
      (left < now ? right - left : left - right) ||
      Number(b.verificationMode === "verified") - Number(a.verificationMode === "verified");
  });
  return { pending, completed };
}

function renderPlayerQuizHomeworkDashboard(remaining) {
  const state = getPlayerQuizHomeworkState();
  return `<section class="player-homework" aria-label="Homework quizzes"><div class="player-homework__head">
    <h3>Coach homework</h3><button type="button" class="btn btn-sm btn-outline" data-action="openPlayerQuizHub">Quiz Center</button>
  </div>${state.error || !state.assignments.length ? `<p role="status">${escapeHtml(_quizAssignmentLoadMessage(state))}</p>` : ""}
  <div class="player-homework__list">${_renderPlayerHomeworkItems(remaining.slice(0, 4))}</div></section>`;
}

function renderPlayerQuizHomeworkCenter() {
  const host = document.getElementById("playerQuizHomework");
  if (!host) return;
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  host.hidden = user?.role !== "player";
  if (host.hidden) return;
  const state = getPlayerQuizHomeworkState();
  host.innerHTML = `<div class="player-homework__head"><h3>Coach homework</h3>
    <button type="button" class="btn btn-sm btn-outline" data-action="refreshQuizAssignments"${state.loading ? " disabled" : ""}>Refresh homework</button>
  </div>${state.error || !state.assignments.length ? `<p role="status">${escapeHtml(_quizAssignmentLoadMessage(state))}</p>` : ""}
  <div class="player-homework__list">${_renderPlayerHomeworkItems(state.assignments)}</div>`;
}

function renderCoachQuizAssignmentsPanel() {
  const { assignments, error, loaded } = getPlayerQuizHomeworkState();
  const published = assignments.filter((assignment) => assignment.status === "published");
  const verified = published.filter((assignment) => assignment.verificationMode === "verified");
  const recipients = verified.flatMap((assignment) => assignment.recipients || []);
  const completed = recipients.filter((recipient) => recipient.completedAt).length;
  const overdue = verified.filter((assignment) => assignment.dueAt && assignment.dueAt * 1000 < Date.now())
    .flatMap((assignment) => assignment.recipients).filter((recipient) => !recipient.completedAt).length;
  const cards = assignments.slice(0, 8).map((assignment) => {
    const players = assignment.recipients || [];
    const draft = assignment.status === "draft";
    const isVerified = assignment.verificationMode === "verified";
    const done = players.filter((recipient) => isVerified ? recipient.completedAt : recipient.practiceRecordedAt).length;
    const isLate = !draft && isVerified && assignment.dueAt && assignment.dueAt * 1000 < Date.now() && done < players.length;
    const status = draft ? "Draft"
      : isVerified ? `Verified · ${done}/${players.length} complete`
      : `Practice only · ${done}/${players.length} recorded`;
    return `<article class="coach-quiz-homework-card${isLate ? " is-late" : ""}${draft ? " is-draft" : ""}">
      <strong>${escapeHtml(assignment.title)}</strong><small>${escapeHtml(status)} · ${escapeHtml(_quizAssignmentDueLabel(assignment.dueAt))}</small>
      <button type="button" class="btn btn-sm btn-outline" data-action="${draft ? "editQuizAssignmentDraft" : "openQuizAssignmentDetails"}" data-arg="${escapeAttr(assignment.id)}">${draft ? "Continue draft" : "Manage"}</button>
    </article>`;
  }).join("");
  return `<section class="coach-quiz-setup-section coach-quiz-homework"><div class="coach-quiz-section-head"><div><h3>Private homework</h3>
    ${recipients.length ? `<span>${completed}/${recipients.length} verified assignments complete${overdue ? ` · ${overdue} past due` : ""}</span>` : ""}
    </div><div class="coach-quiz-homework__actions"><button type="button" class="btn btn-outline btn-sm" data-action="refreshQuizAssignments">Refresh</button>
    <button type="button" class="btn btn-primary" data-action="openQuizAssignmentManager">+ Build homework</button></div></div>
    ${error ? `<p role="status">${escapeHtml(error)}</p>` : ""}
    <div class="coach-quiz-homework__grid">${cards || (error ? "" : `<div class="coach-quiz-empty" role="status">${loaded ? "No homework yet." : "Checking homework…"}</div>`)}</div></section>`;
}

function _quizAssignmentPlayKey(play, index = 0) { const signature = typeof playSignature === "function" ? playSignature(play) : ""; return String(play?._id || play?.id || signature || `${play?.personnel || ""}|${play?.formation || ""}|${play?.play || ""}|${index}`); }
function _quizAssignmentCall(play) { return typeof _quizPlainCall === "function" ? _quizPlainCall(play) : [play?.personnel, play?.formation, play?.play].filter(Boolean).join(" ") || "Unnamed play"; }
function _canManageQuizHomework() {
  return _isQuizAssignmentStaffClient() && isActionAllowedForRole("openQuizAssignmentManager");
}

function renderManagedQuizHomework() {
  const host = document.getElementById("managedQuizHomework");
  if (!host) return false;
  host.hidden = getCurrentAuthUser()?.managedCoach !== true || !canAccessTab("quiz") || !_canManageQuizHomework();
  if (host.hidden) {
    host.replaceChildren();
    return false;
  }
  const active = host.contains(document.activeElement) ? document.activeElement : null;
  const action = active?.dataset.action;
  const arg = active?.dataset.arg;
  host.innerHTML = renderCoachQuizAssignmentsPanel();
  if (action) {
    const replacement = [...host.querySelectorAll("[data-action]")].find((button) =>
      button.dataset.action === action && button.dataset.arg === arg);
    focusLayerElement(replacement);
  }
  return true;
}

function _quizAssignmentSourceChoices() {
  if (getCurrentAuthUser()?.managedCoach !== true) return QUIZ_ASSIGNMENT_SOURCE_CHOICES;
  return QUIZ_ASSIGNMENT_SOURCE_CHOICES.filter(([tab]) => canAccessTab(tab));
}

function _assignmentCandidatePlays() {
  if (!_quizAssignmentSourceChoices().some(([kind]) => kind === "playbook")) return [];
  const managed = getCurrentAuthUser()?.managedCoach === true;
  return (Array.isArray(plays) ? plays : []).filter((play) =>
    _isQuizAssignmentSourcePlay(play) && (!managed || !isPlayHiddenFromPlayers(play)));
}
function _newQuizAssignmentDraft() {
  const sourceKind = _quizAssignmentSourceChoices()[0]?.[0] || "";
  return { assignmentId: "", status: "draft", title: "", instructions: "", requiredScore: 0, dueAt: "", quizMode: "quick", positionKey: "", recipientIds: new Set(), playKeys: new Set(), search: "", sourceKind, sourceId: "", questionTypes: new Set(sourceKind ? ["call"] : []), customQuestions: [], selectedGroup: "", frozenItems: null, frozenSourceLabel: "", lastSavedAt: 0 };
}
function _quizAssignmentHasDraftContent(draft = _quizAssignmentState.draft) { return Boolean(draft && (String(draft.title || "").trim() || String(draft.instructions || "").trim() || draft.playKeys?.size || draft.frozenItems?.length || draft.customQuestions?.length || draft.recipientIds?.size)); }
function _quizAssignmentLocalDate(dueAt) {
  if (!dueAt) return "";
  const date = new Date(Number(dueAt) * 1000);
  if (!Number.isFinite(date.getTime())) return "";
  const part = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}T${part(date.getHours())}:${part(date.getMinutes())}`;
}
function _quizAssignmentDeadline(draft) {
  if (!draft?.dueAt) return null;
  if (draft.originalDueAt && draft.dueAt === _quizAssignmentLocalDate(draft.originalDueAt)) return draft.originalDueAt;
  const date = new Date(draft.dueAt);
  if (!Number.isFinite(date.getTime()) || _quizAssignmentLocalDate(date.getTime() / 1000) !== draft.dueAt) {
    throw new Error("Choose a valid local due date and time.");
  }
  return date.toISOString();
}
function _quizAssignmentPayload(draft = _quizAssignmentState.draft) { const items = _quizAssignmentSourceItems(draft); return { assignmentId: draft?.assignmentId || "", title: draft?.title || "", instructions: draft?.instructions || "", requiredScore: draft?.requiredScore || 0, dueAt: _quizAssignmentDeadline(draft), quizMode: draft?.quizMode || "quick", positionKey: draft?.positionKey || "", recipientIds: [...(draft?.recipientIds || [])], items, questionTypes: [...(draft?.questionTypes || [])], customQuestions: (draft?.customQuestions || []).map((question) => ({ prompt: question.prompt, options: question.options, correctIndex: question.correctIndex })), sourceKind: draft?.sourceKind || "playbook", sourceId: draft?.sourceId || "" }; }
function _quizAssignmentModalScrollTop() { return document.querySelector("#quizAssignmentOverlay .quiz-assignment-modal")?.scrollTop || 0; }
function _restoreQuizAssignmentModalScrollTop(top) { requestAnimationFrame(() => { const modal = document.querySelector("#quizAssignmentOverlay .quiz-assignment-modal"); if (modal) modal.scrollTop = top; }); }
function _scheduleQuizAssignmentDraftSave() { const draft = _quizAssignmentState.draft; if (!_quizAssignmentHasDraftContent(draft)) return; clearTimeout(_quizAssignmentState.autosaveTimer); _quizAssignmentState.autosaveTimer = setTimeout(() => saveQuizAssignmentDraft({ quiet: true }), 900); }
function _getQuizAssignmentTemplates() { const raw = typeof storageManager !== "undefined" ? storageManager.get(STORAGE_KEYS.QUIZ_ASSIGNMENT_TEMPLATES, []) : []; return (Array.isArray(raw) ? raw : []).filter((template) => template && template.id && template.name).slice(0, 30); }
function _quizAssignmentTemplatePayload(draft) { return { id: `quiz-template-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: "", title: String(draft.title || "").slice(0, 120), instructions: String(draft.instructions || "").slice(0, 800), requiredScore: Number(draft.requiredScore || 0), quizMode: String(draft.quizMode || "quick"), positionKey: String(draft.positionKey || ""), questionTypes: [...(draft.questionTypes || [])], customQuestions: (draft.customQuestions || []).map((question) => ({ prompt: String(question.prompt || ""), options: [...(question.options || [])], correctIndex: Number(question.correctIndex || 0) })), updatedAt: Date.now() }; }
function _applyQuizAssignmentTemplate(draft, template) { if (!draft || !template) return; draft.title = String(template.title || ""); draft.instructions = String(template.instructions || ""); draft.requiredScore = Number(template.requiredScore || 0); draft.quizMode = String(template.quizMode || "quick"); draft.positionKey = String(template.positionKey || ""); draft.questionTypes = new Set(Array.isArray(template.questionTypes) ? template.questionTypes : []); draft.customQuestions = (Array.isArray(template.customQuestions) ? template.customQuestions : []).map((question, index) => ({ prompt: String(question.prompt || ""), options: Array.isArray(question.options) ? [...question.options] : ["", "", "", ""], correctIndex: Number(question.correctIndex || 0), id: `template-${Date.now()}-${index}` })); }
function _quizAssignmentSources(kind) {
  if (!_quizAssignmentSourceChoices().some(([choice]) => choice === kind)) return [];
  if (kind === "script") return _getCoachQuizScriptSources();
  if (kind === "gameplan") return _getCoachQuizGamePlanSources();
  return [];
}
function _quizAssignmentSource(draft) { return _quizAssignmentSources(draft.sourceKind).find((source) => String(source.id) === String(draft.sourceId)) || null; }
function _isQuizAssignmentSourcePlay(play) {
  return Boolean(play && !play.isSeparator && !play.playerHidden);
}

function _quizAssignmentSourceItems(draft) {
  if (Array.isArray(draft?.frozenItems)) return draft.frozenItems;
  if (draft.sourceKind === "playbook") {
    return _assignmentCandidatePlays()
      .filter((play, index) => draft.playKeys.has(_quizAssignmentPlayKey(play, index)))
      .map((play, index) => ({ play, scriptIndex: index }));
  }
  const source = _quizAssignmentSource(draft);
  if (!source) return [];
  if (draft.sourceKind === "script") {
    return _quizItemsFromScriptRows(source.plays || [], true)
      .filter(({ play }) => _isQuizAssignmentSourcePlay(play))
      .map((item) => ({ ...item, sourceBox: source.title }));
  }
  return (source.plays || [])
    .filter(_isQuizAssignmentSourcePlay)
    .map((play, index) => ({ play, period: play.period || "", scriptIndex: index, sourceBox: source.title || "" }));
}
function _normalizeQuizAssignmentIdentity(value = "") { return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
function _quizAssignmentRosterLinks() { const roster = typeof getTeamRoster === "function" ? getTeamRoster() : []; const remote = _quizAssignmentState.players || []; return remote.map((user) => { const email = String(user.email || "").toLowerCase(); const emailName = email.split("@")[0]; const rosterPlayerId = String(user.rosterPlayerId || "").trim(); const local = (rosterPlayerId ? roster.find((entry) => String(entry.id || "").trim() === rosterPlayerId) : null) || roster.find((entry) => { const account = String(entry.accountUsername || "").toLowerCase(); return (account && (account === email || account === emailName)) || _normalizeQuizAssignmentIdentity(entry.name) === _normalizeQuizAssignmentIdentity(user.name); }); return { ...user, position: String(user.position || local?.primaryPosition || local?.position || "").trim(), tags: Array.isArray(local?.tags) ? local.tags : [], roster: local || null }; }); }
function _quizAssignmentGroups() { const linked = _quizAssignmentRosterLinks(); const groups = new Map(); linked.forEach((player) => { const position = String(player.position || "").trim(); if (position) groups.set(`position:${position}`, { key: `position:${position}`, label: position, ids: [...(groups.get(`position:${position}`)?.ids || []), player.id] }); (player.tags || []).forEach((tag) => { const clean = String(tag || "").trim(); if (!clean) return; const key = `tag:${clean.toLowerCase()}`; groups.set(key, { key, label: `#${clean.replace(/^#/, "")}`, ids: [...(groups.get(key)?.ids || []), player.id] }); }); }); return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label)); }

function _quizAssignmentUniquePlays(items = []) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).map((item) => item?.play || item).filter((play, index) => {
    if (!play) return false;
    const key = _quizAssignmentPlayKey(play, index).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function _quizAssignmentFocus(draft) {
  const positions = typeof _getQuizPositions === "function" ? _getQuizPositions() : [];
  const selected = positions.find((position) => position.key === draft?.positionKey);
  const defaultPosition = typeof _getQuizPosition === "function" ? _getQuizPosition() : null;
  return selected || defaultPosition || { key: "", label: "Player default" };
}

function _quizAssignmentHasDiagram(play) {
  return Boolean(window.playImages && typeof window.playImages.hasDisplayForPlay === "function" && window.playImages.hasDisplayForPlay(play));
}

function _quizAssignmentSignalLabels(play) {
  if (typeof _quizSignalRecordsForPlay !== "function") return [];
  return _quizSignalRecordsForPlay(play).map((record) => {
    if (typeof _quizSignalAnswerLabel === "function") return _quizSignalAnswerLabel(record);
    return record?.label || record?.value || "";
  }).map((label) => String(label || "").trim()).filter(Boolean);
}

function _quizAssignmentCustomQuestionHealth(questions = []) {
  const total = Array.isArray(questions) ? questions.length : 0;
  const valid = (Array.isArray(questions) ? questions : []).filter((question) => {
    const options = (question?.options || []).map((option) => String(option || "").trim());
    const correct = Number(question?.correctIndex || 0);
    return Boolean(String(question?.prompt || "").trim()) && options.filter(Boolean).length >= 2 && Boolean(options[correct]);
  }).length;
  return { total, valid, invalid: total - valid };
}

// This is deliberately conservative. The player quiz can still show study cards,
// but homework only sends selected question types that have enough distinct source
// material for a fair choice-based question.
function getQuizAssignmentSourceHealth(draft = _quizAssignmentState.draft) {
  const playsForHealth = _quizAssignmentUniquePlays(_quizAssignmentSourceItems(draft));
  const focus = _quizAssignmentFocus(draft);
  const calls = new Set();
  const rules = new Set();
  const signals = new Set();
  let playsWithRule = 0;
  let playsWithDiagram = 0;
  let playsWithSignal = 0;

  playsForHealth.forEach((play) => {
    const call = _quizAssignmentCall(play).trim();
    if (call) calls.add(call.toLowerCase());
    const rule = String(focus.key ? play?.[focus.key] || "" : "").trim();
    if (rule) {
      playsWithRule += 1;
      rules.add(rule.toLowerCase());
    }
    if (_quizAssignmentHasDiagram(play)) playsWithDiagram += 1;
    const labels = _quizAssignmentSignalLabels(play);
    if (labels.length) playsWithSignal += 1;
    labels.forEach((label) => signals.add(label.toLowerCase()));
  });

  const typeHealth = {
    responsibility: {
      eligible: playsWithRule,
      ready: rules.size >= 4,
      detail: rules.size >= 4
        ? `${playsWithRule} plays · ${rules.size} distinct ${focus.label || "player"} rules`
        : `Needs 4 distinct ${focus.label || "player"} rules; found ${rules.size}`,
    },
    diagram: {
      eligible: playsWithDiagram,
      ready: playsWithDiagram > 0 && calls.size >= 2,
      detail: playsWithDiagram
        ? `${playsWithDiagram} diagrams · ${calls.size} distinct call choices`
        : "No attached diagrams in this source",
    },
    signal: {
      eligible: playsWithSignal,
      ready: signals.size >= 2,
      detail: signals.size >= 2
        ? `${playsWithSignal} plays · ${signals.size} distinct published signals`
        : `Needs 2 distinct published signals; found ${signals.size}`,
    },
    call: {
      eligible: playsForHealth.length,
      ready: calls.size >= 2,
      detail: calls.size >= 2 ? `${calls.size} distinct calls` : "Needs 2 distinct calls",
    },
    play_from_rule: {
      eligible: playsWithRule,
      ready: playsWithRule > 0 && calls.size >= 2,
      detail: playsWithRule && calls.size >= 2
        ? `${playsWithRule} rules across ${calls.size} calls`
        : "Needs a player rule and 2 distinct calls",
    },
  };
  const selectedTypes = [...(draft?.questionTypes || [])].filter((type) => typeHealth[type]);
  const invalidTypes = selectedTypes.filter((type) => !typeHealth[type].ready);
  const readyTypes = selectedTypes.filter((type) => typeHealth[type].ready);
  const custom = _quizAssignmentCustomQuestionHealth(draft?.customQuestions);
  const issues = [];
  if (!playsForHealth.length && !custom.valid) issues.push("Choose a source play or add a complete custom question.");
  if (!selectedTypes.length && !custom.valid) issues.push("Choose at least one question type or add a complete custom question.");
  if (invalidTypes.length) issues.push(`Fix or turn off: ${invalidTypes.map((type) => QUIZ_ASSIGNMENT_QUESTION_TYPES.find((entry) => entry[0] === type)?.[1] || type).join(", ")}.`);
  if (custom.invalid) issues.push(`Finish or remove ${custom.invalid} incomplete custom question${custom.invalid === 1 ? "" : "s"}.`);
  return {
    plays: playsForHealth.length,
    calls: calls.size,
    focus,
    typeHealth,
    selectedTypes,
    readyTypes,
    invalidTypes,
    custom,
    issues,
    ready: !issues.length,
  };
}

function _renderQuizAssignmentSourceHealth(health) {
  const labels = new Map(QUIZ_ASSIGNMENT_QUESTION_TYPES);
  const selected = health.selectedTypes.length
    ? health.selectedTypes.map((type) => {
      const item = health.typeHealth[type];
      return `<article class="quiz-assignment-health__item${item.ready ? " is-ready" : " is-needs"}"><div><strong>${escapeHtml(labels.get(type) || type)}</strong><span>${item.ready ? "Ready" : "Needs attention"}</span></div><small>${escapeHtml(item.detail)}</small></article>`;
    }).join("")
    : `<div class="quiz-assignment-health__empty">Choose a question type to see whether this source can support it.</div>`;
  return `<aside id="quizAssignmentHealth" class="quiz-assignment-health${health.ready ? " is-ready" : " is-needs"}" aria-live="polite"><div class="quiz-assignment-health__head"><div><span>Question health</span><strong>${health.ready ? "Ready to send" : "Needs a quick fix"}</strong></div><small>${health.plays} plays · ${health.calls} distinct calls · ${escapeHtml(health.focus.label || "Player default")} focus</small></div><div class="quiz-assignment-health__grid">${selected}</div>${health.issues.length ? `<div class="quiz-assignment-health__issues">${health.issues.map((issue) => `<span>• ${escapeHtml(issue)}</span>`).join("")}${health.readyTypes.length ? `<button type="button" class="btn btn-sm btn-outline" data-action="useQuizAssignmentReadyQuestionTypes">Use only ready question types</button>` : ""}</div>` : `<p class="quiz-assignment-health__hint">Every selected question type has enough source material for player-facing multiple-choice questions.</p>`}</aside>`;
}

function _quizAssignmentCanSubmit(draft, health = getQuizAssignmentSourceHealth(draft)) {
  return Boolean(health.ready && draft?.recipientIds?.size && String(draft?.title || "").trim());
}

function _quizAssignmentBuilderStatus(draft, playCount, customCount) {
  const recipients = draft.recipientIds.size;
  return [
    draft.assignmentId ? "Draft saved" : "Not sent",
    `${recipients} player${recipients === 1 ? "" : "s"}`,
    `${playCount} source play${playCount === 1 ? "" : "s"}`,
    customCount ? `${customCount} custom question${customCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(" · ");
}

function _syncQuizAssignmentSubmitState(health = getQuizAssignmentSourceHealth()) {
  const draft = _quizAssignmentState.draft;
  if (!draft) return;
  const canSubmit = _quizAssignmentCanSubmit(draft, health);
  const button = document.querySelector('[data-action="createQuizAssignment"]');
  if (button) {
    button.disabled = !canSubmit;
    button.title = health.ready
      ? (draft.recipientIds.size ? (String(draft.title || "").trim() ? "" : "Add a homework title first.") : "Choose at least one recipient.")
      : health.issues.join(" ");
  }
  const count = document.getElementById("quizAssignmentReadyCount");
  if (count) count.textContent = _quizAssignmentBuilderStatus(draft, _quizAssignmentSourceItems(draft).length, health.custom.valid);
}

function refreshQuizAssignmentSourceHealth() {
  const draft = _quizAssignmentState.draft;
  const healthNode = document.getElementById("quizAssignmentHealth");
  if (!draft) return;
  const health = getQuizAssignmentSourceHealth(draft);
  if (healthNode) healthNode.outerHTML = _renderQuizAssignmentSourceHealth(health);
  _syncQuizAssignmentSubmitState(health);
}

function _renderQuizAssignmentPlayOptions(draft) {
  const tokens = String(draft.search || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  return _assignmentCandidatePlays()
    .map((play, index) => ({ play, key: _quizAssignmentPlayKey(play, index), call: _quizAssignmentCall(play) }))
    .filter(({ play, call }) => {
      const haystack = `${call} ${play.type || ""} ${play.oneWord || ""} ${play.basePlay || ""}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    })
    .slice(0, 80)
    .map(({ play, key, call }) => {
      const selected = draft.playKeys.has(key);
      return `<button type="button" class="quiz-assignment-play${selected ? " is-selected" : ""}" aria-pressed="${selected}" data-action="toggleQuizAssignmentPlay" data-arg="${escapeAttr(key)}"><span aria-hidden="true">${selected ? "✓" : "+"}</span><strong>${escapeHtml(call)}</strong><small>${escapeHtml([play.type, play.oneWord].filter(Boolean).join(" · "))}</small></button>`;
    })
    .join("") || '<span class="coach-quiz-empty" role="status">No player-visible plays match that search.</span>';
}

function _renderQuizAssignmentModal() {
  const overlay = document.getElementById("quizAssignmentOverlay"); const draft = _quizAssignmentState.draft; if (!overlay || !draft) return;
  const previousScrollTop = _quizAssignmentModalScrollTop();
  const focused = overlay.contains(document.activeElement) ? document.activeElement : null;
  const positions = typeof _getQuizPositions === "function" ? _getQuizPositions() : []; const source = _quizAssignmentSource(draft); const sourceItems = _quizAssignmentSourceItems(draft); const rosterPlayers = _quizAssignmentRosterLinks(); const groups = _quizAssignmentGroups(); const templates = _getQuizAssignmentTemplates();
  const sourceOptions = _quizAssignmentSources(draft.sourceKind).map((entry) => {
    const count = (entry.plays || []).filter(_isQuizAssignmentSourcePlay).length;
    const selected = String(draft.sourceId) === String(entry.id) ? " selected" : "";
    return `<option value="${escapeAttr(entry.id)}"${selected}>${escapeHtml(entry.title)} · ${count} ${count === 1 ? "play" : "plays"}</option>`;
  }).join("");
  const sourceChoices = _quizAssignmentSourceChoices();
  const sourceTabs = sourceChoices.length ? `<div class="quiz-assignment-source-tabs">${sourceChoices.map(([kind, label]) => `<button type="button" class="quiz-assignment-source-tab${draft.sourceKind === kind ? " is-selected" : ""}" data-action="setQuizAssignmentSource" data-arg="${kind}">${label}</button>`).join("")}</div>` : "";
  let sourcePicker = "";
  if (draft.sourceKind === "playbook") {
    sourcePicker = `<div class="quiz-assignment-section-head quiz-assignment-section-head--compact"><span>Select the exact plays below. Your selection is frozen into this assignment.</span><input id="quizAssignmentPlaySearch" type="search" value="${escapeAttr(draft.search)}" placeholder="Find plays" aria-label="Find plays" data-oninput="setQuizAssignmentSearch" data-pass="value" /></div><div class="quiz-assignment-play-list">${_renderQuizAssignmentPlayOptions(draft)}</div>`;
  } else if (sourceChoices.length) {
    sourcePicker = `<label class="quiz-assignment-source-select">${draft.sourceKind === "script" ? "Saved script" : "Game Plan"}<select data-onchange="setQuizAssignmentSourceId" data-pass="value"><option value="">Choose a source</option>${sourceOptions}</select></label>`;
    if (source) {
      const playCount = `${sourceItems.length} ${sourceItems.length === 1 ? "play" : "plays"}`;
      const periods = source.periodCount ? ` · ${source.periodCount} ${source.periodCount === 1 ? "period" : "periods"}` : "";
      sourcePicker += `<div class="quiz-assignment-source-summary"><strong>${escapeHtml(source.title)}</strong><span>${escapeHtml(playCount + periods)}</span></div>`;
    }
  } else {
    sourcePicker = '<p class="quiz-assignment-hint">Add coach-written questions when no study source is available.</p>';
  }
  const sourceHealth = getQuizAssignmentSourceHealth(draft);
  const sourceSection = Array.isArray(draft.frozenItems)
    ? `<div class="quiz-assignment-source-summary"><strong>${escapeHtml(draft.frozenSourceLabel || "Previous assignment snapshot")}</strong><span>${sourceItems.length} copied plays · source stays unchanged</span><button type="button" class="btn btn-sm btn-outline" data-action="clearQuizAssignmentFrozenSource">Change source</button></div>`
    : `${sourceTabs}${sourcePicker}`;
  overlay.dataset.action = "closeQuizAssignmentManagerOverlay";
  overlay.innerHTML = `<div class="quiz-assignment-modal" role="dialog" aria-modal="true" aria-label="Assign quiz homework"><header><div><span>Private homework</span><h2>Build a player assignment</h2><p>Pick a source, choose exactly who receives it, and add coach-written multiple choice when you need it.</p></div><button class="modal-close" type="button" data-action="closeQuizAssignmentManager" aria-label="Close">×</button></header><div class="quiz-assignment-form">
    <section class="quiz-assignment-step"><div class="quiz-assignment-section-head"><div><span>1 · Source</span><h3>What should they study?</h3></div><strong>${sourceItems.length} plays</strong></div>${sourceSection}${_renderQuizAssignmentSourceHealth(sourceHealth)}</section>
    <section class="quiz-assignment-step"><div class="quiz-assignment-section-head"><div><span>2 · Recipients</span><h3>Who gets this homework?</h3></div>${rosterPlayers.length ? `<button type="button" class="btn btn-sm btn-outline" data-action="toggleAllQuizAssignmentPlayers">${draft.recipientIds.size === rosterPlayers.length ? "Clear all" : "Select all"}</button>` : ""}</div>${rosterPlayers.length ? `${groups.length ? `<div class="quiz-assignment-group-chips"><span>Quick groups</span>${groups.map((group) => `<button type="button" class="quiz-assignment-group-chip${group.ids.every((id) => draft.recipientIds.has(id)) ? " is-selected" : ""}" data-action="toggleQuizAssignmentRecipientGroup" data-arg="${escapeAttr(group.key)}">${escapeHtml(group.label)} <small>${group.ids.length}</small></button>`).join("")}</div>` : `<p class="quiz-assignment-hint">Add roster <b>#tags</b> in Team Settings to make reusable custom homework groups.</p>`}<div class="quiz-assignment-player-grid">${rosterPlayers.map((player) => `<button type="button" class="quiz-assignment-choice${draft.recipientIds.has(player.id) ? " is-selected" : ""}" aria-pressed="${draft.recipientIds.has(player.id)}" data-action="toggleQuizAssignmentRecipient" data-arg="${escapeAttr(player.id)}"><strong>${escapeHtml(player.name)}</strong><small>${escapeHtml(player.position || "Player")}${player.tags?.length ? ` · ${escapeHtml(player.tags.map((tag) => `#${String(tag).replace(/^#/, "")}`).join(" "))}` : ""}${player.roster ? "" : " · roster link needed"}</small></button>`).join("")}</div>` : `<div class="coach-quiz-empty"><strong>Player accounts could not be loaded.</strong><span>Homework can only be sent to active player portal accounts. Refresh the list or open Player Accounts &amp; Roster Links to resolve access.</span><div><button type="button" class="btn btn-sm btn-outline" data-action="refreshQuizAssignments">Refresh accounts</button><button type="button" class="btn btn-sm btn-outline" data-action="openPlayersAdmin">Open player accounts</button></div></div>`}</section>
    <section class="quiz-assignment-step"><div class="quiz-assignment-section-head"><div><span>3 · Questions</span><h3>Choose what to ask</h3></div><strong>${draft.customQuestions.length} custom</strong></div><div class="quiz-assignment-question-types">${QUIZ_ASSIGNMENT_QUESTION_TYPES.map(([type, label]) => `<button type="button" class="quiz-assignment-question-type${draft.questionTypes.has(type) ? " is-selected" : ""}" data-action="toggleQuizAssignmentQuestionType" data-arg="${type}">${escapeHtml(label)}</button>`).join("")}</div><div class="quiz-assignment-custom-head"><div><strong>Coach-written multiple choice</strong><small>Add questions with your own wording and answers.</small></div><button type="button" class="btn btn-sm btn-outline" data-action="addQuizAssignmentCustomQuestion">+ Custom question</button></div>${draft.customQuestions.map((question, index) => `<article class="quiz-assignment-custom-question"><div><strong>Custom ${index + 1}</strong><button type="button" class="btn btn-link btn-sm" data-action="removeQuizAssignmentCustomQuestion" data-arg="${escapeAttr(question.id)}">Remove</button></div><input value="${escapeAttr(question.prompt)}" placeholder="Question" data-oninput="setQuizAssignmentCustomQuestionField" data-arg="${escapeAttr(`${question.id}:prompt`)}" data-pass="value" />${[0, 1, 2, 3].map((choiceIndex) => `<label><input value="${escapeAttr(question.options[choiceIndex] || "")}" placeholder="Answer option ${choiceIndex + 1}" data-oninput="setQuizAssignmentCustomQuestionField" data-arg="${escapeAttr(`${question.id}:option:${choiceIndex}`)}" data-pass="value" /><input type="radio" name="quiz-custom-${escapeAttr(question.id)}"${Number(question.correctIndex) === choiceIndex ? " checked" : ""} data-onchange="setQuizAssignmentCustomQuestionField" data-arg="${escapeAttr(`${question.id}:correct`)}" data-pass="value" value="${choiceIndex}" aria-label="Correct answer" /></label>`).join("")}</article>`).join("")}</section>
    <section class="quiz-assignment-step"><div class="quiz-assignment-section-head"><div><span>4 · Details</span><h3>Set the expectation</h3></div><button type="button" class="btn btn-sm btn-outline" data-action="saveQuizAssignmentTemplate">Save as template</button></div>${templates.length ? `<div class="quiz-assignment-template-row"><span>Reusable templates</span>${templates.map((template) => `<button type="button" class="quiz-assignment-template" data-action="applyQuizAssignmentTemplate" data-arg="${escapeAttr(template.id)}">${escapeHtml(template.name)}</button>`).join("")}</div>` : `<p class="quiz-assignment-hint">Save a template for your standard homework instructions, question mix, and score target.</p>`}<label>Title<input value="${escapeAttr(draft.title)}" placeholder="e.g. Red zone homework" data-oninput="setQuizAssignmentField" data-arg="title" data-pass="value" /></label><label>Instructions<textarea placeholder="What should they focus on?" data-oninput="setQuizAssignmentField" data-arg="instructions" data-pass="value">${escapeHtml(draft.instructions)}</textarea></label><div class="quiz-assignment-form__row"><label>Due date (your local time)<input type="datetime-local" value="${escapeAttr(draft.dueAt)}" data-onchange="setQuizAssignmentField" data-arg="dueAt" data-pass="value" /></label><label>Required score for verified homework<select data-onchange="setQuizAssignmentField" data-arg="requiredScore" data-pass="value">${[0, 70, 80, 90, 100].map((value) => `<option value="${value}"${Number(draft.requiredScore) === value ? " selected" : ""}>${value ? `${value}%` : "No minimum"}</option>`).join("")}</select></label><label>Focus<select data-onchange="setQuizAssignmentField" data-arg="positionKey" data-pass="value"><option value="">Player default</option>${positions.map((position) => `<option value="${escapeAttr(position.key)}"${draft.positionKey === position.key ? " selected" : ""}>${escapeHtml(position.label)}</option>`).join("")}</select></label></div></section>
  </div><footer><span id="quizAssignmentReadyCount">${_quizAssignmentBuilderStatus(draft, sourceItems.length, sourceHealth.custom.valid)}</span><div><button type="button" class="btn btn-outline" data-action="closeQuizAssignmentManager">Close</button><button type="button" class="btn btn-outline" data-action="saveQuizAssignmentDraft">Save draft</button><button type="button" class="btn btn-primary" data-action="createQuizAssignment"${_quizAssignmentCanSubmit(draft, sourceHealth) ? "" : " disabled"} title="${escapeAttr(sourceHealth.ready ? (draft.recipientIds.size ? (String(draft.title || "").trim() ? "" : "Add a homework title first.") : "Choose at least one recipient.") : sourceHealth.issues.join(" "))}">Review and send</button></div></footer></div>`;
  _restoreQuizAssignmentModalScrollTop(previousScrollTop);
  if (getActiveLayerState()?.element === overlay) {
    openLayer(overlay, { exclusive: false, scrollElement: overlay.querySelector(".quiz-assignment-modal") });
  }
  if (focused?.dataset.action) {
    const replacement = Array.from(overlay.querySelectorAll("[data-action]")).find((control) =>
      control.dataset.action === focused.dataset.action && control.dataset.arg === focused.dataset.arg);
    focusLayerElement(replacement);
  } else if (focused?.id === "quizAssignmentPlaySearch") {
    const replacement = overlay.querySelector("#quizAssignmentPlaySearch");
    focusLayerElement(replacement);
    replacement?.setSelectionRange(focused.selectionStart, focused.selectionEnd);
  }
}

async function openQuizAssignmentManager(seed = null, { manageAssignmentId = "" } = {}) {
  if (!_canManageQuizHomework()) return;
  const owner = _quizAssignmentOwner();
  const refreshed = await refreshQuizAssignments({ quiet: false });
  if (owner !== _quizAssignmentOwner() || !_canManageQuizHomework()) return;
  if (!refreshed && !_quizAssignmentState.loaded) return;
  _quizAssignmentState.draft = seed || _newQuizAssignmentDraft();
  let overlay = document.getElementById("quizAssignmentOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "quizAssignmentOverlay";
    overlay.className = "overlay quiz-assignment-overlay hidden";
    document.body.appendChild(overlay);
  }
  overlay.classList.remove("hidden");
  const focusAction = manageAssignmentId
    ? "openQuizAssignmentDetails"
    : seed?.assignmentId ? "editQuizAssignmentDraft"
      : seed?.sourceId ? "openQuizAssignmentForSource" : "openQuizAssignmentManager";
  const focusArg = manageAssignmentId || seed?.assignmentId ||
    (seed?.sourceId ? `${seed.sourceKind}|${encodeURIComponent(seed.sourceId)}` : "");
  const hostId = getCurrentAuthUser()?.managedCoach === true ? "managedQuizHomework" : "coachQuizSetupPage";
  overlay.dataset.returnFocus = `#${hostId} [data-action="${focusAction}"]${focusArg ? `[data-arg="${CSS.escape(focusArg)}"]` : ""}`;
  _renderQuizAssignmentModal();
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "quizAssignmentOverlay",
      scrollElement: overlay.querySelector(".quiz-assignment-modal"),
      blocking: true,
      initialFocus: overlay.querySelector("[data-action='closeQuizAssignmentManager']") || overlay,
      returnFocus: false,
      onEscape: () => closeQuizAssignmentManager(),
    });
  }
}
function openQuizAssignmentForSource(arg) { const [kind, rawId] = String(arg || "").split("|"); const sourceKind = ["script", "gameplan"].includes(kind) ? kind : "playbook"; const sourceId = rawId ? decodeURIComponent(rawId) : ""; const source = _quizAssignmentSources(sourceKind).find((entry) => String(entry.id) === sourceId); const draft = _newQuizAssignmentDraft(); draft.sourceKind = sourceKind; draft.sourceId = sourceId; draft.title = source?.title ? `${source.title} homework` : ""; openQuizAssignmentManager(draft); }
function closeQuizAssignmentManager() {
  const draft = _quizAssignmentState.draft;
  clearTimeout(_quizAssignmentState.autosaveTimer);
  if (!_quizAssignmentState.publishing && _quizAssignmentHasDraftContent(draft)) {
    void saveQuizAssignmentDraft({ quiet: true }).then((saved) => {
      if (saved) void refreshQuizAssignments({ quiet: true });
    });
  }
  const overlay = document.getElementById("quizAssignmentOverlay");
  if (overlay) {
    closeLayer(overlay, { returnFocus: false });
    overlay.classList.add("hidden");
    const opener = document.querySelector(overlay.dataset.returnFocus);
    focusLayerElement(opener);
  }
  _quizAssignmentState.draft = null;
}
function setQuizAssignmentField(field, value) { const draft = _quizAssignmentState.draft; if (!draft) return; draft[field] = value; _scheduleQuizAssignmentDraftSave(); if (field === "positionKey") _renderQuizAssignmentModal(); else refreshQuizAssignmentSourceHealth(); }
function setQuizAssignmentSearch(value) {
  const draft = _quizAssignmentState.draft;
  if (!draft) return;
  draft.search = value;
  const list = document.querySelector("#quizAssignmentOverlay .quiz-assignment-play-list");
  if (list) list.innerHTML = _renderQuizAssignmentPlayOptions(draft);
}
function setQuizAssignmentSource(kind) {
  const draft = _quizAssignmentState.draft;
  if (!draft || (kind && !_quizAssignmentSourceChoices().some(([source]) => source === kind))) return;
  draft.frozenItems = null;
  draft.frozenSourceLabel = "";
  draft.sourceKind = kind;
  draft.sourceId = "";
  _scheduleQuizAssignmentDraftSave();
  _renderQuizAssignmentModal();
}
function clearQuizAssignmentFrozenSource() {
  setQuizAssignmentSource(_quizAssignmentSourceChoices()[0]?.[0] || "");
}
function setQuizAssignmentSourceId(value) { if (_quizAssignmentState.draft) { _quizAssignmentState.draft.sourceId = value; _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); } }
function toggleQuizAssignmentRecipient(id) { const set = _quizAssignmentState.draft?.recipientIds; if (!set) return; set.has(id) ? set.delete(id) : set.add(id); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function toggleAllQuizAssignmentPlayers() { const draft = _quizAssignmentState.draft; if (!draft) return; const ids = _quizAssignmentState.players.map((player) => player.id); if (draft.recipientIds.size === ids.length) draft.recipientIds.clear(); else ids.forEach((id) => draft.recipientIds.add(id)); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function toggleQuizAssignmentRecipientGroup(key) { const draft = _quizAssignmentState.draft; const group = _quizAssignmentGroups().find((entry) => entry.key === key); if (!draft || !group) return; const selected = group.ids.every((id) => draft.recipientIds.has(id)); group.ids.forEach((id) => selected ? draft.recipientIds.delete(id) : draft.recipientIds.add(id)); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function toggleQuizAssignmentPlay(key) { const set = _quizAssignmentState.draft?.playKeys; if (!set) return; set.has(key) ? set.delete(key) : set.add(key); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function toggleQuizAssignmentQuestionType(type) { const types = _quizAssignmentState.draft?.questionTypes; if (!types) return; types.has(type) ? types.delete(type) : types.add(type); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function useQuizAssignmentReadyQuestionTypes() { const draft = _quizAssignmentState.draft; if (!draft) return; const health = getQuizAssignmentSourceHealth(draft); draft.questionTypes = new Set(health.readyTypes); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function addQuizAssignmentCustomQuestion() { const draft = _quizAssignmentState.draft; if (!draft) return; draft.customQuestions.push({ id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, prompt: "", options: ["", "", "", ""], correctIndex: 0 }); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function removeQuizAssignmentCustomQuestion(id) { const draft = _quizAssignmentState.draft; if (!draft) return; draft.customQuestions = draft.customQuestions.filter((question) => question.id !== id); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }
function setQuizAssignmentCustomQuestionField(arg, value) { const [id, field, index] = String(arg || "").split(":"); const question = _quizAssignmentState.draft?.customQuestions.find((entry) => entry.id === id); if (!question) return; if (field === "prompt") question.prompt = value; else if (field === "option") question.options[Number(index)] = value; else if (field === "correct") question.correctIndex = Number(value); _scheduleQuizAssignmentDraftSave(); refreshQuizAssignmentSourceHealth(); }
async function saveQuizAssignmentTemplate() { const draft = _quizAssignmentState.draft; if (!draft) return; const name = typeof showPrompt === "function" ? await showPrompt("Name this reusable homework template.", draft.title || "Homework template", { title: "Save Quiz Template", icon: "📚", placeholder: "e.g. Friday film check", confirmText: "Save template" }) : ""; if (!name?.trim()) return; const template = _quizAssignmentTemplatePayload(draft); template.name = String(name).trim().slice(0, 80); const existing = _getQuizAssignmentTemplates().filter((entry) => entry.name.toLowerCase() !== template.name.toLowerCase()); existing.unshift(template); storageManager.set(STORAGE_KEYS.QUIZ_ASSIGNMENT_TEMPLATES, existing.slice(0, 30)); _renderQuizAssignmentModal(); showToast(`Saved “${template.name}” as a homework template.`, { type: "success" }); }
function applyQuizAssignmentTemplate(id) { const draft = _quizAssignmentState.draft; const template = _getQuizAssignmentTemplates().find((entry) => String(entry.id) === String(id)); if (!draft || !template) return; _applyQuizAssignmentTemplate(draft, template); _scheduleQuizAssignmentDraftSave(); _renderQuizAssignmentModal(); }

function _quizAssignmentById(id) { return (_quizAssignmentState.assignments || []).find((assignment) => String(assignment.id) === String(id)) || null; }
function _quizAssignmentRecipientLabel(recipient, assignment) {
  return _quizAssignmentPlayerStatus({ ...assignment, dueAt: null, recipient }).label;
}
function _quizAssignmentSeed(assignment, mode = "duplicate") {
  const draft = _newQuizAssignmentDraft();
  const editingDraft = mode === "edit";
  draft.assignmentId = editingDraft ? assignment.id : "";
  if (editingDraft && assignment.dueAt) {
    draft.originalDueAt = assignment.dueAt;
    draft.dueAt = _quizAssignmentLocalDate(assignment.dueAt);
  }
  draft.title = editingDraft ? assignment.title : mode === "followup" ? `Follow-up — ${assignment.title}` : `Copy — ${assignment.title}`;
  draft.instructions = assignment.instructions || "";
  draft.requiredScore = Number(assignment.requiredScore || 0);
  draft.quizMode = assignment.quizMode || "quick";
  draft.positionKey = assignment.positionKey || "";
  draft.questionTypes = new Set(assignment.questionTypes || []);
  draft.customQuestions = (assignment.customQuestions || []).map((question, index) => ({ ...question, id: `copy-${Date.now()}-${index}`, options: [...(question.options || [])] }));
  draft.frozenItems = (assignment.items || []).map((item) => ({ ...item, play: { ...(item.play || {}) } }));
  draft.frozenSourceLabel = editingDraft ? "Saved homework draft" : `${mode === "followup" ? "Follow-up from" : "Copy of"} ${assignment.title}`;
  (assignment.recipients || []).filter((recipient) => editingDraft || mode !== "followup" || !recipient.completedAt).forEach((recipient) => draft.recipientIds.add(recipient.userId));
  return draft;
}
function _renderQuizAssignmentDetails(assignment) {
  const recipients = assignment.recipients || [];
  const isDraft = assignment.status === "draft";
  const verified = assignment.verificationMode === "verified" && !isDraft;
  const complete = recipients.filter((recipient) => recipient.completedAt).length;
  const remaining = recipients.length - complete;
  const arg = escapeAttr(assignment.id);
  const mode = isDraft ? "Saved homework draft" : verified ? "Verified homework" : "Practice only";
  const stats = verified ? `${complete}/${recipients.length} complete` : `${recipients.filter((recipient) => recipient.practiceRecordedAt).length}/${recipients.length} practice receipts`;
  const controls = isDraft
    ? `<button type="button" class="btn btn-primary" data-action="editQuizAssignmentDraft" data-arg="${arg}">Continue draft</button>`
    : `<button type="button" class="btn btn-outline" data-action="duplicateQuizAssignment" data-arg="${arg}">Duplicate</button>
      ${verified && remaining ? `<button type="button" class="btn btn-outline" data-action="followUpQuizAssignment" data-arg="${arg}">Follow up</button>
        <button type="button" class="btn btn-outline" data-action="resendQuizAssignment" data-arg="${arg}">Remind unfinished</button>` : ""}`;
  return `<div class="quiz-assignment-detail-modal" role="dialog" aria-modal="true" aria-label="Homework assignment details">
    <header><div><span>${mode}</span><h2>${escapeHtml(assignment.title)}</h2>
    ${assignment.instructions ? `<p class="player-homework__instructions">${escapeHtml(assignment.instructions)}</p>` : ""}</div>
    <button class="modal-close" type="button" data-action="closeQuizAssignmentDetails" aria-label="Close">×</button></header>
    <div class="quiz-assignment-detail-body">
      <p>${escapeHtml(_quizAssignmentDueLabel(assignment.dueAt))}${verified ? ` · ${assignment.questionCount} questions${assignment.requiredScore ? ` · ${assignment.requiredScore}% required` : ""}` : ""}</p>
      <section><div class="quiz-assignment-section-head"><h3>Recipients</h3><span>${isDraft ? "Not sent" : stats}</span></div>
        <div class="quiz-assignment-recipient-list">${recipients.map((recipient) => `<article class="quiz-assignment-recipient${recipient.completedAt ? " is-complete" : ""}">
          <div><strong>${escapeHtml(recipient.name)}</strong>${isDraft ? "" : `<small>${escapeHtml(_quizAssignmentRecipientLabel(recipient, assignment))}</small>`}</div>
        </article>`).join("") || '<p class="coach-quiz-empty">No recipients selected yet.</p>'}</div>
      </section>
    </div>
    <footer><div>${controls}</div><button type="button" class="btn btn-danger" data-action="archiveQuizAssignment" data-arg="${arg}">${isDraft ? "Discard" : "Archive"}</button></footer>
  </div>`;
}
function openQuizAssignmentDetails(id, trigger) {
  const assignment = _quizAssignmentById(id);
  if (!assignment) return;
  let overlay = document.getElementById("quizAssignmentDetailsOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "quizAssignmentDetailsOverlay";
    overlay.className = "overlay quiz-assignment-overlay hidden";
    document.body.appendChild(overlay);
  }
  overlay.dataset.action = "closeQuizAssignmentDetailsOverlay";
  overlay.dataset.assignmentId = String(id);
  overlay.dataset.returnHost = trigger?.closest("#coachQuizSetupPage, #managedQuizHomework")?.id || "";
  overlay.innerHTML = _renderQuizAssignmentDetails(assignment);
  overlay.classList.remove("hidden");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "quizAssignmentDetailsOverlay",
      scrollElement: overlay.querySelector(".quiz-assignment-detail-modal"),
      blocking: true,
      initialFocus: overlay.querySelector("[data-action='closeQuizAssignmentDetails']") || overlay,
      returnFocus: trigger,
      onEscape: () => closeQuizAssignmentDetails(),
    });
  }
}
function closeQuizAssignmentDetails() {
  const overlay = document.getElementById("quizAssignmentDetailsOverlay");
  if (!overlay) return;
  const focusWasInside = overlay.contains(document.activeElement);
  const closed = typeof closeLayer === "function" && closeLayer(overlay);
  overlay.classList.add("hidden");
  if (closed && (focusWasInside || document.activeElement === document.body)) {
    const home = document.getElementById(overlay.dataset.returnHost)?.querySelector(".coach-quiz-homework");
    if (!home || home.contains(document.activeElement)) return;
    // Refresh replaces the Manage button. After archive, return to the same Homework section.
    const id = CSS.escape(overlay.dataset.assignmentId);
    const manage = home.querySelector(`[data-action="openQuizAssignmentDetails"][data-arg="${id}"]`);
    focusLayerElement(manage || home.querySelector('[data-action="refreshQuizAssignments"]'));
  }
}
function _openQuizAssignmentCopy(id, mode) {
  const assignment = _quizAssignmentById(id);
  if (!assignment) return;
  closeQuizAssignmentDetails();
  return openQuizAssignmentManager(_quizAssignmentSeed(assignment, mode), { manageAssignmentId: id });
}
function duplicateQuizAssignment(id) { return _openQuizAssignmentCopy(id, "duplicate"); }
function editQuizAssignmentDraft(id) { const assignment = _quizAssignmentById(id); if (!assignment || assignment.status !== "draft") return; closeQuizAssignmentDetails(); openQuizAssignmentManager(_quizAssignmentSeed(assignment, "edit")); }
function followUpQuizAssignment(id) { return _openQuizAssignmentCopy(id, "followup"); }
async function resendQuizAssignment(id, trigger) {
  const assignment = _quizAssignmentById(id);
  if (assignment?.verificationMode !== "verified") return;
  const unfinished = (assignment.recipients || []).filter((recipient) => !recipient.completedAt).length;
  if (!unfinished) return;
  const confirmed = typeof showConfirm === "function"
    ? await showConfirm(`Send a reminder to ${unfinished} unfinished player${unfinished === 1 ? "" : "s"}?`, {
        title: "Resend homework", returnFocus: trigger,
      })
    : true;
  if (!confirmed) return;
  try {
    const data = await _quizAssignmentRequest("/api/quiz-assignments", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resend", assignmentId: id }),
    });
    await refreshQuizAssignments({ quiet: true });
    closeQuizAssignmentDetails();
    showToast(data.recipients
      ? `Reminder queued for ${data.recipients} player${data.recipients === 1 ? "" : "s"}.`
      : "No players need a reminder now.", { type: "success" });
  } catch (err) {
    showToast(err?.message || "Homework reminder could not be sent.", { type: "warning" });
  }
}

async function archiveQuizAssignment(id, trigger) {
  const assignment = _quizAssignmentById(id);
  if (!assignment) return;
  const confirmed = typeof showConfirm === "function"
    ? await showConfirm(
        `Archive “${escapeHtml(assignment.title)}”? Players will no longer be able to open it, but their result history is retained.`,
        { title: "Archive homework", confirmText: "Archive", danger: true, returnFocus: trigger },
      )
    : true;
  if (!confirmed) return;
  try {
    await _quizAssignmentRequest("/api/quiz-assignments", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "archive", assignmentId: id }),
    });
    await refreshQuizAssignments({ quiet: true });
    closeQuizAssignmentDetails();
    showToast("Homework archived. Player history was preserved.", { type: "success" });
  } catch (err) {
    showToast(err?.message || "Homework could not be archived.", { type: "warning" });
  }
}

async function saveQuizAssignmentDraft(options = {}) {
  const draft = _quizAssignmentState.draft;
  // Do not start a second save while one payload is in flight. More
  // importantly, Send homework awaits this exact promise before it chooses its
  // idempotency key, so a late autosave response cannot replace that key.
  if (!draft || _quizAssignmentState.publishing) return null;
  if (_quizAssignmentState.autosaving) return _quizAssignmentState.draftSavePromise;
  if (!_quizAssignmentHasDraftContent(draft)) {
    if (!options.quiet) showToast("Add a title, source play, recipient, or question before saving a draft.", { type: "warning" });
    return null;
  }
  clearTimeout(_quizAssignmentState.autosaveTimer);
  _quizAssignmentState.autosaving = true;
  const requestAssignmentId = String(draft.assignmentId || "");
  let payload;
  try { payload = _quizAssignmentPayload(draft); } catch (error) {
    _quizAssignmentState.autosaving = false;
    if (!options.quiet) showToast(error.message, { type: "warning" });
    return null;
  }
  const work = (async () => {
    try {
      const data = await _quizAssignmentRequest("/api/quiz-assignments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save-draft", ...payload }) });
      // A save begun before Send may finish after it. Only apply its returned
      // draft identity if this is still the same open draft and no later
      // action has assigned a different publish/retry UUID.
      const canApplySaveResult = _quizAssignmentState.draft === draft
        && (!draft.assignmentId || draft.assignmentId === requestAssignmentId);
      if (canApplySaveResult) {
        draft.assignmentId = data.assignment?.id || draft.assignmentId;
        draft.status = "draft";
        draft.lastSavedAt = Date.now();
        _quizAssignmentState.lastDraftSaveAt = draft.lastSavedAt;
        // The server keeps its own immutable snapshot, but the open builder
        // stays editable. A saved draft is frozen only when reopened later.
        const status = document.getElementById("quizAssignmentReadyCount");
        if (status) {
          const health = getQuizAssignmentSourceHealth(draft);
          status.textContent = _quizAssignmentBuilderStatus(draft, _quizAssignmentSourceItems(draft).length, health.custom.valid);
        }
        if (!options.quiet) {
          _renderQuizAssignmentModal();
          showToast("Homework draft saved. It has not been sent to players.", { type: "success" });
        }
      }
      return data.assignment;
    } catch (err) {
      if (!options.quiet) showToast(err?.message || "Homework draft could not be saved.", { type: "warning" });
      return null;
    } finally {
      _quizAssignmentState.autosaving = false;
      if (_quizAssignmentState.draftSavePromise === work) _quizAssignmentState.draftSavePromise = null;
    }
  })();
  _quizAssignmentState.draftSavePromise = work;
  return work;
}

async function createQuizAssignment() {
  const draft = _quizAssignmentState.draft; if (!draft || _quizAssignmentState.publishing) return; const health = getQuizAssignmentSourceHealth(draft); if (!String(draft.title || "").trim()) { showToast("Give the homework a title before sending it.", { type: "warning" }); return; } if (!draft.recipientIds.size) { showToast("Choose at least one player before sending homework.", { type: "warning" }); return; } if (!health.ready) { showToast(health.issues[0] || "Fix the question health before sending homework.", { type: "warning" }); return; }
  clearTimeout(_quizAssignmentState.autosaveTimer);
  _quizAssignmentState.publishing = true;
  try {
    // If a quiet autosave began while this draft was still anonymous, use its
    // completed server ID before publishing. That serializes the two requests
    // and avoids both a stale response overwrite and a second assignment after
    // a lost publish response.
    if (_quizAssignmentState.draftSavePromise) await _quizAssignmentState.draftSavePromise;
    if (_quizAssignmentState.draft !== draft) return;
    const currentHealth = getQuizAssignmentSourceHealth(draft);
    if (!String(draft.title || "").trim() || !draft.recipientIds.size || !currentHealth.ready) {
      showToast(currentHealth.issues[0] || "Homework changed before it could be sent. Review it and try again.", { type: "warning" });
      return;
    }
    const post = (body) => _quizAssignmentRequest("/api/quiz-assignments", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const payload = _quizAssignmentPayload(draft);
    const preview = await post({ action: "preview", ...payload });
    const verified = preview.verificationMode === "verified";
    const modeCopy = verified
      ? `${preview.questionCount} server-scored questions. ${payload.requiredScore ? `Players must score ${payload.requiredScore}% to complete it.` : "Submitting all answers completes it."}`
      : "Players can practice and coaches can see practice receipts. A score target and completion reminders are available with verified questions.";
    const confirmed = await showConfirm(
      `${payload.title} will go to ${payload.recipientIds.length} player${payload.recipientIds.length === 1 ? "" : "s"}. ${modeCopy}`,
      { title: verified ? "Send verified homework?" : "Send practice only?", confirmText: verified ? "Send homework" : "Send practice" },
    );
    if (!confirmed || _quizAssignmentState.draft !== draft) return;
    // Retry the same immutable payload with the same persistent assignment ID.
    if (!draft.assignmentId) draft.assignmentId = crypto.randomUUID();
    const data = await post({
      action: "publish", ...payload, assignmentId: draft.assignmentId, expectedVerificationMode: preview.verificationMode,
    });
    closeQuizAssignmentManager();
    await refreshQuizAssignments({ quiet: true });
    const label = verified ? "Homework" : "Practice";
    const delivery = `assigned to ${data.recipients} player${data.recipients === 1 ? "" : "s"}.`;
    showToast(`${label} ${delivery}`, { type: "success" });
  } catch (err) {
    showToast(err?.message || "Homework could not be sent.", { type: "warning" });
  } finally {
    _quizAssignmentState.publishing = false;
  }
}
function closePlayerQuizAssignmentDetails() {
  const overlay = document.getElementById("playerQuizAssignmentDetails");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer(overlay);
  overlay.remove();
}

async function openPlayerQuizAssignmentDetails(id, { isCurrent = () => true } = {}) {
  const data = await refreshQuizAssignments({ quiet: true });
  if (!isCurrent()) return false;
  const assignment = data?.role === "player" ? _quizAssignmentById(id) : null;
  if (!assignment) {
    showToast(data ? "This homework is no longer available." : "Homework could not be checked. Try again when you’re online.", { type: "warning" });
    return false;
  }
  closePlayerQuizAssignmentDetails();
  const status = _quizAssignmentPlayerStatus(assignment);
  const verified = assignment.verificationMode === "verified";
  const caption = verified
    ? (assignment.requiredScore ? `${assignment.requiredScore}% to complete` : "Submit all answers to complete")
    : "Practice only";
  const start = verified ? (assignment.recipient?.startedAt ? "Start or resume quiz" : "Start quiz") : "Start practice";
  const overlay = document.createElement("div");
  overlay.id = "playerQuizAssignmentDetails";
  overlay.className = "overlay quiz-assignment-overlay";
  overlay.innerHTML = `<div class="quiz-assignment-detail-modal" role="dialog" aria-modal="true" aria-labelledby="playerHomeworkTitle">
    <header><div><span>${verified ? "Verified homework" : "Coach practice"}</span><h2 id="playerHomeworkTitle">${escapeHtml(assignment.title)}</h2></div>
      <button class="modal-close" type="button" aria-label="Close homework">×</button>
    </header>
    <div class="quiz-assignment-detail-body">
      <p><strong>${escapeHtml(status.label)}</strong> · ${escapeHtml(_quizAssignmentDueLabel(assignment.dueAt))}</p>
      <p>${escapeHtml(caption)}${verified ? ` · ${assignment.questionCount} questions` : ""}</p>
      ${assignment.instructions ? `<p class="player-homework__instructions">${escapeHtml(assignment.instructions)}</p>` : ""}
    </div>
    ${assignment.recipient?.completedAt ? "" : `<footer><button class="btn btn-primary" type="button" data-action="startPlayerQuizAssignment" data-arg="${escapeAttr(assignment.id)}">${start}</button></footer>`}
  </div>`;
  const close = overlay.querySelector(".modal-close");
  close.addEventListener("click", closePlayerQuizAssignmentDetails);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) closePlayerQuizAssignmentDetails(); });
  document.body.appendChild(overlay);
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: overlay.id, scrollElement: overlay.querySelector(".quiz-assignment-detail-modal"),
      blocking: true, initialFocus: close, onEscape: closePlayerQuizAssignmentDetails,
    });
  } else {
    close.focus();
  }
  return true;
}

async function startPlayerQuizAssignment(id) {
  const data = await refreshQuizAssignments({ quiet: true });
  const assignment = data?.role === "player" ? _quizAssignmentById(id) : null;
  if (!assignment) {
    showToast(data ? "This homework is no longer available." : "Homework could not be checked. Try again when you’re online.", { type: "warning" });
    return false;
  }
  if (assignment.verificationMode === "verified") {
    closePlayerQuizAssignmentDetails();
    openPlayerQuizHub();
    return startAuthoritativePlayerQuiz(assignment.id);
  }
  const items = assignment.items || [];
  const customItems = (assignment.customQuestions || []).map((customQuestion, index) => ({
    play: { _id: `assignment-custom-${assignment.id}-${index}`, play: "Coach question" },
    scriptIndex: items.length + index,
    customQuestion,
  }));
  if (!items.length && !customItems.length) {
    showToast("There are no questions available in this practice.", { type: "warning" });
    return false;
  }
  try {
    await _quizAssignmentRequest("/api/quiz-assignments", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "record-open", assignmentId: assignment.id }),
    });
  } catch (error) {
    showToast(error.message, { type: "warning" });
    return false;
  }
  closePlayerQuizAssignmentDetails();
  openPlayerQuizHub();
  return startScriptQuiz({
    items: [...items, ...customItems], sourceType: "assignment", sourceId: assignment.id, assignmentId: assignment.id,
    title: assignment.title, positionKey: assignment.positionKey || "", positionMode: assignment.positionKey ? "manual" : "primary",
    mode: assignment.quizMode || "quick", questionTypes: assignment.questionTypes || [],
  });
}

async function recordQuizAssignmentAttempt(assignmentId) {
  const data = await _quizAssignmentRequest("/api/quiz-assignments", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "record-practice", assignmentId }),
  });
  void refreshQuizAssignments({ quiet: true });
  return data?.result || null;
}

runWhenDomReady(() => { setTimeout(() => refreshQuizAssignments({ quiet: true }), 600); });
