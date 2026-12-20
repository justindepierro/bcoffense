function scriptPreferredUpdates(play, preferences = getScriptPlanningPlay(play)) {
  const updates = {};
  for (const [field, key] of [
    ["hash", "preferredHash"], ["defFront", "practiceFront"], ["defCoverage", "practiceCoverage"],
    ["defStunt", "practiceStunt"], ["defBlitz", "practiceBlitz"],
  ]) {
    if (!play[field] && preferences[key]) {
      updates[field] = preferences[key];
    }
  }
  return updates;
}

async function confirmScriptPreferredFields(indices, label) {
  if (!canEditUser() || !canAccessTab("script") || _storageArtifactHeldForReview("script", true)) return;
  const state = scriptPlanningState();
  const ok = await showConfirm(
    `Apply preferred metadata to ${escapeHtml(label)}?\n\nFill empty Hash, Front, Coverage, Stunt and Blitz fields. Linked calls use current Playbook preferences. Unmatched calls use their Script copy.`,
    { title: "Apply Preferred", icon: "⭐", confirmText: "Apply" },
  );
  if (!ok || _storageArtifactHeldForReview("script", true)) return;
  if (!canEditUser() || !canAccessTab("script") || state !== scriptPlanningState()) {
    showToast("Practice or Playbook changed. Review the selected calls again.", { type: "warning" });
    return;
  }
  const updates = indices.map((index) => ({ index, fields: scriptPreferredUpdates(script[index]) }))
    .filter(({ fields }) => Object.keys(fields).length);
  if (updates.length) saveScriptState();
  for (const { index, fields } of updates) {
    Object.assign(script[index], fields);
    syncScriptPlayMetadataFields(index);
  }
  showToast(`★ Applied preferred fields to ${updates.length} play(s)`);
}

function applyPreferredFields() {
  const selected = getScriptRowIndices();
  const indices = selected.length ? selected : script
    .map((play, index) => (play.isSeparator ? -1 : index))
    .filter((index) => index >= 0);
  if (!indices.length) return showToast("No plays to update");
  return confirmScriptPreferredFields(indices, selected.length
    ? `${indices.length} selected play(s)` : `all ${indices.length} play(s)`);
}

function applyPreferredForPeriod(separatorIndex) {
  const indices = [];
  for (let index = separatorIndex + 1; index < script.length; index++) {
    if (script[index].isSeparator) break;
    indices.push(index);
  }
  if (!indices.length) return showToast("No plays in this period");
  return confirmScriptPreferredFields(indices, `${indices.length} play(s) in ${script[separatorIndex].label || "Period"}`);
}

function applyDefensiveLookToPlay(play, look, mode) {
  if (!play || play.isSeparator || !look) return false;

  let changed = false;

  if (look.defFront && (mode === "overwrite" || !play.defFront)) {
    if (play.defFront !== look.defFront) {
      play.defFront = look.defFront;
      changed = true;
    }
  }
  if (look.defCoverage && (mode === "overwrite" || !play.defCoverage)) {
    if (play.defCoverage !== look.defCoverage) {
      play.defCoverage = look.defCoverage;
      changed = true;
    }
  }
  if (look.defBlitz && (mode === "overwrite" || !play.defBlitz)) {
    if (play.defBlitz !== look.defBlitz) {
      play.defBlitz = look.defBlitz;
      changed = true;
    }
  }
  if (look.defStunt && (mode === "overwrite" || !play.defStunt)) {
    if (play.defStunt !== look.defStunt) {
      play.defStunt = look.defStunt;
      changed = true;
    }
  }

  return changed;
}

async function autoFillDefenseFromTendencies() {
  const opp = getActiveOpponent();
  if (!opp) {
    showModal(
      "No active opponent selected.\n\nGo to the 📊 Dashboard tab and select an opponent first.",
      { title: "No Opponent", icon: "🎯" },
    );
    return;
  }

  const selected = getScriptRowIndices();
  const indicesToUpdate = selected.length ? selected : script
      .map((play, index) => (play.isSeparator ? -1 : index))
      .filter((index) => index >= 0);

  if (indicesToUpdate.length === 0) {
    showToast("No plays to update");
    return;
  }

  const selectionText =
    selected.length > 0
      ? `${indicesToUpdate.length} selected play(s)`
      : `all ${indicesToUpdate.length} play(s)`;

  const mode = await showChoice(
    `Auto-fill defense for ${selectionText} using scouting data from <b>${opp.name}</b> (${opp.plays.length} charted plays).\n\nChoose fill mode:`,
    {
      title: "🎯 Auto-Fill Defense",
      choices: [
        { label: "Fill empty only", value: "empty", icon: "📝" },
        { label: "Overwrite all", value: "overwrite", icon: "🔄" },
        { label: "Cancel", value: "cancel", icon: "✕" },
      ],
    },
  );
  if (!mode || mode === "cancel") return;

  saveScriptState();

  let filled = 0;
  let skipped = 0;
  indicesToUpdate.forEach((index) => {
    const play = script[index];
    if (!play || play.isSeparator) return;

    const look = getBestDefensiveLook(play);
    if (!look) {
      skipped++;
      return;
    }

    const isEmpty = !play.defFront && !play.defCoverage && !play.defBlitz && !play.defStunt;
    if (mode === "empty" && !isEmpty) {
      skipped++;
      return;
    }

    if (applyDefensiveLookToPlay(play, look, mode)) {
      syncScriptPlayMetadataFields(index);
      filled++;
    } else {
      skipped++;
    }
  });

  markScriptDirty();
  showToast(
    `🎯 Filled defense for ${filled} play(s) from ${opp.name} scouting${skipped > 0 ? ` (${skipped} skipped)` : ""}`,
  );
}

