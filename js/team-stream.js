/* Bulletin Board keeps authenticated team posts in memory for the active account. */
const TEAM_STREAM_REFRESH_MS = 20_000;
const TEAM_STREAM_FEED_FILTERS = {
  all: ["All posts", "No team posts yet."],
  announcements: ["Announcements", "No announcements yet."],
  events: ["Events", "No events yet."],
  reviews: ["Play review", "No play reviews yet."],
  questions: ["Questions", "No posts with questions yet."],
  upcoming: ["Upcoming", "No upcoming dates."],
  saved: ["Saved", "No saved posts yet."],
};
const TEAM_STREAM_TAG_LIMIT = 12;
const TEAM_STREAM_EMOJI = {
  football: ["🏈", "Football"],
  celebrate: ["🙌", "Celebrate"],
  clap: ["👏", "Applause"],
  check: ["✅", "Got it"],
  strong: ["💪", "Strong"],
  fire: ["🔥", "Fire"],
  heart: ["❤️", "Heart"],
  thinking: ["🤔", "Thinking"],
  question: ["❓", "Question mark"],
  eyes: ["👀", "Eyes"],
};
let _teamStream = null;
let _teamStreamReturn = null;
let _teamStreamConversationView = null;
let _teamStreamFeedFilterResizeObserver = null;
const TEAM_STREAM_CONVERSATION_OPTIONS = {
  follow: { label: "Follow conversation", icon: "bell-ringing", description: "Get updates for new comments, questions, and replies.", state: "Following", receipt: "Following this conversation" },
  mute: { label: "Mute conversation", icon: "bell-off", description: "Pause general conversation alerts. Direct replies, tags, and team notices still come through.", state: "Muted", receipt: "Conversation muted" },
  default: { label: "Default alerts", icon: "bell", description: "Keep the usual alerts, including direct replies and tags.", state: "", receipt: "Default conversation alerts restored" },
};

function _teamStreamOwner() {
  const user = getCurrentAuthUser();
  const actor = user?.d1UserId || user?.username;
  return user?.teamId && actor ? JSON.stringify([user.teamId, actor, user.role]) : "";
}

function _teamStreamState() {
  const owner = _teamStreamOwner();
  if (!owner) return null;
  if (_teamStream?.owner !== owner) {
    closeTeamStreamConversationPreference({ returnFocus: false });
    _teamStream?.load?.controller.abort();
    _teamStream?.detailRequest?.abort();
    _teamStream?.presentation?.abort();
    _teamStream?.tagDirectoryRequest?.controller.abort();
    if (_teamStream) _teamStreamResetSearch(_teamStream);
    _teamStreamStopTutorialPlayback();
    _teamEventRsvpReset();
    _teamPostAcknowledgmentReset();
    _teamPlayReviewReset();
    _teamPollReset();
    _teamStream = {
      owner, seasonId: undefined, seasonVerified: false, posts: new Map(), writes: new Map(), version: 0,
      reactions: new Map(), threads: new Map(), saveRequests: new Map(), savedVersions: new Map(),
      conversationRequests: new Map(), conversationWrites: new Map(),
      feedFilter: "all", filterPages: new Map(), filterOnlyPosts: new Set(),
      pinnedPostId: null, pinPost: null, pinRevision: undefined, pinRequest: null,
      nextCursor: null, canPublish: false, canSchedule: false, checkedAt: 0, checked: false, paged: false, feedVisibilityRevision: null,
      load: null, detailId: "", detailMessageId: "", inlineThread: null, detailRequest: null, detailTrigger: null, detailError: "",
      managementView: null, visibilityWrite: null, search: null,
      feedScroll: 0, boardScroll: 0, restoreBoardScroll: false, presentation: null, error: "",
    };
  }
  return _teamStream;
}

function _teamStreamIsCurrent(state) {
  return _teamStream === state && state.owner === _teamStreamOwner();
}

function _teamStreamBoardVisible() {
  const panel = document.getElementById("bulletinboard");
  return Boolean(panel?.classList.contains("active") && panel.getClientRects().length);
}

function _teamStreamHomeVisible() {
  const dashboard = document.getElementById("dashboard");
  return Boolean(dashboard?.classList.contains("active") && dashboard.getClientRects().length);
}

function _teamStreamScrollOwner(element) {
  for (let parent = element; parent && parent !== document.body && parent.id !== "mainApp"; parent = parent.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return document.scrollingElement;
}

async function _teamStreamRead(query, controller) {
  const [teamId, actor] = JSON.parse(_teamStreamOwner() || "[]");
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`/api/team-stream${query ? `?${query}` : ""}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor },
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "The Bulletin Board is temporarily unavailable."), {
        status: response.status, code: data?.code,
      });
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function _teamStreamShiftMentions(before, after, mentions) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const delta = newEnd - oldEnd;
  return mentions.flatMap((mention) => {
    if (mention.end <= start) return [mention];
    if (mention.start >= oldEnd) return [{ ...mention, start: mention.start + delta, end: mention.end + delta }];
    return [];
  });
}

function _teamStreamMentionToken(text, bindings = [], markers = "@#") {
  const end = text.selectionStart;
  if (end !== text.selectionEnd || !end) return null;
  const start = Math.max(...Array.from(markers, (marker) => text.value.lastIndexOf(marker, end - 1)));
  if (start < 0 || (start > 0 && !/[\s([{–—]/u.test(text.value[start - 1]))) return null;
  const query = text.value.slice(start + 1, end);
  if (query.length > 120 || /[\r\n@#]/u.test(query) || /^\s/u.test(query) ||
      bindings.some((binding) => start >= binding.start && start < binding.end)) return null;
  return { start, end, query, marker: text.value[start] };
}

function _teamStreamSameToken(a, b) {
  return a && b && a.start === b.start && a.end === b.end && a.query === b.query && a.marker === b.marker;
}

function _teamStreamTagText(tag) {
  return tag.kind === "group" ? `#${tag.id}` : `@${tag.label}`;
}

function _teamStreamInsertMention(text, token, choice, limit) {
  const insertion = _teamStreamTagText(choice);
  const end = token.start + insertion.length;
  const tail = text.value.slice(token.end);
  const spacer = /^\s/u.test(tail) ? "" : " ";
  const body = text.value.slice(0, token.start) + insertion + spacer + tail;
  return body.length <= limit ? { body, caret: end + spacer.length, binding: { ...choice, start: token.start, end } } : null;
}

async function _teamStreamReadTags(seasonId, options, controller) {
  const description = options.kind === "group" ? "roster groups" : "roster tags";
  if (navigator.onLine === false) throw new Error(`Reconnect to load ${description}.`);
  const query = new URLSearchParams({ tags: "1" });
  if (options.kind) query.set("kind", options.kind);
  if (options.selected) query.set("selected", JSON.stringify(options.selected));
  const data = await _teamStreamRead(query, controller);
  if (data.seasonId !== seasonId || typeof data.revision !== "string" || !Array.isArray(data.tags)) {
    throw new Error(`Couldn’t check the current ${description}.`);
  }
  return data;
}

function _teamStreamInvalidateTagDirectory(state) {
  state.tagDirectoryRequest?.controller.abort();
  state.tagDirectoryRequest = null;
  state.tagDirectory = null;
}

function _teamStreamTagDirectory(seasonId) {
  const state = _teamStreamState();
  if (state.tagDirectory?.seasonId === seasonId) return Promise.resolve(state.tagDirectory);
  const existing = state.tagDirectoryRequest;
  if (existing?.seasonId === seasonId) return existing.promise;
  _teamStreamInvalidateTagDirectory(state);
  const controller = new AbortController();
  const request = { seasonId, controller };
  request.promise = _teamStreamReadTags(seasonId, {}, controller).then((data) => {
    if (_teamStreamIsCurrent(state) && state.tagDirectoryRequest === request) state.tagDirectory = data;
    return data;
  }).finally(() => {
    if (state.tagDirectoryRequest === request) state.tagDirectoryRequest = null;
  });
  state.tagDirectoryRequest = request;
  return request.promise;
}

function _teamStreamTagChoices(data, token) {
  const kind = token.marker === "#" ? "group" : "player";
  const query = token.query.trim().toLowerCase();
  return data.tags.filter((tag) => tag.kind === kind &&
    [tag.label, kind === "group" ? tag.id : tag.position].some((value) => String(value || "").toLowerCase().includes(query)))
    .slice(0, 6).map((tag) => ({ ...tag, revision: data.revision }));
}

function _teamStreamTagPayload(tags, offset = 0) {
  if (!tags.length) return {};
  return {
    tagsRevision: tags[0].revision,
    tags: tags.map(({ kind, id, start, end }) => ({ kind, id, start: start - offset, end: end - offset })),
  };
}

function _teamStreamTagsNeedReview(tags) {
  return tags.some((tag) => !tag.revision || tag.revision !== tags[0].revision);
}

function _teamStreamTagDescription(tag) {
  if (tag.kind === "player") return ["Player", tag.number !== undefined && tag.number !== "" ? `#${tag.number}` : "", tag.position].filter(Boolean).join(" · ");
  const count = tag.memberCount;
  return Number.isInteger(count) ? `${count} ${count === 1 ? "player" : "players"}` : "Group";
}

function _teamStreamTagMemberNames(tag) {
  return tag.kind === "group" && Array.isArray(tag.memberLabels) ? tag.memberLabels.join(", ") : "";
}

function _teamStreamTagPreviewHtml(tags, action, locked, notifyTaggedPlayers = true) {
  if (!tags.length) return "";
  return `<ul class="team-stream-tag-preview" aria-label="${notifyTaggedPlayers ? "Roster tag recipients" : "Roster tags in your post"}">${tags.map((tag) => {
    const token = _teamStreamTagText(tag);
    const summary = tag.kind === "player" ? (notifyTaggedPlayers ? "Receives an alert" : "Player tag") : _teamStreamTagDescription(tag);
    const members = _teamStreamTagMemberNames(tag);
    return `<li><span><strong>${escapeHtml(token)}</strong> <small>${escapeHtml(summary)}</small>
      ${members ? `<small class="team-stream-tag-members">${escapeHtml(members)}</small>` : ""}</span>
      <button type="button" class="btn btn-sm" data-action="${action}" data-arg="${tag.start}"
        aria-label="Remove tag ${escapeAttr(token)}"${locked ? " disabled" : ""}>Remove tag</button></li>`;
  }).join("")}</ul>`;
}

function _teamStreamSelectedTags(tags) {
  const unique = new Map(tags.map(({ kind, id }) => [`${kind}:${id}`, { kind, id }]));
  return [...unique.values()];
}

function _teamStreamRefreshTags(body, mentions, tags, data) {
  const fresh = new Map(data.tags.map((tag) => [`${tag.kind}:${tag.id}`, tag]));
  let next = "";
  let position = 0;
  let shifted = 0;
  const bindings = [];
  const kept = [];
  for (const tag of tags) {
    const entry = fresh.get(`${tag.kind}:${tag.id}`);
    if (!entry) continue;
    next += body.slice(position, tag.start);
    const text = _teamStreamTagText(entry);
    const start = next.length;
    next += text;
    kept.push({ ...entry, revision: data.revision, start, end: next.length });
    while (mentions[bindings.length]?.start < tag.start) {
      const mention = mentions[bindings.length];
      bindings.push({ ...mention, start: mention.start + shifted, end: mention.end + shifted });
    }
    shifted = next.length - tag.end;
    position = tag.end;
  }
  for (const mention of mentions.slice(bindings.length)) {
    bindings.push({ ...mention, start: mention.start + shifted, end: mention.end + shifted });
  }
  return { body: next + body.slice(position), mentions: bindings, tags: kept };
}

function _teamStreamNewestFirst(a, b) {
  return Number(b.createdAt) - Number(a.createdAt) || String(b.id).localeCompare(String(a.id));
}

function _teamStreamPost(state, id) {
  return state.posts.get(id) || (state.pinPost?.id === id ? state.pinPost : null);
}

function _teamStreamCanSave() {
  const user = getCurrentAuthUser();
  return Boolean(user && (user.role !== "player" || user.d1UserId));
}

function _teamStreamPostSaved(state, post) {
  return state.saveRequests.get(post.id)?.saved ?? (post.saved === true);
}

function _teamStreamRetainPersonalWrites(state, post, version) {
  if (state.savedVersions.get(post.id) > version) post = { ...post, saved: _teamStreamPost(state, post.id)?.saved === true };
  const conversation = state.conversationWrites.get(post.id);
  if (conversation?.seasonId === state.seasonId && conversation?.version > version) {
    post = { ...post, conversationPreference: conversation.preference };
  }
  return post;
}

function _teamStreamHasNewerRevision(previous, incoming) {
  return (previous?.revision || 0) > (incoming.revision || 0) ||
    (Number.isSafeInteger(incoming.visibilityRevision) && previous?.visibilityRevision > incoming.visibilityRevision);
}

function _teamStreamAcceptPin(state, data, version = state.version) {
  const revision = data.pinRevision;
  const id = Object.hasOwn(data, "pinnedPost") ? data.pinnedPost?.id || null : data.pinnedPostId;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision < (state.pinRevision ?? 0) ||
      (id !== null && typeof id !== "string")) return;
  if (state.pinnedPostId !== id) state.pinPost = null;
  state.pinnedPostId = id;
  state.pinRevision = revision;
  if (data.pinnedPost) {
    const previous = _teamStreamPost(state, id);
    let post = _teamStreamRetainPersonalWrites(state, data.pinnedPost, version);
    if (_teamStreamHasNewerRevision(previous, post)) post = previous;
    else if (previous && state.writes.get(id) > version) post = { ...post, feedback: previous.feedback };
    state.pinPost = post;
    if (state.posts.has(id)) state.posts.set(id, post);
  }
  if (id && !_teamStreamPost(state, id)) state.checkedAt = 0;
}

function _teamStreamCanPin(state) {
  return Boolean(state.seasonVerified && state.canPublish && Number.isSafeInteger(state.pinRevision) &&
    typeof canPublishTeamStream === "function" && canPublishTeamStream());
}

