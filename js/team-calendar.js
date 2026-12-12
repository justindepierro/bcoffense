/* Dashboard calendar is scoped to the signed-in account and reads published dates independently of the feed. */
const TEAM_CALENDAR_REFRESH_MS = 20_000;
const TEAM_CALENDAR_PREVIEW_DATES = 5;
const TEAM_CALENDAR_DATE_TOOLS = {
  month: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }),
  monthName: new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" }),
  day: new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }),
  agendaDay: new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }),
  weekday: new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }),
};
let _teamCalendar = null;
let _teamCalendarDetail = null;
let _teamCalendarSubscription = null;

function _teamCalendarToday() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

function _teamCalendarDate(date) {
  return new Date(`${date}T12:00:00Z`);
}

function _teamCalendarAt(date, event) {
  return event.date <= date && date <= (event.endDate || event.date);
}

function _teamCalendarSpansMonth(event, month) {
  return event.date.slice(0, 7) <= month && (event.endDate || event.date).slice(0, 7) >= month;
}

function _teamCalendarEventKind(event) {
  return Object.hasOwn(TEAM_STREAM_EVENT_LABELS, event.kind) ? event.kind : "";
}

function _teamCalendarSection(home) {
  let section = document.getElementById("teamCalendarHome");
  if (!section) {
    section = document.createElement("section");
    section.id = "teamCalendarHome";
    section.className = "team-calendar";
    section.setAttribute("aria-labelledby", "teamCalendarTitle");
    section.innerHTML = `<header class="team-calendar-head">
      <h3 id="teamCalendarTitle">${communicationIcon("calendar")} Team calendar</h3>
      <div class="team-calendar-head-actions" data-team-calendar-head-actions>
        <button type="button" class="btn btn-ghost" data-team-calendar-action="today">Today</button>
        <button type="button" class="btn btn-ghost" data-team-calendar-action="subscribe" aria-haspopup="dialog">Subscribe</button>
        <button type="button" class="btn btn-primary" data-team-calendar-action="add" hidden>${communicationIcon("plus")} <span>Add event</span></button>
      </div>
    </header>
    <section class="team-calendar-follow-up" data-team-calendar-follow-up aria-labelledby="teamCalendarFollowUpTitle" hidden>
      <h4 id="teamCalendarFollowUpTitle">Postponed events need a new date</h4>
      <ul data-team-calendar-postponed></ul>
    </section>
    <div class="team-calendar-copy" data-team-calendar-clipboard hidden>
      <p class="team-calendar-status" data-team-calendar-copy-status role="status" tabindex="-1"></p>
      <div class="team-calendar-copy-actions">
        <button type="button" class="btn btn-secondary" data-team-calendar-action="paste" hidden>${communicationIcon("copy")} <span>Paste event here</span></button>
        <button type="button" class="btn btn-secondary" data-team-calendar-action="copy-next-week" hidden>${communicationIcon("arrow-right")} Copy to next week</button>
        <button type="button" class="btn btn-ghost" data-team-calendar-action="clear-copy" hidden>Clear copy</button>
        <button type="button" class="btn btn-ghost" data-team-calendar-action="discard-copy" hidden>Discard copied draft</button>
      </div>
    </div>
    <div class="team-calendar-layout">
      <div>
        <div class="team-calendar-month-nav">
          <button type="button" class="btn btn-ghost" data-team-calendar-action="previous" aria-label="Previous month">${communicationIcon("chevron-left")}</button>
          <h4 id="teamCalendarMonth" aria-live="polite">
            <button type="button" class="btn btn-ghost team-calendar-month-trigger" data-team-calendar-action="choose-month"
              aria-expanded="false" aria-controls="teamCalendarMonthPicker" aria-describedby="teamCalendarMonthHint">
              <span data-team-calendar-month></span>
              ${communicationIcon("chevron-down")}
            </button>
          </h4>
          <button type="button" class="btn btn-ghost" data-team-calendar-action="next" aria-label="Next month">${communicationIcon("chevron-right")}</button>
        </div>
        <span class="sr-only" id="teamCalendarMonthHint">Choose a month and year</span>
        <form class="team-calendar-month-picker" id="teamCalendarMonthPicker" data-team-calendar-month-picker hidden>
          <label>Month <select name="month" data-auth-allow-input="true" required>${Array.from({ length: 12 }, (_, index) =>
            `<option value="${String(index + 1).padStart(2, "0")}">${escapeHtml(TEAM_CALENDAR_DATE_TOOLS.monthName.format(Date.UTC(2026, index, 1, 12)))}</option>`).join("")}</select></label>
          <label>Year <input name="year" type="number" inputmode="numeric" min="1" max="9999" data-auth-allow-input="true" required /></label>
          <div class="team-calendar-month-picker-actions">
            <button type="button" class="btn btn-ghost" data-team-calendar-action="cancel-month">Cancel</button>
            <button type="submit" class="btn btn-primary">Go to month</button>
          </div>
        </form>
        <span class="sr-only" id="teamCalendarKeyboardHint">Use arrow keys to move through dates, Home and End to move within a week, and Page Up and Page Down to change months. Hold Shift with Page Up or Page Down to change years.</span>
        <div class="team-calendar-month" data-team-calendar-grid role="group" aria-labelledby="teamCalendarMonth" aria-describedby="teamCalendarKeyboardHint"></div>
      </div>
      <div class="team-calendar-agenda">
        <div class="team-calendar-agenda-head">
          <h4 id="teamCalendarAgendaTitle" data-team-calendar-agenda-title aria-live="polite" tabindex="-1">Events this month</h4>
          <div class="team-calendar-agenda-actions" data-team-calendar-agenda-actions>
            <button type="button" class="btn btn-ghost" data-team-calendar-action="all" hidden>${communicationIcon("arrow-left")} Back to month</button>
            <button type="button" class="btn btn-ghost" data-team-calendar-action="toggle-agenda"
              aria-controls="teamCalendarAgendaEvents" aria-expanded="false" hidden>Show full month</button>
          </div>
        </div>
        <p class="team-calendar-agenda-summary" data-team-calendar-agenda-summary aria-live="polite" hidden></p>
        <div class="team-calendar-events" id="teamCalendarAgendaEvents" data-team-calendar-events></div>
        <p class="team-calendar-status" data-team-calendar-status role="status"></p>
        <button type="button" class="btn btn-secondary" data-team-calendar-action="retry" hidden>${communicationIcon("refresh")} Retry</button>
        <button type="button" class="btn btn-secondary" data-team-calendar-action="more" hidden>Load more events</button>
      </div>
    </div>`;
    section.addEventListener("click", _teamCalendarClick);
    section.addEventListener("keydown", _teamCalendarDayKey);
    section.addEventListener("submit", _teamCalendarJumpMonth);
  }
  if (section.nextElementSibling !== home) home.before(section);
  return section;
}

function resetTeamCalendar() {
  _teamCalendar?.request?.controller.abort();
  _teamCalendar?.copyRequest?.abort();
  if (_teamCalendar) _teamCalendarSetMonthPicker(_teamCalendar, false);
  closeTeamCalendarEvent({ returnFocus: false });
  _teamCalendarCloseSubscription({ returnFocus: false });
  _teamCalendar = null;
  const section = document.getElementById("teamCalendarHome");
  if (section) {
    section.hidden = true;
    section.querySelector("[data-team-calendar-grid]").replaceChildren();
    section.querySelector("[data-team-calendar-events]").replaceChildren();
    section.querySelector("[data-team-calendar-clipboard]").hidden = true;
    section.querySelector("[data-team-calendar-postponed]").replaceChildren();
    section.querySelector("[data-team-calendar-follow-up]").hidden = true;
  }
}

function _teamCalendarClearMonth(state) {
  state.request?.controller.abort();
  state.request = null;
  state.events.clear();
  state.nextCursor = null;
  state.checkedAt = 0;
  state.checked = false;
  state.loadedPages = 0;
  state.failedCursor = "";
  state.error = "";
}

function _teamCalendarClearScopedEvents(state) {
  state.postponed = [];
  state.pending.clear();
  state.accepted.clear();
  state.sequences.clear();
  _teamCalendarClearCopy(state);
  closeTeamCalendarEvent({ returnFocus: false });
  _teamCalendarCloseSubscription({ returnFocus: false });
}

