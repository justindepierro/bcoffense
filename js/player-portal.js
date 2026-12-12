// ── player-portal.js ─────────────────────────────────────────────────────────
// Phase 17 — Player Portal: "My Questions" overlay.
// Shows the logged-in player's questions with coach replies, filterable by state.
// Opened via openPlayerPortal() → data-action="openPlayerPortal"

let _pportState = ""; // current filter: "open" | "answered" | "resolved" | ""
let _pportQuestions = [];
let _pportOffset = 0;
let _pportHasMore = false;
let _pportRequest = null;
let _pportOutboxOnly = false;
const _pportQuestionCache = new Map();

function _syncPlayerPortalFilterButtons() {
  document.querySelectorAll(".pport-filter-btn").forEach((btn) => {
    const active = (btn.dataset.arg || "") === _pportState;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

// ── Open / Close ─────────────────────────────────────────────────────────────

function openPlayerPortal() {
  _pportOpen(false);
}

function openPendingDiscussionOutbox() {
  _pportOpen(true);
}

function _pportOpen(outboxOnly) {
  const overlay = document.getElementById("playerPortalOverlay");
  const body = document.getElementById("playerPortalBody");
  if (!overlay || !body) return;
  _pportRequest?.controller.abort();
  _pportRequest = null;
  _pportOutboxOnly = outboxOnly;
  const title = outboxOnly ? "Outbox" : "My Questions";
  overlay.querySelector(".pport-title").textContent = title;
  overlay.querySelector(".pport-panel").setAttribute("aria-label", title);
  overlay.querySelector(".pport-filter-bar").classList.toggle("hidden", outboxOnly);
  const summary = document.getElementById("pportSummary");
  summary.replaceChildren();
  delete summary.dataset.summary;
  body.innerHTML = `<section id="pportOutbox" class="disc-outbox" aria-label="Outbox" tabindex="-1" hidden></section>
    <div id="pportQuestions"></div>`;
  _syncPlayerPortalFilterButtons();
  overlay.hidden = false;
  overlay.removeAttribute("aria-hidden");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "playerPortalOverlay",
      scrollElement: "playerPortalBody",
      blocking: true,
      onEscape: () => closePlayerPortal(),
    });
  }
  _pportOffset = 0;
  _pportQuestions = [];
  _pportRefreshOutgoing();
  if (!outboxOnly) _restorePlayerPortalQuestions();
}

function closePlayerPortal({ returnFocus = true } = {}) {
  const overlay = document.getElementById("playerPortalOverlay");
  if (!overlay) return;
  _pportRequest?.controller.abort();
  _pportRequest = null;
  _pportQuestions = [];
  document.getElementById("playerPortalBody")?.replaceChildren();
  document.getElementById("pportSummary")?.replaceChildren();
  if (typeof closeLayer === "function") {
    closeLayer(overlay, { returnFocus });
  }
  overlay.hidden = true;
  overlay.setAttribute("aria-hidden", "true");
  if (!returnFocus) return;
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    const fallback = document.getElementById("playerPortalBtn");
    if (fallback && !fallback.hidden && typeof fallback.focus === "function") {
      fallback.focus({ preventScroll: true });
    }
  });
}

// ── Filter ────────────────────────────────────────────────────────────────────

function ppFilter(state) {
  if (_pportState === state) return;
  _pportState = state;
  _pportOffset = 0;
  _pportQuestions = [];
  _syncPlayerPortalFilterButtons();
  _pportRequest?.controller.abort();
  _pportRequest = null;
  _restorePlayerPortalQuestions();
}

// ── Load & Render ─────────────────────────────────────────────────────────────

function _pportCacheKey() {
  const user = getCurrentAuthUser();
  return JSON.stringify([user?.teamId, user?.d1UserId || user?.username, _pportState]);
}

function _pportQuestionId(question) {
  if (question.source === "bulletin") return `bulletin:${question.postId}`;
  return question.postId || question.id || `${question.playId}:${question.createdAt}:${question.body}`;
}

function _restorePlayerPortalQuestions() {
  const cached = _pportQuestionCache.get(_pportCacheKey());
  if (cached) {
    ({ questions: _pportQuestions, offset: _pportOffset, hasMore: _pportHasMore } = cached);
    _renderPlayerPortal(cached.summary);
  }
  _loadPlayerPortal(false, Boolean(cached));
}

