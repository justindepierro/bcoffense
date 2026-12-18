/**
 * app-notifications.js
 * In-app notification center: bell badge, drawer, polling, deep links.
 *
 */

// ── State ─────────────────────────────────────────────────────────────────────

let _notifInitialized = false;
let _notifDrawerOpen = false;
let _notifDrawerTrigger = null;
let _notifListRequest = null;
let _notifRefreshPending = false;
let _notifCountRequest = 0;
let _notifCountFlight = null;
let _notifReadVersion = 0;
let _notifNextCursor = null;
let _notifHasMore = false;
let _notifLastCheckedAt = "";
let _notifLastError = "";
let _notifLastUnread = 0;
let _notifVerified = false;
let _notifUserKey = "";
let _notifItems = [];
let _notifFilter = "all";
const _notifFilterCache = new Map();
let _pendingPushDeepLink = null;
let _openingPush = null;
let _notifRouteGeneration = 0;
let _discussionRouteGeneration = 0;
let _notifReleaseRefresh = null;
const PENDING_PUSH_KEY = "bcPendingUpdatesReceipt";
const PENDING_PUSH_TTL_MS = 30 * 60_000;
const _notifRecentBroadcasts = new Map();
const NOTIF_POLL_INTERVAL_MS = 60_000; // 60 s
const NOTIF_REQUEST_TIMEOUT_MS = 10_000;
const NOTIF_BROADCAST_DEDUPE_MS = 45_000;

// ── Init ──────────────────────────────────────────────────────────────────────

function _notificationUserKey() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return user ? JSON.stringify([user.role, user.teamId, user.d1UserId || user.username]) : "";
}

function _notificationAccountHeaders(account) {
  const [, teamId, actor] = account ? JSON.parse(account) : [];
  return actor && teamId ? { "X-BC-Expected-Actor": actor, "X-BC-Expected-Team": teamId } : {};
}

function initNotifications(opts = {}) {
  _syncNotificationAccount();
  if (!opts.deferFirstPoll) _pollUnreadCount();
  _consumePendingPushDeepLink();
  if (_notifInitialized) return;
  _notifInitialized = true;

  const resume = () => {
    if (document.hidden) return;
    _refreshVisibleNotifications();
    _consumePendingPushDeepLink();
  };
  setInterval(() => {
    if (!document.hidden) resume();
  }, NOTIF_POLL_INTERVAL_MS);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  window.addEventListener("offline", () => {
    _notifCountRequest += 1;
    _notifCountFlight?.controller.abort();
    _setNotificationState({ verified: false, error: "Offline", online: false });
    if (_notifDrawerOpen) _loadNotifications(false, { keepList: _notifFilterCache.has(_notifFilter) });
  });
}

function _refreshVisibleNotifications({ followUp = false } = {}) {
  if (document.hidden || navigator.onLine === false) return;
  if (!_notifDrawerOpen) {
    if (followUp && _notifCountFlight?.account === _notificationUserKey() &&
        _notifCountFlight.request === _notifCountRequest && !_notifCountFlight.controller.signal.aborted) {
      _notifCountFlight.followUp = true;
      return;
    }
    _pollUnreadCount();
    return;
  }
  if (_notifListRequest) {
    if (followUp) _notifRefreshPending = true;
    return;
  }
  _loadNotifications(false, { keepList: _notifFilterCache.has(_notifFilter) });
}

function _syncNotificationAccount() {
  const key = _notificationUserKey();
  if (key === _notifUserKey) return;
  _notifUserKey = key;
  _notifCountRequest += 1;
  _notifCountFlight?.controller.abort();
  _openingPush?.controller.abort();
  _notifRouteGeneration += 1;
  _discussionRouteGeneration += 1;
  if (_notifDrawerOpen) closeNotifDrawer();
  _notifFilterCache.clear();
  _notifItems = [];
  _notifNextCursor = null;
  _notifHasMore = false;
  _notifFilter = "all";
  document.getElementById("notifList")?.replaceChildren();
  document.getElementById("notifLoadMore")?.remove();
  _setNotificationState({ unread: 0, checkedAt: "", error: "", verified: false }, { render: false });
}

function _readStoredPushReceipt() {
  try {
    const receipt = JSON.parse(sessionStorage.getItem(PENDING_PUSH_KEY) || "null");
    if (receipt?.id && Number(receipt.expiresAt) > Date.now()) return receipt;
    sessionStorage.removeItem(PENDING_PUSH_KEY);
  } catch (_) { /* Storage may be unavailable in private browsing. */ }
  return null;
}

function _clearPendingPushReceipt(receipt) {
  if (_pendingPushDeepLink !== receipt) return;
  _pendingPushDeepLink = null;
  try { sessionStorage.removeItem(PENDING_PUSH_KEY); } catch (_) { /* Optional resume storage. */ }
}

function initPushDeepLinkRouting() {
  const route = (notificationId, deepLink) => {
    const id = String(notificationId || "").trim();
    const target = String(deepLink || "").trim();
    if (id && !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) return;
    if (!id && (!target || target.length > 2000)) return;
    if (_pendingPushDeepLink && (id
      ? id === _pendingPushDeepLink.id
      : target === _pendingPushDeepLink.deepLink)) return;
    const expiresAt = Date.now() + PENDING_PUSH_TTL_MS;
    _pendingPushDeepLink = id ? { id, expiresAt } : { deepLink: target, expiresAt };
    _notifRouteGeneration += 1;
    _discussionRouteGeneration += 1;
    _openingPush?.controller.abort();
    try {
      if (id) sessionStorage.setItem(PENDING_PUSH_KEY, JSON.stringify(_pendingPushDeepLink));
      else sessionStorage.removeItem(PENDING_PUSH_KEY);
    } catch (_) { /* The in-memory route still works after sign-in. */ }
    _consumePendingPushDeepLink();
  };

  _pendingPushDeepLink = _readStoredPushReceipt();
  try {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("pushId") || "";
    const deepLink = url.searchParams.get("push") || "";
    if (id || deepLink) {
      route(id, deepLink);
      url.searchParams.delete("pushId");
      url.searchParams.delete("push");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  } catch (_) { /* A malformed address must never block the app shell. */ }

  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type === "PUSH_NOTIFICATION_CLICK") {
      route(event.data.notificationId, event.data.deepLink);
    } else if (event.data?.type === "PUSH_NOTIFICATION_RECEIVED") {
      _refreshVisibleNotifications({ followUp: true });
    }
  });
  window.addEventListener("bc-auth-context-changed", () => {
    _syncNotificationAccount();
    _consumePendingPushDeepLink();
  });
  // A cold push can arrive before the player release or the sign-in screen
  // finishes loading. Re-check when the app shell unlocks.
  const startup = new MutationObserver(() => {
    if (_pendingPushDeepLink) _consumePendingPushDeepLink();
  });
  startup.observe(document.body, { attributes: true, attributeFilter: ["class"], childList: true });
}

