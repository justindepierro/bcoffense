// ============ Installation Tracker ============
// Tracks which offensive components have been installed (taught/repped)
// and provides a readiness rating for each play

/**
 * Component categories that map to play object fields
 * Each play is rated on up to 10 of these components
 */
const INSTALL_CATEGORIES = [
  { id: "personnel", label: "Personnel", icon: "👥", field: "personnel" },
  { id: "formation", label: "Formations", icon: "📐", field: "formation" },
  { id: "motion", label: "Motions", icon: "➡️", field: "motion" },
  { id: "shift", label: "Shifts", icon: "↔️", field: "shift" },
  { id: "protection", label: "Protections", icon: "🛡️", field: "protection" },
  { id: "basePlay", label: "Concepts", icon: "🧠", field: "basePlay" },
  { id: "tempo", label: "Tempos", icon: "⏱️", field: "tempo" },
  { id: "back", label: "Backfield", icon: "🏃", field: "back" },
  { id: "play", label: "Plays", icon: "🏈", field: "play" },
  { id: "formTag", label: "Form Tags", icon: "🏷️", field: "formTag" },
];

// ============ Data Management ============

/**
 * Load installation data from localStorage
 * Caches the result to avoid re-parsing on every per-play call.
 * @returns {{ installed: Object<string, string[]>, order: Object<string, string[]> }}
 */
let _installDataCache = null;
// Reporting must distinguish a missing or unreadable checklist from a
// checklist where the coach has explicitly cleared every component.
function readTeachingRecord() {
  if (!canAccessTab("installation")) return null;
  try {
    const empty = { installed: {}, order: {} };
    const raw = storageManager.get(STORAGE_KEYS.INSTALLATION, empty, { throwOnError: true });
    const installed = raw?.installed;
    if (!installed || typeof installed !== "object" || Array.isArray(installed) ||
        !Object.values(installed).every(Array.isArray)) return null;
    return { raw, checklist: raw === empty ? null : normalizeInstallationDataRecord(raw) };
  } catch {
    return null;
  }
}

function getTeachingChecklist() {
  return readTeachingRecord()?.checklist || null;
}

function getInstallationData() {
  try {
    if (_installDataCache) return _installDataCache;
    _installDataCache = storageManager.get(STORAGE_KEYS.INSTALLATION, {
      installed: {},
      order: {},
    });
    return _installDataCache;
  } catch (err) {
    console.error("getInstallationData error:", err);
    return { installed: {}, order: {} };
  }
}

/**
 * Save installation data to localStorage
 */
function saveInstallationData(data) {
  _installDataCache = null; // invalidate cache
  const saved = storageManager.set(STORAGE_KEYS.INSTALLATION, data);
  if (!saved) showToast("Installation changes could not be saved.", { type: "error" });
  return saved;
}

const INSTALLATION_TEMPLATES_KEY = STORAGE_KEYS.INSTALLATION_TEMPLATES;

function _normalizeInstallValueList(values) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );
}

function normalizeInstallationDataRecord(data) {
  const source = data && typeof data === "object" ? data : {};
  const installed = {};
  const order = {};

  INSTALL_CATEGORIES.forEach((cat) => {
    installed[cat.id] = _normalizeInstallValueList(
      source.installed?.[cat.id],
    );
    const orderedValues = _normalizeInstallValueList(source.order?.[cat.id]);
    if (orderedValues.length > 0) {
      order[cat.id] = orderedValues;
    }
  });

  return { installed, order };
}

function _countInstalledComponents(installed) {
  return Object.values(installed || {}).reduce(
    (sum, values) => sum + (Array.isArray(values) ? values.length : 0),
    0,
  );
}

function _countInstalledCategories(installed) {
  return Object.values(installed || {}).filter(
    (values) => Array.isArray(values) && values.length > 0,
  ).length;
}

function normalizeInstallationTemplateRecord(record, index = 0) {
  const source = record && typeof record === "object" ? record : {};
  const data = normalizeInstallationDataRecord(source);
  const componentCount = _countInstalledComponents(data.installed);
  const categoryCount = _countInstalledCategories(data.installed);

  return {
    id: source.id ?? `install-template-${Date.now()}-${index}`,
    name: String(source.name || `Installation Template ${index + 1}`),
    savedAt: source.savedAt || "",
    templateKind: "installation",
    componentCount: Number(source.componentCount || componentCount) || componentCount,
    categoryCount: Number(source.categoryCount || categoryCount) || categoryCount,
    installed: data.installed,
    order: data.order,
    smartBasePlays: Boolean(source.smartBasePlays),
  };
}

