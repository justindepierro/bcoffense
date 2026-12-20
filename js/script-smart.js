let smartScriptSession = null;

function openSmartScriptForPeriod(separatorIndex, trigger) {
  const separator = script[separatorIndex];
  const period = getScriptPeriods().find((entry) => entry.separator === separator);
  if (!period || period.plays.length < 2) {
    showToast("This period needs at least 2 plays for Smart Script");
    return;
  }
  const menu = trigger?.closest(".period-tools-menu");
  if (menu) menu.open = false;
  showSmartScriptDialog(separator, menu?.querySelector("summary"));
}

function showSmartScriptDialog(period, returnFocus) {
  const modal = document.getElementById("smartScriptModal");
  if (!modal) return;
  smartScriptSession = { period, returnFocus, script, state: scriptPlanningState(), preview: null };
  modal.classList.add("show");
  document.getElementById("smartScriptTitle").textContent = period
    ? `🧠 Smart Script — ${period.label || "Period"}`
    : "🧠 Smart Script";
  const preview = document.getElementById("smartScriptPreview");
  preview.replaceChildren();
  if (!modal.dataset.smartScriptInputBound) {
    modal.dataset.smartScriptInputBound = "true";
    modal.addEventListener("input", (event) => {
      const control = event.target;
      if (!smartScriptSession || !control.matches("input, select")) return;
      if (control.type === "range") {
        const suffix = control.id === "ssRunPct" ? "%" : "";
        document.getElementById(`${control.id}Val`).textContent = control.value + suffix;
      }
      smartScriptSession.preview = null;
      preview.replaceChildren();
    });
  }
  openLayer(modal, {
    exclusive: false,
    scrollElement: modal.querySelector(".modal-content"),
    initialFocus: "#ssRuleHashFlow",
    returnFocus,
    onEscape: closeSmartScript,
  });
}

function normalizeHash(h) {
  if (!h) return "";
  const value = h.trim().toLowerCase();
  if (value.startsWith("l")) return "Left";
  if (value.startsWith("r")) return "Right";
  if (value.startsWith("m")) return "Middle";
  return "";
}

function inferHashFromHitChart(play) {
  const chart = [play.hitChart1, play.hitChart2, play.hitChart3].find(Boolean);
  const words = String(chart || "").trim().toLowerCase().split(/\s+/);
  // Direction may be written first or last. Neither position declares type.
  for (const word of [words[0], words.at(-1)]) {
    if (["left", "l", "right", "r", "middle", "m"].includes(word)) return normalizeHash(word);
  }
  return "";
}

function getSmartScriptConfig() {
  return {
    hashFlow: {
      enabled: document.getElementById("ssRuleHashFlow").checked,
      weight: parseInt(document.getElementById("ssWeightHashFlow").value, 10),
    },
    downProgression: {
      enabled: document.getElementById("ssRuleDownProgression").checked,
      weight: parseInt(document.getElementById("ssWeightDownProg").value, 10),
      cycle: parseInt(document.getElementById("ssDownCycle").value, 10),
      targetDown: document.getElementById("ssDownTarget").value,
    },
    typeVariety: {
      enabled: document.getElementById("ssRuleTypeVariety").checked,
      weight: parseInt(
        document.getElementById("ssWeightTypeVariety").value,
        10,
      ),
    },
    personnelCluster: {
      enabled: document.getElementById("ssRulePersonnelCluster").checked,
      weight: parseInt(document.getElementById("ssWeightPersonnel").value, 10),
    },
    tempoVariety: {
      enabled: document.getElementById("ssRuleTempoVariety").checked,
      weight: parseInt(document.getElementById("ssWeightTempo").value, 10),
    },
    formationSpread: {
      enabled: document.getElementById("ssRuleFormationSpread").checked,
      weight: parseInt(document.getElementById("ssWeightFormation").value, 10),
    },
    startHash: {
      enabled: document.getElementById("ssRuleStartHash").checked,
      hash: document.getElementById("ssStartHash").value,
    },
    runPassBalance: {
      enabled: document.getElementById("ssRuleRunPassBal").checked,
      weight: parseInt(document.getElementById("ssWeightRunPassBal").value, 10),
      targetRunPct: parseInt(document.getElementById("ssRunPct").value, 10),
    },
    constraintPairing: {
      enabled: document.getElementById("ssRuleConstraint").checked,
      weight: parseInt(document.getElementById("ssWeightConstraint").value, 10),
    },
  };
}

