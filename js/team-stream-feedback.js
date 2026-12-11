/* Scoped feedback state, optimistic reactions, and the inline Bulletin Board thread. */
const TEAM_STREAM_MESSAGE_LIMIT = 2000;
const TEAM_STREAM_REACTION_CHOICES = {
  like: { icon: "thumb-up", label: "Like" },
  love: { icon: "heart", label: "Love" },
  nice: { icon: "sparkles", label: "Nice" },
  fire: { icon: "flame", label: "Fire" },
  ready: { icon: "ball-american-football", label: "Ready" },
};
let _teamStreamReactionPicker = null;
window.addEventListener("bc-auth-context-changed", () => _teamStreamCloseReactionPicker());
document.addEventListener("bc:tabchange", () => _teamStreamCloseReactionPicker());

function _teamStreamReactionsHtml(id, view) {
  const postId = escapeAttr(id);
  const pickerId = `teamStreamReactions-${escapeAttr(view)}-${postId}`;
  return `<div class="team-stream-engagement">
    <div class="team-stream-engagement-actions">
      <button type="button" class="btn btn-ghost team-stream-reaction-button" data-action="toggleTeamStreamReactionPicker" data-arg="${postId}"
        aria-label="Like, choose a reaction" aria-expanded="false" aria-controls="${pickerId}">
        <span data-team-stream-reaction-icon="thumb-up">${communicationIcon("thumb-up")}</span> <span data-team-stream-reaction-label>Like</span>
      </button>
      <div class="team-stream-reaction-picker" id="${pickerId}" data-team-stream-reaction-picker role="group" aria-label="Post reactions" hidden>
        ${Object.entries(TEAM_STREAM_REACTION_CHOICES).map(([key, { icon, label }]) => `
          <button type="button" class="btn btn-ghost" data-action="selectTeamStreamReaction" data-arg="${key}"
            data-post-id="${postId}" aria-pressed="false">${communicationIcon(icon)}${label}</button>`).join("")}
      </div>
      <button type="button" class="btn btn-ghost" data-action="openTeamStreamThread" data-arg="${postId}" data-compose="comment" aria-label="Comment">
        ${communicationIcon("message-circle")} <span>Comment</span>
      </button>
      <button type="button" class="btn btn-ghost" data-action="openTeamStreamThread" data-arg="${postId}" data-compose="question" aria-label="Ask a question">
        ${communicationIcon("help-circle")} <span>Ask</span>
      </button>
    </div>
    <div class="team-stream-engagement-summary" data-team-stream-engagement-summary hidden>
      <span class="team-stream-reaction-summary" data-team-stream-reaction-summary role="img" hidden>
        <span aria-hidden="true" data-team-stream-reaction-icons></span>
        <span data-team-stream-likes></span>
      </span>
      <button type="button" class="btn btn-ghost team-stream-conversation-count" data-action="openTeamStreamThread"
        data-arg="${postId}" data-team-stream-conversation-count aria-label="Open thread" hidden></button>
    </div>
  </div>`;
}

function _teamStreamConfirmedReaction(feedback) {
  if (Object.hasOwn(TEAM_STREAM_REACTION_CHOICES, feedback?.reaction)) return feedback.reaction;
  return feedback?.liked === true ? "like" : null;
}

function _teamStreamConversationCounts(feedback) {
  return [["comment", feedback.commentCount], ["question", feedback.questionCount], ["reply", feedback.replyCount]]
    .map(([kind, total]) => {
      const count = Number(total) || 0;
      const plural = kind === "reply" ? "replies" : `${kind}s`;
      return count ? `${count} ${count === 1 ? kind : plural}` : "";
    });
}

function _teamStreamRenderReactions(state, card, post) {
  if (_teamStreamReactionPicker && !_teamStreamReactionPicker.button.isConnected) _teamStreamCloseReactionPicker();
  const button = card.querySelector('[data-action="toggleTeamStreamReactionPicker"]');
  if (!button) return;
  const feedback = post.feedback || {};
  const pending = state.reactions.get(post.id);
  const confirmed = _teamStreamConfirmedReaction(feedback);
  const selected = pending ? pending.desired : confirmed;
  const { icon, label } = TEAM_STREAM_REACTION_CHOICES[selected || "like"];
  const accessibleLabel = `${label}, ${selected ? "change reaction" : "choose a reaction"}`;
  button.toggleAttribute("data-team-stream-reaction-selected", Boolean(selected));
  if (button.getAttribute("aria-label") !== accessibleLabel) button.setAttribute("aria-label", accessibleLabel);
  const currentIcon = button.firstElementChild;
  if (currentIcon.dataset.teamStreamReactionIcon !== icon) {
    currentIcon.dataset.teamStreamReactionIcon = icon;
    currentIcon.innerHTML = communicationIcon(icon);
  }
  if (button.lastElementChild.textContent !== label) button.lastElementChild.textContent = label;
  for (const option of card.querySelectorAll('[data-action="selectTeamStreamReaction"]')) {
    const checked = option.dataset.arg === selected;
    if (option.getAttribute("aria-pressed") !== String(checked)) option.setAttribute("aria-pressed", String(checked));
    if (checked) option.setAttribute("aria-description", "Choose again to remove your reaction.");
    else option.removeAttribute("aria-description");
  }

  const counts = feedback.reactionCounts || { like: feedback.likeCount };
  const activeReactions = Object.entries(TEAM_STREAM_REACTION_CHOICES).flatMap(([key, choice]) => {
    const count = (Number(counts[key]) || 0) + Number(selected === key) - Number(confirmed === key);
    return count > 0 ? [{ ...choice, count }] : [];
  });
  const total = activeReactions.reduce((sum, choice) => sum + choice.count, 0);
  const summary = card.querySelector("[data-team-stream-reaction-summary]");
  summary.hidden = total === 0;
  const icons = summary.querySelector("[data-team-stream-reaction-icons]");
  const reactionIcons = activeReactions.map((choice) => choice.icon);
  const iconSignature = reactionIcons.join(" ");
  if (icons.dataset.teamStreamReactionIcons !== iconSignature) {
    icons.dataset.teamStreamReactionIcons = iconSignature;
    icons.innerHTML = reactionIcons.map((name) => communicationIcon(name)).join("");
  }
  const tally = summary.querySelector("[data-team-stream-likes]");
  const tallyText = total ? String(total) : "";
  if (tally.textContent !== tallyText) tally.textContent = tallyText;
  const summaryLabel = activeReactions.map((choice) => `${choice.label}: ${choice.count}`).join(", ");
  if (summary.getAttribute("aria-label") !== summaryLabel) summary.setAttribute("aria-label", summaryLabel);

  const conversation = card.querySelector("[data-team-stream-conversation-count]");
  const conversationText = _teamStreamConversationCounts(feedback).filter(Boolean).join(" · ");
  if (conversation.textContent !== conversationText) conversation.textContent = conversationText;
  const expanded = card.classList.contains("team-stream-card--feed") && !state.detailId && state.inlineThread?.postId === post.id;
  const conversationLabel = conversationText ? `${conversationText}, ${expanded ? "close" : "open"} thread` : "Open thread";
  if (conversation.getAttribute("aria-label") !== conversationLabel) conversation.setAttribute("aria-label", conversationLabel);
  conversation.hidden = !conversationText;
  card.querySelector("[data-team-stream-engagement-summary]").hidden = !(total || conversationText);
}

async function _teamStreamFeedbackWrite(state, seasonId, input) {
  const [teamId, actor] = JSON.parse(state.owner);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch("/api/team-stream", {
      method: "POST", credentials: "same-origin", signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...input, expectedActor: actor, expectedTeamId: teamId, seasonId }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "Couldn’t update the board. Try again."), { status: response.status, code: data?.code });
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function _teamStreamSetFeedback(state, postId, feedback) {
  const post = _teamStreamPost(state, postId);
  if (!post || !feedback) return;
  const updated = { ...post, feedback };
  if (state.posts.has(postId)) state.posts.set(postId, updated);
  if (state.pinPost?.id === postId) state.pinPost = updated;
  state.writes.set(postId, ++state.version);
  if (Boolean(post.feedback?.questionCount) !== Boolean(feedback.questionCount)) _teamStreamInvalidateFeedFilters(state, "questions");
}

async function toggleTeamStreamPin(postId) {
  const state = _teamStreamState();
  if (!state || !_teamStreamCanPin(state) || state.pinRequest || !_teamStreamBoardVisible()) return false;
  const post = _teamStreamPost(state, postId);
  if (!post || post.pending) return false;
  if (navigator.onLine === false) {
    showToast("Reconnect to update the pinned post.", { type: "info" });
    return false;
  }
  const seasonId = state.seasonId;
  const pinned = state.pinnedPostId !== postId;
  const request = { postId };
  state.pinRequest = request;
  const active = () => _teamStreamIsCurrent(state) && seasonId === state.seasonId && state.pinRequest === request;
  _teamStreamRender(state);
  try {
    const data = await _teamStreamFeedbackWrite(state, seasonId, { action: "pin", postId, pinned, pinRevision: state.pinRevision });
    if (!active()) return false;
    _teamStreamAcceptPin(state, data);
    if (state.pinnedPostId === (pinned ? postId : null)) {
      showToast(pinned ? "Post pinned" : "Post unpinned", { type: "success" });
    }
    return true;
  } catch (error) {
    if (active()) {
      showToast(error.status ? error.message : "Couldn’t confirm the pinned post. Try again.", { type: "warning" });
      if (error.code === "stream_pin_changed" && !state.detailId && state.feedFilter !== "all") {
        // Only the All feed carries the team pin. Keep the selected filter
        // mounted while the current revision is loaded for the next attempt.
        await _teamStreamLoad(state);
        if (active() && !_teamStreamFeedPage(state, state.feedFilter).checked) {
          await _teamStreamLoadVisibleFeed(state);
        }
      } else {
        await refreshTeamStream();
      }
    }
    return false;
  } finally {
    if (active()) {
      state.pinRequest = null;
      _teamStreamRender(state);
    }
  }
}

