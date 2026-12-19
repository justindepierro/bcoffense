// Player and coach standings, signal modes, and player profile dialogs.

function _renderQuizLeaderRows(rows, player) {
  const safeRows = Array.isArray(rows) && rows.length
    ? rows
    : [{ name: player, points: 0, rank: 1, tier: _getQuizTier(0) }];
  return safeRows
    .map((row) => {
      const rowPoints = Number(row.points ?? row.totalPoints ?? 0);
      const achievement = _getQuizAchievementSummary(rowPoints);
      return `
        <button type="button" class="player-quiz-leader-row" data-action="openPlayerLeaderboardDetail" data-arg="${escapeAttr(row.name)}">
          <span class="player-quiz-rank">#${row.rank}</span>
          <strong>${escapeHtml(row.name)}</strong>
          <span>${escapeHtml(row.tier)}</span>
          <span class="player-quiz-achievement${achievement.stars ? " has-stars" : ""}" aria-label="${escapeAttr(achievement.label)}">${escapeHtml(achievement.stars ? `${achievement.starText} ${achievement.shortLabel}` : "No stars")}</span>
          <b>${Math.round(rowPoints)} pts</b>
        </button>
      `;
    })
    .join("");
}

function _formatSignalSprintPace(ms) {
  const value = Number(ms || 0);
  return value > 0 ? `${(value / 1000).toFixed(1)}s` : "-";
}

function _renderSignalLeaderboardRows(rows, player, variant, { emptyText, rowClass, columns }) {
  const coach = variant === "coach";
  if (!Array.isArray(rows) || !rows.length || rows.every((row) => row.empty)) {
    return `<div class="${coach ? "coach-quiz-empty" : "player-leaderboard-empty"}">${escapeHtml(emptyText)}</div>`;
  }
  const current = _normalizeQuizPlayerName(player || "");
  const action = coach ? "selectCoachQuizLeaderboardPlayer" : "openPlayerLeaderboardDetail";
  return rows.map((row) => {
    const isCurrent = _normalizeQuizPlayerName(row.name) === current;
    const correct = `${Math.round(row.correct || 0)} correct`;
    const percent = `${Math.round(row.percent || 0)}%`;
    const [score, second, third] = columns(row, correct, percent);
    return `
      <button type="button" class="signal-sprint-leader-row${rowClass}${isCurrent ? " is-current" : ""}" data-action="${action}" data-arg="${escapeAttr(row.name)}">
        <span class="signal-sprint-rank">#${row.rank}</span>
        <strong>${escapeHtml(row.name)}</strong>
        <span class="signal-sprint-score">${escapeHtml(score)}</span>
        <span>${escapeHtml(second)}</span>
        <span>${escapeHtml(third)}</span>
      </button>
    `;
  }).join("");
}

function _renderSignalSprintLeaderboardRows(rows, player, variant = "player") {
  return _renderSignalLeaderboardRows(rows, player, variant, {
    emptyText: "No Signal Sprint attempts yet. Run the 100 Second Sprint to set the first score.",
    rowClass: "",
    columns: (row, correct, percent) => [correct, percent, `${_formatSignalSprintPace(row.averageAnswerMs)} avg`],
  });
}

function _renderSignalBattleLeaderboardRows(rows, player, variant = "player") {
  return _renderSignalLeaderboardRows(rows, player, variant, {
    emptyText: "No 6 Seconds of Battle attempts yet. Play a round to set the first score.",
    rowClass: " signal-battle-leader-row",
    columns: (row, correct, percent) => [correct, `${_formatSignalSprintPace(row.averageReactionMs)} avg`, percent],
  });
}

function _renderSignalHeatCheckLeaderboardRows(rows, player, variant = "player") {
  return _renderSignalLeaderboardRows(rows, player, variant, {
    emptyText: "No Heat Check attempts yet. Start a streak to set the first score.",
    rowClass: " signal-heat-leader-row",
    columns: (row, correct, percent) => [`${Math.round(row.bestStreak || 0)} streak`, correct, percent],
  });
}

