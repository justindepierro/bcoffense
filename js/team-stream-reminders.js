/* Staff can manage reminders on published Bulletin Board posts. */
const TEAM_STREAM_REMINDER_KINDS = {
  event: { label: "Event reminder", description: "Alerts players in this audience, except those who declined this event." },
  rsvp: { label: "RSVP reminder", description: "Alerts players who haven’t responded to the current event date." },
  review: { label: "Play review reminder", description: "Alerts players who still have assigned plays to review." },
};
let _teamStreamReminderView = null;

function canManageTeamStreamReminders(post) {
  return Boolean(post && !post.pending && post.audience?.kind !== "staff" &&
    (post.canEdit === true || Number.isSafeInteger(post.visibilityRevision)) &&
    (post.playReview || (post.event && !["canceled", "postponed"].includes(post.event.status))) &&
    typeof canPublishTeamStream === "function" && canPublishTeamStream());
}

function _teamStreamReminderTrigger(postId) {
  const selector = `[data-team-stream-post="${CSS.escape(postId)}"] .team-stream-post-menu-trigger`;
  return Array.from(document.getElementById("bulletinboard")?.querySelectorAll(selector) || [])
    .find((button) => button.getClientRects().length);
}

function openTeamStreamReminders(postId, menuItem) {
  const stream = _teamStream;
  if (!stream || _teamStreamReminderView || !_teamStreamBoardVisible() || !_teamStreamIsCurrent(stream)) return;
  const post = _teamStreamPost(stream, postId);
  if (!canManageTeamStreamReminders(post)) return;

  const trigger = _teamStreamReminderTrigger(postId);
  closeAnchoredMenu(trigger?.closest(".team-stream-post-menu"), { returnFocus: false });
  const overlay = document.createElement("div");
  overlay.id = "teamStreamReminderOverlay";
  overlay.className = "custom-modal-overlay team-stream-reminder-overlay visible";
  overlay.dataset.action = "closeTeamStreamRemindersOverlay";
  overlay.innerHTML = `<section class="custom-modal team-stream-reminder-dialog" role="dialog" aria-modal="true"
      aria-labelledby="teamStreamReminderTitle">
    <header class="custom-modal-header team-stream-reminder-head">
      <h2 id="teamStreamReminderTitle" class="custom-modal-title">${communicationIcon("bell")} Reminders</h2>
      <button type="button" class="btn btn-ghost" data-action="closeTeamStreamReminders"
        aria-label="Close reminders">${communicationIcon("x")}</button>
    </header>
    <div class="custom-modal-body team-stream-reminder-body">
      <p class="team-stream-reminder-post">${escapeHtml(post.event?.title || post.playReview?.practiceLabel || "Play review")}</p>
      <p class="team-stream-status" role="status" data-reminder-status></p>
      <button type="button" class="btn btn-secondary" data-action="retryTeamStreamReminders" hidden>Retry loading reminders</button>
      <ul class="team-stream-reminder-list" aria-label="Scheduled reminders" data-reminder-list hidden></ul>
      <form class="team-stream-reminder-form" novalidate hidden>
        <fieldset>
          <legend>Schedule a reminder</legend>
          <label class="team-stream-reminder-wide">Reminder type
            <select name="kind" class="custom-modal-input" data-auth-allow-input="true"></select>
          </label>
          <p class="team-stream-reminder-wide team-stream-status" data-reminder-description></p>
          <label>Send date
            <input name="date" type="date" class="custom-modal-input" data-auth-allow-input="true" required />
          </label>
          <label>Send time
            <input name="time" type="time" class="custom-modal-input" data-auth-allow-input="true" required />
          </label>
          <label class="team-stream-reminder-wide">Time zone
            <select name="timeZone" class="custom-modal-input" data-auth-allow-input="true"></select>
          </label>
          <p class="team-stream-reminder-wide team-stream-status" data-reminder-deadline></p>
          <button type="submit" class="btn btn-primary">Schedule reminder</button>
        </fieldset>
      </form>
    </div>
  </section>`;
  const form = overlay.querySelector("form");
  const view = {
    stream, postId, seasonId: stream.seasonId, overlay, trigger: trigger || menuItem, form,
    fields: form.elements, fieldset: form.querySelector("fieldset"), list: overlay.querySelector("[data-reminder-list]"),
    status: overlay.querySelector("[data-reminder-status]"),
    retry: overlay.querySelector('[data-action="retryTeamStreamReminders"]'),
    data: null, request: null, intent: null,
  };
  _teamStreamReminderView = view;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void _teamStreamScheduleReminder(view);
  });
  form.addEventListener("change", ({ target }) => {
    if (target === view.fields.kind) _teamStreamReminderSetDefaultTime(view);
    _teamStreamReminderDateBounds(view);
  });
  document.body.append(overlay);
  openLayer(overlay, {
    id: overlay.id, exclusive: false, safeArea: true, scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: '[data-action="closeTeamStreamReminders"]', returnFocus: view.trigger, onEscape: closeTeamStreamReminders,
  });
  void _teamStreamLoadReminders(view);
}

