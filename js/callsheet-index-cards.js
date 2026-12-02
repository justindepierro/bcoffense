/* Compact 4×6 front/back cards. Index cards are a focused, editable view of
 * the canonical Call Sheet — they never create a second copy of a call. */
let _csIndexCardId = "";
let _csIndexSide = "front";
let _csIndexPickerBucketId = "";
let _csIndexPickerAddingKey = "";
let _csIndexDraggingBucketId = "";
let _csIndexDraggingPlay = null;
let _csIndexRecoverySearchInFlight = false;
let _csIndexBucketDragBound = false;
let _csIndexPlayDragBound = false;

function _csCards() { return Array.isArray(callSheetSettings.indexCards) ? callSheetSettings.indexCards : []; }
function _csActiveCard() { const cards = _csCards(); const card = cards.find((item) => item.id === _csIndexCardId) || cards[0] || null; if (card) _csIndexCardId = card.id; return card; }
function _csIndexEditContext() {
  const card = _csActiveCard();
  return { card, side: _csIndexSide, generation: _csAuthGeneration, state: JSON.stringify(card) };
}
function _csIndexEditIsCurrent(context) {
  if (context.generation === _csAuthGeneration && context.card && _csActiveCard() === context.card &&
      _csIndexSide === context.side && JSON.stringify(context.card) === context.state) return true;
  showToast("The Index Card changed. Reopen the action and try again.", { type: "warning" });
  return false;
}
function _csNewCard(name) { return { id: `cs-index-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, front: [], back: [] }; }
function _csName(id) { const category = CALLSHEET_CATEGORIES.find((item) => item.id === id); return category ? getCategoryDisplayName(category) : "Unlinked"; }
function _csPersistCards(options = {}) {
  // A linked library card follows the same save behavior as the rest of the
  // Call Sheet: editing the working card updates its one saved record.
  if (options.syncLibrary !== false) _csSyncActiveIndexCardToLibrary();
  saveCallSheetSettings();
  if (typeof renderCallSheet === "function") renderCallSheet();
}
function _csSafeList(value) { return Array.isArray(value) ? value : []; }
function _csBucketHash(bucket) { return bucket?.hash === "right" ? "right" : bucket?.hash === "both" ? "both" : "left"; }
function _csIndexPlayKey(play, hash, index) {
  return [hash, play?.id || play?.playId || play?._id || "", play?.wristbandNumber || "", play?.personnel || "", play?.formation || "", play?.protection || "", play?.play || "", index].join("|");
}
function _csIndexIdentity(play) {
  if (typeof _gpAssignmentIdentity === "function") return _gpAssignmentIdentity(play);
  if (typeof getPlayIdentityKey === "function") return getPlayIdentityKey(play, "callsheet-index", { trim: false });
  return [play?.personnel, play?.formation, play?.protection, play?.play, play?.personnelVariantId || "base"].map((value) => String(value || "").trim()).join("|");
}
function _csBucketRows(bucket) {
  const data = callSheet?.[bucket?.categoryId] || {};
  const hash = _csBucketHash(bucket);
  const makeRows = (items, side) => _csSafeList(items).map((play, index) => ({ play, hash: side, index, key: _csIndexPlayKey(play, side, index) }));
  const rows = hash === "both" ? [...makeRows(data.left, "left"), ...makeRows(data.right, "right")] : makeRows(data[hash], hash);
  // Smart cards are a scoped view of the canonical Call Sheet. Older/manual
  // cards have no playKeys and continue to show the full linked category.
  const hasScopedKeys = Array.isArray(bucket?.playKeys);
  const keys = hasScopedKeys ? new Set(bucket.playKeys) : null;
  const excluded = new Set(Array.isArray(bucket?.excludedPlayKeys) ? bucket.excludedPlayKeys : []);
  const scoped = hasScopedKeys
    ? rows.filter((row) => row.play?._divider || keys.has(_csIndexIdentity(row.play)))
    : rows;
  // A scoped bucket represents a call, not every accidental duplicate copy of
  // that call in the full Call Sheet. Keep the first canonical occurrence so
  // one picker selection always occupies one row on the compact card.
  const seen = new Set();
  const uniqueRows = scoped.filter((row) => {
    if (row.play?._divider) return true;
    const identity = _csIndexIdentity(row.play);
    if (excluded.has(identity) || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
  // A scoped card owns its display order. Filtering canonical Call Sheet rows
  // preserves membership, but not a coach's manual card order.
  const manualRows = _csSafeList(bucket?.manualRows)
    .filter((row) => row && (row.kind === "divider" || row.kind === "writein"))
    .map((manualRow, index) => ({ manualRow, key: `manual:${manualRow.id || index}`, hash: "", index }));
  if (!hasScopedKeys) return [...uniqueRows, ...manualRows];
  const rowsByIdentity = new Map(uniqueRows.filter((row) => !row.play?._divider).map((row) => [_csIndexIdentity(row.play), row]));
  const ordered = bucket.playKeys.map((identity) => rowsByIdentity.get(identity)).filter(Boolean);
  // Keep an authored divider near the same calls even when this card has its
  // own manual call order. Dividers are layout metadata, never card members.
  uniqueRows.filter((row) => row.play?._divider).forEach((divider) => {
    const before = rows.slice(0, rows.indexOf(divider)).filter((row) => !row.play?._divider && keys.has(_csIndexIdentity(row.play))).length;
    ordered.splice(Math.min(before, ordered.length), 0, divider);
  });
  return [...ordered, ...manualRows];
}
function _csIndexFamily(bucket, row) { return Boolean(bucket?.family?.[row.key]?.indent); }
function _csIndexCompact(bucket, row) { return Boolean(bucket?.family?.[row.key]?.compact); }
function _csIndexSetFamily(bucket, row, prop) {
  if (!bucket || !row?.key) return;
  bucket.family = bucket.family && typeof bucket.family === "object" ? bucket.family : {};
  const value = { ...(bucket.family[row.key] || {}) };
  value[prop] = !value[prop];
  if (!value.indent && !value.compact) delete bucket.family[row.key];
  else bucket.family[row.key] = value;
}
function _csIndexComparable(value) { return String(value || "").trim().toLowerCase(); }
function _csIndexDisplayPlay(play, previous, compact) {
  if (!compact || !play || !previous) return play;
  const copy = { ...play };
  const matches = (field) => _csIndexComparable(play[field]) && _csIndexComparable(play[field]) === _csIndexComparable(previous[field]);
  if (matches("formation")) copy.cellHideFormation = true;
  if (matches("formTag1") && matches("formTag2")) copy.cellHideFormationTags = true;
  if (matches("shift")) copy.cellHideShift = true;
  if (matches("motion")) copy.cellHideMotion = true;
  if (matches("protection")) copy.cellHideProtection = true;
  if (matches("back")) copy.cellHideBack = true;
  if (matches("playTag1") && matches("playTag2")) copy.cellHidePlayTags = true;
  return copy;
}
function _csIndexCall(play, previous, compact, displayOptions) {
  if (play?._divider) return escapeHtml(play.label || "Divider");
  const shownPlay = _csIndexDisplayPlay(play, previous, compact);
  const options = typeof getCallSheetPlayDisplayOptions === "function"
    ? getCallSheetPlayDisplayOptions(shownPlay, displayOptions)
    : {};
  const parts = typeof buildCallSheetPlayParts === "function" ? buildCallSheetPlayParts(shownPlay, options) : [];
  const call = parts.join(" ") || escapeHtml([shownPlay?.formation, shownPlay?.protection, shownPlay?.play].filter(Boolean).join(" ")) || "Untitled call";
  const wristbandNumber = options.showNumbers
    ? (shownPlay?.wristbandNumber || (typeof getWristbandNumberForPlay === "function" ? getWristbandNumberForPlay(shownPlay) : null))
    : null;
  const note = options.showCellNotes && shownPlay?.cellNote
    ? `<span class="cs-index-cell-note">${escapeHtml(shownPlay.cellNote)}</span>`
    : "";
  return wristbandNumber
    ? `<span class="cs-index-wristband-number">#${escapeHtml(wristbandNumber)}</span>${call}${note}`
    : `${call}${note}`;
}
function _csIndexPrintBucketClass(bucket) {
  const height = String(bucket?.printHeight || "");
  return height === "row" ? " cs-index-bucket--expand-row" : height === "fill" ? " cs-index-bucket--fill-column" : "";
}
function _csIndexBucketMarkup(bucket, editable) {
  const rows = _csBucketRows(bucket);
  const displayOptions = getCallSheetDisplayOptions();
  const callCount = rows.filter((row) => !row.manualRow && !row.play?._blank && !row.play?._divider).length;
  const category = CALLSHEET_CATEGORIES.find((item) => item.id === bucket.categoryId);
  const configuredColor = /^#[0-9a-fA-F]{3,8}$/.test(String(bucket?.color || "")) ? bucket.color : "";
  const headerColor = configuredColor || (category && typeof getCategoryColor === "function" ? getCategoryColor(category) : "#173768");
  const headerText = typeof getCategoryHeaderTextColor === "function" ? getCategoryHeaderTextColor(headerColor) : "#fff";
  let previous = null;
  const plays = rows.map((row) => {
    if (row.manualRow) {
      const manual = row.manualRow;
      const text = escapeHtml(manual.label || (manual.kind === "writein" ? "Write in…" : "Divider"));
      const actionArg = `${bucket.id}|${manual.id}`;
      const className = manual.kind === "divider" ? "cs-index-divider cs-index-manual-row" : "cs-index-writein cs-index-manual-row";
      if (!editable) return `<li class="${className}">${text}</li>`;
      return `<li class="${className}"><button type="button" class="cs-index-manual-row-label" data-action="editCallSheetIndexManualRow" data-arg="${escapeAttr(actionArg)}" title="Edit ${manual.kind === "divider" ? "divider" : "write-in row"}">${text}</button><button type="button" class="cs-index-play-touch-action" data-action="editCallSheetIndexManualRow" data-arg="${escapeAttr(actionArg)}">Edit</button><button type="button" class="cs-index-manual-row-remove" data-action="removeCallSheetIndexManualRow" data-arg="${escapeAttr(actionArg)}" aria-label="Remove ${manual.kind === "divider" ? "divider" : "write-in row"}">×</button></li>`;
    }
    if (row.play?._divider) {
      const text = escapeHtml(row.play.label || "Divider");
      if (!editable) return `<li class="cs-index-divider">${text}</li>`;
      return `<li class="cs-index-divider callsheet-play" data-category="${escapeAttr(bucket.categoryId || "")}" data-hash="${row.hash}" data-index="${row.index}"><span class="cs-index-play-grip" draggable="true" aria-hidden="true">⠿</span><button type="button" class="cs-index-divider-label" data-action="editCallSheetDivider" data-arg="${escapeAttr(bucket.categoryId || "")}|${row.hash}|${row.index}" title="Edit divider">${text}</button><button type="button" class="cs-index-play-touch-action" data-action="editCallSheetDivider" data-arg="${escapeAttr(bucket.categoryId || "")}|${row.hash}|${row.index}">Edit</button></li>`;
    }
    const family = _csIndexFamily(bucket, row);
    const compact = family && _csIndexCompact(bucket, row);
    const effectivePlay = getCallSheetEffectivePlay(row.play);
    const text = _csIndexCall(effectivePlay, previous, compact, displayOptions);
    previous = effectivePlay;
    // Mirror the grid's per-cell formatting (colors, highlight, bold, etc.);
    // the index-card view previously dropped all of it.
    const cellStyle = typeof csBuildPlayCellStyle === "function"
      ? csBuildPlayCellStyle(effectivePlay, displayOptions)
      : { styleStr: "", highlightClass: "" };
    const styleAttr = cellStyle.styleStr ? ` style="${escapeAttr(cellStyle.styleStr)}"` : "";
    const hlClass = cellStyle.highlightClass ? ` ${cellStyle.highlightClass}` : "";
    const tempoClass = cellStyle.tempoClass ? ` ${cellStyle.tempoClass}` : "";
    if (!editable) return `<li class="${family ? "cs-index-play--family" : ""}${hlClass}${tempoClass}"${styleAttr}>${text}</li>`;
    const label = escapeHtml([row.play?.formation, row.play?.play].filter(Boolean).join(" ") || "Call Sheet play");
    const rowActionArg = `${bucket.id}|${row.key}`;
    return `<li class="cs-index-play callsheet-play${family ? " cs-index-play--family" : ""}${hlClass}${tempoClass}"${styleAttr} data-category="${escapeAttr(bucket.categoryId || "")}" data-hash="${row.hash}" data-index="${row.index}" data-cs-card-bucket="${escapeAttr(bucket.id)}" data-cs-index-play-key="${escapeAttr(_csIndexIdentity(row.play))}" aria-label="${label}"><span class="cs-index-play-grip" draggable="true" title="Drag to reorder this play" aria-label="Drag ${label} to reorder">⠿</span><span class="cs-index-play-text">${text}</span><button type="button" class="cs-index-play-touch-action" data-action="openCallSheetIndexCardPlayActions" data-arg="${escapeAttr(rowActionArg)}" aria-label="Actions for ${label}">Actions</button><span class="cs-index-play-actions"><button data-action="moveCallSheetIndexCardPlay" data-arg="${escapeAttr(bucket.id)}|${escapeAttr(_csIndexIdentity(row.play))}|up" title="Move play up" aria-label="Move ${label} up">↑</button><button data-action="moveCallSheetIndexCardPlay" data-arg="${escapeAttr(bucket.id)}|${escapeAttr(_csIndexIdentity(row.play))}|down" title="Move play down" aria-label="Move ${label} down">↓</button><button data-action="toggleCallSheetIndexFamily" data-arg="${escapeAttr(bucket.id)}|${escapeAttr(row.key)}" title="${family ? "Make this a normal row" : "Indent beneath the call above"}" aria-label="${family ? "Remove family indent" : "Indent as a related family call"}">↳</button><button data-action="toggleCallSheetIndexCompact" data-arg="${escapeAttr(bucket.id)}|${escapeAttr(row.key)}" ${family ? "" : "disabled"} title="${compact ? "Show repeated components" : "Hide components shared with the call above"}" aria-label="${compact ? "Show repeated components" : "Hide repeated components"}">≈</button><button data-action="removeCallSheetIndexPlay" data-arg="${escapeAttr(bucket.id)}|${escapeAttr(row.key)}" title="Remove from this Index Card bucket only" aria-label="Remove ${label} from this Index Card bucket">×</button><button data-action="openCallSheetIndexPlayMenu" title="Edit this Call Sheet play" aria-label="Edit ${label}">⋯</button></span></li>`;
  }).join("") || (editable
    ? `<li class="cs-index-no-calls"><button class="cs-index-empty-add" data-action="openCallSheetIndexCardBucketPicker" data-arg="${escapeAttr(bucket.id)}">＋ Add play, divider, or write-in row</button></li>`
    : "<li class=\"cs-index-no-calls\">Drop or add plays here</li>");
  const addControl = editable ? `<button class="cs-index-bucket-add" data-action="openCallSheetIndexCardBucketPicker" data-arg="${escapeAttr(bucket.id)}" title="Add play, divider, or write-in row to ${escapeAttr(bucket.label)}" aria-label="Add play, divider, or write-in row to ${escapeAttr(bucket.label)}">＋</button>` : "";
  const manageControl = editable ? `<button type="button" class="cs-index-bucket-manage" data-action="manageCallSheetIndexCardBucket" data-arg="${escapeAttr(bucket.id)}" title="Manage situation" aria-label="Manage ${escapeAttr(bucket.label)}"><span aria-hidden="true">⋯</span><span class="cs-index-bucket-manage-label">Manage</span></button>` : "";
  const dropAttrs = bucket.categoryId ? ` data-drop="csHashDrop" data-cat="${escapeAttr(bucket.categoryId)}" data-hash="${bucket.targetHash === "right" ? "right" : "left"}"` : "";
  return `<section class="cs-index-bucket${_csIndexPrintBucketClass(bucket)}"${dropAttrs}${editable ? ` data-cs-card-bucket="${escapeAttr(bucket.id)}"` : ""}><header${editable ? ` draggable="true" data-cs-index-bucket-drag="${escapeAttr(bucket.id)}" title="Drag this header to reorder situations"` : ""} style="--cs-index-category: ${escapeAttr(headerColor)}; --cs-index-category-text: ${escapeAttr(headerText)}"><span class="cs-index-bucket-heading">${editable ? '<span class="cs-index-bucket-grip" aria-hidden="true">⠿</span>' : ""}<b>${escapeHtml(bucket.label)}</b><span class="cs-index-bucket-count">${callCount}</span></span>${editable ? `<span class="cs-index-bucket-actions">${addControl}${manageControl}</span>` : ""}</header><ol class="${bucket.showSequenceNumbers ? "" : "cs-index-list--unsequenced"}">${plays}</ol></section>`;
}

function _csClearIndexBucketDragFeedback() {
  _csClearIndexBucketDropFeedback();
  document.querySelectorAll(".cs-index-bucket--dragging")
    .forEach((element) => element.classList.remove("cs-index-bucket--dragging"));
}
function _csClearIndexBucketDropFeedback() {
  document.querySelectorAll(".cs-index-bucket--drop-before, .cs-index-bucket--drop-after")
    .forEach((element) => element.classList.remove("cs-index-bucket--drop-before", "cs-index-bucket--drop-after"));
}
function _csIndexDropTarget(event, selector) {
  const direct = event.target instanceof Element ? event.target.closest(selector) : null;
  if (direct) return direct;
  if (typeof document.elementsFromPoint !== "function") return null;
  return document.elementsFromPoint(event.clientX, event.clientY)
    .find((element) => element instanceof Element && element.closest(selector))?.closest(selector) || null;
}
function _csIndexIsInsideGrid(event) {
  return Boolean(_csIndexDropTarget(event, "#callSheetGrid"));
}

function _csReorderIndexBuckets(sourceId, targetId, placeAfter) {
  const buckets = _csActiveCard()?.[_csIndexSide];
  if (!Array.isArray(buckets) || !sourceId || !targetId || sourceId === targetId) return false;
  const sourceIndex = buckets.findIndex((bucket) => bucket.id === sourceId);
  let targetIndex = buckets.findIndex((bucket) => bucket.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) return false;
  const [bucket] = buckets.splice(sourceIndex, 1);
  if (sourceIndex < targetIndex) targetIndex -= 1;
  buckets.splice(placeAfter ? targetIndex + 1 : targetIndex, 0, bucket);
  _csPersistCards();
  return true;
}

function _csBindIndexBucketDragAndDrop() {
  if (_csIndexBucketDragBound) return;
  _csIndexBucketDragBound = true;
  document.addEventListener("dragstart", (event) => {
    if (!_csIndexIsInsideGrid(event)) return;
    const handle = event.target.closest("[data-cs-index-bucket-drag]");
    if (!handle || event.target.closest("button, input")) return;
    _csIndexDraggingBucketId = handle.dataset.csIndexBucketDrag || "";
    if (!_csIndexDraggingBucketId) return;
    event.dataTransfer?.setData("text/plain", `cs-index-bucket:${_csIndexDraggingBucketId}`);
    event.dataTransfer?.setData("application/x-bcoffense-index-bucket", _csIndexDraggingBucketId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    handle.closest(".cs-index-bucket")?.classList.add("cs-index-bucket--dragging");
  }, true);
  document.addEventListener("dragover", (event) => {
    if (!_csIndexDraggingBucketId) return;
    const target = _csIndexDropTarget(event, ".cs-index-card--editor .cs-index-bucket[data-cs-card-bucket]");
    if (!target || target.dataset.csCardBucket === _csIndexDraggingBucketId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = target.getBoundingClientRect();
    const placeAfter = event.clientY > rect.top + rect.height / 2;
    if (typeof clearCallSheetDropIndicators === "function") clearCallSheetDropIndicators();
    _csClearIndexBucketDropFeedback();
    target.classList.add(placeAfter ? "cs-index-bucket--drop-after" : "cs-index-bucket--drop-before");
  }, true);
  document.addEventListener("drop", (event) => {
    if (!_csIndexDraggingBucketId) return;
    const target = _csIndexDropTarget(event, ".cs-index-card--editor .cs-index-bucket[data-cs-card-bucket]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = target.getBoundingClientRect();
    const moved = _csReorderIndexBuckets(_csIndexDraggingBucketId, target.dataset.csCardBucket, event.clientY > rect.top + rect.height / 2);
    _csIndexDraggingBucketId = "";
    _csClearIndexBucketDragFeedback();
    if (moved) showToast("Situation reordered", { type: "success", duration: 1200 });
  }, true);
  document.addEventListener("dragend", () => {
    _csIndexDraggingBucketId = "";
    _csClearIndexBucketDragFeedback();
  }, true);
}

document.addEventListener("DOMContentLoaded", _csBindIndexBucketDragAndDrop);

function _csIndexEnsurePlayKeys(bucket) {
  if (!bucket) return [];
  if (!Array.isArray(bucket.playKeys)) {
    bucket.playKeys = _csBucketRows(bucket).map((row) => _csIndexIdentity(row.play)).filter(Boolean);
  }
  return bucket.playKeys;
}
function _csClearIndexPlayDragFeedback() {
  document.querySelectorAll(".cs-index-play--dragging, .cs-index-play--drop-before, .cs-index-play--drop-after, .cs-index-bucket--play-drop-end")
    .forEach((element) => element.classList.remove("cs-index-play--dragging", "cs-index-play--drop-before", "cs-index-play--drop-after", "cs-index-bucket--play-drop-end"));
}
function _csReorderIndexBucketPlay(bucketId, sourceKey, targetKey, placeAfter) {
  const bucket = _csIndexBucketFromArg(bucketId);
  if (!bucket || !sourceKey) return false;
  const keys = _csIndexEnsurePlayKeys(bucket);
  const sourceIndex = keys.indexOf(sourceKey);
  if (sourceIndex < 0) return false;
  keys.splice(sourceIndex, 1);
  let insertIndex = keys.length;
  if (targetKey) {
    const targetIndex = keys.indexOf(targetKey);
    if (targetIndex >= 0) insertIndex = placeAfter ? targetIndex + 1 : targetIndex;
  }
  keys.splice(insertIndex, 0, sourceKey);
  _csPersistCards();
  return true;
}
function _csBindIndexPlayDragAndDrop() {
  if (_csIndexPlayDragBound) return;
  _csIndexPlayDragBound = true;
  document.addEventListener("dragstart", (event) => {
    if (!_csIndexIsInsideGrid(event)) return;
    const grip = event.target.closest(".cs-index-play-grip[draggable=\"true\"]");
    const row = event.target.closest(".cs-index-card--editor .cs-index-play[data-cs-index-play-key]");
    if (!grip || !row || event.target.closest("button, input")) return;
    _csIndexDraggingPlay = { bucketId: row.dataset.csCardBucket || "", key: row.dataset.csIndexPlayKey || "" };
    if (!_csIndexDraggingPlay.bucketId || !_csIndexDraggingPlay.key) {
      _csIndexDraggingPlay = null;
      return;
    }
    event.stopPropagation();
    event.dataTransfer?.setData("text/plain", `cs-index-play:${_csIndexDraggingPlay.key}`);
    event.dataTransfer?.setData("application/x-bcoffense-index-play", JSON.stringify(_csIndexDraggingPlay));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    row.classList.add("cs-index-play--dragging");
  }, true);
  document.addEventListener("dragover", (event) => {
    if (!_csIndexDraggingPlay) return;
    const bucket = _csIndexDropTarget(event, ".cs-index-card--editor .cs-index-bucket[data-cs-card-bucket]");
    if (!bucket || bucket.dataset.csCardBucket !== _csIndexDraggingPlay.bucketId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    _csClearIndexPlayDragFeedback();
    const target = _csIndexDropTarget(event, ".cs-index-play[data-cs-index-play-key]");
    if (!target || target.dataset.csIndexPlayKey === _csIndexDraggingPlay.key) {
      bucket.classList.add("cs-index-bucket--play-drop-end");
      return;
    }
    const bounds = target.getBoundingClientRect();
    target.classList.add(event.clientY > bounds.top + bounds.height / 2 ? "cs-index-play--drop-after" : "cs-index-play--drop-before");
  }, true);
  document.addEventListener("drop", (event) => {
    if (!_csIndexDraggingPlay) return;
    const bucket = _csIndexDropTarget(event, ".cs-index-card--editor .cs-index-bucket[data-cs-card-bucket]");
    if (!bucket || bucket.dataset.csCardBucket !== _csIndexDraggingPlay.bucketId) return;
    event.preventDefault();
    event.stopPropagation();
    const target = _csIndexDropTarget(event, ".cs-index-play[data-cs-index-play-key]");
    const bounds = target?.getBoundingClientRect();
    const moved = _csReorderIndexBucketPlay(
      _csIndexDraggingPlay.bucketId,
      _csIndexDraggingPlay.key,
      target?.dataset.csIndexPlayKey || "",
      Boolean(bounds && event.clientY > bounds.top + bounds.height / 2),
    );
    _csIndexDraggingPlay = null;
    _csClearIndexPlayDragFeedback();
    if (moved) showToast("Play reordered", { type: "success", duration: 1200 });
  }, true);
  document.addEventListener("dragend", () => {
    _csIndexDraggingPlay = null;
    _csClearIndexPlayDragFeedback();
  }, true);
}
document.addEventListener("DOMContentLoaded", _csBindIndexPlayDragAndDrop);
function moveCallSheetIndexCardPlay(arg) {
  const parts = String(arg || "").split("|");
  const bucketId = parts.shift();
  const direction = parts.pop();
  const key = parts.join("|");
  const bucket = _csIndexBucketFromArg(bucketId);
  const keys = _csIndexEnsurePlayKeys(bucket);
  const index = keys.indexOf(key);
  const nextIndex = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || nextIndex < 0 || nextIndex >= keys.length) return;
  [keys[index], keys[nextIndex]] = [keys[nextIndex], keys[index]];
  _csPersistCards();
}
function _csOpenIndexCardPlayEditor(bucket, row) {
  if (!bucket || !row || typeof showPlayContextMenu !== "function") return;
  const rowElement = [...document.querySelectorAll(".cs-index-card--editor .cs-index-play[data-cs-index-play-key]")]
    .find((element) =>
      element.dataset.csCardBucket === String(bucket.id) &&
      element.dataset.csIndexPlayKey === _csIndexIdentity(row.play),
    );
  const rect = rowElement?.getBoundingClientRect();
  showPlayContextMenu({
    preventDefault() { },
    clientX: rect ? rect.right : Math.max(0, window.innerWidth / 2),
    clientY: rect ? rect.bottom + 4 : Math.max(0, window.innerHeight / 2),
  }, bucket.categoryId, row.hash, row.index);
}
async function openCallSheetIndexCardPlayActions(arg) {
  const { bucket, row } = _csIndexRowFromArg(arg);
  if (!bucket || !row) return;
  const context = _csIndexEditContext();
  const source = callSheet[bucket.categoryId];
  const sourceState = JSON.stringify(source);
  const rows = _csBucketRows(bucket);
  const rowIndex = rows.findIndex((item) => item.key === row.key);
  const family = _csIndexFamily(bucket, row);
  const compact = _csIndexCompact(bucket, row);
  const label = [row.play?.formation, row.play?.play].filter(Boolean).join(" ") || "this call";
  const action = await showChoice(`Choose an action for <strong>${escapeHtml(label)}</strong>.`, {
    title: "Index Card call", icon: "🗂️", choices: [
      ...(rowIndex > 0 ? [{ value: "up", label: "Move call up", icon: "↑" }] : []),
      ...(rowIndex >= 0 && rowIndex < rows.length - 1 ? [{ value: "down", label: "Move call down", icon: "↓" }] : []),
      ...(rowIndex > 0 ? [{ value: "indent", label: family ? "Remove family indent" : "Indent related call", icon: "↳" }] : []),
      ...(rowIndex > 0 ? [{
        value: "compact",
        label: compact
          ? "Show repeated components"
          : family
            ? "Hide repeated components"
            : "Indent and hide repeated components",
        icon: "≈",
      }] : []),
      { value: "edit", label: "Edit live Call Sheet call", icon: "✏️" },
      { value: "remove", label: "Remove from this card", icon: "×" },
      { value: "cancel", label: "Cancel" },
    ],
  });
  if (!action || action === "cancel") return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (callSheet[bucket.categoryId] !== source || JSON.stringify(source) !== sourceState) {
    showToast("The Call Sheet situation changed. Reopen the call action.", { type: "warning" });
    return;
  }
  const identity = _csIndexIdentity(row.play);
  if (action === "up" || action === "down") {
    moveCallSheetIndexCardPlay(`${bucket.id}|${identity}|${action}`);
  } else if (action === "indent") {
    toggleCallSheetIndexFamily(arg);
  } else if (action === "compact") {
    // Compact rows are a family presentation. On touch, make the requested
    // compact action self-sufficient instead of forcing a second hidden
    // desktop-only control before it can take effect.
    if (!family) _csIndexSetFamily(bucket, row, "indent");
    _csIndexSetFamily(bucket, row, "compact");
    _csPersistCards();
  } else if (action === "edit") {
    _csOpenIndexCardPlayEditor(bucket, row);
  } else if (action === "remove") {
    removeCallSheetIndexPlay(arg);
  }
}
function _csIndexPrintColumns(buckets) {
  const columns = [[], []];
  const weights = [0, 0];
  (Array.isArray(buckets) ? buckets : []).forEach((bucket) => {
    const placement = bucket?.printColumn === "right" ? 1 : bucket?.printColumn === "left" ? 0 : weights[0] <= weights[1] ? 0 : 1;
    columns[placement].push(bucket);
    weights[placement] += 1 + Math.min(12, _csBucketRows(bucket).length);
  });
  return columns.map((column) => {
    const natural = column.filter((bucket) => bucket?.printHeight !== "fill");
    const fill = column.filter((bucket) => bucket?.printHeight === "fill");
    return `<div class="cs-index-column">${[...natural, ...fill].map((bucket) => _csIndexBucketMarkup(bucket, false)).join("")}</div>`;
  }).join("");
}
function _csCardMarkup(card, side, editable = false, printFlow = false) {
  const buckets = card?.[side] || [];
  const title = String(card?.name || "Game Day Card");
  const header = card?.hideHeader ? "" : `<div class="cs-index-card-head">${editable
    ? `<input id="csIndexCardTitle" name="csIndexCardTitle" class="cs-index-card-title-input" value="${escapeAttr(title)}" data-onchange="setCallSheetIndexCardTitle" data-pass="value" aria-label="Index Card title">`
    : `<b>${escapeHtml(title)}</b>`}<span>${side === "front" ? "Front" : "Back"}</span></div>`;
  const grid = buckets.length ? (printFlow ? _csIndexPrintColumns(buckets) : buckets.map((bucket) => _csIndexBucketMarkup(bucket, editable)).join("")) : `<div class="cs-index-empty">Use + Add bucket to build this side.</div>`;
  return `<article class="cs-index-card${editable ? " cs-index-card--editor" : ""}${printFlow ? " cs-index-card--print-flow" : ""}${card?.hideHeader ? " cs-index-card--no-header" : ""}">${header}<div class="cs-index-grid">${grid}</div></article>`;
}

function _csUpdateIndexCardFitStatus() {
  const editorCard = document.querySelector("#callSheetGrid .cs-index-card");
  const status = document.getElementById("csIndexCardFitStatus");
  const activeCard = _csActiveCard();
  if (!editorCard || !status || !activeCard) return;
  // Measure the same non-editable card markup and physical dimensions used by
  // printing. The live editor includes Add, reorder, delete, and menu chrome,
  // which must never count against printable capacity.
  const probe = document.createElement("div");
  probe.className = "cs-index-capacity-probe";
  probe.setAttribute("aria-hidden", "true");
  probe.innerHTML = _csCardMarkup(activeCard, _csIndexSide, false, true);
  document.body.appendChild(probe);
  const grid = probe.querySelector(".cs-index-grid");
  if (!grid) { probe.remove(); return; }
  const usedPercent = Math.round((grid.scrollHeight / Math.max(grid.clientHeight, 1)) * 100);
  const overflowPixels = Math.max(0, grid.scrollHeight - grid.clientHeight);
  const lineHeight = Math.max(12, parseFloat(getComputedStyle(grid).fontSize || "12") * 1.35);
  const overflowLines = Math.max(1, Math.ceil(overflowPixels / lineHeight));
  const overflow = overflowPixels > 2;
  editorCard.classList.toggle("cs-index-card--overfull", overflow);
  editorCard.style.setProperty("--cs-index-fill", `${Math.min(usedPercent, 100)}%`);
  probe.remove();
  status.classList.toggle("is-overfull", overflow);
  status.innerHTML = overflow
    ? `<strong>⚠️ ${usedPercent}% full</strong><span>Over the 4 × 6 print area by about ${overflowLines} line${overflowLines === 1 ? "" : "s"}.</span>`
    : `<strong>✓ ${usedPercent}% full</strong><span>Fits inside the 4 × 6 print area.</span>`;
}

const CS_INDEX_SMART_CATEGORY_PRIORITY = [
  "openers", "goal-line", "rz-5", "rz-10", "rz-20", "backed-up", "2-minute", "4-minute",
  "3rd-short-1-3", "3rd-short-2down", "3rd-medium", "3rd-long", "4th-down", "1st-down",
  "short-yardage", "base-run", "run-options", "rpos", "base-pass", "quick", "play-action",
  "movement", "screen", "perimeter-screens", "must-haves",
];

function _csSmartIndexCategoryForPlay(play, sourceBoxId = "") {
  const targets = typeof _gpComputeCallSheetTargets === "function"
    ? [..._gpComputeCallSheetTargets(play, sourceBoxId)].filter((id) => CALLSHEET_CATEGORIES.some((category) => category.id === id))
    : [];
  if (!targets.length && typeof findMatchingCategories === "function") {
    try { targets.push(...findMatchingCategories(play)); } catch (_err) { /* best-effort routing */ }
  }
  const ranked = targets.sort((a, b) => {
    const ai = CS_INDEX_SMART_CATEGORY_PRIORITY.indexOf(a);
    const bi = CS_INDEX_SMART_CATEGORY_PRIORITY.indexOf(b);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
  });
  return ranked[0] || "must-haves";
}

function _csSmartIndexBucketLabel(categoryId) {
  return _csName(categoryId) || "Core Calls";
}

function _csSmartIndexPlan(entries) {
  const seen = new Set();
  const groups = new Map();
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    // A Script gives us play objects directly; a Game Plan supplies wrapper
    // entries ({ play, sourceBoxId }). Do not use `entry.play || entry` here:
    // on a normal play object `play` is the call-name string, not the object.
    const play = entry && typeof entry.play === "object" ? entry.play : entry;
    if (!play || typeof play !== "object") return;
    const identity = _csIndexIdentity(play);
    if (!identity || seen.has(identity)) return;
    seen.add(identity);
    const categoryId = _csSmartIndexCategoryForPlay(play, entry?.sourceBoxId || "");
    if (!groups.has(categoryId)) groups.set(categoryId, []);
    groups.get(categoryId).push(play);
  });
  const ranked = [...groups.entries()].sort(([a, aPlays], [b, bPlays]) => {
    const ai = CS_INDEX_SMART_CATEGORY_PRIORITY.indexOf(a);
    const bi = CS_INDEX_SMART_CATEGORY_PRIORITY.indexOf(b);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || bPlays.length - aPlays.length;
  });
  // Six focused groups (three per side) keep a portrait 4×6 card usable. Any
  // lower-priority overflow becomes one deliberately named Core Calls group.
  const primary = ranked.slice(0, 6);
  const overflow = ranked.slice(6).flatMap(([, plays]) => plays);
  if (overflow.length) {
    const existing = primary.find(([id]) => id === "must-haves");
    if (existing) existing[1].push(...overflow);
    else if (primary.length < 6) primary.push(["must-haves", overflow]);
    else primary[primary.length - 1] = ["must-haves", [...primary[primary.length - 1][1], ...overflow]];
  }
  const sides = { front: [], back: [] };
  const rowCounts = { front: 0, back: 0 };
  primary.forEach(([categoryId, plays], index) => {
    const side = rowCounts.front <= rowCounts.back ? "front" : "back";
    sides[side].push({
      id: `bucket-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 5)}`,
      label: categoryId === "must-haves" && overflow.length ? "Core Calls" : _csSmartIndexBucketLabel(categoryId),
      categoryId,
      hash: "both",
      targetHash: "left",
      playKeys: plays.map(_csIndexIdentity),
      family: {},
    });
    rowCounts[side] += plays.length;
  });
  return { sides, groups: primary, playCount: seen.size };
}

function createSmartCallSheetIndexCard(entries, options = {}) {
  if (typeof callSheet !== "object" || !callSheet || !Array.isArray(entries) || !entries.length) {
    showToast("Add Script or Game Plan plays before building an Index Card.", { type: "warning" });
    return null;
  }
  const plan = _csSmartIndexPlan(entries);
  if (!plan.playCount) {
    showToast("No usable calls were found for this Index Card.", { type: "warning" });
    return null;
  }
  plan.groups.forEach(([categoryId, plays]) => {
    plays.forEach((play) => {
      if (typeof _gpPushPlayIntoCategory === "function") _gpPushPlayIntoCategory(play, categoryId);
    });
  });
  const name = String(options.name || "Game Day Call Card").trim() || "Game Day Call Card";
  const card = _csNewCard(name);
  card.front = plan.sides.front;
  card.back = plan.sides.back;
  callSheetSettings.indexCards = _csCards();
  callSheetSettings.indexCards.push(card);
  _csIndexCardId = card.id;
  _csIndexSide = "front";
  if (typeof saveCallSheet === "function") saveCallSheet();
  _csPersistCards();
  if (typeof showTab === "function") showTab("callsheet");
  if (typeof switchCallSheetPage === "function") switchCallSheetPage("index");
  showToast(`Built ${name}: ${plan.playCount} calls in ${plan.groups.length} compact groups.`, { type: "success", duration: 4500 });
  return card;
}

function openCallSheetIndexCards() { switchCallSheetPage("index"); }
async function openCallSheetIndexCardBucketPicker(id) {
  const bucket = _csIndexBucketFromArg(id);
  if (!bucket || typeof openCallSheetPlayPicker !== "function") return;
  const context = _csIndexEditContext();
  const addType = await showChoice(`Add to <strong>${escapeHtml(bucket.label)}</strong>.`, {
    title: "Add to Index Card",
    icon: "＋",
    choices: [
      { value: "play", label: "Add play", icon: "＋" },
      { value: "divider", label: "Add divider", icon: "—" },
      { value: "writein", label: "Add write-in row", icon: "✎" },
      { value: "cancel", label: "Cancel" },
    ],
  });
  if (!addType || addType === "cancel") return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (addType === "divider" || addType === "writein") {
    await addCallSheetIndexManualRow(`${bucket.id}|${addType}`);
    return;
  }
  if (addType !== "play") return;
  if (!bucket.categoryId) {
    const categoryId = await showListPicker("Choose the Call Sheet situation to draw plays from. Your custom bucket keeps its own title and only includes the plays you add.", CALLSHEET_CATEGORIES.map((category) => ({
      value: category.id,
      label: _csName(category.id),
      sublabel: `${_csSafeList(callSheet?.[category.id]?.left).length + _csSafeList(callSheet?.[category.id]?.right).length} calls`,
    })), { title: "Add plays to custom bucket", icon: "＋" });
    if (!categoryId) return;
    const hash = await showListPicker("Which Call Sheet column should this custom bucket draw from?", [
      { value: "left", label: "Left column" },
      { value: "right", label: "Right column" },
    ], { title: "Source column", icon: "↔" });
    if (!hash) return;
    if (!_csIndexEditIsCurrent(context)) return;
    if (!CALLSHEET_CATEGORIES.some((category) => category.id === categoryId) || !callSheet[categoryId]) {
      showToast("The Call Sheet situation changed. Choose it again.", { type: "warning" });
      return;
    }
    bucket.categoryId = categoryId;
    bucket.hash = hash;
    bucket.targetHash = hash;
    bucket.playKeys = Array.isArray(bucket.playKeys) ? bucket.playKeys : [];
    bucket.excludedPlayKeys = [];
    _csPersistCards();
  }
  _csIndexPickerBucketId = bucket.id;
  _csIndexPickerAddingKey = "";
  openCallSheetPlayPicker(bucket.categoryId, bucket.targetHash === "right" ? "right" : "left");
}
function resolveCallSheetIndexCardPickerPlay(play, categoryId, hash) {
  const bucket = _csIndexBucketFromArg(_csIndexPickerBucketId);
  if (!bucket || bucket.categoryId !== categoryId || (bucket.targetHash === "right" ? "right" : "left") !== hash) return null;
  const identity = _csIndexIdentity(play);
  return _csSafeList(callSheet?.[categoryId]?.[hash]).find((candidate) => _csIndexIdentity(candidate) === identity) || null;
}
function onCallSheetIndexCardPickerPlayAdded(play) {
  const bucket = _csIndexBucketFromArg(_csIndexPickerBucketId);
  if (!bucket) return;
  const identity = _csIndexIdentity(play);
  // A picker row is delegated through a few historical Call Sheet surfaces.
  // Claim the selected play here as a second guard so one click cannot add it
  // to the compact card more than once while the picker closes and rerenders.
  if (!identity || _csIndexPickerAddingKey === identity) return;
  _csIndexPickerAddingKey = identity;
  let changed = false;
  if (identity && Array.isArray(bucket.playKeys) && !bucket.playKeys.includes(identity)) { bucket.playKeys.push(identity); changed = true; }
  if (identity && Array.isArray(bucket.excludedPlayKeys)) {
    const nextExcluded = bucket.excludedPlayKeys.filter((key) => key !== identity);
    changed = changed || nextExcluded.length !== bucket.excludedPlayKeys.length;
    bucket.excludedPlayKeys = nextExcluded;
  }
  if (changed) saveCallSheetSettings();
  _csIndexPickerBucketId = "";
}
function onCallSheetIndexCardPickerClosed() { _csIndexPickerBucketId = ""; _csIndexPickerAddingKey = ""; }
function onCallSheetIndexCardDroppedPlay(play, bucketId) {
  const bucket = _csIndexBucketFromArg(bucketId);
  if (!bucket || !play) return;
  const identity = _csIndexIdentity(play);
  if (identity && Array.isArray(bucket.playKeys) && !bucket.playKeys.includes(identity)) {
    bucket.playKeys.push(identity);
    saveCallSheetSettings();
  }
}
function onCallSheetIndexCardMovedPlay(play, sourceBucketId, targetBucketId) {
  if (!sourceBucketId || sourceBucketId === targetBucketId || !play) return;
  const source = _csIndexBucketFromArg(sourceBucketId);
  const identity = _csIndexIdentity(play);
  if (!source || !identity) return;
  if (Array.isArray(source.playKeys)) source.playKeys = source.playKeys.filter((key) => key !== identity);
  else {
    const hidden = new Set(Array.isArray(source.excludedPlayKeys) ? source.excludedPlayKeys : []);
    hidden.add(identity);
    source.excludedPlayKeys = [...hidden];
  }
  saveCallSheetSettings();
}
async function _csAddBucket() {
  const context = _csIndexEditContext();
  if (!context.card) return;
  const categoryId = await showListPicker("Pick the Call Sheet situation for this mini-card bucket.", [{ value: "", label: "Blank custom bucket" }, ...CALLSHEET_CATEGORIES.map((category) => ({ value: category.id, label: _csName(category.id), sublabel: `${_csSafeList(callSheet?.[category.id]?.left).length + _csSafeList(callSheet?.[category.id]?.right).length} calls` }))], { title: "Add call-sheet bucket", icon: "＋" });
  if (categoryId === null) return;
  const hash = categoryId ? await showListPicker("Show calls from which normal Call Sheet column?", [{ value: "both", label: "Both columns (one card list)" }, { value: "left", label: "Left column" }, { value: "right", label: "Right column" }], { title: "Source calls", icon: "↔" }) : "both";
  if (hash === null) return;
  const label = await showPrompt("Bucket label:", categoryId ? _csName(categoryId) : "Must Haves", { title: "Name bucket", icon: "🗂️" });
  if (!label?.trim()) return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (categoryId && !CALLSHEET_CATEGORIES.some((category) => category.id === categoryId)) {
    showToast("The Call Sheet situation changed. Choose it again.", { type: "warning" });
    return;
  }
  context.card[context.side].push({ id: `bucket-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, label: label.trim(), categoryId, hash, targetHash: hash === "right" ? "right" : "left", family: {}, ...(categoryId ? {} : { playKeys: [], excludedPlayKeys: [] }) });
  _csPersistCards();
}
async function _csChangeSource(id) {
  const bucket = _csActiveCard()?.[_csIndexSide]?.find((item) => item.id === id);
  if (!bucket) return;
  const context = _csIndexEditContext();
  const categoryId = await showListPicker("Choose the Call Sheet category.", [{ value: "", label: "Leave blank" }, ...CALLSHEET_CATEGORIES.map((category) => ({ value: category.id, label: _csName(category.id) }))], { title: "Change source", icon: "↻" });
  if (categoryId === null) return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (categoryId && !CALLSHEET_CATEGORIES.some((category) => category.id === categoryId)) {
    showToast("The Call Sheet situation changed. Choose it again.", { type: "warning" });
    return;
  }
  bucket.categoryId = categoryId;
  bucket.family = {};
  _csPersistCards();
}
function _csIndexBucketFromArg(arg) { return _csActiveCard()?.[_csIndexSide]?.find((item) => item.id === String(arg || "")); }
function _csIndexRowFromArg(arg) {
  const [bucketId, ...parts] = String(arg || "").split("|");
  const bucket = _csIndexBucketFromArg(bucketId);
  const key = parts.join("|");
  return { bucket, row: _csBucketRows(bucket).find((item) => item.key === key) };
}
function toggleCallSheetIndexFamily(arg) { const { bucket, row } = _csIndexRowFromArg(arg); if (!bucket || !row || _csBucketRows(bucket).findIndex((item) => item.key === row.key) < 1) return; _csIndexSetFamily(bucket, row, "indent"); _csPersistCards(); }
function toggleCallSheetIndexCompact(arg) { const { bucket, row } = _csIndexRowFromArg(arg); if (!bucket || !row || !_csIndexFamily(bucket, row)) return; _csIndexSetFamily(bucket, row, "compact"); _csPersistCards(); }
function toggleCallSheetIndexSequenceNumbers(id) { const bucket = _csIndexBucketFromArg(id); if (!bucket) return; bucket.showSequenceNumbers = !bucket.showSequenceNumbers; _csPersistCards(); }
async function addCallSheetIndexManualRow(arg) {
  const [bucketId, kind] = String(arg || "").split("|");
  const bucket = _csIndexBucketFromArg(bucketId);
  if (!bucket || !["divider", "writein"].includes(kind)) return;
  const context = _csIndexEditContext();
  const label = await showPrompt(kind === "divider" ? "Divider label:" : "Write-in text (leave blank for a blank row):", kind === "divider" ? "Divider" : "", {
    title: kind === "divider" ? "Add divider" : "Add write-in row",
    icon: kind === "divider" ? "—" : "✎",
  });
  if (label === null) return;
  if (!_csIndexEditIsCurrent(context)) return;
  bucket.manualRows = _csSafeList(bucket.manualRows);
  bucket.manualRows.push({ id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, kind, label: String(label).trim() });
  _csPersistCards();
}
async function editCallSheetIndexManualRow(arg) {
  const [bucketId, manualId] = String(arg || "").split("|");
  const bucket = _csIndexBucketFromArg(bucketId);
  const row = _csSafeList(bucket?.manualRows).find((item) => item.id === manualId);
  if (!bucket || !row) return;
  const context = _csIndexEditContext();
  const label = await showPrompt(row.kind === "divider" ? "Divider label:" : "Write-in text (leave blank for a blank row):", row.label || "", {
    title: row.kind === "divider" ? "Edit divider" : "Edit write-in row",
    icon: row.kind === "divider" ? "—" : "✎",
  });
  if (label === null) return;
  if (!_csIndexEditIsCurrent(context)) return;
  row.label = String(label).trim();
  _csPersistCards();
}
function removeCallSheetIndexManualRow(arg) {
  const [bucketId, manualId] = String(arg || "").split("|");
  const bucket = _csIndexBucketFromArg(bucketId);
  if (!bucket) return;
  const before = _csSafeList(bucket.manualRows).length;
  bucket.manualRows = _csSafeList(bucket.manualRows).filter((item) => item.id !== manualId);
  if (bucket.manualRows.length !== before) _csPersistCards();
}
function removeCallSheetIndexPlay(arg) {
  const { bucket, row } = _csIndexRowFromArg(arg);
  if (!bucket || !row) return;
  const identity = _csIndexIdentity(row.play);
  if (!identity) return;
  if (Array.isArray(bucket.playKeys)) {
    bucket.playKeys = bucket.playKeys.filter((key) => key !== identity);
  } else {
    const hidden = new Set(Array.isArray(bucket.excludedPlayKeys) ? bucket.excludedPlayKeys : []);
    hidden.add(identity);
    bucket.excludedPlayKeys = [...hidden];
  }
  _csPersistCards();
}
function openCallSheetIndexPlayMenu(element) {
  const row = element?.closest?.(".callsheet-play");
  if (!row) return;
  const rect = element.getBoundingClientRect();
  showPlayContextMenu({ preventDefault() {}, clientX: rect.left, clientY: rect.bottom + 4 }, row.dataset.category, row.dataset.hash, parseInt(row.dataset.index, 10));
}
const CS_INDEX_PRINT_DEFAULTS = { cards: "all", sides: "both", copies: 1, delivery: "printer" };

function normalizeCallSheetIndexCardPrintOptions(options = {}) {
  const raw = { ...CS_INDEX_PRINT_DEFAULTS, ...(options && typeof options === "object" ? options : {}) };
  return {
    cards: raw.cards === "current" ? "current" : "all",
    sides: ["both", "front", "back"].includes(raw.sides) ? raw.sides : "both",
    copies: Math.max(1, Math.min(4, Number.parseInt(raw.copies, 10) || 1)),
    delivery: raw.delivery === "manual" ? "manual" : "printer",
  };
}

// A number of compact photo printers advertise duplex in the operating-system
// dialog but cannot turn a 4 × 6 card over internally. Keep the two physical
// passes explicit so a failed device duplex attempt never looks like lost data.
function _csIndexManualDuplexPrompt(job) {
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay cs-index-manual-duplex-overlay";
  overlay.innerHTML = `
    <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="csIndexManualDuplexTitle">
      <div class="custom-modal-header"><span class="custom-modal-icon">🗂️</span><h3 class="custom-modal-title" id="csIndexManualDuplexTitle">Fronts are ready</h3></div>
      <div class="custom-modal-body">
        <p>Your <strong>front</strong> pass was sent as ${escapeHtml(_csIndexPrintSummary({ ...job, sides: "front" }).detail)}.</p>
        <p>After those cards finish, put them back in the same feed in the orientation your printer requires, then print the back pass. Start with one card if you have not tested the feed direction yet.</p>
        <p class="cs-print-hint">This is the reliable route for 4 × 6 cards on printers that cannot automatically duplex photo media.</p>
      </div>
      <div class="custom-modal-actions"><button type="button" class="btn custom-modal-btn custom-modal-cancel" data-index-manual-duplex="done">Done for now</button><button type="button" class="btn btn-primary custom-modal-btn" data-index-manual-duplex="backs">Print backs</button></div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => {
    if (typeof closeLayer === "function") closeLayer("cs-index-manual-duplex");
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 200);
  };
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "cs-index-manual-duplex",
      scrollElement: overlay.querySelector(".custom-modal-body") || overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      exclusive: false,
      initialFocus: overlay.querySelector('[data-index-manual-duplex="done"]') || overlay.querySelector(".custom-modal") || overlay,
      onEscape: close,
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
    overlay.querySelector('[data-index-manual-duplex="done"]')?.focus();
  }
  requestAnimationFrame(() => {
    overlay.classList.add("visible");
    overlay.querySelector('[data-index-manual-duplex="done"]')?.focus({ preventScroll: true });
  });
  overlay.querySelector('[data-index-manual-duplex="done"]').addEventListener("click", close);
  overlay.querySelector('[data-index-manual-duplex="backs"]').addEventListener("click", () => {
    close();
    _runCallSheetIndexCardsPrint({ ...job, sides: "back", delivery: "printer" });
  });
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); close(); } });
}