function _teamStreamAcceptSeason(state, seasonId) {
  if (seasonId !== null && typeof seasonId !== "string") throw new Error("Bulletin Board season unavailable");
  const changedSeason = state.seasonId !== undefined && state.seasonId !== seasonId;
  if (changedSeason || (state.search?.seasonId !== undefined && state.search.seasonId !== seasonId)) _teamStreamResetSearch(state);
  if (state.seasonVerified && seasonId === state.seasonId) return;
  if (changedSeason) {
    _teamStreamInvalidateTagDirectory(state);
    _teamEventRsvpReset();
    _teamPostAcknowledgmentReset();
    _teamPlayReviewReset();
    _teamPollReset();
    if (typeof closeTeamStreamReminders === "function") closeTeamStreamReminders({ returnFocus: false });
    state.posts.clear();
    state.checked = false;
    state.checkedAt = 0;
    state.filterPages.clear();
    state.filterOnlyPosts.clear();
    state.writes.clear();
    state.reactions.clear();
    state.threads.clear();
    state.saveRequests.clear();
    state.savedVersions.clear();
    state.conversationWrites.clear();
    if (_teamStreamConversationView?.seasonId === state.seasonId) closeTeamStreamConversationPreference({ returnFocus: false });
    state.pinnedPostId = null;
    state.pinPost = null;
    state.pinRevision = undefined;
    state.pinRequest = null;
    state.detailId = "";
    state.detailMessageId = "";
    state.inlineThread = null;
    _teamStreamDismissManagement(state);
    state.visibilityWrite = null;
    state.feedScroll = 0;
    state.boardScroll = 0;
  }
  state.nextCursor = null;
  state.paged = false;
  state.feedVisibilityRevision = null;
  state.seasonId = seasonId;
  state.seasonVerified = true;
  if (typeof restoreTeamStreamPendingPost === "function") {
    Promise.resolve().then(() => restoreTeamStreamPendingPost(seasonId)).catch(() => {});
  }
}

function _teamStreamFeedPage(state, filter) {
  if (filter === "all") return state;
  if (!state.filterPages.has(filter)) {
    state.filterPages.set(filter, { postIds: [], checked: false, checkedAt: 0, nextCursor: null, paged: false, error: "" });
  }
  return state.filterPages.get(filter);
}

function _teamStreamInvalidateFeedFilters(state, filter = "") {
  for (const [key, page] of state.filterPages) {
    if (!filter || filter === key) {
      page.checkedAt = 0;
      page.paged = false;
    }
  }
  if (!_teamStreamBoardVisible() || state.detailId || state.managementView || state.feedFilter === "all" ||
      (filter && filter !== state.feedFilter)) return;
  if (state.load?.filter === state.feedFilter) {
    state.load.controller.abort();
    state.load = null;
  }
  void _teamStreamLoad(state, { filter: state.feedFilter });
}

function _teamStreamLoadVisibleFeed(state, options = {}) {
  const filter = _teamStreamBoardVisible() ? state?.feedFilter : "all";
  return _teamStreamLoad(state, { ...options, filter });
}

async function _teamStreamLoad(state, { append = false, filter = "all" } = {}) {
  if (!state || state.detailRequest || (!_teamStreamBoardVisible() && !_teamStreamHomeVisible())) return;
  let page = _teamStreamFeedPage(state, filter);
  if (append && !page.nextCursor) return;
  if (state.load) {
    if (state.load.filter === filter && (!append || state.load.append)) return;
    state.load.controller.abort();
    state.load = null;
  }
  if (navigator.onLine === false) {
    page.error = "You’re offline. Reconnect to check team posts.";
    _teamStreamRender(state);
    return;
  }
  const request = { controller: new AbortController(), append, filter, version: state.version };
  const previousSeason = state.seasonId;
  const cursor = page.nextCursor;
  state.load = request;
  if (filter === "all") page.checkedAt = Date.now();
  page.error = "";
  _teamStreamRender(state);
  try {
    const query = new URLSearchParams();
    if (filter !== "all") query.set("filter", filter);
    if (append) query.set("before", cursor);
    const data = await _teamStreamRead(query.toString(), request.controller);
    if (!_teamStreamIsCurrent(state) || state.load !== request) return;
    _teamStreamAcceptSeason(state, data.seasonId);
    if (append && data.seasonId !== previousSeason) {
      state.load = null;
      return _teamStreamLoad(state, { filter });
    }
    state.canPublish = data.canPublish === true;
    state.canSchedule = data.canSchedule === true;
    const revision = data.feedVisibilityRevision;
    const visibilityChanged = Number.isSafeInteger(revision) && state.feedVisibilityRevision !== null &&
      revision > state.feedVisibilityRevision;
    if (append && visibilityChanged) {
      state.load = null;
      return _teamStreamLoad(state, { filter });
    }
    if (Number.isSafeInteger(revision)) state.feedVisibilityRevision = revision;
    if (visibilityChanged) {
      state.filterPages.clear();
      state.paged = false;
      _teamStreamRefreshSearch(state);
      if (filter !== "all") {
        state.checked = false;
        state.checkedAt = 0;
        state.nextCursor = null;
        state.pinPost = null;
        state.pinnedPostId = null;
      }
    }
    page = _teamStreamFeedPage(state, filter);
    const posts = Array.isArray(data.posts) ? data.posts : [];
    const incomingIds = new Set(posts.map((post) => post.id));
    if (!append && (filter === "all" || visibilityChanged)) {
      const oldest = posts.at(-1);
      for (const post of state.posts.values()) {
        if (!incomingIds.has(post.id) && !post.pending && !(state.writes.get(post.id) > request.version) &&
            (visibilityChanged || (!state.filterOnlyPosts.has(post.id) &&
              (!data.nextCursor || (oldest && _teamStreamNewestFirst(post, oldest) <= 0))))) {
          state.posts.delete(post.id);
          state.filterOnlyPosts.delete(post.id);
          state.writes.delete(post.id);
          state.threads.delete(post.id);
        }
      }
    }
    for (const incoming of posts) {
      const post = _teamStreamRetainPersonalWrites(state, incoming, request.version);
      const previous = _teamStreamPost(state, post.id);
      if (!_teamStreamHasNewerRevision(previous, post) && (!(state.writes.get(post.id) > request.version) || previous?.pending)) {
        if (filter !== "all" && !state.posts.has(post.id)) state.filterOnlyPosts.add(post.id);
        state.posts.set(post.id, post);
        state.writes.delete(post.id);
      }
      if (filter === "all") state.filterOnlyPosts.delete(post.id);
    }
    if (filter === "all") {
      _teamStreamAcceptPin(state, data, request.version);
      if (append) state.paged = true;
      if (append || !state.paged) state.nextCursor = data.nextCursor || null;
    } else {
      // Keep server order. On a background refresh preserve later pages
      // only when the first-page boundary is still present.
      const boundary = !append && page.paged && data.nextCursor ? page.postIds.indexOf(posts.at(-1)?.id) : -1;
      const laterIds = boundary < 0 ? [] : page.postIds.slice(boundary + 1);
      const mergedIds = append ? [...page.postIds, ...incomingIds] : [...incomingIds, ...laterIds];
      page.postIds = [...new Set(mergedIds)];
      page.paged = append || laterIds.length > 0;
      if (!laterIds.length) page.nextCursor = data.nextCursor || null;
    }
    page.checked = true;
    page.checkedAt = Date.now();
  } catch (_) {
    if (!_teamStreamIsCurrent(state) || state.load !== request) return;
    page.error = navigator.onLine === false ? "You’re offline. Reconnect to check team posts."
      : "Couldn’t load team posts. Try again.";
  } finally {
    if (_teamStreamIsCurrent(state) && state.load === request) {
      state.load = null;
      _teamStreamRender(state);
    }
  }
}

function teamStreamUpsertPost(post) {
  const state = _teamStreamState();
  if (!state || !post?.id || (state.seasonId !== undefined && Object.hasOwn(post, "seasonId") &&
      state.seasonId !== post.seasonId)) return false;
  if (state.seasonId === undefined && Object.hasOwn(post, "seasonId")) state.seasonId = post.seasonId;
  const previous = _teamStreamPost(state, post.id);
  if ((post.pending && previous && !previous.pending) || _teamStreamHasNewerRevision(previous, post)) return true;
  state.writes.set(post.id, ++state.version);
  state.posts.set(post.id, { ...post, saved: (previous ?? post).saved === true,
    ...(previous && Object.hasOwn(TEAM_STREAM_CONVERSATION_OPTIONS, previous.conversationPreference)
      ? { conversationPreference: previous.conversationPreference } : {}),
  });
  if (state.pinPost?.id === post.id) state.pinPost = state.posts.get(post.id);
  _teamStreamRender(state);
  if (!post.pending) _teamStreamInvalidateFeedFilters(state);
  return true;
}

function _teamStreamDismissManagement(state) {
  state.managementView?.load?.abort();
  state.managementView = null;
}

function openWithdrawnTeamStreamPosts() {
  return _teamStreamOpenManagement("withdrawn");
}

function openScheduledTeamStreamPosts() {
  return _teamStreamOpenManagement("scheduled");
}

function _teamStreamOpenManagement(kind) {
  const state = _teamStreamState();
  const body = document.getElementById("teamStreamBody");
  if (!state?.canPublish || !body || !_teamStreamBoardVisible() || state.detailId || state.managementView) return;
  if (kind === "scheduled" && !state.canSchedule && getCurrentAuthUser()?.role !== "admin") return;
  const scroller = _teamStreamScrollOwner(body);
  state.managementView = {
    kind, scroll: scroller?.scrollTop || 0, items: [], nextCursor: null, checked: false, error: "", load: null,
    edit: null, write: null, paged: false,
  };
  _teamStreamRender(state);
  if (scroller) scroller.scrollTop = 0;
  body.querySelector('[data-action="closeTeamStreamManagement"]')?.focus({ preventScroll: true });
  return _teamStreamLoadManagement(state);
}

function closeTeamStreamManagement() {
  const state = _teamStream;
  const view = state?.managementView;
  if (!view) return;
  _teamStreamDismissManagement(state);
  _teamStreamRender(state);
  const trigger = document.getElementById(view.kind === "withdrawn" ? "teamStreamWithdrawnBtn" : "teamStreamScheduledBtn");
  const scroller = _teamStreamScrollOwner(trigger);
  if (scroller) scroller.scrollTop = view.scroll;
  trigger?.focus({ preventScroll: true });
  if (!_teamStreamFeedPage(state, state.feedFilter).checkedAt) void _teamStreamLoadVisibleFeed(state);
}

function loadTeamStreamManagement(more) {
  return _teamStreamLoadManagement(_teamStream, more === "more");
}

function refreshScheduledTeamStreamPosts() {
  const state = _teamStream;
  const view = state?.managementView;
  if (view?.kind !== "scheduled" || view.edit || view.write || view.confirming) return;
  view.load?.abort();
  view.load = null;
  return _teamStreamLoadManagement(state);
}

async function _teamStreamLoadManagement(state, more = false) {
  const view = state?.managementView;
  if (!view || view.load || view.write || (more && !view.nextCursor) || !_teamStreamBoardVisible()) return;
  const controller = new AbortController();
  view.load = controller;
  view.error = "";
  _teamStreamRender(state);
  const scheduled = view.kind === "scheduled";
  const query = new URLSearchParams({ [view.kind]: "1" });
  if (more) query.set(scheduled ? "after" : "before", view.nextCursor);
  const current = () => _teamStreamIsCurrent(state) && state.managementView === view && view.load === controller;
  try {
    const data = await _teamStreamRead(query, controller);
    if (!current()) return;
    if (data.seasonId !== state.seasonId) {
      _teamStreamAcceptSeason(state, data.seasonId);
      void _teamStreamLoad(state);
      return;
    }
    const items = scheduled ? data.items : data.posts;
    view.items = more ? [...new Map([...view.items, ...items].map((post) => [post.id, post])).values()] : items;
    view.nextCursor = data.nextCursor || null;
    view.checked = true;
    view.paged = more;
    view.timeZone = data.timeZone;
  } catch (error) {
    if (current()) view.error = error.message;
  } finally {
    if (current()) {
      view.load = null;
      _teamStreamRender(state);
    }
  }
}

function withdrawTeamStreamPost(id) {
  const state = _teamStreamState();
  const post = state && _teamStreamPost(state, id);
  return _teamStreamChangeVisibility(state, post, "withdraw");
}

function restoreTeamStreamPost(id) {
  const state = _teamStreamState();
  const view = state?.managementView;
  const post = view?.kind === "withdrawn" && view.items.find((item) => item.id === id);
  return _teamStreamChangeVisibility(state, post, "restore");
}

function _teamStreamScheduledView() {
  const view = _teamStream?.managementView;
  return view?.kind === "scheduled" && _teamStreamBoardVisible() ? view : null;
}

function openTeamStreamScheduleEditor(id) {
  const view = _teamStreamScheduledView();
  const item = view?.items.find((post) => post.id === id);
  if (!item || view.write || view.confirming) return;
  const wallTime = teamStreamScheduleWallTime(item.publishAt, item.timeZone);
  if (!wallTime) return;
  view.load?.abort();
  view.load = null;
  view.edit = { ...wallTime, id, timeZone: item.timeZone, revision: item.revision };
  _teamStreamRender(_teamStream);
  const fields = document.getElementById("teamStreamRescheduleFields");
  updateTeamStreamScheduledTime();
  if (fields) {
    _teamStreamRevealControl(fields);
    fields.elements.publishDate.focus({ preventScroll: true });
  }
}

function closeTeamStreamScheduleEditor() {
  const view = _teamStreamScheduledView();
  if (!view?.edit || view.write) return;
  const { id } = view.edit;
  view.edit = null;
  _teamStreamRender(_teamStream);
  _teamStreamScheduleFocus(id);
}

function _teamStreamScheduleFocus(id) {
  const section = document.querySelector("[data-team-stream-private]");
  const editButton = id && section?.querySelector(`[data-action="openTeamStreamScheduleEditor"][data-arg="${CSS.escape(id)}"]`);
  (editButton || section?.querySelector('[data-action="closeTeamStreamManagement"]'))?.focus({ preventScroll: true });
}

function updateTeamStreamScheduledTime() {
  _teamStreamValidateScheduleEditor();
}

function _teamStreamShowRescheduleError(fields, message) {
  const error = fields.querySelector("[data-team-stream-reschedule-error]");
  error.hidden = !message;
  error.textContent = message;
}

function _teamStreamValidateScheduleEditor(reportError = false) {
  const view = _teamStreamScheduledView();
  const fields = document.getElementById("teamStreamRescheduleFields");
  if (!view?.edit || !fields || view.write || view.confirming) return;
  const { publishDate, publishTime, publishTimeZone } = fields.elements;
  const timeZone = publishTimeZone.value;
  const now = Date.now();
  const earliest = teamStreamScheduleWallTime(Math.floor(now / 1000), timeZone)?.date || "";
  publishDate.min = earliest;
  const publishAt = teamStreamScheduleTimestamp(publishDate.value, publishTime.value, timeZone);
  const dateInvalid = !publishDate.value || publishDate.value < earliest;
  const invalidField = dateInvalid ? publishDate : !publishTime.value || publishAt === null || publishAt * 1000 <= now ? publishTime : null;
  const current = view.items.find((item) => item.id === view.edit.id);
  const preview = fields.querySelector("[data-team-stream-reschedule-preview]");
  const timeChanged = publishAt !== current?.publishAt || timeZone !== current?.timeZone;
  preview.textContent = !invalidField && timeChanged ? teamStreamScheduleDateLabel(publishAt, timeZone) : "";
  preview.hidden = !preview.textContent;
  _teamStreamShowRescheduleError(fields, "");
  for (const field of [publishDate, publishTime]) {
    const invalid = reportError && field === invalidField;
    if (invalid) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", "teamStreamRescheduleError");
    } else {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
  }
  if (invalidField) {
    if (reportError) {
      const message = dateInvalid ? "Choose today or a later date." : !publishTime.value ? "Choose a publish time."
        : publishAt === null ? "That time doesn’t exist in this time zone. Choose another time." : "Choose a future publish time.";
      _teamStreamShowRescheduleError(fields, message);
      _teamStreamRevealControl(invalidField);
      invalidField.focus({ preventScroll: true });
    }
    return;
  }
  return { publishAt, timeZone };
}

