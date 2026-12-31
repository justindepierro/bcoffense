// Call Sheet Print Logic
// Owns: `printCallSheet`, `getCallSheetPrintOptions`,
// `setCallSheetPrintOptions`, `openCallSheetPrintModal`, `_csRunPrint`,
// `renderCallSheetPrintPage`, `renderPrintCategory`,
// `getCallSheetPrintDensityClass`, `renderPrintPlay`.
// Depends on: callsheet.js globals (callSheet, callSheetSettings, CALLSHEET_CATEGORIES,
//             getCallSheetCategoriesForPage, buildCallSheetColumns, buildCallSheetPlayParts,
//             getCallSheetPlayDisplayOptions, getCallSheetDisplayOptions, getPersonnelCode,
//             getPersonnelBgColor, getPersonnelTextColor, getCategoryDisplayName,
//             getCategoryColor, getCategoryHeaderTextColor, getCallSheetHighlightConfig,
//             getPlayBorderColor, normalizeCallSheetPage)
//             storage.js (storageManager, STORAGE_KEYS)
//             print-studio.js (setupPrintPageStyle, setPrintTitle)
//             utils.js (trapFocus, showToast, escapeHtml)

/**
 * Print call sheet — opens an options modal first (paper, orientation,
 * columns, margin) so the user can pick a 2-column portrait layout for
 * better legibility, then renders and prints.
 */
async function printCallSheet() {
  const choice = await openCallSheetPrintModal();
  if (!choice) return;
  if (choice.smartFit) await document.fonts?.ready;
  _csRunPrint(choice);
}

const CS_PRINT_DEFAULTS = {
  paperSize: "letter",       // "letter" | "legal" | "tabloid"
  orientation: "portrait",   // "portrait" | "landscape"
  pages: "both",             // "both" | "all" | "current" | "front" | "back" | "personnel"
  columns: 3,                // 2 | 3 | 4
  margin: "normal",          // "tight" | "normal" | "wide"
  smartFit: true,
  callLayout: "compact",     // "compact" | "wrap"
};

/* A print job has its own authority. Screen layout state can inform the
   coach's choice, but it must never silently change the rendered paper job. */
function normalizeCallSheetPrintOptions(opts = {}) {
  const raw = { ...CS_PRINT_DEFAULTS, ...(opts && typeof opts === "object" ? opts : {}) };
  return {
    paperSize: ["letter", "legal", "tabloid"].includes(raw.paperSize) ? raw.paperSize : CS_PRINT_DEFAULTS.paperSize,
    orientation: raw.orientation === "landscape" ? "landscape" : "portrait",
    pages: _csNormalizePrintPages(raw.pages),
    columns: [2, 3, 4].includes(Number(raw.columns)) ? Number(raw.columns) : CS_PRINT_DEFAULTS.columns,
    margin: ["tight", "normal", "wide"].includes(raw.margin) ? raw.margin : CS_PRINT_DEFAULTS.margin,
    smartFit: raw.smartFit !== false,
    callLayout: raw.callLayout === "wrap" ? "wrap" : "compact",
  };
}

function getCallSheetPrintOptions() {
  const stored = _csFailedWrites.get(STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS)
    || storageManager.get(STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS, {});
  return normalizeCallSheetPrintOptions(stored);
}

function setCallSheetPrintOptions(opts) {
  const merged = normalizeCallSheetPrintOptions(opts);
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS, merged);
  return merged;
}

function _csNormalizePrintPages(pages) {
  if (["both", "all", "front", "back", "personnel"].includes(pages)) return pages;
  return "current";
}

function _csGetPrintPages(pages) {
  const mode = _csNormalizePrintPages(pages);
  if (mode === "both") return ["front", "back"];
  if (mode === "all") return ["front", "back", "personnel"];
  if (mode === "front" || mode === "back" || mode === "personnel") return [mode];
  const current = normalizeCallSheetPage(callSheetSettings.currentPage);
  if (current !== "index") return [current];
  // Index Cards have a separate 4×6 job. Use the same grid as Back.
  const previous = callSheetSettings.lastGridPage;
  return previous === "back" || previous === "personnel" ? [previous] : ["front"];
}

function _csPrintMarginValue(orientation, margin) {
  // Per-orientation defaults match the legacy values
  const base = orientation === "landscape" ? 0.14 : 0.16;
  if (margin === "tight") return `${(base - 0.04).toFixed(2)}in`;
  if (margin === "wide") return `${(base + 0.14).toFixed(2)}in`;
  return `${base.toFixed(2)}in`;
}

function _csDescribePrintSelection(opts = {}) {
  const printJob = normalizeCallSheetPrintOptions(opts);
  const pages = printJob.pages;
  const [currentPage] = _csGetPrintPages("current");
  const currentLabel = currentPage === "front" ? "Front" : currentPage === "back" ? "Back" : "Personnel";
  const pageLabel =
    pages === "both"
      ? "Front + Back, in order"
      : pages === "all"
        ? "Front + Back + Personnel, in order"
      : pages === "current"
        ? `Current page only (${currentLabel})`
        : pages === "front"
          ? "Front only"
          : pages === "back"
            ? "Back only"
            : "Personnel only";
  const paper = printJob.paperSize === "legal"
    ? "Legal"
    : printJob.paperSize === "tabloid"
      ? "Tabloid"
      : "Letter";
  const orientation = printJob.orientation;
  const columns = printJob.columns;
  const margin = printJob.margin === "tight"
    ? "tight margins"
    : printJob.margin === "wide"
      ? "wide margins"
      : "normal margins";
  return {
    pages,
    title: pageLabel,
    detail: `${paper} ${orientation} · ${columns} columns · ${margin} · ${printJob.callLayout === "wrap" ? "wrapped calls" : "compact calls"}`,
  };
}

