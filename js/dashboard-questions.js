/**
 * dashboard-questions.js
 * Coach Player Inbox — dashboard card + full overlay inbox.
 *
 * Public API:
 *   refreshQuestionsCard()      — fetch summary, update #dashQuestionsCard
 *   openQuestionInbox(state)    — open overlay with given state filter
 *   closeQuestionInbox()        — close overlay
 *   qInboxTypeChanged(value)    — type filter select handler
 *   qInboxStateChanged(value)   — state filter select handler
 *   qInboxSortChanged(value)    — sort select handler
 *   loadMoreQInbox()            — pagination
 *   retryQInbox()               — retry after error
 */

"use strict";

// ── State ──────────────────────────────────────────────────────────────────────
let _qState = "needs_response";
let _qType = "all";
let _qSort = "newest";
let _qOffset = 0;
let _qListRequest = null;
let _qSummaryRequest = null;
let _qInboxCloseTimer = null;
let _qAuthGeneration = 0;
const _qReplyDrafts = new Map();
const _qBusyPosts = new Set();

const Q_PAGE_SIZE = 25;

function canAccessCoachInbox(user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null) {
  if (user?.role === "admin" || user?.role === "assistant_coach") return true;
  return user?.role === "coach" &&
    (!user.managedCoach || user.permissions?.includes("feature:questions"));
}

function canRespondInCoachInbox(user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null) {
  return canAccessCoachInbox(user) &&
    (!user.managedCoach || user.permissions?.includes("feature:comments"));
}

// ── State badge helper ─────────────────────────────────────────────────────────
function _qStateBadge(state) {
  const map = {
    open: { label: "Needs response", cls: "q-state-open" },
    answered: { label: "Answered", cls: "q-state-answered" },
    resolved: { label: "Resolved", cls: "q-state-resolved" },
    reopened: { label: "Reopened", cls: "q-state-reopened" },
    review: { label: "Needs review", cls: "q-state-open" },
    reviewed: { label: "Reviewed", cls: "q-state-resolved" },
  };
  const m = map[state];
  if (!m) return "";
  return `<span class="q-state-badge ${m.cls}">${m.label}</span>`;
}

function _qTypeBadge(postType) {
  const isQuestion = postType === "question";
  return `<span class="q-type-badge ${isQuestion ? "q-type-question" : "q-type-comment"}">${isQuestion ? "Question" : "Comment"}</span>`;
}

// ── Time helper ────────────────────────────────────────────────────────────────
function _qRelTime(unixSec) {
  if (!unixSec) return "";
  const diff = Math.floor(Date.now() / 1000) - unixSec;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(unixSec * 1000).toLocaleDateString();
}

// ── Play label helper ──────────────────────────────────────────────────────────
function _qPlayLabel({ playId, playSignature }) {
  const play = typeof plays !== "undefined" && Array.isArray(plays)
    ? plays.find((candidate) => candidate?._id === playId)
    : null;
  if (play) return [play.formation, play.play].filter(Boolean).join(" ");
  const label = String(playSignature || playId || "");
  return label.split("::").filter(Boolean).slice(-2).join(" ") || "Play discussion";
}

