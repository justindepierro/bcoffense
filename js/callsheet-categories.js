function getCategoryDisplayName(cat) {
  return callSheetSettings.customNames[cat.id] || cat.name;
}

function getCategoryColor(cat, colorMap = callSheetSettings.customColors) {
  return colorMap?.[cat.id] || cat.color;
}

function editCategoryName(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return;

  const currentName = getCategoryDisplayName(cat);
  const headerEl = document.querySelector(
    `.callsheet-category[data-category="${categoryId}"] .category-header, .cs-mobile-situation-card[data-category="${categoryId}"] .cs-mobile-card-title h3`,
  );
  if (!headerEl) return;

  const originalGeneration = _csAuthGeneration;
  const input = document.createElement("input");
  input.type = "text";
  input.value = currentName;
  input.className = "cs-rename-input";
  input.setAttribute("aria-label", "Rename category");

  const originalHTML = headerEl.innerHTML;
  headerEl.innerHTML = "";
  headerEl.appendChild(input);
  input.focus();
  input.select();

  let cancelled = false;
  const finishRename = () => {
    if (cancelled) return;
    const currentCat = CALLSHEET_CATEGORIES.find((candidate) => candidate.id === categoryId);
    if (originalGeneration !== _csAuthGeneration || !currentCat || getCategoryDisplayName(currentCat) !== currentName) {
      showToast("The category name changed. Review it before renaming again.", { type: "warning" });
      scheduleRenderCallSheet();
      return;
    }
    const newName = input.value.trim();
    if (newName && newName !== currentName) {
      callSheetSettings.customNames[categoryId] = newName;
      if (saveCallSheetSettings()) showToast(`✏️ Renamed to "${newName}"`);
    }
    scheduleRenderCallSheet();
  };

  input.addEventListener("blur", finishRename);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      input.blur();
      _csRestoreCategoryOptionsFocus(categoryId);
    }
    if (e.key === "Escape") {
      cancelled = true;
      headerEl.innerHTML = originalHTML;
      _csRestoreCategoryOptionsFocus(categoryId);
    }
  });
}

function syncCallSheetCategoryData() {
  CALLSHEET_CATEGORIES.forEach((cat) => {
    if (!callSheet[cat.id]) {
      callSheet[cat.id] = { left: [], right: [] };
    }
  });
}

function slugifyCallSheetCategoryName(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function buildUniqueCallSheetCategoryId(name) {
  const base = slugifyCallSheetCategoryName(name) || "custom-category";
  const savedCards = _csIndexCardLibrary().map((item) => item.card);
  const workingCards = Array.isArray(callSheetSettings.indexCards) ? callSheetSettings.indexCards : [];
  let candidate = base;
  let counter = 2;

  while (CALLSHEET_CATEGORIES.some((cat) => cat.id === candidate) ||
      Object.prototype.hasOwnProperty.call(callSheet, candidate) ||
      csCollapsed.has(candidate) ||
      [callSheetSettings.customNames, callSheetSettings.customColors, csNotes, csTargets]
        .some((record) => record && Object.prototype.hasOwnProperty.call(record, candidate)) ||
      [...workingCards, ...savedCards].some((card) =>
        [card?.front, card?.back].some((side) =>
          Array.isArray(side) && side.some((bucket) => bucket?.categoryId === candidate)))) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }

  return candidate;
}

