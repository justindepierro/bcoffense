/* Bulletin Board authoring. Drafts and unresolved saves belong to one account and season. */
"use strict";

const _streamComposer = {
  view: null,
  generation: 0,
  memory: new Map(),
  sends: new Map(),
};
const TEAM_STREAM_BODY_LIMIT = 2000;
const TEAM_STREAM_PLAY_LIMIT = 8;
const TEAM_STREAM_MENTION_LIMIT = 12;
const TEAM_STREAM_AUDIENCE_GROUP_LIMIT = 12;
const TEAM_STREAM_SHARE_SOURCE_LIMIT = 256;
const TEAM_STREAM_POST_TEMPLATES = {
  "game-day": {
    body: "Game-day details\n\nOpponent and kickoff\n\nArrival and check-in\n\nUniform and gear\n\nTeam reminders",
    event: { kind: "game", title: "Game day" },
  },
  "film-review": {
    body: "Film review\n\nWatch the clips and review the assigned plays. Bring one takeaway and one question to our next meeting.",
    playReview: { source: "plays", dueDate: "" },
  },
  "practice-reminder": {
    body: "Practice reminder\n\nBring the required gear and be ready at the listed start time. Ask below if you need anything clarified.",
    event: { kind: "practice", title: "Team practice" },
  },
};
const TEAM_STREAM_EVENT_FIELDS = ["kind", "title", "date", "startTime", "endDate", "endTime", "timeZone", "location", "practiceId"];
const TEAM_STREAM_EVENT_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "UTC"];

function _streamComposerOwner() {
  if (typeof canPublishTeamStream !== "function" || !canPublishTeamStream()) return null;
  const user = getCurrentAuthUser();
  const actor = String(user?.d1UserId || user?.username || "");
  const teamId = String(user?.teamId || "");
  const workspaceTeam = window.workspaceScope?.origin?.teamId;
  if (!actor || !teamId || (workspaceTeam && workspaceTeam !== teamId)) return null;
  return { actor, teamId, authorName: user.label || user.displayName || user.username || "Coach" };
}

function _streamComposerKey(owner, seasonId, postId, eventOnly = false) {
  const scope = [owner.teamId, owner.actor, seasonId];
  if (postId) scope.push(postId);
  if (eventOnly) scope.push("event");
  return `bcoffense:team-stream-composer:${JSON.stringify(scope)}`;
}

function _streamComposerCopyKey(owner, seasonId) {
  return _streamComposerKey(owner, seasonId, "calendar-copy");
}

function _streamComposerCalendarKey(owner, seasonId) {
  return _streamComposerKey(owner, seasonId, "calendar-new");
}

function _streamComposerCalendarDraftState(record) {
  if (record.pending) return "pending";
  if (record.calendarDraft) return "draft";
  const { body, plays, mentions, tags, tutorials, attachments, postToBulletin, notifyTeam, requiresAcknowledgment, playReview, poll, event } = record.draft;
  // Older drafts can contain an untouched event and the audience carried from the previous entry.
  const hasDetails = event && (event.kind !== "practice" || event.title || event.dateOnly || event.startTime ||
    event.endDate || event.endTime || event.location || event.practiceId);
  return body || plays.length || mentions.length || tags?.length || tutorials?.length || attachments?.length || postToBulletin || notifyTeam ||
    requiresAcknowledgment || playReview || poll || hasDetails ? "draft" : "";
}

function getTeamCalendarComposerDraftState(seasonId) {
  const owner = _streamComposerOwner();
  if (!owner || (seasonId !== null && typeof seasonId !== "string")) return "";
  return _streamComposerCalendarDraftState(_streamComposerRead(_streamComposerCalendarKey(owner, seasonId)));
}

function _streamComposerCalendarOnly(view) {
  const { draft, pending } = view.record;
  return view.calendarEntry && (pending ? pending.payload.postToBulletin === false : draft.postToBulletin !== true);
}

function _streamComposerBlank() {
  return { draft: { body: "", plays: [], mentions: [], tags: [], notifyTeam: false }, pending: null };
}

function _streamComposerRead(key) {
  if (_streamComposer.memory.has(key)) return _streamComposer.memory.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (typeof saved?.draft?.body === "string" && Array.isArray(saved.draft.plays) && Array.isArray(saved.draft.mentions)) {
      return saved;
    }
  } catch (_) { /* The editor can still hold the draft in memory. */ }
  return _streamComposerBlank();
}

function _streamComposerWrite(key, record) {
  try {
    localStorage.setItem(key, JSON.stringify(record));
    _streamComposer.memory.delete(key);
    return true;
  } catch (_) {
    _streamComposer.memory.set(key, record);
    return false;
  }
}

function _streamComposerClearEdit(key) {
  try {
    localStorage.removeItem(key);
    _streamComposer.memory.delete(key);
  } catch (_) {
    _streamComposer.memory.set(key, _streamComposerBlank());
  }
}

function _streamComposerSameOwner(owner, generation) {
  if (_streamComposer.generation !== generation) return false;
  const current = _streamComposerOwner();
  return current?.actor === owner.actor && current?.teamId === owner.teamId;
}

function _streamComposerIsOpen(view) {
  return view === _streamComposer.view && !view.els.overlay.hidden && _streamComposerSameOwner(view.owner, view.generation);
}

function _streamComposerElements() {
  return {
    overlay: document.getElementById("teamStreamComposerOverlay"),
    title: document.getElementById("teamStreamComposerTitle"),
    body: document.getElementById("teamStreamComposerBody"),
    share: document.getElementById("teamStreamComposerShare"),
    editRecovery: document.getElementById("teamStreamComposerEditRecovery"),
    text: document.getElementById("teamStreamComposerText"),
    format: document.getElementById("teamStreamComposerFormat"),
    emoji: document.getElementById("teamStreamComposerEmoji"),
    mentions: document.getElementById("teamStreamComposerMentions"),
    tutorials: document.getElementById("teamStreamComposerTutorials"),
    attachments: document.getElementById("teamStreamComposerAttachments"),
    event: document.getElementById("teamStreamComposerEvent"),
    schedule: document.getElementById("teamStreamComposerSchedule"),
    scheduleToggle: document.getElementById("teamStreamComposerScheduleToggle"),
    playReview: document.getElementById("teamStreamComposerPlayReview"),
    poll: document.getElementById("teamStreamComposerPoll"),
    eventAlert: document.getElementById("teamStreamEventAlert"),
    eventActions: document.getElementById("teamStreamComposerEventActions"),
    eventCancel: document.getElementById("teamStreamComposerCancelEvent"),
    discardDraft: document.getElementById("teamStreamComposerDiscardDraft"),
    search: document.getElementById("teamStreamComposerPlaySearch"),
    catalog: document.getElementById("teamStreamComposerCatalog"),
    selected: document.getElementById("teamStreamComposerSelected"),
    notifyTeam: document.getElementById("teamStreamComposerNotifyTeam"),
    notifyTeamLabel: document.getElementById("teamStreamComposerNotifyTeamLabel"),
    requireAcknowledgment: document.getElementById("teamStreamComposerRequireAcknowledgment"),
    status: document.getElementById("teamStreamComposerStatus"),
    audience: document.getElementById("teamStreamComposerAudience"),
    receipt: document.getElementById("teamStreamComposerReceipt"),
    publish: document.getElementById("teamStreamComposerPublish"),
    addAnother: document.getElementById("teamStreamComposerAddAnother"),
  };
}

function openTeamStreamPostEditor(id, trigger) {
  if (!id) return false;
  const options = trigger?.closest(".team-stream-post-menu");
  const returnTo = options?.querySelector(".team-stream-post-menu-trigger");
  return openTeamStreamComposer("edit", returnTo || trigger, null, id);
}

function openTeamStreamEventEditor(id, trigger) {
  if (!id) return false;
  return openTeamStreamComposer("edit", trigger, null, id, { eventOnly: true, selectDate: Boolean(trigger?.closest("#teamCalendarEventDetail")) });
}

function openTeamStreamEventComposer(trigger, date = "", { selectDate = true } = {}) {
  return openTeamStreamComposer("home", trigger, null, "", { eventDate: date, selectDate });
}

function openTeamStreamEventCopy(trigger, seasonId, draft, sourceId) {
  return openTeamStreamComposer("home", trigger, null, "", { eventCopy: { seasonId, draft, sourceId }, selectDate: true });
}

function openTeamStreamTemplate(templateKey, trigger, origin = "feed") {
  if (!Object.hasOwn(TEAM_STREAM_POST_TEMPLATES, templateKey)) return false;
  return openTeamStreamComposer(origin, trigger, null, "", { starter: { id: templateKey, templateKey } });
}

function duplicateTeamStreamPost(postId, trigger) {
  if (!postId || !_streamComposerOwner()) return false;
  const menu = trigger instanceof Element ? _getMenuWrapFromEventTarget(trigger) : null;
  const returnTo = menu?.querySelector(".team-stream-post-menu-trigger");
  if (menu) closeAnchoredMenu(menu, { returnFocus: false });
  return openTeamStreamComposer(_teamStreamBoardVisible() ? "feed" : "home", returnTo || trigger, null, "", {
    starter: { id: `duplicate:${postId}`, postId },
  });
}

function openTeamStreamComposer(argOrElement, triggerElement, shareSource = null, editPostId = null, options = {}) {
  const owner = _streamComposerOwner();
  const els = _streamComposerElements();
  if (!owner || Object.values(els).some((element) => !element)) return false;
  if (_streamComposer.view && _streamComposerIsOpen(_streamComposer.view)) return true;
  const trigger = argOrElement instanceof HTMLElement ? argOrElement : triggerElement;
  const view = {
    owner, els, generation: _streamComposer.generation,
    origin: argOrElement === "feed" ? "feed" : "editor",
    key: null, revision: null, seasonId: null, record: _streamComposerBlank(),
    catalog: null, emptyCatalog: null, mentionChoices: [], mentionToken: null, mentionIndex: -1,
    requests: {}, timers: {}, sequence: 0, catalogVersion: 0,
    catalogError: "", status: "", receipt: null, waiting: false, composing: false,
    share: shareSource ? { source: shareSource, loading: true } : null,
    starter: options.starter || null,
    edit: editPostId ? { postId: editPostId, baseline: null, conflict: false, eventOnly: options.eventOnly === true } : null,
    eventLaunch: options.eventDate,
    eventCopy: options.eventCopy,
    calendarEntry: options.eventDate !== undefined || Boolean(options.eventCopy),
    selectDate: options.selectDate === true,
  };
  const audience = els.audience;
  view.audienceForm = {
    kind: audience.querySelector("select"),
    label: audience.querySelector("label"),
    locked: audience.querySelector("[data-stream-audience-locked]"),
    fields: audience.querySelector("[data-stream-audience-groups]"),
    choices: audience.querySelector("[data-stream-audience-choices]"),
    refresh: audience.querySelector("[data-stream-audience-refresh]"),
    confirm: audience.querySelector("[data-stream-audience-confirm]"),
    status: audience.querySelector("[role=status]"),
  };
  if (!view.edit || view.edit.eventOnly) {
    const fields = els.event.querySelector("fieldset");
    view.eventForm = {
      fields, inputs: fields.elements, games: [],
      add: els.event.querySelector("[data-stream-event-action=add]"),
      range: fields.querySelectorAll("[data-stream-event-range]"),
      times: fields.querySelectorAll("[data-stream-event-time]"),
      practice: fields.querySelector("[data-stream-event-source=practice]"),
      game: fields.querySelector("[data-stream-event-source=game]"),
      status: fields.querySelector("[role=status]"),
      startLabel: document.getElementById("teamStreamComposerEventStartLabel"),
    };
    fields.elements.practiceSearch.value = "";
    fields.elements.scheduledGame.value = "";
  }
  if (!view.edit?.eventOnly) {
    const fields = els.playReview.querySelector("fieldset");
    view.reviewForm = { fields, inputs: fields.elements,
      toggle: els.playReview.querySelector("[data-team-stream-assign-review]"),
      practice: fields.querySelector("[data-stream-review-practice]"),
      status: fields.querySelector("[data-stream-review-status]"),
    };
    fields.elements.practiceSearch.value = "";
  }
  if (!view.edit) {
    const fields = els.poll.querySelector("fieldset");
    view.pollForm = { fields, inputs: fields.elements, choices: Array.from(fields.querySelectorAll("[data-stream-poll-choice]")),
      toggle: els.poll.querySelector("[data-team-stream-add-poll]"), status: fields.querySelector("[data-stream-poll-status]"),
    };
    if (!view.calendarEntry && getCurrentAuthUser()?.d1UserId) {
      const scheduleFields = els.schedule.querySelector("fieldset");
      view.scheduleForm = {
        fields: scheduleFields, inputs: scheduleFields.elements,
        toggle: els.scheduleToggle,
        alerts: scheduleFields.querySelector("[data-stream-schedule-alerts]"),
        audience: scheduleFields.querySelector("[data-stream-schedule-audience]"),
        when: scheduleFields.querySelector("[data-stream-schedule-when]"),
        status: document.getElementById("teamStreamComposerScheduleStatus"),
      };
    }
  }
  _streamComposer.view = view;
  els.overlay.hidden = false;
  els.overlay.removeAttribute("inert");
  els.overlay.setAttribute("aria-hidden", "false");
  els.overlay.classList.add("visible");
  els.overlay.toggleAttribute("data-editing-event", view.edit?.eventOnly === true);
  els.overlay.toggleAttribute("data-calendar-entry", view.calendarEntry);
  if (view.calendarEntry) els.share.after(els.event);
  els.title.textContent = view.edit?.eventOnly ? "Edit event" : view.edit ? "Edit post" : view.calendarEntry ? "New event" : "New team post";
  view.launchCard = view.edit?.eventOnly && trigger instanceof Element ? trigger.closest("[data-team-stream-post]") : null;
  if (view.edit && !view.edit.eventOnly && trigger instanceof HTMLElement && trigger.matches(".team-stream-post-menu-trigger")) {
    view.postLauncher = { button: trigger, card: trigger.closest("[data-team-stream-post]") };
  }
  els.text.value = "";
  els.search.value = "";
  els.emoji.innerHTML = _teamStreamEmojiHtml(els.text.id);
  view.tutorialPicker = _teamStreamTutorialPicker(els.tutorials, {
    id: "teamStreamPostTutorialPicker",
    getSeason: () => view.seasonId,
    isActive: () => _streamComposerCanEdit(view),
    readVersion: () => ++view.sequence,
    onCatalog: (data, sequence) => Boolean(_streamComposerAcceptRelease(view, data, sequence)),
    onChange: (tutorials) => _streamComposerCanEdit(view) && _streamComposerSave(view, { ...view.record.draft, tutorials }),
  });
  _streamComposerWire(view);
  _streamComposerRender(view);
  openLayer(els.overlay, {
    id: els.overlay.id, exclusive: false, safeArea: true,
    scrollElement: els.body,
    fitVisualViewport: true,
    initialFocus: shareSource ? "#teamStreamComposerShare" : "[data-action=closeTeamStreamComposer]",
    returnFocus: trigger instanceof HTMLElement ? trigger : undefined,
    onEscape: () => {
      if (_teamPostFormatCloseMenu(view) || _teamStreamCloseEmojiPicker(els.emoji) || view.tutorialPicker.close(true)) return;
      if (view.mentionToken) {
        _streamComposerClearMentions(view);
        _streamComposerRenderMentions(view);
      } else closeTeamStreamComposer();
    },
  });
  if (view.edit) void _streamComposerLoadEdit(view);
  else if (view.share) void _streamComposerLoadShare(view);
  else void _streamComposerLoadCatalog(view);
  return true;
}

function closeTeamStreamComposer({ returnFocus = true } = {}) {
  const view = _streamComposer.view;
  if (!view) return;
  _streamComposer.view = null;
  Object.values(view.requests).forEach((request) => request.abort());
  Object.values(view.timers).forEach(clearTimeout);
  view.listeners?.abort();
  view.tutorialPicker.dispose();
  view.els.tutorials.hidden = true;
  _streamComposerResetAttachments(view);
  view.els.attachments.hidden = true;
  view.els.attachments.replaceChildren();
  const { overlay, text, search, share, mentions, selected, catalog, status, receipt } = view.els;
  closeLayer(overlay.id, { returnFocus });
  overlay.classList.remove("visible");
  overlay.hidden = true;
  overlay.setAttribute("inert", "");
  overlay.setAttribute("aria-hidden", "true");
  overlay.removeAttribute("aria-busy");
  overlay.removeAttribute("data-editing-event");
  overlay.removeAttribute("data-editing-event-notes");
  overlay.removeAttribute("data-calendar-entry");
  overlay.removeAttribute("data-calendar-only");
  if (view.calendarEntry) view.els.attachments.after(view.els.event);
  view.els.eventActions.hidden = true;
  view.els.eventCancel.hidden = true;
  view.els.eventAlert.hidden = true;
  view.els.discardDraft.hidden = true;
  if (returnFocus) _streamComposerFocusEventCard(view.launchCard);
  // A feed refresh can replace the menu button while preserving its post card.
  const postLauncher = view.postLauncher;
  if (returnFocus && postLauncher && !postLauncher.button.isConnected && postLauncher.card?.isConnected &&
      !hasBlockingAppLayer() && _streamComposerSameOwner(view.owner, view.generation)) {
    const launcher = postLauncher.card.querySelector(".team-stream-post-menu-trigger");
    if (launcher?.getClientRects().length) focusLayerElement(launcher);
  }
  text.value = "";
  search.value = "";
  view.els.event.hidden = true;
  view.els.poll.hidden = true;
  view.els.schedule.hidden = true;
  view.els.scheduleToggle.hidden = true;
  if (view.eventForm) {
    const { fields, inputs, status: eventStatus } = view.eventForm;
    fields.hidden = true;
    for (const name of TEAM_STREAM_EVENT_FIELDS) if (name !== "kind") inputs[name].value = "";
    inputs.dateOnly.checked = false;
    inputs.practiceSearch.value = "";
    for (const select of [inputs.scheduledGame, inputs.practiceId]) {
      select.replaceChildren();
      delete select._teamStreamOptions;
    }
    inputs.timeZone.list?.replaceChildren();
    eventStatus.textContent = "";
  }
  share.hidden = true;
  [share, mentions, selected, catalog, status, receipt].forEach((element) => element.replaceChildren());
  mentions._teamStreamHtml = null;
  if (view.eventCopy) refreshTeamCalendarCopy(returnFocus);
  else if (view.calendarEntry) renderTeamCalendarPending();
}