function _getSignalLeaderboardConfig(mode = _signalLeaderboardMode) {
  const normalized = String(mode || "").trim();
  if (normalized === "signal-battle") {
    return {
      mode: "signal-battle",
      label: "6 Seconds",
      title: "6 Seconds of Battle",
      meta: "correct, reaction time",
      render: _renderSignalBattleLeaderboardRows,
    };
  }
  if (normalized === "signal-heat") {
    return {
      mode: "signal-heat",
      label: "Heat Check",
      title: "Heat Check",
      meta: "best streak, total correct",
      render: _renderSignalHeatCheckLeaderboardRows,
    };
  }
  return {
    mode: "signal-sprint",
    label: "Sprint",
    title: "100 Second Signal Sprint",
    meta: "correct, accuracy, speed",
    render: _renderSignalSprintLeaderboardRows,
  };
}

function _renderSignalLeaderboardTabs() {
  const modes = ["signal-sprint", "signal-battle", "signal-heat"];
  return `
    <div class="signal-leaderboard-tabs" role="group" aria-label="Signal leaderboard mode">
      ${modes.map((mode) => {
    const config = _getSignalLeaderboardConfig(mode);
    return `
          <button type="button"
            class="${config.mode === _signalLeaderboardMode ? "is-active" : ""}"
            aria-pressed="${config.mode === _signalLeaderboardMode}"
            data-action="setSignalLeaderboardMode"
            data-arg="${escapeAttr(config.mode)}">
            ${escapeHtml(config.label)}
          </button>
        `;
  }).join("")}
    </div>
  `;
}

function _getSignalLeaderboardRowsForMode(summary, isSeason, mode = _signalLeaderboardMode) {
  if (mode === "signal-battle") return isSeason ? summary.seasonSignalBattleRows : summary.weeklySignalBattleRows;
  if (mode === "signal-heat") return isSeason ? summary.seasonSignalHeatRows : summary.weeklySignalHeatRows;
  return isSeason ? summary.seasonSignalSprintRows : summary.weeklySignalSprintRows;
}

function setSignalLeaderboardMode(mode) {
  _signalLeaderboardMode = _getSignalLeaderboardConfig(mode).mode;
  const playerView = _isPlayerQuizWorkspace();
  const page = document.getElementById(playerView ? "playerLeaderboardPage" : "coachQuizSetupPage");
  if (!page || (!isQuizPageActive() && !page.offsetParent)) return;
  const restoreFocus = page.querySelector('[data-action="setSignalLeaderboardMode"]:focus');
  if (playerView) renderPlayerLeaderboardPage();
  else renderCoachQuizSetupPage();
  if (restoreFocus) {
    focusLayerElement(page.querySelector('[data-action="setSignalLeaderboardMode"][aria-pressed="true"]'));
  }
}

function _formatQuizProfileDate(event = {}) {
  const key = _quizEventDateKey(event);
  if (key) {
    const date = new Date(`${key}T12:00:00`);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString([], { month: "short", day: "numeric" });
    }
  }
  return event.weekKey ? `Week ${event.weekKey}` : "Recently";
}

function _renderPlayerLeaderboardStickerList(stickers, emptyText = "No helmet stickers yet.") {
  return stickers.length
    ? stickers.map((sticker) => {
      const stickerType = _getPlayerHelmetStickerType(sticker.stickerKey, sticker.label);
      const description = String(sticker.description || stickerType?.description || sticker.note || "").trim();
      const title = [sticker.label || "Sticker", description, sticker.note ? `Coach note: ${sticker.note}` : ""].filter(Boolean).join(" - ");
      return `
        <span class="player-leaderboard-sticker player-leaderboard-sticker--${escapeAttr(sticker.color || stickerType?.color || "blue")}" title="${escapeAttr(title)}">
          <b aria-hidden="true">${escapeHtml(sticker.icon || stickerType?.icon || "🏅")}</b>
          <span>
            <strong>${escapeHtml(sticker.label || stickerType?.label || "Sticker")}</strong>
            ${description ? `<small>${escapeHtml(description)}</small>` : ""}
          </span>
        </span>
      `;
    }).join("")
    : `<span class="player-leaderboard-no-stickers">${escapeHtml(emptyText)}</span>`;
}

