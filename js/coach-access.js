/**
 * Admin-only access manager for D1 coach accounts.
 * Managed coaches receive read-only team study surfaces by default. This panel
 * grants the separate capabilities that can change team data or accounts.
 */

const COACH_ACCESS_GROUPS = [
  ["Read-only workspace", [
    ["tab:dashboard", "Home dashboard", "Published team overview and current releases."],
    ["tab:playbook", "Playbook", "Read the published playbook and diagrams."],
    ["tab:signals", "Signals", "Watch signal clips and study components."],
    ["tab:script", "Practice / swipe study", "Open current practice scripts and swipe view."],
    ["tab:wristband", "Wristband maker", "Open wristband materials without changing them."],
    ["tab:tendencies", "Opponent scout", "Read opponent scouting reports."],
    ["tab:gameplan", "Game plan", "Read the current game-plan board."],
    ["tab:callsheet", "Call sheet", "Read the current call sheet."],
    ["tab:installation", "Installations", "Read install and teaching materials."],
    ["tab:identity", "Offensive identity", "Read the program’s identity materials."],
    ["tab:offensebuilder", "Offense builder", "Open the offense-building reference."],
    ["tab:quiz", "Quiz", "Review team quiz sources and results."],
  ]],
  ["Collaboration", [
    ["feature:comments", "Comments and discussion", "Post and reply in play discussions."],
    ["feature:questions", "Questions", "Ask questions through the team question flow."],
  ]],
  ["Coach tools", [
    ["feature:print", "Print and export", "Print Studio is reserved for the staff workspace."],
    ["feature:quiz_assignments", "Quiz assignments", "Build and assign player homework."],
    ["feature:manage_players", "Player accounts", "Invite players and manage roster links."],
    ["feature:media_upload", "Diagrams and clips", "Attach and replace media. Also requires Edit workspace."],
    ["feature:publish_team", "Publish team updates", "Send new player-ready releases."],
    ["feature:edit_workspace", "Edit workspace", "Make changes in the coaching tools available to this account."],
  ]],
];

const COACH_ACCESS_DEFAULTS = [
  "tab:dashboard", "tab:playbook", "tab:signals", "tab:script", "tab:wristband",
  "tab:tendencies", "tab:gameplan", "tab:callsheet", "tab:installation", "tab:identity",
  "tab:offensebuilder", "tab:quiz",
  "feature:comments", "feature:questions",
];

let coachAccessAccounts = [];
let coachAccessSelectedId = "";
const coachAccessDrafts = new Map();
let coachAccessLoadController = null;
let coachAccessSavingId = "";
let coachAccessSaveErrorToast = null;
let coachInviteInFlight = false;

function getCoachAccessOverlay() {
  return document.getElementById("coachAccessOverlay");
}

function isCoachAccessAdmin() {
  return typeof isAdminUser === "function" && isAdminUser();
}

function openCoachAccessManager(trigger) {
  if (!isCoachAccessAdmin()) {
    if (typeof showBlockedToast === "function") showBlockedToast();
    return;
  }
  const overlay = getCoachAccessOverlay();
  if (!overlay) return;
  overlay.classList.add("visible");
  overlay.removeAttribute("inert");
  overlay.removeAttribute("aria-hidden");
  coachAccessDrafts.clear();
  coachAccessSelectedId = "";
  const body = document.getElementById("coachAccessBody");
  body.innerHTML = `
    <div class="coach-access-intro">
      <strong>Read-only by default</strong>
      <span>Manage access to published study materials and separately granted coach tools.</span>
    </div>
    <div class="coach-access-layout"></div>
    ${renderCoachInviteForm()}`;
  if (typeof openLayer === "function") {
    const panel = overlay.querySelector(".pa-panel");
    const closeButton = overlay.querySelector(".pa-close-btn");
    openLayer(overlay, {
      id: "coachAccessOverlay",
      scrollElement: body || panel || overlay,
      blocking: true,
      safeArea: true,
      initialFocus: closeButton || panel || overlay,
      onEscape: () => closeCoachAccessManager(),
      returnFocus: trigger instanceof HTMLElement ? trigger : undefined,
    });
  }
  loadCoachAccessAccounts();
}

