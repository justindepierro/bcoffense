/* Review progress follows the assigned version even when the post text changes. */
"use strict";

let _teamPlayReview = null;

function _teamPlayReviewCanView(stream) {
  return typeof canPublishTeamStream === "function" && canPublishTeamStream() && (!stream?.checked || stream.canPublish);
}

function _teamPlayReviewAvailable(review) {
  return review.items.filter(({ available }) => available);
}

function _teamPlayReviewProgress(review, completed) {
  const eligible = _teamPlayReviewAvailable(review);
  if (!eligible.length) return "No assigned plays are currently available.";
  const count = eligible.filter(({ id }) => completed.has(id)).length;
  const progress = `${count} of ${eligible.length} ${eligible.length === 1 ? "play" : "plays"} reviewed`;
  return count === eligible.length ? `Review complete · ${progress}` : progress;
}

function _teamPlayReviewItemHtml(postId, item, completed) {
  const label = escapeHtml(item.label || "Play unavailable");
  const name = escapeAttr(item.label || "play");
  return `<li data-play-review-row="${escapeAttr(item.id)}">
    ${item.available ? `<button type="button" class="btn btn-ghost team-play-review-study" aria-label="Study ${name}"
      ${_teamStreamStudyAttrs(postId, { review: true, play: item.id })}>${label}</button>` : `<span>${label}</span>`}
    ${item.available && completed ? `<button type="button" class="btn btn-secondary" data-action="handleTeamPlayReview"
      data-play-review-item="${escapeAttr(item.id)}" aria-description="${name}" aria-disabled="${completed.has(item.id)}">${completed.has(item.id) ? "Reviewed" : "Mark reviewed"}</button>` : ""}
    <p class="team-play-review-error" role="status" data-play-review-item-status hidden></p>
  </li>`;
}

function _teamPlayReviewHtml(post, view) {
  const review = post.playReview;
  if (post.pending || !review || !Number.isSafeInteger(review.version) || !Array.isArray(review.items)) return "";
  const player = getCurrentAuthUser()?.role === "player";
  const completed = player && Array.isArray(review.completedPlayIds) ? new Set(review.completedPlayIds) : null;
  const full = view === "detail";
  const available = _teamPlayReviewAvailable(review);
  const date = new Date(`${review.dueDate}T00:00:00Z`);
  const due = Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }) : "";
  const study = full ? available.length ? `<button type="button" class="btn btn-primary" ${_teamStreamStudyAttrs(post.id, { review: true })}>Study assigned plays</button>` : ""
    : `<button type="button" class="btn btn-secondary" data-action="openTeamStreamPost" data-arg="${escapeAttr(post.id)}">Open play review</button>`;
  const roster = !player && _teamPlayReviewCanView(_teamStream) ? `<button type="button" class="btn btn-ghost" data-action="handleTeamPlayReview"
    data-play-review-roster aria-haspopup="dialog">View review progress</button>` : "";
  return `<section class="team-play-review" aria-label="Play review" data-team-play-review="${escapeAttr(post.id)}"
    data-play-review-version="${review.version}">
    <div class="team-play-review-heading"><h3>Play review</h3>
      ${due ? `<p>Due <time datetime="${escapeAttr(review.dueDate)}">${escapeHtml(due)}</time></p>` : ""}</div>
    ${review.practiceLabel ? `<p>${escapeHtml(review.practiceLabel)}</p>` : ""}
    ${completed ? `<p class="team-play-review-progress" data-play-review-progress aria-live="polite">${_teamPlayReviewProgress(review, completed)}</p>` : ""}
    ${study || roster ? `<div class="team-play-review-actions">${study}${roster}</div>` : ""}
    ${full ? `<ol role="list" class="team-play-review-items">${review.items.map((item) => _teamPlayReviewItemHtml(post.id, item, completed)).join("")}</ol>` : ""}
  </section>`;
}

function _teamPlayReviewReset() {
  const previous = _teamPlayReview;
  _teamPlayReview = null;
  if (!previous) return;
  for (const review of previous.reviews.values()) _teamPlayReviewAbort(review);
  _teamPlayReviewCloseRoster(previous, false);
}

