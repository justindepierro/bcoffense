/* Event responses belong to a single player, season, and published event revision. */
"use strict";

const TEAM_EVENT_RSVP_CHOICES = {
  going: "Going",
  not_going: "Can’t make it",
  unsure: "Unsure",
};
let _teamEventRsvp = null;

function _teamEventRsvpHtml(post, view) {
  if (!post.event || post.pending || post.audience?.kind === "staff") return "";
  const { role } = getCurrentAuthUser() || {};
  if (role === "player" && post.rsvp && !["canceled", "postponed"].includes(post.event.status)) {
    const selected = post.rsvp.needsConfirmation ? null : post.rsvp.status;
    return `<div class="team-event-rsvp" data-team-event-rsvp="${escapeAttr(post.id)}" data-team-event-rsvp-view="${escapeAttr(view)}">
      <div class="team-event-rsvp-choices" role="group" aria-label="RSVP">
        ${Object.entries(TEAM_EVENT_RSVP_CHOICES).map(([value, label]) =>
    `<button type="button" class="btn btn-secondary" data-action="handleTeamEventRsvp" data-event-rsvp-choice="${value}" aria-pressed="${selected === value}">${label}</button>`).join("")}
      </div>
      <p class="team-event-rsvp-status" data-event-rsvp-status role="status"${post.rsvp.needsConfirmation ? "" : " hidden"}>${post.rsvp.needsConfirmation ? "The event changed. Confirm your RSVP again." : ""}</p>
      <span class="sr-only" data-event-rsvp-announcer aria-live="polite"></span>
      <button type="button" class="btn btn-ghost" data-action="handleTeamEventRsvp" data-event-rsvp-retry hidden>Retry RSVP</button>
    </div>`;
  }
  if (_teamEventRsvpCanView(_teamStream)) {
    return `<div class="team-event-rsvp" data-team-event-rsvp="${escapeAttr(post.id)}" data-team-event-rsvp-view="${escapeAttr(view)}">
      <button type="button" class="btn btn-ghost" data-action="handleTeamEventRsvp" data-event-rsvp-roster aria-haspopup="dialog">View RSVPs</button>
    </div>`;
  }
  return "";
}

function _teamEventRsvpCanView(stream) {
  return typeof canPublishTeamStream === "function" && canPublishTeamStream() && (!stream?.checked || stream.canPublish);
}

function _teamEventRsvpReset() {
  const previous = _teamEventRsvp;
  _teamEventRsvp = null;
  if (!previous) return;
  for (const response of previous.responses.values()) response.request?.abort();
  _teamEventRsvpCloseRoster(previous, false);
}

function _teamEventRsvpContext(stream) {
  if (!stream || !stream.seasonVerified || !_teamStreamIsCurrent(stream)) return null;
  if (_teamEventRsvp?.stream === stream && _teamEventRsvp.seasonId === stream.seasonId) return _teamEventRsvp;
  _teamEventRsvpReset();
  const [teamId, actor, role] = JSON.parse(stream.owner);
  _teamEventRsvp = { stream, seasonId: stream.seasonId, teamId, actor, role, responses: new Map(), roster: null };
  return _teamEventRsvp;
}

function _teamEventRsvpCurrent(context) {
  return _teamEventRsvp === context && _teamStreamIsCurrent(context.stream) && context.stream.seasonId === context.seasonId;
}

function _teamEventRsvpSequence(post) {
  return post?.event?.sequence ?? 0;
}

function _teamEventRsvpPost(stream, id) {
  return _teamCalendarGetDetailPost(id) || _teamStreamPost(stream, id);
}

function _teamEventRsvpRefreshEvent(postId) {
  if (!refreshTeamCalendarEventDetail(postId)) void refreshTeamStream();
}

function _teamEventRsvpPending(context, key, postId, sequence) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved?.postId !== postId || saved.seasonId !== context.seasonId || saved.expectedTeamId !== context.teamId ||
        saved.expectedActor !== context.actor || typeof saved.operationId !== "string" ||
        !Object.hasOwn(TEAM_EVENT_RSVP_CHOICES, saved.status) || !Number.isSafeInteger(saved.expectedRevision) ||
        !Number.isSafeInteger(saved.eventSequence)) return null;
    if (saved.eventSequence < sequence) {
      localStorage.removeItem(key);
      return null;
    }
    return saved;
  } catch (_) { return null; }
}

function _teamEventRsvpForget(response) {
  const id = response.pending?.operationId;
  if (!id) return;
  response.pending = null;
  try {
    if (JSON.parse(localStorage.getItem(response.key) || "null")?.operationId === id) localStorage.removeItem(response.key);
  } catch (_) { /* Storage can be unavailable in private browsing. */ }
}