function openAddCallSheetCategoryModal() {
  const modalHtml = `
    <div id="csAddCategoryOverlay" class="cs-sort-overlay">
      <div class="cs-sort-modal cs-sort-modal-md" role="dialog" aria-modal="true" aria-labelledby="csAddCategoryTitle">
        <div class="cs-sort-header">
          <h3 id="csAddCategoryTitle">➕ Add Category</h3>
          <button class="cs-sort-close" data-action="closeAddCallSheetCategoryModal" aria-label="Close add category modal">&times;</button>
        </div>
        <div class="cs-sort-body">
          <div class="cs-add-cat-form">
            <label class="cs-add-cat-field">
              <span>Name</span>
              <input id="csAddCategoryName" class="cs-template-name-input" type="text" maxlength="40" placeholder="e.g. Trick Plays" autofocus />
            </label>
            <label class="cs-add-cat-field">
              <span>Page</span>
              <select id="csAddCategoryPage">
                <option value="front">Front</option>
                <option value="back">Back</option>
              </select>
            </label>
            <label class="cs-add-cat-field">
              <span>Header Color</span>
              <select id="csAddCategoryColor">
                ${CS_HEADER_COLOR_OPTIONS.map((option) => `<option value="${option.value}">${option.name}</option>`).join("")}
              </select>
            </label>
          </div>
        </div>
        <div class="cs-sort-actions">
          <button class="btn btn-primary btn-sm" data-action="saveNewCallSheetCategory">Add Category</button>
          <button class="btn btn-sm" data-action="closeAddCallSheetCategoryModal">Cancel</button>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", modalHtml);
  const overlay = document.getElementById("csAddCategoryOverlay");
  overlay?.addEventListener("click", (event) => {
    if (event.target.id === "csAddCategoryOverlay") {
      closeAddCallSheetCategoryModal();
    }
  });
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "csAddCategoryOverlay",
      scrollElement: overlay.querySelector(".cs-sort-modal") || overlay,
      blocking: true,
      onEscape: () => closeAddCallSheetCategoryModal(),
    });
  }
  document.getElementById("csAddCategoryName")?.focus();
}

function closeAddCallSheetCategoryModal() {
  const overlay = document.getElementById("csAddCategoryOverlay");
  if (typeof closeLayer === "function") closeLayer("csAddCategoryOverlay");
  overlay?.remove();
}

function _csRegisterCustomCategory(category, page) {
  const customCategories = getCustomCallSheetCategoriesFromSettings();
  customCategories[page].push(category);
  callSheetSettings.customCategories = customCategories;
  rebuildCallSheetCategoryRegistry();
  syncCallSheetCategoryData();
  csCategoryOrder = normalizeCallSheetCategoryOrder({
    ...csCategoryOrder,
    [page]: [...(csCategoryOrder?.[page] || []), category.id],
  });
}

function saveNewCallSheetCategory() {
  const name = document.getElementById("csAddCategoryName")?.value.trim();
  const page = document.getElementById("csAddCategoryPage")?.value || "front";
  const color = document.getElementById("csAddCategoryColor")?.value || CS_COLORS.teal;

  if (!name) {
    showToast("⚠️ Enter a category name", { type: "warning" });
    return;
  }

  const newCategory = {
    id: buildUniqueCallSheetCategoryId(name),
    name,
    color,
    manual: true,
    custom: true,
  };

  // A name can reuse the ID of a category deleted by an older app version.
  delete callSheetSettings.categoryColumnModes[newCategory.id];
  _csRegisterCustomCategory(newCategory, page);

  const settingsSaved = saveCallSheetSettings();
  const orderSaved = persistCallSheetCategoryOrder();
  const sheetSaved = saveCallSheet();
  closeAddCallSheetCategoryModal();
  scheduleRenderCallSheet();
  if (settingsSaved && orderSaved && sheetSaved) showToast(`➕ Added ${name}`);
}

async function deleteCustomCallSheetCategory(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((candidate) => candidate.id === categoryId);
  if (!cat?.custom) return;
  const originalState = JSON.stringify([callSheet[categoryId], callSheetSettings, csNotes, csTargets, csCategoryOrder, [...csCollapsed]]);
  const originalGeneration = _csAuthGeneration;
  const originalSheet = callSheet;
  const originalSettings = callSheetSettings;

  const ok = await showConfirm(
    `Delete "${escapeHtml(getCategoryDisplayName(cat))}"? Plays in this custom category will be removed from the sheet.`,
    {
      title: "Delete Category",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
      returnFocus: _csCategoryOptionsButton(categoryId),
    },
  );
  if (originalGeneration !== _csAuthGeneration) return;
  if (!ok) {
    _csRestoreCategoryOptionsFocus(categoryId);
    return;
  }
  if (originalSheet !== callSheet || originalSettings !== callSheetSettings ||
      originalState !== JSON.stringify([callSheet[categoryId], callSheetSettings, csNotes, csTargets, csCategoryOrder, [...csCollapsed]])) {
    showToast("The category changed. Review it before deleting.", { type: "warning" });
    scheduleRenderCallSheet();
    _csRestoreCategoryOptionsFocus(categoryId);
    return;
  }

  const customCategories = getCustomCallSheetCategoriesFromSettings();
  customCategories.front = customCategories.front.filter((item) => item.id !== categoryId);
  customCategories.back = customCategories.back.filter((item) => item.id !== categoryId);
  callSheetSettings.customCategories = customCategories;

  delete callSheet[categoryId];
  delete callSheetSettings.customNames[categoryId];
  delete callSheetSettings.customColors[categoryId];
  delete callSheetSettings.categoryColumnModes[categoryId];
  delete csNotes[categoryId];
  delete csTargets[categoryId];
  csCollapsed.delete(categoryId);
  csCategoryOrder = normalizeCallSheetCategoryOrder({
    front: (csCategoryOrder.front || []).filter((id) => id !== categoryId),
    back: (csCategoryOrder.back || []).filter((id) => id !== categoryId),
  });

  rebuildCallSheetCategoryRegistry();
  saveCallSheetSettings();
  persistCallSheetCategoryOrder();
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, [...csCollapsed]);
  saveCallSheet();
  scheduleRenderCallSheet();
  _csRestoreCategoryOptionsFocus(categoryId, true);
  if (!hasUnsavedCallSheetWrites()) showToast("🗑️ Category deleted");
}
