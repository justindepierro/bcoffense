import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Loads the real utils.js, playbook-state.js and play-relations.js into one
// shared global scope (the app has no modules) with a stubbed storage layer.
function createRuntime(initialPlays) {
  const saved = [];
  const toasts = [];
  const sandbox = {
    console, setTimeout, clearTimeout, Date, Math, JSON, structuredClone, URL, Blob, Promise,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    navigator: { userAgent: "node" },
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      addEventListener() {}, dispatchEvent() {}, getElementById: () => null,
      querySelector: () => null, querySelectorAll: () => [], body: {}, documentElement: { style: {} }, readyState: "complete",
    },
    storageManager: {
      failWith: null,
      async setPlaybook(candidate) {
        if (this.failWith) throw Object.assign(new Error("stub"), { code: this.failWith });
        saved.push(JSON.parse(JSON.stringify(candidate)));
        return true;
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  ["js/utils.js", "js/playbook-state.js", "js/play-relations.js"].forEach((file) => {
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  });
  sandbox.showToast = (message) => toasts.push(String(message));
  sandbox.plays = initialPlays;
  return { sandbox, saved, toasts, plays: initialPlays };
}

const makePlays = () => [
  { id: "rip", type: "Run", personnel: "11", formation: "Rip", play: "Inside Zone Rt", motion: "Jet", notes: "keep", mediaId: "play:rip", preferredHash: "Left" },
  { id: "liz", type: "Run", personnel: "11", formation: "Liz", play: "Inside Zone Lt" },
  { id: "deuce", type: "Run", personnel: "11", formation: "Deuce Hag", play: "Inside Zone Rt" },
  { id: "trips", type: "Pass", personnel: "11", formation: "Trips", play: "Mesh" },
  { id: "rex", type: "Run", personnel: "12", formation: "Rex", play: "Power Rt" },
  { id: "lex", type: "Run", personnel: "12", formation: "Lex", play: "Power Lt" },
];
// Arrays built inside the vm realm have a different prototype.
const deepEq = (actual, expected, message) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message);
const byId = (list, id) => list.find((play) => play.id === id);

{
  const rows = makePlays();
  const { sandbox } = createRuntime(rows);
  const [source, opposite] = rows;
  source.seasonMediaIsolated = true;
  source.oppositeId = opposite.id;
  const copy = { ...source, id: "script-row", oppositeId: undefined };
  assert.equal(sandbox.getPlayRelations(copy).opposite, opposite);
  assert.equal(sandbox.getPlayRelations({ ...copy, mediaId: "deleted" }).opposite, null);
  assert.equal(sandbox.getPlayRelations({ playbookId: source.id }).opposite, null);
}

// ── mirrorPlayText ───────────────────────────────────────────────────────
{
  const { sandbox } = createRuntime([]);
  const mirror = (text) => sandbox.mirrorPlayText(text);
  assert.equal(mirror("Rip Inside Zone Rt"), "Liz Inside Zone Lt");
  assert.equal(mirror("Liz Inside Zone Lt"), "Rip Inside Zone Rt");
  assert.equal(mirror("rex power RT"), "lex power LT");
  assert.equal(mirror("RAY Right Rgt"), "LOU Left Lft");
  assert.equal(mirror("Left/Right"), "Right/Left");
  assert.equal(mirror("Ripple Lightning Ray2 Rt2"), "Ripple Lightning Ray2 Rt2", "only whole words mirror");
  assert.equal(mirror(null), "");
  const pairs = vm.runInContext("PLAY_MIRROR_WORD_PAIRS", sandbox);
  assert.ok(Array.isArray(pairs) && pairs.length >= 5, "the vocabulary is one editable constant");
}

// ── suggestOppositeDraft ─────────────────────────────────────────────────
{
  const { sandbox } = createRuntime([]);
  const draft = sandbox.suggestOppositeDraft({
    ...makePlays()[0], oppositeId: "x", sameAsIds: ["y"], diagramKey: "d", keyPlayer1: "Y", tempo: "Fast",
  });
  assert.equal(draft.formation, "Liz");
  assert.equal(draft.play, "Inside Zone Lt");
  assert.equal(draft.preferredHash, "Right");
  assert.equal(draft.type, "Run");
  assert.equal(draft.personnel, "11");
  assert.equal(draft.keyPlayer1, "Y");
  assert.equal(draft.tempo, "Fast");
  ["id", "mediaId", "oppositeId", "sameAsIds", "diagramKey", "notes"].forEach((key) => {
    assert.ok(!(key in draft), `${key} is never copied onto a draft`);
  });
}

// ── reciprocity, one-opposite rule, same-as groups, persistence ──────────
{
  const rt = createRuntime(makePlays());
  const { sandbox, plays } = rt;
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz")), true);
  assert.equal(byId(plays, "rip").oppositeId, "liz");
  assert.equal(byId(plays, "liz").oppositeId, "rip");
  assert.equal(rt.saved.length, 1, "a link is one atomic playbook write");
  assert.equal(rt.saved[0].find((p) => p.id === "liz").oppositeId, "rip", "both records are persisted");
  assert.equal(sandbox.getPlayRelations(byId(plays, "rip")).opposite, byId(plays, "liz"));
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz")), true);
  assert.equal(rt.saved.length, 1, "re-linking an existing pair does not write");

  // A play has one opposite: relinking clears the previous partner's back-reference.
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "deuce")), true);
  assert.equal(byId(plays, "liz").oppositeId, undefined);
  assert.equal(byId(plays, "deuce").oppositeId, "rip");
  assert.equal(sandbox.getPlayRelations(byId(plays, "liz")).opposite, null);
  assert.equal(await sandbox.unlinkPlayOpposite(byId(plays, "deuce")), true);
  assert.equal(byId(plays, "rip").oppositeId, undefined);
  assert.equal("oppositeId" in byId(plays, "deuce"), false);

  // Same-as is a symmetric set resolved transitively.
  assert.equal(await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "deuce")), true);
  assert.equal(await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "trips")), true);
  const group = sandbox.getPlayRelations(byId(plays, "deuce")).sameAs.map((p) => p.id).sort();
  deepEq(group, ["rip", "trips"], "deuce sees rip and (transitively) trips, never itself");
  deepEq(byId(plays, "deuce").sameAsIds, ["rip"], "only direct links are stored");
  // Removing a transitive member detaches it from this play's group.
  assert.equal(await sandbox.unlinkPlaySameAs(byId(plays, "deuce"), byId(plays, "trips")), true);
  deepEq(sandbox.getPlayRelations(byId(plays, "deuce")).sameAs.map((p) => p.id), ["rip"]);
  deepEq(sandbox.getPlayRelations(byId(plays, "rip")).sameAs.map((p) => p.id), ["deuce"]);
  deepEq(sandbox.getPlayRelations(byId(plays, "trips")).sameAs, []);
  assert.equal("sameAsIds" in byId(plays, "trips"), false, "empty relation arrays are removed");

  // A pair cannot be opposite and same-as at once.
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz")), true);
  assert.equal(await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "liz")), false);
  assert.equal(await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "rip")), false);
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rip"), { id: "missing" }), false);

  // A save conflict leaves the live playbook untouched and reports false.
  const before = JSON.stringify(plays);
  sandbox.storageManager.failWith = "BC_PLAYBOOK_WRITE_CONFLICT";
  assert.equal(await sandbox.linkPlayOpposite(byId(plays, "rex"), byId(plays, "lex")), false);
  assert.equal(JSON.stringify(plays), before);
  sandbox.storageManager.failWith = null;
}

