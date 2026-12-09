// Call Sheet Sort Logic
// Owns: `CS_SORT_FIELDS`, `csSortCriteria`, `openCsSortModal`,
// `renderCsSortCriteria`, `addCsSortCriteria`, `removeCsSortCriteria`,
// `openCsCustomOrderModal`, `applyCsSort`, `sortPlaysByCriteria`.
// Depends on: callsheet.js globals (callSheet, callSheetSettings, CALLSHEET_CATEGORIES,
//             getCallSheetCategoriesForPage, getCategoryDisplayName, csCategoryOrder,
//             saveCallSheet, renderCallSheet)
//             utils.js (showToast, showReorderModal, trapFocus)

// ============ Sort fields and state ============

const CS_SORT_FIELDS = [
  { value: "personnel", label: "Personnel" },
  { value: "type", label: "Play Type" },
  { value: "tempo", label: "Tempo" },
  { value: "formation", label: "Formation" },
  { value: "basePlay", label: "Base Play" },
  { value: "play", label: "Play Name" },
  { value: "back", label: "Back" },
  { value: "protection", label: "Protection" },
];

let csSortCriteria = [{ field: "personnel", direction: "asc" }];
let csSortCustomOrders = {};
let csSortDraggedIdx = null;
let csSortBaseline = null;

/**
 * Get unique values for a sort field from the call sheet plays
 */
function getCsSortUniqueValues(field, categoryId) {
  const values = new Set();
  const categoriesToScan = categoryId ? [categoryId] : Object.keys(callSheet);

  categoriesToScan.forEach((catId) => {
    const data = callSheet[catId];
    if (!data) return;
    [...(data.left || []), ...(data.right || [])].forEach((play) => {
      if (play && !play._blank && !play._divider && play[field]) {
        values.add(String(play[field]).trim());
      }
    });
  });
  return Array.from(values).sort();
}

/**
 * Compare two values using custom order if available
 */
function csSortCompare(valA, valB, field, direction) {
  const customOrder = csSortCustomOrders[field];

  if (customOrder && customOrder.length > 0) {
    let idxA = customOrder.indexOf(valA);
    let idxB = customOrder.indexOf(valB);
    if (idxA === -1) idxA = customOrder.length + 1;
    if (idxB === -1) idxB = customOrder.length + 1;
    let cmp = idxA - idxB;
    if (direction === "desc") cmp = -cmp;
    return cmp;
  } else {
    const a = String(valA || "").toLowerCase();
    const b = String(valB || "").toLowerCase();
    let cmp = a.localeCompare(b, undefined, { numeric: true });
    if (direction === "desc") cmp = -cmp;
    return cmp;
  }
}

/**
 * Open the call sheet sort modal
 */