function renderTeamCalendar(stream, home, canCompose) {
  if (!stream || !home?.isConnected) return;
  const section = _teamCalendarSection(home);
  if (_teamCalendar?.owner !== stream.owner) {
    resetTeamCalendar();
    _teamCalendar = {
      owner: stream.owner, section, month: _teamCalendarToday().slice(0, 7), selectedDay: "", focusDay: "", agendaExpanded: false,
      events: new Map(), pending: new Map(), accepted: new Map(), checkedAt: 0, checked: false, error: "",
      sequences: new Map(), postponed: [],
      loadedPages: 0, failedCursor: "", nextCursor: null, request: null, season: undefined, responseSeason: undefined, scopeBlocked: false,
      canCompose: false, copied: null, copyRequest: null, copyError: "",
    };
  }
  const state = _teamCalendar;
  state.canCompose = canCompose;
  section.hidden = false;
  section.querySelector('[data-team-calendar-action="add"]').hidden = !canCompose;
  if (stream.seasonVerified && state.season !== stream.seasonId) {
    _teamCalendarClearCopy(state);
    if (state.season !== undefined || state.responseSeason !== stream.seasonId) {
      closeTeamCalendarEvent({ returnFocus: false });
      _teamCalendarCloseSubscription({ returnFocus: false });
    }
    state.season = stream.seasonId;
    if (state.responseSeason !== undefined && state.responseSeason !== state.season) {
      _teamCalendarClearMonth(state);
      state.postponed = [];
      state.pending.clear();
      state.accepted.clear();
      state.sequences.clear();
    }
  }
  const pending = new Map();
  if (!state.scopeBlocked && (state.responseSeason === undefined || state.season === undefined || state.responseSeason === state.season)) {
    for (const post of stream.posts.values()) {
      if (!post.event) continue;
      if (post.pending) {
        pending.set(post.id, { id: post.id, event: post.event, pending: post.status || "sending" });
        continue;
      }
      const sequence = post.event.sequence || 0;
      const previous = state.sequences.get(post.id) || 0;
      if (sequence > previous) state.sequences.set(post.id, sequence);
      if (state.pending.has(post.id) || (sequence > previous && sequence > (state.events.get(post.id)?.event.sequence || 0))) {
        state.accepted.set(post.id, { id: post.id, event: post.event });
        _teamCalendarInvalidate(state);
      }
    }
  }
  state.pending = pending;
  _teamCalendarRender(state);
  refreshTeamCalendar();
}

function _teamCalendarInvalidate(state) {
  if (state.request?.after) return;
  state.checkedAt = 0;
  state.request?.controller.abort();
  state.request = null;
}

function invalidateTeamCalendarVisibility(owner, id) {
  const state = _teamCalendar;
  if (!state || state.owner !== owner) return;
  if (_teamCalendarDetail?.id === id) closeTeamCalendarEvent();
  state.postponed = state.postponed.filter((item) => item.id !== id);
  state.pending.delete(id);
  state.accepted.delete(id);
  state.sequences.delete(id);
  _teamCalendarClearMonth(state);
  _teamCalendarRender(state);
  refreshTeamCalendar();
}

function refreshTeamCalendar() {
  const state = _teamCalendar;
  if (!state || state.owner !== _teamStreamOwner() || !_teamStreamHomeVisible() || state.request ||
      Date.now() - state.checkedAt < TEAM_CALENDAR_REFRESH_MS) return;
  void _teamCalendarLoad(state);
}

