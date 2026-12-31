// Utility functions for the Practice Script & Playbook app

// ============ Global Constants ============
const AUTOSAVE_DEBOUNCE_MS = 3000;
const DRAFT_EXPIRY_MS = 86400000; // 24 hours
const WB_ROWS = 20;
const CELLS_PER_CARD = 40;
const MAX_CARDS = 5;
const WRISTBAND_OFFSET = 11;

// Cell number shown on a wristband. "continuous" keeps counting across cards
// (card 2 picks up where card 1 ended). "letters" restarts each card at the
// first cell number with a card letter (A11, B11...); a single card never
// needs a letter.
function formatWristbandCellNumber(cardIdx, cellIdx, cellsPerCard, opts = {}) {
  const lettered = opts.style === "letters" && Number(opts.cardCount) > 1;
  if (lettered) return `${String.fromCharCode(65 + (Number(cardIdx) % 26))}${cellIdx + WRISTBAND_OFFSET}`;
  return cardIdx * cellsPerCard + cellIdx + WRISTBAND_OFFSET;
}
const PICKER_LIMIT = 150;
const TOOLTIP_DELAY_MS = 200;

// Runs a callback after DOMContentLoaded whether or not it has already fired.
// utils.js is the first deferred script (executes before DOMContentLoaded), so
// this flag stays accurate even for modules injected later (deferred features),
// whose own DOMContentLoaded handlers would otherwise never fire.
let _bcDomContentLoaded =
  typeof document !== "undefined" && document.readyState === "complete";
if (typeof document !== "undefined" && !_bcDomContentLoaded) {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      _bcDomContentLoaded = true;
    },
    { once: true },
  );
}
function runWhenDomReady(callback) {
  if (typeof callback !== "function") return;
  const ready =
    _bcDomContentLoaded ||
    (typeof document !== "undefined" && document.readyState === "complete");
  if (ready) callback();
  else document.addEventListener("DOMContentLoaded", callback, { once: true });
}


// ============ Shared Color Tokens ============
// Mirrors CSS custom properties for use in JS-generated inline styles
const UI_COLORS = {
  periodDefault: "#173a6a",
  highlightHuddle: "#fff59d",
  highlightCandy: "#f8bbd9",
  textBlack: "#000",
  textWhite: "#fff",
  textDark: "#333",
  textMuted: "#666",
  textLight: "#888",
  borderLight: "#eee",
  bgSubtle: "#fafafa",
  bgDarkNav: "#1a1a2e",
  accentBlue: "#667eea",
  scoreGreen: "#4caf50",
  scoreRed: "#f44336",
};

// ============ Custom Modal System ============
// Replaces native alert(), confirm(), prompt() with styled modals

/**
 * Show an undo toast for destructive actions (replaces confirm + delete pattern)
 * @param {string} message - What happened (e.g. "Script cleared")
 * @param {Function} undoCallback - Called on Undo; return false when undo fails or is refused
 * @param {number|object} duration - Time window in ms (default 5000), or options
 */
function showUndoToast(message, undoCallback, duration) {
  const opts =
    duration && typeof duration === "object"
      ? duration
      : { duration };
  duration = opts.duration || 5000;
  const actionLabel = String(opts.actionLabel || "");
  const action = typeof opts.action === "function"
    ? opts.action
    : String(opts.action || "");
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = "toast toast-warning show";
  toast.style.setProperty("--toast-duration", duration + "ms");
  toast.textContent = String(message || "");
  const undoButton = document.createElement("button");
  undoButton.type = "button";
  undoButton.className = "btn btn-sm btn-ghost-current btn-inline-offset";
  undoButton.textContent = "Undo";
  toast.appendChild(undoButton);
  if (actionLabel && action) {
    const actionButton = document.createElement("button");
    actionButton.type = "button";
    actionButton.className = "toast-action";
    actionButton.textContent = actionLabel;
    actionButton.addEventListener("click", () => {
      if (typeof action === "function") {
        action();
      } else {
        const fn = window[action];
        if (typeof fn === "function") fn();
      }
      toast.remove();
    });
    toast.appendChild(actionButton);
  }
  const mount = opts.mount instanceof HTMLElement ? opts.mount : document.body;
  mount.appendChild(toast);

  let undone = false;
  undoButton.addEventListener("click", () => {
    undone = true;
    const result = undoCallback();
    toast.remove();
    if (result !== false) showToast("↩️ Action undone");
  });

  setTimeout(() => {
    if (!undone) {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    }
  }, duration);
}

// All app page rules use named stock or two inch lengths, with inch margins.
// Read the job's own rule so the preview and print frame share the same geometry.
function printPaperGeometry(css = "") {
  const size = /@page\s*\{\s*size:\s*([^;]+)/i.exec(css)?.[1].trim() || "letter";
  const [paper, direction] = size.split(/\s+/);
  const stock = { letter: [8.5, 11], legal: [8.5, 14], tabloid: [11, 17], a4: [210 / 25.4, 297 / 25.4] };
  let [width, height] = stock[paper] || (paper === "auto" ? stock.letter : [parseFloat(paper), parseFloat(direction)]);
  if (direction === "landscape") [width, height] = [height, width];
  const margin = /@page\s*\{[^}]*?margin:\s*([^;]+)/i.exec(css)?.[1].trim() || "0.25in";
  const [top, right = top, bottom = top, left = right] = margin.split(/\s+/).map(parseFloat);
  const label = paper === "a4" ? "A4" : paper === "auto" ? "System · Letter estimate" :
    stock[paper] ? paper[0].toUpperCase() + paper.slice(1) : Math.max(width, height) === 17 ? "Tabloid" : "Card";
  return { width, height, margin, innerHeight: height - top - bottom, innerWidth: width - left - right,
    label: label + " · " + (+width.toFixed(2)) + " × " + (+height.toFixed(2)) + " in" };
}

function bindPreviewPrintShortcut(overlay, button) {
  overlay.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p" && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) button.click();
    }
  });
}

// The select jumps within a proof. Its indices never change the print range.
// For a framed proof the outer scrollport owns scrolling, including on iOS.
function wirePrintPageJump(toolbar, viewport, pages, frame = null) {
  const entries = [...pages];
  if (!entries.length) return;
  const select = document.createElement("select");
  select.className = "print-page-jump";
  select.setAttribute("aria-label", "Jump to page");
  select.add(new Option("Jump to…", ""));
  for (const [index, page] of entries.entries()) {
    const head = page.querySelector(".gp-index-card-head, .cs-index-card-head");
    const face = head ? [...head.children].map((node) => node.textContent.trim()).join(" · ") :
      [page.dataset.cardName, page.dataset.cardSide].filter(Boolean).join(" · ");
    const packetName = page.querySelector(".script-packet-page-context strong")?.textContent;
    const diagram = page.querySelector(".script-packet-diagram-call")?.textContent.trim();
    const packetType = page.classList.contains("script-packet-table-section") ? "Script" :
      page.classList.contains("script-packet-diagram-page") ? "Diagrams" : "";
    const cards = [...new Set([...page.querySelectorAll(".wristband-card[data-card-name]")]
      .map(card => card.dataset.cardName))].join(", ");
    const player = [...new Set([...page.querySelectorAll(".pc-print-card-name, .pc-print-pos-label")]
      .map(node => node.textContent.trim()))].join(" · ");
    const label = face || page.dataset.csPrintPage || packetName || cards || player || "Sheet";
    select.add(new Option([index + 1, packetType, label, diagram].filter(Boolean).join(" · "), String(index)));
  }
  if (entries.length > 1) toolbar.appendChild(select);
  select.addEventListener("change", () => {
    if (!select.value) return;
    const page = entries[Number(select.value)];
    const rect = page.getBoundingClientRect();
    const top = frame
      ? frame.getBoundingClientRect().top + rect.top * frame.getBoundingClientRect().height / frame.offsetHeight
      : rect.top;
    // Opening dialogs can still be scaled by their entrance animation.
    const bounds = viewport.getBoundingClientRect();
    const scale = bounds.height / viewport.offsetHeight || 1;
    viewport.scrollTop += (top - bounds.top) / scale - 8;
    viewport.scrollLeft = 0;
    select.value = "";
  });

  // Small cards have a hard physical limit. Flag overflow without shrinking
  // type, changing column choices or deleting an intentionally blank face.
  const checkCards = () => {
    if (!toolbar.isConnected) return;
    const clipped = [];
    entries.forEach((page, index) => {
      const boxes = page.querySelectorAll(".gp-index-card, .cs-index-grid, .cs-index-column, .cs-index-bucket, .cs-index-card-head, .cs-index-bucket-heading b");
      const overflow = [...boxes].some((box) => box.clientWidth &&
        (box.scrollHeight > box.clientHeight + 2 || box.scrollWidth > box.clientWidth + 2));
      if (overflow) {
        clipped.push(index + 1);
        select.options[index + 1].text = "⚠ " + select.options[index + 1].text;
      }
    });
    toolbar.querySelector(".print-card-warning")?.remove();
    if (!clipped.length) return;
    const warning = document.createElement("strong");
    warning.className = "print-card-warning";
    warning.setAttribute("role", "status");
    warning.textContent = `May clip on ${clipped.length === 1 ? "page" : "pages"} ${clipped.slice(0, 5).join(", ")}${clipped.length > 5 ? "…" : ""}. Move calls to another side or card.`;
    toolbar.appendChild(warning);
  };
  if (entries[0].querySelector(".gp-index-card, .cs-index-card")) {
    entries[0].ownerDocument.fonts.ready.then(checkCards);
  }
}

/**
 * Show a print preview modal before printing
 * @param {HTMLElement} contentEl - The content to preview
 * @param {Function} onPrint - Called when user clicks Print
 * @param {Function} [onCancel] - Called when user cancels (close/escape/backdrop)
 * @param {Object} [options] - Dialog label and element to refocus on close
 */
function showPrintPreview(contentEl, onPrint, onCancel, options = {}) {
  document.querySelector("#scriptPrintPreviewOverlay #ppCancelBtn")?.click();
  const overlay = document.createElement("div");
  overlay.id = "scriptPrintPreviewOverlay";
  overlay.className = "print-preview-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", options.name || "Practice Script Print Preview");
  const previewClone = options.framePreview ? contentEl : clonePrintArtifact(contentEl);
  const packet = previewClone.classList.contains("script-packet-print-root");
  const stock = options.pageStyle || "";
  let pageStyle = stock;
  const landscape = stock.includes("letter landscape");
  overlay.innerHTML = `
    <div class="print-preview-frame">
      <div class="print-preview-toolbar">
        <strong>Print Preview</strong><span class="flex-spacer"></span>
        <button class="btn btn-sm" id="ppCancelBtn">Cancel</button>
        <button class="btn btn-primary btn-sm" id="ppPrintBtn">Print</button>
      </div>
      <div class="print-preview-controls">
        ${options.flexible ? '<select aria-label="Paper size"><option value="letter">Letter</option><option value="legal">Legal</option><option value="tabloid">Tabloid</option><option value="a4">A4</option><option value="auto">Use system size</option></select>' : ""}
        ${options.flexible ? `<select aria-label="Orientation">
          <option value="portrait">Portrait</option>
          <option value="landscape" ${landscape ? "selected" : ""}>Landscape</option>
        </select>` : ""}
        <strong aria-live="polite"></strong>
        <span class="flex-spacer"></span>
        <select aria-label="Preview zoom" id="ppZoom"><option value="fit">Fit width</option>${options.sheets ? '<option value="page">Fit page</option>' : ""}<option value=".75">75%</option><option value="1">100%</option><option value="1.5">150%</option></select>
      </div>
      <div class="print-preview-content${packet ? " print-preview-content--packet" : ""}"><div id="ppContent"></div></div>
      <div class="print-preview-guide">Choose Save as PDF in Print. Turn off headers and footers. ${options.sheets ? "Match the paper and print at 100% (Actual Size)." : "Check final page breaks in the system dialog."}</div>
    </div>`;
  const viewport = overlay.querySelector(".print-preview-content");
  const sheet = overlay.querySelector("#ppContent");
  const zoom = overlay.querySelector("#ppZoom");
  // Scaling an iframe with CSS zoom also shrinks its internal viewport in
  // WebKit. Transform a fixed paper surface and size its scroll area separately.
  const stage = document.createElement("div");
  if (options.framePreview) {
    stage.className = "print-preview-stage";
    sheet.replaceWith(stage);
    stage.appendChild(sheet);
  }
  // Preserve the point just inside the top edge when zooming or rotating.
  // Use the unscaled sheet position, independent of iframe and CSS zoom.
  let previousScale = 1;
  const scale = () => {
    const padding = getComputedStyle(viewport);
    const width = viewport.clientWidth - 2 * parseFloat(padding.paddingLeft);
    const height = viewport.clientHeight - 2 * parseFloat(padding.paddingTop);
    const paper = printPaperGeometry(pageStyle);
    const fitWidth = Math.min(1, width / sheet.offsetWidth);
    const factor = zoom.value === "fit" ? fitWidth : zoom.value === "page"
      ? Math.min(fitWidth, height / ((packet ? paper.innerHeight : paper.height) * 96))
      : Number(zoom.value);
    if (!(factor > 0)) return;
    const top = viewport.scrollTop;
    const left = viewport.scrollLeft;
    if (options.framePreview) {
      stage.style.width = Math.floor(sheet.offsetWidth * factor) + "px";
      stage.style.height = Math.ceil(sheet.offsetHeight * factor) + "px";
      sheet.style.transform = "scale(" + factor + ")";
    } else {
      sheet.style.zoom = factor;
    }
    if (previousScale !== factor) {
      const ratio = factor / previousScale;
      if (top > 0) viewport.scrollTop = (top + 8) * ratio - 8;
      if (left > 0) viewport.scrollLeft = left * ratio;
      previousScale = factor;
    }
  };
  const draw = () => {
    const paper = printPaperGeometry(pageStyle);
    const count = options.sheets ? contentEl.querySelectorAll(options.sheets).length : 0;
    overlay.querySelector(".print-preview-controls strong").textContent = paper.label +
      (count ? " · " + count + (packet ? " diagram " : " ") + (count === 1 ? "page" : "pages") : " · Continuous");
    if (packet) {
      sheet.style.width = paper.innerWidth + "in";
    } else {
      sheet.style.width = paper.width + "in";
      sheet.style.minHeight = paper.height + "in";
      sheet.style.padding = paper.margin;
    }
    if (options.framePreview) {
      sheet.replaceChildren();
      printIsolatedArtifact(contentEl, { ...options, pageStyle, preview: false, previewTarget: sheet });
    } else if (!sheet.firstChild) {
      sheet.appendChild(previewClone);
      if (packet) {
        const sections = sheet.querySelectorAll(".script-packet-table-section, .script-packet-page");
        wirePrintPageJump(overlay.querySelector(".print-preview-controls"), viewport, sections);
        const tables = sheet.querySelectorAll(".script-packet-table-section").length;
        if (tables) {
          overlay.querySelector(".print-preview-controls strong").textContent = [
            paper.label, tables + (tables === 1 ? " script" : " scripts"),
            count ? count + (count === 1 ? " diagram page" : " diagram pages") : "",
          ].filter(Boolean).join(" · ");
          overlay.querySelector(".print-preview-guide").textContent =
            "Jump to a section to review it. Check final page numbers in Print before choosing a range or saving as PDF.";
        }
      }
    }
    scale();
  };
  if (options.flexible) {
    const paper = overlay.querySelector('[aria-label="Paper size"]');
    const orientation = overlay.querySelector('[aria-label="Orientation"]');
    const updatePaper = () => {
      orientation.disabled = paper.value === "auto";
      const size = orientation.disabled ? "auto" : getPrintPageSize(paper.value, orientation.value);
      pageStyle = stock.replace(/size:\s*letter[^;]*;/, "size: " + size + ";");
      draw();
    };
    paper.addEventListener("change", updatePaper);
    orientation.addEventListener("change", updatePaper);
  }
  zoom.addEventListener("change", scale);
  const resize = new ResizeObserver(scale);
  const close = () => {
    resize.disconnect();
    closeLayer(overlay);
    overlay.remove();
  };
  const cancel = () => {
    close();
    onCancel?.();
  };
  const printButton = overlay.querySelector("#ppPrintBtn");
  bindPreviewPrintShortcut(overlay, printButton);
  printButton.addEventListener("click", () => {
    close();
    onPrint(pageStyle, previewClone);
  });
  overlay.querySelector("#ppCancelBtn").addEventListener("click", cancel);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) cancel();
  });
  document.body.appendChild(overlay);
  draw();
  resize.observe(viewport);
  if (options.framePreview) resize.observe(sheet);
  openLayer(overlay, {
    exclusive: false,
    initialFocus: printButton,
    scrollElement: viewport,
    returnFocus: options.returnFocus,
    onEscape: cancel,
  });
}