function _streamComposerWire(view) {
  const { text, search, notifyTeam, requireAcknowledgment, share } = view.els;
  text.setAttribute("aria-controls", "teamStreamComposerMentions");
  text.setAttribute("aria-autocomplete", "list");
  view.listeners = new AbortController();
  const options = { signal: view.listeners.signal };
  _teamPostFormatWire(view, options);
  _streamComposerWireAttachments(view, options);
  if (view.eventForm) _streamComposerWireEvent(view, options);
  if (view.reviewForm) _streamComposerWirePlayReview(view, options);
  if (view.pollForm) _streamComposerWirePoll(view, options);
  if (view.scheduleForm) _streamComposerWireSchedule(view, options);
  if (!view.edit) _streamComposerWireAudience(view, options);
  if (view.edit?.eventOnly) {
    view.els.eventCancel.addEventListener("click", () => void _streamComposerConfirmEventCancel(view), options);
    view.els.eventActions.addEventListener("click", (event) => {
      const action = event.target.closest("[data-event-edit-action]")?.dataset.eventEditAction;
      if (action === "event-reschedule") _streamComposerSaveEdit(view, action);
      if (action === "event-postpone" || action === "event-remove") void _streamComposerConfirmEventChange(view, action);
    }, options);
  }
  notifyTeam.addEventListener("change", () => {
    if (_streamComposerCanEdit(view)) _streamComposerSave(view, { ...view.record.draft, notifyTeam: notifyTeam.checked });
  }, options);
  requireAcknowledgment.addEventListener("change", () => {
    if (_streamComposerCanEdit(view)) _streamComposerSave(view, {
      ...view.record.draft, requiresAcknowledgment: requireAcknowledgment.checked,
    });
  }, options);
  view.els.addAnother.addEventListener("click", () => void _streamComposerPublish({ addAnother: true }), options);
  view.els.discardDraft.addEventListener("click", () => void _streamComposerDiscardCalendarDraft(view), options);
  share.addEventListener("change", (event) => {
    const input = event.target.closest("[data-stream-share-pick]");
    const selected = view.share?.selected;
    if (!input || !selected || !_streamComposerIsOpen(view)) return;
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    _streamComposerSyncSharePicks(view);
  }, options);
  text.addEventListener("compositionstart", () => { view.composing = true; }, options);
  text.addEventListener("compositionend", () => {
    view.composing = false;
    _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("input", () => {
    if (!_streamComposerCanEdit(view)) return;
    _streamComposerChangeText(view, text.value);
    _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("click", () => _streamComposerSearchMentions(view), options);
  text.addEventListener("keyup", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("keydown", (event) => {
    if (view.composing || event.isComposing || event.keyCode === 229) return;
    _streamComposerMentionKey(view, event);
    if (event.defaultPrevented || event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat && !view.els.publish.disabled && !view.els.publish.hidden) void publishTeamStreamPost();
  }, options);
  search.addEventListener("input", () => {
    clearTimeout(view.timers.catalog);
    view.requests.catalog?.abort();
    view.catalogLoading = true;
    _streamComposerRenderCatalog(view);
    view.timers.catalog = setTimeout(() => void _streamComposerLoadCatalog(view), 160);
  }, options);
}

function _streamComposerCanEdit(view, { allowCanceled = false } = {}) {
  return view && _streamComposerIsOpen(view) && view.key && !view.share && !view.starter && !view.record.pending && !view.waiting &&
    !view.requests.edit && !view.edit?.conflict && !view.edit?.seasonChanged && (allowCanceled || !view.edit?.canceled) && !view.confirming && !view.copySeasonChanged;
}

function _streamComposerWireAudience(view, options) {
  const { kind, choices, confirm, refresh } = view.audienceForm;
  kind.addEventListener("change", () => {
    if (!_streamComposerCanEdit(view)) return;
    const audience = kind.value === "team" ? undefined : { kind: kind.value };
    if (kind.value === "groups") audience.groupIds = [];
    const draft = view.record.draft;
    _streamComposerSave(view, { ...draft, audience, reviewAudience: false,
      notifyTeam: kind.value !== "staff" && draft.notifyTeam === true });
  }, options);
  choices.addEventListener("change", (event) => {
    const item = event.target.closest("[data-stream-audience-choice]");
    if (!item || !_streamComposerCanEdit(view) || !view.audienceDirectory) return;
    const { draft } = view.record;
    const { audience } = draft;
    if (audience?.kind !== "groups") return;
    const selected = new Set(audience.groupIds);
    if (item.checked && selected.size < TEAM_STREAM_AUDIENCE_GROUP_LIMIT) selected.add(item.value);
    else selected.delete(item.value);
    const reviewAudience = draft.reviewAudience || _streamComposerAudienceNeedsReview(view);
    _streamComposerSave(view, { ...draft, reviewAudience,
      audience: { kind: "groups", groupIds: [...selected].sort(), revision: reviewAudience ? audience.revision : view.audienceDirectory.revision } });
  }, options);
  confirm.addEventListener("click", () => {
    if (!_streamComposerCanEdit(view) || !_streamComposerAudienceNeedsReview(view)) return;
    const { draft } = view.record;
    const { groups, revision } = view.audienceDirectory;
    const groupIds = draft.audience.groupIds.filter((id) => groups.has(id));
    if (_streamComposerSave(view, { ...draft, reviewAudience: false, audience: { kind: "groups", groupIds, revision } })) {
      view.audienceForm.kind.focus({ preventScroll: true });
    }
  }, options);
  refresh.addEventListener("click", () => void _streamComposerLoadAudience(view), options);
}

async function _streamComposerLoadAudience(view) {
  if (!_streamComposerCanEdit(view) || view.requests.audience || view.record.draft.audience?.kind !== "groups") return;
  const seasonId = view.seasonId;
  const controller = new AbortController();
  view.requests.audience = controller;
  view.audienceError = "";
  _streamComposerRenderAudience(view);
  try {
    const data = await _teamStreamReadTags(seasonId, { kind: "group" }, controller);
    if (!_streamComposerIsOpen(view) || view.requests.audience !== controller || view.seasonId !== seasonId) return;
    const groups = new Map(data.tags.filter((group) => group.kind === "group" && group.memberCount > 0)
      .map((group) => [group.id, group]));
    view.audienceDirectory = { groups, revision: data.revision };
  } catch (error) {
    if (view.requests.audience === controller) view.audienceError = error.name === "AbortError"
      ? "Loading groups took too long. Try again." : error.message || "Couldn’t load roster groups.";
  } finally {
    if (view.requests.audience === controller) {
      delete view.requests.audience;
      if (_streamComposerIsOpen(view)) _streamComposerRenderControls(view);
    }
  }
}

function _streamComposerAudienceNeedsReview(view) {
  const { audience, reviewAudience } = view.record.draft;
  const directory = view.audienceDirectory;
  return Boolean(directory && audience?.kind === "groups" && audience.groupIds?.length &&
    (reviewAudience || audience.revision !== directory.revision || audience.groupIds.some((id) => !directory.groups.has(id))));
}

function _streamComposerAudienceConflict(view) {
  if (_streamComposerCalendarOnly(view)) return false;
  const { draft } = view.record;
  const audience = view.edit ? view.edit.audience : draft.audience;
  return audience?.kind === "staff" && (draft.requiresAcknowledgment || draft.playReview || draft.poll);
}

function _streamComposerReadAudience(view) {
  if (_streamComposerAudienceConflict(view)) return null;
  const { audience } = view.record.draft;
  if (view.edit || !audience) return {};
  if (audience.kind === "staff") return { audience: { kind: "staff" } };
  if (audience.kind !== "groups" || !audience.groupIds?.length || !view.audienceDirectory || view.requests.audience ||
      audience.groupIds.length > TEAM_STREAM_AUDIENCE_GROUP_LIMIT || view.audienceError || _streamComposerAudienceNeedsReview(view)) return null;
  return { audience: { kind: "groups", groupIds: audience.groupIds, revision: view.audienceDirectory.revision } };
}

function _streamComposerAudienceDisplay(view) {
  if (view.edit) return view.edit.audience;
  if (view.record.pending) return view.record.pending.audience;
  const { audience } = view.record.draft;
  if (audience?.kind !== "groups") return audience;
  const directory = view.audienceDirectory;
  return { kind: "groups", groups: (audience.groupIds || []).map((id) => directory?.groups.get(id)).filter(Boolean)
    .map(({ id, label }) => ({ id, label })) };
}

function _streamComposerWireSchedule(view, options) {
  const { body } = view.els;
  const { toggle, fields, inputs } = view.scheduleForm;
  toggle.addEventListener("click", () => {
    if (!_streamComposerCanEdit(view)) return;
    const { draft } = view.record;
    const schedule = draft.schedule ? null : { date: "", time: "",
      timeZone: view.teamTimeZone || draft.event?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
    const scroll = body.scrollTop;
    if (!_streamComposerSave(view, { ...draft, schedule })) return;
    if (schedule) {
      view.scheduleForm.previousScroll = scroll;
      fields.focus({ preventScroll: true });
      body.scrollTop += fields.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
    } else {
      body.scrollTop = view.scheduleForm.previousScroll || 0;
    }
  }, options);
  fields.addEventListener("change", () => {
    if (!_streamComposerCanEdit(view) || !view.record.draft.schedule) return;
    const schedule = { date: inputs.date.value, time: inputs.time.value, timeZone: inputs.timeZone.value };
    _streamComposerSave(view, { ...view.record.draft, schedule });
  }, options);
}

function _streamComposerScheduleFormatter(timeZone) {
  if (typeof timeZone !== "string" || timeZone.length > 64 ||
      !/^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/.test(timeZone)) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone, calendar: "iso8601", numberingSystem: "latn", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  } catch (_) { return null; }
}

function _streamComposerScheduleParts(formatter, milliseconds) {
  const { year, month, day, hour, minute, second } = Object.fromEntries(
    formatter.formatToParts(milliseconds).map(({ type, value }) => [type, value]),
  );
  return { date: `${year.padStart(4, "0")}-${month}-${day}`, time: `${hour}:${minute}`, second };
}

function teamStreamScheduleWallTime(timestamp, timeZone) {
  const formatter = _streamComposerScheduleFormatter(timeZone);
  if (!formatter || !Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 8_640_000_000_000) return null;
  const { date, time } = _streamComposerScheduleParts(formatter, timestamp * 1000);
  return { date, time };
}

function teamStreamScheduleTimestamp(date, time, timeZone) {
  const formatter = _streamComposerScheduleFormatter(timeZone);
  if (!formatter || !_streamComposerEventDate(date) || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) return null;
  const localAsUtc = (milliseconds) => {
    const { date: day, time: clock, second } = _streamComposerScheduleParts(formatter, milliseconds);
    return Date.parse(`${day}T${clock}:${second}Z`);
  };
  const wallTime = Date.parse(`${date}T${time}:00Z`);
  const candidates = [];
  // Match event scheduling: round-trip both sides of an offset change and use
  // the first occurrence when clocks repeat a wall time.
  for (const hours of [-36, 0, 36]) {
    const sample = wallTime + hours * 3_600_000;
    const candidate = wallTime - (localAsUtc(sample) - sample);
    if (Number.isFinite(candidate) && localAsUtc(candidate) === wallTime) candidates.push(candidate);
  }
  return candidates.length ? Math.min(...candidates) / 1000 : null;
}

function teamStreamScheduleTimeZones(...preferred) {
  const typical = [Intl.DateTimeFormat().resolvedOptions().timeZone, ...TEAM_STREAM_EVENT_ZONES];
  const leading = [...preferred, ...typical].filter((zone) => _streamComposerScheduleFormatter(zone));
  return [...new Set([...leading, ...(Intl.supportedValuesOf?.("timeZone") || [])])];
}

function teamStreamScheduleDateLabel(timestamp, timeZone) {
  if (!Number.isSafeInteger(timestamp)) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short",
    }).format(timestamp * 1000);
  } catch (_) { return ""; }
}

function _streamComposerReadSchedule(schedule, poll) {
  if (!schedule || !schedule.date || !schedule.time || !schedule.timeZone) return {};
  const { date, time, timeZone } = schedule;
  const publishAt = teamStreamScheduleTimestamp(date, time, timeZone);
  if (publishAt === null) return { error: "Choose a time that exists on that date in this time zone." };
  if (publishAt * 1000 <= Date.now()) return { error: "Choose a future publish time." };
  if (poll?.closesAt <= publishAt) return { error: "The poll must close after the post publishes." };
  return { payload: { publishAt, timeZone } };
}

function _streamComposerWirePoll(view, options) {
  const { fields, inputs, choices, toggle } = view.pollForm;
  toggle.addEventListener("change", () => {
    if (!_streamComposerCanEdit(view)) return;
    const poll = toggle.checked ? { question: "", options: ["", "", "", ""], closes: "", resultsVisibility: "after_close" } : null;
    if (_streamComposerSave(view, { ...view.record.draft, poll }) && poll) inputs.question.focus({ preventScroll: true });
  }, options);
  const update = () => {
    if (!_streamComposerCanEdit(view) || !view.record.draft.poll) return;
    _streamComposerSave(view, { ...view.record.draft, poll: { question: inputs.question.value,
      options: choices.map((choice) => choice.value), closes: inputs.closes.value, resultsVisibility: inputs.resultsVisibility.value,
    } });
  };
  fields.addEventListener("input", (event) => {
    if (event.target === inputs.question || choices.includes(event.target)) update();
  }, options);
  fields.addEventListener("change", (event) => {
    if (event.target === inputs.closes || event.target === inputs.resultsVisibility) update();
  }, options);
}

function _streamComposerReadPoll(poll) {
  if (!poll) return {};
  const question = poll.question.trim();
  if (!question) return { error: "Enter a poll question." };
  if (!poll.options[0]?.trim() || !poll.options[1]?.trim()) return { error: "Enter at least two poll options." };
  const options = poll.options.map((option) => option.trim()).filter(Boolean);
  const keys = options.map((option) => option.normalize("NFKC").toLowerCase().replace(/\s+/gu, " "));
  if (new Set(keys).size !== options.length) {
    return { error: "Enter a different answer for each option." };
  }
  const local = new Date(poll.closes);
  const time = local.getTime();
  if (!Number.isFinite(time) || time <= Date.now()) return { error: "Choose a future closing time for the poll." };
  const localValue = new Date(time - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  if (localValue !== poll.closes) return { error: "Choose a valid local closing time for the poll." };
  return { payload: { question, options, closesAt: Math.floor(time / 1000), resultsVisibility: poll.resultsVisibility } };
}

function _streamComposerWirePlayReview(view, options) {
  const { fields, inputs, toggle } = view.reviewForm;
  toggle.addEventListener("change", () => {
    if (!_streamComposerCanEdit(view)) return;
    const { draft } = view.record;
    const mentioned = (draft.mentions || []).filter(({ kind }) => kind === "practice");
    const practice = draft.event?.practiceId ? { id: draft.event.practiceId, label: draft.event.practiceLabel }
      : mentioned.length === 1 && !draft.plays.length ? mentioned[0] : null;
    const playReview = toggle.checked ? { source: practice ? "practice" : "plays", dueDate: "",
      practiceId: practice?.id || "", practiceLabel: practice?.label || "" } : null;
    _streamComposerSave(view, { ...draft, playReview });
    if (playReview) inputs.dueDate.focus({ preventScroll: true });
  }, options);
  fields.addEventListener("change", (event) => {
    if (!_streamComposerCanEdit(view) || !view.record.draft.playReview) return;
    const { draft } = view.record;
    const input = event.target;
    if (input === inputs.source || input === inputs.dueDate) {
      _streamComposerSave(view, { ...draft, playReview: { ...draft.playReview, [input.name]: input.value } });
    } else if (input === inputs.practiceId) {
      const selected = _streamComposerReviewPractices(view).find(({ id }) => id === input.value);
      _streamComposerSave(view, { ...draft, playReview: { ...draft.playReview, practiceId: input.value,
        practiceLabel: selected?.label || "" } });
    }
  }, options);
  inputs.practiceSearch.addEventListener("input", () => {
    clearTimeout(view.timers.reviewPractice);
    view.requests.reviewPractice?.abort();
    view.reviewPracticeError = "";
    view.timers.reviewPractice = setTimeout(() => {
      delete view.timers.reviewPractice;
      void _streamComposerLoadCatalog(view, null, "reviewPractice");
    }, 160);
  }, options);
}

function _streamComposerReadPlayReview(draft) {
  const review = draft.playReview;
  if (!review) return { payload: null };
  if (!_streamComposerEventDate(review.dueDate)) return { error: "Choose a due date for the play review." };
  if (review.source === "practice" && !review.practiceId) return { error: "Select a published practice to review." };
  if (review.source !== "practice" && !draft.plays.length) return { error: "Attach at least one play to assign a review." };
  return { payload: { dueDate: review.dueDate, ...(review.source === "practice" ? { practiceId: review.practiceId } : {}) } };
}

function _streamComposerWireEvent(view, options) {
  const { fields, inputs, add } = view.eventForm;
  const update = (event) => {
    const input = event.target;
    const draft = view.record.draft;
    if (!_streamComposerCanEdit(view) || !draft.event) return;
    const next = { ...draft.event };
    if (input.name === "practiceSearch") {
      clearTimeout(view.timers.eventPractice);
      view.requests.eventPractice?.abort();
      view.eventPracticeError = "";
      view.timers.eventPractice = setTimeout(() => {
        delete view.timers.eventPractice;
        void _streamComposerLoadCatalog(view, null, "eventPractice");
      }, 160);
      return;
    }
    if (input.name === "postToBulletin") {
      if (!view.calendarEntry) return;
      _streamComposerClearMentions(view);
      _streamComposerSave(view, { ...draft, postToBulletin: input.checked });
      _streamComposerRenderMentions(view);
      return;
    }
    if (input.name === "dateOnly") {
      next.dateOnly = input.checked;
    } else if (input.name === "practiceId") {
      const practice = _streamComposerEventPractices(view).find(({ id }) => id === input.value);
      next.practiceId = practice?.id || "";
      next.practiceLabel = practice?.label || "";
      if (practice && !next.title.trim()) next.title = practice.label.slice(0, 120);
      if (practice && !next.date) next.date = _streamComposerScheduleDate(practice.date);
    } else if (input.name === "scheduledGame") {
      const game = view.eventForm.games[Number(input.value) - 1];
      if (!game) return;
      Object.assign(next, {
        title: `vs. ${game.opponent}`.slice(0, 120),
        date: _streamComposerScheduleDate(game.date),
        dateOnly: true, startTime: "", endDate: "", endTime: "", location: String(game.location || "").slice(0, 240),
      });
    } else if (TEAM_STREAM_EVENT_FIELDS.includes(input.name)) {
      next[input.name] = input.value;
      if (input.name === "kind" && next.kind !== "practice") {
        next.practiceId = "";
        next.practiceLabel = "";
      }
    } else return;
    _streamComposerSave(view, { ...draft, event: next });
  };
  fields.addEventListener("input", (event) => {
    if (event.target.tagName !== "SELECT" && event.target.type !== "checkbox") update(event);
  }, options);
  fields.addEventListener("change", (event) => {
    if (event.target.tagName === "SELECT" || event.target.type === "checkbox") update(event);
  }, options);
  view.els.event.addEventListener("click", (event) => {
    const action = event.target.closest("[data-stream-event-action]")?.dataset.streamEventAction;
    if (!action || view.edit?.eventOnly || !_streamComposerCanEdit(view)) return;
    const { draft } = view.record;
    if (action === "add" && !draft.event) {
      _streamComposerAddEvent(view);
    } else if (action === "remove" && draft.event) {
      inputs.practiceSearch.value = "";
      inputs.scheduledGame.value = "";
      view.eventPracticeCatalog = null;
      view.eventPracticeError = "";
      clearTimeout(view.timers.eventPractice);
      delete view.timers.eventPractice;
      view.requests.eventPractice?.abort();
      if (_streamComposerSave(view, { ...draft, event: null })) add.focus();
    }
  }, options);
}

function _streamComposerAddEvent(view, date = "") {
  if (!view.eventForm || !_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  if (!draft.event) {
    const timeZone = view.teamTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const event = { kind: "practice", title: "", date: _streamComposerEventDate(date) ? date : "", timeZone, dateOnly: false };
    if (view.calendarEntry) {
      view.record = { ...view.record, draft: { ...draft, event } };
      _streamComposerRenderControls(view);
    } else if (!_streamComposerSave(view, { ...draft, event })) return;
  }
  view.eventForm.inputs.title.focus();
}

function _streamComposerScheduleDate(raw) {
  const value = String(raw || "").trim();
  if (_streamComposerEventDate(value)) return value;
  const season = document.getElementById("teamSeasonSubtitle");
  const years = season && !season.hidden ? season.textContent.match(/\b(?:19|20)\d{2}\b/g) : null;
  const seasonYear = years?.length === 1 ? years[0] : "";
  const numeric = value.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  const named = value.match(/^([a-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/i);
  const months = ["january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december"];
  const monthName = named?.[1].toLowerCase();
  const month = numeric ? Number(numeric[1]) : months.findIndex((name) =>
    monthName === name || monthName === name.slice(0, 3) || (name === "september" && monthName === "sept")) + 1;
  const year = numeric?.[3] || named?.[3] || seasonYear;
  const day = numeric?.[2] || named?.[2];
  if (!year || !month || !day) return "";
  const date = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  return _streamComposerEventDate(date) ? date : "";
}

function _streamComposerEventDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function _streamComposerReadEvent(event) {
  if (!event || !Object.hasOwn(TEAM_STREAM_EVENT_LABELS, event.kind)) return {};
  const { kind, date, dateOnly } = event;
  const title = String(event.title || "").trim();
  const location = (event.location || "").trim();
  const timeZone = String(event.timeZone || "").trim();
  const range = kind !== "deadline" || event.keepDeadlineRange;
  const endDate = range && event.endDate !== date ? (event.endDate || "") : "";
  const startTime = dateOnly ? "" : (event.startTime || "");
  const endTime = dateOnly || !range ? "" : (event.endTime || "");
  if (timeZone && (timeZone.length > 64 || !/^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/.test(timeZone))) {
    return { error: "Enter a time zone such as America/New_York." };
  }
  if (date && !_streamComposerEventDate(date)) return { error: "Choose a valid event date." };
  if (endDate && (!_streamComposerEventDate(endDate) || (date && endDate < date))) {
    return { error: "Choose an end date on or after the event date." };
  }
  if (startTime && endTime && !endDate && endTime <= startTime) {
    return { error: "Choose an end time after the start time." };
  }
  if (timeZone) {
    try { new Intl.DateTimeFormat("en", { timeZone }); }
    catch (_) { return { error: "Enter a time zone such as America/New_York." }; }
  }
  if (!title || title.length > 120 || location.length > 240 || !timeZone || !date) return {};
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!dateOnly && (!time.test(startTime) ||
      ((kind !== "deadline" || endDate || endTime) && !time.test(endTime)))) return {};
  return { payload: { kind, title, date, startTime, endDate, endTime, timeZone, location,
    ...(kind === "practice" && event.practiceId ? { practiceId: event.practiceId } : {}) } };
}

function _streamComposerSave(view, draft) {
  const persisted = _streamComposerRead(view.key);
  if (persisted.pending?.id && persisted.pending.id !== view.record.pending?.id) {
    view.record = persisted;
    view.els.text.value = persisted.draft.body;
    view.status = view.edit ? "An edit is already waiting for confirmation." : "A post from this season is already waiting for confirmation.";
    _streamComposerClearMentions(view);
    _streamComposerRender(view);
    return false;
  }
  const previous = view.record.draft;
  if (draft.body !== previous.body && draft.bodyFormat === previous.bodyFormat && previous.bodyFormat?.length) {
    draft = { ...draft, bodyFormat: _teamPostShiftFormat(previous.body, draft.body, previous.bodyFormat) };
  }
  view.record = { ...view.record, draft };
  if (view.calendarEntry && !view.eventCopy) view.record.calendarDraft = true;
  const saved = _streamComposerWrite(view.key, view.record);
  if (view.receipt) {
    view.receipt = null;
    _streamComposerRenderReceipt(view);
  }
  view.status = saved ? "" : "This draft is only available in this tab. Device storage is unavailable.";
  _streamComposerRenderControls(view);
  return true;
}

function _streamComposerChangeText(view, body, mention = null) {
  const { draft } = view.record;
  const mentions = _teamStreamShiftMentions(draft.body, body, draft.mentions);
  const tags = _teamStreamShiftMentions(draft.body, body, draft.tags || []);
  if (mention) (mention.kind === "player" || mention.kind === "group" ? tags : mentions).push(mention);
  mentions.sort((a, b) => a.start - b.start);
  tags.sort((a, b) => a.start - b.start);
  return _streamComposerSave(view, { ...draft, body, mentions, tags, reviewTags: tags.length > 0 && draft.reviewTags });
}

function _streamComposerFindMention(view) {
  if (!_streamComposerCanEdit(view) || view.composing || view.edit?.eventOnly || _streamComposerCalendarOnly(view)) return null;
  const { mentions, tags = [] } = view.record.draft;
  const hasTagRoom = tags.length < TEAM_STREAM_TAG_LIMIT;
  if (!hasTagRoom && mentions.length >= TEAM_STREAM_MENTION_LIMIT) return null;
  return _teamStreamMentionToken(view.els.text, [...mentions, ...tags], hasTagRoom ? "@#" : "@");
}

function _streamComposerSearchMentions(view) {
  const token = _streamComposerFindMention(view);
  _streamComposerClearMentions(view);
  view.mentionToken = token;
  if (token) {
    const { draft } = view.record;
    const canLink = token.marker === "@" && draft.mentions.length < TEAM_STREAM_MENTION_LIMIT;
    const canTag = (draft.tags?.length || 0) < TEAM_STREAM_TAG_LIMIT;
    view.mentionCatalog = canLink ? undefined : null;
    view.mentionDirectory = canTag ? undefined : null;
    if (canLink && !token.query && view.emptyCatalog) view.mentionCatalog = view.emptyCatalog;
    if (canLink && !view.mentionCatalog) view.timers.mention = setTimeout(() => void _streamComposerLoadCatalog(view, token), 140);
    if (canTag) void _streamComposerLoadMentionDirectory(view, token);
  }
  _streamComposerUpdateMentionChoices(view, token);
}

function _streamComposerClearMentions(view) {
  clearTimeout(view.timers.mention);
  view.requests.mention?.abort();
  view.mentionToken = null;
  view.mentionChoices = [];
  view.mentionIndex = -1;
  view.mentionStatus = "";
}

async function _streamComposerLoadMentionDirectory(view, token) {
  const data = await _teamStreamTagDirectory(view.seasonId).catch(() => null);
  if (!_streamComposerIsOpen(view) || view.mentionToken !== token) return;
  view.mentionDirectory = data;
  _streamComposerUpdateMentionChoices(view, token);
}

function _streamComposerUpdateMentionChoices(view, token) {
  if (token) {
    const { mentionCatalog, mentionDirectory } = view;
    const plays = (mentionCatalog?.plays || []).slice(0, 5).map((item) => ({ ...item, kind: "play" }));
    const practices = (mentionCatalog?.practices || []).slice(0, 4).map((item) => ({ ...item, kind: "practice" }));
    const tags = mentionDirectory ? _teamStreamTagChoices(mentionDirectory, token) : [];
    const selected = view.mentionChoices[view.mentionIndex];
    view.mentionChoices = [...tags, ...plays, ...practices];
    view.mentionIndex = selected ? view.mentionChoices.findIndex(({ id, kind }) => id === selected.id && kind === selected.kind) : -1;
    const loading = mentionCatalog === undefined || mentionDirectory === undefined;
    view.mentionStatus = loading ? "Loading suggestions…" : view.mentionChoices.length ? ""
      : navigator.onLine === false ? "Reconnect to load suggestions." : token.marker === "#" ? "No roster groups match." : "No players, plays, or practices match.";
  }
  _streamComposerRenderMentions(view);
}

function _streamComposerMentionKey(view, event) {
  if (event.isComposing || !view.mentionToken) return;
  if (!view.mentionChoices.length) return;
  if (event.key === "Enter" && !event.shiftKey && view.mentionIndex >= 0) {
    event.preventDefault();
    selectTeamStreamComposerMention(view.mentionIndex);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const count = view.mentionChoices.length;
    view.mentionIndex = view.mentionIndex < 0 ? (event.key === "ArrowDown" ? 0 : count - 1)
      : (view.mentionIndex + count + (event.key === "ArrowDown" ? 1 : -1)) % count;
    _streamComposerRenderMentions(view);
    scrollElementWithinPanel(document.getElementById(`teamStreamMentionOption-${view.mentionIndex}`), { behavior: "auto" });
  }
}

function selectTeamStreamComposerMention(value) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return false;
  const token = _streamComposerFindMention(view);
  const choice = view.mentionChoices[Number(value)];
  if (!choice || !_teamStreamSameToken(token, view.mentionToken)) return false;
  const { text } = view.els;
  const next = _teamStreamInsertMention(text, token, choice, TEAM_STREAM_BODY_LIMIT);
  if (!next) {
    view.status = "Shorten your post to add this item.";
    _streamComposerRenderControls(view);
    return false;
  }
  if (!_streamComposerChangeText(view, next.body, next.binding)) return false;
  text.value = next.body;
  text.focus({ preventScroll: true });
  text.setSelectionRange(next.caret, next.caret);
  _streamComposerClearMentions(view);
  _streamComposerRenderMentions(view);
  return true;
}

function unlinkTeamStreamComposerMention(start) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const mentions = draft.mentions.filter((mention) => mention.start !== Number(start));
  const tags = (draft.tags || []).filter((tag) => tag.start !== Number(start));
  if (!_streamComposerSave(view, { ...draft, mentions, tags, reviewTags: tags.length > 0 && draft.reviewTags })) return;
  _streamComposerRenderMentions(view);
  view.els.text.focus({ preventScroll: true });
}

function _streamComposerTagsNeedReview(draft) {
  const tags = draft.tags?.filter((tag) => !tag.retained);
  return Boolean(tags?.length && (draft.reviewTags || _teamStreamTagsNeedReview(tags)));
}

async function reviewTeamStreamComposerTags() {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view) || view.requests.reviewTags) return false;
  const { draft } = view.record;
  if (!_streamComposerTagsNeedReview(draft)) return false;
  const controller = new AbortController();
  view.requests.reviewTags = controller;
  _teamStreamInvalidateTagDirectory(_teamStreamState());
  _streamComposerClearMentions(view);
  _streamComposerRenderMentions(view);
  try {
    const tags = draft.tags.filter((tag) => !tag.retained);
    const bindings = [...draft.mentions, ...draft.tags.filter((tag) => tag.retained)].sort((a, b) => a.start - b.start);
    const data = await _teamStreamReadTags(view.seasonId, { selected: _teamStreamSelectedTags(tags) }, controller);
    if (!_streamComposerCanEdit(view) || draft !== view.record.draft) return false;
    const refreshed = _teamStreamRefreshTags(draft.body, bindings, tags, data);
    refreshed.tags = [...refreshed.tags, ...refreshed.mentions.filter((tag) => tag.retained)].sort((a, b) => a.start - b.start);
    refreshed.mentions = refreshed.mentions.filter((mention) => !mention.retained);
    if (refreshed.body.length > TEAM_STREAM_BODY_LIMIT) throw new Error("Shorten your post to refresh its tags.");
    if (!_streamComposerSave(view, { ...draft, ...refreshed, reviewTags: false })) return false;
    view.els.text.value = refreshed.body;
    view.status = refreshed.tags.length < draft.tags.length ? "Some tags are unavailable. Their text was kept."
      : view.edit ? "Roster tags updated." : "Roster tags updated. Review the recipients before posting.";
    return true;
  } catch (error) {
    if (_streamComposerIsOpen(view)) view.status = error.message || "Couldn’t refresh roster tags.";
    return false;
  } finally {
    delete view.requests.reviewTags;
    if (_streamComposerIsOpen(view)) _streamComposerRender(view);
  }
}

function _streamComposerAcceptRelease(view, data, sequence) {
  const revision = data.releaseRevision ?? null;
  if (sequence < view.catalogVersion && (view.seasonId !== data.seasonId || view.revision !== revision)) return null;
  const originSeason = window.workspaceScope?.origin?.seasonId;
  if (view.eventCopy && view.eventCopy.seasonId !== data.seasonId) {
    view.copySeasonChanged = true;
    view.status = "The active season changed. Reopen the calendar to copy an event.";
    throw new Error(view.status);
  }
  if (view.edit && (view.seasonId !== data.seasonId || (originSeason && originSeason !== data.seasonId))) {
    view.edit.seasonChanged = true;
    view.status = "The active season changed. Your edit draft is saved for its original season.";
    throw new Error("Open the current team season to edit a Bulletin Board post.");
  }
  if (originSeason && originSeason !== data.seasonId) throw new Error("Open the current team season to write a Bulletin Board post.");

  view.catalogVersion = Math.max(sequence, view.catalogVersion);
  if (_streamComposerScheduleFormatter(data.timeZone)) view.teamTimeZone = data.timeZone;
  if (typeof data.canSchedule === "boolean") view.canSchedule = data.canSchedule;
  const key = view.eventCopy ? _streamComposerCopyKey(view.owner, data.seasonId)
    : view.calendarEntry ? _streamComposerCalendarKey(view.owner, data.seasonId)
      : _streamComposerKey(view.owner, data.seasonId, view.edit?.postId, view.edit?.eventOnly);
  const firstCatalog = view.key !== key;
  const switchedSeason = view.key && firstCatalog;
  if (switchedSeason) _streamComposerResetAttachments(view);
  if (firstCatalog) {
    view.tutorialPicker.close();
    view.requests.audience?.abort();
    delete view.requests.audience;
    view.audienceDirectory = null;
    view.audienceError = "";
    view.key = key;
    view.seasonId = data.seasonId;
    view.record = _streamComposerRead(key);
    if (view.calendarEntry && !view.eventCopy) {
      const draftState = _streamComposerCalendarDraftState(view.record);
      view.els.title.textContent = draftState === "pending" ? "Event save pending" : draftState ? "Resume event draft" : "New event";
      const { draft } = view.record;
      if (!draftState && draft.event && view.eventLaunch !== undefined) {
        const date = _streamComposerEventDate(view.eventLaunch) ? view.eventLaunch : "";
        view.record = { ...view.record, draft: { ...draft, event: { ...draft.event, date } } };
      }
    }
    if (view.eventCopy?.draft && !view.record.copyDraft && !view.record.pending) {
      view.record = { ...view.record, draft: { ...view.record.draft, ...view.eventCopy.draft }, copyDraft: true, copySourceId: view.eventCopy.sourceId };
      _streamComposerWrite(key, view.record);
    }
    view.els.text.value = view.record.draft.body;
    if (switchedSeason) {
      view.receipt = null;
      view.waiting = false;
      _streamComposerClearMentions(view);
      view.status = "Opened the current season. The previous season’s draft is saved separately.";
    }
  } else if (view.revision !== revision && !view.record.pending && (view.record.draft.plays.length || view.record.draft.playReview)) {
    view.status = "The published playbook changed. Review your selected plays before posting.";
  }
  if (firstCatalog || view.revision !== revision) {
    view.emptyCatalog = null;
    view.eventPracticeCatalog = null;
    view.reviewPracticeCatalog = null;
  }
  view.revision = revision;
  return { firstCatalog };
}

function _streamComposerResumePending(view) {
  const intent = view.record.pending;
  if (!intent?.id) return;
  if (view.retryId === intent.id) void _streamComposerSend(view, intent, { retry: true });
  else void _streamComposerResume(view, intent);
}

function _streamComposerEditContent(draft) {
  const bindings = (items) => items.map(({ kind, id, start, end }) => [kind, id, start, end]);
  return JSON.stringify([draft.body, draft.plays.map(({ id }) => id), bindings(draft.mentions), bindings(draft.tags || []),
    _teamStreamTutorialRefs(draft.tutorials), _teamStreamPostAttachmentRefs(draft.attachments),
    draft.requiresAcknowledgment === true, _streamComposerReadPlayReview(draft).payload, draft.bodyFormat || []]);
}

function _streamComposerEventEditNotes(edit, draft) {
  if (edit.postToBulletin !== false) return {};
  const body = draft.body.trim() ? draft.body : "";
  return { eventNotes: { body, bodyFormat: body ? draft.bodyFormat || [] : [] } };
}

function _streamComposerEventEditContent(edit, draft, event) {
  return JSON.stringify([event, _streamComposerEventEditNotes(edit, draft)]);
}

function _streamComposerFocusEventCard(card) {
  if (!card?.isConnected || !card.getClientRects().length || card.contains(document.activeElement)) return;
  const event = card.querySelector("[data-team-stream-event] h3, [data-team-stream-event] h4") || card;
  event.tabIndex = -1;
  event.focus({ preventScroll: true });
}

async function _streamComposerLoadEdit(view, { replaceDraft = false } = {}) {
  const edit = view.edit;
  if (!edit || !_streamComposerIsOpen(view) || view.requests.edit) return false;
  const controller = new AbortController();
  view.requests.edit = controller;
  edit.loadFailed = false;
  view.status = edit.eventOnly ? "Loading event…" : "Loading post…";
  _streamComposerRenderControls(view);
  try {
    if (navigator.onLine === false) throw new Error(edit.eventOnly ? "Reconnect to edit this event." : "Reconnect to open this post for editing.");
    const query = new URLSearchParams({ post: edit.postId, edit: "1" });
    if (edit.eventOnly) query.set("calendarDetail", "1");
    const data = await _teamStreamRead(query, controller);
    if (!_streamComposerIsOpen(view)) return false;
    const { post, seasonId } = data;
    if (post?.id !== edit.postId || !post.canEdit || !Number.isSafeInteger(post.revision) ||
        (edit.eventOnly ? !post.event : !Array.isArray(data.editTags)) || (seasonId !== null && typeof seasonId !== "string")) {
      throw new Error(edit.eventOnly ? "This event is unavailable for editing." : "This post is unavailable for editing.");
    }
    const originSeason = window.workspaceScope?.origin?.seasonId;
    if (originSeason && originSeason !== seasonId) throw new Error("Open the current team season to edit this post.");
    const key = _streamComposerKey(view.owner, seasonId, post.id, edit.eventOnly);
    const saved = _streamComposerRead(key);
    edit.hasEvent = Boolean(post.event);
    edit.hasTutorials = Boolean(post.tutorials?.length);
    edit.hasAttachments = Boolean(post.attachments?.length);
    edit.hasPlayReview = Boolean(post.playReview);
    edit.hasPoll = Boolean(post.poll);
    edit.hasBodyFormat = Boolean(post.bodyFormat?.length);
    edit.audience = post.audience;
    edit.postToBulletin = post.postToBulletin !== false;
    edit.canceled = edit.eventOnly && post.event.status === "canceled";
    edit.postponed = edit.eventOnly && post.event.status === "postponed";
    edit.originalDate = post.event?.date;
    edit.originalStart = post.event?.startTime;
    const notes = edit.postToBulletin ? {} : { body: post.body || "", bodyFormat: post.bodyFormat || [] };
    const draft = edit.eventOnly ? { ..._streamComposerBlank().draft, ...notes, event: {
      ...post.event, dateOnly: !post.event.startTime,
      keepDeadlineRange: post.event.kind === "deadline" && Boolean(post.event.endDate || post.event.endTime),
    } } : {
      body: post.body, plays: post.plays || [], tutorials: post.tutorials || [], attachments: post.attachments || [], notifyTeam: false,
      bodyFormat: post.bodyFormat || [],
      requiresAcknowledgment: post.requiresAcknowledgment === true,
      playReview: post.playReview ? { dueDate: post.playReview.dueDate, source: post.playReview.practiceId ? "practice" : "plays",
        practiceId: post.playReview.practiceId || "", practiceLabel: post.playReview.practiceLabel || "" } : null,
      mentions: (post.mentions || []).map((item) => ({ ...item, label: post.body.slice(item.start + 1, item.end) })),
      tags: data.editTags.map((tag) => ({ ...tag, retained: true })),
    };
    edit.baseline = edit.eventOnly ? _streamComposerEventEditContent(edit, draft, _streamComposerReadEvent(draft.event).payload) : _streamComposerEditContent(draft);
    const latest = { baseRevision: post.revision, draft, pending: null };
    // An uncertain save can still be verified with its original edit ID, and
    // belongs to the draft until the server confirms or rejects that write.
    if (saved.pending || (!replaceDraft && !edit.canceled && Number.isSafeInteger(saved.baseRevision))) view.record = saved;
    else {
      view.record = latest;
      if (replaceDraft) {
        _streamComposerResetAttachments(view);
        _streamComposerClearEdit(key);
      }
    }
    if (!edit.eventOnly && !view.record.pending && view.record.draft.attachments === undefined) {
      view.record = { ...view.record, draft: { ...view.record.draft, attachments: draft.attachments } };
    }
    if (!edit.eventOnly && !view.record.pending && view.record.draft.requiresAcknowledgment === undefined) {
      view.record = { ...view.record, draft: { ...view.record.draft, requiresAcknowledgment: draft.requiresAcknowledgment } };
    }
    if (!edit.eventOnly && !view.record.pending && view.record.draft.playReview === undefined) {
      view.record = { ...view.record, draft: { ...view.record.draft, playReview: draft.playReview } };
    }
    if (!edit.eventOnly && !view.record.pending && view.record.draft.bodyFormat === undefined) {
      view.record = { ...view.record, draft: { ...view.record.draft,
        bodyFormat: _teamPostShiftFormat(draft.body, view.record.draft.body, draft.bodyFormat),
      } };
    }
    view.key = key;
    view.seasonId = seasonId;
    view.revision = data.releaseRevision ?? null;
    edit.conflict = !edit.canceled && !view.record.pending && view.record.baseRevision !== post.revision;
    view.waiting = _streamComposer.sends.has(key);
    view.status = view.waiting ? "Waiting for the team to confirm this edit…"
      : view.record.pending?.payload.action === "event-cancel" ? "Cancellation is unconfirmed. Retry to check the result."
        : view.record.pending ? "Saving is unconfirmed. Retry to use the same edit."
          : edit.canceled ? "This event has been canceled."
            : edit.conflict ? _streamComposerEditConflictCopy(edit) : "";
    view.els.text.value = view.record.draft.body;
    _streamComposerClearMentions(view);
    if (edit.canceled && edit.postToBulletin) teamStreamUpsertPost({ ...post, seasonId });
    return true;
  } catch (error) {
    if (!_streamComposerIsOpen(view)) return false;
    edit.loadFailed = true;
    view.status = error.name === "AbortError" ? "Loading took too long. Try again." : error.message;
    return false;
  } finally {
    if (view.requests.edit === controller) delete view.requests.edit;
    if (_streamComposerIsOpen(view)) {
      _streamComposerRender(view);
      if (view.key && !edit.loadFailed && !edit.canceled) {
        if (replaceDraft) (edit.eventOnly ? view.eventForm.inputs.title : view.els.text).focus({ preventScroll: true });
        void _streamComposerLoadCatalog(view);
      }
    }
  }
}

function _streamComposerEditConflictCopy(edit) {
  return edit.eventOnly ? "This event or its post has a newer version. Loading it replaces your saved event changes."
    : "This post has a newer version. Loading it replaces your saved changes.";
}

function loadLatestTeamStreamPostEdit() {
  const view = _streamComposer.view;
  if (!view?.edit || view.waiting || view.record.pending) return false;
  return _streamComposerLoadEdit(view, { replaceDraft: view.edit.conflict });
}

function sharePlayToBulletin(playId, trigger) {
  if (playId) return openTeamStreamComposer("share", trigger, { playIds: [playId] });
  return false;
}

function shareSavedPracticeToBulletin(practiceId, trigger) {
  if (!practiceId) return false;
  if (trigger?.closest("#pageActionsSheet")) {
    trigger = getPageActionsLaunchTrigger();
    closePageActions();
  }
  return openTeamStreamComposer("share", trigger, { practiceId });
}

function _streamComposerShareCandidates(playIds) {
  const encoder = new TextEncoder();
  const candidates = [];
  let bytes = 0;
  for (const id of playIds) {
    const nextBytes = bytes + encoder.encode(JSON.stringify(id)).length + 1;
    // Leave room for the account and team checks in the bounded request.
    if (candidates.length >= TEAM_STREAM_SHARE_SOURCE_LIMIT || nextBytes > 20 * 1024) break;
    candidates.push(id);
    bytes = nextBytes;
  }
  return candidates;
}

async function _streamComposerLoadShare(view) {
  const share = view.share;
  if (!share || !_streamComposerIsOpen(view)) return false;
  const { source } = share;
  if (source.playIds?.length === 0) {
    share.loading = false;
    _streamComposerRenderControls(view);
    _streamComposerRenderShare(view);
    return false;
  }
  const controller = new AbortController();
  view.requests.share?.abort();
  view.requests.share = controller;
  const sequence = ++view.sequence;
  const active = () => _streamComposerIsOpen(view) && view.share === share && view.requests.share === controller;
  share.loading = true;
  share.error = "";
  _streamComposerRenderControls(view);
  _streamComposerRenderShare(view);
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to check what players can see.");
    const selection = source.practiceId ? { practiceId: source.practiceId } : { playIds: source.playIds };
    const response = await fetch("/api/team-stream", {
      method: "POST", cache: "no-store", signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview-share", expectedActor: view.owner.actor, expectedTeamId: view.owner.teamId, ...selection }),
    });
    const data = await response.json().catch(() => null);
    if (!active()) return false;
    if (!response.ok || !data?.ok || !Array.isArray(data.plays) ||
        (data.seasonId !== null && typeof data.seasonId !== "string")) {
      throw new Error(data?.error || "Couldn’t check the current player release.");
    }
    if (!_streamComposerAcceptRelease(view, data, sequence)) return false;
    if (view.record.pending) {
      view.share = null;
      view.status = "Resolve the pending post before sharing another item.";
      _streamComposerRender(view);
      _streamComposerResumePending(view);
      void _streamComposerLoadCatalog(view);
      return false;
    }
    share.result = data;
    const picked = new Set(view.record.draft.plays.map(({ id }) => id));
    share.room = TEAM_STREAM_PLAY_LIMIT - picked.size;
    share.alreadyPicked = picked;
    share.selected = new Set(data.plays.filter(({ id }) => !picked.has(id)).slice(0, share.room).map(({ id }) => id));
    share.loading = false;
    _streamComposerRender(view);
    return true;
  } catch (error) {
    if (active()) {
      share.error = controller.signal.aborted ? "Checking the player release took too long." : error.message;
      share.loading = false;
      _streamComposerRenderControls(view);
      _streamComposerRenderShare(view);
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (view.requests.share === controller) delete view.requests.share;
  }
}

function cancelTeamStreamShare() {
  const view = _streamComposer.view;
  if (!view?.share || !_streamComposerIsOpen(view)) return;
  view.requests.share?.abort();
  view.share = null;
  _streamComposerRender(view);
  if (!view.catalog) void _streamComposerLoadCatalog(view);
  (view.key ? view.els.text : view.els.overlay.querySelector("[data-action=closeTeamStreamComposer]")).focus({ preventScroll: true });
}

function retryTeamStreamShare() {
  const view = _streamComposer.view;
  if (view?.share) return _streamComposerLoadShare(view);
  return false;
}

function addTeamStreamShareToDraft() {
  const view = _streamComposer.view;
  const result = view?.share?.result;
  if (!result || !view.key || view.record.pending || !_streamComposerIsOpen(view)) return false;
  const { draft } = view.record;
  let nextDraft;
  if (result.practice) {
    const { id, label } = result.practice;
    const separator = draft.body && !draft.body.endsWith("\n") ? "\n" : "";
    const start = draft.body.length + separator.length;
    const body = `${draft.body}${separator}@${label}`;
    if (draft.mentions.length >= TEAM_STREAM_MENTION_LIMIT || body.length > TEAM_STREAM_BODY_LIMIT ||
        draft.mentions.some((mention) => mention.kind === "practice" && mention.id === id)) return false;
    nextDraft = { ...draft, body, mentions: [...draft.mentions, { kind: "practice", id, label, start, end: body.length }] };
  } else {
    const plays = result.plays.filter(({ id }) => view.share.selected.has(id));
    if (!plays.length || draft.plays.length + plays.length > TEAM_STREAM_PLAY_LIMIT) return false;
    nextDraft = { ...draft, plays: [...draft.plays, ...plays] };
  }
  if (!_streamComposerSave(view, nextDraft)) return false;
  view.els.text.value = nextDraft.body;
  cancelTeamStreamShare();
  return true;
}

function _streamComposerTemplateDraft(view, templateKey) {
  const { body, event, playReview } = TEAM_STREAM_POST_TEMPLATES[templateKey];
  if (!event) return { body, playReview: { ...playReview } };
  const timeZone = view.teamTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return { body, event: { ...event, date: "", dateOnly: false, timeZone } };
}

function _streamComposerHasPostDraft({ draft }) {
  return Boolean(draft.body || draft.plays.length || draft.mentions.length || draft.tags?.length || draft.tutorials?.length || draft.attachments?.length ||
    draft.event || draft.playReview || draft.poll || draft.schedule || draft.audience || draft.notifyTeam || draft.requiresAcknowledgment);
}

async function _streamComposerPrepareStarter(view) {
  const { starter, key, seasonId } = view;
  const isCurrent = () => _streamComposerIsOpen(view) && view.starter === starter && view.key === key;
  const existing = _streamComposerRead(key);
  const baseline = JSON.stringify(existing);
  let refreshCatalog = false;
  try {
    if (existing.pending || existing.starterId === starter.id) return;
    if (_streamComposerHasPostDraft(existing) && !await showConfirm("Replace the current Bulletin Board draft?", {
      title: "Replace post draft?", iconName: "file-pencil", confirmText: "Replace draft", cancelText: "Keep draft", danger: true,
    })) return;
    if (!isCurrent()) return;

    let draft;
    let skipped = 0;
    if (starter.templateKey) {
      draft = _streamComposerTemplateDraft(view, starter.templateKey);
    } else {
      const controller = new AbortController();
      view.requests.starter = controller;
      view.status = "Preparing a copy of the post…";
      _streamComposerRenderControls(view);
      const data = await _teamStreamRead(new URLSearchParams({ post: starter.postId, duplicate: "1" }), controller);
      if (!isCurrent()) return;
      if (data.seasonId !== seasonId) {
        view.copySeasonChanged = true;
        throw new Error("The active season changed. Open the current Bulletin Board to duplicate a post.");
      }
      if (data.sourcePostId !== starter.postId || typeof data.draft?.body !== "string" ||
          !Array.isArray(data.draft.plays) || !Array.isArray(data.draft.mentions)) {
        throw new Error("Couldn’t prepare a copy of this post.");
      }
      refreshCatalog = view.revision !== (data.releaseRevision ?? null);
      _streamComposerAcceptRelease(view, data, ++view.sequence);
      draft = data.draft;
      skipped = data.skippedReferences;
    }
    if (JSON.stringify(_streamComposerRead(key)) !== baseline) {
      view.status = "This post draft changed in another tab. Review the current draft before replacing it.";
      return;
    }

    _streamComposerResetAttachments(view);
    const blank = _streamComposerBlank();
    const saved = _streamComposerWrite(key, {
      ...blank, starterId: starter.id, draft: { ...blank.draft, ...draft, notifyTeam: false },
    });
    view.status = !saved ? "This draft is only available in this tab. Device storage is unavailable."
      : skipped ? "Some linked items are unavailable. Review the copied draft before posting."
        : starter.postId ? "Review the copied draft and audience before posting." : "";
  } catch (error) {
    if (isCurrent()) view.status = error.name === "AbortError" ? "Preparing a copy took too long. Try again from the original post."
      : error.message || "Couldn’t prepare a copy of this post.";
  } finally {
    delete view.requests.starter;
    if (isCurrent()) {
      view.starter = null;
      view.record = _streamComposerRead(key);
      view.els.text.value = view.record.draft.body;
      _streamComposerRender(view);
      _streamComposerResumePending(view);
      if (refreshCatalog) void _streamComposerLoadCatalog(view);
    }
  }
}

async function _streamComposerLoadCatalog(view, token = null, lane = token ? "mention" : "catalog") {
  if (!_streamComposerIsOpen(view)) return false;
  const eventPractice = lane === "eventPractice";
  const reviewPractice = lane === "reviewPractice";
  const practiceLane = eventPractice || reviewPractice;
  const search = eventPractice ? view.eventForm.inputs.practiceSearch
    : reviewPractice ? view.reviewForm.inputs.practiceSearch : view.els.search;
  const query = (token?.query ?? search.value).trim().slice(0, 120);
  const controller = new AbortController();
  const sequence = ++view.sequence;
  view.requests[lane]?.abort();
  view.requests[lane] = controller;
  if (lane === "catalog") {
    view.catalogError = "";
    view.catalogLoading = true;
    _streamComposerRenderCatalog(view);
  }
  if (eventPractice) _streamComposerRenderEvent(view);
  if (reviewPractice) _streamComposerRenderPlayReview(view);
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 9000);
  const active = () => _streamComposerIsOpen(view) && view.requests[lane] === controller &&
    (!token || view.mentionToken === token);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to load the published playbook.");
    const params = new URLSearchParams({ catalog: "1" });
    if (query) params.set("q", query);
    const response = await fetch(`/api/team-stream?${params}`, {
      cache: "no-store", signal: controller.signal,
      headers: { "X-BC-Expected-Team": view.owner.teamId, "X-BC-Expected-Actor": view.owner.actor },
    });
    const data = await response.json().catch(() => null);
    if (!active() || controller.signal.aborted) return false;
    if (!response.ok || !data?.ok || !Array.isArray(data.plays) || !Array.isArray(data.practices) ||
        (data.seasonId !== null && typeof data.seasonId !== "string")) {
      throw new Error(data?.error || "Couldn’t load the published playbook.");
    }
    const release = _streamComposerAcceptRelease(view, data, sequence);
    if (!release) return false;
    if (!query) view.emptyCatalog = data;
    if (token) {
      view.mentionCatalog = data;
      _streamComposerUpdateMentionChoices(view, token);
    } else if (practiceLane) {
      view[`${lane}Catalog`] = data;
      view[`${lane}Error`] = "";
    } else view.catalog = data;
    if (release.firstCatalog) {
      _streamComposerRender(view);
      if (view.starter) void _streamComposerPrepareStarter(view);
      else {
        if (view.eventLaunch !== undefined) {
          _streamComposerAddEvent(view, view.eventLaunch);
        } else if (view.eventCopy && _streamComposerCanEdit(view)) {
          view.eventForm.inputs.title.focus();
        }
        _streamComposerResumePending(view);
      }
    }
    return true;
  } catch (error) {
    if (!active() || (controller.signal.aborted && !timedOut)) return false;
    const message = timedOut ? "The published playbook took too long to load." : error.message;
    if (token) {
      view.mentionCatalog = null;
      _streamComposerUpdateMentionChoices(view, token);
    } else if (practiceLane) {
      view[`${lane}Catalog`] = null;
      view[`${lane}Error`] = message;
    } else {
      view.catalogError = message;
      if (!view.key && !view.copySeasonChanged) view.status = "Reconnect to reopen your season’s draft.";
      _streamComposerRenderControls(view);
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (view.requests[lane] === controller) {
      delete view.requests[lane];
      if (_streamComposerIsOpen(view) && lane === "catalog") {
        view.catalogLoading = false;
        _streamComposerRenderCatalog(view);
        _streamComposerRenderControls(view);
      }
      if (_streamComposerIsOpen(view) && eventPractice) _streamComposerRenderEvent(view);
      if (_streamComposerIsOpen(view) && reviewPractice) _streamComposerRenderPlayReview(view);
    }
  }
}

