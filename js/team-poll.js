/* A saved ballot belongs to a single account, post, and active season. */
"use strict";

let _teamPollContextState = null;

function _teamPollValid(poll) {
  return poll && typeof poll.question === "string" && Array.isArray(poll.options) &&
    Number.isSafeInteger(poll.closesAt) && Number.isFinite(new Date(poll.closesAt * 1000).getTime());
}

function _teamPollHtml(post, view) {
  const poll = post.poll;
  if (post.pending || !_teamPollValid(poll)) return "";
  const player = getCurrentAuthUser()?.role === "player";
  const closes = new Date(poll.closesAt * 1000);
  const deadline = closes.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const options = poll.options.map((label, index) => {
    const id = `teamPollResult-${escapeAttr(view)}-${escapeAttr(post.id)}-${index}`;
    const contents = `<span class="team-poll-choice-label">${escapeHtml(label)}</span>
      <span class="team-poll-choice-result" id="${id}" data-team-poll-count hidden></span>`;
    const pressed = poll.myVote?.optionIndex === index;
    return `<li data-team-poll-choice>${player ? `<button type="button" class="btn btn-secondary team-poll-option" data-action="handleTeamPoll"
        data-team-poll-option="${index}" aria-label="${escapeAttr(label)}" aria-describedby="${id}"
        aria-pressed="${pressed}" aria-disabled="${!poll.canVote}">${contents}</button>`
      : `<div class="team-poll-option">${contents}</div>`}</li>`;
  }).join("");
  return `<section class="team-poll" data-team-poll="${escapeAttr(post.id)}" aria-label="Team poll">
    <h3 class="team-poll-question">${escapeHtml(poll.question)}</h3>
    <p class="team-poll-deadline"><span data-team-poll-lifecycle>${poll.closed ? "Poll closed" : "Closes"}</span>
      <time datetime="${closes.toISOString()}">${escapeHtml(deadline)}</time></p>
    <ul class="team-poll-choices" aria-label="Poll choices">${options}</ul>
    <p class="team-poll-results" data-team-poll-results></p>
    <p class="team-poll-notice" data-team-poll-status role="status"></p>
    ${player ? '<button type="button" class="btn btn-secondary team-poll-retry" data-action="handleTeamPoll" data-team-poll-retry hidden>Retry vote</button>' : ""}
  </section>`;
}

function _teamPollReset() {
  const previous = _teamPollContextState;
  _teamPollContextState = null;
  if (!previous) return;
  clearTimeout(previous.closeTimer);
  for (const ballot of previous.ballots.values()) ballot.request?.controller.abort();
}

function _teamPollContext(stream) {
  if (!stream || !stream.seasonVerified || !_teamStreamIsCurrent(stream)) return null;
  if (_teamPollContextState?.stream === stream && _teamPollContextState.seasonId === stream.seasonId) return _teamPollContextState;
  _teamPollReset();
  const [teamId, actor, role] = JSON.parse(stream.owner);
  _teamPollContextState = { stream, teamId, actor, role, seasonId: stream.seasonId, ballots: new Map(), closeTimer: null };
  return _teamPollContextState;
}

function _teamPollCurrent(context) {
  return _teamPollContextState === context && _teamStreamIsCurrent(context.stream) && context.seasonId === context.stream.seasonId;
}

function _teamPollReadPending(context, ballot) {
  try {
    const saved = JSON.parse(localStorage.getItem(ballot.key) || "null");
    if (saved?.postId === ballot.id && saved.expectedActor === context.actor && saved.expectedTeamId === context.teamId &&
        saved.seasonId === context.seasonId && typeof saved.operationId === "string" &&
        Number.isSafeInteger(saved.expectedRevision) && saved.expectedRevision >= 0 &&
        Number.isInteger(saved.optionIndex) && saved.optionIndex >= 0 && saved.optionIndex < ballot.poll.options.length) return saved;
  } catch (_) { /* Keep the ballot usable when storage is unavailable. */ }
  return null;
}

function _teamPollForget(context, ballot) {
  const operationId = ballot.pending?.operationId;
  ballot.pending = null;
  if (!operationId) return;
  try {
    if (_teamPollReadPending(context, ballot)?.operationId === operationId) localStorage.removeItem(ballot.key);
  } catch (_) { /* The server remains authoritative. */ }
}

function _teamPollAccept(ballot, incoming) {
  const current = ballot.poll;
  const staleVote = incoming.myVote && current.myVote && incoming.myVote.revision < current.myVote.revision;
  if (current.closed && !incoming.closed) {
    if (incoming.myVote && current.myVote && !staleVote) ballot.poll = { ...current, myVote: incoming.myVote };
    return;
  }
  if (staleVote) {
    if (incoming.closed && !current.closed) ballot.poll = { ...incoming, myVote: current.myVote };
    return;
  }
  ballot.poll = incoming;
}