function getInstallationTemplates() {
  const stored = storageManager.get(INSTALLATION_TEMPLATES_KEY, []);
  const rawTemplates = Array.isArray(stored)
    ? stored
    : stored && typeof stored === "object"
      ? Object.values(stored)
      : [];
  const templates = rawTemplates.map((record, index) =>
    normalizeInstallationTemplateRecord(record, index),
  );
  const needsRepair =
    !Array.isArray(stored) ||
    rawTemplates.some(
      (record) =>
        !record ||
        typeof record !== "object" ||
        !record.id ||
        !record.name ||
        !record.installed,
    );

  if (needsRepair) {
    storageManager.set(INSTALLATION_TEMPLATES_KEY, templates);
  }

  return templates;
}

function _saveInstallationTemplates(templates) {
  const saved = storageManager.set(
    INSTALLATION_TEMPLATES_KEY,
    Array.isArray(templates) ? templates : [],
  );
  if (!saved) showToast("Installation templates could not be saved.", { type: "error" });
  return saved;
}

function _buildInstallationTemplate(name) {
  const data = normalizeInstallationDataRecord(getInstallationData());
  return {
    id: `install-template-${Date.now()}`,
    name: name.trim(),
    savedAt: new Date().toISOString(),
    templateKind: "installation",
    componentCount: _countInstalledComponents(data.installed),
    categoryCount: _countInstalledCategories(data.installed),
    installed: safeDeepClone(data.installed),
    order: safeDeepClone(data.order),
    smartBasePlays: Boolean(installSmartBasePlays),
  };
}