function retryTeamStreamComposerCatalog() {
  const view = _streamComposer.view;
  if (view) return _streamComposerLoadCatalog(view);
}

function _streamComposerRender(view) {
  _streamComposerRenderControls(view);
  _streamComposerRenderShare(view);
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  _streamComposerRenderMentions(view);
  _streamComposerRenderReceipt(view);
}

function _streamComposerRenderControls(view) {
  const { overlay, text, emoji, search, notifyTeam, requireAcknowledgment, publish, addAnother, status, editRecovery, eventCancel, eventAlert, discardDraft } = view.els;
  const pending = view.record.pending;
  const draft = view.record.draft;
  const edit = view.edit;
  const editLoading = Boolean(view.requests.edit);
  const cancelPending = pending?.payload.action === "event-cancel";
  const scheduling = pending ? pending.payload.action === "schedule" : Boolean(view.scheduleForm && draft.schedule);
  const calendarOnly = _streamComposerCalendarOnly(view);
  const calendarNotes = edit?.eventOnly && edit.postToBulletin === false;
  overlay.toggleAttribute("data-calendar-only", Boolean(calendarOnly));
  overlay.toggleAttribute("data-editing-event-notes", Boolean(calendarNotes));
  let title;
  if (edit || calendarOnly) {
    title = view.waiting ? (cancelPending ? "Canceling…" : "Saving…")
      : pending ? (cancelPending ? "Retry cancellation" : "Retry save")
        : edit?.postponed ? "Set new date" : !edit || edit.eventOnly ? "Save event" : "Save changes";
  } else if (scheduling) {
    title = view.waiting ? "Scheduling…" : pending ? "Retry schedule" : "Schedule post";
  } else {
    title = view.waiting ? "Posting…" : pending ? "Retry post" : view.calendarEntry ? "Save and post" : "Post to Bulletin Board";
  }
  const blockedEdit = edit && (edit.conflict || edit.seasonChanged || editLoading || (edit.canceled && !pending));
  const { payload: validEvent, error: eventError } = _streamComposerReadEvent(draft.event);
  const review = calendarOnly ? {} : _streamComposerReadPlayReview(draft);
  const poll = calendarOnly ? {} : _streamComposerReadPoll(draft.poll);
  const schedule = _streamComposerReadSchedule(draft.schedule, poll.payload);
  const audience = _streamComposerAudienceDisplay(view);
  const hasContent = draft.body.trim() || draft.plays.length || draft.tutorials?.length || edit?.hasEvent || edit?.hasPoll ||
    (!calendarOnly && draft.attachments?.length) || validEvent || review.payload || poll.payload;
  const editedContent = edit?.eventOnly ? _streamComposerEventEditContent(edit, draft, validEvent) : edit ? _streamComposerEditContent(draft) : "";
  const textLabel = draft.event || edit?.hasEvent ? "Event instructions (optional)" : "Message";
  if (text.labels[0].textContent !== textLabel) text.labels[0].textContent = textLabel;
  if (calendarOnly || calendarNotes) text.removeAttribute("aria-describedby");
  else text.setAttribute("aria-describedby", "teamStreamComposerHelp");
  text.disabled = !view.key;
  text.readOnly = Boolean(pending || view.waiting || view.share || view.starter || blockedEdit || view.confirming || view.copySeasonChanged);
  emoji.hidden = text.disabled || text.readOnly;
  search.disabled = !view.key || text.readOnly || Boolean(edit?.eventOnly) || Boolean(calendarOnly);
  view.els.tutorials.hidden = Boolean(view.share || calendarOnly);
  view.tutorialPicker.update(draft.tutorials, search.disabled);
  const staffOnly = audience?.kind === "staff";
  notifyTeam.closest("label").hidden = staffOnly || Boolean(calendarOnly);
  notifyTeam.disabled = search.disabled || staffOnly;
  notifyTeam.checked = !staffOnly && draft.notifyTeam === true;
  const notifyLabel = audience?.kind === "groups" ? "Notify audience" : "Notify team";
  view.els.notifyTeamLabel.textContent = edit ? `${notifyLabel} of correction` : notifyLabel;
  requireAcknowledgment.disabled = search.disabled;
  requireAcknowledgment.closest("label").hidden = Boolean(calendarOnly);
  requireAcknowledgment.checked = draft.requiresAcknowledgment === true;
  publish.hidden = Boolean(edit?.eventOnly && edit.canceled && !pending);
  const changedStart = validEvent && (validEvent.date !== edit?.originalDate || validEvent.startTime !== edit?.originalStart);
  publish.disabled = !view.key || Boolean(view.share || view.starter) || view.waiting || Boolean(blockedEdit) || view.confirming || view.copySeasonChanged || (!pending &&
    (!hasContent || (!calendarOnly && view.attachmentPicker.uploads.size > 0) || Boolean((draft.event || view.calendarEntry) && !validEvent) || (!calendarOnly && _streamComposerTagsNeedReview(draft)) ||
      Boolean(review.error) || Boolean(poll.error) || Boolean(scheduling && (!schedule.payload || view.canSchedule === false)) ||
      !_streamComposerReadAudience(view) || Boolean(edit && edit.baseline === editedContent) || (edit?.postponed && !changedStart)));
  const eventActions = view.els.eventActions;
  eventActions.hidden = !edit?.eventOnly || !edit.hasEvent || Boolean(pending);
  for (const button of eventActions.querySelectorAll("[data-event-edit-action]")) {
    const action = button.dataset.eventEditAction;
    const remove = action === "event-remove";
    button.hidden = eventActions.hidden || (!remove && (edit?.canceled || edit?.postponed));
    button.disabled = !_streamComposerCanEdit(view, { allowCanceled: remove }) || (action === "event-reschedule" && !changedStart);
  }
  eventActions.querySelector("[data-event-reschedule-hint]").hidden = eventActions.hidden || edit.canceled || edit.postponed || Boolean(changedStart);
  addAnother.hidden = !view.calendarEntry || Boolean(view.eventCopy || pending || !view.key);
  addAnother.disabled = publish.disabled;
  discardDraft.hidden = !view.calendarEntry || Boolean(view.eventCopy) || _streamComposerCalendarDraftState(view.record) !== "draft";
  discardDraft.disabled = !discardDraft.hidden && !_streamComposerCanEdit(view);
  eventCancel.hidden = !edit?.eventOnly || !edit.hasEvent || edit.canceled;
  eventCancel.disabled = !eventCancel.hidden && !_streamComposerCanEdit(view);
  eventAlert.hidden = eventCancel.hidden || staffOnly || edit?.postToBulletin === false;
  if (!eventAlert.hidden) {
    eventAlert.textContent = audience?.kind === "groups"
      ? "Updates, cancellations, postponements, and rescheduling notify active players in this audience."
      : "Updates, cancellations, postponements, and rescheduling notify active players.";
  }
  editRecovery.hidden = !edit || edit.seasonChanged || edit.canceled || Boolean(pending) || !(edit.conflict || edit.loadFailed);
  editRecovery.disabled = editLoading;
  if (!editRecovery.hidden) editRecovery.textContent = edit.conflict ? "Load latest version" : edit.eventOnly ? "Retry loading event" : "Retry loading post";
  if (publish.textContent.trim() !== title) {
    const icon = view.waiting ? "loader" : pending ? "refresh"
      : edit || calendarOnly ? "device-floppy" : scheduling ? "clock" : "send";
    publish.innerHTML = `${communicationIcon(icon)} ${title}`;
  }
  if (scheduling && !pending && view.scheduleForm) publish.setAttribute("aria-describedby", view.scheduleForm.status.id);
  else publish.removeAttribute("aria-describedby");
  const message = view.status || eventError || (!view.key && !view.share ? edit ? "Loading post…" : "Checking the current season…" : "");
  if (status.textContent !== message) status.textContent = message;
  if (editLoading || (!view.key && (view.catalogLoading || view.share?.loading))) overlay.setAttribute("aria-busy", "true");
  else overlay.removeAttribute("aria-busy");
  _streamComposerRenderAttachments(view);
  _streamComposerRenderEvent(view);
  _streamComposerRenderPlayReview(view);
  _streamComposerRenderPoll(view, poll);
  _streamComposerRenderSchedule(view, schedule, audience);
  _streamComposerRenderAudience(view);
  _teamPostFormatRender(view);
}