// ── dangling references and pending links for unsaved plays ──────────────
{
  const rt = createRuntime(makePlays());
  const { sandbox, plays } = rt;
  await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz"));
  await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "deuce"));
  plays.splice(plays.findIndex((p) => p.id === "liz"), 1);
  plays.splice(plays.findIndex((p) => p.id === "deuce"), 1);
  assert.equal(sandbox.pruneDanglingPlayRelations(plays), 1);
  assert.equal("oppositeId" in byId(plays, "rip"), false);
  assert.equal("sameAsIds" in byId(plays, "rip"), false);
  assert.equal(sandbox.pruneDanglingPlayRelations(plays), 0);

  const fresh = { id: "new", play: "Counter", formation: "Rip" };
  plays.push(fresh);
  assert.equal(sandbox.applyPendingPlayRelations(plays, fresh, { oppositeId: "rex", sameAsIds: ["trips", "gone"] }), true);
  assert.equal(fresh.oppositeId, "rex");
  assert.equal(byId(plays, "rex").oppositeId, "new");
  deepEq(fresh.sameAsIds, ["trips"]);
  deepEq(byId(plays, "trips").sameAsIds, ["new"]);
}

// ── copies never inherit ids; identity ignores relations ─────────────────
{
  const rt = createRuntime(makePlays());
  const { sandbox, plays } = rt;
  await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz"));
  await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "deuce"));
  const copy = sandbox.copyPlayWithSourceIdentity(byId(plays, "rip"), { _gpSource: true });
  assert.equal("oppositeId" in copy, false);
  assert.equal("sameAsIds" in copy, false);
  assert.equal(sandbox.getPlayRelations(copy).opposite, byId(plays, "liz"), "a copy resolves relations through its source id");
  assert.equal(sandbox.getPlayRelations({ id: "ghost", play: "x" }).opposite, null);

  const plain = { ...makePlays()[0] };
  const related = { ...plain, oppositeId: "liz", sameAsIds: ["deuce"] };
  assert.equal(sandbox.playSignature(plain), sandbox.playSignature(related));
  ["core", "name", "tag", "gameplan"].forEach((mode) => {
    assert.equal(sandbox.getPlayIdentityKey(plain, mode), sandbox.getPlayIdentityKey(related, mode), `${mode} identity ignores relations`);
  });
  assert.equal(sandbox.playsMatch(plain, related), true);
}