function _teamEventRsvpResponse(context, post) {
  const sequence = _teamEventRsvpSequence(post);
  let response = context.responses.get(post.id);
  if (response?.sequence !== sequence) {
    response?.request?.abort();
    const key = `bcoffense:event-rsvp:${JSON.stringify([context.teamId, context.actor, context.seasonId, post.id])}`;
    const saved = _teamEventRsvpPending(context, key, post.id, sequence);
    const pending = saved?.eventSequence === sequence ? saved : null;
    response = {
      key, postId: post.id, sequence, pending, confirmed: post.rsvp, request: null,
      message: pending ? "Your RSVP is unconfirmed. Retry to send the same response."
        : saved ? "Review the updated event before responding." : "",
      announcement: "", needsRefresh: Boolean(saved && !pending), durable: true,
    };
    context.responses.set(post.id, response);
  } else if (post.rsvp.revision > response.confirmed.revision) {
    response.confirmed = post.rsvp;
  }
  return response;
}

function _teamEventRsvpRender(stream = _teamStream) {
  const context = _teamEventRsvpContext(stream);
  if (!context) return;
  if (context.roster) {
    const post = _teamEventRsvpPost(stream, context.roster.postId);
    if (!post?.event || !_teamEventRsvpCanView(stream)) {
      _teamEventRsvpCloseRoster(context);
    } else if (_teamEventRsvpSequence(post) !== context.roster.sequence || post.event.status !== context.roster.eventStatus) {
      context.roster.sequence = _teamEventRsvpSequence(post);
      context.roster.eventStatus = post.event.status;
      context.roster.closed.hidden = post.event.status !== "canceled";
      context.roster.title.textContent = post.event.title;
      void _teamEventRsvpLoadRoster(context, context.roster);
    }
  }
  if (context.role !== "player") return;
  for (const [id, response] of context.responses) {
    const post = _teamEventRsvpPost(stream, id);
    if (post?.event?.status !== "canceled") continue;
    response.request?.abort();
    _teamEventRsvpForget(response);
    context.responses.delete(id);
  }
  for (const block of document.querySelectorAll("[data-team-event-rsvp]")) {
    if (!block.querySelector("[data-event-rsvp-status]")) continue;
    const post = _teamEventRsvpPost(stream, block.dataset.teamEventRsvp);
    if (!post?.rsvp || post.pending || ["canceled", "postponed"].includes(post.event?.status)) continue;
    _teamEventRsvpPaint(block, _teamEventRsvpResponse(context, post));
  }
}

function _teamEventRsvpPaint(block, response) {
  const confirmed = response.confirmed;
  const selected = response.pending?.status || (confirmed.needsConfirmation ? null : confirmed.status);
  const disabled = String(Boolean(response.request || response.pending || response.needsRefresh));
  for (const button of block.querySelectorAll("[data-event-rsvp-choice]")) {
    const pressed = String(selected === button.dataset.eventRsvpChoice);
    if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
  }
  const status = block.querySelector("[data-event-rsvp-status]");
  const fallback = confirmed.needsConfirmation && !response.pending ? "The event changed. Confirm your RSVP again." : "";
  const message = response.message || fallback;
  if (status.textContent !== message) status.textContent = message;
  status.hidden = !message;
  const announcer = block.querySelector("[data-event-rsvp-announcer]");
  if (announcer.textContent !== response.announcement) announcer.textContent = response.announcement;
  const retry = block.querySelector("[data-event-rsvp-retry]");
  const hideRetry = !((response.pending || response.needsRefresh) && !response.request);
  if (hideRetry && document.activeElement === retry) {
    const choice = block.querySelector('[data-event-rsvp-choice][aria-pressed="true"]') || block.querySelector("[data-event-rsvp-choice]");
    choice?.focus({ preventScroll: true });
  }
  retry.hidden = hideRetry;
  const retryLabel = response.pending ? "Retry RSVP" : "Refresh RSVP";
  if (retry.textContent !== retryLabel) retry.textContent = retryLabel;
}

async function _teamEventRsvpRequest(context, postId, controller, payload) {
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const url = payload ? "/api/team-event-rsvp" : `/api/team-event-rsvp?${new URLSearchParams({ post: postId })}`;
  const headers = { Accept: "application/json", "X-BC-Expected-Team": context.teamId, "X-BC-Expected-Actor": context.actor };
  try {
    const response = await fetch(url, {
      cache: "no-store", credentials: "same-origin", signal: controller.signal,
      ...(payload ? { method: "POST", body: JSON.stringify(payload), headers: { ...headers, "Content-Type": "application/json" } } : { headers }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "Couldn’t check the RSVP."), { status: response.status, code: data?.code });
    }
    if (data.postId !== postId || data.seasonId !== context.seasonId || !Number.isSafeInteger(data.eventSequence)) {
      throw new Error("RSVP confirmation was missing.");
    }
    return data;
  } finally { clearTimeout(timeout); }
}