function _renderPlayerLeaderboardDetail(profile) {
  const stickers = profile.viewStickers.slice(-12).reverse();
  return `
    <section class="player-leaderboard-detail" id="playerLeaderboardDetail" aria-label="${escapeAttr(profile.name)} leaderboard detail">
      <div class="player-leaderboard-section-head">
        <div>
          <h3>${escapeHtml(profile.name)}</h3>
          ${profile.rosterMeta ? `<p>${escapeHtml(profile.rosterMeta)}</p>` : ""}
        </div>
        <span>${Math.round(profile.totalPoints)} pts ${escapeHtml(profile.detailLabel)}</span>
      </div>
      <div class="player-leaderboard-profile-grid">
        <span><strong>#${Math.round(profile.row.rank || 1)}</strong><small>Rank</small></span>
        <span><strong>${escapeHtml(profile.row.tier || _getQuizTier(profile.row.points || 0))}</strong><small>Tier</small></span>
        <span><strong>${profile.viewAttempts.length}</strong><small>Quiz tries</small></span>
        <span><strong>${stickers.length}</strong><small>Stickers</small></span>
      </div>
      <div class="player-leaderboard-breakdown">
        <span><strong>${Math.round(profile.quizPoints)}</strong><small>Quiz</small></span>
        <span><strong>${Math.round(profile.questionPoints)}</strong><small>Questions</small></span>
        <span><strong>${Math.round(profile.answerPoints)}</strong><small>Answers</small></span>
        <span><strong>${Math.round(profile.giftPoints)}</strong><small>Gifted</small></span>
      </div>
      <div class="player-leaderboard-stickers">${_renderPlayerLeaderboardStickerList(stickers)}</div>
    </section>
  `;
}

function _renderPlayerLeaderboardProfileModal(profile) {
  const settings = _getPlayerQuizSettings();
  const championName = _getQuizTierName("champion", settings);
  const best = profile.bestAttempt;
  const bestHtml = best
    ? `
      <article class="player-profile-card player-profile-card--best">
        <span>Best quiz</span>
        <strong>${escapeHtml(best.title || "Quiz")}</strong>
        <p>${Math.round(Number(best.percent || 0))}% · ${Number(best.correct || 0)}/${Number(best.answered || 0)} right · ${Math.round(Number(best.totalPoints || 0))} pts</p>
      </article>
    `
    : `
      <article class="player-profile-card player-profile-card--best">
        <span>Best quiz</span>
        <strong>No attempts yet</strong>
        <p>Start with a script or game plan quiz to build the profile.</p>
      </article>
    `;
  const weakHtml = profile.weakAreas.length
    ? profile.weakAreas.map((area) => `
      <div class="player-profile-weak-row">
        <strong>${escapeHtml(area.label)}</strong>
        <span>${area.percent}%</span>
        <small>${area.wrong} miss${area.wrong === 1 ? "" : "es"} on ${area.total} question${area.total === 1 ? "" : "s"}</small>
      </div>
    `).join("")
    : `<div class="player-profile-empty">No weak trend yet. Keep stacking reps.</div>`;
  const trendHtml = profile.trend.map((item) => `
    <span class="player-profile-trend-bar" data-height="${Math.max(8, Math.round((item.points / profile.trendMax) * 100))}">
      <i></i>
      <b>${item.points}</b>
      <small>${escapeHtml(item.weekKey.replace(/^\\d{4}-W/, "W"))}</small>
    </span>
  `).join("");
  const rewardHistory = profile.viewRewards.slice().sort((a, b) => _quizEventTimestamp(b) - _quizEventTimestamp(a)).slice(0, 8);
  const rewardHtml = rewardHistory.length
    ? rewardHistory.map((event) => `
      <div class="player-profile-history-row">
        <strong>${escapeHtml(_formatQuizQuestionType(event.type || "reward"))}</strong>
        <span>${Math.round(Number(event.points || 0))} pts</span>
        <small>${escapeHtml(_formatQuizProfileDate(event))}${event.note ? ` · ${escapeHtml(event.note)}` : ""}</small>
      </div>
    `).join("")
    : `<div class="player-profile-empty">No question or answer rewards ${escapeHtml(profile.detailLabel)}.</div>`;
  const activityHtml = profile.recentActivity.length
    ? profile.recentActivity.map((item) => {
      const event = item.event || {};
      let label = "Activity";
      let detail = "";
      if (item.kind === "quiz") {
        label = event.completed === false ? "Ended quiz" : "Quiz";
        detail = `${event.title || "Quiz"} · ${Number(event.correct || 0)}/${Number(event.answered || 0)} right`;
      } else if (item.kind === "sticker") {
        label = "Helmet sticker";
        detail = `${event.icon || "🏅"} ${event.label || "Sticker"}${event.note ? ` · ${event.note}` : ""}`;
      } else {
        label = _formatQuizQuestionType(item.kind);
        detail = `${Math.round(Number(item.points || 0))} points`;
      }
      return `
        <div class="player-profile-activity-row">
          <strong>${escapeHtml(label)}</strong>
          <span>${item.points ? `${Math.round(item.points)} pts` : escapeHtml(_formatQuizProfileDate(event))}</span>
          <small>${escapeHtml(detail)}</small>
        </div>
      `;
    }).join("")
    : `<div class="player-profile-empty">No recent profile activity.</div>`;
  return `
    <div class="player-leaderboard-profile-panel" id="playerLeaderboardProfilePanel" role="document">
      <header class="player-profile-header">
        <div>
          <span class="player-leaderboard-kicker">Player profile</span>
          <h2>${escapeHtml(profile.name)}</h2>
          ${profile.rosterMeta ? `<p>${escapeHtml(profile.rosterMeta)}</p>` : ""}
        </div>
        <button type="button" class="modal-close" data-action="closePlayerLeaderboardProfile" aria-label="Close player profile">×</button>
      </header>
      <div class="player-profile-body">
        <section class="player-profile-summary" aria-label="Player leaderboard summary">
          <span><strong>#${Math.round(profile.row.rank || 1)}</strong><small>Rank</small></span>
          <span><strong>${escapeHtml(profile.row.tier || _getQuizTier(profile.row.points || 0))}</strong><small>Tier</small></span>
          <span><strong>${Math.round(profile.totalPoints)}</strong><small>Points ${escapeHtml(profile.detailLabel)}</small></span>
          <span><strong>${escapeHtml(profile.achievement.stars ? profile.achievement.starText : String(profile.stickers.length))}</strong><small>${profile.achievement.stars ? "Stars" : "Stickers"}</small></span>
        </section>
        <section class="player-profile-grid">
          <article class="player-profile-card player-profile-card--achievement">
            <span>${escapeHtml(championName)} stars</span>
            <strong>${escapeHtml(profile.achievement.label)}</strong>
            <p>${profile.achievement.stars ? `${Math.round(profile.achievement.overGoal)} points above ${escapeHtml(championName)}. ${profile.achievement.nextRemaining ? `${Math.round(profile.achievement.nextRemaining)} to the next star.` : "Max local star level reached."}` : `Reach ${settings.weeklyGoal} weekly points, then keep going to earn stars.`}</p>
          </article>
          ${bestHtml}
          <article class="player-profile-card">
            <span>Season trend</span>
            <div class="player-profile-trend">${trendHtml}</div>
          </article>
          <article class="player-profile-card">
            <span>Weak areas</span>
            <div class="player-profile-weak-list">${weakHtml}</div>
          </article>
          <article class="player-profile-card">
            <span>Reward history</span>
            <div class="player-profile-history">${rewardHtml}</div>
          </article>
          <article class="player-profile-card player-profile-card--wide">
            <span>Helmet stickers</span>
            <div class="player-leaderboard-stickers">${_renderPlayerLeaderboardStickerList(profile.stickers.slice(-16).reverse(), "No helmet stickers yet.")}</div>
          </article>
          <article class="player-profile-card player-profile-card--wide">
            <span>Recent activity</span>
            <div class="player-profile-history">${activityHtml}</div>
          </article>
        </section>
      </div>
    </div>
  `;
}

