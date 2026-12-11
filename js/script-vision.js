// ============================================================
// SCRIPT VISION PANEL — practice rep distribution by Picture
//
// Visible only in the staff Script builder when Vision Mode is on. Compares reps in
// the current script[] grouped by the Four Pictures, vs. the
// VISION_2026.repDistribution.byPicture targets.
// ============================================================

(function _injectScriptVisionPanel() {
  document.addEventListener("DOMContentLoaded", () => {
    const scriptPanel = document.getElementById("script");
    if (!scriptPanel) return;
    if (document.getElementById("visionRepPanel")) return;
    const panel = document.createElement("div");
    panel.id = "visionRepPanel";
    panel.className = "vision-rep-panel hidden";
    panel.setAttribute("aria-live", "polite");
    // Insert just after the script-header-panel
    const header = scriptPanel.querySelector(".script-header-panel");
    if (header && header.parentNode) {
      header.parentNode.insertBefore(panel, header.nextSibling);
    } else {
      scriptPanel.insertBefore(panel, scriptPanel.firstChild);
    }
  });
})();

function renderScriptVisionPanel() {
  const panel = document.getElementById("visionRepPanel");
  if (!panel) return;
  const on = typeof isVisionMode === "function" && isVisionMode();
  if (!on || isPlayerScriptRole() || typeof VISION_2026 === "undefined") {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  const list =
    typeof script !== "undefined" && Array.isArray(script) ? script : [];
  const counts = { wideZone: 0, pullers: 0, downhill: 0, antiFront: 0, _other: 0 };
  let total = 0;
  for (const play of list) {
    if (!play || play.isSeparator) continue;
    const reps = getScriptRepCount(play);
    const picture = getPlayPicture(play);
    const key = Object.hasOwn(counts, picture) ? picture : "_other";
    counts[key] += reps;
    total += reps;
  }
  if (total === 0) {
    panel.classList.remove("hidden");
    panel.innerHTML = `
      <div class="vrp-shell">
        <div class="vrp-title">🎯 Vision Pulse</div>
        <div class="vrp-empty">Add plays to see Picture distribution vs. 2026 targets.</div>
      </div>`;
    return;
  }
  const targets = VISION_2026.repDistribution?.byPicture || {};
  const labels = {
    wideZone: "Wide Zone",
    pullers: "Pullers/Counter",
    downhill: "Downhill/ISO",
    antiFront: "Anti-front",
  };
  const rowsHtml = Object.keys(labels)
    .map((key) => {
      const cnt = counts[key];
      const pct = Math.round((cnt / total) * 100);
      const target = Math.round(((targets[key] ?? 0) || 0) * 100);
      const drift = pct - target;
      let driftHtml = "";
      if (target > 0) {
        const cls =
          Math.abs(drift) <= 5
            ? "vrp-ok"
            : Math.abs(drift) <= 12
              ? "vrp-warn"
              : "vrp-err";
        driftHtml = `<span class="vrp-drift ${cls}">${drift > 0 ? "+" : ""}${drift}%</span>`;
      }
      const fillPct = Math.min(100, pct);
      const targetPct = Math.min(100, target);
      return `
        <div class="vrp-row" title="${cnt} of ${total} reps. Target ${target}%.">
          <div class="vrp-row-label">${labels[key]}</div>
          <div class="vrp-bar">
            <div class="vrp-bar-fill" style="width:${fillPct}%"></div>
            ${target > 0 ? `<div class="vrp-bar-target" style="left:${targetPct}%"></div>` : ""}
          </div>
          <div class="vrp-row-stats">
            <span class="vrp-pct">${pct}%</span>
            <span class="vrp-count">${cnt}/${total}</span>
            ${driftHtml}
          </div>
        </div>`;
    })
    .join("");
  const otherPct = Math.round((counts._other / total) * 100);
  panel.classList.remove("hidden");
  panel.innerHTML = `
    <div class="vrp-shell">
      <div class="vrp-title">
        🎯 Vision Pulse
        <span class="vrp-sub">${total} ${total === 1 ? "rep" : "reps"} · Picture targets</span>
      </div>
      <div class="vrp-rows">${rowsHtml}</div>
      ${counts._other ? `<div class="vrp-foot">Unclassified: ${counts._other} (${otherPct}%) — tag with a picture concept (Worm/Wolf, Rebel, Hulk, Toledo, etc.)</div>` : ""}
    </div>`;
}

// Refresh when Vision Mode changes and once after the initial DOM is ready.
document.addEventListener("visionmodechange", renderScriptVisionPanel);
document.addEventListener("DOMContentLoaded", () => {
  renderScriptVisionPanel();
});
