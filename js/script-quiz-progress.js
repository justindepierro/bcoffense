// Player quiz progress aggregation. Rendering remains in script-quiz.js so
// delegated UI actions keep their existing public contracts.

function _quizEventTimestamp(event = {}) {
  const raw = event.completedAt || event.savedAt || event.createdAt || event.awardedAt || event.date || event.dateKey || "";
  const date = raw ? new Date(String(raw).includes("T") ? raw : `${raw}T12:00:00`) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}

function _quizPlayerNameFromAttempt(attempt, fallback = "") {
  return _normalizeQuizPlayerName(attempt?.player || fallback || _getQuizPlayerName());
}

function _quizEventDateKey(event) {
  if (event?.dateKey) return String(event.dateKey);
  const raw = event?.completedAt || event?.savedAt || event?.createdAt || event?.awardedAt || event?.date;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? _quizDateKey(date) : "";
}

function _quizPreviousDateKey(dateKey) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() - 1);
  return _quizDateKey(date);
}

function _quizPreviousWeekKey(weekKey) {
  const match = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ""));
  if (!match) return "";
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week > 1) return `${year}-W${String(week - 1).padStart(2, "0")}`;
  const date = new Date(Date.UTC(year, 0, 1));
  date.setUTCDate(date.getUTCDate() - 7);
  return _quizWeekKey(date);
}

function _quizCurrentStreak(keys, currentKey, previousKeyFn) {
  const activeKeys = new Set(Array.from(keys || []).filter(Boolean));
  if (!activeKeys.size) return 0;
  const sortedKeys = Array.from(activeKeys).sort();
  let cursor = activeKeys.has(currentKey) ? currentKey : sortedKeys.at(-1);
  let streak = 0;
  while (cursor && activeKeys.has(cursor)) {
    streak += 1;
    cursor = previousKeyFn(cursor);
  }
  return streak;
}

function _quizActivityDateKeys(attempts, rewards, player) {
  const target = _normalizeQuizPlayerName(player);
  const keys = new Set();
  (Array.isArray(attempts) ? attempts : []).forEach((attempt) => {
    if (_quizPlayerNameFromAttempt(attempt, player) !== target) return;
    const key = _quizEventDateKey(attempt);
    if (key) keys.add(key);
  });
  (Array.isArray(rewards) ? rewards : []).forEach((event) => {
    if (!_isQuizRewardApproved(event)) return;
    if (_normalizeQuizPlayerName(event.player) !== target) return;
    const key = _quizEventDateKey(event);
    if (key) keys.add(key);
  });
  return keys;
}

function _quizActivityWeekKeys(attempts, rewards, player) {
  const target = _normalizeQuizPlayerName(player);
  const keys = new Set();
  (Array.isArray(attempts) ? attempts : []).forEach((attempt) => {
    if (_quizPlayerNameFromAttempt(attempt, player) !== target) return;
    if (attempt.weekKey) keys.add(String(attempt.weekKey));
  });
  (Array.isArray(rewards) ? rewards : []).forEach((event) => {
    if (!_isQuizRewardApproved(event)) return;
    if (_normalizeQuizPlayerName(event.player) !== target) return;
    if (event.weekKey) keys.add(String(event.weekKey));
  });
  return keys;
}