function openPlayerLeaderboardProfile(playerName, trigger) {
  const profile = _getPlayerLeaderboardProfileData(playerName, _summarizeQuizAttempts());
  _showPlayerLeaderboardProfile(profile, trigger);
}

function _showPlayerLeaderboardProfile(profile, trigger) {
  let overlay = document.getElementById("playerLeaderboardProfileOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "playerLeaderboardProfileOverlay";
    overlay.className = "player-leaderboard-profile-overlay";
    overlay.dataset.action = "closePlayerLeaderboardProfileOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Player leaderboard profile");
    document.body.appendChild(overlay);
  }
  setInnerHTML(overlay, _renderPlayerLeaderboardProfileModal(profile));
  overlay.querySelectorAll(".player-profile-trend-bar").forEach((bar) => {
    const height = Math.max(8, Math.min(100, Number(bar.dataset.height || 0)));
    const fill = bar.querySelector("i");
    if (fill) fill.style.height = `${height}%`;
  });
  overlay.hidden = false;
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "player-leaderboard-profile",
      scrollElement: "playerLeaderboardProfilePanel",
      blocking: true,
      returnFocus: trigger || true,
      initialFocus: overlay.querySelector("[data-action='closePlayerLeaderboardProfile']") || overlay,
      onEscape: () => closePlayerLeaderboardProfile(),
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
  }
  overlay.querySelector("[data-action='closePlayerLeaderboardProfile']")?.focus();
}