function _installationTemplateMeta(template) {
  const savedTime = template.savedAt
    ? new Date(template.savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "Unknown date";

  return {
    savedTime,
    componentText: `${template.componentCount || 0} installed component${(template.componentCount || 0) === 1 ? "" : "s"}`,
    categoryText: `${template.categoryCount || 0} categor${(template.categoryCount || 0) === 1 ? "y" : "ies"}`,
  };
}

async function saveInstallationTemplate() {
  try {
    const current = normalizeInstallationDataRecord(getInstallationData());
    const componentCount = _countInstalledComponents(current.installed);
    if (componentCount === 0) {
      const ok = await showConfirm(
        "No components are currently marked installed. Save an empty installation template?",
        {
          title: "Empty Installation Template",
          icon: "📦",
          confirmText: "Save Empty",
        },
      );
      if (!ok) return;
    }

    const name = await showPrompt(
      "Name this installation template:",
      `Installation Template ${new Date().toLocaleDateString()}`,
      {
        title: "Save Installation Template",
        icon: "📦",
        placeholder: "e.g. Week 1 base install, Spring install",
      },
    );
    if (!name || !name.trim()) return;

    let templates = getInstallationTemplates();
    const nextTemplate = _buildInstallationTemplate(name);
    const existingIdx = templates.findIndex(
      (template) =>
        String(template.name || "").toLowerCase() ===
        nextTemplate.name.toLowerCase(),
    );

    if (existingIdx >= 0) {
      const existing = templates[existingIdx];
      const ok = await showConfirm(
        `Replace existing template <strong>${escapeHtml(existing.name)}</strong>?`,
        {
          title: "Replace Template",
          icon: "📦",
          confirmText: "Replace",
          danger: true,
        },
      );
      if (!ok) return;
      templates = getInstallationTemplates();
      const currentIdx = templates.findIndex((template) => template.id === existing.id);
      if (JSON.stringify(templates[currentIdx]) !== JSON.stringify(existing)) {
        showToast("The installation template changed. Review it before replacing.", { type: "warning" });
        return;
      }
      nextTemplate.id = existing.id;
      templates.splice(currentIdx, 1, nextTemplate);
    } else {
      templates.unshift(nextTemplate);
    }

    if (!_saveInstallationTemplates(templates)) return;
    showToast(`Saved installation template "${nextTemplate.name}"`, {
      type: "success",
    });
  } catch (err) {
    console.error("saveInstallationTemplate error:", err);
    showToast("❌ Error saving installation template.", {
      duration: 4000,
      type: "error",
    });
  }
}

async function openInstallationTemplatesMenu() {
  const templates = getInstallationTemplates();
  if (templates.length === 0) {
    showToast("No installation templates yet. Use Template to save one.", {
      type: "info",
      duration: 3500,
    });
    return;
  }

  const choice = await showListPicker(
    "Pick a reusable installation template:",
    templates.map((template) => {
      const meta = _installationTemplateMeta(template);
      return {
        value: String(template.id),
        label: template.name || "Untitled Template",
        sublabel: `${meta.componentText} • ${meta.categoryText}`,
        meta: meta.savedTime,
        badge: "Install",
      };
    }),
    { title: "Installation Templates", icon: "📦" },
  );
  if (!choice) return;

  const action = await showListPicker(
    "Choose what to do with this template:",
    [
      {
        value: "merge",
        label: "Apply to current tracker",
        sublabel: "Adds installed components and keeps current progress",
        badge: "Merge",
      },
      {
        value: "replace",
        label: "Replace current tracker",
        sublabel: "Uses the template as the full installation state",
        badge: "Replace",
      },
      {
        value: "delete",
        label: "Delete template",
        sublabel: "Removes this saved installation template",
        badge: "Delete",
      },
    ],
    { title: "Installation Template", icon: "📦" },
  );
  if (!action) return;

  if (action === "delete") await _deleteInstallationTemplate(choice);
  else await _loadInstallationTemplate(choice, action);
}

function _mergeInstallationTemplateData(template) {
  const current = normalizeInstallationDataRecord(getInstallationData());
  const incoming = normalizeInstallationDataRecord(template);
  const next = normalizeInstallationDataRecord(current);

  INSTALL_CATEGORIES.forEach((cat) => {
    next.installed[cat.id] = Array.from(
      new Set([
        ...(next.installed[cat.id] || []),
        ...(incoming.installed[cat.id] || []),
      ]),
    );
    const mergedOrder = Array.from(
      new Set([
        ...(incoming.order[cat.id] || []),
        ...(next.order[cat.id] || []),
      ]),
    );
    if (mergedOrder.length > 0) next.order[cat.id] = mergedOrder;
  });

  return next;
}

function _refreshInstallationTemplateViews() {
  renderInstallation();
  if (typeof renderPlaybook === "function") {
    renderPlaybook();
  }
}

async function _loadInstallationTemplate(templateId, mode = "merge") {
  const templates = getInstallationTemplates();
  const template = templates.find(
    (item) => String(item.id) === String(templateId),
  );
  if (!template) return;

  const isReplace = mode === "replace";
  const before = JSON.stringify(storageManager.get(STORAGE_KEYS.INSTALLATION));
  const actionText = isReplace ? "replace the current tracker" : "apply to the current tracker";
  const ok = await showConfirm(
    `Load <strong>${escapeHtml(template.name)}</strong> and ${actionText}?`,
    {
      title: "Load Installation Template",
      icon: "📦",
      confirmText: isReplace ? "Replace" : "Apply",
      danger: isReplace,
    },
  );
  if (!ok) return;
  const latest = getInstallationTemplates().find((item) => String(item.id) === String(templateId));
  if (JSON.stringify(latest) !== JSON.stringify(template) ||
      (isReplace && JSON.stringify(storageManager.get(STORAGE_KEYS.INSTALLATION)) !== before)) {
    showToast("The tracker or template changed. Review it before loading.", { type: "warning" });
    return;
  }

  _installDataCache = null;
  const nextData = isReplace
    ? normalizeInstallationDataRecord(template)
    : _mergeInstallationTemplateData(template);
  if (!saveInstallationData(nextData)) return;
  if (isReplace) {
    installSmartBasePlays = Boolean(template.smartBasePlays);
  }
  _refreshInstallationTemplateViews();
  const reopen = document.querySelector('#installation [data-action="openInstallationTemplatesMenu"]:not([role="menuitem"])');
  if (reopen?.getClientRects().length) focusLayerElement(reopen);
  showToast(
    `${isReplace ? "Loaded" : "Applied"} installation template "${template.name}"`,
    { type: "success" },
  );
}

async function _deleteInstallationTemplate(templateId) {
  const templates = getInstallationTemplates();
  const template = templates.find(
    (item) => String(item.id) === String(templateId),
  );
  if (!template) return;
  const ok = await showConfirm(
    `Delete template <strong>${escapeHtml(template.name)}</strong>?`,
    {
      title: "Delete Template",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    },
  );
  if (!ok) return;

  const latest = getInstallationTemplates();
  if (JSON.stringify(latest.find((item) => String(item.id) === String(templateId))) !== JSON.stringify(template)) {
    showToast("The installation template changed. Review it before deleting.", { type: "warning" });
    return;
  }
  if (!_saveInstallationTemplates(latest.filter((item) => String(item.id) !== String(templateId)))) return;
  showToast("Template deleted", { type: "success" });
}

/**
 * Extract unique values for each component category from the playbook
 * @returns {Object<string, string[]>} - Map of categoryId to sorted unique values
 */

/**
 * Derive a "base" play name for grouping variations.
 *
 * Uses BOTH BasePlay and Play, and aggressively strips things that
 * "look like" tags:
 *  - Position letters (X/Z/Y/F/H/RB/TB/TE/WR/SL) at the front
 *  - Trailing short all‑caps tokens (LT/RT/QK/etc.)
 *  - Parenthetical / bracketed notes anywhere: (RPO), [SHOT], etc.
 *  - Very short all‑caps words that commonly behave like tags.
 */

/**
 * For a given smart base play name, return all underlying raw Play values
 * that map to it (unique, trimmed strings).
 */

/**
 * Toggle a component's installation status
 */
function toggleComponentInstalled(categoryId, value) {
  const data = getInstallationData();
  if (!data.installed[categoryId]) data.installed[categoryId] = [];

  // In smart base plays mode, toggling a "play" value represents a base
  // concept and should fan out to all underlying raw Play strings.
  if (categoryId === "play" && installSmartBasePlays) {
    const rawPlays = getRawPlayNamesForBase(value);
    if (rawPlays.length === 0) return;

    const installed = data.installed[categoryId];
    const installedSet = new Set(
      installed.map((v) => v.trim()).filter(Boolean),
    );
    const allInstalled = rawPlays.every((name) => installedSet.has(name));

    if (allInstalled) {
      // Uninstall all plays in this base group
      const toRemove = new Set(rawPlays);
      data.installed[categoryId] = installed.filter(
        (v) => !toRemove.has(v.trim()),
      );
    } else {
      // Install any missing plays in this base group
      rawPlays.forEach((name) => {
        if (!installedSet.has(name)) installed.push(name);
      });
      data.installed[categoryId] = installed;
    }

    saveInstallationData(data);
    return;
  }

  const idx = data.installed[categoryId].indexOf(value);
  if (idx >= 0) {
    data.installed[categoryId].splice(idx, 1);
  } else {
    data.installed[categoryId].push(value);
  }

  saveInstallationData(data);
}

/**
 * Set all items in a category as installed or uninstalled
 */
function setAllCategoryInstalled(categoryId, installed, allValues) {
  const data = getInstallationData();
  data.installed[categoryId] = installed ? [...allValues] : [];
  return saveInstallationData(data);
}

// ============ Star Rating System ============

/**
 * Calculate the installation star rating for a play (0-10)
 * Each component of the play that is installed earns 1 star
 * Components that don't apply (empty) are not counted against the play
 *
 * @param {Object} play - The play object
 * @returns {{ stars: number, maxStars: number, details: Array<{category: string, value: string, installed: boolean}> }}
 */

/**
 * Render star rating HTML (video game style)
 * @param {number} stars - Number of filled stars
 * @param {number} maxStars - Total possible stars
 * @param {string} [size='sm'] - Size: 'sm', 'md', 'lg'
 * @returns {string} HTML string
 */

/**
 * Get CSS class for star rating level
 */

// ============ Installation Page Rendering ============

let installActiveCategory = null;
let installSearchTerm = "";
// When true and the active category is "play", the Plays list groups
// variations by their base concept (using the BasePlay column when
// available and a heuristic fallback on the Play column).
let installSmartBasePlays = false;

/**
 * Initialize the installation page
 */
function initInstallation() {
  renderInstallation();
}

/**
 * Debounced render for search input — avoids full re-render on every keystroke
 */
const debouncedRenderInstallation = debounce(renderInstallation, 150);

/**
 * Render the full installation page
 */

/**
 * Render the detail panel for the active category
 */

// ============ Bulk Actions ============

function installAll(categoryId) {
  const components = extractComponentsFromPlaybook();
  const allValues = components[categoryId] || [];
  const saved = setAllCategoryInstalled(categoryId, true, allValues);
  renderInstallation();
  if (!saved) return;
  showToast(
    `✅ All ${INSTALL_CATEGORIES.find((c) => c.id === categoryId)?.label || ""} marked as installed`,
  );
}

function uninstallAll(categoryId) {
  const saved = setAllCategoryInstalled(categoryId, false, []);
  renderInstallation();
  if (!saved) return;
  showToast(
    `Cleared all ${INSTALL_CATEGORIES.find((c) => c.id === categoryId)?.label || ""}`,
  );
}

// ============ Drag to Reorder ============

let installDragItem = null;

function installDragStart(event, categoryId, value) {
  installDragItem = { categoryId, value };
  event.dataTransfer.effectAllowed = "move";
  event.target.closest(".install-item")?.classList.add("install-dragging");
}

function installDragDrop(event, categoryId, targetValue) {
  event.preventDefault();
  const source = installDragItem;
  endInstallDrag();
  if (!source || source.categoryId !== categoryId) return;

  const data = getInstallationData();
  const installed = data.installed[categoryId] || [];
  if (installed.includes(source.value) !== installed.includes(targetValue)) return;
  const order = getInstallDisplayOrder(categoryId);
  const fromIdx = order.indexOf(source.value);
  const toIdx = order.indexOf(targetValue);

  if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
    order.splice(fromIdx, 1);
    order.splice(toIdx, 0, source.value);
    data.order[categoryId] = order;
    saveInstallationData(data);
    renderInstallation();
  }
}

