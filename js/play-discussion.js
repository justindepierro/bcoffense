/**
 * play-discussion.js
 * Discussion feed for the Play Workflow panel.
 *
 * Entry point: renderDiscussionSection(play, containerEl)
 * Called from openPlayWorkflowPanel() in playbook-render.js.
 */

// ── Play ID ────────────────────────────────────────────────────────────────────

/**
 * Returns a stable, URL-safe canonical ID for a play.
 * Uses play._id if present, otherwise derives from key fields.
 */
function getPlayThreadId(play) {
  if (play && play._id) return encodeURIComponent(play._id);
  const key = [
    String(play?.personnel || ""),
    String(play?.formation || ""),
    String(play?.play || ""),
  ].join("::");
  return encodeURIComponent(key);
}

// The discussion API returns D1's stored entities. Decode a single pass before
// rendering as text so a literal entity typed by a player stays literal.
function _discStoredBodyText(value) {
  const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };
  return String(value ?? "").replace(/&(?:amp|lt|gt);/g, (entity) => entities[entity]);
}

// ── Current auth user ───────────────────────────────────────────────────────────
// auth.js exposes window.getCurrentAuthUser(); window.currentAuthUser is never set.
function _discAuthUser() {
  return typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
}

// Rendering can start while auth.js is still validating the secure session.
// Count badges are optional, so wait for a verified identity rather than
// calling a protected endpoint early and creating a noisy 401 in the console.
function _discCanFetchRemote() {
  return Boolean(_discAuthUser());
}

