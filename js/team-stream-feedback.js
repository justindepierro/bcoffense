/* Scoped feedback state, optimistic reactions, and the inline Bulletin Board thread. */
const TEAM_STREAM_MESSAGE_LIMIT = 2000;

function _teamStreamReactionsHtml(id) {
  const postId = escapeAttr(id);
  return `<div class="team-stream-engagement">
    <button type="button" class="btn btn-ghost team-stream-like" data-action="toggleTeamStreamLike" data-arg="${postId}" aria-label="Like" aria-pressed="false">
      <span aria-hidden="true">👍</span> <span>Like</span><span data-team-stream-likes></span>
    </button>
    <button type="button" class="btn btn-ghost" data-action="openTeamStreamThread" data-arg="${postId}" data-compose="comment" aria-label="Comment">
      <span aria-hidden="true">💬</span> <span>Comment</span><span data-team-stream-comments></span>
    </button>
    <button type="button" class="btn btn-ghost" data-action="openTeamStreamThread" data-arg="${postId}" data-compose="question" aria-label="Ask a question">
      <span aria-hidden="true">❔</span> <span>Ask</span><span data-team-stream-questions></span>
    </button>
  </div>`;
}

function _teamStreamRenderReactions(state, card, post) {
  const button = card.querySelector('[data-action="toggleTeamStreamLike"]');
  if (!button) return;
  const feedback = post.feedback || {};
  const confirmed = feedback.liked === true;
  const liked = state.reactions.get(post.id)?.desired ?? confirmed;
  const count = Math.max(0, (Number(feedback.likeCount) || 0) + Number(liked) - Number(confirmed));
  const pressed = String(liked);
  if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
  const likes = button.querySelector("[data-team-stream-likes]");
  const countText = count ? ` · ${count}` : "";
  if (likes.textContent !== countText) likes.textContent = countText;
  const likeDescription = `${count} ${count === 1 ? "like" : "likes"}`;
  if (button.getAttribute("aria-description") !== likeDescription) button.setAttribute("aria-description", likeDescription);
  for (const [kind, total] of [["questions", feedback.questionCount], ["comments", feedback.commentCount]]) {
    const count = Number(total) || 0;
    const label = card.querySelector(`[data-team-stream-${kind}]`);
    const text = count ? ` · ${count}` : "";
    if (label && label.textContent !== text) label.textContent = text;
    const description = `${count} ${count === 1 ? kind.slice(0, -1) : kind}`;
    if (label && label.parentElement.getAttribute("aria-description") !== description) {
      label.parentElement.setAttribute("aria-description", description);
    }
  }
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
      throw Object.assign(new Error(data?.error || "Couldn’t update the board. Try again."), { status: response.status });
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
    return true;
  } catch (error) {
    if (active()) {
      showToast(error.status ? error.message : "Couldn’t confirm the pinned post. Try again.", { type: "warning" });
      refreshTeamStream();
    }
    return false;
  } finally {
    if (active()) {
      state.pinRequest = null;
      _teamStreamRender(state);
    }
  }
}

function toggleTeamStreamLike(postId) {
  const state = _teamStreamState();
  const post = state && _teamStreamPost(state, postId);
  if (!post || post.pending || !state.seasonVerified) return;
  if (navigator.onLine === false) {
    showToast("Reconnect to like this post.", { type: "info" });
    return;
  }
  const existing = state.reactions.get(postId);
  const reaction = existing || { desired: post.feedback?.liked === true };
  reaction.desired = !reaction.desired;
  state.reactions.set(postId, reaction);
  _teamStreamRender(state);
  if (!existing) void _teamStreamSendLikes(state, postId, reaction);
}

async function _teamStreamSendLikes(state, postId, reaction) {
  const seasonId = state.seasonId;
  const active = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.reactions.get(postId) === reaction;
  try {
    let liked;
    do {
      liked = reaction.desired;
      try {
        const result = await _teamStreamFeedbackWrite(state, seasonId, { action: "react", postId, liked });
        if (!active()) return;
        _teamStreamSetFeedback(state, postId, result.feedback);
      } catch (error) {
        if (!active() || liked === reaction.desired) throw error;
      }
    } while (liked !== reaction.desired);
  } catch (error) {
    if (active()) showToast(error.status ? error.message : "Couldn’t update your like. Try again.", { type: "warning" });
  } finally {
    if (active()) {
      state.reactions.delete(postId);
      _teamStreamRender(state);
    }
  }
}