function areConstraintLinked(playA, playB) {
  if (!playA || !playB) return false;
  if (!distinctConstraintCalls(playA, playB)) return false;
  const names = (source, target) => {
    const keys = constraintAnswerKeys(target);
    return playConstraintTerms(source).some((term) => keys.includes(playConceptKey(term)));
  };
  return names(playA, playB) || names(playB, playA);
}

function scoreCandidate(candidate, pos, placed, config) {
  let score = 0;
  const breakdown = {};
  const prev = placed.length > 0 ? placed[placed.length - 1] : null;

  if (config.hashFlow.enabled && prev) {
    const prevHit = inferHashFromHitChart(prev);
    const candidateHash = normalizeHash(candidate.hash) || normalizeHash(candidate.preferredHash);
    const prevResultHash =
      prevHit ||
      normalizeHash(prev.hash) ||
      normalizeHash(prev.preferredHash) ||
      "";
    let hashScore = 0;
    if (prevResultHash && candidateHash) {
      if (prevResultHash === candidateHash) {
        hashScore = config.hashFlow.weight * 10;
      } else if (prevResultHash === "Middle" || candidateHash === "Middle") {
        hashScore = config.hashFlow.weight * 4;
      }
    } else if (prevResultHash && !candidateHash) {
      hashScore = config.hashFlow.weight * 2;
    }
    score += hashScore;
    breakdown.hashFlow = hashScore;
  }

  if (config.startHash.enabled && placed.length === 0) {
    const candidateHash = normalizeHash(candidate.hash) || normalizeHash(candidate.preferredHash);
    let startScore = 0;
    if (candidateHash === config.startHash.hash) {
      startScore = 15;
    } else if (candidateHash === "Middle") {
      startScore = 5;
    }
    score += startScore;
    breakdown.startHash = startScore;
  }

  if (config.downProgression.enabled) {
    const posInSequence = placed.length + 1;
    const isTargetPosition = posInSequence % config.downProgression.cycle === 0;
    let downScore = 0;
    if (isTargetPosition) {
      if (playPreferenceMatches(candidate, "preferredDown", [config.downProgression.targetDown])) {
        downScore = config.downProgression.weight * 10;
      }
    }
    score += downScore;
    breakdown.downProg = downScore;
  }

  if (config.typeVariety.enabled && prev) {
    const prevType = canonicalPlayType(prev.type).toLowerCase();
    const candidateType = canonicalPlayType(candidate.type).toLowerCase();
    let typeScore = 0;
    if (prevType === candidateType) {
      typeScore -= config.typeVariety.weight * 6;
    } else {
      const prevRunPass = classifyRunPass(prev.type);
      const candidateRunPass = classifyRunPass(candidate.type);
      if (
        prevRunPass !== "either" &&
        candidateRunPass !== "either" &&
        prevRunPass !== candidateRunPass
      ) {
        typeScore += config.typeVariety.weight * 5;
      } else {
        typeScore += config.typeVariety.weight * 3;
      }
    }
    if (placed.length >= 2) {
      const prevPrev = placed[placed.length - 2];
      if (
        canonicalPlayType(prevPrev.type).toLowerCase() === prevType &&
        prevType === candidateType
      ) {
        typeScore -= config.typeVariety.weight * 10;
      }
    }
    score += typeScore;
    breakdown.typeVariety = typeScore;
  }

  if (config.personnelCluster.enabled && prev) {
    const prevPersonnel = (prev.personnel || "").toLowerCase();
    const candidatePersonnel = (candidate.personnel || "").toLowerCase();
    let personnelScore = 0;
    if (prevPersonnel === candidatePersonnel) {
      personnelScore = config.personnelCluster.weight * 5;
    }
    score += personnelScore;
    breakdown.personnel = personnelScore;
  }

  if (config.tempoVariety.enabled && prev) {
    const prevTempo = (prev.tempo || "").toLowerCase();
    const candidateTempo = (candidate.tempo || "").toLowerCase();
    let tempoScore = 0;
    if (prevTempo === candidateTempo) {
      tempoScore -= config.tempoVariety.weight * 4;
    } else {
      tempoScore += config.tempoVariety.weight * 2;
    }
    score += tempoScore;
    breakdown.tempo = tempoScore;
  }

  if (config.formationSpread.enabled && prev) {
    const prevFormation = (prev.formation || "").toLowerCase();
    const candidateFormation = (candidate.formation || "").toLowerCase();
    let formationScore = 0;
    if (prevFormation === candidateFormation) {
      formationScore -= config.formationSpread.weight * 5;
    } else {
      formationScore += config.formationSpread.weight * 2;
    }
    score += formationScore;
    breakdown.formation = formationScore;
  }

  if (
    config.runPassBalance &&
    config.runPassBalance.enabled &&
    placed.length > 0
  ) {
    const targetRunPct = (config.runPassBalance.targetRunPct ?? 50) / 100;
    const candidateRunPass = classifyRunPass(candidate.type);
    let runPassScore = 0;
    if (candidateRunPass !== "either") {
      let runs = 0;
      let passes = 0;
      placed.forEach((play) => {
        const runPass = classifyRunPass(play.type);
        if (runPass === "run") runs++;
        else if (runPass === "pass") passes++;
      });
      const total = runs + passes;
      if (total > 0) {
        const currentRunPct = runs / total;
        if (candidateRunPass === "run" && currentRunPct < targetRunPct) {
          runPassScore = config.runPassBalance.weight * 6;
        } else if (
          candidateRunPass === "pass" &&
          currentRunPct > targetRunPct
        ) {
          runPassScore = config.runPassBalance.weight * 6;
        } else if (
          candidateRunPass === "run" &&
          currentRunPct > targetRunPct + 0.15
        ) {
          runPassScore = -(config.runPassBalance.weight * 4);
        } else if (
          candidateRunPass === "pass" &&
          currentRunPct < targetRunPct - 0.15
        ) {
          runPassScore = -(config.runPassBalance.weight * 4);
        }
      }
    }
    score += runPassScore;
    breakdown.runPassBal = runPassScore;
  }

  if (config.constraintPairing && config.constraintPairing.enabled && prev) {
    let constraintScore = 0;
    if (areConstraintLinked(prev, candidate)) {
      constraintScore = config.constraintPairing.weight * 8;
    }
    if (
      placed.length >= 2 &&
      areConstraintLinked(placed[placed.length - 2], candidate)
    ) {
      constraintScore = Math.max(
        constraintScore,
        config.constraintPairing.weight * 5,
      );
    }
    score += constraintScore;
    breakdown.constraint = constraintScore;
  }

  if (config._returnBreakdown) {
    return { score, breakdown };
  }
  return score;
}