// ── Single question item HTML ──────────────────────────────────────────────────
function _qItemHtml(q) {
  const playLabel = escapeHtml(_qPlayLabel(q));
  const author = escapeHtml(q.authorName || "Player");
  const body = escapeHtml(q.body || "");
  const time = _qRelTime(q.createdAt);
  const isQuestion = q.postType === "question";
  const sameQ = isQuestion && q.sameQuestionCount > 0
    ? `<span class="q-same-q-badge" title="Others also asked this">❓×${q.sameQuestionCount}</span>`
    : "";
  const typeB = _qTypeBadge(q.postType || "question");
  const stateB = _qStateBadge(isQuestion ? q.state : q.reviewedAt ? "reviewed" : "review");
  const canRespond = canRespondInCoachInbox();
  const postId = escapeHtml(q.id);
  const draft = _qReplyDrafts.get(q.id);
  const busy = _qBusyPosts.has(q.id) ? " disabled" : "";
  const replyBtn = canRespond
    ? `<button type="button" class="btn btn-xs btn-primary" data-action="qInboxShowReply" data-arg="${postId}" aria-expanded="${Boolean(draft?.open && !draft?.queuedId)}"${draft?.queuedId ? " hidden" : ""}${busy}>Reply</button>`
    : "";
  const resolveBtn = canRespond && isQuestion && q.state !== "resolved"
    ? `<button type="button" class="btn btn-xs q-resolve-btn" data-action="qInboxResolve" data-arg="${postId}"${busy}>Resolve</button>`
    : "";
  const reviewBtn = canRespond && !isQuestion && !q.reviewedAt
    ? `<button type="button" class="btn btn-xs" data-action="qInboxReview" data-arg="${postId}"${busy}>Mark reviewed</button>`
    : "";
  const openBtn = canRespond
    ? `<button type="button" class="btn btn-xs" data-action="qInboxOpenPlay" data-arg="${postId}::${escapeHtml(q.playId)}">Open discussion</button>`
    : "";

  return `<li class="q-inbox-item" data-q-id="${postId}" data-play-id="${escapeHtml(q.playId)}">
    <div class="q-inbox-item-meta">
      <span class="q-inbox-play">${playLabel}</span>
      ${typeB}
      ${stateB}
      ${sameQ}
    </div>
    <div class="q-inbox-message">${body}</div>
    <div class="q-inbox-foot">
      <span class="q-inbox-author">👤 ${author}</span>
      <span class="q-inbox-time">${time}</span>
      <div class="q-inbox-actions">${replyBtn}${resolveBtn}${reviewBtn}${openBtn}</div>
    </div>
    <p class="q-inbox-reply-error" role="alert" data-q-action-error hidden></p>
    <div class="q-inbox-reply-slot">${_qReplyEditorHtml(q.id, draft)}</div>
  </li>`;
}

// ── Dashboard card HTML ────────────────────────────────────────────────────────
function _qUpdateDashboardCard(summary) {
  const user = getCurrentAuthUser();
  const managedMount = document.getElementById("dashManagedCoachInbox");
  if (managedMount) managedMount.hidden = !user?.managedCoach || !canAccessCoachInbox(user);
  if (!canAccessCoachInbox(user)) {
    document.getElementById("dashQuestionsCard")?.remove();
    return;
  }
  const cards = user.managedCoach ? managedMount : document.getElementById("dashCards");
  if (!cards) return;
  let card = document.getElementById("dashQuestionsCard");
  if (card && card.parentNode !== cards) {
    card.remove();
    card = null;
  }
  if (!card) {
    cards.insertAdjacentHTML("beforeend", `
      <div class="dash-card dash-card-questions" id="dashQuestionsCard">
        <div class="dash-card-icon" aria-hidden="true">❓</div>
        <div class="dash-card-info">
          <div class="dash-card-value" id="dashQuestionsValue">—</div>
          <div class="dash-card-label">Player Inbox</div>
          <div class="dash-card-sub">Questions and comments</div>
          <button type="button" class="dash-card-link" data-action="openQuestionInbox" data-arg="needs_response">Open inbox →</button>
        </div>
      </div>`);
    card = document.getElementById("dashQuestionsCard");
  }
  if (!summary) return;
  card.querySelector("#dashQuestionsValue").textContent = summary.needsResponse ?? summary.needsReview ?? summary.open ?? "—";
  card.querySelector(".dash-card-sub").textContent = "Need a response or review";
}

// ── Refresh dashboard card ─────────────────────────────────────────────────────
async function refreshQuestionsCard() {
  _qUpdateDashboardCard();
  if (!canAccessCoachInbox() || (_qSummaryRequest && !_qSummaryRequest.signal.aborted)) return;
  const controller = new AbortController();
  _qSummaryRequest = controller;

  try {
    const res = await fetch("/api/questions?summary=1", { credentials: "same-origin", signal: controller.signal });
    if (!res.ok) return;
    const data = await res.json();
    if (data.ok && !controller.signal.aborted) _qUpdateDashboardCard(data.summary);
  } catch (err) {
    if (!controller.signal.aborted) console.warn("[coach inbox] Could not refresh the dashboard count.", err);
  } finally {
    if (_qSummaryRequest === controller) _qSummaryRequest = null;
  }
}