async function _consumePendingPushDeepLink() {
  const receipt = _pendingPushDeepLink;
  if (!receipt || _openingPush) return;
  if (receipt.expiresAt <= Date.now()) {
    _clearPendingPushReceipt(receipt);
    return;
  }
  const account = _notificationUserKey();
  if (!account || navigator.onLine === false || !document.body.classList.contains("app-ready")
      || document.body.classList.contains("auth-locked") || document.getElementById("authLoginOverlay")) return;
  if (receipt.retryAt > Date.now() || receipt.unavailableAccount === account) return;
  const controller = new AbortController();
  const open = { controller };
  _openingPush = open;
  const timeout = setTimeout(() => controller.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  const isCurrent = () => receipt === _pendingPushDeepLink && account === _notificationUserKey();
  try {
    if (!receipt.id) {
      if (isCurrent()) {
        _clearPendingPushReceipt(receipt);
        _openingPush = null;
        await openNotifDeepLink(`::${receipt.deepLink}`);
      }
      return;
    }
    const response = await fetch(`/api/notifications/${encodeURIComponent(receipt.id)}`, {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json", ..._notificationAccountHeaders(account) },
    });
    if (!isCurrent()) return;
    if ([401, 409, 429].includes(response.status) || response.status >= 500) {
      receipt.retryAt = Date.now() + 5000;
      return;
    }
    const data = await response.json().catch(() => null);
    if (!isCurrent()) return;
    if (!response.ok || data?.notification?.id !== receipt.id) {
      // A shared device may first reopen under a different account. Keep the
      // opaque receipt available for sign-in to the owning account.
      receipt.unavailableAccount = account;
      showToast("This update is no longer available for this account.", { type: "info" });
      return;
    }
    _clearPendingPushReceipt(receipt);
    _openingPush = null;
    const item = data.notification;
    if (!item.deepLink) {
      await openNotifDrawer();
      return;
    }
    await openNotifDeepLink(`${item.id}::${item.deepLink}`, item);
  } catch (_) {
    if (isCurrent()) receipt.retryAt = Date.now() + 5000;
  } finally {
    clearTimeout(timeout);
    if (_openingPush === open) _openingPush = null;
    if (_pendingPushDeepLink && (_pendingPushDeepLink !== receipt || account !== _notificationUserKey())) {
      _consumePendingPushDeepLink();
    }
  }
}

// ── Badge ─────────────────────────────────────────────────────────────────────

async function _pollUnreadCount(opts = {}) {
  const account = _notificationUserKey();
  if (!account) return;
  if (navigator.onLine === false) {
    _setNotificationState({ verified: false, error: "Offline", online: false }, opts);
    return;
  }
  if (window.workspaceSync?.canAttemptBackgroundRequest?.("notification-count") === false) return;
  if (_notifCountFlight?.account === account && _notifCountFlight.request === _notifCountRequest &&
      !_notifCountFlight.controller.signal.aborted) return _notifCountFlight.work;
  _notifCountFlight?.controller.abort();
  const request = ++_notifCountRequest;
  const isCurrent = () => request === _notifCountRequest && account === _notificationUserKey();
  const controller = new AbortController();
  const flight = { account, request, controller, work: null };
  _notifCountFlight = flight;
  const timeout = setTimeout(() => controller.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  flight.work = (async () => {
    try {
      const res = await fetch("/api/notifications/count", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
        headers: { Accept: "application/json", ..._notificationAccountHeaders(account) },
      });
      const data = await res.json().catch(() => null);
      if (!isCurrent()) return;
      if (res.status === 401) {
        _setNotificationState({ verified: false, error: "Sign in to check alerts." }, opts);
        return;
      }
      if (!res.ok || data?.ok !== true || !Number.isInteger(data.unread)) {
        const err = new Error(data?.error || `Alert request failed with ${res.status}`);
        err.status = res.status;
        err.retryable = res.status === 429 || res.status >= 500;
        throw err;
      }
      window.workspaceSync?.recordBackgroundRequestSuccess?.("notification-count");
      const changed = data.unread !== _notifLastUnread;
      _setNotificationState({ unread: data.unread, checkedAt: new Date().toISOString(), error: "", verified: true, online: true }, opts);
      if (changed && _notifDrawerOpen) _refreshVisibleNotifications({ followUp: true });
    } catch (err) {
      if (!isCurrent()) return;
      window.workspaceSync?.recordBackgroundRequestFailure?.("notification-count", err);
      _setNotificationState({
        error: err.retryable ? "Alerts will reconnect automatically." : "Could not check alerts.",
        verified: false,
      }, opts);
    } finally {
      clearTimeout(timeout);
      if (_notifCountFlight === flight) {
        _notifCountFlight = null;
        if (flight.followUp && isCurrent()) _refreshVisibleNotifications();
      }
    }
  })();
  return flight.work;
}

function _updateBellBadge(count) {
  const btn = document.getElementById("notifBellBtn");
  if (!btn) return;
  if (count > 0) btn.setAttribute("data-count", Math.min(count, 99));
  else btn.removeAttribute("data-count");
  const label = _isPlayerNotificationUser() ? "Updates" : "Notifications";
  btn.setAttribute("aria-label", count > 0 ? `${label} — ${count} unread` : label);
}

function _setNotificationState(state = {}, opts = {}) {
  const previous = window.playerNotificationState;
  if (Object.hasOwn(state, "unread")) _notifLastUnread = Math.max(0, Number(state.unread) || 0);
  if (Object.hasOwn(state, "checkedAt")) _notifLastCheckedAt = state.checkedAt;
  if (Object.hasOwn(state, "error")) _notifLastError = state.error || "";
  if (Object.hasOwn(state, "verified")) _notifVerified = state.verified;
  window.playerNotificationState = {
    unread: _notifLastUnread,
    checkedAt: _notifLastCheckedAt,
    error: _notifLastError,
    verified: _notifVerified,
    online: state.online ?? navigator.onLine !== false,
  };
  _updateBellBadge(_notifLastUnread);
  if (opts.render !== false && _isPlayerNotificationUser() && typeof renderPlayerDashboardHome === "function"
      && ["unread", "error", "online", "verified"].some((key) => previous?.[key] !== window.playerNotificationState[key])) {
    renderPlayerDashboardHome();
  }
}

// ── Drawer open/close ─────────────────────────────────────────────────────────

async function openNotifDrawer(trigger) {
  const drawer = document.getElementById("notifDrawer");
  if (!drawer || !_notificationUserKey()) return;
  if (_notifDrawerOpen) return;
  const backdrop = document.getElementById("notifBackdrop");
  const focused = document.activeElement;
  _notifDrawerTrigger = trigger instanceof HTMLElement ? trigger
    : focused && focused !== document.body ? focused : document.getElementById("notifBellBtn");
  _notifDrawerOpen = true;
  _syncNotifDrawerRoleLabels();
  _syncNotifFilterButtons();
  const restored = _restoreNotificationFilter();
  if (backdrop) backdrop.hidden = false;
  drawer.classList.add("is-open");
  drawer.inert = false;
  drawer.setAttribute("aria-hidden", "false");
  drawer.setAttribute("aria-modal", "true");
  // Notifications are a real modal surface on phones. Register it with the
  // shared layer manager so focus, the browser back/escape behavior, and body
  // scroll stay consistent with the player portal and presentation overlay.
  if (typeof openLayer === "function") {
    openLayer(drawer, {
      id: "notification-drawer",
      scrollElement: "notifDrawerBody",
      safeArea: false,
      blocking: true,
      returnFocus: _notifDrawerTrigger,
      onEscape: () => closeNotifDrawer(),
    });
  }
  document.getElementById("notifBellBtn")?.setAttribute("aria-expanded", "true");
  drawer.querySelector(".notif-close-btn")?.focus();
  if (typeof _refreshPushUI === "function") _refreshPushUI();
  await _loadNotifications(false, { keepList: restored });
}

function closeNotifDrawer() {
  const drawer = document.getElementById("notifDrawer");
  if (!drawer) return;
  const backdrop = document.getElementById("notifBackdrop");
  const trigger = _notifDrawerTrigger;
  _notifDrawerTrigger = null;
  _notifDrawerOpen = false;
  _notifListRequest?.abort();
  _notifListRequest = null;
  _notifRefreshPending = false;
  drawer.classList.remove("is-open");
  if (typeof closeLayer === "function") closeLayer("notification-drawer", { returnFocus: false });
  drawer.inert = true;
  drawer.setAttribute("aria-hidden", "true");
  drawer.setAttribute("aria-modal", "false");
  if (backdrop) backdrop.hidden = true;
  const bell = document.getElementById("notifBellBtn");
  bell?.setAttribute("aria-expanded", "false");
  if (trigger) {
    // A new unread count or push status can redraw the Home shortcut while
    // the drawer is open. Send focus to the matching current control.
    const replacement = [".player-home-updates", ".player-notify-btn"]
      .find((selector) => trigger.matches(selector));
    const target = trigger.isConnected ? trigger
      : replacement && document.querySelector(`#playerDashboardHome ${replacement}`);
    if (!focusLayerElement(target)) focusLayerElement(bell);
  }
}

function toggleNotifDrawer(trigger) {
  _notifDrawerOpen ? closeNotifDrawer() : openNotifDrawer(trigger);
}

// ── Load notifications ─────────────────────────────────────────────────────────

function _restoreNotificationFilter() {
  const cached = _notifFilter === "activity" ? null : _notifFilterCache.get(_notifFilter);
  _notifItems = cached?.items || [];
  _notifNextCursor = cached?.nextCursor || null;
  _notifHasMore = Boolean(cached?.hasMore);
  const previousMore = document.getElementById("notifLoadMore");
  if (cached) _renderNotificationList();
  if (_notifHasMore) _showNotificationMore();
  else previousMore?.remove();
  return Boolean(cached);
}

function _notificationRank(item) {
  if (item.read) return 2;
  const category = item.category || (_NOTIF_CONVERSATION_TYPES.has(item.type) || String(item.deepLink || "").startsWith("play:")
    ? "questions" : item.type === "team_announcement" ? "announcements" : "");
  const important = ["questions", "announcements"].includes(category) ||
    ["script_published", "quiz_homework", "team_reminder"].includes(item.type);
  return important ? 0 : 1;
}

function _compareNotificationPosition(a, b) {
  return _notificationRank(a) - _notificationRank(b) || Number(b.createdAt) - Number(a.createdAt) ||
    (String(a.id) < String(b.id) ? 1 : a.id === b.id ? 0 : -1);
}

function _mergeNotificationPage(data, append, keepList) {
  const more = Boolean(data.hasMore ?? data.has_more);
  let cursor = data.nextCursor || null;
  const loaded = new Map((append ? _notifItems : []).map((item) => [String(item.id), item]));
  for (const item of data.notifications) loaded.set(String(item.id), item);

  // Revalidating the head must not discard older pages the reader is using.
  // An item can move when read, so keeping the old ordinal position would
  // duplicate rows or skip an unread item at the new page boundary.
  const edge = data.notifications.at(-1);
  if (!append && keepList && more && edge && _notifItems.length > data.notifications.length) {
    const tail = _notifItems.filter((item) => !loaded.has(String(item.id)) && _compareNotificationPosition(item, edge) > 0);
    tail.sort(_compareNotificationPosition);
    for (const item of tail) loaded.set(String(item.id), item);
    const last = tail.at(-1);
    if (last && cursor) cursor = `${_notificationRank(last)}.${last.createdAt}.${last.id}`;
  }
  return { items: Array.from(loaded.values()), nextCursor: cursor, hasMore: more };
}

async function _loadNotifications(append = false, { keepList = false } = {}) {
  const listEl = document.getElementById("notifList");
  const account = _notificationUserKey();
  if (!listEl || !_notifDrawerOpen || !account || (append && (_notifListRequest || !_notifHasMore))) return;

  _notifListRequest?.abort();
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  _notifListRequest = request;
  const activeFilter = _notifFilter;
  const isCurrent = () => request === _notifListRequest && _notifDrawerOpen && account === _notificationUserKey() &&
    activeFilter === _notifFilter;
  const listCountRequest = ++_notifCountRequest;
  const readVersion = _notifReadVersion;
  const loadMore = document.getElementById("notifLoadMore");
  const focused = document.activeElement;
  const pageFocused = append && focused === loadMore;
  const previousIds = pageFocused ? new Set(_notifItems.map((item) => item.id)) : null;
  const retryFocused = !append && focused?.dataset.action === "retryNotifs" &&
    document.getElementById("notifDrawerBody")?.contains(focused);
  let loadingStatus;
  if (append && loadMore) {
    loadMore.disabled = true;
    loadMore.textContent = "Loading…";
  } else if (!keepList) {
    loadMore?.remove();
  }
  listEl.setAttribute("aria-busy", "true");
  if (!append && !keepList) {
    listEl.innerHTML = _notifStateHtml({
      icon: "loader", title: "Checking updates",
      body: "Looking for practice, coach replies, assignments, and announcements.", tone: "loading",
    });
    if (retryFocused) {
      loadingStatus = listEl.firstElementChild;
      loadingStatus.tabIndex = -1;
      focusLayerElement(loadingStatus);
    }
  }

  try {
    if (navigator.onLine === false) {
      const notice = _notifStateHtml({
        icon: "wifi-off",
        title: _isPlayerNotificationUser() ? "Offline practice is available" : "Updates are offline",
        body: _isPlayerNotificationUser()
          ? "Your loaded practice still works. Updates will show here after you reconnect."
          : "Local work is still available. New notifications will show when you reconnect.",
        action: "retryNotifs", actionLabel: "Check again", tone: "offline",
      });
      if (!keepList || !_notifItems.length) listEl.innerHTML = notice;
      else if (!listEl.querySelector(".notif-state--offline")) listEl.insertAdjacentHTML("afterbegin", notice);
      _setNotificationState({ verified: false, error: "Offline", online: false });
      return;
    }
    const filter = _notifFilter === "conversation" ? "questions" : _notifFilter;
    const limit = keepList ? Math.min(50, Math.max(25, _notifItems.length)) : 25;
    const params = new URLSearchParams({ limit, offset: 0, filter });
    if (append && _notifNextCursor) params.set("cursor", _notifNextCursor);
    else if (append) params.set("offset", String(_notifItems.length));
    const res = await fetch(`/api/notifications?${params}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json", ..._notificationAccountHeaders(account) },
      signal: request.signal,
    });
    const data = await res.json().catch(() => null);
    if (!isCurrent() || readVersion !== _notifReadVersion) return;
    if (!res.ok || data?.ok !== true || !Array.isArray(data.notifications)) throw new Error(`HTTP ${res.status}`);

    if (activeFilter === "activity") {
      if (!canViewStaffActivity()) return;
      if (!canAccessTab("quiz")) data.notifications.forEach(item => { item.deepLink = ""; });
    }
    const page = _mergeNotificationPage(data, append, keepList && activeFilter !== "activity");
    _notifHasMore = page.hasMore;
    _notifNextCursor = page.nextCursor;
    const updatedItems = page.items;
    const changed = !keepList || listEl.querySelector(".notif-state--offline") ||
      JSON.stringify(updatedItems) !== JSON.stringify(_notifItems);
    _notifItems = updatedItems;
    _notifFilterCache.set(activeFilter, page);
    if (changed) _renderNotificationList(listEl, { preservePosition: keepList });

    if (listCountRequest === _notifCountRequest && readVersion === _notifReadVersion && Number.isInteger(data.unread)) {
      _setNotificationState({ unread: data.unread, checkedAt: new Date().toISOString(), error: "", verified: true, online: true });
    }
    if (_notifHasMore) _showNotificationMore();
    else loadMore?.remove();
  } catch (err) {
    if (!isCurrent()) return;
    if (append) {
      _showNotificationMore("Retry loading more");
      return;
    }
    if (listCountRequest === _notifCountRequest && readVersion === _notifReadVersion) {
      _setNotificationState({ error: "Could not load alerts.", verified: false });
    }
    if (keepList) {
      _showNotificationMore("Retry checking updates", "retryNotifs");
      return;
    }
    const unavailable = /\b(?:503|404)\b/.test(String(err?.message || ""));
    listEl.innerHTML = _notifStateHtml({
      icon: unavailable ? "alert-triangle" : "wifi-off",
      title: unavailable ? "Alerts are unavailable right now" : "Updates paused",
      body: "Loaded practice is still available. Try checking updates again.",
      action: "retryNotifs", actionLabel: "Retry", tone: "error",
    });
  } finally {
    clearTimeout(timeout);
    if (isCurrent()) {
      _notifListRequest = null;
      listEl.setAttribute("aria-busy", "false");
      if (pageFocused && (document.activeElement === document.body || document.activeElement === focused)) {
        const newItem = _notifItems.find((item) => !previousIds.has(item.id) && item.deepLink);
        const next = (newItem && document.getElementById(`notif-${newItem.id}-open`)) ||
          document.getElementById("notifLoadMore") || document.querySelector("#notifDrawer .notif-close-btn");
        if (focusLayerElement(next)) scrollElementWithinPanel(next, { block: "nearest" });
      } else if (retryFocused && (document.activeElement === document.body || document.activeElement === loadingStatus)) {
        const actions = listEl.querySelectorAll(".notif-state__action, [data-action='openNotifDeepLink']");
        const next = actions[focused === loadMore ? actions.length - 1 : 0] ||
          document.getElementById("notifLoadMore") || document.querySelector("#notifDrawer .notif-close-btn");
        focusLayerElement(next);
      }
      if (_notifRefreshPending) {
        _notifRefreshPending = false;
        _refreshVisibleNotifications();
      }
    }
  }
}

function _showNotificationMore(label = "Load more", action = "loadMoreNotifs") {
  let button = document.getElementById("notifLoadMore");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.id = "notifLoadMore";
    button.className = "btn btn-xs notif-load-more";
    document.getElementById("notifDrawerBody")?.appendChild(button);
  }
  button.dataset.action = action;
  button.disabled = false;
  button.textContent = label;
}

// ── HTML helpers ──────────────────────────────────────────────────────────────

const _NOTIF_ICONS = {
  quiz_completed: "circle-check", reward_awarded: "star", sticker_awarded: "star",
  player_comment: "message-circle",
  player_question: "message-question",
  player_reply: "arrow-back-up",
  coach_reply: "arrow-back-up",
  question_resolved: "circle-check",
  question_reopened: "refresh",
  official_answer: "circle-check",
  reply: "arrow-back-up",
  bulletin_activity: "bell-ringing",
  mention: "at",
  visual_reply: "photo",
  script_published: "clipboard-list",
  new_quiz: "file-pencil",
  quiz_homework: "books",
  media_update: "video",
  team_update: "ball-american-football",
  team_announcement: "speakerphone",
  team_reminder: "bell",
  moderation_alert: "alert-triangle",
};

const _NOTIF_LABELS = {
  quiz_completed: "Quiz completed", reward_awarded: "Points awarded", sticker_awarded: "Sticker awarded",
  player_comment: "Player message",
  player_question: "Player question",
  player_reply: "Player reply",
  coach_reply: "Coach reply",
  question_resolved: "Question resolved",
  question_reopened: "Question reopened",
  official_answer: "Official answer",
  reply: "New reply",
  bulletin_activity: "Followed conversation",
  mention: "Tagged you",
  visual_reply: "Coach markup",
  script_published: "Practice ready",
  new_quiz: "New quiz",
  quiz_homework: "Homework assigned",
  media_update: "Media updated",
  team_update: "Team update",
  team_announcement: "Announcement",
  team_reminder: "Reminder",
  moderation_alert: "Needs review",
};

function _notifRelTime(unixSec) {
  const diff = Math.floor(Date.now() / 1000) - unixSec;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function _isPlayerNotificationUser() {
  return document.body?.dataset?.authRole === "player";
}

const _NOTIF_CONVERSATION_TYPES = new Set([
  "player_comment", "player_question", "player_reply", "coach_reply",
  "question_resolved", "question_reopened", "official_answer", "reply", "mention", "visual_reply",
]);
const _NOTIF_BOARD_CONVERSATION_TYPES = new Set(["player_question", "player_reply", "coach_reply", "reply", "mention", "bulletin_activity"]);
const _NOTIF_BOARD_CONVERSATION_LINK = /^bulletin:([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\?message=[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function _syncNotifFilterButtons() {
  document.querySelectorAll(".notif-filter-btn").forEach((btn) => {
    const active = String(btn.dataset.arg || "all") === _notifFilter;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function canViewStaffActivity() {
  const user = getCurrentAuthUser();
  return user?.role === "admin" || (user?.role === "coach" &&
    (!user.managedCoach || user.permissions?.includes("tab:leaderboard")));
}

function _syncNotifDrawerRoleLabels() {
  const player = _isPlayerNotificationUser();
  const drawer = document.getElementById("notifDrawer");
  const title = drawer?.querySelector("[data-notif-role-title]") || drawer?.querySelector(".notif-drawer-title");
  if (title) title.textContent = player ? "Updates" : "Notifications";
  drawer?.setAttribute("aria-label", player ? "Updates" : "Notifications");
  const labels = player
    ? [["inbox", "Questions", "questions"], ["conversation", "Quiz", "quiz"], ["practice", "Practice", "practice"]]
    : [["inbox", "Quiz & awards", "activity"], ["conversation", "Messages", "conversation"], ["practice", "Practice", "practice"]];
  const questionFilter = document.querySelector('.notif-filter-btn[data-slot="inbox"]');
  if (questionFilter) questionFilter.hidden = !player && !canViewStaffActivity();
  labels.forEach(([slot, label, filter]) => {
    const button = document.querySelector(`.notif-filter-btn[data-slot="${slot}"]`);
    if (!button) return;
    button.textContent = label;
    button.dataset.arg = filter;
  });
  const toolbar = document.querySelector("#notifDrawer .notif-filter-bar");
  if (!toolbar) return;
  let tools = toolbar.querySelector(".notif-staff-tools");
  if (!tools) {
    tools = document.createElement("div");
    tools.className = "notif-staff-tools";
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", "Staff tools");
    toolbar.appendChild(tools);
  }
  const staffActions = [
    { action: "openQuestionInbox", arg: "needs_response", label: "Player Inbox", icon: "inbox", allowed: typeof canAccessCoachInbox === "function" && canAccessCoachInbox() },
    { action: "openTeamAnnouncementComposer", label: "Send announcement", icon: "speakerphone", allowed: !player && typeof canPublishTeamAnnouncement === "function" && canPublishTeamAnnouncement() },
    { action: "openDiscModerationQueue", label: "Moderation queue", icon: "shield-check", allowed: !player && typeof canModerateDiscussions === "function" && canModerateDiscussions() },
  ];
  tools.hidden = !staffActions.some(({ allowed }) => allowed);
  for (const { action, arg, label, icon, allowed } of staffActions) {
    let button = tools.querySelector(`[data-action="${action}"]`);
    if (!button && allowed) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-xs notif-player-inbox-btn";
      button.dataset.action = action;
      if (arg) button.dataset.arg = arg;
      button.innerHTML = `${communicationIcon(icon)} <span>${escapeHtml(label)}</span>`;
      tools.appendChild(button);
    }
    if (button) button.hidden = !allowed;
  }
}

function _notifDestination(item) {
  const deepLink = String(item?.deepLink || "");
  if (deepLink.startsWith("bulletin:")) return deepLink.includes("?message=") ? "Open thread" : "Open Bulletin Board post";
  if (item?.type === "team_announcement" || deepLink.startsWith("announcement:")) return "Read announcement";
  if (deepLink.startsWith("script") || item?.type === "script_published") return "Open practice";
  if (["quiz_completed", "reward_awarded", "sticker_awarded"].includes(item?.type)) return "Open quiz results";
  if (deepLink.startsWith("quiz-assignment:")) return "View assignment";
  if (deepLink.startsWith("quiz") || item?.type === "new_quiz" || item?.type === "quiz_homework") return "Open quiz";
  if (deepLink.startsWith("moderation:")) return "Review flagged message";
  if (deepLink.startsWith("play:") || _NOTIF_CONVERSATION_TYPES.has(item?.type)) return "Open question";
  if (deepLink === "dashboard") return "Open Player Home";
  if (deepLink === "questions") return "Open questions";
  return "Open update";
}

function _renderNotificationList(listEl = document.getElementById("notifList"), { preservePosition = false } = {}) {
  if (!listEl) return;
  if (_notifItems.length) {
    const focusedId = preservePosition && listEl.contains(document.activeElement) ? document.activeElement.id : "";
    const scroller = preservePosition ? document.getElementById("notifDrawerBody") : null;
    const previousTop = scroller?.scrollTop || 0;
    const viewportTop = scroller?.getBoundingClientRect().top || 0;
    const anchor = previousTop ? Array.from(listEl.querySelectorAll(".notif-item"))
      .find((item) => item.getBoundingClientRect().bottom > viewportTop) : null;
    const anchorTop = anchor?.getBoundingClientRect().top;
    listEl.innerHTML = _notifItems.map(_notifItemHtml).join("");
    const restoredAnchor = anchor && document.getElementById(anchor.id);
    if (restoredAnchor) scroller.scrollTop += restoredAnchor.getBoundingClientRect().top - anchorTop;
    if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
    return;
  }
  const category = {
    questions: "question updates", conversation: "messages", practice: "practice updates",
    activity: "quiz completions or awards", quiz: "quiz updates", announcements: "announcements",
  }[_notifFilter];
  listEl.innerHTML = _notifStateHtml({
    icon: "circle-check",
    title: category ? `No ${category} yet` : "No updates yet",
    body: category ? "Choose All to see your other updates." : "Coach replies, practice, assignments, and announcements will appear here.",
    action: category ? "setNotifFilter" : (_isPlayerNotificationUser() ? "openNotifDeepLink" : ""),
    actionArg: category ? "all" : "::script",
    actionLabel: category ? "Show all" : "Open Practice",
    tone: "empty",
  });
}

function _notifStateHtml({ icon, title, body, action = "", actionArg = "", actionLabel = "", tone = "" }) {
  const actionAttrs = action
    ? ` data-action="${escapeHtml(action)}"${actionArg ? ` data-arg="${escapeHtml(actionArg)}"` : ""}`
    : "";
  return (
    `<li class="notif-state${tone ? ` notif-state--${escapeHtml(tone)}` : ""}">` +
    `<span class="notif-state__icon" aria-hidden="true">${communicationIcon(icon)}</span>` +
    `<strong>${escapeHtml(title)}</strong>` +
    `<span>${escapeHtml(body)}</span>` +
    (action && actionLabel
      ? `<button type="button" class="btn btn-xs btn-secondary notif-state__action"${actionAttrs}>${escapeHtml(actionLabel)}</button>`
      : "") +
    `</li>`
  );
}

function _notifItemHtml(n) {
  const icon = Object.hasOwn(_NOTIF_ICONS, n.type) ? _NOTIF_ICONS[n.type] : "bell";
  const label = _NOTIF_LABELS[n.type] || "Team update";
  const unreadCls = n.read ? "" : " notif-item--unread";
  const typeCls = n.type ? ` notif-item--${escapeHtml(String(n.type).replace(/[^a-z0-9_-]/gi, "-"))}` : "";
  const id = `notif-${escapeHtml(n.id)}`;
  const user = getCurrentAuthUser();
  const canManageConversation = user?.teamId && (user.role !== "player" || user.d1UserId);
  const postId = canManageConversation && _NOTIF_BOARD_CONVERSATION_TYPES.has(n.type)
    ? _NOTIF_BOARD_CONVERSATION_LINK.exec(n.deepLink)?.[1] : "";
  const link = n.deepLink
    ? ` data-action="openNotifDeepLink" data-arg="${escapeHtml(n.id)}::${escapeHtml(n.deepLink)}"`
    : "";
  const content = `<span class="notif-item-icon" aria-hidden="true">${communicationIcon(icon)}</span>
    <span class="notif-item-content">
      <span class="notif-item-kicker">${escapeHtml(label)}${n.read ? "" : `<span>New</span>`}</span>
      <span class="notif-item-title">${escapeHtml(n.title)}</span>
      ${n.body ? `<span class="notif-item-body">${escapeHtml(n.body)}</span>` : ""}
      <span class="notif-item-meta">
        ${link ? `<span class="notif-item-destination">${escapeHtml(_notifDestination(n))}${communicationIcon("arrow-right")}</span>` : ""}
        <span class="notif-item-time">${escapeHtml(_notifRelTime(n.createdAt))}</span>
      </span>
    </span>`;
  const unreadDot = n.read ? "" : `<span class="notif-unread-dot" aria-hidden="true"></span>`;
  if (!link) {
    return `<li class="notif-item${unreadCls}${typeCls}" id="${id}">${content}${unreadDot}</li>`;
  }
  return `<li class="notif-item notif-item--actionable${postId ? " notif-item--with-conversation" : ""}${unreadCls}${typeCls}" id="${id}">
    <button type="button" class="notif-item-open" id="${id}-open"${link}>${content}</button>
    ${postId ? `<button type="button" class="btn btn-secondary notif-item-conversation" id="${id}-conversation"
      data-action="openTeamStreamConversationPreference" data-arg="${postId}" aria-label="Conversation alerts"
      title="Conversation alerts" aria-haspopup="dialog">${communicationIcon("bell")}</button>` : ""}
    ${unreadDot}
  </li>`;
}

// ── Actions ───────────────────────────────────────────────────────────────────

function _notificationReadRevision(item) {
  return Number.isInteger(item?.createdAt) && typeof item.title === "string" ? {
    createdAt: item.createdAt,
    title: item.title,
    body: item.body || null,
    deepLink: item.deepLink || null,
  } : null;
}

async function _markOpenedNotificationsRead(notifIds, isCurrent, viewedItem) {
  if (!notifIds.length || !isCurrent()) return;
  const account = _notificationUserKey();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  const accountHeaders = _notificationAccountHeaders(account);
  let results;
  try {
    results = await Promise.all(notifIds.map(async (id) => {
      const item = id === String(viewedItem?.id) ? viewedItem : _notifItems.find((entry) => String(entry.id) === id);
      const viewed = _notificationReadRevision(item);
      const response = await fetch(`/api/notifications/${encodeURIComponent(id)}`, {
        method: "PATCH", credentials: "same-origin", signal: controller.signal,
        headers: viewed ? { ...accountHeaders, "Content-Type": "application/json" } : accountHeaders,
        ...(viewed ? { body: JSON.stringify(viewed) } : {}),
      }).catch(() => null);
      const data = await response?.json().catch(() => null);
      return { id, viewed, confirmed: response?.ok && data?.ok === true, changed: data?.code === "update_changed" };
    }));
  } finally {
    clearTimeout(timeout);
  }
  if (account !== _notificationUserKey()) return;
  const confirmed = new Map(results.filter((result) => result.confirmed).map((result) => [result.id, result.viewed]));
  const changed = results.some((result) => result.changed);
  if (changed && isCurrent()) showToast("This update changed. Open Updates to see the latest version.", {
    type: "info", action: "openNotifDrawer", actionLabel: "Updates",
  });
  if (!confirmed.size && !changed) return;
  _notifCountRequest += 1;
  _notifReadVersion += 1;
  _updateCachedNotificationReads((item) => {
    const id = String(item.id);
    const revision = confirmed.get(id);
    return confirmed.has(id) && (!revision || JSON.stringify(revision) === JSON.stringify(_notificationReadRevision(item)));
  });
  if (_notifDrawerOpen) _loadNotifications(false, { keepList: true });
  else _pollUnreadCount();
}

function _updateCachedNotificationReads(isRead) {
  for (const cached of _notifFilterCache.values()) {
    cached.items = cached.items.map((item) => isRead(item) ? { ...item, read: true } : item);
  }
  _notifItems = _notifFilterCache.get(_notifFilter)?.items || [];
  if (_notifDrawerOpen) _renderNotificationList(undefined, { preservePosition: true });
}

function _openNotificationTab(tab) {
  if (typeof showTab !== "function" || (typeof canAccessTab === "function" && !canAccessTab(tab))) return false;
  const previousTab = document.body.dataset.activeTab;
  showTab(tab);
  if (document.body.dataset.activeTab !== tab) return false;
  if (previousTab !== tab) {
    const key = CSS.escape(tab);
    const destination = [...document.querySelectorAll(
      `#tab-${key}, [data-mobile-tab="${key}"], [data-rail-tab="${key}"]`,
    )].find((control) => control.getClientRects().length && isLayerFocusCandidate(control));
    focusLayerElement(destination);
  }
  return true;
}

