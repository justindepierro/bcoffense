/* Shared attachment picker for published play tutorials on the Bulletin Board. */
"use strict";

const TEAM_STREAM_TUTORIAL_LIMIT = 3;

function _teamStreamTutorialRefs(items = []) {
  return items.map(({ uid, playId }) => ({ uid, playId }));
}

function _teamStreamTutorialPicker(container, { id, getSeason, isActive, readVersion, onCatalog, onChange, onReveal }) {
  container.innerHTML = `<button type="button" class="btn btn-secondary team-stream-tutorial-toggle"
    data-stream-tutorial-action="toggle" aria-controls="${id}" aria-expanded="false">
    <span aria-hidden="true">📎</span> Attach tutorial video</button>
    <ul class="team-stream-tutorial-picks" aria-label="Attached tutorial videos" data-stream-tutorial-selected hidden></ul>
    <section id="${id}" class="team-stream-tutorial-picker-panel" hidden>
      <label for="${id}Search">Search tutorial videos</label>
      <input id="${id}Search" class="custom-modal-input" type="search" autocomplete="off" maxlength="120"
        data-auth-allow-input="true" placeholder="Search play or title" />
      <p class="team-stream-status" data-stream-tutorial-status role="status"></p>
      <ul class="team-stream-tutorial-picks" aria-label="Published tutorial videos" data-stream-tutorial-results></ul>
    </section>`;
  const toggle = container.querySelector("[data-stream-tutorial-action=toggle]");
  const list = container.querySelector("[data-stream-tutorial-selected]");
  const panel = container.querySelector("section");
  const search = panel.querySelector("input");
  const status = panel.querySelector("[role=status]");
  const results = panel.querySelector("[data-stream-tutorial-results]");
  const listeners = new AbortController();
  const events = { signal: listeners.signal };
  let selected = [];
  let matches = [];
  let request, timer;
  let revision = null;
  let message = "";
  let open = false;
  let disabled = true;

  function setHtml(element, html) {
    if (element._teamStreamTutorialHtml === html) return;
    element._teamStreamTutorialHtml = html;
    element.innerHTML = html;
  }

  function details(video) {
    const play = video.playLabel && video.label !== video.playLabel ? video.playLabel : "";
    return `<span class="team-stream-tutorial-pick-copy"><strong>${escapeHtml(video.label || "Tutorial video")}</strong>
      ${play ? `<small>${escapeHtml(play)}</small>` : ""}
      ${video.available === false ? "<small>Unavailable to players</small>" : ""}</span>`;
  }

  function render() {
    toggle.disabled = disabled;
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
    list.hidden = !selected.length;
    const added = new Set(selected.map(({ uid }) => uid));
    const full = selected.length >= TEAM_STREAM_TUTORIAL_LIMIT;
    setHtml(list, selected.map((video) => `<li>${details(video)}
      <button type="button" class="btn btn-quiet" data-stream-tutorial-action="remove"
        data-tutorial-uid="${escapeAttr(video.uid)}" aria-label="Remove ${escapeAttr(video.label || "tutorial video")}"${disabled ? " disabled" : ""}>Remove</button>
      </li>`).join(""));
    setHtml(results, open ? matches.map((video) => {
      const picked = added.has(video.uid);
      return `<li>${details(video)}
        <button type="button" class="btn btn-secondary" data-stream-tutorial-action="attach"
          data-tutorial-uid="${escapeAttr(video.uid)}" aria-label="Attach ${escapeAttr(video.label || "tutorial video")}"
          ${disabled || picked || full ? "disabled" : ""}>${picked ? "Attached" : "Attach"}</button></li>`;
    }).join("") : "");
    const copy = request ? "Loading published tutorial videos…" : message ||
      (full ? "You can attach up to 3 tutorial videos." : "");
    if (status.textContent !== copy) status.textContent = copy;
  }

  function stopRequest() {
    clearTimeout(timer);
    request?.abort();
    request = null;
  }

  function close(returnFocus = false) {
    const wasOpen = open;
    stopRequest();
    open = false;
    matches = [];
    revision = null;
    message = "";
    search.value = "";
    render();
    if (wasOpen && returnFocus) toggle.focus({ preventScroll: true });
    return wasOpen;
  }

  async function load() {
    if (!open || !isActive()) return;
    stopRequest();
    const controller = new AbortController();
    request = controller;
    const seasonId = getSeason();
    const version = readVersion?.();
    const query = new URLSearchParams({ tutorials: "1" });
    const term = search.value.trim();
    if (term) query.set("q", term);
    render();
    try {
      if (navigator.onLine === false) throw new Error("Reconnect to find published tutorial videos.");
      const data = await _teamStreamRead(query, controller);
      if (request !== controller || !isActive() || getSeason() !== seasonId) return;
      if (data.seasonId !== seasonId || !Array.isArray(data.tutorials) ||
          (typeof data.releaseRevision !== "string" && data.releaseRevision !== null)) {
        throw new Error("The active season changed. Reopen the composer and try again.");
      }
      if (onCatalog?.(data, version) === false) {
        throw new Error("The published playbook changed. Search again to refresh tutorials.");
      }
      revision = data.releaseRevision;
      matches = data.tutorials.filter((video) => video?.uid && video.playId && video.available !== false);
      message = matches.length ? "" : term ? "No tutorial videos match your search." : "No tutorial videos are published.";
    } catch (error) {
      if (request !== controller || !isActive()) return;
      matches = [];
      message = error.name === "AbortError" ? "Loading tutorial videos took too long. Search again to retry." : error.message;
    } finally {
      if (request === controller) {
        request = null;
        render();
      }
    }
  }

  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-stream-tutorial-action]");
    if (!button || disabled || !isActive()) return;
    const { streamTutorialAction: action, tutorialUid: uid } = button.dataset;
    if (action === "toggle") {
      if (open) return close(true);
      open = true;
      render();
      onReveal?.(search);
      search.focus({ preventScroll: Boolean(onReveal) });
      void load();
    } else if (action === "remove") {
      if (onChange(selected.filter((video) => video.uid !== uid), revision) === false) return;
      (list.querySelector("button") || toggle).focus({ preventScroll: true });
    } else if (action === "attach" && selected.length < TEAM_STREAM_TUTORIAL_LIMIT && !selected.some((video) => video.uid === uid)) {
      const video = matches.find((entry) => entry.uid === uid);
      if (!video || onChange([...selected, video], revision) === false) return;
      (results.querySelector("button:not(:disabled)") || toggle).focus({ preventScroll: true });
    }
  }, events);
  search.addEventListener("input", () => {
    stopRequest();
    matches = [];
    message = "";
    render();
    timer = setTimeout(() => void load(), 160);
  }, events);
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close(true);
  }, events);

  return {
    update(items, inactive = false) {
      selected = items || [];
      disabled = inactive;
      if (disabled && open) close();
      else render();
    },
    close,
    dispose() {
      stopRequest();
      listeners.abort();
      container.replaceChildren();
    },
  };
}