function _teamStreamThreadHtml() {
  return `<section class="team-stream-thread" data-team-stream-thread aria-labelledby="teamStreamThreadTitle" hidden>
    <h3 id="teamStreamThreadTitle" tabindex="-1">Thread</h3>
    <button type="button" class="btn btn-secondary" data-action="loadMoreTeamStreamThread" hidden>Earlier messages</button>
    <div class="team-stream-thread-messages" data-team-stream-thread-messages></div>
    <p class="team-stream-status" data-team-stream-thread-empty>No comments or questions yet.</p>
    <div class="team-stream-thread-compose" data-team-stream-compose hidden>
      <p class="team-stream-thread-replying" data-team-stream-replying hidden></p>
      <label><span data-team-stream-compose-label>Your message</span>
        <textarea name="board-message" rows="3" maxlength="${TEAM_STREAM_MESSAGE_LIMIT}" data-team-stream-message-text data-auth-allow-input="true"></textarea>
      </label>
      <div class="team-stream-thread-mentions" data-team-stream-thread-mentions aria-label="Related play suggestions" hidden></div>
      <label data-team-stream-play-control hidden>Related play
        <select name="board-question-play" data-team-stream-question-play data-auth-allow-input="true"><option value="">No related play</option></select>
      </label>
      <div class="team-stream-thread-actions">
        <button type="button" class="btn btn-primary" data-action="submitTeamStreamMessage">Send</button>
        <button type="button" class="btn btn-ghost" data-action="cancelTeamStreamMessage">Cancel</button>
      </div>
    </div>
    <p class="team-stream-status" role="status" data-team-stream-thread-status></p>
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
  if (draft.body && !drafts.has("question")) drafts.set("question", String(draft.body));
  if (draft.answer && draft.parentId && !drafts.has(draft.parentId)) drafts.set(draft.parentId, String(draft.answer));
  const pending = new Map((Array.isArray(saved?.pending) ? saved.pending : [])
    .filter((entry) => entry?.id && entry.postId === postId && typeof entry.body === "string")
    .map((entry) => [entry.id, { ...entry, delivery: entry.delivery === "sending" ? "retry" : entry.delivery }]));
  const thread = {
    key, postId, pending, drafts, messages: new Map(), writes: new Map(), review: new Set(), confirm: new Set(),
    playId: String(draft.playId || ""), compose: null,
    canComment: false, canAsk: false, canAnswer: false, canReply: false, canModerate: false, ready: false,
    nextCursor: null, paged: false, loadingOlder: false, status: "",
  };
  state.threads.set(postId, thread);
  return thread;
}

function _teamStreamSaveThreadDraft(thread) {
  const { drafts, playId, pending, key } = thread;
  try {
    if (drafts.size || pending.size) {
      const draft = { messages: Object.fromEntries(drafts), playId };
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
      }
    }
  }
  let confirmed = false;
  for (const message of messages) {
    if (!(thread.writes.get(message.id) > version)) {
      thread.messages.set(message.id, message);
      thread.writes.delete(message.id);
    }
    if (thread.pending.delete(message.id)) confirmed = true;
  }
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

function _teamStreamThreadMessageHtml(thread, message, playOptions, depth, parent, replies) {
  const { id, body, delivery, moderationStatus } = message;
  const question = message.kind === "question";
  const questionState = question ? message.understoodAt ? "understood" : message.hasAnswers ? "answered" : "open" : "";
  const questionLabel = { understood: "Understood", answered: "Answered", open: "Awaiting answer" }[questionState];
  const statuses = {
    sending: "Sending…", queued: "Waiting to send", retry: "Send unconfirmed", failed: "Couldn’t send",
    pending_review: "Awaiting staff review", blocked: "Message blocked", rejected: "Removed by staff",
  };
  const status = statuses[delivery || moderationStatus] || "";
  const playId = message.playId;
  const playLabel = playOptions.get(playId) || message.playLabel;
  const play = playLabel && !delivery && moderationStatus === "approved" && playOptions.has(playId)
    ? `<button type="button" class="btn btn-ghost team-stream-context-play" ${_teamStreamStudyAttrs(thread.postId, { play: playId })}>🏈 ${escapeHtml(playLabel)}</button>`
    : playLabel ? `<span class="team-stream-context-play">${escapeHtml(playLabel)}</span>` : "";
  const actions = [];
  if (delivery === "retry" || delivery === "queued") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="retryTeamStreamMessage" data-arg="${escapeAttr(id)}">Retry</button>`);
  } else if (delivery === "failed") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="editTeamStreamMessage" data-arg="${escapeAttr(id)}">Edit message</button>`);
  }
  if (_teamStreamCanReplyTo(thread, message, depth)) {
    const label = _teamStreamReplyKind(message) === "answer" ? "Answer" : "Reply";
    actions.push(`<button type="button" class="btn btn-ghost" data-action="startTeamStreamReply" data-arg="${escapeAttr(id)}">${label}</button>`);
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
  return `<article tabindex="-1" class="team-stream-thread-message${branchClass}" data-team-stream-message="${escapeAttr(id)}"${question ? ` data-team-stream-question-state="${questionState}"` : ""}>
    <header><strong>${escapeHtml(message.authorName || "Team member")}</strong>
      ${question ? `<span class="team-stream-question-state">Question · ${questionLabel}</span>` : ""}
      ${parent ? `<span>Reply to ${escapeHtml(parent.authorName || "team member")}</span>` : ""}
      ${status ? `<span role="status">${status}</span>` : ""}</header>
    <p>${escapeHtml(body || "")}</p>${play}
    ${message.deliveryError || message.displayWarning ? `<p class="team-stream-status">${escapeHtml(message.deliveryError || message.displayWarning)}</p>` : ""}
    ${actions.length ? `<div class="team-stream-thread-actions">${actions.join("")}</div>` : ""}
  </article>`;
}

function _teamStreamThreadRows(thread, list, playOptions) {
  const toRead = new Map([...thread.messages, ...thread.pending]);
  const ordered = Array.from(toRead.values()).sort((a, b) => _teamStreamNewestFirst(b, a));
  const branches = new Map();
  for (const message of ordered) {
    if (!message.parentId) continue;
    if (!branches.has(message.parentId)) branches.set(message.parentId, []);
    branches.get(message.parentId).push(message);
  }
  const visible = [];
  function visit(message, depth, parent) {
    visible.push({ message, depth, parent });
    for (const reply of branches.get(message.id) || []) visit(reply, depth + 1, message);
  }
  for (const root of ordered) if (!root.parentId) visit(root, 0, null);
  const old = new Map(Array.from(list.children).map((element) => [element.dataset.teamStreamMessage, element]));
  let cursor = list.firstElementChild;
  for (const { message, depth, parent } of visible) {
    let row = old.get(message.id);
    const html = _teamStreamThreadMessageHtml(thread, message, playOptions, depth, parent, branches.get(message.id) || []);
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

function _teamStreamWireThread(state, region, thread, post) {
  region._teamStreamThreadListeners?.abort();
  region._teamStreamThreadListeners = new AbortController();
  const events = { signal: region._teamStreamThreadListeners.signal };
  const text = region.querySelector("[data-team-stream-message-text]");
  const play = region.querySelector("[data-team-stream-question-play]");
  const suggestions = region.querySelector("[data-team-stream-thread-mentions]");
  suggestions.hidden = true;
  suggestions.replaceChildren();
  const refreshMention = () => {
    if (thread.compose?.kind === "question") _teamStreamRenderQuestionMentions(region, text, _teamStreamPost(state, post.id) || post);
  };
  text.addEventListener("input", (event) => {
    const key = _teamStreamComposeKey(thread.compose);
    if (!key) return;
    if (text.value) thread.drafts.set(key, text.value);
    else thread.drafts.delete(key);
    _teamStreamSaveThreadDraft(thread);
    if (!event.isComposing) refreshMention();
  }, events);
  text.addEventListener("compositionend", refreshMention, events);
  text.addEventListener("click", refreshMention, events);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Escape") suggestions.hidden = true;
  }, events);
  play.addEventListener("change", () => {
    thread.playId = play.value;
    _teamStreamSaveThreadDraft(thread);
  }, events);
}

function _teamStreamQuestionMention(field) {
  const end = field.selectionStart;
  if (end !== field.selectionEnd || !end) return null;
  const start = field.value.lastIndexOf("@", end - 1);
  if (start < 0 || (start > 0 && !/[\s([{–—]/u.test(field.value[start - 1]))) return null;
  const query = field.value.slice(start + 1, end);
  if (query.length > 120 || /[\r\n@]/u.test(query) || /^\s/u.test(query)) return null;
  return { start, end, query };
}

function _teamStreamRenderQuestionMentions(region, text, post) {
  const suggestions = region.querySelector("[data-team-stream-thread-mentions]");
  const token = _teamStreamQuestionMention(text);
  const matches = token ? Array.from(_teamStreamThreadPlays(post)).filter(([, label]) =>
    label.toLowerCase().includes(token.query.toLowerCase())).slice(0, 5) : [];
  suggestions.hidden = matches.length === 0;
  suggestions.innerHTML = matches.map(([id, label]) =>
    `<button type="button" class="btn btn-secondary" data-action="selectTeamStreamQuestionMention" data-arg="${escapeAttr(id)}">${escapeHtml(label)}</button>`).join("");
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

function _teamStreamRenderCompose(thread, panel, options, fresh) {
  const target = thread.compose;
  const parent = target?.parentId ? thread.messages.get(target.parentId) : null;
  const enabled = target && _teamStreamCanCompose(thread, target.kind) &&
    (!target.parentId || _teamStreamCanReplyTo(thread, parent, Number(parent?.depth || 0)));
  panel.hidden = !enabled;
  if (!enabled) {
    panel._teamStreamComposeKey = "";
    return;
  }
  const key = _teamStreamComposeKey(target);
  const text = panel.querySelector("[data-team-stream-message-text]");
  const play = panel.querySelector("[data-team-stream-question-play]");
  const copy = _TEAM_STREAM_COMPOSER_COPY[target.kind];
  const label = panel.querySelector("[data-team-stream-compose-label]");
  const submit = panel.querySelector('[data-action="submitTeamStreamMessage"]');
  const replying = panel.querySelector("[data-team-stream-replying]");
  if (fresh || panel._teamStreamComposeKey !== key) {
    text.value = thread.drafts.get(key) || "";
    const suggestions = panel.querySelector("[data-team-stream-thread-mentions]");
    suggestions.hidden = true;
    suggestions.replaceChildren();
    panel._teamStreamComposeKey = key;
  }
  if (label.textContent !== copy.label) label.textContent = copy.label;
  if (submit.textContent !== copy.submit) submit.textContent = copy.submit;
  replying.hidden = !parent;
  if (parent) replying.textContent = `Replying to ${parent.authorName || "team member"}`;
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

function _teamStreamRenderThread(state, region, post) {
  const thread = post && state.threads.get(post.id);
  region.hidden = !thread?.ready;
  if (region.hidden) return;
  const list = region.querySelector("[data-team-stream-thread-messages]");
  const compose = region.querySelector("[data-team-stream-compose]");
  const status = region.querySelector("[data-team-stream-thread-status]");
  const more = region.querySelector('[data-action="loadMoreTeamStreamThread"]');
  const scroller = _teamStreamScrollOwner(region);
  const fresh = region.dataset.postId !== post.id;
  const top = _teamStreamThreadViewportTop(scroller);
  const active = document.activeElement;
  const activeCompose = compose.contains(active) && active.getBoundingClientRect().bottom > top;
  const anchor = !fresh && scroller?.scrollTop > 0 && (activeCompose ? active :
    Array.from(list.children).find((row) => row.getBoundingClientRect().bottom > top));
  const anchorTop = anchor && anchor.getBoundingClientRect().top;
  if (fresh) {
    region.dataset.postId = post.id;
    _teamStreamWireThread(state, region, thread, post);
  }
  const options = _teamStreamThreadPlays(post);
  _teamStreamRenderCompose(thread, compose, options, fresh);
  more.hidden = !thread.nextCursor;
  more.disabled = thread.loadingOlder;
  const count = _teamStreamThreadRows(thread, list, options);
  region.querySelector("[data-team-stream-thread-empty]").hidden = count > 0;
  if (status.textContent !== thread.status) status.textContent = thread.status;
  status.hidden = !thread.status;
  if (anchor) {
    const replacement = anchor.isConnected ? anchor : Array.from(list.children).find((row) =>
      row.dataset.teamStreamMessage === anchor.dataset.teamStreamMessage);
    if (replacement) scroller.scrollTop += replacement.getBoundingClientRect().top - anchorTop;
  }
}

async function openTeamStreamThread(postId, trigger) {
  const alreadyOpen = _teamStream?.detailId === postId && _teamStream.threads.get(postId)?.ready &&
    _teamStreamBoardVisible() && _teamStreamIsCurrent(_teamStream);
  if (!alreadyOpen && !(await openTeamStreamPost(postId, trigger))) return false;
  const { state, thread, region } = _teamStreamOpenThread();
  if (thread?.postId !== postId) return false;
  const kind = trigger?.dataset.compose;
  if (kind && _teamStreamCanCompose(thread, kind)) {
    _teamStreamStartCompose(state, thread, region, { kind });
    return true;
  }
  const title = document.getElementById("teamStreamThreadTitle");
  if (!title?.getClientRects().length) return false;
  _teamStreamThreadScroll(title);
  title.focus({ preventScroll: true });
  return true;
}

async function openTeamStreamThreadMessage(postId, messageId, { isCurrent = () => true } = {}) {
  if (!messageId || !isCurrent()) return false;
  const opened = await openTeamStreamPost(postId, null, { messageId, isCurrent });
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
  const thread = state?.threads.get(state.detailId);
  const region = document.querySelector("#teamStreamBody [data-team-stream-thread]");
  if (!thread || !_teamStreamBoardVisible() || region?.hidden || region?.dataset.postId !== thread.postId) return {};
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
  const token = _teamStreamQuestionMention(text);
  if (!token || !play) return;
  const mention = `@${play} `;
  if (text.value.length - (token.end - token.start) + mention.length > TEAM_STREAM_MESSAGE_LIMIT) {
    showToast("Shorten the question to add that play.", { type: "info" });
    return;
  }
  text.setRangeText(mention, token.start, token.end, "end");
  thread.drafts.set("question", text.value);
  thread.playId = playId;
  _teamStreamSaveThreadDraft(thread);
  const mentions = region.querySelector("[data-team-stream-thread-mentions]");
  mentions.hidden = true;
  mentions.replaceChildren();
  _teamStreamRender(state);
  text.focus({ preventScroll: true });
}

function _teamStreamStartCompose(state, thread, region, target) {
  thread.compose = target;
  _teamStreamRender(state);
  const input = region.querySelector("[data-team-stream-message-text]");
  _teamStreamThreadScroll(input);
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
    _teamStreamThreadScroll(target);
    target.focus({ preventScroll: true });
  } else {
    region.querySelector("h3")?.focus({ preventScroll: true });
  }
}

function submitTeamStreamMessage() {
  const { state, thread, region } = _teamStreamOpenThread();
  const target = thread?.compose;
  if (!target || !_teamStreamCanCompose(thread, target.kind)) return;
  const { kind, parentId } = target;
  const text = region.querySelector("[data-team-stream-message-text]");
  const body = text.value.trim();
  if (!body) {
    text.focus({ preventScroll: true });
    return;
  }
  const playId = kind === "question" ? region.querySelector("[data-team-stream-question-play]").value : "";
  thread.drafts.delete(_teamStreamComposeKey(target));
  if (kind === "question") thread.playId = "";
  text.value = "";
  region.querySelector("[data-team-stream-thread-mentions]").hidden = true;
  const id = _teamStreamQueueMessage(state, thread, { kind, body, playId, parentId });
  const row = region.querySelector(`[data-team-stream-message="${CSS.escape(id)}"]`);
  if (row) {
    _teamStreamThreadScroll(row);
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
  if (thread.drafts.get(key)?.trim()) {
    showToast("Finish your current draft before editing this message.", { type: "info" });
    return;
  }
  thread.drafts.set(key, entry.body);
  if (entry.kind === "question") thread.playId = entry.playId || "";
  thread.pending.delete(id);
  _teamStreamSaveThreadDraft(thread);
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
  const { kind, postId, body, playId, parentId } = entry;
  if (!_teamStreamCanCompose(thread, kind)) return;
  entry.delivery = "sending";
  entry.deliveryError = "";
  _teamStreamSaveThreadDraft(thread);
  _teamStreamRender(state);
  const seasonId = state.seasonId;
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.threads.get(postId) === thread;
  try {
    const result = await _teamStreamFeedbackWrite(state, seasonId, { action: kind, postId, id, body,
      ...(playId ? { playId } : {}), ...(parentId ? { parentId } : {}) });
    if (!current()) return;
    if (result.message?.id !== id) throw new Error("Message confirmation was missing.");
    _teamStreamSetFeedback(state, postId, result.feedback);
    _teamStreamAcceptMessage(thread, { ...result.message, displayWarning: result.moderation?.displayWarning }, ++state.version);
    thread.pending.delete(id);
  } catch (error) {
    if (!current() || !thread.pending.has(id)) return;
    const rejected = error.status >= 400 && error.status < 500 && error.status !== 429;
    entry.delivery = rejected ? "failed" : "retry";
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