function _pportRefreshVisibleQuestions() {
  if (!_pportOutboxOnly && navigator.onLine !== false &&
      document.visibilityState !== "hidden" && _pportQuestionCache.has(_pportCacheKey()) &&
      !document.getElementById("playerPortalOverlay")?.hidden) {
    _loadPlayerPortal(false, true);
  }
}

async function _loadPlayerPortal(append = false, quiet = false) {
  if (_pportRequest && (quiet || (append && !_pportRequest.quiet))) return;
  const body = document.getElementById("pportQuestions");
  if (!body) return;

  _pportRequest?.controller.abort();
  const request = { controller: new AbortController(), quiet };
  _pportRequest = request;
  const key = _pportCacheKey();
  const active = document.activeElement;
  const retryFocused = !append && !quiet && body.contains(active) && active.dataset.action === "retryPlayerPortal";
  const loadMore = document.getElementById("pportLoadMore");
  const pageFocused = append && active === loadMore;
  const previousIds = pageFocused ? new Set(_pportQuestions.map(_pportQuestionId)) : null;
  let loading;

  if (!append && !quiet) {
    body.innerHTML = '<p class="pport-loading" tabindex="-1" role="status">Loading your questions…</p>';
    if (retryFocused) {
      loading = body.firstElementChild;
      focusLayerElement(loading);
    }
  } else if (append) {
    if (loadMore) loadMore.disabled = true;
  }

  try {
    const limit = quiet ? Math.min(100, Math.max(20, _pportOffset)) : 20;
    const params = new URLSearchParams({ limit, offset: append ? _pportOffset : 0 });
    if (_pportState) params.set("state", _pportState);
    const res = await fetch(`/api/questions/mine?${params}`, { credentials: "same-origin", signal: request.controller.signal });
    const data = await res.json();
    if (_pportRequest !== request || key !== _pportCacheKey()) return;
    if (!res.ok || !data.ok) throw new Error(data.error || "Failed to load");

    const hasMore = Boolean(data.hasMore ?? data.has_more);
    const nextQuestions = Array.isArray(data.questions) ? data.questions : [];
    const preserveTail = quiet && hasMore && _pportOffset > limit;
    const questions = new Map();
    if (append) _pportQuestions.forEach((question) => questions.set(_pportQuestionId(question), question));
    nextQuestions.forEach((question) => questions.set(_pportQuestionId(question), question));
    if (preserveTail) _pportQuestions.slice(limit).forEach((question) => {
      const id = _pportQuestionId(question);
      if (!questions.has(id)) questions.set(id, question);
    });
    _pportQuestions = [...questions.values()];
    if (!preserveTail) {
      _pportOffset = append ? _pportOffset + nextQuestions.length : nextQuestions.length;
      _pportHasMore = hasMore;
    }
    _pportQuestionCache.set(key, { questions: _pportQuestions, offset: _pportOffset,
      hasMore: _pportHasMore, summary: data.summary });
    _renderPlayerPortal(data.summary);
    _pportRefreshOutgoing();
  } catch (err) {
    if (_pportRequest !== request || quiet) return;
    if (!append) {
      body.innerHTML = `<div class="pport-empty">
        <p>Could not load questions. <button class="btn btn-sm" data-action="retryPlayerPortal">Retry</button></p>
      </div>`;
    } else {
      showToast("Could not load more questions. Try again.", { type: "error" });
      const loadMore = document.getElementById("pportLoadMore");
      if (loadMore) loadMore.disabled = false;
    }
  } finally {
    if (_pportRequest === request) {
      _pportRequest = null;
      const focus = document.activeElement;
      if (pageFocused && (focus === document.body || focus === loadMore)) {
        const newRow = [...body.querySelectorAll("[data-question-id]")]
          .find((row) => !previousIds.has(row.dataset.questionId) && row.querySelector(".pport-view-btn"));
        const next = newRow?.querySelector(".pport-view-btn") || document.getElementById("pportLoadMore") ||
          document.querySelector("#playerPortalOverlay .pport-filter-btn.active");
        if (focusLayerElement(next)) scrollElementWithinPanel(next, { block: "nearest" });
      } else if (retryFocused && (focus === document.body || focus === loading)) {
        const next = body.querySelector("[data-action='retryPlayerPortal'], .pport-view-btn") ||
          document.querySelector("#playerPortalOverlay .pport-filter-btn.active");
        focusLayerElement(next);
      }
    }
  }
}