function _notificationTargetId(deepLink) {
  const value = deepLink.slice(deepLink.indexOf(":") + 1);
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function _refreshNotificationRelease() {
  const account = _notificationUserKey();
  if (_notifReleaseRefresh?.account === account) return _notifReleaseRefresh.work;
  const active = {
    account,
    work: refreshPlayerRelease({ force: false, navigate: false }).finally(() => {
      if (_notifReleaseRefresh === active) _notifReleaseRefresh = null;
    }),
  };
  _notifReleaseRefresh = active;
  return active.work;
}

async function _openNotificationPractice(deepLink, isCurrent) {
  if (deepLink === "script") return _openNotificationTab("script");
  const scriptId = _notificationTargetId(deepLink);
  if (!scriptId) return false;
  if (!_isPlayerNotificationUser()) return Boolean(await loadPublishedPlayerScript(scriptId));

  if (document.getElementById("playPresentationOverlay")?.classList.contains("is-open")) {
    closePlayPresentation({ preserveDestination: true });
  }
  const release = await _refreshNotificationRelease();
  if (!isCurrent()) return false;
  if (release?.ok !== true || release.status === "deferred") throw new Error("Practice check unavailable.");
  if (release.status === "waiting" || !getPlayerPublishedScriptById(scriptId)) {
    showPlayerPracticeLanding();
    return false;
  }
  if (!presentPublishedPlayerScript(scriptId)) throw new Error("Practice could not open.");
  return true;
}

async function openNotifDeepLink(arg, receipt = null) {
  const value = String(arg || "");
  const sep = value.indexOf("::");
  if (sep < 0 || !_notificationUserKey()) return;
  const notifIds = value.slice(0, sep).split(",").map((id) => id.trim()).filter(Boolean);
  if (!receipt && _pendingPushDeepLink && _openingPush) {
    _clearPendingPushReceipt(_pendingPushDeepLink);
    _openingPush.controller.abort();
  }
  const item = receipt || _notifItems.find((entry) => notifIds.includes(String(entry.id)));
  const target = value.slice(sep + 2);
  const deepLink = item?.type === "team_announcement" && target === "script" ? "dashboard" : target;
  const generation = ++_notifRouteGeneration;
  const account = _notificationUserKey();
  const isCurrent = () => generation === _notifRouteGeneration && account === _notificationUserKey();
  let acknowledging = false;
  const acknowledge = () => {
    if (acknowledging || !isCurrent()) return;
    acknowledging = true;
    return _markOpenedNotificationsRead(item?.read ? [] : notifIds, isCurrent, item);
  };
  let opened = false;
  let unavailable = "This update is no longer available.";

  if (_notifDrawerOpen) closeNotifDrawer();
  try {
    if (deepLink === "script" || deepLink.startsWith("script:")) {
      unavailable = "This practice is no longer available.";
      opened = await _openNotificationPractice(deepLink, isCurrent);
    } else if (deepLink.startsWith("announcement:")) {
      if (typeof openTeamAnnouncement === "function") {
        // The announcement view confirms the record belongs to this team.
        opened = await openTeamAnnouncement(_notificationTargetId(deepLink), { isCurrent });
        if (!opened) return;
      }
    } else if (deepLink.startsWith("bulletin:")) {
      const [postId, search = ""] = deepLink.slice("bulletin:".length).split("?");
      const messageId = new URLSearchParams(search).get("message");
      unavailable = "This Bulletin Board update is no longer available.";
      if (messageId && typeof openTeamStreamThreadMessage === "function") {
        opened = await openTeamStreamThreadMessage(decodeURIComponent(postId), messageId, { isCurrent });
      } else if (!search && typeof openTeamStreamPost === "function") {
        opened = await openTeamStreamPost(decodeURIComponent(postId), null, { isCurrent });
      }
    } else if (deepLink.startsWith("moderation:")) {
      if (typeof openDiscModerationQueue === "function" && typeof canModerateDiscussions === "function" && canModerateDiscussions()) {
        await openDiscModerationQueue({ postId: _notificationTargetId(deepLink), isCurrent, onOpen: acknowledge });
        return;
      }
    } else if (deepLink.startsWith("quiz-assignment:")) {
      if (typeof openPlayerQuizAssignmentDetails !== "function" && typeof window.loadQuizSuite === "function") {
        await window.loadQuizSuite();
      }
      if (!isCurrent()) return;
      if (typeof openPlayerQuizAssignmentDetails === "function") {
        opened = await openPlayerQuizAssignmentDetails(_notificationTargetId(deepLink), { isCurrent });
        if (!opened) return;
      }
    } else if (deepLink === "quiz" || deepLink === "dashboard") {
      opened = _openNotificationTab(deepLink);
    } else if (deepLink === "questions" && typeof openPlayerPortal === "function") {
      openPlayerPortal();
      opened = document.getElementById("playerPortalOverlay")?.hidden === false;
    } else if (deepLink) {
      const discussionTarget = _parseNotificationDiscussionTarget(deepLink);
      if (!discussionTarget.playId) return;
      await openDiscussionForPlayId(discussionTarget.playId, {
        postId: discussionTarget.postId, isCurrent, onOpen: acknowledge,
      });
      return;
    }

    if (!isCurrent()) return;
    if (opened) await acknowledge();
    else showToast(unavailable, { type: "info" });
  } catch (_) {
    if (isCurrent()) showToast("Could not open this update. Try again when you are connected.", { type: "info" });
  }
}

function _parseNotificationDiscussionTarget(deepLink) {
  const raw = String(deepLink || "");
  const value = raw.startsWith("play:") ? raw.slice(5) : raw;
  const marker = value.indexOf("?post=");
  const rawPlayId = marker >= 0 ? value.slice(0, marker) : value;
  const rawPostId = marker >= 0 ? value.slice(marker + "?post=".length) : "";
  const decode = (part) => {
    try { return decodeURIComponent(part); } catch (_) { return part; }
  };
  return { playId: decode(rawPlayId), postId: decode(rawPostId) };
}

async function markAllNotifsRead() {
  const account = _notificationUserKey();
  if (!account) return;
  const button = document.querySelector("#notifDrawer [data-action='markAllNotifsRead']");
  if (button?.disabled) return;
  const wasFocused = document.activeElement === button;
  if (button) button.disabled = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOTIF_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch("/api/notifications", {
      method: "POST", credentials: "same-origin", signal: controller.signal,
      headers: _notificationAccountHeaders(account),
    });
    const data = await response.json().catch(() => null);
    if (account !== _notificationUserKey()) return;
    if (!response.ok || data?.ok !== true) throw new Error("Could not mark updates read.");
    _notifCountRequest += 1;
    _notifReadVersion += 1;
    _updateCachedNotificationReads(() => true);
    _setNotificationState({ unread: 0, error: "", verified: true, checkedAt: new Date().toISOString() });
    if (_notifDrawerOpen) _loadNotifications(false, { keepList: true });
    else _pollUnreadCount();
  } catch (_) {
    if (account === _notificationUserKey()) showToast("Could not mark updates read. Try again.", { duration: 2500, type: "error" });
  } finally {
    clearTimeout(timeout);
    if (button) {
      button.disabled = false;
      if (wasFocused && _notifDrawerOpen && document.activeElement === document.body) focusLayerElement(button);
    }
  }
}