function clonePrintArtifact(contentEl, keepIds = false) {
  const clone = contentEl.cloneNode(true);
  clone.classList.remove("hidden");
  if (!keepIds) {
    clone.removeAttribute("id");
    clone.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
  }
  return clone;
}

// Apply the same print rules inside the preview document only. The parent
// keeps its normal screen media, including mobile controls and focus handling.
function displayPrintFrame(frame, options, paper) {
  const doc = frame.contentDocument;
  if (!doc) return;
  for (const sheet of doc.styleSheets) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      // A redirected stylesheet can be opaque to CSSOM.
      continue;
    }
    for (const rule of rules) {
      if (rule.media?.mediaText === "print") rule.media.mediaText = "all";
      else if (rule.media?.mediaText.startsWith("screen and")) rule.media.mediaText = "not all";
    }
  }
  doc.documentElement.style.overflow = "hidden";
  const pages = options.sheets && doc.querySelectorAll(options.sheets);
  if (pages?.length) {
    const overlay = frame.closest(".print-preview-overlay");
    if (overlay) wirePrintPageJump(overlay.querySelector(".print-preview-controls"),
      overlay.querySelector(".print-preview-content"), pages, frame);
    for (const page of pages) {
      page.style.setProperty("margin-bottom", "16px", "important");
      page.style.boxShadow = "0 8px 0 #cbd5e1";
    }
  }
  const measure = () => {
    if (!frame.isConnected) return;
    frame.style.height = paper.innerHeight + "in";
    frame.style.height = Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight)) + "px";
  };
  measure();
  doc.fonts.ready.then(measure);
}

// These layouts rely on body-level print modes and named roots. Prepare a
// detached copy first, then install it only while the native job is active.
function printLiveArtifact(root, snapshot, options) {
  const { mode, profile, pageStyle, title, preview } = options;
  if (document.body.dataset.printMode) {
    showToast("Finish the current print job first.", { type: "warning" });
    return;
  }
  if (preview) {
    showPrintPreview(snapshot, (selectedStyle) => {
      printLiveArtifact(root, snapshot, { ...options, preview: false, pageStyle: selectedStyle });
    }, null, { ...options, name: title + " Print Preview", framePreview: true });
    return;
  }
  options.beforePrint?.();
  const previousStyle = document.getElementById("appPrintStyle")?.textContent;
  const originalTitle = document.title;
  const wasHidden = root.classList.contains("hidden");
  const style = setupPrintPageStyle(pageStyle);
  const restoreDimensions = profile && _applyWristbandPrintDimensions(profile.id);
  const prior = [...root.childNodes];
  root.replaceChildren(...snapshot.childNodes);
  root.classList.remove("hidden");
  document.body.dataset.printMode = mode;
  let timer;
  const cleanup = () => {
    clearTimeout(timer);
    window.removeEventListener("afterprint", cleanup);
    root.classList.toggle("hidden", wasHidden);
    root.replaceChildren(...prior);
    delete document.body.dataset.printMode;
    restoreDimensions?.();
    if (document.title === title) document.title = originalTitle;
    if (style.textContent === pageStyle) {
      if (previousStyle == null) style.remove();
      else style.textContent = previousStyle;
    }
  };
  setTimeout(() => {
    document.title = title;
    window.addEventListener("afterprint", cleanup);
    timer = setTimeout(cleanup, 60000);
    try {
      if (!requestBrowserPrint()) cleanup();
    } catch (error) {
      cleanup();
      console.error("Print dialog failed", error);
      showToast("Could not open the print dialog.", { type: "error" });
    }
  }, 100);
}

function requestBrowserPrint(printWindow = window) {
  const awaitingLoad = printWindow.document.readyState !== "complete";
  let started = false;
  const beforePrint = () => { started = true; };
  printWindow.addEventListener("beforeprint", beforePrint, { once: true });
  // Native Safari can dispatch print events on the containing window.
  if (printWindow !== window) window.addEventListener("beforeprint", beforePrint, { once: true });
  try {
    printWindow.print();
    // Safari can refuse a repeated print request before dispatching either
    // print event. A loading document may still start the job once loaded.
    if (!started && !awaitingLoad) {
      showToast("The print dialog didn’t open. Close any other print dialog and try again.", { type: "warning" });
    }
    return started || awaitingLoad;
  } finally {
    printWindow.removeEventListener("beforeprint", beforePrint);
    if (printWindow !== window) window.removeEventListener("beforeprint", beforePrint);
  }
}

/**
 * Print a self-contained copy of an artifact instead of the live application
 * shell. Desktop workspace panels intentionally use fixed heights, scroll
 * owners, and reserved scrollbar gutters; asking Chrome to print that shell
 * can paint one of those gutters over the right edge of a paper artifact.
 *
 * The frame inherits the app's stylesheets but contains only the requested
 * printable element. This keeps the native print dialog's output identical to
 * the preview without allowing unrelated app chrome to participate in layout.
 *
 * @param {HTMLElement} contentEl - Printable artifact to clone.
 * @param {object} [options]
 * @param {string} [options.title] - Filename/title for the native print dialog.
 * @param {string} [options.bodyClass] - Additional print-mode class for artifact-specific print CSS.
 * @param {string} [options.pageStyle] - Page rules scoped to this print job.
 * @param {Function} [options.onAfterPrint] - Called with the result when the print request settles.
 * @returns {boolean} True when an isolated print job was queued.
 */
function printIsolatedArtifact(contentEl, options = {}) {
  if (!(contentEl instanceof HTMLElement)) return false;

  if (options.preview) {
    const snapshot = contentEl.cloneNode(true);
    showPrintPreview(snapshot, (pageStyle) => {
      printIsolatedArtifact(snapshot, { ...options, pageStyle, preview: false });
    }, () => options.onAfterPrint?.("cancelled"), {
      ...options, name: options.title + " Print Preview", framePreview: true, preview: false,
    });
    return true;
  }
  const clone = clonePrintArtifact(contentEl, !!options.mode);
  const target = options.previewTarget;
  const stylesheetLinks = [...document.querySelectorAll('link[rel="stylesheet"][href]')]
    .map((link) => `<link rel="stylesheet" href="${escapeAttr(link.href)}">`)
    .join("");
  const dynamicPrintCss = options.pageStyle ?? document.getElementById("appPrintStyle")?.textContent ?? "";
  const title = String(options.title || document.title || "Print");
  const bodyClass = String(options.bodyClass || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  const frame = document.createElement("iframe");
  const frameId = `isolatedPrintFrame-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let finished = false;
  let cleanupTimer = null;

  const paper = printPaperGeometry(dynamicPrintCss);
  frame.id = frameId;
  frame.className = "isolated-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = [
    "position:fixed",
    `width:${paper.width}in`,
    `height:${paper.height}in`,
    "left:-20000px",
    "top:0",
    "border:0",
    "opacity:0",
    "pointer-events:none",
  ].join(";");

  if (target) {
    frame.className = "print-preview-document";
    frame.title = title;
    frame.setAttribute("scrolling", "no");
    frame.removeAttribute("aria-hidden");
    frame.style.cssText = `display:block;border:0;width:100%;height:${paper.innerHeight}in`;
  }

  const afterPrint = () => finish("returned");
  const finish = (result) => {
    if (finished) return;
    finished = true;
    if (cleanupTimer) window.clearTimeout(cleanupTimer);
    window.removeEventListener("afterprint", afterPrint);
    frame.remove();
    if (typeof options.onAfterPrint === "function") options.onAfterPrint(result);
  };

  frame.addEventListener(
    "load",
    () => {
      const frameWindow = frame.contentWindow;
      if (!frameWindow) {
        finish("error");
        return;
      }

      if (target) {
        if (options.mode) {
          const doc = frame.contentDocument;
          doc.body.className = "";
          doc.body.dataset.printMode = options.mode;
          if (options.profile) {
            doc.body.dataset.wbPrintSize = options.profile.id;
            doc.body.style.setProperty("--wristband-print-width", options.profile.width);
            doc.body.style.setProperty("--wristband-print-height", options.profile.height);
            doc.documentElement.style.setProperty("--wb-font-adjust", getComputedStyle(document.documentElement).getPropertyValue("--wb-font-adjust"));
          }
        }
        displayPrintFrame(frame, options, paper);
        return;
      }
      // Use the visible app's frames because WebKit can suspend animation
      // frames inside the offscreen print document.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (finished) return;
          frameWindow.addEventListener("afterprint", afterPrint, { once: true });
          window.addEventListener("afterprint", afterPrint, { once: true });
          try {
            frameWindow.focus();
            if (!requestBrowserPrint(frameWindow)) finish("refused");
          } catch (error) {
            console.error("isolated print failed", error);
            finish("error");
          }
        });
      });
    },
    { once: true },
  );

  // Browsers normally emit afterprint for both Save and Cancel. Keep a quiet
  // cleanup guard for browser extensions or native dialog failures that do not.
  if (!target) cleanupTimer = window.setTimeout(() => finish("timeout"), 60000);
  frame.srcdoc = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <base href="${escapeAttr(location.href)}">
    <title>${escapeHtml(title)}</title>
    ${stylesheetLinks}
    <style>
      @media print {
        @page { size: letter; margin: 0.25in; }
        html, body {
          width: auto !important;
          min-width: 0 !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: visible !important;
          background: #fff !important;
        }
        body.print-isolated-artifact {
          display: block !important;
          scrollbar-gutter: auto !important;
        }
        body.print-isolated-artifact .script-preview {
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          overflow: visible !important;
          scrollbar-gutter: auto !important;
        }
      }
      /* This must come after the isolated fallback. A caller's selected
         paper/orientation is authoritative for the native print dialog. */
      ${dynamicPrintCss}
    </style>
  </head>
  <body class="print-script print-isolated-artifact ${escapeAttr(bodyClass)}">${clone.outerHTML}</body>
</html>`;
  (target || document.body).appendChild(frame);
  return true;
}

/**
 * Show a styled alert modal (replaces alert())
 * @param {string} message - The message to display
 * @param {object} opts - Options: { title, icon, iconName }
 * @returns {Promise<void>}
 */
let _modalIdCounter = 0;

function _openCustomModalLayer(overlay, id) {
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id,
      exclusive: false,
      trapFocus: false,
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
  }
}

function _closeCustomModalLayer(overlay) {
  if (typeof closeLayer !== "function") return;
  closeLayer(overlay, { returnFocus: false });
}

// Communication controls share a local Tabler sprite. Button text or an
// accessible label supplies the name, so the graphic is decorative.
// Advance the sprite filename here, in index.html, and in sw.js when icons
// change. Existing service workers ignore query strings on asset cache hits.
function communicationIcon(name) {
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]*$/.test(name)) return "";
  return `<svg class="communication-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="./icons/communication-v2.svg#${name}"></use></svg>`;
}

function showModal(message, opts = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = opts.returnFocus || document.activeElement;
    const title = opts.title || "Notice";
    const icon = communicationIcon(opts.iconName) ||
      (opts.icon ? escapeHtml(opts.icon) : communicationIcon("message-circle"));
    const mid = ++_modalIdCounter;
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}" aria-describedby="modalBody${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        <div class="custom-modal-body" id="modalBody${mid}">${formatModalMessage(message)}</div>
        <div class="custom-modal-actions">
          <button class="btn btn-primary custom-modal-btn" id="modalOkBtn${mid}">OK</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const okBtn = overlay.querySelector(`#modalOkBtn${mid}`);
    requestAnimationFrame(() => {
      // The hidden overlay cannot receive focus before it becomes visible.
      overlay.classList.add("visible");
      const id = `custom-modal-${mid}`;
      if (typeof openLayer === "function") {
        openLayer(overlay, {
          id,
          exclusive: false,
          initialFocus: okBtn,
          returnFocus: previouslyFocused,
          onEscape: close,
        });
      } else {
        _openCustomModalLayer(overlay, id);
        okBtn.focus({ preventScroll: true });
      }
    });

    function close() {
      const managedReturn = opts.returnFocus && typeof closeLayer === "function" && closeLayer(overlay);
      if (!managedReturn) _closeCustomModalLayer(overlay);
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => {
        overlay.remove();
        if (!managedReturn && previouslyFocused?.isConnected)
          previouslyFocused.focus();
      }, 200);
      resolve();
    }

    okBtn.addEventListener("click", close);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    });
  });
}

/**
 * Fire a short haptic vibration. No-op on iOS (vibrate not supported).
 * @param {number|number[]} [pattern=5] - vibration ms or pattern array
 */
function vibrateHaptic(pattern) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(pattern ?? 5);
  }
}

/**
 * Show a toast notification
 * @param {string} message - Text to display
 * @param {number|object} durationOrOpts - Duration in ms, or options object
 *   Options: {
 *     duration: 2000,
 *     type: 'success'|'error'|'warning'|'info',
 *     persistent: false, // modal warnings/errors default to dismissible notices
 *     dismissOnAction: true,
 *     actionLabel: 'Reload',
 *     action: 'reloadPage'
 *   }
 */
function showToast(message, durationOrOpts = 2000) {
  let duration = 2000;
  let type = null;
  let actionLabel = "";
  let action = "";
  let persistent = false;
  let dismissOnAction = true;
  let dismissWithLayer = "";

  if (typeof durationOrOpts === "object") {
    duration = durationOrOpts.duration || 2000;
    type = durationOrOpts.type || null;
    actionLabel = String(durationOrOpts.actionLabel || "");
    action = typeof durationOrOpts.action === "function"
      ? durationOrOpts.action
      : String(durationOrOpts.action || "");
    persistent = durationOrOpts.persistent === true;
    dismissOnAction = durationOrOpts.dismissOnAction !== false;
    if (!persistent && durationOrOpts.persistent !== false &&
        (type === "warning" || type === "error") &&
        document.body.classList.contains("app-layer-locked")) {
      persistent = true;
      dismissWithLayer = getActiveLayerState()?.id || "";
    }
  } else {
    duration = durationOrOpts;
  }

  // A message that asks the coach to make a safety decision must remain
  // readable. Routine confirmations should not erase it before they can act.
  const existing = document.querySelector(".toast");
  if (existing?.dataset.persistent === "true" && !persistent) return existing;
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  if (persistent) {
    toast.classList.add("toast-persistent");
    toast.dataset.persistent = "true";
  }
  if (dismissWithLayer) toast.dataset.dismissWithLayer = dismissWithLayer;
  if (type) toast.classList.add("toast-" + type);
  if (type === "error") vibrateHaptic([8, 40, 8]);

  toast.textContent = String(message || "");
  if (actionLabel && action) {
    const actionButton = document.createElement("button");
    actionButton.type = "button";
    actionButton.className = "btn btn-sm btn-ghost-current btn-inline-offset-sm";
    if (typeof action === "function") {
      // A navigation can be canceled by the browser's leave-page prompt.
      actionButton.addEventListener("click", () => {
        action();
        if (dismissOnAction) toast.remove();
      });
    } else {
      actionButton.dataset.action = action;
    }
    actionButton.textContent = actionLabel;
    toast.append(" ", actionButton);
  }
  if (persistent) {
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "toast-dismiss";
    dismissButton.setAttribute("aria-label", "Dismiss notification");
    dismissButton.textContent = "×";
    dismissButton.addEventListener("click", (event) => {
      event.stopPropagation();
      toast.remove();
    });
    toast.append(" ", dismissButton);
  }
  document.body.appendChild(toast);

  // Announce to screen readers via live region
  const announcer = document.getElementById("liveAnnouncer");
  if (announcer) {
    announcer.textContent = String(message || "");
  }

  // Trigger animation
  toast.style.setProperty("--toast-duration", duration + "ms");
  if (!persistent) {
    toast.addEventListener(
      "click",
      () => {
        toast.classList.remove("show");
        setTimeout(() => toast.remove(), 300);
      },
      { once: true },
    );
  }
  setTimeout(() => toast.classList.add("show"), 10);

  // Remove after duration
  if (!persistent) {
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }
  return toast;
}

/**
 * Show a styled confirm modal (replaces confirm())
 * @param {string} message - The message to display
 * @param {object} opts - Options: { title, icon, iconName, confirmText, cancelText, danger, returnFocus, mount }
 * @returns {Promise<boolean>}
 */