function runSmartScript(plays, config) {
  const remaining = [...plays];
  const result = [];
  const useLookahead = plays.length <= 80;
  const tieThreshold = 3;

  for (let index = 0; index < plays.length; index++) {
    const scored = [];

    for (let candidateIndex = 0; candidateIndex < remaining.length; candidateIndex++) {
      let score = scoreCandidate(remaining[candidateIndex], index, result, config);
      if (typeof score === "object") score = score.score;

      if (useLookahead && remaining.length > 1 && index < plays.length - 1) {
        const hypothetical = [...result, remaining[candidateIndex]];
        let bestNext = -Infinity;
        for (let lookaheadIndex = 0; lookaheadIndex < remaining.length; lookaheadIndex++) {
          if (lookaheadIndex === candidateIndex) continue;
          let nextScore = scoreCandidate(
            remaining[lookaheadIndex],
            index + 1,
            hypothetical,
            config,
          );
          if (typeof nextScore === "object") nextScore = nextScore.score;
          if (nextScore > bestNext) bestNext = nextScore;
        }
        score += bestNext * 0.35;
      }

      scored.push({ idx: candidateIndex, score });
    }

    scored.sort((a, b) => b.score - a.score);

    const bestScore = scored[0].score;
    const tiedCandidates = scored.filter(
      (candidate) => candidate.score >= bestScore - tieThreshold,
    );
    const pick =
      tiedCandidates[Math.floor(Math.random() * tiedCandidates.length)];

    result.push(remaining[pick.idx]);
    remaining.splice(pick.idx, 1);
  }

  return result;
}

async function openSmartScript() {
  const plays = script.filter((play) => !play.isSeparator);
  if (plays.length < 2) {
    await showModal("Add at least 2 plays to the script to use Smart Script.", {
      title: "Smart Script",
      icon: "🧠",
    });
    return;
  }

  const returnFocus = document.querySelector("#scriptToolsDrawer.open .more-tools-btn") || document.activeElement;
  showSmartScriptDialog(null, returnFocus);
}

function closeSmartScript() {
  const modal = document.getElementById("smartScriptModal");
  if (!modal) return;
  const session = smartScriptSession;
  smartScriptSession = null;
  closeLayer(modal);
  modal.classList.remove("show");
  if (session?.period && !session.returnFocus?.isConnected) {
    const periodId = CSS.escape(String(session.period.id));
    focusLayerElement(document.querySelector(`#scriptPlays [data-period-id="${periodId}"] .period-tools-menu > summary`));
  }
}