// Server summaries are the only source for verified standings. Local quiz
// history is useful for a player's study review, but it is mutable browser
// data and must never be merged into or inflate an authoritative board.
function _getVerifiedQuizLeaderboardRows(view = "week") {
  const remoteRows = typeof window !== "undefined" && typeof window.getRemotePlayerLeaderboardRows === "function"
    ? window.getRemotePlayerLeaderboardRows(view === "season" ? "season" : "week")
    : [];
  const settings = _getPlayerQuizSettings();
  const normalized = (Array.isArray(remoteRows) ? remoteRows : [])
    .map((row, index) => {
      const name = _normalizeQuizPlayerName(row?.name || row?.player || "");
      if (!name) return null;
      const totalPoints = Math.max(0, Number(row.totalPoints ?? row.points ?? 0) || 0);
      const rewardPoints = Math.max(0, Number(row.rewardPoints ?? 0) || 0);
      const quizPoints = Math.max(0, Number(row.quizPoints ?? (totalPoints - rewardPoints)) || 0);
      const answered = Math.max(0, Number(row.answered ?? 0) || 0);
      const correct = Math.max(0, Number(row.correct ?? 0) || 0);
      const percent = Number.isFinite(Number(row.percent))
        ? Math.max(0, Math.min(100, Math.round(Number(row.percent))))
        : (answered ? Math.round((correct / answered) * 100) : 0);
      const rank = Number(row.rank);
      return {
        name,
        points: totalPoints,
        totalPoints,
        quizPoints,
        rewardPoints,
        questionPoints: Math.max(0, Number(row.questionPoints ?? 0) || 0),
        answerPoints: Math.max(0, Number(row.answerPoints ?? 0) || 0),
        giftPoints: Math.max(0, Number(row.giftPoints ?? 0) || 0),
        attempts: Math.max(0, Number(row.attempts ?? 0) || 0),
        answered,
        correct,
        stickers: Math.max(0, Number(row.stickers ?? 0) || 0),
        percent,
        rank: Number.isInteger(rank) && rank > 0 ? rank : index + 1,
        tier: _quizCleanText(row.tier || "", 80) || _getQuizTier(totalPoints, settings),
        verified: true,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank || b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));
  return normalized.map((row, index) => ({ ...row, rank: row.rank || index + 1 }));
}

function _buildQuizLeaderboardRows(attempts, rewards, player, weekKey = "") {
  const verifiedRows = _getVerifiedQuizLeaderboardRows(weekKey ? "week" : "season");
  if (verifiedRows.length) return verifiedRows;
  const settings = _getPlayerQuizSettings();
  const totals = new Map();
  const addPoints = (name, points) => {
    const playerName = _normalizeQuizPlayerName(name);
    totals.set(playerName, (totals.get(playerName) || 0) + Number(points || 0));
  };
  (Array.isArray(attempts) ? attempts : []).forEach((attempt) => {
    if (weekKey && attempt.weekKey !== weekKey) return;
    addPoints(attempt.player || player, attempt.totalPoints || 0);
  });
  (Array.isArray(rewards) ? rewards : []).forEach((event) => {
    if (!_isQuizRewardApproved(event)) return;
    if (weekKey && event.weekKey !== weekKey) return;
    addPoints(event.player || player, event.points || 0);
  });
  _getQuizRosterPlayers().forEach((rosterPlayer) => addPoints(rosterPlayer.name, 0));
  if (!totals.size) totals.set(_normalizeQuizPlayerName(player), 0);
  return Array.from(totals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, points], idx) => ({
      name,
      points,
      totalPoints: points,
      rank: idx + 1,
      tier: _getQuizTier(points, settings),
      verified: false,
    }));
}

function _isSignalSprintAttempt(attempt = {}) {
  return attempt?.sourceType === "signal" && attempt?.quizMode === "signal-sprint";
}

function _isSignalBattleAttempt(attempt = {}) {
  return attempt?.sourceType === "signal" && attempt?.quizMode === "signal-battle";
}

function _isSignalHeatCheckAttempt(attempt = {}) {
  return attempt?.sourceType === "signal" && attempt?.quizMode === "signal-heat";
}

function _getSignalSprintAttemptAverageMs(attempt = {}) {
  const direct = Number(attempt.averageAnswerMs || attempt.review?.gameStats?.averageAnswerMs || 0);
  if (direct > 0) return direct;
  const duration = Number(attempt.durationMs || attempt.review?.gameStats?.durationMs || 0);
  const answered = Number(attempt.answered || 0);
  return duration > 0 && answered > 0 ? Math.round(duration / answered) : 0;
}

function _getSignalBattleAttemptReactionMs(attempt = {}) {
  const direct = Number(attempt.averageReactionMs || attempt.review?.gameStats?.averageReactionMs || 0);
  if (direct > 0) return direct;
  return _getSignalSprintAttemptAverageMs(attempt);
}