// ── Overlay open/close ─────────────────────────────────────────────────────────
function openQuestionInbox(state, trigger) {
  if (!canAccessCoachInbox()) return;

  _qState = ["answered", "resolved", "all"].includes(state) ? state : "needs_response";
  _qType = canRespondInCoachInbox() ? "all" : "questions";
  _qSort = "newest";
  _qOffset = 0;

  const overlay = document.getElementById("qInboxOverlay");
  if (!overlay) return;
  const notificationDrawer = document.querySelector("#notifDrawer.is-open");
  if (notificationDrawer && typeof closeNotifDrawer === "function") {
    if (notificationDrawer.contains(trigger)) trigger = document.getElementById("notifBellBtn");
    closeNotifDrawer();
  }
  const bodyEl = document.getElementById("qInboxBody");
  const closeButton = overlay.querySelector(".q-inbox-close");

  clearTimeout(_qInboxCloseTimer);
  _qInboxCloseTimer = null;

  // Sync select elements
  const stateSelect = document.getElementById("qInboxStateFilter");
  const typeSelect = document.getElementById("qInboxTypeFilter");
  const sortSelect = document.getElementById("qInboxSort");
  if (stateSelect) stateSelect.value = _qState;
  if (typeSelect) {
    typeSelect.value = _qType;
    typeSelect.hidden = !canRespondInCoachInbox();
  }
  if (sortSelect) sortSelect.value = _qSort;

  overlay.classList.add("is-open");
  overlay.hidden = false;
  overlay.setAttribute("aria-hidden", "false");
  overlay.removeAttribute("inert");
  document.body.classList.add("q-inbox-open");

  // The Inbox is a blocking coach task surface, not a decorative side panel.
  // Register it before loading results so focus, Escape, body locking, and its
  // one deliberate scroll owner all survive slow list fetches and iPad keyboard
  // changes. The explicit trigger preserves return focus on touch browsers,
  // where tapping a button does not consistently move DOM focus first.
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "qInboxOverlay",
      blocking: true,
      safeArea: true,
      scrollElement: bodyEl || overlay,
      initialFocus: closeButton || overlay,
      onEscape: () => closeQuestionInbox(),
      returnFocus: trigger instanceof HTMLElement ? trigger : undefined,
    });
  } else {
    closeButton?.focus?.({ preventScroll: true });
  }

  _loadQInbox();
}

function closeQuestionInbox(options = {}) {
  const overlay = document.getElementById("qInboxOverlay");
  if (!overlay) return;
  clearTimeout(_qInboxCloseTimer);
  _qInboxCloseTimer = null;
  _qListRequest?.abort();
  if (typeof closeLayer === "function") {
    // Release the managed layer before making this persistent DOM inert so the
    // original coach action remains a valid return-focus target.
    closeLayer("qInboxOverlay", { returnFocus: options.returnFocus !== false });
  }
  overlay.classList.remove("is-open");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
  document.body.classList.remove("q-inbox-open");
  _qInboxCloseTimer = setTimeout(() => {
    if (!overlay.classList.contains("is-open")) overlay.hidden = true;
  }, 280);
}

// ── Inbox list and filters ──────────────────────────────────────────────────────