function _teamStreamCloseReactionPicker(returnFocus = false) {
  if (!_teamStreamReactionPicker) return;
  const { button, picker, events } = _teamStreamReactionPicker;
  _teamStreamReactionPicker = null;
  events.abort();
  picker.hidden = true;
  button.setAttribute("aria-expanded", "false");
  if (returnFocus) button.focus({ preventScroll: true });
}

function _teamStreamPlaceReactionPicker(button, picker) {
  if (!button.isConnected || !picker.isConnected) {
    _teamStreamCloseReactionPicker();
    return;
  }
  const anchor = button.closest(".team-stream-engagement-actions").getBoundingClientRect();
  const scroller = _teamStreamScrollOwner(button)?.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop || 0;
  const bottom = top + (viewport?.height || window.innerHeight);
  const above = anchor.top - Math.max(top, scroller?.top ?? top);
  const below = Math.min(bottom, scroller?.bottom ?? bottom) - anchor.bottom;
  picker.toggleAttribute("data-team-stream-reaction-below", above < picker.offsetHeight + 8 && below > above);
}

function toggleTeamStreamReactionPicker(postId, button) {
  const card = button.closest("[data-team-stream-post]");
  const picker = card?.querySelector("[data-team-stream-reaction-picker]");
  if (!picker || card.dataset.teamStreamPost !== postId) return;
  if (_teamStreamReactionPicker?.button === button) {
    _teamStreamCloseReactionPicker(true);
    return;
  }
  _teamStreamCloseReactionPicker();
  const events = new AbortController();
  const options = { signal: events.signal };
  _teamStreamReactionPicker = { button, picker, events };
  picker.hidden = false;
  button.setAttribute("aria-expanded", "true");
  const reposition = () => _teamStreamPlaceReactionPicker(button, picker);
  reposition();
  const closeWhenOutside = (event) => {
    if (!picker.contains(event.target) && !button.contains(event.target)) _teamStreamCloseReactionPicker();
  };
  document.addEventListener("pointerdown", closeWhenOutside, options);
  document.addEventListener("focusin", closeWhenOutside, options);
  document.addEventListener("scroll", reposition, { ...options, capture: true, passive: true });
  window.addEventListener("resize", reposition, options);
  window.visualViewport?.addEventListener("resize", reposition, options);
  const closeOnEscape = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    _teamStreamCloseReactionPicker(true);
  };
  picker.addEventListener("keydown", closeOnEscape, options);
  button.addEventListener("keydown", closeOnEscape, options);
  (picker.querySelector('[aria-pressed="true"]') || picker.firstElementChild)?.focus({ preventScroll: true });
}

function selectTeamStreamReaction(choice, button) {
  if (!Object.hasOwn(TEAM_STREAM_REACTION_CHOICES, choice)) return;
  const { postId } = button.dataset;
  _teamStreamCloseReactionPicker(true);
  _teamStreamChooseReaction(postId, choice);
}

function _teamStreamChooseReaction(postId, choice) {
  const state = _teamStreamState();
  const post = state && _teamStreamPost(state, postId);
  if (!post || post.pending || !state.seasonVerified) return;
  if (navigator.onLine === false) {
    showToast("Reconnect to react to this post.", { type: "info" });
    return;
  }
  const existing = state.reactions.get(postId);
  const reaction = existing || { desired: _teamStreamConfirmedReaction(post.feedback) };
  reaction.desired = reaction.desired === choice ? null : choice;
  state.reactions.set(postId, reaction);
  _teamStreamRender(state);
  if (!existing) void _teamStreamSendReactions(state, postId, reaction);
}

async function _teamStreamSendReactions(state, postId, reaction) {
  const seasonId = state.seasonId;
  const active = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.reactions.get(postId) === reaction;
  try {
    let desired;
    do {
      desired = reaction.desired;
      const confirmed = _teamStreamConfirmedReaction(_teamStreamPost(state, postId)?.feedback);
      const selection = desired === "like" || (!desired && confirmed === "like")
        ? { liked: Boolean(desired) } : { reaction: desired };
      try {
        const result = await _teamStreamFeedbackWrite(state, seasonId, { action: "react", postId, ...selection });
        if (!active()) return;
        _teamStreamSetFeedback(state, postId, result.feedback);
      } catch (error) {
        if (!active() || desired === reaction.desired) throw error;
      }
    } while (desired !== reaction.desired);
  } catch (error) {
    if (active()) {
      showToast(error.status ? error.message : "Couldn’t confirm your reaction. Try again.", { type: "warning" });
      if (!error.status || error.status >= 500) refreshTeamStream();
    }
  } finally {
    if (active()) {
      state.reactions.delete(postId);
      _teamStreamRender(state);
    }
  }
}

function _teamStreamThreadHtml() {
  return `<section class="team-stream-thread" id="teamStreamThread" data-team-stream-thread aria-labelledby="teamStreamThreadTitle" hidden>
    <div class="team-stream-thread-heading">
      <h3 id="teamStreamThreadTitle" tabindex="-1">${communicationIcon("message-circle")} Thread</h3>
      <div class="team-stream-thread-controls">
        <button type="button" class="btn btn-quiet" data-action="loadMoreTeamStreamThread" hidden>Earlier messages</button>
        <button type="button" class="btn btn-quiet" data-team-stream-thread-retry data-action="retryInlineTeamStreamThread" hidden>Retry</button>
        <button type="button" class="btn btn-quiet" data-action="closeInlineTeamStreamThread" hidden>Close thread</button>
      </div>
    </div>
    <p class="team-stream-status" role="status" data-team-stream-thread-loading hidden>Loading conversation…</p>
    <p class="team-stream-status" role="status" data-team-stream-thread-error hidden></p>
    <p class="team-stream-status" role="status" data-team-stream-thread-status hidden></p>
    <div class="team-stream-thread-compose" data-team-stream-compose hidden>
      <div class="team-stream-thread-compose-heading">
        <div>
          <p class="team-stream-thread-replying" id="teamStreamThreadReplying" data-team-stream-replying hidden>${communicationIcon("corner-down-right")} <span data-team-stream-reply-label></span></p>
          <label for="teamStreamThreadText"><span data-team-stream-compose-label>Your message</span></label>
        </div>
        <button type="button" class="btn btn-quiet" data-action="insertTeamStreamThreadNewline" hidden>New line</button>
      </div>
      <textarea id="teamStreamThreadText" name="board-message" rows="2" maxlength="${TEAM_STREAM_MESSAGE_LIMIT}" data-team-stream-message-text data-auth-allow-input="true"></textarea>
      <p class="team-stream-status" id="teamStreamThreadTagHelp" hidden>Tag @players or #groups.</p>
      <div class="team-stream-thread-mentions" id="teamStreamThreadMentions" data-team-stream-thread-mentions aria-label="Tag and play suggestions" hidden></div>
      <div data-team-stream-thread-tags hidden></div>
      <label data-team-stream-play-control hidden>Related play
        <select name="board-question-play" data-team-stream-question-play data-auth-allow-input="true"><option value="">No related play</option></select>
      </label>
      <div class="team-stream-tutorial-picker" data-team-stream-thread-tutorials hidden></div>
      <div class="team-stream-thread-compose-controls">
        ${_teamStreamEmojiHtml("teamStreamThreadText")}
        <div class="team-stream-thread-actions">
          <button type="button" class="btn btn-quiet" data-action="cancelTeamStreamMessage">Cancel</button>
          <button type="button" class="btn btn-primary" data-action="submitTeamStreamMessage">${communicationIcon("send")} <span data-team-stream-submit-label>Send</span></button>
        </div>
      </div>
    </div>
    <div class="team-stream-thread-messages" data-team-stream-thread-messages></div>
    <p class="team-stream-status" data-team-stream-thread-empty hidden>No comments or questions yet.</p>
  </section>`;
}

function _teamStreamThread(state, postId) {
  if (state.threads.has(postId)) return state.threads.get(postId);
  const key = `bcoffense:board-feedback:${JSON.stringify([state.owner, state.seasonId, postId])}`;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(key) || "null"); }
  catch (_) { /* Device storage is optional for in-tab drafts. */ }
  const draft = saved?.draft || {};
  const drafts = new Map(Object.entries(draft.messages || {}).filter(([, body]) => typeof body === "string"));
  const tagDrafts = new Map(Object.entries(draft.tagDrafts || {}).filter(([key, entry]) => drafts.has(key) && Array.isArray(entry?.tags)));
  const tutorialDrafts = new Map(Object.entries(draft.tutorialDrafts || {}).filter(([, entry]) =>
    Array.isArray(entry?.items) && entry.items.length && typeof entry.releaseRevision === "string"));
  if (draft.body && !drafts.has("question")) drafts.set("question", String(draft.body));
  if (draft.answer && draft.parentId && !drafts.has(draft.parentId)) drafts.set(draft.parentId, String(draft.answer));
  const pending = new Map((Array.isArray(saved?.pending) ? saved.pending : [])
    .filter((entry) => entry?.id && entry.postId === postId && typeof entry.body === "string")
    .map((entry) => [entry.id, { ...entry, delivery: entry.delivery === "sending" ? "retry" : entry.delivery }]));
  const thread = {
    key, postId, pending, drafts, tagDrafts, tutorialDrafts, messages: new Map(), writes: new Map(), review: new Set(), confirm: new Set(),
    expandedBranches: new Set(), sent: new Set(),
    playId: String(draft.playId || ""), compose: null,
    canComment: false, canAsk: false, canAnswer: false, canReply: false, canModerate: false, ready: false,
    canTag: false, canAttachTutorial: false, mentionToken: null, mentionChoices: [], mentionStatus: "",
    nextCursor: null, paged: false, loadingOlder: false, status: "",
  };
  state.threads.set(postId, thread);
  return thread;
}