function closePlayerLeaderboardProfile() {
  const overlay = document.getElementById("playerLeaderboardProfileOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") {
    closeLayer("player-leaderboard-profile");
  }
  overlay.hidden = true;
}

function openPlayerLeaderboardDetail(playerName, trigger) {
  _leaderboardSelectedPlayer = _normalizeQuizPlayerName(playerName);
  const profile = _getPlayerLeaderboardProfileData(_leaderboardSelectedPlayer, _summarizeQuizAttempts());
  const detail = document.getElementById("playerLeaderboardDetail");
  if (detail) {
    detail.outerHTML = sanitizeHTML(_renderPlayerLeaderboardDetail(profile));
  }
  _showPlayerLeaderboardProfile(profile, trigger);
}

function setPlayerLeaderboardView(view) {
  _playerLeaderboardView = view === "season" ? "season" : "week";
  renderPlayerLeaderboardPage();
}

function renderPlayerLeaderboardPage(summary = _summarizeQuizAttempts()) {
  const page = document.getElementById("playerLeaderboardPage");
  if (!page) return;
  const focusedPeriod = page.querySelector('[data-action="setPlayerLeaderboardView"]:focus')?.dataset.arg;
  const settings = _getPlayerQuizSettings();
  const draft = _getPlayerQuizDraft();
  if (!_leaderboardSelectedPlayer) _leaderboardSelectedPlayer = summary.player;
  const isSeason = _playerLeaderboardView === "season";
  const viewLabel = isSeason ? "Season" : `Week ${summary.weekKey}`;
  const viewAttempts = isSeason ? summary.playerAttempts : summary.weeklyAttempts;
  const viewQuizPoints = isSeason ? summary.seasonQuizPoints : summary.weeklyQuizPoints;
  const viewQuestionPoints = isSeason ? summary.seasonQuestionPoints : summary.weeklyQuestionPoints;
  const viewAnswerPoints = isSeason ? summary.seasonAnswerPoints : summary.weeklyAnswerPoints;
  const viewGiftPoints = isSeason ? summary.seasonGiftPoints : summary.weeklyGiftPoints;
  const viewPoints = isSeason ? summary.seasonPoints : summary.weeklyPoints;
  const viewRows = isSeason ? summary.seasonLeaderboardRows : summary.weeklyLeaderboardRows;
  const verifiedBoard = isSeason
    ? summary.seasonLeaderboardVerified === true
    : summary.weeklyLeaderboardVerified === true;
  const signalConfig = _getSignalLeaderboardConfig();
  const signalRows = _getSignalLeaderboardRowsForMode(summary, isSeason, signalConfig.mode);
  const viewTier = _getQuizTier(viewPoints, settings);
  const achievement = _getQuizAchievementSummary(summary.weeklyPoints, settings);
  const championName = _getQuizTierName("champion", settings);
  const recentAttempts = viewAttempts.slice(-5).reverse();
  const goalPct = Math.min(100, Math.round((summary.weeklyPoints / settings.weeklyGoal) * 100));
  const remaining = Math.max(0, settings.weeklyGoal - summary.weeklyPoints);
  const badgeFloor = Math.min(settings.honorRollMin, settings.highHonorRollMin, settings.coachesListMin);
  const syncLabel = verifiedBoard
    ? "Server-verified board"
    : "Practice-only local results";
  const recentHtml = recentAttempts.length
    ? recentAttempts.map((attempt) => `
        <div class="player-leaderboard-attempt${attempt.completed === false ? " is-partial" : ""}">
          <div>
            <strong>${escapeHtml(attempt.title || "Quiz")}</strong>
            <small>${escapeHtml(_getQuizSourceLabel(attempt.sourceType))} · ${attempt.correct}/${attempt.answered} right${attempt.remaining ? ` · ${attempt.remaining} left` : ""}</small>
          </div>
          <span>${Math.round(attempt.totalPoints || 0)} pts</span>
        </div>
      `).join("")
    : `<div class="player-leaderboard-empty">No quiz attempts yet. Start with your current practice or game plan.</div>`;

  setInnerHTML(page, `
    <div class="player-leaderboard-shell">
      <section class="player-leaderboard-hero">
        <div>
          <span class="player-leaderboard-kicker">Practice progress</span>
          <h2>${isSeason ? "Practice season points and weekly pace" : "Practice points and weekly standard"}</h2>
          <p>${isSeason ? "Local practice history stays on this device. Server-verified Call Recognition results appear on the team board." : `Practice toward ${settings.weeklyGoal} points this week. Server-verified Call Recognition is the only quiz mode that can change the team board.`}</p>
        </div>
      </section>
      ${draft ? _renderPlayerQuizResumeCard(draft, "page") : ""}
      <div class="player-leaderboard-view-toggle" role="group" aria-label="Leaderboard view">
        <button type="button" class="${!isSeason ? "is-active" : ""}" data-action="setPlayerLeaderboardView" data-arg="week" aria-pressed="${!isSeason}">Week</button>
        <button type="button" class="${isSeason ? "is-active" : ""}" data-action="setPlayerLeaderboardView" data-arg="season" aria-pressed="${isSeason}">Season</button>
      </div>
      <section class="player-leaderboard-grid" aria-label="Quiz progress">
        <article class="player-leaderboard-card player-leaderboard-card--goal">
          <span>${isSeason ? "Practice Season Points" : "Practice Weekly Goal"}</span>
          <strong>${isSeason ? Math.round(summary.seasonPoints) : `${Math.round(summary.weeklyPoints)} / ${settings.weeklyGoal}`}</strong>
          <div class="player-leaderboard-meter" aria-hidden="true"><i class="player-leaderboard-meter-fill"></i></div>
          <small>${isSeason ? `${Math.round(summary.weeklyPoints)} / ${settings.weeklyGoal} this week` : (remaining ? `${Math.round(remaining)} points to ${escapeHtml(championName)}` : (achievement.stars ? `${escapeHtml(achievement.shortLabel)} · ${Math.round(achievement.overGoal)} above` : `${escapeHtml(championName)} standard met`))}</small>
        </article>
        <article class="player-leaderboard-card player-leaderboard-card--tier">
          <span>Practice Tier</span>
          <strong>${escapeHtml(viewTier)}</strong>
          <small>${viewAttempts.length} attempt${viewAttempts.length === 1 ? "" : "s"} ${isSeason ? "this season" : "this week"}</small>
        </article>
        <article class="player-leaderboard-card player-leaderboard-card--achievement">
          <span>${escapeHtml(championName)} Stars</span>
          <strong>${escapeHtml(achievement.stars ? achievement.starText : "0")}</strong>
          <small>${achievement.stars ? `${escapeHtml(achievement.shortLabel)}${achievement.nextRemaining ? ` · ${Math.round(achievement.nextRemaining)} to next` : ""}` : `${Math.round(settings.weeklyGoal + Math.max(100, settings.weeklyGoal * 0.25))} unlocks star 1`}</small>
        </article>
        <article class="player-leaderboard-card player-leaderboard-card--badge">
          <span>Practice Badge</span>
          <strong>${summary.bestPercent ? escapeHtml(summary.bestBadge.label) : "No attempts"}</strong>
          <small>${summary.bestPercent ? `${Math.round(summary.bestPercent)}% best score` : `${badgeFloor}% unlocks bonuses`}</small>
        </article>
        <article class="player-leaderboard-card player-leaderboard-card--streak">
          <span>Streaks</span>
          <strong>${summary.dailyStreak} day${summary.dailyStreak === 1 ? "" : "s"}</strong>
          <small>${summary.weeklyStreak} week${summary.weeklyStreak === 1 ? "" : "s"} active</small>
        </article>
      </section>
      <section class="player-leaderboard-board">
        <div class="player-leaderboard-section-head">
          <h3>Practice-only point sources</h3>
          <span>${escapeHtml(viewLabel)} · not team standings</span>
        </div>
        <div class="player-leaderboard-breakdown">
          <span><strong>${Math.round(viewQuizPoints)}</strong><small>Quiz</small></span>
          <span><strong>${Math.round(viewQuestionPoints)}</strong><small>Questions</small></span>
          <span><strong>${Math.round(viewAnswerPoints)}</strong><small>Answers</small></span>
          <span><strong>${Math.round(viewGiftPoints)}</strong><small>Gifted</small></span>
        </div>
      </section>
      <section class="player-leaderboard-board">
        <div class="player-leaderboard-section-head">
          <h3>${verifiedBoard ? (isSeason ? "Verified season board" : "Verified weekly board") : "Practice-only local board"}</h3>
          <span>${escapeHtml(syncLabel)} · tap a name for stickers</span>
        </div>
        <div class="player-quiz-leaderboard-preview">${_renderQuizLeaderRows(viewRows, summary.player)}</div>
      </section>
      <section class="player-leaderboard-board player-signal-leaderboard-board">
        <div class="player-leaderboard-section-head">
          <h3>Signal Leaderboard</h3>
          <span>${escapeHtml(viewLabel)} · ${escapeHtml(signalConfig.meta)}</span>
        </div>
        ${_renderSignalLeaderboardTabs()}
        <div class="signal-sprint-leaderboard signal-leaderboard-list signal-leaderboard-list--${escapeAttr(signalConfig.mode)}">${signalConfig.render(signalRows, summary.player)}</div>
      </section>
      ${_renderPlayerLeaderboardDetail(_getPlayerLeaderboardProfileData(_leaderboardSelectedPlayer, summary))}
      <section class="player-leaderboard-board">
        <div class="player-leaderboard-section-head">
          <h3>${isSeason ? "Season attempts" : "Recent attempts"}</h3>
          <span>Completed and ended quizzes</span>
        </div>
        <div class="player-leaderboard-attempts">${recentHtml}</div>
      </section>
    </div>
  `);
  const meterFill = page.querySelector(".player-leaderboard-meter-fill");
  if (meterFill) meterFill.style.width = `${goalPct}%`;
  if (focusedPeriod) {
    focusLayerElement(page.querySelector(`[data-action="setPlayerLeaderboardView"][data-arg="${CSS.escape(focusedPeriod)}"]`));
  }
}