function saveTeamStreamScheduledTime() {
  const view = _teamStreamScheduledView();
  const input = _teamStreamValidateScheduleEditor(true);
  if (!input) return;
  const { edit } = view;
  return _teamStreamChangeScheduled(view, { action: "reschedule", postId: edit.id,
    scheduleRevision: edit.revision, ...input });
}

async function cancelScheduledTeamStreamPost(id) {
  const state = _teamStream;
  const view = _teamStreamScheduledView();
  const item = view?.items.find((post) => post.id === id);
  if (!item || view.write || view.confirming) return;
  view.confirming = true;
  const confirmed = await showConfirm("This post will be removed from the schedule.", {
    title: "Cancel scheduled post?", confirmText: "Cancel scheduled post", cancelText: "Keep post", danger: true,
  });
  view.confirming = false;
  if (!confirmed || !_teamStreamIsCurrent(state) || _teamStreamScheduledView() !== view) return;
  return _teamStreamChangeScheduled(view, { action: "cancel-scheduled", postId: id, scheduleRevision: item.revision });
}

async function _teamStreamChangeScheduled(view, input) {
  const state = _teamStream;
  const season = state.seasonId;
  const { postId, action } = input;
  const canceled = action === "cancel-scheduled";
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === season && state.managementView === view;
  view.load?.abort();
  view.load = null;
  view.write = postId;
  _teamStreamRender(state);
  let reload = false;
  let removed = canceled;
  try {
    const data = await _teamStreamFeedbackWrite(state, season, input);
    if (!current()) return;
    if (data.seasonId !== season || (canceled ? data.postId : data.item?.id) !== postId) {
      throw new Error("Couldn’t confirm the change. Check the schedule and try again.");
    }
    removed ||= data.item?.status === "published";
    if (removed) view.items = view.items.filter((item) => item.id !== postId);
    else view.items = view.items.map((item) => item.id === postId ? data.item : item)
      .sort((a, b) => a.publishAt - b.publishAt || a.id.localeCompare(b.id));
    view.edit = null;
    reload = true;
    showToast(canceled ? "Scheduled post canceled" : removed ? "Post already published" : "Post rescheduled", { type: "success" });
  } catch (error) {
    if (!current()) return;
    if (error.status === 404 || error.status === 409) {
      view.items = view.items.filter((item) => item.id !== postId);
      view.edit = null;
      removed = true;
      reload = true;
    }
    const fields = document.getElementById("teamStreamRescheduleFields");
    if (!canceled && view.edit?.id === postId && fields) _teamStreamShowRescheduleError(fields, error.message);
    else showToast(error.message, { type: "warning" });
  } finally {
    if (current()) {
      view.write = null;
      _teamStreamRender(state);
      if (!view.edit) _teamStreamScheduleFocus(removed ? null : postId);
      if (reload) void _teamStreamLoadManagement(state);
    }
  }
}

async function _teamStreamChangeVisibility(state, post, action) {
  if (!state?.canPublish || state.visibilityWrite || !Number.isSafeInteger(post?.visibilityRevision) ||
      post.pending || !_teamStreamBoardVisible()) return;
  const { id, visibilityRevision } = post;
  const seasonId = state.seasonId;
  const request = { id };
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.visibilityWrite === request;
  state.visibilityWrite = request;
  _teamStreamRender(state);
  const restore = action === "restore";
  let restored = false;
  let archiveConflict = false;
  try {
    const data = await _teamStreamFeedbackWrite(state, seasonId, { action, postId: id, visibilityRevision });
    if (!current()) return;
    if (data.postId !== id || data.seasonId !== seasonId || (data.withdrawnAt === null) !== restore) {
      throw new Error("Couldn’t confirm the change. Refresh the Bulletin Board and try again.");
    }
    state.load?.controller.abort();
    state.load = null;
    restored = restore;
    if (restore && post.hasEvent) invalidateTeamCalendarVisibility(state.owner, id);
    if (!restore) {
      _teamStreamForgetPost(state, id);
      if (Number.isSafeInteger(data.pinRevision) && data.pinRevision >= (state.pinRevision || 0)) state.pinRevision = data.pinRevision;
      if (state.detailId === id || state.inlineThread?.postId === id) {
        state.detailRequest?.abort();
        state.detailRequest = null;
        state.inlineThread = null;
        if (state.detailId === id) showTeamStreamFeed();
      }
    }
    showToast(restore ? "Post restored" : "Post withdrawn", { type: "success" });
  } catch (error) {
    if (current()) {
      archiveConflict = restore && (error.status === 404 || error.status === 409);
      showToast(error.message, { type: "warning" });
    }
  } finally {
    if (current()) {
      const archive = state.managementView?.kind === "withdrawn" ? state.managementView : null;
      if (archive && (restored || archiveConflict)) {
        archive.load?.abort();
        archive.load = null;
        archive.items = archive.items.filter((item) => item.id !== id);
      }
      state.visibilityWrite = null;
      _teamStreamRender(state);
      _teamStreamInvalidateFeedFilters(state);
      if (archive && archiveConflict) void _teamStreamLoadManagement(state);
      else if (state.feedFilter === "all") void _teamStreamLoadVisibleFeed(state);
      if (_teamStreamBoardVisible() && !document.activeElement?.closest("#bulletinboard")) {
        const target = restore && state.managementView?.kind === "withdrawn"
          ? document.querySelector('[data-action="closeTeamStreamManagement"]') : document.getElementById("teamStreamWithdrawnBtn");
        target?.focus({ preventScroll: true });
      }
    }
  }
}

async function copyTeamStreamLink(target, trigger) {
  const [postId, messageId, extra] = String(target || "").split(":");
  const state = _teamStream;
  const post = state && _teamStreamPost(state, postId);
  if (extra !== undefined || !state?.seasonVerified || !_teamStreamIsCurrent(state) || !post || post.pending ||
      (!_teamStreamBoardVisible() && !_teamStreamHomeVisible())) return false;
  if (messageId !== undefined) {
    const { thread } = _teamStreamOpenThread();
    if (thread?.postId !== postId || !_teamStreamCanCopyMessageLink(thread.messages.get(messageId))) return false;
  }

  const seasonId = state.seasonId;
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId &&
    (_teamStreamBoardVisible() || _teamStreamHomeVisible());
  const url = new URL("/", window.location.origin);
  url.searchParams.set("tab", "bulletinboard");
  url.searchParams.set("post", postId);
  if (messageId) url.searchParams.set("message", messageId);
  const label = messageId ? "Reply link" : "Post link";

  const wrap = trigger instanceof Element ? _getMenuWrapFromEventTarget(trigger) : null;
  if (wrap) closeAnchoredMenu(wrap);
  try {
    await navigator.clipboard.writeText(url.href);
    if (current()) showToast(`${label} copied`, { type: "success" });
    return true;
  } catch {
    if (!current()) return false;
    if (!wrap && trigger instanceof HTMLElement && trigger.getClientRects().length) {
      trigger.focus({ preventScroll: true });
    }
    const dialog = showModal(
      `Select and copy the link below.
<input class="custom-modal-input" type="text" name="team-stream-link" aria-label="${label}" value="${escapeAttr(url.href)}" data-team-stream-copy-url data-auth-allow-input="true" readonly>`,
      { title: `Copy ${label.toLowerCase()}`, iconName: "link" },
    );
    const field = Array.from(document.querySelectorAll("[data-team-stream-copy-url]")).at(-1);
    requestAnimationFrame(() => {
      if (!field?.isConnected || !current()) return;
      field.focus({ preventScroll: true });
      field.select();
    });
    await dialog;
    return false;
  }
}

function openTeamStreamConversationPreference(postId, trigger) {
  if (_teamStreamConversationView || !canAccessTab("bulletinboard") || typeof postId !== "string" || !postId) return false;
  const state = _teamStreamState();
  if (!state) return false;
  const wrap = trigger instanceof Element ? _getMenuWrapFromEventTarget(trigger) : null;
  const returnFocus = wrap?.querySelector(".team-stream-post-menu-trigger") || trigger;
  if (wrap) closeAnchoredMenu(wrap, { returnFocus: false });

  const overlay = document.createElement("div");
  overlay.id = "teamStreamConversationPreferenceOverlay";
  overlay.className = "custom-modal-overlay team-stream-conversation-overlay visible";
  overlay.dataset.action = "closeTeamStreamConversationPreferenceOverlay";
  const choices = Object.entries(TEAM_STREAM_CONVERSATION_OPTIONS).map(([key, { label, icon, description }]) =>
    `<button type="button" class="btn btn-secondary" data-action="saveTeamStreamConversationPreference" data-arg="${key}"
      aria-label="${label}" aria-describedby="teamStreamConversation-${key}" aria-pressed="false">
      ${communicationIcon(icon)}<span><strong>${label}</strong>
        <small id="teamStreamConversation-${key}">${description}</small></span>
      <span class="team-stream-conversation-selected">${communicationIcon("check")}</span>
    </button>`).join("");
  overlay.innerHTML = `<section class="custom-modal team-stream-conversation-dialog" role="dialog" aria-modal="true"
      aria-labelledby="teamStreamConversationTitle">
    <header class="custom-modal-header team-stream-conversation-head">
      <h2 id="teamStreamConversationTitle" class="custom-modal-title">${communicationIcon("bell")} Conversation alerts</h2>
      <button type="button" class="btn btn-ghost" data-action="closeTeamStreamConversationPreference"
        aria-label="Close conversation alerts">${communicationIcon("x")}</button>
    </header>
    <div class="custom-modal-body team-stream-conversation-body">
      <p class="team-stream-status" data-team-stream-conversation-status role="status"></p>
      <div class="team-stream-conversation-choices" data-team-stream-conversation-choices hidden>${choices}</div>
      <button type="button" class="btn btn-secondary" data-action="retryTeamStreamConversationPreference" hidden>
        Retry loading conversation alerts
      </button>
    </div>
  </section>`;
  const view = {
    state, postId, overlay, trigger: returnFocus,
    source: wrap?.closest("#teamStreamHome, #teamStreamBody"),
    options: overlay.querySelector("[data-team-stream-conversation-choices]"),
    status: overlay.querySelector("[data-team-stream-conversation-status]"),
    retry: overlay.querySelector('[data-action="retryTeamStreamConversationPreference"]'),
    preference: null, seasonId: undefined, load: null,
  };
  _teamStreamConversationView = view;
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: '[data-action="closeTeamStreamConversationPreference"]', returnFocus,
    onEscape: () => closeTeamStreamConversationPreference(),
  });
  void retryTeamStreamConversationPreference();
  return true;
}

function closeTeamStreamConversationPreference({ returnFocus = true } = {}) {
  const view = _teamStreamConversationView;
  if (!view) return;
  _teamStreamConversationView = null;
  view.load?.abort();
  closeLayer(view.overlay.id, { returnFocus });
  view.overlay.remove();
  if (returnFocus && !view.trigger?.getClientRects().length) {
    const replacement = view.trigger?.id ? document.getElementById(view.trigger.id) :
      Array.from(view.source?.querySelectorAll(".team-stream-post-menu-trigger") || [])
        .find((button) => button.dataset.arg === view.postId && button.getClientRects().length);
    replacement?.focus({ preventScroll: true });
  }
}

function _teamStreamConversationIsCurrent(view) {
  return view === _teamStreamConversationView && _teamStreamIsCurrent(view.state);
}

function _teamStreamRememberConversationPreference(state, postId, seasonId, preference) {
  state.conversationWrites.set(postId, { preference, seasonId, version: ++state.version });
  const post = state.seasonId === seasonId ? _teamStreamPost(state, postId) : null;
  if (!post || post.pending || post.conversationPreference === preference) return;
  const updated = { ...post, conversationPreference: preference };
  if (state.posts.has(postId)) state.posts.set(postId, updated);
  if (state.pinPost?.id === postId) state.pinPost = updated;
  _teamStreamRender(state);
}

async function retryTeamStreamConversationPreference() {
  const view = _teamStreamConversationView;
  if (!view || view.load || !_teamStreamConversationIsCurrent(view)) return false;
  const { state, postId } = view;
  const controller = new AbortController();
  view.load = controller;
  view.retry.hidden = view.options.hidden = true;
  view.status.textContent = "Checking conversation alerts…";
  try {
    // A previous dialog can close while its idempotent write is still in flight.
    await state.conversationRequests.get(postId)?.catch(() => {});
    if (!_teamStreamConversationIsCurrent(view)) return false;
    const data = await _teamStreamRead(new URLSearchParams({ post: postId, conversation: "1" }), controller);
    if (!_teamStreamConversationIsCurrent(view)) return false;
    if (data.postId !== postId || (data.seasonId !== null && typeof data.seasonId !== "string") ||
        !Object.hasOwn(TEAM_STREAM_CONVERSATION_OPTIONS, data.conversationPreference)) {
      throw new Error("This conversation’s alerts are unavailable.");
    }
    view.seasonId = data.seasonId;
    view.preference = data.conversationPreference;
    view.unconfirmed = false;
    const card = _teamStreamPost(state, postId);
    if (card && state.seasonId === view.seasonId && card.conversationPreference !== view.preference) {
      _teamStreamRememberConversationPreference(state, postId, view.seasonId, view.preference);
    }
    for (const button of view.options.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.arg === view.preference));
    }
    view.status.textContent = "";
    view.options.hidden = false;
    return true;
  } catch (error) {
    if (!_teamStreamConversationIsCurrent(view)) return false;
    const unavailable = error.status === 403 || error.status === 404;
    view.status.textContent = unavailable ? "This conversation is no longer available." : navigator.onLine === false
      ? "Reconnect to check conversation alerts." : "Couldn’t load conversation alerts.";
    view.retry.hidden = unavailable;
    return false;
  } finally {
    if (view.load === controller) view.load = null;
  }
}