function loadMoreNotifs() {
  return _loadNotifications(true);
}

function retryNotifs() {
  return _loadNotifications(false, { keepList: _notifFilterCache.has(_notifFilter) });
}

function setNotifFilter(filter = "all") {
  const allowed = _isPlayerNotificationUser()
    ? ["all", "questions", "quiz", "practice", "announcements"]
    : ["all", "conversation", "practice", "announcements", ...(canViewStaffActivity() ? ["activity"] : [])];
  const nextFilter = allowed.includes(filter) ? filter : "all";
  if (_notifFilter === nextFilter) return;
  _notifFilter = nextFilter;
  _syncNotifFilterButtons();
  const body = document.getElementById("notifDrawerBody");
  if (body) body.scrollTop = 0;
  _loadNotifications(false, { keepList: _restoreNotificationFilter() });
}

function openPlayerNotificationSettings(trigger) {
  if (typeof initPushNotifications === "function") initPushNotifications();
  openNotifDrawer(trigger);
  const footer = document.getElementById("pushNotifFooter");
  footer?.querySelector("button")?.focus({ preventScroll: true });
}

async function refreshNotificationStatus(opts = {}) {
  await _pollUnreadCount(opts);
  return window.playerNotificationState || null;
}

function _isStaffNotificationUser() {
  const role = document.body?.dataset?.authRole || "";
  return role === "admin" || role === "coach" || role === "assistant" || role === "assistant_coach";
}