function showConfirm(message, opts = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = opts.returnFocus || document.activeElement;
    const title = opts.title || "Confirm";
    const icon = communicationIcon(opts.iconName) ||
      (opts.icon ? escapeHtml(opts.icon) : communicationIcon("help-circle"));
    const confirmText = opts.confirmText || "OK";
    const cancelText = opts.cancelText || "Cancel";
    const danger = opts.danger || false;
    const mid = ++_modalIdCounter;

    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}" aria-describedby="modalBody${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        <div class="custom-modal-body" id="modalBody${mid}">${formatModalMessage(message)}</div>
        <div class="custom-modal-actions">
          <button class="btn custom-modal-btn custom-modal-cancel" id="modalCancelBtn${mid}">${escapeHtml(cancelText)}</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"} custom-modal-btn" id="modalConfirmBtn${mid}">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;
    const mount = opts.mount instanceof HTMLElement ? opts.mount : document.body;
    mount.appendChild(overlay);

    const confirmBtn = overlay.querySelector(`#modalConfirmBtn${mid}`);
    const cancelBtn = overlay.querySelector(`#modalCancelBtn${mid}`);
    const initialFocus = danger ? cancelBtn : confirmBtn;
    const id = `custom-modal-${mid}`;
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        id,
        exclusive: false,
        initialFocus,
        returnFocus: previouslyFocused,
        onEscape: () => close(false),
      });
    } else {
      _openCustomModalLayer(overlay, id);
    }
    const openingFrame = requestAnimationFrame(() => {
      overlay.classList.add("visible");
      initialFocus.focus({ preventScroll: true });
    });

    function close(result) {
      cancelAnimationFrame(openingFrame);
      if (typeof closeLayer === "function") closeLayer(overlay);
      else previouslyFocused?.focus?.();
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => overlay.remove(), 200);
      resolve(result);
    }

    confirmBtn.addEventListener("click", () => close(true));
    cancelBtn.addEventListener("click", () => close(false));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(false);
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      }
    });
  });
}

/**
 * Show a styled prompt modal (replaces prompt())
 * @param {string} message - The prompt message
 * @param {string} defaultValue - Default input value
 * @param {object} opts - Options: { title, icon, iconName, placeholder, confirmText }
 * @returns {Promise<string|null>} The entered value or null if cancelled
 */
function showPrompt(message, defaultValue = "", opts = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const title = opts.title || "Input";
    const icon = communicationIcon(opts.iconName) ||
      (opts.icon ? escapeHtml(opts.icon) : communicationIcon("pencil"));
    const placeholder = opts.placeholder || "";
    const confirmText = opts.confirmText || "OK";
    const mid = ++_modalIdCounter;

    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}" aria-describedby="modalBody${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        <div class="custom-modal-body" id="modalBody${mid}">${formatModalMessage(message)}</div>
        <div class="custom-modal-input-wrap">
          <input type="text" class="custom-modal-input" id="modalInput${mid}"
                 value="${escapeAttr(defaultValue)}" placeholder="${escapeAttr(placeholder)}">
        </div>
        <div class="custom-modal-actions">
          <button class="btn custom-modal-btn custom-modal-cancel" id="modalCancelBtn${mid}">Cancel</button>
          <button class="btn btn-primary custom-modal-btn" id="modalConfirmBtn${mid}">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;
    const mount = opts.mount instanceof HTMLElement ? opts.mount : document.body;
    mount.appendChild(overlay);

    const input = overlay.querySelector(`#modalInput${mid}`);
    if (opts.maxLength) input.maxLength = opts.maxLength;
    if (opts.extraContent) input.after(opts.extraContent);
    const confirmBtn = overlay.querySelector(`#modalConfirmBtn${mid}`);
    const cancelBtn = overlay.querySelector(`#modalCancelBtn${mid}`);
    requestAnimationFrame(() => {
      // A hidden prompt cannot focus its input.
      overlay.classList.add("visible");
      const id = `custom-modal-${mid}`;
      if (typeof openLayer === "function") {
        openLayer(overlay, {
          id,
          exclusive: false,
          initialFocus: input,
          returnFocus: previouslyFocused,
          onEscape: () => close(null),
        });
      } else {
        _openCustomModalLayer(overlay, id);
        input.focus({ preventScroll: true });
      }
      input.select();
    });

    function close(value) {
      // Restore focus before resolving so the next prompt can capture its opener.
      if (typeof closeLayer === "function") closeLayer(overlay);
      else previouslyFocused?.focus?.();
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => overlay.remove(), 200);
      resolve(value);
    }

    confirmBtn.addEventListener("click", () => close(input.value));
    cancelBtn.addEventListener("click", () => close(null));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        close(input.value);
      }
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(null);
      }
    });
  });
}

/**
 * Show a choice modal — confirm with custom labels for two choices
 * Like confirm but with descriptive button labels instead of OK/Cancel
 * @param {string} message
 * @param {object} opts - { title, icon, option1, option2, returnFocus }
 * @returns {Promise<string|null>} "option1", "option2", or null if dismissed
 */
function showChoice(message, opts = {}) {
  return new Promise((resolve) => {
    if (opts.signal?.aborted) return resolve(null);
    const previouslyFocused = opts.returnFocus || document.activeElement;
    const title = opts.title || "Choose";
    const icon = opts.icon ? escapeHtml(opts.icon) : communicationIcon("arrows-exchange");

    // Support two APIs:
    // 1. Legacy: { option1: "Label", option2: "Label" } → returns "option1" / "option2"
    // 2. New:    { choices: [{ label, value, icon? }] } → returns the chosen value
    const choices = opts.choices || null;

    let buttonsHtml = "";
    if (choices && Array.isArray(choices)) {
      buttonsHtml = choices
        .map((c, i) => {
          const btnClass =
            i === 0
              ? "btn-primary"
              : c.value === "cancel"
                ? "custom-modal-cancel"
                : "btn-secondary";
          const iconStr = c.icon ? `${escapeHtml(c.icon)} ` : "";
          return `<button class="btn ${btnClass} custom-modal-btn custom-modal-btn-full" data-choice-value="${escapeAttr(c.value)}">${iconStr}${escapeHtml(c.label)}</button>`;
        })
        .join("");
    } else {
      const option1 = opts.option1 || "Option 1";
      const option2 = opts.option2 || "Option 2";
      buttonsHtml = `
        <button class="btn btn-primary custom-modal-btn custom-modal-btn-full" data-choice-value="option1">${escapeHtml(option1)}</button>
        <button class="btn btn-secondary custom-modal-btn custom-modal-btn-full" data-choice-value="option2">${escapeHtml(option2)}</button>
      `;
    }

    const mid = ++_modalIdCounter;
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}" aria-describedby="modalBody${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        <div class="custom-modal-body" id="modalBody${mid}">${formatModalMessage(message)}</div>
        <div class="custom-modal-actions custom-modal-actions-stacked">
          ${buttonsHtml}
          ${choices ? "" : '<button class="btn custom-modal-btn custom-modal-cancel custom-modal-btn-full" data-choice-value="__cancel__">Cancel</button>'}
        </div>
      </div>
    `;
    if (opts.form) {
      overlay.querySelector(".custom-modal-body").append(opts.form);
      overlay.querySelector(".custom-modal").classList.add("custom-modal-wide");
    }
    document.body.appendChild(overlay);
    const firstBtn = overlay.querySelector("[data-choice-value]");
    const firstInput = opts.form?.querySelector("input:not(:disabled)");
    const id = `custom-modal-${mid}`;
    const managed = Boolean(opts.returnFocus && typeof openLayer === "function");
    if (managed) {
      openLayer(overlay, {
        id,
        exclusive: false,
        initialFocus: firstInput || firstBtn,
        returnFocus: previouslyFocused,
        onEscape: () => close(null),
      });
    } else {
      _openCustomModalLayer(overlay, id);
    }
    const openingFrame = requestAnimationFrame(() => {
      overlay.classList.add("visible");
      (firstInput || firstBtn)?.focus();
    });

    let closed = false;
    const abort = () => close(null);
    function close(val) {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(openingFrame);
      opts.signal?.removeEventListener("abort", abort);
      if (managed) closeLayer(overlay);
      else _closeCustomModalLayer(overlay);
      overlay.classList.remove("visible");
      if (managed) {
        overlay.style.pointerEvents = "none";
        overlay.setAttribute("aria-hidden", "true");
      }
      function finishClose() {
        overlay.remove();
        if (!managed && document.activeElement === document.body && previouslyFocused?.isConnected)
          previouslyFocused.focus();
      }
      if (opts.signal?.aborted) finishClose();
      else setTimeout(finishClose, 200);
      resolve(val === "__cancel__" ? null : val);
    }
    opts.signal?.addEventListener("abort", abort, { once: true });

    // Attach click handlers to all choice buttons
    overlay.querySelectorAll("[data-choice-value]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-choice-value");
        if (opts.form && val !== "cancel" && val !== "__cancel__" && !opts.form.reportValidity()) return;
        close(val);
      });
    });

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(null);
      }
    });
  });
}

/**
 * Show a list-picker modal (replaces prompt-based selection lists)
 * @param {string} message - Description text
 * @param {Array<{label: string, sublabel?: string, value: any}>} items
 * @param {object} opts - { title, icon, iconName }
 * @returns {Promise<any|null>} The selected item's value or null
 */
function showListPicker(message, items, opts = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = opts.returnFocus || document.activeElement;
    let closed = false;
    const title = opts.title || "Select";
    const icon = communicationIcon(opts.iconName) ||
      (opts.icon ? escapeHtml(opts.icon) : communicationIcon("clipboard-list"));
    const modalClass = opts.modalClass ? ` ${escapeAttr(opts.modalClass)}` : "";

    const itemsHtml = items
      .map((item, i) => {
        const itemClasses = [
          "custom-modal-list-item",
          item.recommended ? "is-recommended" : "",
        ].filter(Boolean).join(" ");

        return `
      <div class="${itemClasses}" data-index="${i}" role="button" tabindex="0" aria-label="${escapeAttr(item.ariaLabel || item.label)}">
        <span class="custom-modal-list-num">${i + 1}</span>
        <div class="custom-modal-list-text">
          ${item.eyebrow ? `<span class="custom-modal-list-eyebrow">${escapeHtml(item.eyebrow)}</span>` : ""}
          <span class="custom-modal-list-label">${escapeHtml(item.label)}</span>
          ${item.sublabel ? `<span class="custom-modal-list-sub">${escapeHtml(item.sublabel)}</span>` : ""}
          ${item.meta ? `<span class="custom-modal-list-meta">${escapeHtml(item.meta)}</span>` : ""}
        </div>
        ${(item.badge || item.ctaLabel)
            ? `<div class="custom-modal-list-side">
              ${item.badge ? `<span class="custom-modal-list-badge">${escapeHtml(item.badge)}</span>` : ""}
              ${item.ctaLabel ? `<span class="custom-modal-list-cta">${escapeHtml(item.ctaLabel)}</span>` : ""}
            </div>`
            : ""}
      </div>
    `;
      })
      .join("");

    const mid = ++_modalIdCounter;
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal custom-modal-wide${modalClass}" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        ${message ? `<div class="custom-modal-body">${formatModalMessage(message)}</div>` : ""}
        <div class="custom-modal-list">${itemsHtml}</div>
        <div class="custom-modal-actions">
          <button class="btn custom-modal-btn custom-modal-cancel" id="modalCancelBtn">Cancel</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const cancelButton = overlay.querySelector("#modalCancelBtn");
    const id = `custom-modal-${mid}`;
    const initialFocus = overlay.querySelector(".custom-modal-list-item") || cancelButton;
    if (opts.returnFocus && typeof openLayer === "function") {
      openLayer(overlay, {
        id,
        exclusive: false,
        initialFocus,
        returnFocus: previouslyFocused,
        onEscape: () => close(null),
        scrollElement: overlay.querySelector(".custom-modal-list"),
      });
    } else {
      _openCustomModalLayer(overlay, id);
    }
    requestAnimationFrame(() => {
      if (closed) return;
      overlay.classList.add("visible");
      initialFocus.focus({ preventScroll: true });
    });

    function close(val) {
      if (closed) return;
      closed = true;
      // A picker can hand off straight to another prompt. Return focus before
      // resolving so the outgoing transition cannot steal it from that prompt.
      if (typeof closeLayer === "function") closeLayer(overlay);
      else previouslyFocused?.focus?.();
      overlay.classList.remove("visible");
      overlay.style.pointerEvents = "none";
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => overlay.remove(), 200);
      resolve(val);
    }

    overlay.querySelectorAll(".custom-modal-list-item").forEach((el) => {
      const handleSelect = () => {
        const idx = parseInt(el.dataset.index, 10);
        close(items[idx].value);
      };

      el.addEventListener("click", handleSelect);
      el.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        handleSelect();
      });
    });

    cancelButton.addEventListener("click", () => close(null));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(null);
      }
    });
  });
}

const SHARED_CUSTOM_TAG_DISPLAY_MODES = {
  full: { label: "Full", shortLabel: "Full" },
  "no-vowels": { label: "No Vowels", shortLabel: "NV" },
  initial: { label: "First Letter", shortLabel: "1L" },
};

function normalizeSharedCustomTagDisplayMode(mode) {
  return SHARED_CUSTOM_TAG_DISPLAY_MODES[mode] ? mode : "full";
}

function normalizeSharedCustomTagValue(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeSharedCustomTagEntry(entry) {
  const rawValue = typeof entry === "string" ? entry : entry?.value || "";
  const value = normalizeSharedCustomTagValue(rawValue);
  if (!value) return null;
  return {
    value,
    display: normalizeSharedCustomTagDisplayMode(entry?.display),
  };
}

function getSharedCustomTagEntries(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeSharedCustomTagEntry(entry)).filter(Boolean);
  }
  return String(value)
    .split(/[;,|]+/)
    .map((item) => normalizeSharedCustomTagEntry(item))
    .filter(Boolean);
}

function formatSharedCustomTagEntryText(entry) {
  const normalizedEntry = normalizeSharedCustomTagEntry(entry);
  if (!normalizedEntry) return "";

  if (normalizedEntry.display === "no-vowels") {
    return removeVowels(normalizedEntry.value) || normalizedEntry.value.charAt(0);
  }
  if (normalizedEntry.display === "initial") {
    return normalizedEntry.value.charAt(0).toUpperCase();
  }
  return normalizedEntry.value;
}

function getSharedCustomTagModeMeta(mode) {
  return SHARED_CUSTOM_TAG_DISPLAY_MODES[normalizeSharedCustomTagDisplayMode(mode)];
}

function showCustomTagEditorModal(opts = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const title = opts.title || "Edit Tags";
    const icon = opts.icon ? escapeHtml(opts.icon) : communicationIcon("hash");
    const message = opts.message || "";
    const placeholder = opts.placeholder || "Add a tag";
    let entries = getSharedCustomTagEntries(opts.initialEntries);
    const mid = ++_modalIdCounter;
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.innerHTML = `
      <div class="custom-modal custom-modal-wide custom-tag-editor-modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle${mid}">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">${icon}</span>
          <h3 class="custom-modal-title" id="modalTitle${mid}">${escapeHtml(title)}</h3>
        </div>
        ${message ? `<div class="custom-modal-body">${formatModalMessage(message)}</div>` : ""}
        <div class="custom-tag-editor-input-row">
          <input type="text" class="custom-modal-input custom-tag-editor-input" id="customTagEditorInput${mid}" placeholder="${escapeHtml(placeholder)}" />
          <button type="button" class="btn btn-primary custom-modal-btn" id="customTagEditorAdd${mid}">Add</button>
        </div>
        <div class="custom-tag-editor-helper">Click a mode pill to cycle Full, NV, and 1L for each tag.</div>
        <div class="custom-tag-editor-list" id="customTagEditorList${mid}"></div>
        <div class="custom-modal-actions">
          <button class="btn custom-modal-btn custom-modal-cancel" id="customTagEditorCancel${mid}">Cancel</button>
          <button class="btn btn-primary custom-modal-btn" id="customTagEditorSave${mid}">Save</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    _openCustomModalLayer(overlay, `custom-modal-${mid}`);
    requestAnimationFrame(() => overlay.classList.add("visible"));

    const listEl = overlay.querySelector(`#customTagEditorList${mid}`);
    const inputEl = overlay.querySelector(`#customTagEditorInput${mid}`);

    const renderEntries = () => {
      if (!entries.length) {
        listEl.innerHTML = '<div class="custom-tag-editor-empty">No tags added yet.</div>';
        return;
      }

      listEl.innerHTML = entries
        .map((entry, index) => {
          const modeMeta = getSharedCustomTagModeMeta(entry.display);
          return `
            <div class="custom-tag-editor-chip">
              <span class="custom-tag-editor-value">${escapeHtml(entry.value)}</span>
              <button type="button" class="custom-tag-editor-mode" data-index="${index}" data-action="cycle" title="Display mode: ${escapeHtml(modeMeta.label)}">${escapeHtml(modeMeta.shortLabel)}</button>
              <button type="button" class="custom-tag-editor-remove" data-index="${index}" data-action="remove" aria-label="Remove ${escapeHtml(entry.value)}">×</button>
            </div>
          `;
        })
        .join("");
    };

    const addEntry = () => {
      const nextValue = normalizeSharedCustomTagValue(inputEl.value);
      if (!nextValue) return;
      if (!entries.some((entry) => entry.value === nextValue)) {
        entries.push({ value: nextValue, display: "full" });
      }
      inputEl.value = "";
      inputEl.focus();
      renderEntries();
    };

    const close = (value) => {
      _closeCustomModalLayer(overlay);
      overlay.classList.remove("visible");
      setTimeout(() => {
        overlay.remove();
        if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
      }, 200);
      resolve(value);
    };

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) close(null);
      const btn = event.target.closest("[data-action]");
      if (!btn) return;
      const index = parseInt(btn.dataset.index, 10);
      if (!Number.isInteger(index) || !entries[index]) return;
      if (btn.dataset.action === "remove") {
        entries = entries.filter((_, idx) => idx !== index);
      } else if (btn.dataset.action === "cycle") {
        const current = entries[index];
        const nextDisplay =
          current.display === "full"
            ? "no-vowels"
            : current.display === "no-vowels"
              ? "initial"
              : "full";
        entries[index] = { ...current, display: nextDisplay };
      }
      renderEntries();
    });

    overlay.querySelector(`#customTagEditorAdd${mid}`).addEventListener("click", addEntry);
    overlay.querySelector(`#customTagEditorCancel${mid}`).addEventListener("click", () => close(null));
    overlay.querySelector(`#customTagEditorSave${mid}`).addEventListener("click", () => close(entries));
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(null);
      }
      if (event.key === "Enter" && document.activeElement === inputEl) {
        event.preventDefault();
        addEntry();
      }
    });

    renderEntries();
    requestAnimationFrame(() => {
      overlay.classList.add("visible");
      inputEl.focus();
    });
  });
}