function _teamPlayReviewContext(stream) {
  if (!stream || !stream.seasonVerified || !_teamStreamIsCurrent(stream)) return null;
  if (_teamPlayReview?.stream !== stream || _teamPlayReview.seasonId !== stream.seasonId) {
    _teamPlayReviewReset();
    const [teamId, actor, role] = JSON.parse(stream.owner);
    _teamPlayReview = { stream, seasonId: stream.seasonId, teamId, actor, role, reviews: new Map(), roster: null };
  }
  return _teamPlayReview;
}

function _teamPlayReviewIsCurrent(context) {
  return _teamPlayReview === context && _teamStreamIsCurrent(context.stream) && context.seasonId === context.stream.seasonId;
}

function _teamPlayReviewAbort(review) {
  for (const { request } of review.actions.values()) request?.abort();
}

function _teamPlayReviewState(context, post) {
  let state = context.reviews.get(post.id);
  const review = post.playReview;
  if (state?.version !== review.version) {
    if (state) _teamPlayReviewAbort(state);
    state = { version: review.version, completed: new Set(), actions: new Map() };
    context.reviews.set(post.id, state);
  }
  for (const id of review.completedPlayIds) state.completed.add(id);
  const available = new Set(_teamPlayReviewAvailable(review).map(({ id }) => id));
  for (const [id, action] of state.actions) {
    if (available.has(id) && !state.completed.has(id)) continue;
    action.request?.abort();
    state.actions.delete(id);
  }
  return state;
}

function _teamPlayReviewRender(stream = _teamStream) {
  const context = _teamPlayReviewContext(stream);
  if (!context) return;
  if (context.roster) {
    const post = _teamStreamPost(stream, context.roster.postId);
    if (!post?.playReview || !_teamPlayReviewCanView(stream)) _teamPlayReviewCloseRoster(context);
    else {
      const eligible = _teamPlayReviewAvailable(post.playReview);
      const availability = JSON.stringify(eligible.map(({ id }) => id));
      if (post.playReview.version !== context.roster.version || availability !== context.roster.availability) {
        context.roster.version = post.playReview.version;
        context.roster.availability = availability;
        context.roster.itemCount = eligible.length;
        void _teamPlayReviewLoadRoster(context, context.roster);
      }
    }
  }
  if (context.role !== "player") return;
  for (const [id, state] of context.reviews) {
    const post = _teamStreamPost(stream, id);
    if (Array.isArray(post?.playReview?.completedPlayIds)) {
      _teamPlayReviewState(context, post);
    } else {
      _teamPlayReviewAbort(state);
      context.reviews.delete(id);
    }
  }
  for (const block of document.querySelectorAll("[data-team-play-review]")) {
    const post = _teamStreamPost(stream, block.dataset.teamPlayReview);
    const review = post?.playReview;
    if (!Array.isArray(review?.completedPlayIds) || String(review.version) !== block.dataset.playReviewVersion) continue;
    const state = _teamPlayReviewState(context, post);
    const progress = block.querySelector("[data-play-review-progress]");
    const text = _teamPlayReviewProgress(review, state.completed);
    if (progress && progress.textContent !== text) progress.textContent = text;
    for (const button of block.querySelectorAll("[data-play-review-item]")) {
      const id = button.dataset.playReviewItem;
      const action = state.actions.get(id);
      const complete = state.completed.has(id);
      const label = complete ? "Reviewed" : action?.request ? "Saving…" : action?.retry ? "Retry review" : "Mark reviewed";
      if (button.textContent !== label) button.textContent = label;
      const disabled = String(complete || Boolean(action?.request));
      if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
      button.toggleAttribute("data-play-review-completed", complete);
      const status = button.parentElement.querySelector("[data-play-review-item-status]");
      const error = action?.error || "";
      if (status.textContent !== error) status.textContent = error;
      status.hidden = !error;
    }
  }
}