async function saveTeamStreamConversationPreference(preference) {
  const view = _teamStreamConversationView;
  if (!view || !view.preference || view.load || !_teamStreamConversationIsCurrent(view) ||
      !Object.hasOwn(TEAM_STREAM_CONVERSATION_OPTIONS, preference)) return false;
  const { state, postId, seasonId } = view;
  if (state.conversationRequests.has(postId)) return false;
  if (navigator.onLine === false) {
    view.status.textContent = "Reconnect to change conversation alerts.";
    return false;
  }
  if (preference === view.preference && !view.unconfirmed) {
    closeTeamStreamConversationPreference();
    return true;
  }
  const buttons = view.options.querySelectorAll("button");
  view.options.setAttribute("aria-busy", "true");
  for (const button of buttons) button.setAttribute("aria-disabled", "true");
  view.status.textContent = "Saving conversation alerts…";
  const request = _teamStreamFeedbackWrite(state, seasonId, { action: "conversation-preference", postId, preference });
  state.conversationRequests.set(postId, request);
  try {
    const data = await request;
    if (!_teamStreamIsCurrent(state)) return false;
    if (data.postId !== postId || data.seasonId !== seasonId || data.conversationPreference !== preference) {
      throw new Error("Couldn’t confirm the change.");
    }
    _teamStreamRememberConversationPreference(state, postId, seasonId, preference);
    if (_teamStreamConversationIsCurrent(view)) {
      closeTeamStreamConversationPreference();
      showToast(TEAM_STREAM_CONVERSATION_OPTIONS[preference].receipt, { type: "success" });
    }
    return true;
  } catch (error) {
    if (!_teamStreamConversationIsCurrent(view)) return false;
    const unavailable = error.status === 403 || error.status === 404;
    view.unconfirmed = !error.status || error.status >= 500;
    view.status.textContent = unavailable ? "This conversation is no longer available." : navigator.onLine === false
      ? "Reconnect to change conversation alerts." : error.status === 409
        ? "The conversation changed. Check its current alerts before trying again." : "Couldn’t confirm the change. Choose an option to retry.";
    view.options.hidden = unavailable || error.status === 409;
    view.retry.hidden = error.status !== 409;
    return false;
  } finally {
    if (state.conversationRequests.get(postId) === request) state.conversationRequests.delete(postId);
    view.options.removeAttribute("aria-busy");
    for (const button of buttons) button.removeAttribute("aria-disabled");
  }
}

async function toggleTeamStreamSaved(id, trigger) {
  const state = _teamStream;
  const post = state && _teamStreamPost(state, id);
  if (!state?.seasonVerified || !_teamStreamIsCurrent(state) || !_teamStreamCanSave() || !post || post.pending ||
      state.saveRequests.has(id) || (!_teamStreamBoardVisible() && !_teamStreamHomeVisible())) return false;
  const wrap = trigger instanceof Element ? _getMenuWrapFromEventTarget(trigger) : null;
  if (wrap) closeAnchoredMenu(wrap);
  if (navigator.onLine === false) {
    showToast("You’re offline. Reconnect to update Saved.", { type: "warning" });
    return false;
  }

  const seasonId = state.seasonId;
  const request = { saved: post.saved !== true };
  const current = () => _teamStreamIsCurrent(state) && state.seasonId === seasonId && state.saveRequests.get(id) === request;
  state.saveRequests.set(id, request);
  _teamStreamRender(state);
  if (wrap && !wrap.isConnected && state.feedFilter === "saved") {
    document.querySelector('#teamStreamBody [data-action="setTeamStreamFeedFilter"][data-arg="saved"]')?.focus({ preventScroll: true });
  }

  let reload = false;
  try {
    const data = await _teamStreamFeedbackWrite(state, seasonId, { action: "save-post", postId: id, saved: request.saved });
    if (!current()) return false;
    if (data.postId !== id || data.seasonId !== seasonId || data.saved !== request.saved) {
      throw new Error("Couldn’t confirm the change. Try again.");
    }

    const card = _teamStreamPost(state, id);
    if (card) {
      const updated = { ...card, saved: data.saved };
      if (state.posts.has(id)) state.posts.set(id, updated);
      if (state.pinPost?.id === id) state.pinPost = updated;
    }
    state.savedVersions.set(id, ++state.version);
    const page = _teamStreamFeedPage(state, "saved");
    page.postIds = page.postIds.filter((postId) => postId !== id);
    if (data.saved && card) page.postIds.unshift(id);
    reload = true;
    showToast(data.saved ? "Post saved" : "Removed from Saved", { type: "success" });
    return true;
  } catch (error) {
    if (!current()) return false;
    if (error.code === "stream_post_unavailable") {
      _teamStreamForgetPost(state, id);
      if (state.detailId === id) state.detailError = "This team post is no longer available.";
      _teamStreamRender(state);
      _teamStreamInvalidateFeedFilters(state, "saved");
    }
    const message = navigator.onLine === false ? "You’re offline. Reconnect to update Saved." :
      error.status ? error.message : "Couldn’t confirm the change. Try again.";
    showToast(message, { type: "warning" });
    return false;
  } finally {
    if (current()) {
      state.saveRequests.delete(id);
      _teamStreamRender(state);
      if (reload) _teamStreamInvalidateFeedFilters(state, "saved");
    }
  }
}

function _teamStreamForgetPost(state, id) {
  const event = _teamStreamPost(state, id)?.event;
  state.saveRequests.delete(id);
  state.savedVersions.delete(id);
  state.conversationWrites.delete(id);
  state.posts.delete(id);
  state.filterOnlyPosts.delete(id);
  for (const page of state.filterPages.values()) page.postIds = page.postIds.filter((postId) => postId !== id);
  state.writes.set(id, ++state.version);
  state.threads.delete(id);
  _teamStreamRemoveSearchResults(state, id);
  if (state.pinnedPostId === id) {
    state.pinnedPostId = null;
    state.pinPost = null;
  }
  if (event) invalidateTeamCalendarVisibility(state.owner, id);
}

function teamStreamForgetRemovedEvent(id, seasonId) {
  const state = _teamStreamState();
  if (!state || (state.seasonId !== undefined && state.seasonId !== seasonId)) return;
  _teamStreamForgetPost(state, id);
  _teamStreamRender(state);
  _teamStreamInvalidateFeedFilters(state);
}

function teamStreamRemovePendingPost(id) {
  const state = _teamStream;
  if (!state || !_teamStreamIsCurrent(state) || !state.posts.get(id)?.pending) return false;
  state.posts.delete(id);
  state.writes.delete(id);
  _teamStreamRender(state);
  return true;
}

function _teamStreamStudyAttrs(postId, selector = {}) {
  return `data-action="openTeamStreamPresentation" data-arg="${escapeAttr(JSON.stringify({ postId, ...selector }))}"`;
}

function _teamStreamAvatarHtml(name) {
  const words = String(name || "Team member").trim().split(/\s+/u).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words.at(-1) : ""]
    .map((word) => Array.from(word || "")[0] || "").join("").toLocaleUpperCase() || "BC";
  const tone = Array.from(initials).reduce((total, letter) => total + letter.codePointAt(0), 0) % 4;
  return `<span class="team-stream-avatar" data-team-stream-avatar-tone="${tone}" aria-hidden="true">${escapeHtml(initials)}</span>`;
}