function _csPrintLayoutWarning(printJob) {
  if (printJob.smartFit) return "Smart Fit balances columns on one page per side. Oversized categories continue in another column. Match paper and orientation at 100% scale.";
  return printJob.callLayout === "wrap"
    ? "Wrapped calls can increase page count. Check the browser print preview, especially before two-sided printing."
    : "Compact printing can cut off long calls. Choose Wrap calls to print the full call.";
}

async function openCallSheetPrintModal() {
  // A quick reopen can occur before the previous dialog's fade ends. Remove
  // its fields before reusing their IDs so the new controls keep their labels.
  document.querySelector('.cs-print-modal-overlay[data-layer-open="false"]')?.remove();
  const o = getCallSheetPrintOptions();
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay cs-print-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="csPrintTitle">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">🖨️</span>
          <h3 class="custom-modal-title" id="csPrintTitle">Print Call Sheet</h3>
        </div>
        <div class="custom-modal-body">
          <div class="gp-print-form">
            <div class="gp-print-row">
              <label for="csPrintPaper">Paper</label>
              <select id="csPrintPaper" name="paperSize">
                <option value="letter" ${o.paperSize === "letter" ? "selected" : ""}>Letter (8.5×11)</option>
                <option value="legal" ${o.paperSize === "legal" ? "selected" : ""}>Legal (8.5×14)</option>
                <option value="tabloid" ${o.paperSize === "tabloid" ? "selected" : ""}>Tabloid (11×17)</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="csPrintOrientation">Orientation</label>
              <select id="csPrintOrientation" name="orientation">
                <option value="portrait" ${o.orientation === "portrait" ? "selected" : ""}>Portrait</option>
                <option value="landscape" ${o.orientation === "landscape" ? "selected" : ""}>Landscape</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="csPrintPages">Pages</label>
              <select id="csPrintPages" name="pages" title="Front first, then back for two-sided printing">
                <option value="both" ${_csNormalizePrintPages(o.pages) === "both" ? "selected" : ""}>Front + Back (2-sided)</option>
                <option value="all" ${_csNormalizePrintPages(o.pages) === "all" ? "selected" : ""}>Front + Back + Personnel (3 pages)</option>
                <option value="current" ${_csNormalizePrintPages(o.pages) === "current" ? "selected" : ""}>Current page only</option>
                <option value="front" ${_csNormalizePrintPages(o.pages) === "front" ? "selected" : ""}>Front only</option>
                <option value="back" ${_csNormalizePrintPages(o.pages) === "back" ? "selected" : ""}>Back only</option>
                <option value="personnel" ${_csNormalizePrintPages(o.pages) === "personnel" ? "selected" : ""}>Personnel only</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="csPrintColumns">Columns</label>
              <select id="csPrintColumns" name="columns" title="Fewer columns = larger, more legible text">
                <option value="2" ${o.columns === 2 ? "selected" : ""}>2 columns (largest text)</option>
                <option value="3" ${o.columns === 3 ? "selected" : ""}>3 columns (default)</option>
                <option value="4" ${o.columns === 4 ? "selected" : ""}>4 columns (most plays per page)</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="csPrintMargin">Margin</label>
              <select id="csPrintMargin" name="margin">
                <option value="tight" ${o.margin === "tight" ? "selected" : ""}>Tight</option>
                <option value="normal" ${o.margin === "normal" ? "selected" : ""}>Normal</option>
                <option value="wide" ${o.margin === "wide" ? "selected" : ""}>Wide</option>
              </select>
            </div>
            <div class="gp-print-row">
              <label for="csPrintCallLayout">Call layout</label>
              <select id="csPrintCallLayout" name="callLayout">
                <option value="compact" ${o.callLayout === "compact" ? "selected" : ""}>Compact</option>
                <option value="wrap" ${o.callLayout === "wrap" ? "selected" : ""}>Wrap calls (indented)</option>
              </select>
            </div>
            <label class="cs-fit-toggle"><input type="checkbox" id="csPrintSmart" ${o.smartFit ? "checked" : ""}> Smart Fit · One page per side</label>
            <p class="cs-print-hint" style="margin:10px 0 0;font-size:12px;color:var(--color-text-muted);">
              💡 <strong>Front + Back</strong> prints two pages in order. Choose the three-page option when you also want the Personnel reference sheet.
            </p>
            <div class="cs-print-preview-summary" id="csPrintPreviewSummary" role="status" aria-live="polite"></div>
          </div>
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn custom-modal-btn custom-modal-cancel" id="csPrintCancel">Cancel</button>
          <button class="btn btn-secondary custom-modal-btn" id="csPrintPreview" type="button">Preview</button>
          <button type="button" class="btn btn-primary custom-modal-btn" id="csPrintConfirm">Print</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = (result) => {
      if (typeof closeLayer === "function") closeLayer("cs-print-modal");
      overlay.classList.remove("visible");
      setTimeout(() => overlay.remove(), 200);
      resolve(result);
    };
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        id: "cs-print-modal",
        scrollElement: overlay.querySelector(".custom-modal-body") || overlay.querySelector(".custom-modal") || overlay,
        blocking: true,
        exclusive: false,
        initialFocus: overlay.querySelector("#csPrintCancel") || overlay.querySelector(".custom-modal") || overlay,
        onEscape: () => close(null),
      });
    } else if (typeof trapFocus === "function") {
      trapFocus(overlay);
      overlay.querySelector("#csPrintCancel")?.focus();
    }
    requestAnimationFrame(() => {
      overlay.classList.add("visible");
      // Custom overlays are deliberately hidden until this frame. Focus after
      // visibility changes so LayerManager's target is an eligible control.
      overlay.querySelector("#csPrintCancel")?.focus({ preventScroll: true });
    });
    overlay.querySelector("#csPrintCancel").addEventListener("click", () => close(null));
    overlay.querySelector("#csPrintConfirm").addEventListener("click", () => {
      close(setCallSheetPrintOptions(readModalOptions()));
    });
    const readModalOptions = () => ({
      smartFit: overlay.querySelector("#csPrintSmart").checked,
      paperSize: overlay.querySelector("#csPrintPaper")?.value || o.paperSize,
      orientation: overlay.querySelector("#csPrintOrientation")?.value || o.orientation,
      pages: overlay.querySelector("#csPrintPages")?.value || o.pages,
      columns: parseInt(overlay.querySelector("#csPrintColumns")?.value, 10) || o.columns,
      margin: overlay.querySelector("#csPrintMargin")?.value || o.margin,
      callLayout: overlay.querySelector("#csPrintCallLayout")?.value || o.callLayout,
    });
    overlay.querySelector("#csPrintPreview").addEventListener("click", () => {
      const previewJob = setCallSheetPrintOptions(readModalOptions());
      close(null);
      setTimeout(async () => {
        try {
          if (previewJob.smartFit) await document.fonts?.ready;
          openCallSheetPrintPreview(previewJob);
        } catch (error) {
          console.error("Call Sheet print preview could not be built:", error);
          showToast(error instanceof CallSheetFitError ? error.message : "Could not build the print preview. Your Call Sheet is unchanged.",
            { type: "error", duration: 6500 });
        }
      }, 50);
    });
    const updateSummary = () => {
      const printJob = normalizeCallSheetPrintOptions(readModalOptions());
      const summary = _csDescribePrintSelection(printJob);
      const target = overlay.querySelector("#csPrintPreviewSummary");
      if (!target) return;
      target.innerHTML = `
        <strong>${escapeHtml(summary.title)}</strong>
        <span>${escapeHtml(summary.detail)}</span>
        <span>Match the paper in Print. Use 100% scale, turn off headers and footers, or choose Save as PDF.</span>
        ${printJob.smartFit || summary.pages !== "personnel" ? `<small>${escapeHtml(_csPrintLayoutWarning(printJob))}</small>` : ""}
        ${summary.pages === "both" ? "<small>Set the browser print dialog to two-sided if you want one laminated sheet.</small>" : ""}
      `;
    };
    overlay.querySelectorAll("#csPrintPaper, #csPrintOrientation, #csPrintPages, #csPrintColumns, #csPrintMargin, #csPrintCallLayout, #csPrintSmart").forEach((select) => {
      select.addEventListener("change", updateSummary);
    });
    updateSummary();
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(null); }
    });
  });
}

