/* Bulletin Board authoring. Drafts and unresolved sends belong to one account and season. */
"use strict";

const _streamComposer = {
  view: null,
  generation: 0,
  memory: new Map(),
  sends: new Map(),
};
const TEAM_STREAM_BODY_LIMIT = 2000;
const TEAM_STREAM_PLAY_LIMIT = 8;
const TEAM_STREAM_MENTION_LIMIT = 12;

function _streamComposerOwner() {
  if (typeof canPublishTeamStream !== "function" || !canPublishTeamStream()) return null;
  const user = getCurrentAuthUser();
  const actor = String(user?.d1UserId || user?.username || "");
  const teamId = String(user?.teamId || "");
  const workspaceTeam = window.workspaceScope?.origin?.teamId;
  if (!actor || !teamId || (workspaceTeam && workspaceTeam !== teamId)) return null;
  return { actor, teamId, authorName: user.label || user.displayName || user.username || "Coach" };
}

function _streamComposerKey(owner, seasonId) {
  return `bcoffense:team-stream-composer:${JSON.stringify([owner.teamId, owner.actor, seasonId])}`;
}

function _streamComposerBlank() {
  return { draft: { body: "", plays: [], mentions: [], notifyTeam: false }, pending: null };
}

function _streamComposerRead(key) {
  if (_streamComposer.memory.has(key)) return _streamComposer.memory.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (typeof saved?.draft?.body === "string" && Array.isArray(saved.draft.plays) && Array.isArray(saved.draft.mentions)) {
      return saved;
    }
  } catch (_) { /* The editor can still hold the draft in memory. */ }
  return _streamComposerBlank();
}

function _streamComposerWrite(key, record) {
  try {
    localStorage.setItem(key, JSON.stringify(record));
    _streamComposer.memory.delete(key);
    return true;
  } catch (_) {
    _streamComposer.memory.set(key, record);
    return false;
  }
}

function _streamComposerSameOwner(owner, generation) {
  if (_streamComposer.generation !== generation) return false;
  const current = _streamComposerOwner();
  return current?.actor === owner.actor && current?.teamId === owner.teamId;
}

function _streamComposerIsOpen(view) {
  return view === _streamComposer.view && !view.els.overlay.hidden && _streamComposerSameOwner(view.owner, view.generation);
}

function _streamComposerElements() {
  return {
    overlay: document.getElementById("teamStreamComposerOverlay"),
    body: document.getElementById("teamStreamComposerBody"),
    text: document.getElementById("teamStreamComposerText"),
    mentions: document.getElementById("teamStreamComposerMentions"),
    search: document.getElementById("teamStreamComposerPlaySearch"),
    catalog: document.getElementById("teamStreamComposerCatalog"),
    selected: document.getElementById("teamStreamComposerSelected"),
    notifyTeam: document.getElementById("teamStreamComposerNotifyTeam"),
    status: document.getElementById("teamStreamComposerStatus"),
    receipt: document.getElementById("teamStreamComposerReceipt"),
    publish: document.getElementById("teamStreamComposerPublish"),
  };
}

function openTeamStreamComposer(argOrElement, triggerElement) {
  const owner = _streamComposerOwner();
  const els = _streamComposerElements();
  if (!owner || Object.values(els).some((element) => !element)) return false;
  if (_streamComposer.view && _streamComposerIsOpen(_streamComposer.view)) return true;
  const trigger = argOrElement instanceof HTMLElement ? argOrElement : triggerElement;
  const view = {
    owner, els, generation: _streamComposer.generation,
    origin: argOrElement === "feed" ? "feed" : "editor",
    key: null, revision: null, seasonId: null, record: _streamComposerBlank(),
    catalog: null, emptyCatalog: null, mentionChoices: [], mentionToken: null, mentionIndex: -1,
    requests: {}, timers: {}, sequence: 0, catalogVersion: 0,
    catalogError: "", status: "", receipt: null, waiting: false, composing: false,
  };
  _streamComposer.view = view;
  els.overlay.hidden = false;
  els.overlay.removeAttribute("inert");
  els.overlay.setAttribute("aria-hidden", "false");
  els.overlay.classList.add("visible");
  els.text.value = "";
  els.search.value = "";
  _streamComposerWire(view);
  _streamComposerRender(view);
  openLayer(els.overlay, {
    id: els.overlay.id, exclusive: false, safeArea: true,
    scrollElement: els.body,
    initialFocus: "[data-action=closeTeamStreamComposer]",
    returnFocus: trigger instanceof HTMLElement ? trigger : undefined,
    onEscape: () => {
      if (view.mentionToken) {
        _streamComposerClearMentions(view);
        _streamComposerRenderMentions(view);
      } else closeTeamStreamComposer();
    },
  });
  void _streamComposerLoadCatalog(view);
  return true;
}

