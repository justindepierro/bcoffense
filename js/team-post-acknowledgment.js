/* Read confirmations apply to the specific version the player opened. */
"use strict";

let _teamPostAcknowledgment = null;

function _teamPostAcknowledgmentHtml(post, view, truncated = false) {
  if (!post.requiresAcknowledgment || post.pending || !Number.isSafeInteger(post.revision)) return "";
  const playerControl = getCurrentAuthUser()?.role === "player" && typeof post.acknowledged === "boolean";
  if (!playerControl && !_teamPostAcknowledgmentCanView(_teamStream)) return "";
  const initialStatus = post.acknowledged ? "Read confirmed" : truncated ? "Read confirmation requested" : "";
  const control = playerControl
    ? `${truncated ? "" : `<button type="button" class="btn btn-secondary" data-action="handleTeamPostAcknowledgment"
      data-post-acknowledgment-read aria-disabled="${post.acknowledged}">${post.acknowledged ? "Read confirmed" : "I’ve read this"}</button>`}
      <p class="team-post-acknowledgment-status${truncated ? "" : " sr-only"}" role="status" data-post-acknowledgment-status>${initialStatus}</p>`
    : `<button type="button" class="btn btn-ghost" data-action="handleTeamPostAcknowledgment"
      data-post-acknowledgment-roster aria-haspopup="dialog">View confirmations</button>`;
  return `<div class="team-post-acknowledgment" data-team-post-acknowledgment="${escapeAttr(post.id)}"
    data-team-post-acknowledgment-view="${escapeAttr(view)}" data-post-acknowledgment-revision="${post.revision}">${control}</div>`;
}

function _teamPostAcknowledgmentCanView(stream) {
  return typeof canPublishTeamStream === "function" && canPublishTeamStream() && (!stream?.checked || stream.canPublish);
}

function _teamPostAcknowledgmentReset() {
  const previous = _teamPostAcknowledgment;
  _teamPostAcknowledgment = null;
  if (!previous) return;
  for (const confirmation of previous.confirmations.values()) confirmation.request?.abort();
  _teamPostAcknowledgmentCloseRoster(previous, false);
}

function _teamPostAcknowledgmentContext(stream) {
  if (!stream || !stream.seasonVerified || !_teamStreamIsCurrent(stream)) return null;
  if (_teamPostAcknowledgment?.stream === stream && _teamPostAcknowledgment.seasonId === stream.seasonId) {
    return _teamPostAcknowledgment;
  }
  _teamPostAcknowledgmentReset();
  const [teamId, actor, role] = JSON.parse(stream.owner);
  _teamPostAcknowledgment = { stream, seasonId: stream.seasonId, teamId, actor, role, confirmations: new Map(), roster: null };
  return _teamPostAcknowledgment;
}

function _teamPostAcknowledgmentIsCurrent(context) {
  return _teamPostAcknowledgment === context && _teamStreamIsCurrent(context.stream) && context.seasonId === context.stream.seasonId;
}

function _teamPostAcknowledgmentSaved(key) {
  try {
    const saved = localStorage.getItem(key);
    const revision = saved === null ? -1 : Number(saved);
    return Number.isSafeInteger(revision) ? revision : -1;
  } catch (_) { return -1; }
}

function _teamPostAcknowledgmentForget(key, revision) {
  try {
    if (_teamPostAcknowledgmentSaved(key) === revision) localStorage.removeItem(key);
  } catch (_) { /* Confirmation still works when device storage is unavailable. */ }
}

function _teamPostAcknowledgmentConfirmation(context, post) {
  let confirmation = context.confirmations.get(post.id);
  if (confirmation?.revision !== post.revision) {
    confirmation?.request?.abort();
    // A pending network retry must stay private to its account and outside workspace backups.
    const key = `bcoffense:team-post-acknowledgment:${JSON.stringify([context.teamId, context.actor, context.seasonId, post.id])}`;
    const saved = _teamPostAcknowledgmentSaved(key);
    const pending = !post.acknowledged && saved === post.revision;
    const needsRefresh = saved > post.revision;
    if (saved >= 0 && saved < post.revision) _teamPostAcknowledgmentForget(key, saved);
    confirmation = { key, postId: post.id, revision: post.revision, pending, needsRefresh, request: null, confirmed: false,
      error: needsRefresh ? "Open the latest version of this post before confirming."
        : pending ? "Your read confirmation is unconfirmed. Try again." : "" };
    context.confirmations.set(post.id, confirmation);
  }
  if (post.acknowledged && !confirmation.confirmed) _teamPostAcknowledgmentSavedSuccessfully(confirmation);
  return confirmation;
}

