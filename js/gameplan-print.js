/* =========================================================================
   Game Plan — print modal + print render
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

/* -------------------------------------------------------------------------
   Print
   ------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------
   Print View
   ------------------------------------------------------------------------- */

let _gpPrintOptions = {
  preset: "",
  paperSize: "letter",
  orientation: "portrait",
  columns: 2,
  onePage: false,
  showHash: true,
  showNotes: true,
  showProgress: true,
  showMeta: true,
  showHolding: false,
  showEmpty: false,
  bucketPerPage: false,
  showPageNumbers: true,
  showFooter: true,
  showDetail: false,
  showOneWord: false,
  playerHandout: false,
  showWristbandNumber: true,
  jvOnly: false,
  imageAppendix: false,
  useCurrentFilters: false,
  personnelFilter: "",
  sortMode: "perBox", // primary tier; "perBox" honors each box's own setting
  sortMode2: "",       // secondary tier (ignored when sortMode is perBox)
  sortMode3: "",       // tertiary tier (ignored when sortMode is perBox)
};
let _gpPrintPending = false;
const GP_ONE_PAGE_MARGIN = { topBottom: 0.28, sides: 0.3 };

// Smart preset: portrait, 2-col, no bucket splits, single-line plays.
function _gpApplySmartPrintDefaults() {
  _gpPrintOptions = {
    ..._gpPrintOptions,
    preset: "smart",
    paperSize: "letter",
    orientation: "portrait",
    columns: 2,
    onePage: false,
    showMeta: true,
    showHash: true,
    showProgress: true,
    showNotes: false,
    showHolding: false,
    showEmpty: false,
    bucketPerPage: false,
    showPageNumbers: true,
    showFooter: true,
    showDetail: false,
    showOneWord: false,
    playerHandout: false,
    showWristbandNumber: true,
    useCurrentFilters: _gpPrintOptions.useCurrentFilters,
  };
}

function _gpApplySevenOnSevenPrintDefaults() {
  _gpPrintOptions = {
    ..._gpPrintOptions,
    preset: "sevenOnSeven",
    paperSize: "letter",
    orientation: "landscape",
    columns: 4,
    onePage: true,
    showMeta: false,
    showHash: false,
    showProgress: true,
    showNotes: false,
    showHolding: false,
    showEmpty: true,
    bucketPerPage: false,
    showPageNumbers: false,
    showFooter: false,
    showDetail: false,
    showOneWord: true,
    playerHandout: false,
    showWristbandNumber: true,
    jvOnly: false,
    imageAppendix: false,
    useCurrentFilters: false,
    personnelFilter: "",
    sortMode: "manual",
    sortMode2: "",
    sortMode3: "",
  };
}

function _gpGetPrintPersonnelChoices(board = null) {
  const sourceBoard = board || _gpEnsureBoard();
  const values = new Set();
  Object.values(sourceBoard.assignments || {}).forEach((list) => {
    (list || []).forEach((play) => {
      const personnel = String(_gpPrintDisplayPlay(play)?.personnel || "").trim();
      if (personnel) values.add(personnel);
    });
  });
  const activePersonnel = typeof _gpFilterValueList === "function"
    ? _gpFilterValueList(_gpFilters?.personnel)
    : [String(_gpFilters?.personnel || "").trim()].filter(Boolean);
  activePersonnel.forEach((value) => values.add(value));
  return [...values].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true }),
  );
}

function _gpGetModalPrintPersonnelFilter(options = _gpPrintOptions) {
  const activePersonnel = typeof _gpFilterValueList === "function"
    ? _gpFilterValueList(_gpFilters?.personnel)
    : [String(_gpFilters?.personnel || "").trim()].filter(Boolean);
  if (activePersonnel.length === 1) return activePersonnel[0];
  if (activePersonnel.length > 1) return "";
  return String(options.personnelFilter || "").trim();
}

function _gpGetPrintPersonnelFilter() {
  return String(_gpPrintOptions.personnelFilter || "").trim();
}

function _gpHasPrintableCurrentFilters() {
  return Boolean(
    _gpPrintOptions.useCurrentFilters &&
    typeof _gpHasActivePlayFilters === "function" &&
    _gpHasActivePlayFilters({
      includeHideAssigned: false,
      includeBoxToggle: false,
    })
  );
}

function _gpGetModalUseCurrentFilters(options = _gpPrintOptions) {
  return Boolean(
    options.useCurrentFilters ||
    (typeof _gpShouldFilterBoxes === "function" && _gpShouldFilterBoxes())
  );
}

function _gpMatchesPrintFilters(play, board) {
  const o = _gpPrintOptions;
  const displayPlay = _gpPrintDisplayPlay(play);
  if (!_gpPlayAllowedOnBoard(play, board)) return false;
  if (
    _gpHasPrintableCurrentFilters() &&
    typeof _gpPlayMatchesCurrentFilters === "function" &&
    !_gpPlayMatchesCurrentFilters(play, board, { includeHideAssigned: false })
  ) {
    return false;
  }
  if (o.jvOnly && !(typeof _gpHasFlag === "function" && _gpHasFlag(play, "jv"))) {
    return false;
  }
  const personnelFilter = _gpGetPrintPersonnelFilter();
  if (personnelFilter && String(displayPlay?.personnel || "").trim() !== personnelFilter) {
    return false;
  }
  return true;
}