function setCoachQuizLeaderboardView(view) {
  _coachQuizLeaderboardView = view === "season" ? "season" : "week";
  renderCoachQuizSetupPage();
}

function selectCoachQuizLeaderboardPlayer(playerName) {
  _leaderboardSelectedPlayer = _normalizeQuizPlayerName(playerName);
  renderCoachQuizSetupPage();
}

function _renderCoachQuizLeaderboardRows(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return `<div class="coach-quiz-empty">No quiz attempts yet. Player results will appear here after they take quizzes.</div>`;
  }
  return rows.slice(0, 10).map((row) => {
    const selected = _normalizeQuizPlayerName(row.name) === _normalizeQuizPlayerName(_leaderboardSelectedPlayer || "");
    const achievement = _getQuizAchievementSummary(row.totalPoints || 0);
    return `
      <button type="button"
        class="coach-quiz-leader-row${selected ? " is-selected" : ""}"
        data-action="selectCoachQuizLeaderboardPlayer"
        data-arg="${escapeAttr(row.name)}">
        <span class="coach-quiz-leader-rank">#${row.rank}</span>
        <strong>${escapeHtml(row.name)}</strong>
        <span>${escapeHtml(row.tier)} · ${row.percent || 0}%</span>
        <span class="coach-quiz-achievement${achievement.stars ? " has-stars" : ""}">${escapeHtml(achievement.stars ? `${achievement.starText} ${achievement.shortLabel}` : "No stars")}</span>
        <b>${Math.round(row.totalPoints)} pts</b>
      </button>
    `;
  }).join("");
}