function _teamEventRsvpChoose(context, response, status) {
  if (response.request || response.pending || response.needsRefresh || !Object.hasOwn(TEAM_EVENT_RSVP_CHOICES, status) ||
      (!response.confirmed.needsConfirmation && response.confirmed.status === status)) return;
  const saved = _teamEventRsvpPending(context, response.key, response.postId, response.sequence);
  if (saved) {
    if (saved.eventSequence === response.sequence) {
      response.pending = saved;
      response.durable = true;
      response.message = "Your RSVP is unconfirmed. Retry to send the same response.";
    } else {
      response.needsRefresh = true;
      response.message = "Review the updated event before responding.";
      _teamEventRsvpRefreshEvent(response.postId);
    }
    _teamEventRsvpRender(context.stream);
    return;
  }
  const payload = {
    postId: response.postId, status, seasonId: context.seasonId, eventSequence: response.sequence,
    expectedRevision: response.confirmed.revision, operationId: crypto.randomUUID(), expectedActor: context.actor, expectedTeamId: context.teamId,
  };
  response.pending = payload;
  try {
    localStorage.setItem(response.key, JSON.stringify(payload));
    response.durable = true;
  } catch (_) { response.durable = false; }
  void _teamEventRsvpSend(context, response);
}

function _teamEventRsvpAcceptResponse(response, data) {
  if (!data.rsvp || !Number.isSafeInteger(data.rsvp.revision)) throw new Error("RSVP confirmation was missing.");
  if (data.eventSequence !== response.sequence || data.eventStatus === "canceled") {
    response.needsRefresh = true;
    response.message = data.eventStatus === "canceled" ? "This event was canceled." : "Review the updated event before responding.";
    _teamEventRsvpRefreshEvent(response.postId);
    return;
  }
  if (data.rsvp.revision >= response.confirmed.revision) response.confirmed = data.rsvp;
  response.needsRefresh = false;
}

async function _teamEventRsvpSend(context, response) {
  const payload = response.pending;
  if (!_teamEventRsvpCurrent(context) || !payload || response.request) return;
  const saved = _teamEventRsvpPending(context, response.key, response.postId, response.sequence);
  if (saved?.eventSequence > response.sequence) {
    _teamEventRsvpForget(response);
    response.needsRefresh = true;
    response.message = "Review the updated event before responding.";
    _teamEventRsvpRender(context.stream);
    _teamEventRsvpRefreshEvent(response.postId);
    return;
  }
  if (navigator.onLine === false) {
    response.message = response.durable ? "RSVP saved on this device. Reconnect to send." : "RSVP saved in this tab. Reconnect to send.";
    _teamEventRsvpRender(context.stream);
    return;
  }
  const controller = new AbortController();
  response.request = controller;
  response.message = "";
  response.announcement = "Saving RSVP…";
  _teamEventRsvpRender(context.stream);
  const current = () => _teamEventRsvpCurrent(context) && context.responses.get(response.postId) === response;
  try {
    const data = await _teamEventRsvpRequest(context, response.postId, controller, payload);
    if (!current()) return;
    if (data.appliedRevision !== payload.expectedRevision + 1) throw new Error("RSVP confirmation was missing.");
    _teamEventRsvpAcceptResponse(response, data);
    _teamEventRsvpForget(response);
    response.announcement = response.needsRefresh ? "" : data.rsvp.revision > data.appliedRevision
      ? "Showing your latest RSVP." : "RSVP saved.";
  } catch (error) {
    if (!current()) return;
    response.announcement = "";
    const rejected = error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
    if (rejected) {
      _teamEventRsvpForget(response);
      response.message = error.message;
      response.needsRefresh = ["stream_event_changed", "stream_rsvp_conflict", "stream_event_canceled", "stream_event_postponed",
        "stream_season_changed", "stream_account_changed", "stream_post_unavailable"].includes(error.code);
      if (["stream_event_changed", "stream_event_canceled", "stream_event_postponed", "stream_season_changed", "stream_post_unavailable"].includes(error.code)) {
        _teamEventRsvpRefreshEvent(response.postId);
      }
    } else response.message = "Couldn’t confirm your RSVP. Retry to send the same response.";
  } finally {
    if (current()) {
      response.request = null;
      _teamEventRsvpRender(context.stream);
    }
  }
}