function _notificationPayloadForPublish(kind, details = {}) {
  const label = String(details.label || details.name || "").trim();
  const scriptId = String(details.id || "").trim();
  if (kind === "scripts" && details.visibility === "unpublished") {
    return {
      type: "team_update",
      title: "Practice withdrawn",
      body: label ? `${label}.` : "A practice was removed from player logins.",
      deepLink: "dashboard",
      tag: scriptId ? `script-withdrawn-${scriptId}` : "team-practice-update",
    };
  }
  const isPublishedScript = kind === "scripts" && scriptId;
  if (isPublishedScript) {
    return {
      type: "script_published",
      title: "New practice ready",
      body: label ? `${label} is ready to review.` : "A practice is ready to review.",
      deepLink: `script:${encodeURIComponent(scriptId)}`,
      tag: `script-published-${scriptId}`,
    };
  }
  if (kind === "quizzes") {
    return {
      type: "new_quiz",
      title: "New quiz ready",
      body: label || "New quiz work is ready to start.",
      deepLink: "quiz",
      tag: "team-quiz-update",
    };
  }
  if (["scripts", "diagrams", "clips", "signals"].includes(kind)) {
    const body = kind === "scripts"
      ? (label ? `${label} is ready to review.` : "A practice is ready to review.")
      : (label || "Practice media updated — new diagrams, videos, or signals are ready.");
    return {
      type: "team_update",
      title: "Team practice updated",
      body,
      deepLink: "dashboard",
      tag: "team-practice-update",
    };
  }
  return null;
}