function _csIndexStartManualDuplex(job) {
  const frontJob = { ...job, sides: "front", delivery: "printer" };
  _runCallSheetIndexCardsPrint(frontJob, () => _csIndexManualDuplexPrompt(job));
}

function getCallSheetIndexCardPrintOptions() {
  return normalizeCallSheetIndexCardPrintOptions(callSheetSettings?.indexCardPrintOptions);
}

function setCallSheetIndexCardPrintOptions(options = {}) {
  const normalized = normalizeCallSheetIndexCardPrintOptions(options);
  callSheetSettings.indexCardPrintOptions = normalized;
  saveCallSheetSettings();
  return normalized;
}

function _csIndexCardsForPrint(options = {}) {
  const job = normalizeCallSheetIndexCardPrintOptions(options);
  const cards = job.cards === "current" ? [_csActiveCard()].filter(Boolean) : _csCards();
  return cards.filter(Boolean);
}

function _csIndexPrintSides(options = {}) {
  const sides = normalizeCallSheetIndexCardPrintOptions(options).sides;
  return sides === "both" ? ["front", "back"] : [sides];
}

function renderCallSheetIndexCardPrintPages(options = {}) {
  const job = normalizeCallSheetIndexCardPrintOptions(options);
  const cards = _csIndexCardsForPrint(job);
  const sides = _csIndexPrintSides(job);
  return Array.from({ length: job.copies }, () => cards.flatMap((card) => sides.map((side) => `
    <section class="cs-index-print-page" data-card-id="${escapeAttr(card.id)}" data-card-side="${side}">
      ${_csCardMarkup(card, side, false, true)}
    </section>`))).flat().join("");
}