// Treat an aligned hash pair as one row. A divider and any following
// spacers travel with the next call, even at a continuation boundary.
function _csPrintRowUnits(rows) {
  const units = [];
  let pendingDivider = false;
  let height = 0;
  for (let i = 0; i < rows[0].length; i++) {
    const pair = rows.map((column) => column[i]);
    const divider = pair.some((row) => row.classList.contains("print-play--divider"));
    const call = pair.some((row) => row.matches(".print-play:not(.print-play--blank,.print-play--divider)"));
    height += Math.max(...pair.map((row) => {
      const size = row.getBoundingClientRect().height;
      if (!row.classList.contains("print-play--divider")) return size;
      const style = getComputedStyle(row);
      return size + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
    }));
    if (divider) pendingDivider = true;
    else if (call) pendingDivider = false;
    if (pendingDivider && i + 1 < rows[0].length) continue;
    units.push({ end: i + 1, height });
    height = 0;
  }
  return units;
}

// Use the fewest continuations that fit. Among those layouts, minimize the
// tallest column, accounting for space already taken by other categories.
function _csPrintSplitPlan(card, units, roomiest, loads, limit, gap) {
  const grid = card.querySelector(".print-plays-grid");
  const overhead = card.getBoundingClientRect().height - grid.getBoundingClientRect().height + gap + 2;
  const note = card.querySelector(".print-cat-note")?.getBoundingClientRect().height || 0;
  for (let count = 2; count <= Math.min(units.length, roomiest.length); count++) {
    const destinations = roomiest.slice(0, count).sort((a, b) => a - b);
    const trial = (maxHeight) => {
      const plan = [];
      let next = 0;
      for (const column of destinations) {
        let height = overhead - (plan.length ? note : 0);
        const start = next;
        const stop = units.length - (count - plan.length - 1);
        while (next < stop && loads[column] + height + units[next].height <= maxHeight) {
          height += units[next++].height;
        }
        if (next === start) return null;
        plan.push({ column, end: units[next - 1].end, height });
      }
      return next === units.length ? plan : null;
    };
    let high = Math.floor(limit);
    let low = 0;
    if (!trial(high)) continue;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (trial(mid)) high = mid;
      else low = mid + 1;
    }
    return trial(high);
  }
  return null;
}