function endInstallDrag() {
  installDragItem = null;
  document
    .querySelectorAll(".install-dragging")
    .forEach((el) => el.classList.remove("install-dragging"));
}

// ============ Button-based Reorder (phone, drag-free) ============

/**
 * Compute a category's component values in display order:
 * installed-first, then custom order (data.order), then alphabetical.
 * Shared by the checklist render and the Move Up/Down buttons so the
 * phone controls reorder exactly what the user sees.
 */
function getInstallDisplayOrder(categoryId, components = extractComponentsFromPlaybook(), data = getInstallationData()) {
  const allItems = components[categoryId] || [];
  const installedArr = data.installed[categoryId] || [];
  const order = data.order[categoryId] || [];
  const orderIndex = (v) => {
    const i = order.indexOf(v);
    return i === -1 ? Infinity : i;
  };
  return [...allItems].sort((a, b) => {
    const aIn = installedArr.includes(a) ? 0 : 1;
    const bIn = installedArr.includes(b) ? 0 : 1;
    if (aIn !== bIn) return aIn - bIn;
    const ao = orderIndex(a);
    const bo = orderIndex(b);
    if (ao !== bo) return ao - bo;
    return a.toLowerCase().localeCompare(b.toLowerCase());
  });
}

function getInstallSearchMatches(values) {
  const query = installSearchTerm.trim().toLowerCase();
  return query ? values.filter((value) => value.toLowerCase().includes(query)) : values;
}