async function pushPeriodToCallSheet(separatorIndex, trigger) {
  if (!script[separatorIndex]?.isSeparator) {
    showToast("That period is no longer available.", { type: "warning" });
    return;
  }
  const periodPlays = [];
  for (let index = separatorIndex + 1; index < script.length; index++) {
    if (script[index].isSeparator) break;
    periodPlays.push(script[index]);
  }
  if (periodPlays.length === 0) {
    showToast("No plays in this period");
    return;
  }

  const periodLabel = script[separatorIndex].label || "Period";
  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const scriptRef = script;
  const scriptState = JSON.stringify(script);

  const plan = planCallSheetPlayTransfer(periodPlays.map((play) => ({
    play: _scriptCallSheetHandoffPlay(_scriptIntegrationPlaySnapshot(play)),
    placementHash: play.hash,
  })), { method: "Script period" });
  const ok = await showConfirm(
    `Push ${periodPlays.length} play(s) from <b>${escapeHtml(periodLabel)}</b> to matching Call Sheet categories? Existing rows stay in place.\n` +
      renderCallSheetPlayTransferPreview(plan),
    { title: "📋 Push to Call Sheet", icon: "📋", confirmText: "Push", returnFocus: trigger },
  );
  if (!ok) return;
  if (!_csTransferIsCurrent(sheetTransfer) || script !== scriptRef || JSON.stringify(script) !== scriptState) {
    _csTransferChanged();
    return;
  }
  finishCallSheetPlayTransfer(plan, false, "Period transfer undone");
}

const _scriptCallSheetImports = new WeakMap();