async function notifyPlayersOfTeamUpdate(kind, details = {}) {
  if (!_isStaffNotificationUser()) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  if (details.notify === false) return null;

  const payload = _notificationPayloadForPublish(kind, details);
  if (!payload) return null;

  const key = `${payload.type}|${payload.deepLink}|${payload.body}`;
  const now = Date.now();
  const last = _notifRecentBroadcasts.get(key) || 0;
  if (now - last < NOTIF_BROADCAST_DEDUPE_MS) return null;
  _notifRecentBroadcasts.set(key, now);

  try {
    const res = await fetch("/api/notifications/broadcast", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || "Notification broadcast failed.");
    return data;
  } catch (err) {
    console.warn("[notifications] broadcast skipped", err);
    return null;
  }
}

// ── Deep link handler ─────────────────────────────────────────────────────────

function _discussionPlayMatchesId(play, playId) {
  if (!play || !playId) return false;
  const target = String(playId);
  const decoded = (() => {
    try { return decodeURIComponent(target); } catch (_) { return target; }
  })();
  if (typeof getPlayThreadId === "function" && getPlayThreadId(play) === target) return true;
  if (play._id && (String(play._id) === decoded || encodeURIComponent(play._id) === target)) return true;
  return [play.personnel, play.formation, play.play].map((value) => String(value || "")).join("::") === decoded;
}