function _csPrintColumnPacker(content, pageHeight) {
  const columns = [...content.querySelectorAll(".print-column")];
  if (!columns.length) return () => true;
  const gap = parseFloat(getComputedStyle(columns[0]).rowGap) || 0;
  const groups = [...content.querySelectorAll(".print-category")].map((card) => {
    const hashes = [...card.querySelectorAll(".print-hash-column")];
    return { card, hashes, rows: hashes.map((hash) => [...hash.children]), extra: [] };
  });
  return (height = pageHeight) => {
    // Restore the original rows before measuring at a new width. Never use
    // a previous trial's wrap points, continuation labels or DOM order.
    for (const group of groups) {
      if (!group.extra.length) continue;
      group.extra.forEach((part) => part.remove());
      group.extra.length = 0;
      group.hashes.forEach((hash, i) => hash.replaceChildren(...group.rows[i]));
      group.card.querySelector(".print-plays-grid").style.setProperty("--cs-hash-row-count", group.rows[0].length);
    }
    const loads = columns.map(() => 0);
    const measured = groups.map((group) => ({
      group, size: group.card.getBoundingClientRect().height + gap,
    }));
    // Plan all moves before writing to the DOM. Keep original order inside
    // each column and read continuation blocks from left to right.
    for (const { group, size } of measured.sort((a, b) => b.size - a.size)) {
      const roomiest = columns.map((_, i) => i).sort((a, b) => loads[a] - loads[b]);
      const column = roomiest[0];
      if (loads[column] + size <= height + gap) {
        group.plan = [{ column, height: size }];
      } else {
        group.plan = _csPrintSplitPlan(group.card, _csPrintRowUnits(group.rows), roomiest, loads, height + gap, gap);
        if (!group.plan) return false;
      }
      for (const part of group.plan) loads[part.column] += part.height;
    }
    for (const { card, rows, extra, plan } of groups) {
      if (plan.length === 1) {
        columns[plan[0].column].appendChild(card);
        continue;
      }
      let start = 0;
      plan.forEach(({ column, end }, index) => {
        const block = index ? card.cloneNode(true) : card;
        if (index) {
          extra.push(block);
          block.querySelector(".print-cat-note")?.remove();
          block.querySelector(".print-category-header").append(" (cont. " + (index + 1) + "/" + plan.length + ")");
        }
        block.querySelector(".print-plays-grid").style.setProperty("--cs-hash-row-count", end - start);
        block.querySelectorAll(".print-hash-column").forEach((hash, i) => {
          hash.replaceChildren(...rows[i].slice(start, end));
        });
        columns[column].appendChild(block);
        start = end;
      });
    }
    return true;
  };
}

class CallSheetFitError extends Error {
  constructor(side) {
    super("Smart Fit could not verify every call on the " + side + " page. Try larger paper or turn off Smart Fit and choose Wrap calls.");
  }
}

function _csFitPrintPage(sheet, job) {
  const [short, long] = { letter: [8.5, 11], legal: [8.5, 14], tabloid: [11, 17] }[job.paperSize];
  const [width, height] = job.orientation === "portrait" ? [short, long] : [long, short];
  const margin = parseFloat(_csPrintMarginValue(job.orientation, job.margin));
  // CSS inches are 96px. Leave room for page-box rounding in the PDF engine.
  const availableWidth = Math.floor((width - 2 * margin) * 96) - 3;
  const availableHeight = Math.floor((height - 2 * margin) * 96) - 4;
  const content = document.createElement("div");
  content.className = "cs-fit-content";
  content.append(...sheet.childNodes);
  sheet.append(content);
  sheet.classList.add("cs-fitted");
  sheet.style.setProperty("--cs-fit-height", availableHeight + "px");
  sheet.style.setProperty("--cs-fit-width", availableWidth + "px");
  sheet.style.setProperty("--cs-fit-left", margin / width * 100 + "%");
  sheet.style.setProperty("--cs-fit-top", margin / height * 100 + "%");
  sheet.dataset.paperWidth = String(width * 96);

  content.style.width = availableWidth + "px";
  if (!content.clientWidth) throw new CallSheetFitError(sheet.dataset.csPrintPage);
  const pack = _csPrintColumnPacker(content, availableHeight);
  // A smaller scale also makes each column wider in layout pixels. Reflow
  // at every candidate width so long calls can reclaim their extra lines.
  const measure = (percent) => {
    const scale = percent / 100;
    content.style.width = Math.floor(availableWidth / scale) + "px";
    if (!pack((availableHeight - 3) / scale)) return false;
    if (content.scrollHeight * scale > availableHeight - 3 ||
        content.scrollWidth * scale > availableWidth + 0.5) return false;
    // The outer grid can fit while an overflow-hidden child clips its text.
    for (const node of content.querySelectorAll(".print-play-text, .print-play, .print-category, .cs-personnel-bucket, .cs-personnel-package")) {
      if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) return false;
    }
    return true;
  };
  let low = 0;
  // Enlarge sparse boards too, while leaving enough room for both hashes.
  let high = sheet.classList.contains("cs-print-personnel") ? 150 :
    Math.min(250, Math.floor(100 * availableWidth / (job.columns * 140)));
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(mid)) low = mid;
    else high = mid - 1;
  }
  if (!low || !measure(low)) throw new CallSheetFitError(sheet.dataset.csPrintPage);
  sheet.dataset.fitPercent = String(low);
  sheet.style.setProperty("--cs-fit-scale", String(low / 100));
}

