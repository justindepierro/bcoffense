function editCategoryNote(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return;

  const current = csNotes[categoryId] || "";
  const catEl = document.querySelector(
    `.callsheet-category[data-category="${categoryId}"], .cs-mobile-situation-card[data-category="${categoryId}"]`,
  );
  if (!catEl) return;

  const mobileTitle = catEl.querySelector(".cs-mobile-card-title");
  let noteEl = mobileTitle?.querySelector("p") || catEl.querySelector(".cs-cat-note");
  if (!noteEl) {
    noteEl = document.createElement(mobileTitle ? "p" : "div");
    if (mobileTitle) mobileTitle.appendChild(noteEl);
    else {
      noteEl.className = "cs-cat-note";
      catEl.querySelector(".category-header").after(noteEl);
    }
  }

  const originalGeneration = _csAuthGeneration;
  const input = document.createElement("input");
  input.type = "text";
  input.value = current;
  input.className = "cs-note-input";
  input.placeholder = "Add a note...";

  noteEl.innerHTML = "";
  noteEl.appendChild(input);
  input.focus();
  input.select();

  let cancelled = false;
  const finish = () => {
    if (cancelled) return;
    if (originalGeneration !== _csAuthGeneration || (csNotes[categoryId] || "") !== current ||
        !CALLSHEET_CATEGORIES.some((candidate) => candidate.id === categoryId)) {
      showToast("The category note changed. Review it before editing again.", { type: "warning" });
      scheduleRenderCallSheet();
      return;
    }
    const val = input.value.trim();
    if (val) {
      csNotes[categoryId] = val;
    } else {
      delete csNotes[categoryId];
    }
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    scheduleRenderCallSheet();
  };

  input.addEventListener("blur", finish);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      input.blur();
    }
    if (e.key === "Escape") {
      cancelled = true;
      scheduleRenderCallSheet();
    }
  });
}

function hasUnsavedCallSheetTargetDraft() {
  const input = document.querySelector(".cs-target-popup .cs-target-input");
  return Boolean(input && (input.value !== input.defaultValue || input.validity.badInput));
}

function setCategoryTarget(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return;
  const current = csTargets[categoryId] || "";
  const originalTarget = csTargets[categoryId];
  const originalCategory = callSheet[categoryId];
  const originalGeneration = _csAuthGeneration;

  const overlay = document.createElement("div");
  overlay.className = "cs-target-popup";
  overlay.innerHTML = `
    <label for="csTargetPlayCount">Target play count for <strong>${escapeHtml(getCategoryDisplayName(cat))}</strong> (0-50; 0 clears):</label>
    <input type="number" id="csTargetPlayCount" name="targetPlayCount" min="0" max="50" value="${current}" class="cs-target-input" placeholder="e.g. 6">
    <div class="cs-target-actions">
      <button class="btn btn-sm btn-primary cs-target-save">Save</button>
      <button class="btn btn-sm cs-target-clear">Clear</button>
      <button class="btn btn-sm cs-target-cancel">Cancel</button>
    </div>
  `;

  document.body.appendChild(overlay);
  const input = overlay.querySelector("input");
  const initialInput = input.value;
  input.focus();
  input.select();

  let closed = false;
  const hasDraft = () => input.value !== initialInput || input.validity.badInput;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onOutside, true);
    document.removeEventListener("click", onOutsideClick, true);
    document.removeEventListener("keydown", onEscKey, true);
    overlay.remove();
  };
  const onOutside = (e) => {
    if (overlay.contains(e.target)) return;
    if (hasDraft()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    close();
  };
  const onOutsideClick = (e) => {
    if (overlay.contains(e.target) || !hasDraft()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    showToast("Save or cancel the target change before continuing.", { type: "warning" });
    input.focus({ preventScroll: true });
  };
  const onEscKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  setTimeout(() => {
    if (closed) return;
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("click", onOutsideClick, true);
    document.addEventListener("keydown", onEscKey, true);
  }, 0);

  const canUpdate = () => {
    if (originalGeneration === _csAuthGeneration &&
        originalTarget === csTargets[categoryId] &&
        originalCategory === callSheet[categoryId] &&
        CALLSHEET_CATEGORIES.some((candidate) => candidate.id === categoryId)) return true;
    close();
    showToast("The category target or sheet changed. Review it before editing again.", { type: "warning" });
    return false;
  };

  overlay.querySelector(".cs-target-save").addEventListener("click", () => {
    if (!canUpdate()) return;
    const val = input.value === "" ? 0 : Number(input.value);
    if (!input.validity.valid || !Number.isInteger(val) || val < 0 || val > 50) {
      showToast("Enter a whole number from 0 to 50.", { type: "warning" });
      input.focus();
      return;
    }
    if (val > 0) {
      csTargets[categoryId] = val;
    } else {
      delete csTargets[categoryId];
    }
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    close();
    scheduleRenderCallSheet();
  });

  overlay.querySelector(".cs-target-clear").addEventListener("click", () => {
    if (!canUpdate()) return;
    delete csTargets[categoryId];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    close();
    scheduleRenderCallSheet();
  });

  overlay.querySelector(".cs-target-cancel").addEventListener("click", close);

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") overlay.querySelector(".cs-target-save").click();
    if (e.key === "Escape") close();
  });
}