function openCsSortModal(categoryId) {
  closeCsSortModal({ returnFocus: false });
  csSortBaseline = {
    sheet: callSheet,
    page: callSheetSettings.currentPage,
    generation: _csAuthGeneration,
  };
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  const displayName = cat ? getCategoryDisplayName(cat) : categoryId;

  // Reset criteria to default if empty
  if (csSortCriteria.length === 0) {
    csSortCriteria = [{ field: "personnel", direction: "asc" }];
  }

  const modalHtml = `
    <div id="csSortOverlay" class="cs-sort-overlay">
      <div class="cs-sort-modal" role="dialog" aria-modal="true" aria-labelledby="csSortTitle">
        <div class="cs-sort-header">
          <h3 id="csSortTitle">⇅ Sort Plays</h3>
          <button class="cs-sort-close" data-action="closeCsSortModal" aria-label="Close sort modal">&times;</button>
        </div>

        <div class="cs-sort-body">
          <p class="cs-sort-desc">Drag to reorder priority. Top criteria sorts first.</p>

          <div id="csSortCriteriaList" class="cs-sort-criteria-list"></div>

          <button class="btn btn-sm cs-sort-add-btn" data-action="addCsSortCriteria">
            + Add Sort Field
          </button>

          <div class="cs-sort-scope">
            <label class="cs-sort-scope-label"><strong>Apply to:</strong></label>
            <div class="cs-sort-scope-options">
              <label class="cs-sort-radio">
                <input type="radio" name="csSortScope" value="category" checked>
                This category only <span class="cs-sort-scope-name">(${escapeHtml(displayName)})</span>
              </label>
              <label class="cs-sort-radio">
                <input type="radio" name="csSortScope" value="page">
                All categories on current page
              </label>
              <label class="cs-sort-radio">
                <input type="radio" name="csSortScope" value="all">
                All categories (front + back)
              </label>
            </div>
          </div>

          <div class="cs-sort-hash-option">
            <label>
              <input type="checkbox" id="csSortKeepPairs" checked data-onchange="updateCsSortMode">
              Keep opposite hash rows together
            </label>
            <p class="cs-sort-hash-hint">Sort by the left call (or right when left is blank). Dividers stay in place; missing cells may become blank spacers.</p>
            <label>
              <input type="checkbox" id="csSortIndependently" checked disabled>
              Sort left &amp; right hashes independently
            </label>
            <p class="cs-sort-hash-hint">When pairs are not kept together, uncheck to merge and redistribute. Either option may separate opposite calls and move spacers.</p>
          </div>
        </div>

        <div class="cs-sort-actions">
          <button class="btn btn-primary btn-sm" data-action="applyCsSort" data-arg="${categoryId}">
            ✅ Apply Sort
          </button>
          <button class="btn btn-sm" data-action="closeCsSortModal">Cancel</button>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", modalHtml);
  const overlay = document.getElementById("csSortOverlay");
  // backdrop close
  overlay?.addEventListener("click", (e) => {
    if (e.target.id === "csSortOverlay") closeCsSortModal();
  });
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "csSortOverlay",
      scrollElement: overlay?.querySelector(".cs-sort-modal") || overlay,
      blocking: true,
      returnFocus: getCsSortTrigger(categoryId),
      onEscape: () => closeCsSortModal(),
    });
  } else if (overlay && typeof trapFocus === "function") {
    trapFocus(overlay);
  }
  overlay?.querySelector(".cs-sort-close")?.focus();
  renderCsSortCriteria();
}

/**
 * Close the sort modal
 */
function closeCsSortModal(options = {}) {
  csSortBaseline = null;
  if (typeof closeLayer === "function") closeLayer("csSortOverlay", options);
  const overlay = document.getElementById("csSortOverlay");
  if (overlay) overlay.remove();
}

function getCsSortTrigger(categoryId) {
  return document.querySelector(`#callSheetGrid [data-action="openCsSortModal"][data-arg="${CSS.escape(categoryId)}"]`);
}

/**
 * Render sort criteria items in the modal
 */
function renderCsSortCriteria() {
  const container = document.getElementById("csSortCriteriaList");
  if (!container) return;
  const focused = document.activeElement;
  const focusedRow = container.contains(focused) && focused.closest(".cs-sort-criteria-item");

  container.innerHTML = csSortCriteria
    .map((criteria, idx) => {
      const fieldOptions = CS_SORT_FIELDS.map(
        (f) =>
          `<option value="${f.value}" ${criteria.field === f.value ? "selected" : ""}>${f.label}</option>`,
      ).join("");

      const dirIcon = criteria.direction === "asc" ? "↑" : "↓";
      const dirTitle =
        criteria.direction === "asc" ? "Ascending (A→Z)" : "Descending (Z→A)";

      const hasCustom =
        csSortCustomOrders[criteria.field] &&
        csSortCustomOrders[criteria.field].length > 0;
      const customIcon = hasCustom ? "🎨" : "⚙️";
      const customTitle = hasCustom
        ? "Custom order set — click to edit"
        : "Set custom value order";

      return `
        <div class="cs-sort-criteria-item" draggable="true" data-idx="${idx}"
             data-drag="csSortDrag">
          <span class="drag-handle">☰</span>
          <label class="sr-only" for="csSortField-${idx}">Sort field ${idx + 1}</label>
          <select id="csSortField-${idx}" name="sortField-${idx}" data-onchange="updateCsSortField" data-key="${idx}" data-pass="value">${fieldOptions}</select>
          <button type="button" class="sort-dir-btn" data-action="toggleCsSortDirection" data-idx="${idx}" title="${dirTitle}" aria-label="Sort field ${idx + 1} direction: ${dirTitle}">${dirIcon}</button>
          <button type="button" class="custom-order-btn custom-order-btn-compact" data-action="openCsCustomOrderModal" data-arg="${criteria.field}" title="${customTitle}" aria-label="Custom value order for sort field ${idx + 1}">${customIcon}</button>
          <button type="button" class="remove-sort-btn" data-action="removeCsSortCriteria" data-idx="${idx}" aria-label="Remove sort field ${idx + 1}">✕</button>
        </div>
      `;
    })
    .join("");

  if (focusedRow) {
    const index = Math.min(Number(focusedRow.dataset.idx), csSortCriteria.length - 1);
    const selector = focused.matches("select") ? "select" : `button[data-action="${focused.dataset.action}"]`;
    container.querySelector(`.cs-sort-criteria-item[data-idx="${index}"] ${selector}`)?.focus({ preventScroll: true });
  }
}

