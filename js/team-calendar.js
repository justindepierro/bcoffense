/* Dashboard calendar is scoped to the signed-in account and reads published dates independently of the feed. */
const TEAM_CALENDAR_REFRESH_MS = 20_000;
const TEAM_CALENDAR_DATE_TOOLS = {
  month: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }),
  day: new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }),
  weekday: new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }),
};
let _teamCalendar = null;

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

function _teamCalendarSection(home) {
  let section = document.getElementById("teamCalendarHome");
  if (!section) {
    section = document.createElement("section");
    section.id = "teamCalendarHome";
    section.className = "team-calendar";
    section.setAttribute("aria-labelledby", "teamCalendarTitle");
    section.innerHTML = `<header class="team-calendar-head">
      <h3 id="teamCalendarTitle">Team calendar</h3>
      <button type="button" class="btn btn-primary" data-team-calendar-action="add" hidden>Add event</button>
    </header>
    <div class="team-calendar-layout">
      <div>
        <div class="team-calendar-month-nav">
          <button type="button" class="btn btn-ghost" data-team-calendar-action="previous" aria-label="Previous month">‹</button>
          <h4 data-team-calendar-month aria-live="polite"></h4>
          <button type="button" class="btn btn-ghost" data-team-calendar-action="next" aria-label="Next month">›</button>
        </div>
        <div class="team-calendar-month" data-team-calendar-grid></div>
      </div>
      <div class="team-calendar-agenda">
        <div class="team-calendar-agenda-head">
          <h4 data-team-calendar-agenda-title>Events this month</h4>
          <button type="button" class="btn btn-ghost" data-team-calendar-action="all" hidden>Show all dates</button>
        </div>
        <ul class="team-calendar-events" data-team-calendar-events></ul>
        <p class="team-calendar-status" data-team-calendar-status role="status"></p>
        <button type="button" class="btn btn-secondary" data-team-calendar-action="retry" hidden>Retry</button>
        <button type="button" class="btn btn-secondary" data-team-calendar-action="more" hidden>Load more events</button>
      </div>
    </div>`;
    section.addEventListener("click", _teamCalendarClick);
    section.addEventListener("keydown", _teamCalendarDayKey);
  }
  if (section.nextElementSibling !== home) home.before(section);
  return section;
}

function resetTeamCalendar() {
  _teamCalendar?.request?.controller.abort();
  _teamCalendar = null;
  const section = document.getElementById("teamCalendarHome");
  if (section) {
    section.hidden = true;
    section.querySelector("[data-team-calendar-grid]").replaceChildren();
    section.querySelector("[data-team-calendar-events]").replaceChildren();
  }
}

function _teamCalendarClearMonth(state) {
  state.request?.controller.abort();
  state.request = null;
  state.events.clear();
  state.nextCursor = null;
  state.checkedAt = 0;
  state.checked = false;
  state.expanded = false;
  state.failedCursor = "";
  state.error = "";
}