function closeTeamStreamComposer({ returnFocus = true } = {}) {
  const view = _streamComposer.view;
  if (!view) return;
  _streamComposer.view = null;
  Object.values(view.requests).forEach((request) => request.abort());
  Object.values(view.timers).forEach(clearTimeout);
  view.listeners?.abort();
  const { overlay, text, search, mentions, selected, catalog, status, receipt } = view.els;
  closeLayer(overlay.id, { returnFocus });
  overlay.classList.remove("visible");
  overlay.hidden = true;
  overlay.setAttribute("inert", "");
  overlay.setAttribute("aria-hidden", "true");
  overlay.removeAttribute("aria-busy");
  text.value = "";
  search.value = "";
  [mentions, selected, catalog, status, receipt].forEach((element) => element.replaceChildren());
}

function _streamComposerWire(view) {
  const { text, search, notifyTeam } = view.els;
  text.setAttribute("aria-controls", "teamStreamComposerMentions");
  text.setAttribute("aria-autocomplete", "list");
  view.listeners = new AbortController();
  const options = { signal: view.listeners.signal };
  notifyTeam.addEventListener("change", () => {
    if (_streamComposerCanEdit(view)) _streamComposerSave(view, { ...view.record.draft, notifyTeam: notifyTeam.checked });
  }, options);
  text.addEventListener("compositionstart", () => { view.composing = true; }, options);
  text.addEventListener("compositionend", () => {
    view.composing = false;
    _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("input", () => {
    if (!_streamComposerCanEdit(view)) return;
    _streamComposerChangeText(view, text.value);
    _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("click", () => _streamComposerSearchMentions(view), options);
  text.addEventListener("keyup", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) _streamComposerSearchMentions(view);
  }, options);
  text.addEventListener("keydown", (event) => _streamComposerMentionKey(view, event), options);
  search.addEventListener("input", () => {
    clearTimeout(view.timers.catalog);
    view.requests.catalog?.abort();
    view.catalogLoading = true;
    _streamComposerRenderCatalog(view);
    view.timers.catalog = setTimeout(() => void _streamComposerLoadCatalog(view), 160);
  }, options);
}

function _streamComposerCanEdit(view) {
  return view && _streamComposerIsOpen(view) && view.key && !view.record.pending && !view.waiting;
}

function _streamComposerSave(view, draft) {
  const persisted = _streamComposerRead(view.key);
  if (persisted.pending?.id && persisted.pending.id !== view.record.pending?.id) {
    view.record = persisted;
    view.els.text.value = persisted.draft.body;
    view.status = "A post from this season is already waiting for confirmation.";
    _streamComposerClearMentions(view);
    _streamComposerRender(view);
    return false;
  }
  view.record = { ...view.record, draft };
  const saved = _streamComposerWrite(view.key, view.record);
  if (view.receipt) {
    view.receipt = null;
    _streamComposerRenderReceipt(view);
  }
  view.status = saved ? "" : "This draft is only available in this tab. Device storage is unavailable.";
  _streamComposerRenderControls(view);
  return true;
}

function _streamComposerShiftMentions(before, after, mentions) {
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

function _streamComposerChangeText(view, body, mention = null) {
  const { draft } = view.record;
  const mentions = _streamComposerShiftMentions(draft.body, body, draft.mentions);
  if (mention) mentions.push(mention);
  mentions.sort((a, b) => a.start - b.start);
  return _streamComposerSave(view, { ...draft, body, mentions });
}

function _streamComposerFindMention(view) {
  if (!_streamComposerCanEdit(view) || view.composing || view.record.draft.mentions.length >= TEAM_STREAM_MENTION_LIMIT) return null;
  const { text } = view.els;
  const end = text.selectionStart;
  if (end !== text.selectionEnd || !end) return null;
  const start = text.value.lastIndexOf("@", end - 1);
  if (start < 0 || (start > 0 && !/[\s([{–—]/u.test(text.value[start - 1]))) return null;
  const query = text.value.slice(start + 1, end);
  if (query.length > 120 || /[\r\n@]/u.test(query) || /^\s/u.test(query) ||
      view.record.draft.mentions.some((mention) => start >= mention.start && start < mention.end)) return null;
  return { start, end, query };
}

function _streamComposerSearchMentions(view) {
  const token = _streamComposerFindMention(view);
  clearTimeout(view.timers.mention);
  view.requests.mention?.abort();
  view.mentionToken = token;
  view.mentionChoices = [];
  view.mentionIndex = -1;
  view.mentionStatus = token ? "Looking for plays and practices…" : "";
  _streamComposerRenderMentions(view);
  if (!token) return;
  if (!token.query && view.emptyCatalog) _streamComposerUseMentionCatalog(view, token, view.emptyCatalog);
  else view.timers.mention = setTimeout(() => void _streamComposerLoadCatalog(view, token), 140);
}

function _streamComposerClearMentions(view) {
  clearTimeout(view.timers.mention);
  view.requests.mention?.abort();
  view.mentionToken = null;
  view.mentionChoices = [];
  view.mentionIndex = -1;
  view.mentionStatus = "";
}

function _streamComposerUseMentionCatalog(view, token, response) {
  if (!_streamComposerIsOpen(view) || view.mentionToken !== token) return;
  const plays = response.plays.slice(0, 5).map((item) => ({ ...item, kind: "play" }));
  const practices = response.practices.slice(0, 4).map((item) => ({ ...item, kind: "practice" }));
  view.mentionChoices = [...plays, ...practices];
  view.mentionStatus = view.mentionChoices.length ? "" : "No published plays or practices match.";
  _streamComposerRenderMentions(view);
}

function _streamComposerMentionKey(view, event) {
  if (event.isComposing || !view.mentionToken) return;
  if (!view.mentionChoices.length) return;
  if (event.key === "Enter" && !event.shiftKey && view.mentionIndex >= 0) {
    event.preventDefault();
    selectTeamStreamComposerMention(view.mentionIndex);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const count = view.mentionChoices.length;
    view.mentionIndex = view.mentionIndex < 0 ? (event.key === "ArrowDown" ? 0 : count - 1)
      : (view.mentionIndex + count + (event.key === "ArrowDown" ? 1 : -1)) % count;
    _streamComposerRenderMentions(view);
    scrollElementWithinPanel(document.getElementById(`teamStreamMentionOption-${view.mentionIndex}`), { behavior: "auto" });
  }
}

function selectTeamStreamComposerMention(value) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return false;
  const token = _streamComposerFindMention(view);
  const choice = view.mentionChoices[Number(value)];
  if (!choice || !token || token.start !== view.mentionToken?.start || token.end !== view.mentionToken.end ||
      token.query !== view.mentionToken.query) return false;
  const { text } = view.els;
  const insertion = `@${choice.label}`;
  const tail = text.value.slice(token.end);
  const spacer = tail && /^\s/u.test(tail) ? "" : " ";
  const body = text.value.slice(0, token.start) + insertion + spacer + tail;
  if (body.length > TEAM_STREAM_BODY_LIMIT) {
    view.status = "This link would make your post too long.";
    _streamComposerRenderControls(view);
    return false;
  }
  const end = token.start + insertion.length;
  if (!_streamComposerChangeText(view, body, { kind: choice.kind, id: choice.id, start: token.start, end, label: choice.label })) return false;
  text.value = body;
  const caret = end + spacer.length;
  text.focus({ preventScroll: true });
  text.setSelectionRange(caret, caret);
  _streamComposerClearMentions(view);
  _streamComposerRenderMentions(view);
  return true;
}

function unlinkTeamStreamComposerMention(start) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const mentions = draft.mentions.filter((mention) => mention.start !== Number(start));
  if (!_streamComposerSave(view, { ...draft, mentions })) return;
  _streamComposerRenderMentions(view);
  view.els.text.focus({ preventScroll: true });
}

async function _streamComposerLoadCatalog(view, token = null) {
  if (!_streamComposerIsOpen(view)) return false;
  const lane = token ? "mention" : "catalog";
  const query = (token?.query ?? view.els.search.value).trim().slice(0, 120);
  const controller = new AbortController();
  const sequence = ++view.sequence;
  view.requests[lane]?.abort();
  view.requests[lane] = controller;
  if (!token) {
    view.catalogError = "";
    view.catalogLoading = true;
    _streamComposerRenderCatalog(view);
  }
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 9000);
  const active = () => _streamComposerIsOpen(view) && view.requests[lane] === controller &&
    (!token || view.mentionToken === token);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to load the published playbook.");
    const params = new URLSearchParams({ catalog: "1" });
    if (query) params.set("q", query);
    const response = await fetch(`/api/team-stream?${params}`, {
      cache: "no-store", signal: controller.signal,
      headers: { "X-BC-Expected-Team": view.owner.teamId, "X-BC-Expected-Actor": view.owner.actor },
    });
    const data = await response.json().catch(() => null);
    if (!active() || controller.signal.aborted) return false;
    if (!response.ok || !data?.ok || !Array.isArray(data.plays) || !Array.isArray(data.practices) ||
        (data.seasonId !== null && typeof data.seasonId !== "string")) {
      throw new Error(data?.error || "Couldn’t load the published playbook.");
    }
    const revision = data.releaseRevision ?? null;
    if (sequence < view.catalogVersion && (view.seasonId !== data.seasonId || view.revision !== revision)) return false;
    view.catalogVersion = Math.max(sequence, view.catalogVersion);
    const originSeason = window.workspaceScope?.origin?.seasonId;
    if (originSeason && originSeason !== data.seasonId) throw new Error("Open the current team season to write a Bulletin Board post.");

    const key = _streamComposerKey(view.owner, data.seasonId);
    const switchedSeason = view.key && view.key !== key;
    const firstCatalog = view.key !== key;
    if (firstCatalog) {
      view.key = key;
      view.seasonId = data.seasonId;
      view.record = _streamComposerRead(key);
      view.els.text.value = view.record.draft.body;
      if (switchedSeason) {
        view.receipt = null;
        view.waiting = false;
        _streamComposerClearMentions(view);
        view.status = "Opened the current season. The previous season’s draft is saved separately.";
      }
    } else if (view.revision !== revision && (!view.record.pending && view.record.draft.plays.length)) {
      view.status = "The published playbook changed. Review your selected plays before posting.";
    }
    if (firstCatalog || view.revision !== revision) view.emptyCatalog = null;
    view.revision = revision;
    if (!query) view.emptyCatalog = data;
    if (token) _streamComposerUseMentionCatalog(view, token, data);
    else view.catalog = data;
    if (firstCatalog) {
      _streamComposerRender(view);
      if (view.record.pending?.id) {
        const intent = view.record.pending;
        if (view.retryId === intent.id) void _streamComposerSend(view, intent, { retry: true });
        else void _streamComposerResume(view, intent);
      }
    }
    return true;
  } catch (error) {
    if (!active() || (controller.signal.aborted && !timedOut)) return false;
    const message = timedOut ? "The published playbook took too long to load." : error.message;
    if (token) {
      view.mentionStatus = message;
      _streamComposerRenderMentions(view);
    } else {
      view.catalogError = message;
      if (!view.key) view.status = "Reconnect to reopen your season’s draft.";
      _streamComposerRenderControls(view);
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (view.requests[lane] === controller) {
      delete view.requests[lane];
      if (_streamComposerIsOpen(view) && !token) {
        view.catalogLoading = false;
        _streamComposerRenderCatalog(view);
        _streamComposerRenderControls(view);
      }
    }
  }
}

function retryTeamStreamComposerCatalog() {
  const view = _streamComposer.view;
  if (view) return _streamComposerLoadCatalog(view);
}

function _streamComposerRender(view) {
  _streamComposerRenderControls(view);
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  _streamComposerRenderMentions(view);
  _streamComposerRenderReceipt(view);
}

function _streamComposerRenderControls(view) {
  const { overlay, text, search, notifyTeam, publish, status } = view.els;
  const pending = view.record.pending;
  const draft = view.record.draft;
  const title = view.waiting ? "Posting…" : pending ? "Retry post" : "Post to Bulletin Board";
  text.disabled = !view.key;
  text.readOnly = Boolean(pending || view.waiting);
  search.disabled = !view.key || text.readOnly;
  notifyTeam.disabled = search.disabled;
  notifyTeam.checked = draft.notifyTeam === true;
  publish.disabled = !view.key || view.waiting || (!pending && !draft.body.trim() && !draft.plays.length);
  if (publish.textContent !== title) publish.textContent = title;
  const message = view.status || (!view.key ? "Checking the current season…" : "");
  if (status.textContent !== message) status.textContent = message;
  if (!view.key && view.catalogLoading) overlay.setAttribute("aria-busy", "true");
  else overlay.removeAttribute("aria-busy");
}

function _streamComposerDetails(play) {
  return [play.type, play.diagramVersion ? "Diagram available" : ""].filter(Boolean).join(" · ");
}

function _streamComposerRenderCatalog(view) {
  const region = view.els.catalog;
  if (view.catalogError) {
    region.innerHTML = `<p>${escapeHtml(view.catalogError)}</p><button type="button" class="btn btn-sm" data-action="retryTeamStreamComposerCatalog">Retry loading plays</button>`;
    return;
  }
  if (view.catalogLoading) {
    region.innerHTML = '<p role="status">Loading published plays…</p>';
    return;
  }
  if (!view.catalog?.plays.length) {
    region.innerHTML = `<p>${view.els.search.value.trim() ? "No published plays match your search." : "No plays have been published for this season."}</p>`;
    return;
  }
  const picked = new Set(view.record.draft.plays.map((play) => play.id));
  const disabled = Boolean(view.record.pending) || view.waiting || picked.size >= TEAM_STREAM_PLAY_LIMIT;
  region.innerHTML = `<ul class="team-stream-composer-play-options">${view.catalog.plays.map((play) => {
    const added = picked.has(play.id);
    return `<li><button type="button" class="team-stream-composer-choice" data-action="addTeamStreamComposerPlay"
      data-arg="${escapeAttr(play.id)}"${disabled || added ? " disabled" : ""}>
      <span><strong>${escapeHtml(play.label)}</strong>${_streamComposerDetails(play) ? `<small>${escapeHtml(_streamComposerDetails(play))}</small>` : ""}</span>
      <span class="team-stream-composer-choice-action">${added ? "Added" : "Add"}</span>
    </button></li>`;
  }).join("")}</ul>`;
}

function _streamComposerRenderSelected(view) {
  const { plays } = view.record.draft;
  const region = view.els.selected;
  if (!plays.length) {
    region.innerHTML = "<p>Selected plays appear here in study order.</p>";
    return;
  }
  const locked = Boolean(view.record.pending) || view.waiting;
  region.innerHTML = `<p class="team-stream-composer-selection-count">${plays.length} of ${TEAM_STREAM_PLAY_LIMIT} plays selected</p>
    <ol class="team-stream-composer-play-selected">${plays.map((play, index) => {
      const button = (direction, caption, unavailable) => `<button type="button" class="btn btn-sm" data-action="moveTeamStreamComposerPlay"
        data-arg="${escapeAttr(JSON.stringify([play.id, direction]))}" aria-label="Move ${escapeAttr(play.label)} ${caption.toLowerCase()}"${locked || unavailable ? " disabled" : ""}>${caption}</button>`;
      return `<li data-stream-picked-id="${escapeAttr(play.id)}"><strong>${escapeHtml(play.label)}</strong>
        <div class="team-stream-composer-pick-actions">${button(-1, "Up", index === 0)}${button(1, "Down", index === plays.length - 1)}
          <button type="button" class="btn btn-sm" data-action="removeTeamStreamComposerPlay" data-arg="${escapeAttr(play.id)}"
            aria-label="Remove ${escapeAttr(play.label)}"${locked ? " disabled" : ""}>Remove</button></div></li>`;
    }).join("")}</ol>`;
}

function _streamComposerRenderMentions(view) {
  const { mentions, text } = view.els;
  const choices = view.mentionChoices;
  const active = view.mentionIndex;
  const linked = view.record.draft.mentions;
  const locked = Boolean(view.record.pending) || view.waiting;
  const status = view.mentionStatus ? `<p role="status">${escapeHtml(view.mentionStatus)}</p>` : "";
  const options = choices.length ? `<ul class="team-stream-composer-mention-options" id="teamStreamComposerMentionOptions" aria-label="Published links">
    ${choices.map((choice, index) => `<li><button type="button" id="teamStreamMentionOption-${index}"
      class="team-stream-composer-choice${index === active ? " is-highlighted" : ""}" data-action="selectTeamStreamComposerMention"
      data-arg="${index}"><strong>${escapeHtml(choice.label)}</strong><small>${choice.kind === "practice" ? "Practice" : "Play"}</small></button></li>`).join("")}</ul>` : "";
  const links = linked.length ? `<ul class="team-stream-composer-link-list" aria-label="Links in your post">
    ${linked.map((mention) => `<li><span>${escapeHtml(mention.label)}</span><button type="button" class="btn btn-sm" data-action="unlinkTeamStreamComposerMention"
      data-arg="${mention.start}" aria-label="Remove link to ${escapeAttr(mention.label)}"${locked ? " disabled" : ""}>Remove link</button></li>`).join("")}</ul>` : "";
  mentions.hidden = !status && !options && !links;
  mentions.innerHTML = status + options + links;
  if (active >= 0 && choices[active]) text.setAttribute("aria-activedescendant", `teamStreamMentionOption-${active}`);
  else text.removeAttribute("aria-activedescendant");
}

function _streamComposerRenderReceipt(view) {
  const { receipt } = view.els;
  const post = view.receipt;
  receipt.hidden = !post;
  receipt.innerHTML = post ? `<article class="team-stream-composer-sent">
    <strong>Posted to Bulletin Board</strong>
    ${post.body ? `<p>${escapeHtml(post.body)}</p>` : ""}
    ${post.plays?.length ? `<small>${post.plays.length} ${post.plays.length === 1 ? "play" : "plays"} included</small>` : ""}
  </article>` : "";
}

function _streamComposerFocusPick(view, id) {
  const row = view.els.selected.querySelector(`[data-stream-picked-id="${CSS.escape(id)}"]`);
  (row?.querySelector("button:not(:disabled)") || view.els.search).focus({ preventScroll: true });
}

function addTeamStreamComposerPlay(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const play = view.catalog?.plays.find((item) => item.id === id);
  if (!play || draft.plays.length >= TEAM_STREAM_PLAY_LIMIT || draft.plays.some((item) => item.id === id)) return;
  const focus = view.els.catalog.contains(document.activeElement);
  if (!_streamComposerSave(view, { ...draft, plays: [...draft.plays, play] })) return;
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  if (focus) _streamComposerFocusPick(view, id);
}

function removeTeamStreamComposerPlay(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  const { draft } = view.record;
  const index = draft.plays.findIndex((play) => play.id === id);
  if (index < 0) return;
  const plays = draft.plays.filter((play) => play.id !== id);
  if (!_streamComposerSave(view, { ...draft, plays })) return;
  _streamComposerRenderCatalog(view);
  _streamComposerRenderSelected(view);
  _streamComposerFocusPick(view, plays[Math.min(index, plays.length - 1)]?.id || "");
}

function moveTeamStreamComposerPlay(value) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view)) return;
  let id, direction;
  try { [id, direction] = JSON.parse(value); } catch (_) { return; }
  const { draft } = view.record;
  const index = draft.plays.findIndex((play) => play.id === id);
  const to = index + direction;
  if (index < 0 || ![-1, 1].includes(direction) || to < 0 || to >= draft.plays.length) return;
  const plays = [...draft.plays];
  [plays[index], plays[to]] = [plays[to], plays[index]];
  if (!_streamComposerSave(view, { ...draft, plays })) return;
  _streamComposerRenderSelected(view);
  _streamComposerFocusPick(view, id);
}