/**
 * Format message text for modal — converts \n to <br> and wraps in <p>
 */
function formatModalMessage(msg) {
  if (!msg) return "";
  const html = String(msg)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => `<p>${line}</p>`)
    .join("");
  return typeof sanitizeHTML === "function"
    ? sanitizeHTML(html)
    : `<p>${escapeHtml(msg).replace(/\n+/g, "</p><p>")}</p>`;
}

const TEAM_ASSIGNMENT_SLOTS = [
  { key: "qb", defaultLabel: "QB", row: 0 },
  { key: "rb", defaultLabel: "RB", row: 0 },
  { key: "h", defaultLabel: "H", row: 0 },
  { key: "x", defaultLabel: "X", row: 0 },
  { key: "z", defaultLabel: "Z", row: 0 },
  { key: "y", defaultLabel: "Y", row: 1 },
  { key: "lt", defaultLabel: "LT", row: 1 },
  { key: "lg", defaultLabel: "LG", row: 1 },
  { key: "c", defaultLabel: "C", row: 1 },
  { key: "rg", defaultLabel: "RG", row: 1 },
  { key: "rt", defaultLabel: "RT", row: 1 },
];


/**
 * Toggle a collapsible panel section (display options, integration, etc.)
 * Used across script, wristband, and callsheet modules.
 */
function toggleCollapsiblePanel(headerEl) {
  const content = headerEl.nextElementSibling;
  if (!content) return;
  content.classList.toggle("collapsed");
  const isCollapsed = content.classList.contains("collapsed");

  const panelKey = headerEl.dataset.panelKey;
  if (panelKey) {
    setTeamSettingsPanelCollapsed(panelKey, isCollapsed);
  }

  if (headerEl.hasAttribute("aria-expanded")) {
    headerEl.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
  }

  const icon = headerEl.querySelector(".toggle-icon");
  if (icon) icon.textContent = isCollapsed ? "▶" : "▼";
}

function formatDownOrdinal(down) {
  const labels = { "1": "1st", "2": "2nd", "3": "3rd", "4": "4th" };
  return playPreferenceLabels("preferredDown", down)
    .map((value) => Object.hasOwn(labels, value) ? labels[value] : value)
    .join(" / ");
}

/**
 * Escape HTML for safe insertion — shared across all modules
 */
function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build checkbox filter HTML for a container.
 * Eliminates duplicate checkbox-generation blocks across modules.
 * @param {string} containerId - DOM element id to populate
 * @param {string[]} values - Sorted unique filter values
 * @param {string} filterType - Key passed to the toggle function (e.g. 'type', 'tempo')
 * @param {string} changeFnName - Global change handler (e.g. 'toggleScriptCheckbox')
 * @param {string[]} selectedValues - Filter values to keep checked when rebuilding
 */
function buildCheckboxFilterGroup(
  containerId,
  values,
  filterType,
  changeFnName,
  selectedValues = [],
) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const selected = new Set(selectedValues);
  container.innerHTML = values
    .map((value) => {
      const checked = selected.has(value);
      const escaped = escapeHtml(value);
      const label = filterType === "down" ? escapeHtml(formatDownOrdinal(value)) : escaped;
      return `
        <label data-filter-type="${filterType}" data-filter-value="${escaped}"${checked ? ' class="checked"' : ""}>
          <input type="checkbox" value="${escaped}" data-onchange="${changeFnName}" data-pass="event"${checked ? " checked" : ""}> ${label}
        </label>
      `;
    })
    .join("");
}

/**
 * Debounce — returns a function that delays invoking fn until after wait ms
 * have elapsed since the last invocation. Useful for search inputs, resize, etc.
 */
function debounce(fn, wait = 150) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

// ============ Lightweight Performance Instrumentation ============
const perfMonitor = (() => {
  const samples = [];
  const MAX_SAMPLES = 120;
  const SLOW_MS = 32;

  function enabled() {
    try {
      return (
        localStorage.getItem("bcoPerf") === "1" ||
        new URLSearchParams(window.location.search).has("perf")
      );
    } catch (_e) {
      return false;
    }
  }

  function record(name, durationMs, meta = {}) {
    if (!enabled() || typeof performance === "undefined") return null;
    const sample = {
      name,
      durationMs: Math.round(durationMs * 100) / 100,
      at: new Date().toISOString(),
      ...meta,
    };
    samples.push(sample);
    if (samples.length > MAX_SAMPLES) samples.shift();
    if (sample.durationMs >= SLOW_MS) {
      console.debug("[perf]", sample.name, sample.durationMs + "ms", meta);
    }
    return sample;
  }

  function measure(name, fn, meta = {}) {
    if (!enabled() || typeof performance === "undefined") return fn();
    const startedAt = performance.now();
    try {
      const result = fn();
      if (result && typeof result.then === "function") {
        return result.finally(() => {
          record(name, performance.now() - startedAt, meta);
        });
      }
      record(name, performance.now() - startedAt, meta);
      return result;
    } catch (err) {
      record(name, performance.now() - startedAt, { ...meta, error: true });
      throw err;
    }
  }

  function getSamples(name = "") {
    return name ? samples.filter((sample) => sample.name === name) : [...samples];
  }

  function clear() {
    samples.length = 0;
  }

  function report() {
    const grouped = getSamples().reduce((acc, sample) => {
      const row = acc[sample.name] || {
        name: sample.name,
        count: 0,
        totalMs: 0,
        maxMs: 0,
      };
      row.count += 1;
      row.totalMs += sample.durationMs;
      row.maxMs = Math.max(row.maxMs, sample.durationMs);
      acc[sample.name] = row;
      return acc;
    }, {});
    const rows = Object.values(grouped).map((row) => ({
      name: row.name,
      count: row.count,
      avgMs: Math.round((row.totalMs / row.count) * 100) / 100,
      maxMs: Math.round(row.maxMs * 100) / 100,
    }));
    console.table(rows);
    return rows;
  }

  return {
    get enabled() {
      return enabled();
    },
    record,
    measure,
    getSamples,
    clear,
    report,
  };
})();

if (typeof window !== "undefined") {
  window.perfMonitor = perfMonitor;
}

// ============ RAF Render Coalescing ============
/**
 * Create a render function that coalesces multiple calls within the same frame
 * into a single execution via requestAnimationFrame.
 * @param {Function} renderFn - The render function to wrap
 * @returns {Function} Coalesced render function
 */
function createRAFRenderer(renderFn) {
  let scheduled = false;
  let lastArgs = null;
  let lastThis = null;
  return function (...args) {
    lastArgs = args;
    lastThis = this;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const callArgs = lastArgs || [];
      const callThis = lastThis;
      lastArgs = null;
      lastThis = null;
      const label = `render:${renderFn.name || "anonymous"}`;
      perfMonitor.measure(label, () => renderFn.apply(callThis, callArgs), {
        args: callArgs.length,
      });
    });
  };
}

/**
 * Safe JSON parse with fallback — use instead of raw JSON.parse on external data
 */
function safeJSONParse(str, fallback) {
  if (str === null || str === undefined) return fallback;
  try {
    return JSON.parse(str);
  } catch (e) {
    console.warn("safeJSONParse failed:", e.message);
    return fallback;
  }
}

/**
 * Safe deep clone — uses native structuredClone (faster, handles more types)
 * Falls back to JSON round-trip for older browsers.
 */
function safeDeepClone(obj) {
  try {
    if (typeof structuredClone === "function") {
      return structuredClone(obj);
    }
    return JSON.parse(JSON.stringify(obj));
  } catch (e) {
    console.warn("safeDeepClone failed:", e.message);
    if (Array.isArray(obj)) return [...obj];
    if (obj && typeof obj === "object") return { ...obj };
    return obj;
  }
}

/**
 * Get emoji for personnel grouping
 * @param {string} personnel - Personnel grouping (color name like "Red", "Blue", etc.)
 * @param {boolean} useSquares - Use square emojis instead of circles
 * @returns {string} Emoji representation
 */
function getPersonnelEmoji(personnel, useSquares = false) {
  if (!personnel) return "";

  const p = String(personnel).toLowerCase().trim();

  const circleMap = {
    red: "🔴",
    blue: "🔵",
    green: "🟢",
    yellow: "🟡",
    orange: "🟠",
    purple: "🟣",
    brown: "🟤",
    white: "⚪",
    black: "⚫",
    navy: "⚓",
    meat: "🥩",
    marc: "☠️",
    star: "⭐",
    irish: "☘️",
    sky: "🌤️",
    gold: "🏅",
    moon: "🌙",
    sun: "☀️",
  };

  const squareMap = {
    red: "🟥",
    blue: "🟦",
    green: "🟩",
    yellow: "🟨",
    orange: "🟧",
    purple: "🟪",
    brown: "🟫",
    white: "⬜",
    black: "⬛",
    navy: "⚓",
    meat: "🥩",
    marc: "☠️",
    star: "⭐",
    irish: "☘️",
    sky: "🌤️",
    gold: "🏅",
    moon: "🌙",
    sun: "☀️",
  };

  const map = useSquares ? squareMap : circleMap;
  return map[p] || "";
}

/**
 * Remove vowels from a string (for abbreviated display)
 * @param {string} str - Input string
 * @returns {string} String with vowels removed (keeps first letter)
 */
function removeVowels(str) {
  if (!str) return "";
  // Keep first letter, remove vowels from rest
  return str[0] + str.slice(1).replace(/[aeiouAEIOU]/g, "");
}

function shouldForceUppercaseCall(options = {}) {
  return Boolean(options.forceUppercase || options.uppercase || options.allCaps);
}

function formatPlayCallText(value, options = {}) {
  if (value === null || value === undefined || value === "") return "";
  let text = String(value);
  if (options.noVowels) text = removeVowels(text);
  if (shouldForceUppercaseCall(options)) text = text.toUpperCase();
  return text;
}

function transformHtmlTextSegments(html, transform) {
  return String(html || "").replace(/([^<>]+)(?=<|$)/g, (segment) =>
    segment.replace(
      /&(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][a-zA-Z\d]+);|[^&]+/g,
      (token) => token.startsWith("&") ? token : transform(token),
    ),
  );
}

function transformPlayCallHtml(html, options = {}) {
  let output = String(html || "");
  if (options.noVowels) {
    output = transformHtmlTextSegments(output, (text) => removeVowels(text));
  }
  if (shouldForceUppercaseCall(options)) {
    output = transformHtmlTextSegments(output, (text) => text.toUpperCase());
  }
  return output;
}

