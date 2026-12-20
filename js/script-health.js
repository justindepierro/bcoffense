function computeScriptHealthIssues() {
  const issues = [];
  if (!Array.isArray(script) || script.length === 0) return issues;

  let activeSeparatorIndex = -1;
  let activePlayCount = 0;
  let seenInPeriod = null;

  const flushPeriod = () => {
    if (activeSeparatorIndex < 0) return;
    if (activePlayCount === 0) {
      const sep = script[activeSeparatorIndex];
      issues.push({
        severity: "warn",
        type: "empty-period",
        index: activeSeparatorIndex,
        label: `Empty period: ${sep.label || "Period"}`,
      });
    }
  };

  for (let i = 0; i < script.length; i++) {
    const item = script[i];
    if (item.isSeparator) {
      flushPeriod();
      activeSeparatorIndex = i;
      activePlayCount = 0;
      seenInPeriod = new Map();
      if (!item.minutes) {
        issues.push({
          severity: "info",
          type: "no-minutes",
          index: i,
          label: `${item.label || "Period"}: no minutes set`,
        });
      }
      continue;
    }
    activePlayCount += 1;

    if (!item.play && !item.formation && !item.basePlay && !item.oneWord) {
      issues.push({
        severity: "error",
        type: "incomplete",
        index: i,
        label: `Row ${i + 1}: missing play call`,
      });
    }

    if (!item.personnel) {
      issues.push({
        severity: "info",
        type: "no-personnel",
        index: i,
        label: `Row ${i + 1}: no personnel set`,
      });
    }

    const dedupeKey = `${(item.formation || "").trim().toLowerCase()}|${(item.play || "").trim().toLowerCase()}|${(item.oneWord || "").trim().toLowerCase()}`;
    if ((item.play || item.oneWord) && seenInPeriod && seenInPeriod.has(dedupeKey)) {
      issues.push({
        severity: "warn",
        type: "duplicate",
        index: i,
        label: `Row ${i + 1}: duplicate of row ${seenInPeriod.get(dedupeKey) + 1} in this period`,
      });
    } else if (seenInPeriod) {
      seenInPeriod.set(dedupeKey, i);
    }
  }
  flushPeriod();

  return issues;
}

function updateScriptHealthBadge() {
  const btn = document.getElementById("statHealthBtn");
  const valueEl = document.getElementById("statHealth");
  if (!btn || !valueEl) return;
  const issues = computeScriptHealthIssues();
  const count = issues.length;
  if (count === 0) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  valueEl.textContent = String(count);
  const hasError = issues.some((i) => i.severity === "error");
  const hasWarn = issues.some((i) => i.severity === "warn");
  btn.classList.toggle("stat-health-error", hasError);
  btn.classList.toggle("stat-health-warn", !hasError && hasWarn);
  btn.title = `${count} script health issue${count === 1 ? "" : "s"} \u2014 click to review`;
}

async function showScriptHealthIssues() {
  const issues = computeScriptHealthIssues();
  if (issues.length === 0) {
    showToast("No script health issues \u2014 looks good", { type: "success" });
    return;
  }
  const items = issues.map((issue, i) => {
    const icon =
      issue.severity === "error" ? "\u26A0\uFE0F" :
        issue.severity === "warn" ? "\u26A1" : "\u2139\uFE0F";
    return { value: i, label: `${icon} ${issue.label}` };
  });
  const choice = await showListPicker(
    `${issues.length} script health issue${issues.length === 1 ? "" : "s"}`,
    items,
    { title: "Script Health", icon: "\uD83E\uDE7A" },
  );
  if (choice == null) return;
  const issue = issues[Number(choice)];
  if (!issue || issue.index == null) return;
  const target = document.querySelector(`.script-item[data-idx="${issue.index}"], .period-header-wrapper[data-period-index="${issue.index}"]`);
  if (target) {
    scrollElementWithinPanel(target, { behavior: "smooth", block: "center" });
    target.classList.add("script-health-flash");
    setTimeout(() => target.classList.remove("script-health-flash"), 2000);
  }
}

const SCRIPT_KEYBOARD_SHORTCUTS = [
  { keys: "1 \u2013 8", desc: "Switch tabs (Playbook, Script, Wristband, Tendencies, Call Sheet, Installation, Builder, Dashboard)" },
  { keys: "Ctrl/Cmd + Z", desc: "Undo last script change" },
  { keys: "Ctrl/Cmd + Y / Shift+Z", desc: "Redo" },
  { keys: "Ctrl/Cmd + A", desc: "Select all script rows (when focused on script)" },
  { keys: "Ctrl/Cmd + Shift + A", desc: "Clear selection" },
  { keys: "Alt + Shift + C", desc: "Collapse all periods" },
  { keys: "Alt + Shift + E", desc: "Expand all periods" },
  { keys: "Alt + Shift + P", desc: "Apply preferred fields to focused period" },
  { keys: "?", desc: "Open this shortcuts reference" },
  { keys: "Esc", desc: "Close any open overlay" },
];

