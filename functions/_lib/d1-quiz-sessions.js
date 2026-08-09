import { readCanonicalPlayerRelease } from "./player-release.js";

const SESSION_TTL_SECONDS = 60 * 60;

const clean = (value, max = 240) => String(value ?? "").trim().slice(0, max);
const now = () => Math.floor(Date.now() / 1000);

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sourcePlays(release, sourceType, sourceId) {
  if (sourceType === "gameplan") {
    const plan = release?.gamePlanQuiz;
    if (!plan || clean(plan.id, 512) !== sourceId) return [];
    return (Array.isArray(plan.items) ? plan.items : []).map((item) => item?.play).filter(Boolean);
  }
  const script = (Array.isArray(release?.scripts) ? release.scripts : [])
    .find((item) => clean(item?.id, 512) === sourceId);
  return Array.isArray(script?.plays) ? script.plays : [];
}

function context(play) {
  return [play?.personnel, play?.formation, play?.shift, play?.motion]
    .map((value) => clean(value, 120)).filter(Boolean).join(" · ") || "Identify this call";
}

export async function createCallRecognitionSession(db, env, teamId, userId, input = {}) {
  const sourceType = input?.sourceType === "gameplan" ? "gameplan" : "script";
  const sourceId = clean(input?.sourceId, 512);
  if (!sourceId) throw new Error("Quiz source is required.");
  const release = await readCanonicalPlayerRelease(env, teamId);
  if (!release?.release?.revision) throw new Error("No current player release is available.");
  const plays = sourcePlays(release, sourceType, sourceId)
    .filter((play) => clean(play?.play, 240)).slice(0, 60);
  if (plays.length < 2) throw new Error("This quiz source needs at least two published calls.");
  const id = crypto.randomUUID();
  const createdAt = now();
  const scoring = { baseCorrectPoints: 10, streakStepPoints: 2, minBonusAnswers: 5, bonus: 0 };
  const questions = plays.map((play, ordinal) => {
    const correct = clean(play.play, 240);
    const distractors = plays.filter((item) => clean(item.play, 240) !== correct)
      .map((item) => clean(item.play, 240)).filter((value, index, all) => value && all.indexOf(value) === index)
      .slice(0, 3);
    const options = [correct, ...distractors].sort((a, b) => a.localeCompare(b));
    return { ordinal, questionId: clean(play.mediaId || play.id || `${ordinal}`, 512), prompt: context(play), options, correct };
  }).filter((question) => question.options.length >= 2);
  if (!questions.length) throw new Error("This quiz source does not have distinct calls yet.");
  await db.prepare(
    `INSERT INTO player_quiz_sessions (id, team_id, user_id, release_revision, source_type, source_id, quiz_mode, scoring_json, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'call', ?, ?, ?, ?)`,
  ).bind(id, teamId, userId, release.release.revision, sourceType, sourceId, JSON.stringify(scoring), createdAt + SESSION_TTL_SECONDS, createdAt, createdAt).run();
  await db.batch(await Promise.all(questions.map(async (question) => db.prepare(
    `INSERT INTO player_quiz_session_questions (session_id, ordinal, question_id, prompt_json, answer_key_hash, points_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(id, question.ordinal, question.questionId, JSON.stringify({ prompt: question.prompt, options: question.options }), await digest(question.correct), JSON.stringify(scoring)))));
  return { id, releaseRevision: release.release.revision, expiresAt: createdAt + SESSION_TTL_SECONDS, questions: questions.map(({ ordinal, questionId, prompt, options }) => ({ ordinal, questionId, prompt, options })) };
}

export async function submitSessionAnswer(db, teamId, userId, sessionId, ordinal, choice) {
  const session = await db.prepare(`SELECT * FROM player_quiz_sessions WHERE id = ? AND team_id = ? AND user_id = ? AND status = 'active' AND expires_at > ?`).bind(sessionId, teamId, userId, now()).first();
  if (!session) throw new Error("Quiz session is unavailable or expired.");
  const question = await db.prepare(`SELECT * FROM player_quiz_session_questions WHERE session_id = ? AND ordinal = ?`).bind(sessionId, Number(ordinal)).first();
  if (!question || question.answered_at) throw new Error("Question is unavailable or already answered.");
  const prompt = JSON.parse(question.prompt_json);
  const selected = clean(choice, 240);
  if (!prompt.options.includes(selected)) throw new Error("That answer is not one of this question's options.");
  const correct = (await digest(selected)) === question.answer_key_hash ? 1 : 0;
  await db.prepare(`UPDATE player_quiz_session_questions SET answered_choice = ?, answered_at = ?, correct = ? WHERE session_id = ? AND ordinal = ? AND answered_at IS NULL`).bind(selected, now(), correct, sessionId, Number(ordinal)).run();
  return { correct: Boolean(correct) };
}

export async function completeQuizSession(db, teamId, userId, sessionId) {
  const session = await db.prepare(`SELECT * FROM player_quiz_sessions WHERE id = ? AND team_id = ? AND user_id = ? AND status = 'active'`).bind(sessionId, teamId, userId).first();
  if (!session) throw new Error("Quiz session is unavailable.");
  const result = await db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered, SUM(CASE WHEN correct = 1 THEN 1 ELSE 0 END) AS correct FROM player_quiz_session_questions WHERE session_id = ?`).bind(sessionId).first();
  const total = Number(result?.total || 0), answered = Number(result?.answered || 0), correct = Number(result?.correct || 0);
  if (!total || answered !== total) throw new Error("Answer every question before completing the quiz.");
  const settings = JSON.parse(session.scoring_json || "{}");
  const base = Number(settings.baseCorrectPoints || 10), step = Number(settings.streakStepPoints || 2);
  const answers = await db.prepare(`SELECT correct FROM player_quiz_session_questions WHERE session_id = ? ORDER BY ordinal`).bind(sessionId).all();
  let streak = 0, bestStreak = 0, score = 0;
  for (const row of answers.results || []) { if (row.correct) { streak += 1; bestStreak = Math.max(bestStreak, streak); score += base + Math.max(0, streak - 1) * step; } else streak = 0; }
  const percent = Math.round((correct / total) * 100), completedAt = now();
  const user = await db.prepare(`SELECT display_name FROM users WHERE id = ? AND team_id = ?`).bind(userId, teamId).first();
  await db.batch([
    db.prepare(`INSERT INTO player_quiz_attempts (id, team_id, user_id, player_name, source_type, source_id, score, bonus_points, total_points, answered, correct, wrong, total_questions, remaining, percent, best_streak, completed, week_key, completed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, ?, ?, 1, strftime('%Y-W%W','now'), ?, ?)`)
      .bind(sessionId, teamId, userId, user?.display_name || "Player", session.source_type, session.source_id, score, score, answered, correct, answered - correct, total, percent, bestStreak, completedAt, completedAt),
    db.prepare(`UPDATE player_quiz_sessions SET status = 'completed', completed_at = ?, leaderboard_attempt_id = ?, updated_at = ? WHERE id = ?`).bind(completedAt, sessionId, completedAt, sessionId),
  ]);
  return { id: sessionId, totalPoints: score, answered, correct, wrong: answered - correct, percent, bestStreak };
}
