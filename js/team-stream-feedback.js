/* Scoped feedback state, optimistic reactions, and the inline Bulletin Board thread. */
const TEAM_STREAM_MESSAGE_LIMIT = 2000;

function _teamStreamReactionsHtml(id, view) {
  const postId = escapeAttr(id);
  return `<div class="team-stream-engagement">
    <button type="button" class="btn btn-ghost team-stream-like" data-action="toggleTeamStreamLike" data-arg="${postId}" aria-label="Like" aria-pressed="false">
      <span aria-hidden="true">👍</span> <span>Like</span><span data-team-stream-likes></span>
    </button>
    ${view === "detail" ? "" : `<button type="button" class="btn btn-ghost" data-action="openTeamStreamThread" data-arg="${postId}" aria-label="Open thread">Thread<span data-team-stream-questions></span></button>`}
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
  const questions = card.querySelector("[data-team-stream-questions]");
  const questionText = feedback.questionCount ? ` · ${feedback.questionCount}` : "";
  if (questions && questions.textContent !== questionText) {
    questions.textContent = questionText;
    questions.parentElement.setAttribute("aria-description", `${feedback.questionCount || 0} ${feedback.questionCount === 1 ? "question" : "questions"}`);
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
    <p class="team-stream-status" data-team-stream-thread-empty>No questions yet.</p>
    <div class="team-stream-thread-compose" data-team-stream-question-compose hidden>
      <label>Your question
        <textarea name="board-question" rows="3" maxlength="${TEAM_STREAM_MESSAGE_LIMIT}" data-team-stream-question-text data-auth-allow-input="true"></textarea>
      </label>
      <div class="team-stream-thread-mentions" data-team-stream-thread-mentions aria-label="Related play suggestions" hidden></div>
      <label data-team-stream-play-control hidden>Related play
        <select name="board-question-play" data-team-stream-question-play data-auth-allow-input="true"><option value="">No related play</option></select>
      </label>
      <button type="button" class="btn btn-primary" data-action="submitTeamStreamQuestion">Ask question</button>
    </div>
    <div class="team-stream-thread-compose" data-team-stream-answer-compose hidden>
      <p class="team-stream-thread-replying" data-team-stream-replying></p>
      <label>Your answer
        <textarea name="board-answer" rows="3" maxlength="${TEAM_STREAM_MESSAGE_LIMIT}" data-team-stream-answer-text data-auth-allow-input="true"></textarea>
      </label>
      <div class="team-stream-thread-actions">
        <button type="button" class="btn btn-primary" data-action="submitTeamStreamAnswer">Send answer</button>
        <button type="button" class="btn btn-ghost" data-action="cancelTeamStreamAnswer">Cancel</button>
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
  const pending = new Map((Array.isArray(saved?.pending) ? saved.pending : [])
    .filter((entry) => entry?.id && entry.postId === postId && typeof entry.body === "string")
    .map((entry) => [entry.id, { ...entry, delivery: entry.delivery === "sending" ? "retry" : entry.delivery }]));
  const thread = {
    key, postId, pending, messages: new Map(), writes: new Map(), review: new Set(),
    draft: { body: String(draft.body || ""), playId: String(draft.playId || ""),
      answer: String(draft.answer || ""), parentId: String(draft.parentId || "") },
    canAsk: false, canReply: false, canModerate: false, ready: false,
    nextCursor: null, paged: false, loadingOlder: false, status: "",
  };
  state.threads.set(postId, thread);
  return thread;
}

function _teamStreamSaveThreadDraft(thread) {
  const { draft, pending, key } = thread;
  try {
    if (draft.body || draft.answer || pending.size) {
      localStorage.setItem(key, JSON.stringify({ draft, pending: Array.from(pending.values()) }));
    } else localStorage.removeItem(key);
  } catch (_) {
    thread.status = "Your draft is saved in this tab.";
  }
}

function _teamStreamAcceptThread(state, postId, data, { before, messageId, version }) {
  const thread = _teamStreamThread(state, postId);
  thread.canAsk = data.canAsk === true;
  thread.canReply = data.canReply === true;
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
  for (const play of [...(post.plays || []), ...(post.mentions || []).filter((item) => item.kind === "play")]) {
    if (play.id && play.available !== false && !options.has(play.id)) options.set(play.id, play.label || "Play");
  }
  return options;
}

function _teamStreamThreadMessageHtml(thread, postId, message, playOptions) {
  const { id, body, delivery, moderationStatus } = message;
  const answer = message.kind === "answer";
  const statuses = {
    sending: "Sending…", queued: "Waiting to send", retry: "Send unconfirmed", failed: "Couldn’t send",
    pending_review: "Awaiting staff review", blocked: "Message blocked", rejected: "Removed by staff",
  };
  const status = statuses[delivery || moderationStatus] || "";
  const playId = message.playId;
  const playLabel = playOptions.get(playId) || message.playLabel;
  const play = playLabel && !delivery && moderationStatus === "approved" && playOptions.has(playId)
    ? `<button type="button" class="btn btn-ghost team-stream-context-play" ${_teamStreamStudyAttrs(postId, { play: playId })}>🏈 ${escapeHtml(playLabel)}</button>`
    : playLabel ? `<span class="team-stream-context-play">${escapeHtml(playLabel)}</span>` : "";
  const actions = [];
  if (delivery === "retry" || delivery === "queued") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="retryTeamStreamMessage" data-arg="${escapeAttr(id)}">Retry</button>`);
  } else if (delivery === "failed") {
    actions.push(`<button type="button" class="btn btn-secondary" data-action="editTeamStreamMessage" data-arg="${escapeAttr(id)}">Edit message</button>`);
  }
  if (!answer && moderationStatus === "approved" && thread.canReply) {
    actions.push(`<button type="button" class="btn btn-ghost" data-action="startTeamStreamAnswer" data-arg="${escapeAttr(id)}">Answer</button>`);
  }
  if (thread.canModerate && ["pending_review", "blocked"].includes(moderationStatus)) {
    for (const [decision, label] of [["approve", "Approve"], ["reject", "Remove"]]) {
      actions.push(`<button type="button" class="btn btn-secondary" data-action="reviewTeamStreamMessage"
        data-arg="${escapeAttr(`${decision}:${id}`)}"${thread.review.has(id) ? " disabled" : ""}>${label}</button>`);
    }
  }
  return `<article tabindex="-1" class="team-stream-thread-message${answer ? " is-answer" : ""}" data-team-stream-message="${escapeAttr(id)}">
    <header><strong>${escapeHtml(message.authorName || (answer ? "Coach" : "Player"))}</strong>${answer ? '<span>Coach reply</span>' : ""}
      ${status ? `<span role="status">${status}</span>` : ""}</header>
    <p>${escapeHtml(body || "")}</p>${play}
    ${message.deliveryError || message.displayWarning ? `<p class="team-stream-status">${escapeHtml(message.deliveryError || message.displayWarning)}</p>` : ""}
    ${actions.length ? `<div class="team-stream-thread-actions">${actions.join("")}</div>` : ""}
  </article>`;
}

