/* Search the current team season while keeping the feed mounted. */
const TEAM_STREAM_SEARCH_LIMIT = 100;
const TEAM_STREAM_SEARCH_DELAY = 250;
const _teamStreamRenderedSearchRows = new WeakMap();

function _teamStreamSearchHtml() {
  return `<form class="team-stream-search" data-team-stream-search-form role="search" aria-label="Bulletin Board">
    <span class="team-stream-search-icon">${communicationIcon("search")}</span>
    <input id="teamStreamSearchInput" type="search" aria-label="Search Bulletin Board" autocomplete="off" autocapitalize="none"
      placeholder="Search Bulletin Board" maxlength="${TEAM_STREAM_SEARCH_LIMIT}" enterkeyhint="search"
      data-auth-allow-input="true" data-oninput="updateTeamStreamSearch" data-pass="event" aria-controls="teamStreamSearchResults">
    <button type="button" class="btn btn-quiet team-stream-search-clear" data-action="clearTeamStreamSearch" aria-label="Clear search" hidden>${communicationIcon("x")}</button>
  </form>
  <section id="teamStreamSearchResults" class="team-stream-search-results" aria-label="Bulletin Board search results" hidden>
    <p class="team-stream-status team-stream-search-status" role="status" tabindex="-1"></p>
    <ul class="team-stream-search-list" data-team-stream-search-list></ul>
    <button type="button" class="btn btn-secondary" data-action="loadTeamStreamSearch" hidden>Retry search</button>
    <button type="button" class="btn btn-secondary" data-action="loadTeamStreamSearch" data-arg="more" hidden>Load more results</button>
  </section>`;
}

function _teamStreamBindSearch(body) {
  const form = body.querySelector("[data-team-stream-search-form]");
  const input = form.querySelector("input");
  const status = body.querySelector("#teamStreamSearchResults [role=status]");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim().length < 2) return;
    status.focus({ preventScroll: true });
    void loadTeamStreamSearch();
  });
  input.addEventListener("compositionend", updateTeamStreamSearch);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || !input.value) return;
    event.preventDefault();
    event.stopPropagation();
    clearTeamStreamSearch();
  });
}

function _teamStreamCancelSearchRead(search) {
  if (!search) return;
  clearTimeout(search.timer);
  search.timer = null;
  search.request?.controller.abort();
  search.request = null;
}

function _teamStreamResetSearch(state) {
  _teamStreamCancelSearchRead(state.search);
  state.search = null;
}

function _teamStreamSearchResultHtml(result) {
  const { postId, messageId, kind, authorLabel, body, contextLabel, createdAt } = result;
  const label = ({ comment: "Comment", question: "Question", reply: "Reply", answer: "Answer" })[kind] || "Post";
  const icon = kind === "question" ? "message-question" : messageId ? "message-circle" : "clipboard-list";
  const arg = escapeAttr(JSON.stringify({ postId, messageId }));
  return `<li><button type="button" class="team-stream-search-result" data-team-stream-search-result
    data-action="openTeamStreamSearchResult" data-arg="${arg}">
    <span class="team-stream-search-result-main">
      <span class="team-stream-search-result-meta">
        <span class="team-stream-search-result-type">${communicationIcon(icon)} ${label}</span>
        <strong>${escapeHtml(authorLabel || "Team member")}</strong>${_teamStreamDateHtml(createdAt)}
      </span>
      ${contextLabel ? `<span class="team-stream-search-result-context">${escapeHtml(contextLabel)}</span>` : ""}
      ${body ? `<span class="team-stream-search-result-copy">${escapeHtml(body)}</span>` : ""}
    </span>
    <span class="team-stream-search-result-open">${communicationIcon("arrow-right")}</span>
  </button></li>`;
}