function _teamPostAcknowledgmentSavedSuccessfully(confirmation) {
  confirmation.confirmed = true;
  confirmation.pending = false;
  confirmation.needsRefresh = false;
  confirmation.error = "";
  _teamPostAcknowledgmentForget(confirmation.key, confirmation.revision);
}

function _teamPostAcknowledgmentRender(stream = _teamStream) {
  const context = _teamPostAcknowledgmentContext(stream);
  if (!context) return;
  if (context.roster) {
    const post = _teamStreamPost(stream, context.roster.postId);
    if (!post?.requiresAcknowledgment || !_teamPostAcknowledgmentCanView(stream)) {
      _teamPostAcknowledgmentCloseRoster(context);
    } else if (post.revision !== context.roster.revision) {
      context.roster.revision = post.revision;
      void _teamPostAcknowledgmentLoadRoster(context, context.roster);
    }
  }
  if (context.role !== "player") return;
  for (const [id, confirmation] of context.confirmations) {
    const post = _teamStreamPost(stream, id);
    if (post?.requiresAcknowledgment) continue;
    confirmation.request?.abort();
    if (post && post.revision >= confirmation.revision) _teamPostAcknowledgmentForget(confirmation.key, confirmation.revision);
    context.confirmations.delete(id);
  }
  for (const block of document.querySelectorAll("[data-team-post-acknowledgment]")) {
    const post = _teamStreamPost(stream, block.dataset.teamPostAcknowledgment);
    if (!post?.requiresAcknowledgment || typeof post.acknowledged !== "boolean" ||
        String(post.revision) !== block.dataset.postAcknowledgmentRevision) continue;
    _teamPostAcknowledgmentPaint(block, _teamPostAcknowledgmentConfirmation(context, post));
  }
}

function _teamPostAcknowledgmentPaint(block, confirmation) {
  const button = block.querySelector("[data-post-acknowledgment-read]");
  const status = block.querySelector("[data-post-acknowledgment-status]");
  const { confirmed, request, pending, needsRefresh, error } = confirmation;
  if (button) {
    const label = confirmed ? "Read confirmed" : request ? "Saving…" : needsRefresh ? "Refresh post"
      : pending ? "Retry confirmation" : "I’ve read this";
    const disabled = String(confirmed || Boolean(request));
    if (button.textContent !== label) button.textContent = label;
    if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
    button.toggleAttribute("data-post-acknowledgment-confirmed", confirmed);
  }
  const message = confirmed ? "Read confirmed" : !button ? "Read confirmation requested" : request ? "Saving read confirmation…" : error;
  status.classList.toggle("sr-only", Boolean(button && !error));
  if (status.textContent !== message) status.textContent = message;
}

async function _teamPostAcknowledgmentRequest(context, postId, controller, revision) {
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const posting = revision !== undefined;
  const url = posting ? "/api/team-post-acknowledgment" : `/api/team-post-acknowledgment?${new URLSearchParams({ post: postId })}`;
  const headers = { Accept: "application/json", "X-BC-Expected-Team": context.teamId, "X-BC-Expected-Actor": context.actor };
  try {
    const response = await fetch(url, {
      cache: "no-store", credentials: "same-origin", signal: controller.signal,
      ...(posting ? { method: "POST", body: JSON.stringify({ postId, revision, seasonId: context.seasonId,
        expectedActor: context.actor, expectedTeamId: context.teamId }), headers: { ...headers, "Content-Type": "application/json" } } : { headers }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "Couldn’t check read confirmations."), { status: response.status, code: data?.code });
    }
    if (data.postId !== postId || data.seasonId !== context.seasonId || !Number.isSafeInteger(data.revision)) {
      throw new Error("The read confirmation reply was incomplete.");
    }
    return data;
  } finally { clearTimeout(timeout); }
}