async function _teamCalendarReadPage(owner, month, after, controller) {
  const [teamId, actor] = JSON.parse(owner);
  const query = new URLSearchParams({ month });
  if (after) query.set("after", after);
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`/api/team-calendar?${query}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor },
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok || data.month !== month || !Array.isArray(data.events)) {
      throw Object.assign(new Error("Couldn’t load team events. Try again."), { status: response.status });
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function _teamCalendarAfterCursor({ id, event }, [date, time, cursorId]) {
  if (event.date !== date) return event.date > date;
  const startTime = event.startTime || "";
  if (startTime !== time) return startTime > time;
  return id > cursorId;
}

function _teamCalendarPruneAccepted(state, acceptedBeforeRead, events, after) {
  const lower = after ? after.split("|") : null;
  const upper = state.nextCursor ? state.nextCursor.split("|") : null;
  for (const [id, item] of acceptedBeforeRead) {
    // An append might have started before a locally saved event finished.
    if (state.accepted.get(id) !== item) continue;
    const listed = events.get(id);
    if (listed) {
      if ((listed.event.sequence || 0) >= (item.event.sequence || 0)) state.accepted.delete(id);
      continue;
    }
    const startsBeforeItem = !lower || (lower.length === 3 && _teamCalendarAfterCursor(item, lower));
    const endsAtOrAfterItem = !upper || (upper.length === 3 && !_teamCalendarAfterCursor(item, upper));
    if ((startsBeforeItem && endsAtOrAfterItem) || (!after && !_teamCalendarSpansMonth(item.event, state.month))) {
      state.accepted.delete(id);
    }
  }
}

async function _teamCalendarLoad(state, after = "", trigger = null) {
  if (state.request || state.owner !== _teamStreamOwner()) return;
  state.checkedAt = Date.now();
  if (navigator.onLine === false) {
    state.failedCursor = after;
    state.error = "You’re offline. Reconnect to check team events.";
    _teamCalendarRender(state);
    return;
  }
  const month = state.month;
  const controller = new AbortController();
  const request = { controller, after, trigger };
  state.request = request;
  state.error = "";
  _teamCalendarRender(state);
  const current = () => _teamCalendar === state && state.request === request && state.owner === _teamStreamOwner();
  // Fetch the same span on refresh. Committing pages together avoids dropping
  // dates from later pages or mixing old and refreshed pagination boundaries.
  const events = new Map();
  const acceptedBeforeRead = new Map(state.accepted);
  const previousSeason = state.responseSeason !== undefined ? state.responseSeason : state.season;
  let pageLimit = after ? 1 : Math.max(1, state.loadedPages);
  let loadedPages = 0;
  let seasonId = previousSeason;
  let cursor = after;
  let retryCursor = after;
  let postponed;
  try {
    do {
      const data = await _teamCalendarReadPage(state.owner, month, cursor, controller);
      if (!current()) return;
      if ((after || loadedPages) && seasonId !== data.seasonId) {
        _teamCalendarClearMonth(state);
        _teamCalendarClearScopedEvents(state);
        state.responseSeason = data.seasonId;
        void _teamCalendarLoad(state);
        return;
      }
      if (seasonId !== data.seasonId) pageLimit = 1;
      seasonId = data.seasonId;
      if (!cursor) postponed = Array.isArray(data.postponed) ? data.postponed : [];
      cursor = data.nextCursor || null;
      loadedPages += 1;
      for (const item of data.events) events.set(item.id, item);
    } while (cursor && loadedPages < pageLimit);

    if (previousSeason !== undefined && previousSeason !== seasonId) _teamCalendarClearScopedEvents(state);
    state.responseSeason = seasonId;
    if (postponed) state.postponed = postponed;
    state.scopeBlocked = false;
    state.nextCursor = cursor;
    if (after) {
      for (const [id, item] of events) state.events.set(id, item);
      state.loadedPages += loadedPages;
    } else {
      state.events = events;
      state.loadedPages = loadedPages;
    }
    _teamCalendarPruneAccepted(state, acceptedBeforeRead, events, after);
    state.checked = true;
    state.checkedAt = Date.now();
    _teamCalendarReconcileDetail(state);
  } catch (error) {
    if (!current()) return;
    if ([401, 403, 409].includes(error.status)) {
      retryCursor = "";
      state.scopeBlocked = true;
      state.events.clear();
      _teamCalendarClearScopedEvents(state);
      state.nextCursor = null;
      state.loadedPages = 0;
      state.responseSeason = undefined;
    }
    state.error = "Couldn’t load team events. Try again.";
  } finally {
    if (current()) {
      const keepFocus = trigger && document.activeElement === trigger;
      state.failedCursor = state.error ? retryCursor : "";
      state.request = null;
      _teamCalendarRender(state);
      if (keepFocus && trigger.hidden) _teamCalendarFocusAfterLoad(state, events);
    }
  }
}

function _teamCalendarFocusAfterLoad(state, events) {
  const { section } = state;
  const action = state.error ? "retry" : "more";
  const next = section.querySelector(`[data-team-calendar-action="${action}"]:not([hidden])`);
  const event = Array.from(section.querySelectorAll("[data-team-calendar-post]"))
    .find((button) => events.has(button.dataset.teamCalendarPost));
  const target = next || event || section.querySelector("[data-team-calendar-agenda-title]");
  scrollElementWithinPanel(target, { behavior: "auto" });
  target.focus({ preventScroll: true });
}

function _teamCalendarEvents(state) {
  const events = new Map([...state.events, ...state.accepted, ...state.pending]);
  if (state.season !== undefined && state.season === state.responseSeason) {
    for (const pending of teamCalendarPendingComposerEvents(state.season)) events.set(pending.id, pending);
  }
  return [...events.values()].filter(({ event }) => event?.date && _teamCalendarSpansMonth(event, state.month))
    .sort((a, b) => a.event.date.localeCompare(b.event.date) || (a.event.startTime || "").localeCompare(b.event.startTime || "") ||
      a.event.title.localeCompare(b.event.title) || a.id.localeCompare(b.id));
}

function renderTeamCalendarPending() {
  if (_teamCalendar) _teamCalendarRender(_teamCalendar);
}

function teamCalendarEventSaved(post, { selectDate = false, copiedFrom } = {}) {
  const state = _teamCalendar;
  if (!post?.event?.date || !state || state.owner !== _teamStreamOwner()) return;
  const expectedSeason = state.season !== undefined ? state.season : state.responseSeason;
  if (expectedSeason !== undefined && post.seasonId !== expectedSeason) return;
  if (state.scopeBlocked) {
    _teamCalendarInvalidate(state);
    refreshTeamCalendar();
    return;
  }
  const { id, event, postToBulletin, audience } = post;
  state.postponed = state.postponed.filter((item) => item.id !== id);
  if (event.status === "postponed") state.postponed.push({ id, title: event.title, date: event.date });
  if (copiedFrom && state.copied?.id === copiedFrom) state.copied.lastSavedDate = event.date;
  state.accepted.set(id, { id, event, postToBulletin, audience });
  state.sequences.set(id, event.sequence || 0);
  refreshTeamCalendarEventDetail(id);

  _teamCalendarInvalidate(state);
  if (selectDate && _teamStreamHomeVisible()) {
    const selected = state.selectedDay ? event.date : "";
    _teamCalendarShowMonth(state, event.date.slice(0, 7), selected, event.date);
  }
  _teamCalendarRender(state);
  refreshTeamCalendar();
}

function openTeamCalendarComposer(trigger) {
  const home = _teamStreamHomeVisible();
  const state = home && _teamCalendar?.owner === _teamStreamOwner() ? _teamCalendar : null;
  const today = _teamCalendarToday();
  const date = state?.selectedDay || (state && !today.startsWith(state.month) ? `${state.month}-01` : today);
  return openTeamStreamEventComposer(trigger, date, { selectDate: home });
}

async function _teamCalendarReadEvent(id, controller) {
  return _teamStreamRead(new URLSearchParams({ post: id, calendarDetail: "1" }), controller);
}

function _teamCalendarGetDetailPost(id) {
  const view = _teamCalendarDetail;
  return view?.id === id && view.state.owner === _teamStreamOwner() ? view.post : null;
}

function _teamCalendarOpenDetail(state, id, trigger) {
  closeTeamCalendarEvent({ returnFocus: false });
  const overlay = document.createElement("div");
  overlay.id = "teamCalendarEventDetail";
  overlay.className = "custom-modal-overlay visible";
  overlay.innerHTML = `<section class="custom-modal team-calendar-detail" role="dialog" aria-modal="true" aria-labelledby="teamCalendarEventDetailTitle">
    <header class="custom-modal-header">
      <h2 id="teamCalendarEventDetailTitle" class="custom-modal-title">Event details</h2>
      <button type="button" class="btn btn-ghost" data-team-calendar-dismiss aria-label="Close event details">${communicationIcon("x")}</button>
    </header>
    <div class="custom-modal-body team-calendar-detail-body">
      <p data-team-calendar-detail-status role="status">Loading event…</p>
      <button type="button" class="btn btn-secondary" data-team-calendar-detail-retry hidden>${communicationIcon("refresh")} Retry</button>
      <div data-team-calendar-detail-content></div>
    </div>
  </section>`;
  const view = {
    state, id, trigger, overlay, post: null, controller: null,
    dismiss: overlay.querySelector("[data-team-calendar-dismiss]"),
    status: overlay.querySelector("[data-team-calendar-detail-status]"),
    retry: overlay.querySelector("[data-team-calendar-detail-retry]"),
    content: overlay.querySelector("[data-team-calendar-detail-content]"),
  };
  _teamCalendarDetail = view;
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-team-calendar-dismiss]")) closeTeamCalendarEvent();
    else if (!view.controller && event.target.closest("[data-team-calendar-detail-retry]")) void _teamCalendarLoadDetail(view);
    else if (event.target.closest("[data-team-calendar-detail-bulletin]") &&
        view.post && view.post.postToBulletin !== false && state.owner === _teamStreamOwner()) {
      closeTeamCalendarEvent({ returnFocus: false });
      void openTeamStreamPost(id, trigger);
    }
  });
  // The event editor stacks above this dialog and returns focus here on close.
  document.getElementById("teamStreamComposerOverlay").before(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".team-calendar-detail-body"),
    initialFocus: "[data-team-calendar-dismiss]", returnFocus: trigger, onEscape: closeTeamCalendarEvent,
  });
  void _teamCalendarLoadDetail(view);
}

function closeTeamCalendarEvent({ returnFocus = true } = {}) {
  const view = _teamCalendarDetail;
  if (!view) return;
  _teamCalendarDetail = null;
  view.controller?.abort();
  closeLayer(view.overlay, { returnFocus });
  view.overlay.remove();
  if (!returnFocus || view.trigger.getClientRects().length) return;
  const { section } = view.state;
  const replacement = section.querySelector(`[data-team-calendar-post="${CSS.escape(view.id)}"]`);
  const target = replacement || section.querySelector('[data-team-calendar-day][tabindex="0"]');
  scrollElementWithinPanel(target, { behavior: "auto" });
  target?.focus({ preventScroll: true });
}

function refreshTeamCalendarEventDetail(id) {
  if (_teamCalendarDetail?.id !== id) return false;
  void _teamCalendarLoadDetail(_teamCalendarDetail);
  return true;
}

function _teamCalendarReconcileDetail(state) {
  const view = _teamCalendarDetail;
  if (view?.state !== state || view.controller || !view.post) return;
  const event = view.post.event;
  const listed = state.events.get(view.id)?.event;
  const changed = listed && (listed.sequence || 0) > (event.sequence || 0);
  const missing = !listed && !state.nextCursor && _teamCalendarSpansMonth(event, state.month);
  if (changed || missing) void _teamCalendarLoadDetail(view);
}

function _teamCalendarDetailFocusTarget(content, previous) {
  const attribute = ["data-team-stream-calendar", "data-team-calendar-detail-bulletin", "data-event-rsvp-choice", "data-event-rsvp-retry", "data-event-rsvp-roster"]
    .find((name) => previous.hasAttribute(name));
  if (attribute) {
    return content.querySelector(`[${attribute}="${CSS.escape(previous.getAttribute(attribute))}"]:not([hidden])`);
  }
  if (previous.dataset.action) {
    return Array.from(content.querySelectorAll(`[data-action="${CSS.escape(previous.dataset.action)}"]:not([hidden])`))
      .find((control) => control.dataset.arg === previous.dataset.arg);
  }
  const href = previous.getAttribute("href");
  return href ? content.querySelector(`a[href="${CSS.escape(href)}"]`) : null;
}

async function _teamCalendarLoadDetail(view) {
  const { state, id, dismiss, status, retry, content } = view;
  if (_teamCalendarDetail !== view || state.owner !== _teamStreamOwner()) return;
  view.controller?.abort();
  const controller = new AbortController();
  view.controller = controller;
  if (!view.post) status.textContent = "Loading event…";
  retry.setAttribute("aria-disabled", "true");
  const current = () => _teamCalendarDetail === view && view.controller === controller && state.owner === _teamStreamOwner();
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to load this event.");
    const { post, seasonId, canPublish } = await _teamCalendarReadEvent(id, controller);
    if (!current()) return;
    const expectedSeason = state.season !== undefined ? state.season : state.responseSeason;
    if ((expectedSeason !== undefined && seasonId !== expectedSeason) || post?.id !== id || !post.event?.date) {
      throw Object.assign(new Error("This event is no longer available."), { status: 404 });
    }
    const stream = _teamStreamState();
    _teamStreamAcceptSeason(stream, seasonId);
    if (!current()) return;
    if (typeof canPublish === "boolean") stream.canPublish = canPublish;
    const audience = post.audience ? `<p class="team-stream-audience-label">Audience · ${escapeHtml(teamStreamAudienceLabel(post.audience))}</p>` : "";
    const bulletin = post.postToBulletin === false ? "" :
      `<button type="button" class="btn btn-secondary" data-team-calendar-detail-bulletin>${communicationIcon("arrow-right")} Open Bulletin Board post</button>`;
    const notes = post.body ? `<div class="team-stream-card-copy">${_teamStreamBodyHtml(post, post.body.length)}</div>` : "";
    const html = `${_teamStreamEventHtml(post, "calendar")}${audience}${bulletin}${notes}`;
    const active = document.activeElement;
    const changed = html !== view.html;
    const replacedFocus = changed && content.contains(active);
    view.post = post;
    if (changed) {
      view.html = html;
      content.innerHTML = html;
    }
    status.textContent = "";
    retry.hidden = true;
    _teamEventRsvpRender(stream);
    if (replacedFocus) {
      (_teamCalendarDetailFocusTarget(content, active) || dismiss).focus({ preventScroll: true });
    } else if (active === retry) {
      dismiss.focus({ preventScroll: true });
    }
  } catch (error) {
    if (!current()) return;
    const active = document.activeElement;
    const unavailable = [401, 403, 404, 409].includes(error.status);
    const lostFocus = content.contains(active) || (unavailable && active === retry);
    view.post = null;
    view.html = "";
    content.replaceChildren();
    const message = navigator.onLine === false ? "Reconnect to load this event." : "Couldn’t load this event. Try again.";
    status.textContent = unavailable ? "This event is no longer available." : message;
    retry.hidden = unavailable;
    _teamEventRsvpRender();
    if (lostFocus) dismiss.focus({ preventScroll: true });
  } finally {
    if (current()) {
      view.controller = null;
      retry.removeAttribute("aria-disabled");
    }
  }
}

function _teamCalendarOpenSubscription(state, trigger) {
  _teamCalendarCloseSubscription({ returnFocus: false });
  const overlay = document.createElement("div");
  overlay.id = "teamCalendarSubscriptionOverlay";
  overlay.className = "custom-modal-overlay visible";
  overlay.innerHTML = `<section class="custom-modal team-calendar-subscription" role="dialog" aria-modal="true" aria-labelledby="teamCalendarSubscriptionTitle">
    <header class="custom-modal-header">
      <h2 id="teamCalendarSubscriptionTitle" class="custom-modal-title">Subscribe to team calendar</h2>
      <button type="button" class="btn btn-ghost" data-team-calendar-subscription-action="close" aria-label="Close calendar subscription">${communicationIcon("x")}</button>
    </header>
    <div class="custom-modal-body">
      <p>Get team-wide events in your calendar app. Changes appear when your app refreshes.</p>
      <p data-team-calendar-subscription-status role="status"></p>
      <div class="team-calendar-subscription-link" data-team-calendar-subscription-link hidden>
        <div class="team-calendar-subscription-actions">
          <button type="button" class="btn btn-primary" data-team-calendar-subscription-action="copy">${communicationIcon("copy")} Copy subscription link</button>
          <a class="btn btn-secondary" data-team-calendar-subscription-launch rel="noreferrer" hidden>${communicationIcon("external-link")} Open in calendar app</a>
          <button type="button" class="btn btn-ghost" data-team-calendar-subscription-action="show-link"
            aria-controls="teamCalendarSubscriptionLinkDetails" aria-expanded="false">Show link</button>
        </div>
        <div class="team-calendar-subscription-link-details" id="teamCalendarSubscriptionLinkDetails" hidden>
          <label for="teamCalendarSubscriptionUrl">Subscription link</label>
          <input id="teamCalendarSubscriptionUrl" class="custom-modal-input" type="text" autocomplete="off" spellcheck="false" data-auth-allow-input="true" readonly>
          <p>Paste this link into your calendar app’s subscription or Add by URL option.</p>
        </div>
        <p class="team-calendar-subscription-note">Keep this link private. Anyone with it can see team-wide events.</p>
      </div>
      <div class="team-calendar-subscription-actions team-calendar-subscription-management" data-team-calendar-subscription-management hidden>
        <button type="button" class="btn btn-primary" data-team-calendar-subscription-action="enable" hidden>Enable subscription</button>
        <button type="button" class="btn btn-secondary" data-team-calendar-subscription-action="revoke" hidden>Revoke link</button>
        <button type="button" class="btn btn-secondary" data-team-calendar-subscription-action="refresh" hidden>Try again</button>
      </div>
    </div>
  </section>`;
  const control = (action) => overlay.querySelector(`[data-team-calendar-subscription-action="${action}"]`);
  const view = {
    state, overlay, request: null, subscription: null, message: "", retryLabel: "", showingLink: false, confirming: false,
    status: overlay.querySelector("[data-team-calendar-subscription-status]"),
    link: overlay.querySelector("[data-team-calendar-subscription-link]"),
    linkDetails: overlay.querySelector("#teamCalendarSubscriptionLinkDetails"),
    field: overlay.querySelector("#teamCalendarSubscriptionUrl"),
    launch: overlay.querySelector("[data-team-calendar-subscription-launch]"),
    management: overlay.querySelector("[data-team-calendar-subscription-management]"),
    close: control("close"), copy: control("copy"), showLink: control("show-link"),
    enable: control("enable"), revoke: control("revoke"), refresh: control("refresh"),
  };
  _teamCalendarSubscription = view;
  overlay.addEventListener("click", (event) => _teamCalendarSubscriptionClick(view, event));
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: view.close, returnFocus: trigger, onEscape: () => _teamCalendarCloseSubscription(),
  });
  void _teamCalendarRequestSubscription(view);
}

function _teamCalendarCloseSubscription({ returnFocus = true } = {}) {
  const view = _teamCalendarSubscription;
  if (!view) return;
  _teamCalendarSubscription = null;
  view.request?.abort();
  view.subscription = null;
  view.field.value = "";
  view.launch.removeAttribute("href");
  closeLayer(view.overlay, { returnFocus });
  view.overlay.remove();
}

function _teamCalendarSubscriptionCurrent(view) {
  return view === _teamCalendarSubscription && view.state === _teamCalendar &&
    view.state.owner === _teamStreamOwner() && _teamStreamHomeVisible();
}

function _teamCalendarRenderSubscriptionLink(view) {
  const url = view.subscription?.url || "";
  const show = Boolean(url && view.showingLink);
  view.linkDetails.hidden = !show;
  view.field.value = show ? url : "";
  view.showLink.textContent = show ? "Hide link" : "Show link";
  view.showLink.setAttribute("aria-expanded", String(show));
}

function _teamCalendarRenderSubscription(view) {
  const { subscription, message, retryLabel } = view;
  const url = subscription?.url || "";
  view.status.textContent = message || (subscription && !url
    ? (subscription.canManage ? "The team calendar subscription is off." : "A coach can enable the team calendar subscription.")
    : "");
  view.link.hidden = !url;
  _teamCalendarRenderSubscriptionLink(view);
  view.launch.hidden = !url.startsWith("https:");
  if (view.launch.hidden) view.launch.removeAttribute("href");
  else view.launch.href = `webcal:${url.slice("https:".length)}`;
  view.enable.hidden = !subscription?.canManage || Boolean(url);
  view.revoke.hidden = !subscription?.canManage || !url;
  view.refresh.hidden = !retryLabel;
  if (retryLabel) view.refresh.textContent = retryLabel;
  view.management.hidden = view.enable.hidden && view.revoke.hidden && view.refresh.hidden;
  if (document.activeElement?.closest("[hidden]")) view.close.focus({ preventScroll: true });
}

async function _teamCalendarRequestSubscription(view, method = "GET", version = null) {
  if (!_teamCalendarSubscriptionCurrent(view) || view.request) return;
  const [teamId, actor] = JSON.parse(view.state.owner);
  const headers = { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor };
  if (method === "DELETE") headers["If-Match"] = `"${version}"`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const current = () => _teamCalendarSubscriptionCurrent(view) && view.request === controller;
  const retrying = Boolean(view.retryLabel);
  view.request = controller;
  view.subscription = null;
  view.showingLink = false;
  view.retryLabel = "";
  view.message = method === "GET" ? "Checking the calendar subscription…" : "Updating the calendar subscription…";
  _teamCalendarRenderSubscription(view);
  try {
    const response = await fetch("/api/team-calendar-subscription", {
      method, credentials: "same-origin", cache: "no-store", headers, signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!current()) return;
    if (!response.ok || !data?.ok || typeof data.canManage !== "boolean") {
      throw Object.assign(new Error("Calendar subscription update failed"), { status: response.status });
    }
    let url = null;
    if (data.url !== null) {
      if (typeof data.url !== "string" || typeof data.version !== "string" || !data.version) {
        throw new Error("Invalid calendar subscription link");
      }
      const link = new URL(data.url);
      if (link.origin !== location.origin || link.pathname !== "/api/team-calendar-feed.ics" ||
          !link.searchParams.get("key") || link.hash || link.username || link.password) {
        throw new Error("Invalid calendar subscription link");
      }
      url = link.href;
    }
    view.subscription = { url, version: data.version, canManage: data.canManage };
    view.message = method === "DELETE" ? "Subscription link revoked." : "";
  } catch (error) {
    if (!current()) return;
    view.retryLabel = error.status === 412 ? "Refresh link" : "Try again";
    view.message = navigator.onLine === false ? "Reconnect to check the calendar subscription."
      : error.status === 412 ? "The subscription changed. Refresh to see the current link."
      : "Couldn’t load the calendar subscription.";
  } finally {
    clearTimeout(timeout);
    if (current()) {
      view.request = null;
      _teamCalendarRenderSubscription(view);
      if (view.retryLabel || retrying || method !== "GET") {
        const target = view.retryLabel ? view.refresh : view.subscription?.url ? view.copy : view.enable;
        if (!target.closest("[hidden]")) target.focus({ preventScroll: true });
      }
    }
  }
}

async function _teamCalendarSubscriptionClick(view, event) {
  if (!_teamCalendarSubscriptionCurrent(view)) return;
  const action = event.target.closest("[data-team-calendar-subscription-action]")?.dataset.teamCalendarSubscriptionAction;
  if (event.target === view.overlay || action === "close") {
    _teamCalendarCloseSubscription();
    return;
  }
  if (view.request || view.confirming) return;
  if (action === "refresh") await _teamCalendarRequestSubscription(view);
  else if (action === "enable" && view.subscription?.canManage && !view.subscription.url) {
    await _teamCalendarRequestSubscription(view, "POST");
  } else if (action === "revoke" && view.subscription?.canManage && view.subscription.url) {
    const { version } = view.subscription;
    view.confirming = true;
    const confirmed = await showConfirm("Calendars using this link will stop receiving updates. They may keep events they already downloaded.", {
      title: "Revoke calendar link?", confirmText: "Revoke link", danger: true,
    });
    view.confirming = false;
    if (confirmed && view.subscription?.version === version) await _teamCalendarRequestSubscription(view, "DELETE", version);
  } else if (action === "show-link" && view.subscription?.url) {
    view.showingLink = !view.showingLink;
    _teamCalendarRenderSubscriptionLink(view);
  } else if (action === "copy" && view.subscription?.url) {
    const { url } = view.subscription;
    try {
      await navigator.clipboard.writeText(url);
      if (_teamCalendarSubscriptionCurrent(view) && view.subscription?.url === url) view.status.textContent = "Subscription link copied.";
    } catch {
      if (!_teamCalendarSubscriptionCurrent(view) || view.subscription?.url !== url) return;
      view.showingLink = true;
      _teamCalendarRenderSubscriptionLink(view);
      view.status.textContent = "Copy the selected subscription link.";
      view.field.focus({ preventScroll: true });
      view.field.select();
    }
  }
}

function _teamCalendarGrid(state, events) {
  const first = _teamCalendarDate(`${state.month}-01`);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const today = _teamCalendarToday();
  const focusDay = state.focusDay || (today.startsWith(state.month) ? today : `${state.month}-01`);
  const headings = Array.from({ length: 7 }, (_, index) =>
    `<span class="team-calendar-weekday" aria-hidden="true">${escapeHtml(TEAM_CALENDAR_DATE_TOOLS.weekday.format(Date.UTC(2026, 0, 4 + index, 12)))}</span>`);
  const leading = Array.from({ length: first.getUTCDay() }, () => '<span aria-hidden="true"></span>');
  const days = Array.from({ length: last.getUTCDate() }, (_, index) => {
    const number = index + 1;
    const date = `${state.month}-${String(number).padStart(2, "0")}`;
    const onDay = events.filter(({ event }) => _teamCalendarAt(date, event));
    const scheduled = onDay.filter(({ event }) => !["canceled", "rescheduled", "postponed"].includes(event.status));
    const count = scheduled.length;
    const postponed = onDay.filter(({ event }) => event.status === "postponed").length;
    const canceled = onDay.length - count - postponed;
    const label = [TEAM_CALENDAR_DATE_TOOLS.day.format(_teamCalendarDate(date)),
      count ? `${count} ${count === 1 ? "event" : "events"}` : "",
      postponed ? `${postponed} postponed` : "",
      canceled ? `${canceled} canceled ${canceled === 1 ? "event" : "events"}` : ""].filter(Boolean).join(", ");
    const markers = count > 1 ? `<span class="team-calendar-day-count">${count > 9 ? "9+" : count}</span>` :
      count === 1 ? `<span class="team-calendar-dot" data-team-calendar-kind="${_teamCalendarEventKind(scheduled[0].event)}"></span>` :
      canceled || postponed ? '<span class="team-calendar-dot is-canceled"></span>' : "";
    return `<button type="button" class="team-calendar-day" data-team-calendar-day="${date}" tabindex="${date === focusDay ? 0 : -1}"
      aria-label="${escapeAttr(label)}" aria-pressed="${date === state.selectedDay}"${date === today ? ' aria-current="date"' : ""}>
      <span>${number}</span>${markers ? `<span class="team-calendar-markers" aria-hidden="true">${markers}</span>` : ""}</button>`;
  });
  return [...headings, ...leading, ...days].join("");
}

function _teamCalendarEventTime(event) {
  if (event.endDate && event.endDate !== event.date) return _teamStreamEventWhen(event);
  if (!event.startTime) return event.kind === "deadline" ? "" : "All day";
  const start = _teamStreamEventTime(event.date, event.startTime);
  const end = event.endTime ? ` – ${_teamStreamEventTime(event.date, event.endTime)}` : "";
  const zone = _teamStreamEventZone(event);
  return `${start}${end}${zone ? ` <span>${escapeHtml(zone)}</span>` : ""}`;
}

function _teamCalendarEventHtml({ id, event, pending, postToBulletin, sourceId, replacementDate }, dayId, canCopy, copying, canCompose) {
  const kind = _teamCalendarEventKind(event);
  const label = TEAM_STREAM_EVENT_LABELS[kind] || "Event";
  const postponed = event.status === "postponed";
  const canceled = event.status === "canceled" || Boolean(sourceId);
  const status = sourceId ? `Canceled · rescheduled to ${TEAM_CALENDAR_DATE_TOOLS.agendaDay.format(_teamCalendarDate(replacementDate))}`
    : postponed ? "Date TBA" : canceled ? "Canceled" : event.sequence > 0 ? "Updated" : "";
  const calendarOnly = postToBulletin === false;
  const when = _teamCalendarEventTime(event);
  const kindId = `teamCalendarKind-${escapeAttr(id)}`;
  const whenId = `teamCalendarWhen-${escapeAttr(id)}`;
  const placeId = `teamCalendarPlace-${escapeAttr(id)}`;
  const visibilityId = calendarOnly && canCompose ? `teamCalendarVisibility-${escapeAttr(id)}` : "";
  const description = [dayId, kindId, when && whenId, event.location && placeId, visibilityId].filter(Boolean).join(" ");
  const summary = `<strong class="team-calendar-event-title">${postponed ? "POSTPONED · " : ""}${escapeHtml(event.title)}</strong>
    ${when ? `<span class="team-calendar-event-when" id="${whenId}">${communicationIcon(event.startTime ? "clock" : "calendar")} ${when}</span>` : ""}
    <span class="team-calendar-event-meta"><span class="team-calendar-kind" id="${kindId}">${communicationIcon(TEAM_STREAM_EVENT_ICONS[kind] || "calendar")} ${label}${status ? ` · ${status}` : ""}</span>
    ${event.location ? `<span aria-hidden="true"> · </span><span id="${placeId}">${escapeHtml(event.location)}</span>` : ""}
    ${visibilityId ? `<span class="team-calendar-visibility" id="${visibilityId}">Calendar only</span>` : ""}</span>`;
  const pendingText = calendarOnly
    ? ({ retry: "Save unconfirmed", queued: "Waiting to save" }[pending] || "Saving…")
    : ({ retry: "Send unconfirmed", queued: "Waiting to send" }[pending] || "Posting…");
  return `<li class="team-calendar-event-row${canceled ? " is-canceled" : ""}" data-team-calendar-kind="${kind}">${pending ? `<div class="team-calendar-event">${summary}<span class="team-calendar-pending" role="status">${pendingText}</span></div>` :
    `<button type="button" class="team-calendar-event" data-team-calendar-post="${escapeAttr(id)}" aria-haspopup="dialog"
      aria-label="Open ${escapeAttr(event.title)} event details" aria-describedby="${description}">${summary}<span class="team-calendar-event-arrow" aria-hidden="true">${communicationIcon("chevron-right")}</span></button>
      ${canCopy && !sourceId ? `<button type="button" class="btn btn-ghost team-calendar-copy-event" data-team-calendar-copy-event="${escapeAttr(id)}"
        aria-label="Copy ${escapeAttr(event.title)}" aria-disabled="${copying}">${communicationIcon("copy")} Copy</button>` : ""}`}</li>`;
}

function _teamCalendarAgendaHtml(items, state, canCopy) {
  const { month, selectedDay, agendaExpanded, copyRequest, canCompose } = state;
  const groups = new Map();
  const first = `${month}-01`;
  for (const item of items) {
    const date = selectedDay || (item.event.date < first ? first : item.event.date);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(item);
  }
  const dates = Array.from(groups);
  let agendaDates = dates;
  if (!selectedDay && !agendaExpanded && dates.length > TEAM_CALENDAR_PREVIEW_DATES) {
    const today = _teamCalendarToday();
    const upcoming = today.startsWith(month) ? dates.findIndex(([date]) => date >= today) : 0;
    const start = Math.min(upcoming < 0 ? dates.length : upcoming, dates.length - TEAM_CALENDAR_PREVIEW_DATES);
    agendaDates = dates.slice(start, start + TEAM_CALENDAR_PREVIEW_DATES);
  }
  const html = agendaDates.map(([date, events]) => {
    const dateAttr = escapeAttr(date);
    const dayId = selectedDay ? "teamCalendarAgendaTitle" : `teamCalendarAgendaDate-${dateAttr}`;
    const heading = selectedDay ? "" : `<h5 class="team-calendar-agenda-date" id="${dayId}"><time datetime="${dateAttr}">${escapeHtml(TEAM_CALENDAR_DATE_TOOLS.agendaDay.format(_teamCalendarDate(date)))}</time></h5>`;
    const rows = events.map((event) => _teamCalendarEventHtml(event, dayId, canCopy, Boolean(copyRequest), canCompose));
    return `${heading}<ul class="team-calendar-event-list" role="list">${rows.join("")}</ul>`;
  }).join("");
  return { html, visibleDates: agendaDates.length, dateCount: dates.length };
}

function _teamCalendarCanCopy(state) {
  return state.canCompose && state.owner === _teamStreamOwner() && state.season !== undefined && state.season === state.responseSeason;
}

function _teamCalendarClearCopy(state) {
  state.copyRequest?.abort();
  state.copyRequest = null;
  state.copied = null;
  state.copyError = "";
}

function _teamCalendarCopyDraft(state) {
  const owner = _teamCalendarCanCopy(state) && _streamComposerOwner();
  if (!owner) return null;
  const key = _streamComposerCopyKey(owner, state.season);
  const record = _streamComposerRead(key);
  return record.copyDraft || record.pending ? { key, record } : null;
}

function _teamCalendarNextCopyDate(copied) {
  if (!copied) return "";
  const date = _teamCalendarDate(copied.lastSavedDate || copied.event.date);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : "";
}

function _teamCalendarRenderCopy(state) {
  const clipboard = state.section.querySelector("[data-team-calendar-clipboard]");
  const draft = _teamCalendarCopyDraft(state);
  const { copied, copyError, copyRequest, selectedDay } = state;
  clipboard.hidden = !_teamCalendarCanCopy(state) || !(draft || copied || copyError || copyRequest);
  if (clipboard.hidden) return;
  const status = clipboard.querySelector("[data-team-calendar-copy-status]");
  const message = copyError || (copyRequest ? "Copying event…" : draft?.record.pending ? "A copied event is waiting to save."
    : draft ? "A copied event is saved as a draft."
    : !selectedDay ? `${copied.event.title} copied. Select a date to paste.` : `${copied.event.title} copied.`);
  if (status.textContent !== message) status.textContent = message;
  const paste = clipboard.querySelector('[data-team-calendar-action="paste"]');
  paste.querySelector("span").textContent = draft ? "Resume copied event" : "Paste event here";
  paste.hidden = Boolean(copyRequest) || (!draft && (!selectedDay || !copied));
  const nextWeek = clipboard.querySelector('[data-team-calendar-action="copy-next-week"]');
  const nextDate = _teamCalendarNextCopyDate(copied);
  nextWeek.hidden = Boolean(draft || copyRequest) || !nextDate;
  if (nextDate) {
    const date = TEAM_CALENDAR_DATE_TOOLS.day.format(_teamCalendarDate(nextDate));
    nextWeek.setAttribute("aria-label", `Copy to next week, ${date}`);
  }
  clipboard.querySelector('[data-team-calendar-action="clear-copy"]').hidden = !copied || Boolean(draft);
  clipboard.querySelector('[data-team-calendar-action="discard-copy"]').hidden = !draft || Boolean(draft.record.pending);
}

function refreshTeamCalendarCopy(returnFocus = false) {
  const state = _teamCalendar;
  if (!state) return;
  const focused = document.activeElement;
  _teamCalendarRenderCopy(state);
  if (!returnFocus || !_teamStreamHomeVisible()) return;
  const clipboard = state.section.querySelector("[data-team-calendar-clipboard]");
  if (clipboard.contains(focused) && focused.getClientRects().length) return;
  const target = clipboard.querySelector(".team-calendar-copy-actions button:not([hidden])");
  if (!target?.getClientRects().length) return;
  scrollElementWithinPanel(target, { behavior: "auto" });
  target.focus({ preventScroll: true });
}

function _teamCalendarFocusAfterCopy(state, sourceId) {
  const day = state.selectedDay || state.focusDay;
  const source = sourceId && state.section.querySelector(`[data-team-calendar-copy-event="${CSS.escape(sourceId)}"]`);
  const destination = day && state.section.querySelector(`[data-team-calendar-day="${day}"]`);
  const target = source || destination || state.section.querySelector('[data-team-calendar-action="add"]');
  scrollElementWithinPanel(target, { behavior: "auto" });
  target?.focus({ preventScroll: true });
}

async function _teamCalendarCopyEvent(state, id) {
  if (!_teamCalendarCanCopy(state) || state.copyRequest) return;
  const season = state.season;
  const controller = new AbortController();
  state.copyRequest = controller;
  state.copyError = "";
  _teamCalendarRender(state);
  const clipboard = state.section.querySelector("[data-team-calendar-clipboard]");
  scrollElementWithinPanel(clipboard, { behavior: "auto", block: "center" });
  clipboard.querySelector("[data-team-calendar-copy-status]").focus({ preventScroll: true });
  const current = () => _teamCalendar === state && state.copyRequest === controller && state.season === season && _teamCalendarCanCopy(state);
  try {
    const { post, seasonId, canPublish } = await _teamCalendarReadEvent(id, controller);
    if (!current()) return;
    if (seasonId !== season || canPublish !== true || post?.id !== id || !post.event?.date) {
      throw new Error("Couldn’t copy this event. Refresh the team calendar and try again.");
    }
    state.copied = { id, body: post.body || "", event: post.event, bodyFormat: post.bodyFormat || [], audience: post.audience };
  } catch (error) {
    if (current()) state.copyError = error.name === "AbortError" ? "Copying this event took too long. Try again."
      : navigator.onLine === false ? "Reconnect to copy this event." : error.message;
  } finally {
    if (_teamCalendar === state && state.copyRequest === controller) {
      state.copyRequest = null;
      _teamCalendarRender(state);
    }
  }
}

function _teamCalendarPasteEvent(state, button, destination = state.selectedDay) {
  if (!_teamCalendarCanCopy(state) || state.copyRequest) return;
  const { copied, season } = state;
  if (_teamCalendarCopyDraft(state)) {
    openTeamStreamEventCopy(button, season);
    return;
  }
  if (!destination || !copied) return;
  const { kind, title, date, startTime, endDate, endTime, timeZone, location, practiceId } = copied.event;
  const event = { kind, title, date: destination, startTime, endDate: "", endTime, timeZone, location, dateOnly: !startTime };
  if (endDate) {
    const offset = _teamCalendarDate(destination).getTime() - _teamCalendarDate(date).getTime();
    const end = new Date(_teamCalendarDate(endDate).getTime() + offset);
    if (!Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999) {
      state.copyError = "Choose a date within the supported calendar range.";
      _teamCalendarRenderCopy(state);
      return;
    }
    event.endDate = end.toISOString().slice(0, 10);
  }
  if (practiceId) {
    event.practiceId = practiceId;
    event.practiceAvailable = copied.event.practiceAvailable;
  }
  state.copyError = "";
  const audience = copied.audience?.kind === "groups"
    ? { kind: "groups", groupIds: (copied.audience.groups || []).map(({ id }) => id).sort() }
    : copied.audience?.kind === "staff" ? { kind: "staff" } : undefined;
  openTeamStreamEventCopy(button, season, { body: copied.body, bodyFormat: copied.bodyFormat, event, audience }, copied.id);
}

async function _teamCalendarDiscardCopy(state) {
  const draft = _teamCalendarCopyDraft(state);
  if (!draft || draft.record.pending) return;
  const confirmed = await showConfirm("Discard this copied event draft?", {
    title: "Discard copied draft?", confirmText: "Discard draft", danger: true,
  });
  if (!confirmed || state !== _teamCalendar) return;
  const current = _teamCalendarCopyDraft(state);
  if (current?.key !== draft.key || JSON.stringify(current.record) !== JSON.stringify(draft.record)) return;
  _streamComposerClearEdit(draft.key);
  _teamCalendarRender(state);
  _teamCalendarFocusAfterCopy(state, state.copied?.id);
}

function _teamCalendarRender(state) {
  if (state !== _teamCalendar) return;
  const { section, month, selectedDay } = state;
  const events = _teamCalendarEvents(state);
  const showing = selectedDay ? events.filter(({ event }) => _teamCalendarAt(selectedDay, event)) : events;
  const grid = section.querySelector("[data-team-calendar-grid]");
  const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.teamCalendarDay : "";
  const monthLabel = TEAM_CALENDAR_DATE_TOOLS.month.format(_teamCalendarDate(`${month}-01`));
  const title = selectedDay ? TEAM_CALENDAR_DATE_TOOLS.day.format(_teamCalendarDate(selectedDay)) : "Events this month";
  const setText = (selector, value) => {
    const node = section.querySelector(selector);
    if (node.textContent !== value) node.textContent = value;
  };
  const setHtml = (node, key, html) => {
    if (state[key] === html) return false;
    state[key] = html;
    node.innerHTML = html;
    return true;
  };
  setText("[data-team-calendar-month]", monthLabel);
  const followUp = section.querySelector("[data-team-calendar-follow-up]");
  followUp.hidden = getCurrentAuthUser()?.role === "player" || state.scopeBlocked || !state.postponed.length;
  const postponedList = followUp.querySelector("[data-team-calendar-postponed]");
  setHtml(postponedList, "postponedHtml", followUp.hidden ? "" : state.postponed.map(({ id, title, date }) =>
    `<li><button type="button" class="btn btn-ghost" data-team-calendar-post="${escapeAttr(id)}" aria-haspopup="dialog">
      ${escapeHtml(title)} · ${escapeHtml(TEAM_CALENDAR_DATE_TOOLS.agendaDay.format(_teamCalendarDate(date)))} · Date TBA
    </button></li>`).join(""));
  if (setHtml(grid, "gridHtml", _teamCalendarGrid(state, events)) && focused) {
    grid.querySelector(`[data-team-calendar-day="${focused}"]`)?.focus({ preventScroll: true });
  }
  setText("[data-team-calendar-agenda-title]", title);
  const add = section.querySelector('[data-team-calendar-action="add"]');
  const addActions = section.querySelector(selectedDay ? "[data-team-calendar-agenda-actions]" : "[data-team-calendar-head-actions]");
  const draftState = state.canCompose && state.season !== undefined && state.season === state.responseSeason
    ? getTeamCalendarComposerDraftState(state.season) : "";
  const addLabel = draftState === "draft" ? "Resume event draft" : draftState === "pending" ? "Review event save" : "Add event";
  if (add.parentElement !== addActions) addActions.append(add);
  if (add.querySelector("span").textContent !== addLabel) {
    const icon = draftState === "draft" ? "pencil" : draftState === "pending" ? "alert-triangle" : "plus";
    add.innerHTML = `${communicationIcon(icon)} <span>${addLabel}</span>`;
  }
  if (selectedDay && !draftState) add.setAttribute("aria-label", `Add event on ${title}`);
  else add.removeAttribute("aria-label");
  _teamCalendarRenderCopy(state);
  const agenda = section.querySelector("[data-team-calendar-events]");
  const active = agenda.contains(document.activeElement) ? document.activeElement : null;
  const activeAttr = active?.hasAttribute("data-team-calendar-copy-event") ? "data-team-calendar-copy-event" : "data-team-calendar-post";
  const activeId = active?.getAttribute(activeAttr);
  const canCopy = _teamCalendarCanCopy(state);
  const { html, visibleDates, dateCount } = _teamCalendarAgendaHtml(showing, state, canCopy);
  let focusAgenda = false;
  if (setHtml(agenda, "agendaHtml", html) && activeId) {
    const replacement = agenda.querySelector(`[${activeAttr}="${CSS.escape(activeId)}"]`);
    if (replacement) replacement.focus({ preventScroll: true });
    else focusAgenda = true;
  }
  const toggle = section.querySelector('[data-team-calendar-action="toggle-agenda"]');
  const showToggle = !selectedDay && dateCount > TEAM_CALENDAR_PREVIEW_DATES;
  if (!showToggle && document.activeElement === toggle) focusAgenda = true;
  toggle.hidden = !showToggle;
  toggle.setAttribute("aria-expanded", String(state.agendaExpanded));
  setText('[data-team-calendar-action="toggle-agenda"]', state.agendaExpanded ? "Show fewer dates"
    : state.nextCursor ? "Show more dates" : "Show full month");
  const summary = section.querySelector("[data-team-calendar-agenda-summary]");
  summary.hidden = !showToggle;
  const dateUnit = state.nextCursor ? "loaded dates" : "dates";
  setText("[data-team-calendar-agenda-summary]", state.agendaExpanded ? `${dateCount} ${dateUnit}`
    : `Showing ${visibleDates} of ${dateCount} ${dateUnit}`);
  setText("[data-team-calendar-status]", state.error || (!showing.length ? (!state.checked ? "Loading team events…"
    : state.nextCursor ? "Load more events to see additional dates." : selectedDay ? "No events on this day." : "No events this month.") : ""));
  section.querySelector('[data-team-calendar-action="all"]').hidden = !selectedDay;
  section.querySelector('[data-team-calendar-action="previous"]').disabled = month === "0001-01";
  section.querySelector('[data-team-calendar-action="next"]').disabled = month === "9999-12";
  const retry = section.querySelector('[data-team-calendar-action="retry"]');
  const more = section.querySelector('[data-team-calendar-action="more"]');
  const retrying = state.request?.trigger === retry;
  retry.hidden = !state.error && !retrying;
  more.hidden = !state.nextCursor || Boolean(state.error) || retrying;
  for (const button of [retry, more]) button.setAttribute("aria-disabled", String(Boolean(state.request)));
  if (focusAgenda) {
    const heading = section.querySelector("[data-team-calendar-agenda-title]");
    scrollElementWithinPanel(heading, { behavior: "auto" });
    heading.focus({ preventScroll: true });
  }
}

function _teamCalendarShowMonth(state, month, selectedDay = "", focusDay = selectedDay) {
  const changed = state.month !== month;
  _teamCalendarSetMonthPicker(state, false);
  state.month = month;
  state.selectedDay = selectedDay;
  state.focusDay = focusDay;
  if (changed) {
    state.agendaExpanded = false;
    _teamCalendarClearMonth(state);
    void _teamCalendarLoad(state);
  } else {
    _teamCalendarRender(state);
  }
}

function _teamCalendarSetMonthPicker(state, open, returnFocus = false) {
  const picker = state.section.querySelector("[data-team-calendar-month-picker]");
  const isOpen = !picker.hidden;
  if (isOpen === open) return;
  const trigger = state.section.querySelector('[data-team-calendar-action="choose-month"]');
  picker.hidden = !open;
  trigger.setAttribute("aria-expanded", String(open));
  if (open) {
    const [year, month] = state.month.split("-");
    picker.elements.month.value = month;
    picker.elements.year.value = Number(year);
    picker.elements.month.focus({ preventScroll: true });
    scrollElementWithinPanel(picker, { behavior: "auto", block: "center" });
  } else if (returnFocus) {
    trigger.focus({ preventScroll: true });
  }
}

function _teamCalendarJumpMonth(event) {
  const state = _teamCalendar;
  const picker = event.target;
  if (!picker.matches("[data-team-calendar-month-picker]")) return;
  event.preventDefault();
  if (!state || state.owner !== _teamStreamOwner()) return;
  const month = `${String(picker.elements.year.valueAsNumber).padStart(4, "0")}-${picker.elements.month.value}`;
  _teamCalendarSetMonthPicker(state, false, true);
  _teamCalendarShowMonth(state, month);
}

function _teamCalendarClick(event) {
  const state = _teamCalendar;
  const button = event.target.closest("button");
  if (!state || !button || state.owner !== _teamStreamOwner()) return;
  const { teamCalendarDay, teamCalendarPost, teamCalendarAction, teamCalendarCopyEvent } = button.dataset;
  if (teamCalendarDay) {
    state.selectedDay = state.selectedDay === teamCalendarDay ? "" : teamCalendarDay;
    state.focusDay = teamCalendarDay;
    state.copyError = "";
    _teamCalendarRender(state);
    // On phones the agenda sits below the grid and can be behind the tab bar.
    // Leave keyboard focus on the dates so arrow navigation can continue.
    if (state.selectedDay && event.detail > 0 && document.body.classList.contains("shell-phone")) {
      scrollElementWithinPanel(state.section.querySelector(".team-calendar-agenda"), { behavior: "auto", block: "start" });
    }
  } else if (teamCalendarPost) {
    _teamCalendarOpenDetail(state, state.events.get(teamCalendarPost)?.sourceId || teamCalendarPost, button);
  } else if (teamCalendarCopyEvent) {
    void _teamCalendarCopyEvent(state, teamCalendarCopyEvent);
  } else if (teamCalendarAction === "add") {
    void openTeamCalendarComposer(button);
  } else if (teamCalendarAction === "subscribe") {
    _teamCalendarOpenSubscription(state, button);
  } else if (teamCalendarAction === "paste") {
    _teamCalendarPasteEvent(state, button);
  } else if (teamCalendarAction === "copy-next-week") {
    _teamCalendarPasteEvent(state, button, _teamCalendarNextCopyDate(state.copied));
  } else if (teamCalendarAction === "clear-copy") {
    const sourceId = state.copied?.id;
    _teamCalendarClearCopy(state);
    _teamCalendarRender(state);
    _teamCalendarFocusAfterCopy(state, sourceId);
  } else if (teamCalendarAction === "discard-copy") {
    void _teamCalendarDiscardCopy(state);
  } else if (teamCalendarAction === "all") {
    state.selectedDay = "";
    _teamCalendarRender(state);
    const day = state.section.querySelector(`[data-team-calendar-day="${state.focusDay}"]`);
    scrollElementWithinPanel(day, { behavior: "auto" });
    day?.focus({ preventScroll: true });
  } else if (teamCalendarAction === "toggle-agenda") {
    state.agendaExpanded = !state.agendaExpanded;
    _teamCalendarRender(state);
  } else if (teamCalendarAction === "retry" || teamCalendarAction === "more") {
    void _teamCalendarLoad(state, teamCalendarAction === "more" ? state.nextCursor : state.failedCursor, button);
  } else if (teamCalendarAction === "today") {
    const today = _teamCalendarToday();
    _teamCalendarShowMonth(state, today.slice(0, 7), today);
  } else if (teamCalendarAction === "choose-month") {
    const open = button.getAttribute("aria-expanded") === "false";
    _teamCalendarSetMonthPicker(state, open, !open);
  } else if (teamCalendarAction === "cancel-month") {
    _teamCalendarSetMonthPicker(state, false, true);
  } else if (teamCalendarAction === "previous" || teamCalendarAction === "next") {
    const month = _teamCalendarDate(`${state.month}-01`);
    month.setUTCMonth(month.getUTCMonth() + (teamCalendarAction === "previous" ? -1 : 1));
    _teamCalendarShowMonth(state, month.toISOString().slice(0, 7));
  }
}

function _teamCalendarDayKey(event) {
  const state = _teamCalendar;
  if (!state || state.owner !== _teamStreamOwner()) return;
  if (event.key === "Escape" && event.target.closest('[data-team-calendar-month-picker], [data-team-calendar-action="choose-month"][aria-expanded="true"]')) {
    event.preventDefault();
    event.stopPropagation();
    _teamCalendarSetMonthPicker(state, false, true);
    return;
  }
  const date = event.target.dataset.teamCalendarDay;
  if (!date || event.altKey || event.ctrlKey || event.metaKey) return;
  const shifted = _teamCalendarDate(date);
  const weekday = shifted.getUTCDay();
  const dayOffset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[event.key];
  const monthOffset = { PageUp: -1, PageDown: 1 }[event.key];
  if (dayOffset === undefined && monthOffset === undefined) return;
  event.preventDefault();
  if (monthOffset) {
    const dayOfMonth = shifted.getUTCDate();
    shifted.setUTCMonth(shifted.getUTCMonth() + monthOffset * (event.shiftKey ? 12 : 1), 1);
    const last = new Date(shifted);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    shifted.setUTCDate(Math.min(dayOfMonth, last.getUTCDate()));
  } else {
    shifted.setUTCDate(shifted.getUTCDate() + dayOffset);
  }
  if (shifted.getUTCFullYear() < 1 || shifted.getUTCFullYear() > 9999) return;
  const target = shifted.toISOString().slice(0, 10);
  const month = target.slice(0, 7);
  if (month === state.month) {
    state.focusDay = target;
    _teamCalendarRender(state);
  } else {
    _teamCalendarShowMonth(state, month, "", target);
  }
  const day = state.section.querySelector(`[data-team-calendar-day="${target}"]`);
  scrollElementWithinPanel(day, { behavior: "auto" });
  day?.focus({ preventScroll: true });
}

window.addEventListener("online", () => {
  if (_teamCalendar && _teamStreamHomeVisible()) {
    _teamCalendar.error = "";
    _teamCalendar.checkedAt = 0;
    refreshTeamCalendar();
  }
});

document.addEventListener("bc:tabchange", ({ detail }) => {
  if (detail?.tabName !== "dashboard") _teamCalendarCloseSubscription({ returnFocus: false });
});