function _csPreparePrintJob(printJob) {
  const pages = _csGetPrintPages(printJob.pages);
  const printOptions = getCallSheetDisplayOptions();
  const html = pages.map((page) =>
    renderCallSheetPrintPage(page, {
      columns: printJob.columns,
      orientClass: "print-" + printJob.orientation,
      colsClass: "print-cs-cols-" + printJob.columns,
      printOptions,
      printJob,
    }),
  ).join("");
  if (!printJob.smartFit) return { pages, html };
  const host = document.createElement("div");
  host.className = "cs-fit-measure";
  host.innerHTML = html;
  document.body.appendChild(host);
  try {
    const sheets = [...host.querySelectorAll(".cs-print-page")];
    for (const sheet of sheets) _csFitPrintPage(sheet, printJob);
    const scales = sheets.map((sheet) => Number(sheet.dataset.fitPercent));
    return { pages, html: host.innerHTML, scales };
  } finally {
    host.remove();
  }
}

/* Preview uses the exact same print job and HTML renderer as the browser
   print flow. It is a coach-facing proof step, not a second output path. */
function openCallSheetPrintPreview(opts = {}) {
  const printJob = normalizeCallSheetPrintOptions(opts);
  const orientation = printJob.orientation;
  const summary = _csDescribePrintSelection(printJob);
  const prepared = _csPreparePrintJob(printJob);
  const fitLabel = prepared.scales?.map((scale, i) =>
    prepared.pages[i] + " " + scale + "%").join(" · ");
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay cs-print-preview-overlay";
  overlay.innerHTML = `
    <div class="custom-modal cs-print-preview-modal" role="dialog" aria-modal="true" aria-labelledby="csPrintPreviewTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">👁️</span>
        <h3 class="custom-modal-title" id="csPrintPreviewTitle">Call Sheet Print Preview</h3>
      </div>
      <div class="cs-print-preview-meta">
        <strong>${escapeHtml(summary.title)}</strong>
        <span>${escapeHtml(summary.detail)}</span>
        ${!printJob.smartFit ? `<span>Continuous preview. ${summary.pages === "personnel" ? "Check page breaks in Print." :
          printJob.callLayout === "wrap" ? "Wrapped calls can increase page count." : "Compact layout can cut off long calls."}</span>` : ""}
        ${fitLabel ? `<strong class="cs-fit-report">Content scale · ${escapeHtml(fitLabel)}${Math.min(...prepared.scales) < 75 ? " · Small text. Consider larger paper." : ""}</strong>` : ""}
      </div>
      <div class="cs-print-preview-pages" data-cs-preview-orientation="${orientation}" data-cs-preview-paper="${printJob.paperSize}">
        ${prepared.html}
      </div>
      <div class="custom-modal-actions">
        <button type="button" class="btn custom-modal-btn custom-modal-cancel" data-cs-preview-action="close">Back</button>
        <button type="button" class="btn btn-primary custom-modal-btn" data-cs-preview-action="print">Print this job</button>
      </div>
    </div>`;
  bindPreviewPrintShortcut(overlay, overlay.querySelector('[data-cs-preview-action="print"]'));
  document.body.appendChild(overlay);
  const viewport = overlay.querySelector(".cs-print-preview-pages");
  const sheets = viewport.querySelectorAll(".cs-print-page");
  const size = getPrintPageSize(printJob.paperSize, orientation);
  const margin = _csPrintMarginValue(orientation, printJob.margin);
  const paper = printPaperGeometry(`@page { size: ${size}; margin: ${margin}; }`);
  viewport.style.setProperty("--cs-preview-width", paper.width + "in");
  viewport.style.setProperty("--cs-preview-height", paper.height + "in");
  viewport.style.setProperty("--cs-preview-margin", margin);

  // Without Smart Fit a side may span several physical pages. Keep the
  // printable width fixed and show the entire side, including the last call.
  const resize = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const scale = contentRect.width / (paper.width * 96);
      target.style.setProperty("--cs-screen-scale", String(scale));
      if (target.classList.contains("cs-preview-flow")) {
        target.style.height = Math.ceil(target.firstElementChild.offsetHeight * scale) + "px";
      }
    }
  });
  sheets.forEach((sheet) => {
    if (sheet.classList.contains("cs-fitted")) {
      resize.observe(sheet);
    } else {
      const flow = document.createElement("div");
      flow.className = "cs-preview-flow";
      sheet.replaceWith(flow);
      flow.appendChild(sheet);
      resize.observe(flow);
    }
  });
  const meta = overlay.querySelector(".cs-print-preview-meta");
  const zoom = document.createElement("select");
  zoom.setAttribute("aria-label", "Preview zoom");
  zoom.className = "print-page-jump";
  zoom.add(new Option("Fit width", "fit"));
  zoom.add(new Option("100%", "actual"));
  zoom.add(new Option("150%", "large"));
  zoom.addEventListener("change", () => {
    // Keep the same side and row in view even when the first side spans
    // multiple pages. The observer sets the final scaled height for each side.
    const bounds = viewport.getBoundingClientRect();
    const top = bounds.top + 8 * bounds.height / viewport.offsetHeight;
    const anchor = [...sheets].find(sheet => sheet.getBoundingClientRect().bottom > top);
    const before = anchor?.getBoundingClientRect();
    viewport.dataset.previewZoom = zoom.value;
    if (before?.height && viewport.scrollTop > 0) {
      const offset = Math.max(0, (top - before.top) / before.height);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!viewport.isConnected) return;
        const after = anchor.getBoundingClientRect();
        const current = viewport.getBoundingClientRect();
        const scale = current.height / viewport.offsetHeight || 1;
        viewport.scrollTop += (after.top + after.height * offset - current.top) / scale - 8;
      }));
    }
  });
  meta.appendChild(zoom);
  wirePrintPageJump(meta, viewport, sheets);
  const help = document.createElement("details");
  help.className = "cs-preview-help";
  help.innerHTML = "<summary>Print &amp; PDF tips</summary>Match the paper and orientation. Use 100% scale and turn off headers and footers. For a file, choose Save as PDF. Check page breaks before printing two-sided.";
  meta.appendChild(help);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.inert = true;
    resize.disconnect();
    if (typeof closeLayer === "function") closeLayer("cs-print-preview");
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 200);
  };
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "cs-print-preview",
      scrollElement: overlay.querySelector(".cs-print-preview-pages") || overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      exclusive: false,
      initialFocus: overlay.querySelector('[data-cs-preview-action="close"]') || overlay.querySelector(".custom-modal") || overlay,
      onEscape: close,
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
    overlay.querySelector('[data-cs-preview-action="close"]')?.focus();
  }
  requestAnimationFrame(() => {
    if (closed) return;
    overlay.classList.add("visible");
    overlay.querySelector('[data-cs-preview-action="close"]')?.focus({ preventScroll: true });
  });
  overlay.querySelector('[data-cs-preview-action="close"]').addEventListener("click", close);
  overlay.querySelector('[data-cs-preview-action="print"]').addEventListener("click", () => {
    if (closed) return;
    close();
    setTimeout(() => _csRunPrint(printJob, prepared), 50);
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); close(); }
  });
}