function _streamComposerPendingInFeed(owner, intent, status) {
  if (typeof teamStreamUpsertPost !== "function") return false;
  return teamStreamUpsertPost({
    id: intent.id, seasonId: intent.payload.seasonId, authorName: owner.authorName,
    body: intent.payload.body, plays: intent.plays, mentions: intent.mentions,
    createdAt: intent.createdAt, pending: true, status,
  }) !== false;
}

function restoreTeamStreamPendingPost(seasonId) {
  const owner = _streamComposerOwner();
  if (!owner || (seasonId !== null && typeof seasonId !== "string")) return false;
  const key = _streamComposerKey(owner, seasonId);
  const intent = _streamComposerRead(key).pending;
  if (!intent?.id || intent.payload?.seasonId !== seasonId) return false;
  const status = _streamComposer.sends.has(key) ? "sending" : navigator.onLine === false ? "queued" : "retry";
  return _streamComposerPendingInFeed(owner, intent, status);
}

function retryTeamStreamPost(id, trigger) {
  if (!id || !openTeamStreamComposer("feed", trigger)) return false;
  const view = _streamComposer.view;
  view.retryId = id;
  if (view.key && view.record.pending?.id === id) return _streamComposerSend(view, view.record.pending, { retry: true });
  return true;
}

function publishTeamStreamPost() {
  const view = _streamComposer.view;
  if (!view?.key || !_streamComposerIsOpen(view) || view.waiting) return false;
  if (view.record.pending) return _streamComposerSend(view, view.record.pending, { retry: true });
  const stored = _streamComposerRead(view.key);
  if (stored.pending) {
    view.record = stored;
    view.els.text.value = stored.draft.body;
    view.status = "A post from this season is already waiting for confirmation.";
    _streamComposerRender(view);
    return false;
  }
  const { draft } = view.record;
  if ((!draft.body.trim() && !draft.plays.length) || draft.body.length > TEAM_STREAM_BODY_LIMIT || view.composing) return false;
  const id = crypto.randomUUID();
  const payload = {
    id, expectedActor: view.owner.actor, expectedTeamId: view.owner.teamId,
    seasonId: view.seasonId, releaseRevision: view.revision, body: draft.body,
    playIds: draft.plays.map((play) => play.id),
    mentions: draft.mentions.map(({ kind, id, start, end }) => ({ kind, id, start, end })),
    notifyTeam: draft.notifyTeam === true,
  };
  const intent = { id, payload, plays: draft.plays, mentions: draft.mentions, createdAt: Math.floor(Date.now() / 1000) };
  const next = { draft, pending: intent };
  if (!_streamComposerWrite(view.key, next)) {
    _streamComposer.memory.set(view.key, view.record);
    view.status = "Couldn’t save this post for retry. Your draft is still here.";
    _streamComposerRenderControls(view);
    return false;
  }
  view.record = next;
  return _streamComposerSend(view, intent);
}