async function _teamPostAcknowledgmentSend(context, confirmation) {
  if (!_teamPostAcknowledgmentIsCurrent(context) || confirmation.confirmed || confirmation.request || confirmation.needsRefresh) return;
  const { key, postId, revision } = confirmation;
  if (_teamPostAcknowledgmentSaved(key) > revision) {
    confirmation.needsRefresh = true;
    confirmation.error = "Open the latest version of this post before confirming.";
    _teamPostAcknowledgmentRender(context.stream);
    void refreshTeamStream();
    return;
  }
  try { localStorage.setItem(key, String(revision)); } catch (_) { /* The retry remains available in this tab. */ }
  confirmation.pending = true;
  if (navigator.onLine === false) {
    confirmation.error = "Reconnect to confirm you’ve read this.";
    _teamPostAcknowledgmentRender(context.stream);
    return;
  }
  const controller = new AbortController();
  confirmation.request = controller;
  confirmation.error = "";
  _teamPostAcknowledgmentRender(context.stream);
  const current = () => _teamPostAcknowledgmentIsCurrent(context) && context.confirmations.get(postId) === confirmation;
  try {
    const saved = await _teamPostAcknowledgmentRequest(context, postId, controller, revision);
    if (!current()) return;
    if (saved.revision !== revision || saved.acknowledged !== true) throw new Error("The read confirmation reply was incomplete.");
    _teamPostAcknowledgmentSavedSuccessfully(confirmation);
  } catch (error) {
    if (!current() || confirmation.confirmed) return;
    if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) {
      _teamPostAcknowledgmentForget(key, revision);
      confirmation.pending = false;
      confirmation.needsRefresh = true;
      confirmation.error = error.code === "stream_post_changed" ? "This post was updated. Read the latest version before confirming."
        : error.message;
      void refreshTeamStream();
    } else {
      confirmation.error = "Couldn’t confirm that you’ve read this. Try again.";
    }
  } finally {
    if (current()) {
      confirmation.request = null;
      _teamPostAcknowledgmentRender(context.stream);
    }
  }
}

function handleTeamPostAcknowledgment(button) {
  const block = button?.closest("[data-team-post-acknowledgment]");
  if (!block?.getClientRects().length || button.getAttribute("aria-disabled") === "true") return;
  const context = _teamPostAcknowledgmentContext(_teamStream);
  if (!context) return;
  const post = _teamStreamPost(context.stream, block.dataset.teamPostAcknowledgment);
  if (!post?.requiresAcknowledgment || post.pending || String(post.revision) !== block.dataset.postAcknowledgmentRevision) return;
  if (button.hasAttribute("data-post-acknowledgment-roster")) {
    _teamPostAcknowledgmentOpenRoster(context, post, button);
  } else if (context.role === "player" && typeof post.acknowledged === "boolean") {
    const confirmation = _teamPostAcknowledgmentConfirmation(context, post);
    if (confirmation.needsRefresh) void refreshTeamStream();
    else void _teamPostAcknowledgmentSend(context, confirmation);
  }
}

function _teamPostAcknowledgmentOpenRoster(context, post, trigger) {
  if (!_teamPostAcknowledgmentCanView(context.stream) || context.roster) return;
  const overlay = document.createElement("div");
  overlay.id = "teamPostAcknowledgmentRoster";
  overlay.className = "custom-modal-overlay team-post-acknowledgment-overlay visible";
  overlay.dataset.action = "closeTeamPostAcknowledgmentRosterOverlay";
  overlay.innerHTML = `<section class="custom-modal team-post-acknowledgment-dialog" role="dialog" aria-modal="true"
    aria-labelledby="teamPostAcknowledgmentTitle">
    <header class="custom-modal-header">
      <h2 id="teamPostAcknowledgmentTitle" class="custom-modal-title">Read confirmations</h2>
      <button type="button" class="btn btn-ghost" data-action="closeTeamPostAcknowledgmentRoster"
        data-post-acknowledgment-dismiss aria-label="Close read confirmations">✕</button>
    </header>
    <div class="custom-modal-body">
      <p role="status" data-post-acknowledgment-roster-status></p>
      <button type="button" class="btn btn-secondary" data-action="retryTeamPostAcknowledgmentRoster"
        data-post-acknowledgment-roster-retry hidden>Retry</button>
      <div class="team-post-acknowledgment-groups" data-post-acknowledgment-groups></div>
    </div>
  </section>`;
  const roster = { overlay, postId: post.id, revision: post.revision, trigger, request: null,
    status: overlay.querySelector("[data-post-acknowledgment-roster-status]"),
    groups: overlay.querySelector("[data-post-acknowledgment-groups]"),
    retry: overlay.querySelector("[data-post-acknowledgment-roster-retry]") };
  context.roster = roster;
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: "[data-post-acknowledgment-dismiss]", returnFocus: trigger, onEscape: () => _teamPostAcknowledgmentCloseRoster(context),
  });
  void _teamPostAcknowledgmentLoadRoster(context, roster);
}