function showScriptShortcutsModal() {
  if (document.getElementById("scriptShortcutsModal")) return;
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = "scriptShortcutsModal";
  const rows = SCRIPT_KEYBOARD_SHORTCUTS
    .map((s) => `<tr><td><kbd>${escapeHtml(s.keys)}</kbd></td><td>${escapeHtml(s.desc)}</td></tr>`)
    .join("");
  // NOTE: cannot use setInnerHTML here — sanitizeHTML strips <button>, which
  // would remove the Close button. All interpolated values above are escaped.
  overlay.innerHTML = `
    <div class="custom-modal" role="dialog" aria-modal="true" aria-labelledby="scriptShortcutsTitle" style="max-width:560px;">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">\u2328\uFE0F</span>
        <h3 class="custom-modal-title" id="scriptShortcutsTitle">Script Keyboard Shortcuts</h3>
      </div>
      <div class="custom-modal-body">
        <table class="script-shortcuts-table">
          <thead><tr><th>Key</th><th>Action</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="custom-modal-actions">
        <button class="btn btn-primary custom-modal-btn" id="scriptShortcutsCloseBtn">Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = (options = {}) => {
    if (typeof closeLayer === "function") closeLayer("scriptShortcutsModal", options);
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 180);
  };
  overlay.querySelector("#scriptShortcutsCloseBtn")?.addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "scriptShortcutsModal",
      scrollElement: overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      onEscape: () => close(),
    });
  }
  overlay.querySelector("#scriptShortcutsCloseBtn")?.focus();
}

function openScriptTeachingReview() {
  if (currentActiveTab !== "script" || !canAccessTab("script") || !canAccessTab("installation")) return;
  const returnFocus = getActiveLayerState()?.returnFocus;
  closeScriptToolsDrawer({ returnFocus: false });
  showModal('<div class="gp-teaching teaching-review-script"></div>', { title: "Practice Teaching", returnFocus });
  mountTeachingReview("script");
}

function scriptTeachingSummary(review) {
  const periods = [{ label: "Practice", rows: [] }];
  let reps = 0;
  let gaps = 0;
  let unknown = 0;
  for (const row of script) {
    if (!row || row._blank || row._divider) continue;
    if (row.isSeparator) {
      periods.push({ label: row.label || "Period", rows: [] });
      continue;
    }
    const count = getScriptRepCount(row);
    reps += count;
    const source = resolveWorkflowPlay(row);
    const variant = row.scriptPersonnelVariantId || row.personnelVariantId || "base";
    let play = row;
    let status = "No unique current Playbook match";
    if (source && (variant === "base" || getPlayPersonnelVariant(source, variant))) {
      play = variant === "base"
        ? { ...source, personnel: normalizeScriptPersonnelOverride(row.scriptPersonnelOverride) || source.personnel }
        : getEffectivePlayVariant(source, variant);
      const rating = reviewTeachingCall(review, play);
      if (rating?.maxStars) {
        const missing = rating.details.filter((item) => !item.installed);
        if (missing.length) gaps++;
        status = missing.map((item) => item.category + " · " + item.value).join(" / ") || "All listed components taught";
      } else {
        unknown++;
        status = "Teaching status unknown";
      }
    } else {
      unknown++;
    }
    periods.at(-1).rows.push(`<li><strong>${escapeHtml(play.personnel || "")} ${getFullCall(play) || "Unnamed call"}</strong>
      <span>${count} planned rep${count === 1 ? "" : "s"}</span>
      <span class="gp-teaching-status">${escapeHtml(status)}</span></li>`);
  }
  if (!reps) return "<p>Add calls to the open Script to review teaching.</p>";
  return `<section>
    <h4>${reps} planned rep${reps === 1 ? "" : "s"} · ${gaps} row${gaps === 1 ? "" : "s"} missing components · ${unknown} unchecked</h4>
    <p>Each Script row uses the current Playbook call and personnel.
      ${review.record?.checklist ? "" : "Installation checklist unavailable or not started."}</p>
    ${periods.filter((period) => period.rows.length).map(({ label, rows }) =>
      `<details><summary tabindex="0">${escapeHtml(label)} (${rows.length})</summary><ul>${rows.join("")}</ul></details>`).join("")}
  </section>`;
}