// ── search ranking and eligibility ───────────────────────────────────────
{
  const rt = createRuntime(makePlays());
  const { sandbox, plays } = rt;
  const ids = (list) => list.map((play) => play.id);
  const rip = byId(plays, "rip");

  const opposite = ids(sandbox.searchPlaysForRelation("Liz Inside Zone Lt", { excludePlay: rip, kind: "opposite" }));
  assert.equal(opposite[0], "liz", "the exact mirrored call ranks first");
  assert.ok(!opposite.includes("rip"), "the base play is never offered");
  assert.equal(ids(sandbox.searchPlaysForRelation("", { excludePlay: rip, kind: "opposite" }))[0], "liz", "an empty query still boosts the mirror image");

  assert.equal(ids(sandbox.searchPlaysForRelation("mesh", { excludePlay: rip, kind: "sameAs" }))[0], "trips");
  assert.equal(ids(sandbox.searchPlaysForRelation("due", { excludePlay: rip, kind: "sameAs" }))[0], "deuce", "word prefixes match");
  assert.equal(ids(sandbox.searchPlaysForRelation("insde zon", { excludePlay: rip, kind: "sameAs" }))[0], "deuce", "typos are tolerated");
  assert.equal(ids(sandbox.searchPlaysForRelation("zzzzqq", { excludePlay: rip, kind: "sameAs" })).length, 0);
  assert.equal(sandbox.searchPlaysForRelation("", { excludePlay: rip, kind: "sameAs", limit: 2 }).length, 2);

  // Exact beats prefix beats looser matches.
  const ranked = ids(sandbox.searchPlaysForRelation("power", { kind: "sameAs" }));
  deepEq(ranked.slice(0, 2).sort(), ["lex", "rex"]);

  await sandbox.linkPlayOpposite(byId(plays, "rex"), byId(plays, "lex"));
  assert.ok(!ids(sandbox.searchPlaysForRelation("power", { excludePlay: rip, kind: "opposite" })).includes("lex"), "plays with a different opposite are not offered");
  assert.ok(ids(sandbox.searchPlaysForRelation("power", { excludePlay: byId(plays, "rex"), kind: "opposite" })).includes("lex"), "the current partner stays selectable");
  await sandbox.linkPlaySameAs(rip, byId(plays, "deuce"));
  assert.ok(!ids(sandbox.searchPlaysForRelation("zone", { excludePlay: rip, kind: "sameAs" })).includes("deuce"), "existing same-as links are not offered again");
  assert.ok(!ids(sandbox.searchPlaysForRelation("power", { excludePlay: byId(plays, "rex"), kind: "sameAs" })).includes("lex"), "an opposite cannot also be same-as");
}