function _teamStreamThreadRows(thread, list, playOptions) {
  const toRead = new Map([...thread.messages, ...thread.pending]);
  const ordered = Array.from(toRead.values()).sort((a, b) => _teamStreamNewestFirst(b, a));
  const answers = new Map();
  for (const message of ordered) {
    if (message.kind !== "answer") continue;
    if (!answers.has(message.parentId)) answers.set(message.parentId, []);
    answers.get(message.parentId).push(message);
  }
  const visible = ordered.filter((message) => message.kind === "question")
    .flatMap((message) => [message, ...(answers.get(message.id) || [])]);
  const old = new Map(Array.from(list.children).map((element) => [element.dataset.teamStreamMessage, element]));
  let cursor = list.firstElementChild;
  for (const message of visible) {
    let row = old.get(message.id);
    const html = _teamStreamThreadMessageHtml(thread, thread.postId, message, playOptions);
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
        (replacement?.disabled ? row : replacement || row).focus({ preventScroll: true });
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
  const text = region.querySelector("[data-team-stream-question-text]");
  const play = region.querySelector("[data-team-stream-question-play]");
  const answer = region.querySelector("[data-team-stream-answer-text]");
  const suggestions = region.querySelector("[data-team-stream-thread-mentions]");
  suggestions.hidden = true;
  suggestions.replaceChildren();
  const refreshMention = () => _teamStreamRenderQuestionMentions(region, text, state.posts.get(post.id) || post);
  text.addEventListener("input", (event) => {
    thread.draft.body = text.value;
    _teamStreamSaveThreadDraft(thread);
    if (!event.isComposing) refreshMention();
  }, events);
  text.addEventListener("compositionend", refreshMention, events);
  text.addEventListener("click", refreshMention, events);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Escape") suggestions.hidden = true;
  }, events);
  play.addEventListener("change", () => {
    thread.draft.playId = play.value;
    _teamStreamSaveThreadDraft(thread);
  }, events);
  answer.addEventListener("input", () => {
    thread.draft.answer = answer.value;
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

function _teamStreamRenderThread(state, region, post) {
  const thread = post && state.threads.get(post.id);
  region.hidden = !thread?.ready;
  if (region.hidden) return;
  const list = region.querySelector("[data-team-stream-thread-messages]");
  const compose = region.querySelector("[data-team-stream-question-compose]");
  const answer = region.querySelector("[data-team-stream-answer-compose]");
  const text = compose.querySelector("[data-team-stream-question-text]");
  const play = compose.querySelector("[data-team-stream-question-play]");
  const answerText = answer.querySelector("[data-team-stream-answer-text]");
  const status = region.querySelector("[data-team-stream-thread-status]");
  const more = region.querySelector('[data-action="loadMoreTeamStreamThread"]');
  const scroller = _teamStreamScrollOwner(region);
  const fresh = region.dataset.postId !== post.id;
  const top = _teamStreamThreadViewportTop(scroller);
  const active = document.activeElement;
  const activeCompose = (compose.contains(active) || answer.contains(active)) && active.getBoundingClientRect().bottom > top;
  const anchor = !fresh && scroller?.scrollTop > 0 && (activeCompose ? active :
    Array.from(list.children).find((row) => row.getBoundingClientRect().bottom > top));
  const anchorTop = anchor && anchor.getBoundingClientRect().top;
  if (fresh) {
    region.dataset.postId = post.id;
    text.value = thread.draft.body;
    answerText.value = thread.draft.answer;
    _teamStreamWireThread(state, region, thread, post);
  }
  const options = _teamStreamThreadPlays(post);
  const optionsHtml = '<option value="">No related play</option>' + Array.from(options, ([id, label]) =>
    `<option value="${escapeAttr(id)}">${escapeHtml(label)}</option>`).join("");
  if (play._teamStreamOptionsHtml !== optionsHtml) {
    play.innerHTML = optionsHtml;
    play._teamStreamOptionsHtml = optionsHtml;
  }
  if (play.value !== thread.draft.playId) play.value = options.has(thread.draft.playId) ? thread.draft.playId : "";
  compose.querySelector("[data-team-stream-play-control]").hidden = options.size === 0;
  compose.hidden = !thread.canAsk;
  const parent = thread.messages.get(thread.draft.parentId);
  answer.hidden = !thread.canReply || parent?.moderationStatus !== "approved";
  if (!answer.hidden) answer.querySelector("[data-team-stream-replying]").textContent = `Replying to ${parent.authorName || "player"}`;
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
  const opened = await openTeamStreamPost(postId, trigger);
  const current = _teamStream?.detailId === postId && _teamStreamBoardVisible() && _teamStreamIsCurrent(_teamStream);
  const title = document.getElementById("teamStreamThreadTitle");
  if (!opened || !current || !title?.getClientRects().length) return false;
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
  if (!thread?.canAsk) return;
  const text = region.querySelector("[data-team-stream-question-text]");
  const play = _teamStreamThreadPlays(state.posts.get(thread.postId)).get(playId);
  const token = _teamStreamQuestionMention(text);
  if (!token || !play) return;
  const mention = `@${play} `;
  if (text.value.length - (token.end - token.start) + mention.length > TEAM_STREAM_MESSAGE_LIMIT) {
    showToast("Shorten the question to add that play.", { type: "info" });
    return;
  }
  text.setRangeText(mention, token.start, token.end, "end");
  thread.draft.body = text.value;
  thread.draft.playId = playId;
  _teamStreamSaveThreadDraft(thread);
  const mentions = region.querySelector("[data-team-stream-thread-mentions]");
  mentions.hidden = true;
  mentions.replaceChildren();
  _teamStreamRender(state);
  text.focus({ preventScroll: true });
}

function startTeamStreamAnswer(parentId) {
  const { state, thread, region } = _teamStreamOpenThread();
  const parent = thread?.messages.get(parentId);
  if (!thread?.canReply || parent?.kind !== "question" || parent.moderationStatus !== "approved") return;
  const input = region.querySelector("[data-team-stream-answer-text]");
  if (thread.draft.parentId !== parentId) {
    thread.draft.parentId = parentId;
    thread.draft.answer = "";
    input.value = "";
    _teamStreamSaveThreadDraft(thread);
  }
  _teamStreamRender(state);
  _teamStreamThreadScroll(input);
  input.focus({ preventScroll: true });
}

function cancelTeamStreamAnswer() {
  const { state, thread, region } = _teamStreamOpenThread();
  if (!thread) return;
  const target = region.querySelector(`[data-action="startTeamStreamAnswer"][data-arg="${CSS.escape(thread.draft.parentId)}"]`);
  thread.draft.parentId = "";
  thread.draft.answer = "";
  region.querySelector("[data-team-stream-answer-text]").value = "";
  _teamStreamSaveThreadDraft(thread);
  _teamStreamRender(state);
  if (target) {
    _teamStreamThreadScroll(target);
    target.focus({ preventScroll: true });
  }
}

function submitTeamStreamQuestion() {
  const { state, thread, region } = _teamStreamOpenThread();
  if (!thread?.canAsk) return;
  const text = region.querySelector("[data-team-stream-question-text]");
  const play = region.querySelector("[data-team-stream-question-play]");
  const body = text.value.trim();
  if (!body) {
    text.focus({ preventScroll: true });
    return;
  }
  const playId = play.value;
  thread.draft.body = "";
  thread.draft.playId = "";
  text.value = "";
  region.querySelector("[data-team-stream-thread-mentions]").hidden = true;
  _teamStreamQueueMessage(state, thread, { kind: "question", body, playId });
}

function submitTeamStreamAnswer() {
  const { state, thread, region } = _teamStreamOpenThread();
  if (!thread?.canReply || !thread.draft.parentId) return;
  const text = region.querySelector("[data-team-stream-answer-text]");
  const body = text.value.trim();
  if (!body) {
    text.focus({ preventScroll: true });
    return;
  }
  thread.draft.answer = "";
  text.value = "";
  _teamStreamQueueMessage(state, thread, { kind: "answer", body, parentId: thread.draft.parentId });
}

function _teamStreamQueueMessage(state, thread, fields) {
  const user = getCurrentAuthUser();
  const id = crypto.randomUUID();
  thread.pending.set(id, {
    ...fields, id, postId: thread.postId, createdAt: Math.floor(Date.now() / 1000),
    authorName: user.label || user.displayName || user.username, delivery: "queued",
  });
  thread.status = "";
  void _teamStreamSendMessage(state, thread, id);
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
  const isQuestion = entry.kind === "question";
  if (isQuestion ? thread.draft.body.trim() : thread.draft.answer.trim()) {
    showToast("Finish your current draft before editing this message.", { type: "info" });
    return;
  }
  const field = region.querySelector(isQuestion ? "[data-team-stream-question-text]" : "[data-team-stream-answer-text]");
  field.value = entry.body;
  if (isQuestion) {
    thread.draft.body = entry.body;
    thread.draft.playId = entry.playId || "";
  } else {
    thread.draft.answer = entry.body;
    thread.draft.parentId = entry.parentId;
  }
  thread.pending.delete(id);
  _teamStreamSaveThreadDraft(thread);
  _teamStreamRender(state);
  _teamStreamThreadScroll(field);
  field.focus({ preventScroll: true });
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
  if (kind === "question" ? !thread.canAsk : !thread.canReply) return;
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
}

function _teamStreamSendQueued(state, thread) {
  for (const entry of thread.pending.values()) {
    if (entry.delivery === "queued") void _teamStreamSendMessage(state, thread, entry.id);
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