function _teamStreamSaveThreadDraft(thread) {
  const { drafts, tagDrafts, tutorialDrafts, playId, pending, key } = thread;
  try {
    if (drafts.size || tutorialDrafts.size || pending.size) {
      const draft = { messages: Object.fromEntries(drafts), tagDrafts: Object.fromEntries(tagDrafts),
        tutorialDrafts: Object.fromEntries(tutorialDrafts), playId };
      localStorage.setItem(key, JSON.stringify({ draft, pending: Array.from(pending.values()) }));
    } else localStorage.removeItem(key);
  } catch (_) {
    thread.status = "Your draft is saved in this tab.";
  }
}

function _teamStreamAcceptThread(state, postId, data, { before, messageId, version }) {
  const thread = _teamStreamThread(state, postId);
  thread.canComment = data.canComment === true;
  thread.canAsk = data.canAsk === true;
  thread.canReply = data.canReply === true;
  thread.canAnswer = typeof data.canAnswer === "boolean" ? data.canAnswer : thread.canReply;
  thread.canTag = data.canTag === true;
  thread.canAttachTutorial = data.canAttachTutorial === true;
  thread.maxReplyDepth = Number.isInteger(data.maxReplyDepth) ? data.maxReplyDepth : 16;
  thread.canModerate = data.canModerate === true;
  thread.ready = true;
  if (before) thread.paged = true;
  if (before || !thread.paged) thread.nextCursor = data.nextCursor || null;
  const messages = Array.isArray(data.messages) ? data.messages : [];
  if (!before && !messageId) {
    const incoming = new Set(messages.map((message) => message.id));
    const [oldest, oldestId] = (data.nextCursor || "").split(":");
    for (const message of thread.messages.values()) {
      const inPage = !data.nextCursor || message.createdAt > Number(oldest) ||
        (message.createdAt === Number(oldest) && message.id >= oldestId);
      if (inPage && !incoming.has(message.id) && !(thread.writes.get(message.id) > version)) {
        thread.messages.delete(message.id);
        thread.writes.delete(message.id);
        thread.sent.delete(message.id);
      }
    }
  }
  let confirmed = false;
  for (const message of messages) {
    if (!(thread.writes.get(message.id) > version)) {
      thread.messages.set(message.id, message);
      thread.writes.delete(message.id);
    }
    if (thread.pending.delete(message.id)) {
      if (message.moderationStatus === "approved") thread.sent.add(message.id);
      confirmed = true;
    }
  }
  if (messageId) _teamStreamExpandReplyBranch(thread, messageId);
  if (confirmed) _teamStreamSaveThreadDraft(thread);
  if (navigator.onLine !== false) _teamStreamSendQueued(state, thread);
}

function _teamStreamThreadPlays(post) {
  const options = new Map();
  for (const play of [...(post?.plays || []), ...(post?.mentions || []).filter((item) => item.kind === "play")]) {
    if (play.id && play.available !== false && !options.has(play.id)) options.set(play.id, play.label || "Play");
  }
  return options;
}

function _teamStreamReplyKind(parent) {
  return parent.kind === "question" && !parent.understoodAt && !parent.isMine ? "answer" : "reply";
}

function _teamStreamCanReplyTo(thread, parent, depth) {
  return parent?.moderationStatus === "approved" && depth < thread.maxReplyDepth &&
    _teamStreamCanCompose(thread, _teamStreamReplyKind(parent)) &&
    (parent.kind !== "question" || thread.canAnswer);
}

function _teamStreamIsAnswerTo(reply, id) {
  return reply && reply.parentId === id && !reply.isMine && reply.moderationStatus === "approved" &&
    (reply.kind === "answer" || reply.kind === "reply");
}

function _teamStreamCanCopyMessageLink(message) {
  return message?.moderationStatus === "approved" && !message.delivery;
}

function _teamStreamThreadMessageHtml(thread, entry, playOptions, replies) {
  const { message, depth, parent, fold, railDepths } = entry;
  const { id, delivery, moderationStatus } = message;
  const author = message.authorName || "Team member";
  const question = message.kind === "question";
  const questionState = question ? message.understoodAt ? "understood" : message.hasAnswers ? "answered" : "open" : "";
  const questionLabel = { understood: "Understood", answered: "Answered", open: "Awaiting answer" }[questionState];
  const statuses = {
    sending: "Sending…", queued: "Waiting to send", retry: "Send unconfirmed", failed: "Couldn’t send",
    pending_review: "Awaiting staff review", blocked: "Message blocked", rejected: "Removed by staff",
  };
  const status = statuses[delivery || moderationStatus] || "";
  const sent = !delivery && message.isMine && moderationStatus === "approved" && thread.sent.has(id);
  const playId = message.playId;
  const playLabel = playOptions.get(playId) || message.playLabel;
  const play = playLabel && !delivery && moderationStatus === "approved" && playOptions.has(playId)
    ? `<button type="button" class="btn btn-ghost team-stream-context-play" ${_teamStreamStudyAttrs(thread.postId, { play: playId })}>${communicationIcon("ball-american-football")} ${escapeHtml(playLabel)}</button>`
    : playLabel ? `<span class="team-stream-context-play">${escapeHtml(playLabel)}</span>` : "";
  const tutorials = message.tutorials?.length && (delivery || moderationStatus === "approved")
    ? _teamStreamTutorialsHtml(delivery ? { ...message, pending: true } : message, thread.postId, id) : "";
  const actions = [];
  if (delivery === "retry" || delivery === "queued") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="retryTeamStreamMessage" data-arg="${escapeAttr(id)}">Retry</button>`);
  } else if (delivery === "failed") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="editTeamStreamMessage" data-arg="${escapeAttr(id)}">Edit message</button>`);
  }
  if (_teamStreamCanReplyTo(thread, message, depth)) {
    const label = _teamStreamReplyKind(message) === "answer" ? "Answer" : "Reply";
    actions.push(`<button type="button" class="btn btn-quiet" data-action="startTeamStreamReply" data-arg="${escapeAttr(id)}">${communicationIcon("arrow-back-up")} ${label}</button>`);
  }
  if (_teamStreamCanCopyMessageLink(message)) {
    actions.push(`<button type="button" class="btn btn-quiet team-stream-copy-link"
      data-action="copyTeamStreamLink" data-arg="${escapeAttr(`${thread.postId}:${id}`)}"
      aria-label="Copy link" title="Copy link">${communicationIcon("link")}</button>`);
  }
  if (questionState === "answered" && moderationStatus === "approved" && message.isMine) {
    const answer = replies.find((reply) => _teamStreamIsAnswerTo(reply, id));
    if (answer) {
      actions.push(`<button type="button" class="btn btn-secondary" data-action="acknowledgeTeamStreamQuestion" data-arg="${escapeAttr(`${id}:${answer.id}`)}"${thread.confirm.has(id) ? ' aria-disabled="true"' : ""}>I understand</button>`);
    }
  }
  if (thread.canModerate && ["pending_review", "blocked"].includes(moderationStatus)) {
    for (const [decision, label] of [["approve", "Approve"], ["reject", "Remove"]]) {
      actions.push(`<button type="button" class="btn btn-secondary" data-action="reviewTeamStreamMessage"
        data-arg="${escapeAttr(`${decision}:${id}`)}"${thread.review.has(id) ? " disabled" : ""}>${label}</button>`);
    }
  }
  const branchClass = depth ? depth === 1 ? " is-reply" : " is-reply is-nested" : "";
  const deepReplyAttr = depth > 2 ? " data-team-stream-deep-reply" : "";
  const parentAttr = replies.length && (!fold || fold.expanded) ? " data-team-stream-has-replies" : "";
  const rails = railDepths.map((railDepth) => railDepth === Math.min(depth, 2) - 1 ? "parent" : "ancestor");
  const railAttr = rails.length ? ` data-team-stream-rails="${rails.join(" ")}"` : "";
  return `<article tabindex="-1" class="team-stream-thread-message${branchClass}" data-team-stream-message="${escapeAttr(id)}"${parentAttr}${railAttr}${deepReplyAttr}${question ? ` data-team-stream-question-state="${questionState}"` : ""}>
    ${_teamStreamAvatarHtml(author)}
    <div class="team-stream-thread-entry">
      <div class="team-stream-thread-bubble">
        <header class="team-stream-thread-meta">
          <strong>${escapeHtml(author)}</strong>${_teamStreamDateHtml(message.createdAt)}
          ${parent ? `<span class="team-stream-thread-parent">${communicationIcon("corner-down-right")} ${message.kind === "answer" ? "Answer" : "Reply"} to ${escapeHtml(parent.authorName || "team member")}</span>` : ""}
          ${question ? `<span class="team-stream-question-state">${communicationIcon(questionState === "understood" ? "circle-check" : "help-circle")} Question · ${questionLabel}</span>` : ""}
        </header>
        ${message.body ? `<p class="team-stream-thread-copy">${_teamStreamBodyHtml(message, Infinity)}</p>` : ""}
        ${play}
        ${tutorials}
        ${status ? `<p class="team-stream-thread-delivery" role="status">${status}</p>` : ""}
        ${sent ? `<p class="team-stream-thread-delivery is-sent" role="status">${communicationIcon("circle-check")} Sent</p>` : ""}
        ${message.deliveryError || message.displayWarning ? `<p class="team-stream-status">${escapeHtml(message.deliveryError || message.displayWarning)}</p>` : ""}
      </div>
      ${actions.length || fold ? `<div class="team-stream-thread-actions">${actions.join("")}
        ${fold ? `<button type="button" class="btn btn-quiet team-stream-thread-branch-toggle" data-action="toggleTeamStreamReplyBranch"
          data-arg="${escapeAttr(id)}" aria-expanded="${fold.expanded}">${fold.expanded ? "Hide" : "View"} ${fold.count} replies</button>` : ""}
      </div>` : ""}
    </div>
  </article>`;
}