function closeTeamPostAcknowledgmentRoster() {
  if (_teamPostAcknowledgment) _teamPostAcknowledgmentCloseRoster(_teamPostAcknowledgment);
}

function retryTeamPostAcknowledgmentRoster() {
  if (_teamPostAcknowledgment?.roster) return _teamPostAcknowledgmentLoadRoster(_teamPostAcknowledgment, _teamPostAcknowledgment.roster);
}

function _teamPostAcknowledgmentCloseRoster(context, returnFocus = true) {
  const roster = context.roster;
  if (!roster) return;
  context.roster = null;
  roster.request?.abort();
  closeLayer(roster.overlay.id, { returnFocus });
  roster.overlay.remove();
  if (!returnFocus || roster.trigger.isConnected) return;
  const blocks = Array.from(document.querySelectorAll("[data-team-post-acknowledgment]"));
  const replacement = blocks.find((block) => block.dataset.teamPostAcknowledgment === roster.postId && block.getClientRects().length);
  replacement?.querySelector("[data-post-acknowledgment-roster]")?.focus({ preventScroll: true });
}

function _teamPostAcknowledgmentRosterGroup(key, label, players) {
  return `<section class="team-post-acknowledgment-group" data-post-acknowledgment-group="${key}">
    <header><h3>${label}</h3><span aria-label="${players.length} ${players.length === 1 ? "player" : "players"}">${players.length}</span></header>
    ${players.length ? `<ul role="list">${players.map(({ label: name }) => `<li>${escapeHtml(name || "Team player")}</li>`).join("")}</ul>` : ""}
  </section>`;
}

async function _teamPostAcknowledgmentLoadRoster(context, roster) {
  if (!_teamPostAcknowledgmentIsCurrent(context) || context.roster !== roster || !_teamPostAcknowledgmentCanView(context.stream)) return;
  roster.request?.abort();
  const controller = new AbortController();
  roster.request = controller;
  roster.status.hidden = false;
  roster.status.textContent = "Loading read confirmations…";
  if (document.activeElement === roster.retry) {
    focusLayerElement(roster.overlay.querySelector("[data-post-acknowledgment-dismiss]"));
  }
  roster.retry.hidden = true;
  roster.groups.replaceChildren();
  const current = () => _teamPostAcknowledgmentIsCurrent(context) && context.roster === roster && roster.request === controller &&
    _teamPostAcknowledgmentCanView(context.stream);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to view read confirmations.");
    const data = await _teamPostAcknowledgmentRequest(context, roster.postId, controller);
    if (!current()) return;
    if (data.revision !== roster.revision) {
      void refreshTeamStream();
      throw new Error("This post changed. Refresh to view read confirmations.");
    }
    if (!Array.isArray(data.players)) throw new Error("Read confirmations are temporarily unavailable.");
    const confirmed = data.players.filter((player) => player.acknowledged === true);
    const pending = data.players.filter((player) => player.acknowledged !== true);
    roster.groups.innerHTML = _teamPostAcknowledgmentRosterGroup("confirmed", "Confirmed", confirmed) +
      _teamPostAcknowledgmentRosterGroup("pending", "Still pending", pending);
    roster.status.hidden = data.players.length > 0;
    roster.status.textContent = data.players.length ? "" : "No active players on the roster.";
  } catch (error) {
    if (!current()) return;
    roster.status.textContent = error.name === "AbortError" ? "Loading read confirmations took too long. Try again." : error.message;
    roster.retry.hidden = false;
  } finally {
    if (context.roster === roster && roster.request === controller) roster.request = null;
  }
}