function _streamComposerRenderAudience(view) {
  const { kind, label, locked, fields, choices, confirm, refresh, status } = view.audienceForm;
  view.els.audience.hidden = !view.key || Boolean(view.share);
  if (view.els.audience.hidden) return;
  const readOnly = Boolean(view.edit || view.record.pending);
  const { audience, reviewAudience } = view.record.draft;
  kind.hidden = label.hidden = readOnly;
  locked.hidden = !readOnly;
  if (readOnly) locked.textContent = `Audience · ${teamStreamAudienceLabel(_streamComposerAudienceDisplay(view))}`;
  else {
    kind.value = audience?.kind || "team";
    kind.disabled = !_streamComposerCanEdit(view);
  }
  fields.hidden = readOnly || audience?.kind !== "groups";
  fields.disabled = kind.disabled;
  let message = "";
  if (!fields.hidden) {
    const directory = view.audienceDirectory;
    const selected = new Set(audience.groupIds);
    if (view.audienceRendered !== directory) {
      choices.innerHTML = directory ? [...directory.groups.values()].map((group, index) => {
        const membersId = `teamStreamAudienceMembers-${index}`;
        const count = group.memberCount;
        return `<label class="team-stream-audience-choice">
          <input type="checkbox" value="${escapeAttr(group.id)}" aria-label="${escapeAttr(group.label)}"
            data-stream-audience-choice data-auth-allow-input="true">
          <span><strong>${escapeHtml(group.label)}</strong>
            <small>${count} ${count === 1 ? "player" : "players"}</small>
            <small id="${membersId}" data-stream-audience-members hidden>${escapeHtml(group.memberLabels.join(", "))}</small>
          </span>
        </label>`;
      }).join("") : "";
      view.audienceRendered = directory;
    }
    choices.querySelectorAll("[data-stream-audience-choice]").forEach((input) => {
      const members = input.parentElement.querySelector("[data-stream-audience-members]");
      input.checked = selected.has(input.value);
      input.disabled = !input.checked && selected.size >= TEAM_STREAM_AUDIENCE_GROUP_LIMIT;
      members.hidden = !input.checked;
      if (input.checked) input.setAttribute("aria-describedby", members.id);
      else input.removeAttribute("aria-describedby");
    });
    const review = _streamComposerAudienceNeedsReview(view);
    const hasMissing = directory && [...selected].some((id) => !directory.groups.has(id));
    confirm.hidden = !review || Boolean(view.audienceError);
    refresh.hidden = !view.audienceError;
    message = view.audienceError || (!directory ? "Loading roster groups…"
      : !directory.groups.size ? "No roster groups have linked player accounts."
        : !selected.size && reviewAudience ? "Choose roster groups and review their members before posting."
        : hasMissing ? "Some groups are unavailable. Confirm the available groups you want to keep."
          : review ? "The roster changed. Review the members and confirm the updated audience."
            : `Selected players and staff can see this ${_streamComposerCalendarOnly(view) ? "event" : "post"}.`);
    if (!directory && !view.audienceError && !view.requests.audience) void _streamComposerLoadAudience(view);
  } else if (!view.record.pending && _streamComposerAudienceConflict(view)) {
    message = "Remove the player poll, play review, or read confirmation, or choose an audience with players.";
  }
  if (status.textContent !== message) status.textContent = message;
}