function _teamStreamRenderSearch(state, body) {
  const form = body.querySelector("[data-team-stream-search-form]");
  const region = body.querySelector("#teamStreamSearchResults");
  const search = state.search;
  const input = form.querySelector("input");
  const value = search?.value ?? "";
  if (input.value !== value && !search?.composing) input.value = value;
  form.querySelector('[data-action="clearTeamStreamSearch"]').hidden = !value;
  form.hidden = Boolean(state.detailId || state.managementView);
  const showingResults = !form.hidden && Boolean(search?.query);
  region.hidden = !showingResults;
  const rows = region.querySelector("[data-team-stream-search-list]");
  if (!search?.query) {
    if (rows.childElementCount) rows.replaceChildren();
    _teamStreamRenderedSearchRows.delete(rows);
    return false;
  }

  const status = region.querySelector("[role=status]");
  const resultCount = search.results.length;
  const message = search.query.length < 2 ? "Enter at least two characters to search."
    : search.error || (!search.ready ? "Searching…" : !resultCount ? "No matching results."
      : `${search.nextCursor ? "Showing " : ""}${resultCount} ${resultCount === 1 ? "result" : "results"}${search.nextCursor ? " so far" : ""}`);
  if (status.textContent !== message) status.textContent = message;
  const rendered = _teamStreamRenderedSearchRows.get(rows);
  let firstNewResult;
  if (rendered !== search.results) {
    if (rendered?.length < resultCount && rendered.every((result, index) => result === search.results[index])) {
      rows.insertAdjacentHTML("beforeend", search.results.slice(rendered.length).map(_teamStreamSearchResultHtml).join(""));
      firstNewResult = rows.children[rendered.length]?.querySelector("[data-team-stream-search-result]");
    } else rows.innerHTML = search.results.map(_teamStreamSearchResultHtml).join("");
    _teamStreamRenderedSearchRows.set(rows, search.results);
  }
  rows.hidden = !resultCount;
  rows.setAttribute("aria-busy", String(Boolean(search.request)));
  const controls = Array.from(region.querySelectorAll('[data-action="loadTeamStreamSearch"]'));
  const [retry, more] = controls;
  const focused = document.activeElement;
  retry.hidden = !search.error;
  if (search.failedAppend) retry.dataset.arg = "more";
  else delete retry.dataset.arg;
  more.hidden = !search.nextCursor || Boolean(search.error);
  more.setAttribute("aria-disabled", String(Boolean(search.request)));
  more.textContent = search.request?.append ? "Loading results…" : "Load more results";
  if (showingResults && controls.includes(focused) && (firstNewResult || focused.hidden)) {
    const target = firstNewResult || controls.find((button) => !button.hidden) || status;
    target.focus({ preventScroll: true });
    _teamStreamRevealControl(target);
  }
  return showingResults;
}

function updateTeamStreamSearch(event) {
  const state = _teamStream;
  const body = event.target.closest("#teamStreamBody");
  if (!state || !body || !_teamStreamIsCurrent(state) || !_teamStreamBoardVisible() || state.detailId || state.managementView) return;
  const search = state.search ??= { value: "", query: "", results: [], ready: false, nextCursor: null, error: "" };
  search.value = event.target.value;
  search.composing = event.isComposing === true;
  if (search.composing) return;
  const query = search.value.trim().replace(/\s+/gu, " ");
  if (query === search.query) {
    _teamStreamRenderSearch(state, body);
    return;
  }
  const scroller = _teamStreamScrollOwner(body);
  const wasSearching = Boolean(search.query);
  if (!wasSearching) search.feedScroll = scroller?.scrollTop ?? 0;
  _teamStreamCancelSearchRead(search);
  Object.assign(search, { query, results: [], ready: false, nextCursor: null, error: "", failedAppend: false });
  if (wasSearching === Boolean(query)) _teamStreamRenderSearch(state, body);
  else _teamStreamRender(state);
  if (!query && scroller) scroller.scrollTop = search.feedScroll;
  if (query.length >= 2) search.timer = setTimeout(() => void _teamStreamRunSearch(state, search), TEAM_STREAM_SEARCH_DELAY);
}