/**
 * Move an install item one slot up (delta -1) or down (delta +1) within its
 * install-state group. Persists the full visible order so the move sticks.
 */
function moveInstallItem(categoryId, value, delta) {
  if (!categoryId || value == null) return;
  const display = getInstallDisplayOrder(categoryId);
  const visible = getInstallSearchMatches(display);
  const idx = display.indexOf(value);
  const visibleIndex = visible.indexOf(value);
  if (visibleIndex < 0) return;
  const target = display.indexOf(visible[visibleIndex + delta]);
  if (target < 0) return;

  const data = getInstallationData();
  const installedArr = data.installed[categoryId] || [];
  // Keep installed-first grouping stable: only swap within the same group.
  if (installedArr.includes(value) !== installedArr.includes(display[target])) {
    return;
  }

  [display[idx], display[target]] = [display[target], display[idx]];
  data.order[categoryId] = display;
  saveInstallationData(data);
  renderInstallation();
}

function moveInstallItemUp(el) {
  if (el) moveInstallItem(el.dataset.cat, el.dataset.val, -1);
}

function moveInstallItemDown(el) {
  if (el) moveInstallItem(el.dataset.cat, el.dataset.val, 1);
}

// ============ Readiness Modal ============

/**
 * Show a modal listing plays for a given readiness level
 * @param {'ready'|'partial'|'none'} type
 */