async function _teamPlayReviewRequest(context, postId, controller, item) {
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const headers = { Accept: "application/json", "X-BC-Expected-Team": context.teamId, "X-BC-Expected-Actor": context.actor };
  const url = item ? "/api/team-play-review" : `/api/team-play-review?${new URLSearchParams({ post: postId })}`;
  try {
    const response = await fetch(url, {
      cache: "no-store", credentials: "same-origin", signal: controller.signal,
      ...(item ? { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({
        postId, ...item, seasonId: context.seasonId, expectedActor: context.actor, expectedTeamId: context.teamId,
      }) } : { headers }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) throw Object.assign(new Error(data?.error || "Couldn’t save or load play review progress."), {
      status: response.status, code: data?.code,
    });
    if (data.postId !== postId || data.seasonId !== context.seasonId || !Number.isSafeInteger(data.version)) {
      throw new Error("The play review reply was incomplete.");
    }
    return data;
  } finally { clearTimeout(timeout); }
}

async function _teamPlayReviewMark(context, post, playId) {
  const state = _teamPlayReviewState(context, post);
  if (state.completed.has(playId) || state.actions.get(playId)?.request) return;
  if (navigator.onLine === false) {
    state.actions.set(playId, { error: "Reconnect to save your review.", retry: true });
    _teamPlayReviewRender(context.stream);
    return;
  }
  const controller = new AbortController();
  const action = { request: controller };
  state.actions.set(playId, action);
  _teamPlayReviewRender(context.stream);
  const current = () => _teamPlayReviewIsCurrent(context) && context.reviews.get(post.id) === state && state.actions.get(playId) === action;
  try {
    const data = await _teamPlayReviewRequest(context, post.id, controller, { version: state.version, playId });
    if (!current()) return;
    if (data.version !== state.version || data.playId !== playId) throw new Error("The play review reply was incomplete.");
    state.completed.add(playId);
    state.actions.delete(playId);
  } catch (error) {
    if (!current()) return;
    const rejected = error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
    state.actions.set(playId, { retry: !rejected, error: rejected
      ? error.code === "stream_review_changed" ? "This assignment changed. Check the latest post." : error.message
      : "Couldn’t confirm this play was reviewed. Try again." });
    if (rejected) void refreshTeamStream();
  } finally {
    if (_teamPlayReviewIsCurrent(context)) _teamPlayReviewRender(context.stream);
  }
}

function handleTeamPlayReview(button) {
  const block = button?.closest("[data-team-play-review]");
  if (!block?.getClientRects().length || button.getAttribute("aria-disabled") === "true") return;
  const context = _teamPlayReviewContext(_teamStream);
  if (!context) return;
  const post = _teamStreamPost(context.stream, block.dataset.teamPlayReview);
  const review = post?.playReview;
  if (!review || post.pending || String(review.version) !== block.dataset.playReviewVersion) return;
  if (button.hasAttribute("data-play-review-roster")) {
    _teamPlayReviewOpenRoster(context, post, button);
    return;
  }
  const playId = button.dataset.playReviewItem;
  if (context.role === "player" && Array.isArray(review.completedPlayIds) && review.items.some((item) => item.id === playId && item.available)) {
    void _teamPlayReviewMark(context, post, playId);
  }
}

function _teamPlayReviewOpenRoster(context, post, trigger) {
  if (!_teamPlayReviewCanView(context.stream) || context.roster) return;
  const overlay = document.createElement("div");
  overlay.id = "teamPlayReviewRoster";
  overlay.className = "custom-modal-overlay team-play-review-overlay visible";
  overlay.dataset.action = "closeTeamPlayReviewRosterOverlay";
  overlay.innerHTML = `<section class="custom-modal team-play-review-dialog" role="dialog" aria-modal="true" aria-labelledby="teamPlayReviewRosterTitle">
    <header class="custom-modal-header"><h2 id="teamPlayReviewRosterTitle" class="custom-modal-title">Play review progress</h2>
      <button type="button" class="btn btn-ghost" data-action="closeTeamPlayReviewRoster" data-play-review-dismiss
        aria-label="Close play review progress">✕</button></header>
    <div class="custom-modal-body">
      <p role="status" data-play-review-roster-status></p>
      <button type="button" class="btn btn-secondary" data-action="retryTeamPlayReviewRoster" data-play-review-retry hidden>Retry</button>
      <div class="team-play-review-groups" data-play-review-groups></div>
    </div>
  </section>`;
  const eligible = _teamPlayReviewAvailable(post.playReview);
  const roster = { overlay, postId: post.id, version: post.playReview.version, trigger, request: null,
    itemCount: eligible.length, availability: JSON.stringify(eligible.map(({ id }) => id)),
    status: overlay.querySelector("[data-play-review-roster-status]"), groups: overlay.querySelector("[data-play-review-groups]"),
    retry: overlay.querySelector("[data-play-review-retry]") };
  context.roster = roster;
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: "[data-play-review-dismiss]", returnFocus: trigger, onEscape: () => _teamPlayReviewCloseRoster(context),
  });
  void _teamPlayReviewLoadRoster(context, roster);
}

