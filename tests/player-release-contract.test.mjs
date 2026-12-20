import {
  buildPlayerRelease,
  projectPlayerPlay,
  releaseAllowsClip,
  releaseAllowsDiagram,
  releaseAllowsTutorial,
} from "../functions/_lib/player-release.js";
import strictAssert from "node:assert/strict";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { playerReleaseRevisionR2Key, sha256Hex } from "../functions/_lib/workspace-revisions.js";
import { onRequestGet as readinessGet } from "../functions/media/player-readiness.js";
import { onRequestGet as playerReleaseGet } from "../functions/player/release.js";

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  ✅ ${label}`);
  } else {
    failed += 1;
    console.error(`  ❌ ${label}`);
  }
}

function play(overrides = {}) {
  return {
    id: "play-1",
    type: "Run",
    personnel: "10",
    formation: "Rip",
    play: "Georgia",
    mediaId: "play:visible",
    reps: 2,
    respQ: "Read the end",
    playerNotes: "Keep your eyes inside.",
    notes: "Coach-only install note",
    coachSecret: "never-release-this",
    ...overrides,
  };
}

const visiblePlay = play();
visiblePlay.preShifts = "Hag, Zip";
visiblePlay.personnelVariants = [
  {
    id: "pv-play-1-gold",
    personnel: "Gold",
    overrides: {
      formation: "Gold Rip",
      notes: "Coach-only Gold note",
      playerNotes: "Gold player coaching point",
      playerRules: { respQ: "Gold QB rule" },
    },
  },
];
const hiddenSibling = play({
  id: "play-hidden",
  mediaId: "play:hidden",
  playerHidden: true,
  notes: "Hidden coach detail",
});
const scriptOnlyPlay = play({
  id: "play-script-only",
  mediaId: "play:script-only",
  formation: "Lex",
  play: "Smaug",
  personnel: "11",
  respQ: "Set the edge",
});

const backup = {
  app: "BCOffense",
  exportDate: "2026-07-18T12:00:00.000Z",
  playbook: JSON.stringify([visiblePlay, hiddenSibling]),
  savedScripts: JSON.stringify([
    {
      id: "script-visible",
      name: "Friday Fast",
      date: "2026-07-18",
      playerVisible: true,
      savedAt: "2026-07-18T12:00:00.000Z",
      workspace: { coachOnly: true },
      plays: [
        { isSeparator: true, label: "Team", minutes: 10, color: "#123456", private: "no" },
        { ...visiblePlay, scriptPreShift: "Hag", scriptPersonnelVariantId: "pv-play-1-gold" },
        scriptOnlyPlay,
        hiddenSibling,
      ],
    },
    {
      id: "script-hidden",
      playerVisible: false,
      plays: [visiblePlay],
    },
    {
      id: "script-visible-old-copy",
      name: "Friday Fast",
      date: "2026-07-18",
      playerVisible: true,
      savedAt: "2026-07-17T12:00:00.000Z",
      plays: [visiblePlay],
    },
    {
      id: "script-trashed-legacy-copy",
      name: "Friday Fast",
      date: "2026-07-18",
      playerVisible: true,
      deletedAt: "2026-07-19T12:00:00.000Z",
      updatedAt: "2026-07-19T12:00:00.000Z",
      plays: [visiblePlay],
    },
    {
      id: "script-period-only",
      name: "Period only",
      playerVisible: true,
      plays: [{ isSeparator: true, label: "Install" }],
    },
  ]),
  signals: JSON.stringify([
    {
      id: "formation:rip",
      category: "CORE",
      componentType: "formation",
      componentValue: "Rip",
      compareKey: "rip",
      clipKey: "signals/formation/rip",
      clipCount: 1,
      visibility: "published",
      notes: "Player-facing signal note",
      internalReview: "never-release-this",
    },
    {
      id: "formation:secret",
      category: "CORE",
      componentType: "formation",
      componentValue: "Secret",
      compareKey: "secret",
      clipKey: "signals/formation/secret",
      clipCount: 1,
      visibility: "draft",
    },
  ]),
  teamName: JSON.stringify("Burke Catholic Eagles"),
  motd: JSON.stringify("Bring energy."),
  playerPortalBranding: JSON.stringify({ accent: "#123456" }),
  playerQuizSettings: JSON.stringify({ weeklyGoal: 500 }),
  playerQuizSourceSettings: JSON.stringify({
    "script:script-visible": { state: "available", updatedAt: "2026-07-18T12:00:00.000Z" },
    "gameplan:Opponent A": { state: "locked", updatedAt: "2026-07-18T12:00:00.000Z" },
    "gameplan:Old Opponent": { state: "coach" },
  }),
  gameWeek: JSON.stringify({ opponentName: "Opponent A" }),
  gamePlanBoards: JSON.stringify({
    "Opponent A": {
      sheetTitle: "Opponent A Plan",
      assignments: {
        "__holding": [hiddenSibling],
        opener: [visiblePlay, scriptOnlyPlay],
        stale: [scriptOnlyPlay],
      },
      boxLabels: { opener: "Openers" },
      notes: { opener: "coach-only game plan note" },
    },
  }),
  playerSignalGameSettings: JSON.stringify({ enabled: true }),
  playerPublishStatus: JSON.stringify({ diagrams: { updatedAt: "2026-07-18T12:00:00.000Z" } }),
  playerHelmetStickerTypes: JSON.stringify([{ key: "effort", label: "Effort" }]),
  callSheet: JSON.stringify({ secret: "coach-only" }),
  teamRoster: JSON.stringify([{ name: "Not for player release" }]),
  authSession: JSON.stringify({ user: { role: "admin" } }),
};

console.log("\n▸ Player release projection");
const release = await buildPlayerRelease(backup, {
  teamId: "team-1",
  updatedAt: "2026-07-18T12:00:00.000Z",
});
const repeat = await buildPlayerRelease(backup, {
  teamId: "team-1",
  updatedAt: "2026-07-18T12:00:00.000Z",
});

assert(release.schema === "bcoffense.player-release/v1", "uses the versioned player-release schema");
assert(release.release.teamId === "team-1", "pins the release to its server team");
assert(release.release.revision === repeat.release.revision, "same source produces a stable revision");
assert(release.scripts.length === 1 && release.scripts[0].id === "script-visible",
  "keeps the active practice and excludes unpublished, duplicate, trashed, and period-only scripts");
assert(release.scripts[0].workspace === undefined, "does not carry script workspace state");
assert(release.scripts[0].plays.length === 2, "keeps the separator and current playbook play, excluding removed plays");
const releasedVariant = release.scripts[0].plays.find((entry) => entry.id === "play-1");
assert(releasedVariant?.scriptPreShift === "Hag" && !releasedVariant.preShifts, "publishes only the selected pre-shift");
assert(releasedVariant?.personnel === "Gold", "publishes the Script-selected personnel variant, not the base personnel");
assert(releasedVariant?.formation === "Gold Rip" && releasedVariant?.respQ === "Gold QB rule", "publishes allowed variant fields and player rules");
assert(releasedVariant?.personnelVariantId === "pv-play-1-gold", "makes the selected variant explicit in the player payload");
assert(releasedVariant?.id === "play-1" && releasedVariant?.mediaId === "play:visible", "keeps the original play and media identity for Swipe View, quizzes, and comments");
assert(releasedVariant?.personnelVariants === undefined && releasedVariant?.scriptPersonnelVariantId === undefined, "does not expose alternate variants or coach selection internals to players");
assert(JSON.stringify(releasedVariant?.approvedPersonnel) === JSON.stringify(["10", "Gold"]), "releases approved personnel labels for player filtering without alternate metadata");
assert(JSON.stringify(releasedVariant?.approvedFilterVariants) === JSON.stringify([{ personnel: "Gold", formation: "Gold Rip" }]), "releases only safe alternate call metadata for player filters");
assert(!JSON.stringify(releasedVariant).includes("Coach-only Gold note"), "does not expose coach-only variant notes");
assert(release.gamePlanQuiz?.id === "Opponent A", "projects the active game plan as a stable quiz source");
assert(release.gamePlanQuiz?.items?.length === 1 && release.gamePlanQuiz.bucketCount === 1, "excludes removed game plan plays and empty buckets");
assert(release.gamePlanQuiz?.items?.[0]?.period === "Openers", "keeps safe game plan bucket labels for quiz context");
assert(release.gamePlanQuiz?.notes === undefined, "does not expose editable game plan workspace notes");
assert(release.settings.playerQuizSourceSettings?.["gameplan:Opponent A"]?.state === "locked", "keeps the active game plan quiz availability state");
assert(!release.settings.playerQuizSourceSettings?.["gameplan:Old Opponent"], "drops stale player quiz source mappings from the release");
assert(release.playbook.length === 1, "releases only the current visible playbook");
assert(!release.playbook.some((entry) => entry.mediaId === "play:hidden"), "removes hidden plays from player release");
assert(!JSON.stringify(release).includes("play:script-only"), "excludes removed plays from all player release data and media");
assert(JSON.parse(backup.savedScripts)[0].plays.length === 4, "leaves the coach's saved script untouched");
assert(!JSON.stringify(release).includes("coach-only"), "does not leak coach-only backup fields");
assert(!JSON.stringify(release).includes("never-release-this"), "does not pass arbitrary record properties through");
assert(release.playbook[0].notes === undefined, "does not expose generic coach notes");
const missingVariant = projectPlayerPlay({ ...visiblePlay, scriptPersonnelVariantId: "missing-variant" });
assert(missingVariant?.personnel === "10" && missingVariant?.personnelVariantId === "base", "an invalid selected variant safely falls back to the base play");
const isolatedPlay = play({ id: "season-play-new", mediaId: "season-play-new", seasonMediaIsolated: true });
const isolatedRelease = await buildPlayerRelease({
  playbook: JSON.stringify([visiblePlay, isolatedPlay]),
  savedScripts: JSON.stringify([{
    id: "season-script", name: "Season", playerVisible: true,
    plays: [{ ...isolatedPlay, id: "script-row", playbookId: visiblePlay.id }],
  }]),
}, { teamId: "team-1" });
const isolatedRow = isolatedRelease.scripts[0].plays[0];
assert(isolatedRow?.seasonMediaIsolated === true && isolatedRow.mediaId === isolatedPlay.mediaId,
  "isolated script rows retain their own canonical media instead of an obsolete source reference");
assert(!projectPlayerPlay({ ...isolatedPlay, mediaId: "" }).mediaId,
  "an isolated play missing its media ID does not acquire an inferred fallback");
const aliasRelease = await buildPlayerRelease({
  playbook: JSON.stringify([visiblePlay]),
  savedScripts: JSON.stringify([
    { id: "alias", name: "Alias", playerVisible: true, plays: [{ ...visiblePlay, id: "different-row-id" }] },
    { id: "removed", name: "Removed", playerVisible: true, plays: [scriptOnlyPlay] },
  ]),
}, { teamId: "team-1" });
assert(aliasRelease.scripts.length === 1 && aliasRelease.scripts[0].plays[0]?.id === visiblePlay.id,
  "keeps a current play matched by permanent media ID and drops scripts with no current plays");
const cappedPlays = Array.from({ length: 5001 }, (_, index) =>
  play({ id: `capped-${index}`, mediaId: `play:capped-${index}` }));
const cappedRelease = await buildPlayerRelease({
  playbook: JSON.stringify(cappedPlays),
  savedScripts: JSON.stringify([{
    id: "capped", playerVisible: true, plays: [cappedPlays[0], cappedPlays[5000]],
  }]),
}, { teamId: "team-1" });
assert(cappedRelease.playbook.length === 5000 && cappedRelease.scripts[0].plays.length === 1 &&
  !releaseAllowsTutorial(cappedRelease, "play:capped-5000"),
  "does not release script plays or media beyond the playbook limit");
for (const [source, row] of [
  [visiblePlay, { ...isolatedPlay, mediaId: visiblePlay.mediaId }],
  [visiblePlay, { ...isolatedPlay, mediaId: visiblePlay.id }],
  [isolatedPlay, { ...visiblePlay, id: "script-row", playbookId: isolatedPlay.mediaId }],
  [isolatedPlay, { ...visiblePlay, id: "script-row", mediaId: isolatedPlay.mediaId }],
]) {
  await strictAssert.rejects(() => buildPlayerRelease({
    playbook: JSON.stringify([source]),
    savedScripts: JSON.stringify([{ id: "collision", name: "Collision", playerVisible: true, plays: [row] }]),
  }, { teamId: "team-1" }), /season play conflicts/i,
  "release rejects cross-season source and media collisions rather than exposing the wrong media");
}
assert(releaseAllowsDiagram(release, "play:visible"), "allows an exact released diagram ID");
assert(!releaseAllowsDiagram(release, "play:hidden"), "rejects a hidden diagram ID");
assert(!releaseAllowsDiagram(release, "play:script-only") &&
  !releaseAllowsClip(release, "play:script-only") &&
  !releaseAllowsTutorial(release, "play:script-only"),
  "denies diagram, clip and tutorial access for plays outside the current playbook");
assert(releaseAllowsClip(release, "signals/formation/rip"), "allows published signal clip IDs");
assert(!releaseAllowsClip(release, "signals/formation/secret"), "rejects draft signal clip IDs");
assert(!releaseAllowsClip(release, "Rip|Georgia|10|Run"), "does not allow legacy tag clip keys, even when their text is unique");

{
  const teamId = "team-1";
  const releaseObjects = await Promise.all([aliasRelease, release].map(async (value, index) => {
    const text = JSON.stringify(value);
    const revision = await sha256Hex(text);
    strictAssert.notEqual(revision, value.release.revision, "the stored and embedded release revisions differ");
    return {
      text,
      revision,
      key: playerReleaseRevisionR2Key(teamId, revision),
      seasonId: `season-${index + 1}`,
      seasonName: `Season ${index + 1}`,
    };
  }));
  const [firstRelease, nextRelease] = releaseObjects;
  let currentRelease = firstRelease;
  let advanceHeadAfterRead = false;
  const releaseReads = [];
  const env = {
    AUTH_SESSION_SECRET: "player-readiness-test-secret",
    AUTH_PRIMARY_TEAM_ID: teamId,
    DB: {
      async batch() { return []; },
      prepare(sql) {
        return {
          bind(requestedTeam, requestedRevision) {
            return { async first() {
              strictAssert.equal(requestedTeam, teamId);
              if (sql.includes("team_player_release_current")) {
                const snapshot = currentRelease;
                if (advanceHeadAfterRead) {
                  currentRelease = nextRelease;
                  advanceHeadAfterRead = false;
                }
                return {
                  team_id: teamId,
                  workspace_revision: "w1",
                  player_release_revision: snapshot.revision,
                  season_id: snapshot.seasonId,
                  season_name: snapshot.seasonName,
                };
              }
              if (sql.includes("FROM team_player_release_revisions")) {
                const snapshot = releaseObjects.find((entry) => entry.revision === requestedRevision);
                return snapshot && {
                  team_id: teamId,
                  revision: snapshot.revision,
                  r2_key: snapshot.key,
                  checksum: snapshot.revision,
                };
              }
              throw new Error(`Unexpected query: ${sql}`);
            } };
          },
        };
      },
    },
    CLIPS: { async get(key) {
      releaseReads.push(key);
      const snapshot = releaseObjects.find((entry) => entry.key === key);
      return snapshot ? { async text() { return snapshot.text; } } : null;
    } },
  };
  const request = async (role, headers = {}, path = "/media/player-readiness") => {
    const cookie = (await createSessionCookie({ username: role, role }, env)).split(";")[0];
    return new Request(`https://bcoffense.test${path}`, { headers: { Cookie: cookie, ...headers } });
  };
  const response = await readinessGet({ request: await request("coach"), env });
  strictAssert.equal(response.status, 200);
  const data = await response.json();
  strictAssert.equal(data.seasonId, "season-1");
  strictAssert.equal(data.revision, aliasRelease.release.revision);
  strictAssert.deepEqual(data.scripts.map((script) => script.id), ["alias"]);
  strictAssert.equal((await readinessGet({ request: await request("coach", {
    "X-BC-Readiness-Team": "other", "X-BC-Readiness-Season": "season-1",
  }), env })).status, 409);
  strictAssert.equal((await readinessGet({ request: await request("coach", {
    "X-BC-Readiness-Team": "team-1", "X-BC-Readiness-Season": "other",
  }), env })).status, 409);
  strictAssert.equal((await readinessGet({ request: await request("coach", {
    "X-BC-Readiness-Team": "team-1",
  }), env })).status, 400);
  strictAssert.equal((await readinessGet({ request: await request("player"), env })).status, 403);
  strictAssert.equal((await readinessGet({ request: new Request("https://bcoffense.test/media/player-readiness"), env })).status, 403);

  releaseReads.length = 0;
  const getRelease = async (headers) => playerReleaseGet({ request: await request("player", headers, "/player/release"), env });
  const first = await getRelease();
  strictAssert.equal(first.status, 200);
  const firstETag = first.headers.get("ETag");
  strictAssert.equal(firstETag, `"${firstRelease.revision}"`);
  strictAssert.equal((await first.json()).release.release.revision, aliasRelease.release.revision);

  const unchanged = await getRelease({ "If-None-Match": firstETag });
  strictAssert.equal(unchanged.status, 304);
  strictAssert.equal(unchanged.headers.get("ETag"), firstETag);
  strictAssert.equal(await unchanged.text(), "");
  strictAssert.deepEqual(releaseReads, [firstRelease.key], "the conditional GET skips the R2 read");

  advanceHeadAfterRead = true;
  const raced = await getRelease();
  strictAssert.equal(raced.status, 200);
  strictAssert.equal(raced.headers.get("ETag"), firstETag);
  const racedRelease = (await raced.json()).release;
  strictAssert.equal(racedRelease.release.revision, aliasRelease.release.revision);
  strictAssert.equal(racedRelease.seasonName, firstRelease.seasonName);

  const changed = await getRelease({ "If-None-Match": firstETag });
  strictAssert.equal(changed.status, 200);
  strictAssert.equal(changed.headers.get("ETag"), `"${nextRelease.revision}"`);
  const changedRelease = (await changed.json()).release;
  strictAssert.equal(changedRelease.release.revision, release.release.revision);
  strictAssert.equal(changedRelease.seasonName, nextRelease.seasonName);
}

if (failed) {
  console.error(`\n${failed} player-release contract assertion${failed === 1 ? "" : "s"} failed.`);
  process.exitCode = 1;
} else {
  console.log(`\n${passed} player-release contract assertions passed.`);
}