/**
 * Add a sort criteria
 */
function addCsSortCriteria() {
  const usedFields = csSortCriteria.map((c) => c.field);
  const available = CS_SORT_FIELDS.find((f) => !usedFields.includes(f.value));
  if (available) {
    csSortCriteria.push({ field: available.value, direction: "asc" });
    renderCsSortCriteria();
  } else {
    showToast("All sort fields are already in use");
  }
}

/**
 * Remove a sort criteria
 */
function removeCsSortCriteria(idx) {
  if (csSortCriteria.length <= 1) {
    showToast("Must have at least one sort field");
    return;
  }
  csSortCriteria.splice(idx, 1);
  renderCsSortCriteria();
}

/**
 * Update sort field at index
 */
function updateCsSortField(idx, newField) {
  csSortCriteria[idx].field = newField;
  renderCsSortCriteria();
}

/**
 * Toggle direction
 */
function toggleCsSortDirection(idx) {
  csSortCriteria[idx].direction =
    csSortCriteria[idx].direction === "asc" ? "desc" : "asc";
  renderCsSortCriteria();
}

// Drag handlers for sort criteria reordering
function handleCsSortDragStart(event, idx) {
  csSortDraggedIdx = idx;
  event.target.classList.add("dragging");
}
function handleCsSortDragOver(event) {
  event.preventDefault();
}
function handleCsSortDrop(event, targetIdx) {
  event.preventDefault();
  if (csSortDraggedIdx === null || csSortDraggedIdx === targetIdx) return;
  const moved = csSortCriteria.splice(csSortDraggedIdx, 1)[0];
  csSortCriteria.splice(targetIdx, 0, moved);
  renderCsSortCriteria();
}
function handleCsSortDragEnd(event) {
  event.target.classList.remove("dragging");
  csSortDraggedIdx = null;
}

// ============ Custom Order Modal (Call Sheet) ============

function openCsCustomOrderModal(field) {
  const fieldLabel =
    CS_SORT_FIELDS.find((f) => f.value === field)?.label || field;
  const uniqueValues = getCsSortUniqueValues(field);

  if (uniqueValues.length === 0) {
    showToast(`No values found for "${fieldLabel}" — add plays first`);
    return;
  }

  const originalOrder = csSortCustomOrders[field];
  let orderedValues = [...(originalOrder || [])];
  uniqueValues.forEach((val) => {
    if (!orderedValues.includes(val)) orderedValues.push(val);
  });
  orderedValues = orderedValues.filter((val) => uniqueValues.includes(val));

  showReorderModal(orderedValues, {
    title: `Custom Order: ${fieldLabel}`,
    onSave(order) {
      csSortCustomOrders[field] = [...order];
      showToast(
        `Custom order saved for ${CS_SORT_FIELDS.find((f) => f.value === field)?.label || field}`,
      );
    },
    onClear() {
      delete csSortCustomOrders[field];
      showToast("Custom order cleared");
    },
    onClose() {
      if (originalOrder !== csSortCustomOrders[field]) renderCsSortCriteria();
    },
  });
}

function updateCsSortMode() {
  const keepPairs = document.getElementById("csSortKeepPairs").checked;
  document.getElementById("csSortIndependently").disabled = keepPairs;
}

// ============ Apply Sort ============

/**
 * Apply sort to the selected scope
 */