// ============ Playbook Integration ============

/**
 * Get the star badge HTML for a play (used in playbook table rows)
 */

/**
 * Get detailed install tooltip HTML for a play (used in playbook hover preview)
 */
// ============ Smart Installation Report ============

/**
 * Generate a comprehensive smart installation report
 * Analyzes the entire playbook to produce prioritized install recommendations
 *
 * The algorithm scores every uninstalled component across several dimensions:
 *   1. GAME-READY UNLOCK — how many plays would become fully installed
 *   2. NEAR-READY LIFT   — how many "almost there" plays get closer
 *   3. BREADTH IMPACT    — total # of plays that use this component
 *   4. VARIETY BONUS      — does it unlock new formations/personnel combos?
 *   5. CLUSTER SYNERGY    — installing this + one more finishes a group of plays
 *
 * Returns structured data consumed by the rendering function.
 */


/**
 * Render and show the Smart Installation Report modal
 */


/**
 * Print a professional version of the Smart Installation Report
 */


// ============ Delegation Helper Functions ============

/** Select a category and reset search */
function selectInstallCategory(catId) {
  installActiveCategory = catId;
  installSearchTerm = "";
  renderInstallation();
  if (document.body.classList.contains("shell-phone")) {
    const heading = document.getElementById("installCategoryTitle");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }
}

/** Handle search input */
function installSearch(val) {
  installSearchTerm = val;
  debouncedRenderInstallation();
}

/** Toggle smart base plays checkbox */
function toggleSmartBasePlays() {
  installSmartBasePlays = !installSmartBasePlays;
  renderInstallation();
}

/** Toggle a component's installed state and re-render */
function installToggleItem(event) {
  const target = event?.target?.closest("[data-onchange='installToggleItem']");
  const cat = target?.dataset ? target.dataset.cat : null;
  const val = target?.dataset ? target.dataset.val : null;
  if (cat && val) {
    toggleComponentInstalled(cat, val);
    renderInstallation();
  }
}

/** Toggle sir section collapsed state */
function toggleSirCollapse(el) {
  const section = el ? el.closest(".sir-section") || el.parentElement : null;
  if (!section) return;
  const collapsed = section.classList.toggle("sir-section-collapsed");
  el.setAttribute("aria-expanded", String(!collapsed));
}

// ============ Container-Scoped Delegation ============

document.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("installation");
  if (!container) return;

  // ── Drag delegation for install items ──
  container.addEventListener("dragstart", (e) => {
    const el = e.target.closest("[data-drag='installItem']");
    if (el) installDragStart(e, el.dataset.cat, el.dataset.val);
  });
  container.addEventListener("dragover", (e) => {
    const el = e.target.closest("[data-drag='installItem']");
    if (el) e.preventDefault();
  });
  container.addEventListener("drop", (e) => {
    const el = e.target.closest("[data-drag='installItem']");
    if (el) installDragDrop(e, el.dataset.cat, el.dataset.val);
  });
  container.addEventListener("dragend", endInstallDrag);
});

// Collect exact missing components from resolved calls only. A shared component
// can occur in multiple periods, both tag slots, or several personnel versions.
function reviewTeachingCall(review, play) {
  const checklist = review.record?.checklist;
  if (!checklist && !review.editable) return null;
  const rating = getPlayInstallRating(play, checklist || { installed: {} });
  if (review.editable) {
    const call = [play.personnel, play.formation, play.play].filter(Boolean).join(" ");
    review.calls.push([play.id, play.personnelVariantId, call, rating.details]);
    for (const item of rating.details) {
      if (!item.value || item.installed) continue;
      const key = JSON.stringify([item.categoryId, item.value]);
      if (!review.items.has(key)) review.items.set(key, { ...item, calls: new Set() });
      review.items.get(key).calls.add(call);
    }
  }
  return checklist ? rating : null;
}