function _csIndexPrintSummary(options = {}) {
  const job = normalizeCallSheetIndexCardPrintOptions(options);
  const cards = _csIndexCardsForPrint(job);
  const sides = _csIndexPrintSides(job);
  const pageCount = cards.length * sides.length * job.copies;
  const cardLabel = job.cards === "current" ? "current card" : `${cards.length} card${cards.length === 1 ? "" : "s"}`;
  const sideLabel = job.sides === "both" ? "front + back" : job.sides;
  return { pageCount, title: `${cardLabel} · ${sideLabel}`, detail: `${pageCount} 4×6 page${pageCount === 1 ? "" : "s"} · ${job.copies} cop${job.copies === 1 ? "y" : "ies"}` };
}

async function openCallSheetIndexCardPrintModal() {
  if (!_csCards().length) {
    showToast("Create an Index Card before printing.", { type: "warning" });
    return;
  }
  const stored = getCallSheetIndexCardPrintOptions();
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay cs-index-print-modal-overlay";
  overlay.innerHTML = `
    <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="csIndexPrintTitle">
      <div class="custom-modal-header"><span class="custom-modal-icon">🗂️</span><h3 class="custom-modal-title" id="csIndexPrintTitle">Print Index Cards</h3></div>
      <div class="custom-modal-body"><div class="gp-print-form">
        <div class="gp-print-row"><label for="csIndexPrintCards">Cards</label><select id="csIndexPrintCards"><option value="all">All saved index cards</option><option value="current">Current card only</option></select></div>
        <div class="gp-print-row"><label for="csIndexPrintSides">Sides</label><select id="csIndexPrintSides"><option value="both">Front + Back</option><option value="front">Front only</option><option value="back">Back only</option></select></div>
        <div class="gp-print-row"><label for="csIndexPrintDelivery">Print method</label><select id="csIndexPrintDelivery"><option value="printer">One printer duplex job</option><option value="manual">Manual 4 × 6 two-pass (recommended)</option></select></div>
        <div class="gp-print-row"><label for="csIndexPrintCopies">Copies</label><select id="csIndexPrintCopies"><option value="1">1 copy</option><option value="2">2 copies</option><option value="3">3 copies</option><option value="4">4 copies</option></select></div>
        <p class="cs-print-hint" id="csIndexPrintHint">Index Cards are locked to <strong>portrait 4 × 6 in</strong>.</p>
        <div class="cs-print-preview-summary" id="csIndexPrintSummary" role="status" aria-live="polite"></div>
      </div></div>
      <div class="custom-modal-actions"><button type="button" class="btn custom-modal-btn custom-modal-cancel" data-index-print="cancel">Cancel</button><button type="button" class="btn btn-secondary custom-modal-btn" data-index-print="preview">Preview</button><button type="button" class="btn btn-primary custom-modal-btn" data-index-print="print">Print</button></div>
    </div>`;
  document.body.appendChild(overlay);
  const read = () => ({
    cards: overlay.querySelector("#csIndexPrintCards")?.value || stored.cards,
    sides: overlay.querySelector("#csIndexPrintSides")?.value || stored.sides,
    delivery: overlay.querySelector("#csIndexPrintDelivery")?.value || stored.delivery,
    copies: overlay.querySelector("#csIndexPrintCopies")?.value || stored.copies,
  });
  overlay.querySelector("#csIndexPrintCards").value = stored.cards;
  overlay.querySelector("#csIndexPrintSides").value = stored.sides;
  overlay.querySelector("#csIndexPrintDelivery").value = stored.delivery;
  overlay.querySelector("#csIndexPrintCopies").value = String(stored.copies);
  const update = () => {
    const summary = _csIndexPrintSummary(read());
    const target = overlay.querySelector("#csIndexPrintSummary");
    const manual = read().delivery === "manual" && read().sides === "both";
    const hint = overlay.querySelector("#csIndexPrintHint");
    if (hint) hint.innerHTML = manual
      ? "Index Cards are locked to <strong>portrait 4 × 6 in</strong>. This prints every front first, then pauses so you can reinsert the cards and print every back."
      : "Index Cards are locked to <strong>portrait 4 × 6 in</strong>. Use one printer duplex job only when your printer supports duplexing this media size; choose <strong>Flip on long edge</strong> in that printer dialog.";
    if (target) target.innerHTML = `<strong>${escapeHtml(summary.title)}</strong><span>${escapeHtml(summary.detail)}</span>${manual ? "<small>Two separate print passes: fronts, then backs after reinserting the cards.</small>" : read().sides === "both" ? "<small>Pages are ordered Front → Back for each card.</small>" : ""}`;
  };
  const close = () => {
    if (typeof closeLayer === "function") closeLayer("cs-index-print-modal");
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 200);
  };
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "cs-index-print-modal",
      scrollElement: overlay.querySelector(".custom-modal-body") || overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      exclusive: false,
      initialFocus: overlay.querySelector('[data-index-print="cancel"]') || overlay.querySelector(".custom-modal") || overlay,
      onEscape: close,
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
    overlay.querySelector('[data-index-print="cancel"]')?.focus();
  }
  requestAnimationFrame(() => {
    overlay.classList.add("visible");
    overlay.querySelector('[data-index-print="cancel"]')?.focus({ preventScroll: true });
  });
  overlay.querySelectorAll("select").forEach((select) => select.addEventListener("change", update));
  overlay.querySelector('[data-index-print="cancel"]').addEventListener("click", close);
  overlay.querySelector('[data-index-print="preview"]').addEventListener("click", () => {
    const job = setCallSheetIndexCardPrintOptions(read());
    close();
    openCallSheetIndexCardPrintPreview(job);
  });
  overlay.querySelector('[data-index-print="print"]').addEventListener("click", () => {
    const job = setCallSheetIndexCardPrintOptions(read());
    close();
    if (job.delivery === "manual" && job.sides === "both") _csIndexStartManualDuplex(job);
    else _runCallSheetIndexCardsPrint(job);
  });
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); close(); } });
  update();
}