// A board assignment can select an approved personnel variant or carry a
// Game Plan-only personnel note. Resolve both at print time without changing
// the canonical play or leaking the board-only note into other workspaces.
function _gpPrintDisplayPlay(play) {
  if (!play || typeof play !== "object") return play || {};
  const display = _gpBoxDisplayPlay(play);
  const customPersonnel = String(play.gamePlanPersonnelOverride || "").trim();
  return customPersonnel ? { ...display, gamePlanPersonnelOverride: customPersonnel } : display;
}

function _gpPrintBoxList(board, boxId) {
  return ((board.assignments && board.assignments[boxId]) || [])
    .filter((play) => _gpMatchesPrintFilters(play, board));
}

function _gpPrintAssignedSigs(board, boxes = null) {
  const set = new Set();
  const boxIds = Array.isArray(boxes)
    ? boxes.map((box) => box.id)
    : Object.keys(board.assignments || {});
  boxIds.forEach((boxId) => {
    _gpPrintBoxList(board, boxId).forEach((play) => set.add(_gpPlaySignature(play)));
  });
  return set;
}

function _gpCurrentPrintOpener(trigger) {
  if (trigger?.isConnected) return trigger;
  return trigger?.id ? document.getElementById(trigger.id) : null;
}

async function openGamePlanPrintModal() {
  if (_gpPrintPending) return false;
  // Do not let a closing dialog's IDs shadow the new dialog's form labels.
  document.querySelector('.gp-print-modal-overlay[data-layer-open="false"]')?.remove();
  const board = _gpEnsureBoard();
  if (
    board.printPreset === "sevenOnSeven" &&
    _gpPrintOptions.preset !== "sevenOnSeven" &&
    _gpPrintOptions.preset !== "custom"
  ) {
    _gpApplySevenOnSevenPrintDefaults();
  }
  const o = _gpPrintOptions;
  const personnelChoices = _gpGetPrintPersonnelChoices(board);
  const selectedPersonnelFilter = _gpGetModalPrintPersonnelFilter(o);
  const useCurrentFilters = _gpGetModalUseCurrentFilters(o);
  if (selectedPersonnelFilter && !personnelChoices.includes(selectedPersonnelFilter)) {
    personnelChoices.push(selectedPersonnelFilter);
    personnelChoices.sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true }),
    );
  }
  return new Promise((resolve) => {
    const returnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : document.querySelector("#gameplan.active #gpBoardActions");
    const overlay = document.createElement("div");
    overlay.id = "gpPrintModalOverlay";
    overlay.className = "custom-modal-overlay gp-print-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal gp-print-modal" role="dialog" aria-modal="true" aria-labelledby="gpPrintTitle">
        <div class="custom-modal-header gp-print-modal-header">
          <span class="custom-modal-icon">🖨️</span>
          <h3 class="custom-modal-title" id="gpPrintTitle">Print Game Plan Board</h3>
          <button type="button" class="btn btn-ghost gp-print-close" id="gpPrintClose" aria-label="Close Game Plan print options" title="Close">×</button>
        </div>
        <div class="custom-modal-body gp-print-modal-body">
          <div class="gp-print-form">
            <div class="gp-print-row">
              <label for="gpPrintPaper">Paper</label>
              <select id="gpPrintPaper" aria-describedby="gpPrintPaperHint">
                <option value="letter" ${o.paperSize === "letter" ? "selected" : ""}>Letter (8.5×11)</option>
                <option value="legal" ${o.paperSize === "legal" ? "selected" : ""}>Legal (8.5×14)</option>
                <option value="tabloid" ${o.paperSize === "tabloid" ? "selected" : ""}>Tabloid (11×17)</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="gpPrintOrientation">Orientation</label>
              <select id="gpPrintOrientation" aria-describedby="gpPrintPaperHint">
                <option value="portrait" ${o.orientation === "portrait" ? "selected" : ""}>Portrait</option>
                <option value="landscape" ${o.orientation === "landscape" ? "selected" : ""}>Landscape</option>
              </select>
            </div>
            <p id="gpPrintPaperHint" class="text-sm text-muted">Match the paper size and orientation in the system print dialog.</p>
            <div class="gp-print-row">
              <label for="gpPrintColumns">Columns</label>
              <select id="gpPrintColumns">
                <option value="2" ${o.columns === 2 ? "selected" : ""}>2</option>
                <option value="3" ${o.columns === 3 ? "selected" : ""}>3</option>
                <option value="4" ${o.columns === 4 ? "selected" : ""}>4</option>
                <option value="5" ${o.columns === 5 ? "selected" : ""}>5</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="gpPrintPersonnelFilter">Personnel</label>
              <select id="gpPrintPersonnelFilter" title="Only include game plan plays from this personnel group">
                <option value="" ${selectedPersonnelFilter ? "" : "selected"}>All Personnel</option>
                ${personnelChoices.map((personnel) => `<option value="${escapeAttr(personnel)}" ${personnel === selectedPersonnelFilter ? "selected" : ""}>${escapeHtml(personnel)}</option>`).join("")}
              </select>
            </div>
            <div class="gp-print-row">
              <label for="gpPrintSort">Sort all buckets</label>
              <select id="gpPrintSort" title="Override per-box sort for printing">
                <option value="perBox" ${o.sortMode === "perBox" ? "selected" : ""}>Per-box (use each bucket's setting)</option>
                <option value="manual" ${o.sortMode === "manual" ? "selected" : ""}>Manual order</option>
                <option value="type" ${o.sortMode === "type" ? "selected" : ""}>Type</option>
                <option value="formation" ${o.sortMode === "formation" ? "selected" : ""}>Formation</option>
                <option value="personnel" ${o.sortMode === "personnel" ? "selected" : ""}>Personnel</option>
                <option value="basePlay" ${o.sortMode === "basePlay" ? "selected" : ""}>Base Play</option>
                <option value="hash" ${o.sortMode === "hash" ? "selected" : ""}>Hash (L/M/R)</option>
                <option value="down" ${o.sortMode === "down" ? "selected" : ""}>Down</option>
                <option value="distance" ${o.sortMode === "distance" ? "selected" : ""}>Distance</option>
                <option value="situation" ${o.sortMode === "situation" ? "selected" : ""}>Situation</option>
                <option value="field" ${o.sortMode === "field" ? "selected" : ""}>Field Position</option>
                <option value="play" ${o.sortMode === "play" ? "selected" : ""}>Play Name</option>
              </select>
            </div>
            <div class="gp-print-row" id="gpPrintSortTierRow">
              <label for="gpPrintSort2">Then by</label>
              <select id="gpPrintSort2" title="Secondary sort tier">
                <option value="" ${!o.sortMode2 ? "selected" : ""}>— none —</option>
                <option value="type" ${o.sortMode2 === "type" ? "selected" : ""}>Type</option>
                <option value="formation" ${o.sortMode2 === "formation" ? "selected" : ""}>Formation</option>
                <option value="personnel" ${o.sortMode2 === "personnel" ? "selected" : ""}>Personnel</option>
                <option value="basePlay" ${o.sortMode2 === "basePlay" ? "selected" : ""}>Base Play</option>
                <option value="hash" ${o.sortMode2 === "hash" ? "selected" : ""}>Hash (L/M/R)</option>
                <option value="down" ${o.sortMode2 === "down" ? "selected" : ""}>Down</option>
                <option value="distance" ${o.sortMode2 === "distance" ? "selected" : ""}>Distance</option>
                <option value="situation" ${o.sortMode2 === "situation" ? "selected" : ""}>Situation</option>
                <option value="field" ${o.sortMode2 === "field" ? "selected" : ""}>Field Position</option>
                <option value="play" ${o.sortMode2 === "play" ? "selected" : ""}>Play Name</option>
              </select>
              <label class="sr-only" for="gpPrintSort3">Then by (third)</label>
              <select id="gpPrintSort3" title="Tertiary sort tier">
                <option value="" ${!o.sortMode3 ? "selected" : ""}>— none —</option>
                <option value="type" ${o.sortMode3 === "type" ? "selected" : ""}>Type</option>
                <option value="formation" ${o.sortMode3 === "formation" ? "selected" : ""}>Formation</option>
                <option value="personnel" ${o.sortMode3 === "personnel" ? "selected" : ""}>Personnel</option>
                <option value="basePlay" ${o.sortMode3 === "basePlay" ? "selected" : ""}>Base Play</option>
                <option value="hash" ${o.sortMode3 === "hash" ? "selected" : ""}>Hash (L/M/R)</option>
                <option value="down" ${o.sortMode3 === "down" ? "selected" : ""}>Down</option>
                <option value="distance" ${o.sortMode3 === "distance" ? "selected" : ""}>Distance</option>
                <option value="situation" ${o.sortMode3 === "situation" ? "selected" : ""}>Situation</option>
                <option value="field" ${o.sortMode3 === "field" ? "selected" : ""}>Field Position</option>
                <option value="play" ${o.sortMode3 === "play" ? "selected" : ""}>Play Name</option>
              </select>
            </div>
            <div class="gp-print-row gp-print-toggles">
              <label><input type="checkbox" id="gpPrintMeta" ${o.showMeta ? "checked" : ""}> Show formation/personnel</label>
              <label><input type="checkbox" id="gpPrintHash" ${o.showHash ? "checked" : ""}> Show hash bar</label>
              <label><input type="checkbox" id="gpPrintProgress" ${o.showProgress ? "checked" : ""}> Show targets</label>
              <label><input type="checkbox" id="gpPrintNotes" ${o.showNotes ? "checked" : ""}> Show notes</label>
              <label><input type="checkbox" id="gpPrintHolding" ${o.showHolding ? "checked" : ""}> Include Holding box</label>
              <label><input type="checkbox" id="gpPrintEmpty" ${o.showEmpty ? "checked" : ""}> Include empty boxes</label>
              <label><input type="checkbox" id="gpPrintCurrentFilters" ${useCurrentFilters ? "checked" : ""}> Print current filtered bucket plays</label>
              <label><input type="checkbox" id="gpPrintWBNum" ${o.showWristbandNumber ? "checked" : ""}> Show wristband number (when loaded)</label>
              <label><input type="checkbox" id="gpPrintBucketPerPage" ${o.bucketPerPage ? "checked" : ""}> One bucket per page</label>
              <label><input type="checkbox" id="gpPrintOnePage" ${o.onePage ? "checked" : ""}> Fit the board on one page</label>
              <label><input type="checkbox" id="gpPrintPageNumbers" ${o.showPageNumbers ? "checked" : ""}> Page numbers</label>
              <label><input type="checkbox" id="gpPrintFooter" ${o.showFooter ? "checked" : ""}> Footer (team · opponent · date)</label>
              <label><input type="checkbox" id="gpPrintDetail" ${o.showDetail ? "checked" : ""}> Show bucket detail (touches, type, D&D)</label>
              <label><input type="checkbox" id="gpPrintOneWord" ${o.showOneWord ? "checked" : ""}> Show one-word tags in blue (PLAY NAME <span class="gp-print-modal-preview-oneword">(ONE WORD)</span>)</label>
              <label><input type="checkbox" id="gpPrintHandout" ${o.playerHandout ? "checked" : ""}> 👦 <strong>Player handout</strong> (key players · complements · hit chart · notes)</label>
              <label><input type="checkbox" id="gpPrintJvOnly" ${o.jvOnly ? "checked" : ""}> 🟡 <strong>JV only</strong> (only plays marked JV)</label>
              <label><input type="checkbox" id="gpPrintImgAppendix" ${o.imageAppendix ? "checked" : ""}> 🖼️ <strong>Image appendix</strong> (extra pages with attached play diagrams)</label>
            </div>
          </div>
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn custom-modal-btn custom-modal-cancel" id="gpPrintCancel">Cancel</button>
          <button class="btn btn-secondary custom-modal-btn" id="gpPrintSevenOnSeven" type="button" title="Letter landscape, compact tournament buckets, one page">🏈 7-on-7 preset</button>
          <button class="btn btn-secondary custom-modal-btn" id="gpPrintSmart" type="button" title="Reset to smart defaults: portrait, 2 columns, no bucket overflow">✨ Smart defaults</button>
          <button type="button" class="btn custom-modal-btn" id="gpPrintPreview">Preview</button>
          <button type="button" class="btn btn-primary custom-modal-btn" id="gpPrintConfirm">Print</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    // LayerManager places initial focus synchronously. The custom modal
    // animation uses visibility:hidden until `.visible` is present, so reveal
    // it before the manager resolves the explicit Close target.
    overlay.classList.add("visible");
    let closed = false;
    const close = (ok) => {
      if (closed) return;
      closed = true;
      const closedLayer = typeof closeLayer === "function" && closeLayer("gp-print-modal");
      if (!closedLayer || !returnFocus?.isConnected) focusLayerElement(_gpCurrentPrintOpener(returnFocus));
      overlay.classList.remove("visible");
      setTimeout(() => overlay.remove(), 200);
      resolve(ok);
    };
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        id: "gp-print-modal",
        exclusive: false,
        blocking: true,
        safeArea: true,
        scrollElement: overlay.querySelector(".gp-print-modal-body") || overlay.querySelector(".gp-print-modal") || overlay,
        initialFocus: overlay.querySelector("#gpPrintClose") || overlay.querySelector("#gpPrintCancel") || overlay.querySelector(".gp-print-modal") || overlay,
        onEscape: () => close(false),
        returnFocus,
      });
    } else if (typeof trapFocus === "function") {
      trapFocus(overlay);
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close(false);
        }
      });
    }
    overlay.querySelector("#gpPrintClose").addEventListener("click", () => close(false));
    overlay.querySelector("#gpPrintCancel").addEventListener("click", () => close(false));
    overlay.querySelector("#gpPrintSmart").addEventListener("click", () => {
      _gpApplySmartPrintDefaults();
      close(false);
      // Re-open the modal so the user sees the new values applied.
      setTimeout(() => openGamePlanPrintModal(), 50);
    });
    overlay.querySelector("#gpPrintSevenOnSeven").addEventListener("click", () => {
      _gpApplySevenOnSevenPrintDefaults();
      close(false);
      setTimeout(() => openGamePlanPrintModal(), 50);
    });
    // Show/hide tier row based on primary selection
    const tierRow = overlay.querySelector("#gpPrintSortTierRow");
    const primarySel = overlay.querySelector("#gpPrintSort");
    const syncTierVis = () => {
      const v = primarySel.value;
      tierRow.style.display = (v === "perBox" || v === "manual") ? "none" : "";
    };
    syncTierVis();
    primarySel.addEventListener("change", syncTierVis);
    const prepare = async (preview) => {
      if (closed || _gpPrintPending) return;
      const onePage = overlay.querySelector("#gpPrintOnePage").checked;
      _gpPrintOptions = {
        preset: "custom",
        paperSize: overlay.querySelector("#gpPrintPaper").value,
        orientation: overlay.querySelector("#gpPrintOrientation").value,
        columns: parseInt(overlay.querySelector("#gpPrintColumns").value, 10) || 3,
        onePage,
        personnelFilter: overlay.querySelector("#gpPrintPersonnelFilter").value || "",
        sortMode: overlay.querySelector("#gpPrintSort").value || "perBox",
        sortMode2: overlay.querySelector("#gpPrintSort2").value || "",
        sortMode3: overlay.querySelector("#gpPrintSort3").value || "",
        showMeta: overlay.querySelector("#gpPrintMeta").checked,
        showHash: overlay.querySelector("#gpPrintHash").checked,
        showProgress: overlay.querySelector("#gpPrintProgress").checked,
        showNotes: overlay.querySelector("#gpPrintNotes").checked,
        showHolding: overlay.querySelector("#gpPrintHolding").checked,
        showEmpty: overlay.querySelector("#gpPrintEmpty").checked,
        showWristbandNumber: overlay.querySelector("#gpPrintWBNum").checked,
        bucketPerPage:
          !onePage && overlay.querySelector("#gpPrintBucketPerPage").checked,
        showPageNumbers: overlay.querySelector("#gpPrintPageNumbers").checked,
        showFooter: overlay.querySelector("#gpPrintFooter").checked,
        showDetail: overlay.querySelector("#gpPrintDetail").checked,
        showOneWord: overlay.querySelector("#gpPrintOneWord").checked,
        playerHandout: overlay.querySelector("#gpPrintHandout").checked,
        jvOnly: overlay.querySelector("#gpPrintJvOnly").checked,
        imageAppendix:
          !onePage && overlay.querySelector("#gpPrintImgAppendix").checked,
        useCurrentFilters: overlay.querySelector("#gpPrintCurrentFilters").checked,
      };
      close(true);
      _gpPrintPending = true;
      try {
        if (await _gpRenderPrintViewAndPrint(returnFocus, preview)) return;
        _gpPrintPending = false;
        void openGamePlanPrintModal();
      } catch (error) {
        console.error("Game Plan print preparation failed", error);
        showToast("Could not prepare the Game Plan print job.", { type: "error" });
        _gpPrintPending = false;
      }
    };
    overlay.querySelector("#gpPrintConfirm").addEventListener("click", () => prepare(false));
    overlay.querySelector("#gpPrintPreview").addEventListener("click", () => prepare(true));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(false);
    });
  });
}