function _teamStreamDateHtml(createdAt) {
  const date = new Date(Number(createdAt) * 1000);
  return Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${escapeHtml(
    date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  )}</time>` : "";
}

function _teamStreamEmojiHtml(fieldId) {
  return `<div class="team-stream-emoji" data-team-stream-emoji="${fieldId}">
    <button type="button" class="btn btn-ghost team-stream-emoji-toggle" data-action="toggleTeamStreamEmoji"
      aria-label="Add emoji" aria-expanded="false" aria-controls="${fieldId}EmojiChoices">${communicationIcon("mood-smile")} Emoji</button>
    <div class="team-stream-emoji-choices" id="${fieldId}EmojiChoices" role="group" aria-label="Choose an emoji" hidden>
      ${Object.entries(TEAM_STREAM_EMOJI).map(([id, [emoji, label]]) => `<button type="button" class="btn btn-ghost"
        data-action="insertTeamStreamEmoji" data-arg="${id}" aria-label="${label}">${emoji}</button>`).join("")}
    </div>
  </div>`;
}

function _teamStreamCloseEmojiPicker(container) {
  const picker = container.querySelector("[data-team-stream-emoji]");
  if (!picker) return false;
  const choices = picker.querySelector(".team-stream-emoji-choices");
  if (choices.hidden) return false;
  choices.hidden = true;
  const toggle = picker.querySelector(".team-stream-emoji-toggle");
  toggle.setAttribute("aria-expanded", "false");
  if (choices.contains(document.activeElement)) toggle.focus({ preventScroll: true });
  return true;
}

function toggleTeamStreamEmoji(button) {
  const picker = button?.closest("[data-team-stream-emoji]");
  const text = document.getElementById(picker?.dataset.teamStreamEmoji || "");
  if (!text || text.disabled || text.readOnly || !text.getClientRects().length) return;
  const choices = picker.querySelector(".team-stream-emoji-choices");
  choices.hidden = !choices.hidden;
  button.setAttribute("aria-expanded", String(!choices.hidden));
}

function insertTeamStreamEmoji(id, button) {
  if (!Object.hasOwn(TEAM_STREAM_EMOJI, id)) return;
  const picker = button?.closest("[data-team-stream-emoji]");
  const text = document.getElementById(picker?.dataset.teamStreamEmoji || "");
  if (!text || text.disabled || text.readOnly || !text.getClientRects().length) return;
  const [emoji] = TEAM_STREAM_EMOJI[id];
  const { selectionStart: start, selectionEnd: end } = text;
  if (text.value.length - end + start + emoji.length > text.maxLength) {
    showToast("Shorten your message to add another emoji.", { type: "info" });
    return;
  }
  text.setRangeText(emoji, start, end, "end");
  text.dispatchEvent(new Event("input", { bubbles: true }));
  text.focus({ preventScroll: true });
  _teamStreamCloseEmojiPicker(picker.parentElement);
}

function _teamStreamBodyHtml(post, limit) {
  const original = String(post.body || "");
  const body = original.slice(0, limit);
  const mentions = [...(Array.isArray(post.mentions) ? post.mentions : []), ...(Array.isArray(post.tags) ? post.tags : [])];
  let markup = "";
  let position = 0;
  for (const item of mentions.sort((a, b) => a.start - b.start)) {
    const { start, end, kind, id } = item;
    const tag = kind === "player" || kind === "group";
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < position || end > body.length ||
        end <= start || (!tag && (!["play", "practice"].includes(kind) || !id))) continue;
    markup += teamStreamFormattedHtml(body, post.bodyFormat, position, start);
    const text = teamStreamFormattedHtml(body, post.bodyFormat, start, end, false);
    markup += tag ? `<span class="team-stream-mention" data-team-stream-tag="${kind}">${text}</span>`
      : item.available === false || post.pending
      ? `<span class="team-stream-mention${item.available === false ? " is-unavailable" : ""}">${text}${item.available === false ? " (unavailable)" : ""}</span>`
      : `<button type="button" class="team-stream-mention" ${_teamStreamStudyAttrs(post.id, { [kind]: id })}>${text}</button>`;
    position = end;
  }
  return markup + teamStreamFormattedHtml(body, post.bodyFormat, position) + (original.length > body.length ? "…" : "");
}

// These are play-family pictograms. The actual diagram, when released, sits above them.
const _TEAM_STREAM_PLAY_ROUTES = new Map([
  ["run", '<path d="M64 70V52L49 37V17m-7 7 7-7 7 7M68 43h16m-8-8v16"/>'],
  ["pass", '<path d="M41 70V53Q41 39 58 37h9m-7-6 7 6-7 6M81 70V18m-7 7 7-7 7 7"/>'],
  ["rpo", '<path d="M61 70V53L42 37V23m-7 7 7-7 7 7"/><path d="M61 53q13-15 28-17m-8-5 8 5-5 8" stroke-dasharray="5 5"/>'],
  ["screen", '<path d="M54 68H32q-9 0-9-9V42m-7 7 7-7 7 7M49 36l8 8m0-8-8 8M68 36l8 8m0-8-8 8M87 36l8 8m0-8-8 8"/>'],
  ["quick", '<path d="M41 69V51l19-19m-10 0h10v10M73 69V51l19-19m-10 0h10v10"/>'],
  ["play-action", '<path d="M58 69h15" stroke-dasharray="4 4"/><path d="M58 69v-9q0-10 8-16l25-23m-10 0h10v10"/><circle cx="81" cy="69" r="4"/>'],
  ["run-option", '<path d="M64 70V57L40 33V20m-7 7 7-7 7 7M64 57l23-24V20m-7 7 7-7 7 7"/>'],
  ["movement", '<path d="M29 59q19 14 52 5l19-9m-10-4 10 4-4 10"/><circle cx="28" cy="47" r="5"/><circle cx="100" cy="42" r="5" stroke-dasharray="3 4"/>'],
  ["drop", '<path d="M48 49v25m-7-7 7 7 7-7" stroke-dasharray="4 4"/><path d="M64 69q0-25 25-46m-10 0h10v10"/>'],
  ["tricks", '<path d="M41 67h40a10 10 0 0 0 0-20H51a10 10 0 0 1 0-20h19m-7-7 7 7-7 7"/><circle cx="30" cy="67" r="4"/>'],
  ["default", '<path d="M43 66q-4-19 9-31t34-17q5 20-9 33T43 66Z"/><path d="m55 55 19-22m-16 10 8 7m-3-13 8 7"/>'],
]);

function _teamStreamPlayKind(type) {
  const compact = type.toLowerCase().replace(/[^a-z]/g, "");
  const aliases = { playaction: "play-action", playpass: "play-action", runoption: "run-option", option: "run-option", trick: "tricks" };
  const kind = Object.hasOwn(aliases, compact) ? aliases[compact] : compact;
  return _TEAM_STREAM_PLAY_ROUTES.has(kind) ? kind : "default";
}

function _teamStreamPlayTile(post, play) {
  const available = play.available !== false;
  const playType = String(play.type || "").trim();
  const kind = _teamStreamPlayKind(playType);
  const hasDiagram = available && !post.pending && play.diagramVersion;
  const image = hasDiagram
    ? `<img src="/images/file?${escapeAttr(new URLSearchParams({ sig: play.id, expectedVersion: play.diagramVersion, preview: "1" }).toString())}" alt="" loading="lazy" decoding="async">` : "";
  const label = escapeHtml(play.label || "Play");
  const contents = `<span class="team-stream-thumbnail" data-team-stream-diagram="${hasDiagram ? "loading" : "fallback"}" aria-hidden="true">
    <svg class="team-stream-play-sketch" viewBox="0 0 128 88" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" focusable="false">
      <path class="team-stream-play-field" d="M0 18h128M0 42h128M0 66h128M39 28v3m0 22v3m50-28v3m0 22v3" stroke-width="1.5"/>
      <g stroke-width="3.5">${_TEAM_STREAM_PLAY_ROUTES.get(kind)}</g>
    </svg>${image}</span>
    <span class="team-stream-play-name">${label}${playType ? `<small class="team-stream-play-type">${escapeHtml(playType)}</small>` : ""}${available ? "" : "<small>Unavailable</small>"}</span>`;
  const attrs = `class="team-stream-play" data-team-stream-play-type="${kind}"`;
  return available && !post.pending
    ? `<button type="button" ${attrs} aria-label="Study ${escapeAttr(play.label || "Play")}"${playType ? ` aria-description="${escapeAttr(playType)}"` : ""} ${_teamStreamStudyAttrs(post.id, { play: play.id })}>${contents}</button>`
    : `<div ${attrs}>${contents}</div>`;
}

const TEAM_STREAM_EVENT_LABELS = { practice: "Practice", game: "Game", meeting: "Meeting", deadline: "Deadline",
  weight_room: "Weight room", team_event: "Team event" };
const TEAM_STREAM_EVENT_ICONS = { practice: "clipboard-list", game: "ball-american-football", meeting: "users", deadline: "clock",
  weight_room: "barbell", team_event: "calendar" };

function _teamStreamEventTime(date, time) {
  const value = time ? `${date}T${time}` : date;
  const wallTime = new Date(`${date}T${time || "00:00"}:00Z`);
  if (!Number.isFinite(wallTime.getTime())) return "";
  const format = time ? { hour: "numeric", minute: "2-digit" }
    : { weekday: "short", month: "short", day: "numeric", year: "numeric" };
  return `<time datetime="${escapeAttr(value)}">${escapeHtml(wallTime.toLocaleString(undefined, {
    ...format, timeZone: "UTC",
  }))}</time>`;
}

function _teamStreamEventZone(event) {
  if (!event.timeZone) return "";
  try {
    const formatter = new Intl.DateTimeFormat(undefined, { timeZone: event.timeZone, timeZoneName: "longGeneric" });
    const name = formatter.formatToParts(new Date(`${event.date}T12:00:00Z`)).find((part) => part.type === "timeZoneName");
    if (name) return name.value;
  } catch (_) { /* Older browsers can show the saved time-zone identifier. */ }
  return event.timeZone.replaceAll("_", " ");
}

function _teamStreamEventWhen(event) {
  const day = _teamStreamEventTime(event.date);
  const endDay = event.endDate && event.endDate !== event.date ? _teamStreamEventTime(event.endDate) : "";
  if (!event.startTime) return `${day}${endDay ? ` – ${endDay}` : ""}${event.kind === "deadline" ? "" : " · All day"}`;
  const start = _teamStreamEventTime(event.date, event.startTime);
  const end = event.endTime ? _teamStreamEventTime(event.endDate || event.date, event.endTime) : "";
  return `${day} · ${start}${end ? ` – ${endDay ? `${endDay} · ` : ""}${end}` : ""} <span>${escapeHtml(_teamStreamEventZone(event))}</span>`;
}

function _teamStreamEventHtml(post, view) {
  const event = post.event;
  if (!event || !Object.hasOwn(TEAM_STREAM_EVENT_LABELS, event.kind) || !event.title || !event.date) return "";
  const canceled = event.status === "canceled";
  const postponed = event.status === "postponed";
  const updated = !canceled && !postponed && event.sequence > 0;
  const calendar = `/api/team-stream?${new URLSearchParams({ post: post.id, calendar: "1" })}`;
  const calendarLabel = updated ? "Add updated date" : view === "calendar" ? "Add to personal calendar" : "Add to calendar";
  const calendarLinks = post.pending || canceled || postponed ? "" : `<a class="btn btn-primary" data-team-stream-calendar="ical"
    href="${escapeAttr(calendar)}" target="_blank" rel="noopener noreferrer">${communicationIcon("calendar")} ${calendarLabel}</a>
    <a class="btn btn-ghost" data-team-stream-calendar="google" href="${escapeAttr(`${calendar}&provider=google`)}"
      target="_blank" rel="noopener noreferrer" aria-label="Add to Google Calendar">${communicationIcon("external-link")} Google Calendar</a>`;
  const practice = event.practiceId && !post.pending
    ? event.practiceAvailable === false
      ? '<span class="team-stream-event-unavailable">Published practice unavailable</span>'
      : `<button type="button" class="btn btn-ghost" ${_teamStreamStudyAttrs(post.id, { practice: event.practiceId })}>${communicationIcon("clipboard-list")} Open published practice</button>`
    : "";
  const edit = !post.pending && post.canEdit === true
    ? `<button type="button" class="btn btn-ghost" data-action="openTeamStreamEventEditor" data-arg="${escapeAttr(post.id)}">${communicationIcon("pencil")} ${canceled ? "Remove from calendar" : postponed ? "Set new date" : "Edit event"}</button>` : "";
  const status = postponed ? "Postponed · date TBA" : canceled ? "Event canceled" : updated ? "Event updated" : "";
  return `<section class="team-stream-event" data-team-stream-event="${event.kind}"${status ? ` data-team-stream-event-status="${canceled ? "canceled" : "updated"}"` : ""}>
    <div class="team-stream-event-details">
      <div class="team-stream-event-kinds"><p class="team-stream-event-type">${communicationIcon(TEAM_STREAM_EVENT_ICONS[event.kind])} ${TEAM_STREAM_EVENT_LABELS[event.kind]}</p>
        ${status ? `<span class="team-stream-event-status">${communicationIcon(canceled ? "x" : "refresh")} ${status}</span>` : ""}</div>
      <h3>${postponed ? "POSTPONED · " : ""}${escapeHtml(event.title)}</h3>
      <p class="team-stream-event-when">${communicationIcon("calendar")} ${postponed ? "Originally " : ""}${_teamStreamEventWhen(event)}</p>
      ${event.previousDates?.length ? `<p>Rescheduled from ${event.previousDates.map(({ date, startTime }) => `${_teamStreamEventTime(date)}${startTime ? ` · ${_teamStreamEventTime(date, startTime)}` : ""}`).join(", ")}</p>` : ""}
      ${event.location ? `<p>${communicationIcon("map-pin")} ${escapeHtml(event.location)}</p>` : ""}
      ${canceled || postponed ? '<p class="team-stream-event-copy">If you added this event individually, remove that copy from your calendar.</p>' :
        updated ? '<p class="team-stream-event-copy">If you added this event individually, check for a duplicate after adding the updated event.</p>' : ""}
    </div>
    ${_teamEventRsvpHtml(post, view)}
    ${calendarLinks || practice || edit ? `<div class="team-stream-event-actions">${calendarLinks}${practice}${edit}</div>` : ""}
  </section>`;
}

function _teamStreamCardType(post, plays) {
  if (post.event) return ["event", "Calendar event"];
  if (post.playReview) return ["review", "Play review", "clipboard-list"];
  if (post.poll) return ["poll", "Poll", "chart-bar"];
  if (plays.length || post.mentions?.some(({ kind }) => kind === "play" || kind === "practice")) {
    return ["plays", plays.length > 1 ? "Plays" : "Play", "ball-american-football"];
  }
  return ["post", "Post"];
}

function teamStreamAudienceLabel(audience) {
  if (audience?.kind === "staff") return "Staff only";
  if (audience?.kind === "groups") return audience.groups?.map(({ label }) => label).join(", ") || "Roster groups";
  return "Whole team";
}

function _teamStreamCardHtml(post, view, savedView) {
  const plays = Array.isArray(post.plays) ? post.plays : [];
  const [kind, kindLabel, kindIcon] = _teamStreamCardType(post, plays);
  const available = plays.filter((play) => play.available !== false).length;
  const limit = view === "home" ? 1 : plays.length;
  const bodyLimit = view === "home" ? 160 : view === "feed" ? 340 : Infinity;
  const truncated = String(post.body || "").length > bodyLimit;
  const author = post.authorName || "Coach";
  const pendingCopy = { retry: "Send unconfirmed", queued: "Waiting to send", sending: "Posting…" }[post.status] || "Posting…";
  const pending = post.pending
    ? `<span class="team-stream-post-status" role="status">${communicationIcon(post.status === "retry" ? "alert-triangle" : "loader")} ${pendingCopy}</span>` : "";
  const group = available && plays.length > 1 && !post.pending
    ? `<button type="button" class="btn btn-primary team-stream-study" ${_teamStreamStudyAttrs(post.id)}>${communicationIcon("player-play")} Study ${available} ${available === 1 ? "play" : "plays"}</button>` : "";
  const details = view !== "detail" && !post.pending && (savedView || (!post.playReview && (view === "home" || truncated)))
    ? `<button type="button" class="btn btn-ghost" data-action="openTeamStreamPost" data-arg="${escapeAttr(post.id)}">Read post</button>` : "";
  const retry = post.pending && post.status === "retry"
    ? `<button type="button" class="btn btn-secondary" data-action="retryTeamStreamPost" data-arg="${escapeAttr(post.id)}">${communicationIcon("refresh")} Retry post</button>` : "";
  const edit = !post.pending && post.canEdit === true
    ? `<button type="button" data-action="openTeamStreamPostEditor" data-arg="${escapeAttr(post.id)}">${communicationIcon("pencil")} Edit post</button>` : "";
  const pin = view !== "home" && !post.pending && !post.audience
    ? `<button type="button" class="team-stream-pin" data-action="toggleTeamStreamPin" data-arg="${escapeAttr(post.id)}" hidden>${communicationIcon("pin")} <span data-team-stream-pin-action-label>Pin post</span></button>` : "";
  const withdraw = view !== "home" && !post.pending && Number.isSafeInteger(post.visibilityRevision)
    ? `<button type="button" data-action="withdrawTeamStreamPost" data-arg="${escapeAttr(post.id)}">${communicationIcon("archive")} Withdraw post</button>` : "";
  const reminders = view !== "home" && typeof canManageTeamStreamReminders === "function" && canManageTeamStreamReminders(post)
    ? `<button type="button" data-action="openTeamStreamReminders" data-arg="${escapeAttr(post.id)}"
      aria-haspopup="dialog">${communicationIcon("bell")} Reminders</button>` : "";
  const save = !post.pending && _teamStreamCanSave()
    ? `<button type="button" data-action="toggleTeamStreamSaved" data-arg="${escapeAttr(post.id)}">
      ${communicationIcon("bookmark")} <span data-team-stream-save-action-label>Save post</span></button>` : "";
  const conversation = !post.pending && Object.hasOwn(TEAM_STREAM_CONVERSATION_OPTIONS, post.conversationPreference)
    ? `<button type="button" data-action="openTeamStreamConversationPreference" data-arg="${escapeAttr(post.id)}"
      aria-label="Conversation alerts" aria-haspopup="dialog">${communicationIcon("bell")} <span>Conversation alerts
      <small class="team-stream-conversation-menu-state" data-team-stream-conversation-menu-state hidden></small></span></button>` : "";
  const copy = !post.pending
    ? `<button type="button" data-action="copyTeamStreamLink" data-arg="${escapeAttr(post.id)}">${communicationIcon("link")} Copy link</button>` : "";
  const duplicate = !post.pending && canPublishTeamStream()
    ? `<button type="button" data-action="duplicateTeamStreamPost" data-arg="${escapeAttr(post.id)}">${communicationIcon("copy")} Duplicate post</button>` : "";
  const options = copy || edit || pin || withdraw || reminders ? `<div class="tool-menu-wrap team-stream-post-menu" data-anchored${copy || edit || withdraw || reminders ? "" : " hidden"}>
    <button type="button" class="btn btn-ghost team-stream-post-menu-trigger" data-action="toggleParentOpen"
      data-arg="${escapeAttr(post.id)}" aria-label="Post options" aria-haspopup="menu" aria-expanded="false">${communicationIcon("dots")}</button>
    <div class="tool-menu team-stream-post-options" aria-label="Post options">${edit}${reminders}${pin}${save}${conversation}${copy}${duplicate}${withdraw}</div>
  </div>` : "";
  return `<article class="team-stream-card team-stream-card--${view}" data-team-stream-post="${escapeAttr(post.id)}"
    data-team-stream-card-kind="${kind}"${post.pending ? ' data-team-stream-pending="true"' : ""}>
    <div class="team-stream-card-content">
    <header class="team-stream-card-head">
      ${_teamStreamAvatarHtml(author)}
      <div class="team-stream-byline"><strong>${escapeHtml(author)}</strong>
        <div class="team-stream-post-date">${_teamStreamDateHtml(post.createdAt)}${post.editedAt ? '<span class="team-stream-edited-label">Edited</span>' : ""}</div>
        ${post.audience ? `<span class="team-stream-audience-label">${communicationIcon(post.audience.kind === "staff" ? "lock" : "users")} Audience · ${escapeHtml(teamStreamAudienceLabel(post.audience))}</span>` : ""}
      </div>
      <div class="team-stream-card-meta">
        <div class="team-stream-post-labels"><span class="team-stream-post-type">${kindIcon ? `${communicationIcon(kindIcon)} ` : ""}${kindLabel}</span>${pending}<span class="team-stream-pin-label"
          data-team-stream-pin-label hidden>${communicationIcon("pin")} Pinned</span>
          <span class="team-stream-saved-label" data-team-stream-saved-label hidden>${communicationIcon("bookmark")} Saved</span></div>${options}
      </div>
    </header>
    ${_teamStreamEventHtml(post, view)}
    ${post.body ? `<div class="team-stream-card-copy">${_teamStreamBodyHtml(post, bodyLimit)}</div>` : ""}
    ${_teamPollHtml(post, view)}
    ${_teamStreamTutorialsHtml(post)}
    ${_teamStreamPostAttachmentsHtml(post)}
    ${plays.length ? `<div class="team-stream-plays" aria-label="Shared plays">${plays.slice(0, limit).map((play) => _teamStreamPlayTile(post, play)).join("")}</div>` : ""}
    ${plays.length > limit ? `<p class="team-stream-more-plays">+ ${plays.length - limit} ${plays.length - limit === 1 ? "play" : "plays"}</p>` : ""}
    ${group || details || retry ? `<footer class="team-stream-card-actions">${group}${details}${retry}</footer>` : ""}
    ${_teamPlayReviewHtml(post, view)}
    ${_teamPostAcknowledgmentHtml(post, view, truncated)}
    ${post.pending ? "" : _teamStreamReactionsHtml(post.id, view)}
    </div>
  </article>`;
}

function _teamStreamImageFallback(container) {
  const showPreview = (event) => {
    const image = event.target;
    if (!image.matches?.(".team-stream-thumbnail img")) return;
    const ready = event.type === "load" && image.naturalWidth > 0;
    image.parentElement.dataset.teamStreamDiagram = ready ? "ready" : "fallback";
    image.hidden = !ready;
  };
  container.addEventListener("load", showPreview, true);
  container.addEventListener("error", showPreview, true);
}

function _teamStreamRenderCards(state, region, posts, view) {
  const existing = new Map(Array.from(region.children).map((card) => [card.dataset.teamStreamPost, card]));
  let cursor = region.firstElementChild;
  const savedView = view === "feed" && state.feedFilter === "saved";
  for (const post of posts) {
    let card = existing.get(post.id);
    const review = post.playReview;
    const poll = post.poll;
    const signature = JSON.stringify([savedView, post.authorName, post.createdAt, post.editedAt, post.canEdit, post.visibilityRevision, post.audience,
      post.body, post.bodyFormat, post.plays, post.mentions, post.tags, post.event, Boolean(post.rsvp), post.tutorials, post.attachments, post.pending, post.status,
      Object.hasOwn(TEAM_STREAM_CONVERSATION_OPTIONS, post.conversationPreference),
      post.requiresAcknowledgment === true, post.requiresAcknowledgment ? post.revision : null, typeof post.acknowledged === "boolean",
      review && [review.version, review.dueDate, review.practiceId, review.practiceLabel, review.items, Array.isArray(review.completedPlayIds)],
      poll && [poll.question, poll.options, poll.closesAt, poll.resultsVisibility]]);
    if (!card || card._teamStreamSignature !== signature) {
      if (card) _teamStreamClosePostMenu(card);
      const active = card?.firstElementChild.contains(document.activeElement) ? document.activeElement : null;
      const template = document.createElement("template");
      template.innerHTML = _teamStreamCardHtml(post, view, savedView);
      const update = template.content.firstElementChild;
      if (card) {
        card.firstElementChild.replaceWith(update.firstElementChild);
        card.dataset.teamStreamCardKind = update.dataset.teamStreamCardKind;
        if (post.pending) card.dataset.teamStreamPending = "true";
        else delete card.dataset.teamStreamPending;
      } else card = update;
      card._teamStreamSignature = signature;
      if (active) {
        const content = card.firstElementChild;
        const trackedControl = ["data-event-rsvp-choice", "data-event-rsvp-retry", "data-event-rsvp-roster",
          "data-post-acknowledgment-read", "data-post-acknowledgment-roster", "data-play-review-item", "data-play-review-roster",
          "data-team-poll-option", "data-team-poll-retry", "data-team-stream-attachment-download"]
          .find((name) => active.hasAttribute(name));
        let replacement;
        if (active.closest("[data-team-stream-reaction-picker]")) {
          replacement = content.querySelector('[data-action="toggleTeamStreamReactionPicker"]');
        } else if (trackedControl) {
          replacement = Array.from(content.querySelectorAll(`[${trackedControl}]`))
            .find((button) => !button.hidden && button.getAttribute(trackedControl) === active.getAttribute(trackedControl));
          if (!replacement) {
            replacement = content.querySelector(".team-stream-event h3, .team-stream-event h4") || content.querySelector(".team-stream-byline strong");
            if (replacement) replacement.tabIndex = -1;
          }
        } else if (active.dataset.teamStreamCalendar) {
          replacement = content.querySelector(`[data-team-stream-calendar="${active.dataset.teamStreamCalendar}"]`);
        } else {
          replacement = Array.from(content.querySelectorAll("button")).find((button) =>
            button.dataset.action === active.dataset.action && button.dataset.arg === active.dataset.arg &&
            button.dataset.compose === active.dataset.compose);
        }
        replacement?.focus({ preventScroll: true });
      }
    }
    _teamStreamRenderPin(state, card, post.id);
    _teamStreamRenderSaved(state, card, post);
    const menu = card.querySelector(".team-stream-post-menu");
    const preferenceState = (menu?._anchoredMenu || menu)?.querySelector("[data-team-stream-conversation-menu-state]");
    if (preferenceState) {
      const label = TEAM_STREAM_CONVERSATION_OPTIONS[post.conversationPreference]?.state || "";
      if (preferenceState.textContent !== label) preferenceState.textContent = label;
      preferenceState.hidden = !label;
    }
    _teamStreamRenderReactions(state, card, post);
    if (view === "feed") {
      const expanded = !state.detailId && state.inlineThread?.postId === post.id;
      for (const button of card.firstElementChild.querySelectorAll('[data-action="openTeamStreamThread"]')) {
        const value = String(expanded);
        if (button.getAttribute("aria-expanded") !== value) button.setAttribute("aria-expanded", value);
        if (expanded) button.setAttribute("aria-controls", "teamStreamThread");
        else button.removeAttribute("aria-controls");
      }
    }
    if (card !== cursor) region.insertBefore(card, cursor);
    existing.delete(post.id);
    cursor = card.nextElementSibling;
  }
  for (const card of existing.values()) {
    _teamStreamClosePostMenu(card);
    card.remove();
  }
}

function _teamStreamClosePostMenu(root = document) {
  const wrap = root.querySelector(".team-stream-post-menu.open");
  if (wrap) closeAnchoredMenu(wrap);
}

function _teamStreamRenderPin(state, card, id) {
  const pinned = state.pinnedPostId === id;
  card.toggleAttribute("data-team-stream-pinned", pinned);
  card.querySelector("[data-team-stream-pin-label]").hidden = !pinned;
  const wrap = card.querySelector(".team-stream-post-menu");
  const menu = wrap?._anchoredMenu || wrap?.querySelector(".team-stream-post-options");
  menu?.querySelector('[data-action="withdrawTeamStreamPost"]')?.setAttribute("aria-disabled", String(Boolean(state.visibilityWrite)));
  const button = menu?.querySelector('[data-action="toggleTeamStreamPin"]');
  if (!button) return;
  const hidden = !_teamStreamCanPin(state);
  const text = state.pinRequest?.postId === id ? "Saving…" : pinned ? "Unpin post" : "Pin post";
  const busy = String(Boolean(state.pinRequest));
  const hideOptions = hidden && !menu.querySelector(
    '[data-action="openTeamStreamPostEditor"], [data-action="withdrawTeamStreamPost"], [data-action="openTeamStreamReminders"], [data-action="toggleTeamStreamSaved"], [data-action="copyTeamStreamLink"]');
  if (hideOptions) _teamStreamClosePostMenu(card);
  if (wrap.hidden !== hideOptions) wrap.hidden = hideOptions;
  if (button.hidden !== hidden) button.hidden = hidden;
  const label = button.querySelector("[data-team-stream-pin-action-label]");
  if (label.textContent !== text) label.textContent = text;
  if (button.getAttribute("aria-disabled") !== busy) button.setAttribute("aria-disabled", busy);
}

function _teamStreamHomeShell(home) {
  if (home.querySelector("[data-team-stream-home-posts]")) return;
  home.innerHTML = `<div class="team-stream-home-head">
    <h3>Team posts</h3>
    <button type="button" class="btn btn-secondary" data-action="openTeamStream">${communicationIcon("arrow-right")} Open Bulletin Board</button>
  </div><div data-team-stream-home-posts></div><p class="team-stream-status" data-team-stream-home-status role="status"></p>`;
  _teamStreamImageFallback(home);
}

function _teamStreamRenderCreate(origin = "") {
  const wrap = document.getElementById("teamStreamCreate");
  if (wrap.dataset.teamStreamCreate !== origin && wrap.classList.contains("open")) {
    closeAnchoredMenu(wrap, { returnFocus: false });
  }
  wrap.dataset.teamStreamCreate = origin;
  wrap.hidden = !origin;
}

function openTeamStreamCreateItem(item, button) {
  const wrap = _getMenuWrapFromEventTarget(button);
  const trigger = wrap?.querySelector(".team-stream-create-trigger");
  if (!trigger || wrap.hidden || !canPublishTeamStream()) return false;
  if (item === "event") return openTeamCalendarComposer(trigger);
  if (item === "post") return openTeamStreamComposer(wrap.dataset.teamStreamCreate, trigger);
  return openTeamStreamTemplate(item, trigger, wrap.dataset.teamStreamCreate);
}

function _teamStreamRenderSaved(state, card, post) {
  const wrap = card.querySelector(".team-stream-post-menu");
  const menu = wrap?._anchoredMenu || wrap?.querySelector(".team-stream-post-options");
  const button = menu?.querySelector('[data-action="toggleTeamStreamSaved"]');
  const saved = Boolean(button && _teamStreamPostSaved(state, post));
  card.querySelector("[data-team-stream-saved-label]").hidden = !saved;
  if (!button) return;
  const busy = String(state.saveRequests.has(post.id));
  const label = button.querySelector("[data-team-stream-save-action-label]");
  const text = saved ? "Remove from Saved" : "Save post";
  if (label.textContent !== text) label.textContent = text;
  if (button.getAttribute("aria-disabled") !== busy) button.setAttribute("aria-disabled", busy);
}

function setTeamStreamFeedFilter(filter) {
  const state = _teamStream;
  if (!state || !_teamStreamIsCurrent(state) || !_teamStreamBoardVisible() ||
      state.detailId || state.managementView || state.search?.query || !Object.hasOwn(TEAM_STREAM_FEED_FILTERS, filter) ||
      (filter === "saved" && !_teamStreamCanSave()) || state.feedFilter === filter) return false;
  if (state.load && state.load.filter !== filter) {
    state.load.controller.abort();
    state.load = null;
  }
  if (state.inlineThread) {
    state.detailRequest?.abort();
    state.detailRequest = null;
    state.inlineThread = null;
  }
  _teamStreamClosePostMenu();
  state.feedFilter = filter;
  const page = _teamStreamFeedPage(state, filter);
  const stale = Date.now() - page.checkedAt >= TEAM_STREAM_REFRESH_MS;
  if ((filter === "upcoming" && stale) || filter === "saved") page.paged = false;
  if (!page.checked || page.error || filter === "upcoming" || filter === "saved" || stale) {
    void _teamStreamLoad(state, { filter });
  } else _teamStreamRender(state);
  return true;
}

function _teamStreamFeedFiltersHtml() {
  const canSave = _teamStreamCanSave();
  const buttons = Object.entries(TEAM_STREAM_FEED_FILTERS).filter(([key]) => key !== "saved" || canSave).map(([key, [label]]) =>
    `<button type="button" class="btn btn-quiet" data-action="setTeamStreamFeedFilter"
      data-arg="${key}" aria-pressed="${key === "all"}">${label}</button>`).join("");
  return `<div class="team-stream-feed-filters" role="group" aria-label="Board feed filters">${buttons}</div>`;
}

function _teamStreamRevealFeedFilter(button) {
  const rail = button.closest(".team-stream-feed-filters");
  if (!rail?.clientWidth || rail.scrollWidth <= rail.clientWidth) return;
  const inset = parseFloat(getComputedStyle(rail).paddingInlineStart) || 0;
  const viewport = rail.getBoundingClientRect();
  const bounds = button.getBoundingClientRect();
  const before = bounds.left - viewport.left - inset;
  const after = bounds.right - viewport.right + inset;
  if (before < 0) rail.scrollLeft += before;
  else if (after > 0) rail.scrollLeft += after;
}

function _teamStreamFeedShell(body) {
  if (body.querySelector("[data-team-stream-feed]")) return;
  body.innerHTML = `${_teamStreamSearchHtml()}<section data-team-stream-feed aria-label="Team posts">
    ${_teamStreamFeedFiltersHtml()}
    <div class="team-stream-feedback"><p class="team-stream-status" data-team-stream-status role="status"></p>
      <button type="button" class="btn btn-secondary" data-action="refreshTeamStream" hidden>Retry</button></div>
    <div class="team-stream-posts" data-team-stream-posts></div>
    <button type="button" class="btn btn-secondary team-stream-load-more" data-action="loadMoreTeamStream" hidden>Load more posts</button>
  </section><section data-team-stream-detail aria-label="Team post" hidden>
    <button type="button" class="btn btn-ghost team-stream-back" data-action="showTeamStreamFeed">${communicationIcon("arrow-left")} <span>Back to Bulletin Board</span></button>
    <p class="team-stream-status" data-team-stream-detail-status role="status"></p>
    <button type="button" class="btn btn-secondary" data-action="refreshTeamStream" hidden>Retry</button>
    <div class="team-stream-detail-card"><div data-team-stream-detail-post></div>${_teamStreamThreadHtml()}</div>
  </section><section class="team-stream-private" data-team-stream-private aria-labelledby="teamStreamManagementTitle" hidden>
    <header class="team-stream-header team-stream-management-head">
      <button type="button" class="btn btn-quiet" data-action="closeTeamStreamManagement" aria-label="Back to Bulletin Board">${communicationIcon("arrow-left")} Board</button>
      <h3 id="teamStreamManagementTitle"></h3>
    </header>
    <p class="team-stream-status" data-team-stream-private-status role="status"></p>
    <div class="team-stream-posts" data-team-stream-private-posts></div>
    <button type="button" class="btn btn-secondary" data-action="loadTeamStreamManagement" hidden>Retry</button>
    <button type="button" class="btn btn-secondary" data-action="loadTeamStreamManagement" data-arg="more" hidden>Load more posts</button>
  </section>`;
  _teamStreamImageFallback(body);
  _teamStreamBindSearch(body);
  const rail = body.querySelector(".team-stream-feed-filters");
  rail.addEventListener("focusin", (event) => {
    const button = event.target.closest("button:focus-visible");
    if (button) _teamStreamRevealFeedFilter(button);
  });
  if (typeof ResizeObserver === "function") {
    _teamStreamFeedFilterResizeObserver = new ResizeObserver(() => {
      const button = rail.querySelector("button:focus-visible") || rail.querySelector('[aria-pressed="true"]');
      if (button) _teamStreamRevealFeedFilter(button);
    });
    _teamStreamFeedFilterResizeObserver.observe(rail);
  }
}

function _teamStreamMountSelectedThread(state, region, list, detail) {
  const detailCard = detail.querySelector(".team-stream-detail-card");
  const inline = state.detailId ? null : state.inlineThread;
  const card = inline && list.querySelector(`[data-team-stream-post="${CSS.escape(inline.postId)}"]`);
  if (inline && !card) state.inlineThread = null;
  const parent = card || detailCard;
  const moved = region.parentElement !== parent;
  if (moved) parent.append(region);
  const post = state.detailId ? state.posts.get(state.detailId) : card && _teamStreamPost(state, inline.postId);
  return { post, inline: card ? inline : null, moved };
}

function _teamStreamScheduledCard(view, item) {
  const id = escapeAttr(item.id);
  const displayTime = teamStreamScheduleDateLabel(item.publishAt, item.timeZone);
  const edit = view.edit?.id === item.id ? view.edit : null;
  const warning = item.status === "blocked" ? item.error || "This post could not publish." : "";
  const alert = item.audience?.kind === "staff" ? "No alert" : item.audience?.kind === "groups"
    ? item.notifyTeam ? "Audience notification on" : item.hasTags ? "Tagged players in this audience" : "Audience notification off"
    : (item.notifyTeam ? "Team notification on" : "Team notification off") + (item.hasTags ? " · Tagged players notified" : "");
  const zoneOptions = edit && teamStreamScheduleTimeZones(edit.timeZone, view.timeZone).map((zone) =>
    `<option value="${escapeAttr(zone)}"${zone === edit.timeZone ? " selected" : ""}>${escapeHtml(zone.replaceAll("_", " "))}</option>`).join("");
  return `<article class="team-stream-private-post" data-scheduled-post="${id}">
    <div class="team-stream-scheduled-info">
      <strong>${escapeHtml(item.text || "Post with attachments")}</strong>
      <p class="team-stream-scheduled-date">${escapeHtml(displayTime)}</p>
      <div class="team-stream-scheduled-meta">
        <span>${escapeHtml(item.authorName || "Coach")}</span>
        ${item.audience ? `<span>Audience · ${escapeHtml(teamStreamAudienceLabel(item.audience))}</span>` : ""}
        <span>${alert}</span>
      </div>
      ${warning ? `<p class="team-stream-scheduled-warning"><strong>Couldn’t publish.</strong> ${escapeHtml(warning)}</p>` : ""}
    </div>
    ${edit ? `<fieldset id="teamStreamRescheduleFields" class="team-stream-schedule-editor">
      <legend>Change publish time</legend>
      <label>Date<input id="teamStreamRescheduleDate" name="publishDate" type="date" value="${escapeAttr(edit.date)}" data-onchange="updateTeamStreamScheduledTime" data-auth-allow-input="true" required></label>
      <label>Time<input id="teamStreamRescheduleTime" name="publishTime" type="time" value="${escapeAttr(edit.time)}" data-onchange="updateTeamStreamScheduledTime" data-auth-allow-input="true" required></label>
      <label class="team-stream-schedule-editor-zone">Time zone<select id="teamStreamRescheduleZone" name="publishTimeZone" data-onchange="updateTeamStreamScheduledTime" data-auth-allow-input="true">${zoneOptions}</select></label>
      <p class="team-stream-status" data-team-stream-reschedule-preview role="status" hidden></p>
      <p class="team-stream-scheduled-warning" id="teamStreamRescheduleError" data-team-stream-reschedule-error role="alert" hidden></p>
      <div class="team-stream-private-actions">
        <button type="button" class="btn btn-quiet" data-action="closeTeamStreamScheduleEditor">Keep current time</button>
        <button type="button" class="btn btn-primary" data-action="saveTeamStreamScheduledTime">Save new time</button>
      </div>
    </fieldset>` : `<div class="team-stream-private-actions">
      <button type="button" class="btn btn-secondary" data-action="openTeamStreamScheduleEditor" data-arg="${id}">Reschedule</button>
      <button type="button" class="btn btn-quiet" data-action="cancelScheduledTeamStreamPost" data-arg="${id}">Cancel post</button>
    </div>`}
  </article>`;
}

function _teamStreamRenderManagement(state, body) {
  const section = body.querySelector("[data-team-stream-private]");
  const view = state.managementView;
  section.hidden = !view;
  const list = section.querySelector("[data-team-stream-private-posts]");
  if (!view) {
    if (list._teamStreamHtml) {
      list.replaceChildren();
      list._teamStreamHtml = "";
    }
    return;
  }
  const scheduled = view.kind === "scheduled";
  const title = section.querySelector("h3");
  const label = scheduled ? "Scheduled posts" : "Withdrawn posts";
  if (title.textContent !== label) title.textContent = label;
  const status = section.querySelector("[data-team-stream-private-status]");
  const message = view.error || (!view.items.length && (view.load || view.checked)
    ? `${view.load ? "Loading" : "No"} ${view.kind} posts${view.load ? "…" : "."}` : "");
  if (status.textContent !== message) status.textContent = message;
  status.hidden = !message;
  const html = view.items.map((post) => scheduled ? _teamStreamScheduledCard(view, post) : `<article class="team-stream-private-post">
      <div><strong>${escapeHtml(post.authorName || "Coach")}</strong>
        <p class="team-stream-status">Withdrawn ${_teamStreamDateHtml(post.withdrawnAt)}</p>
        <p class="team-stream-card-copy">${escapeHtml(String(post.text || "Post with attachments").slice(0, 340))}</p>
      </div>
      <button type="button" class="btn btn-secondary" data-action="restoreTeamStreamPost" data-arg="${escapeAttr(post.id)}">Restore post</button>
    </article>`).join("");
  if (list._teamStreamHtml !== html) {
    const focused = document.activeElement;
    const refocus = list.contains(focused) && scheduled && !view.edit && focused.closest("[data-scheduled-post]")?.dataset.scheduledPost;
    list.innerHTML = html;
    list._teamStreamHtml = html;
    if (refocus) _teamStreamScheduleFocus(refocus);
  }
  for (const button of list.querySelectorAll("button")) {
    const disabled = String(Boolean(scheduled ? view.write : state.visibilityWrite));
    if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
  }
  const saveTime = list.querySelector('[data-action="saveTeamStreamScheduledTime"]');
  if (saveTime) {
    const saving = view.write && view.write === view.edit?.id;
    const label = saving ? "Saving…" : "Save new time";
    if (saveTime.textContent !== label) saveTime.textContent = label;
  }
  section.querySelector('[data-action="loadTeamStreamManagement"]:not([data-arg])').hidden = !view.error;
  const more = section.querySelector('[data-action="loadTeamStreamManagement"][data-arg="more"]');
  more.hidden = !view.nextCursor || Boolean(view.error);
  more.disabled = Boolean(view.load || view.write || view.edit);
}

function _teamStreamRender(state) {
  if (!state || !_teamStreamIsCurrent(state)) return;
  const chronological = Array.from(state.posts.values()).filter((post) => !state.filterOnlyPosts.has(post.id)).sort(_teamStreamNewestFirst);
  const pin = _teamStreamPost(state, state.pinnedPostId);
  const posts = pin ? [pin, ...chronological.filter((post) => post.id !== pin.id)] : chronological;
  const canCompose = typeof canPublishTeamStream === "function" && canPublishTeamStream() && (!state.checked || state.canPublish);
  const boardVisible = _teamStreamBoardVisible();
  if (boardVisible && (!canCompose || !state.canPublish) && state.managementView) _teamStreamDismissManagement(state);
  const createOrigin = _teamStreamHomeVisible() ? "home" : boardVisible && !state.managementView ? "feed" : "";
  _teamStreamRenderCreate(canCompose ? createOrigin : "");
  const home = document.getElementById("teamStreamHome");
  if (home && !home.hidden) {
    renderTeamCalendar(state, home, canCompose);
    _teamStreamHomeShell(home);
    const preview = chronological.find((post) => post.pending) || posts[0];
    _teamStreamRenderCards(state, home.querySelector("[data-team-stream-home-posts]"), preview ? [preview] : [], "home");
    const status = home.querySelector("[data-team-stream-home-status]");
    const message = !posts.length ? state.error || (state.checked ? "No team posts yet." : "Checking team posts…") : "";
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
  }
  const body = document.getElementById("teamStreamBody");
  if (!body || !boardVisible) {
    _teamEventRsvpRender(state);
    _teamPostAcknowledgmentRender(state);
    _teamPlayReviewRender(state);
    _teamPollRender(state);
    _teamStreamPruneTutorialPlayback();
    return;
  }
  _teamStreamFeedShell(body);
  const management = document.querySelector("[data-team-stream-management]");
  document.getElementById("bulletinBoardTitle").closest(".team-stream-header").hidden = Boolean(state.managementView);
  const feed = body.querySelector("[data-team-stream-feed]");
  const detail = body.querySelector("[data-team-stream-detail]");
  management.hidden = !canCompose || !state.canPublish || Boolean(state.detailId || state.managementView);
  document.getElementById("teamStreamScheduledBtn").hidden = !state.canSchedule && getCurrentAuthUser()?.role !== "admin";
  _teamStreamClosePostMenu(state.detailId ? feed : detail);
  const showingSearch = _teamStreamRenderSearch(state, body);
  feed.hidden = Boolean(state.detailId || state.managementView || showingSearch);
  detail.hidden = !state.detailId;
  _teamStreamRenderManagement(state, body);
  const filter = state.feedFilter;
  const page = _teamStreamFeedPage(state, filter);
  let boardPosts = page === state ? posts : page.postIds.map((id) => _teamStreamPost(state, id)).filter(Boolean);
  if (filter === "saved") {
    const pending = Array.from(state.saveRequests).filter(([id, request]) => request.saved && !page.postIds.includes(id))
      .map(([id]) => _teamStreamPost(state, id)).filter(Boolean);
    boardPosts = [...pending, ...boardPosts].filter((post) => _teamStreamPostSaved(state, post));
  }
  for (const button of feed.querySelectorAll('[data-action="setTeamStreamFeedFilter"]')) {
    const pressed = String(button.dataset.arg === filter);
    if (button.getAttribute("aria-pressed") === pressed) continue;
    button.setAttribute("aria-pressed", pressed);
    if (pressed === "true") _teamStreamRevealFeedFilter(button);
  }
  const status = body.querySelector("[data-team-stream-status]");
  const request = state.load?.filter === filter ? state.load : null;
  const message = page.error || (!boardPosts.length
    ? (page.checked ? TEAM_STREAM_FEED_FILTERS[filter][1] : "Loading team posts…") : "");
  if (status.textContent !== message) status.textContent = message;
  status.hidden = !message;
  feed.querySelector('[data-action="refreshTeamStream"]').hidden = !page.error;
  const more = body.querySelector('[data-action="loadMoreTeamStream"]');
  more.hidden = !page.nextCursor;
  more.disabled = filter === "all" ? request?.append === true : Boolean(request);
  more.textContent = request?.append ? "Loading posts…" : "Load more posts";
  const list = body.querySelector("[data-team-stream-posts]");
  const threadRegion = body.querySelector("[data-team-stream-thread]");
  const scroller = _teamStreamScrollOwner(list);
  const viewportTop = Math.max(0, scroller?.getBoundingClientRect().top || 0);
  const anchor = !state.detailId && scroller?.scrollTop > 0 && Array.from(list.children).find((card) =>
    card.getBoundingClientRect().bottom > viewportTop);
  const anchorTop = anchor && anchor.getBoundingClientRect().top;
  _teamStreamRenderCards(state, list, boardPosts, "feed");
  if (state.detailId) {
    detail.querySelector(".team-stream-back span").textContent = state.search?.query ? "Back to search results" :
      filter === "saved" ? "Back to Saved" : "Back to Bulletin Board";
    const selected = state.posts.get(state.detailId);
    const detailStatus = body.querySelector("[data-team-stream-detail-status]");
    detailStatus.textContent = state.detailError || (selected ? "" : "Loading post…");
    detailStatus.hidden = !detailStatus.textContent;
    detail.querySelector('[data-action="refreshTeamStream"]').hidden = !state.detailError;
    _teamStreamRenderCards(state, body.querySelector("[data-team-stream-detail-post]"), selected ? [selected] : [], "detail");
  }
  const { post, inline, moved } = _teamStreamMountSelectedThread(state, threadRegion, list, detail);
  if (anchor?.parentElement === list) scroller.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
  _teamStreamRenderThread(state, threadRegion, post, inline, moved);
  _teamEventRsvpRender(state);
  _teamPostAcknowledgmentRender(state);
  _teamPlayReviewRender(state);
  _teamPollRender(state);
  _teamStreamPruneTutorialPlayback();
}

function initTeamStreamHome() {
  const home = document.getElementById("teamStreamHome");
  const state = _teamStreamState();
  if (!home) return;
  home.hidden = !state;
  if (!state) return;
  _teamStreamRender(state);
  if (_teamStreamHomeVisible() && Date.now() - state.checkedAt >= TEAM_STREAM_REFRESH_MS && !state.load && navigator.onLine !== false) {
    void _teamStreamLoad(state);
  } else if (navigator.onLine === false && !state.checked) {
    state.error = "You’re offline. Reconnect to check team posts.";
    _teamStreamRender(state);
  }
}

function initBulletinBoard() {
  const state = _teamStreamState();
  if (!state || !_teamStreamBoardVisible()) return;
  _teamStreamRender(state);
  if (state.restoreBoardScroll) {
    state.restoreBoardScroll = false;
    const scroller = _teamStreamScrollOwner(document.getElementById("teamStreamBody"));
    if (scroller) scroller.scrollTop = state.boardScroll;
  }
  // A direct post link sets its detail before activating the tab. Give it
  // the first chance to start the request for that exact post.
  queueMicrotask(_teamStreamRefreshVisible);
}

function _teamStreamActivateBoard() {
  if (!_teamStreamBoardVisible() && document.getElementById("bulletinboard") && typeof showTab === "function") {
    showTab("bulletinboard");
  }
  return _teamStreamBoardVisible();
}

function openTeamStream() {
  const state = _teamStreamState();
  if (!state) return false;
  const alreadyActive = _teamStreamBoardVisible();
  _teamStreamDismissManagement(state);
  _teamStreamResetSearch(state);
  state.detailRequest?.abort();
  state.detailRequest = null;
  state.detailId = "";
  state.detailMessageId = "";
  state.inlineThread = null;
  state.detailError = "";
  state.detailTrigger = null;
  if (!_teamStreamActivateBoard()) return false;
  _teamStreamRender(state);
  if (!alreadyActive) {
    const title = document.getElementById("bulletinBoardTitle");
    const scroller = _teamStreamScrollOwner(title);
    if (scroller) scroller.scrollTop = 0;
    title?.focus({ preventScroll: true });
  }
  void _teamStreamLoadVisibleFeed(state);
  return true;
}

function refreshTeamStream() {
  const state = _teamStreamState();
  if (!state) return;
  if (state.managementView && _teamStreamBoardVisible()) return _teamStreamLoadManagement(state);
  if (state.detailId && _teamStreamBoardVisible()) {
    return state.detailMessageId ? openTeamStreamThreadMessage(state.detailId, state.detailMessageId, { trigger: state.detailTrigger })
      : _teamStreamLoadDetail(state, state.detailId);
  }
  if (_teamStreamBoardVisible() && state.feedFilter !== "all") {
    _teamStreamFeedPage(state, state.feedFilter).paged = false;
  }
  return _teamStreamLoadVisibleFeed(state);
}

function loadMoreTeamStream() {
  const state = _teamStreamState();
  if (state && !state.detailId) return _teamStreamLoadVisibleFeed(state, { append: true });
}

async function openTeamStreamPost(id, trigger, { messageId = "", isCurrent = () => true } = {}) {
  const state = _teamStreamState();
  const body = document.getElementById("teamStreamBody");
  if (!id || !state || !body || !isCurrent()) return false;
  _teamStreamDismissManagement(state);
  // The detail read now owns the season. A delayed feed response can belong
  // to the previous season and must not replace it.
  state.load?.controller.abort();
  state.load = null;
  const alreadyActive = _teamStreamBoardVisible();
  if (!state.detailId) {
    state.feedScroll = alreadyActive ? _teamStreamScrollOwner(body)?.scrollTop || 0 : 0;
    state.detailTrigger = alreadyActive ? trigger : null;
  }
  const changedDetail = state.detailId !== id;
  if (changedDetail || messageId || state.detailRequest) {
    state.detailRequest?.abort();
    state.detailRequest = null;
  }
  state.detailId = id;
  state.detailMessageId = messageId;
  state.detailError = "";
  if (!_teamStreamActivateBoard()) return false;
  _teamStreamRender(state);
  if (changedDetail || !alreadyActive) {
    const scroller = _teamStreamScrollOwner(body);
    if (scroller) scroller.scrollTop = 0;
    body.querySelector(".team-stream-back")?.focus({ preventScroll: true });
  }
  return _teamStreamLoadDetail(state, id, { messageId, isCurrent });
}

async function _teamStreamLoadDetail(state, id, { before = "", messageId = "", isCurrent = () => true } = {}) {
  const inline = !state.detailId && state.inlineThread?.postId === id ? state.inlineThread : null;
  if (state.detailRequest || (!inline && state.detailId !== id) || !_teamStreamBoardVisible() || !isCurrent()) return false;
  if (navigator.onLine === false) {
    if (inline) inline.error = "You’re offline. Reconnect to load this conversation.";
    else state.detailError = "You’re offline. Reconnect to check this post.";
    _teamStreamRender(state);
    return false;
  }
  if (inline) inline.error = "";
  else state.detailError = "";
  const controller = new AbortController();
  const version = state.version;
  state.detailRequest = controller;
  const current = () => _teamStreamIsCurrent(state) && state.detailRequest === controller && isCurrent() &&
    (inline ? !state.detailId && state.inlineThread === inline : state.detailId === id);
  if (inline) _teamStreamRender(state);
  try {
    const query = new URLSearchParams({ post: id, thread: "1" });
    if (before) query.set("before", before);
    if (messageId) query.set("message", messageId);
    const data = await _teamStreamRead(query, controller);
    if (!current()) return false;
    if (messageId && !data.thread?.messages?.some((message) => message.id === messageId)) {
      throw Object.assign(new Error("Team message unavailable"), { status: 404 });
    }
    _teamStreamAcceptSeason(state, data.seasonId);
    if (inline && state.inlineThread !== inline) return false;
    if (!inline) state.detailId = id;
    if (typeof data.canPublish === "boolean") state.canPublish = data.canPublish;
    if (data.post?.id !== id) throw new Error("Team post unavailable");
    const previous = _teamStreamPost(state, id);
    const post = _teamStreamRetainPersonalWrites(state, data.post, version);
    if (!_teamStreamHasNewerRevision(previous, post)) {
      if (previous && state.writes.get(id) > version) state.posts.set(id, { ...post, feedback: previous.feedback });
      else {
        state.posts.set(id, post);
        state.writes.delete(id);
      }
    }
    _teamStreamAcceptPin(state, data, version);
    if (data.thread) _teamStreamAcceptThread(state, id, data.thread, { before, messageId, version });
    if (!inline) state.detailMessageId = "";
    return true;
  } catch (error) {
    if (!current()) return false;
    if (inline && !before) {
      const unavailable = error.status === 404 || error.status === 403;
      if (error.code === "stream_post_unavailable") _teamStreamForgetPost(state, id);
      else if (unavailable) state.threads.delete(id);
      inline.error = unavailable ? "This conversation is no longer available." : "Couldn’t load the conversation.";
    } else if (messageId && error.code !== "stream_post_unavailable" && (error.status === 404 || error.status === 403)) {
      _teamStreamRemoveSearchResults(state, id, messageId);
      state.detailError = "This message is no longer available.";
    } else if (error.status === 404 || error.status === 403) {
      _teamStreamForgetPost(state, id);
      state.detailError = "This team post is no longer available.";
    } else if (before && state.threads.has(id)) {
      state.threads.get(id).status = "Couldn’t load earlier messages. Try again.";
    } else {
      state.detailError = "Couldn’t load this post. Try again.";
    }
    return false;
  } finally {
    if (state.detailRequest === controller) {
      state.detailRequest = null;
      _teamStreamRender(state);
    }
  }
}

function showTeamStreamFeed() {
  const state = _teamStream;
  const body = document.getElementById("teamStreamBody");
  if (!state || !body) return;
  state.detailRequest?.abort();
  state.detailRequest = null;
  state.detailId = "";
  state.detailMessageId = "";
  state.detailError = "";
  _teamStreamRender(state);
  const scroller = _teamStreamScrollOwner(body);
  if (scroller) scroller.scrollTop = state.feedScroll;
  const target = state.detailTrigger?.isConnected ? state.detailTrigger
    : state.search?.query ? body.querySelector("#teamStreamSearchInput")
      : state.feedFilter === "saved" ? body.querySelector('[data-action="setTeamStreamFeedFilter"][data-arg="saved"]')
        : document.getElementById("bulletinBoardTitle");
  target?.focus({ preventScroll: true });
  state.detailTrigger = null;
  if (!_teamStreamFeedPage(state, state.feedFilter).checkedAt) void _teamStreamLoadVisibleFeed(state);
}

async function openTeamStreamPresentation(arg, trigger) {
  const state = _teamStreamState();
  if (!state || state.presentation || typeof openPlayPresentation !== "function") return false;
  let target;
  try { target = JSON.parse(arg); } catch (_) { return false; }
  const { postId, play, practice, review } = target || {};
  const calendarView = trigger instanceof Element && trigger.closest("#teamCalendarEventDetail") ? _teamCalendarDetail : null;
  const post = calendarView ? _teamCalendarGetDetailPost(postId) : _teamStreamPost(state, postId);
  if (!post || post.pending) return false;
  if (navigator.onLine === false) {
    showToast("Reconnect to study these shared plays.", { type: "info" });
    return false;
  }
  const query = new URLSearchParams({ post: postId, presentation: "1" });
  if (play) query.set("play", play);
  if (practice) query.set("practice", practice);
  if (review === true) query.set("review", "1");
  const controller = new AbortController();
  const seasonId = state.seasonId;
  state.presentation = controller;
  const button = trigger instanceof Element ? trigger : document.activeElement;
  if (button instanceof HTMLButtonElement) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  try {
    const data = await _teamStreamRead(query, controller);
    if (!_teamStreamIsCurrent(state) || state.presentation !== controller || state.seasonId !== seasonId ||
        (calendarView && _teamCalendarDetail !== calendarView)) return false;
    const items = (Array.isArray(data.plays) ? data.plays : []).filter((entry) => entry && !entry.isSeparator)
      .map((entry, index) => ({ play: entry, number: index + 1 }));
    if (!items.length) throw new Error("Shared plays unavailable");
    const fromBoard = _teamStreamBoardVisible();
    const surface = document.getElementById(fromBoard ? "teamStreamBody" : "teamStreamHome");
    const scroller = _teamStreamScrollOwner(surface);
    const returnButton = calendarView?.trigger || button;
    _teamStreamReturn = { state, seasonId, fromBoard, button: returnButton, arg, scroll: scroller?.scrollTop || 0 };
    if (calendarView) closeTeamCalendarEvent({ returnFocus: false });
    const sourceLabel = (practice || review) && data.title ? data.title : calendarView ? "Team calendar" : "Bulletin Board";
    const opened = openPlayPresentation(items, data.startIndex, "team-stream", {
      sourceLabel, backLabel: fromBoard ? "Back to Bulletin Board" : "Back to Home", returnContext: { focus: returnButton },
    });
    if (!opened) _teamStreamRestoreAfterPresentation();
    return opened;
  } catch (error) {
    if (!_teamStreamIsCurrent(state) || state.presentation !== controller || (calendarView && _teamCalendarDetail !== calendarView)) return false;
    showToast(error.status === 404 || error.status === 403
      ? "These shared plays are no longer available." : "Couldn’t open the shared plays. Try again.", { type: "warning" });
    if (error.status === 404 || error.status === 403) {
      if (calendarView) refreshTeamCalendarEventDetail(postId);
      else if (state.detailId && _teamStreamBoardVisible()) void _teamStreamLoadDetail(state, state.detailId);
      else void _teamStreamLoadVisibleFeed(state);
    }
    return false;
  } finally {
    if (state.presentation === controller) state.presentation = null;
    if (button instanceof HTMLButtonElement) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
}

function _teamStreamRestoreAfterPresentation() {
  const previous = _teamStreamReturn;
  _teamStreamReturn = null;
  if (!previous || !_teamStreamIsCurrent(previous.state) || previous.seasonId !== previous.state.seasonId) return;
  if (previous.fromBoard ? !_teamStreamBoardVisible() : !_teamStreamHomeVisible()) return;
  const surface = document.getElementById(previous.fromBoard ? "teamStreamBody" : "teamStreamHome");
  if (!surface) return;
  const scroller = _teamStreamScrollOwner(surface);
  if (scroller) scroller.scrollTop = previous.scroll;
  const focus = previous.button?.getClientRects().length ? previous.button
    : Array.from(surface.querySelectorAll('[data-action="openTeamStreamPresentation"]')).find((button) =>
      button.getClientRects().length && button.dataset.arg === previous.arg) ||
      (previous.fromBoard ? document.getElementById("bulletinBoardTitle") : surface.querySelector('[data-action="openTeamStream"]'));
  focus?.focus({ preventScroll: true });
}

async function _teamStreamRefreshVisible() {
  const state = _teamStream;
  if (document.hidden || !state || !_teamStreamIsCurrent(state) || state.presentation || _teamStreamReturn) return;
  if (_teamStreamHomeVisible()) refreshTeamCalendar();
  if (state.detailId && _teamStreamBoardVisible()) {
    if (!state.detailMessageId) void _teamStreamLoadDetail(state, state.detailId);
    else if (!state.detailRequest && !state.detailError) void refreshTeamStream();
  } else {
    await _teamStreamLoadVisibleFeed(state);
    const management = state.managementView;
    if (management?.kind === "scheduled" && !management.paged && !management.edit && !management.confirming && !management.error) {
      void _teamStreamLoadManagement(state);
    }
    if (navigator.onLine !== false && !state.detailId && state.inlineThread && !state.inlineThread.error) {
      void _teamStreamLoadDetail(state, state.inlineThread.postId);
    }
  }
}

setInterval(_teamStreamRefreshVisible, TEAM_STREAM_REFRESH_MS);
document.addEventListener("visibilitychange", _teamStreamRefreshVisible);
window.addEventListener("online", _teamStreamRefreshVisible);
window.addEventListener("offline", _teamStreamRefreshVisible);
document.addEventListener("play-presentation-closed", ({ detail }) => {
  if (detail?.source !== "team-stream") return;
  if (detail.preserveDestination) _teamStreamReturn = null;
  else if (detail.fullscreenExit) {
    // Desktop Chromium can move focus as fullscreen ends. Restore the card
    // after that transition, provided the user has stayed on this destination.
    const previous = _teamStreamReturn;
    detail.fullscreenExit.then(() => requestAnimationFrame(() => {
      if (_teamStreamReturn === previous) _teamStreamRestoreAfterPresentation();
    }));
  } else _teamStreamRestoreAfterPresentation();
});
document.addEventListener("bc:tabchange", ({ detail }) => {
  closeTeamStreamConversationPreference({ returnFocus: false });
  _teamStreamRenderCreate();
  const state = _teamStream;
  if (!state) return;
  const tab = detail?.tabName;
  _teamStreamClosePostMenu();
  const videoPanel = _teamStreamTutorialPlayer?.card.closest(".panel");
  if (videoPanel && videoPanel.id !== tab) _teamStreamStopTutorialPlayback();
  const boardWasVisible = _teamStreamBoardVisible();
  if (tab === "bulletinboard") {
    state.restoreBoardScroll = !boardWasVisible;
  } else if (boardWasVisible) {
    state.boardScroll = state.managementView?.scroll ?? _teamStreamScrollOwner(document.getElementById("teamStreamBody"))?.scrollTop ?? 0;
    _teamStreamDismissManagement(state);
    state.detailRequest?.abort();
    state.detailRequest = null;
  }
  if (tab !== "bulletinboard" && tab !== "dashboard") {
    state.load?.controller.abort();
    state.load = null;
    state.checkedAt = 0;
  } else if (tab === "dashboard" && state.load && state.load.filter !== "all") {
    state.load.controller.abort();
    state.load = null;
  }
  if (tab !== "bulletinboard" || !boardWasVisible) {
    state.presentation?.abort();
    state.presentation = null;
  }
});
window.addEventListener("bc-auth-context-changed", () => {
  closeTeamStreamConversationPreference({ returnFocus: false });
  _teamStreamClosePostMenu();
  if (_teamStream) {
    _teamStreamDismissManagement(_teamStream);
    _teamStreamResetSearch(_teamStream);
  }
  _teamStream?.load?.controller.abort();
  _teamStream?.detailRequest?.abort();
  _teamStream?.presentation?.abort();
  if (_teamStream) _teamStreamInvalidateTagDirectory(_teamStream);
  _teamStreamStopTutorialPlayback();
  _teamEventRsvpReset();
  _teamPostAcknowledgmentReset();
  _teamPlayReviewReset();
  _teamPollReset();
  resetTeamCalendar();
  _teamStreamReturn = null;
  _teamStream = null;
  const home = document.getElementById("teamStreamHome");
  if (home) {
    home.replaceChildren();
    home.hidden = true;
  }
  _teamStreamFeedFilterResizeObserver?.disconnect();
  _teamStreamFeedFilterResizeObserver = null;
  document.getElementById("teamStreamBody")?.replaceChildren();
  _teamStreamRenderCreate();
  const management = document.querySelector("[data-team-stream-management]");
  if (management) management.hidden = true;
  if (typeof playPresentationState !== "undefined" && playPresentationState.source === "team-stream" &&
      document.getElementById("playPresentationOverlay")?.classList.contains("is-open")) {
    closePlayPresentation({ preserveDestination: true });
  }
  queueMicrotask(() => {
    if (_teamStreamBoardVisible()) initBulletinBoard();
    else if (_teamStreamHomeVisible()) initTeamStreamHome();
  });
});