async function _discFetchBatchCounts(playIds) {
  if (!_discCanFetchRemote()) return null;
  const ids = [...new Set((playIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  if (!ids.length) return {};

  // IDs are already path-encoded by getPlayThreadId. Re-encoding them made
  // giant Game Plan requests both incorrect and large enough to trip a Pages
  // 500. Keep each query modest and combine the optional badge results.
  const counts = {};
  const BATCH_SIZE = 40;
  for (let index = 0; index < ids.length; index += BATCH_SIZE) {
    const params = ids.slice(index, index + BATCH_SIZE).join(",");
    const res = await fetch(`/api/threads/batch-counts?plays=${params}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    // A session may expire in another tab. Counts are progressive enhancement,
    // so leave the badges quiet until the next authenticated render.
    if (res.status === 401 || !res.ok) return null;
    const data = await res.json();
    if (data.ok) Object.assign(counts, data.counts || {});
  }
  return counts;
}

function _discIsStaff() {
  const role = _discAuthUser()?.role;
  return role === "coach" || role === "admin" || role === "assistant" || role === "assistant_coach";
}

// ── Relative time ─────────────────────────────────────────────────────────────

function _discRelTime(unixSec) {
  const diff = Math.floor(Date.now() / 1000) - unixSec;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function _discExactTime(unixSec) {
  return new Date(unixSec * 1000).toLocaleString();
}

// ── Avatar / badges ───────────────────────────────────────────────────────────

function _discInitials(name) {
  return String(name || "?").split(" ").slice(0, 2).map((w) => w[0] || "").join("").toUpperCase();
}

const _DISC_ROLE_COLORS = {
  admin: "var(--color-danger)",
  coach: "var(--color-primary)",
  player: "var(--color-success)",
};

// ── Reaction helpers ──────────────────────────────────────────────────────────

const _REACTION_META = {
  thumbs_up: { icon: "thumb-up", label: "Like" },
  thumbs_down: { icon: "mood-confused", label: "Still Confused" },
  heart: { icon: "heart", label: "Love it" },
  football: { icon: "ball-american-football", label: "Great play" },
  gold_medal: { icon: "award", label: "Gold" },
  six: { icon: "number-6", label: "Touchdown" },
  happy: { icon: "mood-smile", label: "Happy" },
  strong: { icon: "barbell", label: "Strong" },
  got_it: { icon: "circle-check", label: "Got it" },
  same_question: { icon: "help-circle", label: "Same question" },
  helpful: { icon: "bulb", label: "Helpful" },
};

const _REACTION_SUMMARY_ORDER = [
  "thumbs_up", "heart", "football", "helpful", "got_it",
  "same_question", "gold_medal", "six", "happy", "strong", "thumbs_down",
];
// Keep the most useful communication choices visible first. The legacy
// celebratory set remains available under More, and existing reactions remain
// readable in the feed.
const _REACTION_QUICK_PICKER_ORDER = [
  "got_it", "helpful", "same_question", "thumbs_up", "football", "thumbs_down",
];
const _REACTION_MORE_PICKER_ORDER = [
  "heart", "gold_medal", "six", "happy", "strong",
];
const _discReactionIntents = new Map();

function _discReactionsHtml(postId, reactions, isQuestion, isReply) {
  const direct = isReply ? ["got_it", "helpful"] : isQuestion ? ["same_question"] : ["football"];
  const reactionMap = {};
  for (const r of (reactions || [])) reactionMap[r.key] = r;

  const active = _REACTION_SUMMARY_ORDER
    .map((key) => ({ key, ...(reactionMap[key] || { count: 0, mine: false }) }))
    .filter((r) => r.count > 0 && !direct.includes(r.key))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  const mineReaction = (reactions || []).find((r) => r.mine);

  const chips = active.map((r) => {
    const meta = _REACTION_META[r.key] || { icon: "help-circle", label: r.key };
    return (
      `<button class="disc-react-chip${r.mine ? " is-mine" : ""}"` +
      ` data-action="toggleDiscReaction" data-arg="${escapeHtml(postId)}::${r.key}"` +
      ` title="${escapeHtml(meta.label)}" aria-label="${escapeHtml(meta.label)} — ${r.count} reaction${r.count === 1 ? "" : "s"}" aria-pressed="${r.mine ? "true" : "false"}">` +
      `${communicationIcon(meta.icon)} <span class="disc-react-count">${r.count}</span></button>`
    );
  }).join("");

  const quick = direct.filter((key) => key !== "same_question").map((key) => {
    const { icon, label } = _REACTION_META[key];
    const count = Number(reactionMap[key]?.count) || 0;
    const mine = mineReaction?.key === key;
    return `<button type="button" class="disc-react-open-btn disc-react-quick${mine ? " is-mine" : ""}"
      data-action="toggleDiscReaction" data-arg="${escapeAttr(postId)}::${key}" aria-pressed="${mine}">
      ${communicationIcon(icon)} ${escapeHtml(label)}${count > 0 ? ` <span class="disc-react-count">${count}</span>` : ""}</button>`;
  }).join("");
  const openBtn = `<button type="button" class="disc-react-open-btn" data-action="openDiscReactionPicker" data-arg="${escapeAttr(postId)}" aria-label="More reactions">${communicationIcon("mood-smile")} React</button>`;
  const seeAllBtn = (reactions || []).some(({ count }) => count > 0)
    ? `<button class="disc-react-see-all" data-action="openDiscReactionBreakdown" data-arg="${escapeHtml(postId)}" title="See who reacted" aria-label="See all reactions">${communicationIcon("dots")}</button>`
    : "";
  const userReactionAttr = mineReaction ? ` data-user-reaction="${escapeHtml(mineReaction.key)}"` : "";
  return `<div class="disc-reactions" role="group" aria-label="Post reactions" data-disc-direct-reactions="${direct.join(" ")}"
    data-disc-reactions="${escapeAttr(JSON.stringify(reactions || []))}"${userReactionAttr}>${quick}${chips}${seeAllBtn}${openBtn}</div>`;
}

// ── Reaction picker ───────────────────────────────────────────────────────────

let _discPickerTrigger = null;
let _discPickerScopeRoot = null;
let _discPickerEscHandler = null;
let _discPickerArrowHandler = null;
let _discReplyTrigger = null;

function _discOverlayHost(trigger) {
  return document.fullscreenElement || trigger?.closest(".app-layer-active") || document.body;
}

function openDiscReactionPicker(postId, el) {
  _discPickerTrigger = el instanceof Element ? el : null;
  _discPickerScopeRoot = _discScopeRoot(_discPickerTrigger);
  if (!_discPickerTrigger) {
    _discPickerTrigger = document.querySelector(`[data-action="openDiscReactionPicker"][data-arg="${CSS.escape(String(postId))}"]`);
    _discPickerScopeRoot = _discScopeRoot(_discPickerTrigger);
  }

  let picker = document.getElementById("discReactionPicker");
  if (!picker) {
    picker = document.createElement("div");
    picker.id = "discReactionPicker";
    picker.className = "disc-reaction-picker";
    picker.setAttribute("role", "dialog");
    picker.setAttribute("aria-label", "Choose a reaction");
  }
  let pickerOverlay = document.getElementById("discReactionPickerOverlay");
  if (!pickerOverlay) {
    pickerOverlay = document.createElement("div");
    pickerOverlay.id = "discReactionPickerOverlay";
    pickerOverlay.className = "disc-reaction-picker-overlay";
    pickerOverlay.addEventListener("click", closeDiscReactionPicker);
  }
  const host = _discOverlayHost(_discPickerTrigger);
  if (picker.parentElement !== host) host.append(pickerOverlay, picker);

  // Find user's current reaction for this post from the reactions bar
  const reactionsEl = _discPostInScope(_discPickerScopeRoot, postId)?.querySelector(".disc-reactions") || null;
  const userReaction = reactionsEl?.dataset?.userReaction || null;
  const direct = (reactionsEl?.dataset.discDirectReactions || "").split(" ");

  const reactionButtons = (keys) => keys.map((key) => {
    const meta = _REACTION_META[key] || { icon: "help-circle", label: key };
    const isMine = key === userReaction;
    return (
      `<button class="disc-picker-btn${isMine ? " is-mine" : ""}" data-action="selectDiscReaction" data-arg="${escapeHtml(postId)}::${key}"` +
      ` title="${escapeHtml(meta.label)}" aria-label="${escapeHtml(meta.label)}"` +
      ` aria-pressed="${isMine ? "true" : "false"}">` +
      `${communicationIcon(meta.icon)}` +
      `<span class="disc-picker-label">${escapeHtml(meta.label)}</span>` +
      `</button>`
    );
  }).join("");
  const quickButtons = reactionButtons(_REACTION_QUICK_PICKER_ORDER.filter((key) => !direct.includes(key)));
  const moreButtons = reactionButtons(_REACTION_MORE_PICKER_ORDER);

  const closeBtn = `<button class="disc-picker-close" data-action="closeDiscReactionPicker" aria-label="Close reaction picker">${communicationIcon("x")}</button>`;
  setInnerHTML(picker,
    `<div class="disc-picker-head"><div><strong>React</strong><span>Choose a quick response</span></div>${closeBtn}</div>` +
    `<div class="disc-picker-grid" role="group" aria-label="Quick reactions">${quickButtons}</div>` +
    `<details class="disc-picker-more">` +
      `<summary>More reactions</summary>` +
      `<div class="disc-picker-grid" role="group" aria-label="More reactions">${moreButtons}</div>` +
    `</details>`);

  // Bottom sheet on very narrow screens; use fixed positioning throughout
  const useBottomSheet = window.innerWidth <= 480;
  picker.classList.toggle("is-bottom-sheet", useBottomSheet);
  picker.setAttribute("aria-modal", useBottomSheet ? "true" : "false");
  picker.setAttribute("aria-hidden", "false");
  pickerOverlay.setAttribute("aria-hidden", useBottomSheet ? "false" : "true");
  pickerOverlay.classList.toggle("visible", useBottomSheet);
  picker.classList.add("visible");
  const more = picker.querySelector(".disc-picker-more");
  more.querySelector("summary").tabIndex = 0;
  const moreGrid = more.querySelector(".disc-picker-grid");
  const focusBtn = picker.querySelector(".disc-picker-btn.is-mine") || picker.querySelector(".disc-picker-btn");
  if (more.contains(focusBtn)) more.open = true;
  const syncMore = () => moreGrid.toggleAttribute("inert", !more.open);
  syncMore();
  more.addEventListener("toggle", syncMore);

  if (typeof openLayer === "function") {
    openLayer(picker, {
      id: "discussion-reaction-picker",
      scrollElement: useBottomSheet ? picker : host,
      initialFocus: focusBtn,
      blocking: useBottomSheet,
      trapFocus: useBottomSheet,
      exclusive: false,
      safeArea: false,
      onEscape: closeDiscReactionPicker,
    });
  } else {
    focusLayerElement(focusBtn);
    if (_discPickerEscHandler) document.removeEventListener("keydown", _discPickerEscHandler);
    _discPickerEscHandler = (e) => { if (e.key === "Escape") { e.stopPropagation(); closeDiscReactionPicker(); } };
    document.addEventListener("keydown", _discPickerEscHandler);
  }

  if (!useBottomSheet && _discPickerTrigger) {
    const rect = _discPickerTrigger.getBoundingClientRect();
    const pickerH = 220;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= pickerH + 10
      ? rect.bottom + 6
      : rect.top - pickerH - 6;
    picker.style.top = `${Math.max(8, top)}px`;
    picker.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 240))}px`;
  } else {
    picker.style.top = "";
    picker.style.left = "";
  }

  // Arrow key navigation (4-column grid)
  if (_discPickerArrowHandler) document.removeEventListener("keydown", _discPickerArrowHandler);
  _discPickerArrowHandler = (e) => {
    if (!picker.contains(e.target)) return;
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    const pickerBtns = getLayerFocusableElements(picker).filter((button) => button.matches(".disc-picker-btn"));
    const idx = pickerBtns.indexOf(document.activeElement);
    if (idx < 0) { pickerBtns[0]?.focus(); return; }
    e.preventDefault();
    let next = idx;
    if (e.key === "ArrowRight") next = (idx + 1) % pickerBtns.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + pickerBtns.length) % pickerBtns.length;
    else if (e.key === "ArrowDown") next = Math.min(idx + 4, pickerBtns.length - 1);
    else if (e.key === "ArrowUp") next = Math.max(idx - 4, 0);
    pickerBtns[next]?.focus();
  };
  document.addEventListener("keydown", _discPickerArrowHandler);
}

function closeDiscReactionPicker() {
  const picker = document.getElementById("discReactionPicker");
  if (typeof closeLayer === "function") {
    closeLayer(picker, { returnFocus: false });
  }
  picker?.classList.remove("visible");
  picker?.classList.remove("is-bottom-sheet");
  picker?.setAttribute("aria-modal", "false");
  picker?.setAttribute("aria-hidden", "true");
  const pickerOverlay = document.getElementById("discReactionPickerOverlay");
  pickerOverlay?.classList.remove("visible");
  pickerOverlay?.setAttribute("aria-hidden", "true");
  if (_discPickerEscHandler) {
    document.removeEventListener("keydown", _discPickerEscHandler);
    _discPickerEscHandler = null;
  }
  if (_discPickerArrowHandler) {
    document.removeEventListener("keydown", _discPickerArrowHandler);
    _discPickerArrowHandler = null;
  }
  // Restore focus to the trigger button that opened the picker
  focusLayerElement(_discPickerTrigger);
  _discPickerTrigger = null;
  _discPickerScopeRoot = null;
}

async function selectDiscReaction(arg, el) {
  const trigger = _discPickerTrigger;
  closeDiscReactionPicker();
  await toggleDiscReaction(arg, trigger || el);
}

// Close picker on outside click
document.addEventListener("click", (e) => {
  const picker = document.getElementById("discReactionPicker");
  if (!picker || !picker.classList.contains("visible")) return;
  if (!picker.contains(e.target) && !e.target.closest("[data-action='openDiscReactionPicker']")) {
    closeDiscReactionPicker();
  }
});

// ── Question state helpers ────────────────────────────────────────────────────

const _Q_STATE_META = {
  open: { label: "Open", icon: "help-circle", cls: "open" },
  answered: { label: "Answered", icon: "circle-check", cls: "answered" },
  resolved: { label: "Resolved", icon: "circle-check", cls: "resolved" },
  reopened: { label: "Reopened", icon: "refresh", cls: "reopened" },
};

const _DISC_Q_CATEGORIES = {
  assignment: "Assignment",
  technique: "Technique",
  front: "Front",
  coverage: "Coverage",
  motion: "Motion",
  protection: "Protection",
  read: "Read",
};

function _discQCategoryBadge(category) {
  if (!category) return "";
  const label = _DISC_Q_CATEGORIES[category] || category;
  return `<span class="disc-q-cat-badge disc-q-cat-badge--${escapeHtml(category)}">${escapeHtml(label)}</span>`;
}

function discToggleQCategory(e) {
  const el = (e && e.target) ? e.target : e;
  const composer = el?.closest(".disc-composer");
  const isQuestion = el?.value === "question";
  const row = composer?.querySelector(".disc-q-category-row");
  if (row) row.hidden = !isQuestion;
  composer?.querySelectorAll(".disc-composer-mode-btn").forEach((button) => {
    const isActive = button.dataset.discType === (isQuestion ? "question" : "comment");
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

/**
 * Switch the root composer between a general comment and a coach question.
 * The native select remains the data source so the existing submit path stays
 * stable; these buttons are the fast, touch-friendly control surface.
 */
function switchDiscComposerType(arg) {
  const el = arguments[1];
  const value = String(arg || "");
  const sep = value.lastIndexOf("::");
  if (sep < 1) return;
  const playId = value.slice(0, sep);
  const type = value.slice(sep + 2) === "question" ? "question" : "comment";
  const scopeRoot = _discResolveScope(el, playId);
  const composer = _discRootComposer(scopeRoot);
  const select = composer?.querySelector(".disc-type-select") || null;
  if (!select) return;
  select.value = type;
  discToggleQCategory(select);
  select.dispatchEvent(new Event("change", { bubbles: true }));
  const textarea = composer?.querySelector("textarea.disc-textarea") || null;
  if (textarea) {
    textarea.placeholder = type === "question"
      ? "What is your question?"
      : "Write a message…";
  }
}

function _discQStateBadge(state) {
  if (!state || state === "open") return "";
  const m = _Q_STATE_META[state] || { label: state, icon: "help-circle", cls: "open" };
  return `<span class="disc-q-state disc-q-state--${m.cls}">${communicationIcon(m.icon)} ${escapeHtml(m.label)}</span>`;
}

function _discRoleBadge(role) {
  if (!role || role === "player") return "";
  const label = { admin: "Admin", coach: "Coach", assistant: "Asst. Coach", assistant_coach: "Asst. Coach" }[role] || String(role);
  return `<span class="disc-role-badge disc-role-badge--${escapeHtml(role)}">${escapeHtml(label)}</span>`;
}

// ── Session helper ────────────────────────────────────────────────────────────

// Compose and post ownership share the authenticated account in the shell.
let _discCurrentUserId = undefined;

async function _discEnsureUserId() {
  if (!_discAuthUser()) await window.whenAuthReady?.();
  _discCurrentUserId = _discAuthUser()?.d1UserId || null;
}

// ── Module state ──────────────────────────────────────────────────────────────

let _discEditState = null;       // { postId, original }
let _discLastPlayId = null;      // for retryDiscussion()
let _discLastPlaySig = null;
let _ppDiscussionRequest = 0;
let _ppDiscussionTrigger = null;
let _discScopeSequence = 0;
// Discussion can be open in more than one surface at once. Keep the latest
// server snapshot in memory for an instant reopen, but always revalidate it.
// This is deliberately session-only: discussion content is authenticated and
// should not be left in persistent browser storage after logout.
const _discThreadCache = new Map();
const _discLoadControllers = new WeakMap();
const _discFocusRequests = new WeakMap();
const _discOutgoing = new Map();
let _discOutgoingLoad = null;
let _discOutgoingRevision = 0;

// A play thread can legitimately be open in the playbook, Game Plan, and the
// swipe drawer at the same time.  Those surfaces used to share document-wide
// IDs, so an action in one surface could silently update the first matching
// copy elsewhere in the DOM.  Keep every interaction rooted in the body that
// rendered it instead of relying on document.getElementById().
function _discEnsureScope(container) {
  if (!container?.dataset) return "";
  if (!container.dataset.discScope) {
    const base = String(container.id || "discussion").replace(/[^a-zA-Z0-9_-]/g, "-");
    container.dataset.discScope = `${base}-${++_discScopeSequence}`;
  }
  return container.dataset.discScope;
}

function _discScopeRoot(el) {
  if (!(el instanceof Element)) return null;
  const root = el.closest("[data-disc-scope]");
  if (root && root.id !== "discReplySheet") return root;
  if (root?.id === "discReplySheet") {
    const sheetScope = root.dataset.discScope;
    return sheetScope
      ? Array.from(document.querySelectorAll("[data-disc-scope]")).find(
        (candidate) => candidate !== root && candidate.dataset.discScope === sheetScope,
      ) || null
      : null;
  }
  const sheetScope = el.closest("#discReplySheet")?.dataset?.discScope;
  return sheetScope
    ? document.querySelector(`[data-disc-scope="${CSS.escape(sheetScope)}"]`)
    : null;
}

function _discPostsRoot(scopeRoot) {
  return scopeRoot?.querySelector("[data-disc-posts]") || null;
}

function _discPostInScope(scopeRoot, postId) {
  if (!scopeRoot || !postId) return null;
  return Array.from(scopeRoot.querySelectorAll(".disc-post[data-post-id]")).find(
    (post) => post.dataset.postId === String(postId),
  ) || null;
}

function _discReplySlotInScope(scopeRoot, postId) {
  return Array.from(scopeRoot?.querySelectorAll("[data-disc-reply-slot]") || []).find(
    (slot) => slot.dataset.discReplySlot === String(postId),
  ) || null;
}

function _discRepliesInScope(scopeRoot, postId) {
  return Array.from(scopeRoot?.querySelectorAll("[data-disc-replies]") || []).find(
    (replies) => replies.dataset.discReplies === String(postId),
  ) || null;
}

function _discRootComposer(scopeRoot) {
  return scopeRoot?.querySelector(".disc-composer[data-disc-root-composer]") || null;
}

function _discCountInScope(scopeRoot) {
  return scopeRoot?.closest(".disc-section")?.querySelector(".disc-count") || null;
}

function _discCacheKey(playId) {
  const user = _discAuthUser();
  return JSON.stringify([user?.teamId, user?.d1UserId || user?.username, user?.role, playId]);
}

function _discInvalidateThreadCache(playId) {
  if (!playId) return;
  _discThreadCache.delete(_discCacheKey(playId));
}

function _discScopePlaySignature(scopeRoot, fallback = "") {
  return String(scopeRoot?.dataset?.discPlaySig || fallback || "");
}

function _discCurrentBodyForPlay(playId) {
  const bodies = Array.from(document.querySelectorAll("[data-disc-scope][data-disc-play-id]"));
  return bodies.find((body) => body.dataset.discPlayId === String(playId)) || null;
}

function _discResolveScope(el, playId = "") {
  return _discScopeRoot(el) || _discCurrentBodyForPlay(playId);
}

// ── Main render ───────────────────────────────────────────────────────────────

/**
 * Render the Discussion section into `container`.
 * Appends a disc-section div and async-populates it.
 */
/**
 * Look up the current player's primary position from the local team roster.
 * Returns a string like "QB" or null if not found / not a player.
 */
function _discGetPlayerPosition() {
  const user = _discAuthUser();
  if (!user || (user.role !== "player")) return null;
  if (typeof storageManager === "undefined" || typeof STORAGE_KEYS === "undefined") return null;
  const roster = storageManager.get(STORAGE_KEYS.TEAM_ROSTER, []);
  if (!Array.isArray(roster)) return null;
  const label = (user.label || user.username || "").toLowerCase();
  const entry = roster.find((p) => p.name && p.name.toLowerCase() === label);
  return entry?.position ? String(entry.position).toUpperCase() : null;
}

async function renderDiscussionSection(play, container, options = {}) {
  if (!play || !container) return;

  const playId = getPlayThreadId(play);
  const playSig = [play.formation, play.play].filter(Boolean).join(" ");
  _discLastPlayId = playId;
  _discLastPlaySig = playSig;

  const section = document.createElement("div");
  section.className = "pb-wf-section disc-section";
  section.dataset.playId = playId;
  section.innerHTML =
    `<div class="pb-wf-s-header">` +
    `<span class="pb-wf-s-icon">${communicationIcon("message-circle")}</span>` +
    `<span class="pb-wf-s-title">Discussion</span>` +
    `<span class="disc-count"></span>` +
    `</div>` +
    `<div class="disc-body"><p class="disc-loading">Loading…</p></div>`;
  container.appendChild(section);

  const body = section.querySelector(".disc-body");
  _discMarkupPlayByScope.set(body, play);
  await _discEnsureUserId();
  return _discLoadBody(playId, playSig, body, options);
}

async function _discLoadBody(playId, playSig, bodyEl, options = {}) {
  if (!bodyEl) return;
  _discEnsureScope(bodyEl);
  const targetPostId = String(options.postId || "");
  if (!options.refresh) {
    if (targetPostId || options.onOpen || options.composeQuestion) _discFocusRequests.set(bodyEl, options);
    else _discFocusRequests.delete(bodyEl);
  }

  // A focused response contains one branch and never replaces the paged feed.
  const cacheKey = _discCacheKey(playId);
  const cached = targetPostId ? null : _discThreadCache.get(cacheKey) || null;
  const sameView = bodyEl.dataset.discPlayId === String(playId) && bodyEl._discView?.targetPostId === targetPostId;
  if (!sameView || !_discPostsRoot(bodyEl)) {
    _discCloseAllReplyComposers(bodyEl);
    bodyEl.dataset.discPlayId = String(playId);
    bodyEl.dataset.discPlaySig = String(playSig || "");
    _discRenderBody(bodyEl, cached?.data || null, playId, playSig, targetPostId);
  }
  if (options.composeQuestion) discAskCoachQuestion(playId, bodyEl);
  if (options.refresh && _discLoadControllers.has(bodyEl)) return;

  // A panel can be destroyed or reused while a request is still in flight.
  // Abort its older request so a slow response can never repaint the wrong play.
  _discLoadControllers.get(bodyEl)?.abort();
  const controller = new AbortController();
  _discLoadControllers.set(bodyEl, controller);

  try {
    const reviewIds = [..._discOutgoing.values()].filter((job) => job.playId === playId && _discAwaitingReview(job))
      .slice(0, 20).map((job) => ["own", job.sentPostId || job.id]);
    const headers = cached?.etag && !reviewIds.length ? { "If-None-Match": cached.etag } : {};
    const targetQuery = targetPostId ? `?post=${encodeURIComponent(targetPostId)}` : "";
    const reviewQuery = reviewIds.length ? `${targetQuery ? "&" : "?"}${new URLSearchParams(reviewIds)}` : "";
    const res = await fetch(`/api/threads/${playId}${targetQuery}${reviewQuery}`, { headers, signal: controller.signal });
    if (controller.signal.aborted || _discLoadControllers.get(bodyEl) !== controller || !bodyEl.isConnected ||
        options.isCurrent?.() === false || _discCacheKey(playId) !== cacheKey) return;
    if (res.status === 304 && cached?.data) {
      _discThreadNotice(bodyEl, "");
      options.onOpen?.();
      return cached.data;
    }
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const data = await res.json();
    if (controller.signal.aborted || !bodyEl.isConnected || options.isCurrent?.() === false ||
        _discCacheKey(playId) !== cacheKey) return;
    if (!data.ok) throw new Error(data.error || "Failed to load");

    if (!targetPostId) {
      _discThreadCache.set(cacheKey, {
        data,
        etag: res.headers.get("ETag") || "",
        receivedAt: Date.now(),
      });
    }
    _discMergeThread(bodyEl, data);
    window.discussionOutbox?.applyReviewStates?.(playId, data.ownPostStates).catch(() => {});
    if (targetPostId && !options.refresh) {
      const post = _discPostInScope(bodyEl, targetPostId);
      if (post) {
        _discHighlightPost(post);
        options.onOpen?.();
        if (options.replyTo) {
          const reply = _discPostInScope(bodyEl, options.replyTo)?.querySelector(".disc-reply-btn");
          if (reply) openDiscReplyComposer(reply.dataset.arg, reply);
        }
      } else {
        const status = bodyEl.querySelector("[data-disc-thread-status]");
        if (status) {
          status.focus({ preventScroll: true });
          scrollElementWithinPanel(status, { block: "nearest" });
        }
      }
    } else {
      options.onOpen?.();
    }
    return data;
  } catch (err) {
    if (err?.name === "AbortError" || controller.signal.aborted || !bodyEl.isConnected ||
        _discCacheKey(playId) !== cacheKey || options.isCurrent?.() === false) return;
    _discThreadNotice(bodyEl, cached?.data ? "Can’t refresh discussion right now." : "Can’t load messages right now.", true);
    return cached?.data;
  } finally {
    if (_discLoadControllers.get(bodyEl) === controller) _discLoadControllers.delete(bodyEl);
  }
}

function _discRenderBody(container, data, playId, playSig, targetPostId = "") {
  _discEnsureScope(container);
  const isPresentationDrawer = container.id === "ppDiscDrawerBody";
  container.classList.toggle("pp-discussion-body", isPresentationDrawer);
  container._discView = { targetPostId, latestIds: new Set(), loaded: false, loadedEarlier: false };
  const isStaff = _discIsStaff();
  const canModerate = typeof canModerateDiscussions === "function" && canModerateDiscussions();

  // Coach moderation queue banner
  const modBanner = canModerate
    ? `<div class="disc-mod-banner" data-disc-mod-banner style="display:none">` +
    `<span class="disc-mod-badge" data-disc-mod-count></span>` +
    `<button class="btn btn-xs" data-action="openDiscModerationQueue">Review</button>` +
    `</div>`
    : "";

  const fullDiscussion = targetPostId
    ? `<button type="button" class="btn btn-xs disc-full-discussion" data-action="retryDiscussion" data-arg="full">Show full discussion</button>`
    : "";
  const filterBar = !targetPostId
    ? `<div class="disc-filter-bar" role="group" aria-label="Filter discussion" hidden>` +
    `<button class="disc-filter-btn active" data-action="setDiscFilter" data-arg="all::${escapeHtml(playId)}" aria-pressed="true">All</button>` +
    `<button class="disc-filter-btn" data-action="setDiscFilter" data-arg="comment::${escapeHtml(playId)}" aria-pressed="false">${communicationIcon("message-circle")} Comments</button>` +
    `<button class="disc-filter-btn" data-action="setDiscFilter" data-arg="question::${escapeHtml(playId)}" aria-pressed="false">${communicationIcon("help-circle")} Questions</button>` +
    `</div>`
    : "";

  const monitoringNotice = !isStaff
    ? `<p class="disc-monitoring-notice" role="note">Coaches review team messages. A message can be held or removed.</p>`
    : "";

  container.innerHTML = modBanner +
    fullDiscussion +
    filterBar +
    `<div class="disc-thread-status" data-disc-thread-status role="status" tabindex="-1">` +
      `<span data-disc-thread-status-text>Loading messages…</span><button type="button" class="btn btn-xs" data-action="retryDiscussion" hidden>Retry</button></div>` +
    `<div class="disc-posts" data-disc-posts role="feed" aria-label="Discussion thread" tabindex="-1">` +
      `<button type="button" class="btn btn-xs disc-load-more" data-action="loadMoreDiscussion" data-play-id="${escapeAttr(playId)}" hidden>Earlier messages</button></div>` +
    `<div class="disc-compose-area" data-disc-compose-area${targetPostId ? " hidden" : ""}>` +
      (_discAuthUser() ? _discComposerHtml(playId, playSig, null, container.dataset.discPeriodName) : "") +
      `<p class="disc-locked" data-disc-locked hidden>${communicationIcon("lock")} This discussion is closed to posting.</p>${monitoringNotice}</div>` +
    (isStaff ? `<div class="disc-thread-controls" data-disc-thread-controls hidden><button class="btn btn-xs disc-lock-btn" data-action="toggleDiscThreadLock"></button></div>` : "");
  _discWireTextDraft(_discRootComposer(container), playId);
  _discRefreshOutgoing(container);
  _discWireComposerAttachments(container);
  if (data) _discMergeThread(container, data);
  if (canModerate) _discCheckModerationQueue();
}

function _discThreadNotice(bodyEl, message, retry = false) {
  const notice = bodyEl.querySelector("[data-disc-thread-status]");
  if (!notice) return;
  notice.querySelector("[data-disc-thread-status-text]").textContent = message;
  notice.querySelector("button").hidden = !retry;
  notice.hidden = !message;
}

function _discOrderPosts(aTime, aId, bTime, bId) {
  return (Number(aTime) || 0) - (Number(bTime) || 0) || (aId < bId ? -1 : Number(aId > bId));
}

function _discPlacePost(list, node) {
  const next = Array.from(list.children).find((item) => item.dataset.discClientPost ||
    (item.dataset.postId && _discOrderPosts(item.dataset.createdAt, item.dataset.postId,
      node.dataset.createdAt, node.dataset.postId) > 0) || item.classList.contains("disc-load-replies"));
  list.insertBefore(node, next || null);
}

function _discMergePost(bodyEl, list, post, isReply = false) {
  const signature = JSON.stringify({ ...post, replies: undefined, replyCount: undefined });
  const previous = _discPostInScope(bodyEl, post.id);
  const pending = _discSenderRow(bodyEl, post.id);
  let node = previous;
  if (!node || node._discSignature !== signature) {
    const template = document.createElement("template");
    // Replies are merged below so opening a page preserves manually expanded history.
    template.innerHTML = _discPostHtml({ ...post, replies: [], replyCount: 0 }, bodyEl.dataset.discPlayId, isReply);
    const updated = template.content.firstElementChild;
    if (!node) {
      node = updated;
      if (pending?.parentElement === list) pending.replaceWith(node);
      else _discPlacePost(list, node);
      node._discSignature = signature;
    } else {
      const content = node.querySelector(":scope > .disc-post-content");
      // A refresh must not close an editor, remove focus, or overwrite a reaction in flight.
      if (!content?.contains(document.activeElement) && !content?.querySelector(".disc-edit-textarea") &&
          !_discReactionIntents.has(post.id)) {
        content?.replaceWith(updated.querySelector(".disc-post-content"));
        node.className = updated.className;
        for (const { name, value } of updated.attributes) {
          if (name.startsWith("data-")) node.setAttribute(name, value);
        }
        node._discSignature = signature;
      }
    }
  }
  pending?.remove();
  if (isReply || !node || (!post.replies?.length && !post.replyCount && !_discRepliesInScope(bodyEl, post.id))) return node;
  const replies = _discEnsureReplyList(bodyEl, post.id);
  if (!replies) return node;
  const previewIds = new Set((post.replies || []).map((reply) => reply.id));
  for (const id of node._discPreviewIds || []) {
    if (!previewIds.has(id)) {
      const reply = _discPostInScope(bodyEl, id);
      if (reply?.parentElement === replies) {
        if (reply.contains(document.activeElement)) _discPostsRoot(bodyEl)?.focus({ preventScroll: true });
        reply.remove();
      }
    }
  }
  node._discPreviewIds = previewIds;
  for (const reply of post.replies || []) _discMergePost(bodyEl, replies, reply, true);
  const canonical = Array.from(replies.children).filter((row) => row.dataset.postId);
  const retained = Math.max(0, (post.replyCount || 0) - canonical.length);
  let more = replies.querySelector(":scope > .disc-load-replies");
  if (!retained && !more?.disabled) more?.remove();
  else if (retained && !more?.disabled) {
    if (!more) {
      more = document.createElement("button");
      more.className = "btn btn-xs disc-load-replies";
      more.type = "button";
      more.dataset.action = "loadMoreDiscReplies";
      more.dataset.arg = post.id;
      replies.appendChild(more);
    }
    if (!more.dataset.cursor) more.dataset.cursor = post.replies?.at(-1)?.id || "";
    more.textContent = `View ${retained} more ${retained === 1 ? "reply" : "replies"}…`;
  }
  return node;
}

function _discSetThreadLockButton(button, playId, locked) {
  const label = locked ? "Unlock discussion" : "Lock discussion";
  button.innerHTML = `${communicationIcon(locked ? "lock-open" : "lock")} ${label}`;
  button.setAttribute("aria-label", label);
  button.dataset.arg = `${playId}::${locked ? "0" : "1"}`;
}

function _discMergeThread(bodyEl, data) {
  const view = bodyEl._discView;
  const list = _discPostsRoot(bodyEl);
  if (!view || !list) return;
  const posts = Array.isArray(data.posts) ? data.posts : [];
  const currentIds = new Set(posts.map((post) => post.id));
  const stickToEnd = !view.loaded || list.scrollHeight - list.clientHeight - list.scrollTop <= 32;
  const first = posts[0];
  let focusRemoved = false;
  for (const id of view.latestIds) {
    if (currentIds.has(id)) continue;
    const node = _discPostInScope(bodyEl, id);
    if (node &&
        (view.targetPostId || !data.hasMore || (first && _discOrderPosts(node.dataset.createdAt, id, first.createdAt, first.id) >= 0))) {
      focusRemoved ||= node.contains(document.activeElement);
      node.remove();
    }
  }
  for (const post of posts) _discMergePost(bodyEl, list, post);
  for (const job of _discOutgoing.values()) _discPaintSenderRow(bodyEl, job);
  view.latestIds = currentIds;
  view.loaded = true;

  const controls = bodyEl.querySelector("[data-disc-thread-controls]");
  if (controls) {
    controls.hidden = !data.thread;
    _discSetThreadLockButton(controls.querySelector("button"), bodyEl.dataset.discPlayId, data.thread?.locked);
  }
  const blocked = data.thread?.enabled === false || (data.thread?.locked && !_discIsStaff());
  bodyEl.dataset.discPostingLocked = blocked ? "true" : "false";
  const composer = _discRootComposer(bodyEl);
  if (composer) composer.hidden = blocked;
  bodyEl.querySelector("[data-disc-compose-area]").hidden = Boolean(view.targetPostId && !blocked);
  bodyEl.querySelector("[data-disc-locked]").hidden = !blocked;
  bodyEl.querySelectorAll(".disc-reply-btn").forEach((button) => { button.hidden = Boolean(blocked); });
  const count = _discCountInScope(bodyEl);
  if (count) count.textContent = data.thread ? String(data.thread.total) : "";
  const missingTarget = view.targetPostId && !_discPostInScope(bodyEl, view.targetPostId);
  _discThreadNotice(bodyEl, missingTarget ? "This message is no longer available." : "");

  const sheet = document.getElementById("discReplySheet");
  if (sheet?.dataset.discScope === bodyEl.dataset.discScope && !_discPostInScope(bodyEl, sheet.dataset.parentPostId)) {
    focusRemoved ||= sheet.contains(document.activeElement);
    _discCloseAllReplyComposers(bodyEl);
  }
  if (focusRemoved) {
    const focus = missingTarget ? bodyEl.querySelector("[data-disc-thread-status]") : list;
    focus?.focus({ preventScroll: true });
  }

  const hasPosts = Boolean(list.querySelector(".disc-post"));
  const empty = list.querySelector(".disc-empty:not(.disc-filter-empty)");
  if (hasPosts) empty?.remove();
  else if (!empty && !view.targetPostId) list.insertAdjacentHTML("beforeend", '<p class="disc-empty">No messages yet.</p>');
  const earlier = list.querySelector(".disc-load-more");
  if (!view.loadedEarlier && earlier && !earlier.disabled) {
    earlier.dataset.cursor = data.beforeCursor || first?.id || "";
    earlier.hidden = !data.hasMore || !earlier.dataset.cursor;
  }
  const filter = bodyEl.querySelector(".disc-filter-bar");
  if (filter) filter.hidden = !hasPosts;
  const active = filter?.querySelector(".disc-filter-btn.active");
  if (active && !active.dataset.arg.startsWith("all::")) {
    setDiscFilter(active.dataset.arg, active);
    const category = bodyEl.querySelector(".disc-q-cat-btn.active");
    if (category) setDiscQCategory(category.dataset.arg, category);
  }
  if (stickToEnd && !view.targetPostId) list.scrollTop = list.scrollHeight;
}

function _discAttachmentsHtml(attachments) {
  if (!attachments || attachments.length === 0) return "";
  const items = attachments.map((a) => {
    const src = `/api/attachments/${encodeURIComponent(a.id)}`;
    const caption = a.caption ? `<span class="disc-attachment-caption">${escapeHtml(a.caption)}</span>` : "";
    const badge = a.type === "markup"
      ? `<span class="disc-attachment-badge disc-attachment-badge--markup">${communicationIcon("pencil")} Play Markup</span>`
      : `<span class="disc-attachment-badge disc-attachment-badge--image">${communicationIcon("paperclip")} Image</span>`;
    return (
      `<div class="disc-attachment-item">` +
      badge +
      `<button type="button" class="disc-attachment-trigger" aria-label="${escapeHtml(a.caption ? `Open attachment: ${a.caption}` : "Open attachment")}"` +
      ` data-action="openDiscAttachmentViewer" data-arg="${escapeHtml(a.id)}::${escapeHtml(a.caption || "")}">` +
      `<img class="disc-attachment-thumb" src="${src}" alt="${a.caption ? escapeHtml(a.caption) : "Attachment"}"` +
      ` loading="lazy"></button>` +
      caption +
      `</div>`
    );
  }).join("");
  return `<div class="disc-attachments">${items}</div>`;
}

function _discPostHtml(p, playId, isReply = false, justSent = false) {
  const mine = p.authorId === _discCurrentUserId;
  const isStaff = _discIsStaff();
  const canAct = mine || isStaff;
  const isQuestion = p.postType === "question";
  const isResolved = p.questionState === "resolved" || p.questionState === "answered";
  const isOfficial = p.isOfficial === true;

  // Player can request reopen on their own resolved question
  const canReopen = isQuestion && mine && !isStaff && isResolved;
  const reopenBtn = canReopen
    ? `<button class="disc-action-btn" data-action="resolveDiscPost" data-arg="${escapeHtml(p.id)}::reopened" title="Request reopen">${communicationIcon("refresh")} Reopen</button>`
    : "";

  const canReply = !isReply || (p.depth || 1) < 2;
  const replyBtn = canReply
    ? `<button class="disc-reply-btn" data-action="openDiscReplyComposer" data-arg="${escapeHtml(p.id)}::${escapeHtml(playId)}" title="Reply to ${escapeHtml(p.authorName)}">${communicationIcon("arrow-back-up")} Reply</button>`
    : "";

  const editBtn = canAct
    ? `<button class="disc-action-btn" data-action="startEditPost" data-arg="${escapeHtml(p.id)}" title="Edit" aria-label="Edit">${communicationIcon("pencil")}</button>`
    : "";
  const deleteBtn = canAct
    ? `<button class="disc-action-btn disc-action-btn--danger" data-action="deleteDiscPost" data-arg="${escapeHtml(p.id)}" data-play-id="${escapeHtml(playId)}" title="Delete" aria-label="Delete">${communicationIcon("trash")}</button>`
    : "";

  const resolveBtn = (isStaff && isQuestion)
    ? (isResolved
      ? `<button class="disc-action-btn" data-action="resolveDiscPost" data-arg="${escapeHtml(p.id)}::reopened" title="Reopen">${communicationIcon("refresh")} Reopen</button>`
      : `<button class="disc-action-btn disc-action-btn--resolve" data-action="resolveDiscPost" data-arg="${escapeHtml(p.id)}::resolved" title="Resolve">${communicationIcon("circle-check")} Resolve</button>`)
    : "";

  const copyLinkBtn = isQuestion
    ? `<button class="disc-action-btn" data-action="discCopyQuestionLink" data-arg="${escapeHtml(p.id)}" title="Copy link to this question">${communicationIcon("link")} Copy Link</button>`
    : "";

  // Coach-only: pin a reply as the official answer
  const pinBtn = (isStaff && isReply)
    ? `<button class="disc-action-btn disc-action-btn--pin${isOfficial ? " is-official" : ""}"
        data-action="markDiscPostOfficial" data-arg="${escapeHtml(p.id)}::${escapeHtml(playId)}"
        title="${isOfficial ? "Unpin official answer" : "Mark as official answer"}">
        ${communicationIcon("pin")} ${isOfficial ? "Unpin" : "Official"}</button>`
    : "";

  // Moderation — held posts show a neutral placeholder to non-authors
  const isMine = p.authorId === _discCurrentUserId;
  const bodyText = _discStoredBodyText(p.body);
  const bodyContent = (p.moderationStatus === "pending_review" && !isStaff && !isMine)
    ? `<em class="disc-mod-placeholder">This post is under review.</em>`
    : escapeHtml(bodyText);

  const qStateBadge = isQuestion ? _discQStateBadge(p.questionState) : "";
  const qCatBadge = isQuestion ? _discQCategoryBadge(p.questionCategory) : "";
  const typeIcon = isQuestion ? `<span class="disc-type-icon">${communicationIcon("help-circle")}<span class="sr-only">Question</span></span>` : "";
  const coachHighlight = (p.authorRole === "coach" || p.authorRole === "admin" || p.authorRole === "assistant" || p.authorRole === "assistant_coach") ? " disc-post--coach" : "";

  // ── Prominent "I Have This Question Too" button for question root posts ──
  const sameQReaction = (isQuestion && !isReply)
    ? (p.reactions || []).find((r) => r.key === "same_question")
    : null;
  const sameQCount = sameQReaction?.count || 0;
  const userHasSameQ = sameQReaction?.mine || false;
  const sameQBtn = (isQuestion && !isReply)
    ? `<button class="disc-same-q-btn${userHasSameQ ? " is-mine" : ""}"` +
    ` data-action="toggleDiscReaction" data-arg="${escapeHtml(p.id)}::same_question"` +
    ` aria-pressed="${userHasSameQ ? "true" : "false"}" title="I have this question too">` +
    `${communicationIcon("help-circle")} Same question${sameQCount > 1 ? ` <span class="disc-same-q-count">· ${sameQCount}</span>` : ""}` +
    `</button>`
    : "";
  const canRewardDiscussion = isStaff && p.authorRole === "player" && !String(p.id || "").startsWith("opt-");
  const discussionRewardBtn = canRewardDiscussion && isQuestion && !isReply
    ? `<button class="disc-reward-btn" data-action="coachStageDiscussionReward" data-arg="${escapeHtml(p.id)}::question" title="Stage question points for approval">${communicationIcon("trophy")} Question +</button>`
    : canRewardDiscussion && isReply
      ? `<button class="disc-reward-btn" data-action="coachStageDiscussionReward" data-arg="${escapeHtml(p.id)}::answer" title="Stage answer points for approval">${communicationIcon("trophy")} Answer +</button>`
      : "";

  // ── Actions: Reply always visible; edit/delete/moderate in ⋯ more menu ──
  const inlineActions = replyBtn + sameQBtn + discussionRewardBtn;
  const moreItems = [resolveBtn, reopenBtn, pinBtn, copyLinkBtn, editBtn, deleteBtn].filter(Boolean).join("");
  const moreMenu = moreItems
    ? `<details class="disc-more-wrap">` +
    `<summary class="disc-more-btn" title="More options" aria-label="More options">${communicationIcon("dots")}</summary>` +
    `<div class="disc-more-menu">${moreItems}</div></details>`
    : "";
  const actionsHtml = (inlineActions || moreMenu)
    ? `<div class="disc-post-actions">${inlineActions}${moreMenu}</div>`
    : "";

  // Render inline replies
  const replies = p.replies || [];
  const replyCount = p.replyCount || 0;
  const shownCount = replies.length;
  const hiddenCount = replyCount - shownCount;

  const repliesHtml = replies.length
    ? `<div class="disc-replies" data-disc-replies="${escapeHtml(p.id)}">` +
    replies.map((r) => _discPostHtml(r, playId, true)).join("") +
    (hiddenCount > 0
      ? `<button class="btn btn-xs disc-load-replies" data-action="loadMoreDiscReplies"` +
      ` data-arg="${escapeHtml(p.id)}" data-cursor="${escapeHtml(replies[replies.length - 1]?.id || "")}">` +
      `View ${hiddenCount} more repl${hiddenCount === 1 ? "y" : "ies"}…</button>`
      : "") +
    `</div>`
    : (replyCount > 0
      ? `<div class="disc-replies" data-disc-replies="${escapeHtml(p.id)}">` +
      `<button class="btn btn-xs disc-load-replies" data-action="loadMoreDiscReplies"` +
      ` data-arg="${escapeHtml(p.id)}" data-cursor="">` +
      `View ${replyCount} repl${replyCount === 1 ? "y" : "ies"}…</button>` +
      `</div>`
      : "");

  // Inline reply composer placeholder (rendered on demand)
  const replyComposerPlaceholder = canReply
    ? `<div class="disc-reply-composer-slot" data-disc-reply-slot="${escapeHtml(p.id)}"></div>`
    : "";

  return (
    `<div class="disc-post${isResolved ? " disc-post--resolved" : ""}${isOfficial ? " disc-post--official" : ""}${coachHighlight}${isReply ? " disc-post--reply" : ""}"` +
    ` data-post-id="${escapeHtml(p.id)}"` +
    ` data-created-at="${Number(p.createdAt) || 0}"` +
    ` data-post-type="${escapeHtml(p.postType || "comment")}"` +
    (p.questionCategory ? ` data-q-category="${escapeHtml(p.questionCategory)}"` : "") +
    ` data-is-official="${isOfficial ? "1" : "0"}"` +
    ` role="article"` +
    ` data-author-name="${escapeHtml(p.authorName)}" data-author-role="${escapeHtml(p.authorRole || "")}" data-body-text="${escapeHtml(bodyText.slice(0, 120))}">` +
    `<div class="disc-post-avatar" style="background:${_DISC_ROLE_COLORS[p.authorRole] || "var(--color-text-muted)"}" aria-hidden="true">${escapeHtml(_discInitials(p.authorName))}</div>` +
    `<div class="disc-post-content">` +
    (isOfficial ? `<div class="disc-official-badge">${communicationIcon("star")} Official Answer</div>` : "") +
    `<div class="disc-post-meta">` +
    `<span class="disc-author">${escapeHtml(p.authorName)}</span>` +
    _discRoleBadge(p.authorRole) +
    (p.authorPosition ? `<span class="disc-author-pos">${escapeHtml(p.authorPosition)}</span>` : "") +
    typeIcon + qStateBadge + qCatBadge +
    `<span class="disc-time" title="${escapeHtml(_discExactTime(p.createdAt))}">${escapeHtml(_discRelTime(p.createdAt))}</span>` +
    (justSent ? `<span class="disc-sent-check" role="status">${communicationIcon("check")}<span class="sr-only">Message sent</span></span>` : "") +
    (p.editedAt ? `<span class="disc-edited">(edited)</span>` : "") +
    (p.sourceContext ? `<span class="disc-post-ctx">${escapeHtml(p.sourceContext)}</span>` : "") +
    `</div>` +
    `<div class="disc-post-body">${bodyContent}</div>` +
    _discAttachmentsHtml(p.attachments) +
    `<div class="disc-post-footer">` +
    _discReactionsHtml(p.id, p.reactions, isQuestion, isReply) +
    actionsHtml +
    `</div>` +
    `</div>` +
    replyComposerPlaceholder +
    repliesHtml +
    `</div>`
  );
}

function setDiscFilter(arg, el) {
  const sep = String(arg || "").indexOf("::");
  if (sep < 0) return;
  const filter = arg.slice(0, sep);
  const playId = arg.slice(sep + 2);

  const container = _discScopeRoot(el) || null;
  const postsEl = _discPostsRoot(container);

  // Update main filter button states
  const filterBar = container?.querySelector(".disc-filter-bar");
  if (filterBar) {
    filterBar.querySelectorAll(".disc-filter-btn").forEach((btn) => {
      const btnFilter = (btn.dataset.arg || "").split("::")[0];
      const isActive = btnFilter === filter;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  }

  if (!postsEl) return;

  // Show/hide sub-category bar for Questions
  const existingQBar = container?.querySelector(".disc-q-cat-filter-bar");
  if (filter === "question") {
    if (!existingQBar) {
      const qBar = document.createElement("div");
      qBar.className = "disc-q-cat-filter-bar";
      qBar.setAttribute("role", "group");
      qBar.setAttribute("aria-label", "Filter by category");
      const categories = [
        { id: "all", label: "All" },
        { id: "assignment", label: "Assignment" },
        { id: "technique", label: "Technique" },
        { id: "front", label: "Front" },
        { id: "coverage", label: "Coverage" },
        { id: "motion", label: "Motion" },
        { id: "protection", label: "Protection" },
        { id: "read", label: "Read" },
      ];
      setInnerHTML(qBar, categories.map((c) =>
        `<button class="disc-q-cat-btn${c.id === "all" ? " active" : ""}" ` +
        `data-action="setDiscQCategory" data-arg="${escapeHtml(c.id)}::${escapeHtml(playId)}" ` +
        `aria-pressed="${c.id === "all" ? "true" : "false"}">${escapeHtml(c.label)}</button>`,
      ).join(""));
      filterBar?.insertAdjacentElement("afterend", qBar) || postsEl.insertAdjacentElement("beforebegin", qBar);
    }
  } else {
    // Remove sub-bar and clear any category-based hiding
    existingQBar?.remove();
    postsEl.querySelectorAll(".disc-post--q-cat-hidden").forEach((p) => p.classList.remove("disc-post--q-cat-hidden"));
  }

  // Show/hide top-level posts and their associated reply areas
  postsEl.querySelectorAll(".disc-post:not(.disc-post--reply)").forEach((post) => {
    const postType = post.dataset.postType || "comment";
    const show = filter === "all" || filter === postType;
    post.hidden = !show;
    const pid = post.dataset.postId || "";
    if (pid) {
      const replySlot = _discReplySlotInScope(container, pid);
      const replies = _discRepliesInScope(container, pid);
      if (replySlot) replySlot.hidden = !show;
      if (replies) replies.hidden = !show;
    }
  });

  // Show "no results" message when all posts are filtered out
  let emptyMsg = postsEl.querySelector(".disc-filter-empty");
  const anyVisible = !postsEl.querySelector(".disc-post:not(.disc-post--reply):not([hidden])");
  if (anyVisible && postsEl.querySelector(".disc-post:not(.disc-post--reply)")) {
    if (!emptyMsg) {
      emptyMsg = document.createElement("p");
      emptyMsg.className = "disc-empty disc-filter-empty";
      postsEl.appendChild(emptyMsg);
    }
    emptyMsg.textContent = filter === "question" ? "No questions in this thread yet." : "No comments in this thread yet.";
  } else {
    emptyMsg?.remove();
  }
}

function setDiscQCategory(arg, el) {
  const sep = String(arg || "").indexOf("::");
  if (sep < 0) return;
  const cat = arg.slice(0, sep);
  const playId = arg.slice(sep + 2);

  const container = _discScopeRoot(el) || null;
  const postsEl = _discPostsRoot(container);
  const qBar = container?.querySelector(".disc-q-cat-filter-bar");
  if (qBar) {
    qBar.querySelectorAll(".disc-q-cat-btn").forEach((btn) => {
      const btnCat = (btn.dataset.arg || "").split("::")[0];
      const isActive = btnCat === cat;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  }
  if (!postsEl) return;
  postsEl.querySelectorAll(".disc-post:not(.disc-post--reply)[data-post-type='question']").forEach((post) => {
    const postCat = post.dataset.qCategory || "";
    post.classList.toggle("disc-post--q-cat-hidden", cat !== "all" && postCat !== cat);
  });
}

function _discPhoneKeyboardSend() {
  return window.matchMedia("(max-width: 600px) and (pointer: coarse)").matches;
}

function _discComposerContextHtml(periodName) {
  const playerPos = _discGetPlayerPosition();
  const gw = (typeof getGameWeek === "function") ? getGameWeek() : null;
  const opponentCtx = gw?.opponentName ? ` · vs ${escapeHtml(gw.opponentName)}` : "";
  const periodCtx = periodName ? ` · ${escapeHtml(periodName)}` : "";
  return playerPos || opponentCtx || periodCtx
    ? `<p class="disc-position-ctx" aria-label="Question context">` +
    (playerPos ? `Asking as: <strong>${escapeHtml(playerPos)}</strong>` : "Asking") +
    periodCtx + opponentCtx +
    `</p>`
    : "";
}

function _discComposerHtml(playId, playSig, parentPostId = null, periodName) {
  const isReply = !!parentPostId;
  const placeholder = isReply ? "Write a reply…" : "Write a message…";
  const phoneKeyboard = _discPhoneKeyboardSend();
  const isStaff = _discIsStaff();
  const posCtx = !isReply ? _discComposerContextHtml(periodName) : "";
  // Clarification reply type for staff (lets coaches add context without marking question answered)
  const clarifySelect = isReply && isStaff
    ? `<select class="disc-type-select disc-type-select--reply" aria-label="Reply type">` +
    `<option value="comment">Reply</option>` +
    `<option value="coach_clarification">Clarification</option>` +
    `</select>`
    : "";
  const rootComposerMode = !isReply
    ? `<div class="disc-composer-mode" role="group" aria-label="Choose message type">` +
      `<button type="button" class="disc-composer-mode-btn is-active" data-action="switchDiscComposerType"` +
      ` data-arg="${escapeHtml(playId)}::comment" data-disc-type="comment" aria-pressed="true">${communicationIcon("message-circle")} Comment</button>` +
      `<button type="button" class="disc-composer-mode-btn" data-action="switchDiscComposerType"` +
      ` data-arg="${escapeHtml(playId)}::question" data-disc-type="question" aria-pressed="false">${communicationIcon("help-circle")} Ask question</button>` +
      `</div>`
    : "";
  const typeSelect = isReply ? clarifySelect :
    `<select class="disc-type-select disc-type-select--native" aria-hidden="true" tabindex="-1"
      data-onchange="discToggleQCategory" data-pass="event">` +
    `<option value="comment">Comment</option>` +
    `<option value="question">Question</option>` +
    `</select>`;
  const questionCategory = !isReply
    ? `<div class="disc-q-category-row" hidden>` +
    `<span class="disc-q-category-label">Question topic</span>` +
    `<select class="disc-cat-select" aria-label="Question category">` +
    `<option value="">General</option>` +
    `<option value="assignment">Assignment</option>` +
    `<option value="technique">Technique</option>` +
    `<option value="front">Front</option>` +
    `<option value="coverage">Coverage</option>` +
    `<option value="motion">Motion</option>` +
    `<option value="protection">Protection</option>` +
    `<option value="read">Read</option>` +
    `</select></div>`
    : "";
  const audience = isStaff ? "" : `<p class="disc-position-ctx">Teammates and coaches can see approved messages on this play.</p>`;

  // Coach-only attachment buttons (hidden input + markup overlay trigger)
  const attachBtns = isStaff
    ? `<div class="disc-composer-attach-row">` +
    `<button class="btn btn-xs disc-attach-btn" data-action="discOpenMarkup"` +
    ` data-play-id="${escapeHtml(playId)}" title="Annotate play diagram">` +
    `${communicationIcon("pencil")} Mark Up Play</button>` +
    `<button type="button" class="btn btn-xs disc-attach-btn" data-action="triggerClick" data-disc-image-picker aria-label="Attach image" title="Attach image">` +
    `${communicationIcon("paperclip")} Image</button>` +
    `<input type="file" accept="image/jpeg,image/png,image/webp" class="disc-img-file-input"` +
    ` data-play-id="${escapeHtml(playId)}" hidden>` +
    `<div class="disc-pending-attachment" data-disc-pending-attachment style="display:none">` +
    `<img class="disc-pending-thumb" alt="Pending attachment" src="">` +
    `<span class="disc-upload-spinner" aria-hidden="true"></span>` +
    `<span class="disc-attachment-status" data-disc-attachment-status role="status"></span>` +
    `<button class="btn btn-xs disc-upload-retry-btn"` +
    ` style="display:none" data-action="discRetryAttachmentUpload">${communicationIcon("refresh")} Retry</button>` +
    `<button class="btn btn-xs disc-remove-attach-btn" data-action="discRemovePendingAttachment" aria-label="Remove attachment">${communicationIcon("x")}</button>` +
    `</div>` +
    `</div>`
    : "";

  return (
    `<div class="disc-composer${isReply ? " disc-composer--reply" : ""}"${isReply ? "" : " data-disc-root-composer"}>${posCtx}` +
    attachBtns +
    rootComposerMode +
    typeSelect +
    questionCategory +
    audience +
    `<textarea class="disc-textarea"` +
    ` placeholder="${escapeHtml(placeholder)}" rows="2" maxlength="2000" aria-label="${escapeHtml(placeholder)}"` +
    (phoneKeyboard ? ` enterkeyhint="send"` : "") + `></textarea>` +
    `<div class="disc-composer-actions">` +
    (phoneKeyboard ? '<button type="button" class="btn btn-xs btn-ghost disc-composer-newline" data-action="discInsertComposerLineBreak">New line</button>' : "") +
    `<span class="disc-char-count"><span data-disc-char-count>0 / 2000</span>` +
    `<span class="disc-composer-receipt" data-disc-composer-receipt role="status"></span></span>` +
    (isReply
      ? `<button class="btn btn-xs" data-action="closeDiscReplyComposer" data-arg="${escapeHtml(parentPostId)}">Cancel</button>` +
      `<button class="btn btn-xs btn-primary" data-action="submitDiscReply"` +
      ` data-post-id="${escapeHtml(parentPostId)}" data-play-id="${escapeHtml(playId)}" data-play-sig="${escapeHtml(playSig)}">${communicationIcon("send")} <span data-disc-submit-label>Reply</span></button>`
      : `<button class="btn btn-sm btn-primary" data-action="submitDiscPost"` +
      ` data-play-id="${escapeHtml(playId)}" data-play-sig="${escapeHtml(playSig)}">${communicationIcon("send")} <span data-disc-submit-label>Post</span></button>`) +
    `</div></div>`
  );
}

// ── Global actions ────────────────────────────────────────────────────────────
// submitDiscPost, deleteDiscPost, loadMoreDiscussion are in _ELEMENT_FNS
// so they receive (arg, element).  startEditPost receives (arg) only.

async function _discSendDurable(payload) {
  // The outbox writes first, then either delivers immediately or keeps the
  // exact post for a safe retry. The small fallback preserves discussion
  // posting if IndexedDB is unavailable in an unusually restricted browser.
  if (window.discussionOutbox?.send) return window.discussionOutbox.send(payload);
  const res = await fetch(`/api/threads/${payload.playId}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      body: payload.body,
      post_type: payload.postType,
      question_category: payload.questionCategory || null,
      play_signature: payload.playSig || "",
      parent_post_id: payload.parentPostId || null,
      attachment: payload.attachment || undefined,
      client_post_id: payload.id,
    }),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && data.ok
    ? { sent: true, data }
    : { rejected: true, error: data.error || `HTTP ${res.status}`, data };
}

function submitDiscPost(arg, el) {
  return _discSubmitComposer(el instanceof Element ? el : arg);
}

function submitDiscReply(arg, el) {
  return _discSubmitComposer(el instanceof Element ? el : arg);
}

async function _discSubmitComposer(btn) {
  const playId = btn?.dataset?.playId;
  const playSig = btn?.dataset?.playSig || "";
  const parentPostId = btn?.dataset?.postId || "";
  const composer = btn?.closest(".disc-composer");
  const textarea = composer?.querySelector("textarea.disc-textarea");
  if (!playId || !textarea || btn.disabled) return;
  const scope = _discResolveScope(btn, playId);
  if (scope?.dataset.discPostingLocked === "true") {
    showToast("This discussion is closed to posting.", { type: "info" });
    return;
  }

  const body = textarea.value.trim();
  if (!body) { textarea.focus(); return; }

  if (composer.querySelector(".disc-pending--uploading")) return;
  if (_discFailedUploads.has(composer)) {
    focusLayerElement(composer.querySelector(".disc-upload-retry-btn"));
    return;
  }
  const attachment = _discPendingAttachments.get(composer);
  const user = _discAuthUser();
  const id = crypto.randomUUID();
  composer._discLastSubmitted = id;
  const parent = _discPostInScope(scope, parentPostId);
  const rootPostId = parent?.closest(".disc-post:not(.disc-post--reply)")?.dataset?.postId || parentPostId;
  const postType = composer.querySelector(".disc-type-select")?.value || "comment";
  const questionCategory = composer.querySelector(".disc-cat-select")?.value || null;
  const staged = { id, playId, playSig, parentPostId, rootPostId, body, postType, questionCategory,
    teamId: user?.teamId, owner: user?.d1UserId || user?.username, state: "saving" };
  let saved = false;
  const submitLabel = btn.querySelector("[data-disc-submit-label]") || btn;
  btn.disabled = true;
  submitLabel.textContent = "Saving…";
  textarea.readOnly = true;
  if (user && scope) {
    if (!parentPostId && scope.querySelector(".disc-filter-btn.active")?.dataset.arg !== `all::${playId}`) {
      setDiscFilter(`all::${playId}`, scope);
    }
    _discUpdateOutgoing(staged);
    const row = _discSenderRow(scope, id);
    if (row) scrollElementWithinPanel(row, { block: "nearest" });
  }

  const release = () => {
    btn.disabled = false;
    submitLabel.textContent = parentPostId ? "Reply" : "Post";
    textarea.readOnly = false;
  };
  const onSaved = (job = staged) => {
    saved = true;
    if (_discOutgoing.get(id)?.state === "saving") _discUpdateOutgoing({ ...job, state: "queued" });
    textarea.value = "";
    _discRefreshCharCount(textarea);
    _discPendingAttachments.delete(composer);
    _discClearPendingAttachmentUI(composer);
    release();
    if (parentPostId && composer.isConnected) closeDiscReplyComposer(parentPostId, btn, { accepted: true });
  };

  try {
    const outcome = await _discSendDurable({
      id, playId, playSig, parentPostId, rootPostId, body, attachment, onSaved, draftBody: textarea.value,
      postType, questionCategory,
    });
    if (user !== _discAuthUser()) return;
    if (outcome.sent && !saved) {
      composer._discDraft?.clear().catch(() => {});
      onSaved();
      _discAppendDelivered({ id, playId, parentPostId }, outcome.data?.post);
    }
    const data = outcome.data || {};
    if (outcome.rejected || outcome.job?.state === "failed") {
      const reason = outcome.error || outcome.job?.lastError || "Could not send this message.";
      showToast(saved ? reason + " Your message is in the Outbox." : reason,
        { duration: 5000, type: "error" });
    } else if (outcome.queued) {
      showToast(outcome.job?.state === "waiting-sign-in"
        ? "Message saved. Sign in again to send it."
        : "Message saved in the Outbox.", { duration: 3500, type: "info" });
    } else if (data.moderation?.displayWarning) {
      showToast(data.moderation.displayWarning, { duration: 5000, type: "warning" });
    }
  } catch (err) {
    if (user === _discAuthUser()) {
      showToast(err?.message || "Could not save the message. Your draft is still here.",
        { duration: 5000, type: "error" });
    }
  } finally {
    if (!saved) {
      _discUpdateOutgoing(null, id);
      release();
    }
  }
}

// ── Reply composer actions ────────────────────────────────────────────────────

// ── Reply composer helpers ───────────────────────────────────────────────────

function _discCloseAllReplyComposers(scopeRoot = null) {
  // Close any open inline composers
  (scopeRoot || document).querySelectorAll("[data-disc-reply-slot]").forEach((slot) => {
    if (slot.querySelector(".disc-composer--reply")) slot.replaceChildren();
  });
  // Force-close bottom sheet without confirm (used when opening a new one)
  const sheet = document.getElementById("discReplySheet");
  const sameScope = !scopeRoot || sheet?.dataset?.discScope === scopeRoot.dataset.discScope;
  if (sameScope && sheet?.classList.contains("visible")) {
    if (typeof closeLayer === "function") {
      closeLayer(sheet, { returnFocus: false });
    }
    sheet.classList.remove("visible");
    sheet.setAttribute("aria-hidden", "true");
    const overlay = document.getElementById("discReplySheetOverlay");
    overlay?.classList.remove("visible");
    overlay?.setAttribute("aria-hidden", "true");
    _discClearClosedReplySheet(sheet);
    _discReplyTrigger = null;
  }
}

function _discWireTextDraft(composer, playId, parentPostId = "") {
  const textarea = composer?.querySelector("textarea.disc-textarea");
  const draft = window.discussionOutbox?.draft(playId, parentPostId);
  if (!textarea || !draft) return;
  const type = composer.querySelector(".disc-type-select");
  const category = composer.querySelector(".disc-cat-select");
  composer._discDraft = draft;
  let loading = true;
  let textChanged = false;
  let settingsChanged = false;
  const persist = () => {
    if ((loading && !textChanged) || composer._discDraftClosed) return;
    const result = textarea.value
      ? draft.save({ body: textarea.value, type: type?.value, category: category?.value })
      : draft.clear();
    result.catch(() => {});
  };
  textarea.addEventListener("input", () => {
    textChanged = true;
    persist();
  });
  composer.addEventListener("change", (event) => {
    if (event.target !== type && event.target !== category) return;
    settingsChanged = true;
    persist();
  });
  draft.load().then((restored) => {
    loading = false;
    if (composer._discDraftClosed || !composer.isConnected) return;
    if (restored?.body && !textChanged) {
      textarea.value = restored.body;
      if (!settingsChanged) {
        if (type && restored.type) type.value = restored.type;
        if (category && restored.category) category.value = restored.category;
        if (!parentPostId && type) discToggleQCategory(type);
      }
      _discRefreshCharCount(textarea);
    }
  }).catch(() => { loading = false; });
}

function _discClearClosedReplySheet(sheet) {
  const closedComposer = sheet.querySelector(".disc-composer");
  if (closedComposer) closedComposer._discDraftClosed = true;
  setTimeout(() => {
    if (sheet.querySelector(".disc-composer") !== closedComposer || sheet.classList.contains("visible")) return;
    sheet.innerHTML = "";
    delete sheet.dataset.parentPostId;
    delete sheet.dataset.discScope;
  }, 220);
}

function _discWireReplyComposerDraft(container, playId, parentPostId) {
  const composer = container.querySelector(".disc-composer");
  const ta = composer?.querySelector("textarea.disc-textarea");
  if (!ta) return;
  _discWireTextDraft(composer, playId, parentPostId);
  ta.focus({ preventScroll: _discPhoneKeyboardSend() });
}

function openDiscReplyComposer(arg, el) {
  const sep = String(arg || "").indexOf("::");
  if (sep < 0) return;
  const parentPostId = arg.slice(0, sep);
  const playId = arg.slice(sep + 2);

  const scopeRoot = _discResolveScope(el, playId);
  if (scopeRoot?.dataset.discPostingLocked === "true") return;
  const playSig = _discScopePlaySignature(scopeRoot, _discLastPlaySig);
  const parentPostEl = _discPostInScope(scopeRoot, parentPostId);
  const parentAuthor = parentPostEl?.dataset?.authorName || "";
  const parentBody = parentPostEl?.dataset?.bodyText || "";
  const bannerHtml = parentAuthor
    ? `<div class="disc-reply-to-banner">` +
    `${communicationIcon("arrow-back-up")} Replying to <strong>${escapeHtml(parentAuthor)}</strong>` +
    (parentBody
      ? `: <em class="disc-reply-preview">${escapeHtml(parentBody.slice(0, 60))}${parentBody.length >= 60 ? "…" : ""}</em>`
      : "") +
    `</div>`
    : "";

  const isMobile = window.matchMedia("(max-width: 600px)").matches;

  if (isMobile) {
    // If sheet is already open for this post, just re-focus
    const existingSheet = document.getElementById("discReplySheet");
    if (existingSheet?.classList.contains("visible") && existingSheet.dataset.parentPostId === String(parentPostId) &&
        existingSheet.dataset.discScope === scopeRoot?.dataset.discScope) {
      existingSheet.querySelector("textarea.disc-textarea")?.focus({ preventScroll: true });
      return;
    }
    // Close any other open composers first
    _discCloseAllReplyComposers();
    _discReplyTrigger = el instanceof Element ? el : null;

    const slot = _discReplySlotInScope(scopeRoot, parentPostId);
    if (!slot) return;

    let overlay = document.getElementById("discReplySheetOverlay");
    let sheet = document.getElementById("discReplySheet");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "discReplySheetOverlay";
      overlay.className = "disc-reply-sheet-overlay";
      overlay.setAttribute("aria-hidden", "true");
      overlay.addEventListener("click", (event) => {
        if (event.target !== overlay) return;
        const currentSheet = document.getElementById("discReplySheet");
        const currentPostId = currentSheet?.dataset?.parentPostId || "";
        if (currentPostId) closeDiscReplyComposer(currentPostId);
      });
    }
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "discReplySheet";
      sheet.className = "disc-reply-sheet";
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
      sheet.setAttribute("aria-label", "Reply composer");
      sheet.setAttribute("aria-hidden", "true");
      sheet.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        const currentPostId = sheet.dataset.parentPostId || "";
        if (currentPostId) closeDiscReplyComposer(currentPostId);
      });
    }
    const host = _discOverlayHost(_discReplyTrigger);
    if (sheet.parentElement !== host) host.append(overlay, sheet);
    sheet.dataset.parentPostId = String(parentPostId);
    sheet.dataset.discScope = scopeRoot?.dataset?.discScope || "";
    sheet.classList.add("visible");
    sheet.setAttribute("aria-hidden", "false");
    sheet.innerHTML =
      `<div class="disc-reply-sheet-head">` +
      `<div class="disc-reply-sheet-handle" aria-hidden="true"></div>` +
      `<button type="button" class="disc-reply-sheet-close" data-action="closeDiscReplyComposer" data-arg="${escapeHtml(parentPostId)}" aria-label="Close reply">${communicationIcon("x")}</button>` +
      `</div>` + bannerHtml + _discComposerHtml(playId, playSig, parentPostId);
    overlay.classList.add("visible");
    overlay.setAttribute("aria-hidden", "false");
    if (typeof openLayer === "function") {
      openLayer(sheet, {
        id: "discussion-reply-sheet",
        scrollElement: sheet,
        initialFocus: "textarea.disc-textarea",
        blocking: true,
        exclusive: false,
        safeArea: false,
        onEscape: () => closeDiscReplyComposer(parentPostId, sheet),
      });
    }
    _discWireReplyComposerDraft(sheet, playId, parentPostId);
    _discWireComposerAttachments(sheet);
    return;
  }

  // Desktop/tablet: close other composers, render inline
  _discCloseAllReplyComposers(scopeRoot);
  const slot = _discReplySlotInScope(scopeRoot, parentPostId);
  if (!slot) return;
  slot.innerHTML = bannerHtml + _discComposerHtml(playId, playSig, parentPostId);
  _discWireReplyComposerDraft(slot, playId, parentPostId);
  _discWireComposerAttachments(slot);
}

async function closeDiscReplyComposer(parentPostId, el, { accepted = false } = {}) {
  const scopeRoot = _discResolveScope(el);
  // Handle bottom sheet mode first
  const sheet = document.getElementById("discReplySheet");
  if (sheet?.classList.contains("visible") && sheet.dataset.parentPostId === String(parentPostId)) {
    const textarea = sheet.querySelector("textarea.disc-textarea");
    if (textarea?.readOnly) return;
    if (textarea?.value?.trim()) {
      const confirmed = await showConfirm("Discard your unsaved reply?", {
        confirmText: "Discard",
        cancelText: "Keep Writing",
        danger: true,
        mount: sheet,
        returnFocus: textarea,
      });
      if (!confirmed || !sheet.classList.contains("visible") || !sheet.contains(textarea)) return;
    }
    if (typeof closeLayer === "function") {
      closeLayer(sheet, { returnFocus: false });
    }
    sheet.classList.remove("visible");
    sheet.setAttribute("aria-hidden", "true");
    const overlay = document.getElementById("discReplySheetOverlay");
    overlay?.classList.remove("visible");
    overlay?.setAttribute("aria-hidden", "true");
    if (!accepted) textarea?.closest(".disc-composer")?._discDraft?.clear().catch(() => {});
    _discClearClosedReplySheet(sheet);
    focusLayerElement(_discReplyTrigger);
    _discReplyTrigger = null;
    return;
  }
  // Handle inline slot mode
  const slot = _discReplySlotInScope(scopeRoot, parentPostId);
  if (!slot) return;
  const textarea = slot.querySelector("textarea.disc-textarea");
  if (textarea?.readOnly) return;
  if (textarea?.value?.trim()) {
    const confirmed = await showConfirm("Discard your unsaved reply?", {
      confirmText: "Discard",
      cancelText: "Keep Writing",
      danger: true,
      mount: _discOverlayHost(textarea),
      returnFocus: textarea,
    });
    if (!confirmed || !slot.isConnected || !slot.contains(textarea)) return;
  }
  if (!accepted) textarea?.closest(".disc-composer")?._discDraft?.clear().catch(() => {});
  slot.innerHTML = "";
  focusLayerElement(_discPostInScope(scopeRoot, parentPostId)?.querySelector(".disc-reply-btn"));
}

async function loadMoreDiscReplies(arg, el) {
  const btn = (el instanceof Element) ? el : (arg instanceof Element ? arg : null);
  const scopeRoot = _discResolveScope(btn);
  const playId = scopeRoot?.dataset?.discPlayId;
  const rootPostId = btn?.dataset?.arg || String(arg || "");
  const cursor = btn?.dataset?.cursor || "";
  if (!btn || !playId || !rootPostId) return;
  const view = scopeRoot._discView;

  btn.disabled = true;
  btn.textContent = "Loading…";

  try {
    const params = new URLSearchParams({ parentId: rootPostId });
    if (cursor) params.set("cursor", cursor);
    const res = await fetch(`/api/threads/${playId}/replies?${params}`);
    const data = await res.json();
    if (!btn.isConnected || scopeRoot._discView !== view) return;
    if (!data.ok) throw new Error(data.error);

    const repliesEl = _discRepliesInScope(scopeRoot, rootPostId);
    if (repliesEl && data.replies.length) {
      data.replies.forEach((reply) => _discMergePost(scopeRoot, repliesEl, reply, true));
    }

    if (data.hasMore && data.replies.length) {
      btn.dataset.cursor = data.replies[data.replies.length - 1]?.id || cursor;
      btn.disabled = false;
      btn.textContent = "Load more replies…";
    } else {
      // Mark this thread as expanded so it auto-restores next render
      try { sessionStorage.setItem(`disc-exp-${rootPostId}`, "1"); } catch (_) { /* benign: sessionStorage blocked (private mode) */ }
      btn.remove();
    }
  } catch (_) {
    btn.disabled = false;
    btn.textContent = "Load more replies…";
    showToast("Failed to load replies.", { duration: 2500, type: "error" });
  }
}

// ── Moderation queue (coaches) ────────────────────────────────────────────────

let _discModerationCountRequest = null;
let _discModerationQueueRequest = null;
let _discModerationCursor = null;
let _discModerationTrigger = null;
let _discModerationTarget = null;
const _discModerationBusy = new Set();

function canModerateDiscussions(user = _discAuthUser()) {
  return user?.role === "admin" || (user?.role === "coach" && (!user.managedCoach ||
    (user.permissions?.includes("feature:comments") && user.permissions.includes("feature:edit_workspace"))));
}

async function _discCheckModerationQueue() {
  const user = _discAuthUser();
  if (!canModerateDiscussions(user) || _discModerationCountRequest) return;
  const request = new AbortController();
  _discModerationCountRequest = request;
  try {
    const res = await fetch("/api/moderation/queue?summary=1", { signal: request.signal });
    if (!res.ok) return;
    const data = await res.json();
    if (request.signal.aborted || user !== _discAuthUser()) return;
    const count = data.count || 0;
    _discSetModerationCount(count);
  } catch (error) {
    if (!request.signal.aborted) console.warn("Moderation banner could not update:", error);
  } finally {
    if (_discModerationCountRequest === request) _discModerationCountRequest = null;
  }
}

function _discSetModerationCount(count) {
  document.querySelectorAll("[data-disc-mod-banner]").forEach((banner) => {
    banner.style.display = count > 0 ? "flex" : "none";
  });
  document.querySelectorAll("[data-disc-mod-count]").forEach((countEl) => {
    countEl.textContent = `${count} post${count === 1 ? "" : "s"} pending review`;
  });
  const label = document.getElementById("discModerationCount");
  if (label) label.textContent = `${count} to review`;
}

function _discModerationCardHtml(post) {
  const id = escapeAttr(post.id);
  const author = escapeHtml(post.authorName || "Team member");
  const category = post.moderationCategory?.replaceAll("_", " ");
  const playLabel = typeof _resolvePlayLabel === "function" ? _resolvePlayLabel(post.playId, post.playSignature) : post.playSignature;
  const pending = post.reviewPending ?? (post.moderationStatus !== "approved");
  const status = pending ? (post.moderationStatus === "blocked" ? "Hidden" : "Held for review")
    : (post.moderationStatus === "approved" ? "Published" : "Reviewed · hidden");
  if (post.bulletinPostId) {
    const review = escapeAttr(JSON.stringify({ postId: post.bulletinPostId, messageId: post.bulletinMessageId }));
    return `<article class="disc-mod-item" data-post-id="${id}" tabindex="-1">
      <div class="disc-mod-item-meta">
        <strong>${author}</strong>
        <span class="disc-mod-play-ctx">Bulletin Board</span>
        ${category ? `<span class="disc-mod-category">${escapeHtml(category)}</span>` : ""}
        <span class="disc-mod-status">${status}</span>
      </div>
      <p class="disc-mod-body">${escapeHtml(post.body)}</p>
      <div class="disc-mod-actions">
        <button type="button" class="btn btn-sm btn-primary" data-action="openDiscBulletinReview" data-arg="${review}">Review on Bulletin Board</button>
      </div>
    </article>`;
  }
  return `<article class="disc-mod-item" data-post-id="${id}" data-play-id="${escapeAttr(post.playId || "")}" tabindex="-1">
    <div class="disc-mod-item-meta">
      <strong>${author}</strong>
      ${playLabel ? `<span class="disc-mod-play-ctx">${escapeHtml(playLabel)}</span>` : ""}
      ${category ? `<span class="disc-mod-category">${escapeHtml(category)}</span>` : ""}
      <span class="disc-mod-status">${status}</span>
    </div>
    <p class="disc-mod-body">${escapeHtml(_discStoredBodyText(post.body))}</p>
    <p class="disc-mod-receipt" role="status" hidden></p>
    ${pending ? `<div class="disc-mod-actions" role="group" aria-label="Moderate post by ${author}">
      <button type="button" class="btn btn-sm btn-success" data-action="approveDiscPost" data-arg="${id}">Publish post</button>
      <button type="button" class="btn btn-sm" data-action="rejectDiscPost" data-arg="${id}">Keep hidden</button>
      <details><summary>More actions</summary><div class="disc-mod-more-actions">
        <button type="button" class="btn btn-sm" data-action="editApproveDiscPost" data-arg="${id}">Edit and publish</button>
        <button type="button" class="btn btn-sm" data-action="warnDiscPost" data-arg="${id}">Log warning</button>
        <button type="button" class="btn btn-sm" data-action="muteDiscPost" data-arg="${id}">Mute author</button>
        <button type="button" class="btn btn-sm" data-action="lockDiscThreadFromQueue" data-arg="${id}"${post.threadLocked ? ' disabled' : ''}>${post.threadLocked ? "Thread locked" : "Lock thread"}</button>
        <button type="button" class="btn btn-sm" data-action="accountReviewDiscPost" data-arg="${id}">Flag account</button>
      </div></details>
    </div>` : ""}
  </article>`;
}

async function openDiscBulletinReview(details) {
  if (!canModerateDiscussions() || typeof openTeamStreamThreadMessage !== "function") return;
  const { postId, messageId } = JSON.parse(details);
  closeDiscModerationQueue({ returnFocus: false });
  if (document.querySelector("#notifDrawer.is-open") && typeof closeNotifDrawer === "function") closeNotifDrawer();
  if (document.querySelector("#qInboxOverlay.is-open") && typeof closeQuestionInbox === "function") {
    closeQuestionInbox({ returnFocus: false });
  }
  if (!(await openTeamStreamThreadMessage(postId, messageId))) {
    showToast("This Bulletin Board message is unavailable.", { type: "error" });
  }
}

function closeDiscModerationQueue({ returnFocus = true } = {}) {
  const overlay = document.getElementById("discModerationOverlay");
  _discModerationQueueRequest?.abort();
  _discModerationQueueRequest = null;
  _discModerationCursor = null;
  _discModerationTarget = null;
  if (overlay && typeof closeLayer === "function") closeLayer("discModerationOverlay", { returnFocus: false });
  overlay?.remove();
  if (returnFocus && _discModerationTrigger?.isConnected) _discModerationTrigger.focus({ preventScroll: true });
  _discModerationTrigger = null;
}

async function openDiscModerationQueue(options = {}) {
  const { postId = "", isCurrent = () => true, onOpen } = options instanceof HTMLElement ? {} : options;
  if (!canModerateDiscussions() || !isCurrent()) return false;
  const trigger = _discModerationTrigger || (options instanceof HTMLElement ? options : document.activeElement);
  closeDiscModerationQueue({ returnFocus: false });
  _discModerationTrigger = trigger;
  if (postId) _discModerationTarget = { postId, isCurrent, onOpen };
  const overlay = document.createElement("div");
  overlay.id = "discModerationOverlay";
  overlay.className = "custom-modal-overlay visible disc-moderation-overlay";
  overlay.innerHTML = `<section class="custom-modal disc-moderation-panel" role="dialog" aria-modal="true" aria-labelledby="discModerationTitle">
    <header class="disc-moderation-head">
      <div><h2 id="discModerationTitle">Moderation queue</h2><p id="discModerationCount" role="status"></p></div>
      <button type="button" class="btn btn-sm" data-action="closeDiscModerationQueue">Close</button>
    </header>
    <div class="disc-mod-queue" id="discModerationBody" aria-label="Messages for review"></div>
    <footer class="disc-mod-queue-footer">
      <button type="button" class="btn btn-sm" data-action="openDiscModerationSettings">Moderation settings</button>
      ${postId ? `<button type="button" class="btn btn-sm" data-action="openDiscModerationQueue">Open full queue</button>` : ""}
    </footer>
  </section>`;
  document.body.appendChild(overlay);
  const close = overlay.querySelector('[data-action="closeDiscModerationQueue"]');
  if (typeof openLayer === "function") openLayer(overlay, {
    id: "discModerationOverlay", blocking: true, exclusive: false, safeArea: true,
    scrollElement: "discModerationBody", initialFocus: close, onEscape: () => closeDiscModerationQueue(),
  });
  else close.focus();
  return _discLoadModerationPage(_discModerationTarget || {});
}

async function _discLoadModerationPage({ postId = "", isCurrent = () => true, onOpen, append = false } = {}) {
  const list = document.getElementById("discModerationBody");
  if (!list || !canModerateDiscussions() || (append && (!_discModerationCursor || _discModerationQueueRequest))) return false;
  const user = _discAuthUser();
  const controller = new AbortController();
  _discModerationQueueRequest?.abort();
  _discModerationQueueRequest = controller;
  const current = () => !controller.signal.aborted && _discModerationQueueRequest === controller &&
    list.isConnected && user === _discAuthUser() && isCurrent();
  const button = list.querySelector("[data-action=loadMoreDiscModeration]");
  const loadMoreFocused = document.activeElement === button;
  if (button) button.disabled = true;
  if (!append) list.innerHTML = '<p class="disc-loading" role="status">Checking messages for review…</p>';
  const params = new URLSearchParams();
  if (postId) params.set("postId", postId);
  if (append) params.set("cursor", _discModerationCursor);
  try {
    const res = await fetch(`/api/moderation/queue?${params}`, { signal: controller.signal });
    const data = await res.json();
    if (!current()) return false;
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not load moderation.");
    _discSetModerationCount(Number(data.count) || 0);
    _discModerationCursor = data.nextCursor || null;
    const existing = new Set([...list.querySelectorAll(".disc-mod-item")].map((row) => row.dataset.postId));
    const posts = (data.posts || []).filter((post) => postId ? post.id === postId : !existing.has(post.id));
    const html = posts.map(_discModerationCardHtml).join("");
    if (append) {
      button?.remove();
      list.insertAdjacentHTML("beforeend", html);
    } else {
      list.innerHTML = html || `<p class="disc-empty" role="status">${postId ? "This moderation item is unavailable." : "No messages need review."}</p>`;
    }
    if (_discModerationCursor) list.insertAdjacentHTML("beforeend",
      '<button type="button" class="btn btn-sm" data-action="loadMoreDiscModeration">Load more</button>');
    if (loadMoreFocused) {
      (_discModerationRow(posts[0]?.id) || list.querySelector("[data-action=loadMoreDiscModeration]"))?.focus();
    }
    if (postId && html) {
      _discModerationRow(postId)?.focus({ preventScroll: true });
      if (onOpen) Promise.resolve().then(() => {
        if (list.isConnected && user === _discAuthUser() && isCurrent()) return onOpen();
      }).catch(() => {});
    }
    return !postId || Boolean(html);
  } catch (err) {
    if (current()) {
      if (append) showToast(err.message || "Could not load more items.", { type: "error" });
      else {
        list.innerHTML = `<p class="disc-error" role="alert">${escapeHtml(err.message || "Could not load moderation.")}</p>
          <button type="button" class="btn btn-sm" data-action="retryDiscModeration">Try again</button>`;
        if (postId || document.activeElement === document.body) list.querySelector("button")?.focus({ preventScroll: true });
      }
    }
    return false;
  } finally {
    if (_discModerationQueueRequest === controller) {
      _discModerationQueueRequest = null;
      if (!isCurrent()) closeDiscModerationQueue({ returnFocus: false });
    }
    if (button?.isConnected) button.disabled = false;
  }
}

function loadMoreDiscModeration() {
  return _discLoadModerationPage({ append: true });
}

function retryDiscModeration() {
  return _discLoadModerationPage(_discModerationTarget || {});
}

window.addEventListener("bc-auth-context-changed", () => {
  _discModerationBusy.clear();
  _discModerationCountRequest?.abort();
  _discModerationCountRequest = null;
  closeDiscModerationQueue({ returnFocus: false });
});

async function approveDiscPost(postId) {
  await _discModerationAction(postId, "approve", "Approved by coach");
}

async function rejectDiscPost(postId) {
  const reason = await showPrompt("Reason for keeping this post hidden (optional)", "", { title: "Keep post hidden", iconName: "shield" });
  if (reason === null) return; // cancelled
  await _discModerationAction(postId, "reject", reason || "Rejected by coach");
}

async function editApproveDiscPost(postId) {
  // Find the post body in the current queue DOM
  const item = _discModerationRow(postId);
  const currentBody = item ? (item.querySelector(".disc-mod-body")?.textContent || "") : "";
  const editedBody = await showPrompt("Edit the post before approving:", currentBody, { title: "Edit & Approve", iconName: "pencil", placeholder: "Revised post content…" });
  if (editedBody === null) return; // cancelled
  if (!editedBody.trim()) { showToast("Post body cannot be empty.", { duration: 2500, type: "error" }); return; }
  await _discModerationAction(postId, "edit_approve", "Edited and approved by coach", { editedBody });
}

async function warnDiscPost(postId) {
  const reason = await showPrompt("Record the reason for the warning. The post stays in review.", "", { title: "Log warning", iconName: "alert-triangle", placeholder: "e.g. Language did not meet team standards" });
  if (reason === null) return; // cancelled
  await _discModerationAction(postId, "warn", reason || "Warning issued by coach");
}

async function muteDiscPost(postId) {
  const input = await showPrompt("Choose a whole number of days from 1 to 30. The post stays in review.", "1", { title: "Mute author", iconName: "volume-off" });
  if (input === null) return;
  const days = Number(input);
  if (!/^\d+$/.test(input.trim()) || days < 1 || days > 30) {
    const message = "Enter a whole number between 1 and 30.";
    if (!_discShowModerationReceipt(_discModerationRow(postId)?.querySelector(".disc-mod-receipt"), message, true)) {
      showToast(message, { duration: 2500, type: "error" });
    }
    return;
  }
  const reason = `Muted for ${days} day${days === 1 ? "" : "s"} by coach`;
  await _discModerationAction(postId, "mute", reason, { muteDays: days });
}

async function lockDiscThreadFromQueue(postId) {
  const confirmed = await showConfirm("Lock this thread to new player replies?", { title: "Lock thread", iconName: "lock", confirmText: "Lock thread" });
  if (!confirmed) return;
  await _discModerationAction(postId, "lock_thread", "Thread locked from moderation queue");
}

async function accountReviewDiscPost(postId) {
  const reason = await showPrompt("Reason for account review flag (visible in moderation log):", "", { title: "Flag Account for Review", iconName: "search", placeholder: "e.g. Repeated policy violations" });
  if (reason === null) return; // cancelled
  await _discModerationAction(postId, "account_review", reason || "Flagged for account review");
}

async function openDiscModerationSettings() {
  if (!canModerateDiscussions()) return;
  try {
    const [termsRes, statsRes] = await Promise.all([
      fetch("/api/moderation/terms"),
      fetch("/api/moderation/stats"),
    ]);
    const termsData = await termsRes.json();
    const statsData = await statsRes.json();
    if (!termsRes.ok || !statsRes.ok) throw new Error(termsData.error || statsData.error || "Moderation settings are unavailable.");
    const terms = termsData.terms || [];
    const stats = statsData.stats || {};

    let html = `<div class="disc-mod-settings">`;
    html += `<h3 style="margin:0 0 var(--space-sm)">${communicationIcon("chart-bar")} Moderation Activity</h3>`;
    html += `<div class="disc-mod-stat-row"><span>Last 7 days</span><strong>${stats.last7Days || 0} actions</strong></div>`;
    html += `<div class="disc-mod-stat-row"><span>Last 30 days</span><strong>${stats.last30Days || 0} actions</strong></div>`;
    html += `<div class="disc-mod-stat-row"><span>False-positive reversals</span><strong>${stats.falsePositiveReversals || 0}</strong></div>`;

    html += `<h3 style="margin:var(--space-md) 0 var(--space-sm)">${communicationIcon("settings")} Custom Term List</h3>`;
    html += `<p style="font-size:var(--font-size-xs);color:var(--color-text-muted)">Add terms to the football allowlist (prevent false blocks) or increase severity of observed coded language. Review this list monthly.</p>`;

    if (terms.length) {
      html += `<div class="disc-mod-terms-list">`;
      for (const t of terms) {
        html += `<div class="disc-mod-term-row">` +
          `<span class="disc-mod-category disc-mod-category--${t.type === "allowlist" ? "allow" : "blocked"}">${escapeHtml(t.type)}</span>` +
          ` <strong>${escapeHtml(t.term_display)}</strong>` +
          (t.category ? ` <em>${escapeHtml(t.category)}</em>` : "") +
          ` <button class="btn btn-xs btn-danger" data-action="deleteCustomModTerm" data-arg="${escapeHtml(t.id)}" aria-label="Delete custom term">${communicationIcon("x")}</button>` +
          `</div>`;
      }
      html += `</div>`;
    } else {
      html += `<p class="disc-empty">No custom terms. Use the form below to add one.</p>`;
    }

    html += `<div class="disc-mod-add-term">` +
      `<input id="discModTermInput" placeholder="Term (e.g. hash route)" style="flex:1;padding:6px 10px;border:1px solid var(--color-border);border-radius:var(--radius-sm);font:inherit;font-size:var(--font-size-xs)">` +
      `<select id="discModTermType" style="padding:6px;border:1px solid var(--color-border);border-radius:var(--radius-sm);font:inherit;font-size:var(--font-size-xs)">` +
      `<option value="allowlist">Allowlist (football term)</option><option value="blocked">Blocked (escalate severity)</option></select>` +
      `<button class="btn btn-xs btn-primary" data-action="addCustomModTerm">Add</button>` +
      `</div>`;
    html += `</div>`;

    await showModal(html, { title: "Moderation Settings", iconName: "settings" });
  } catch (err) {
    showToast("Failed to load settings: " + err.message, { duration: 3000, type: "error" });
  }
}

async function addCustomModTerm() {
  if (!canModerateDiscussions()) return;
  const term = document.getElementById("discModTermInput")?.value?.trim();
  const type = document.getElementById("discModTermType")?.value || "allowlist";
  if (!term) { showToast("Enter a term.", { duration: 2000, type: "error" }); return; }
  try {
    const res = await fetch("/api/moderation/terms", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term, type, category: "profanity", severity: 3 }),
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error || "Failed.", { duration: 3000, type: "error" }); return; }
    showToast(`"${term}" added to ${type}.`, { duration: 2500, type: "success" });
    openDiscModerationSettings(); // refresh
  } catch (_) { showToast("Network error.", { duration: 2500, type: "error" }); }
}

async function deleteCustomModTerm(termId) {
  if (!canModerateDiscussions()) return;
  try {
    const res = await fetch(`/api/moderation/terms?id=${encodeURIComponent(termId)}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not remove the term.");
    showToast("Term removed.", { duration: 2000, type: "success" });
    openDiscModerationSettings(); // refresh
  } catch (err) { showToast(err.message || "Network error.", { duration: 2500, type: "error" }); }
}

function _discModerationRow(postId) {
  return postId ? document.querySelector(`#discModerationOverlay [data-post-id="${CSS.escape(String(postId))}"]`) : null;
}

function _discShowModerationReceipt(receipt, message, isError = false) {
  if (!receipt?.isConnected) return false;
  receipt.hidden = false;
  receipt.classList.toggle("disc-error", isError);
  receipt.textContent = message;
  return true;
}

async function _discModerationAction(postId, action, reason, extras = {}) {
  if (!canModerateDiscussions() || _discModerationBusy.has(postId)) return false;
  const user = _discAuthUser();
  const row = _discModerationRow(postId);
  const controls = [...(row?.querySelectorAll("button:not(:disabled)") || [])];
  const opener = controls.find((button) => button === document.activeElement);
  const playId = row?.dataset.playId;
  const receipt = row?.querySelector(".disc-mod-receipt");
  _discModerationBusy.add(postId);
  if (opener) focusLayerElement(row);
  controls.forEach((button) => { button.disabled = true; });
  _discShowModerationReceipt(receipt, "Updating…");
  try {
    const res = await fetch(`/api/moderation/${encodeURIComponent(postId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reason, ...extras }),
    });
    const data = await res.json();
    if (user !== _discAuthUser()) return false;
    if (!res.ok || !data.ok) throw new Error(data.error || "Could not update the post.");
    const outcome = {
      approve: "Post published.", edit_approve: "Edited post published.", reject: "Post kept hidden.",
      warn: "Warning logged.", mute: "Author muted.", lock_thread: "Thread locked.", account_review: "Account flagged.",
    }[action] || "Post updated.";
    const displayed = _discShowModerationReceipt(receipt, data.reviewPending ? `${outcome} Post remains in review.` : outcome);
    if (row?.isConnected) {
      if (typeof data.editedBody === "string") row.querySelector(".disc-mod-body").textContent = _discStoredBodyText(data.editedBody);
      const status = row.querySelector(".disc-mod-status");
      if (!data.reviewPending) {
        status.textContent = data.newStatus === "approved" ? "Published" : "Reviewed · hidden";
        row.querySelector(".disc-mod-actions")?.remove();
      }
    }
    if (data.threadLocked && playId) {
      document.querySelectorAll(`#discModerationBody [data-play-id="${CSS.escape(playId)}"] [data-action=lockDiscThreadFromQueue]`).forEach((button) => {
        button.textContent = "Thread locked";
        button.disabled = true;
      });
    }
    if (playId && (["approve", "edit_approve", "reject", "lock_thread"].includes(action))) {
      _discInvalidateThreadCache(playId);
      _discInvalidateThreadCache(encodeURIComponent(playId));
      if (typeof _discRefreshVisibleThreads === "function") _discRefreshVisibleThreads();
    }
    if (!displayed) showToast(outcome, { type: "success" });
    _discModerationCountRequest?.abort();
    _discModerationCountRequest = null;
    _discCheckModerationQueue();
    return true;
  } catch (err) {
    if (user === _discAuthUser()) {
      const message = err.message || "Could not update moderation.";
      if (!_discShowModerationReceipt(receipt, message, true)) showToast(message, { type: "error" });
    }
    return false;
  } finally {
    if (user === _discAuthUser()) _discModerationBusy.delete(postId);
    controls.forEach((button) => {
      if (button.textContent !== "Thread locked") button.disabled = false;
    });
    if (opener?.isConnected && !opener.disabled && document.activeElement === row) focusLayerElement(opener);
  }
}

// ── Reaction update helper ────────────────────────────────────────────────────

function startEditPost(postId, el) {
  el?.closest("details")?.removeAttribute("open");
  if (_discEditState) _discCancelEdit();

  const scopeRoot = _discResolveScope(el);
  const postEl = _discPostInScope(scopeRoot, postId);
  const bodyEl = postEl?.querySelector(".disc-post-body") || null;
  if (!bodyEl) return;
  const original = bodyEl.textContent || "";

  const textarea = document.createElement("textarea");
  textarea.className = "disc-textarea disc-edit-textarea";
  textarea.value = original;
  textarea.maxLength = 2000;
  textarea.rows = 3;
  textarea.setAttribute("aria-label", "Edit comment");

  const actions = document.createElement("div");
  actions.className = "disc-composer-actions disc-edit-actions";
  const saveBtn = document.createElement("button");
  saveBtn.className = "btn btn-sm btn-primary";
  saveBtn.textContent = "Save";
  const cancelBtn = document.createElement("button");
  cancelBtn.className = "btn btn-sm";
  cancelBtn.textContent = "Cancel";
  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);

  bodyEl.replaceWith(textarea);
  textarea.insertAdjacentElement("afterend", actions);
  textarea.focus();

  _discEditState = { postId, original, scopeRoot };

  saveBtn.addEventListener("click", () => _discSaveEdit(postId, textarea, actions));
  cancelBtn.addEventListener("click", () => _discCancelEdit());
}

function _discCancelEdit() {
  if (!_discEditState) return;
  const { postId, original, scopeRoot } = _discEditState;
  const postEl = _discPostInScope(scopeRoot, postId);
  const ta = postEl?.querySelector(".disc-edit-textarea");
  const actions = postEl?.querySelector(".disc-edit-actions");

  if (ta) {
    const div = document.createElement("div");
    div.className = "disc-post-body";
    div.textContent = original;
    ta.replaceWith(div);
  }
  actions?.remove();
  _discEditState = null;
}

async function _discSaveEdit(postId, textarea, actionsEl) {
  const newBody = textarea.value.trim();
  if (!newBody) return;

  try {
    const res = await fetch(`/api/posts/${postId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: newBody }),
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error || "Edit failed.", { duration: 3000, type: "error" }); return; }

    const div = document.createElement("div");
    div.className = "disc-post-body";
    div.textContent = _discStoredBodyText(data.post.body);
    textarea.replaceWith(div);
    actionsEl?.remove();

    const scopeRoot = _discEditState?.scopeRoot || _discScopeRoot(textarea);
    const post = _discPostInScope(scopeRoot, postId);
    if (post) post.dataset.bodyText = div.textContent.slice(0, 120);
    const meta = post?.querySelector(".disc-post-meta");
    if (meta && !meta.querySelector(".disc-edited")) {
      const span = document.createElement("span");
      span.className = "disc-edited";
      span.textContent = "(edited)";
      meta.appendChild(span);
    }
    _discInvalidateThreadCache(scopeRoot?.dataset?.discPlayId || "");
    _discEditState = null;
  } catch (_) {
    showToast("Network error — try again.", { duration: 3000, type: "error" });
  }
}

async function deleteDiscPost(postId, el) {
  const playId = el?.dataset?.playId;
  const scopeRoot = _discResolveScope(el, playId);

  const ok = await showConfirm("Delete this post? This can't be undone.", {
    title: "Delete Post", iconName: "trash", confirmText: "Delete", danger: true,
  });
  if (!ok) return;

  try {
    const res = await fetch(`/api/posts/${postId}`, { method: "DELETE" });
    const data = await res.json();
    if (!data.ok) { showToast(data.error || "Delete failed.", { duration: 3000, type: "error" }); return; }

    _discPostInScope(scopeRoot, postId)?.remove();
    _discInvalidateThreadCache(playId || scopeRoot?.dataset?.discPlayId || "");

    const countEl = _discCountInScope(scopeRoot);
    if (countEl) countEl.textContent = String(Math.max(0, parseInt(countEl.textContent || "1", 10) - 1));
  } catch (_) {
    showToast("Network error — try again.", { duration: 3000, type: "error" });
  }
}

async function loadMoreDiscussion(arg, el) {
  // When called from _ELEMENT_FNS with no data-arg, element is first param
  const btn = (el instanceof Element) ? el : (arg instanceof Element ? arg : null);
  const playId = btn?.dataset?.playId;
  const cursor = btn?.dataset?.cursor;
  const scopeRoot = _discScopeRoot(btn);
  const view = scopeRoot?._discView;
  if (!playId || !cursor || !view || btn.disabled) return;

  btn.disabled = true;
  btn.textContent = "Loading\u2026";

  try {
    const url = `/api/threads/${playId}?limit=25&before=${encodeURIComponent(cursor)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (!btn.isConnected || scopeRoot._discView !== view) return;
    if (!data.ok) throw new Error(data.error);

    const list = _discPostsRoot(scopeRoot);
    if (list && data.posts.length) {
      const anchor = list.querySelector(":scope > .disc-post[data-post-id]");
      const oldTop = anchor?.getBoundingClientRect().top;
      for (const post of data.posts) _discMergePost(scopeRoot, list, post);
      const active = scopeRoot.querySelector(".disc-filter-btn.active");
      if (active && !active.dataset.arg.startsWith("all::")) {
        setDiscFilter(active.dataset.arg, active);
        const category = scopeRoot.querySelector(".disc-q-cat-btn.active");
        if (category) setDiscQCategory(category.dataset.arg, category);
      }
      if (anchor) {
        let scroller = list;
        while (scroller.parentElement && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
        scroller.scrollTop += anchor.getBoundingClientRect().top - oldTop;
      }
    }

    view.loadedEarlier = true;
    btn.dataset.cursor = data.beforeCursor || data.posts[0]?.id || "";
    btn.hidden = !data.hasMore || !btn.dataset.cursor || btn.dataset.cursor === cursor;
    btn.disabled = false;
    btn.textContent = "Earlier messages";
  } catch (_) {
    btn.disabled = false;
    btn.textContent = "Earlier messages";
    showToast("Failed to load more.", { duration: 2500, type: "error" });
  }
}

/** Retry loading the discussion after an error. */
function retryDiscussion(arg, el) {
  const trigger = el || (arg instanceof Element ? arg : null);
  const bodyEl = _discResolveScope(trigger, _discLastPlayId);
  const playId = bodyEl?.dataset?.discPlayId || _discLastPlayId;
  const playSig = _discScopePlaySignature(bodyEl, _discLastPlaySig);
  if (!playId) return;
  if (bodyEl) {
    _discThreadNotice(bodyEl, "Loading messages…");
    const options = arg === "full" ? {} : _discFocusRequests.get(bodyEl);
    _discLoadBody(playId, playSig, bodyEl, options).then(() => {
      if (arg === "full" && document.activeElement === document.body) {
        const focus = bodyEl.querySelector(".disc-filter-btn, .disc-textarea");
        focus?.focus({ preventScroll: true });
      }
    });
  }
}

// ── Reactions ─────────────────────────────────────────────────────────────────

function toggleDiscReaction(arg, el) {
  const sep = String(arg || "").lastIndexOf("::");
  if (sep < 0) return;
  const postId = arg.slice(0, sep);
  const reactionKey = arg.slice(sep + 2);
  if (!postId || !_REACTION_META[reactionKey]) return;
  if (navigator.onLine === false) { showToast("Reconnect to react.", { type: "info" }); return; }
  const scopeRoot = _discResolveScope(el);
  const bar = _discPostInScope(scopeRoot, postId)?.querySelector(".disc-reactions");
  if (!bar) return;
  let intent = _discReactionIntents.get(postId);
  if (!intent) {
    const confirmed = JSON.parse(bar.dataset.discReactions || "[]");
    intent = { confirmed, desired: confirmed.find((reaction) => reaction.mine)?.key || null, running: false };
    _discReactionIntents.set(postId, intent);
  }
  intent.desired = intent.desired === reactionKey ? null : reactionKey;
  _discPaintReactionIntent(postId, intent);
  if (!intent.running) void _discSyncReactionIntent(postId, intent);
}

function _discPaintReactionIntent(postId, intent) {
  const next = intent.confirmed.map((reaction) => ({ ...reaction,
    count: reaction.count - Number(reaction.mine), mine: false }));
  if (intent.desired) {
    const selected = next.find((reaction) => reaction.key === intent.desired);
    if (selected) { selected.count += 1; selected.mine = true; }
    else next.push({ key: intent.desired, count: 1, mine: true });
  }
  document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach((bodyEl) => {
    if (_discPostInScope(bodyEl, postId)) {
      _discUpdateReactions(postId, next.filter((reaction) => reaction.count > 0), bodyEl);
      _discInvalidateThreadCache(bodyEl.dataset.discPlayId);
    }
  });
}

async function _discSyncReactionIntent(postId, intent) {
  intent.running = true;
  try {
    while (_discReactionIntents.get(postId) === intent) {
      const confirmedKey = intent.confirmed.find((reaction) => reaction.mine)?.key || null;
      const desiredKey = intent.desired;
      if (confirmedKey === desiredKey) break;
      const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/react`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reaction_key: desiredKey || confirmedKey, selected: Boolean(desiredKey) }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !Array.isArray(data.reactions)) throw new Error(data.error || "Couldn’t save reaction.");
      if (_discReactionIntents.get(postId) !== intent) return;
      intent.confirmed = data.reactions;
      if (intent.desired === desiredKey) intent.desired = intent.confirmed.find((reaction) => reaction.mine)?.key || null;
      _discPaintReactionIntent(postId, intent);
    }
  } catch (err) {
    if (_discReactionIntents.get(postId) === intent) {
      intent.desired = intent.confirmed.find((reaction) => reaction.mine)?.key || null;
      _discPaintReactionIntent(postId, intent);
      showToast(err.message || "Couldn’t save reaction. Tap it to retry.", { type: "error" });
    }
  } finally {
    if (_discReactionIntents.get(postId) === intent) _discReactionIntents.delete(postId);
  }
}

function _discUpdateReactions(postId, reactions, scopeRoot = null) {
  // Replace the whole reactions bar with fresh HTML
  const postEl = _discPostInScope(scopeRoot, postId);
  if (!postEl) return;
  const existing = postEl.querySelector(".disc-reactions");
  if (!existing) return;
  const isQuestion = postEl.dataset.postType === "question";
  const isReply = postEl.classList.contains("disc-post--reply");
  const tmp = document.createElement("div");
  tmp.innerHTML = _discReactionsHtml(postId, reactions, isQuestion, isReply);
  const newBar = tmp.firstElementChild;
  if (newBar) {
    const focused = existing.contains(document.activeElement) ? document.activeElement : null;
    existing.replaceWith(newBar);
    if (focused) {
      const replacement = Array.from(newBar.querySelectorAll("button")).find((button) =>
        button.dataset.action === focused.dataset.action && button.dataset.arg === focused.dataset.arg);
      (replacement || newBar.querySelector('[data-action="openDiscReactionPicker"]'))?.focus({ preventScroll: true });
    }
  }
  // Also update the dedicated "same question" button if present
  if (isQuestion && !isReply) {
    const sameQBtn = postEl.querySelector(".disc-same-q-btn");
    if (sameQBtn) {
      const sameQReaction = (reactions || []).find((r) => r.key === "same_question");
      const count = sameQReaction?.count || 0;
      const isMine = sameQReaction?.mine || false;
      sameQBtn.classList.toggle("is-mine", isMine);
      sameQBtn.setAttribute("aria-pressed", isMine ? "true" : "false");
      const countSpan = sameQBtn.querySelector(".disc-same-q-count");
      if (count > 1) {
        if (countSpan) {
          countSpan.textContent = `\u00b7 ${count}`;
        } else {
          sameQBtn.insertAdjacentHTML("beforeend", ` <span class="disc-same-q-count">\u00b7 ${count}</span>`);
        }
      } else {
        countSpan?.remove();
      }
    }
  }
}

// ── Q&A controls (coaches) ────────────────────────────────────────────────────

async function resolveDiscPost(arg, el) {
  const sep = String(arg || "").lastIndexOf("::");
  if (sep < 0) return;
  const postId = arg.slice(0, sep);
  const targetState = arg.slice(sep + 2); // "resolved" or "reopened"
  if (!postId || !targetState) return;

  const action = targetState === "resolved" ? "resolve" : "reopen";
  try {
    const res = await fetch(`/api/posts/${encodeURIComponent(postId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error || "Failed.", { duration: 2500, type: "error" }); return; }
    _discUpdateQState(postId, data.questionState, _discScopeRoot(el));
    _discInvalidateThreadCache(_discScopeRoot(el)?.dataset?.discPlayId || "");
  } catch (_) {
    showToast("Network error.", { duration: 2500, type: "error" });
  }
}

function _discUpdateQState(postId, newState, scopeRoot = null) {
  const postEl = _discPostInScope(scopeRoot, postId);
  if (!postEl) return;

  // Toggle resolved styling
  const isResolved = newState === "resolved" || newState === "answered";
  postEl.classList.toggle("disc-post--resolved", isResolved);

  // Update/insert state badge
  const newBadgeHtml = _discQStateBadge(newState);
  const existing = postEl.querySelector(".disc-q-state");
  if (existing) {
    if (newBadgeHtml) {
      const tmp = document.createElement("span");
      tmp.innerHTML = newBadgeHtml;
      existing.replaceWith(tmp.firstElementChild);
    } else {
      existing.remove();
    }
  } else if (newBadgeHtml) {
    const meta = postEl.querySelector(".disc-post-meta");
    if (meta) {
      const tmp = document.createElement("span");
      tmp.innerHTML = newBadgeHtml;
      if (tmp.firstElementChild) meta.appendChild(tmp.firstElementChild);
    }
  }

  // Update resolve button
  const resolveBtn = postEl.querySelector("[data-action='resolveDiscPost']");
  if (resolveBtn) {
    const nowResolved = isResolved;
    resolveBtn.dataset.arg = `${postId}::${nowResolved ? "reopened" : "resolved"}`;
    resolveBtn.title = nowResolved ? "Reopen" : "Resolve";
    resolveBtn.innerHTML = nowResolved ? `${communicationIcon("refresh")} Reopen` : `${communicationIcon("circle-check")} Resolve`;
    resolveBtn.classList.toggle("disc-action-btn--resolve", !nowResolved);
  }
}

// ── Official Answer ───────────────────────────────────────────────────────────

async function markDiscPostOfficial(arg, el) {
  const sep = String(arg || "").indexOf("::");
  if (sep < 0) return;
  const postId = arg.slice(0, sep);
  const playId = arg.slice(sep + 2);
  const postEl = _discPostInScope(_discResolveScope(el, playId), postId);
  if (!postEl || !playId) return;

  const isCurrentlyOfficial = postEl.dataset.isOfficial === "1";

  try {
    const res = await fetch(`/api/threads/${playId}/posts/${postId}/official`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ official: !isCurrentlyOfficial }),
    });
    if (!res.ok) {
      if (res.status === 404) {
        showToast("Official answer feature requires a server update.", { duration: 3500, type: "warning" });
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
      return;
    }
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Failed");

    const nowOfficial = data.official === true;
    postEl.dataset.isOfficial = nowOfficial ? "1" : "0";
    postEl.classList.toggle("disc-post--official", nowOfficial);

    // Update official badge
    let badge = postEl.querySelector(".disc-official-badge");
    const contentEl = postEl.querySelector(".disc-post-content");
    if (nowOfficial && !badge && contentEl) {
      contentEl.insertAdjacentHTML("afterbegin", `<div class="disc-official-badge">${communicationIcon("star")} Official Answer</div>`);
    } else if (!nowOfficial && badge) {
      badge.remove();
    }

    // Update pin button label
    const pinBtn = postEl.querySelector("[data-action='markDiscPostOfficial']");
    if (pinBtn) {
      pinBtn.classList.toggle("is-official", nowOfficial);
      pinBtn.title = nowOfficial ? "Unpin official answer" : "Mark as official answer";
      pinBtn.innerHTML = `${communicationIcon("pin")} ${nowOfficial ? "Unpin" : "Official"}`;
    }

    // Move official reply to top of the replies container
    if (nowOfficial) {
      const repliesContainer = postEl.closest(".disc-replies");
      if (repliesContainer) repliesContainer.insertAdjacentElement("afterbegin", postEl);
    }

    _discInvalidateThreadCache(playId);

    // If marking official on a reply to a question, auto-mark question as answered
    if (nowOfficial) {
      const parentPost = postEl.closest(".disc-post:not(.disc-post--reply)");
      if (parentPost?.dataset?.postType === "question") {
        const qBadge = parentPost.querySelector(".disc-q-state");
        if (!qBadge) {
          const meta = parentPost.querySelector(".disc-post-meta");
          if (meta) meta.insertAdjacentHTML("beforeend",
            _discQStateBadge("answered"));
        }
      }
    }

    showToast(nowOfficial ? "Marked as Official Answer" : "Official answer unpinned", { type: "success", duration: 2500 });
  } catch (err) {
    showToast("Couldn't update — try again.", { duration: 3000, type: "error" });
  }
}

// ── Reaction breakdown ────────────────────────────────────────────────────────

async function openDiscReactionBreakdown(postId, el) {
  if (!postId) return;
  const scopeRoot = _discResolveScope(el);
  const postEl = _discPostInScope(scopeRoot, postId);
  const playId = scopeRoot?.dataset?.discPlayId || postEl?.closest("[data-play-id]")?.dataset?.playId || _discLastPlayId;
  const isStaff = _discIsStaff();

  // Keep visible counts available when the breakdown request fails.
  const buildFallbackHtml = () => {
    const reactions = JSON.parse(postEl?.querySelector(".disc-reactions")?.dataset.discReactions || "[]");
    if (!reactions.length) return `<p class="disc-empty">No reactions yet.</p>`;
    return `<div class="disc-breakdown">` +
      reactions.map(({ key, count }) => {
        const meta = _REACTION_META[key] || { icon: "help-circle", label: key };
        return `<div class="disc-breakdown-row">${communicationIcon(meta.icon)}` +
          `<span class="disc-breakdown-label">${escapeHtml(meta.label)}</span>` +
          `<span class="disc-breakdown-count">${Number(count) || 0}</span></div>`;
      }).join("") + `</div>`;
  };

  try {
    const res = await fetch(`/api/threads/${playId}/posts/${postId}/reactions`);
    if (!res.ok) {
      // Graceful fallback — show counts we already have in DOM
      await showModal(buildFallbackHtml(), { title: "Reactions", iconName: "thumb-up" });
      return;
    }
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);

    const rows = Object.entries(data.reactions || {})
      .filter(([, r]) => (r.count || 0) > 0)
      .sort(([, a], [, b]) => (b.count || 0) - (a.count || 0))
      .map(([key, r]) => {
        const meta = _REACTION_META[key] || { icon: "help-circle", label: key };
        const usersHtml = isStaff && Array.isArray(r.users) && r.users.length
          ? `<span class="disc-breakdown-users">${r.users.map((u) => escapeHtml(u.name || u)).join(", ")}</span>`
          : "";
        return `<div class="disc-breakdown-row">` +
          `${communicationIcon(meta.icon)}` +
          `<span class="disc-breakdown-label">${escapeHtml(meta.label)}</span>` +
          `<span class="disc-breakdown-count">${r.count || 0}</span>` +
          usersHtml + `</div>`;
      }).join("") || `<p class="disc-empty">No reactions yet.</p>`;

    await showModal(`<div class="disc-breakdown">${rows}</div>`, { title: "Reactions", iconName: "thumb-up" });
  } catch (_) {
    await showModal(buildFallbackHtml(), { title: "Reactions", iconName: "thumb-up" });
  }
}

async function toggleDiscThreadLock(arg, el) {
  const sep = String(arg || "").lastIndexOf("::");
  if (sep < 0) return;
  const playId = arg.slice(0, sep);
  const lockVal = arg.slice(sep + 2); // "1" = lock, "0" = unlock
  if (!playId) return;

  const locked = lockVal === "1";
  try {
    const res = await fetch(`/api/threads/${encodeURIComponent(playId)}/manage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: locked ? "lock" : "unlock" }),
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error || "Failed.", { duration: 2500, type: "error" }); return; }

    const isNowLocked = data.locked;

    // Update the lock button
    const scopeRoot = _discResolveScope(el, playId);
    const btn = scopeRoot?.querySelector("[data-action='toggleDiscThreadLock']") || null;
    if (btn) _discSetThreadLockButton(btn, playId, isNowLocked);

    // Toggle composer visibility
    const composerEl = _discRootComposer(scopeRoot);
    const lockedEl = scopeRoot?.querySelector(".disc-locked") || null;
    if (isNowLocked) {
      composerEl?.remove();
      if (!lockedEl) {
        const p = document.createElement("p");
        p.className = "disc-locked";
        p.innerHTML = `${communicationIcon("lock")} Thread is locked.`;
        _discPostsRoot(scopeRoot)?.insertAdjacentElement("afterend", p);
      }
    } else {
      lockedEl?.remove();
      if (!composerEl && scopeRoot) {
        const playSig = _discScopePlaySignature(scopeRoot, _discLastPlaySig);
        const tmp = document.createElement("div");
        tmp.innerHTML = _discComposerHtml(playId, playSig, null, scopeRoot.dataset.discPeriodName);
        const newComposer = tmp.firstElementChild;
        const lockCtrlEl = scopeRoot.querySelector(".disc-thread-controls");
        if (lockCtrlEl) {
          lockCtrlEl.insertAdjacentElement("beforebegin", newComposer);
        } else {
          scopeRoot.appendChild(newComposer);
        }
        _discWireComposerAttachments(newComposer?.parentElement || document.body);
      }
    }

    _discInvalidateThreadCache(playId);

    showToast(isNowLocked ? "Thread locked." : "Thread unlocked.", { duration: 2500, type: "success" });
  } catch (_) {
    showToast("Network error.", { duration: 2500, type: "error" });
  }
}

// ── Script Integration (Phase 11) ─────────────────────────────────────────────

/**
 * Batch-load thread counts for all script play rows and update badges.
 * Called after renderScript() completes.
 */
async function loadScriptDiscussionCounts() {
  if (!_discCanFetchRemote()) return;
  const badges = document.querySelectorAll("[data-disc-play-id]");
  if (!badges.length) return;

  const playIds = [...new Set([...badges].map((b) => b.dataset.discPlayId))];
  if (!playIds.length) return;

  try {
    const counts = await _discFetchBatchCounts(playIds);
    if (!counts) return;
    for (const badge of badges) {
      const playId = badge.dataset.discPlayId;
      const info = counts[playId];
      if (!info || info.total === 0) continue;

      // Update count span
      const countEl = badge.querySelector(".script-disc-count");
      if (countEl) countEl.textContent = String(info.total);

      badge.classList.add("has-activity");
      if (info.openQuestions > 0) badge.classList.add("has-open-q");
    }
  } catch (_) {
    // Silent — counts are a progressive enhancement
  }
}

/**
 * Open the swipe presentation at idx and immediately open the discussion drawer.
 * Used by data-action="openScriptDiscussion".
 */
async function openScriptDiscussion(idxStr, triggerOrOptions = {}) {
  const idx = parseInt(idxStr, 10);
  if (!Number.isInteger(idx)) return;
  const options = triggerOrOptions instanceof HTMLElement ? { trigger: triggerOrOptions } : triggerOrOptions;
  if (typeof openScriptPresentation === "function" && openScriptPresentation(idx, { trigger: options.trigger })) {
    return openPresentationDiscussion(options);
  }
}

function scriptAskCoachQuestion(idxStr, trigger) {
  return openScriptDiscussion(idxStr, { trigger, composeQuestion: true });
}

function askCoachAboutPlay(idxStr) {
  const idx = parseInt(idxStr, 10);
  if (!Number.isInteger(idx) || typeof openPlayWorkflowPanel !== "function") return;
  const play = (typeof filteredPlays !== "undefined" ? filteredPlays?.[idx] : null) ||
    (typeof plays !== "undefined" ? plays?.[idx] : null);
  if (!play) return;
  return openPlayWorkflowPanel(idx, { play, showDiscussion: true, composeQuestion: true });
}

// ── Presentation (Swipe View) Discussion Drawer ───────────────────────────────

function _ppCurrentDiscussionItem() {
  if (typeof playPresentationState === "undefined") return null;
  return playPresentationState.items?.[playPresentationState.index] || null;
}

/** Get the play currently displayed in the presentation overlay. */
function _ppCurrentPlay() {
  const item = _ppCurrentDiscussionItem();
  return item?.play || item || null;
}

function _discSetPresentationPeriod(body, periodName) {
  if (body.dataset.discPeriodName === periodName) return;
  body.dataset.discPeriodName = periodName;
  // Two reps can share a thread and sit in different periods. Update just
  // the context label so moving between them keeps the draft and attachments.
  const composer = _discRootComposer(body);
  if (!composer) return;
  composer.querySelector('[aria-label="Question context"]')?.remove();
  composer.insertAdjacentHTML("afterbegin", _discComposerContextHtml(periodName));
}

/**
 * Open (or refresh) the discussion drawer for the current presentation play.
 * Called by the Discussion button and by syncPresentationDiscussion() on navigation.
 */
async function openPresentationDiscussion(options = {}) {
  const presenter = document.getElementById("playPresentationOverlay");
  const drawer = document.getElementById("ppDiscDrawer");
  const btn = document.getElementById("playPresentationDiscBtn");
  if (!drawer || !presenter?.classList.contains("is-open") || options.isCurrent?.() === false) return;

  const item = _ppCurrentDiscussionItem();
  const play = item?.play || item;
  const request = ++_ppDiscussionRequest;
  const wasHidden = drawer.hidden;

  drawer.hidden = false;
  drawer.setAttribute("aria-hidden", "false");
  if (btn) btn.setAttribute("aria-pressed", "true");
  if (wasHidden) {
    _ppDiscussionTrigger = options.trigger instanceof HTMLElement && presenter.contains(options.trigger)
      ? options.trigger : btn;
    focusLayerElement(drawer.querySelector('[data-action="closePresentationDiscussion"]'));
  }

  // Title
  const titleEl = document.getElementById("ppDiscDrawerTitle");
  if (titleEl && play) {
    const label = [play.formation, play.play].filter(Boolean).join(" ");
    titleEl.innerHTML = `${communicationIcon("message-circle")} ${escapeHtml(label || "Discussion")}`;
  }

  const body = document.getElementById("ppDiscDrawerBody");
  if (!play || !body) {
    if (body) setInnerHTML(body, `<p class="disc-empty">No play selected.</p>`);
    return;
  }

  const playId = getPlayThreadId(play);
  const playSig = [play.formation, play.play].filter(Boolean).join(" ");

  _discMarkupPlayByScope.set(body, play);
  const periodName = playPresentationState.source === "script" ? item.context || "" : "";
  _discSetPresentationPeriod(body, periodName);
  const isCurrent = () => request === _ppDiscussionRequest && !drawer.hidden &&
    _ppCurrentDiscussionItem() === item && options.isCurrent?.() !== false;

  await _discEnsureUserId();

  // Re-use the same cache-aware, abortable load path as the workflow panel.
  if (!isCurrent()) return;
  const data = await _discLoadBody(playId, playSig, body, { ...options, isCurrent });
  if (btn && data?.thread && isCurrent()) {
    if (data.thread.total > 0) btn.dataset.count = data.thread.total;
    else delete btn.dataset.count;
  }
}

function closePresentationDiscussion(options = {}) {
  const drawer = document.getElementById("ppDiscDrawer");
  const wasOpen = drawer && !drawer.hidden;
  _ppDiscussionRequest += 1;
  if (wasOpen) {
    const body = document.getElementById("ppDiscDrawerBody");
    if (body) {
      _discLoadControllers.get(body)?.abort();
      _discCloseAllReplyComposers(body);
    }
    drawer.hidden = true;
    drawer.setAttribute("aria-hidden", "true");
  }
  const btn = document.getElementById("playPresentationDiscBtn");
  if (btn) btn.setAttribute("aria-pressed", "false");
  if (wasOpen && options.returnFocus !== false) {
    if (!focusLayerElement(_ppDiscussionTrigger) && !focusLayerElement(btn)) {
      focusLayerElement(document.getElementById("playPresentationClose"));
    }
  }
  _ppDiscussionTrigger = null;
}

function togglePresentationDiscussion(trigger) {
  const drawer = document.getElementById("ppDiscDrawer");
  if (!drawer || drawer.hidden) {
    openPresentationDiscussion({ trigger });
  } else {
    closePresentationDiscussion();
  }
}

/**
 * Called by play-presentation.js after navigation to refresh the drawer
 * if it's already open. The button count badge is also reset.
 */
function syncPresentationDiscussion() {
  const drawer = document.getElementById("ppDiscDrawer");
  if (!drawer || drawer.hidden) return;
  openPresentationDiscussion();
}

function retryPresentationDiscussion() {
  openPresentationDiscussion();
}

function askPresentationQuestion(trigger) {
  return openPresentationDiscussion({ trigger, composeQuestion: true });
}

// ── Char count + keyboard shortcut ───────────────────────────────────────────

function _discRefreshCharCount(ta) {
  if (!ta.classList.contains("disc-textarea") || ta.classList.contains("disc-edit-textarea")) return;
  const el = ta.closest(".disc-composer")?.querySelector(".disc-char-count") || null;
  if (el) {
    const len = ta.value.length;
    el.querySelector("[data-disc-char-count]").textContent = `${len} / 2000`;
    el.querySelector("[data-disc-composer-receipt]").textContent = "";
    el.classList.toggle("disc-char-warn", len > 1800 && len < 1950);
    el.classList.toggle("disc-char-limit", len >= 1950);
  }
}

document.addEventListener("input", (e) => _discRefreshCharCount(e.target));

// Play discussion and Coach Inbox share the same reply outbox and shortcuts.
const DISC_TYPING_COMPOSERS = ".disc-composer, .q-inbox-reply";

function _discTypingComposer(textarea) {
  if (!textarea.matches?.("textarea:not([readonly]):not(:disabled)")) return null;
  return textarea.closest(DISC_TYPING_COMPOSERS);
}

function _discInsertLineBreak(textarea) {
  const { selectionStart, selectionEnd, maxLength, value } = textarea;
  if (value.length - (selectionEnd - selectionStart) >= maxLength) return;
  textarea.setRangeText("\n", selectionStart, selectionEnd, "end");
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function discInsertComposerLineBreak(button) {
  const textarea = button.closest(DISC_TYPING_COMPOSERS)?.querySelector("textarea");
  if (!textarea || !_discTypingComposer(textarea)) return;
  textarea.focus({ preventScroll: true });
  _discInsertLineBreak(textarea);
}

document.addEventListener("mousedown", (event) => {
  // Adding a line should keep the phone's keyboard and the selection in the editor.
  const button = event.target.closest?.("[data-action='discInsertComposerLineBreak']");
  if (button?.closest(DISC_TYPING_COMPOSERS)?.contains(document.activeElement)) event.preventDefault();
});

function _discSendFromKeyboard(event, composer) {
  const button = composer?.querySelector("[data-action='submitDiscPost'], [data-action='submitDiscReply'], [data-action='qInboxSendReply']");
  if (!event.cancelable || !button || button.disabled) return;
  event.preventDefault();
  if (event.target.value.trim()) button.click();
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.altKey) return;
  const composer = _discTypingComposer(event.target);
  if (!composer) return;
  const phoneSend = event.target.enterKeyHint === "send" && _discPhoneKeyboardSend();
  if (phoneSend && event.shiftKey) {
    event.preventDefault();
    _discInsertLineBreak(event.target);
    return;
  }
  if (event.shiftKey || !(phoneSend || event.ctrlKey || event.metaKey)) return;
  if (event.repeat) event.preventDefault();
  else _discSendFromKeyboard(event, composer);
});

document.addEventListener("beforeinput", (event) => {
  // Some phone keyboards emit a line break without a corresponding keydown.
  if (event.defaultPrevented || event.isComposing || event.target.enterKeyHint !== "send" || !_discPhoneKeyboardSend() ||
      !["insertLineBreak", "insertParagraph"].includes(event.inputType)) return;
  _discSendFromKeyboard(event, _discTypingComposer(event.target));
});

let _discFocusFrame = 0;

function _discQueueEditorReveal() {
  const textarea = document.activeElement;
  if (_discFocusFrame || !textarea?.matches("textarea.disc-textarea") || !window.matchMedia("(pointer: coarse)").matches) return;
  // Let the shell apply its measured viewport height before revealing the field.
  _discFocusFrame = requestAnimationFrame(() => {
    _discFocusFrame = requestAnimationFrame(() => {
      _discFocusFrame = 0;
      if (document.activeElement === textarea) _discRevealEditor(textarea);
    });
  });
}

function _discRevealEditor(textarea) {
  const viewport = window.visualViewport;
  if ((viewport?.scale || 1) > 1.05) return;
  // Safari can already include the pan in the field's client coordinates.
  const visibleTop = Math.max(0, Number.isFinite(viewport?.pageTop)
    ? viewport.pageTop - window.scrollY : viewport?.offsetTop || 0);
  const visibleBottom = visibleTop + (viewport?.height || window.innerHeight);
  let scroller = textarea.parentElement;
  while (scroller && scroller !== document.body && scroller.id !== "mainApp") {
    if (/^(auto|scroll)$/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight) break;
    scroller = scroller.parentElement;
  }
  if (!scroller || scroller === document.body || scroller.id === "mainApp") {
    if (textarea.closest(".app-layer-active")) return;
    scroller = document.scrollingElement;
  }
  if (!scroller) return;
  const inner = scroller === document.scrollingElement ? null : scroller.getBoundingClientRect();
  const top = Math.max(visibleTop, inner?.top ?? visibleTop) + 4;
  const bottom = Math.min(visibleBottom, inner?.bottom ?? visibleBottom) - 4;
  const field = textarea.getBoundingClientRect();
  if (bottom <= top || !field.height) return;
  const controls = textarea.closest(".disc-composer")?.querySelector(".disc-composer-actions");
  const controlBottom = controls?.getBoundingClientRect().bottom || field.bottom;
  const fieldBottom = controlBottom - field.top <= bottom - top ? Math.max(controlBottom, field.bottom) : field.bottom;
  if (field.top < top) scroller.scrollTop += field.top - top;
  else if (fieldBottom > bottom) scroller.scrollTop += Math.min(fieldBottom - bottom, field.top - top);
}

document.addEventListener("focusin", _discQueueEditorReveal);
window.addEventListener("bc:layoutchange", _discQueueEditorReveal);
window.visualViewport?.addEventListener("resize", _discQueueEditorReveal, { passive: true });
window.visualViewport?.addEventListener("scroll", _discQueueEditorReveal, { passive: true });

// ── Game Plan Discussion Counts ───────────────────────────────────────────────

/**
 * Load discussion counts for all plays rendered in the game plan board.
 * Updates .gp-disc-badge visibility and adds has-open-q class to the button.
 */
async function loadGamePlanDiscussionCounts() {
  if (!_discCanFetchRemote()) return;
  const els = document.querySelectorAll("#gameplan [data-disc-play-id]");
  if (!els.length) return;

  const playIds = [...new Set([...els].map((el) => el.dataset.discPlayId))];
  if (!playIds.length) return;

  try {
    const counts = await _discFetchBatchCounts(playIds);
    if (!counts) return;
    for (const el of els) {
      const playId = el.dataset.discPlayId;
      const info = counts[playId];
      const btn = el.querySelector(".gp-box-play-disc");
      const badge = el.querySelector(".gp-disc-badge");
      if (!btn || !badge) continue;
      if (!info || info.total === 0) continue;

      badge.textContent = String(info.total);
      badge.classList.remove("hidden");
      if (info.openQuestions > 0) btn.classList.add("has-open-q");
    }
  } catch (_) {
    // Silent — counts are progressive enhancement
  }
}

// ── Call Sheet Discussion Counts ──────────────────────────────────────────────

/**
 * Load discussion counts for all plays rendered in the call sheet.
 * Shows .cs-disc-warning badge when openQuestions > 0.
 */
async function loadCallSheetDiscussionCounts() {
  if (!_discCanFetchRemote()) return;
  const els = document.querySelectorAll("#callSheetGrid [data-disc-play-id]");
  if (!els.length) return;

  const playIds = [...new Set([...els].map((el) => el.dataset.discPlayId))];
  if (!playIds.length) return;

  try {
    const counts = await _discFetchBatchCounts(playIds);
    if (!counts) return;
    for (const el of els) {
      const playId = el.dataset.discPlayId;
      const info = counts[playId];
      if (!info || info.openQuestions === 0) continue;

      const warn = el.querySelector(".cs-disc-warning");
      if (warn) {
        warn.classList.remove("hidden");
        warn.title = `${info.openQuestions} open player question${info.openQuestions === 1 ? "" : "s"}`;
      }
    }
  } catch (_) {
    // Silent
  }
}

// ── Game Plan / Wristband Floating Discussion Modal ───────────────────────────

function _getOrCreateDiscModal() {
  let overlay = document.getElementById("gpDiscModalOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "gpDiscModalOverlay";
    overlay.className = "disc-floating-overlay";
    overlay.setAttribute("aria-hidden", "true");
    overlay.innerHTML = `
      <div class="disc-floating-panel" role="dialog" aria-modal="true" aria-label="Play Discussion">
        <div class="disc-floating-header">
          <span id="gpDiscModalTitle" class="disc-floating-title">${communicationIcon("message-circle")} Discussion</span>
          <button class="disc-floating-close" data-action="closeGPDiscModal" aria-label="Close discussion">${communicationIcon("x")}</button>
        </div>
        <div id="gpDiscModalBody" class="disc-floating-body"></div>
      </div>`;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeGPDiscModal();
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeGPDiscModal();
    });
    document.body.appendChild(overlay);
  }
  return overlay;
}

/**
 * Open a floating discussion modal for a game plan play.
 * Called via data-action="openGamePlanPlayDiscussion" with the play's disc ID.
 */
async function openGamePlanPlayDiscussion(discPlayId, trigger) {
  if (!discPlayId) return;

  // Find the matching play in the playbook
  const play = Array.isArray(plays)
    ? plays.find((p) => getPlayThreadId(p) === discPlayId)
    : null;
  if (!play) {
    showToast("Play not found in playbook", { duration: 2000, type: "error" });
    return;
  }

  const overlay = _getOrCreateDiscModal();
  const body = document.getElementById("gpDiscModalBody");
  const title = document.getElementById("gpDiscModalTitle");
  if (!body || !title) return;

  const label = [play.formation, play.play].filter(Boolean).join(" ");
  title.innerHTML = `${communicationIcon("message-circle")} ${escapeHtml(label || "Discussion")}`;
  body.innerHTML = "";

  overlay.classList.add("visible");
  overlay.setAttribute("aria-hidden", "false");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "game-plan-discussion",
      scrollElement: body,
      blocking: true,
      exclusive: false,
      safeArea: true,
      returnFocus: trigger,
    });
  }

  await renderDiscussionSection(play, body);
}

function closeGPDiscModal() {
  const overlay = document.getElementById("gpDiscModalOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer(overlay);
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
}

// ── Wristband Cell Popup Discussion ──────────────────────────────────────────

/**
 * Open discussion for the play currently loaded in the wristband cell popup.
 * Called via data-action="openWristbandCellDiscussion".
 */
async function openWristbandCellDiscussion() {
  const cell = typeof currentEditingCell !== "undefined" ? currentEditingCell : null;
  if (!cell) { showToast("No cell selected", { duration: 1500 }); return; }

  const cardData = Array.isArray(wristbandCards) ? wristbandCards[cell.cardIdx]?.data : null;
  const play = cardData ? cardData[cell.cellIdx] : null;
  if (!play) { showToast("No play in this cell", { duration: 1500 }); return; }

  const overlay = _getOrCreateDiscModal();
  const body = document.getElementById("gpDiscModalBody");
  const title = document.getElementById("gpDiscModalTitle");
  if (!body || !title) return;

  const label = [play.formation, play.play].filter(Boolean).join(" ");
  title.innerHTML = `${communicationIcon("message-circle")} ${escapeHtml(label || "Discussion")}`;
  body.innerHTML = "";

  overlay.classList.add("visible");
  overlay.setAttribute("aria-hidden", "false");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "game-plan-discussion",
      scrollElement: body,
      blocking: true,
      exclusive: false,
      safeArea: true,
    });
  }

  await renderDiscussionSection(play, body);
}

// ── Phase 9: Ask Coach & Question Links ──────────────────────────────────────

/**
 * Pre-select the question type in the root composer for a given play.
 * data-action="discAskCoachQuestion" data-arg="{playId}"
 */
function discAskCoachQuestion(playId, el) {
  const scopeRoot = _discResolveScope(el, playId);
  const composer = _discRootComposer(scopeRoot);
  const textarea = composer?.querySelector("textarea.disc-textarea") || null;
  switchDiscComposerType(`${playId}::question`, el);
  if (textarea) {
    const phone = _discPhoneKeyboardSend();
    textarea.focus({ preventScroll: phone });
    if (!phone) scrollElementWithinPanel(textarea, { behavior: "smooth", block: "nearest" });
  }
}

/**
 * Copy a deep link to a specific question to the clipboard.
 * data-action="discCopyQuestionLink" data-arg="{postId}"
 */
async function discCopyQuestionLink(postId) {
  const playId = _discLastPlayId;
  if (!playId || !postId) return;
  const url = `${window.location.origin}${window.location.pathname}?disc=${encodeURIComponent(playId)}&post=${encodeURIComponent(postId)}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Question link copied!", { duration: 2500, type: "success" });
  } catch (_) {
    showToast("Copy failed — try selecting the URL manually.", { duration: 3000, type: "error" });
  }
}

// ── URL deep-link: ?disc={playId}&post={postId} ───────────────────────────────
function _discHighlightPost(targetEl) {
  targetEl.classList.add("disc-post--highlighted");
  targetEl.tabIndex = -1;
  targetEl.focus({ preventScroll: true });
  scrollElementWithinPanel(targetEl, { behavior: "smooth", block: "center" });
  setTimeout(() => targetEl.classList.remove("disc-post--highlighted"), 4000);
}

// ── Wire file inputs whenever a composer is rendered ─────────────────────────

/**
 * On page load with ?disc={playId}, find the matching play and open the workflow
 * panel so the deep link resolves to the correct discussion.
 * Runs after DOMContentLoaded so the playbook is accessible.
 */
document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.search);
  const playId = params.get("disc");
  if (!playId) return;
  // Poll briefly until plays array is populated (async playbook load)
  let attempts = 0;
  const interval = setInterval(() => {
    if (typeof plays === "undefined" || !Array.isArray(plays) || plays.length === 0) {
      if (++attempts > 20) clearInterval(interval); // give up after ~5 s
      return;
    }
    clearInterval(interval);
    if (typeof openDiscussionForPlayId === "function") {
      openDiscussionForPlayId(playId, { postId: params.get("post") });
    }
  }, 250);
});

function _discSenderRow(bodyEl, id) {
  return bodyEl?.querySelector(`[data-disc-client-post="${CSS.escape(String(id))}"]`) || null;
}

function _discRefreshVisibleThreads() {
  if (!_discAuthUser() || navigator.onLine === false || document.visibilityState === "hidden") return;
  document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach((bodyEl) => {
    if (!bodyEl._discView || !bodyEl.getClientRects().length || bodyEl.closest("[hidden], [inert], [aria-hidden='true']")) return;
    _discLoadBody(bodyEl.dataset.discPlayId, bodyEl.dataset.discPlaySig, bodyEl, {
      postId: bodyEl._discView.targetPostId, refresh: true,
    });
  });
}

window.addEventListener("online", _discRefreshVisibleThreads);
document.addEventListener("visibilitychange", _discRefreshVisibleThreads);
setInterval(() => {
  _discRefreshVisibleThreads();
  if (typeof _pportRefreshVisibleQuestions === "function") _pportRefreshVisibleQuestions();
}, 5000);

function _discAwaitingReview(job) {
  return ["pending", "pending_review"].includes(job?.moderationStatus);
}

function _discOutgoingBelongs(job) {
  const user = _discAuthUser();
  return user && job?.teamId && job.teamId === user.teamId && job.owner === (user.d1UserId || user.username);
}

function _discSenderState(job) {
  if (job.state === "saving") return "Saving…";
  if (_discAwaitingReview(job)) return "Awaiting review · only you can see this here";
  if (job.state === "waiting-sign-in") return "Sign in to send";
  if (job.state === "failed") return "Couldn’t send";
  if (navigator.onLine === false) return "Offline · will send when connected";
  if (job.lastError) return "Waiting to retry";
  return "Sending…";
}

function _discEnsureReplyList(bodyEl, rootId) {
  const existing = _discRepliesInScope(bodyEl, rootId);
  if (existing) return existing;
  const slot = _discReplySlotInScope(bodyEl, rootId);
  if (!slot) return null;
  const list = document.createElement("div");
  list.className = "disc-replies";
  list.dataset.discReplies = rootId;
  slot.before(list);
  return list;
}

function _discOutgoingFitsView(bodyEl, job) {
  const target = bodyEl._discView?.targetPostId;
  return !target || target === (job.sentPostId || job.id) || Boolean(_discPostInScope(bodyEl, job.parentPostId));
}

function _discPaintSenderRow(bodyEl, job) {
  if (bodyEl.dataset.discPlayId !== job.playId) return;
  let row = _discSenderRow(bodyEl, job.id);
  if (!_discOutgoingFitsView(bodyEl, job) || _discPostInScope(bodyEl, job.sentPostId || job.id)) {
    row?.remove();
    return;
  }
  if (row?.querySelector("[data-outgoing-edit]")) return;
  const list = _discPostsRoot(bodyEl);
  if (!list) return;
  const parent = _discPostInScope(bodyEl, job.parentPostId);
  const rootId = job.rootPostId || parent?.closest(".disc-post:not(.disc-post--reply)")?.dataset.postId || job.parentPostId;
  const branch = rootId ? _discEnsureReplyList(bodyEl, rootId) : null;
  if (!row) {
    row = document.createElement("article");
    row.className = `disc-post disc-post--outgoing${job.parentPostId ? " disc-post--reply" : ""}`;
    row.dataset.discClientPost = job.id;
    row.dataset.outgoingId = job.id;
    row.dataset.postType = job.postType || "comment";
    row.innerHTML = `<div class="disc-post-content">
      <div class="disc-post-meta"><strong>You${job.parentPostId ? " · Reply" : job.postType === "question" ? " · Question" : ""}</strong></div>
      <p class="disc-post-body disc-outbox-message"></p>
      <p class="disc-sender-state" data-disc-sender-state role="status"></p>
      <div class="disc-outbox-controls" hidden></div>
    </div>`;
    list.querySelector(".disc-empty:not(.disc-filter-empty)")?.remove();
    (branch || list).appendChild(row);
  } else if (branch && row.parentElement !== branch) {
    branch.appendChild(row);
  }
  row.querySelector(".disc-outbox-message").textContent = job.body || "";
  const state = row.querySelector("[data-disc-sender-state]");
  const statusText = _discSenderState(job);
  if (state.textContent !== statusText) state.textContent = statusText;
  row.dataset.deliveryState = job.state;
  const controls = row.querySelector(".disc-outbox-controls");
  const canRetry = !(Number(job.leaseUntil) > Date.now()) && (job.state === "failed" || job.state === "waiting-sign-in" ||
    (job.state === "queued" && (job.lastError || navigator.onLine === false)));
  if (!canRetry) {
    controls.hidden = true;
    controls.replaceChildren();
  } else if (!controls.querySelector("button") || controls._discEditable !== Boolean(job.editable)) {
    const id = escapeAttr(job.id);
    controls._discEditable = Boolean(job.editable);
    controls.hidden = false;
    controls.innerHTML = `<button type="button" class="btn btn-sm" data-action="pportRetryOutgoing" data-arg="${id}">Retry</button>
      ${job.editable ? `<button type="button" class="btn btn-sm" data-action="pportEditOutgoing" data-arg="${id}">Edit</button>` : ""}
      <button type="button" class="btn btn-sm" data-action="pportDiscardOutgoing" data-arg="${id}">Discard</button>`;
  }
}

function _discUpdateOutgoing(job, previousId = "") {
  _discOutgoingRevision += 1;
  const remove = previousId || (job?.state === "sent" && !_discAwaitingReview(job) ? job.id : "");
  if (remove) _discOutgoing.delete(remove);
  if (_discOutgoingBelongs(job) && (job.state !== "sent" || _discAwaitingReview(job))) _discOutgoing.set(job.id, job);
  document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach((bodyEl) => {
    if (remove) _discSenderRow(bodyEl, remove)?.remove();
    if (_discOutgoing.has(job?.id)) _discPaintSenderRow(bodyEl, job);
  });
}

function _discRefreshOutgoing(bodyEl) {
  for (const job of _discOutgoing.values()) _discPaintSenderRow(bodyEl, job);
  if (_discOutgoingLoad || !window.discussionOutbox?.list) return;
  const revision = _discOutgoingRevision;
  const user = _discAuthUser();
  _discOutgoingLoad = window.discussionOutbox.list().then((jobs) => {
    if (user !== _discAuthUser() || revision !== _discOutgoingRevision) return;
    for (const job of jobs) _discUpdateOutgoing(job);
  }).catch(() => {}).finally(() => { _discOutgoingLoad = null; });
}

function _discAppendDelivered(job, post) {
  if (!job?.playId || !post || post.moderationStatus !== "approved") return;
  _discInvalidateThreadCache(job.playId);
  document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach((bodyEl) => {
    if (bodyEl.dataset.discPlayId !== String(job.playId)) return;
    const composer = _discRootComposer(bodyEl);
    if (composer?._discLastSubmitted === job.id) {
      const status = composer.querySelector("[data-disc-composer-receipt]");
      status.innerHTML = `${communicationIcon("check")} Sent`;
    }
    const outgoing = _discSenderRow(bodyEl, job.id);
    if (!_discOutgoingFitsView(bodyEl, job)) { outgoing?.remove(); return; }
    if (_discPostInScope(bodyEl, post.id)) { outgoing?.remove(); return; }
    const parent = post.parentPostId || job.parentPostId;
    const rootId = post.rootPostId || job.rootPostId || parent;
    const list = parent ? _discEnsureReplyList(bodyEl, rootId) : _discPostsRoot(bodyEl);
    if (!list) return;
    list.querySelector(".disc-empty")?.remove();
    const markup = _discPostHtml(post, job.playId, Boolean(parent), true);
    if (outgoing?.parentElement === list) outgoing.outerHTML = markup;
    else {
      outgoing?.remove();
      list.insertAdjacentHTML("beforeend", markup);
    }
    const countEl = _discCountInScope(bodyEl);
    if (countEl && !parent) {
      countEl.textContent = String(Math.max(0, parseInt(countEl.textContent || "0", 10) + 1));
    }
  });
  _discOutgoing.delete(job.id);
}

document.addEventListener("discussion-outbox-delivered", (event) => {
  _discAppendDelivered(event.detail?.job, event.detail?.data?.post);
});
document.addEventListener("discussion-outbox-changed", ({ detail = {} }) => {
  const { job, previousId } = detail;
  if (job || previousId) _discUpdateOutgoing(job, previousId);
  else document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach(_discRefreshOutgoing);
});
window.addEventListener("bc-auth-context-changed", () => {
  _discThreadCache.clear();
  _discReactionIntents.clear();
  _discOutgoing.clear();
  _discOutgoingRevision += 1;
  _discCurrentUserId = undefined;
  _discCloseAllReplyComposers();
  document.querySelectorAll("[data-disc-scope][data-disc-play-id]").forEach((bodyEl) => {
    _discLoadControllers.get(bodyEl)?.abort();
    bodyEl.replaceChildren();
  });
});

/**
 * Wire attachment-related inputs in new composer nodes.
 * Called from openDiscReplyComposer and renderDiscussionSection.
 */
function _discWireComposerAttachments(container) {
  if (!container) return;
  _discWireAttachmentInputs(container);
}