function clearTeamStreamSearch() {
  const state = _teamStream;
  const body = document.getElementById("teamStreamBody");
  if (!state?.search || !body || !_teamStreamIsCurrent(state) || !_teamStreamBoardVisible() || state.detailId || state.managementView) return;
  const { feedScroll } = state.search;
  _teamStreamResetSearch(state);
  _teamStreamRender(state);
  const scroller = _teamStreamScrollOwner(body);
  if (scroller && feedScroll !== undefined) scroller.scrollTop = feedScroll;
  body.querySelector("#teamStreamSearchInput")?.focus({ preventScroll: true });
}

function loadTeamStreamSearch(mode) {
  const state = _teamStream;
  if (!state?.search || !_teamStreamBoardVisible() || state.detailId || state.managementView) return;
  if (state.search.ready && !state.search.error && mode !== "more") return;
  return _teamStreamRunSearch(state, state.search, mode === "more");
}

async function _teamStreamRunSearch(state, search, append = false) {
  clearTimeout(search.timer);
  search.timer = null;
  if (!_teamStreamIsCurrent(state) || state.search !== search || search.query.length < 2 || search.request || (append && !search.nextCursor)) return;
  const body = document.getElementById("teamStreamBody");
  if (!body?.querySelector("[data-team-stream-search-form]")) return;
  const render = () => _teamStreamRenderSearch(state, body);
  if (navigator.onLine === false) {
    search.error = "You’re offline. Reconnect to search the Bulletin Board.";
    search.failedAppend = append;
    render();
    return;
  }
  const query = new URLSearchParams({ search: "1", q: search.query });
  if (append) query.set("before", search.nextCursor);
  const request = { controller: new AbortController(), append };
  const current = () => _teamStreamIsCurrent(state) && state.search === search && search.request === request;
  search.request = request;
  search.error = "";
  search.failedAppend = false;
  render();
  try {
    const data = await _teamStreamRead(query, request.controller);
    if (!current()) return;
    if (!Array.isArray(data.results) || (data.seasonId !== null && typeof data.seasonId !== "string")) throw new Error("Invalid search results");
    if (state.seasonVerified && data.seasonId !== state.seasonId) {
      state.checkedAt = 0;
      void _teamStreamLoad(state);
      throw new Error("The season changed during search");
    }
    search.seasonId = data.seasonId;
    search.results = append ? [...search.results, ...data.results] : data.results;
    search.nextCursor = data.nextCursor || null;
    search.ready = true;
  } catch (_) {
    if (!current()) return;
    search.error = navigator.onLine === false ? "You’re offline. Reconnect to search the Bulletin Board."
      : "Couldn’t search the Bulletin Board. Try again.";
    search.failedAppend = append;
  } finally {
    if (current()) {
      search.request = null;
      render();
    }
  }
}

function _teamStreamRemoveSearchResults(state, postId, messageId) {
  const search = state.search;
  if (!search?.results.some((result) => result.postId === postId && (!messageId || result.messageId === messageId))) return;
  search.results = search.results.filter((result) => result.postId !== postId || (messageId && result.messageId !== messageId));
}

function _teamStreamRefreshSearch(state) {
  const search = state.search;
  if (!search?.ready) return;
  _teamStreamCancelSearchRead(search);
  Object.assign(search, { results: [], ready: false, nextCursor: null, error: "", failedAppend: false });
  void _teamStreamRunSearch(state, search);
}

function openTeamStreamSearchResult(arg, trigger) {
  const state = _teamStream;
  const search = state?.search;
  if (!search?.ready || !_teamStreamIsCurrent(state) || !_teamStreamBoardVisible() || state.detailId || state.managementView) return false;
  let target;
  try { target = JSON.parse(arg); } catch (_) { return false; }
  const result = search.results.find(({ postId, messageId }) => target?.postId === postId && target?.messageId === messageId);
  if (!result) return false;
  _teamStreamCancelSearchRead(search);
  return result.messageId ? openTeamStreamThreadMessage(result.postId, result.messageId, { trigger })
    : openTeamStreamPost(result.postId, trigger);
}