function _csRunPrint(opts, prepared) {
  // The document has one paper style and one print root. A double click
  // must not replace the first job between preparation and window.print().
  if (document.body.dataset.printMode) {
    showToast("Finish the current print job first.", { type: "warning" });
    return;
  }
  try {
    const printJob = normalizeCallSheetPrintOptions(opts);
    showToast("🖨️ Preparing call sheet…", 2500);
    const container = document.getElementById("callSheetPrint");
    const content = document.getElementById("callSheetPrintContent");

    const orientation = printJob.orientation;
    const { pages: pagesToPrint, html } = prepared || _csPreparePrintJob(printJob);
    content.innerHTML = html;
    container.classList.remove("hidden");
    document.body.dataset.printMode = "callsheet";

    const pageSize = getPrintPageSize(printJob.paperSize, orientation);
    const printMargin = _csPrintMarginValue(orientation, printJob.margin);
    const previousStyle = document.getElementById("appPrintStyle")?.textContent;
    const rule = `@media print { @page { size: ${pageSize}; margin: ${printMargin}; } }`;
    const style = setupPrintPageStyle(rule);

    setTimeout(() => {
      let cleaned = false;
      let restoreTitle = null;
      let cleanupTimer;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearTimeout(cleanupTimer);
        try {
          if (restoreTitle) restoreTitle();
        } catch (_) { /* benign: title already restored */ }
        container.classList.add("hidden");
        if (document.body.dataset.printMode === "callsheet") delete document.body.dataset.printMode;
        if (style.textContent === rule) {
          if (previousStyle == null) style.remove();
          else style.textContent = previousStyle;
        }
        window.removeEventListener("afterprint", cleanup);
      };
      try {
        const pageLabel = pagesToPrint.join("-").replace(/\b\w/g, (letter) => letter.toUpperCase());
        restoreTitle = setPrintTitle("Call Sheet", pageLabel);
        window.addEventListener("afterprint", cleanup);
        // Safety net for browsers that never fire afterprint.
        cleanupTimer = setTimeout(cleanup, 60000);
        if (!requestBrowserPrint()) cleanup();
      } catch (e) {
        cleanup();
        console.error("printCallSheet error:", e);
        showToast("❌ Error printing call sheet.", {
          duration: 4000,
          type: "error",
        });
      }
    }, 100);
  } catch (err) {
    console.error("printCallSheet error:", err);
    document.getElementById("callSheetPrint")?.classList?.add("hidden");
    delete document.body.dataset.printMode;
    showToast(err instanceof CallSheetFitError ? err.message : "❌ Error printing call sheet.", {
      duration: 6500,
      type: "error",
    });
  }
}