function applyCsSort(originCategoryId) {
  if (csSortCriteria.length === 0) return;
  if (csSortBaseline && (csSortBaseline.sheet !== callSheet ||
      csSortBaseline.page !== callSheetSettings.currentPage ||
      csSortBaseline.generation !== _csAuthGeneration)) {
    closeCsSortModal({ returnFocus: false });
    getCsSortTrigger(originCategoryId)?.focus({ preventScroll: true });
    showToast("The Call Sheet changed. Reopen Sort Plays to sort the current sheet.", { type: "warning" });
    return;
  }

  // Get scope
  const scopeRadio = document.querySelector(
    'input[name="csSortScope"]:checked',
  );
  const scope = scopeRadio ? scopeRadio.value : "category";
  const sortIndependently =
    document.getElementById("csSortIndependently")?.checked ?? true;
  const keepPairs = document.getElementById("csSortKeepPairs")?.checked ?? true;

  // Determine which category IDs to sort
  let targetCategoryIds = [];
  if (scope === "category") {
    targetCategoryIds = [originCategoryId];
  } else if (scope === "page") {
    const pageCategories = getCallSheetCategoriesForPage(
      callSheetSettings.currentPage,
    );
    targetCategoryIds = pageCategories.map((c) => c.id);
  } else {
    targetCategoryIds = CALLSHEET_CATEGORIES.map((c) => c.id);
  }

  let totalSorted = 0;

  targetCategoryIds.forEach((catId) => {
    const data = callSheet[catId];
    if (!data) return;

    const leftPlays = data.left || [];
    const rightPlays = data.right || [];

    if (leftPlays.length + rightPlays.length === 0) return;

    if (keepPairs && getCallSheetCategoryColumnMode(catId) !== "single") {
      const sorted = sortCallSheetHashPairs(leftPlays, rightPlays);
      data.left = sorted.left;
      data.right = sorted.right;
    } else if (sortIndependently) {
      // Sort each hash column independently
      if (leftPlays.length > 1) {
        data.left = sortPlaysByCriteria(leftPlays);
      }
      if (rightPlays.length > 1) {
        data.right = sortPlaysByCriteria(rightPlays);
      }
    } else {
      // Merge, sort, redistribute evenly
      const merged = [...leftPlays, ...rightPlays];
      const sorted = sortPlaysByCriteria(merged);
      const mid = Math.ceil(sorted.length / 2);
      data.left = sorted.slice(0, mid);
      data.right = sorted.slice(mid);
    }

    totalSorted++;
  });

  // Save and re-render
  const saved = saveCallSheet();
  renderCallSheet();

  // Close modal
  closeCsSortModal({ returnFocus: false });
  getCsSortTrigger(originCategoryId)?.focus({ preventScroll: true });

  const scopeLabel =
    scope === "category"
      ? "1 category"
      : scope === "page"
        ? "current page"
        : "all categories";
  if (saved && !hasUnsavedCallSheetWrites()) showToast(
    `⇅ Sorted ${totalSorted} ${totalSorted === 1 ? "category" : "categories"} (${scopeLabel})`,
  );
}

/**
 * Sort an array of plays using the current sort criteria
 */
function sortPlaysByCriteria(plays) {
  return [...plays].sort(csComparePlays);
}

function csComparePlays(a, b) {
  for (const criteria of csSortCriteria) {
    const valA = String(a?.[criteria.field] || "").trim();
    const valB = String(b?.[criteria.field] || "").trim();
    const cmp = csSortCompare(valA, valB, criteria.field, criteria.direction);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

function sortCallSheetHashPairs(left, right) {
  const rows = Array.from({ length: Math.max(left.length, right.length) }, (_, index) => ({
    left: left[index],
    right: right[index],
  }));
  const sorted = [];
  let segment = [];
  const sortPlay = (row) => row.left && !row.left._blank ? row.left : row.right;
  const flush = () => {
    sorted.push(...segment.sort((a, b) => csComparePlays(sortPlay(a), sortPlay(b))));
    segment = [];
  };
  rows.forEach((row) => {
    const leftEmpty = !row.left || row.left._blank;
    const rightEmpty = !row.right || row.right._blank;
    if (row.left?._divider || row.right?._divider || (leftEmpty && rightEmpty)) {
      flush();
      sorted.push(row);
    } else {
      segment.push(row);
    }
  });
  flush();
  const column = (hash) => {
    const result = sorted.map((row) => row[hash]);
    while (result.length && result[result.length - 1] === undefined) result.pop();
    return result.map((row) => row === undefined ? { _blank: true } : row);
  };
  return { left: column("left"), right: column("right") };
}