function openCategoryMenu(event, categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return;

  const menu = document.createElement("div");
  menu.className = "cs-context-menu";

  const hasNote = csNotes[categoryId];
  const hasTarget = csTargets[categoryId];
  const blankCount = ["left", "right"].reduce(
    (count, hash) => count + (callSheet[categoryId]?.[hash] || []).filter((play) => play?._blank).length,
    0,
  );

  menu.innerHTML = `
    <button class="cs-ctx-item" data-action="editCategoryNote" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("file-pencil")} ${hasNote ? "Edit Note" : "Add Note"}
    </button>
    <button class="cs-ctx-item" data-action="setCategoryTarget" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("target")} ${hasTarget ? `Edit Target (${escapeHtml(hasTarget)})` : "Set Target Count"}
    </button>
    <button class="cs-ctx-item" data-action="editCategoryName" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("pencil")} Rename
    </button>
    <div class="cs-ctx-divider"></div>
    <button class="cs-ctx-item" data-action="applyCategoryDisplayPreset" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("settings")} Apply Display Preset
    </button>
    <button class="cs-ctx-item" data-action="clearCategoryDisplayOverrides" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("eraser")} Clear Side Display Overrides
    </button>
    ${blankCount ? `<button class="cs-ctx-item" data-action="removeCallSheetBlankRows" data-arg="${categoryId}" data-ctx-close="true">${communicationIcon("eraser")} Remove ${blankCount} spacer${blankCount === 1 ? "" : "s"}</button>` : ""}
    ${cat.custom ? `<button class="cs-ctx-item cs-ctx-clear" data-action="deleteCustomCallSheetCategory" data-arg="${categoryId}" data-ctx-close="true">${communicationIcon("trash")} Delete Category</button>` : ""}
    <div class="cs-ctx-divider"></div>
    <button class="cs-ctx-item" data-action="clearCategory" data-arg="${categoryId}" data-ctx-close="true">
      ${communicationIcon("eraser")} Clear Category
    </button>
  `;

  const keyboardActivation = event.detail === 0;
  const trigger = event.target.closest('[data-action="openCategoryMenu"]');
  if (keyboardActivation && trigger) {
    const rect = trigger.getBoundingClientRect();
    showContextMenu({
      preventDefault: () => event.preventDefault(),
      clientX: rect.left,
      clientY: rect.bottom,
    }, menu);
    requestAnimationFrame(() => menu.querySelector("button")?.focus());
    menu.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      menu.remove();
      trigger.focus({ preventScroll: true });
    });
  } else {
    showContextMenu(event, menu);
  }
}

function removeCallSheetBlankRows(categoryId) {
  if (!categoryId || !callSheet[categoryId]) return;
  let removed = 0;
  ["left", "right"].forEach((hash) => {
    const list = Array.isArray(callSheet[categoryId][hash]) ? callSheet[categoryId][hash] : [];
    const next = list.filter((play) => !play?._blank);
    removed += list.length - next.length;
    callSheet[categoryId][hash] = next;
  });
  if (!removed) return;
  scheduleRenderCallSheet();
  if (saveCallSheet()) showToast(`Removed ${removed} spacer${removed === 1 ? "" : "s"}`);
}

function clearCategory(categoryId) {
  if (!callSheet[categoryId]) return;
  _csClearCategoryPlays(categoryId);
  scheduleRenderCallSheet();
  if (saveCallSheet()) showToast("🗑️ Category cleared. Use Undo to restore it.");
}