function closeCoachAccessManager(options = {}) {
  const overlay = getCoachAccessOverlay();
  if (!overlay) return;
  coachAccessLoadController?.abort();
  coachAccessLoadController = null;
  if (typeof closeLayer === "function") closeLayer("coachAccessOverlay", options);
  overlay.classList.remove("visible");
  overlay.setAttribute("inert", "");
  overlay.setAttribute("aria-hidden", "true");
}

async function loadCoachAccessAccounts(focusTarget = "") {
  const layout = document.querySelector("#coachAccessBody .coach-access-layout");
  const overlay = getCoachAccessOverlay();
  if (!layout || !overlay) return;
  coachAccessLoadController?.abort();
  const controller = new AbortController();
  coachAccessLoadController = controller;
  layout.innerHTML = '<p class="pa-loading" role="status">Loading coach access…</p>';
  try {
    const response = await fetch("/auth/players", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
    if (coachAccessLoadController !== controller || !overlay.classList.contains("visible")) return;
    coachAccessAccounts = (data.players || []).filter((account) => account.role === "coach");
    coachAccessAccounts.forEach((coach) => {
      if (!coachAccessDrafts.has(coach.id)) {
        coachAccessDrafts.set(coach.id, new Set(Array.isArray(coach.permissions) ? coach.permissions : COACH_ACCESS_DEFAULTS));
      }
    });
    if (!coachAccessAccounts.some((coach) => coach.id === coachAccessSelectedId)) {
      coachAccessSelectedId = coachAccessAccounts[0]?.id || "";
    }
    renderCoachAccessManager(focusTarget);
  } catch (error) {
    if (error?.name === "AbortError" || coachAccessLoadController !== controller) return;
    if (!overlay.classList.contains("visible")) return;
    layout.innerHTML = `<p class="pa-error" role="alert">Could not load coach access. ${escapeHtml(error.message)}
      <button type="button" class="btn btn-sm btn-outline" data-action="refreshCoachAccessManager">Refresh</button></p>`;
    if (focusTarget) focusLayerElement(layout.querySelector(focusTarget));
  } finally {
    if (coachAccessLoadController === controller) coachAccessLoadController = null;
  }
}

function coachAccessSummary(permissions) {
  const values = Array.from(permissions || []);
  if (values.includes("feature:edit_workspace")) return "Can edit workspace";
  const extraTools = values.filter((key) => key.startsWith("feature:") && !["feature:comments", "feature:questions"].includes(key));
  return extraTools.length ? `View-only + ${extraTools.length} coach tool${extraTools.length === 1 ? "" : "s"}` : "View-only coach";
}

function renderCoachAccessManager(focusTarget = "") {
  const layout = document.querySelector("#coachAccessBody .coach-access-layout");
  if (!layout) return;
  const focused = layout.querySelector(":focus");
  if (!focusTarget && focused?.dataset.permission) {
    focusTarget = `[data-permission="${CSS.escape(focused.dataset.permission)}"]`;
  } else if (!focusTarget && focused?.dataset.action) {
    focusTarget = `[data-action="${CSS.escape(focused.dataset.action)}"]`;
    if (focused.dataset.arg) focusTarget += `[data-arg="${CSS.escape(focused.dataset.arg)}"]`;
  }
  const selected = coachAccessAccounts.find((coach) => coach.id === coachAccessSelectedId);
  const list = coachAccessAccounts.length
    ? coachAccessAccounts.map((coach) => {
      const isSelected = coach.id === coachAccessSelectedId;
      const draft = coachAccessDrafts.get(coach.id) || new Set(COACH_ACCESS_DEFAULTS);
      return `<button type="button" class="coach-access-person${isSelected ? " is-selected" : ""}" data-action="selectCoachAccessAccount" data-arg="${escapeAttr(coach.id)}">
        <strong>${escapeHtml(coach.displayName || coach.email)}</strong>
        <span>${escapeHtml(coach.email)}</span>
        <small>${escapeHtml(coachAccessSummary(draft))}</small>
      </button>`;
    }).join("")
    : '<div class="pa-empty">No managed coach accounts yet. Invite your first coach below.</div>';

  const detail = selected ? renderCoachAccessDetail(selected) : `
    <div class="coach-access-empty"><strong>Add a coach when you are ready.</strong><span>They will see the current team workspace without being able to change it.</span></div>`;

  layout.innerHTML = `
    <section class="coach-access-list"><div class="coach-access-list-head"><span>Managed coaches</span><button class="btn btn-sm btn-outline" data-action="refreshCoachAccessManager"${coachAccessSavingId ? " disabled" : ""}>Refresh</button></div>${list}</section>
    <section class="coach-access-detail">${detail}</section>`;
  if (focusTarget) focusLayerElement(layout.querySelector(focusTarget));
}

function renderCoachAccessDetail(coach) {
  const permissions = coachAccessDrafts.get(coach.id) || new Set(COACH_ACCESS_DEFAULTS);
  const saving = coachAccessSavingId === coach.id;
  const isAvailable = ([key]) => !key.startsWith("tab:") || STUDY_PORTAL_TABS.includes(key.slice(4));
  const groups = COACH_ACCESS_GROUPS.map(([label, entries]) => `
    <fieldset class="coach-access-group"><legend>${escapeHtml(label)}</legend>
      ${entries.filter(isAvailable).map(([key, name, description]) => `<label class="coach-access-toggle">
        <input type="checkbox" data-onchange="toggleCoachAccessPermission" data-pass="event" data-coach-id="${escapeAttr(coach.id)}" data-permission="${escapeAttr(key)}"${permissions.has(key) ? " checked" : ""}${saving || key === "feature:print" ? " disabled" : ""}>
        <span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(description)}</small></span>
      </label>`).join("")}
    </fieldset>`).join("");
  return `<div class="coach-access-detail-head"><div><strong>${escapeHtml(coach.displayName || coach.email)}</strong><span>${escapeHtml(coach.email)}</span></div><span class="coach-access-state">${escapeHtml(coachAccessSummary(permissions))}</span></div>${groups}
    <div class="coach-access-save"><span>The coach must sign in again after access changes.</span><button class="btn btn-primary" data-action="saveCoachAccess"${coachAccessSavingId ? " disabled" : ""}>${saving ? "Saving…" : "Save access"}</button></div>`;
}