async function importFromCallSheet(separatorIndex, trigger) {
  if (!script[separatorIndex]?.isSeparator) {
    showToast("That period is no longer available.", { type: "warning" });
    return;
  }
  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const categories =
    typeof CALLSHEET_CATEGORIES !== "undefined" ? CALLSHEET_CATEGORIES : [];
  const filledCats = categories.filter((cat) => {
    const data = callSheet[cat.id];
    if (!data) return false;
    return [...(data.left || []), ...(data.right || [])]
      .some((play) => play && !play._blank && !play._divider);
  });

  if (filledCats.length === 0) {
    showToast("Call sheet is empty — add plays to the call sheet first");
    return;
  }

  const periodLabel = script[separatorIndex].label || "Period";
  const overlay = document.createElement("div");
  overlay.id = "scriptCallSheetImportOverlay";
  overlay.className = "period-create-overlay";
  wireScriptOverlayDismiss(overlay);
  _scriptCallSheetImports.set(overlay, {
    sheetTransfer,
    script,
    scriptState: JSON.stringify(script),
    revision: scriptEditorRevision,
    activeId: activeScriptSaveId,
    separatorIndex,
  });

  const catListHtml = filledCats
    .map((cat) => {
      const data = callSheet[cat.id] || { left: [], right: [] };
      const count = [...(data.left || []), ...(data.right || [])]
        .filter((play) => play && !play._blank && !play._divider).length;
      const displayName =
        typeof getCategoryDisplayName === "function"
          ? getCategoryDisplayName(cat)
          : cat.name;
      return `
      <label class="cs-import-cat-item">
        <input type="checkbox" value="${escapeHtml(cat.id)}" class="cs-import-cat-cb">
        <span class="cs-import-cat-color" style="background:${escapeHtml(cat.color)}"></span>
        <span class="cs-import-cat-name">${escapeHtml(displayName)}</span>
        <span class="cs-import-cat-count">${count}</span>
      </label>`;
    })
    .join("");

  overlay.innerHTML = `
    <div class="period-create-modal cs-import-modal" role="dialog" aria-modal="true" aria-labelledby="scriptCallSheetImportTitle">
      <h4 id="scriptCallSheetImportTitle">📋 Import from Call Sheet → ${escapeHtml(periodLabel)}</h4>
      <p class="cs-import-hint">Select categories to import plays from. Duplicates will be skipped.</p>
      <div class="cs-import-actions-top">
        <button class="btn btn-sm" data-action="csImportSelectAll">Select All</button>
        <button class="btn btn-sm" data-action="csImportClearAll">Clear</button>
      </div>
      <div class="cs-import-cat-list">
        ${catListHtml}
      </div>
      <div class="period-create-actions mt-md">
        <button class="btn btn-primary" data-action="doImportFromCallSheet" data-idx="${separatorIndex}">Import Selected</button>
        <button class="btn" data-action="closePeriodOverlay">Cancel</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  openLayer(overlay, {
    exclusive: false,
    initialFocus: '[data-action="csImportSelectAll"]',
    returnFocus: trigger,
    scrollElement: overlay.querySelector(".cs-import-modal"),
    onEscape: () => closePeriod(overlay),
  });
}

function doImportFromCallSheet(separatorIndex, modal) {
  const overlay = modal.closest(".period-create-overlay");
  const snapshot = overlay && _scriptCallSheetImports.get(overlay);
  if (!snapshot || snapshot.separatorIndex !== separatorIndex ||
      !_csTransferIsCurrent(snapshot.sheetTransfer) ||
      snapshot.script !== script || snapshot.scriptState !== JSON.stringify(script) ||
      snapshot.revision !== scriptEditorRevision || snapshot.activeId !== activeScriptSaveId ||
      !script[separatorIndex]?.isSeparator) {
    closePeriod(overlay);
    _csTransferChanged();
    return;
  }
  const checked = modal.querySelectorAll(".cs-import-cat-cb:checked");
  const selectedIds = Array.from(checked).map((cb) => cb.value);

  if (selectedIds.length === 0) {
    showToast("Select at least one category");
    return;
  }

  if (_storageArtifactHeldForReview("script", true)) return;
  const existingPlays = script.slice(separatorIndex + 1, findPeriodEndIndex(separatorIndex));

  let imported = 0;
  let skipped = 0;
  const insertAt = findPeriodEndIndex(separatorIndex);
  const toImport = [];

  selectedIds.forEach((catId) => {
    const data = callSheet[catId] || { left: [], right: [] };
    const allPlays = [...(data.left || []), ...(data.right || [])];

    allPlays.forEach((csPlay) => {
      if (!csPlay || csPlay._blank || csPlay._divider) return;
      const isDupe = existingPlays.some((existingPlay) =>
        samePlayRef(existingPlay, csPlay) &&
        preShiftPrefix(existingPlay.scriptPreShift) === preShiftPrefix(csPlay.cellPreShift) &&
        (existingPlay.scriptPersonnelVariantId || existingPlay.personnelVariantId || "base") ===
          (csPlay.personnelVariantId || "base"));
      if (isDupe) {
        skipped++;
        return;
      }

      const scriptPlay = {
        ...copyPlayWithSourceIdentity(csPlay, { id: Date.now() + Math.random() }),
        type: csPlay.playType || csPlay.type || "",
        hash: csPlay.hash || "",
        tempo: csPlay.tempo || "",
        defFront: csPlay.defFront || "",
        defCoverage: csPlay.defCoverage || "",
        defStunt: csPlay.defStunt || "",
        defBlitz: csPlay.defBlitz || "",
        reps: csPlay.reps || 1,
        notes: csPlay.cellNote || csPlay.notes || "",
      };

      if (csPlay.personnelVariantId && csPlay.personnelVariantId !== "base") {
        scriptPlay.scriptPersonnelVariantId = csPlay.personnelVariantId;
      } else {
        delete scriptPlay.scriptPersonnelVariantId;
      }
      if (csPlay.cellPreShift) scriptPlay.scriptPreShift = csPlay.cellPreShift;
      else delete scriptPlay.scriptPreShift;
      delete scriptPlay.cellPreShift;
      delete scriptPlay.personnelVariantId;
      delete scriptPlay.highlighted;
      delete scriptPlay.borderColor;
      delete scriptPlay.cellBg;
      delete scriptPlay.cellTextColor;
      delete scriptPlay.cellBold;
      delete scriptPlay.cellItalic;
      delete scriptPlay.cellUnderline;
      delete scriptPlay.cellStrikethrough;
      delete scriptPlay.cellFontSize;
      delete scriptPlay.cellPlacement;
      delete scriptPlay.cellNote;
      delete scriptPlay.wristbandNumber;

      toImport.push(scriptPlay);
      existingPlays.push(scriptPlay);
      imported++;
    });
  });

  closePeriod(overlay);
  const focusedImport = document.activeElement?.matches('.period-tools-menu [data-action="importFromCallSheet"]');

  if (toImport.length) {
    saveScriptState();
    script.splice(insertAt, 0, ...toImport);
  }
  const periodId = getPeriodSelectorId(script[separatorIndex].id);
  renderScript();
  if (focusedImport && document.activeElement === document.body) {
    focusLayerElement(document.querySelector(`#scriptPlays [data-separator-id="${periodId}"] .period-tools-menu > summary`));
  }
  if (toImport.length && _storageArtifactHeldForReview("script", true)) return;
  showToast(
    `📋 Imported ${imported} play(s) from call sheet${skipped > 0 ? `, ${skipped} duplicates skipped` : ""}`,
  );
}

function findPeriodEndIndex(separatorIndex) {
  for (let index = separatorIndex + 1; index < script.length; index++) {
    if (script[index].isSeparator) return index;
  }
  return script.length;
}