function _openReleasedDiscussionPlay(playId) {
  const teamId = getCurrentAuthUser()?.teamId;
  if (!storageManager.hasPlayerReleaseCacheForTeam?.(teamId)) return false;
  const overlay = document.getElementById("playPresentationOverlay");
  if (overlay?.classList.contains("is-open") && _discussionPlayMatchesId(_ppCurrentPlay(), playId)) return true;

  const savedScript = getPlayerPublishedScripts().find((candidate) =>
    Array.isArray(candidate?.plays) && candidate.plays.some((entry) =>
      entry && !entry.isSeparator && _discussionPlayMatchesId(entry, playId),
    ),
  );
  let scriptIndex = -1;
  if (savedScript && loadPublishedPlayerScript(savedScript.id, { skipToast: true })) {
    scriptIndex = script.findIndex((entry) => entry && !entry.isSeparator && _discussionPlayMatchesId(entry, playId));
  }
  if (typeof openPresentationDiscussion !== "function") return false;
  if (scriptIndex >= 0 && typeof openScriptPresentation === "function") {
    if (typeof showTab === "function") showTab("script");
    if (!openScriptPresentation(scriptIndex)) return false;
  } else {
    const play = typeof plays !== "undefined" && Array.isArray(plays)
      ? plays.find((candidate) => _discussionPlayMatchesId(candidate, playId))
      : null;
    if (!play || typeof openPlayPresentation !== "function") return false;
    if (typeof showTab === "function") showTab("playbook");
    if (typeof setPlayPresentationMode === "function") setPlayPresentationMode("player");
    if (!openPlayPresentation([{ play, number: 1 }], 0, "playbook")) return false;
  }
  return _discussionPlayMatchesId(_ppCurrentPlay(), playId);
}