async function _teamEventRsvpRefresh(context, response) {
  if (!_teamEventRsvpCurrent(context) || response.request) return;
  const controller = new AbortController();
  response.request = controller;
  response.announcement = "Checking RSVP…";
  _teamEventRsvpRender(context.stream);
  const current = () => _teamEventRsvpCurrent(context) && context.responses.get(response.postId) === response;
  try {
    const data = await _teamEventRsvpRequest(context, response.postId, controller);
    if (!current()) return;
    response.message = "";
    _teamEventRsvpAcceptResponse(response, data);
    response.announcement = "RSVP checked.";
  } catch (error) {
    if (current()) {
      response.announcement = "";
      response.message = error.name === "AbortError" ? "Checking your RSVP took too long. Try again." : error.message;
    }
  } finally {
    if (current()) {
      response.request = null;
      _teamEventRsvpRender(context.stream);
    }
  }
}

function _teamEventRsvpOpenRoster(context, post, trigger) {
  if (!_teamEventRsvpCanView(context.stream) || context.roster || post.audience?.kind === "staff") return;
  const overlay = document.createElement("div");
  overlay.id = "teamEventRsvpRoster";
  overlay.className = "custom-modal-overlay team-event-rsvp-overlay visible";
  overlay.dataset.action = "closeTeamEventRsvpRosterOverlay";
  overlay.innerHTML = `<section class="custom-modal team-event-rsvp-dialog" role="dialog" aria-modal="true"
    aria-labelledby="teamEventRsvpRosterTitle" aria-describedby="teamEventRsvpEventTitle">
    <header class="custom-modal-header team-event-rsvp-dialog-header">
      <div><h2 id="teamEventRsvpRosterTitle" class="custom-modal-title">Event RSVPs</h2>
        <p id="teamEventRsvpEventTitle"></p>
        <p data-event-rsvp-roster-closed hidden>Event canceled. RSVPs are closed.</p></div>
      <button type="button" class="btn btn-ghost" data-action="closeTeamEventRsvpRoster" data-event-rsvp-dismiss aria-label="Close event RSVPs">✕</button>
    </header>
    <div class="custom-modal-body" data-event-rsvp-roster-scroll>
      <p role="status" data-event-rsvp-roster-status></p>
      <button type="button" class="btn btn-secondary" data-action="retryTeamEventRsvpRoster" data-event-rsvp-roster-retry hidden>Retry</button>
      <div class="team-event-rsvp-roster-list" data-event-rsvp-roster-list></div>
    </div>
  </section>`;
  const roster = {
    overlay, postId: post.id, sequence: _teamEventRsvpSequence(post), eventStatus: post.event.status, trigger,
    audienceKind: post.audience?.kind,
    title: overlay.querySelector("#teamEventRsvpEventTitle"),
    closed: overlay.querySelector("[data-event-rsvp-roster-closed]"),
    status: overlay.querySelector("[data-event-rsvp-roster-status]"),
    list: overlay.querySelector("[data-event-rsvp-roster-list]"),
    retry: overlay.querySelector("[data-event-rsvp-roster-retry]"), request: null,
  };
  roster.title.textContent = post.event.title;
  roster.closed.hidden = roster.eventStatus !== "canceled";
  context.roster = roster;
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector("[data-event-rsvp-roster-scroll]"),
    initialFocus: "[data-event-rsvp-dismiss]", returnFocus: trigger, onEscape: () => _teamEventRsvpCloseRoster(context),
  });
  void _teamEventRsvpLoadRoster(context, roster);
}

function closeTeamEventRsvpRoster() {
  if (_teamEventRsvp) _teamEventRsvpCloseRoster(_teamEventRsvp);
}

function retryTeamEventRsvpRoster() {
  if (_teamEventRsvp?.roster) return _teamEventRsvpLoadRoster(_teamEventRsvp, _teamEventRsvp.roster);
}

function _teamEventRsvpCloseRoster(context, returnFocus = true) {
  const roster = context.roster;
  if (!roster) return;
  context.roster = null;
  roster.request?.abort();
  closeLayer(roster.overlay.id, { returnFocus });
  roster.overlay.remove();
  if (!returnFocus || roster.trigger.isConnected) return;
  const replacement = Array.from(document.querySelectorAll("[data-team-event-rsvp]")).find((block) =>
    block.dataset.teamEventRsvp === roster.postId && block.getClientRects().length);
  replacement?.querySelector("[data-event-rsvp-roster]")?.focus({ preventScroll: true });
}