function _gpRenderPrintGrid(markup, options) {
  if (options.onePage || options.bucketPerPage) {
    return `<div class="gp-print-grid">${markup.join("")}</div>`;
  }

  // Use a table so the chosen columns also survive WebKit's native printing.
  const columns = "<col>".repeat(options.columns);
  let rows = "";
  for (let index = 0; index < markup.length; index += options.columns) {
    const cells = markup.slice(index, index + options.columns)
      .map((bucket) => `<td>${bucket}</td>`).join("");
    rows += `<tr>${cells}</tr>`;
  }
  return `<table class="gp-print-grid gp-print-column-table" role="presentation"><colgroup>${columns}</colgroup><tbody>${rows}</tbody></table>`;
}

async function _gpMeasureOnePageFit(host, paper, orientation) {
  const [width, height] = {
    letter: [8.5, 11],
    legal: [8.5, 14],
    tabloid: [11, 17],
  }[paper];
  const printableWidth = (orientation === "landscape" ? height : width) - GP_ONE_PAGE_MARGIN.sides * 2;
  const printableHeight = (orientation === "landscape" ? width : height) - GP_ONE_PAGE_MARGIN.topBottom * 2;
  const probe = document.createElement("iframe");
  probe.setAttribute("aria-hidden", "true");
  probe.tabIndex = -1;
  probe.style.cssText = `position:fixed;left:-20000px;top:0;width:${printableWidth}in;height:${printableHeight}in;border:0;opacity:0;pointer-events:none`;
  const stylesheets = [...document.querySelectorAll('link[rel="stylesheet"][href]')]
    .map((link) => `<link rel="stylesheet" href="${escapeAttr(link.href)}">`)
    .join("");
  const ready = new Promise((resolve) => {
    probe.addEventListener("load", async () => {
      const printDocument = probe.contentDocument;
      await printDocument?.fonts?.ready;
      resolve(printDocument);
    }, { once: true });
  });
  let timeout;
  try {
    probe.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
      ${stylesheets}
      <style>html,body{display:block;width:100%;height:auto;min-height:0;min-width:0;margin:0;padding:0;overflow:visible;scrollbar-gutter:auto}</style>
      </head><body class="print-script print-isolated-artifact gp-printing">${host.outerHTML}</body></html>`;
    document.body.appendChild(probe);
    const printDocument = await Promise.race([
      ready,
      new Promise((resolve) => { timeout = setTimeout(() => resolve(null), 5000); }),
    ]);
    const root = printDocument?.querySelector(".gp-print-root");
    if (!root?.clientWidth || root.getBoundingClientRect().height > printableHeight * 96) return false;
    // Nested overflow does not have to change the size of the grid or the page.
    return [root, ...root.querySelectorAll(".gp-print-grid, .gp-print-box, .gp-print-play")]
      .every((element) =>
        element.scrollWidth <= element.clientWidth + 1 &&
        element.scrollHeight <= element.clientHeight + 1);
  } finally {
    clearTimeout(timeout);
    probe.remove();
  }
}

async function _gpRenderPrintViewAndPrint(returnFocus, preview) {
  const board = _gpEnsureBoard();
  const o = _gpPrintOptions;
  if (o.imageAppendix && window.playImages && typeof window.playImages.prefetchAll === "function") {
    try { await window.playImages.prefetchAll(); } catch (_e) { /* keep printing without appendix images */ }
  }
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw && gw.opponentName ? gw.opponentName : "";
  const weekLabel = gw && gw.weekLabel ? gw.weekLabel : "";

  let allBoxes = _gpGetBoardBoxes(board, {
    includeHolding: o.showHolding,
  });
  const personnelFilter = _gpGetPrintPersonnelFilter();
  const currentFilterActive = _gpHasPrintableCurrentFilters();
  if (!o.showEmpty || o.jvOnly || personnelFilter || currentFilterActive) {
    allBoxes = allBoxes.filter((b) => _gpPrintBoxList(board, b.id).length > 0);
  }

  const printPlayCount = allBoxes.reduce(
    (sum, box) => sum + _gpPrintBoxList(board, box.id).length,
    0,
  );

  const totalAssigned = _gpPrintAssignedSigs(board, allBoxes).size;
  const sheetTitle = board.sheetTitle || "Game Plan";
  const headerHtml = `
    <div class="gp-print-header">
      <div class="gp-print-title">
        <span class="gp-print-team">${typeof getTeamName === "function" ? escapeHtml(getTeamName() || "Game Plan") : "Game Plan"}</span>
        ${sheetTitle !== "Game Plan" ? `<span class="gp-print-sheet-title">${escapeHtml(sheetTitle)}</span>` : ""}
        ${opponent ? `<span class="gp-print-opp">vs ${escapeHtml(opponent)}</span>` : ""}
      </div>
      <div class="gp-print-meta">
        ${weekLabel ? `<span>${escapeHtml(weekLabel)}</span>` : ""}
        <span>${totalAssigned} plays drafted</span>
        ${currentFilterActive ? "<span>Filtered bucket plays</span>" : ""}
        ${personnelFilter ? `<span>Personnel: ${escapeHtml(personnelFilter)}</span>` : ""}
        ${o.jvOnly ? "<span>JV only</span>" : ""}
        ${board.loadedWristband && o.showWristbandNumber ? `<span>📋 ${escapeHtml(board.loadedWristband.name || "")}</span>` : ""}
        <span>${new Date().toLocaleDateString()}</span>
      </div>
    </div>`;

  const host = document.createElement("div");
  const rootClasses = [
    "gp-print-root",
    `gp-print-${o.paperSize}`,
    `gp-print-${o.orientation}`,
    o.onePage ? "gp-print-one-page" : "",
    o.onePage && allBoxes.length > 12 ? "gp-print-many-boxes" : "",
    o.bucketPerPage ? "gp-print-bucket-per-page" : "",
    o.showFooter ? "gp-print-with-footer" : "",
    o.playerHandout ? "gp-print-handout" : "",
  ].filter(Boolean).join(" ");
  host.className = rootClasses;
  host.style.setProperty("--gp-print-cols", String(o.columns));
  host.style.setProperty(
    "--gp-print-rows",
    String(Math.max(1, Math.ceil(allBoxes.length / Math.max(1, o.columns)))),
  );
  const onePageFontSize = allBoxes.length > 12
    ? (
      printPlayCount <= 38 ? "6.2pt" :
        printPlayCount <= 60 ? "5.6pt" : "5.1pt"
    )
    : (
      printPlayCount <= 30 ? "8.4pt" :
        printPlayCount <= 42 ? "7.6pt" :
          printPlayCount <= 54 ? "6.8pt" : "6.1pt"
    );
  host.style.setProperty("--gp-one-page-play-size", onePageFontSize);
  const footerHtml = o.showFooter ? `
    <div class="gp-print-footer">
      <span>${typeof getTeamName === "function" ? escapeHtml(getTeamName() || "") : ""}</span>
      <span>${opponent ? `vs ${escapeHtml(opponent)}` : ""}</span>
      <span>${new Date().toLocaleDateString()}</span>
    </div>` : "";
  const appendixHtml = o.imageAppendix ? _gpRenderPrintImageAppendix(allBoxes, board) : "";
  const boxMarkup = allBoxes.map((box) => _gpRenderPrintBox(box, board));
  host.innerHTML = headerHtml + _gpRenderPrintGrid(boxMarkup, o) + appendixHtml + footerHtml;
  let onePage = o.onePage;
  if (onePage && !(await _gpMeasureOnePageFit(host, o.paperSize, o.orientation))) {
    const printReadable = await showConfirm(
      "Game Plan could not fit every call on one page. Print across pages to keep the complete calls, or adjust your settings.",
      {
        title: "Game Plan needs more room",
        confirmText: "Print readable pages",
        cancelText: "Back to settings",
        returnFocus: _gpCurrentPrintOpener(returnFocus),
      },
    );
    if (!printReadable) return false;
    onePage = false;
    host.classList.remove("gp-print-one-page", "gp-print-many-boxes");
    host.classList.add("gp-print-readable");
    host.querySelector(".gp-print-grid").outerHTML = _gpRenderPrintGrid(boxMarkup, { ...o, onePage });
  }
  const pageNumRule = o.showPageNumbers
    ? `@page { @bottom-right { content: counter(page) " / " counter(pages); font-family: ${"'Inter', sans-serif"}; font-size: 8pt; color: #555; } }`
    : "";
  const pageMargin = onePage
    ? `${GP_ONE_PAGE_MARGIN.topBottom}in ${GP_ONE_PAGE_MARGIN.sides}in`
    : "0.45in 0.4in 0.5in";
  return printIsolatedArtifact(host, {
    preview,
    bodyClass: "gp-printing",
    title: buildPrintStudioFilename("Game Plan", sheetTitle),
    pageStyle: `@page { size: ${getPrintPageSize(o.paperSize, o.orientation)}; margin: ${pageMargin}; } ${pageNumRule}`,
    onAfterPrint: (result) => {
      _gpPrintPending = false;
      if (result === "cancelled") return void openGamePlanPrintModal();
      focusLayerElement(_gpCurrentPrintOpener(returnFocus));
    },
  });
}

function _gpRenderPrintBox(box, board) {
  const o = _gpPrintOptions;
  const rawList = _gpPrintBoxList(board, box.id);
  let effectiveSort;
  if (o.sortMode === "perBox") {
    effectiveSort = (board.sort && board.sort[box.id]) || "manual";
  } else {
    effectiveSort = [o.sortMode, o.sortMode2, o.sortMode3].filter(Boolean);
  }
  const list = _gpSortedBoxList(rawList, effectiveSort);
  const target = Number(board.targets && board.targets[box.id]) || 0;
  const note = (board.notes && board.notes[box.id]) || "";
  const accent = GP_BOX_ACCENTS[box.id] || "";
  const accentStyle = accent ? `style="--gp-box-accent:${accent}"` : "";
  const targetLabel = o.showProgress && target > 0 ? `<span class="gp-print-target">${list.length}/${target}</span>` : `<span class="gp-print-target">${list.length}</span>`;
  const noteHtml = o.showNotes && note ? `<div class="gp-print-note">${escapeHtml(note)}</div>` : "";
  const hashHtml = o.showHash ? _gpRenderBoxHashBar(list) : "";
  const detailHtml = o.showDetail && list.length > 0 ? _gpRenderPrintBoxDetail(box, list) : "";
  const wideClass =
    o.onePage && board.wristbandAutoBoxId === box.id
      ? " gp-print-box-wide"
      : "";
  const playsHtml = list.length === 0
    ? `<div class="gp-print-empty">— empty —</div>`
    : list.map((p) => _gpRenderPrintPlay(p, board)).join("");
  return `
    <div class="gp-print-box${wideClass}" ${accentStyle}>
      <div class="gp-print-box-head">
        <span class="gp-print-box-label">${escapeHtml(box.label)}</span>
        ${targetLabel}
      </div>
      ${hashHtml}
      ${noteHtml}
      ${detailHtml}
      <ol class="gp-print-plays">${playsHtml}</ol>
    </div>`;
}

function _gpRenderPrintBoxDetail(box, list) {
  const stats = _gpComputeBoxStats(_gpDraftAnswers(list));
  const desc = GP_BOX_DESCRIPTIONS[box.id];
  const fmtRow = (label, entries, limit) => {
    const onlyReal = entries.filter(([k]) => k && k !== "—");
    if (onlyReal.length === 0) return "";
    const top = onlyReal.slice(0, limit || 5).map(([k, n]) => `${escapeHtml(k)}\u00a0${n}`).join(" · ");
    return `<div class="gp-print-detail-row"><span class="gp-print-detail-label">${escapeHtml(label)}</span><span class="gp-print-detail-val">${top}</span></div>`;
  };
  const intentHtml = desc ? `<div class="gp-print-detail-intent">${escapeHtml(desc.intent)}</div>` : "";
  return `
    <div class="gp-print-detail">
      ${intentHtml}
      ${fmtRow("Touches", stats.touches, 6)}
      ${fmtRow("Type", stats.type, 6)}
      ${fmtRow("Formation", stats.formation, 5)}
      ${fmtRow("Personnel", stats.personnel, 5)}
      ${fmtRow("D&D", stats.downDistance, 6)}
      ${fmtRow("Situation", stats.situation, 4)}
      ${fmtRow("Field", stats.fieldPos, 4)}
    </div>`;
}

function _gpRenderPrintPlay(play, board = null) {
  const o = _gpPrintOptions;
  const displayPlay = _gpPrintDisplayPlay(play);
  const callHtml = typeof getFullCall === "function"
    ? _gpFullCall(displayPlay, { showLineCall: false, showEmoji: o.showMeta, useSquares: true })
    : escapeHtml(displayPlay.play || "");
  const oneWordRaw = String(displayPlay?.oneWord || "").trim();
  const oneWordHtml = o.showOneWord && oneWordRaw
    ? `<span class="gp-print-oneword">(${escapeHtml(oneWordRaw.toUpperCase())})</span>`
    : "";
  let wbNumHtml = "";
  if (o.showWristbandNumber) {
    const num = _gpWristbandNumberFor(play, board);
    if (num != null) {
      wbNumHtml = `<span class="gp-print-wb-num">${escapeHtml(String(num))}</span>`;
    }
  }
  const meta = [];
  if (o.showMeta) {
    if (displayPlay.formation) meta.push(escapeHtml(displayPlay.formation));
    if (displayPlay.personnel) meta.push(`${escapeHtml(displayPlay.personnel)}${displayPlay.gamePlanPersonnelOverride ? " <small>(GP only)</small>" : ""}`);
    if (play.preferredHash) {
      const norm = _gpNormalizeHashLabel(play.preferredHash) || "";
      const letter = norm === "Left" ? "L" : norm === "Right" ? "R" : norm === "Middle" ? "M" : String(play.preferredHash).trim().charAt(0).toUpperCase();
      const cls = letter === "L" ? "gp-hash-chip-l" : letter === "R" ? "gp-hash-chip-r" : letter === "M" ? "gp-hash-chip-m" : "";
      meta.push(`<span class="gp-print-hash-chip ${cls}">${escapeHtml(letter)}</span>`);
    }
  }
  const metaHtml = meta.length > 0 ? `<span class="gp-print-play-meta">${meta.join(" · ")}</span>` : "";

  // Player-handout extras: full coaching detail per play so a kid can read
  // their assignment, the partner/complement, hit chart targets, and notes.
  let handoutHtml = "";
  if (o.playerHandout) {
    const rows = [];
    // Key players with names + positions (1-3)
    const kpParts = [];
    for (let i = 1; i <= 3; i++) {
      const pos = play[`keyPlayer${i}`];
      const nm = play[`keyPlayerName${i}`];
      if (pos || nm) {
        kpParts.push(`${pos ? `<strong>${escapeHtml(pos)}</strong>` : ""}${pos && nm ? " " : ""}${nm ? escapeHtml(nm) : ""}`);
      }
    }
    if (kpParts.length) rows.push(`<div class="gp-handout-row"><span class="gp-handout-label">Key</span><span class="gp-handout-val">${kpParts.join(" · ")}</span></div>`);

    // Complements (constraint plays)
    const complements = [play.constraint1, play.constraint2, play.constraint3].filter(Boolean);
    if (complements.length) {
      rows.push(`<div class="gp-handout-row"><span class="gp-handout-label">If they…</span><span class="gp-handout-val">${complements.map(escapeHtml).join(" · ")}</span></div>`);
    }

    // Hit chart targets
    const hits = [play.hitChart1, play.hitChart2, play.hitChart3].filter(Boolean);
    if (hits.length) {
      rows.push(`<div class="gp-handout-row"><span class="gp-handout-label">Hit</span><span class="gp-handout-val">${hits.map(escapeHtml).join(" · ")}</span></div>`);
    }

    // Tags / one-word
    const tags = [play.oneWord, play.playTag1, play.playTag2, play.basePlay].filter(Boolean);
    if (tags.length) {
      rows.push(`<div class="gp-handout-row"><span class="gp-handout-label">Tags</span><span class="gp-handout-val">${tags.map(escapeHtml).join(" · ")}</span></div>`);
    }

    // Avoid (deadVs)
    if (play.deadVs) {
      rows.push(`<div class="gp-handout-row gp-handout-warn"><span class="gp-handout-label">Dead vs</span><span class="gp-handout-val">${escapeHtml(play.deadVs)}</span></div>`);
    }

    // Notes
    if (play.notes) {
      rows.push(`<div class="gp-handout-row"><span class="gp-handout-label">Notes</span><span class="gp-handout-val">${escapeHtml(play.notes)}</span></div>`);
    }

    if (rows.length) handoutHtml = `<div class="gp-handout-detail">${rows.join("")}</div>`;
  }

  return `<li class="gp-print-play">${wbNumHtml}${callHtml}${oneWordHtml}${metaHtml}${handoutHtml}</li>`;
}

/* Image appendix: extra pages grouped by box, showing each play's attached
   image (when one exists). Renders nothing if no plays in the included
   boxes have images. */
function _gpRenderPrintImageAppendix(allBoxes, board) {
  if (
    typeof window.playImages === "undefined" ||
    typeof getPlayImageUrl !== "function"
  ) {
    return "";
  }
  const sections = [];
  let totalImages = 0;
  for (const box of allBoxes) {
    const list = _gpPrintBoxList(board, box.id);
    const items = [];
    for (const play of list) {
      const url = getPlayImageUrl(play);
      if (!url) continue;
      const callHtml = (typeof getFullCall === "function")
        ? _gpFullCall(play, { showLineCall: false, showEmoji: true, useSquares: true })
        : escapeHtml(play.play || "");
      items.push(`<figure class="gp-print-img-card">
          <img src="${url}" alt="Play diagram" />
          <figcaption>${callHtml}</figcaption>
        </figure>`);
      totalImages++;
    }
    if (items.length) {
      sections.push(`<section class="gp-print-img-section">
        <h3 class="gp-print-img-title">${escapeHtml(box.label || box.id)}</h3>
        <div class="gp-print-img-grid">${items.join("")}</div>
      </section>`);
    }
  }
  if (!totalImages) return "";
  return `<div class="gp-print-appendix">
    <h2 class="gp-print-appendix-title">🖼️ Play Diagrams</h2>
    ${sections.join("")}
  </div>`;
}