async function _loadQInbox(append = false, { preserve = false } = {}) {
  if (!canAccessCoachInbox() || !document.querySelector("#qInboxOverlay.is-open")) return;
  if (append && _qListRequest) return;
  const list = document.getElementById("qInboxList");
  const body = document.getElementById("qInboxBody");
  if (!list || !body) return;

  _qListRequest?.abort();
  const controller = new AbortController();
  _qListRequest = controller;
  if (!append && !preserve) {
    body.scrollTop = 0;
    list.innerHTML = '<li class="q-inbox-loading">Loading Player Inbox…</li>';
  }
  const loadMore = list.querySelector(".q-inbox-load-more button");
  if (loadMore) loadMore.disabled = true;

  try {
    const params = new URLSearchParams({
      type: _qType,
      state: _qState,
      sort: _qSort,
      limit: preserve ? Math.min(100, Math.max(Q_PAGE_SIZE, _qOffset)) : Q_PAGE_SIZE,
      offset: append ? _qOffset : 0,
    });
    const res = await fetch(`/api/questions?${params}`, { credentials: "same-origin", signal: controller.signal });
    const data = await res.json();
    if (controller.signal.aborted) return;
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not load Player Inbox.");

    _qUpdateDashboardCard(data.summary);
    _renderQSummary(data.summary);
    const questions = data.questions || [];
    const content = questions.map(_qItemHtml).join("");
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const row = focused?.closest(".q-inbox-item");
    const rowIndex = Array.from(list.children).indexOf(row);
    const scrollTop = body.scrollTop;
    list.querySelector(".q-inbox-load-more")?.remove();

    if (append) {
      _qOffset += questions.length;
      list.insertAdjacentHTML("beforeend", content);
    } else {
      _qOffset = questions.length;
      list.innerHTML = content || '<li class="q-inbox-empty">No items match these filters.</li>';
    }
    if (data.hasMore) {
      list.insertAdjacentHTML("beforeend",
        '<li class="q-inbox-load-more"><button type="button" class="btn btn-sm" data-action="loadMoreQInbox">Load more</button></li>');
    }
    if (preserve) body.scrollTop = scrollTop;

    if (focused && !focused.isConnected) {
      const replacement = row ? _qInboxRow(row.dataset.qId) : _qInboxRow(questions[0]?.id);
      const action = focused.dataset.action;
      const sameAction = action && replacement?.querySelector(`[data-action="${CSS.escape(action)}"]:not(:disabled)`);
      const nearby = list.children[Math.max(0, Math.min(rowIndex, list.children.length - 1))];
      const next = sameAction || replacement?.querySelector("[data-action=qInboxOpenPlay]") ||
        nearby?.querySelector("button:not(:disabled)") || document.getElementById("qInboxStateFilter");
      next?.focus({ preventScroll: true });
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    if (preserve || append) {
      showToast(err.message || "Could not refresh Player Inbox.", { type: "error" });
    } else {
      list.innerHTML = `<li class="q-inbox-error">${escapeHtml(err.message)}
        <button type="button" class="btn btn-sm" data-action="retryQInbox">Retry</button></li>`;
    }
  } finally {
    if (_qListRequest === controller) {
      _qListRequest = null;
      if (loadMore?.isConnected) loadMore.disabled = false;
    }
  }
}

function _renderQSummary(summary) {
  const el = document.getElementById("qInboxSummary");
  if (!el || !summary) return;
  const open = summary.open ?? 0;
  const comments = summary.unreviewedComments ?? 0;
  el.textContent = `${open} open question${open === 1 ? "" : "s"} · ${comments} comment${comments === 1 ? "" : "s"} to review`;
}

function qInboxTypeChanged(value) {
  _qType = ["questions", "comments"].includes(value) ? value : "all";
  _loadQInbox();
}

function qInboxStateChanged(value) {
  _qState = ["answered", "resolved", "all"].includes(value) ? value : "needs_response";
  _loadQInbox();
}

function qInboxSortChanged(value) {
  _qSort = ["oldest", "same_question"].includes(value) ? value : "newest";
  _loadQInbox();
}

function loadMoreQInbox() {
  _loadQInbox(true);
}

function retryQInbox() {
  _loadQInbox();
}

function _qInboxRow(postId) {
  return postId ? document.querySelector(`#qInboxList [data-q-id="${CSS.escape(String(postId))}"]`) : null;
}

function qInboxOpenPlay(arg) {
  if (!arg || !canRespondInCoachInbox()) return;
  const separator = arg.indexOf("::");
  if (separator < 0) return;
  const postId = arg.slice(0, separator);
  const playId = arg.slice(separator + 2);
  closeQuestionInbox({ returnFocus: false });
  if (typeof openDiscussionForPlayId === "function") openDiscussionForPlayId(playId, { postId });
}

// ── Inline reply ──────────────────────────────────────────────────────────────

function _qReplyEditorHtml(postId, draft) {
  if (draft?.queuedId) return '<p class="q-inbox-reply-status" role="status">Reply queued. It will send when you reconnect.</p>';
  if (!canRespondInCoachInbox() || !draft?.open) return "";
  const safeId = escapeHtml(postId);
  const busy = _qBusyPosts.has(postId) ? " disabled" : "";
  const error = draft.error ? `<p class="q-inbox-reply-error" role="alert">${escapeHtml(draft.error)}</p>` : "";
  return `<div class="q-inbox-reply">
    <label for="qInboxReply-${safeId}">Reply in the team discussion</label>
    <textarea id="qInboxReply-${safeId}" rows="3" maxlength="2000" data-auth-allow-input="true"
      data-oninput="qInboxDraftChanged" data-arg="${safeId}" data-pass="value"${busy}>${escapeHtml(draft.text || "")}</textarea>
    ${error}
    <div class="q-inbox-actions">
      <button type="button" class="btn btn-xs" data-action="qInboxHideReply" data-arg="${safeId}"${busy}>Close reply</button>
      <button type="button" class="btn btn-xs btn-primary" data-action="qInboxSendReply" data-arg="${safeId}"${busy}>Send reply</button>
    </div>
  </div>`;
}

function _qRenderReply(postId, focusSelector) {
  const row = _qInboxRow(postId);
  const slot = row?.querySelector(".q-inbox-reply-slot");
  if (!slot) return;
  const draft = _qReplyDrafts.get(postId);
  const trigger = row.querySelector("[data-action=qInboxShowReply]");
  slot.innerHTML = _qReplyEditorHtml(postId, draft);
  if (trigger) {
    trigger.hidden = Boolean(draft?.queuedId);
    trigger.setAttribute("aria-expanded", String(Boolean(draft?.open && !draft.queuedId)));
  }
  if (focusSelector) row.querySelector(focusSelector)?.focus({ preventScroll: focusSelector !== "textarea" });
}

function qInboxShowReply(postId) {
  if (!canRespondInCoachInbox() || _qBusyPosts.has(postId)) return;
  const draft = _qReplyDrafts.get(postId) || { text: "" };
  if (draft.queuedId) return;
  draft.open = true;
  _qReplyDrafts.set(postId, draft);
  _qRenderReply(postId, "textarea");
}

function qInboxHideReply(postId) {
  if (_qBusyPosts.has(postId)) return;
  const draft = _qReplyDrafts.get(postId);
  if (!draft) return;
  if (draft.text.trim()) draft.open = false;
  else _qReplyDrafts.delete(postId);
  _qRenderReply(postId, "[data-action=qInboxShowReply]");
}

function qInboxDraftChanged(postId, value) {
  const draft = _qReplyDrafts.get(postId);
  if (draft) draft.text = value;
}

async function qInboxSendReply(postId) {
  if (!canRespondInCoachInbox() || _qBusyPosts.has(postId)) return;
  const draft = _qReplyDrafts.get(postId);
  const row = _qInboxRow(postId);
  if (!draft?.open || !row?.dataset.playId || draft.queuedId) return;
  const body = draft.text.trim();
  if (!body) {
    row.querySelector("textarea")?.focus();
    return;
  }

  if (draft.lastSentText !== body) {
    draft.lastSentText = body;
    draft.sendId = crypto.randomUUID();
  }
  _qBusyPosts.add(postId);
  const generation = _qAuthGeneration;
  draft.error = "";
  _qRenderReply(postId);
  try {
    const outcome = await _discSendDurable({
      id: draft.sendId,
      playId: encodeURIComponent(row.dataset.playId),
      parentPostId: postId,
      postType: "comment",
      body,
    });
    if (_qReplyDrafts.get(postId) !== draft) return;
    if (outcome.queued) {
      draft.queuedId = draft.sendId;
      return;
    }
    if (outcome.rejected || !outcome.data?.ok) {
      draft.error = outcome.error || "Could not send the reply.";
      return;
    }
    _qReplyFinished(postId, outcome.data);
  } catch (err) {
    draft.error = err.message || "Could not send the reply.";
  } finally {
    if (_qAuthGeneration === generation) {
      _qBusyPosts.delete(postId);
      if (_qReplyDrafts.get(postId) === draft) _qRenderReply(postId, draft.queuedId ? "[data-action=qInboxOpenPlay]" : "textarea");
    }
  }
}

function _qReplyFinished(postId, data) {
  if (data.post?.moderationStatus === "blocked") {
    const draft = _qReplyDrafts.get(postId);
    draft.queuedId = null;
    draft.error = data.moderation?.displayWarning || "The reply was blocked by moderation.";
    _qRenderReply(postId, "textarea");
    return;
  }
  _qReplyDrafts.delete(postId);
  _qRenderReply(postId, "[data-action=qInboxOpenPlay]");
  if (data.post?.moderationStatus !== "approved") {
    showToast(data.moderation?.displayWarning || "Reply sent for moderation review.", { type: "info" });
    return;
  }
  showToast(data.moderation?.displayWarning || "Reply sent.", { type: data.moderation?.displayWarning ? "warning" : "success" });
  _qRefreshAfterAction();
}

document.addEventListener("discussion-outbox-delivered", (event) => {
  const { job, data } = event.detail || {};
  const postId = job?.parentPostId;
  if (postId && _qReplyDrafts.get(postId)?.queuedId === job.id) _qReplyFinished(postId, data);
});

document.addEventListener("discussion-outbox-rejected", (event) => {
  const { job, error } = event.detail || {};
  const postId = job?.parentPostId;
  const draft = _qReplyDrafts.get(postId);
  if (!draft?.queuedId || draft.queuedId !== job.id) return;
  draft.queuedId = null;
  draft.error = error || "Could not send the queued reply.";
  _qRenderReply(postId);
});

// ── Resolve and review ─────────────────────────────────────────────────────────

function _qRefreshAfterAction() {
  _qSummaryRequest?.abort();
  if (document.querySelector("#qInboxOverlay.is-open")) _loadQInbox(false, { preserve: true });
  else refreshQuestionsCard();
}

async function _qUpdatePost(postId, endpoint, payload, message) {
  if (_qBusyPosts.has(postId)) return;
  const row = _qInboxRow(postId);
  if (!row) return;
  const generation = _qAuthGeneration;
  const disabled = Array.from(row.querySelectorAll("button:not(:disabled)"));
  const previousError = row.querySelector("[data-q-action-error]");
  if (previousError) previousError.hidden = true;
  _qBusyPosts.add(postId);
  disabled.forEach((button) => { button.disabled = true; });
  try {
    const res = await fetch(endpoint, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (_qAuthGeneration !== generation) return;
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not update this item.");
    showToast(message, { type: "success" });
    _qRefreshAfterAction();
  } catch (err) {
    if (_qAuthGeneration === generation) {
      const error = _qInboxRow(postId)?.querySelector("[data-q-action-error]");
      const message = err.message || "Could not update this item.";
      if (error) {
        error.textContent = message;
        error.hidden = false;
      } else {
        showToast(message, { type: "error" });
      }
    }
  } finally {
    if (_qAuthGeneration === generation) {
      _qBusyPosts.delete(postId);
      disabled.forEach((button) => { button.disabled = false; });
    }
  }
}

function qInboxResolve(postId) {
  if (canRespondInCoachInbox()) {
    return _qUpdatePost(postId, `/api/posts/${encodeURIComponent(postId)}`, { action: "resolve" }, "Question resolved.");
  }
}

function qInboxReview(postId) {
  if (canRespondInCoachInbox()) {
    return _qUpdatePost(postId, "/api/questions", { postId }, "Comment marked reviewed.");
  }
}

window.addEventListener("bc-auth-context-changed", () => {
  _qAuthGeneration += 1;
  _qSummaryRequest?.abort();
  _qReplyDrafts.clear();
  _qBusyPosts.clear();
  if (document.querySelector("#qInboxOverlay.is-open")) closeQuestionInbox({ returnFocus: false });
  document.getElementById("qInboxList")?.replaceChildren();
  document.getElementById("dashQuestionsCard")?.remove();
  const managedMount = document.getElementById("dashManagedCoachInbox");
  if (managedMount) managedMount.hidden = true;
});