function renderTeamCalendar(stream, home, canCompose) {
  if (!stream || !home?.isConnected) return;
  const section = _teamCalendarSection(home);
  if (_teamCalendar?.owner !== stream.owner) {
    resetTeamCalendar();
    _teamCalendar = {
      owner: stream.owner, section, month: _teamCalendarToday().slice(0, 7), selectedDay: "", focusDay: "",
      events: new Map(), pending: new Map(), accepted: new Map(), checkedAt: 0, checked: false, error: "",
      sequences: new Map(),
      expanded: false, failedCursor: "", nextCursor: null, request: null, season: undefined, responseSeason: undefined,
    };
  }
  const state = _teamCalendar;
  section.hidden = false;
  section.querySelector('[data-team-calendar-action="add"]').hidden = !canCompose;
  if (stream.seasonVerified && state.season !== stream.seasonId) {
    state.season = stream.seasonId;
    if (state.responseSeason !== undefined && state.responseSeason !== state.season) {
      _teamCalendarClearMonth(state);
      state.pending.clear();
      state.accepted.clear();
      state.sequences.clear();
    }
  }
  const pending = new Map();
  if (state.responseSeason === undefined || state.season === undefined || state.responseSeason === state.season) {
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
  if (state.expanded || state.request?.after) return;
  state.checkedAt = 0;
  state.request?.controller.abort();
  state.request = null;
}

function refreshTeamCalendar() {
  const state = _teamCalendar;
  if (!state || state.owner !== _teamStreamOwner() || !_teamStreamHomeVisible() || state.request || state.expanded ||
      Date.now() - state.checkedAt < TEAM_CALENDAR_REFRESH_MS) return;
  void _teamCalendarLoad(state);
}

async function _teamCalendarLoad(state, after = "") {
  if (state.request || state.owner !== _teamStreamOwner()) return;
  state.checkedAt = Date.now();
  if (navigator.onLine === false) {
    state.failedCursor = after;
    state.error = "You’re offline. Reconnect to check team events.";
    _teamCalendarRender(state);
    return;
  }
  const [teamId, actor] = JSON.parse(state.owner);
  const month = state.month;
  const controller = new AbortController();
  const request = { controller, after };
  state.request = request;
  state.error = "";
  _teamCalendarRender(state);
  const current = () => _teamCalendar === state && state.request === request && state.owner === _teamStreamOwner();
  const query = new URLSearchParams({ month });
  if (after) query.set("after", after);
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`/api/team-calendar?${query}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor },
    });
    const data = await response.json().catch(() => null);
    if (!current()) return;
    if (!response.ok || !data?.ok || data.month !== month || !Array.isArray(data.events)) {
      if (response.status === 401 || response.status === 403 || response.status === 409) {
        state.events.clear();
        state.accepted.clear();
        state.nextCursor = null;
      }
      state.error = "Couldn’t load team events. Try again.";
      return;
    }
    if (after && state.responseSeason !== data.seasonId) {
      _teamCalendarClearMonth(state);
      state.accepted.clear();
      void _teamCalendarLoad(state);
      return;
    }
    if (!after || state.responseSeason !== data.seasonId) state.events.clear();
    if (state.responseSeason !== undefined && state.responseSeason !== data.seasonId) state.accepted.clear();
    state.responseSeason = data.seasonId;
    state.nextCursor = data.nextCursor || null;
    for (const item of data.events) state.events.set(item.id, item);
    if (!after) state.accepted.clear();
    state.expanded ||= Boolean(after);
    state.checked = true;
    state.checkedAt = Date.now();
  } catch (_) {
    if (current()) state.error = "Couldn’t load team events. Try again.";
  } finally {
    clearTimeout(timeout);
    if (current()) {
      state.failedCursor = state.error ? after : "";
      state.request = null;
      _teamCalendarRender(state);
    }
  }
}

function _teamCalendarEvents(state) {
  const events = new Map([...state.events, ...state.accepted, ...state.pending]);
  return [...events.values()].filter(({ event }) => event?.date &&
    event.date.slice(0, 7) <= state.month && (event.endDate || event.date).slice(0, 7) >= state.month)
    .sort((a, b) => a.event.date.localeCompare(b.event.date) || (a.event.startTime || "").localeCompare(b.event.startTime || "") ||
      a.event.title.localeCompare(b.event.title) || a.id.localeCompare(b.id));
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
    const canceled = onDay.filter(({ event }) => event.status === "canceled").length;
    const count = onDay.length - canceled;
    const label = [TEAM_CALENDAR_DATE_TOOLS.day.format(_teamCalendarDate(date)),
      count ? `${count} ${count === 1 ? "event" : "events"}` : "",
      canceled ? `${canceled} canceled ${canceled === 1 ? "event" : "events"}` : ""].filter(Boolean).join(", ");
    return `<button type="button" class="team-calendar-day" data-team-calendar-day="${date}" tabindex="${date === focusDay ? 0 : -1}"
      aria-label="${escapeAttr(label)}" aria-pressed="${date === state.selectedDay}"${date === today ? ' aria-current="date"' : ""}>
      <span>${number}</span>${onDay.length ? `<span class="team-calendar-dot${!count ? " is-canceled" : ""}" aria-hidden="true"></span>` : ""}</button>`;
  });
  return [...headings, ...leading, ...days].join("");
}

function _teamCalendarEventHtml({ id, event, pending }) {
  const label = TEAM_STREAM_EVENT_LABELS[event.kind] || "Event";
  const canceled = event.status === "canceled";
  const status = canceled ? "Canceled" : event.sequence > 0 ? "Updated" : "";
  const kindId = `teamCalendarKind-${escapeAttr(id)}`;
  const whenId = `teamCalendarWhen-${escapeAttr(id)}`;
  const placeId = `teamCalendarPlace-${escapeAttr(id)}`;
  const summary = `<span class="team-calendar-kind" id="${kindId}">${label}${status ? ` · ${status}` : ""}</span>
    <strong>${escapeHtml(event.title)}</strong><span class="team-calendar-event-when" id="${whenId}">${_teamStreamEventWhen(event)}</span>
    ${event.location ? `<span class="team-calendar-location" id="${placeId}">${escapeHtml(event.location)}</span>` : ""}`;
  const pendingText = { retry: "Send unconfirmed", queued: "Waiting to send", sending: "Posting…" }[pending] || "Posting…";
  return `<li>${pending ? `<div class="team-calendar-event">${summary}<span class="team-calendar-pending" role="status">${pendingText}</span></div>` :
    `<button type="button" class="team-calendar-event${canceled ? " is-canceled" : ""}" data-team-calendar-post="${escapeAttr(id)}"
      aria-label="Open ${escapeAttr(event.title)} on Bulletin Board" aria-describedby="${status ? `${kindId} ` : ""}${whenId}${event.location ? ` ${placeId}` : ""}">${summary}</button>`}</li>`;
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
  if (setHtml(grid, "gridHtml", _teamCalendarGrid(state, events)) && focused) {
    grid.querySelector(`[data-team-calendar-day="${focused}"]`)?.focus({ preventScroll: true });
  }
  setText("[data-team-calendar-agenda-title]", title);
  const agenda = section.querySelector("[data-team-calendar-events]");
  const activePost = agenda.contains(document.activeElement) ? document.activeElement.dataset.teamCalendarPost : "";
  if (setHtml(agenda, "agendaHtml", showing.map(_teamCalendarEventHtml).join("")) && activePost) {
    agenda.querySelector(`[data-team-calendar-post="${CSS.escape(activePost)}"]`)?.focus({ preventScroll: true });
  }
  setText("[data-team-calendar-status]", state.error || (!showing.length ? (!state.checked ? "Loading team events…"
    : state.nextCursor ? "Load more events to see additional dates." : selectedDay ? "No events on this day." : "No events this month.") : ""));
  section.querySelector('[data-team-calendar-action="all"]').hidden = !selectedDay;
  section.querySelector('[data-team-calendar-action="retry"]').hidden = !state.error;
  section.querySelector('[data-team-calendar-action="previous"]').disabled = month === "0001-01";
  section.querySelector('[data-team-calendar-action="next"]').disabled = month === "9999-12";
  const more = section.querySelector('[data-team-calendar-action="more"]');
  more.hidden = !state.nextCursor || Boolean(state.error);
  more.disabled = Boolean(state.request);
}

function _teamCalendarClick(event) {
  const state = _teamCalendar;
  const button = event.target.closest("button");
  if (!state || !button || state.owner !== _teamStreamOwner()) return;
  const { teamCalendarDay, teamCalendarPost, teamCalendarAction } = button.dataset;
  if (teamCalendarDay) {
    state.selectedDay = state.selectedDay === teamCalendarDay ? "" : teamCalendarDay;
    state.focusDay = teamCalendarDay;
    _teamCalendarRender(state);
  } else if (teamCalendarPost) {
    void openTeamStreamPost(teamCalendarPost, button);
  } else if (teamCalendarAction === "add") {
    void openTeamStreamEventComposer(button, state.selectedDay);
  } else if (teamCalendarAction === "all") {
    state.selectedDay = "";
    _teamCalendarRender(state);
    state.section.querySelector(`[data-team-calendar-day="${state.focusDay}"]`)?.focus();
  } else if (teamCalendarAction === "retry" || teamCalendarAction === "more") {
    void _teamCalendarLoad(state, teamCalendarAction === "more" ? state.nextCursor : state.failedCursor);
  } else if (teamCalendarAction === "previous" || teamCalendarAction === "next") {
    const month = _teamCalendarDate(`${state.month}-01`);
    month.setUTCMonth(month.getUTCMonth() + (teamCalendarAction === "previous" ? -1 : 1));
    state.month = month.toISOString().slice(0, 7);
    state.selectedDay = "";
    state.focusDay = "";
    _teamCalendarClearMonth(state);
    void _teamCalendarLoad(state);
  }
}

function _teamCalendarDayKey(event) {
  const state = _teamCalendar;
  const date = event.target.dataset.teamCalendarDay;
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
  if (!state || !date || !offset) return;
  event.preventDefault();
  const shifted = _teamCalendarDate(date);
  shifted.setUTCDate(shifted.getUTCDate() + offset);
  const target = shifted.toISOString().slice(0, 10);
  if (!target.startsWith(state.month)) return;
  state.focusDay = target;
  _teamCalendarRender(state);
  state.section.querySelector(`[data-team-calendar-day="${target}"]`)?.focus({ preventScroll: true });
}

window.addEventListener("online", () => {
  if (_teamCalendar && _teamStreamHomeVisible()) {
    _teamCalendar.error = "";
    _teamCalendar.checkedAt = 0;
    refreshTeamCalendar();
  }
});