function retryPlayerPortal() {
  _pportOffset = 0;
  _pportQuestions = [];
  _loadPlayerPortal();
}

function loadMorePlayerPortal() {
  if (_pportHasMore) _loadPlayerPortal(true);
}

function _renderPlayerPortal(summary) {
  const body = document.getElementById("pportQuestions");
  if (!body) return;

  // Update summary badges
  const sumEl = document.getElementById("pportSummary");
  const summaryKey = JSON.stringify(summary);
  if (sumEl && summary && sumEl.dataset.summary !== summaryKey) {
    sumEl.dataset.summary = summaryKey;
    sumEl.innerHTML = `
      <span class="pport-sum-badge pport-sum-open">${escapeHtml(String(summary.open))} open</span>
      <span class="pport-sum-badge pport-sum-answered">${escapeHtml(String(summary.answered))} answered</span>
      <span class="pport-sum-badge pport-sum-resolved">${escapeHtml(String(summary.resolved))} resolved</span>`;
  }

  if (!_pportQuestions.length) {
    if (!body.querySelector(".pport-empty") || body._pportEmptyFilter !== _pportState) {
      const labels = { open: "open questions", answered: "answered questions", resolved: "resolved questions", "": "questions" };
      body._pportEmptyFilter = _pportState;
      body.innerHTML = `<div class="pport-empty">
        <p>You have no ${escapeHtml(labels[_pportState] || "questions")} yet.</p>
        <p class="pport-empty-hint">Tap ${communicationIcon("message-question")} Ask Coach on any play to send a question.</p>
      </div>`;
    }
    return;
  }
  if (!body.querySelector("#pportList")) {
    body.innerHTML = `<ul class="pport-list" id="pportList"></ul>
      <div class="pport-foot" id="pportFoot"></div>`;
  }

  const list = document.getElementById("pportList");
  if (!list) return;

  const rows = new Map(Array.from(list.children).map((row) => [row.dataset.questionId, row]));
  const scroll = document.getElementById("playerPortalBody");
  const anchor = scroll.scrollTop > 0 && Array.from(rows.values()).find((row) =>
    row.getBoundingClientRect().bottom > scroll.getBoundingClientRect().top);
  const anchorTop = anchor && anchor.getBoundingClientRect().top;
  let cursor = list.firstElementChild;
  for (const question of _pportQuestions) {
    const id = _pportQuestionId(question);
    const signature = JSON.stringify(question);
    let row = rows.get(id);
    if (!row || (row._pportSignature !== signature && !row.contains(document.activeElement))) {
      const template = document.createElement("template");
      template.innerHTML = _renderQuestion(question);
      const updated = template.content.firstElementChild;
      updated.dataset.questionId = id;
      updated._pportSignature = signature;
      row?.replaceWith(updated);
      if (cursor === row) cursor = updated;
      row = updated;
    }
    if (row !== cursor) list.insertBefore(row, cursor);
    rows.delete(id);
    cursor = row.nextElementSibling;
  }
  rows.forEach((row) => row.remove());
  const nextAnchor = anchor && Array.from(list.children).find((row) => row.dataset.questionId === anchor.dataset.questionId);
  if (nextAnchor) scroll.scrollTop += nextAnchor.getBoundingClientRect().top - anchorTop;

  const foot = document.getElementById("pportFoot");
  const loadMore = document.getElementById("pportLoadMore");
  if (!_pportHasMore) loadMore?.remove();
  else if (loadMore) loadMore.disabled = false;
  else if (foot) {
    foot.innerHTML = `<button class="btn btn-sm pport-load-more" id="pportLoadMore" data-action="loadMorePlayerPortal">Load more</button>`;
  }
}