function _streamComposerRenderSchedule(view, validation, audience) {
  const section = view.els.schedule;
  const form = view.scheduleForm;
  const { schedule, notifyTeam, tags } = view.record.draft;
  const visible = Boolean(form && !view.share && (schedule || view.canSchedule !== false));
  view.els.scheduleToggle.hidden = !visible;
  section.hidden = !visible || !schedule;
  if (!visible) return;
  const { fields, inputs, toggle, alerts, when, status } = form;
  toggle.disabled = !_streamComposerCanEdit(view);
  toggle.querySelector("span").textContent = schedule ? "Clear schedule" : "Schedule";
  toggle.setAttribute("aria-expanded", String(Boolean(schedule)));
  fields.disabled = toggle.disabled;
  fields.hidden = !schedule;
  if (!schedule) return;
  const zoneKey = JSON.stringify([view.teamTimeZone, schedule.timeZone]);
  if (form.zoneKey !== zoneKey) {
    form.zoneKey = zoneKey;
    inputs.timeZone.replaceChildren(...teamStreamScheduleTimeZones(view.teamTimeZone, schedule.timeZone)
      .map((zone) => new Option(zone.replaceAll("_", " "), zone)));
  }
  for (const name of ["date", "time", "timeZone"]) {
    if (inputs[name].value !== schedule[name]) inputs[name].value = schedule[name];
  }
  const today = teamStreamScheduleWallTime(Math.floor(Date.now() / 1000), schedule.timeZone)?.date;
  inputs.date.min = today || "";
  const audienceLabel = audience ? teamStreamAudienceLabel(audience) : "Entire team";
  if (form.audience.textContent !== audienceLabel) form.audience.textContent = audienceLabel;
  const alertPreview = audience?.kind === "staff" ? "No alert" : audience?.kind === "groups"
    ? notifyTeam ? "Players in this audience" : tags?.length ? "Tagged players in this audience" : "No alert"
    : notifyTeam ? "All active players" : tags?.length ? "Tagged players" : "No alert";
  if (alerts.textContent !== alertPreview) alerts.textContent = alertPreview;
  const dateLabel = validation.payload && teamStreamScheduleDateLabel(validation.payload.publishAt, schedule.timeZone);
  when.hidden = !dateLabel;
  const summary = when.querySelector("dd");
  if (summary.textContent !== (dateLabel || "")) summary.textContent = dateLabel || "";
  const error = view.canSchedule === false ? "Scheduling is unavailable for this account." : validation.error;
  const message = view.record.pending ? "" : error || (!validation.payload ? "Choose a publish date and time." : "");
  status.toggleAttribute("data-invalid", Boolean(error && !view.record.pending));
  if (status.textContent !== message) status.textContent = message;
}