function getCurrentSmartScriptSession() {
  const session = smartScriptSession;
  if (!session) return null;
  if (session.script === script && (!session.period || script.includes(session.period)) &&
      canEditUser() && canAccessTab("script") && session.state === scriptPlanningState()) return session;
  closeSmartScript();
  showToast("Practice changed or Playbook updated. Reopen Smart Script to review the current calls.", { type: "warning" });
  return null;
}

function planSmartScript(session, config) {
  const periods = getScriptPeriods().filter(({ separator }) => !session.period || separator === session.period);
  return periods.map(({ separator, plays }) => {
    let nextHash = config.startHash.enabled ? config.startHash.hash : "";
    // Sort a separate view so a Playbook refresh never replaces practice
    // identities, locally entered looks, reps, notes or assignments.
    const originals = new Map(plays.map((row) => [{ ...getScriptPlanningPlay(row), hash: row.hash }, row]));
    const rows = runSmartScript([...originals.keys()], config).map((play) => {
      const original = originals.get(play);
      const hash = original.hash ? normalizeHash(original.hash) || original.hash : nextHash || normalizeHash(play.preferredHash);
      nextHash = inferHashFromHitChart(play);
      return { play, original, hash };
    });
    return { separator, rows };
  });
}

function smartScriptCoverageContext() {
  const board = canAccessTab("gameplan") ? _gpLoadBoards()[_gpActiveOpponentKey()] : null;
  return {
    groups: board ? _gpPracticeCoverage(board).groups : null,
    checklist: getTeachingChecklist(),
  };
}

function smartScriptPeriodCoverage(rows, context) {
  const { groups, checklist } = context;
  const covered = new Set();
  let reps = 0;
  let missing = 0;
  const labels = rows.map(({ original }) => {
    const call = resolveScriptPracticeCall(original);
    if (!call) return "Script copy";
    const key = _gpPracticeKey(call.source, call.variant, call.play.personnel, original.scriptPreShift);
    const group = groups?.get(key);
    const labels = [];
    if (group) {
      covered.add(key);
      reps += getScriptRepCount(original);
      labels.push([...group.boxes].join(" · "));
    } else if (groups) {
      labels.push("Outside plan");
    }
    if (checklist) {
      const rating = getPlayInstallRating(call.play, checklist);
      const gaps = rating.details.filter((item) => !item.installed);
      if (gaps.length) {
        missing++;
        labels.push("Needs teaching · " + gaps.map((item) => item.value).join(", "));
      } else if (rating.maxStars) labels.push("Installed");
    }
    return labels.join(" / ") || "—";
  });
  const summary = [];
  if (groups?.size) summary.push(`${covered.size} of ${groups.size} drafted calls · ${reps} planned rep${reps === 1 ? "" : "s"} in this period`);
  if (checklist && missing) summary.push(missing + (missing === 1 ? " row needs teaching" : " rows need teaching"));
  return { summary: summary.join(" · "), labels };
}

