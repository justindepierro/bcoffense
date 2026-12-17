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
let _qHasMore = false;
let _qNextCursor = null;
let _qListRequest = null;
let _qSummaryRequest = null;
let _qInboxCloseTimer = null;
let _qInboxPoll = null;
let _qAuthGeneration = 0;
const _qReplyDrafts = new Map();
const _qBusyPosts = new Set();
const _qInboxItems = new Map();
const _qReplyReceipts = new Map();
const _qStickyReplies = new Set();

const Q_PAGE_SIZE = 25;
const Q_INBOX_POLL_MS = 5000;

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
function _qStateBadge(state, bulletin = false) {
  const map = {
    open: { label: "Needs response", cls: "q-state-open" },
    answered: { label: "Answered", cls: "q-state-answered" },
    resolved: { label: bulletin ? "Understood" : "Resolved", cls: "q-state-resolved" },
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
  const bulletin = q.source === "bulletin";
  const playLabel = escapeHtml(bulletin ? ["Bulletin Board", q.playSignature].filter(Boolean).join(" · ") : _qPlayLabel(q));
  const author = escapeHtml(q.authorName || "Player");
  const body = escapeHtml(bulletin ? q.body : _discStoredBodyText(q.body));
  const time = _qRelTime(q.createdAt);
  const isQuestion = q.postType === "question";
  const sameQ = isQuestion && q.sameQuestionCount > 0
    ? `<span class="q-same-q-badge" title="Others also asked this">${communicationIcon("message-question")} ${escapeHtml(String(q.sameQuestionCount))}</span>`
    : "";
  const typeB = _qTypeBadge(q.postType || "question");
  const stateB = _qStateBadge(isQuestion ? q.state : q.reviewedAt ? "reviewed" : "review", bulletin);
  const canRespond = !bulletin && canRespondInCoachInbox();
  const postId = escapeHtml(q.id);
  const draft = _qReplyDrafts.get(q.id);
  const busy = _qBusyPosts.has(q.id) ? " disabled" : "";
  const replyBtn = canRespond
    ? `<button type="button" class="btn btn-xs btn-primary" data-action="qInboxShowReply" data-arg="${postId}" aria-expanded="${Boolean(draft?.open)}"${busy}>${communicationIcon("arrow-back-up")} Reply</button>`
    : "";
  const resolveBtn = canRespond && isQuestion && q.state !== "resolved"
    ? `<button type="button" class="btn btn-xs q-resolve-btn" data-action="qInboxResolve" data-arg="${postId}"${busy}>${communicationIcon("circle-check")} Resolve</button>`
    : "";
  const reviewBtn = canRespond && !isQuestion && !q.reviewedAt
    ? `<button type="button" class="btn btn-xs" data-action="qInboxReview" data-arg="${postId}"${busy}>${communicationIcon("circle-check")} Mark reviewed</button>`
    : "";
  const openBtn = bulletin
    ? `<button type="button" class="btn btn-xs" data-action="qInboxOpenBulletin" data-arg="${postId}">${communicationIcon("message-circle")} Open thread</button>`
    : canRespond
    ? `<button type="button" class="btn btn-xs" data-action="qInboxOpenPlay" data-arg="${postId}::${escapeHtml(q.playId)}">${communicationIcon("message-circle")} Open discussion</button>`
    : "";

  return `<li class="q-inbox-item" data-q-id="${postId}" data-play-id="${escapeHtml(q.playId)}">
    <div class="q-inbox-item-meta">
      <span class="q-inbox-play">${playLabel}</span>
      ${typeB}
      <span class="q-inbox-state">${stateB}</span>
      ${sameQ}
    </div>
    <div class="q-inbox-message">${body}</div>
    <div class="q-inbox-foot">
      <span class="q-inbox-author">${author}</span>
      <span class="q-inbox-time">${time}</span>
      <div class="q-inbox-actions">${replyBtn}${resolveBtn}${reviewBtn}${openBtn}</div>
    </div>
    <p class="q-inbox-reply-error" role="alert" data-q-action-error hidden></p>
    ${bulletin ? "" : `<div class="q-inbox-receipts" role="status">${_qReplyReceiptsHtml(q.id, q.latestReply)}</div>
    <div class="q-inbox-reply-slot">${_qReplyEditorHtml(q.id, draft, isQuestion)}</div>`}
  </li>`;
}

function _qRenderItemState(item) {
  const row = _qInboxRow(item.id);
  if (!row) return;
  const state = row.querySelector(".q-inbox-state");
  const html = _qStateBadge(item.postType === "question" ? item.state : item.reviewedAt ? "reviewed" : "review", item.source === "bulletin");
  if (state && state.innerHTML !== html) state.innerHTML = html;
  if (item.state === "resolved") row.querySelector("[data-action=qInboxResolve]")?.remove();
  if (item.reviewedAt) row.querySelector("[data-action=qInboxReview]")?.remove();
  _qRenderReceipts(item.id);
}

// ── Dashboard card HTML ────────────────────────────────────────────────────────
function _qUpdateDashboardCard(summary) {
  const cards = document.getElementById("dashCoachInboxMount");
  if (!cards) return;
  cards.hidden = !canAccessCoachInbox();
  if (cards.hidden) return;
  let card = document.getElementById("dashQuestionsCard");
  if (!card) {
    cards.insertAdjacentHTML("beforeend", `
      <article class="coach-daily-home__tile" id="dashQuestionsCard">
        <h3>Player Inbox</h3>
        <strong id="dashQuestionsValue">Checking inbox…</strong>
        <p>Questions and comments</p>
        <button type="button" class="btn btn-sm btn-secondary" data-action="openQuestionInbox" data-arg="needs_response">${communicationIcon("inbox")} Open inbox</button>
      </article>`);
    card = document.getElementById("dashQuestionsCard");
  }
  if (!summary) return;
  const count = summary.needsResponse ?? summary.needsReview ?? summary.open ?? 0;
  cards.classList.toggle("has-pending", count > 0);
  card.querySelector("#dashQuestionsValue").textContent = count
    ? `${count} ${count === 1 ? "item needs" : "items need"} attention` : "Caught up";
  card.querySelector("p").textContent = "Questions and comments to review";
}

// ── Refresh dashboard card ─────────────────────────────────────────────────────
async function refreshQuestionsCard() {
  _qUpdateDashboardCard();
  if (!canAccessCoachInbox() || (_qSummaryRequest && !_qSummaryRequest.signal.aborted)) return;
  const controller = new AbortController();
  _qSummaryRequest = controller;

  try {
    const res = await fetch("/api/questions?summary=1", { credentials: "same-origin", signal: controller.signal });
    if (!res.ok) throw new Error(`Inbox summary returned ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error("Inbox summary unavailable");
    if (!controller.signal.aborted) _qUpdateDashboardCard(data.summary);
  } catch (err) {
    if (!controller.signal.aborted) {
      const value = document.getElementById("dashQuestionsValue");
      if (value) value.textContent = "Inbox check unavailable";
      console.warn("[coach inbox] Could not refresh the dashboard count.", err);
    }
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
  const announcementBtn = document.getElementById("qInboxAnnouncementBtn");
  const moderationBtn = document.getElementById("qInboxModerationBtn");
  const outboxBtn = document.getElementById("qInboxOutboxBtn");
  if (announcementBtn) announcementBtn.hidden = typeof canPublishTeamAnnouncement !== "function" || !canPublishTeamAnnouncement();
  if (moderationBtn) moderationBtn.hidden = typeof canModerateDiscussions !== "function" || !canModerateDiscussions();
  if (outboxBtn) outboxBtn.hidden = !canRespondInCoachInbox();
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
      fitVisualViewport: true,
      compactForKeyboard: true,
      initialFocus: closeButton || overlay,
      onEscape: () => closeQuestionInbox(),
      returnFocus: trigger instanceof HTMLElement ? trigger : undefined,
    });
  } else {
    closeButton?.focus?.({ preventScroll: true });
  }

  _loadQInbox();
  _qRestoreInboxReceipts();
  clearInterval(_qInboxPoll);
  _qInboxPoll = setInterval(() => {
    if (!document.hidden && navigator.onLine !== false && !_qListRequest) {
      _loadQInbox(false, { preserve: true, quiet: true });
      _qRefreshReviewReceipts();
    }
  }, Q_INBOX_POLL_MS);
}

function closeQuestionInbox(options = {}) {
  const overlay = document.getElementById("qInboxOverlay");
  if (!overlay) return;
  clearTimeout(_qInboxCloseTimer);
  _qInboxCloseTimer = null;
  _qListRequest?.abort();
  _qReviewRequest?.abort();
  _qReviewRequest = null;
  clearInterval(_qInboxPoll);
  _qInboxPoll = null;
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

async function _loadQInbox(append = false, { preserve = false, quiet = false } = {}) {
  if (!canAccessCoachInbox() || !document.querySelector("#qInboxOverlay.is-open")) return;
  if (append && _qListRequest) return;
  const list = document.getElementById("qInboxList");
  const body = document.getElementById("qInboxBody");
  if (!list || !body) return;

  _qListRequest?.abort();
  const controller = new AbortController();
  _qListRequest = controller;
  const active = document.activeElement;
  const retryFocused = !append && !preserve && list.contains(active) && active.dataset.action === "retryQInbox";
  let loading;
  if (!append && !preserve) {
    _qInboxItems.clear();
    _qStickyReplies.clear();
    _qOffset = 0;
    _qHasMore = false;
    _qNextCursor = null;
    body.scrollTop = 0;
    list.innerHTML = '<li class="q-inbox-loading" tabindex="-1" role="status">Loading Player Inbox…</li>';
    if (retryFocused) {
      loading = list.firstElementChild;
      focusLayerElement(loading);
    }
  }
  const loadMore = list.querySelector(".q-inbox-load-more button");
  if (loadMore) loadMore.disabled = true;

  try {
    const params = new URLSearchParams({
      type: _qType,
      state: _qState,
      sort: _qSort,
      limit: preserve ? Math.min(100, Math.max(Q_PAGE_SIZE, _qOffset)) : Q_PAGE_SIZE,
    });
    if (append && _qNextCursor) params.set("cursor", _qNextCursor);
    else if (append) params.set("offset", _qOffset);
    const res = await fetch(`/api/questions?${params}`, { credentials: "same-origin", signal: controller.signal });
    const data = await res.json();
    if (controller.signal.aborted) return;
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not load Player Inbox.");

    _qUpdateDashboardCard(data.summary);
    _renderQSummary(data.summary);
    const questions = data.questions || [];
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const row = focused?.closest(".q-inbox-item");
    const rowIndex = Array.from(list.children).indexOf(row);
    const anchor = preserve && [...list.querySelectorAll(".q-inbox-item")].find((item) =>
      item.getBoundingClientRect().bottom > body.getBoundingClientRect().top);
    const anchorTop = anchor?.getBoundingClientRect().top;
    const scrollTop = body.scrollTop;
    list.querySelector(".q-inbox-load-more")?.remove();

    const keepTail = preserve && _qOffset > 100;
    if (!keepTail) {
      _qOffset = append ? _qOffset + questions.length : questions.length;
      _qHasMore = data.hasMore === true;
      _qNextCursor = data.nextCursor || null;
    }
    _qReconcileInboxRows(list, questions, { append, preserve, keepTail });
    if (_qHasMore) {
      list.insertAdjacentHTML("beforeend",
        '<li class="q-inbox-load-more"><button type="button" class="btn btn-sm" data-action="loadMoreQInbox">Load more</button></li>');
    }
    if (preserve) {
      const nextAnchor = anchor && _qInboxRow(anchor.dataset.qId);
      body.scrollTop = scrollTop;
      if (nextAnchor) body.scrollTop += nextAnchor.getBoundingClientRect().top - anchorTop;
    }

    if (!retryFocused && focused && !focused.isConnected) {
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
    if (quiet) return;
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
      if (retryFocused && (document.activeElement === document.body || document.activeElement === loading)) {
        const next = list.querySelector("[data-action='retryQInbox'], [data-action='qInboxOpenPlay'], [data-action='qInboxOpenBulletin']") ||
          document.getElementById("qInboxStateFilter");
        focusLayerElement(next);
      }
    }
  }
}

function _qReconcileInboxRows(list, questions, { append, preserve, keepTail }) {
  list.querySelector(".q-inbox-loading, .q-inbox-empty, .q-inbox-error")?.remove();
  const incoming = new Set(questions.map((item) => item.id));
  let nextRow = preserve ? list.firstElementChild : null;
  for (const item of questions) {
    const row = _qInboxRow(item.id);
    const previous = _qInboxItems.get(item.id);
    _qInboxItems.set(item.id, item);
    if (row) {
      if (JSON.stringify(previous) !== JSON.stringify(item)) {
        if (_qReplyDrafts.get(item.id)?.open || _qBusyPosts.has(item.id)) {
          _qRenderItemState(item);
        } else {
          row.insertAdjacentHTML("afterend", _qItemHtml(item));
          const replacement = row.nextElementSibling;
          row.remove();
          if (nextRow === row) nextRow = replacement;
        }
      }
      if (preserve) nextRow = _qInboxRow(item.id)?.nextElementSibling || null;
    } else if (nextRow) {
      nextRow.insertAdjacentHTML("beforebegin", _qItemHtml(item));
    } else {
      list.insertAdjacentHTML("beforeend", _qItemHtml(item));
    }
  }
  if (preserve && !append && !keepTail) {
    list.querySelectorAll(".q-inbox-item").forEach((row) => {
      const postId = row.dataset.qId;
      if (!incoming.has(postId) && !_qStickyReplies.has(postId) &&
          !_qReplyDrafts.get(postId)?.open && !_qBusyPosts.has(postId)) {
        row.remove();
        _qInboxItems.delete(postId);
      }
    });
  }
  if (!list.querySelector(".q-inbox-item")) list.innerHTML = '<li class="q-inbox-empty">No items match these filters.</li>';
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

function qInboxOpenBulletin(id) {
  const q = _qInboxItems.get(id);
  if (q?.source !== "bulletin" || typeof openTeamStreamThreadMessage !== "function") return;
  closeQuestionInbox({ returnFocus: false });
  void openTeamStreamThreadMessage(q.bulletinPostId, q.bulletinMessageId || q.id);
}

// ── Inline reply ──────────────────────────────────────────────────────────────

function _qReplyEditorHtml(postId, draft, isQuestion) {
  if (!canRespondInCoachInbox() || !draft?.open) return "";
  const safeId = escapeHtml(postId);
  const busy = _qBusyPosts.has(postId) ? " disabled" : "";
  const error = draft.error ? `<p class="q-inbox-reply-error" role="alert">${escapeHtml(draft.error)}</p>` : "";
  const kind = draft.postType || "comment";
  const phoneKeyboard = _discPhoneKeyboardSend();
  return `<div class="q-inbox-reply">
    <label for="qInboxReply-${safeId}">Reply in the team discussion</label>
    <textarea id="qInboxReply-${safeId}" rows="3" maxlength="2000" data-auth-allow-input="true"
      data-oninput="qInboxDraftChanged" data-arg="${safeId}" data-pass="value"${phoneKeyboard ? ' enterkeyhint="send"' : ""}${busy}>${escapeHtml(draft.text || "")}</textarea>
    ${isQuestion ? `<label class="q-inbox-kind" for="qInboxKind-${safeId}">Reply type</label>
      <select id="qInboxKind-${safeId}" class="q-inbox-kind" data-auth-allow-input="true"
        data-onchange="qInboxReplyTypeChanged" data-arg="${safeId}" data-pass="value"${busy}>
        <option value="comment"${kind === "comment" ? " selected" : ""}>Answer question</option>
        <option value="coach_clarification"${kind === "coach_clarification" ? " selected" : ""}>Ask for clarification</option>
      </select>` : ""}
    ${error}
    <p class="q-inbox-reply-error" data-q-draft-save-error hidden>Your draft is only available in this tab.</p>
    <div class="q-inbox-actions">
      ${phoneKeyboard ? `<button type="button" class="btn btn-xs btn-ghost" data-action="discInsertComposerLineBreak"${busy}>New line</button>` : ""}
      <button type="button" class="btn btn-xs" data-action="qInboxHideReply" data-arg="${safeId}"${busy}>Close reply</button>
      <button type="button" class="btn btn-xs btn-primary" data-action="qInboxSendReply" data-arg="${safeId}"${busy}>${communicationIcon("send")} Send reply</button>
    </div>
  </div>`;
}

function _qReplyReceiptsHtml(postId, latestReply = _qInboxItems.get(postId)?.latestReply) {
  const statuses = {
    saving: "Saving…", sending: "Sending…", queued: "Waiting to send", review: "Awaiting review",
    "waiting-sign-in": "Sign in to send", sent: "Sent", failed: "Couldn’t send", removed: "Removed",
  };
  const receipts = _qReplyReceipts.get(postId) || [];
  const hasLocalPreview = receipts.some((receipt) => receipt.state === "sent" && receipt.sentPostId === latestReply?.id);
  const preview = latestReply && !hasLocalPreview ? `<article class="q-inbox-receipt q-inbox-receipt--history">
    <div class="q-inbox-receipt-meta"><strong>${latestReply.postType === "coach_clarification" ? "Latest clarification" : "Latest staff reply"}</strong>
      <span>${escapeHtml(latestReply.authorName || "Staff")}</span></div>
    <p class="q-inbox-receipt-body">${escapeHtml(_discStoredBodyText(latestReply.body))}</p>
  </article>` : "";
  const outgoing = receipts.map((receipt) => {
    const arg = escapeHtml(`${postId}::${receipt.id}`);
    const sent = receipt.state === "sent";
    const body = latestReply && receipt.state === "sent" && receipt.sentPostId === latestReply.id
      ? _discStoredBodyText(latestReply.body) : receipt.body;
    const action = receipt.state === "failed" && receipt.editable
      ? `<button type="button" class="btn btn-xs" data-action="qInboxOpenOutbox">${communicationIcon("pencil")} Edit in Outbox</button>`
      : ["failed", "queued", "waiting-sign-in"].includes(receipt.state)
        ? `<button type="button" class="btn btn-xs" data-action="qInboxRetryReply" data-arg="${arg}">${communicationIcon("refresh")} Retry reply</button>` : "";
    return `<article class="q-inbox-receipt" data-q-reply-id="${escapeHtml(receipt.id)}">
      ${body ? `<p class="q-inbox-receipt-body">${escapeHtml(body)}</p>` : ""}
      <div class="q-inbox-receipt-meta">
        <span>${receipt.postType === "coach_clarification" ? "Your clarification" : "Your reply"}</span>
        <strong${sent ? ' class="q-inbox-receipt-sent"' : ""}>${sent ? communicationIcon("check") : ""}${statuses[receipt.state] || statuses.queued}</strong>
        ${action}
      </div>
      ${receipt.error ? `<p class="q-inbox-reply-error">${escapeHtml(receipt.error)}</p>` : ""}
    </article>`;
  }).join("");
  return preview + outgoing;
}

function _qSetReceipt(postId, patch) {
  const receipts = _qReplyReceipts.get(postId) || [];
  const existing = receipts.find((receipt) => receipt.id === patch.id);
  if (existing) Object.assign(existing, patch);
  else receipts.push(patch);
  _qReplyReceipts.set(postId, receipts);
  _qRenderReceipts(postId);
}

function _qRenderReceipts(postId) {
  const region = _qInboxRow(postId)?.querySelector(".q-inbox-receipts");
  if (region) {
    const html = _qReplyReceiptsHtml(postId);
    if (region.innerHTML !== html) region.innerHTML = html;
  }
}

function _qReceiptFromJob(job) {
  if (job?.source !== "coach-inbox" || !job.parentPostId) return;
  const receipt = {
    id: job.id,
    postType: job.postType,
    playId: job.playId,
    sentPostId: job.sentPostId,
    state: job.state === "sent"
      ? (["pending", "pending_review"].includes(job.moderationStatus) ? "review" : job.moderationStatus === "removed" ? "removed" : "sent")
      : Number(job.leaseUntil) > Date.now() ? "sending" : job.state,
    error: job.lastError || "",
    editable: Boolean(job.editable),
  };
  if (job.body) receipt.body = job.body;
  _qSetReceipt(job.parentPostId, receipt);
}

async function _qRestoreInboxReceipts() {
  const generation = _qAuthGeneration;
  const jobs = await window.discussionOutbox?.list().catch(() => []);
  if (generation === _qAuthGeneration) {
    jobs?.reverse().forEach(_qReceiptFromJob);
    if (navigator.onLine !== false) _qRefreshReviewReceipts();
  }
}

let _qReviewRequest = null;

async function _qRefreshReviewReceipts() {
  if (_qReviewRequest || !window.discussionOutbox?.applyReviewStates) return;
  const plays = new Map();
  for (const receipts of _qReplyReceipts.values()) {
    for (const receipt of receipts) {
      if (receipt.state !== "review" || !receipt.playId || !receipt.sentPostId) continue;
      const ids = plays.get(receipt.playId) || [];
      if (ids.length < 20) ids.push(receipt.sentPostId);
      plays.set(receipt.playId, ids);
    }
  }
  if (!plays.size) return;
  const request = new AbortController();
  _qReviewRequest = request;
  try {
    await Promise.allSettled([...plays].map(async ([playId, ids]) => {
      const query = new URLSearchParams(ids.map((id) => ["own", id]));
      const res = await fetch(`/api/threads/${playId}?${query}`, { signal: request.signal });
      if (!res.ok || request.signal.aborted) return;
      const data = await res.json();
      if (!request.signal.aborted) await window.discussionOutbox.applyReviewStates(playId, data.ownPostStates);
    }));
  } finally {
    if (_qReviewRequest === request) _qReviewRequest = null;
  }
}

function _qRenderReply(postId, focusSelector) {
  const row = _qInboxRow(postId);
  const slot = row?.querySelector(".q-inbox-reply-slot");
  if (!slot) return;
  const draft = _qReplyDrafts.get(postId);
  const trigger = row.querySelector("[data-action=qInboxShowReply]");
  slot.innerHTML = _qReplyEditorHtml(postId, draft, _qInboxItems.get(postId)?.postType === "question");
  if (trigger) {
    trigger.disabled = _qBusyPosts.has(postId);
    trigger.setAttribute("aria-expanded", String(Boolean(draft?.open)));
  }
  if (focusSelector) row.querySelector(focusSelector)?.focus({ preventScroll: focusSelector !== "textarea" });
}

function _qDraftStorage(postId) {
  const playId = _qInboxItems.get(postId)?.playId;
  return playId ? window.discussionOutbox?.draft(encodeURIComponent(playId), postId) : null;
}

function qInboxShowReply(postId) {
  if (!canRespondInCoachInbox() || _qBusyPosts.has(postId)) return;
  const existing = _qReplyDrafts.get(postId);
  const draft = existing || { text: "" };
  draft.open = true;
  _qReplyDrafts.set(postId, draft);
  _qRenderReply(postId, "textarea");
  if (!existing) {
    _qDraftStorage(postId)?.load().then((saved) => {
      if (!saved || _qReplyDrafts.get(postId) !== draft || draft.touched || !draft.open) return;
      draft.text = saved.body || "";
      draft.postType = saved.postType === "coach_clarification" ? saved.postType : "comment";
      _qRenderReply(postId, "textarea");
    }).catch(() => {});
  }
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
  if (!draft) return;
  draft.text = value;
  _qPersistReplyDraft(postId, draft);
}

function qInboxReplyTypeChanged(postId, value) {
  const draft = _qReplyDrafts.get(postId);
  if (!draft) return;
  draft.postType = value === "coach_clarification" ? value : "comment";
  _qPersistReplyDraft(postId, draft);
}

function _qPersistReplyDraft(postId, draft) {
  draft.touched = true;
  _qDraftStorage(postId)?.save({ body: draft.text, postType: draft.postType || "comment" }).catch(() => {
    if (_qReplyDrafts.get(postId) !== draft) return;
    const status = _qInboxRow(postId)?.querySelector("[data-q-draft-save-error]");
    if (status) status.hidden = false;
  });
}

async function qInboxSendReply(postId) {
  if (!canRespondInCoachInbox() || _qBusyPosts.has(postId)) return;
  const draft = _qReplyDrafts.get(postId);
  const row = _qInboxRow(postId);
  if (!draft?.open || !row?.dataset.playId) return;
  const body = draft.text.trim();
  if (!body) {
    row.querySelector("textarea")?.focus();
    return;
  }

  const id = crypto.randomUUID();
  const postType = draft.postType || "comment";
  _qBusyPosts.add(postId);
  _qStickyReplies.add(postId);
  const generation = _qAuthGeneration;
  draft.error = "";
  draft.open = false;
  _qSetReceipt(postId, { id, body, postType, state: "saving", error: "" });
  _qRenderReply(postId, "[data-action=qInboxOpenPlay]");
  let saved = false;
  const onSaved = (job) => {
    saved = true;
    if (generation !== _qAuthGeneration) return;
    _qReplyDrafts.delete(postId);
    if (job) _qReceiptFromJob(job);
    _qSetReceipt(postId, { id, state: navigator.onLine === false ? "queued" : "sending" });
  };
  try {
    const outcome = await _discSendDurable({
      id,
      playId: encodeURIComponent(row.dataset.playId),
      parentPostId: postId,
      postType,
      body,
      draftBody: draft.text,
      source: "coach-inbox",
      onSaved,
    });
    if (generation !== _qAuthGeneration) return;
    if (outcome.sent && !saved) onSaved();
    if (outcome.rejected && !saved) throw new Error(outcome.error || "Could not send the reply.");
    _qApplyReplyOutcome(postId, id, outcome, postType);
  } catch (err) {
    if (generation !== _qAuthGeneration) return;
    if (saved) _qSetReceipt(postId, { id, state: "queued" });
    else {
      const receipts = _qReplyReceipts.get(postId)?.filter((receipt) => receipt.id !== id);
      if (receipts?.length) _qReplyReceipts.set(postId, receipts);
      else _qReplyReceipts.delete(postId);
      _qStickyReplies.delete(postId);
      _qRenderReceipts(postId);
      draft.open = true;
      draft.error = err.message || "Could not save the reply. Your draft is still here.";
    }
  } finally {
    if (_qAuthGeneration === generation) {
      _qBusyPosts.delete(postId);
      _qRenderReply(postId, saved ? null : "textarea");
    }
  }
}

function _qApplyReplyOutcome(postId, id, outcome, postType) {
  if (outcome.job) _qReceiptFromJob(outcome.job);
  if (outcome.rejected) {
    _qSetReceipt(postId, { id, state: "failed", error: outcome.error || "Could not send the reply." });
    return;
  }
  if (outcome.queued) {
    if (!outcome.job) _qSetReceipt(postId, { id, state: "queued" });
    return;
  }
  const moderation = outcome.data?.post?.moderationStatus;
  if (moderation === "blocked") {
    _qSetReceipt(postId, { id, state: "failed", error: outcome.data?.moderation?.displayWarning || "The reply was blocked." });
  } else if (moderation === "pending_review" || moderation === "pending") {
    _qSetReceipt(postId, { id, state: "review", error: outcome.data?.moderation?.displayWarning || "" });
  } else if (outcome.sent) {
    _qSetReceipt(postId, { id, state: "sent", error: outcome.data?.moderation?.displayWarning || "" });
    const item = _qInboxItems.get(postId);
    if (moderation === "approved" && postType === "comment" && item?.postType === "question" &&
        ["open", "reopened"].includes(item.state)) {
      item.state = "answered";
      _qRenderItemState(item);
    }
    _qRefreshAfterAction();
  }
}

async function qInboxRetryReply(value) {
  if (!canRespondInCoachInbox()) return;
  const [postId, id] = String(value || "").split("::");
  const receipt = _qReplyReceipts.get(postId)?.find((item) => item.id === id);
  if (!receipt || !["queued", "failed", "waiting-sign-in"].includes(receipt.state)) return;
  const generation = _qAuthGeneration;
  const previous = receipt.state;
  _qSetReceipt(postId, { id, state: "sending", error: "" });
  try {
    const outcome = await window.discussionOutbox.retry(id);
    if (generation === _qAuthGeneration && !outcome.sent) _qApplyReplyOutcome(postId, id, outcome, receipt.postType);
  } catch (err) {
    if (generation !== _qAuthGeneration) return;
    _qSetReceipt(postId, { id, state: previous, error: err.message || "Could not retry this reply." });
  }
}

function qInboxOpenOutbox() {
  if (!canRespondInCoachInbox()) return;
  closeQuestionInbox();
  openPendingDiscussionOutbox();
}

document.addEventListener("discussion-outbox-changed", (event) => {
  const { job, previousId } = event.detail || {};
  if (previousId) {
    for (const [postId, receipts] of _qReplyReceipts) {
      const previous = receipts.find((receipt) => receipt.id === previousId);
      if (!previous) continue;
      if (job?.parentPostId === postId && job.source === "coach-inbox") previous.id = job.id;
      else {
        const remaining = receipts.filter((receipt) => receipt !== previous);
        if (remaining.length) _qReplyReceipts.set(postId, remaining);
        else _qReplyReceipts.delete(postId);
        _qRenderReceipts(postId);
      }
      break;
    }
  }
  if (job) _qReceiptFromJob(job);
});

document.addEventListener("discussion-outbox-delivered", (event) => {
  const { job, data } = event.detail || {};
  if (job?.source === "coach-inbox" && !_qBusyPosts.has(job.parentPostId)) {
    _qApplyReplyOutcome(job.parentPostId, job.id, { sent: true, job, data }, job.postType);
  }
});

document.addEventListener("discussion-outbox-rejected", (event) => {
  _qReceiptFromJob(event.detail?.job);
});

// ── Resolve and review ─────────────────────────────────────────────────────────

function _qRefreshAfterAction() {
  _qSummaryRequest?.abort();
  if (document.querySelector("#qInboxOverlay.is-open")) _loadQInbox(false, { preserve: true, quiet: true });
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
    const item = _qInboxItems.get(postId);
    if (item) {
      const currentRow = _qInboxRow(postId);
      const wasFocused = currentRow?.contains(document.activeElement);
      if (data.questionState) item.state = data.questionState;
      if (data.reviewedAt) item.reviewedAt = data.reviewedAt;
      if ((_qState === "needs_response" && item.reviewedAt) ||
          ((_qState === "answered" || _qState === "needs_response") && item.state === "resolved")) {
        if (currentRow) {
          const adjacent = currentRow.nextElementSibling || currentRow.previousElementSibling;
          currentRow.remove();
          if (wasFocused) (adjacent?.querySelector("button:not(:disabled)") ||
            document.getElementById("qInboxStateFilter"))?.focus({ preventScroll: true });
        }
        _qInboxItems.delete(postId);
      } else _qRenderItemState(item);
    }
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
  _qInboxItems.clear();
  _qReplyReceipts.clear();
  _qStickyReplies.clear();
  if (document.querySelector("#qInboxOverlay.is-open")) closeQuestionInbox({ returnFocus: false });
  document.getElementById("qInboxList")?.replaceChildren();
  document.getElementById("dashQuestionsCard")?.remove();
  const inboxMount = document.getElementById("dashCoachInboxMount");
  if (inboxMount) {
    inboxMount.classList.remove("has-pending");
    inboxMount.hidden = true;
  }
});