function _teamStreamExpandReplyBranch(thread, messageId) {
  let message = thread.messages.get(messageId);
  for (let depth = 0; message?.parentId && depth < thread.maxReplyDepth; depth++) {
    message = thread.messages.get(message.parentId);
  }
  if (message?.kind === "comment" && message.id !== messageId) thread.expandedBranches.add(message.id);
}

function toggleTeamStreamReplyBranch(id) {
  const { state, thread } = _teamStreamOpenThread();
  if (thread?.messages.get(id)?.kind !== "comment") return;
  if (!thread.expandedBranches.delete(id)) thread.expandedBranches.add(id);
  _teamStreamRender(state);
}

function _teamStreamThreadRows(thread, list, playOptions, compose) {
  const toRead = new Map([...thread.messages, ...thread.pending]);
  const ordered = Array.from(toRead.values()).sort((a, b) => _teamStreamNewestFirst(b, a));
  const branches = new Map();
  for (const message of ordered) {
    if (!message.parentId) continue;
    if (!branches.has(message.parentId)) branches.set(message.parentId, []);
    branches.get(message.parentId).push(message);
  }
  const visible = [];
  function visit(entries, message, depth, parent, railDepths) {
    entries.push({ message, depth, parent, railDepths });
    const replies = branches.get(message.id) || [];
    for (const [index, reply] of replies.entries()) {
      // After two visual levels, the reply label keeps naming the parent.
      const childRailDepths = depth < 2 && index < replies.length - 1 ? [...railDepths, depth] : railDepths;
      visit(entries, reply, depth + 1, message, childRailDepths);
    }
  }
  for (const root of ordered) {
    if (root.parentId) continue;
    const branch = [];
    visit(branch, root, 0, null, []);
    // Keep questions and private review or sending receipts visible.
    const foldable = root.kind === "comment" && branch.length >= 4 &&
      branch.every(({ message }) => !message.delivery && message.moderationStatus === "approved");
    if (!foldable) {
      if (root.kind === "comment") thread.expandedBranches.add(root.id);
      visible.push(...branch);
      continue;
    }
    const expanded = thread.expandedBranches.has(root.id);
    branch[0].fold = { count: branch.length - 1, expanded };
    visible.push(...(expanded ? branch : branch.slice(0, 1)));
  }
  // Leave the live composer mounted while reconciling its neighboring messages.
  const old = new Map(Array.from(list.children).filter((element) => element !== compose)
    .map((element) => [element.dataset.teamStreamMessage, element]));
  let cursor = list.firstElementChild;
  for (const entry of visible) {
    const { message } = entry;
    if (cursor === compose) cursor = compose.nextElementSibling;
    let row = old.get(message.id);
    const html = _teamStreamThreadMessageHtml(thread, entry, playOptions, branches.get(message.id) || []);
    if (!row || row._teamStreamMessageHtml !== html) {
      const active = row?.contains(document.activeElement) ? document.activeElement : null;
      const template = document.createElement("template");
      template.innerHTML = html;
      const update = template.content.firstElementChild;
      update._teamStreamMessageHtml = html;
      row?.replaceWith(update);
      if (row === cursor) cursor = update;
      row = update;
      if (active) {
        const replacement = Array.from(row.querySelectorAll("button")).find((button) =>
          button.dataset.action === active.dataset.action && button.dataset.arg === active.dataset.arg);
        const target = replacement?.disabled ? row : replacement || row;
        target.focus({ preventScroll: true });
      }
    }
    if (row !== cursor) list.insertBefore(row, cursor);
    old.delete(message.id);
    cursor = row.nextElementSibling;
  }
  for (const row of old.values()) row.remove();
  return visible.length;
}

function _teamStreamThreadViewportTop(scroller) {
  if (scroller !== document.scrollingElement) return scroller?.getBoundingClientRect().top || 0;
  const header = document.querySelector(".app-header")?.getBoundingClientRect();
  const tabs = document.querySelector(".tabs")?.getBoundingClientRect();
  const headerBottom = Math.max(0, header?.bottom || 0);
  const topTabs = tabs?.height > 0 && tabs.top <= headerBottom + 4;
  return topTabs ? Math.max(headerBottom, tabs.bottom) : headerBottom;
}

function _teamStreamThreadScroll(element) {
  const scroller = _teamStreamScrollOwner(element);
  if (scroller) scroller.scrollTop += element.getBoundingClientRect().top - _teamStreamThreadViewportTop(scroller) - 16;
}

function _teamStreamRevealControl(element) {
  const scroller = _teamStreamScrollOwner(element.parentElement);
  if (!scroller) return;
  const viewport = window.visualViewport;
  // Safari can pan the document for the keyboard and report that pan in offsetTop.
  const viewportTop = Number.isFinite(viewport?.pageTop)
    ? Math.max(0, viewport.pageTop - window.scrollY) : (viewport?.offsetTop || 0);
  const nav = document.getElementById("mobilePrimaryNav");
  const tools = document.getElementById("quickToolsFab")?.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const top = Math.max(viewportTop, _teamStreamThreadViewportTop(scroller)) + 8;
  const toolsTop = tools?.height && tools.top > top && tools.left < rect.right && tools.right > rect.left ? tools.top : Infinity;
  const navTop = nav?.getBoundingClientRect().top;
  const bottom = Math.min(viewportTop + (viewport?.height || window.innerHeight), toolsTop,
    scroller === document.scrollingElement ? Infinity : scroller.getBoundingClientRect().bottom,
    nav?.getClientRects().length && navTop > top ? navTop : Infinity) - 8;
  if (rect.top < top) scroller.scrollTop += rect.top - top;
  else if (rect.bottom > bottom && bottom > top) scroller.scrollTop += Math.min(rect.bottom - bottom, rect.top - top);
}

function _teamStreamWireThread(state, region, thread, post) {
  region._teamStreamThreadListeners?.abort();
  region._teamStreamTutorialPicker?.dispose();
  region._teamStreamThreadListeners = new AbortController();
  const events = { signal: region._teamStreamThreadListeners.signal };
  const text = region.querySelector("[data-team-stream-message-text]");
  const play = region.querySelector("[data-team-stream-question-play]");
  const submit = region.querySelector('[data-action="submitTeamStreamMessage"]');
  const newline = region.querySelector('[data-action="insertTeamStreamThreadNewline"]');
  const touch = window.matchMedia("(pointer: coarse)");
  const syncEnter = () => {
    text.setAttribute("enterkeyhint", touch.matches ? "send" : "enter");
    newline.hidden = !touch.matches;
    submit.setAttribute("aria-keyshortcuts", touch.matches ? "Enter" : "Control+Enter Meta+Enter");
  };
  syncEnter();
  touch.addEventListener("change", syncEnter, events);
  newline.addEventListener("mousedown", (event) => {
    if (document.activeElement === text) event.preventDefault();
  }, events);
  let revealFrame = 0;
  const revealInput = () => {
    if (revealFrame || document.activeElement !== text) return;
    revealFrame = requestAnimationFrame(() => {
      revealFrame = 0;
      if (!events.signal.aborted && document.activeElement === text && text.getClientRects().length &&
          (window.visualViewport?.scale ?? 1) < 1.05) _teamStreamRevealControl(text);
    });
  };
  text.addEventListener("focus", revealInput, events);
  window.visualViewport?.addEventListener("resize", revealInput, events);
  window.visualViewport?.addEventListener("scroll", revealInput, events);
  const tutorialContainer = region.querySelector("[data-team-stream-thread-tutorials]");
  const picker = _teamStreamTutorialPicker(tutorialContainer, {
    id: "teamStreamReplyTutorialPicker",
    getSeason: () => state.seasonId,
    isActive: () => region.isConnected && !region.hidden && _teamStreamBoardVisible() && _teamStreamIsCurrent(state) &&
      region._teamStreamThread === thread && _teamStreamCanAttachThreadTutorials(thread),
    onCatalog: ({ releaseRevision }) => {
      const key = _teamStreamComposeKey(thread.compose);
      const selected = thread.tutorialDrafts.get(key);
      if (selected && releaseRevision && selected.releaseRevision !== releaseRevision) {
        _teamStreamSetThreadTutorials(thread, key, selected.items, releaseRevision);
      }
    },
    onChange: (items, releaseRevision) => {
      const key = _teamStreamComposeKey(thread.compose);
      const revision = releaseRevision || thread.tutorialDrafts.get(key)?.releaseRevision;
      if (!key || (items.length && !revision) || !_teamStreamCanAttachThreadTutorials(thread)) return false;
      _teamStreamSetThreadTutorials(thread, key, items, revision);
      picker.update(items);
      return true;
    },
    onReveal: _teamStreamRevealControl,
  });
  region._teamStreamTutorialPicker = picker;
  text.setAttribute("aria-controls", "teamStreamThreadMentions");
  text.setAttribute("aria-autocomplete", "list");
  const refreshMention = () => _teamStreamSearchThreadMentions(state, region, thread, _teamStreamPost(state, post.id) || post);
  let composing = false;
  text.addEventListener("input", (event) => {
    const key = _teamStreamComposeKey(thread.compose);
    if (!key) return;
    _teamStreamChangeThreadText(thread, key, text.value);
    _teamStreamRenderThreadTags(thread, region, key);
    if (touch.matches) revealInput();
    if (event.isComposing) _teamStreamCloseThreadMentions(thread, region);
    else refreshMention();
  }, events);
  text.addEventListener("compositionstart", () => { composing = true; }, events);
  text.addEventListener("compositionend", () => {
    composing = false;
    refreshMention();
  }, events);
  text.addEventListener("click", refreshMention, events);
  text.addEventListener("keyup", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) refreshMention();
  }, events);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Escape") _teamStreamCloseThreadMentions(thread, region);
    if (event.key !== "Enter" || event.defaultPrevented || composing || event.isComposing ||
        event.keyCode === 229 || event.repeat) return;
    if (event.shiftKey || event.altKey) {
      if (touch.matches) {
        event.preventDefault();
        insertTeamStreamThreadNewline();
      }
      return;
    }
    if (thread.mentionToken || submit.disabled) return;
    if (!touch.matches && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    submit.click();
  }, events);
  // Some soft keyboards deliver the editing action without a usable keydown.
  text.addEventListener("beforeinput", (event) => {
    if (!touch.matches || !event.cancelable || event.defaultPrevented || composing || event.isComposing ||
        thread.mentionToken || submit.disabled || !["insertLineBreak", "insertParagraph"].includes(event.inputType)) return;
    event.preventDefault();
    submit.click();
  }, events);
  play.addEventListener("change", () => {
    thread.playId = play.value;
    _teamStreamSaveThreadDraft(thread);
  }, events);
}