function renderCoachInviteForm() {
  return `<section class="pa-invite-section coach-invite-section">
    <h4 class="pa-invite-heading">Invite a Coach</h4>
    <p>Coaches begin with read-only access to the published team workspace. You can grant specific coach tools after inviting them.</p>
    <div class="pa-invite-form">
      <input type="email" id="coachInviteEmail" class="pa-input" placeholder="Coach email address" autocomplete="off">
      <input type="text" id="coachInviteName" class="pa-input" placeholder="Coach display name" autocomplete="off">
      <button class="btn btn-primary" data-action="submitCoachInvite"${coachInviteInFlight ? " disabled" : ""}>Invite coach</button>
    </div>
    <p id="coachInviteStatus" class="pa-invite-status" aria-live="polite"></p>
  </section>`;
}

function selectCoachAccessAccount(id) {
  coachAccessSelectedId = String(id || "");
  renderCoachAccessManager(`[data-action="selectCoachAccessAccount"][data-arg="${CSS.escape(coachAccessSelectedId)}"]`);
}

function toggleCoachAccessPermission(event) {
  const input = event?.target;
  const coachId = String(input?.dataset?.coachId || "");
  const permission = String(input?.dataset?.permission || "");
  if (!coachId || !permission || coachAccessSavingId === coachId) return;
  const permissions = coachAccessDrafts.get(coachId) || new Set(COACH_ACCESS_DEFAULTS);
  if (input.checked) permissions.add(permission);
  else permissions.delete(permission);
  coachAccessDrafts.set(coachId, permissions);
  const state = document.querySelector(".coach-access-state");
  if (state) state.textContent = coachAccessSummary(permissions);
}

function refreshCoachAccessManager() {
  if (coachAccessSavingId) return;
  coachAccessDrafts.clear();
  loadCoachAccessAccounts('[data-action="refreshCoachAccessManager"]');
}