async function _streamComposerRequest(url, options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal: controller.signal });
    const data = await response.json().catch(() => null);
    return { response, data };
  } finally {
    clearTimeout(timeout);
  }
}

async function _streamComposerLookup(intent) {
  try {
    const query = new URLSearchParams({ post: intent.id });
    const { response, data } = await _streamComposerRequest(`/api/team-stream?${query}`, {
      headers: { "X-BC-Expected-Team": intent.payload.expectedTeamId, "X-BC-Expected-Actor": intent.payload.expectedActor },
    });
    if (response.status === 404) return { missing: true };
    if (response.ok && data?.ok && data.seasonId === intent.payload.seasonId && data.post?.id === intent.id) {
      if (data.post.body === intent.payload.body) return { post: data.post };
      return { conflict: true };
    }
  } catch (_) { /* A lost connection cannot confirm an outcome. */ }
  return {};
}

function _streamComposerSettle(view, intent, { post, error = "", rejected = false, queued = false } = {}) {
  const seasonId = intent.payload.seasonId;
  const scope = _streamComposerKey(view.owner, seasonId);
  const active = _streamComposer.view;
  const editor = active?.key === scope && _streamComposerIsOpen(active) ? active : null;
  const saved = _streamComposerRead(scope);
  if (saved.pending?.id !== intent.id) return;
  if (post || rejected) {
    const record = post ? _streamComposerBlank() : { ...saved, pending: null };
    _streamComposerWrite(scope, record);
    if (editor) {
      editor.record = record;
      editor.els.text.value = record.draft.body;
      editor.receipt = post || null;
    }
  }
  if (!_streamComposerSameOwner(view.owner, view.generation)) return;
  if (post) {
    if (typeof teamStreamUpsertPost === "function") teamStreamUpsertPost({ ...post, seasonId });
  } else if (rejected) {
    if (typeof teamStreamRemovePendingPost === "function") teamStreamRemovePendingPost(intent.id);
  } else {
    _streamComposerPendingInFeed(view.owner, intent, queued ? "queued" : "retry");
  }
  if (editor) {
    editor.waiting = false;
    editor.status = error;
    _streamComposerRender(editor);
  } else if (rejected && typeof showToast === "function") {
    showToast("This post needs changes. Reopen the composer to review the saved draft.", { type: "warning" });
  }
}