function _teamStreamChangeThreadText(thread, key, body, tag = null) {
  const { tags: previous = [], review } = thread.tagDrafts.get(key) || {};
  const tags = _teamStreamShiftMentions(thread.drafts.get(key) || "", body, previous);
  if (tag) tags.push(tag);
  tags.sort((a, b) => a.start - b.start);
  if (body) thread.drafts.set(key, body);
  else thread.drafts.delete(key);
  _teamStreamSetThreadTags(thread, key, tags, review);
}

function _teamStreamSetThreadTags(thread, key, tags, review = false) {
  if (tags.length) thread.tagDrafts.set(key, { tags, review });
  else thread.tagDrafts.delete(key);
  _teamStreamSaveThreadDraft(thread);
}

function _teamStreamThreadNeedsTagReview(thread, key) {
  const draft = thread.tagDrafts.get(key);
  return Boolean(draft?.tags.length && (draft.review || _teamStreamTagsNeedReview(draft.tags)));
}

function _teamStreamThreadMentionToken(thread, text, key) {
  const tags = thread.tagDrafts.get(key)?.tags || [];
  const canTag = thread.canTag && tags.length < TEAM_STREAM_TAG_LIMIT;
  return key && (canTag || thread.compose.kind === "question") ? _teamStreamMentionToken(text, tags, canTag ? "@#" : "@") : null;
}

function _teamStreamSearchThreadMentions(state, region, thread, post) {
  const text = region.querySelector("[data-team-stream-message-text]");
  const key = _teamStreamComposeKey(thread.compose);
  const token = _teamStreamThreadMentionToken(thread, text, key);
  const tagRoom = thread.canTag && (thread.tagDrafts.get(key)?.tags.length || 0) < TEAM_STREAM_TAG_LIMIT;
  const plans = token?.marker === "@" && thread.compose?.kind === "question" ? Array.from(_teamStreamThreadPlays(post)) : [];
  const plays = plans.filter(([, label]) => label.toLowerCase().includes(token.query.trim().toLowerCase())).slice(0, 5)
    .map(([id, label]) => ({ id, label, kind: "play" }));
  thread.mentionToken = token;
  thread.mentionChoices = plays;
  thread.mentionStatus = token && tagRoom ? "Loading roster suggestions…" : "";
  _teamStreamRenderThreadMentions(thread, region);
  if (!token || !tagRoom) return;
  void _teamStreamTagDirectory(state.seasonId).catch(() => null).then((data) => {
    if (!_teamStreamIsCurrent(state) || !_teamStreamBoardVisible() || (state.detailId || state.inlineThread?.postId) !== thread.postId ||
        !region.isConnected || thread.mentionToken !== token || _teamStreamComposeKey(thread.compose) !== key) return;
    const tags = data ? _teamStreamTagChoices(data, token) : [];
    thread.mentionChoices = [...tags, ...plays];
    thread.mentionStatus = thread.mentionChoices.length ? "" : !data ? "Couldn’t load roster suggestions. Try again."
      : token.marker === "#" ? "No roster groups match." : "No players or plays match.";
    _teamStreamRenderThreadMentions(thread, region);
  });
}

function _teamStreamCloseThreadMentions(thread, region) {
  thread.mentionToken = null;
  thread.mentionChoices = [];
  thread.mentionStatus = "";
  _teamStreamRenderThreadMentions(thread, region);
}

function _teamStreamRenderThreadMentions(thread, region) {
  const suggestions = region.querySelector("[data-team-stream-thread-mentions]");
  const status = thread.mentionStatus ? `<p class="team-stream-status" role="status">${escapeHtml(thread.mentionStatus)}</p>` : "";
  const choices = thread.mentionChoices.map((choice, index) => {
    if (choice.kind === "play") return `<button type="button" class="btn btn-secondary" data-action="selectTeamStreamQuestionMention" data-arg="${escapeAttr(choice.id)}">${escapeHtml(choice.label)}</button>`;
    const members = _teamStreamTagMemberNames(choice);
    return `<button type="button" class="btn btn-secondary team-stream-thread-tag-choice" data-action="selectTeamStreamThreadTag" data-arg="${index}">
      <strong>${escapeHtml(choice.label)}</strong> <small>${escapeHtml(_teamStreamTagDescription(choice))}</small>
      ${members ? `<small class="team-stream-tag-members">${escapeHtml(members)}</small>` : ""}</button>`;
  }).join("");
  suggestions.hidden = !status && !choices;
  suggestions.innerHTML = status + choices;
}

function _teamStreamRenderThreadTags(thread, region, key) {
  const preview = region.querySelector("[data-team-stream-thread-tags]");
  const tags = thread.tagDrafts.get(key)?.tags || [];
  const requiresReview = _teamStreamThreadNeedsTagReview(thread, key);
  const review = requiresReview && thread.canTag
    ? `<button type="button" class="btn btn-secondary" data-action="reviewTeamStreamThreadTags"${thread.tagReviewKey === key ? " disabled" : ""}>Review roster tags</button>` : "";
  const note = !thread.canTag && tags.length ? '<p class="team-stream-status">Remove the roster tags to send this message.</p>' : "";
  const html = _teamStreamTagPreviewHtml(tags, "unlinkTeamStreamThreadTag", false) + review + note;
  if (preview._teamStreamHtml !== html) {
    preview.innerHTML = html;
    preview._teamStreamHtml = html;
  }
  preview.hidden = !html;
  region.querySelector('[data-action="submitTeamStreamMessage"]').disabled = tags.length > 0 && (requiresReview || !thread.canTag);
}

function _teamStreamComposeKey(compose) {
  return compose?.parentId || compose?.kind || "";
}

const _TEAM_STREAM_COMPOSER_COPY = {
  comment: { label: "Your comment", submit: "Post comment" },
  question: { label: "Your question", submit: "Ask question" },
  answer: { label: "Your answer", submit: "Send answer" },
  reply: { label: "Your reply", submit: "Send reply" },
};

function _teamStreamCanCompose(thread, kind) {
  if (kind === "comment") return thread.canComment;
  if (kind === "question") return thread.canAsk;
  if (kind === "answer") return thread.canAnswer;
  return kind === "reply" && thread.canReply;
}

function _teamStreamCanAttachThreadTutorials(thread) {
  const kind = thread.compose?.kind;
  return Boolean(thread.canAttachTutorial && kind && kind !== "question" && _teamStreamCanCompose(thread, kind));
}

function _teamStreamSetThreadTutorials(thread, key, items, releaseRevision) {
  if (items.length) thread.tutorialDrafts.set(key, { items, releaseRevision });
  else thread.tutorialDrafts.delete(key);
  _teamStreamSaveThreadDraft(thread);
}