function splitCoverageValues(value) {
  if (!value) return [];
  const values = [];
  String(value)
    .toLowerCase()
    .split(/[,|;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .forEach((entry) => {
      values.push(entry);
      const combined = entry.match(
        /\b(?:cover|cov|c)?\s*([0-9])\s*\/\s*(?:cover|cov|c)?\s*([0-9])\b/,
      );
      if (combined) {
        values.push(`cover ${combined[1]}`, `cover ${combined[2]}`);
      }
    });
  return [...new Set(values)];
}

/**
 * Get the full play call string with optional formatting
 * @param {Object} play - Play object
 * @param {Object} options - Formatting options
 * @returns {string} Formatted play call string
 */
function getFullCall(play, options = {}) {
  const {
    showEmoji = false,
    useSquares = false,
    underEmoji = false,
    includeLeadMarkers = true,
    boldShifts = false,
    redShifts = false,
    italicMotions = false,
    redMotions = false,
    noVowels = false,
    forceUppercase = false,
    uppercase = false,
    allCaps = false,
    showLineCall = true,
    hideProtection = false,
    highlightHuddle = false,
    highlightCandy = false,
    wrapPlayName = false,
  } = options;
  const textOptions = { noVowels, forceUppercase, uppercase, allCaps };

  // Check if play has "Under" - check the under column or legacy formTag locations
  const hasUnder =
    (play.under && play.under.trim() !== "") ||
    (play.formTag1 && play.formTag1.toLowerCase() === "under") ||
    (play.formTag2 && play.formTag2.toLowerCase() === "under");

  let parts = [];

  // Build full call — escape all user-provided values for safe HTML injection
  if (play.formation) parts.push(escapeHtml(play.formation));
  if (play.formTag1 && !(underEmoji && play.formTag1.toLowerCase() === "under"))
    parts.push(escapeHtml(play.formTag1));
  if (play.formTag2 && !(underEmoji && play.formTag2.toLowerCase() === "under"))
    parts.push(escapeHtml(play.formTag2));
  // Add Under (if not using emoji display for it)
  if (play.under && !(underEmoji && play.under.trim() !== ""))
    parts.push(escapeHtml(play.under));
  if (play.back) parts.push(escapeHtml(play.back));

  // Handle shift with bold/red options
  if (play.shift) {
    let shiftHtml = escapeHtml(play.shift);
    if (boldShifts) shiftHtml = `<b>${shiftHtml}</b>`;
    if (redShifts) shiftHtml = `<span class="text-danger">${shiftHtml}</span>`;
    parts.push(shiftHtml);
  }

  // Handle motion with italic/red options
  if (play.motion) {
    let motionHtml = escapeHtml(play.motion);
    if (italicMotions) motionHtml = `<i>${motionHtml}</i>`;
    if (redMotions) motionHtml = `<span class="text-danger">${motionHtml}</span>`;
    parts.push(motionHtml);
  }

  if (!hideProtection && play.protection) parts.push(escapeHtml(play.protection));
  if (play.play) {
    const playName = escapeHtml(play.play);
    parts.push(
      wrapPlayName
        ? `<span class="wristband-play-name">${playName}</span>`
        : playName,
    );
  }
  if (play.playTag1) parts.push(escapeHtml(play.playTag1));
  if (play.playTag2) parts.push(escapeHtml(play.playTag2));

  let fullCall = parts.join(" ");

  // Add line call in brackets
  if (showLineCall && play.lineCall) {
    const rawLc = formatPlayCallText(play.lineCall, textOptions);
    const lc = escapeHtml(rawLc);
    fullCall += ` <span class="line-call">[${lc}]</span>`;
  }

  // Add emoji prefix
  let prefix = "";
  if (includeLeadMarkers && showEmoji && play.personnel) {
    prefix += `${getPersonnelEmoji(play.personnel, useSquares)} `;
  }
  if (includeLeadMarkers && underEmoji && hasUnder) {
    prefix += "🍑 ";
  }

  fullCall = transformPlayCallHtml(fullCall, textOptions);
  if (prefix) fullCall = prefix + fullCall;

  return fullCall.trim();
}

const PLAY_IDENTITY_FIELDS = {
  name: ["formation", "play"],
  core: ["formation", "play", "personnel"],
  tag: ["formation", "play", "personnel", "type"],
  gameplan: [
    "type",
    "personnel",
    "formation",
    "formTag1",
    "formTag2",
    "under",
    "back",
    "shift",
    "motion",
    "protection",
    "lineCall",
    "play",
    "playTag1",
    "playTag2",
    "basePlay",
    "oneWord",
    "preferredSituation",
    "preferredDown",
    "preferredDistance",
    "preferredHash",
    "preferredFieldPosition",
    "tempo",
    "practiceFront",
    "practiceDefense",
    "practiceCoverage",
    "practiceBlitz",
    "practiceStunt",
    "keyPlayer1",
    "keyPlayer2",
    "keyPlayer3",
    "keyPlayerName1",
    "keyPlayerName2",
    "keyPlayerName3",
    "constraint1",
    "constraint2",
    "constraint3",
    "hitChart1",
    "hitChart2",
    "hitChart3",
    "deadVs",
    "opponent",
    "notes",
  ],
};

function normalizePlayCompareValue(value, options = {}) {
  const raw = value == null ? "" : String(value);
  const spaced = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return options.spaced ? spaced : spaced.replace(/\s+/g, "");
}

function normalizePlayCompareKey(value, options = {}) {
  return String(value || "")
    .split("|")
    .map((part) => normalizePlayCompareValue(part, options))
    .join("|");
}

function normalizePlayIdentityValue(value, options = {}) {
  if (options.canonical || options.compare) {
    return normalizePlayCompareValue(value, options);
  }
  const raw = value == null ? "" : String(value);
  const trimmed = options.trim === false ? raw : raw.trim();
  return options.normalizeCase ? trimmed.toLowerCase() : trimmed;
}

function getPlayIdentityKey(play, mode = "core", options = {}) {
  if (!play) return "";
  const fields = Array.isArray(mode)
    ? mode
    : PLAY_IDENTITY_FIELDS[mode] || PLAY_IDENTITY_FIELDS.core;
  return fields
    .map((field) => normalizePlayIdentityValue(play[field], options))
    .join("|");
}

function getPlayCompareKey(play, mode = "core", options = {}) {
  return getPlayIdentityKey(play, mode, { ...options, canonical: true });
}

function createPlayId(prefix = "play") {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
}

// ── Personnel variants ───────────────────────────────────────────────────
// A personnel variant is a small, explicitly-approved patch over one base
// play. The base `play.personnel` field remains authoritative for every
// legacy record; variants never create a second play identity.
const PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS = Object.freeze([
  "formation",
  "formTag1",
  "formTag2",
  "under",
  "back",
  "shift",
  "motion",
  "protection",
  "lineCall",
  "playTag1",
  "playTag2",
  "basePlay",
  "oneWord",
  "notes",
  "playerNotes",
]);
const PLAY_PERSONNEL_VARIANT_RULE_FIELDS = Object.freeze([
  "respQ", "respQB", "respRB", "respT", "respH", "respF", "respZ", "respX", "respY",
  "respLT", "respLG", "respC", "respRG", "respRT", "respNotes",
]);

function normalizePersonnelVariantText(value) {
  return String(value == null ? "" : value).trim().replace(/\s+/g, " ");
}

function getPersonnelVariantComparisonKey(value) {
  return normalizePersonnelVariantText(value).toLocaleLowerCase();
}

function createDeterministicPersonnelVariantId(play, personnel, index, usedIds) {
  const playPart = normalizePlayCompareValue(play?.id || play?.play || "play")
    .slice(0, 28) || "play";
  const personnelPart = normalizePlayCompareValue(personnel).slice(0, 28) || "personnel";
  const base = `pv_${playPart}_${personnelPart}`;
  let candidate = base;
  let suffix = Math.max(1, Number(index) + 1 || 1);
  while (usedIds.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function normalizePersonnelVariantOverrides(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const normalized = {};
  PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS.forEach((field) => {
    if (!(field in value)) return;
    const next = normalizePersonnelVariantText(value[field]);
    if (next) normalized[field] = next;
  });
  if (value.playerRules && typeof value.playerRules === "object" && !Array.isArray(value.playerRules)) {
    const playerRules = {};
    PLAY_PERSONNEL_VARIANT_RULE_FIELDS.forEach((field) => {
      if (!(field in value.playerRules)) return;
      const next = normalizePersonnelVariantText(value.playerRules[field]);
      if (next) playerRules[field] = next;
    });
    if (Object.keys(playerRules).length) normalized.playerRules = playerRules;
  }
  return normalized;
}

function normalizePlayPersonnelVariants(play) {
  if (!play || typeof play !== "object") return false;
  // Do not add an empty field to legacy records. This makes Phase 1 read-safe
  // and keeps existing backups and cloud revisions byte-compatible in shape.
  if (!Object.prototype.hasOwnProperty.call(play, "personnelVariants")) return false;

  const source = Array.isArray(play.personnelVariants) ? play.personnelVariants : [];
  const primaryKey = getPersonnelVariantComparisonKey(play.personnel);
  const usedIds = new Set();
  const usedPersonnel = new Set(primaryKey ? [primaryKey] : []);
  const normalized = [];

  source.forEach((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    const personnel = normalizePersonnelVariantText(entry.personnel);
    const personnelKey = getPersonnelVariantComparisonKey(personnel);
    if (!personnel || usedPersonnel.has(personnelKey)) return;

    let id = normalizePersonnelVariantText(entry.id).replace(/[^A-Za-z0-9_-]/g, "_");
    if (!id || usedIds.has(id)) {
      id = createDeterministicPersonnelVariantId(play, personnel, index, usedIds);
    }
    usedIds.add(id);
    usedPersonnel.add(personnelKey);

    const overrides = normalizePersonnelVariantOverrides(entry.overrides);
    const normalizedEntry = { id, personnel, overrides };
    normalized.push(normalizedEntry);
  });

  const previous = JSON.stringify(play.personnelVariants);
  const next = JSON.stringify(normalized);
  if (previous === next) return false;
  play.personnelVariants = normalized;
  return true;
}

function ensurePlaybookPersonnelVariants(list) {
  if (!Array.isArray(list)) return 0;
  return list.reduce(
    (changed, play) => changed + (normalizePlayPersonnelVariants(play) ? 1 : 0),
    0,
  );
}

function getPlayPersonnelOptions(play) {
  const options = [];
  const primary = normalizePersonnelVariantText(play?.personnel);
  if (primary) options.push({ id: "base", personnel: primary, isBase: true });
  const variants = Array.isArray(play?.personnelVariants) ? play.personnelVariants : [];
  const seen = new Set(primary ? [getPersonnelVariantComparisonKey(primary)] : []);
  variants.forEach((variant) => {
    const personnel = normalizePersonnelVariantText(variant?.personnel);
    const id = normalizePersonnelVariantText(variant?.id);
    const key = getPersonnelVariantComparisonKey(personnel);
    if (!personnel || !id || seen.has(key)) return;
    seen.add(key);
    options.push({ id, personnel, isBase: false, overrides: normalizePersonnelVariantOverrides(variant.overrides) });
  });
  return options;
}

// Read the saved selection even after withdrawal. Approval checks must
// validate it separately against the current Playbook definition.
function getRequestedPersonnelVariantId(play) {
  return String(play?.scriptPersonnelVariantId || "").trim() ||
    String(play?.personnelVariantId || "").trim() || "base";
}

function getPlayPersonnelVariant(play, variantId = "base") {
  const requested = normalizePersonnelVariantText(variantId) || "base";
  return getPlayPersonnelOptions(play).find((option) => option.id === requested) || null;
}

function getEffectivePlayVariant(play, variantId = "base") {
  if (!play || typeof play !== "object") return null;
  const option = getPlayPersonnelVariant(play, variantId) || getPlayPersonnelVariant(play, "base");
  if (!option) return { ...play, personnelVariantId: "base" };
  const overrides = option.overrides || {};
  const playerRules = overrides.playerRules || {};
  return {
    ...play,
    ...overrides,
    ...playerRules,
    personnel: option.personnel,
    personnelVariantId: option.id,
    personnelVariantIsBase: option.isBase,
  };
}

// Filtering and search must see every approved personnel version of a play,
// while the playbook still renders one canonical row. Returning effective
// records here keeps a multi-filter query coherent: formation, motion, and
// personnel are always tested on the same approved version rather than being
// accidentally combined from different variants.
function getPlayFilterVariants(play) {
  if (!play || typeof play !== "object") return [];
  const options = getPlayPersonnelOptions(play);
  const knownPersonnel = new Set(options.map((option) => getPersonnelVariantComparisonKey(option.personnel)));
  // Player releases expose this labels-only list so phone filters can include
  // coach-approved personnel without receiving the alternate variant metadata.
  // Treat these entries as personnel-only effective records: no formation,
  // notes, rules, or other coach-only overrides can leak into the player UI.
  const publishedVariants = Array.isArray(play.approvedFilterVariants)
    ? play.approvedFilterVariants
      .map((variant) => {
        const personnel = normalizePersonnelVariantText(variant?.personnel);
        const key = getPersonnelVariantComparisonKey(personnel);
        if (!personnel || knownPersonnel.has(key)) return null;
        knownPersonnel.add(key);
        return { id: `published:${key}`, personnel, publishedOnly: true, overrides: variant };
      })
      .filter(Boolean)
    : [];
  const publishedLabels = Array.isArray(play.approvedPersonnel)
    ? play.approvedPersonnel
      .map((personnel) => normalizePersonnelVariantText(personnel))
      .filter((personnel) => {
        const key = getPersonnelVariantComparisonKey(personnel);
        if (!personnel || knownPersonnel.has(key)) return false;
        knownPersonnel.add(key);
        return true;
      })
      .map((personnel) => ({ id: `published:${getPersonnelVariantComparisonKey(personnel)}`, personnel, publishedOnly: true, overrides: {} }))
    : [];
  options.push(...publishedVariants, ...publishedLabels);
  if (!options.length) return [play];
  return options.map((option) => option.publishedOnly
    ? { ...play, ...option.overrides, personnel: option.personnel, personnelVariantId: option.id }
    : getEffectivePlayVariant(play, option.id) || play);
}

function ensurePlaybookPlayIds(list) {
  if (!Array.isArray(list)) return 0;
  const rejectIsolatedConflict = () => {
    const error = new Error("An isolated season play has conflicting identity data. Preserve this device and use recovery tools.");
    error.code = "BC_SEASON_PLAY_IDENTITY_CONFLICT";
    throw error;
  };
  const isolatedMediaOwners = new Map();
  const isolatedIdOwners = new Map();
  list.forEach((play, index) => {
    if (!play || play.seasonMediaIsolated !== true) return;
    const id = play.id == null ? "" : String(play.id).trim();
    const mediaId = play.mediaId == null ? "" : String(play.mediaId).trim();
    if ((id && isolatedIdOwners.has(id)) || (mediaId && isolatedMediaOwners.has(mediaId))) {
      rejectIsolatedConflict();
    }
    if (id) isolatedIdOwners.set(id, index);
    if (mediaId) isolatedMediaOwners.set(mediaId, index);
  });
  list.forEach((play, index) => {
    if (!play || typeof play !== "object") return;
    const refs = [play.id, play.playbookId, play.sourcePlayId, play.originalPlayId, getPlayMediaId(play)];
    if (refs.some((value) => {
        const key = value == null ? "" : String(value).trim();
        return key && (
          (isolatedMediaOwners.has(key) && isolatedMediaOwners.get(key) !== index) ||
          (isolatedIdOwners.has(key) && isolatedIdOwners.get(key) !== index)
        );
      })) {
      rejectIsolatedConflict();
    }
  });
  const used = new Set();
  let changed = 0;
  list.forEach((play) => {
    if (!play || typeof play !== "object") return;
    const current = play.id == null ? "" : String(play.id).trim();
    if (current && !used.has(current)) {
      play.id = current;
      used.add(current);
      return;
    }
    let next = createPlayId();
    while (used.has(next) || isolatedMediaOwners.has(next)) next = createPlayId();
    play.id = next;
    used.add(next);
    if (!play.createdAt) play.createdAt = Date.now();
    changed += 1;
  });
  list.forEach((play) => {
    if (!play || typeof play !== "object") return;
    const sourceId = getStablePlaySourceId(play);
    const fallbackSourceId = String(play.id || sourceId || "").trim();
    const expectedMediaId = fallbackSourceId ? `play:${fallbackSourceId}` : "";
    const currentMediaId = play.mediaId == null ? "" : String(play.mediaId).trim();
    if (!currentMediaId && play.seasonMediaIsolated === true) {
      console.error("An isolated season play is missing its media ID; media lookup remains disabled.");
      return;
    }
    if (!currentMediaId && expectedMediaId) {
      play.mediaId = expectedMediaId;
      changed += 1;
    }
  });
  changed += ensurePlaybookPersonnelVariants(list);
  // A media ID is a team-wide permanent pointer, not a display label. An old
  // import could preserve the same mediaId on two distinct rows, which makes
  // both plays resolve one cloud diagram. Keep the first established pointer
  // for backwards recovery and deterministically repair every later duplicate
  // to that row's guaranteed-unique local play ID.
  const mediaOwners = new Set();
  list.forEach((play) => {
    if (!play || typeof play !== "object") return;
    const currentMediaId = play.mediaId == null ? "" : String(play.mediaId).trim();
    if (!currentMediaId && play.seasonMediaIsolated === true) return;
    if (currentMediaId && !mediaOwners.has(currentMediaId)) {
      mediaOwners.add(currentMediaId);
      return;
    }
    const uniqueId = String(play.id || "").trim();
    if (!uniqueId) return;
    let replacement = `play:${uniqueId}`;
    let suffix = 2;
    while (mediaOwners.has(replacement) || isolatedMediaOwners.has(replacement)) {
      replacement = `play:${uniqueId}:${suffix}`;
      suffix += 1;
    }
    if (play.mediaId !== replacement) {
      play.mediaId = replacement;
      changed += 1;
    }
    mediaOwners.add(replacement);
  });
  return changed;
}

function getStablePlaySourceId(play) {
  if (!play || typeof play !== "object") return "";
  if (play.seasonMediaIsolated === true) {
    return play.mediaId == null ? "" : String(play.mediaId).trim();
  }
  return [
    play.playbookId,
    play.sourcePlayId,
    play.originalPlayId,
    play.id,
  ]
    .map((value) => (value == null ? "" : String(value).trim()))
    .find(Boolean) || "";
}

// The permanent media lookup key. New cloud media always writes here; older
// source-ID and content signatures remain read-only compatibility fallbacks.
function getPlayMediaId(play) {
  if (!play || typeof play !== "object") return "";
  const existing = play.mediaId == null ? "" : String(play.mediaId).trim();
  if (existing) return existing;
  if (play.seasonMediaIsolated === true) return "";
  const sourceId = getStablePlaySourceId(play);
  return sourceId ? `play:${sourceId}` : "";
}

// References can outlive a deleted source. Only a unique current Playbook
// match can connect an ID-less row to another call.
function samePlayRef(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if ((a.seasonMediaIsolated === true) !== (b.seasonMediaIsolated === true)) return false;
  const idA = getStablePlaySourceId(a);
  const idB = getStablePlaySourceId(b);
  if (idA && idB) return idA === idB;
  if (a.seasonMediaIsolated === true || b.seasonMediaIsolated === true) return false;
  return matchesWorkflowPlay(a, b);
}

// Stable dedupe/map key for a play: canonical id when present, else the content
// signature so legacy copies without an id still collapse by content.
function playRefKey(play) {
  return getStablePlaySourceId(play) || playSignature(play);
}

function copyPlayWithSourceIdentity(play, overrides = {}) {
  if (!play || typeof play !== "object") return { ...overrides };
  const sourceId = getStablePlaySourceId(play);
  const sourceIdentityKey =
    play.sourceIdentityKey || getPlayIdentityKey(play, "tag", { trim: false });
  const sourceGamePlanKey =
    play.sourceGamePlanKey || getPlayIdentityKey(play, "gameplan", { trim: false });
  const copy = { ...play, ...overrides };
  // Relations belong to the playbook record; consumers resolve them through
  // getPlayRelations(), so a copy never carries (or re-publishes) the ids.
  delete copy.oppositeId;
  delete copy.sameAsIds;
  delete copy.canPlayId;
  const mediaId = getPlayMediaId(play);
  if (play.seasonMediaIsolated === true) {
    copy.seasonMediaIsolated = true;
    if (mediaId) {
      copy.mediaId = mediaId;
      copy.playbookId = mediaId;
      copy.sourcePlayId = mediaId;
      copy.originalPlayId = mediaId;
    } else {
      delete copy.mediaId;
      delete copy.playbookId;
      delete copy.sourcePlayId;
      delete copy.originalPlayId;
    }
  }
  if (sourceId) {
    copy.playbookId = sourceId;
    if (!copy.sourcePlayId) copy.sourcePlayId = sourceId;
    if (!copy.originalPlayId) copy.originalPlayId = sourceId;
  }
  if (sourceIdentityKey) copy.sourceIdentityKey = sourceIdentityKey;
  if (sourceGamePlanKey) copy.sourceGamePlanKey = sourceGamePlanKey;
  if (mediaId && !copy.mediaId) copy.mediaId = mediaId;
  return copy;
}

function findPlaybookSourceForPlay(play, list) {
  const sourceId = getStablePlaySourceId(play);
  const sourceList = Array.isArray(list)
    ? list
    : typeof plays !== "undefined" && Array.isArray(plays)
      ? plays
      : [];
  if (!sourceId || !sourceList.length) return null;

  if (typeof plays !== "undefined" && sourceList === plays) return resolveWorkflowPlay(play);
  const matches = sourceList.filter((candidate) =>
    candidate &&
    (candidate.seasonMediaIsolated === true) === (play.seasonMediaIsolated === true) &&
    getStablePlaySourceId(candidate) === sourceId,
  );
  return matches.length === 1 ? matches[0] : null;
}

function getPlaySourceStatus(play, list) {
  if (!play || typeof play !== "object" || play.isSeparator || play._blank) {
    return { state: "local", label: "", title: "", sourceId: "" };
  }

  const sourceId = getStablePlaySourceId(play);
  const hasSourceMetadata = Boolean(
    play.playbookId ||
    play.sourcePlayId ||
    play.originalPlayId ||
    play.sourceIdentityKey ||
    play.sourceGamePlanKey,
  );
  if (!sourceId || !hasSourceMetadata) {
    return { state: "local", label: "", title: "", sourceId: "" };
  }

  const source = findPlaybookSourceForPlay(play, list);
  if (!source) {
    return {
      state: "missing",
      label: "Source missing",
      title: "This copy points to a playbook play that no longer exists. Review before publishing or printing.",
      sourceId,
      source: null,
    };
  }

  const currentIdentity = getPlayIdentityKey(source, "tag", { trim: false });
  const currentGamePlanKey = getPlayIdentityKey(source, "gameplan", { trim: false });
  const identityChanged = Boolean(play.sourceIdentityKey && currentIdentity !== play.sourceIdentityKey);
  const gamePlanChanged = Boolean(play.sourceGamePlanKey && currentGamePlanKey !== play.sourceGamePlanKey);
  if (identityChanged || gamePlanChanged) {
    return {
      state: "changed",
      label: "Source updated",
      title: "The source playbook call changed after this copy was placed. Refresh from Playbook or keep this local copy intentionally.",
      sourceId,
      source,
      originalIdentity: play.sourceIdentityKey || "",
      currentIdentity,
      originalGamePlanKey: play.sourceGamePlanKey || "",
      currentGamePlanKey,
    };
  }

  return {
    state: "ok",
    label: "",
    title: "Source playbook call is current.",
    sourceId,
    source,
  };
}

function renderPlaySourceStatusBadge(play, options = {}) {
  const status = getPlaySourceStatus(play, options.sourceList);
  if (!status || (status.state !== "changed" && status.state !== "missing")) return "";
  const label = options.compact
    ? status.state === "missing" ? "Missing" : "Updated"
    : status.label;
  const className = [
    "badge",
    "badge-sm",
    "source-status-badge",
    `source-status-badge--${status.state}`,
    options.className || "",
  ].filter(Boolean).join(" ");
  return `<span class="${className}" data-source-state="${escapeAttr(status.state)}" title="${escapeAttr(status.title)}">${escapeHtml(label)}</span>`;
}

let _playbookRuntimeIndex = null;
let _playbookRuntimeIndexSource = null;

const PLAYBOOK_RUNTIME_SEARCH_FIELDS = [
  "formationFamily",
  "playFamily",
  "playSubfamily",
  "series",
  "type",
  "personnel",
  "formation",
  "formTag1",
  "formTag2",
  "under",
  "back",
  "shift",
  "motion",
  "protection",
  "lineCall",
  "play",
  "playTag1",
  "playTag2",
  "basePlay",
  "oneWord",
  "tempo",
  "preferredDown",
  "preferredDistance",
  "preferredSituation",
  "preferredFieldPosition",
  "preferredHash",
  "practiceFront",
  "practiceDefense",
  "practiceCoverage",
  "practiceBlitz",
  "practiceStunt",
  "keyPlayer1",
  "keyPlayer2",
  "keyPlayer3",
  "keyPlayerName1",
  "keyPlayerName2",
  "keyPlayerName3",
  "constraint1",
  "constraint2",
  "constraint3",
  "hitChart1",
  "hitChart2",
  "hitChart3",
  "deadVs",
  "opponent",
  "notes",
];

// A bare number can be a package, coverage or wristband number. Only
// explicit downs constrain the editor preferences, independent of free text.
function parsePlaySearch(search) {
  const downs = [];
  const distances = [];
  const text = String(search || "").toLowerCase().replace(
    /\b(1st|2nd|3rd|4th|first|second|third|fourth)\b(\s+down\b)?(?:\s*(?:&|and\b|-)?\s*(short|medium|long)\b)?/g,
    (match, down, label, distance) => {
      if (!label && !distance && !/^\d/.test(down)) return match;
      downs.push(down);
      if (distance) distances.push(distance);
      return " ";
    },
  ).trim();
  const terms = text.split(/\s+/).filter((term) =>
    term && (downs.length < 2 || !["/", "&", "and", "or", ","].includes(term)));
  return { downs, distances, terms };
}

function matchesPlaySearchPreferences(play, query) {
  return (!query.downs.length || playPreferenceMatches(play, "preferredDown", query.downs)) &&
    (!query.distances.length || playPreferenceMatches(play, "preferredDistance", query.distances));
}

// Search one effective call at a time. Combining text from different
// personnel versions would allow a package to match the wrong formation.
function matchesPlaySearch(play, query, extra = "") {
  if (!matchesPlaySearchPreferences(play, query)) return false;
  if (!query.terms.length) return true;
  const fields = PLAYBOOK_RUNTIME_SEARCH_FIELDS.map((key) => play[key]);
  fields.push(extra, canonicalPlayType(play.type));
  if (typeof playClassificationValues === "function") {
    for (const { key } of PLAY_GROUP_FIELDS) fields.push(...playClassificationValues(play, key));
    fields.push(...playClassificationValues(play, "basePlay"));
  }
  const text = fields.filter(Boolean).join(" ").toLowerCase();
  return query.terms.every((term) => text.includes(term));
}

function playLibraryVariants(play) {
  return getPlaybookRuntimeIndex().byPlay.get(play)?.filterVariants || getPlayFilterVariants(play);
}

function invalidatePlaybookRuntimeIndex() {
  _playbookRuntimeIndex = null;
  _playbookRuntimeIndexSource = null;
}

function getPlaybookRuntimeIndex() {
  const list =
    typeof plays !== "undefined" && Array.isArray(plays) ? plays : [];
  if (_playbookRuntimeIndex && _playbookRuntimeIndexSource === list) {
    return _playbookRuntimeIndex;
  }
  const byId = new Map();
  const byGamePlanSig = new Map();
  const byTagSig = new Map();
  const byGamePlanCompareKey = new Map();
  const byTagCompareKey = new Map();
  const byPlay = new WeakMap();
  list.forEach((play, index) => {
    if (!play) return;
    const gpSig = getPlayIdentityKey(play, "gameplan", { trim: false });
    const tagSig = playSignature(play);
    const gpCompareKey = getPlayCompareKey(play, "gameplan");
    const tagCompareKey = getPlayCompareKey(play, "tag");
    const filterVariants = getPlayFilterVariants(play);
    const entry = { play, index, gpSig, tagSig, gpCompareKey, tagCompareKey, filterVariants };
    byPlay.set(play, entry);
    if (play.id) byId.set(String(play.id), entry);
    if (gpSig) byGamePlanSig.set(gpSig, byGamePlanSig.has(gpSig) ? null : entry);
    if (tagSig && !byTagSig.has(tagSig)) byTagSig.set(tagSig, entry);
    if (gpCompareKey) {
      byGamePlanCompareKey.set(gpCompareKey, byGamePlanCompareKey.has(gpCompareKey) ? null : entry);
    }
    if (tagCompareKey && !byTagCompareKey.has(tagCompareKey)) {
      byTagCompareKey.set(tagCompareKey, entry);
    }
  });
  _playbookRuntimeIndex = {
    byId,
    byGamePlanSig,
    byTagSig,
    byGamePlanCompareKey,
    byTagCompareKey,
    byPlay,
    size: list.length,
  };
  _playbookRuntimeIndexSource = list;
  return _playbookRuntimeIndex;
}

// For labels and reports, resolve to one current Playbook row or abstain.
// Read-only interpretation of the editor/CSV Type field. Never assign a
// normalized value to a play or use one in place of its source identity.
// Category is the narrower Call Sheet check. Balance is the run/pass rollup.
const PLAY_TYPE_RULES = [
  { name: "Run", balance: "run", category: "run", aliases: ["Base Run"] },
  { name: "Pass", balance: "pass", category: "dropback", aliases: ["Base Pass", "Drop", "Drop Back", "Dropback"] },
  { name: "Screen", balance: "pass", category: "screen", aliases: ["Perimeter Screen", "Perimeter Screens"] },
  { name: "Quick", balance: "pass", category: "quick", aliases: ["Quick Game"] },
  { name: "Play Action", balance: "pass", category: "pa", aliases: ["Play Pass", "PA", "P.A.", "PlayAction"] },
  { name: "RPO", balance: "either", category: "rpo", aliases: [] },
  { name: "Run Option", balance: "run", category: "run", aliases: ["Option"] },
  { name: "Movement", balance: "pass", category: "movement",
    aliases: ["Movement Pass", "Boot", "Bootleg", "Sprint", "Sprint Out", "Naked", "Roll", "Roll Out", "Rollout"] },
  { name: "Tricks", balance: "either", category: "unknown", aliases: ["Trick"] },
];

function playTypeLookupKey(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, " ");
}

const PLAY_TYPE_LOOKUP = new Map(PLAY_TYPE_RULES.flatMap((rule) =>
  [rule.name, ...rule.aliases].map((name) => [playTypeLookupKey(name), rule]),
));
const GP_TYPE_CHOICES = PLAY_TYPE_RULES.map((rule) => rule.name);
const PASSING_PLAY_TYPES = PLAY_TYPE_RULES.filter((rule) => rule.balance === "pass").map((rule) => rule.name);

function canonicalPlayType(value) {
  return PLAY_TYPE_LOOKUP.get(playTypeLookupKey(value))?.name ?? String(value ?? "").trim();
}

function classifyRunPass(type) {
  return PLAY_TYPE_LOOKUP.get(playTypeLookupKey(type))?.balance ?? "either";
}

function matchesPlayType(value, choices) {
  const actual = canonicalPlayType(value).toLowerCase();
  return !!actual && choices.some((choice) => canonicalPlayType(choice).toLowerCase() === actual);
}

// Play Editor vocabulary. Normalize for matching only, preserving imported text
// and keeping situations independent of down, distance and field position.
const PLAY_PREFERENCES = {
  preferredDown: ["1", "2", "3", "4"],
  preferredDistance: ["Short", "Medium", "Long"],
  preferredSituation: [
    "Opener", "P and 10", "Short Yardage", "2 Minute", "4 Minute",
    "G-B-O-T", "Last Play", "Two-Point Conversion", "Shot Play",
    "Red Zone", "Silver", "Bad Weather", "Sudden Change", "After Timeout",
  ],
  preferredFieldPosition: [
    "Saigon", "Backed Up", "Coming Out", "Green", "Midfield",
    "Plus Territory", "Fringe", "Hi-RZ", "Lo-RZ", "Goal Line",
  ],
  preferredHash: ["Left", "Middle", "Right", "Any"],
};

const PLAY_PREFERENCE_ALIASES = {
  preferredDown: {
    "1st": "1", first: "1", "2nd": "2", second: "2",
    "3rd": "3", third: "3", "4th": "4", fourth: "4",
  },
  preferredDistance: { s: "Short", "1-3": "Short", m: "Medium", "4-6": "Medium", l: "Long", "7+": "Long" },
  preferredHash: { l: "Left", m: "Middle", r: "Right" },
  preferredSituation: {
    openers: "Opener", "p & 10": "P and 10", "p&10": "P and 10", gbot: "G-B-O-T",
    "2-minute": "2 Minute", "4-minute": "4 Minute", "last plays": "Last Play",
    "shot plays": "Shot Play", "two point conversion": "Two-Point Conversion",
    "2 point plays": "Two-Point Conversion", "2 point": "Two-Point Conversion",
    "two point": "Two-Point Conversion", "2-point": "Two-Point Conversion",
  },
  preferredFieldPosition: {
    "low red zone": "Lo-RZ", "low rz": "Lo-RZ", "lo rz": "Lo-RZ",
    "high red zone": "Hi-RZ", "high rz": "Hi-RZ", "hi rz": "Hi-RZ",
    goalline: "Goal Line", backedup: "Backed Up", rz: "Red Zone",
  },
};

function playPreferenceLabel(field, value) {
  const raw = String(value ?? "").trim();
  const key = raw.toLowerCase();
  const aliases = PLAY_PREFERENCE_ALIASES[field];
  if (aliases && Object.hasOwn(aliases, key)) return aliases[key];
  return PLAY_PREFERENCES[field]?.find((option) => option.toLowerCase() === key) || raw;
}

// A saved practice or board can predate a preference edit. Read the
// current linked preferences for a new transfer without changing its source.
function withCurrentPlayPreferences(play) {
  const source = resolveWorkflowPlay(play);
  if (!source || source === play) return play;
  const result = { ...play };
  for (const key of Object.keys(PLAY_PREFERENCES)) result[key] = source[key] ?? "";
  return result;
}

// A yardage query uses the same distance groups as Game Plan scouting.
// This is a read-time comparison, never an edit to a play's preferences.
function playDistanceBand(distance) {
  const yards = parseFloat(distance);
  if (!Number.isFinite(yards)) return playPreferenceLabel("preferredDistance", distance);
  return yards >= 7 ? "Long" : yards >= 4 ? "Medium" : yards >= 1 ? "Short" : "";
}

function playPreferenceValues(field, value) {
  return playPreferenceLabels(field, value).map((part) => part.toLowerCase());
}

function playPreferenceLabels(field, value) {
  return [...new Set(String(value ?? "").split(/[,|;\/]+/).map((part) =>
    playPreferenceLabel(field, part),
  ).filter(Boolean))];
}

function playPreferenceMatches(play, field, targets) {
  const actual = playPreferenceValues(field, play?.[field]);
  return targets.some((target) => actual.includes(playPreferenceLabel(field, target).toLowerCase()));
}

function playPreferenceOptions(field) {
  const options = new Map(PLAY_PREFERENCES[field].map((value) => [value.toLowerCase(), value]));
  for (const play of plays) {
    for (const value of playPreferenceLabels(field, play?.[field])) {
      if (value && !options.has(value.toLowerCase())) options.set(value.toLowerCase(), value);
    }
  }
  return [...options.values()];
}

// Null means the rule contains no preference criteria. Callers may still
// require type, coverage, player or keyword criteria.
function matchPlayPreferenceCriteria(play, criteria) {
  let matched = null;
  for (const [key, field] of [
    ["down", "preferredDown"], ["distance", "preferredDistance"],
    ["situation", "preferredSituation"], ["fieldPosition", "preferredFieldPosition"],
  ]) {
    const targets = criteria[key];
    if (!Array.isArray(targets) || !targets.length) continue;
    if (!playPreferenceMatches(play, field, targets)) return false;
    matched = true;
  }
  return matched;
}

// A preferred down, scout look or player assignment is not part of the call.
// Never fall through from a missing stable source to a similar-looking play.
const WORKFLOW_CALL_FIELDS = [
  "type", "personnel", "formation", "formTag1", "formTag2", "under", "back",
  "shift", "motion", "protection", "lineCall", "play", "playTag1", "playTag2",
  "basePlay", "oneWord", "tempo",
];

function workflowCallKey(play, fields = WORKFLOW_CALL_FIELDS) {
  return JSON.stringify(fields.map((field) =>
    normalizePlayIdentityValue(play[field], { normalizeCase: true })));
}

// A placement saves its own choice. Never infer it from the normal Shift,
// a different play, or the first entry in the editor's list.
function preShiftPrefix(value) {
  const name = String(value || "").trim();
  return name ? name.toUpperCase() + " →" : "";
}

function preShiftChoices(play) {
  return playGroupNames(resolveWorkflowPlay(play)?.preShifts, "preShifts");
}

// An old choice remains valid on its original placement. Recheck a new
// selection against the current Playbook at save time, even after a refresh.
function isAvailablePreShift(play, value, saved) {
  if (!value || value === saved) return true;
  return preShiftChoices(play).some((name) => name.toLowerCase() === value.toLowerCase());
}

function preShiftOptionsHtml(play, selected = "") {
  const choices = preShiftChoices(play);
  if (!choices.length && !selected) return "";
  const saved = String(selected || "").trim();
  const current = choices.find((name) => name.toLowerCase() === saved.toLowerCase());
  const option = (name, label, active) =>
    `<option value="${escapeAttr(name)}"${active ? " selected" : ""}>${escapeHtml(label)}</option>`;
  return option("", "Base call · no pre-shift", !saved) +
    (saved && !current ? option(saved, preShiftPrefix(saved) + " (saved)", true) : "") +
    choices.map((name) => option(name === current ? saved : name, preShiftPrefix(name), name === current)).join("");
}

function resolveWorkflowPlay(copy) {
  if (!copy || copy.isSeparator || copy._divider || copy._blank) return null;
  const index = getPlaybookRuntimeIndex();
  if (index.byPlay.has(copy)) return copy;
  return resolveWorkflowReference(copy, typeof plays === "undefined" ? [] : plays, index);
}

// Smart Merge resolves against the entire pre-import list, even after the
// live Playbook has changed. Each index belongs to exactly one source list.
function resolveWorkflowReference(copy, list, index) {
  if (!copy || copy.isSeparator || copy.isBlank || copy._divider || copy._blank) return null;
  const id = getStablePlaySourceId(copy);
  const isolated = copy.seasonMediaIsolated === true;
  if (!id && (isolated || !String(copy.play || "").trim())) return null;
  // Lazy indexes share Playbook invalidation. A duplicate key stays ambiguous.
  const field = id ? "workflowSources" : "workflowCalls";
  const keyFor = id
    ? (play) => JSON.stringify([play.seasonMediaIsolated === true, getStablePlaySourceId(play)])
    : workflowCallKey;
  if (!index[field]) {
    const matches = new Map();
    for (const play of list) {
      if (!play || (!id && play.seasonMediaIsolated === true)) continue;
      const key = keyFor(play);
      matches.set(key, matches.has(key) ? null : play);
    }
    index[field] = matches;
  }
  return index[field].get(keyFor(copy)) || null;
}

// Location badges may also compare two snapshots of a deleted source.
// An unresolved legacy copy cannot establish a location by name alone.
function workflowLocationKey(copy) {
  if (!copy || copy._blank || copy._divider || copy.isSeparator) return "";
  const play = getStablePlaySourceId(copy) ? copy : resolveWorkflowPlay(copy);
  if (!play) return "";
  const id = getStablePlaySourceId(play);
  if (id) return JSON.stringify([play.seasonMediaIsolated === true, id]);
  const entry = getPlaybookRuntimeIndex().byPlay.get(play);
  return entry ? "legacy:" + entry.index : "";
}

function matchesWorkflowPlay(copy, play) {
  const source = resolveWorkflowPlay(play);
  return Boolean(source && resolveWorkflowPlay(copy) === source);
}

function buildWorkflowLookup(rows) {
  const keys = new Set(rows.map(workflowLocationKey).filter(Boolean));
  return (play) => keys.has(workflowLocationKey(play));
}

function findPlayByGamePlanSignature(sig) {
  if (!sig) return null;
  const index = getPlaybookRuntimeIndex();
  const hit =
    index.byGamePlanSig.get(sig) ||
    index.byGamePlanCompareKey.get(normalizePlayCompareKey(sig));
  return hit ? hit.play : null;
}

function playsHaveSameIdentity(p1, p2, mode = "core", options = {}) {
  return getPlayIdentityKey(p1, mode, options) === getPlayIdentityKey(p2, mode, options);
}

function playsHaveSameCompareKey(p1, p2, mode = "core", options = {}) {
  return getPlayCompareKey(p1, mode, options) === getPlayCompareKey(p2, mode, options);
}

/**
 * Compare two plays to determine if they match
 * @param {Object} p1 - First play object
 * @param {Object} p2 - Second play object
 * @returns {boolean} True if plays match
 */
// Retired responsibility columns moved onto roster keys (QB -> Q, RB -> F).
// Text is moved only when the roster column is empty; a differing conflict
// keeps the legacy column so the coach can still see it.
const LEGACY_PLAY_RESPONSIBILITY_KEYS = { respQB: "respQ", respRB: "respF" };
function migrateLegacyPlayResponsibilities(play) {
  if (!play || typeof play !== "object") return play;
  Object.entries(LEGACY_PLAY_RESPONSIBILITY_KEYS).forEach(([legacyKey, rosterKey]) => {
    if (!(legacyKey in play)) return;
    const legacyText = String(play[legacyKey] || "").trim();
    const rosterText = String(play[rosterKey] || "").trim();
    if (!legacyText) {
      delete play[legacyKey];
    } else if (!rosterText) {
      play[rosterKey] = play[legacyKey];
      delete play[legacyKey];
    } else if (legacyText === rosterText) {
      delete play[legacyKey];
    }
  });
  return play;
}

function playsMatch(p1, p2) {
  if (!p1 || !p2) return false;

  // Preserve the historic matching order while sharing the key builder.
  if (playsHaveSameIdentity(p1, p2, "core", { trim: false })) return true;
  if (playsHaveSameIdentity(p1, p2, "name", { trim: false })) return true;
  if (playsHaveSameIdentity(p1, p2, "name", { normalizeCase: true })) return true;
  if (playsHaveSameCompareKey(p1, p2, "core")) return true;
  return playsHaveSameCompareKey(p1, p2, "name");
}

// Compatibility for older callers. Use the same membership rules as the
// Playbook badges, including duplicate names and season isolation.
function buildPlaysMatchLookup(arr) {
  return buildWorkflowLookup(Array.isArray(arr) ? arr : []);
}

// ============ Defense Taxonomy / Normalization ============
// Coaches call the same concept by many names. This system groups
// defensive terms into families so analysis can compare apples to apples.

const DEFENSE_TAXONOMY = {
  // ── Coverage Families ──
  // Each key is a canonical family name; the array lists all synonyms.
  // The first entry is the display name for that family.
  coverageFamilies: {
    MAN: {
      label: "Man",
      members: [
        "Cover 0",
        "Cov 0",
        "C0",
        "Cover 1",
        "Cov 1",
        "C1",
        "Man",
        "Man Free",
        "Man Under",
        "2-Man",
        "2 Man",
        "2-Man Under",
        "Straight Man",
        "Press Man",
      ],
    },
    ZONE: {
      label: "Zone",
      members: [
        "Zone",
        "Soft Zone",
        "Match Zone",
        "Pattern Match",
        "Spot Drop",
      ],
    },
    COV2: {
      label: "Cover 2",
      members: [
        "Cover 2",
        "Cov 2",
        "C2",
        "Tampa 2",
        "Tampa Two",
        "2-Read",
        "Palms",
        "Sky",
        "Cover 2 Sink",
      ],
    },
    COV3: {
      label: "Cover 3",
      members: [
        "Cover 3",
        "Cov 3",
        "C3",
        "3-Deep",
        "3 Deep",
        "Buzz",
        "Cloud",
        "Cover 3 Sky",
        "Cover 3 Buzz",
        "3 Match",
      ],
    },
    COV4: {
      label: "Cover 4",
      members: [
        "Cover 4",
        "Cov 4",
        "C4",
        "Quarters",
        "Quarter Quarter Half",
        "Cover 6",
        "Cov 6",
        "C6",
        "Quarter",
        "Qtrs",
      ],
    },
    ROBBER: {
      label: "Robber/Special",
      members: ["Robber", "Rat", "Hole", "Trap", "Cover 1 Robber", "Bracket"],
    },
  },

  // ── Front Families ──
  frontFamilies: {
    FOUR_DOWN: {
      label: "4-Down",
      members: [
        "4-3",
        "4-2-5",
        "4-2",
        "Nickel",
        "Over",
        "Under",
        "Even",
        "4-4",
        "46",
        "4i",
        "Double Eagle",
      ],
    },
    THREE_DOWN: {
      label: "3-Down",
      members: [
        "3-4",
        "3-3-5",
        "Odd",
        "3-3 Stack",
        "3-4 Stack",
        "Tite",
        "30 Front",
        "50 Front",
      ],
    },
    LIGHT_BOX: {
      label: "Light Box",
      members: [
        "Dime",
        "Quarter",
        "Dollar",
        "Empty Defense",
        "Sub",
        "Sub Package",
      ],
    },
    HEAVY_BOX: {
      label: "Heavy Box",
      members: [
        "Bear",
        "5-2",
        "5-3",
        "6-1",
        "6-2",
        "Jumbo",
        "Goal Line",
        "Heavy",
        "Big",
      ],
    },
  },

  // ── Blitz Families ──
  blitzFamilies: {
    NONE: {
      label: "No Blitz",
      members: ["None", "No Blitz", "Base", "4 Rush", "Rush 4", "Standard"],
    },
    ZONE: {
      label: "Zone Blitz",
      members: [
        "Zone Blitz",
        "Fire Zone",
        "Sim Pressure",
        "Simulated Pressure",
        "Zone Pressure",
        "Fire",
      ],
    },
    MAN: {
      label: "Man Blitz",
      members: [
        "Man Blitz",
        "All-Out",
        "Zero Blitz",
        "Pressure",
        "Overload",
        "Blitz",
      ],
    },
    CONTAIN: {
      label: "Contain/Edge",
      members: [
        "Edge",
        "Contain",
        "DB Blitz",
        "Corner Blitz",
        "Safety Blitz",
        "Nickel Blitz",
      ],
    },
  },

  // ── Stunt Families ──
  stuntFamilies: {
    NONE: {
      label: "No Stunt",
      members: ["None", "No Stunt", "Base", "Straight Rush"],
    },
    TWIST: {
      label: "Twist/Game",
      members: ["Twist", "Loop", "Games", "Game", "ET", "TE", "TEX"],
    },
    PINCH: {
      label: "Pinch/Squeeze",
      members: ["Pinch", "Squeeze", "Crash", "Spike"],
    },
    WIDE: {
      label: "Wide/Spread",
      members: ["Wide", "Spread", "Wide Rush", "Exchange"],
    },
  },
};

/**
 * Normalize a defensive term to its canonical family.
 * @param {string} term     – The raw input (e.g. "Cov 3", "Tampa 2", "nickel")
 * @param {string} category – "coverage", "front", "blitz", or "stunt"
 * @returns {{ family: string, label: string } | null}
 */
function normalizeDefense(term, category) {
  if (!term || !term.trim()) return null;
  const t = term.trim().toLowerCase();

  const familyMap = {
    coverage: DEFENSE_TAXONOMY.coverageFamilies,
    front: DEFENSE_TAXONOMY.frontFamilies,
    blitz: DEFENSE_TAXONOMY.blitzFamilies,
    stunt: DEFENSE_TAXONOMY.stuntFamilies,
  };

  const families = familyMap[category];
  if (!families) return null;

  for (const [familyKey, familyDef] of Object.entries(families)) {
    for (const member of familyDef.members) {
      if (member.toLowerCase() === t) {
        return { family: familyKey, label: familyDef.label };
      }
    }
  }
  // No exact match — try substring/partial matching
  for (const [familyKey, familyDef] of Object.entries(families)) {
    for (const member of familyDef.members) {
      if (
        t.includes(member.toLowerCase()) ||
        member.toLowerCase().includes(t)
      ) {
        return { family: familyKey, label: familyDef.label };
      }
    }
  }
  return null;
}

/**
 * Check if a play's deadVs field conflicts with a defensive look.
 * @param {Object} play           – Playbook play with .deadVs field
 * @param {string} defCoverage    – Defensive coverage term to check
 * @param {string} defFront       – Defensive front term to check (optional)
 * @returns {{ isDead: boolean, reasons: string[] }}
 */
function checkDeadVs(play, defCoverage, defFront) {
  if (!play || !play.deadVs || !play.deadVs.trim())
    return { isDead: false, reasons: [] };
  const reasons = [];
  // Parse deadVs — can be comma-separated: "Man, Cover 0, Bear"
  const deadTerms = play.deadVs
    .split(/[,;\/]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (defCoverage) {
    const covNorm = normalizeDefense(defCoverage, "coverage");
    for (const deadTerm of deadTerms) {
      // Direct string match
      if (deadTerm === defCoverage.toLowerCase()) {
        reasons.push(`Dead vs ${defCoverage}`);
        continue;
      }
      // Family match — if deadVs says "Man" and coverage is "Cover 0" (same family)
      const deadNorm = normalizeDefense(deadTerm, "coverage");
      if (covNorm && deadNorm && covNorm.family === deadNorm.family) {
        reasons.push(`Dead vs ${deadNorm.label} (${defCoverage})`);
      }
    }
  }

  if (defFront) {
    const frontNorm = normalizeDefense(defFront, "front");
    for (const deadTerm of deadTerms) {
      if (deadTerm === defFront.toLowerCase()) {
        reasons.push(`Dead vs ${defFront}`);
        continue;
      }
      const deadNorm = normalizeDefense(deadTerm, "front");
      if (frontNorm && deadNorm && frontNorm.family === deadNorm.family) {
        reasons.push(`Dead vs ${deadNorm.label} (${defFront})`);
      }
    }
  }

  return { isDead: reasons.length > 0, reasons };
}

// ============ Game Week / Active Opponent ============
// Central concept that ties tendencies data to script, call sheet, and dashboard.

/**
 * Get the current game week configuration
 * @returns {{ opponentName: string|null, opponentIndex: number|null, weekLabel: string, notes: string }}
 */
function getGameWeek() {
  const defaults = {
    opponentName: null,
    opponentIndex: null,
    opponentId: null,
    weekLabel: "",
    notes: "",
    lastModified: {},
    artifactVersions: {},
    lastTabs: {},
  };
  const stored = storageManager.get(STORAGE_KEYS.GAME_WEEK, defaults);
  return stored && typeof stored === "object"
    ? { ...defaults, ...stored }
    : defaults;
}

/**
 * Ensure every opponent in the array has a stable UUID (#33/#34).
 * Returns the number of opponents that were updated.
 */
function ensureOpponentIds(opponents) {
  if (!Array.isArray(opponents)) return 0;
  let changed = 0;
  opponents.forEach((opp) => {
    if (opp && typeof opp === "object" && !opp.id) {
      opp.id = createPlayId("opp");
      changed += 1;
    }
  });
  return changed;
}

function resolveGameWeekOpponent(opponents, gameWeek = getGameWeek(), { strict = false } = {}) {
  const source = Array.isArray(opponents) ? opponents : [];

  // Prefer stable ID-based lookup first (#33)
  const gwId = gameWeek?.opponentId;
  if (gwId) {
    const idIndex = source.findIndex((o) => o && o.id === gwId);
    if (idIndex >= 0) return { opponent: source[idIndex], index: idIndex };
    if (strict) return { opponent: null, index: null };
  }

  // Fall back to name-based lookup
  const normalizedName = String(gameWeek?.opponentName || "")
    .trim()
    .toLowerCase();
  if (normalizedName) {
    const nameIndex = source.findIndex(
      (opponent) =>
        String(opponent?.name || "").trim().toLowerCase() === normalizedName,
    );
    if (strict && (nameIndex < 0 || source.some((opp, index) =>
      index !== nameIndex && String(opp?.name || "").trim().toLowerCase() === normalizedName))) {
      return { opponent: null, index: null };
    }
    if (nameIndex >= 0) return { opponent: source[nameIndex], index: nameIndex };
  }

  const index = Number.isInteger(gameWeek?.opponentIndex)
    ? gameWeek.opponentIndex
    : null;
  if (index !== null && source[index]) {
    return { opponent: source[index], index };
  }
  return { opponent: null, index: null };
}

/**
 * Set the active game week opponent
 * @param {number|null} opponentIndex – Index into tendenciesOpponents array
 * @param {string} [weekLabel]        – e.g. "Week 3"
 */
function setGameWeek(opponentIndex, weekLabel) {
  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const opp = opponentIndex !== null ? opponents[opponentIndex] : null;
  if (opp && ensureOpponentIds(opponents) > 0) {
    const saved = storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents, { skipCloudAutoPush: true });
    if (saved === false) return false;
  }
  const gw = getGameWeek();
  gw.opponentIndex = opponentIndex;
  gw.opponentName = opp ? opp.name : null;
  gw.opponentId = opp ? (opp.id || null) : null;  // stable ID (#33)
  if (weekLabel !== undefined) gw.weekLabel = weekLabel;
  if (storageManager.set(STORAGE_KEYS.GAME_WEEK, gw) === false) return false;
  // Invalidate script's scouting cache so next render fetches fresh data
  if (typeof invalidateScoutCache === "function") invalidateScoutCache();
  // Sync the persistent game-week bar across all pages
  updateGameWeekBar();
  return true;
}

/**
 * Record the last-modified timestamp and increment version for an artifact (#35-38).
 * @param {string} type - "script" | "wristband" | "callsheet" | "gameplan" | "scout"
 */
function recordArtifactModified(type) {
  const gw = getGameWeek();
  if (!gw.lastModified || typeof gw.lastModified !== "object") gw.lastModified = {};
  if (!gw.artifactVersions || typeof gw.artifactVersions !== "object") gw.artifactVersions = {};
  gw.lastModified[type] = Date.now();
  gw.artifactVersions[type] = (gw.artifactVersions[type] || 0) + 1;
  storageManager.set(STORAGE_KEYS.GAME_WEEK, gw);
}

/**
 * Render the compact game-week context bar that sits beneath the tab strip.
 * Called once on app init and any time the active opponent / week label changes.
 */
function updateGameWeekBar() {
  const bar = document.getElementById("gameWeekBar");
  if (!bar) return;
  const gw = getGameWeek();
  const hasOpponent = Boolean(gw.opponentName);
  bar.hidden = !hasOpponent;
  if (!hasOpponent) return;

  const oppEl = document.getElementById("gwBarOpponent");
  const weekEl = document.getElementById("gwBarWeek");
  if (oppEl) oppEl.textContent = gw.opponentName;
  if (weekEl) weekEl.textContent = gw.weekLabel ? `— ${gw.weekLabel}` : "";
}

/**
 * Get the active opponent's tendencies data
 * @returns {{ name: string, plays: Array }|null}
 */
function getActiveOpponent() {
  const gw = getGameWeek();
  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  // A missing report must not borrow the film at a stale list position.
  return resolveGameWeekOpponent(opponents, gw, { strict: true }).opponent;
}

/**
 * Validate game week artifact references and return any issues (#42).
 * Returns an array of issue objects; empty array = no issues.
 */
function validateGameWeekArtifacts() {
  const gw = getGameWeek();
  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const issues = [];

  if (gw.opponentIndex !== null && !opponents[gw.opponentIndex]) {
    issues.push({ type: "game-week", field: "opponentIndex", issue: "Points to a missing opponent", value: gw.opponentIndex });
  }
  if (gw.opponentName) {
    const match = opponents.find((o) => String(o?.name || "").trim().toLowerCase() === String(gw.opponentName).trim().toLowerCase());
    if (!match) {
      issues.push({ type: "game-week", field: "opponentName", issue: "Opponent name not found in scout data", value: gw.opponentName });
    }
  }

  if (issues.length > 0) {
    console.warn("BCOffense: Orphaned artifact references detected:", issues);
  }
  return issues;
}

// ============ Schedule Manager ============

/**
 * Get the season schedule
 * @returns {Array<{week: string, date: string, opponent: string, location: string}>}
 */
function getSchedule() {
  return storageManager.get(STORAGE_KEYS.SCHEDULE, []);
}

/**
 * Save the season schedule
 */
function saveSchedule(schedule) {
  return storageManager.set(STORAGE_KEYS.SCHEDULE, schedule);
}

// ============ Game Plan Tags ============
// Tag plays for specific opponents so coaches can mark "this play is in our game plan for Week 4 vs Alabama"

/**
 * Generate a stable signature for a play (used as key for game plan tags)
 */
function playSignature(play) {
  // Use stable unique play ID if available (ensured by ensurePlaybookPlayIds on every load/import).
  // Fall back to field-based key only for plays that somehow lack an ID.
  if (play && play.id) return play.id;
  return getPlayIdentityKey(play, "tag");
}

function setPlayFieldPreservingRosterIdentity(play, field, value) {
  const keyPlayer = /^keyPlayerName([123])$/.exec(field);
  if (keyPlayer && String(play[field] || "").trim() !== String(value || "").trim()) {
    delete play[`keyPlayerRosterId${keyPlayer[1]}`];
  }
  play[field] = value;
}

/**
 * Get all game plan tags: { opponentName: [sig1, sig2, ...], ... }
 */
function getGamePlanTags(options = {}) {
  return storageManager.get(STORAGE_KEYS.GAME_PLAN_TAGS, {}, options);
}

/**
 * Check if a play is tagged for the given opponent
 */
function isPlayTaggedForOpponent(play, opponentName, options = {}) {
  if (!opponentName) return false;
  const tags = getGamePlanTags(options);
  const sigs = tags[opponentName] || [];
  return sigs.includes(playSignature(play));
}

/**
 * Toggle a play's game plan tag for an opponent
 * @returns {boolean|null} new tagged state, or null when the write could not be confirmed
 */
function togglePlayGamePlanTag(play, opponentName) {
  if (!opponentName) return false;
  const tags = getGamePlanTags({ throwOnError: true });
  if (!tags[opponentName]) tags[opponentName] = [];
  const sig = playSignature(play);
  const idx = tags[opponentName].indexOf(sig);
  if (idx >= 0) {
    tags[opponentName].splice(idx, 1);
    if (!storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, tags)) return null;
    return false;
  } else {
    tags[opponentName].push(sig);
    if (!storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, tags)) return null;
    return true;
  }
}

/**
 * Get count of plays tagged for a given opponent
 */
function getGamePlanCount(opponentName) {
  if (!opponentName) return 0;
  const tags = getGamePlanTags();
  return (tags[opponentName] || []).length;
}

function clearGamePlanTagsForOpponent(opponentName) {
  if (!opponentName) return 0;
  const tags = getGamePlanTags();
  const existing = Array.isArray(tags[opponentName]) ? tags[opponentName] : [];
  const count = existing.length;
  if (!(opponentName in tags)) return 0;
  delete tags[opponentName];
  if (!storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, tags)) return null;
  return count;
}