function closeTeamPlayReviewRoster() {
  if (_teamPlayReview) _teamPlayReviewCloseRoster(_teamPlayReview);
}

function retryTeamPlayReviewRoster() {
  if (_teamPlayReview?.roster) return _teamPlayReviewLoadRoster(_teamPlayReview, _teamPlayReview.roster);
}

function _teamPlayReviewCloseRoster(context, returnFocus = true) {
  const roster = context.roster;
  if (!roster) return;
  context.roster = null;
  roster.request?.abort();
  closeLayer(roster.overlay.id, { returnFocus });
  roster.overlay.remove();
  if (!returnFocus || roster.trigger.isConnected) return;
  const replacement = Array.from(document.querySelectorAll("[data-team-play-review]"))
    .find((node) => node.dataset.teamPlayReview === roster.postId && node.getClientRects().length);
  replacement?.querySelector("[data-play-review-roster]")?.focus({ preventScroll: true });
}

function _teamPlayReviewRosterGroup(key, label, players, itemCount) {
  const rows = players.map((player) => `<li><span>${escapeHtml(player.label || "Team player")}</span>
    <span>${Number(player.completedCount)} of ${itemCount}</span></li>`).join("");
  return `<section class="team-play-review-group" data-play-review-group="${key}">
    <header><h3>${label}</h3><span aria-label="${players.length} players">${players.length}</span></header>
    ${rows ? `<ul role="list">${rows}</ul>` : ""}
  </section>`;
}

async function _teamPlayReviewLoadRoster(context, roster) {
  if (!_teamPlayReviewIsCurrent(context) || context.roster !== roster || !_teamPlayReviewCanView(context.stream)) return;
  roster.request?.abort();
  const controller = new AbortController();
  roster.request = controller;
  roster.status.hidden = false;
  roster.status.textContent = "Loading play review progress…";
  if (document.activeElement === roster.retry) {
    focusLayerElement(roster.overlay.querySelector("[data-play-review-dismiss]"));
  }
  roster.retry.hidden = true;
  roster.groups.replaceChildren();
  const current = () => _teamPlayReviewIsCurrent(context) && context.roster === roster && roster.request === controller;
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to view play review progress.");
    const data = await _teamPlayReviewRequest(context, roster.postId, controller);
    if (!current() || !_teamPlayReviewCanView(context.stream)) return;
    if (data.version !== roster.version || data.itemCount !== roster.itemCount) {
      void refreshTeamStream();
      throw new Error("This assignment changed. Refresh to view progress.");
    }
    if (!Array.isArray(data.players)) throw new Error("Play review progress is temporarily unavailable.");
    const { itemCount, players } = data;
    const completed = players.filter(({ completedCount }) => itemCount > 0 && completedCount >= itemCount);
    const started = players.filter(({ completedCount }) => completedCount > 0 && completedCount < itemCount);
    const pending = players.filter(({ completedCount }) => completedCount === 0 || itemCount === 0);
    roster.groups.innerHTML = _teamPlayReviewRosterGroup("completed", "Completed", completed, itemCount) +
      _teamPlayReviewRosterGroup("in-progress", "In progress", started, itemCount) +
      _teamPlayReviewRosterGroup("not-started", "Not started", pending, itemCount);
    roster.status.hidden = Boolean(players.length && itemCount);
    roster.status.textContent = !itemCount ? "No assigned plays are currently available." : players.length ? "" : "No active players on the roster.";
  } catch (error) {
    if (!current()) return;
    roster.status.textContent = error.name === "AbortError" ? "Loading review progress took too long. Try again." : error.message;
    roster.retry.hidden = false;
  } finally {
    if (context.roster === roster && roster.request === controller) roster.request = null;
  }
}