function _teamStreamRenderCompose(thread, panel, options, fresh, tutorialPicker) {
  const target = thread.compose;
  const parent = target?.parentId ? thread.messages.get(target.parentId) : null;
  const enabled = target && _teamStreamCanCompose(thread, target.kind) &&
    (!target.parentId || _teamStreamCanReplyTo(thread, parent, Number(parent?.depth || 0)));
  panel.hidden = !enabled;
  if (!enabled) {
    _teamStreamCloseEmojiPicker(panel);
    tutorialPicker?.update([], true);
    panel._teamStreamComposeKey = "";
    return;
  }
  const key = _teamStreamComposeKey(target);
  const text = panel.querySelector("[data-team-stream-message-text]");
  const play = panel.querySelector("[data-team-stream-question-play]");
  const copy = _TEAM_STREAM_COMPOSER_COPY[target.kind];
  const label = panel.querySelector("[data-team-stream-compose-label]");
  const submit = panel.querySelector("[data-team-stream-submit-label]");
  const replying = panel.querySelector("[data-team-stream-replying]");
  if (fresh || panel._teamStreamComposeKey !== key) {
    text.value = thread.drafts.get(key) || "";
    _teamStreamCloseThreadMentions(thread, panel);
    _teamStreamCloseEmojiPicker(panel);
    tutorialPicker?.close();
    panel._teamStreamComposeKey = key;
  }
  panel.querySelector("#teamStreamThreadTagHelp").hidden = !thread.canTag;
  const descriptions = [parent && replying.id, thread.canTag && "teamStreamThreadTagHelp"].filter(Boolean);
  if (descriptions.length) text.setAttribute("aria-describedby", descriptions.join(" "));
  else text.removeAttribute("aria-describedby");
  _teamStreamRenderThreadTags(thread, panel, key);
  const canAttach = _teamStreamCanAttachThreadTutorials(thread);
  panel.querySelector("[data-team-stream-thread-tutorials]").hidden = !canAttach;
  tutorialPicker?.update(canAttach ? thread.tutorialDrafts.get(key)?.items : [], !canAttach);
  if (label.textContent !== copy.label) label.textContent = copy.label;
  label.classList.toggle("sr-only", Boolean(parent));
  if (submit.textContent !== copy.submit) submit.textContent = copy.submit;
  replying.hidden = !parent;
  if (parent) replying.querySelector("[data-team-stream-reply-label]").textContent = `Replying to ${parent.authorName || "team member"}`;
  panel.querySelector("[data-team-stream-play-control]").hidden = target.kind !== "question" || options.size === 0;
  if (target.kind !== "question") return;
  const optionsHtml = '<option value="">No related play</option>' + Array.from(options, ([id, label]) =>
    `<option value="${escapeAttr(id)}">${escapeHtml(label)}</option>`).join("");
  if (play._teamStreamOptionsHtml !== optionsHtml) {
    play.innerHTML = optionsHtml;
    play._teamStreamOptionsHtml = optionsHtml;
  }
  const playId = options.has(thread.playId) ? thread.playId : "";
  if (play.value !== playId) play.value = playId;
}

function _teamStreamRenderThread(state, region, post, inline, moved) {
  const thread = post && state.threads.get(post.id);
  const list = region.querySelector("[data-team-stream-thread-messages]");
  const compose = region.querySelector("[data-team-stream-compose]");
  const status = region.querySelector("[data-team-stream-thread-status]");
  const loading = region.querySelector("[data-team-stream-thread-loading]");
  const error = region.querySelector("[data-team-stream-thread-error]");
  const retry = region.querySelector("[data-team-stream-thread-retry]");
  const empty = region.querySelector("[data-team-stream-thread-empty]");
  const more = region.querySelector('[data-action="loadMoreTeamStreamThread"]');
  region.hidden = !inline && !thread?.ready;
  region.querySelector('[data-action="closeInlineTeamStreamThread"]').hidden = !inline;
  loading.hidden = !inline || Boolean(thread?.ready || inline.error);
  const errorText = inline?.error || "";
  if (error.textContent !== errorText) error.textContent = errorText;
  error.hidden = retry.hidden = !errorText;
  if (!thread?.ready) {
    region._teamStreamThreadListeners?.abort();
    region._teamStreamTutorialPicker?.dispose();
    region._teamStreamTutorialPicker = null;
    region._teamStreamThread = null;
    list.hidden = compose.hidden = empty.hidden = more.hidden = status.hidden = true;
    return;
  }
  list.hidden = false;
  const scroller = _teamStreamScrollOwner(region);
  const fresh = region._teamStreamThread !== thread;
  const top = _teamStreamThreadViewportTop(scroller);
  const active = document.activeElement;
  const activeCompose = compose.contains(active) && compose._teamStreamComposeKey === _teamStreamComposeKey(thread.compose) &&
    active.getBoundingClientRect().bottom > top;
  const anchor = !fresh && !moved && scroller?.scrollTop > 0 && (activeCompose ? active :
    Array.from(list.children).find((row) => row !== compose && row.getBoundingClientRect().bottom > top));
  const anchorTop = anchor && anchor.getBoundingClientRect().top;
  if (fresh) {
    region._teamStreamThread = thread;
    region.dataset.postId = post.id;
    _teamStreamWireThread(state, region, thread, post);
  }
  const options = _teamStreamThreadPlays(post);
  _teamStreamRenderCompose(thread, compose, options, fresh, region._teamStreamTutorialPicker);
  more.hidden = !thread.nextCursor;
  more.disabled = thread.loadingOlder;
  const count = _teamStreamThreadRows(thread, list, options, compose);
  const parentId = thread.compose?.parentId;
  const parent = parentId && !compose.hidden && list.querySelector(`[data-team-stream-message="${CSS.escape(parentId)}"]`);
  if (parent) {
    if (parent.nextElementSibling !== compose) parent.after(compose);
  } else {
    if (parentId) compose.hidden = true;
    if (compose.parentElement !== region) region.insertBefore(compose, list);
  }
  empty.hidden = count > 0;
  if (status.textContent !== thread.status) status.textContent = thread.status;
  status.hidden = !thread.status;
  if (anchor) {
    const replacement = anchor.isConnected ? anchor : Array.from(list.children).find((row) =>
      row.dataset.teamStreamMessage === anchor.dataset.teamStreamMessage);
    if (replacement) scroller.scrollTop += replacement.getBoundingClientRect().top - anchorTop;
  }
}

async function openTeamStreamThread(postId, trigger) {
  const state = _teamStreamState();
  if (!state) return false;
  if (_teamStreamBoardVisible() && !state.detailId && trigger?.closest("[data-team-stream-posts]") &&
      _teamStreamPost(state, postId)) return _teamStreamOpenInline(state, postId, trigger);
  const alreadyOpen = _teamStream?.detailId === postId && _teamStream.threads.get(postId)?.ready &&
    _teamStreamBoardVisible() && _teamStreamIsCurrent(_teamStream);
  if (!alreadyOpen && !(await openTeamStreamPost(postId, trigger))) return false;
  return _teamStreamFocusConversation(postId, trigger?.dataset.compose);
}

function _teamStreamFocusConversation(postId, kind) {
  const { state, thread, region } = _teamStreamOpenThread();
  if (thread?.postId !== postId) return false;
  if (kind && _teamStreamCanCompose(thread, kind)) {
    _teamStreamStartCompose(state, thread, region, { kind });
    return true;
  }
  if (thread.compose) {
    thread.compose = null;
    _teamStreamRender(state);
  }
  const title = document.getElementById("teamStreamThreadTitle");
  if (!title?.getClientRects().length) return false;
  _teamStreamRevealControl(title);
  title.focus({ preventScroll: true });
  return true;
}

function _teamStreamOpenInline(state, postId, trigger) {
  const current = state.inlineThread;
  const kind = trigger.dataset.compose;
  if (current?.postId === postId) {
    if (!kind) return closeInlineTeamStreamThread();
    current.kind = kind;
    current.trigger = trigger;
    if (_teamStreamFocusConversation(postId, kind)) return true;
    if (state.detailRequest) {
      trigger.focus({ preventScroll: true });
      return true;
    }
    return retryInlineTeamStreamThread();
  }

  // The thread read now owns the active season. No view or scroll reset is needed.
  state.load?.controller.abort();
  state.load = null;
  state.detailRequest?.abort();
  state.detailRequest = null;
  state.inlineThread = { postId, kind, trigger, error: "" };
  const inline = state.inlineThread;
  const scroller = _teamStreamScrollOwner(trigger);
  const top = trigger.getBoundingClientRect().top;
  // Mount the thread synchronously, keeping the clicked card in place if
  // expanding it closes a conversation above it.
  const read = _teamStreamLoadDetail(state, postId);
  if (trigger.isConnected) {
    if (scroller) scroller.scrollTop += trigger.getBoundingClientRect().top - top;
    trigger.focus({ preventScroll: true });
  }
  if (_teamStreamFocusConversation(postId, kind)) return true;
  return _teamStreamFocusAfterInlineRead(state, inline, read);
}

async function _teamStreamFocusAfterInlineRead(state, inline, read, waitingFocus = document.activeElement) {
  if (!await read || !_teamStreamIsCurrent(state) || state.inlineThread !== inline || state.detailId) return false;
  const focused = document.activeElement;
  // Preserve another control's focus if the reader moved on while the thread loaded.
  if (hasBlockingAppLayer() || (focused !== waitingFocus && focused !== inline.trigger)) return true;
  return _teamStreamFocusConversation(inline.postId, inline.kind);
}

function retryInlineTeamStreamThread() {
  const state = _teamStreamState();
  const inline = state?.inlineThread;
  if (!inline || state.detailId || state.detailRequest || !_teamStreamBoardVisible()) return false;
  // Retry hides during the read. Move focus before WebKit blurs the hidden button.
  const focused = document.activeElement;
  if (focused?.matches("[data-team-stream-thread-retry]")) {
    focusLayerElement(focused.closest("[data-team-stream-thread]")?.querySelector('[data-action="closeInlineTeamStreamThread"]'));
  }
  return _teamStreamFocusAfterInlineRead(state, inline, _teamStreamLoadDetail(state, inline.postId));
}