function closeTeamStreamReminders({ returnFocus = true } = {}) {
  const view = _teamStreamReminderView;
  if (!view) return;
  _teamStreamReminderView = null;
  view.request?.abort();
  closeLayer(view.overlay.id, { returnFocus });
  view.overlay.remove();
  if (returnFocus && !view.trigger?.getClientRects().length) {
    (_teamStreamReminderTrigger(view.postId) || document.getElementById("bulletinBoardTitle"))?.focus({ preventScroll: true });
  }
}

function retryTeamStreamReminders() {
  if (_teamStreamReminderView) return _teamStreamLoadReminders(_teamStreamReminderView);
}

function _teamStreamReminderCurrent(view) {
  return _teamStreamReminderView === view && _teamStreamIsCurrent(view.stream) &&
    view.stream.seasonId === view.seasonId;
}

async function _teamStreamReminderRequest(view, payload = null) {
  if (view.request) return null;
  const controller = new AbortController();
  const [expectedTeamId, expectedActor] = JSON.parse(view.stream.owner);
  const headers = {
    Accept: "application/json", "X-BC-Expected-Actor": expectedActor, "X-BC-Expected-Team": expectedTeamId,
  };
  const query = new URLSearchParams({ post: view.postId });
  const request = { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers };
  if (payload) {
    request.method = "POST";
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify({
      ...payload, postId: view.postId, seasonId: view.seasonId, expectedActor, expectedTeamId,
    });
  }
  _teamStreamReminderBusy(view, true);
  view.request = controller;
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`/api/team-stream-reminders?${query}`, request);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || "The reminder service is temporarily unavailable."), {
        status: response.status, code: data?.code,
      });
    }
    if (!_teamStreamReminderCurrent(view)) return null;
    if (data.seasonId !== view.seasonId || data.postId !== view.postId || !Array.isArray(data.reminders) || !Array.isArray(data.kinds)) {
      throw new Error("This post or season changed. Reopen Bulletin Board and try again.");
    }
    return data;
  } finally {
    clearTimeout(timeout);
    if (view.request === controller) view.request = null;
    if (_teamStreamReminderCurrent(view)) _teamStreamReminderBusy(view, false);
  }
}

function _teamStreamReminderBusy(view, busy) {
  view.fieldset.disabled = busy;
  view.retry.disabled = busy;
  for (const button of view.list.querySelectorAll("button")) button.disabled = busy;
}

async function _teamStreamLoadReminders(view, message = "") {
  if (view.request || !_teamStreamReminderCurrent(view)) return;
  view.retry.hidden = true;
  view.status.textContent = "Loading reminders…";
  try {
    const data = await _teamStreamReminderRequest(view);
    if (!data) return;
    _teamStreamRenderReminders(view, data);
    if (message) view.status.textContent = message;
  } catch (error) {
    if (!_teamStreamReminderCurrent(view)) return;
    view.status.textContent = error.name === "AbortError" ? "Loading reminders took too long. Try again." : error.message;
    view.retry.hidden = [401, 403, 404].includes(error.status);
    if (view.retry.hidden) {
      view.form.hidden = true;
      view.list.hidden = true;
    }
  }
}

function _teamStreamRenderReminders(view, data) {
  const priorKind = view.fields.kind.value;
  view.data = data;
  const scheduled = data.reminders.filter((reminder) => reminder.status === "scheduled" &&
    Object.hasOwn(TEAM_STREAM_REMINDER_KINDS, reminder.kind));
  const selectedKinds = new Set(scheduled.map((reminder) => reminder.kind));
  const choices = data.kinds.filter(({ kind, deadlineAt }) => Object.hasOwn(TEAM_STREAM_REMINDER_KINDS, kind) &&
    !selectedKinds.has(kind) && Number.isSafeInteger(deadlineAt) && deadlineAt * 1000 > Date.now());
  view.list.hidden = !scheduled.length;
  view.list.innerHTML = scheduled.map((reminder) => {
    const label = TEAM_STREAM_REMINDER_KINDS[reminder.kind].label;
    return `<li><div><strong>${escapeHtml(label)}</strong>
      <p>${escapeHtml(teamStreamScheduleDateLabel(reminder.sendAt, reminder.timeZone))}</p></div>
      <button type="button" class="btn btn-ghost" data-action="cancelTeamStreamReminder"
        data-arg="${escapeAttr(reminder.id)}" aria-label="Cancel ${escapeAttr(label.toLowerCase())}">Cancel</button></li>`;
  }).join("");
  view.form.hidden = !choices.length;
  view.status.textContent = choices.length || scheduled.length ? "" : "This post has no upcoming reminder times.";
  if (!choices.length) return;
  const priorZone = view.fields.timeZone.value;
  const zones = teamStreamScheduleTimeZones(data.timeZone);
  view.fields.timeZone.replaceChildren(...zones.map((zone) => new Option(zone.replaceAll("_", " "), zone)));
  view.fields.timeZone.value = zones.includes(priorZone) ? priorZone : zones[0];
  view.fields.kind.replaceChildren(...choices.map(({ kind }) => new Option(TEAM_STREAM_REMINDER_KINDS[kind].label, kind)));
  const previous = choices.find(({ kind }) => kind === priorKind);
  if (previous) view.fields.kind.value = priorKind;
  const chosenTime = teamStreamScheduleTimestamp(view.fields.date.value, view.fields.time.value, view.fields.timeZone.value);
  if (!previous || chosenTime === null || chosenTime * 1000 <= Date.now() || chosenTime >= previous.deadlineAt) {
    _teamStreamReminderSetDefaultTime(view);
  }
  _teamStreamReminderDateBounds(view);
}