function _renderCoachQuizWeakList(items, emptyText) {
  if (!Array.isArray(items) || !items.length) {
    return `<div class="coach-quiz-weak-empty">${escapeHtml(emptyText)}</div>`;
  }
  return items.map((item) => `
    <div class="coach-quiz-weak-row">
      <strong>${escapeHtml(item.label)}</strong>
      <span>${Math.round(item.percent || 0)}%</span>
      <small>${Math.round(item.correct || 0)}/${Math.round(item.total || item.answered || 0)} correct · ${Math.round(item.wrong || 0)} miss${Number(item.wrong || 0) === 1 ? "" : "es"}</small>
    </div>
  `).join("");
}

function _renderCoachQuizCommonMissedPlays(items) {
  if (!Array.isArray(items) || !items.length) {
    return `<div class="coach-quiz-weak-empty">No common missed plays yet.</div>`;
  }
  return items.map((item) => `
    <div class="coach-quiz-common-miss-row">
      <strong>${escapeHtml(item.label)}</strong>
      <span>${Math.round(item.misses || 0)} miss${Number(item.misses || 0) === 1 ? "" : "es"}</span>
      <small>${Math.round(item.players || 0)} player${Number(item.players || 0) === 1 ? "" : "s"} · ${escapeHtml((item.questionTypes || []).join(", ") || "Quiz review")}</small>
    </div>
  `).join("");
}