// ── wiring ───────────────────────────────────────────────────────────────
{
  const html = fs.readFileSync("index.html", "utf8");
  const sw = fs.readFileSync("sw.js", "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]+src="(js\/[^"?]+)/g)].map((match) => match[1]);
  const at = scripts.indexOf("js/play-relations.js");
  assert.ok(at > 0 && scripts[at - 1] === "js/playbook-render.js" && scripts[at + 1] === "js/script-state.js", "play-relations.js loads between playbook-render.js and script-state.js");
  assert.ok(sw.includes('"./js/play-relations.js"'), "the service worker precaches play-relations.js");
  const editor = fs.readFileSync("js/playbook-editor.js", "utf8");
  assert.match(editor, /candidate\.splice\(index, 1\);\s*pruneDanglingPlayRelations\(candidate\);/, "editor deletion scrubs dangling relations from the saved candidate");
  assert.match(editor, /plays\.splice\(index, 1\);\s*pruneDanglingPlayRelations\(plays\);/, "editor deletion scrubs the live playbook too");
  assert.match(editor, /applyPendingPlayRelations\(candidate, newPlay, _pendingPlayEditorRelations\)/, "an unsaved play's links are written atomically with the play");
}

// ── playbook indicators ───────────────────────────────────────────────────
{
  const list = makePlays();
  byId(list, "rip").oppositeId = "liz";
  byId(list, "liz").oppositeId = "rip";
  byId(list, "rip").sameAsIds = ["deuce"];
  const { sandbox } = createRuntime(list);
  const summaries = sandbox.buildPlayRelationSummaries(list);
  deepEq([...summaries.keys()].sort(), ["deuce", "liz", "rip"], "only plays with relatives get a marker");
  assert.equal(summaries.get("rip").opposite.id, "liz");
  deepEq(summaries.get("rip").sameAs.map((play) => play.id), ["deuce"]);
  assert.equal(summaries.get("deuce").opposite, null);
  assert.equal(sandbox.renderPlayRelationBadge(summaries, byId(list, "trips"), 3), "", "an unrelated play has no marker");
  const badge = sandbox.renderPlayRelationBadge(summaries, byId(list, "rip"), 0);
  assert.match(badge, /pb-rel-mark--opposite/);
  assert.match(badge, /pb-rel-mark--same/);
  assert.match(badge, /Opposite: Liz Inside Zone Lt/);

  // An opposite stored on only one side is still found from the other.
  const oneSided = makePlays();
  byId(oneSided, "rex").oppositeId = "lex";
  const oneSidedRuntime = createRuntime(oneSided);
  const oneSidedSummaries = oneSidedRuntime.sandbox.buildPlayRelationSummaries(oneSided);
  assert.equal(oneSidedSummaries.get("lex").opposite.id, "rex");

  // A viewer who cannot see a play never learns its name through a relative's marker.
  const restricted = makePlays();
  byId(restricted, "rip").oppositeId = "liz";
  byId(restricted, "liz").oppositeId = "rip";
  byId(restricted, "rip").sameAsIds = ["deuce"];
  byId(restricted, "liz").playerHidden = true;
  const restrictedRuntime = createRuntime(restricted);
  restrictedRuntime.sandbox._isPlayerPlaybookViewer = () => true;
  restrictedRuntime.sandbox.isPlayHiddenFromPlayers = (play) => play.playerHidden === true;
  const restrictedSummaries = restrictedRuntime.sandbox.buildPlayRelationSummaries(restricted);
  assert.equal(restrictedSummaries.get("rip").opposite, null, "a hidden opposite is not revealed");
  deepEq(restrictedSummaries.get("rip").sameAs.map((play) => play.id), ["deuce"]);
}

// ── CSV round trip ───────────────────────────────────────────────────────
{
  const exported = makePlays();
  byId(exported, "rip").oppositeId = "liz";
  byId(exported, "liz").oppositeId = "rip";
  byId(exported, "rip").sameAsIds = ["deuce"];
  byId(exported, "deuce").sameAsIds = ["rip"];
  const { sandbox } = createRuntime(exported);
  const columns = sandbox.getPlayRelationCsvColumns(exported);
  assert.equal(columns.get("rip").opposite, "11 | Liz | Inside Zone Lt");
  assert.equal(columns.get("rip").sameAs, "11 | Deuce Hag | Inside Zone Rt");
  assert.equal(columns.has("trips"), false, "plays without relations add nothing");

  // Importing resolves the readable references back to ids within the file.
  const imported = [
    { id: "n1", personnel: "11", formation: "Rip", play: "Inside Zone Rt", csvOpposite: "11 | Liz | Inside Zone Lt", csvSameAs: "11 | Deuce Hag | Inside Zone Rt" },
    { id: "n2", personnel: "11", formation: "Liz", play: "Inside Zone Lt" },
    { id: "n3", personnel: "11", formation: "Deuce Hag", play: "Inside Zone Rt" },
    { id: "n4", personnel: "11", formation: "Trips", play: "Mesh", csvOpposite: "11 | Nobody | Nothing" },
  ];
  const outcome = sandbox.applyCsvPlayRelations(imported);
  assert.equal(byId(imported, "n1").oppositeId, "n2");
  assert.equal(byId(imported, "n2").oppositeId, "n1", "the opposite is reciprocal");
  deepEq(byId(imported, "n1").sameAsIds, ["n3"]);
  deepEq(byId(imported, "n3").sameAsIds, ["n1"]);
  deepEq(outcome, { linked: 2, unresolved: 1 }, "an unmatched reference is counted, not guessed");
  assert.equal(byId(imported, "n4").oppositeId, undefined);
  assert.ok(imported.every((play) => !("csvOpposite" in play) && !("csvSameAs" in play)), "temporary columns never reach the playbook");

  // Two plays with the same call make the reference ambiguous: skip it.
  const ambiguous = [
    { id: "a1", personnel: "11", formation: "Rip", play: "IZ", csvOpposite: "11 | Liz | IZ" },
    { id: "a2", personnel: "11", formation: "Liz", play: "IZ" },
    { id: "a3", personnel: "11", formation: "Liz", play: "IZ" },
  ];
  deepEq(sandbox.applyCsvPlayRelations(ambiguous), { linked: 0, unresolved: 1 });
  assert.equal(byId(ambiguous, "a1").oppositeId, undefined);
}

// ── group-display opposite: read-only, never stored ──────────────────────
{
  const rt = createRuntime(makePlays());
  const { sandbox, plays } = rt;
  await sandbox.linkPlayOpposite(byId(plays, "rip"), byId(plays, "liz"));
  await sandbox.linkPlaySameAs(byId(plays, "rip"), byId(plays, "deuce"));
  const writes = rt.saved.length;
  const hint = sandbox.getGroupOppositeHint(byId(plays, "deuce"));
  assert.equal(hint.play, byId(plays, "liz"), "a same-as member shows the group's opposite");
  assert.equal(hint.conflict, false);
  assert.equal(sandbox.getPlayRelations(byId(plays, "deuce")).opposite, null, "the hint is not a stored opposite");
  assert.equal(byId(plays, "deuce").oppositeId, undefined);
  assert.equal(rt.saved.length, writes, "computing the hint writes nothing");
  assert.equal(sandbox.getGroupOppositeHint(byId(plays, "rip")), null, "a play with its own opposite gets no hint");

  await sandbox.linkPlaySameAs(byId(plays, "deuce"), byId(plays, "trips"));
  await sandbox.linkPlayOpposite(byId(plays, "trips"), byId(plays, "rex"));
  const conflict = sandbox.getGroupOppositeHint(byId(plays, "deuce"));
  assert.equal(conflict.conflict, true, "members with different outside opposites are flagged");
}

console.log("Play relations contract passed");