function _streamComposerRenderPoll(view, validation) {
  const section = view.els.poll;
  const form = view.pollForm;
  section.hidden = !form || Boolean(view.share || _streamComposerCalendarOnly(view));
  if (section.hidden) return;
  const { fields, inputs, choices, toggle, status } = form;
  const { poll } = view.record.draft;
  toggle.disabled = !_streamComposerCanEdit(view);
  toggle.checked = Boolean(poll);
  fields.disabled = toggle.disabled;
  fields.hidden = !poll;
  if (!poll) return;
  for (const name of ["question", "closes", "resultsVisibility"]) {
    if (inputs[name].value !== poll[name]) inputs[name].value = poll[name];
  }
  choices.forEach((input, index) => {
    if (input.value !== poll.options[index]) input.value = poll.options[index];
  });
  const message = validation.error || "";
  if (status.textContent !== message) status.textContent = message;
}

function _streamComposerReviewPractices(view) {
  return (view.reviewPracticeCatalog || view.emptyCatalog)?.practices || [];
}

function _streamComposerRenderPlayReview(view) {
  const section = view.els.playReview;
  const form = view.reviewForm;
  section.hidden = !form || Boolean(view.share || _streamComposerCalendarOnly(view));
  if (section.hidden) return;
  const { draft } = view.record;
  const review = draft.playReview;
  const { toggle, fields, inputs, practice, status } = form;
  toggle.disabled = !_streamComposerCanEdit(view);
  toggle.checked = Boolean(review);
  fields.disabled = toggle.disabled;
  fields.hidden = !review;
  if (!review) return;
  inputs.source.value = review.source;
  if (inputs.dueDate.value !== review.dueDate) inputs.dueDate.value = review.dueDate;
  practice.hidden = review.source !== "practice";
  let practiceStatus = "";
  if (!practice.hidden) {
    const choices = _streamComposerReviewPractices(view).map(({ id, label, date }) => [id, [label, date].filter(Boolean).join(" · ")]);
    if (review.practiceId && !choices.some(([id]) => id === review.practiceId)) {
      choices.unshift([review.practiceId, review.practiceLabel || "Selected practice"]);
    }
    _streamComposerEventOptions(inputs.practiceId, choices, "Select a published practice");
    inputs.practiceId.value = review.practiceId || "";
    practiceStatus = view.requests.reviewPractice && !view.requests.reviewPractice.signal.aborted
      ? "Looking for published practices…" : view.reviewPracticeError || (!choices.length ? "No published practices found." : "");
  }
  const message = practiceStatus || _streamComposerReadPlayReview(draft).error || "";
  if (status.textContent !== message) status.textContent = message;
}

function _streamComposerEventPractices(view) {
  return (view.eventPracticeCatalog || view.emptyCatalog)?.practices || [];
}

function _streamComposerEventOptions(select, options, placeholder) {
  const next = JSON.stringify([placeholder, options]);
  if (select._teamStreamOptions === next) return;
  select._teamStreamOptions = next;
  const selected = select.value;
  select.replaceChildren(new Option(placeholder, ""), ...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => selected === value)) select.value = selected;
}

function _streamComposerRenderEvent(view) {
  const { event: section } = view.els;
  const form = view.eventForm;
  section.hidden = !form || !!view.share;
  if (section.hidden) return;
  const { fields, inputs, add, startLabel } = form;
  const event = view.record.draft.event;
  add.hidden = Boolean(event || view.edit?.eventOnly || view.calendarEntry);
  add.disabled = !_streamComposerCanEdit(view);
  add.setAttribute("aria-expanded", String(Boolean(event)));
  fields.hidden = !event;
  fields.disabled = add.disabled;
  inputs.postToBulletin.closest("label").hidden = !view.calendarEntry;
  inputs.postToBulletin.checked = view.calendarEntry && !_streamComposerCalendarOnly(view);
  if (!event) return;

  for (const name of TEAM_STREAM_EVENT_FIELDS) {
    const value = event[name] || "";
    if (name !== "practiceId" && inputs[name].value !== value) inputs[name].value = value;
  }
  inputs.dateOnly.checked = Boolean(event.dateOnly);
  const deadline = event.kind === "deadline";
  const hideRange = deadline && !event.keepDeadlineRange;
  for (const element of form.range) element.hidden = hideRange;
  for (const element of form.times) element.hidden = Boolean(event.dateOnly || (hideRange && element.hasAttribute("data-stream-event-range")));
  startLabel.textContent = deadline ? "Deadline time" : "Start time";
  inputs.startTime.required = !event.dateOnly;
  inputs.endTime.required = !event.dateOnly && !deadline;
  inputs.endDate.min = event.date || "";
  const zones = inputs.timeZone.list;
  if (zones && !zones.children.length) {
    zones.replaceChildren(...[...new Set([event.timeZone, ...TEAM_STREAM_EVENT_ZONES])].filter(Boolean)
      .map((zone) => new Option(zone, zone)));
  }

  form.game.hidden = event.kind !== "game";
  if (!form.game.hidden) {
    if (!form.gamesLoaded) {
      const schedule = typeof getSchedule === "function" ? getSchedule() : [];
      form.games = Array.isArray(schedule) ? schedule.filter((game) => game?.opponent) : [];
      form.gamesLoaded = true;
    }
    const games = form.games.map((game, index) =>
      [String(index + 1), [game.opponent, game.week, game.date].filter(Boolean).join(" · ")]);
    _streamComposerEventOptions(inputs.scheduledGame, games, games.length ? "Select a game or enter details below" : "No games on the team schedule");
    inputs.scheduledGame.disabled = !games.length;
  } else inputs.scheduledGame.value = "";
  form.practice.hidden = event.kind !== "practice";
  if (form.practice.hidden) return;
  const practices = _streamComposerEventPractices(view).map(({ id, label, date }) => [id, [label, date].filter(Boolean).join(" · ")]);
  if (event.practiceId && !practices.some(([id]) => id === event.practiceId)) {
    const label = event.practiceLabel || (event.practiceAvailable === false ? "Linked practice · Unavailable to players" : "Linked practice");
    practices.unshift([event.practiceId, label]);
  }
  _streamComposerEventOptions(inputs.practiceId, practices, "Select a practice (optional)");
  inputs.practiceId.value = event.practiceId || "";
  const searching = view.requests.eventPractice && !view.requests.eventPractice.signal.aborted;
  const status = searching ? "Looking for published practices…" : view.eventPracticeError ||
    (!practices.length ? "No published practices found." : "");
  if (form.status.textContent !== status) form.status.textContent = status;
}

function _streamComposerSyncSharePicks(view) {
  const { share, els } = view;
  if (!share?.result || share.result.practice || !share.result.plays.length) return;
  const { room, selected, alreadyPicked } = share;
  els.share.querySelectorAll("[data-stream-share-pick]").forEach((input) => {
    input.disabled = alreadyPicked.has(input.value) || (!input.checked && selected.size >= room);
  });
  const add = els.share.querySelector('[data-action="addTeamStreamShareToDraft"]');
  if (add) add.disabled = !selected.size;
  const count = els.share.querySelector("[data-stream-share-count]");
  if (count) count.textContent = `${selected.size} of ${room} open ${room === 1 ? "spot" : "spots"} selected`;
}

function _streamComposerRenderShare(view) {
  const { share, els } = view;
  els.share.hidden = !share;
  if (!share) {
    els.share.replaceChildren();
    return;
  }
  const { result, source } = share;
  const title = result?.practice?.label || source.label;
  const practice = Boolean(source.practiceId);
  const hasPlays = Boolean(result?.plays.length);
  let preview = "";
  let action = "";
  if (share.loading) {
    preview = '<p role="status">Checking the player release…</p>';
  } else if (share.error) {
    preview = `<p role="alert">${escapeHtml(share.error)}</p>`;
    action = '<button type="button" class="btn btn-primary" data-action="retryTeamStreamShare">Retry preview</button>';
  } else if (!hasPlays) {
    const message = practice ? "This practice is missing from the current player release."
      : "There are no released plays to add from this selection.";
    preview = `<p role="status">${message}</p>`;
  } else {
    const rows = result.plays.map(({ id, label, type }) => {
      const alreadyPicked = !practice && share.alreadyPicked.has(id);
      const text = `<span><strong>${escapeHtml(label)}</strong>${type ? `<small>${escapeHtml(type)}</small>` : ""}</span>`;
      return practice ? `<li>${text}</li>` : `<li><label>
        <input type="checkbox" value="${escapeAttr(id)}" data-stream-share-pick data-auth-allow-input="true"${share.selected.has(id) ? " checked" : ""}>
        ${text}${alreadyPicked ? "<small>In draft</small>" : ""}
      </label></li>`;
    }).join("");
    preview = `<ol class="team-stream-share-list">${rows}</ol>`;
    if (practice) {
      const draft = view.record.draft;
      const linked = draft.mentions.some((mention) => mention.kind === "practice" && mention.id === result.practice.id);
      const bodyLength = draft.body.length + (draft.body && !draft.body.endsWith("\n") ? 1 : 0) + result.practice.label.length + 1;
      const full = bodyLength > TEAM_STREAM_BODY_LIMIT || draft.mentions.length >= TEAM_STREAM_MENTION_LIMIT;
      const note = linked ? "This practice is already linked in the draft."
        : full ? "Make room in the message or remove a link to add this practice."
          : `The link opens all ${result.practice.playCount} ${result.practice.playCount === 1 ? "play" : "plays"} in Swipe View.`;
      preview = `<p>${note}</p>${preview}`;
      action = `<button type="button" class="btn btn-primary" data-action="addTeamStreamShareToDraft"${linked || full ? " disabled" : ""}>Add practice link</button>`;
    } else {
      preview = `<p data-stream-share-count role="status"></p>${preview}`;
      action = '<button type="button" class="btn btn-primary" data-action="addTeamStreamShareToDraft">Add to draft</button>';
    }
  }
  const unavailable = (source.unavailableCount || 0) + (result?.unavailableCount || 0);
  const warnings = [];
  if (unavailable) warnings.push(`${unavailable} ${unavailable === 1 ? "play is" : "plays are"} unavailable in the current release.`);
  if (source.omittedCount) warnings.push(`Showing the first ${source.playIds.length} collection entries. Add other plays using the draft search.`);
  els.share.innerHTML = `<h3>Review share</h3>${title ? `<p><strong>${escapeHtml(title)}</strong></p>` : ""}
    ${preview}${warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join("")}
    <div class="team-stream-share-actions"><button type="button" class="btn btn-secondary" data-action="cancelTeamStreamShare">Back to draft</button>${action}</div>`;
  _streamComposerSyncSharePicks(view);
}

function _streamComposerDetails(play) {
  return [play.type, play.diagramVersion ? "Diagram available" : ""].filter(Boolean).join(" · ");
}

function _streamComposerRenderCatalog(view) {
  const region = view.els.catalog;
  region.hidden = Boolean(view.share);
  if (view.share) return;
  if (view.catalogError) {
    region.innerHTML = `<p>${escapeHtml(view.catalogError)}</p><button type="button" class="btn btn-sm" data-action="retryTeamStreamComposerCatalog">Retry loading plays</button>`;
    return;
  }
  if (view.catalogLoading) {
    region.innerHTML = '<p role="status">Loading published plays…</p>';
    return;
  }
  if (!view.catalog?.plays.length) {
    region.innerHTML = `<p>${view.els.search.value.trim() ? "No published plays match your search." : "No plays have been published for this season."}</p>`;
    return;
  }
  const picked = new Set(view.record.draft.plays.map((play) => play.id));
  const disabled = !_streamComposerCanEdit(view) || picked.size >= TEAM_STREAM_PLAY_LIMIT;
  region.innerHTML = `<ul class="team-stream-composer-play-options">${view.catalog.plays.map((play) => {
    const added = picked.has(play.id);
    return `<li><button type="button" class="team-stream-composer-choice" data-action="addTeamStreamComposerPlay"
      data-arg="${escapeAttr(play.id)}"${disabled || added ? " disabled" : ""}>
      <span><strong>${escapeHtml(play.label)}</strong>${_streamComposerDetails(play) ? `<small>${escapeHtml(_streamComposerDetails(play))}</small>` : ""}</span>
      <span class="team-stream-composer-choice-action">${added ? "Added" : "Add"}</span>
    </button></li>`;
  }).join("")}</ul>`;
}

function _streamComposerRenderSelected(view) {
  const { plays } = view.record.draft;
  const region = view.els.selected;
  if (!plays.length) {
    region.replaceChildren();
    return;
  }
  const locked = !_streamComposerCanEdit(view);
  region.innerHTML = `<p class="team-stream-composer-selection-count">${plays.length} of ${TEAM_STREAM_PLAY_LIMIT} plays selected</p>
    <ol class="team-stream-composer-play-selected">${plays.map((play, index) => {
      const button = (direction, caption, unavailable) => `<button type="button" class="btn btn-sm" data-action="moveTeamStreamComposerPlay"
        data-arg="${escapeAttr(JSON.stringify([play.id, direction]))}" aria-label="Move ${escapeAttr(play.label)} ${caption.toLowerCase()}"${locked || unavailable ? " disabled" : ""}>${caption}</button>`;
      return `<li data-stream-picked-id="${escapeAttr(play.id)}"><strong>${escapeHtml(play.label)}</strong>
        <div class="team-stream-composer-pick-actions">${button(-1, "Up", index === 0)}${button(1, "Down", index === plays.length - 1)}
          <button type="button" class="btn btn-sm" data-action="removeTeamStreamComposerPlay" data-arg="${escapeAttr(play.id)}"
            aria-label="Remove ${escapeAttr(play.label)}"${locked ? " disabled" : ""}>Remove</button></div></li>`;
    }).join("")}</ol>`;
}