function _renderCoachQuizLeaderboardPanel(summary) {
  const topPlayer = summary.rows[0];
  const selectedPlayer = _leaderboardSelectedPlayer || topPlayer?.name || "";
  const selected = summary.rows.find((row) => _normalizeQuizPlayerName(row.name) === _normalizeQuizPlayerName(selectedPlayer));
  const signalConfig = _getSignalLeaderboardConfig();
  const signalRows = signalConfig.mode === "signal-battle"
    ? summary.signalBattleRows
    : signalConfig.mode === "signal-heat"
      ? summary.signalHeatRows
      : summary.signalSprintRows;
  const selectedMeta = selected
    ? `${selected.attempts} attempt${selected.attempts === 1 ? "" : "s"} · ${Math.round(selected.quizPoints)} quiz pts · ${Math.round(selected.rewardPoints)} reward pts`
    : "Select a player to stage reward prompts faster.";
  return `
    <section class="coach-quiz-setup-section coach-quiz-leaderboard-panel">
      <div class="coach-quiz-section-head">
        <h3>Leaderboard review</h3>
        <span>${escapeHtml(summary.label)} · ${summary.verified ? "server-verified standings" : "practice-only local results"} · ${summary.totals.players} players · ${summary.totals.attempts} attempts</span>
      </div>
      <div class="coach-quiz-leaderboard-toolbar">
        <div class="coach-quiz-view-toggle" role="group" aria-label="Coach leaderboard view">
          <button type="button" class="${!summary.isSeason ? "is-active" : ""}" data-action="setCoachQuizLeaderboardView" data-arg="week">Week</button>
          <button type="button" class="${summary.isSeason ? "is-active" : ""}" data-action="setCoachQuizLeaderboardView" data-arg="season">Season</button>
        </div>
        <div class="coach-quiz-selected-player">
          <strong>${selected ? escapeHtml(selected.name) : "No player selected"}</strong>
          <span>${escapeHtml(selectedMeta)}</span>
        </div>
      </div>
      <div class="coach-quiz-leaderboard-summary">
        <span><strong>${Math.round(summary.totals.quizPoints)}</strong><small>Quiz pts</small></span>
        <span><strong>${Math.round(summary.totals.questionPoints)}</strong><small>Question pts</small></span>
        <span><strong>${Math.round(summary.totals.answerPoints)}</strong><small>Answer pts</small></span>
        <span><strong>${Math.round(summary.totals.giftPoints)}</strong><small>Gift pts</small></span>
        <span><strong>${Math.round(summary.totals.stickers)}</strong><small>Stickers</small></span>
      </div>
      <div class="coach-quiz-leaderboard-grid">
        <div class="coach-quiz-leaderboard-list">${_renderCoachQuizLeaderboardRows(summary.rows)}</div>
        <div class="coach-quiz-weak-card">
          <div class="coach-quiz-weak-head">
            <strong>Weak positions</strong>
            <span>Under 85%</span>
          </div>
          ${_renderCoachQuizWeakList(summary.weakPositions, "No weak position trend yet.")}
        </div>
        <div class="coach-quiz-weak-card">
          <div class="coach-quiz-weak-head">
            <strong>Weak question types</strong>
            <span>Under 85%</span>
          </div>
          ${_renderCoachQuizWeakList(summary.weakQuestionTypes, "No weak question-type trend yet.")}
        </div>
        <div class="coach-quiz-weak-card coach-quiz-common-miss-card">
          <div class="coach-quiz-weak-head">
            <strong>Common missed plays</strong>
            <span>Re-teach targets</span>
          </div>
          ${_renderCoachQuizCommonMissedPlays(summary.commonMissedPlays)}
        </div>
        <div class="coach-quiz-weak-card coach-quiz-signal-sprint-card">
          <div class="coach-quiz-weak-head">
            <strong>Signal Leaderboard</strong>
            <span>${escapeHtml(signalConfig.meta)}</span>
          </div>
          ${_renderSignalLeaderboardTabs()}
          <div class="signal-sprint-leaderboard signal-sprint-leaderboard--coach">
            ${signalConfig.render(signalRows, selectedPlayer, "coach")}
          </div>
        </div>
      </div>
    </section>
  `;
}