function openCallSheetIndexCardPrintPreview(options = {}) {
  const job = normalizeCallSheetIndexCardPrintOptions(options);
  const summary = _csIndexPrintSummary(job);
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay cs-index-print-preview-overlay";
  overlay.innerHTML = `
    <div class="custom-modal cs-index-print-preview-modal" role="dialog" aria-modal="true" aria-labelledby="csIndexPrintPreviewTitle">
      <div class="custom-modal-header"><span class="custom-modal-icon">👁️</span><h3 class="custom-modal-title" id="csIndexPrintPreviewTitle">Index Card Print Preview</h3></div>
      <div class="cs-print-preview-meta"><strong>${escapeHtml(summary.title)}</strong><span>${escapeHtml(summary.detail)}</span></div>
      <div class="cs-index-print-preview-pages">${renderCallSheetIndexCardPrintPages(job)}</div>
      <div class="custom-modal-actions"><button type="button" class="btn custom-modal-btn custom-modal-cancel" data-index-preview="back">Back</button><button type="button" class="btn btn-primary custom-modal-btn" data-index-preview="print">Print this job</button></div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => {
    if (typeof closeLayer === "function") closeLayer("cs-index-print-preview");
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 200);
  };
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "cs-index-print-preview",
      scrollElement: overlay.querySelector(".cs-index-print-preview-pages") || overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      exclusive: false,
      initialFocus: overlay.querySelector('[data-index-preview="back"]') || overlay.querySelector(".custom-modal") || overlay,
      onEscape: close,
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
    overlay.querySelector('[data-index-preview="back"]')?.focus();
  }
  requestAnimationFrame(() => {
    overlay.classList.add("visible");
    overlay.querySelector('[data-index-preview="back"]')?.focus({ preventScroll: true });
  });
  overlay.querySelector('[data-index-preview="back"]').addEventListener("click", close);
  overlay.querySelector('[data-index-preview="print"]').addEventListener("click", () => { close(); _runCallSheetIndexCardsPrint(job); });
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); close(); } });
}

function previewCurrentCallSheetIndexCard() {
  const card = _csActiveCard();
  if (!card) {
    showToast("Create an Index Card before previewing.", { type: "warning" });
    return;
  }
  // The toolbar Preview button is also the direct route to “Print this job”.
  // Always pair Front then Back here so that route remains a real duplex job,
  // rather than silently printing only whichever editing side is visible.
  // Coaches can still select one side explicitly in Print options.
  openCallSheetIndexCardPrintPreview({ cards: "current", sides: "both", copies: 1 });
}

function _runCallSheetIndexCardsPrint(options = {}, onComplete = null) {
  const job = normalizeCallSheetIndexCardPrintOptions(options);
  const pages = renderCallSheetIndexCardPrintPages(job);
  if (!pages) { showToast("There are no Index Card pages to print.", { type: "warning" }); return; }
  let host = document.getElementById("csIndexCardPrintRoot");
  if (!host) { host = document.createElement("div"); host.id = "csIndexCardPrintRoot"; document.body.appendChild(host); }
  host.innerHTML = pages;
  document.body.classList.add("cs-index-printing");
  if (typeof setupPrintPageStyle === "function") setupPrintPageStyle("@media print { @page { size: 4in 6in; margin: .08in; } }");
  const restoreTitle = typeof setPrintTitle === "function" ? setPrintTitle("Call Sheet Index Cards") : () => {};
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.classList.remove("cs-index-printing");
    try { restoreTitle(); } catch (_) { /* title was already restored */ }
    window.removeEventListener("afterprint", cleanup);
    if (typeof onComplete === "function") setTimeout(onComplete, 0);
  };
  window.addEventListener("afterprint", cleanup);
  setTimeout(cleanup, 60000);
  // Let the isolated 4×6 root receive two paint frames before print opens.
  // This is especially important in Chromium after a modal has just closed.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    try { window.print(); } catch (error) {
      cleanup();
      console.error("Index Card print could not open:", error);
      showToast("Could not open the print dialog. Your Index Card is still saved.", { type: "error" });
    }
  }));
}

function printCallSheetIndexCards() { openCallSheetIndexCardPrintModal(); }

// The library holds card layouts only: bucket setup, order, color, and scoped
// call identities. It deliberately never copies the full Call Sheet or its
// plays, so loading an item cannot replace a coach's active sheet.
function _csIndexCardLibrary() {
  const library = _csFailedWrites.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)
    || storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, []);
  return Array.isArray(library) ? library.filter((item) => item && typeof item === "object" && item.card && typeof item.card === "object") : [];
}
function _csNewIndexLibraryId() {
  return typeof createPlayId === "function"
    ? createPlayId("index-card-library")
    : `index-card-library-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
function _csSnapshotIndexCard(card, name = "") {
  const clone = safeDeepClone(card || {});
  clone.name = String(name || clone.name || "Game Day Call Card").trim() || "Game Day Call Card";
  // A library record is a reusable blueprint, not a second live Call Sheet
  // card. Keep the relationship on the working card only.
  delete clone.id;
  delete clone.libraryId;
  delete clone.libraryName;
  clone.front = _csSafeList(clone.front);
  clone.back = _csSafeList(clone.back);
  return clone;
}
function _csCloneIndexCard(card, name = "", libraryId = "") {
  const clone = _csSnapshotIndexCard(card, name);
  clone.id = _csNewCard("x").id;
  if (libraryId) {
    clone.libraryId = String(libraryId);
    clone.libraryName = clone.name;
  }
  return clone;
}
function _csSyncActiveIndexCardToLibrary() {
  const active = _csActiveCard();
  const libraryId = String(active?.libraryId || "");
  if (!active || !libraryId) return false;
  const library = _csIndexCardLibrary();
  const index = library.findIndex((item) => String(item.id) === libraryId);
  if (index < 0) {
    // A deleted library entry must not leave a misleading invisible link.
    delete active.libraryId;
    delete active.libraryName;
    return false;
  }
  const name = String(active.name || library[index].name || "Game Day Call Card").trim() || "Game Day Call Card";
  active.name = name;
  active.libraryName = name;
  library[index] = {
    ...library[index],
    id: libraryId,
    name,
    savedAt: new Date().toISOString(),
    card: _csSnapshotIndexCard(active, name),
  };
  return _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, library);
}
function _csIndexLibrarySummary(item) {
  const card = item?.card || {};
  const buckets = _csSafeList(card.front).length + _csSafeList(card.back).length;
  const scopedCalls = [..._csSafeList(card.front), ..._csSafeList(card.back)]
    .reduce((count, bucket) => count + _csSafeList(bucket?.playKeys).length, 0);
  return `${buckets} situation${buckets === 1 ? "" : "s"} · ${scopedCalls} selected call${scopedCalls === 1 ? "" : "s"}`;
}
function closeCallSheetIndexCardLibrary() {
  const overlay = document.getElementById("csIndexCardLibraryOverlay");
  if (typeof closeLayer === "function") closeLayer("csIndexCardLibraryOverlay");
  overlay?.remove();
}
function openCallSheetIndexCardLibrary() {
  const active = _csActiveCard();
  const library = _csIndexCardLibrary();
  const items = library.length
    ? library.map((item) => {
      const saved = item.savedAt ? new Date(item.savedAt).toLocaleString() : "Saved earlier";
      return `<div class="cs-index-library-item"><div class="cs-index-library-item-copy"><strong>${escapeHtml(item.name || item.card?.name || "Untitled card")}</strong><span>${escapeHtml(_csIndexLibrarySummary(item))}</span><small>${escapeHtml(saved)}</small></div><div class="cs-index-library-item-actions"><button class="btn btn-sm btn-primary" data-action="loadCallSheetIndexCardFromLibrary" data-arg="${escapeAttr(item.id)}">Load & link</button><button class="btn btn-sm btn-danger" data-action="deleteCallSheetIndexCardLibraryItem" data-arg="${escapeAttr(item.id)}" aria-label="Delete ${escapeAttr(item.name || "Index Card")}">Delete</button></div></div>`;
    }).join("")
    : '<div class="empty-state cs-index-library-empty">No saved Index Cards yet. Save the current card here and it will be available on every Call Sheet.</div>';
  const overlay = document.createElement("div");
  overlay.id = "csIndexCardLibraryOverlay";
  overlay.className = "cs-sort-overlay";
  const linked = active && library.some((item) => String(item.id) === String(active.libraryId || ""));
  overlay.innerHTML = `<div class="cs-sort-modal cs-index-library-modal" role="dialog" aria-modal="true" aria-labelledby="csIndexLibraryTitle"><div class="cs-sort-header"><div><h3 id="csIndexLibraryTitle">🗃️ Index Card Library</h3><p>Loading adds a linked editable card to this Call Sheet. From then on, normal card edits automatically update that same saved card.</p></div><button class="cs-sort-close" data-action="closeCallSheetIndexCardLibrary" aria-label="Close Index Card Library">×</button></div><div class="cs-sort-body"><section class="cs-index-library-save"><h4>${linked ? "Linked card" : "Save current card"}</h4><p>${active ? (linked ? `“${escapeHtml(active.name || "Untitled card")}” is linked to the library and auto-saves as you edit.` : `Save “${escapeHtml(active.name || "Untitled card")}” once to link it for automatic updates.`) : "Create an Index Card before saving it to the library."}</p><div class="cs-template-save-row"><label class="sr-only" for="csIndexLibraryName">Index Card name</label><input id="csIndexLibraryName" name="indexCardLibraryName" type="text" value="${escapeAttr(active?.name || "")}" placeholder="Index Card name" ${active ? "" : "disabled"}><button class="btn btn-primary" data-action="saveCallSheetIndexCardToLibrary" ${active ? "" : "disabled"}>${linked ? "💾 Save now" : "💾 Save & link"}</button></div></section><section class="cs-index-library-list"><div class="cs-template-section-head"><div><h4>Saved cards</h4><p>${library.length} reusable card${library.length === 1 ? "" : "s"}. They travel with the team workspace.</p></div></div>${items}</section></div><div class="cs-sort-actions"><button class="btn btn-sm" data-action="closeCallSheetIndexCardLibrary">Close</button></div></div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) closeCallSheetIndexCardLibrary(); });
  if (typeof openLayer === "function") openLayer(overlay, { id: "csIndexCardLibraryOverlay", scrollElement: overlay.querySelector(".cs-sort-modal") || overlay, blocking: true, onEscape: () => closeCallSheetIndexCardLibrary() });
  requestAnimationFrame(() => document.getElementById("csIndexLibraryName")?.focus());
}
async function saveCallSheetIndexCardToLibrary() {
  const active = _csActiveCard();
  const input = document.getElementById("csIndexLibraryName");
  const name = String(input?.value || active?.name || "").trim();
  if (!active || !name) { showToast("Give this Index Card a name before saving.", { type: "warning" }); return; }
  const library = _csIndexCardLibrary();
  const linked = library.find((item) => String(item.id) === String(active.libraryId || "")) || null;
  const sameName = linked ? [] : library.filter((item) => String(item.name || "").trim().toLowerCase() === name.toLowerCase());
  const originalCard = JSON.stringify(active);
  const originalLibrary = JSON.stringify(library);
  const originalUser = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  const originalGeneration = _csAuthGeneration;
  let replace = null;
  if (sameName.length) {
    const choice = await showChoice(`“${name}” is already in the Index Card Library.`, { title: "Save Index Card", icon: "🗃️", option1: "Update saved copy", option2: "Keep both" });
    if (!choice) return;
    replace = choice === "option1" ? sameName[0] : null;
  }
  if (originalGeneration !== _csAuthGeneration || _csActiveCard() !== active || JSON.stringify(active) !== originalCard ||
      JSON.stringify(_csIndexCardLibrary()) !== originalLibrary ||
      (typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null) !== originalUser) {
    showToast("The Index Card or library changed. Try saving again.", { type: "warning" });
    return;
  }
  const savedId = linked?.id || replace?.id || _csNewIndexLibraryId();
  active.name = name;
  active.libraryId = savedId;
  active.libraryName = name;
  const saved = { id: savedId, name, savedAt: new Date().toISOString(), card: _csSnapshotIndexCard(active, name) };
  const next = (linked || replace) ? library.map((item) => item.id === savedId ? saved : item) : [saved, ...library];
  const librarySaved = _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, next);
  _csPersistCards({ syncLibrary: false });
  if (!librarySaved || hasUnsavedCallSheetWrites()) return;
  closeCallSheetIndexCardLibrary();
  showToast(linked ? `💾 Updated linked card “${name}”.` : `💾 Saved and linked “${name}”.`);
}
function loadCallSheetIndexCardFromLibrary(id) {
  const item = _csIndexCardLibrary().find((entry) => String(entry.id) === String(id));
  if (!item) { showToast("That saved Index Card is no longer available.", { type: "warning" }); return; }
  const card = _csCloneIndexCard(item.card, item.name || item.card?.name, item.id);
  callSheetSettings.indexCards = [..._csCards(), card];
  _csIndexCardId = card.id;
  _csIndexSide = "front";
  _csPersistCards({ syncLibrary: false });
  closeCallSheetIndexCardLibrary();
  if (!hasUnsavedCallSheetWrites()) showToast(`🗂️ Loaded and linked “${card.name}”. Future edits auto-save to this library card.`);
}
async function deleteCallSheetIndexCardLibraryItem(id) {
  const library = _csIndexCardLibrary();
  const item = library.find((entry) => String(entry.id) === String(id));
  if (!item) return;
  const originalGeneration = _csAuthGeneration;
  const confirmed = await showConfirm(`Delete “${item.name || "this saved card"}” from the Index Card Library? Existing Call Sheets and cards will not change.`, { title: "Delete saved card", icon: "🗑️", confirmText: "Delete" });
  if (!confirmed) return;
  const currentLibrary = _csIndexCardLibrary();
  const current = currentLibrary.find((entry) => entry.id === item.id);
  if (originalGeneration !== _csAuthGeneration || JSON.stringify(current) !== JSON.stringify(item)) {
    showToast("The saved Index Card changed. Reopen the library and try again.", { type: "warning" });
    return;
  }
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, currentLibrary.filter((entry) => entry.id !== item.id));
  _csCards().forEach((card) => {
    if (String(card?.libraryId || "") === String(item.id)) {
      delete card.libraryId;
      delete card.libraryName;
    }
  });
  saveCallSheetSettings();
  closeCallSheetIndexCardLibrary();
  openCallSheetIndexCardLibrary();
}

function renderCallSheetIndexToolbarContext() {
  const cards = _csCards(); const card = _csActiveCard();
  if (!card) return "";
  const saveLabel = card.libraryId ? "💾 Save linked card now" : "💾 Save & link to card library";
  const pilotUser = getCurrentAuthUser();
  const recoveryTests = _csIndexRecoveryPilotEnabled() && pilotUser?.role === "admin" && pilotUser?.teamId === "recovery-test-team"
    ? `<button data-action="testCallSheetIndexCardRecovery" data-arg="after-apply">🧪 Test post-apply conflict</button><button data-action="testCallSheetIndexCardRecovery" data-arg="after-publish">🧪 Test interrupted publish</button>` : "";
  const diagnostic = _csIndexRecoveryPilotEnabled() ? `<button data-action="testCallSheetIndexCardRevision">🧪 Test stale revision (read-only)</button>${recoveryTests}` : "";
  const moreMenu = `<div class="tool-menu cs-index-main-more-menu" data-action="removeParentOpen"><button data-action="saveCallSheetIndexCardToLibrary">${saveLabel}</button><button data-action="openCallSheetIndexCardLibrary">🗃️ Open card library</button><button data-action="renameCallSheetIndexCard">✏️ Rename card</button><button data-action="recoverCallSheetIndexCard">${_csIndexRecoveryPilotEnabled() ? "☁️ Test cloud recovery" : "☁️ Cloud recovery paused"}</button>${diagnostic}<button data-action="toggleCallSheetIndexCardHeader">${card.hideHeader ? "Show title band" : "Hide title band"}</button><button data-action="removeEmptyCallSheetIndexBuckets">Remove empty</button><button class="tool-menu-danger" data-action="deleteCallSheetIndexCard">🗑️ Delete card</button></div>`;
  return `<div class="cs-index-main-tabs" aria-label="Index cards">${cards.map((item, index) => `<button class="btn btn-sm ${item.id === card.id ? "btn-primary" : "btn-outline"}" data-action="selectCallSheetIndexCard" data-arg="${escapeAttr(item.id)}" title="${escapeAttr(item.name || `Card ${index + 1}`)}">${escapeHtml(item.name || `Card ${index + 1}`)}</button>`).join("")}</div><div class="cs-index-main-sides" aria-label="Card side"><span class="cs-index-side-label">Side</span><button class="btn btn-sm ${_csIndexSide === "front" ? "btn-primary" : "btn-outline"}" data-action="setCallSheetIndexCardSide" data-arg="front">Front</button><button class="btn btn-sm ${_csIndexSide === "back" ? "btn-primary" : "btn-outline"}" data-action="setCallSheetIndexCardSide" data-arg="back">Back</button><div class="tool-menu-wrap cs-index-main-more"><button class="cs-index-main-more-trigger" type="button" data-action="toggleParentOpen" title="More card actions" aria-label="More card actions" aria-expanded="false">⋯</button>${moreMenu}</div></div>`;
}

function renderCallSheetIndexCardPage() {
  const cards = _csCards(); const card = _csActiveCard();
  if (!card) return `<section class="cs-index-main-empty"><h3>🗂️ Call Sheet Index Cards</h3><p>Build a compact, printable view from the same situations and calls already on your Call Sheet.</p><button class="btn btn-primary" data-action="newCallSheetIndexCard">＋ Create first card</button></section>`;
  requestAnimationFrame(() => {
    _csBindIndexBucketDragAndDrop();
    _csBindIndexPlayDragAndDrop();
    _csUpdateIndexCardFitStatus();
  });
  return `<section class="cs-index-main"><div id="csIndexCardFitStatus" class="cs-index-fit-status" role="status" aria-live="polite">4 × 6 print area</div><div class="cs-index-editor-stage">${_csCardMarkup(card, _csIndexSide, true)}<button class="btn btn-outline cs-index-add" data-action="addCallSheetIndexCardBucket">＋ Add situation</button></div></section>`;
}
// This toolbar is rebuilt by every Call Sheet render, so its event guard must
// be installed once at script load rather than attached to a rendered element.
document.addEventListener("click", (event) => {
  const trigger = event.target instanceof Element
    ? event.target.closest("#csIndexToolbarContext .cs-index-main-more-trigger")
    : null;
  if (!trigger) return;
  // Consume in capture phase: otherwise the later global menu router can
  // immediately apply a second toggle and leave the menu visually closed.
  event.preventDefault();
  event.stopImmediatePropagation();
  const wrap = trigger.closest(".tool-menu-wrap");
  if (!wrap) return;
  const willOpen = !wrap.classList.contains("open");
  if (typeof _closeAllOpenMenus === "function") _closeAllOpenMenus(wrap);
  wrap.classList.toggle("open", willOpen);
  trigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
}, true);
function selectCallSheetIndexCard(id) { _csIndexCardId = String(id || ""); renderCallSheet(); }
function setCallSheetIndexCardSide(side) { _csIndexSide = side === "back" ? "back" : "front"; renderCallSheet(); }
function setCallSheetIndexCardTitle(name) { const card = _csActiveCard(); if (!card) return; card.name = String(name || "").trim() || "Game Day Call Card"; _csPersistCards(); }
function toggleCallSheetIndexCardHeader() { const card = _csActiveCard(); if (!card) return; card.hideHeader = !card.hideHeader; _csPersistCards(); }
function addCallSheetIndexCardBucket() { return _csAddBucket(); }
function changeCallSheetIndexCardSource(id) { return _csChangeSource(id); }
function removeCallSheetIndexCardBucket(id) { const card = _csActiveCard(); if (!card) return; card[_csIndexSide] = card[_csIndexSide].filter((item) => item.id !== id); _csPersistCards(); }
async function newCallSheetIndexCard() {
  const generation = _csAuthGeneration;
  const cards = JSON.stringify(_csCards());
  const name = await showPrompt("Card name:", `Game Day Call Card ${_csCards().length + 1}`, { title: "New index card", icon: "🗂️" });
  if (!name?.trim()) return;
  if (generation !== _csAuthGeneration || cards !== JSON.stringify(_csCards())) {
    showToast("The Index Cards changed. Try creating the card again.", { type: "warning" });
    return;
  }
  const card = _csNewCard(name.trim());
  callSheetSettings.indexCards.push(card);
  _csIndexCardId = card.id;
  _csPersistCards();
}
async function renameCallSheetIndexCard() {
  const card = _csActiveCard();
  if (!card) return;
  const context = _csIndexEditContext();
  const name = await showPrompt("Card name:", card.name || "Game Day Call Card", { title: "Rename index card", icon: "✏️" });
  if (!name?.trim()) return;
  if (!_csIndexEditIsCurrent(context)) return;
  card.name = name.trim();
  _csPersistCards();
}
async function deleteCallSheetIndexCard() {
  const card = _csActiveCard();
  if (!card) return;
  const context = _csIndexEditContext();
  const ok = await showConfirm(`Delete “${card.name || "this Index Card"}”? Its Call Sheet plays will stay untouched.`, { title: "Delete index card", icon: "🗑️", confirmText: "Delete" });
  if (!ok) return;
  if (!_csIndexEditIsCurrent(context)) return;
  callSheetSettings.indexCards = _csCards().filter((item) => item.id !== card.id);
  _csIndexCardId = callSheetSettings.indexCards[0]?.id || "";
  _csIndexSide = "front";
  _csPersistCards({ syncLibrary: false });
}
function _csIndexRecoveryPilotEnabled(origin = window.location.origin) {
  return origin === "https://bcoffense-recovery-test.pages.dev";
}

function recoverCallSheetIndexCard() {
  if (_csIndexRecoveryPilotEnabled()) return _csRecoverCallSheetIndexCardProtected();
  showToast("Cloud Index Card recovery is temporarily paused to protect newer work. Your saved cards and Call Sheet have not been changed.", { type: "warning", duration: 7000 });
}

async function testCallSheetIndexCardRevision() {
  if (!_csIndexRecoveryPilotEnabled()) {
    showToast("The read-only revision test is available only in the recovery pilot.", { type: "warning" });
    return;
  }
  const card = _csActiveCard();
  if (!card || _csIndexRecoverySearchInFlight) return;
  const user = getCurrentAuthUser();
  const teamId = String(user?.teamId || "").trim();
  const actor = String(user?.d1UserId || user?.username || "").trim();
  const session = String(user?.loginAt || user?.expiresAt || "").trim();
  if (user?.role !== "admin" || !teamId || !actor) {
    showToast("Sign in as an administrator to test Index Card history.", { type: "warning" });
    return;
  }
  const generation = _csAuthGeneration;
  const assertCurrent = () => {
    const currentUser = getCurrentAuthUser();
    if (generation !== _csAuthGeneration || _csActiveCard() !== card ||
        currentUser?.role !== "admin" ||
        String(currentUser?.teamId || "").trim() !== teamId ||
        String(currentUser?.d1UserId || currentUser?.username || "").trim() !== actor ||
        String(currentUser?.loginAt || currentUser?.expiresAt || "").trim() !== session) {
      throw new Error("The card or staff session changed. Run the revision test again.");
    }
  };
  _csIndexRecoverySearchInFlight = true;
  try {
    const url = `/admin/callsheet-index-card-recovery?cardId=${encodeURIComponent(card.id)}`;
    const headers = { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor };
    const read = async (target) => {
      const response = await fetch(target, { credentials: "same-origin", headers });
      const body = await response.json();
      assertCurrent();
      return { response, body };
    };
    const history = await read(url);
    if (!history.response.ok || !history.body?.ok) throw new Error(history.body?.error || "Cloud history could not be searched.");
    const current = history.body.workspaceRevision;
    const revisionPattern = /^[a-f0-9]{64}$/i;
    const source = Array.isArray(history.body.candidates) && history.body.candidates.find((item) =>
      revisionPattern.test(item?.sourceRevision || "") && item.sourceRevision !== current);
    if (!revisionPattern.test(current || "") || !source) throw new Error("A current revision and an older card copy are required for this test.");
    const selectedUrl = `${url}&sourceRevision=${encodeURIComponent(source.sourceRevision)}`;
    const control = await read(`${selectedUrl}&expectedRevision=${encodeURIComponent(current)}`);
    if (!control.response.ok || !control.body?.ok || control.body.workspaceRevision !== current ||
        String(control.body.card?.id || "") !== String(card.id) ||
        !Array.isArray(control.body.card?.front) || !Array.isArray(control.body.card?.back)) {
      throw new Error(control.body?.error || "The current-revision control failed.");
    }
    const stale = await read(`${selectedUrl}&expectedRevision=${encodeURIComponent(source.sourceRevision)}`);
    if (stale.response.status !== 409 || stale.body?.ok !== false ||
        stale.body?.error !== "The team workspace changed. Search cloud history again.") {
      throw new Error(`The stale-revision check returned an unexpected response (HTTP ${stale.response.status}). No card was restored.`);
    }
    const after = await read(url);
    if (!after.response.ok || !after.body?.ok || after.body.workspaceRevision !== current) {
      throw new Error("The workspace changed during the test. Run it again.");
    }
    await showModal("The server accepted the current revision and rejected the older revision with HTTP 409. No card was restored.", { title: "Read-only revision test passed", icon: "🧪" });
  } catch (error) {
    showToast(error?.message || "The read-only revision test failed.", { type: "error", duration: 7000 });
  } finally {
    _csIndexRecoverySearchInFlight = false;
  }
}

async function testCallSheetIndexCardRecovery(mode) {
  const user = getCurrentAuthUser();
  if (!_csIndexRecoveryPilotEnabled() || user?.role !== "admin" ||
      user?.teamId !== "recovery-test-team" || !["after-apply", "after-publish"].includes(mode)) {
    showToast("This recovery test is available only to the isolated pilot administrator.", { type: "warning" });
    return;
  }
  const card = _csActiveCard();
  if (!card) {
    showToast("Select a pilot Index Card before starting the test.", { type: "warning" });
    return;
  }
  const generation = _csAuthGeneration;
  const actor = String(user.d1UserId || user.username || "");
  const session = String(user.loginAt || user.expiresAt || "");
  const confirmed = await showConfirm(
    mode === "after-apply"
      ? "This test will restore a selected historical card locally and pause before team publication. A second pilot browser must then publish a synthetic change."
      : "This test will restore and publish a selected historical card, then pause before local acknowledgement so you can test interruption.",
    { title: "Isolated recovery test", icon: "🧪", confirmText: "Continue to history" },
  );
  if (!confirmed) return;
  const currentUser = getCurrentAuthUser();
  if (generation !== _csAuthGeneration || _csActiveCard() !== card ||
      currentUser?.role !== "admin" || currentUser?.teamId !== "recovery-test-team" ||
      String(currentUser?.d1UserId || currentUser?.username || "") !== actor ||
      String(currentUser?.loginAt || currentUser?.expiresAt || "") !== session) {
    showToast("The card or staff session changed. Start the pilot test again.", { type: "warning" });
    return;
  }
  return _csRecoverCallSheetIndexCardProtected(mode);
}

async function _csRecoverCallSheetIndexCardProtected(pilotMode = "") {
  const card = _csActiveCard();
  if (!card || _csIndexRecoverySearchInFlight) return;
  const user = getCurrentAuthUser();
  const teamId = String(user?.teamId || "").trim();
  const actor = String(user?.d1UserId || user?.username || "").trim();
  const session = String(user?.loginAt || user?.expiresAt || "").trim();
  if (user?.role !== "admin" || !teamId || !actor) {
    showToast("Sign in as an administrator to search Index Card history.", { type: "warning" });
    return;
  }
  const generation = _csAuthGeneration;
  const settingsState = JSON.stringify(callSheetSettings);
  const libraryState = JSON.stringify(_csIndexCardLibrary());
  const side = _csIndexSide;
  const assertCurrent = () => {
    const currentUser = getCurrentAuthUser();
    if (generation !== _csAuthGeneration || _csActiveCard() !== card ||
        side !== _csIndexSide || settingsState !== JSON.stringify(callSheetSettings) ||
        libraryState !== JSON.stringify(_csIndexCardLibrary()) || currentUser?.role !== "admin" ||
        String(currentUser?.teamId || "").trim() !== teamId ||
        String(currentUser?.d1UserId || currentUser?.username || "").trim() !== actor ||
        String(currentUser?.loginAt || currentUser?.expiresAt || "").trim() !== session) {
      throw new Error("The Index Card changed. Review it and search cloud history again.");
    }
  };
  _csIndexRecoverySearchInFlight = true;
  try {
    const url = `/admin/callsheet-index-card-recovery?cardId=${encodeURIComponent(card.id)}`;
    const headers = { Accept: "application/json", "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": actor };
    const response = await fetch(url, { credentials: "same-origin", headers });
    const result = await response.json();
    assertCurrent();
    if (!response.ok || !result?.ok) throw new Error(result?.error || "Cloud history could not be searched.");
    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    if (!candidates.length) {
      showToast("No older cloud copy of this Index Card was found.", { type: "info" });
      return;
    }
    const selected = await showListPicker("Choose an older configuration for this Index Card.", candidates.map((item) => ({
      value: item.sourceRevision,
      label: `${new Date(Number(item.historicalRevisionAt || 0) * 1000).toLocaleString()} — Front ${item.frontBuckets}, Back ${item.backBuckets}`,
    })), { title: "Cloud Index Card History", icon: "☁️" });
    if (!selected) return;
    assertCurrent();
    const confirmed = await showConfirm("Restore this card's saved configuration? It will be saved on this device and published only if the team workspace has not changed. Conflicts are held for review.", { title: "Recover Index Card", icon: "🛟", confirmText: "Restore card" });
    if (!confirmed) return;
    assertCurrent();
    const previewResponse = await fetch(`${url}&sourceRevision=${encodeURIComponent(selected)}&expectedRevision=${encodeURIComponent(result.workspaceRevision)}`, { credentials: "same-origin", headers });
    const preview = await previewResponse.json();
    assertCurrent();
    if (!previewResponse.ok || !preview?.ok) throw new Error(preview?.error || "The selected cloud card could not be read.");
    if (preview.workspaceRevision !== result.workspaceRevision || String(preview.card?.id || "") !== String(card.id) ||
        !Array.isArray(preview.card?.front) || !Array.isArray(preview.card?.back)) {
      throw new Error("The selected cloud card could not be verified. No card was changed.");
    }
    let cardChanged = false;
    await window.workspaceSync.protectedIndexCardRecovery(result.workspaceRevision, () => {
      assertCurrent();
      const restored = safeDeepClone(preview.card);
      if (card.libraryId) {
        restored.libraryId = card.libraryId;
        restored.libraryName = card.libraryName;
      } else {
        delete restored.libraryId;
        delete restored.libraryName;
      }
      const changed = JSON.stringify(restored) !== JSON.stringify(card);
      if (!changed) {
        return {
          changed: false,
          isCurrent: () => generation === _csAuthGeneration && _csActiveCard() === card &&
            side === _csIndexSide && settingsState === JSON.stringify(callSheetSettings) &&
            libraryState === JSON.stringify(_csIndexCardLibrary()),
        };
      }
      cardChanged = true;
      const index = _csCards().indexOf(card);
      if (index < 0) throw new Error("The Index Card changed. Search cloud history again.");
      callSheetSettings.indexCards[index] = restored;
      _csPersistCards();
      const appliedState = JSON.stringify(callSheetSettings);
      const appliedLibraryState = JSON.stringify(_csIndexCardLibrary());
      return {
        changed,
        isCurrent: () => generation === _csAuthGeneration && _csActiveCard() === restored &&
          side === _csIndexSide && appliedState === JSON.stringify(callSheetSettings) &&
          appliedLibraryState === JSON.stringify(_csIndexCardLibrary()),
      };
    }, pilotMode);
    if (!hasUnsavedCallSheetWrites()) showToast(cardChanged
      ? "Index Card recovered on this device. Team publication will check for conflicts."
      : "This Index Card already matches the selected cloud copy.", { type: "success", duration: 5000 });
  } catch (error) {
    if (error?.code === "BC_INDEX_CARD_RECOVERY_REVIEW") {
      showToast(error.message, { type: "warning", persistent: true, actionLabel: "Review local work", action: "reviewLocalSeasonWork" });
    } else {
      showToast(error?.message || "The Index Card could not be recovered.", { type: "error", duration: 6000 });
    }
  } finally {
    _csIndexRecoverySearchInFlight = false;
  }
}
function moveCallSheetIndexBucket(arg) {
  const [id, rawDirection] = String(arg || "").split("|");
  const items = _csActiveCard()?.[_csIndexSide];
  const index = Array.isArray(items) ? items.findIndex((item) => item.id === id) : -1;
  const next = index + Number(rawDirection);
  if (index < 0 || !Number.isInteger(next) || next < 0 || next >= items.length) return;
  [items[index], items[next]] = [items[next], items[index]];
  _csPersistCards();
}
function copyCallSheetIndexBucketToOtherSide(id) {
  const card = _csActiveCard();
  const bucket = _csIndexBucketFromArg(id);
  if (!card || !bucket) return;
  const otherSide = _csIndexSide === "front" ? "back" : "front";
  card[otherSide].push({ ...JSON.parse(JSON.stringify(bucket)), id: `bucket-${Date.now()}-${Math.random().toString(36).slice(2, 5)}` });
  _csPersistCards();
}
function clearCallSheetIndexCardBucket(id) {
  const bucket = _csIndexBucketFromArg(id);
  if (!bucket) return;
  bucket.playKeys = [];
  bucket.excludedPlayKeys = [];
  bucket.family = {};
  _csPersistCards();
}
function removeEmptyCallSheetIndexBuckets() {
  const card = _csActiveCard();
  if (!card) return;
  const before = card[_csIndexSide].length;
  card[_csIndexSide] = card[_csIndexSide].filter((bucket) => _csBucketRows(bucket).length > 0);
  if (card[_csIndexSide].length !== before) _csPersistCards();
  else showToast("There are no empty situations on this side.", { type: "info" });
}
async function setCallSheetIndexBucketColor(id) {
  const bucket = _csIndexBucketFromArg(id);
  if (!bucket) return;
  const context = _csIndexEditContext();
  const palette = [
    ["", "Auto — linked Call Sheet category"],
    ["#173768", "Navy"], ["#4b5563", "Slate"], ["#6c757d", "Gray"],
    ["#dc3545", "Call Sheet Red"], ["#ffc107", "Call Sheet Yellow"], ["#fd7e14", "Call Sheet Orange"],
    ["#28a745", "Call Sheet Green"], ["#007bff", "Call Sheet Blue"], ["#6f42c1", "Call Sheet Purple"], ["#17a2b8", "Call Sheet Teal"],
    ["#c92e62", "Magenta"], ["#176eaa", "Royal Blue"], ["#168a52", "Deep Green"],
    ["#d39b18", "Gold"], ["#dc6114", "Burnt Orange"], ["#6a3db2", "Violet"],
    ["#7c3aed", "Game Plan Quick"], ["#db2777", "Game Plan Play Action"],
    ["#16a34a", "Game Plan RPO"], ["#65a30d", "Game Plan Run Option"],
    ["#0891b2", "Game Plan Screen"], ["#9333ea", "Game Plan Movement"],
    ["#2563eb", "Game Plan Pass"], ["#d97706", "Game Plan Run"],
  ];
  const color = await showListPicker("Choose the situation header color for this Index Card only.", palette.map(([value, label]) => ({ value, label })), { title: "Situation color", icon: "🎨" });
  if (color === null) return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (color) bucket.color = color;
  else delete bucket.color;
  _csPersistCards();
}
async function manageCallSheetIndexCardBucket(id) {
  const bucket = _csIndexBucketFromArg(id);
  const card = _csActiveCard();
  if (!bucket || !card) return;
  const context = _csIndexEditContext();
  const buckets = Array.isArray(card[_csIndexSide]) ? card[_csIndexSide] : [];
  const bucketIndex = buckets.findIndex((item) => item.id === bucket.id);
  const action = await showChoice(`Manage <strong>${escapeHtml(bucket.label)}</strong>. Calls remain linked to the live Call Sheet.`, {
    title: "Manage situation", icon: "🗂️", choices: [
      ...(bucketIndex > 0 ? [{ value: "move-up", label: "Move situation up", icon: "↑" }] : []),
      ...(bucketIndex >= 0 && bucketIndex < buckets.length - 1 ? [{ value: "move-down", label: "Move situation down", icon: "↓" }] : []),
      { value: "rename", label: "Rename situation", icon: "✏️" },
      { value: "source", label: bucket.categoryId ? "Change Call Sheet source" : "Choose Call Sheet source", icon: "↻" },
      { value: "add-divider", label: "Add divider", icon: "—" },
      { value: "add-writein", label: "Add write-in row", icon: "✎" },
      { value: "color", label: "Change header color", icon: "🎨" },
      { value: "sequence", label: bucket.showSequenceNumbers ? "Turn sequence numbers off" : "Turn sequence numbers on", icon: "#" },
      { value: "balance", label: "Place in shortest column automatically", icon: "↕" },
      { value: "left-column", label: "Place in left column", icon: "←" },
      { value: "right-column", label: "Place in right column", icon: "→" },
      { value: "expand-row", label: "Expand into the next row", icon: "↕" },
      { value: "fill-column", label: "Fill remaining column height", icon: "⇳" },
      { value: "natural-height", label: "Use natural bucket height", icon: "↥" },
      { value: "other-side", label: `Move to ${_csIndexSide === "front" ? "Back" : "Front"}`, icon: "↔" },
      { value: "copy-other-side", label: `Copy to ${_csIndexSide === "front" ? "Back" : "Front"}`, icon: "⧉" },
      { value: "clear", label: "Clear calls from this card bucket", icon: "⌫" },
      { value: "delete", label: "Remove from card", icon: "🗑️" },
      { value: "cancel", label: "Cancel" },
    ],
  });
  if (!action || action === "cancel") return;
  if (!_csIndexEditIsCurrent(context)) return;
  if (action === "move-up") {
    moveCallSheetIndexBucket(`${id}|-1`);
  } else if (action === "move-down") {
    moveCallSheetIndexBucket(`${id}|1`);
  } else if (action === "rename") {
    const name = await showPrompt("Situation label:", bucket.label || _csName(bucket.categoryId), { title: "Rename situation", icon: "✏️" });
    if (name?.trim() && _csIndexEditIsCurrent(context)) { bucket.label = name.trim(); _csPersistCards(); }
  } else if (action === "source") {
    await _csChangeSource(id);
  } else if (action === "add-divider" || action === "add-writein") {
    await addCallSheetIndexManualRow(`${id}|${action === "add-divider" ? "divider" : "writein"}`);
  } else if (action === "color") {
    await setCallSheetIndexBucketColor(id);
  } else if (action === "sequence") {
    toggleCallSheetIndexSequenceNumbers(id);
  } else if (action === "balance") {
    delete bucket.printColumn;
    _csPersistCards();
  } else if (action === "left-column" || action === "right-column") {
    bucket.printColumn = action === "left-column" ? "left" : "right";
    _csPersistCards();
  } else if (action === "expand-row") {
    bucket.printHeight = "row";
    _csPersistCards();
  } else if (action === "fill-column") {
    bucket.printHeight = "fill";
    _csPersistCards();
  } else if (action === "natural-height") {
    delete bucket.printHeight;
    _csPersistCards();
  } else if (action === "other-side") {
    card[_csIndexSide] = card[_csIndexSide].filter((item) => item.id !== id);
    const otherSide = _csIndexSide === "front" ? "back" : "front";
    card[otherSide].push(bucket);
    _csPersistCards();
  } else if (action === "copy-other-side") {
    copyCallSheetIndexBucketToOtherSide(id);
  } else if (action === "clear") {
    clearCallSheetIndexCardBucket(id);
  } else if (action === "delete") {
    removeCallSheetIndexCardBucket(id);
  }
}