function _teamEventRsvpRosterRows(players) {
  const groups = new Map();
  for (const player of players) {
    const group = player.needsConfirmation ? "confirm" : Object.hasOwn(TEAM_EVENT_RSVP_CHOICES, player.status) ? player.status : "none";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(player);
  }
  return Object.entries({ ...TEAM_EVENT_RSVP_CHOICES, confirm: "Confirm again", none: "No response" }).map(([key, title]) => {
    const members = groups.get(key) || [];
    const rows = members.map((player) => `<li><span>${escapeHtml(player.label || "Team player")}</span>
      ${key === "confirm" && Object.hasOwn(TEAM_EVENT_RSVP_CHOICES, player.status)
    ? `<small>Previously ${TEAM_EVENT_RSVP_CHOICES[player.status]}</small>` : ""}</li>`).join("");
    return `<section class="team-event-rsvp-roster-group">
      <header><h3>${title}</h3><span aria-label="${members.length} players">${members.length}</span></header>
      ${members.length ? `<ul>${rows}</ul>` : ""}
    </section>`;
  }).join("");
}

async function _teamEventRsvpLoadRoster(context, roster) {
  if (!_teamEventRsvpCurrent(context) || context.roster !== roster || !_teamEventRsvpCanView(context.stream)) return;
  roster.request?.abort();
  const controller = new AbortController();
  roster.request = controller;
  roster.status.hidden = false;
  roster.status.textContent = "Loading RSVPs…";
  if (document.activeElement === roster.retry) {
    focusLayerElement(roster.overlay.querySelector("[data-event-rsvp-dismiss]"));
  }
  roster.retry.hidden = true;
  roster.list.replaceChildren();
  const current = () => _teamEventRsvpCurrent(context) && context.roster === roster && roster.request === controller &&
    _teamEventRsvpCanView(context.stream);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to view RSVPs.");
    const data = await _teamEventRsvpRequest(context, roster.postId, controller);
    if (!current()) return;
    if (data.eventSequence !== roster.sequence || (data.eventStatus === "canceled") !== (roster.eventStatus === "canceled")) {
      _teamEventRsvpRefreshEvent(roster.postId);
      throw new Error(data.eventStatus === "canceled" ? "This event was canceled." : "The event changed. Check the updated event before viewing RSVPs.");
    }
    if (!Array.isArray(data.players)) throw new Error("The RSVP roster is unavailable.");
    const hasPlayers = data.players.length > 0;
    roster.list.innerHTML = hasPlayers ? _teamEventRsvpRosterRows(data.players) : "";
    roster.status.hidden = hasPlayers;
    roster.status.textContent = hasPlayers ? "" : roster.audienceKind === "groups"
      ? "No active players in this event’s audience." : "No active players on the roster.";
  } catch (error) {
    if (!current()) return;
    roster.status.textContent = error.name === "AbortError" ? "Loading RSVPs took too long. Try again." : error.message;
    roster.retry.hidden = false;
  } finally {
    if (context.roster === roster && roster.request === controller) roster.request = null;
  }
}

function handleTeamEventRsvp(button) {
  const block = button?.closest("[data-team-event-rsvp]");
  if (!block?.getClientRects().length) return;
  const context = _teamEventRsvpContext(_teamStream);
  if (!context) return;
  const post = _teamEventRsvpPost(context.stream, block.dataset.teamEventRsvp);
  if (!post?.event || post.pending) return;
  if (button.hasAttribute("data-event-rsvp-roster")) {
    _teamEventRsvpOpenRoster(context, post, button);
    return;
  }
  if (context.role !== "player" || !post.rsvp || ["canceled", "postponed"].includes(post.event.status)) return;
  const response = _teamEventRsvpResponse(context, post);
  if (button.hasAttribute("data-event-rsvp-retry")) {
    if (response.pending) void _teamEventRsvpSend(context, response);
    else if (response.needsRefresh) void _teamEventRsvpRefresh(context, response);
  } else {
    _teamEventRsvpChoose(context, response, button.dataset.eventRsvpChoice);
  }
}

window.addEventListener("online", () => {
  const context = _teamEventRsvp;
  if (!context || !_teamEventRsvpCurrent(context) || context.role !== "player") return;
  const visible = new Set(Array.from(document.querySelectorAll("[data-team-event-rsvp]"))
    .filter((block) => block.getClientRects().length).map((block) => block.dataset.teamEventRsvp));
  for (const [id, response] of context.responses) {
    if (response.pending && visible.has(id)) void _teamEventRsvpSend(context, response);
  }
});