function renderCallSheetPrintPage(page, opts) {
  const safePage = normalizeCallSheetPage(page);
  if (safePage === "personnel") {
    const fontKey = typeof getCallSheetFontKey === "function"
      ? getCallSheetFontKey(opts.printOptions?.font)
      : "standard";
    return `<section class="cs-print-page cs-print-personnel ${opts.orientClass} ${opts.colsClass}" data-cs-print-page="personnel" data-callsheet-font="${fontKey}">
      <header class="cs-print-personnel-title">Personnel Call Sheet</header>
      ${renderPersonnelCallSheet(opts.printOptions)}
    </section>`;
  }
  const categories = getCallSheetCategoriesForPage(safePage);
  const columnGroups = buildCallSheetColumns(categories, opts.columns);
  const fontKey = typeof getCallSheetFontKey === "function"
    ? getCallSheetFontKey(opts.printOptions?.font)
    : "standard";
  const wrapClass = normalizeCallSheetPrintOptions(opts.printJob).callLayout === "wrap" ? " cs-print-wrap-calls" : "";
  let html = `<section class="cs-print-page ${opts.orientClass} ${opts.colsClass}${wrapClass}" data-cs-print-page="${safePage}" data-callsheet-font="${fontKey}">`;

  html += '<div class="print-callsheet-grid">';

  columnGroups.forEach((column) => {
    html += '<div class="print-column">';
    column.forEach((cat) => {
      const data = callSheet[cat.id] || { left: [], right: [] };
      html += renderPrintCategory(cat, data, opts.printOptions, opts.printJob);
    });
    html += "</div>";
  });

  html += "</div></section>";
  return html;
}

/**
 * Render a category for print
 */
function renderPrintCategory(cat, data, options, printJob) {
  const leftPlays = data.left || [];
  const rightPlays = data.right || [];
  const columnMode = typeof getCallSheetCategoryColumnMode === "function"
    ? getCallSheetCategoryColumnMode(cat.id)
    : "hashes";
  const displayName = getCategoryDisplayName(cat);
  // options passed through from printCallSheet to avoid per-play DOM reads
  if (!options) options = getCallSheetDisplayOptions();

  const headerColor = getCategoryColor(cat);
  const textColor = getCategoryHeaderTextColor(headerColor);

  const note = csNotes[cat.id];

  let html = `
    <div class="print-category${columnMode === "single" ? " print-category--single" : ""}">
      <div class="print-category-header" style="background: ${headerColor}; color: ${textColor};">
        ${escapeHtml(displayName)}
      </div>`;

  if (note) {
    html += `<div class="print-cat-note">${escapeHtml(note)}</div>`;
  }

  if (columnMode === "single") {
    html += `
      <div class="print-hash-headers"><div>Scripted Calls</div></div>
      <div class="print-plays-grid"><div class="print-hash-column">`;
    [...leftPlays, ...rightPlays].forEach((play) => {
      html += renderPrintPlay(play, options, printJob);
    });
    return `${html}</div></div></div>`;
  }

  const hashRowCount = Math.max(leftPlays.length, rightPlays.length, 1);
  html += `
      <div class="print-hash-headers">
        <div>Left Hash</div>
        <div>Right Hash</div>
      </div>
      <div class="print-plays-grid" style="--cs-hash-row-count: ${hashRowCount}">
        <div class="print-hash-column">
  `;

  leftPlays.forEach((play) => {
    html += renderPrintPlay(play, options, printJob);
  });
  html += '<div class="cs-alignment-placeholder" aria-hidden="true"></div>'.repeat(hashRowCount - leftPlays.length);

  html += '</div><div class="print-hash-column">';

  rightPlays.forEach((play) => {
    html += renderPrintPlay(play, options, printJob);
  });
  html += '<div class="cs-alignment-placeholder" aria-hidden="true"></div>'.repeat(hashRowCount - rightPlays.length);

  html += "</div></div></div>";

  return html;
}