function buildTeachingReview(mode) {
  const record = readTeachingRecord();
  const editable = Boolean(record && canEditUser() && isActionAllowedForRole("saveTeachingSelection"));
  const review = { record, editable, items: new Map(), calls: [] };
  const opponent = mode === "gameplan" ? _gpActiveOpponentKey() : null;
  const html = mode === "gameplan"
    ? _gpTeachingReview(_gpLoadBoards()[opponent] || _gpCreateEmptyBoard(), review)
    : scriptTeachingSummary(review);
  const signature = JSON.stringify([_pbPlaybookWriteSession(), opponent, record?.raw, review.calls, html]);
  return { html, signature, record, editable, items: [...review.items.values()] };
}

function mountTeachingReview(mode, message = "") {
  const root = Array.from(document.querySelectorAll(".teaching-review-" + mode)).at(-1);
  if (!root || !canAccessTab(mode)) return;
  const { html, signature, items, record } = buildTeachingReview(mode);
  const practice = root.querySelector(".gp-practice");
  const expanded = new Set(Array.from(root.querySelectorAll("details[open]"),
    (el) => el.querySelector("summary").textContent.split(" (")[0]));
  const choices = items.map((item, index) => {
    const names = [...item.calls];
    const example = names.slice(0, 2).join(" · ") + (names.length > 2 ? " and " + (names.length - 2) + " more" : "");
    return `<label><input type="checkbox" value="${index}">
      <span><strong>${escapeHtml(item.category)} · ${escapeHtml(item.value)}</strong>
      <small>${escapeHtml(example)}</small></span></label>`;
  }).join("");
  setInnerHTML(root, `${html}<div>
    <div role="status" tabindex="-1">${escapeHtml(message)}</div>
    ${choices ? `<details class="teaching-options">
      <summary tabindex="0">Mark components taught (${items.length})</summary>
      <p>${record.checklist ? "" : "Saving starts your Installation checklist. "}Select only what you taught.
      Each check applies to every play using that component. This adds no reps.</p>
      ${choices}
      <button class="btn btn-primary" data-action="saveTeachingSelection" data-arg="${mode}">Save selected</button>
    </details>` : ""}
  </div>`.replace(/\n\s+/g, " "));
  root.teachingSignature = signature;
  const panel = root.querySelector(".gp-practice");
  if (panel) {
    for (const field of ["input", "select"]) {
      if (practice) panel.querySelector(field).value = practice.querySelector(field).value;
    }
    updatePracticeCoverage({ target: panel });
  }
  for (const el of root.querySelectorAll("details")) {
    if (expanded.has(el.querySelector("summary").textContent.split(" (")[0])) el.open = true;
  }
  if (message) root.querySelector('[role="status"]').focus();
}

function saveTeachingSelection(mode) {
  if (!["gameplan", "script"].includes(mode) || currentActiveTab !== mode ||
      !canAccessTab(mode) || !canAccessTab("installation") || !canEditUser()) return;
  const root = Array.from(document.querySelectorAll(".teaching-review-" + mode)).at(-1);
  if (!root || root.closest('[aria-hidden="true"]')) return;
  const status = root.querySelector('[role="status"]');
  const report = (text) => {
    status.textContent = text;
    status.focus();
  };
  const { items, record, editable, signature } = buildTeachingReview(mode);
  if (!editable || signature !== root.teachingSignature) {
    return report("The checklist or calls changed. Reopen the review before saving.");
  }
  const selected = new Set(Array.from(root.querySelectorAll(".teaching-options input:checked"),
    (input) => items[Number(input.value)]).filter(Boolean));
  if (!selected.size) return report("Select at least one component.");
  // Append to the fresh, unnormalized record. Keep custom keys, order and
  // legacy spellings. Smart base-play toggles would change sibling calls.
  for (const { categoryId, value } of selected) {
    (record.raw.installed[categoryId] ||= []).push(value);
  }
  try {
    if (!saveInstallationData(record.raw)) return report("Could not save. Your selections are still here.");
  } catch {
    return report("Could not save. Your selections are still here.");
  }
  mountTeachingReview(mode, `Marked ${selected.size} component${selected.size === 1 ? "" : "s"} taught.`);
  _refreshInstallationTemplateViews();
}