function _streamComposerRenderMentions(view) {
  const { mentions, text } = view.els;
  const choices = view.mentionChoices;
  const active = view.mentionIndex;
  const { draft } = view.record;
  const locked = !_streamComposerCanEdit(view);
  const status = view.mentionStatus ? `<p role="status">${escapeHtml(view.mentionStatus)}</p>` : "";
  const options = choices.length ? `<ul class="team-stream-composer-mention-options" id="teamStreamComposerMentionOptions" aria-label="Tag and link suggestions">
    ${choices.map((choice, index) => {
      const detail = choice.kind === "practice" ? "Practice" : choice.kind === "play" ? "Play" : _teamStreamTagDescription(choice);
      const members = _teamStreamTagMemberNames(choice);
      return `<li><button type="button" id="teamStreamMentionOption-${index}"
      class="team-stream-composer-choice${index === active ? " is-highlighted" : ""}" data-action="selectTeamStreamComposerMention"
      data-arg="${index}"><span><strong>${escapeHtml(choice.label)}</strong><small>${escapeHtml(detail)}</small></span>${members ? `<small>${escapeHtml(members)}</small>` : ""}</button></li>`;
    }).join("")}</ul>` : "";
  const links = draft.mentions.length ? `<ul class="team-stream-composer-link-list" aria-label="Links in your post">
    ${draft.mentions.map((mention) => `<li><span>${escapeHtml(mention.label)}</span><button type="button" class="btn btn-sm" data-action="unlinkTeamStreamComposerMention"
      data-arg="${mention.start}" aria-label="Remove link to ${escapeAttr(mention.label)}"${locked ? " disabled" : ""}>Remove link</button></li>`).join("")}</ul>` : "";
  const tags = draft.tags?.length ? _teamStreamTagPreviewHtml(draft.tags, "unlinkTeamStreamComposerMention", locked, !view.edit) : "";
  const review = !locked && _streamComposerTagsNeedReview(draft)
    ? `<button type="button" class="btn btn-secondary" data-action="reviewTeamStreamComposerTags"${view.requests.reviewTags ? " disabled" : ""}>Review roster tags</button>` : "";
  const html = status + options + links + tags + review;
  mentions.hidden = !html;
  if (mentions._teamStreamHtml !== html) {
    mentions.innerHTML = html;
    mentions._teamStreamHtml = html;
  }
  if (active >= 0 && choices[active]) text.setAttribute("aria-activedescendant", `teamStreamMentionOption-${active}`);
  else text.removeAttribute("aria-activedescendant");
}

function _streamComposerRenderReceipt(view) {
  const { receipt } = view.els;
  const post = view.receipt;
  receipt.hidden = !post;
  receipt.innerHTML = post ? `<article class="team-stream-composer-sent">
    <strong>${communicationIcon("circle-check")} Posted to Bulletin Board</strong>
    ${post.body ? `<p>${escapeHtml(post.body)}</p>` : ""}
    ${post.plays?.length ? `<small>${post.plays.length} ${post.plays.length === 1 ? "play" : "plays"} included</small>` : ""}
    ${post.tutorials?.length ? `<p><small>${post.tutorials.length} tutorial ${post.tutorials.length === 1 ? "video" : "videos"} attached</small></p>` : ""}
  </article>` : "";
}

function _streamComposerFocusPick(view, id) {
  const row = view.els.selected.querySelector(`[data-stream-picked-id="${CSS.escape(id)}"]`);
  (row?.querySelector("button:not(:disabled)") || view.els.search).focus({ preventScroll: true });
}

function addTeamStreamComposerPlay(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const play = view.catalog?.plays.find((item) => item.id === id);
  if (!play || draft.plays.length >= TEAM_STREAM_PLAY_LIMIT || draft.plays.some((item) => item.id === id)) return;
  const focus = view.els.catalog.contains(document.activeElement);
  if (!_streamComposerSave(view, { ...draft, plays: [...draft.plays, play] })) return;
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  if (focus) _streamComposerFocusPick(view, id);
}

function removeTeamStreamComposerPlay(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const index = draft.plays.findIndex((play) => play.id === id);
  if (index < 0) return;
  const plays = draft.plays.filter((play) => play.id !== id);
  if (!_streamComposerSave(view, { ...draft, plays })) return;
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  _streamComposerFocusPick(view, plays[Math.min(index, plays.length - 1)]?.id || "");
}

function moveTeamStreamComposerPlay(value) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  let id, direction;
  try { [id, direction] = JSON.parse(value); } catch (_) { return; }
  const { draft } = view.record;
  const index = draft.plays.findIndex((play) => play.id === id);
  const to = index + direction;
  if (index < 0 || ![-1, 1].includes(direction) || to < 0 || to >= draft.plays.length) return;
  const plays = [...draft.plays];
  [plays[index], plays[to]] = [plays[to], plays[index]];
  if (!_streamComposerSave(view, { ...draft, plays })) return;
  _streamComposerRenderSelected(view);
  _streamComposerFocusPick(view, id);
}

function _streamComposerPendingInFeed(owner, intent, status) {
  if (intent.payload.postToBulletin === false) {
    if (typeof renderTeamCalendarPending === "function") renderTeamCalendarPending();
    return false;
  }
  if (intent.payload.action === "schedule" || typeof teamStreamUpsertPost !== "function") return false;
  return teamStreamUpsertPost({
    id: intent.id, seasonId: intent.payload.seasonId, authorName: owner.authorName,
    body: intent.payload.body, bodyFormat: intent.payload.bodyFormat, plays: intent.plays, mentions: intent.mentions, tags: intent.payload.tags,
    event: intent.payload.event, tutorials: intent.tutorials, attachments: intent.attachments,
    audience: intent.audience,
    createdAt: intent.createdAt, pending: true, status,
  }) !== false;
}

function teamCalendarPendingComposerEvents(seasonId) {
  const owner = _streamComposerOwner();
  if (!owner || (seasonId !== null && typeof seasonId !== "string")) return [];
  const events = [];
  for (const key of [_streamComposerCalendarKey(owner, seasonId), _streamComposerCopyKey(owner, seasonId)]) {
    const intent = _streamComposerRead(key).pending;
    if (!intent?.id || intent.payload.seasonId !== seasonId || intent.payload.postToBulletin !== false || !intent.payload.event) continue;
    const pending = _streamComposer.sends.has(key) ? "sending" : navigator.onLine === false ? "queued" : "retry";
    events.push({ id: intent.id, event: intent.payload.event, pending, postToBulletin: false, audience: intent.audience });
  }
  return events;
}

function restoreTeamStreamPendingPost(seasonId) {
  const owner = _streamComposerOwner();
  if (!owner || (seasonId !== null && typeof seasonId !== "string")) return false;
  let restored = false;
  for (const key of [_streamComposerKey(owner, seasonId), _streamComposerCalendarKey(owner, seasonId), _streamComposerCopyKey(owner, seasonId)]) {
    const intent = _streamComposerRead(key).pending;
    if (!intent?.id || intent.payload?.seasonId !== seasonId || intent.payload.action === "schedule" || intent.payload.postToBulletin === false) continue;
    const status = _streamComposer.sends.has(key) ? "sending" : navigator.onLine === false ? "queued" : "retry";
    restored = _streamComposerPendingInFeed(owner, intent, status) || restored;
  }
  return restored;
}

function retryTeamStreamPost(id, trigger) {
  if (!id) return false;
  const owner = _streamComposerOwner();
  const state = _teamStreamState();
  const copy = owner && state?.seasonVerified && _streamComposerRead(_streamComposerCopyKey(owner, state.seasonId)).pending?.id === id;
  const calendar = owner && state?.seasonVerified && _streamComposerRead(_streamComposerCalendarKey(owner, state.seasonId)).pending?.id === id;
  const options = copy ? { eventCopy: { seasonId: state.seasonId } } : calendar ? { eventDate: "" } : {};
  if (!openTeamStreamComposer("feed", trigger, null, "", options)) return false;
  const view = _streamComposer.view;
  view.retryId = id;
  view.retryCard = trigger instanceof HTMLElement ? trigger.closest("[data-team-stream-post]") : null;
  if (view.key && view.record.pending?.id === id) return _streamComposerSend(view, view.record.pending, { retry: true });
  return true;
}

function publishTeamStreamPost() {
  return _streamComposerPublish();
}

function _streamComposerPublish({ addAnother = false } = {}) {
  const view = _streamComposer.view;
  if (!view?.key || !_streamComposerIsOpen(view) || view.waiting || view.share || view.starter || view.confirming || view.copySeasonChanged) return false;
  if (view.edit) return _streamComposerSaveEdit(view);
  if (view.record.pending) return _streamComposerSend(view, view.record.pending, { retry: true });
  const stored = _streamComposerRead(view.key);
  if (stored.pending) {
    view.record = stored;
    view.els.text.value = stored.draft.body;
    view.status = view.calendarEntry ? "An event is already waiting for confirmation." : "A post from this season is already waiting for confirmation.";
    _streamComposerRender(view);
    return false;
  }
  const { draft } = view.record;
  const calendarOnly = _streamComposerCalendarOnly(view);
  const attachments = calendarOnly ? [] : draft.attachments || [];
  const { payload: event } = _streamComposerReadEvent(draft.event);
  const { payload: playReview, error: reviewError } = calendarOnly ? {} : _streamComposerReadPlayReview(draft);
  const { payload: poll, error: pollError } = calendarOnly ? {} : _streamComposerReadPoll(draft.poll);
  const scheduling = Boolean(view.scheduleForm && draft.schedule);
  const { payload: schedule } = _streamComposerReadSchedule(draft.schedule, poll);
  const audience = _streamComposerReadAudience(view);
  if ((!draft.body.trim() && !draft.plays.length && !draft.tutorials?.length && !attachments.length && !event && !playReview && !poll) ||
      ((draft.event || view.calendarEntry) && !event) || (!calendarOnly && view.attachmentPicker.uploads.size) ||
      draft.body.length > TEAM_STREAM_BODY_LIMIT || view.composing ||
      reviewError || pollError || !audience || (scheduling && (!schedule || view.canSchedule === false)) || (!calendarOnly && _streamComposerTagsNeedReview(draft))) {
    if (pollError || scheduling || !audience) _streamComposerRenderControls(view);
    return false;
  }
  const id = crypto.randomUUID();
  const { plays, mentions, tutorials, tags } = calendarOnly ? { plays: [], mentions: [], tutorials: [], tags: [] } : draft;
  const payload = {
    id, expectedActor: view.owner.actor, expectedTeamId: view.owner.teamId,
    seasonId: view.seasonId, releaseRevision: view.revision, body: (event || poll) && !draft.body.trim() ? "" : draft.body,
    playIds: plays.map((play) => play.id),
    mentions: mentions.map(({ kind, id, start, end }) => ({ kind, id, start, end })),
    notifyTeam: !calendarOnly && draft.audience?.kind !== "staff" && draft.notifyTeam === true, ..._teamStreamTagPayload(tags || []),
    ...audience,
    ...(!calendarOnly && draft.requiresAcknowledgment === true ? { requiresAcknowledgment: true } : {}),
    ...(draft.body.trim() && draft.bodyFormat?.length ? { bodyFormat: draft.bodyFormat } : {}),
    ...(event ? { event } : {}),
    ...(view.calendarEntry ? { postToBulletin: !calendarOnly } : {}),
    ...(playReview ? { playReview } : {}),
    ...(poll ? { poll } : {}),
    ...(tutorials?.length ? { tutorials: _teamStreamTutorialRefs(tutorials) } : {}),
    ...(attachments.length ? { attachments: _teamStreamPostAttachmentRefs(attachments) } : {}),
    ...(scheduling ? { action: "schedule", ...schedule } : {}),
  };
  const intent = { id, payload, plays, mentions, tutorials, attachments, ...(addAnother ? { addAnother: true } : {}),
    audience: _streamComposerAudienceDisplay(view), createdAt: Math.floor(Date.now() / 1000) };
  const next = { ...view.record, draft, pending: intent };
  if (!_streamComposerWrite(view.key, next)) {
    _streamComposer.memory.set(view.key, view.record);
    view.status = "Couldn’t save this post for retry. Your draft is still here.";
    _streamComposerRenderControls(view);
    return false;
  }
  view.record = next;
  if (calendarOnly) _streamComposerResetAttachments(view);
  return _streamComposerSend(view, intent);
}

async function _streamComposerRequest(url, options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal: controller.signal });
    const data = await response.json().catch(() => null);
    return { response, data };
  } finally {
    clearTimeout(timeout);
  }
}

async function _streamComposerDiscardCalendarDraft(view) {
  if (!view.calendarEntry || view.eventCopy || !_streamComposerCanEdit(view) || _streamComposerCalendarDraftState(view.record) !== "draft") return false;
  const { key, record } = view;
  view.confirming = showConfirm("Discard the unsaved changes in this event draft?", {
    title: "Discard event draft?", iconName: "trash", confirmText: "Discard draft", cancelText: "Keep draft", danger: true,
  });
  _streamComposerRenderControls(view);
  const confirmed = await view.confirming;
  view.confirming = null;
  if (!_streamComposerIsOpen(view)) return false;
  if (confirmed && _streamComposerCanEdit(view) && view.key === key && view.record === record) {
    if (JSON.stringify(_streamComposerRead(key)) === JSON.stringify(record)) {
      _streamComposerClearEdit(key);
      closeTeamStreamComposer();
      return true;
    }
    view.status = "This draft changed in another tab. Close and reopen the event draft to review it.";
  }
  _streamComposerRenderControls(view);
  return false;
}

async function _streamComposerConfirmEventCancel(view) {
  if (!view.edit?.eventOnly || !_streamComposerCanEdit(view)) return false;
  const audience = view.edit.audience;
  const message = view.edit.postToBulletin === false || audience?.kind === "staff" ? "Cancellation is permanent."
    : audience?.kind === "groups" ? "Cancellation is permanent. Active players in this audience will be notified."
      : "Cancellation is permanent. Active players will be notified.";
  view.confirming = showConfirm(message, {
    title: "Cancel event?", iconName: "calendar", confirmText: "Cancel event", cancelText: "Keep event", danger: true,
  });
  _streamComposerRenderControls(view);
  const confirmed = await view.confirming;
  view.confirming = null;
  if (!_streamComposerIsOpen(view)) return false;
  if (confirmed) return _streamComposerSaveEdit(view, "event-cancel");
  _streamComposerRenderControls(view);
  return false;
}

async function _streamComposerConfirmEventChange(view, action) {
  const remove = action === "event-remove";
  if (!view.edit?.eventOnly || !view.edit.hasEvent || !_streamComposerCanEdit(view, { allowCanceled: remove })) return false;
  view.confirming = showConfirm(remove
    ? "The event will disappear from the team calendar without a cancellation notice."
    : "The original date will show as postponed, with the new date TBA.", {
    title: remove ? "Remove this event?" : "Postpone this event?", iconName: "calendar",
    confirmText: remove ? "Remove from calendar" : "Postpone event", cancelText: "Keep event", danger: remove,
  });
  _streamComposerRenderControls(view);
  const confirmed = await view.confirming;
  view.confirming = null;
  if (!_streamComposerIsOpen(view)) return false;
  if (confirmed) return _streamComposerSaveEdit(view, action);
  _streamComposerRenderControls(view);
  return false;
}

function _streamComposerSaveEdit(view, requestedAction = "") {
  if (view.edit.conflict || view.edit.seasonChanged || view.requests.edit || view.waiting || view.confirming) return false;
  const stored = _streamComposerRead(view.key);
  if (stored.pending) {
    view.record = stored;
    view.els.text.value = stored.draft.body;
    if (requestedAction && stored.pending.payload.action !== requestedAction) {
      view.status = "An event update is already waiting for confirmation.";
      _streamComposerRender(view);
      return false;
    }
    return _streamComposerSendEdit(view, stored.pending);
  }
  const { draft, baseRevision } = view.record;
  const scope = {
    id: view.edit.postId, editId: crypto.randomUUID(), expectedRevision: baseRevision,
    expectedActor: view.owner.actor, expectedTeamId: view.owner.teamId, seasonId: view.seasonId,
  };
  let payload;
  if (view.edit.eventOnly) {
    if (!view.edit.hasEvent || (view.edit.canceled && requestedAction !== "event-remove")) return false;
    if (["event-cancel", "event-postpone", "event-remove"].includes(requestedAction)) {
      payload = { ...scope, action: requestedAction };
    } else {
      const { payload: event } = _streamComposerReadEvent(draft.event);
      if (!event || view.edit.baseline === _streamComposerEventEditContent(view.edit, draft, event)) return false;
      const reschedule = requestedAction === "event-reschedule" || view.edit.postponed;
      if (reschedule && event.date === view.edit.originalDate && event.startTime === view.edit.originalStart) return false;
      payload = { ...scope, action: reschedule ? "event-reschedule" : "event-update", releaseRevision: view.revision,
        event, ..._streamComposerEventEditNotes(view.edit, draft) };
    }
  } else {
    const { payload: playReview, error: reviewError } = _streamComposerReadPlayReview(draft);
    if ((!draft.body.trim() && !draft.plays.length && !draft.tutorials?.length && !draft.attachments?.length && !view.edit.hasEvent && !view.edit.hasPoll && !playReview) ||
        view.attachmentPicker.uploads.size ||
        draft.body.length > TEAM_STREAM_BODY_LIMIT || view.composing ||
        reviewError || view.edit.baseline === _streamComposerEditContent(draft) || _streamComposerTagsNeedReview(draft) ||
        _streamComposerAudienceConflict(view)) return false;
    const tags = _teamStreamTagPayload(draft.tags || []);
    if (tags.tags) tags.tagsRevision = draft.tags.find((tag) => !tag.retained)?.revision;
    payload = {
      ...scope, action: "edit", releaseRevision: view.revision, body: draft.body, playIds: draft.plays.map((play) => play.id),
      mentions: draft.mentions.map(({ kind, id, start, end }) => ({ kind, id, start, end })),
      notifyTeam: view.edit.audience?.kind !== "staff" && draft.notifyTeam === true, ...tags,
      requiresAcknowledgment: draft.requiresAcknowledgment === true,
      ...(draft.bodyFormat?.length || view.edit.hasBodyFormat ? { bodyFormat: draft.body.trim() ? draft.bodyFormat || [] : [] } : {}),
      ...(playReview || view.edit.hasPlayReview ? { playReview } : {}),
      ...(draft.tutorials?.length || view.edit.hasTutorials ? { tutorials: _teamStreamTutorialRefs(draft.tutorials) } : {}),
      ...(draft.attachments?.length || view.edit.hasAttachments ? { attachments: _teamStreamPostAttachmentRefs(draft.attachments) } : {}),
    };
  }
  const intent = { id: scope.editId, payload };
  view.record = { ...view.record, pending: intent };
  _streamComposerWrite(view.key, view.record);
  return _streamComposerSendEdit(view, intent);
}

