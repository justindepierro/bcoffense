function getScriptTimelinePeriodColor(separator) {
  const color = (separator?.color || "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : UI_COLORS.periodDefault;
}

function getScriptTimelinePeriodPlays(separatorIndex) {
  const periodPlays = [];
  for (let index = separatorIndex + 1; index < script.length; index++) {
    const item = script[index];
    if (item?.isSeparator) break;
    if (item) periodPlays.push(item);
  }
  return periodPlays;
}

function splitScriptTimelineValues(value) {
  return String(value || "")
    .split(/[;,/|]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function formatScriptTimelineDown(down) {
  const normalized = String(down || "").trim();
  const suffixMap = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th" };
  return suffixMap[normalized] || normalized;
}

function getScriptTimelineSituationLabels(play) {
  const labels = [];
  const situations = splitScriptTimelineValues(play?.preferredSituation);
  const downs = splitScriptTimelineValues(play?.preferredDown);
  const distances = splitScriptTimelineValues(play?.preferredDistance);
  const fieldPositions = splitScriptTimelineValues(play?.preferredFieldPosition);

  situations.forEach((situation) => labels.push(situation));

  if (downs.length && distances.length) {
    downs.forEach((down) => {
      distances.forEach((distance) => {
        labels.push(`${formatScriptTimelineDown(down)} ${distance}`);
      });
    });
  } else if (downs.length) {
    downs.forEach((down) => labels.push(`${formatScriptTimelineDown(down)} Down`));
  } else if (distances.length) {
    distances.forEach((distance) => labels.push(distance));
  }

  fieldPositions.forEach((fieldPosition) => labels.push(fieldPosition));

  return labels.length ? Array.from(new Set(labels)) : ["No situation"];
}

function getTopScriptTimelineSituations(periodPlays, maxItems = 3) {
  const counts = new Map();
  periodPlays.forEach((play) => {
    const reps = parseInt(play?.reps, 10) || 1;
    getScriptTimelineSituationLabels(play).forEach((label) => {
      counts.set(label, (counts.get(label) || 0) + reps);
    });
  });

  return Array.from(counts, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, maxItems);
}

function getScriptTimelinePlayFamily(play) {
  const type = String(play?.type || "").trim().toLowerCase();
  if (type.includes("run")) return "run";
  if (["pass", "quick", "screen", "play action"].some((token) => type.includes(token))) {
    return "pass";
  }
  return "other";
}

function buildScriptTimelineBalance(periodPlays) {
  let runReps = 0;
  let passReps = 0;
  let totalReps = 0;

  periodPlays.forEach((play) => {
    const reps = parseInt(play?.reps, 10) || 1;
    const family = getScriptTimelinePlayFamily(play);
    totalReps += reps;
    if (family === "run") runReps += reps;
    else if (family === "pass") passReps += reps;
  });

  return {
    runPct: totalReps > 0 ? Math.round((runReps / totalReps) * 100) : 0,
    passPct: totalReps > 0 ? Math.round((passReps / totalReps) * 100) : 0,
  };
}

function buildScriptTimelinePeriods(renderContext) {
  const periodStatsMap = renderContext?.periodStatsBySeparatorIndex || buildPeriodStatsMap(script);
  // A single period has no jump rail. Skip the per-play accessibility summaries.
  if (periodStatsMap.size <= 1) return [];
  const periods = [];

  script.forEach((item, index) => {
    if (!item?.isSeparator) return;

    const periodPlays = getScriptTimelinePeriodPlays(index);
    const stats = getPeriodStats(index, periodStatsMap);
    const balance = buildScriptTimelineBalance(periodPlays);
    periods.push({
      id: item.id,
      index,
      label: item.label || "Period",
      color: getScriptTimelinePeriodColor(item),
      minutes: parseInt(item.minutes, 10) || 0,
      playCount: stats.playCount,
      reps: stats.periodReps,
      runPct: balance.runPct,
      passPct: balance.passPct,
      situationLoad: getTopScriptTimelineSituations(periodPlays),
    });
  });

  return periods;
}

function renderScriptTimeline(renderContext) {
  const timelineEl = document.getElementById("scriptTimeline");
  if (!timelineEl) return;

  const periods = buildScriptTimelinePeriods(renderContext);
  if (periods.length <= 1) {
    timelineEl.hidden = true;
    timelineEl.innerHTML = "";
    return;
  }

  const summary = renderContext?.renderSummary || buildScriptRenderSummary(script);
  const totalTime = summary.totalTime || periods.reduce((sum, period) => sum + period.minutes, 0);
  const totalReps = summary.totalReps || periods.reduce((sum, period) => sum + period.reps, 0);
  const hasTimedPlan = totalTime > 0;
  const timeLabel = totalTime ? `${totalTime} min` : "No time set";
  const repLabel = `${totalReps} ${totalReps === 1 ? "rep" : "reps"}`;

  timelineEl.hidden = false;
  timelineEl.innerHTML = `
    <div class="script-timeline-head">
      <div>
        <h4>Practice Timeline</h4>
        <p>${periods.length} periods • ${repLabel} • ${timeLabel}</p>
      </div>
      <span class="script-timeline-hint">Tap a period to jump</span>
    </div>
    <div class="script-timeline-track">
      ${periods
      .map((period) => {
        const loadTotal = hasTimedPlan ? totalTime : totalReps;
        const loadBasis = hasTimedPlan ? period.minutes : period.reps;
        const loadPct = loadTotal > 0 && loadBasis > 0
          ? Math.min(100, Math.max(5, Math.round((loadBasis / loadTotal) * 100)))
          : 0;
        const playCount = `${period.playCount} ${period.playCount === 1 ? "play" : "plays"}`;
        const repCount = `${period.reps} ${period.reps === 1 ? "rep" : "reps"}`;
        const minutes = period.minutes || 0;
        const ariaLabel =
          `${period.label}, ${playCount}, ${repCount}, ` +
          `${minutes} ${minutes === 1 ? "minute" : "minutes"}, ${period.runPct}% run and ${period.passPct}% pass by reps. ` +
          `Top situations: ${period.situationLoad.map((bucket) => bucket.label).join(", ")}. Jump to period or drag to reorder.`;
        const periodId = escapeHtml(String(period.id));

        return `
        <article class="script-timeline-card" draggable="true" data-drag="periodStart" data-idx="${period.index}" data-period-id="${periodId}" data-period-drop-id="${periodId}" style="--period-color: ${period.color}; --period-load: ${loadPct}%;" aria-label="${escapeHtml(ariaLabel)}">
          <span class="script-timeline-color" aria-hidden="true"></span>
          <span class="script-timeline-card-main">
            <button type="button" class="script-timeline-jump" data-action="jumpToPeriod" data-arg="${periodId}" title="Jump to ${escapeHtml(period.label)}">
              <span class="script-timeline-title">${escapeHtml(period.label)}</span>
              <span class="script-timeline-meta">${playCount} • ${repCount} • ${minutes} min</span>
            </button>
            <span class="script-timeline-load" aria-label="${loadPct}% of ${hasTimedPlan ? "practice time" : "practice reps"}"><span></span></span>
          </span>
        </article>`;
      })
      .join("")}
    </div>
  `;
}

function refreshScriptTimeline() {
  if (!document.getElementById("scriptTimeline")) return;
  scriptDerivedUiSignature = buildScriptDerivedUiSignature(script);
  renderScriptTimeline({
    periodStatsBySeparatorIndex: buildPeriodStatsMap(script),
    renderSummary: buildScriptRenderSummary(script),
  });
}