function _teamPollBallot(context, post) {
  let ballot = context.ballots.get(post.id);
  if (!ballot) {
    ballot = { id: post.id, key: `bcoffense:poll:${JSON.stringify([context.teamId, context.seasonId, context.actor, post.id])}`,
      poll: post.poll, lastFeed: post.poll, pending: null, request: null, notice: "", needsRefresh: false, closeChecked: false };
    if (context.role === "player" && post.poll.myVote) {
      ballot.pending = _teamPollReadPending(context, ballot);
      if (ballot.pending) ballot.notice = "Your vote is unconfirmed. Retry to send the same vote.";
    }
    context.ballots.set(post.id, ballot);
  } else if (ballot.lastFeed !== post.poll) {
    ballot.lastFeed = post.poll;
    _teamPollAccept(ballot, post.poll);
  }
  if (ballot.pending && !ballot.request && ballot.poll.myVote?.revision > ballot.pending.expectedRevision) {
    ballot.notice = ballot.poll.myVote.optionIndex === ballot.pending.optionIndex ? "Vote saved." : "Showing your latest vote.";
    _teamPollForget(context, ballot);
  }
  return ballot;
}

function _teamPollSetText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function _teamPollPaint(block, ballot) {
  const { poll } = ballot;
  const tally = poll.results;
  const selected = ballot.pending && !poll.closed ? ballot.pending.optionIndex : poll.myVote?.optionIndex;
  const disabled = String(!poll.canVote || poll.closed || Boolean(ballot.pending || ballot.request || ballot.needsRefresh));
  _teamPollSetText(block.querySelector("[data-team-poll-lifecycle]"), poll.closed ? "Poll closed" : "Closes");
  for (const [index, row] of [...block.querySelectorAll("[data-team-poll-choice]")].entries()) {
    const button = row.querySelector("[data-team-poll-option]");
    if (button) {
      const pressed = String(selected === index);
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
      if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
    }
    const result = row.querySelector("[data-team-poll-count]");
    if (Number.isSafeInteger(tally?.counts?.[index])) {
      const count = tally.counts[index];
      const percent = tally.total ? Math.round(count * 100 / tally.total) : 0;
      row.style.setProperty("--team-poll-share", `${percent}%`);
      _teamPollSetText(result, `${count} ${count === 1 ? "vote" : "votes"} · ${percent}%`);
      result.hidden = false;
    } else {
      row.style.removeProperty("--team-poll-share");
      result.hidden = true;
      _teamPollSetText(result, "");
    }
  }
  const total = tally?.total;
  const resultsText = Number.isSafeInteger(total) ? `${total} ${total === 1 ? "vote" : "votes"}`
    : poll.closed ? "Checking final results…" : poll.resultsVisibility === "after_vote" && poll.canVote
      ? "Vote to see results." : "Results appear when voting closes.";
  _teamPollSetText(block.querySelector("[data-team-poll-results]"), resultsText);
  const notice = ballot.notice || (poll.canVote && poll.myVote?.optionIndex != null ? "Tap another option to change your vote." : "");
  _teamPollSetText(block.querySelector("[data-team-poll-status]"), notice);
  const retry = block.querySelector("[data-team-poll-retry]");
  if (retry) {
    const hideRetry = Boolean(ballot.request || (!ballot.pending && !ballot.needsRefresh));
    if (hideRetry && document.activeElement === retry) {
      const choice = block.querySelector('[data-team-poll-option][aria-pressed="true"]') || block.querySelector("[data-team-poll-option]");
      choice?.focus({ preventScroll: true });
    }
    retry.hidden = hideRetry;
    _teamPollSetText(retry, ballot.pending ? "Retry vote" : "Refresh poll");
  }
}

function _teamPollRender(stream = _teamStream) {
  const context = _teamPollContext(stream);
  if (!context) return;
  for (const [id, ballot] of context.ballots) {
    if (_teamStreamPost(stream, id)?.poll) continue;
    ballot.request?.controller.abort();
    context.ballots.delete(id);
  }
  const visible = new Set();
  for (const block of document.querySelectorAll("[data-team-poll]")) {
    const post = _teamStreamPost(stream, block.dataset.teamPoll);
    if (!post || post.pending || !_teamPollValid(post.poll)) continue;
    const ballot = _teamPollBallot(context, post);
    _teamPollPaint(block, ballot);
    if (block.getClientRects().length && !ballot.poll.closed && !ballot.closeChecked) visible.add(ballot);
  }
  _teamPollScheduleClose(context, visible);
}

function _teamPollScheduleClose(context, visible) {
  clearTimeout(context.closeTimer);
  if (!visible.size) return;
  const firstClose = Math.min(...[...visible].map(({ poll }) => poll.closesAt * 1000));
  context.closeTimer = setTimeout(() => {
    if (!_teamPollCurrent(context)) return;
    const due = [...visible].filter((ballot) => !ballot.poll.closed && ballot.poll.closesAt * 1000 <= Date.now());
    for (const ballot of due) ballot.closeChecked = true;
    if (due.length) void refreshTeamStream();
    _teamPollRender(context.stream);
  }, Math.min(2_147_483_647, Math.max(firstClose - Date.now(), 10)));
}