/**
 * Check if a play is tagged for the active game week opponent
 */
function isPlayInGamePlan(play) {
  const gw = getGameWeek();
  return isPlayTaggedForOpponent(play, gw.opponentName);
}

// ============ Tendencies Query Engine ============
// Lets any module ask: "What does this opponent do in situation X?"

/**
 * Maps call sheet category contexts to tendencies filter criteria.
 * This is how the call sheet categories "talk to" the tendencies data.
 */
const SITUATION_TO_TENDENCIES = {
  // Down-based
  "1st-down": { down: ["1"] },
  "2nd-medium": { down: ["2"], distRange: [4, 6] },
  "2nd-long": { down: ["2"], distRange: [7, 99] },
  "3rd-short-1-3": { down: ["3"], distRange: [1, 3] },
  "3rd-short-2down": { down: ["3"], distRange: [1, 3] },
  "3rd-medium": { down: ["3"], distRange: [4, 6] },
  "3rd-long": { down: ["3"], distRange: [7, 99] },
  "4th-down": { down: ["4"] },

  // Situation-based
  "short-yardage": { situation: ["3rd & Short", "Goal Line"] },
  "2-minute": { situation: ["2-Minute"] },
  "4-minute": { situation: ["4-Minute"] },
  "backed-up": {
    situation: ["Backed Up"],
    fieldPos: "own",
    yardRange: [1, 10],
  },
  "rz-20": { situation: ["Red Zone"], fieldPos: "opp", yardRange: [11, 20] },
  "rz-10": { situation: ["Red Zone"], fieldPos: "opp", yardRange: [6, 10] },
  "rz-5": {
    situation: ["Red Zone", "Goal Line"],
    fieldPos: "opp",
    yardRange: [1, 5],
  },
  "goal-line": { situation: ["Goal Line"], fieldPos: "opp", yardRange: [1, 3] },
  saigon: { situation: ["Backed Up"] },

  // Back page — play-type categories (use overall filters; scouting shows what D does overall)
  openers: { down: ["1"] },
  "perimeter-screens": {},
  screen: {},
  "base-run": {},
  "run-options": {},
  "base-pass": {},
  quick: {},
  "play-action": {},
  rpos: {},
  movement: {},
};

