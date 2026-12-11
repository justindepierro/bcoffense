// Player device settings shared by Home and the Updates drawer.
let _pushInitialized = false;
let _pushCheck = null;
let _pushChanging = null;
let _pushRegistration = null;
let _pushPublicKey = null;
let _pushStatus = null;

function _pushCanUseHomeScreen() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function _pushRequiresHomeScreen() {
  return _pushCanUseHomeScreen()
    && navigator.standalone !== true
    && !window.matchMedia?.("(display-mode: standalone)").matches;
}

function _pushDeviceContext() {
  if (getCurrentAuthUser()?.role !== "player") return { tone: "muted" };
  if (navigator.onLine === false) {
    return {
      icon: "wifi-off", tone: "offline", title: "Alert settings wait for connection",
      body: "Your loaded practice works offline. Reconnect to check alert settings.",
    };
  }
  if (_pushRequiresHomeScreen()) {
    return {
      icon: "device-mobile", tone: "ready", title: "Install for practice alerts",
      body: "Add BCOffense to your Home Screen, then open it to enable alerts.",
      action: "installPlayerA2HS", actionLabel: "How to install",
    };
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return {
      icon: "device-mobile", tone: "muted", title: "Home will show your updates",
      body: "Open Updates in BCOffense for coach posts and replies.",
    };
  }
  if (Notification.permission === "denied") {
    return {
      icon: "bell-off", tone: "blocked", title: "Alerts are off in browser",
      body: "You can allow notifications in your device settings. Coach updates are still available here.",
    };
  }
  return null;
}

const _PUSH_CHECKING = {
  icon: "bell", tone: "muted", title: "Checking alert settings",
  body: "Checking this device and your player account.",
};
const _PUSH_ON = {
  icon: "bell-ringing", tone: "on", title: "Practice alerts are on",
  body: "Coach updates can reach this device.",
  action: "disablePushNotifications", actionLabel: "Turn off", actionClass: "push-notif-off-btn",
};
const _PUSH_READY = {
  icon: "bell-off", tone: "ready", title: "Practice alerts are off",
  body: "Get a heads-up when coach publishes practice, assigns homework, or replies.",
  action: "enablePushNotifications", actionLabel: "Enable alerts", actionClass: "btn-primary push-notif-enable-btn",
};
const _PUSH_UNVERIFIED = {
  icon: "alert-triangle", tone: "warning", title: "Could not verify practice alerts",
  body: "You can still see coach updates here.",
  action: "refreshPushAlertSettings", actionLabel: "Check again",
};

function getPlayerPushStatus() {
  return _pushDeviceContext() || _pushStatus || _PUSH_CHECKING;
}

function initPushNotifications() {
  if (_pushInitialized) return;
  _pushInitialized = true;

  const drawer = document.querySelector(".notif-drawer-inner");
  if (drawer) {
    const footer = document.createElement("footer");
    footer.id = "pushNotifFooter";
    footer.className = "push-notif-footer";
    footer.innerHTML = '<div id="pushNotifStatus" class="push-notif-status" aria-live="polite" tabindex="-1"></div>';
    const status = footer.firstElementChild;
    status.addEventListener("keydown", (event) => {
      if (event.key !== "Tab" || event.target !== status) return;
      const controls = getLayerFocusableElements(drawer);
      if (focusLayerElement(event.shiftKey ? controls.at(-1) : controls[0])) event.preventDefault();
    });
    drawer.appendChild(footer);
  }
  const resume = () => { if (!document.hidden) _refreshPushUI(); };
  window.addEventListener("online", resume);
  window.addEventListener("offline", () => {
    _pushCheck?.abort();
    _pushCheck = null;
    _setPushStatus(null);
  });
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", resume);
  navigator.serviceWorker?.addEventListener("controllerchange", resume);
  window.addEventListener("bc-auth-context-changed", () => {
    _pushCheck?.abort();
    _pushCheck = null;
    _pushChanging?.controller.abort();
    _pushChanging = null;
    _pushRegistration = null;
    _setPushStatus(null);
    resume();
  });
  _refreshPushUI();
}

function refreshPushAlertSettings() {
  return _refreshPushUI({ showChecking: true });
}

async function _refreshPushUI({ showChecking = false } = {}) {
  if (_pushChanging) return;
  const context = _pushDeviceContext();
  if (context) {
    _setPushStatus(null);
    return;
  }

  _pushCheck?.abort();
  const check = new AbortController();
  _pushCheck = check;
  const timeout = setTimeout(() => check.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  const account = _notificationUserKey();
  const isCurrent = () => check === _pushCheck && account === _notificationUserKey() && !_pushDeviceContext();
  if (showChecking) _setPushStatus(_PUSH_CHECKING);

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!isCurrent()) return;
    if (!registration?.active || !registration.pushManager) {
      _setPushStatus(_PUSH_UNVERIFIED);
      return;
    }
    const subscription = await registration.pushManager.getSubscription();
    if (!isCurrent()) return;
    _pushRegistration = registration;
    if (Notification.permission === "granted" && subscription) {
      const data = await _pushAccountRequest("status", subscription.toJSON(), { account, signal: check.signal });
      if (!isCurrent()) return;
      if (data.registered === true) {
        _setPushStatus(_PUSH_ON);
        return;
      }
    }
    if (!_pushPublicKey) {
      const response = await fetch("/api/push/vapid-key", { signal: check.signal, cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true || !data.publicKey) throw new Error("Push service unavailable.");
      _pushPublicKey = _b64uToUint8Array(data.publicKey);
    }
    if (isCurrent()) _setPushStatus(_PUSH_READY);
  } catch (_) {
    if (isCurrent()) _setPushStatus(_PUSH_UNVERIFIED);
  } finally {
    clearTimeout(timeout);
    if (_pushCheck === check) _pushCheck = null;
  }
}