function _compareSignalSprintRows(a, b) {
  return (
    Number(b.correct || 0) - Number(a.correct || 0) ||
    Number(b.percent || 0) - Number(a.percent || 0) ||
    Number(a.averageAnswerMs || Number.MAX_SAFE_INTEGER) - Number(b.averageAnswerMs || Number.MAX_SAFE_INTEGER) ||
    Number(b.answered || 0) - Number(a.answered || 0) ||
    _quizEventTimestamp(b.attempt || b) - _quizEventTimestamp(a.attempt || a) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function _compareSignalBattleRows(a, b) {
  return (
    Number(b.correct || 0) - Number(a.correct || 0) ||
    Number(a.averageReactionMs || Number.MAX_SAFE_INTEGER) - Number(b.averageReactionMs || Number.MAX_SAFE_INTEGER) ||
    Number(b.percent || 0) - Number(a.percent || 0) ||
    _quizEventTimestamp(b.attempt || b) - _quizEventTimestamp(a.attempt || a) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function _compareSignalHeatCheckRows(a, b) {
  return (
    Number(b.bestStreak || 0) - Number(a.bestStreak || 0) ||
    Number(b.correct || 0) - Number(a.correct || 0) ||
    Number(b.percent || 0) - Number(a.percent || 0) ||
    _quizEventTimestamp(b.attempt || b) - _quizEventTimestamp(a.attempt || a) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

// Each player keeps their best attempt, but every eligible attempt counts.
function _buildSignalLeaderboardRows(attempts, player, weekKey, { matches, compare, metrics, empty }) {
  const bestByPlayer = new Map();
  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (!matches(attempt) || (weekKey && attempt.weekKey !== weekKey)) continue;
    const name = _quizPlayerNameFromAttempt(attempt, player);
    const answered = Math.max(0, Number(attempt.answered || 0));
    const correct = Math.max(0, Number(attempt.correct || 0));
    const existing = bestByPlayer.get(name);
    const row = {
      name,
      attempt,
      attempts: (existing?.attempts || 0) + 1,
      answered,
      correct,
      wrong: Math.max(0, answered - correct),
      percent: answered ? Math.round((correct / answered) * 100) : 0,
      ...metrics(attempt),
      completedAt: attempt.completedAt || "",
    };
    if (!existing || compare(row, existing) < 0) bestByPlayer.set(name, row);
    else existing.attempts += 1;
  }
  if (!bestByPlayer.size) {
    return [{
      name: _normalizeQuizPlayerName(player || _getQuizPlayerName()),
      rank: 1,
      attempts: 0,
      answered: 0,
      correct: 0,
      wrong: 0,
      percent: 0,
      ...empty,
      empty: true,
    }];
  }
  return Array.from(bestByPlayer.values())
    .sort(compare)
    .slice(0, 10)
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
}

function _buildSignalSprintLeaderboardRows(attempts, player, weekKey = "") {
  return _buildSignalLeaderboardRows(attempts, player, weekKey, {
    matches: _isSignalSprintAttempt,
    compare: _compareSignalSprintRows,
    metrics: (attempt) => ({
      averageAnswerMs: _getSignalSprintAttemptAverageMs(attempt),
      durationMs: Number(attempt.durationMs || attempt.review?.gameStats?.durationMs || 0),
    }),
    empty: { averageAnswerMs: 0, durationMs: 0 },
  });
}

function _buildSignalHeatCheckLeaderboardRows(attempts, player, weekKey = "") {
  return _buildSignalLeaderboardRows(attempts, player, weekKey, {
    matches: _isSignalHeatCheckAttempt,
    compare: _compareSignalHeatCheckRows,
    metrics: (attempt) => ({
      bestStreak: Math.max(0, Number(attempt.bestStreak || 0)),
      multiplier: Number(attempt.signalCategoryMultiplier || 1),
    }),
    empty: { bestStreak: 0 },
  });
}

function _buildSignalBattleLeaderboardRows(attempts, player, weekKey = "") {
  return _buildSignalLeaderboardRows(attempts, player, weekKey, {
    matches: _isSignalBattleAttempt,
    compare: _compareSignalBattleRows,
    metrics: (attempt) => ({ averageReactionMs: _getSignalBattleAttemptReactionMs(attempt) }),
    empty: { averageReactionMs: 0 },
  });
}

function _quizFilteredAttemptsForView(attempts, weekKey, season = false) {
  return (Array.isArray(attempts) ? attempts : []).filter((attempt) => {
    if (!attempt || typeof attempt !== "object") return false;
    return season || attempt.weekKey === weekKey;
  });
}

function _quizFilteredRewardsForView(rewards, weekKey, season = false) {
  return (Array.isArray(rewards) ? rewards : []).filter((event) => {
    if (!event || typeof event !== "object") return false;
    if (!_isQuizRewardApproved(event)) return false;
    return season || event.weekKey === weekKey;
  });
}

function _formatQuizQuestionType(type) {
  if (type === "responsibility") return "Responsibility";
  if (type === "play_from_rule") return "Rule to Play";
  if (type === "call") return "Call ID";
  return String(type || "Question").replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function _summarizeQuizQuestionBreakdown(answers) {
  const summary = {};
  (Array.isArray(answers) ? answers : []).forEach((answer) => {
    const type = answer?.questionType || "call";
    if (!summary[type]) summary[type] = { total: 0, correct: 0, wrong: 0 };
    summary[type].total += 1;
    if (answer.correct) {
      summary[type].correct += 1;
    } else {
      summary[type].wrong += 1;
    }
  });
  return summary;
}

function _quizAddQuestionBreakdown(target, breakdown) {
  Object.entries(breakdown || {}).forEach(([type, stats]) => {
    if (!target[type]) target[type] = { total: 0, correct: 0, wrong: 0 };
    target[type].total += Number(stats?.total || 0);
    target[type].correct += Number(stats?.correct || 0);
    target[type].wrong += Number(stats?.wrong || 0);
  });
}

function _quizWeakQuestionTypes(questionTotals, includeAnyMiss = false) {
  return Object.entries(questionTotals)
    .map(([type, stats]) => ({
      type,
      label: _formatQuizQuestionType(type),
      total: Number(stats.total || 0),
      correct: Number(stats.correct || 0),
      wrong: Number(stats.wrong || 0),
      percent: stats.total ? Math.round((Number(stats.correct || 0) / Number(stats.total || 0)) * 100) : 0,
    }))
    .filter((item) => item.total > 0 && (item.percent < 85 || (includeAnyMiss && item.wrong > 0)))
    .sort((a, b) => a.percent - b.percent || b.wrong - a.wrong)
    .slice(0, 4);
}

function _getPlayerLeaderboardProfileData(player, summary) {
  const name = _normalizeQuizPlayerName(player || summary.player);
  const isSeason = _playerLeaderboardView === "season";
  const leaderboardRows = isSeason ? summary.seasonLeaderboardRows : summary.weeklyLeaderboardRows;
  const row = leaderboardRows.find((item) => _normalizeQuizPlayerName(item.name) === name) || {
    rank: leaderboardRows.length + 1,
    tier: _getQuizTier(0),
    points: 0,
  };
  const rosterPlayer = _getQuizRosterPlayerByName(name);
  const rosterMeta = _formatQuizRosterMeta(rosterPlayer);
  const playerAttempts = summary.attempts.filter((attempt) => _quizPlayerNameFromAttempt(attempt, summary.player) === name);
  const viewAttempts = playerAttempts.filter((attempt) => isSeason || attempt.weekKey === summary.weekKey);
  const seasonRewards = _getQuizRewardsForPlayer(name);
  const viewRewards = isSeason ? seasonRewards : seasonRewards.filter((event) => event.weekKey === summary.weekKey);
  const stickers = _getQuizStickersForPlayer(name);
  const viewStickers = stickers.filter((sticker) => isSeason || sticker.weekKey === summary.weekKey);
  const quizPoints = viewAttempts.reduce((sum, attempt) => sum + Number(attempt.totalPoints || 0), 0);
  const questionPoints = _sumQuizRewards(viewRewards, "question");
  const answerPoints = _sumQuizRewards(viewRewards, "answer");
  const giftPoints = _sumQuizRewards(viewRewards, "gift");
  const bestAttempt = playerAttempts
    .slice()
    .sort((a, b) => (
      Number(b.percent || 0) - Number(a.percent || 0) ||
      Number(b.totalPoints || 0) - Number(a.totalPoints || 0) ||
      _quizEventTimestamp(b) - _quizEventTimestamp(a)
    ))[0] || null;
  const questionTotals = {};
  playerAttempts.forEach((attempt) => _quizAddQuestionBreakdown(questionTotals, attempt.questionBreakdown || {}));
  // Individual profiles include missed questions even above the team threshold.
  const weakAreas = _quizWeakQuestionTypes(questionTotals, true);
  const weekTotals = new Map();
  const addWeekPoints = (weekKey, points) => {
    const key = String(weekKey || summary.weekKey || "Current");
    weekTotals.set(key, (weekTotals.get(key) || 0) + Number(points || 0));
  };
  playerAttempts.forEach((attempt) => addWeekPoints(attempt.weekKey, attempt.totalPoints));
  seasonRewards.forEach((event) => addWeekPoints(event.weekKey, event.points));
  if (!weekTotals.size) weekTotals.set(summary.weekKey, 0);
  const trend = Array.from(weekTotals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-5)
    .map(([weekKey, points]) => ({ weekKey, points: Math.round(points) }));
  const trendMax = Math.max(1, ...trend.map((item) => item.points));
  const recentActivity = [
    ...playerAttempts.map((attempt) => ({ kind: "quiz", event: attempt, points: Number(attempt.totalPoints || 0) })),
    ...seasonRewards.map((event) => ({ kind: event.type || "reward", event, points: Number(event.points || 0) })),
    ...stickers.map((sticker) => ({ kind: "sticker", event: sticker, points: 0 })),
  ].sort((a, b) => _quizEventTimestamp(b.event) - _quizEventTimestamp(a.event)).slice(0, 8);
  const achievement = _getQuizAchievementSummary(row.points || quizPoints + questionPoints + answerPoints + giftPoints);
  return {
    name,
    isSeason,
    row,
    rosterPlayer,
    rosterMeta,
    playerAttempts,
    viewAttempts,
    viewRewards,
    stickers,
    viewStickers,
    quizPoints,
    questionPoints,
    answerPoints,
    giftPoints,
    totalPoints: quizPoints + questionPoints + answerPoints + giftPoints,
    detailLabel: isSeason ? "this season" : "this week",
    bestAttempt,
    weakAreas,
    trend,
    trendMax,
    recentActivity,
    achievement,
  };
}

function _buildCoachQuizLeaderboardSummary() {
  const attempts = _getPlayerQuizAttempts();
  const rewards = _getPlayerRewardEvents();
  const settings = _getPlayerQuizSettings();
  const weekKey = _quizWeekKey(new Date());
  const isSeason = _coachQuizLeaderboardView === "season";
  const viewAttempts = _quizFilteredAttemptsForView(attempts, weekKey, isSeason);
  const viewRewards = _quizFilteredRewardsForView(rewards, weekKey, isSeason);
  const rows = new Map();
  const positionTotals = new Map();
  const questionTotals = {};
  const missedPlayTotals = new Map();
  const ensureRow = (name) => {
    const playerName = _normalizeQuizPlayerName(name || "Player");
    if (!rows.has(playerName)) {
      rows.set(playerName, {
        name: playerName,
        quizPoints: 0,
        rewardPoints: 0,
        questionPoints: 0,
        answerPoints: 0,
        giftPoints: 0,
        attempts: 0,
        answered: 0,
        correct: 0,
        stickers: 0,
      });
    }
    return rows.get(playerName);
  };

  viewAttempts.forEach((attempt) => {
    const row = ensureRow(attempt.player || "Player");
    row.quizPoints += Number(attempt.totalPoints || 0);
    row.attempts += 1;
    row.answered += Number(attempt.answered || 0);
    row.correct += Number(attempt.correct || 0);
    const posKey = attempt.positionKey || "unknown";
    const posLabel = attempt.positionLabel || _getQuizPositions().find((position) => position.key === posKey)?.label || "Unknown";
    if (!positionTotals.has(posKey)) {
      positionTotals.set(posKey, { key: posKey, label: posLabel, attempts: 0, answered: 0, correct: 0 });
    }
    const pos = positionTotals.get(posKey);
    pos.attempts += 1;
    pos.answered += Number(attempt.answered || 0);
    pos.correct += Number(attempt.correct || 0);
    _quizAddQuestionBreakdown(questionTotals, attempt.questionBreakdown || {});
    (Array.isArray(attempt.reviewRows) ? attempt.reviewRows : []).forEach((row) => {
      if (!row || row.correct) return;
      const label = _quizCleanText(row.playCall || row.correctLabel || "Unknown play");
      const key = label.toLowerCase();
      if (!key) return;
      if (!missedPlayTotals.has(key)) {
        missedPlayTotals.set(key, {
          label,
          misses: 0,
          players: new Set(),
          questionTypes: new Set(),
        });
      }
      const entry = missedPlayTotals.get(key);
      entry.misses += 1;
      entry.players.add(row.player || attempt.player || "Player");
      entry.questionTypes.add(row.questionLabel || _formatQuizQuestionType(row.questionType || "call"));
    });
  });

  viewRewards.forEach((event) => {
    const row = ensureRow(event.player || "Player");
    const points = Number(event.points || 0);
    row.rewardPoints += points;
    if (event.type === "question") row.questionPoints += points;
    if (event.type === "answer") row.answerPoints += points;
    if (event.type === "gift") row.giftPoints += points;
  });

  _getPlayerHelmetStickers()
    .filter((sticker) => isSeason || sticker.weekKey === weekKey)
    .forEach((sticker) => {
      ensureRow(sticker.player || "Player").stickers += 1;
    });
  const verifiedRows = typeof _getVerifiedQuizLeaderboardRows === "function"
    ? _getVerifiedQuizLeaderboardRows(isSeason ? "season" : "week")
    : [];
  _getQuizRosterPlayers().forEach((player) => ensureRow(player.name));

  const practiceRows = Array.from(rows.values())
    .map((row) => {
      const totalPoints = row.quizPoints + row.rewardPoints;
      const percent = row.answered ? Math.round((row.correct / row.answered) * 100) : 0;
      return { ...row, totalPoints, percent, tier: _getQuizTier(totalPoints, settings), verified: false };
    })
    .sort((a, b) => b.totalPoints - a.totalPoints || b.percent - a.percent || a.name.localeCompare(b.name))
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
  // Never combine browser practice totals with server-issued standings. The
  // former remain useful locally for coaching review; only the latter are a
  // verified leaderboard when they exist.
  const leaderboardRows = verifiedRows.length ? verifiedRows : practiceRows;
  const usesVerifiedRows = verifiedRows.length > 0;

  const weakPositions = Array.from(positionTotals.values())
    .filter((item) => item.answered > 0 && Math.round((item.correct / item.answered) * 100) < 85)
    .map((item) => ({
      ...item,
      percent: Math.round((item.correct / item.answered) * 100),
      wrong: item.answered - item.correct,
    }))
    .sort((a, b) => a.percent - b.percent || b.wrong - a.wrong)
    .slice(0, 4);

  const weakQuestionTypes = _quizWeakQuestionTypes(questionTotals);

  const commonMissedPlays = Array.from(missedPlayTotals.values())
    .map((item) => ({
      label: item.label,
      misses: item.misses,
      players: item.players.size,
      questionTypes: Array.from(item.questionTypes).filter(Boolean).slice(0, 3),
    }))
    .sort((a, b) => b.misses - a.misses || b.players - a.players || a.label.localeCompare(b.label))
    .slice(0, 5);

  return {
    isSeason,
    weekKey,
    label: isSeason ? "Season" : `Week ${weekKey}`,
    verified: usesVerifiedRows,
    attempts: viewAttempts,
    rewards: viewRewards,
    practiceRows,
    rows: leaderboardRows,
    weakPositions,
    weakQuestionTypes,
    commonMissedPlays,
    signalSprintRows: _buildSignalSprintLeaderboardRows(viewAttempts, _getQuizPlayerName()),
    signalBattleRows: _buildSignalBattleLeaderboardRows(viewAttempts, _getQuizPlayerName()),
    signalHeatRows: _buildSignalHeatCheckLeaderboardRows(viewAttempts, _getQuizPlayerName()),
    totals: {
      players: leaderboardRows.length,
      attempts: usesVerifiedRows
        ? leaderboardRows.reduce((sum, row) => sum + Number(row.attempts || 0), 0)
        : viewAttempts.length,
      quizPoints: leaderboardRows.reduce((sum, row) => sum + row.quizPoints, 0),
      questionPoints: leaderboardRows.reduce((sum, row) => sum + row.questionPoints, 0),
      answerPoints: leaderboardRows.reduce((sum, row) => sum + row.answerPoints, 0),
      giftPoints: leaderboardRows.reduce((sum, row) => sum + row.giftPoints, 0),
      stickers: leaderboardRows.reduce((sum, row) => sum + row.stickers, 0),
    },
  };
}

function _summarizeQuizAttempts() {
  const attempts = _getPlayerQuizAttempts();
  const rewards = _getPlayerRewardEvents();
  const settings = _getPlayerQuizSettings();
  const now = new Date();
  const weekKey = _quizWeekKey(now);
  const todayKey = _quizDateKey(now);
  const player = _getQuizPlayerName();
  const playerAttempts = attempts.filter((attempt) => _quizPlayerNameFromAttempt(attempt, player) === player);
  const weeklyAttempts = playerAttempts.filter((attempt) => attempt.weekKey === weekKey);
  const playerRewards = rewards.filter((event) => _normalizeQuizPlayerName(event.player) === player);
  const weeklyRewards = playerRewards.filter((event) => event.weekKey === weekKey);
  const weeklyQuizPoints = weeklyAttempts.reduce((sum, attempt) => sum + Number(attempt.totalPoints || 0), 0);
  const weeklyRewardPoints = _sumQuizRewards(weeklyRewards);
  const weeklyQuestionPoints = _sumQuizRewards(weeklyRewards, "question");
  const weeklyAnswerPoints = _sumQuizRewards(weeklyRewards, "answer");
  const weeklyGiftPoints = _sumQuizRewards(weeklyRewards, "gift");
  const weeklyPoints = weeklyQuizPoints + weeklyRewardPoints;
  const seasonQuizPoints = playerAttempts.reduce((sum, attempt) => sum + Number(attempt.totalPoints || 0), 0);
  const seasonRewardPoints = _sumQuizRewards(playerRewards);
  const seasonQuestionPoints = _sumQuizRewards(playerRewards, "question");
  const seasonAnswerPoints = _sumQuizRewards(playerRewards, "answer");
  const seasonGiftPoints = _sumQuizRewards(playerRewards, "gift");
  const seasonPoints = seasonQuizPoints + seasonRewardPoints;
  const dailyStreak = _quizCurrentStreak(_quizActivityDateKeys(playerAttempts, playerRewards, player), todayKey, _quizPreviousDateKey);
  const weeklyStreak = _quizCurrentStreak(_quizActivityWeekKeys(playerAttempts, playerRewards, player), weekKey, _quizPreviousWeekKey);
  const bestPercent = playerAttempts.reduce((best, attempt) => Math.max(best, Number(attempt.percent || 0)), 0);
  const bestBadge = _getQuizBadge(bestPercent);
  const weeklyVerifiedRows = typeof _getVerifiedQuizLeaderboardRows === "function"
    ? _getVerifiedQuizLeaderboardRows("week")
    : [];
  const seasonVerifiedRows = typeof _getVerifiedQuizLeaderboardRows === "function"
    ? _getVerifiedQuizLeaderboardRows("season")
    : [];
  return {
    attempts,
    rewards,
    player,
    weekKey,
    playerAttempts,
    playerRewards,
    weeklyAttempts,
    weeklyRewards,
    weeklyQuizPoints,
    weeklyRewardPoints,
    weeklyQuestionPoints,
    weeklyAnswerPoints,
    weeklyGiftPoints,
    weeklyPoints,
    seasonQuizPoints,
    seasonRewardPoints,
    seasonQuestionPoints,
    seasonAnswerPoints,
    seasonGiftPoints,
    seasonPoints,
    dailyStreak,
    weeklyStreak,
    bestPercent,
    bestBadge,
    tier: _getQuizTier(weeklyPoints, settings),
    weeklyLeaderboardRows: weeklyVerifiedRows.length
      ? weeklyVerifiedRows
      : _buildQuizLeaderboardRows(attempts, rewards, player, weekKey),
    seasonLeaderboardRows: seasonVerifiedRows.length
      ? seasonVerifiedRows
      : _buildQuizLeaderboardRows(attempts, rewards, player),
    weeklyLeaderboardVerified: weeklyVerifiedRows.length > 0,
    seasonLeaderboardVerified: seasonVerifiedRows.length > 0,
    weeklySignalSprintRows: _buildSignalSprintLeaderboardRows(attempts, player, weekKey),
    seasonSignalSprintRows: _buildSignalSprintLeaderboardRows(attempts, player),
    weeklySignalBattleRows: _buildSignalBattleLeaderboardRows(attempts, player, weekKey),
    seasonSignalBattleRows: _buildSignalBattleLeaderboardRows(attempts, player),
    weeklySignalHeatRows: _buildSignalHeatCheckLeaderboardRows(attempts, player, weekKey),
    seasonSignalHeatRows: _buildSignalHeatCheckLeaderboardRows(attempts, player),
  };
}

function _getPlayerQuizWeakAreaCards(summary = _summarizeQuizAttempts()) {
  const attempts = Array.isArray(summary.playerAttempts) ? summary.playerAttempts : [];
  const questionTotals = {};
  const positionTotals = new Map();
  attempts.forEach((attempt) => {
    _quizAddQuestionBreakdown(questionTotals, attempt.questionBreakdown || {});
    const rows = Array.isArray(attempt.reviewRows) ? attempt.reviewRows : [];
    rows.forEach((row) => {
      const key = row.positionKey || attempt.positionKey || "unknown";
      const label = row.positionLabel || attempt.positionLabel || _getQuizPositions().find((position) => position.key === key)?.label || "Position";
      if (!positionTotals.has(key)) {
        positionTotals.set(key, { key, label, total: 0, correct: 0, wrong: 0 });
      }
      const total = positionTotals.get(key);
      total.total += 1;
      if (row.correct) {
        total.correct += 1;
      } else {
        total.wrong += 1;
      }
    });
  });
  const toCard = (item, kind) => ({
    ...item,
    kind,
    percent: item.total ? Math.round((Number(item.correct || 0) / Number(item.total || 0)) * 100) : 0,
  });
  return [
    ...Object.entries(questionTotals).map(([type, stats]) => toCard({
      key: type,
      label: _formatQuizQuestionType(type),
      total: Number(stats.total || 0),
      correct: Number(stats.correct || 0),
      wrong: Number(stats.wrong || 0),
    }, "Question")),
    ...Array.from(positionTotals.values()).map((item) => toCard(item, "Position")),
  ]
    .filter((item) => item.total > 0 && item.wrong > 0)
    .sort((a, b) => a.percent - b.percent || b.wrong - a.wrong || b.total - a.total)
    .slice(0, 4);
}

function _renderPlayerQuizWeakAreaPanel(summary = _summarizeQuizAttempts()) {
  const cards = _getPlayerQuizWeakAreaCards(summary);
  if (!cards.length) {
    return `
      <section class="player-quiz-hub-section player-quiz-weak-area-panel">
        <div class="player-quiz-hub-section-head">
          <h3>Review focus</h3>
          <span>No weak trend yet. Missed Plays will unlock after quiz attempts.</span>
        </div>
        <div class="player-quiz-weak-area-empty">Take a quiz to build your personal review plan.</div>
      </section>
    `;
  }
  return `
    <section class="player-quiz-hub-section player-quiz-weak-area-panel">
      <div class="player-quiz-hub-section-head">
        <h3>Review focus</h3>
        <span>Personal weak-area cards from your quiz misses.</span>
      </div>
      <div class="player-quiz-weak-area-grid">
        ${cards.map((card) => `
          <article class="player-quiz-weak-area-card">
            <span>${escapeHtml(card.kind)}</span>
            <strong>${escapeHtml(card.label)}</strong>
            <small>${Math.round(card.percent)}% · ${Math.round(card.wrong)} miss${Number(card.wrong) === 1 ? "" : "es"} on ${Math.round(card.total)} reps</small>
          </article>
        `).join("")}
      </div>
    </section>
  `;
}