/**
 * Get the best defensive look for a play context (used by Script auto-fill).
 * Matches the play's preferred fields to tendencies data.
 * @param {Object} play – Playbook play with preferredDown, preferredDistance, preferredSituation, etc.
 * @returns {{ defFront: string, defCoverage: string, defBlitz: string, defStunt: string, confidence: number }|null}
 */
function getBestDefensiveLook(play) {
  const opp = getActiveOpponent();
  if (!opp) return null;

  // Build filters from play's preferred fields
  const filters = {};
  if (play.preferredDown) {
    filters.down = playPreferenceValues("preferredDown", play.preferredDown);
  }
  if (play.preferredDistance) {
    const dist = playPreferenceLabel("preferredDistance", play.preferredDistance).toLowerCase();
    if (dist === "short") filters.distRange = [1, 3];
    else if (dist === "medium") filters.distRange = [4, 6];
    else if (dist === "long") filters.distRange = [7, 99];
  }
  if (play.preferredSituation) {
    const sits = playPreferenceLabels("preferredSituation", play.preferredSituation);
    if (sits.length > 0) filters.situation = sits;
  }

  const result = queryTendencies(opp, filters);
  if (result.total === 0) {
    // Fall back to broader query with just down
    if (filters.down) {
      const broadResult = queryTendencies(opp, { down: filters.down });
      if (broadResult.total > 0) {
        return {
          defFront: broadResult.topFront[0]?.term || "",
          defCoverage: broadResult.topCoverage[0]?.term || "",
          defBlitz: broadResult.topBlitz[0]?.term || "",
          defStunt: "",
          confidence: broadResult.total,
          note: `Based on ${broadResult.total} plays (broad match)`,
        };
      }
    }
    return null;
  }

  return {
    defFront: result.topFront[0]?.term || "",
    defCoverage: result.topCoverage[0]?.term || "",
    defBlitz: result.topBlitz[0]?.term || "",
    defStunt: "",
    confidence: result.total,
    note: `Based on ${result.total} plays`,
  };
}