async function _pushAccountRequest(action, body, { account, signal }) {
  const request = new AbortController();
  const abort = () => request.abort();
  const timeout = setTimeout(abort, NOTIF_REQUEST_TIMEOUT_MS);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    const response = await fetch(`/api/push/${action}`, {
      signal: request.signal,
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json", ..._notificationAccountHeaders(account) },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.ok !== true || data.skipped) throw new Error("Alert settings request failed.");
    return data;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

async function enablePushNotifications() {
  if (_pushChanging || _pushDeviceContext() || _pushStatus?.action !== "enablePushNotifications") return;
  const registration = _pushRegistration;
  const account = _notificationUserKey();
  if (!registration?.active || !_pushPublicKey || !account) return;
  const change = { controller: new AbortController() };
  _pushChanging = change;
  _pushCheck?.abort();
  _pushCheck = null;
  const isCurrent = () => _pushChanging === change && account === _notificationUserKey();
  try {
    // Mobile browsers require the subscription call itself to run within
    // the tap. The worker registration and public key are prepared ahead.
    const subscribing = registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: _pushPublicKey,
    });
    _setPushStatus(_PUSH_CHECKING);
    const subscription = await subscribing;
    if (!isCurrent()) return;
    await _pushAccountRequest("subscribe", subscription.toJSON(), { account, signal: change.controller.signal });
    if (!isCurrent()) return;
    _setPushStatus(_PUSH_ON);
    showToast("Practice alerts are on for this device.", { type: "success" });
  } catch (_) {
    if (!isCurrent()) return;
    if (Notification.permission === "default") {
      _setPushStatus(_PUSH_READY);
    } else {
      _setPushStatus({
        ..._PUSH_READY, tone: "warning", title: "Alert setup did not finish", actionLabel: "Try again",
      });
      if (Notification.permission !== "denied") showToast("Could not turn on alerts. Try again.", { type: "info" });
    }
  } finally {
    if (_pushChanging === change) _pushChanging = null;
  }
}

async function disablePushNotifications() {
  if (_pushChanging || _pushDeviceContext() || _pushStatus !== _PUSH_ON) return;
  const registration = _pushRegistration;
  const account = _notificationUserKey();
  if (!registration || !account) return;
  const change = { controller: new AbortController() };
  _pushChanging = change;
  _pushCheck?.abort();
  _pushCheck = null;
  const isCurrent = () => _pushChanging === change && account === _notificationUserKey();
  try {
    _setPushStatus(_PUSH_CHECKING);
    const subscription = await registration.pushManager.getSubscription();
    if (!isCurrent()) return;
    if (subscription) {
      await _pushAccountRequest("unsubscribe", { endpoint: subscription.endpoint }, { account, signal: change.controller.signal });
      if (!isCurrent()) return;
      // The server has stopped sending to this endpoint even if the browser
      // declines to release its local subscription immediately.
      await subscription.unsubscribe().catch(() => false);
    }
    if (isCurrent()) showToast("Practice alerts are off for this device.", { type: "success" });
  } catch (_) {
    if (isCurrent()) showToast("Could not turn off alerts. Try again.", { type: "error" });
  } finally {
    if (_pushChanging === change) {
      _pushChanging = null;
      _refreshPushUI();
    }
  }
}

function _b64uToUint8Array(base64url) {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function _setPushStatus(status) {
  _pushStatus = status;
  const footer = document.getElementById("pushNotifFooter");
  const el = document.getElementById("pushNotifStatus");
  const player = getCurrentAuthUser()?.role === "player";
  if (footer) footer.hidden = !player;
  if (el && player) {
    const { icon, title, body, tone, action, actionLabel, actionClass } = getPlayerPushStatus();
    if (el.dataset.status !== title) {
      const hadFocus = el.contains(document.activeElement);
      el.dataset.status = title;
      el.innerHTML = `
        <span class="push-notif-status__icon" aria-hidden="true">${communicationIcon(icon)}</span>
        <span class="push-notif-copy push-notif-copy--${escapeHtml(tone)}">
          <strong>${escapeHtml(title)}</strong><small>${escapeHtml(body)}</small>
        </span>
        ${action ? `<button type="button" class="btn btn-xs ${escapeHtml(actionClass || "btn-secondary")}" data-action="${escapeHtml(action)}">${escapeHtml(actionLabel)}</button>` : ""}`;
      // Pending checks have no action. Keep focus inside Updates until the result.
      if (hadFocus) focusLayerElement(el.querySelector("button") || el);
      if (document.body.dataset.activeTab === "dashboard" && typeof renderPlayerDashboardHome === "function") {
        renderPlayerDashboardHome();
      }
    }
  }
}