async function saveCoachAccess() {
  const coach = coachAccessAccounts.find((candidate) => candidate.id === coachAccessSelectedId);
  if (!coach || coachAccessSavingId || !isCoachAccessAdmin()) return;
  const user = getCurrentAuthUser();
  const layout = document.querySelector("#coachAccessBody .coach-access-layout");
  const button = document.querySelector(".coach-access-save .btn");
  const restoreSaveFocus = button === document.activeElement;
  // Retire this save's previous error so the retry can announce a fresh result.
  coachAccessSaveErrorToast?.remove();
  coachAccessSaveErrorToast = null;
  coachAccessSavingId = coach.id;
  renderCoachAccessManager();
  try {
    const response = await fetch(`/auth/players/${encodeURIComponent(coach.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "set-coach-access", permissions: Array.from(coachAccessDrafts.get(coach.id) || []) }),
    });
    const data = await response.json();
    if (getCurrentAuthUser() !== user) return;
    if (!response.ok || !data.ok) throw new Error(data.error || "Unable to save coach access.");
    coach.permissions = data.permissions || [];
    if (layout?.isConnected) coachAccessDrafts.set(coach.id, new Set(coach.permissions));
    showToast(`Access saved for ${coach.displayName || coach.email}.`, { type: "success", duration: 3000 });
  } catch (error) {
    if (getCurrentAuthUser() === user) {
      const existingToast = document.querySelector(".toast");
      const errorToast = showToast(error.message || "Unable to save coach access.", { type: "error", duration: 4200 });
      if (errorToast !== existingToast) coachAccessSaveErrorToast = errorToast;
    }
  } finally {
    coachAccessSavingId = "";
    const overlay = getCoachAccessOverlay();
    if (isCoachAccessAdmin() && overlay?.classList.contains("visible") && overlay.querySelector(".coach-access-detail")) {
      const focusTarget = getCurrentAuthUser() === user && layout?.isConnected &&
        restoreSaveFocus && coach.id === coachAccessSelectedId &&
        document.activeElement === document.body
        ? '[data-action="saveCoachAccess"]'
        : "";
      renderCoachAccessManager(focusTarget);
    }
  }
}

async function submitCoachInvite() {
  if (coachInviteInFlight || !isCoachAccessAdmin()) return;
  const emailInput = document.getElementById("coachInviteEmail");
  const nameInput = document.getElementById("coachInviteName");
  const status = document.getElementById("coachInviteStatus");
  const email = emailInput?.value.trim();
  const displayName = nameInput?.value.trim();
  if (!email || !emailInput.validity.valid || !displayName || !status) {
    if (status) { status.textContent = "Coach name and valid email are required."; status.className = "pa-invite-status pa-invite-status--error"; }
    return;
  }
  status.textContent = "Sending…";
  status.className = "pa-invite-status";
  const overlay = getCoachAccessOverlay();
  const user = getCurrentAuthUser();
  const button = overlay.querySelector('[data-action="submitCoachInvite"]');
  button.disabled = true;
  coachInviteInFlight = true;
  try {
    const response = await fetch("/auth/players", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
      body: JSON.stringify({ email, displayName, role: "coach" }),
    });
    const data = await response.json();
    if (getCurrentAuthUser() !== user) return;
    if (!response.ok || !data.ok) throw new Error(data.error || "Unable to invite coach.");
    if (emailInput.value.trim() === email) emailInput.value = "";
    if (nameInput.value.trim() === displayName) nameInput.value = "";
    const feedback = getAccountInviteFeedback(data, email);
    const currentStatus = document.getElementById("coachInviteStatus");
    if (currentStatus && overlay.classList.contains("visible")) {
      currentStatus.innerHTML = accountInviteFeedbackHtml(feedback);
      currentStatus.className = `pa-invite-status pa-invite-status--${feedback.sent ? "success" : "error"}`;
      if (!coachAccessSavingId) loadCoachAccessAccounts();
    } else if (feedback.inviteUrl) {
      showModal(accountInviteFeedbackHtml(feedback), { title: "Coach Invitation" });
    } else {
      showToast(feedback.message, { type: feedback.sent ? "success" : "warning" });
    }
  } catch (error) {
    if (getCurrentAuthUser() !== user) return;
    const message = error instanceof TypeError
      ? "Could not confirm the invitation. Refresh Coach Access before retrying."
      : error.message || "Could not invite the coach.";
    if (status.isConnected && overlay.classList.contains("visible")) {
      status.textContent = message;
      status.className = "pa-invite-status pa-invite-status--error";
    } else {
      showToast(message, { type: "warning" });
    }
  } finally {
    coachInviteInFlight = false;
    const currentButton = overlay.querySelector('[data-action="submitCoachInvite"]');
    if (currentButton) currentButton.disabled = false;
  }
}