async function _openPlayerDiscussionForPlayId(playId, opts = {}) {
  if (opts.isCurrent?.() === false) return false;
  if (_openReleasedDiscussionPlay(playId)) {
    const opened = openPresentationDiscussion(opts);
    // The current team's cached play sets the presentation context. The exact
    // message still comes from the authenticated thread endpoint. Refresh the
    // practice in parallel without replacing an open presentation.
    if (navigator.onLine !== false) _refreshNotificationRelease().catch(() => {});
    await opened;
    return true;
  }

  if (document.getElementById("playPresentationOverlay")?.classList.contains("is-open")) {
    closePlayPresentation({ preserveDestination: true });
  }
  await _refreshNotificationRelease().catch(() => null);
  if (opts.isCurrent?.() === false || !_openReleasedDiscussionPlay(playId)) return false;
  await openPresentationDiscussion(opts);
  return true;
}

/**
 * Called when a notification deep link targets a play ID. Players reopen the
 * exact published practice and thread; staff retain the richer editor flow.
 */
async function openDiscussionForPlayId(playId, opts = {}) {
  if (!playId) return;
  const generation = ++_discussionRouteGeneration;

  if (_isPlayerNotificationUser()) {
    const isCurrent = () => generation === _discussionRouteGeneration && _isPlayerNotificationUser() && opts.isCurrent?.() !== false;
    if (await _openPlayerDiscussionForPlayId(playId, { ...opts, isCurrent }) || !isCurrent()) return;
    // A practice may have been retired after an alert was delivered. The
    // player's question hub is the useful, non-destructive fallback.
    if (typeof openPlayerPortal === "function") openPlayerPortal();
    if ((opts.postId || opts.onOpen) && typeof showToast === "function") showToast("This play is no longer available.", { type: "info" });
    return;
  }

  if (typeof plays === "undefined" || !Array.isArray(plays)) return;
  const play = plays.find((candidate) => _discussionPlayMatchesId(candidate, playId));
  if (play && typeof openPlayWorkflowPanel === "function") {
    if (typeof showTab === "function") showTab("playbook");
    // Workflow row actions use filtered indices. A message can target a play
    // that the current filters hide, so pass the resolved play as well.
    const matchIndex = typeof filteredPlays !== "undefined" && Array.isArray(filteredPlays) ? filteredPlays.indexOf(play) : -1;
    openPlayWorkflowPanel(matchIndex, { ...opts, play, showDiscussion: true });
  } else if ((opts.postId || opts.onOpen) && typeof showToast === "function") {
    showToast("This play is no longer available.", { type: "info" });
  }
}

// ── Keyboard ──────────────────────────────────────────────────────────────────

initPushDeepLinkRouting();

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && _notifDrawerOpen) closeNotifDrawer();
});