async function _streamComposerResume(view, intent) {
  if (_streamComposer.sends.has(view.key)) {
    view.waiting = true;
    view.status = "Waiting for the team to confirm this post…";
    _streamComposerRender(view);
    return;
  }
  const online = navigator.onLine !== false;
  view.status = online ? "Checking for a saved post…" : "Post saved on this device. Reconnect to retry.";
  _streamComposerRender(view);
  if (!online) return;
  const outcome = await _streamComposerLookup(intent);
  if (!_streamComposerIsOpen(view) || _streamComposer.sends.has(view.key) || view.record.pending?.id !== intent.id) return;
  if (outcome.post) _streamComposerSettle(view, intent, outcome);
  else {
    view.status = "Posting is unconfirmed. Retry to use the same saved post.";
    _streamComposerRenderControls(view);
  }
}

async function _streamComposerSend(view, intent, { retry = false } = {}) {
  const key = view.key;
  if (!_streamComposerIsOpen(view) || _streamComposer.sends.has(key) || view.record.pending?.id !== intent.id) return false;
  if (navigator.onLine === false) {
    _streamComposerSettle(view, intent, { queued: true, error: "Post saved on this device. Reconnect to retry." });
    return false;
  }

  _streamComposer.sends.set(key, intent.id);
  view.waiting = true;
  view.status = "Posting to Bulletin Board…";
  view.receipt = null;
  _streamComposerClearMentions(view);
  _streamComposerRender(view);
  const visible = _streamComposerPendingInFeed(view.owner, intent, "sending");
  if (view.origin === "feed" && visible) closeTeamStreamComposer();

  const canContinue = () => _streamComposerSameOwner(view.owner, view.generation) && view.seasonId === intent.payload.seasonId;
  try {
    if (retry) {
      const existing = await _streamComposerLookup(intent);
      if (!canContinue()) return false;
      if (existing.post) {
        _streamComposerSettle(view, intent, existing);
        return true;
      }
    }
    const { response, data } = await _streamComposerRequest("/api/team-stream", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(intent.payload),
    });
    if (response.ok && data?.ok && data.post?.id === intent.id && data.post.body === intent.payload.body) {
      _streamComposerSettle(view, intent, { post: data.post });
      return true;
    }
    if (!canContinue()) return false;
    if (response.status === 409 || response.status === 422 || response.status >= 500) {
      const existing = await _streamComposerLookup(intent);
      if (existing.post) {
        _streamComposerSettle(view, intent, existing);
        return true;
      }
      if ((existing.missing && (response.status === 422 || data?.code === "stream_release_changed")) ||
          (existing.conflict && data?.code === "stream_id_conflict")) {
        _streamComposerSettle(view, intent, { rejected: true, error: data?.error || "Review your saved draft before trying again." });
        if (data?.code === "stream_release_changed" && _streamComposerIsOpen(view)) void _streamComposerLoadCatalog(view);
        return false;
      }
    }
    _streamComposerSettle(view, intent, { error: data?.error || "Couldn’t confirm the post. Retry to use the same saved post." });
    return false;
  } catch (_) {
    if (!canContinue()) return false;
    const existing = await _streamComposerLookup(intent);
    if (existing.post) {
      _streamComposerSettle(view, intent, existing);
      return true;
    }
    _streamComposerSettle(view, intent, { error: "Couldn’t confirm the post. Retry to use the same saved post." });
    return false;
  } finally {
    if (_streamComposer.sends.get(key) === intent.id) _streamComposer.sends.delete(key);
    const active = _streamComposer.view;
    if (active?.key === key && _streamComposerIsOpen(active)) {
      active.waiting = false;
      _streamComposerRender(active);
    }
  }
}

document.addEventListener("visibilitychange", () => {
  const view = _streamComposer.view;
  if (!document.hidden && view?.key && _streamComposerIsOpen(view) && view.record.pending && !view.waiting) {
    void _streamComposerResume(view, view.record.pending);
  }
});

window.addEventListener("bc-auth-context-changed", () => {
  _streamComposer.generation += 1;
  closeTeamStreamComposer({ returnFocus: false });
  _streamComposer.memory.clear();
});