async function _teamPollRequest(context, ballot, controller, payload) {
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const headers = { Accept: "application/json", "X-BC-Expected-Team": context.teamId, "X-BC-Expected-Actor": context.actor };
  const url = payload ? "/api/team-poll" : `/api/team-poll?${new URLSearchParams({ post: ballot.id })}`;
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: controller.signal,
      ...(payload ? { method: "POST", body: JSON.stringify(payload), headers: { ...headers, "Content-Type": "application/json" } } : { headers }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "Couldn’t check your vote."), { status: response.status, code: data?.code });
    }
    if (data.postId !== ballot.id || data.seasonId !== context.seasonId || !_teamPollValid(data.poll) ||
        data.poll.closesAt !== ballot.poll.closesAt ||
        (payload && (data.appliedRevision !== payload.expectedRevision + 1 || !Number.isSafeInteger(data.poll.myVote?.revision)))) {
      throw new Error("Vote confirmation was missing.");
    }
    return data;
  } finally { clearTimeout(timeout); }
}

async function _teamPollExchange(context, ballot, payload) {
  if (!_teamPollCurrent(context) || ballot.request) return;
  if (navigator.onLine === false) {
    ballot.notice = payload ? "Reconnect to send your vote." : "Reconnect to check this poll.";
    _teamPollRender(context.stream);
    return;
  }
  const controller = new AbortController();
  const request = { controller };
  ballot.request = request;
  ballot.notice = payload ? "Saving vote…" : "Checking poll…";
  _teamPollRender(context.stream);
  const current = () => _teamPollCurrent(context) && context.ballots.get(ballot.id) === ballot && ballot.request === request;
  let refresh = false;
  try {
    const data = await _teamPollRequest(context, ballot, controller, payload);
    if (!current()) return;
    _teamPollAccept(ballot, data.poll);
    ballot.needsRefresh = false;
    if (payload) _teamPollForget(context, ballot);
    ballot.notice = !payload ? "" : ballot.poll.myVote?.revision > data.appliedRevision ? "Showing your latest vote." : "Vote saved.";
  } catch (error) {
    if (!current()) return;
    const rejected = payload && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
    if (rejected) {
      _teamPollForget(context, ballot);
      ballot.notice = error.message;
      refresh = ["stream_poll_closed", "stream_poll_conflict"].includes(error.code);
      ballot.needsRefresh = refresh;
      if (error.code === "stream_poll_closed") ballot.poll = { ...ballot.poll, closed: true, canVote: false };
      if (["stream_poll_denied", "stream_season_changed", "stream_account_changed", "stream_post_unavailable"].includes(error.code)) {
        ballot.poll = { ...ballot.poll, canVote: false };
        void refreshTeamStream();
      }
    } else {
      ballot.needsRefresh = !payload;
      ballot.notice = payload ? "Couldn’t confirm your vote. Retry to send the same vote." : "Couldn’t refresh the poll. Try again.";
    }
  } finally {
    if (current()) {
      ballot.request = null;
      _teamPollRender(context.stream);
      if (refresh) void _teamPollExchange(context, ballot, null);
    }
  }
}

function handleTeamPoll(button) {
  const block = button?.closest("[data-team-poll]");
  if (!block?.getClientRects().length) return;
  const context = _teamPollContext(_teamStream);
  if (context?.role !== "player") return;
  const post = _teamStreamPost(context.stream, block.dataset.teamPoll);
  if (!post?.poll?.myVote || post.pending) return;
  const ballot = _teamPollBallot(context, post);
  if (ballot.request) return;
  if (button.hasAttribute("data-team-poll-retry")) {
    if (ballot.pending || ballot.needsRefresh) void _teamPollExchange(context, ballot, ballot.pending);
    return;
  }
  const { poll } = ballot;
  const optionIndex = Number(button.dataset.teamPollOption);
  if (!poll.canVote || poll.closed || ballot.pending || ballot.needsRefresh || !Number.isInteger(optionIndex) ||
      optionIndex < 0 || optionIndex >= poll.options.length || optionIndex === poll.myVote.optionIndex) return;
  const saved = _teamPollReadPending(context, ballot);
  if (saved && saved.expectedRevision >= poll.myVote.revision) {
    ballot.pending = saved;
    ballot.notice = "Your earlier vote is unconfirmed. Retry to send the same vote.";
    _teamPollRender(context.stream);
    return;
  }
  ballot.pending = { postId: ballot.id, seasonId: context.seasonId, optionIndex, expectedRevision: poll.myVote.revision,
    operationId: crypto.randomUUID(), expectedTeamId: context.teamId, expectedActor: context.actor };
  try { localStorage.setItem(ballot.key, JSON.stringify(ballot.pending)); } catch (_) { /* Retry in this tab. */ }
  void _teamPollExchange(context, ballot, ballot.pending);
}

window.addEventListener("online", () => {
  const context = _teamPollContextState;
  if (!context || !_teamPollCurrent(context) || context.role !== "player") return;
  const visible = new Set([...document.querySelectorAll("[data-team-poll]")]
    .filter((block) => block.getClientRects().length).map((block) => block.dataset.teamPoll));
  for (const [id, ballot] of context.ballots) {
    if (ballot.pending && visible.has(id)) void _teamPollExchange(context, ballot, ballot.pending);
  }
});