function getCallSheetPrintDensityClass(play, displayOptions, playText, printJob) {
  const plainText = String(playText || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const isLandscapePrint = normalizeCallSheetPrintOptions(printJob).orientation === "landscape";

  let densityScore = plainText.length;
  if (displayOptions.showFormationTags) densityScore += 5;
  if (displayOptions.showTags) densityScore += 5;
  if (displayOptions.showLineCall) densityScore += 6;
  if (displayOptions.showMotion) densityScore += 4;
  if (displayOptions.showProtection) densityScore += 4;
  if (displayOptions.showBack) densityScore += 3;
  if (displayOptions.showPersonnel) densityScore += 3;
  if (play.cellNote) densityScore += Math.min(String(play.cellNote).length, 10);

  if (displayOptions.showOneWordOnly) densityScore -= 18;
  if (play.cellUseOneWord) densityScore -= 10;
  if (isLandscapePrint) densityScore -= 8;

  if (densityScore >= (isLandscapePrint ? 74 : 68)) return "print-play--micro";
  if (densityScore >= (isLandscapePrint ? 63 : 57)) return "print-play--dense";
  if (densityScore >= (isLandscapePrint ? 51 : 46)) return "print-play--compact";
  return "";
}

/**
 * Render a play for print - matches screen display formatting
 */
function renderPrintPlay(play, options, printJob) {
  // Blank cells are intentional layout spacers. Preserve their row height in
  // preview and print so a one-sided call can stay aligned with its opposite.
  if (play?._blank) {
    return '<div class="print-play print-play--blank" aria-hidden="true">&nbsp;</div>';
  }
  if (play?._divider) {
    return `<div class="print-play print-play--divider">${escapeHtml(play.label || "Divider")}</div>`;
  }
  if (typeof getCallSheetEffectivePlay === "function") {
    play = getCallSheetEffectivePlay(play);
  }
  if (!options) options = getCallSheetDisplayOptions();
  const displayOptions = getCallSheetPlayDisplayOptions(play, options);
  const highlightConfig = getCallSheetHighlightConfig(play);
  const isHighlighted = Boolean(highlightConfig);
  const borderColor = getPlayBorderColor(play, options);

  const tempo = (play.tempo || "").toLowerCase();
  let tempoClass = "";
  if (options.highlightHuddle && tempo === "huddle")
    tempoClass = "tempo-huddle";
  else if (options.highlightCandy && tempo === "candy")
    tempoClass = "tempo-candy";

  const playParts = buildCallSheetPlayParts(play, displayOptions);
  const playText = playParts.join(" ");
  const densityClass = getCallSheetPrintDensityClass(
    play,
    displayOptions,
    playText,
    printJob,
  );

  let styles = [];
  const highlightClass = isHighlighted ? "highlighted" : "";
  if (highlightConfig) {
    styles.push(`--cs-highlight-bg: ${highlightConfig.bg};`);
    styles.push(`--cs-highlight-border: ${highlightConfig.border};`);
  }
  if (!isHighlighted && play.cellBg) styles.push(`background: ${play.cellBg};`);
  if (borderColor) styles.push(`border: 2px solid ${borderColor};`);
  if (play.cellTextColor) {
    styles.push(`color: ${play.cellTextColor};`);
    styles.push(`--cs-cell-text-color: ${play.cellTextColor};`);
  }
  if (play.cellFontSize) styles.push(`font-size: ${play.cellFontSize};`);
  if (play.cellBold) {
    styles.push("font-weight: 800;");
    styles.push("--cs-cell-font-weight: 800;");
  }
  if (play.cellItalic) styles.push("font-style: italic;");
  let textDeco = [];
  if (play.cellUnderline) textDeco.push("underline");
  if (play.cellStrikethrough) textDeco.push("line-through");
  if (textDeco.length) styles.push(`text-decoration: ${textDeco.join(" ")};`);

  // Keep preview rendering self-contained. Print rendering can be invoked before
  // the interactive Call Sheet renderer is available (for example, during a
  // restored session), so it must not depend on that renderer's helper.
  const personnel = String(play?.personnel || "").trim();
  const personnelMarker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(personnel) : "";
  const personnelCode = typeof getPersonnelCode === "function" ? getPersonnelCode(personnel) : personnel;
  const personnelHtml = displayOptions.showPersonnel && personnel
    ? (personnelMarker
      ? `<span class="print-inline-code cs-personnel-marker" title="${escapeHtml(personnel)}">${personnelMarker}</span>`
      : `<span class="print-inline-code" style="background: ${getPersonnelBgColor(personnel)}; color: ${getPersonnelTextColor(personnel)};">${escapeHtml(personnelCode)}</span>`)
    : "";
  const additionalPersonnelHtml = displayOptions.showPersonnel && typeof renderCallSheetAdditionalPersonnel === "function"
    ? renderCallSheetAdditionalPersonnel(play, "print-extra-personnel")
    : "";
  const wristbandHtml = displayOptions.showNumbers && play.wristbandNumber
    ? `<span class="print-wristband-number">#${escapeHtml(play.wristbandNumber)}</span>`
    : "";

  const noteHtml = displayOptions.showCellNotes && play.cellNote
    ? `<span class="print-cell-note">[${escapeHtml(play.cellNote)}]</span>`
    : "";

  const canHtml = renderPlayCanLine(play);

  return `
    <div class="print-play ${highlightClass} ${tempoClass} ${densityClass}${play.cellTextColor ? " cs-cell-custom-text" : ""}" style="${styles.join(" ")}">
      <span class="print-play-text">${wristbandHtml}${personnelHtml}${additionalPersonnelHtml}${playText.trim()}${canHtml}${noteHtml}</span>
    </div>
  `;
}