/**
 * Score a play for a given situation — used by smart suggestions.
 * Higher score = better fit. Accounts for preferred tags + dead-vs.
 * @param {Object} play       – Playbook play
 * @param {Object} category   – Call sheet category definition
 * @param {Object|null} intel – queryTendencies result for the category
 * @returns {{ score: number, reasons: string[], warnings: string[] }}
 */


/**
 * Get smart play suggestions for a call sheet category.
 * @param {string} categoryId – e.g. "3rd-long"
 * @param {number} [limit]    – Max suggestions to return (default 20)
 * @returns {Array<{ play: Object, score: number, reasons: string[], warnings: string[] }>}
 */
function getSmartSuggestions(categoryId, limit = 20, libraryOnly = false) {
  const category = getCallSheetTransferCategories().find((cat) => cat.id === categoryId);
  if (!category) return [];
  const intel = getTendenciesForCategory(categoryId);
  let candidates;
  if (libraryOnly) {
    const board = _gpLoadBoards()[_gpActiveOpponentKey()];
    const onBoard = board && getGamePlanBoardMembership(board);
    candidates = plays.filter((play) => !onBoard?.(play));
  } else {
    candidates = _csDraftedSource().calls;
  }
  const playerTargets = category.playerSpecific ? buildPlayerCategoryAutoFillTargets(candidates) : [];
  return candidates
    .filter((play, index) => findMatchingCategories(play).includes(categoryId) || playerTargets[index]?.has(categoryId))
    .map((play) => ({ play, ...scorePlayForSituation(play, category, intel) }))
    .sort((a, b) => b.score - a.score || String(a.play.play || "").localeCompare(String(b.play.play || "")))
    .slice(0, limit);
}

// ============ Smart Print Title ============

function getPrintPageSize(paper, orientation) {
  // Chromium does not support Tabloid as a CSS page-size keyword.
  if (paper === "tabloid") return orientation === "landscape" ? "17in 11in" : "11in 17in";
  return `${paper} ${orientation}`;
}

/**
 * Set document.title to a smart PDF filename before printing.
 * The browser uses document.title as the default "Save As" filename.
 * Returns a restore function to call after printing.
 *
 * @param {string} type - "Practice Script", "Wristband", "Game Plan", "Full Practice Day"
 * @param {string} [customName] - Optional custom name (e.g. script name, wristband name)
 * @returns {Function} Call this to restore the original title
 */
function setupPrintPageStyle(cssText) {
  let el = document.getElementById("appPrintStyle");
  if (!el) {
    el = document.createElement("style");
    el.id = "appPrintStyle";
    document.head.appendChild(el);
  }
  el.textContent = cssText;
  return el;
}

function _printCleanFilenameToken(value) {
  return String(value || "")
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function getPrintArtifactContext() {
  const gameWeek = getGameWeek();
  return {
    team: typeof getTeamName === "function" ? getTeamName() : "BCOffense",
    opponent: gameWeek?.opponentName || "",
    week: gameWeek?.weekLabel || "",
  };
}

// Export naming is a core print concern, not a Print Studio UI concern. Keep
// it available to every direct CSV/PDF/export path even when the studio panel
// has not been loaded yet.
function buildPrintStudioFilename(kind = "Material", customName = "", extension = "") {
  const context = getPrintArtifactContext();
  const seen = new Set();
  const tokens = [
    context.team || "BCOffense",
    context.opponent ? `vs-${context.opponent}` : "",
    context.week,
    customName,
    kind,
    new Date().toISOString().slice(0, 10),
  ]
    .map(_printCleanFilenameToken)
    .filter(Boolean)
    .filter((token) => {
      const key = token.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const base = tokens.join("_") || "BCOffense";
  const ext = _printCleanFilenameToken(extension).replace(/^\./, "");
  return ext ? `${base}.${ext}` : base;
}

function getPrintStudioExportName(kind, customName, extension) {
  return buildPrintStudioFilename(kind, customName, extension);
}

function setPrintTitle(type, customName) {
  const originalTitle = document.title;
  document.title = buildPrintStudioFilename(type, customName);

  return function restoreTitle() {
    document.title = originalTitle;
  };
}

/**
 * Get the configured team name (used in call sheet headers, game plan, etc.)
 * @returns {string}
 */


/**
 * Set the configured team name
 * @param {string} name
 */


/**
 * Escape a string for safe use in HTML attribute values.
 * Defined here so it's available before installation.js loads.
 */
function escapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;")
    .replace(/"/g, "&quot;")
    .replace(/`/g, "&#96;");
}

// ============ Team Color Presets ============
// 12 named schemes inspired by college football programs.
// primary = header/accent bg; text = text on primary; accent = secondary stripe color.

const TEAM_COLOR_PRESETS = [
  { id: "subway-alumni", label: "Subway Alumni", primary: "#0C2340", text: "#FFFFFF", accent: "#C99700" },
  { id: "iron-tide", label: "Iron Tide", primary: "#9E1B32", text: "#FFFFFF", accent: "#BBBCBC" },
  { id: "war-eagles", label: "War Eagles", primary: "#03244D", text: "#FFFFFF", accent: "#E87722" },
  { id: "canes-unit", label: "Canes Unit", primary: "#005030", text: "#FFFFFF", accent: "#F47321" },
  { id: "skull-session", label: "Skull Session", primary: "#BB0000", text: "#FFFFFF", accent: "#808080" },
  { id: "big-house", label: "Big House", primary: "#00274C", text: "#FFFFFF", accent: "#FFCB05" },
  { id: "dawg-pound", label: "Dawg Pound", primary: "#BA0C2F", text: "#FFFFFF", accent: "#000000" },
  { id: "forty-acres", label: "Forty Acres", primary: "#BF5700", text: "#FFFFFF", accent: "#FFFFFF" },
  { id: "duck-hunt", label: "Duck Hunt", primary: "#154733", text: "#FFFFFF", accent: "#FEE123" },
  { id: "happy-valley", label: "Happy Valley", primary: "#041E42", text: "#FFFFFF", accent: "#FFFFFF" },
  { id: "death-valley", label: "Death Valley", primary: "#461D7C", text: "#FFFFFF", accent: "#FDD023" },
  { id: "sooner-magic", label: "Sooner Magic", primary: "#841617", text: "#FFFFFF", accent: "#FDF9D0" },
];

function getActiveColorPreset() {
  const id = storageManager.get(STORAGE_KEYS.COLOR_PRESET, "");
  if (!id) return null;
  return TEAM_COLOR_PRESETS.find(function (p) { return p.id === id; }) || null;
}

function setActiveColorPreset(id) {
  storageManager.set(STORAGE_KEYS.COLOR_PRESET, id || "");
}

// ============ Overlay & Modal Helpers ============
// Consolidate duplicate overlay creation patterns

/**
 * Create a reusable overlay element with common accessibility attributes.
 * Reduces boilerplate for modal/overlay creation across 20+ instances.
 * @param {string} className - CSS class for the overlay container
 * @param {string} ariaLabel - Aria label for accessibility
 * @param {boolean} closeOnBackdrop - If true, overlay closes on backdrop click
 * @returns {HTMLElement} Configured overlay element
 */
function createOverlay(className = "", ariaLabel = "Dialog", closeOnBackdrop = false) {
  const overlay = document.createElement("div");
  overlay.className = className;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", ariaLabel);
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");

  // Backdrop close support
  if (closeOnBackdrop) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        overlay.remove();
      }
    });
  }

  return overlay;
}

/**
 * Batch multiple sanitized innerHTML updates.
 * Keeps generated markup updates going through the same sanitizer path.
 * Usage: Instead of: el1.innerHTML = h1; el2.innerHTML = h2; el3.innerHTML = h3;
 * Use: batchSetInnerHTML([{el: el1, html: h1}, {el: el2, html: h2}, {el: el3, html: h3}]);
 * @param {Array} updates - Array of {el: HTMLElement, html: string} objects
 */
function batchSetInnerHTML(updates) {
  if (!Array.isArray(updates)) return;
  updates.forEach(({ el, html }) => {
    if (el && typeof html === "string") {
      el.innerHTML = sanitizeHTML(html);
    }
  });
}