function closeInlineTeamStreamThread() {
  const state = _teamStreamState();
  const inline = state?.inlineThread;
  if (!inline || state.detailId || !_teamStreamBoardVisible()) return false;
  const card = document.querySelector(`#teamStreamBody [data-team-stream-posts] [data-team-stream-post="${CSS.escape(inline.postId)}"]`);
  const buttons = card?.firstElementChild.querySelectorAll('[data-action="openTeamStreamThread"]');
  const target = inline.trigger?.isConnected ? inline.trigger : Array.from(buttons || []).find((button) =>
    button.dataset.compose === inline.kind && !button.hidden);
  state.detailRequest?.abort();
  state.detailRequest = null;
  const thread = state.threads.get(inline.postId);
  if (thread) thread.compose = null;
  state.inlineThread = null;
  _teamStreamRender(state);
  if (target?.getClientRects().length) {
    _teamStreamRevealControl(target);
    target.focus({ preventScroll: true });
  }
  return true;
}

async function openTeamStreamThreadMessage(postId, messageId, { isCurrent = () => true, trigger = null } = {}) {
  if (!messageId || !isCurrent()) return false;
  const opened = await openTeamStreamPost(postId, trigger, { messageId, isCurrent });
  if (!opened || !isCurrent() || _teamStream?.detailId !== postId || !_teamStreamBoardVisible() || !_teamStreamIsCurrent(_teamStream)) return false;
  const thread = _teamStream.threads.get(postId);
  if (!thread?.messages.has(messageId)) return false;
  const article = document.querySelector(`#teamStreamBody [data-team-stream-message="${CSS.escape(messageId)}"]`);
  if (!article?.getClientRects().length) return false;
  _teamStreamThreadScroll(article);
  article.focus({ preventScroll: true });
  return true;
}

function _teamStreamOpenThread() {
  const state = _teamStreamState();
  const thread = state?.threads.get(state.detailId || state.inlineThread?.postId);
  const region = document.querySelector("#teamStreamBody [data-team-stream-thread]");
  if (!thread?.ready || !_teamStreamBoardVisible() || region?.hidden || region?.dataset.postId !== thread.postId) return {};
  return { state, thread, region };
}

async function loadMoreTeamStreamThread() {
  const { state, thread } = _teamStreamOpenThread();
  if (!thread?.nextCursor || thread.loadingOlder || state.detailRequest) return;
  thread.status = "";
  thread.loadingOlder = true;
  _teamStreamRender(state);
  try {
    await _teamStreamLoadDetail(state, thread.postId, { before: thread.nextCursor });
  } finally {
    thread.loadingOlder = false;
    _teamStreamRender(state);
  }
}

function selectTeamStreamQuestionMention(playId) {
  const { state, thread, region } = _teamStreamOpenThread();
  if (!thread?.canAsk || thread.compose?.kind !== "question") return;
  const text = region.querySelector("[data-team-stream-message-text]");
  const play = _teamStreamThreadPlays(_teamStreamPost(state, thread.postId)).get(playId);
  const token = _teamStreamThreadMentionToken(thread, text, "question");
  if (!play || token?.marker !== "@" || !_teamStreamSameToken(token, thread.mentionToken)) return;
  const next = _teamStreamInsertMention(text, token, { kind: "play", id: playId, label: play }, TEAM_STREAM_MESSAGE_LIMIT);
  if (!next) {
    showToast("Shorten the question to add that play.", { type: "info" });
    return;
  }
  thread.playId = playId;
  _teamStreamChangeThreadText(thread, "question", next.body);
  text.value = next.body;
  _teamStreamCloseThreadMentions(thread, region);
  _teamStreamRender(state);
  text.focus({ preventScroll: true });
  text.setSelectionRange(next.caret, next.caret);
}

function selectTeamStreamThreadTag(value) {
  const { thread, region } = _teamStreamOpenThread();
  if (!thread?.canTag || !thread.compose) return;
  const key = _teamStreamComposeKey(thread.compose);
  const text = region.querySelector("[data-team-stream-message-text]");
  const token = _teamStreamThreadMentionToken(thread, text, key);
  const choice = thread.mentionChoices[Number(value)];
  if (!choice || choice.kind === "play" || !_teamStreamSameToken(token, thread.mentionToken)) return;
  const next = _teamStreamInsertMention(text, token, choice, TEAM_STREAM_MESSAGE_LIMIT);
  if (!next) {
    showToast("Shorten the message to add this tag.", { type: "info" });
    return;
  }
  _teamStreamChangeThreadText(thread, key, next.body, next.binding);
  text.value = next.body;
  _teamStreamCloseThreadMentions(thread, region);
  _teamStreamRenderThreadTags(thread, region, key);
  text.focus({ preventScroll: true });
  text.setSelectionRange(next.caret, next.caret);
}

function unlinkTeamStreamThreadTag(start) {
  const { thread, region } = _teamStreamOpenThread();
  const key = _teamStreamComposeKey(thread?.compose);
  const draft = thread?.tagDrafts.get(key);
  if (!draft) return;
  _teamStreamSetThreadTags(thread, key, draft.tags.filter((tag) => tag.start !== Number(start)), draft.review);
  _teamStreamCloseThreadMentions(thread, region);
  _teamStreamRenderThreadTags(thread, region, key);
  region.querySelector("[data-team-stream-message-text]").focus({ preventScroll: true });
}

async function reviewTeamStreamThreadTags() {
  const { state, thread, region } = _teamStreamOpenThread();
  const key = _teamStreamComposeKey(thread?.compose);
  if (!thread?.canTag || thread.tagReviewKey || !_teamStreamThreadNeedsTagReview(thread, key)) return;
  const { tags } = thread.tagDrafts.get(key);
  const text = region.querySelector("[data-team-stream-message-text]");
  const body = text.value;
  const controller = new AbortController();
  const current = () => _teamStreamIsCurrent(state) && _teamStreamOpenThread().thread === thread && _teamStreamComposeKey(thread.compose) === key;
  const abort = () => controller.abort();
  const signal = region._teamStreamThreadListeners.signal;
  signal.addEventListener("abort", abort, { once: true });
  thread.tagReviewKey = key;
  _teamStreamInvalidateTagDirectory(state);
  _teamStreamCloseThreadMentions(thread, region);
  _teamStreamRenderThreadTags(thread, region, key);
  try {
    const data = await _teamStreamReadTags(state.seasonId, { selected: _teamStreamSelectedTags(tags) }, controller);
    if (!current() || text.value !== body || thread.tagDrafts.get(key)?.tags !== tags) return;
    const refreshed = _teamStreamRefreshTags(body, [], tags, data);
    if (refreshed.body.length > TEAM_STREAM_MESSAGE_LIMIT) throw new Error("Shorten your message to refresh its tags.");
    thread.drafts.set(key, refreshed.body);
    _teamStreamSetThreadTags(thread, key, refreshed.tags);
    text.value = refreshed.body;
    thread.status = refreshed.tags.length < tags.length ? "Some tags are unavailable. Their text was kept." : "Roster tags updated. Review the recipients before sending.";
    text.focus({ preventScroll: true });
  } catch (error) {
    if (current()) thread.status = error.message || "Couldn’t refresh roster tags.";
  } finally {
    signal.removeEventListener("abort", abort);
    thread.tagReviewKey = "";
    if (current()) _teamStreamRender(state);
  }
}

function _teamStreamStartCompose(state, thread, region, target) {
  thread.compose = target;
  _teamStreamRender(state);
  const compose = region.querySelector("[data-team-stream-compose]");
  const input = compose.querySelector("[data-team-stream-message-text]");
  _teamStreamRevealControl(compose);
  input.focus({ preventScroll: true });
}

function startTeamStreamReply(parentId) {
  const { state, thread, region } = _teamStreamOpenThread();
  const parent = thread?.messages.get(parentId);
  if (!thread || !_teamStreamCanReplyTo(thread, parent, Number(parent?.depth || 0))) return;
  _teamStreamStartCompose(state, thread, region, { kind: _teamStreamReplyKind(parent), parentId });
}

function cancelTeamStreamMessage() {
  const { state, thread, region } = _teamStreamOpenThread();
  if (!thread?.compose) return;
  const { kind, parentId } = thread.compose;
  const target = parentId
    ? region.querySelector(`[data-action="startTeamStreamReply"][data-arg="${CSS.escape(parentId)}"]`)
    : region.parentElement.querySelector(`[data-action="openTeamStreamThread"][data-compose="${CSS.escape(kind)}"]`);
  thread.compose = null;
  _teamStreamRender(state);
  if (target) {
    _teamStreamRevealControl(target);
    target.focus({ preventScroll: true });
  } else {
    region.querySelector("h3")?.focus({ preventScroll: true });
  }
}

function insertTeamStreamThreadNewline() {
  const { thread, region } = _teamStreamOpenThread();
  if (!thread?.compose) return;
  const text = region.querySelector("[data-team-stream-message-text]");
  const { selectionStart: start, selectionEnd: end } = text;
  if (text.value.length - (end - start) >= TEAM_STREAM_MESSAGE_LIMIT) return;
  text.setRangeText("\n", start, end, "end");
  text.dispatchEvent(new Event("input", { bubbles: true }));
  text.focus({ preventScroll: true });
}