function previewSmartScript() {
  const session = getCurrentSmartScriptSession();
  if (!session) return;
  const config = getSmartScriptConfig();
  const periods = planSmartScript(session, config);
  session.preview = periods;
  const previewEl = document.getElementById("smartScriptPreview");
  const context = smartScriptCoverageContext();
  let html =
    '<p class="smart-preview-note">Current Playbook preferences guide the order. Script copies without a unique match use their saved fields. Existing hashes and defensive looks stay in place.</p>' +
    '<table class="smart-preview-table"><thead><tr><th>#</th><th>Hash</th><th>Type</th><th>R/P</th><th>Formation</th><th>Play</th><th>Personnel</th><th>Down</th><th>Flow</th><th>Score</th><th>Plan &amp; teaching</th></tr></thead><tbody>';
  let num = 1;

  periods.forEach((period) => {
    if (period.separator) {
      html += `<tr style="background:${UI_COLORS.bgDarkNav};color:var(--color-text-inverse);font-weight:600;"><td colspan="11">${escapeHtml(period.separator.label || "Period")}</td></tr>`;
    }
    const coverage = smartScriptPeriodCoverage(period.rows, context);
    if (coverage.summary) html += `<tr class="smart-preview-coverage"><td colspan="11">${escapeHtml(coverage.summary)}</td></tr>`;
    const sorted = period.rows.map(({ play }) => play);
    const breakdownConfig = { ...config, _returnBreakdown: true };
    let runs = 0;
    let passes = 0;

    period.rows.forEach(({ play, hash }, index) => {
      const hitResult = inferHashFromHitChart(play);
      const runPass = classifyRunPass(play.type);
      if (runPass === "run") runs++;
      else if (runPass === "pass") passes++;
      const runPassLabel = runPass === "run" ? "🏃R" : runPass === "pass" ? "🏈P" : "~";

      const arrow = hitResult ? "→ " + hitResult : "";

      const placedBefore = sorted.slice(0, index);
      const result = scoreCandidate(play, index, placedBefore, breakdownConfig);
      const scoreVal = typeof result === "object" ? result.score : result;
      const breakdown = typeof result === "object" ? result.breakdown : {};

      const parts = [];
      if (breakdown.hashFlow) parts.push("Hash:" + breakdown.hashFlow);
      if (breakdown.startHash) parts.push("Start:" + breakdown.startHash);
      if (breakdown.downProg) parts.push("Down:" + breakdown.downProg);
      if (breakdown.typeVariety) parts.push("Type:" + breakdown.typeVariety);
      if (breakdown.personnel) parts.push("Pers:" + breakdown.personnel);
      if (breakdown.tempo) parts.push("Tempo:" + breakdown.tempo);
      if (breakdown.formation) parts.push("Form:" + breakdown.formation);
      if (breakdown.runPassBal) parts.push("R/P:" + breakdown.runPassBal);
      if (breakdown.constraint) parts.push("Constr:" + breakdown.constraint);
      const tooltip = parts.length > 0 ? parts.join(" | ") : "—";

      const scoreColor =
        scoreVal > 0
          ? UI_COLORS.scoreGreen
          : scoreVal < 0
            ? UI_COLORS.scoreRed
            : UI_COLORS.textLight;

      html += `<tr>
        <td>${num++}</td>
        <td>${escapeHtml(hash || normalizeHash(play.hash) || "-")}</td>
        <td>${escapeHtml(play.type || "")}</td>
        <td class="smart-preview-run-pass">${runPassLabel}</td>
        <td>${escapeHtml(play.formation || "")}</td>
        <td>${escapeHtml(play.play || "")}</td>
        <td>${escapeHtml(play.personnel || "")}</td>
        <td>${escapeHtml(formatDownOrdinal(play.preferredDown) || "-")}</td>
        <td class="hash-arrow">${arrow}</td>
        <td title="${escapeHtml(tooltip)}" style="color:${scoreColor};cursor:help;font-weight:600;">${scoreVal > 0 ? "+" : ""}${scoreVal}</td>
        <td class="smart-preview-status">${escapeHtml(coverage.labels[index])}</td>
      </tr>`;
    });

    const total = runs + passes;
    if (total > 0) {
      const runPct = Math.round((runs / total) * 100);
      html += `<tr style="background:${UI_COLORS.bgDarkNav};color:var(--color-white-alpha-70);font-size:0.85em;"><td colspan="11">📊 Period R/P: ${runs}R / ${passes}P (${runPct}% run)</td></tr>`;
    }
  });

  html += "</tbody></table>";
  previewEl.innerHTML = html;
}

function applySmartScript() {
  const session = getCurrentSmartScriptSession();
  if (!session) return;
  if (_storageArtifactHeldForReview("script", true)) return;
  const plan = session.preview || planSmartScript(session, getSmartScriptConfig());

  saveScriptState();
  const newScript = plan.flatMap(({ separator, rows }) => {
    const updated = rows.map(({ play, original, hash }) => {
      Object.assign(original, scriptPreferredUpdates(original, { ...play, preferredHash: hash?.charAt(0) }));
      return original;
    });
    return separator ? [separator, ...updated] : updated;
  });

  if (session.period) {
    const start = script.indexOf(session.period);
    script.splice(start, newScript.length, ...newScript);
  } else {
    script = newScript;
  }
  renderScript();
  closeSmartScript();
  const status = session.period ? `Smart Script applied to ${session.period.label || "Period"}` : "Smart Script applied";
  setScriptToolbarStatus(status, "success", AUTOSAVE_DEBOUNCE_MS);
}

function getScriptPeriods() {
  const periods = [];
  let current = { separator: null, plays: [] };

  script.forEach((item) => {
    if (item.isSeparator) {
      if (current.plays.length > 0 || current.separator) {
        periods.push(current);
      }
      current = { separator: item, plays: [] };
    } else {
      current.plays.push(item);
    }
  });

  if (current.plays.length > 0 || current.separator) {
    periods.push(current);
  }

  return periods;
}