function _renderQuestion(q) {
  const bulletin = q.source === "bulletin";
  const moderationStatus = q.moderationStatus || "approved";
  const visible = moderationStatus === "approved";
  const awaitingReview = moderationStatus === "pending_review" || moderationStatus === "pending";
  const stateLabel = visible
    ? ({ open: "Open", reopened: "Reopened", answered: "Answered", resolved: bulletin ? "Understood" : "Resolved" }[q.state] || "Open")
    : (awaitingReview ? "Awaiting review" : "Hidden");
  const stateClass = visible
    ? ({ open: "pport-state-open", reopened: "pport-state-open", answered: "pport-state-answered", resolved: "pport-state-resolved" }[q.state] || "")
    : "";
  const date = new Date(q.createdAt * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  const playLabel = bulletin ? ["Bulletin Board", q.playLabel].filter(Boolean).join(" · ") : _resolvePlayLabel(q.playId, q.playLabel);

  const replyHtml = !visible ? "" : q.coachReply
    ? `<div class="pport-reply">
        <span class="pport-reply-label">${communicationIcon("arrow-back-up")} ${bulletin ? "Reply" : "Coach reply"}${q.coachName ? ` (${escapeHtml(q.coachName)})` : ""}:</span>
        <p class="pport-reply-body">${escapeHtml(bulletin ? q.coachReply : _discStoredBodyText(q.coachReply))}</p>
       </div>`
    : `<p class="pport-no-reply">${bulletin ? "No reply yet." : "No coach reply yet."}</p>`;
  const postId = q.postId || q.id || "";
  const playId = encodeURIComponent(q.playId || "");
  const playTarget = `${playId}::${encodeURIComponent(q.coachReplyId || postId)}`;
  const replyTarget = `${playId}::${encodeURIComponent(postId)}::reply`;
  const threadAction = bulletin
    ? `<button class="btn btn-xs pport-view-btn" data-action="pportOpenBulletin" data-arg="${escapeHtml(_pportQuestionId(q))}">${communicationIcon("message-circle")} View thread</button>`
    : `<button class="btn btn-xs pport-view-btn" data-action="pportOpenDiscussion" data-arg="${escapeHtml(playTarget)}">${communicationIcon("message-circle")} View Discussion</button>
       ${postId ? `<button class="btn btn-xs pport-view-btn" data-action="pportOpenDiscussion" data-arg="${escapeHtml(replyTarget)}">${communicationIcon("arrow-back-up")} Reply</button>` : ""}`;

  return `<li class="pport-item">
    <div class="pport-item-head">
      <span class="pport-play-label">${escapeHtml(playLabel)}</span>
      <span class="pport-state-badge ${stateClass}">${stateLabel}</span>
    </div>
    <p class="pport-question-body">${escapeHtml(bulletin ? q.body : _discStoredBodyText(q.body))}</p>
    ${replyHtml}
    <div class="pport-item-foot">
      <span class="pport-date">Asked ${escapeHtml(date)}</span>
      ${visible || (bulletin && awaitingReview) ? `<div class="pport-item-actions">${threadAction}</div>` : ""}
    </div>
  </li>`;
}

function _resolvePlayLabel(playId, savedLabel = "") {
  const match = (play) => typeof _discussionPlayMatchesId === "function" && _discussionPlayMatchesId(play, playId);
  const play = (typeof plays !== "undefined" && Array.isArray(plays) && plays.find(match)) ||
    (typeof script !== "undefined" && Array.isArray(script) && script.find(match));
  const localLabel = play && [play.formation, play.play].filter(Boolean).join(" ");
  if (localLabel || savedLabel) return localLabel || savedLabel;
  let decoded = String(playId || "");
  try { decoded = decodeURIComponent(decoded); } catch (_) { /* Keep the original identifier. */ }
  const [, formation, ...name] = decoded.split("::");
  return [formation, name.join("::")].filter(Boolean).join(" ") || "Play discussion";
}

// ── Open play discussion ──────────────────────────────────────────────────────

function pportOpenDiscussion(arg) {
  const [rawPlayId, rawPostId, action] = String(arg || "").split("::");
  const decode = (value) => {
    try { return decodeURIComponent(value || ""); } catch (_) { return value || ""; }
  };
  const playId = decode(rawPlayId);
  const postId = decode(rawPostId);
  if (!playId) return;
  closePlayerPortal();
  if (typeof openDiscussionForPlayId === "function") {
    openDiscussionForPlayId(playId, action === "reply" ? { postId, replyTo: postId } : { postId });
  } else if (typeof openPlayPresentation === "function") {
    // fallback: open the presentation for the play and show discussion
    openPlayPresentation(playId);
  }
}

function pportOpenBulletin(id) {
  const q = _pportQuestions.find((item) => _pportQuestionId(item) === id);
  if (q?.source !== "bulletin" || typeof openTeamStreamThreadMessage !== "function") return;
  closePlayerPortal({ returnFocus: false });
  void openTeamStreamThreadMessage(q.bulletinPostId, q.coachReplyId || q.postId);
}

const _pportOutboxReads = new WeakMap();

function _pportOutgoingStatus(job) {
  if (!job.teamId) return "Review before sending";
  if (job.state === "sent") {
    if (["pending", "pending_review"].includes(job.moderationStatus)) return "Awaiting review";
    if (job.moderationStatus === "removed") return "Removed";
    return "Sent";
  }
  if (job.state === "failed") return "Couldn’t send";
  if (job.state === "waiting-sign-in") return "Sign in to send";
  if (Number(job.leaseUntil) > Date.now()) return "Sending…";
  return "Waiting to send";
}

function _pportOutgoingCard(job) {
  const id = escapeHtml(job.id);
  const status = _pportOutgoingStatus(job);
  const sent = job.state === "sent";
  const awaiting = status === "Awaiting review";
  const sending = status === "Sending…";
  const play = escapeHtml(_resolvePlayLabel(job.playId, job.playSig));
  const kind = job.parentPostId ? "Reply" : job.postType === "question" ? "Question" : "Message";
  const pill = job.state === "failed" ? "pport-state-open" : sent ? "pport-state-resolved" : "pport-state-answered";
  const link = escapeHtml(`${encodeURIComponent(job.playId || "")}::${encodeURIComponent(job.sentPostId || "")}`);
  const controls = sent
    ? job.moderationStatus === "approved"
      ? `<button class="btn btn-sm pport-view-btn" data-action="pportOpenDiscussion" data-arg="${link}">${communicationIcon("message-circle")} View Discussion</button>`
      : ""
    : sending ? "" : `
      <button class="btn btn-sm" data-action="pportRetryOutgoing" data-arg="${id}">${communicationIcon(job.teamId ? "refresh" : "send")} ${job.teamId ? "Retry" : "Review &amp; send"}</button>
      ${job.editable && job.teamId ? `<button class="btn btn-sm" data-action="pportEditOutgoing" data-arg="${id}">${communicationIcon("pencil")} Edit</button>` : ""}
      <button class="btn btn-sm" data-action="pportDiscardOutgoing" data-arg="${id}">Discard</button>`;
  const date = new Date(job.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `<li class="pport-item" data-outgoing-id="${id}"${sending ? " data-outgoing-sending" : ""}>
    <div class="pport-item-head">
      <span class="pport-play-label">${play} · ${kind}</span>
      <span class="pport-state-badge ${pill}">${status}</span>
    </div>
    ${sent ? `<p class="pport-date">Sent ${escapeHtml(date)}</p>` : ""}
    ${!sent || awaiting ? `
      <p class="disc-outbox-message">${escapeHtml(job.body || "")}</p>
      ${job.attachment ? `<p class="pport-date">${communicationIcon("paperclip")} Includes attachment</p>` : ""}
      ${job.lastError && job.state === "failed" ? `<p class="pport-date">${escapeHtml(job.lastError)}</p>` : ""}` : ""}
    ${controls ? `<div class="disc-outbox-controls">${controls}</div>` : ""}
  </li>`;
}

async function _pportFillOutgoing(region, { playId, standalone = false } = {}) {
  if (!region || !window.discussionOutbox) return;
  const request = Symbol();
  const user = getCurrentAuthUser();
  _pportOutboxReads.set(region, request);
  const current = () => region.isConnected && user === getCurrentAuthUser() &&
    _pportOutboxReads.get(region) === request && !region.querySelector("[data-outgoing-edit]");
  try {
    const jobs = (await window.discussionOutbox.list()).filter((job) => !playId || job.playId === playId);
    if (!current()) return;
    const awaiting = (job) => job.state === "sent" && ["pending", "pending_review"].includes(job.moderationStatus);
    const visibleQuestions = new Map(_pportQuestions.map((question) => [_pportQuestionId(question), question]));
    const updatedReviews = new Map();
    for (const job of jobs) {
      const id = job.sentPostId || job.id;
      const moderationStatus = visibleQuestions.get(id)?.moderationStatus;
      if (!awaiting(job) || !moderationStatus || ["pending", "pending_review"].includes(moderationStatus)) continue;
      if (!updatedReviews.has(job.playId)) updatedReviews.set(job.playId, []);
      updatedReviews.get(job.playId).push({ id, moderationStatus });
    }
    for (const [id, states] of updatedReviews) window.discussionOutbox.applyReviewStates(id, states).catch(() => {});
    const waiting = jobs.filter((job) => job.state !== "sent" ||
      (awaiting(job) && !visibleQuestions.has(job.sentPostId || job.id)));
    const sent = playId ? [] : jobs.filter((job) => job.state === "sent" && !awaiting(job));
    const active = document.activeElement;
    const focusedRow = region.contains(active) ? active.closest("[data-outgoing-id]") : null;
    const focusedSummary = active?.matches("summary") && region.contains(active);
    const close = document.querySelector("#playerPortalOverlay .pport-close");
    if (!waiting.length && !sent.length && !standalone) {
      if (region.contains(active)) focusLayerElement(close);
      region.hidden = true;
      region._pportMarkup = "";
      region.replaceChildren();
      delete region.dataset.focusOutgoingId;
      return;
    }
    const recentWasOpen = region.querySelector("details")?.open;
    region.hidden = false;
    const markup = `${standalone ? "" : "<h3>Outbox</h3>"}
      ${waiting.length ? `<ul class="pport-list">${waiting.map(_pportOutgoingCard).join("")}</ul>` : ""}
      ${sent.length ? `<details class="disc-outbox-recent"${recentWasOpen ? " open" : ""}>
        <summary>Recently sent (${sent.length})</summary>
        <ul class="pport-list">${sent.map(_pportOutgoingCard).join("")}</ul>
      </details>` : ""}
      ${standalone && !waiting.length && !sent.length ? '<p class="pport-empty">Your Outbox is empty.</p>' : ""}`;
    if (region._pportMarkup !== markup) {
      region._pportMarkup = markup;
      region.innerHTML = markup;
    } else if (active !== region) {
      return;
    }
    if (focusedRow || focusedSummary || active === region) {
      const id = focusedRow?.dataset.outgoingId || (active === region ? region.dataset.focusOutgoingId : "");
      const row = id ? region.querySelector(`[data-outgoing-id="${CSS.escape(id)}"]`) : null;
      if (row?.hasAttribute("data-outgoing-sending")) {
        region.dataset.focusOutgoingId = id;
        focusLayerElement(region);
        return;
      }
      const action = focusedRow && active.dataset.action;
      const sameControl = row && action && row.querySelector(`[data-action="${CSS.escape(action)}"]`);
      const summary = region.querySelector("summary");
      const retry = "[data-action='pportRetryOutgoing']";
      const next = sameControl || row?.querySelector(retry) || (focusedSummary || row ? summary : null) ||
        region.querySelector(retry) || summary || close;
      if (focusLayerElement(next)) scrollElementWithinPanel(next, { block: "nearest" });
    }
    delete region.dataset.focusOutgoingId;
  } catch (_) {
    if (!current() || !standalone) return;
    region.hidden = false;
    region._pportMarkup = "";
    region.textContent = "Could not open the Outbox on this device.";
  }
}

function _pportRefreshOutgoing() {
  return _pportFillOutgoing(document.getElementById("pportOutbox"), { standalone: _pportOutboxOnly });
}

async function pportRetryOutgoing(id) {
  const user = getCurrentAuthUser();
  try {
    const job = (await window.discussionOutbox.list()).find((entry) => entry.id === id);
    if (!job || user !== getCurrentAuthUser()) return;
    if (!job.teamId) {
      const agreed = await showConfirm(`Send this previously saved message to your current team?\n${escapeHtml(job.body || "")}`, {
        title: "Review saved message",
        iconName: "send",
        confirmText: "Send to current team",
        cancelText: "Cancel",
      });
      if (!agreed || user !== getCurrentAuthUser()) return;
    }
    const outcome = await window.discussionOutbox.retry(id, { adoptLegacy: !job.teamId });
    if (user !== getCurrentAuthUser()) return;
    if (outcome.queued && navigator.onLine === false) showToast("The message will send when you’re back online.", { type: "info" });
  } catch (err) {
    if (user === getCurrentAuthUser()) showToast(err.message, { type: "error" });
  }
}

function pportEditOutgoing(id, button) {
  const card = button?.closest("[data-outgoing-id]");
  if (!card) return;
  card.querySelector(".disc-outbox-controls").hidden = true;
  const controls = document.createElement("div");
  controls.dataset.outgoingEdit = "";
  controls.innerHTML = `<label class="disc-outbox-label">Edit message
    <textarea maxlength="2000" class="disc-textarea" rows="4"></textarea>
  </label><div class="disc-outbox-controls">
    <button class="btn btn-sm btn-primary" data-action="pportSaveOutgoing" data-arg="${escapeHtml(id)}">Save &amp; retry</button>
    <button class="btn btn-sm" data-action="pportCancelOutgoingEdit" data-arg="${escapeHtml(id)}">Cancel</button>
  </div>`;
  const text = controls.querySelector("textarea");
  text.value = card.querySelector(".disc-outbox-message").textContent;
  card.append(controls);
  text.focus();
}

async function pportSaveOutgoing(id, button) {
  const editor = button?.closest("[data-outgoing-edit]");
  const textarea = editor?.querySelector("textarea");
  if (!textarea || button.disabled) return;
  const user = getCurrentAuthUser();
  const outbox = editor.closest("#pportOutbox");
  const wasFocused = editor.contains(document.activeElement);
  button.disabled = true;
  textarea.readOnly = true;
  try {
    const outcome = await window.discussionOutbox.edit(id, textarea.value);
    if (wasFocused && outbox?.isConnected && (document.activeElement === document.body || editor.contains(document.activeElement))) {
      outbox.dataset.focusOutgoingId = outcome?.job?.id || "";
      focusLayerElement(outbox);
    }
    editor.remove();
    document.dispatchEvent(new CustomEvent("discussion-outbox-changed"));
  } catch (err) {
    if (user === getCurrentAuthUser()) showToast(err.message, { type: "error" });
    button.disabled = false;
    textarea.readOnly = false;
    if (wasFocused && editor.isConnected && document.activeElement === document.body) focusLayerElement(textarea);
  }
}

function pportCancelOutgoingEdit(_id, button) {
  const editor = button?.closest("[data-outgoing-edit]");
  if (!editor || editor.querySelector("textarea")?.readOnly) return;
  const original = editor.closest("[data-outgoing-id]")?.querySelector(".disc-outbox-controls");
  editor.remove();
  if (original) {
    original.hidden = false;
    original.querySelector("[data-action='pportEditOutgoing']")?.focus();
  }
}

async function pportDiscardOutgoing(id) {
  const user = getCurrentAuthUser();
  const confirmed = await showConfirm("Discard this saved message?", {
    danger: true,
    iconName: "alert-triangle",
    confirmText: "Discard",
    cancelText: "Keep message",
  });
  if (!confirmed || user !== getCurrentAuthUser()) return;
  try {
    const discarded = await window.discussionOutbox.discard(id);
    if (!discarded && user === getCurrentAuthUser()) {
      showToast("This message changed. Check its status in the Outbox.", { type: "info" });
    }
  } catch (err) {
    if (user === getCurrentAuthUser()) showToast(err.message, { type: "error" });
  }
}

document.addEventListener("discussion-outbox-changed", _pportRefreshOutgoing);
document.addEventListener("discussion-outbox-delivered", (event) => {
  if (event.detail?.job?.postType === "question") _pportRefreshVisibleQuestions();
});
window.addEventListener("bc-auth-context-changed", () => {
  _pportQuestionCache.clear();
  _pportState = "";
  if (!document.getElementById("playerPortalOverlay")?.hidden) closePlayerPortal();
});