function submitTeamStreamMessage() {
  const { state, thread, region } = _teamStreamOpenThread();
  const target = thread?.compose;
  if (!target || !_teamStreamCanCompose(thread, target.kind)) return;
  const { kind, parentId } = target;
  const text = region.querySelector("[data-team-stream-message-text]");
  const body = text.value.trim();
  const key = _teamStreamComposeKey(target);
  const attachmentDraft = _teamStreamCanAttachThreadTutorials(thread) ? thread.tutorialDrafts.get(key) : null;
  const tutorials = attachmentDraft?.items || [];
  if (!body && !tutorials.length) {
    text.focus({ preventScroll: true });
    return;
  }
  const tags = thread.tagDrafts.get(key)?.tags || [];
  if (tags.length && (!thread.canTag || _teamStreamThreadNeedsTagReview(thread, key))) return;
  const offset = text.value.length - text.value.trimStart().length;
  const adjusted = tags.map((tag) => ({ ...tag, start: tag.start - offset, end: tag.end - offset }));
  const playId = kind === "question" ? region.querySelector("[data-team-stream-question-play]").value : "";
  thread.drafts.delete(key);
  thread.tagDrafts.delete(key);
  thread.tutorialDrafts.delete(key);
  if (kind === "question") thread.playId = "";
  text.value = "";
  _teamStreamCloseThreadMentions(thread, region);
  _teamStreamCloseEmojiPicker(region);
  region._teamStreamTutorialPicker?.close();
  if (parentId) thread.compose = null;
  const id = _teamStreamQueueMessage(state, thread, { kind, body, playId, parentId, tags: adjusted,
    ...(tutorials.length ? { tutorials, releaseRevision: attachmentDraft.releaseRevision } : {}) });
  const row = region.querySelector(`[data-team-stream-message="${CSS.escape(id)}"]`);
  if (row) {
    _teamStreamRevealControl(row);
    row.focus({ preventScroll: true });
  }
}

function _teamStreamQueueMessage(state, thread, fields) {
  const user = getCurrentAuthUser();
  const id = crypto.randomUUID();
  thread.pending.set(id, {
    ...fields, id, postId: thread.postId, createdAt: Math.floor(Date.now() / 1000),
    authorName: user.label || user.displayName || user.username, isMine: true, delivery: "queued",
  });
  thread.status = "";
  void _teamStreamSendMessage(state, thread, id);
  return id;
}

function retryTeamStreamMessage(id) {
  const { state, thread } = _teamStreamOpenThread();
  if (!thread) return;
  return _teamStreamSendMessage(state, thread, id);
}

function editTeamStreamMessage(id) {
  const { state, thread, region } = _teamStreamOpenThread();
  const entry = thread?.pending.get(id);
  if (entry?.delivery !== "failed") return;
  const target = { kind: entry.kind, parentId: entry.parentId };
  if (!_teamStreamCanCompose(thread, target.kind) ||
      (target.parentId && thread.messages.get(target.parentId)?.moderationStatus !== "approved")) return;
  const key = _teamStreamComposeKey(target);
  if (thread.drafts.get(key)?.trim() || thread.tutorialDrafts.has(key)) {
    showToast("Finish your current draft before editing this message.", { type: "info" });
    return;
  }
  thread.drafts.set(key, entry.body);
  if (entry.kind === "question") thread.playId = entry.playId || "";
  thread.pending.delete(id);
  if (entry.tagReview) thread.status = "Review roster tags before sending again.";
  if (entry.tutorialReview) thread.status = "Open the tutorial picker to review the attached videos before resending.";
  if (entry.tutorials?.length) _teamStreamSetThreadTutorials(thread, key, entry.tutorials, entry.releaseRevision);
  _teamStreamSetThreadTags(thread, key, entry.tags || [], entry.tagReview);
  region.querySelector("[data-team-stream-compose]")._teamStreamComposeKey = "";
  _teamStreamStartCompose(state, thread, region, target);
}

async function _teamStreamSendMessage(state, thread, id) {
  const entry = thread.pending.get(id);
  if (!entry || !["retry", "queued"].includes(entry.delivery)) return;
  if (navigator.onLine === false) {
    entry.delivery = "queued";
    entry.deliveryError = "";
    _teamStreamSaveThreadDraft(thread);
    _teamStreamRender(state);
    return;
  }
  const { kind, postId, body, playId, parentId, tags = [], tutorials = [], releaseRevision } = entry;
  if (!_teamStreamCanCompose(thread, kind)) return;
  entry.delivery = "sending";
  entry.deliveryError = "";
  _teamStreamSaveThreadDraft(thread);
  _teamStreamRender(state);
  const seasonId = state.seasonId;
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.threads.get(postId) === thread;
  try {
    const result = await _teamStreamFeedbackWrite(state, seasonId, { action: kind, postId, id, body,
      ...(playId ? { playId } : {}), ...(parentId ? { parentId } : {}), ..._teamStreamTagPayload(tags),
      ...(tutorials.length ? { tutorials: _teamStreamTutorialRefs(tutorials), releaseRevision } : {}) });
    if (!current()) return;
    if (result.message?.id !== id) throw new Error("Message confirmation was missing.");
    if (result.message.moderationStatus === "approved") thread.sent.add(id);
    _teamStreamSetFeedback(state, postId, result.feedback);
    _teamStreamAcceptMessage(thread, { ...result.message, displayWarning: result.moderation?.displayWarning }, ++state.version);
    thread.pending.delete(id);
  } catch (error) {
    if (!current() || !thread.pending.has(id)) return;
    const rejected = error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
    entry.delivery = rejected ? "failed" : "retry";
    entry.tagReview = ["stream_tags_changed", "stream_invalid_tag"].includes(error.code);
    entry.tutorialReview = tutorials.length > 0 && ["stream_release_changed", "stream_invalid_tutorial"].includes(error.code);
    if (entry.tagReview) _teamStreamInvalidateTagDirectory(state);
    entry.deliveryError = rejected ? error.message : "Couldn’t confirm the send. Retry when you’re connected.";
  } finally {
    if (current()) {
      _teamStreamSaveThreadDraft(thread);
      _teamStreamRender(state);
    }
  }
}

function _teamStreamAcceptMessage(thread, message, version) {
  thread.messages.set(message.id, message);
  thread.writes.set(message.id, version);
  const parent = thread.messages.get(message.parentId);
  // If exactly one message is ours, the approved direct reply is from a
  // different author and the question can show Answered immediately.
  if (message.moderationStatus === "approved" && parent?.kind === "question" &&
      Boolean(message.isMine) !== Boolean(parent.isMine) && !parent.hasAnswers) {
    thread.messages.set(parent.id, { ...parent, hasAnswers: true });
    thread.writes.set(parent.id, version);
  }
}

function _teamStreamSendQueued(state, thread) {
  for (const entry of thread.pending.values()) {
    if (entry.delivery === "queued") void _teamStreamSendMessage(state, thread, entry.id);
  }
}

async function acknowledgeTeamStreamQuestion(arg) {
  const { state, thread } = _teamStreamOpenThread();
  const [id, replyId] = String(arg || "").split(":");
  const question = thread?.messages.get(id);
  if (question?.kind !== "question" || question.moderationStatus !== "approved" || !question.isMine ||
      !question.hasAnswers || question.understoodAt || thread.confirm.has(id) ||
      !_teamStreamIsAnswerTo(thread.messages.get(replyId), id)) return;
  if (navigator.onLine === false) {
    showToast("Reconnect to confirm you understand.", { type: "info" });
    return;
  }
  const { seasonId } = state;
  const { postId } = thread;
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.threads.get(postId) === thread;
  thread.confirm.add(id);
  _teamStreamRender(state);
  try {
    const result = await _teamStreamFeedbackWrite(state, seasonId, { action: "acknowledge", postId, id, replyId });
    if (!current()) return;
    if (result.message?.id !== id || !result.message.understoodAt) throw new Error("Question acknowledgment was missing.");
    _teamStreamAcceptMessage(thread, result.message, ++state.version);
  } catch (error) {
    if (current()) showToast(error.status ? error.message : "Couldn’t confirm you understand. Try again.", { type: "warning" });
  } finally {
    if (current()) {
      thread.confirm.delete(id);
      _teamStreamRender(state);
    }
  }
}

async function reviewTeamStreamMessage(arg) {
  const { state, thread } = _teamStreamOpenThread();
  const [decision, id] = String(arg || "").split(":");
  const postId = thread?.postId;
  const message = thread?.messages.get(id);
  if (!thread?.canModerate || thread.review.has(id) || !["approve", "reject"].includes(decision) ||
      !["pending_review", "blocked"].includes(message?.moderationStatus)) return;
  const seasonId = state.seasonId;
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.threads.get(postId) === thread;
  thread.review.add(id);
  _teamStreamRender(state);
  try {
    const result = await _teamStreamFeedbackWrite(state, seasonId, { action: "moderate", postId, id, decision });
    if (!current()) return;
    if (result.message?.id !== id) throw new Error("Review confirmation was missing.");
    _teamStreamSetFeedback(state, postId, result.feedback);
    _teamStreamAcceptMessage(thread, result.message, ++state.version);
    void _discCheckModerationQueue();
  } catch (error) {
    if (current()) showToast(error.status ? error.message : "Couldn’t review this message. Try again.", { type: "warning" });
  } finally {
    if (current()) {
      thread.review.delete(id);
      _teamStreamRender(state);
    }
  }
}

window.addEventListener("online", () => {
  const state = _teamStream;
  if (!state?.seasonVerified || !_teamStreamIsCurrent(state)) return;
  for (const thread of state.threads.values()) _teamStreamSendQueued(state, thread);
});