async function _streamComposerSendEdit(view, intent) {
  const { key, seasonId } = view;
  if (!_streamComposerIsOpen(view) || _streamComposer.sends.has(key) || view.record.pending?.id !== intent.id) return false;
  const cancel = intent.payload.action === "event-cancel";
  if (navigator.onLine === false) {
    view.status = cancel ? "Reconnect to retry cancellation." : "Reconnect to retry this edit.";
    _streamComposerRender(view);
    return false;
  }
  _streamComposer.sends.set(key, intent.id);
  view.waiting = true;
  view.status = cancel ? "Canceling the event…" : "Saving changes…";
  _streamComposerClearMentions(view);
  _streamComposerRender(view);

  let post, removed, rejected, code;
  let error = cancel ? "Cancellation is unconfirmed. Retry to check the result." : "Couldn’t confirm the edit. Retry to use the same save.";
  try {
    const { response, data } = await _streamComposerRequest("/api/team-stream", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(intent.payload),
    });
    if (response.ok && data?.ok && data.post?.id === intent.payload.id &&
        data.appliedRevision === intent.payload.expectedRevision + 1 && data.post.revision >= data.appliedRevision) {
      post = data.post;
    } else if (response.ok && data?.ok && intent.payload.action === "event-remove" &&
        data.removed === true && data.postId === intent.payload.id && data.appliedRevision === intent.payload.expectedRevision + 1) {
      removed = true;
    } else if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
      rejected = true;
      code = data?.code;
      error = data?.error || "This edit could not be saved.";
    }
  } catch (_) { /* Retrying the same edit ID can recover a lost response. */ }
  finally {
    if (_streamComposer.sends.get(key) === intent.id) _streamComposer.sends.delete(key);
  }

  const ownerIsCurrent = _streamComposerSameOwner(view.owner, view.generation);
  const active = _streamComposer.view;
  const editor = ownerIsCurrent && active?.key === key && active.record.pending?.id === intent.id &&
    _streamComposerIsOpen(active) ? active : null;
  const saved = _streamComposerRead(key);
  const samePending = saved.pending?.id === intent.id;
  if ((post || removed) && samePending) _streamComposerClearEdit(key);
  if (rejected && (samePending || editor)) {
    const original = samePending ? saved : editor.record;
    const reviewTags = ["stream_tags_changed", "stream_invalid_tag"].includes(code);
    const record = { ...original, draft: { ...original.draft, reviewTags: original.draft.reviewTags || reviewTags }, pending: null };
    if (samePending) _streamComposerWrite(key, record);
    if (editor) editor.record = record;
    if (reviewTags && ownerIsCurrent) _teamStreamInvalidateTagDirectory(_teamStreamState());
  }
  if (!ownerIsCurrent) return false;
  if (post || removed) {
    // Return focus to the existing card before it applies the confirmed
    // revision. Its keyed render preserves focus on the replacement action.
    if (editor) closeTeamStreamComposer();
    if (intent.payload.action === "event-remove") {
      invalidateTeamCalendarVisibility(_teamStreamOwner(), intent.payload.id);
      if (removed) teamStreamForgetRemovedEvent(intent.payload.id, seasonId);
      else teamStreamUpsertPost({ ...post, seasonId });
      showToast("Event removed from calendar", { type: "success" });
      return true;
    }
    const calendarOnly = post.postToBulletin === false;
    if (post.event && typeof teamCalendarEventSaved === "function") {
      teamCalendarEventSaved({ ...post, seasonId }, { selectDate: view.selectDate });
    }
    if (calendarOnly || teamStreamUpsertPost({ ...post, seasonId })) {
      if (editor) _streamComposerFocusEventCard(editor.launchCard);
      const message = ({
        "event-cancel": "Event canceled", "event-postpone": "Event postponed", "event-reschedule": "Event rescheduled",
        "event-update": "Event updated",
      })[intent.payload.action] || "Post updated";
      showToast(`✓ ${message}`, { type: "success" });
    }
    return true;
  }
  if (editor) {
    editor.waiting = false;
    editor.edit.conflict = code === "stream_edit_conflict";
    editor.edit.seasonChanged ||= code === "stream_season_changed";
    editor.edit.canceled ||= editor.edit.eventOnly && code === "stream_event_canceled";
    editor.status = editor.edit.conflict ? _streamComposerEditConflictCopy(editor.edit) : error;
    _streamComposerRender(editor);
    if (code === "stream_release_changed") void _streamComposerLoadCatalog(editor);
    if (code === "stream_event_canceled" && editor.edit.eventOnly) void _streamComposerLoadEdit(editor);
  }
  return false;
}

async function _streamComposerLookup(intent) {
  try {
    const query = new URLSearchParams({ post: intent.id });
    if (intent.payload.postToBulletin === false) query.set("calendarDetail", "1");
    const { response, data } = await _streamComposerRequest(`/api/team-stream?${query}`, {
      headers: { "X-BC-Expected-Team": intent.payload.expectedTeamId, "X-BC-Expected-Actor": intent.payload.expectedActor },
    });
    if (response.status === 404) return { missing: true };
    if (response.ok && data?.ok && data.seasonId === intent.payload.seasonId && data.post?.id === intent.id) {
      const audience = data.post.audience?.kind || "team";
      const groups = (data.post.audience?.groups || []).map(({ id }) => id).sort();
      const matchesVisibility = (data.post.postToBulletin !== false) === (intent.payload.postToBulletin !== false);
      const matchesEvent = !intent.payload.event || Object.entries(intent.payload.event).every(([key, value]) => data.post.event?.[key] === value);
      const attachmentIds = (items = []) => items.map(({ id }) => id);
      const matchesAttachments = JSON.stringify(attachmentIds(data.post.attachments)) === JSON.stringify(attachmentIds(intent.payload.attachments));
      if (matchesVisibility && matchesEvent && matchesAttachments && audience === (intent.payload.audience?.kind || "team") &&
          JSON.stringify(groups) === JSON.stringify(intent.payload.audience?.groupIds || []) && data.post.body === intent.payload.body &&
          JSON.stringify(data.post.bodyFormat || []) === JSON.stringify(intent.payload.bodyFormat || [])) return { post: data.post };
      return { conflict: true };
    }
  } catch (_) { /* A lost connection cannot confirm an outcome. */ }
  return {};
}

function _streamComposerSettle(view, intent,
  { post, scheduled, error = "", rejected = false, queued = false, reviewTags = false, reviewAudience = false } = {}) {
  const seasonId = intent.payload.seasonId;
  const scope = view.eventCopy ? _streamComposerCopyKey(view.owner, seasonId)
    : view.calendarEntry ? _streamComposerCalendarKey(view.owner, seasonId) : _streamComposerKey(view.owner, seasonId);
  const active = _streamComposer.view;
  const editor = active?.key === scope && _streamComposerIsOpen(active) ? active : null;
  const saved = _streamComposerRead(scope);
  if (saved.pending?.id !== intent.id) return;
  if (post || scheduled || rejected) {
    const record = post || scheduled ? _streamComposerBlank() : {
      ...saved,
      draft: { ...saved.draft, reviewTags: saved.draft.reviewTags || reviewTags,
        reviewAudience: saved.draft.reviewAudience || reviewAudience }, pending: null,
    };
    _streamComposerWrite(scope, record);
    if (editor) {
      editor.record = record;
      if (post && intent.addAnother && saved.draft.audience) {
        editor.record = { ...record, draft: { ...record.draft, audience: saved.draft.audience } };
      }
      if (rejected && editor.calendarEntry && !editor.eventCopy) editor.els.title.textContent = "Resume event draft";
      editor.els.text.value = record.draft.body;
      editor.receipt = post || null;
      if (reviewAudience) {
        editor.audienceDirectory = null;
        editor.audienceError = "";
      }
    }
  }
  if (!_streamComposerSameOwner(view.owner, view.generation)) return;
  if (scheduled) {
    if (editor) closeTeamStreamComposer();
    if (scheduled.status === "published") void refreshTeamStream();
    else if (typeof refreshScheduledTeamStreamPosts === "function") void refreshScheduledTeamStreamPosts();
    const message = scheduled.status === "published" ? "✓ Post published"
      : scheduled.status === "blocked" ? "Check this post in Scheduled posts." : "✓ Post scheduled";
    showToast(message, { type: scheduled.status === "blocked" ? "warning" : "success" });
    return;
  }
  if (post) {
    const calendarOnly = post.postToBulletin === false;
    const published = { ...post, seasonId };
    if (post.event && typeof teamCalendarEventSaved === "function") {
      teamCalendarEventSaved(published, { selectDate: view.selectDate, copiedFrom: saved.copySourceId });
    }
    const visible = !calendarOnly && teamStreamUpsertPost(published);
    if (calendarOnly || visible) showToast(calendarOnly ? "✓ Event saved to calendar" : "✓ Posted to Bulletin Board", { type: "success" });
    if (view.calendarEntry && editor) {
      if (!intent.addAnother) {
        closeTeamStreamComposer();
        return;
      }
      editor.waiting = false;
      editor.receipt = null;
      editor.els.title.textContent = "New event";
      _streamComposerAddEvent(editor, post.event.date);
    }
  } else if (rejected) {
    if (intent.payload.postToBulletin === false) {
      if (typeof renderTeamCalendarPending === "function") renderTeamCalendarPending();
    } else if (typeof teamStreamRemovePendingPost === "function") teamStreamRemovePendingPost(intent.id);
  } else if (intent.payload.action !== "schedule") {
    _streamComposerPendingInFeed(view.owner, intent, queued ? "queued" : "retry");
  }
  if (editor) {
    editor.waiting = false;
    editor.status = error;
    _streamComposerRender(editor);
  } else if (rejected && typeof showToast === "function") {
    showToast(error || "This post needs changes. Reopen the composer to review the saved draft.", { type: "warning" });
  }
}

async function _streamComposerResume(view, intent) {
  const scheduling = intent.payload.action === "schedule";
  const item = intent.payload.postToBulletin === false ? "event" : "post";
  if (_streamComposer.sends.has(view.key)) {
    view.waiting = true;
    view.status = scheduling ? "Waiting for the team to confirm this schedule…" : `Waiting for the team to confirm this ${item}…`;
    _streamComposerRender(view);
    return;
  }
  const online = navigator.onLine !== false;
  if (scheduling) {
    view.status = online ? "Schedule unconfirmed. Retry to check the result." : "Schedule saved on this device. Reconnect to retry.";
    _streamComposerRender(view);
    return;
  }
  const offline = item === "event" ? "Event saved on this device. Reconnect to retry." : "Post saved on this device. Reconnect to retry.";
  view.status = online ? `Checking for a saved ${item}…` : offline;
  _streamComposerRender(view);
  if (!online) return;
  const outcome = await _streamComposerLookup(intent);
  if (!_streamComposerIsOpen(view) || _streamComposer.sends.has(view.key) || view.record.pending?.id !== intent.id) return;
  if (outcome.post) _streamComposerSettle(view, intent, outcome);
  else {
    view.status = item === "event" ? "Saving is unconfirmed. Retry to use the same event."
      : "Posting is unconfirmed. Retry to use the same saved post.";
    _streamComposerRenderControls(view);
  }
}

async function _streamComposerSend(view, intent, { retry = false } = {}) {
  const key = view.key;
  if (!_streamComposerIsOpen(view) || _streamComposer.sends.has(key) || view.record.pending?.id !== intent.id) return false;
  const scheduling = intent.payload.action === "schedule";
  const calendarOnly = intent.payload.postToBulletin === false;
  if (navigator.onLine === false) {
    const message = scheduling ? "Schedule saved on this device. Reconnect to retry."
      : calendarOnly ? "Event saved on this device. Reconnect to retry." : "Post saved on this device. Reconnect to retry.";
    _streamComposerSettle(view, intent, { queued: true, error: message });
    return false;
  }

  _streamComposer.sends.set(key, intent.id);
  view.waiting = true;
  view.status = scheduling ? "Scheduling post…" : calendarOnly ? "Saving event…" : "Posting to Bulletin Board…";
  view.receipt = null;
  _streamComposerClearMentions(view);
  _streamComposerRender(view);
  if (!scheduling) {
    const visible = _streamComposerPendingInFeed(view.owner, intent, "sending");
    if (view.origin === "feed" && visible) {
      closeTeamStreamComposer();
      // The posting state replaces Retry. The card survives both renders.
      const card = view.retryCard;
      if (retry && card?.isConnected && card.getClientRects().length && !hasBlockingAppLayer()) {
        card.tabIndex = -1;
        focusLayerElement(card);
      }
    }
  }

  const canContinue = () => _streamComposerSameOwner(view.owner, view.generation) && view.seasonId === intent.payload.seasonId;
  const unconfirmed = scheduling ? "Couldn’t confirm the schedule. Retry to use the same saved post."
    : calendarOnly ? "Couldn’t confirm the save. Retry to use the same event." : "Couldn’t confirm the post. Retry to use the same saved post.";
  try {
    if (retry && !scheduling) {
      const existing = await _streamComposerLookup(intent);
      if (!canContinue()) return false;
      if (existing.post) {
        _streamComposerSettle(view, intent, existing);
        return true;
      }
    }
    const { response, data } = await _streamComposerRequest("/api/team-stream", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(intent.payload),
    });
    const reviewAudience = intent.payload.audience?.kind === "groups" &&
      ["stream_audience_changed", "stream_invalid_audience"].includes(data?.code);
    if (scheduling) {
      if (response.ok && data?.ok && data.seasonId === intent.payload.seasonId && data.item?.id === intent.id) {
        _streamComposerSettle(view, intent, { scheduled: data.item });
        return true;
      }
      const rejected = data?.ok === false && response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
      const reviewTags = rejected && ["stream_tags_changed", "stream_invalid_tag"].includes(data?.code);
      if (reviewTags && canContinue()) _teamStreamInvalidateTagDirectory(_teamStreamState());
      _streamComposerSettle(view, intent, { rejected, reviewTags, reviewAudience, error: data?.error || unconfirmed });
      if (data?.code === "stream_release_changed" && _streamComposerIsOpen(view)) void _streamComposerLoadCatalog(view);
      return false;
    }
    if (response.ok && data?.ok && data.post?.id === intent.id) {
      _streamComposerSettle(view, intent, { post: data.post });
      return true;
    }
    if (!canContinue()) return false;
    const invalidEvent = response.status === 400 && data?.code === "stream_invalid_event";
    const tutorialDenied = response.status === 403 && data?.code === "stream_tutorial_denied";
    if (response.status === 409 || response.status === 422 || response.status >= 500 || invalidEvent || tutorialDenied) {
      const existing = await _streamComposerLookup(intent);
      if (existing.post) {
        _streamComposerSettle(view, intent, existing);
        return true;
      }
      const reviewTags = ["stream_tags_changed", "stream_invalid_tag"].includes(data?.code);
      const attachmentUnavailable = data?.code === "attachment_unavailable";
      if ((existing.missing && (response.status === 422 || data?.code === "stream_release_changed" || reviewTags || reviewAudience || invalidEvent || tutorialDenied || attachmentUnavailable)) ||
          (existing.conflict && data?.code === "stream_id_conflict")) {
        if (reviewTags) _teamStreamInvalidateTagDirectory(_teamStreamState());
        _streamComposerSettle(view, intent, { rejected: true, reviewTags, reviewAudience,
          error: data?.error || "Review your saved draft before trying again." });
        if (data?.code === "stream_release_changed" && _streamComposerIsOpen(view)) void _streamComposerLoadCatalog(view);
        return false;
      }
    }
    _streamComposerSettle(view, intent, { error: data?.error || unconfirmed });
    return false;
  } catch (_) {
    if (!canContinue()) return false;
    if (!scheduling) {
      const existing = await _streamComposerLookup(intent);
      if (existing.post) {
        _streamComposerSettle(view, intent, existing);
        return true;
      }
    }
    _streamComposerSettle(view, intent, { error: unconfirmed });
    return false;
  } finally {
    if (_streamComposer.sends.get(key) === intent.id) _streamComposer.sends.delete(key);
    if (calendarOnly && typeof renderTeamCalendarPending === "function") renderTeamCalendarPending();
    const active = _streamComposer.view;
    if (active?.key === key && _streamComposerIsOpen(active)) {
      active.waiting = false;
      _streamComposerRender(active);
    }
  }
}

document.addEventListener("visibilitychange", () => {
  const view = _streamComposer.view;
  if (!document.hidden && view?.key && !view.edit && _streamComposerIsOpen(view) && view.record.pending && !view.waiting) {
    void _streamComposerResume(view, view.record.pending);
  }
});

window.addEventListener("bc-auth-context-changed", () => {
  _streamComposer.generation += 1;
  closeTeamStreamComposer({ returnFocus: false });
  _streamComposer.memory.clear();
});