function _teamStreamReminderSetDefaultTime(view) {
  const kind = view.data?.kinds.find(({ kind }) => kind === view.fields.kind.value);
  if (!kind) return;
  const nextMinute = Math.ceil(Date.now() / 60_000) * 60 + 60;
  const suggested = Math.max(nextMinute, Math.floor((kind.deadlineAt - 3600) / 60) * 60);
  const local = suggested < kind.deadlineAt ? teamStreamScheduleWallTime(suggested, view.fields.timeZone.value) : null;
  view.fields.date.value = local?.date || "";
  view.fields.time.value = local?.time || "";
}

function _teamStreamReminderDateBounds(view) {
  const type = TEAM_STREAM_REMINDER_KINDS[view.fields.kind.value];
  const kind = view.data?.kinds.find(({ kind }) => kind === view.fields.kind.value);
  if (!type || !kind) return;
  const zone = view.fields.timeZone.value;
  const date = view.fields.date;
  date.min = teamStreamScheduleWallTime(Math.floor(Date.now() / 1000), zone)?.date || "";
  date.max = teamStreamScheduleWallTime(kind.deadlineAt - 1, zone)?.date || "";
  view.overlay.querySelector("[data-reminder-description]").textContent = type.description;
  view.overlay.querySelector("[data-reminder-deadline]").textContent =
    `Send before ${teamStreamScheduleDateLabel(kind.deadlineAt, zone)}.`;
}

async function _teamStreamScheduleReminder(view) {
  if (!_teamStreamReminderCurrent(view) || view.request || view.form.hidden) return;
  const { kind, date, time, timeZone } = Object.fromEntries(new FormData(view.form));
  const option = view.data.kinds.find((item) => item.kind === kind);
  if (!option) return;
  const sendAt = teamStreamScheduleTimestamp(date, time, timeZone);
  if (sendAt === null || sendAt * 1000 <= Date.now() || sendAt >= option.deadlineAt) {
    view.status.textContent = sendAt === null ? "Choose a valid date and time in this time zone." :
      sendAt >= option.deadlineAt ? "Choose a time before the event or review deadline." : "Choose a future reminder time.";
    return;
  }
  const signature = JSON.stringify([kind, sendAt, timeZone]);
  if (view.intent?.signature !== signature) view.intent = { signature, id: crypto.randomUUID() };
  await _teamStreamWriteReminder(view, {
    action: "schedule", kind, sendAt, timeZone, id: view.intent.id, expectedDeadlineAt: option.deadlineAt,
    ...(Number.isSafeInteger(option.targetRevision) ? { expectedTargetRevision: option.targetRevision } : {}),
  }, "Reminder scheduled.");
}

async function cancelTeamStreamReminder(id) {
  const view = _teamStreamReminderView;
  if (!view || view.request || !_teamStreamReminderCurrent(view) ||
      !view.data?.reminders.some((row) => row.id === id && row.status === "scheduled")) return;
  await _teamStreamWriteReminder(view, { action: "cancel", id }, "Reminder canceled.");
}

async function _teamStreamWriteReminder(view, payload, confirmation) {
  view.status.textContent = payload.action === "cancel" ? "Canceling reminder…" : "Scheduling reminder…";
  try {
    const data = await _teamStreamReminderRequest(view, payload);
    if (!data) return;
    view.intent = null;
    _teamStreamRenderReminders(view, data);
    const status = payload.action === "schedule" && data.reminder?.status;
    view.status.textContent = status === "canceled" ? "The earlier reminder was canceled. Check the current details before scheduling again." :
      status === "dispatched" ? "This reminder was already processed." : confirmation;
    if (!view.overlay.contains(document.activeElement)) {
      (view.form.hidden
        ? view.overlay.querySelector('[data-action="closeTeamStreamReminders"]')
        : view.fields.kind).focus({ preventScroll: true });
    }
  } catch (error) {
    if (!_teamStreamReminderCurrent(view)) return;
    const message = error.name === "AbortError" || !error.status
      ? "Couldn’t confirm the reminder change. Try again." : error.message;
    if (error.status === 409 || error.status === 404) await _teamStreamLoadReminders(view, message);
    else view.status.textContent = message;
  }
}

document.addEventListener("bc:tabchange", ({ detail }) => {
  if (detail?.tabName !== "bulletinboard") closeTeamStreamReminders({ returnFocus: false });
});
window.addEventListener("bc-auth-context-changed", () => closeTeamStreamReminders({ returnFocus: false }));
