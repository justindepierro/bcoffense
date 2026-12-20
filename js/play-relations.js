// Owns: `PLAY_MIRROR_WORD_PAIRS`, `mirrorPlayText`, `suggestOppositeDraft`, `getPlayRelations`, `getPlayRelationLabel`, `searchPlaysForRelation`, `linkPlayOpposite`, `unlinkPlayOpposite`, `linkPlaySameAs`, `unlinkPlaySameAs`, `pickPlayRelation`, `pruneDanglingPlayRelations`, `applyPendingPlayRelations`.
// Loaded after playbook-render.js and before script-state.js.
//
// Play relationships. Every relation lives on the playbook record itself:
//   oppositeId  – id of the single mirror-image play (reciprocal, at most one)
//   sameAsIds   – ids of plays the coach treats as the same play under a
//                 different call (reciprocal, symmetric; resolved transitively)
// Relations never feed identity keys (PLAY_IDENTITY_FIELDS is a whitelist),
// are never copied onto script/wristband/game-plan copies, and are coach-only
// (the player release strips unknown play fields).

// Constraint slots are directional references by name. They never create ID
// links, and an Opposite, Same As or Can link cannot satisfy a slot by itself.
function playConstraintTerms(play) {
  const terms = new Map();
  for (const value of [play?.constraint1, play?.constraint2, play?.constraint3]) {
    const key = playConceptKey(value);
    if (key && !terms.has(key)) terms.set(key, playConceptLabel(value));
  }
  return [...terms.values()];
}

function constraintAnswerKeys(play) {
  if (!play || play.isSeparator || play._blank || play._divider) return [];
  return [...new Set([play.play, play.basePlay, play.oneWord].map(playConceptKey).filter(Boolean))];
}

function distinctConstraintCalls(source, answer) {
  if (!source || !answer || source === answer) return false;
  const a = getStablePlaySourceId(source);
  const b = getStablePlaySourceId(answer);
  if (!!source.seasonMediaIsolated !== !!answer.seasonMediaIsolated) return false;
  if (a && b) return a !== b;
  // Unlinked historical copies cannot prove a distinct call by a new row ID.
  return getPlayIdentityKey(source, WORKFLOW_CALL_FIELDS, { normalizeCase: true }) !==
    getPlayIdentityKey(answer, WORKFLOW_CALL_FIELDS, { normalizeCase: true });
}

function constraintAnswerIndex(list) {
  const index = new Map();
  for (const play of list) {
    for (const key of constraintAnswerKeys(play)) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(play);
    }
  }
  return index;
}

function matchingConstraintAnswers(index, source, term) {
  return (index.get(playConceptKey(term)) || []).filter((answer) => distinctConstraintCalls(source, answer));
}

// Edit this list to teach the app more mirror vocabulary. Matching is
// case-insensitive and whole-word; capitalization style of the source word is
// preserved (Rt -> Lt, RT -> LT, rip -> liz).
const PLAY_MIRROR_WORD_PAIRS = Object.freeze([
  Object.freeze(["Rip", "Liz"]),
  Object.freeze(["Rex", "Lex"]),
  Object.freeze(["Ray", "Lou"]),
  Object.freeze(["Right", "Left"]),
  Object.freeze(["Rt", "Lt"]),
  Object.freeze(["Rgt", "Lft"]),
]);

// Text fields mirrored when a coach asks for an opposite draft.
const _PB_REL_MIRROR_FIELDS = Object.freeze([
  "formation", "formTag1", "formTag2", "shift", "motion", "back", "protection",
  "lineCall", "play", "playTag1", "playTag2", "basePlay", "oneWord", "preferredHash",
]);
// Fields copied unchanged. Media, ids, notes, and relations are never copied.
const _PB_REL_COPY_FIELDS = Object.freeze([
  "type", "personnel", "under", "preferredSituation", "preferredDown",
  "preferredDistance", "preferredFieldPosition", "tempo",
  "keyPlayer1", "keyPlayer2", "keyPlayer3",
  "keyPlayerName1", "keyPlayerName2", "keyPlayerName3",
  "keyPlayerRosterId1", "keyPlayerRosterId2", "keyPlayerRosterId3",
]);
const _PB_REL_SEARCH_FIELDS = Object.freeze([
  "personnel", "formation", "formTag1", "formTag2", "shift", "motion", "back",
  "play", "playTag1", "playTag2", "oneWord", "basePlay",
]);
// The create form mirrors the full play editor so a new same-as or opposite
// play is not a stub. Sections and field types come from _EDITOR_SECTIONS.
function _pbRelCreateSections() {
  if (typeof _EDITOR_SECTIONS === "undefined" || !Array.isArray(_EDITOR_SECTIONS)) return [];
  return _EDITOR_SECTIONS.map((section) => ({ title: section.title, fields: section.fields }));
}

function _pbRelCreateFieldKeys() {
  return _pbRelCreateSections().flatMap((section) => section.fields.map((field) => field.key));
}

// ── Mirror vocabulary ────────────────────────────────────────────────────

function _pbRelMirrorMap() {
  const map = new Map();
  PLAY_MIRROR_WORD_PAIRS.forEach((pair) => {
    const [a, b] = Array.isArray(pair) ? pair : [];
    if (!a || !b) return;
    if (!map.has(String(a).toLowerCase())) map.set(String(a).toLowerCase(), String(b));
    if (!map.has(String(b).toLowerCase())) map.set(String(b).toLowerCase(), String(a));
  });
  return map;
}

function _pbRelMatchCase(source, target) {
  const hasLetters = source.toLowerCase() !== source.toUpperCase();
  if (hasLetters && source.length > 1 && source === source.toUpperCase()) return target.toUpperCase();
  if (source === source.toLowerCase()) return target.toLowerCase();
  if (source.slice(1) === source.slice(1).toLowerCase()) {
    return target.charAt(0).toUpperCase() + target.slice(1);
  }
  return target;
}

function mirrorPlayText(text) {
  const source = text == null ? "" : String(text);
  if (!source) return "";
  const map = _pbRelMirrorMap();
  if (!map.size) return source;
  const words = [...map.keys()]
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const pattern = new RegExp(`(^|[^A-Za-z0-9])(${words})(?=[^A-Za-z0-9]|$)`, "gi");
  return source.replace(pattern, (match, lead, word) =>
    lead + _pbRelMatchCase(word, map.get(word.toLowerCase())),
  );
}

function _pbRelDraftFrom(play, mirror) {
  const draft = {};
  if (!play || typeof play !== "object") return draft;
  _PB_REL_COPY_FIELDS.forEach((key) => {
    const value = play[key];
    if (value != null && String(value).trim() !== "") draft[key] = value;
  });
  _PB_REL_MIRROR_FIELDS.forEach((key) => {
    const value = play[key];
    if (value == null || String(value).trim() === "") return;
    draft[key] = mirror ? mirrorPlayText(value) : value;
  });
  return draft;
}

function suggestOppositeDraft(play) {
  return _pbRelDraftFrom(play, true);
}

// ── Reading relations ────────────────────────────────────────────────────

function _pbRelId(play) {
  return play && typeof play === "object" && play.id != null ? String(play.id).trim() : "";
}

function _pbRelList() {
  return typeof plays !== "undefined" && Array.isArray(plays) ? plays : [];
}

function _pbRelIndex(list) {
  const index = new Map();
  list.forEach((play) => {
    const id = _pbRelId(play);
    if (id && !index.has(id)) index.set(id, play);
  });
  return index;
}

function _pbRelIsPlay(play) {
  return Boolean(play && typeof play === "object" && !play.isSeparator && !play._blank);
}

// Script, wristband, and game-plan entries are copies; resolve them back to
// the playbook record that owns the relations.
function _pbRelResolveRecord(play, list, index) {
  if (!_pbRelIsPlay(play)) return null;
  const direct = _pbRelId(play);
  if (direct && index.get(direct) === play) return play;
  const sourceId = typeof getStablePlaySourceId === "function" ? getStablePlaySourceId(play) : direct;
  if (sourceId && list === _pbRelList()) return resolveWorkflowPlay(play);
  const isolated = play.seasonMediaIsolated === true;
  const sourceMatch = sourceId ? index.get(sourceId) : null;
  if (sourceMatch && (sourceMatch.seasonMediaIsolated === true) === isolated) return sourceMatch;
  return list.includes(play) ? play : null;
}

function _pbRelIdList(play) {
  if (!play || !Array.isArray(play.sameAsIds)) return [];
  return play.sameAsIds.map((id) => String(id == null ? "" : id).trim()).filter(Boolean);
}

function _pbRelAdjacency(list, index) {
  const adjacency = new Map();
  const add = (a, b) => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    adjacency.get(a).add(b);
  };
  list.forEach((play) => {
    const id = _pbRelId(play);
    if (!id || index.get(id) !== play) return;
    _pbRelIdList(play).forEach((other) => {
      if (other === id || !index.has(other)) return;
      add(id, other);
      add(other, id);
    });
  });
  return adjacency;
}

function _pbRelGroupIds(adjacency, startId, skipId = "") {
  const seen = new Set([startId]);
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift();
    (adjacency.get(id) || []).forEach((next) => {
      if (next === skipId || seen.has(next)) return;
      seen.add(next);
      queue.push(next);
    });
  }
  return seen;
}

function _pbRelOppositeOf(record, list, index) {
  const id = _pbRelId(record);
  const stored = record.oppositeId ? index.get(String(record.oppositeId).trim()) : null;
  if (stored && stored !== record) return stored;
  if (!id) return null;
  return list.find((play) => play !== record && play && String(play.oppositeId || "").trim() === id) || null;
}

function getPlayRelations(play) {
  const list = _pbRelList();
  const index = _pbRelIndex(list);
  const record = _pbRelResolveRecord(play, list, index);
  if (!record) return { opposite: null, sameAs: [], can: null };
  const id = _pbRelId(record);
  const group = _pbRelGroupIds(_pbRelAdjacency(list, index), id);
  const canTarget = record.canPlayId ? index.get(String(record.canPlayId).trim()) : null;
  return {
    opposite: _pbRelOppositeOf(record, list, index),
    can: canTarget && canTarget !== record ? canTarget : null,
    sameAs: list.filter((candidate) => {
      const candidateId = _pbRelId(candidate);
      return candidateId && candidateId !== id && group.has(candidateId) && index.get(candidateId) === candidate;
    }),
  };
}

// Read-only hint for a play with no opposite of its own: the opposite that its
// same-as group members share. Never stored, so the one-to-one opposite
// invariant is untouched. `conflict` is true when members disagree.
function getGroupOppositeHint(play) {
  const list = _pbRelList();
  const index = _pbRelIndex(list);
  const record = _pbRelResolveRecord(play, list, index);
  if (!record || getPlayRelations(record).opposite) return null;
  const id = _pbRelId(record);
  const group = _pbRelGroupIds(_pbRelAdjacency(list, index), id);
  const found = new Map();
  group.forEach((memberId) => {
    const member = index.get(memberId);
    if (!member || memberId === id) return;
    const opposite = _pbRelOppositeOf(member, list, index);
    const oppositeId = opposite ? _pbRelId(opposite) : "";
    if (oppositeId && oppositeId !== id && !group.has(oppositeId)) found.set(oppositeId, opposite);
  });
  const plays = [...found.values()];
  return plays.length ? { play: plays[0], conflict: plays.length > 1 } : null;
}

// ── Pure mutations (operate on a list; callers persist) ──────────────────

function _pbRelTouch(touched, play) {
  const id = _pbRelId(play);
  if (id) touched.add(id);
}

function _pbRelTidy(play) {
  if (Array.isArray(play.sameAsIds) && !play.sameAsIds.length) delete play.sameAsIds;
  if (!play.oppositeId) delete play.oppositeId;
}

function _pbRelRemoveSameAsEdge(a, b, touched) {
  let changed = false;
  [[a, b], [b, a]].forEach(([from, to]) => {
    const toId = _pbRelId(to);
    if (!Array.isArray(from.sameAsIds) || !from.sameAsIds.some((id) => String(id).trim() === toId)) return;
    from.sameAsIds = from.sameAsIds.filter((id) => String(id).trim() !== toId);
    _pbRelTidy(from);
    _pbRelTouch(touched, from);
    changed = true;
  });
  return changed;
}

function _pbRelSetOpposite(list, index, aId, bId, touched) {
  const a = index.get(aId);
  const b = index.get(bId);
  if (!a || !b || a === b) return false;
  if (a.oppositeId === bId && b.oppositeId === aId) return false;
  // One opposite per play: free any previous partners and stray back-references.
  list.forEach((play) => {
    if (play === a || play === b || !play) return;
    if (play.oppositeId === aId || play.oppositeId === bId) {
      delete play.oppositeId;
      _pbRelTouch(touched, play);
    }
  });
  a.oppositeId = bId;
  b.oppositeId = aId;
  _pbRelRemoveSameAsEdge(a, b, touched);
  _pbRelTouch(touched, a);
  _pbRelTouch(touched, b);
  return true;
}

function _pbRelClearOpposite(list, index, aId, touched) {
  const a = index.get(aId);
  if (!a) return false;
  let changed = false;
  if (a.oppositeId) {
    delete a.oppositeId;
    changed = true;
  }
  list.forEach((play) => {
    if (play && play !== a && play.oppositeId === aId) {
      delete play.oppositeId;
      _pbRelTouch(touched, play);
      changed = true;
    }
  });
  if (changed) _pbRelTouch(touched, a);
  return changed;
}

function _pbRelAddSameAs(index, aId, bId, touched) {
  const a = index.get(aId);
  const b = index.get(bId);
  if (!a || !b || a === b) return false;
  if (a.oppositeId === bId || b.oppositeId === aId) return false;
  let changed = false;
  [[a, bId], [b, aId]].forEach(([play, otherId]) => {
    const ids = _pbRelIdList(play);
    if (ids.includes(otherId)) return;
    play.sameAsIds = [...ids, otherId];
    _pbRelTouch(touched, play);
    changed = true;
  });
  return changed;
}

// Removing a link also detaches `b` from `a`'s group when the two are still
// connected through a third play, so the chip the coach removed stays removed.
function _pbRelRemoveSameAs(list, index, aId, bId, touched) {
  const a = index.get(aId);
  const b = index.get(bId);
  if (!a || !b || a === b) return false;
  let changed = _pbRelRemoveSameAsEdge(a, b, touched);
  const adjacency = _pbRelAdjacency(list, index);
  if (_pbRelGroupIds(adjacency, aId).has(bId)) {
    const aSide = _pbRelGroupIds(adjacency, aId, bId);
    [...(adjacency.get(bId) || [])].forEach((neighborId) => {
      if (!aSide.has(neighborId)) return;
      changed = _pbRelRemoveSameAsEdge(b, index.get(neighborId), touched) || changed;
    });
  }
  return changed;
}

// Removes references to plays that no longer exist, self references, and
// duplicates. Returns how many plays were repaired.
function pruneDanglingPlayRelations(list) {
  if (!Array.isArray(list)) return 0;
  const index = _pbRelIndex(list);
  let repaired = 0;
  list.forEach((play) => {
    if (!play || typeof play !== "object") return;
    const id = _pbRelId(play);
    let changed = false;
    if ("oppositeId" in play) {
      const target = String(play.oppositeId == null ? "" : play.oppositeId).trim();
      if (!target || target === id || !index.has(target)) {
        delete play.oppositeId;
        changed = true;
      }
    }
    if ("canPlayId" in play) {
      const target = String(play.canPlayId == null ? "" : play.canPlayId).trim();
      if (!target || target === id || !index.has(target)) {
        delete play.canPlayId;
        changed = true;
      }
    }
    if ("sameAsIds" in play) {
      const current = Array.isArray(play.sameAsIds) ? play.sameAsIds : [];
      const next = [...new Set(_pbRelIdList(play))].filter((other) => other !== id && index.has(other));
      if (!Array.isArray(play.sameAsIds) || next.length !== current.length) {
        if (next.length) play.sameAsIds = next;
        else delete play.sameAsIds;
        changed = true;
      }
    }
    if (changed) repaired += 1;
  });
  return repaired;
}

// Applies the relations a new play collected before it had an id.
function applyPendingPlayRelations(list, play, pending) {
  if (!Array.isArray(list) || !play || !pending) return false;
  const index = _pbRelIndex(list);
  const id = _pbRelId(play);
  if (!id || index.get(id) !== play) return false;
  const touched = new Set();
  let changed = false;
  if (pending.oppositeId && index.has(pending.oppositeId)) {
    changed = _pbRelSetOpposite(list, index, id, String(pending.oppositeId), touched) || changed;
  }
  (Array.isArray(pending.sameAsIds) ? pending.sameAsIds : []).forEach((otherId) => {
    changed = _pbRelAddSameAs(index, id, String(otherId), touched) || changed;
  });
  const canId = String(pending.canPlayId || "").trim();
  if (canId && canId !== id && index.has(canId) && play.canPlayId !== canId) {
    play.canPlayId = canId;
    touched.add(id);
    changed = true;
  }
  _pbRelStamp(index, touched, id);
  return changed;
}

function _pbRelStamp(index, touched, exceptId = "") {
  const now = Date.now();
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  touched.forEach((id) => {
    const play = index.get(id);
    if (!play || id === exceptId) return;
    play.updatedAt = now;
    if (user?.username) play._lastEditedBy = user.username;
  });
}

// ── Persistence ──────────────────────────────────────────────────────────

let _pbRelSaving = false;

async function _pbRelWrite(candidate, expectedJson, session, baseRefs) {
  try {
    if (await storageManager.setPlaybook(candidate, { expectedPlaybookJson: expectedJson }) !== true) return "failed";
  } catch (error) {
    if (error?.code === "BC_PLAYBOOK_WRITE_CONFLICT") return "conflict";
    console.error("Play relation save failed:", error);
    if (error?.code === "BC_TAB_LOCK_LOST") return "uncertain";
    return error?.code === "BC_PLAYBOOK_POST_SAVE_FAILED" ? "post-save-failed" : "failed";
  }
  try {
    if (JSON.stringify(plays) !== expectedJson || _pbPlaybookWriteSession() !== session ||
        plays.length !== baseRefs.length || plays.some((play, i) => play !== baseRefs[i])) return "local-changed";
    candidate.forEach((saved, i) => {
      if (i >= plays.length) plays.push(saved);
      else if (JSON.stringify(plays[i]) !== JSON.stringify(saved)) {
        Object.keys(plays[i]).forEach((key) => delete plays[i][key]);
        Object.assign(plays[i], saved);
      }
    });
  } catch (error) {
    console.error("Play relation save could not update the local view:", error);
    return "post-save-failed";
  }
  return "applied";
}

const _PB_REL_FAILURES = Object.freeze({
  conflict: "The playbook changed in another tab. The play link was not saved; review the current workspace before trying again.",
  "post-save-failed": "The play link was saved on this device, but follow-up processing failed. Keep this device and review the workspace.",
  uncertain: "The play link may have been saved after this tab lost its coordination lock, but may not be queued for team sync. Keep this device and review the playbook before retrying.",
  failed: "Could not confirm the play link was saved. Please try again.",
  "local-changed": "The play link was saved, but local playbook or session changes occurred during the save. Keep this device and review the workspace.",
});

// `mutate(candidate, index, touched)` edits a deep copy of the playbook and
// returns true when something changed. Resolves true when the change is
// persisted (or there was nothing to change).
async function _pbRelCommit(mutate) {
  if (typeof canEditUser === "function" && !canEditUser()) {
    showToast("Only coaches can link plays.", { type: "warning" });
    return false;
  }
  if (_pbRelSaving) {
    showToast("A play link is still saving. Please wait.", { type: "warning" });
    return false;
  }
  if (!Array.isArray(plays)) {
    showToast("The playbook is not loaded yet, so the link was not saved. Try again in a moment.", { type: "error", duration: 7000 });
    return false;
  }
  let expectedJson;
  let session;
  let candidate;
  let baseRefs;
  try {
    expectedJson = JSON.stringify(plays);
    session = _pbPlaybookWriteSession();
    candidate = JSON.parse(expectedJson);
    baseRefs = plays.slice();
  } catch (error) {
    console.error("Could not prepare play link:", error);
    showToast("Could not prepare the playbook for saving. Review it and try again.", { type: "error", duration: 7000 });
    return false;
  }
  const index = _pbRelIndex(candidate);
  const touched = new Set();
  if (!mutate(candidate, index, touched)) return true;
  _pbRelStamp(index, touched);

  _pbRelSaving = true;
  let result;
  try {
    result = await _pbRelWrite(candidate, expectedJson, session, baseRefs);
  } finally {
    _pbRelSaving = false;
  }
  if (result !== "applied") {
    showToast(_PB_REL_FAILURES[result] || _PB_REL_FAILURES.failed, { type: "error", duration: 10000 });
    return false;
  }
  try {
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof filterPlays === "function") filterPlays();
    document.dispatchEvent(new CustomEvent("bc:play-relations-changed", {
      detail: { before: expectedJson, after: JSON.stringify(plays) },
    }));
  } catch (error) {
    console.error("Play link was saved but the playbook could not refresh:", error);
    showToast("The play link was saved, but the playbook could not refresh. Review the workspace before continuing.", { type: "error", duration: 10000 });
    return false;
  }
  return true;
}

function _pbRelRecordsFor(list, index, playA, playB) {
  const a = _pbRelResolveRecord(playA, list, index);
  const b = _pbRelResolveRecord(playB, list, index);
  return { aId: _pbRelId(a), bId: _pbRelId(b), valid: Boolean(a && b && a !== b && _pbRelId(a) && _pbRelId(b)) };
}

async function linkPlayOpposite(playA, playB) {
  const live = _pbRelList();
  const { aId, bId, valid } = _pbRelRecordsFor(live, _pbRelIndex(live), playA, playB);
  if (!valid) return false;
  return _pbRelCommit((list, index, touched) => {
    _pbRelSetOpposite(list, index, aId, bId, touched);
    return touched.size > 0;
  });
}

async function unlinkPlayOpposite(play) {
  const live = _pbRelList();
  const record = _pbRelResolveRecord(play, live, _pbRelIndex(live));
  const id = _pbRelId(record);
  if (!id) return false;
  return _pbRelCommit((list, index, touched) => _pbRelClearOpposite(list, index, id, touched));
}

async function linkPlaySameAs(playA, playB) {
  const live = _pbRelList();
  const { aId, bId, valid } = _pbRelRecordsFor(live, _pbRelIndex(live), playA, playB);
  if (!valid) return false;
  const index = _pbRelIndex(live);
  if (index.get(aId)?.oppositeId === bId || index.get(bId)?.oppositeId === aId) {
    showToast("These plays are opposites. Unlink the opposite before marking them the same.", { type: "warning", duration: 5000 });
    return false;
  }
  return _pbRelCommit((list, idx, touched) => _pbRelAddSameAs(idx, aId, bId, touched));
}

async function unlinkPlaySameAs(playA, playB) {
  const live = _pbRelList();
  const { aId, bId, valid } = _pbRelRecordsFor(live, _pbRelIndex(live), playA, playB);
  if (!valid) return false;
  return _pbRelCommit((list, index, touched) => _pbRelRemoveSameAs(list, index, aId, bId, touched));
}

// "Can" is one-way: only the source play stores canPlayId, the target is untouched.
async function linkPlayCan(play, target) {
  const live = _pbRelList();
  const { aId, bId, valid } = _pbRelRecordsFor(live, _pbRelIndex(live), play, target);
  if (!valid) return false;
  return _pbRelCommit((list, index, touched) => {
    const source = index.get(aId);
    if (source.canPlayId === bId) return false;
    source.canPlayId = bId;
    _pbRelTouch(touched, source);
    return true;
  });
}

async function unlinkPlayCan(play) {
  const live = _pbRelList();
  const id = _pbRelId(_pbRelResolveRecord(play, live, _pbRelIndex(live)));
  if (!id) return false;
  return _pbRelCommit((list, index, touched) => {
    const source = index.get(id);
    if (!source || !source.canPlayId) return false;
    delete source.canPlayId;
    _pbRelTouch(touched, source);
    return true;
  });
}

// ── Search ───────────────────────────────────────────────────────────────

const _pbRelEntryCache = new WeakMap();

function _pbRelNorm(value) {
  return typeof normalizePlayCompareValue === "function"
    ? normalizePlayCompareValue(value, { spaced: true })
    : String(value == null ? "" : value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function _pbRelLabel(play) {
  const label = [play?.formation, play?.play].map((part) => String(part || "").trim()).filter(Boolean).join(" ");
  return label || String(play?.oneWord || play?.basePlay || "").trim() || "Untitled play";
}

function getPlayRelationLabel(play) {
  return _pbRelLabel(play);
}

// Shared 🗑️ line for a cell (wristband or call sheet) showing the linked Can play.
function renderPlayCanLine(play) {
  if (!play || typeof getPlayRelations !== "function") return "";
  let can = null;
  try {
    can = (getPlayRelations(play) || {}).can || null;
  } catch (error) {
    console.warn("Could not read Can play for a cell:", error);
  }
  if (!can) return "";
  const label = getPlayRelationLabel(can) || "Can";
  return `<span class="play-can-line" title="Can: ${escapeHtml(label)}">🗑️ ${escapeHtml(label)}</span>`;
}

function _pbRelEntry(play) {
  const raw = _PB_REL_SEARCH_FIELDS.map((key) => String(play[key] == null ? "" : play[key]).trim()).join("\u0001");
  const cached = _pbRelEntryCache.get(play);
  if (cached && cached.raw === raw) return cached;
  const label = _pbRelLabel(play);
  const hay = _pbRelNorm(raw.split("\u0001").join(" "));
  const entry = {
    raw,
    label,
    labelNorm: _pbRelNorm(label),
    playNorm: _pbRelNorm(play.play),
    oneWordNorm: _pbRelNorm(play.oneWord),
    hay,
    tokens: [...new Set(hay.split(" ").filter(Boolean))],
    playTokens: new Set(_pbRelNorm(play.play).split(" ").filter(Boolean)),
  };
  _pbRelEntryCache.set(play, entry);
  return entry;
}

function _pbRelWithinEdits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (current[j] < rowMin) rowMin = current[j];
    }
    if (rowMin > max) return false;
    previous = current;
  }
  return previous[b.length] <= max;
}

function _pbRelIsSubsequence(needle, haystack) {
  let at = 0;
  for (let i = 0; i < haystack.length && at < needle.length; i += 1) {
    if (haystack[i] === needle[at]) at += 1;
  }
  return at === needle.length;
}

// 0 = no match; larger is better.
function _pbRelTokenScore(queryToken, entry) {
  let best = 0;
  const tolerance = queryToken.length >= 7 ? 2 : queryToken.length >= 4 ? 1 : 0;
  for (const token of entry.tokens) {
    if (token === queryToken) return 4;
    if (token.startsWith(queryToken)) best = Math.max(best, 3);
    else if (queryToken.length >= 2 && token.includes(queryToken)) best = Math.max(best, 2);
    else if (queryToken.length >= 3 && _pbRelIsSubsequence(queryToken, token)) best = Math.max(best, 1.2);
    else if (tolerance && _pbRelWithinEdits(queryToken, token, tolerance)) best = Math.max(best, 1);
  }
  return best;
}

function _pbRelScoreQuery(query, queryTokens, entry) {
  if (!query) return 1;
  if (query === entry.labelNorm || query === entry.playNorm || (entry.oneWordNorm && query === entry.oneWordNorm)) return 1000;
  if (entry.labelNorm.startsWith(query) || (entry.playNorm && entry.playNorm.startsWith(query))) return 800;
  const scores = queryTokens.map((token) => _pbRelTokenScore(token, entry));
  if (scores.some((score) => score === 0)) {
    return entry.hay.includes(query) ? 450 : 0;
  }
  if (scores.every((score) => score >= 3)) {
    const inName = queryTokens.filter((token) => [...entry.playTokens].some((word) => word.startsWith(token))).length;
    return 600 + (10 * inName) / queryTokens.length;
  }
  if (entry.hay.includes(query)) return 450;
  return 150 + (scores.reduce((sum, score) => sum + score, 0) / scores.length) * 20;
}

function _pbRelOverlap(tokensA, tokensB) {
  const a = new Set(tokensA);
  const b = new Set(tokensB);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  a.forEach((token) => { if (b.has(token)) shared += 1; });
  return shared / (a.size + b.size - shared);
}

function searchPlaysForRelation(query, options = {}) {
  const { excludePlay = null, kind = "opposite", limit = 12 } = options || {};
  const list = _pbRelList();
  const index = _pbRelIndex(list);
  const excludeRecord = _pbRelResolveRecord(excludePlay, list, index);
  const excludeId = _pbRelId(excludeRecord);
  const relations = excludeRecord ? getPlayRelations(excludeRecord) : { opposite: null, sameAs: [] };
  const linkedSameAs = new Set(relations.sameAs);
  const normalizedQuery = _pbRelNorm(query);
  const queryTokens = normalizedQuery ? normalizedQuery.split(" ").filter(Boolean) : [];

  let mirrorLabel = "";
  let mirrorTokens = [];
  let sourceTokens = [];
  let sourcePlayTokens = [];
  if (excludePlay && typeof excludePlay === "object") {
    const sourceEntry = _pbRelEntry(excludePlay);
    sourceTokens = sourceEntry.tokens;
    sourcePlayTokens = [...sourceEntry.playTokens];
    mirrorLabel = _pbRelNorm(mirrorPlayText(sourceEntry.label));
    mirrorTokens = _pbRelNorm(mirrorPlayText(sourceEntry.raw.split("\u0001").join(" "))).split(" ").filter(Boolean);
  }

  const scored = [];
  list.forEach((candidate) => {
    if (!_pbRelIsPlay(candidate) || candidate === excludeRecord || candidate === excludePlay) return;
    const id = _pbRelId(candidate);
    if (excludeId && id === excludeId) return;
    if (kind === "opposite") {
      const currentPartner = relations.opposite === candidate;
      if (!currentPartner && candidate.oppositeId && String(candidate.oppositeId).trim() !== excludeId) return;
    } else if (kind === "sameAs" && (linkedSameAs.has(candidate) || (relations.opposite && relations.opposite === candidate))) {
      return;
    }
    const entry = _pbRelEntry(candidate);
    let score = _pbRelScoreQuery(normalizedQuery, queryTokens, entry);
    if (score <= 0) return;
    if (kind === "opposite" && mirrorLabel) {
      if (entry.labelNorm === mirrorLabel) score += 2000;
      score += _pbRelOverlap(mirrorTokens, entry.tokens) * 500;
    } else if (kind === "sameAs" && sourceTokens.length) {
      score += _pbRelOverlap(sourcePlayTokens, [...entry.playTokens]) * 200;
    }
    score -= Math.min(entry.labelNorm.length, 60) * 0.1;
    scored.push({ candidate, score, label: entry.label });
  });

  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  const max = Math.max(1, Number.parseInt(limit, 10) || 12);
  return scored.slice(0, max).map((item) => item.candidate);
}

// ── Picker ───────────────────────────────────────────────────────────────

let _pbRelPicker = null;

function _pbRelMeta(play) {
  return [play.type, play.personnel].map((part) => String(part || "").trim()).filter(Boolean).join(" · ");
}

function _pbRelDetail(play) {
  return [play.shift, play.motion, play.back, play.playTag1, play.playTag2, play.formTag1, play.formTag2]
    .map((part) => String(part || "").trim()).filter(Boolean).join(" · ");
}

function _pbRelPickerNode(selector) {
  return _pbRelPicker?.overlay?.querySelector(selector) || null;
}

function _pbRelCurrentLinks() {
  const picker = _pbRelPicker;
  if (!picker || picker.deferLink) return [];
  const relations = getPlayRelations(picker.play);
  if (picker.kind === "opposite") return relations.opposite ? [relations.opposite] : [];
  if (picker.kind === "can") return relations.can ? [relations.can] : [];
  return relations.sameAs;
}

function _pbRelRenderCurrent() {
  const host = _pbRelPickerNode("#playRelationCurrent");
  if (!host) return;
  const picker = _pbRelPicker;
  const links = _pbRelCurrentLinks();
  if (picker.deferLink || !links.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  const title = picker.kind === "opposite" ? "Current opposite" : "Currently the same as";
  host.innerHTML = `<div class="pb-rel-current-title">${escapeHtml(title)}</div>` + links.map((play) => `
    <div class="pb-rel-current-row">
      <span class="pb-rel-current-label">${escapeHtml(_pbRelLabel(play))}<span class="pb-rel-current-meta">${escapeHtml(_pbRelMeta(play))}</span></span>
      <button type="button" class="btn btn-sm btn-secondary pb-rel-unlink" data-action="unlinkPlayRelationOption" data-arg="${escapeAttr(_pbRelId(play))}" aria-label="Unlink ${escapeAttr(_pbRelLabel(play))}">Unlink</button>
    </div>`).join("");
}

function _pbRelRenderResults() {
  const picker = _pbRelPicker;
  const results = _pbRelPickerNode("#playRelationResults");
  const input = _pbRelPickerNode("#playRelationSearch");
  const count = _pbRelPickerNode("#playRelationCount");
  if (!picker || !results || !input) return;
  const list = searchPlaysForRelation(input.value, { excludePlay: picker.play, kind: picker.kind, limit: 12 });
  picker.results = list;
  picker.activeIdx = list.length ? Math.min(Math.max(picker.activeIdx, 0), list.length - 1) : -1;
  const partner = picker.deferLink ? null : getPlayRelations(picker.play).opposite;
  if (count) {
    count.textContent = list.length
      ? `${list.length} suggested ${list.length === 1 ? "play" : "plays"}`
      : "No matching plays";
  }
  if (!list.length) {
    results.innerHTML = `<div class="pb-rel-empty">No plays match. Try fewer words, or create the play below.</div>`;
    input.removeAttribute("aria-activedescendant");
    return;
  }
  results.innerHTML = list.map((play, i) => {
    const detail = _pbRelDetail(play);
    const isCurrent = picker.kind === "opposite" && partner === play;
    return `<button type="button" role="option" id="playRelationOption${i}" class="pb-rel-result${i === picker.activeIdx ? " is-active" : ""}"
      aria-selected="${i === picker.activeIdx ? "true" : "false"}" tabindex="-1" data-action="pickPlayRelationOption" data-arg="${escapeAttr(_pbRelId(play))}">
      <span class="pb-rel-result-main">${escapeHtml(_pbRelLabel(play))}${isCurrent ? ' <span class="pb-rel-badge">Current</span>' : ""}</span>
      <span class="pb-rel-result-meta">${escapeHtml(_pbRelMeta(play))}</span>
      ${detail ? `<span class="pb-rel-result-detail">${escapeHtml(detail)}</span>` : ""}
    </button>`;
  }).join("");
  _pbRelSyncActive();
}

function _pbRelSyncActive() {
  const picker = _pbRelPicker;
  const input = _pbRelPickerNode("#playRelationSearch");
  if (!picker || !input) return;
  const options = picker.overlay.querySelectorAll(".pb-rel-result");
  options.forEach((option, i) => {
    const active = i === picker.activeIdx;
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-selected", active ? "true" : "false");
    if (!active) return;
    input.setAttribute("aria-activedescendant", option.id);
    // Scroll the results list itself; scrollIntoView would walk every ancestor.
    const box = option.parentElement;
    if (option.offsetTop < box.scrollTop) box.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = option.offsetTop + option.offsetHeight - box.clientHeight;
    }
  });
}

function filterPlayRelationPicker() {
  if (!_pbRelPicker || _pbRelPicker.mode !== "search") return;
  _pbRelPicker.activeIdx = 0;
  _pbRelRenderResults();
}

function _pbRelBuildPicker() {
  const picker = _pbRelPicker;
  const isOpposite = picker.kind === "opposite";
  const isCan = picker.kind === "can";
  const title = isOpposite ? "Find opposite" : isCan ? "Find can play" : "Add same-as play";
  const intro = isOpposite
    ? "The opposite is the mirror image of this play (Rip ↔ Liz, Rt ↔ Lt). Linking is reciprocal."
    : isCan
      ? "A can is the bad-situation call to fall back on when this play is a poor fit. Linking is one-way."
      : "A same-as play is a different call for what you consider the same play. Linking is reciprocal.";
  const base = picker.play;
  const overlay = document.createElement("div");
  overlay.id = "playRelationPickerOverlay";
  overlay.className = "custom-modal-overlay visible pb-rel-overlay";
  overlay.dataset.action = "closePlayRelationPickerOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-rel-modal" role="dialog" aria-modal="true" aria-labelledby="playRelationTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">${isOpposite ? "↔" : isCan ? "🗑️" : "＝"}</span>
        <h3 class="custom-modal-title" id="playRelationTitle">${escapeHtml(title)}</h3>
        <button type="button" class="modal-close pb-rel-close" aria-label="Close" data-action="closePlayRelationPicker">×</button>
      </div>
      <div class="custom-modal-body pb-rel-body">
        <div class="pb-rel-context">
          <span class="pb-rel-context-label">For play</span>
          <span class="pb-rel-context-call">${escapeHtml(_pbRelLabel(base))}</span>
          <span class="pb-rel-context-meta">${escapeHtml([_pbRelMeta(base), _pbRelDetail(base)].filter(Boolean).join(" · "))}</span>
        </div>
        <p class="pb-rel-intro">${escapeHtml(intro)}</p>
        <div class="pb-rel-current" id="playRelationCurrent" hidden></div>
        <div id="playRelationSearchPane" class="pb-rel-pane">
          <label class="pb-rel-search-label" for="playRelationSearch">Search plays</label>
          <input id="playRelationSearch" class="pb-rel-search" type="search" autocomplete="off" autocapitalize="off" spellcheck="false"
            role="combobox" aria-expanded="true" aria-controls="playRelationResults" aria-autocomplete="list"
            placeholder="Formation, play, motion, tag…" data-oninput="filterPlayRelationPicker" />
          <div class="pb-rel-count" id="playRelationCount" aria-live="polite"></div>
          <div class="pb-rel-results" id="playRelationResults" role="listbox" aria-label="Matching plays"></div>
          ${picker.deferLink
    ? `<p class="pb-rel-hint">To create a brand-new ${isOpposite ? "opposite" : "same-as"} play, save this play first and use “Save &amp; add ${isOpposite ? "opposite" : "same-as"}”.</p>`
    : `<button type="button" class="pb-rel-create-row" data-action="startPlayRelationCreate">
            <span class="pb-rel-create-main">➕ Create new play…</span>
            <span class="pb-rel-create-sub" id="playRelationCreateSub"></span>
          </button>`}
        </div>
        <form id="playRelationCreatePane" class="pb-rel-pane pb-rel-create-pane" hidden novalidate></form>
      </div>
      <div class="custom-modal-actions" id="playRelationActions">
        <button type="button" class="btn" data-action="closePlayRelationPicker">Cancel</button>
      </div>
    </div>`;
  return overlay;
}

function _pbRelFinish(value) {
  const picker = _pbRelPicker;
  if (!picker) return;
  _pbRelPicker = null;
  if (typeof closeLayer === "function") closeLayer("playRelationPickerOverlay");
  picker.overlay.classList.remove("visible");
  picker.overlay.remove();
  picker.resolve(value || null);
}

function closePlayRelationPicker() {
  if (_pbRelPicker?.busy) return;
  _pbRelFinish(null);
}

function _pbRelSetBusy(busy) {
  const picker = _pbRelPicker;
  if (!picker) return;
  picker.busy = busy;
  const modal = picker.overlay.querySelector(".pb-rel-modal");
  if (modal) modal.inert = busy;
  picker.overlay.setAttribute("aria-busy", busy ? "true" : "false");
}

function _pbRelLinkMessage(other) {
  const kind = _pbRelPicker?.kind;
  const label = kind === "opposite" ? "↔ Opposite" : kind === "can" ? "🗑️ Can" : "＝ Same as";
  return `${label}: ${_pbRelLabel(other)}`;
}

async function pickPlayRelationOption(playId) {
  const picker = _pbRelPicker;
  if (!picker || picker.busy) return;
  const other = _pbRelList().find((play) => _pbRelId(play) === String(playId || "").trim());
  if (!other) {
    showToast("That play is no longer in the playbook.", { type: "warning" });
    _pbRelRenderResults();
    return;
  }
  if (picker.deferLink) {
    _pbRelFinish(other);
    return;
  }
  _pbRelSetBusy(true);
  let linked = false;
  try {
    linked = picker.kind === "opposite"
      ? await linkPlayOpposite(picker.play, other)
      : picker.kind === "can"
        ? await linkPlayCan(picker.play, other)
        : await linkPlaySameAs(picker.play, other);
  } finally {
    if (_pbRelPicker === picker) _pbRelSetBusy(false);
  }
  if (!linked || _pbRelPicker !== picker) return;
  showToast(_pbRelLinkMessage(other), { type: "success", duration: 2200 });
  _pbRelFinish(other);
}

async function unlinkPlayRelationOption(playId) {
  const picker = _pbRelPicker;
  if (!picker || picker.busy || picker.deferLink) return;
  const other = _pbRelList().find((play) => _pbRelId(play) === String(playId || "").trim());
  if (!other) return;
  _pbRelSetBusy(true);
  let done = false;
  try {
    done = picker.kind === "opposite"
      ? await unlinkPlayOpposite(picker.play)
      : picker.kind === "can"
        ? await unlinkPlayCan(picker.play)
        : await unlinkPlaySameAs(picker.play, other);
  } finally {
    if (_pbRelPicker === picker) _pbRelSetBusy(false);
  }
  if (!done || _pbRelPicker !== picker) return;
  showToast(`Unlinked ${_pbRelLabel(other)}`, { duration: 2000 });
  _pbRelRenderCurrent();
  _pbRelRenderResults();
}

function _pbRelCreateFieldMarkup(field, draft) {
  const id = `playRelationField-${field.key}`;
  const value = String(draft[field.key] || "");
  const required = field.key === "play";
  let control;
  if (field.type === "select") {
    const options = field.optionsFn ? field.optionsFn() : field.options || [];
    const list = [...new Set(["", ...options, value])];
    control = `<select id="${id}" data-rel-field="${field.key}">${list.map((option) =>
      `<option value="${escapeAttr(option)}"${option === value ? " selected" : ""}>${escapeHtml(option || "—")}</option>`).join("")}</select>`;
  } else if (field.type === "textarea") {
    control = `<textarea id="${id}" data-rel-field="${field.key}" rows="2">${escapeHtml(value)}</textarea>`;
  } else {
    control = `<input type="text" id="${id}" data-rel-field="${field.key}" value="${escapeAttr(value)}" autocomplete="off"${required ? ' aria-required="true"' : ""} />`;
  }
  return `<div class="pb-rel-field${field.wide ? " pb-rel-field-wide" : ""}">
          <label for="${id}">${escapeHtml(field.label)}${required ? " *" : ""}</label>${control}</div>`;
}

// Exact duplicate: every editor field matches (case-insensitive). Unlike
// playsMatch, a same-as that only changes motion, shift, or back is allowed.
function _pbRelFindExactDuplicate(newPlay) {
  const keys = _pbRelCreateFieldKeys();
  const norm = (value) => String(value ?? "").trim().toLowerCase();
  return _pbRelList().find((play) => _pbRelIsPlay(play)
    && keys.every((key) => norm(play[key]) === norm(newPlay[key]))) || null;
}

function startPlayRelationCreate() {
  const picker = _pbRelPicker;
  if (!picker || picker.busy || picker.deferLink) return;
  const form = _pbRelPickerNode("#playRelationCreatePane");
  const actions = _pbRelPickerNode("#playRelationActions");
  if (!form || !actions) return;
  const draft = picker.draft;
  const isOpposite = picker.kind === "opposite";
  picker.mode = "create";
  const heading = _pbRelPickerNode("#playRelationTitle");
  if (heading) heading.textContent = isOpposite ? "Create opposite" : "Create same-as play";
  _pbRelPickerNode("#playRelationSearchPane").hidden = true;
  const current = _pbRelCurrentLinks();
  const replaces = isOpposite && current.length
    ? `<p class="pb-rel-hint pb-rel-warning">This replaces the current opposite (${escapeHtml(_pbRelLabel(current[0]))}); that play will no longer be linked.</p>`
    : "";
  form.hidden = false;
  form.innerHTML = `
    <p class="pb-rel-intro">${isOpposite
    ? "Pre-filled as the mirror image of this play. Adjust anything, then create."
    : "Pre-filled as a copy of this play. Change the formation, motion, shift, or play so the call is different."}</p>
    ${replaces}
    ${_pbRelCreateSections().map((section) => `
    <fieldset class="pb-rel-form-section">
      <legend>${escapeHtml(section.title)}</legend>
      <div class="pb-rel-form-grid">${section.fields.map((field) => _pbRelCreateFieldMarkup(field, draft)).join("")}</div>
    </fieldset>`).join("")}
    <p class="pb-rel-hint">The diagram can be added later in the play editor.</p>`;
  actions.innerHTML = `
    <button type="button" class="btn btn-primary pb-rel-submit" data-action="submitPlayRelationCreate">Create &amp; link</button>
    <button type="button" class="btn" data-action="cancelPlayRelationCreate">Back</button>`;
  const first = form.querySelector('[data-rel-field="play"]');
  if (first) first.focus();
}

function cancelPlayRelationCreate() {
  const picker = _pbRelPicker;
  if (!picker || picker.busy) return;
  picker.mode = "search";
  const heading = _pbRelPickerNode("#playRelationTitle");
  if (heading) heading.textContent = picker.kind === "opposite" ? "Find opposite" : "Add same-as play";
  const form = _pbRelPickerNode("#playRelationCreatePane");
  const actions = _pbRelPickerNode("#playRelationActions");
  if (form) {
    form.hidden = true;
    form.innerHTML = "";
  }
  if (actions) {
    actions.innerHTML = `<button type="button" class="btn" data-action="closePlayRelationPicker">Cancel</button>`;
  }
  _pbRelPickerNode("#playRelationSearchPane").hidden = false;
  _pbRelPickerNode("#playRelationSearch")?.focus();
}

function _pbRelBlankPlay() {
  const blank = {};
  if (typeof _EDITOR_SECTIONS !== "undefined" && Array.isArray(_EDITOR_SECTIONS)) {
    _EDITOR_SECTIONS.forEach((section) => section.fields.forEach((field) => { blank[field.key] = ""; }));
  }
  return blank;
}

async function submitPlayRelationCreate() {
  const picker = _pbRelPicker;
  if (!picker || picker.busy || picker.mode !== "create" || picker.deferLink) return;
  const form = _pbRelPickerNode("#playRelationCreatePane");
  if (!form) return;
  const values = {};
  form.querySelectorAll("[data-rel-field]").forEach((el) => {
    values[el.dataset.relField] = String(el.value || "").trim();
  });
  if (!values.play) {
    showToast("Play name is required", { type: "error", duration: 3000 });
    form.querySelector('[data-rel-field="play"]')?.focus();
    return;
  }
  const newPlay = { ..._pbRelBlankPlay(), ...picker.draft, ...values };
  const baseRecord = _pbRelResolveRecord(picker.play, _pbRelList(), _pbRelIndex(_pbRelList()));
  if (!baseRecord) {
    showToast("This play is no longer in the playbook.", { type: "warning" });
    return;
  }
  const same = _pbRelFindExactDuplicate(newPlay);
  if (same) {
    showToast(`“${_pbRelLabel(same)}” is already in the playbook. Pick it from the list instead.`, { type: "warning", duration: 6000 });
    return;
  }
  ensurePlaybookPlayIds([newPlay]);
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  if (user?.username) {
    newPlay._createdBy = user.username;
    newPlay._lastEditedBy = user.username;
  }
  const baseId = _pbRelId(baseRecord);
  const newId = _pbRelId(newPlay);
  _pbRelSetBusy(true);
  let created = false;
  try {
    created = await _pbRelCommit((list, index, touched) => {
      if (!index.has(baseId)) return false;
      list.push(newPlay);
      index.set(newId, newPlay);
      _pbRelTouch(touched, newPlay);
      if (picker.kind === "opposite") _pbRelSetOpposite(list, index, baseId, newId, touched);
      else if (picker.kind === "can") {
        const source = index.get(baseId);
        source.canPlayId = newId;
        _pbRelTouch(touched, source);
      } else _pbRelAddSameAs(index, baseId, newId, touched);
      return true;
    });
  } finally {
    if (_pbRelPicker === picker) _pbRelSetBusy(false);
  }
  if (!created || _pbRelPicker !== picker) return;
  const live = _pbRelList().find((play) => _pbRelId(play) === newId) || null;
  if (!live) {
    showToast("The base play is no longer in the playbook. Nothing was created.", { type: "warning" });
    return;
  }
  // The quick form only collects the essentials; offer the full editor for
  // formation tags, key players, matchups and the rest.
  showToast(`➕ Created and linked: ${_pbRelLabel(newPlay)}`, {
    type: "success",
    duration: 7000,
    ...(picker.offerCreateDetails ? {
      actionLabel: "Add details",
      action: () => openPlayEditorForPlay(live),
    } : {}),
  });
  _pbRelFinish(live);
}

function _pbRelPickerKeydown(event) {
  const picker = _pbRelPicker;
  if (!picker || picker.busy) return;
  if (picker.mode === "create") {
    if (event.key === "Enter" && event.target?.matches?.("input[data-rel-field]")) {
      event.preventDefault();
      submitPlayRelationCreate();
    }
    return;
  }
  if (event.target?.id !== "playRelationSearch") return;
  const count = picker.results.length;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!count) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    picker.activeIdx = (picker.activeIdx + step + count) % count;
    _pbRelSyncActive();
  } else if (event.key === "Enter") {
    event.preventDefault();
    const target = picker.results[picker.activeIdx];
    if (target) pickPlayRelationOption(_pbRelId(target));
  }
}

// Opens the shared "find / link / create" picker. Resolves with the other
// play, or null when cancelled. Unless `options.deferLink` is set the picker
// performs the link itself. Options:
//   deferLink  – play is an unsaved draft; return the pick without linking
//   startMode  – "create" opens straight into the create-new form
//   offerCreateDetails – whether to offer the editor in the creation toast
async function pickPlayRelation(play, kind, options = {}) {
  if (kind !== "opposite" && kind !== "sameAs" && kind !== "can") return null;
  const opts = options || {};
  if (typeof canEditUser === "function" && !canEditUser()) {
    showToast("Only coaches can link plays.", { type: "warning" });
    return null;
  }
  if (!play || typeof play !== "object") return null;
  const list = _pbRelList();
  if (!opts.deferLink && !Array.isArray(plays)) {
    showToast("The playbook is not loaded yet. Try again in a moment.", { type: "warning" });
    return null;
  }
  const record = opts.deferLink ? null : _pbRelResolveRecord(play, list, _pbRelIndex(list));
  if (!opts.deferLink && !record) {
    showToast("This play is not in the playbook yet. Save it first.", { type: "warning" });
    return null;
  }
  if (_pbRelPicker) _pbRelFinish(null);
  const base = record || play;
  return new Promise((resolve) => {
    _pbRelPicker = {
      play: base,
      kind,
      deferLink: Boolean(opts.deferLink),
      resolve,
      results: [],
      activeIdx: 0,
      mode: "search",
      busy: false,
      offerCreateDetails: opts.offerCreateDetails !== false,
      draft: kind === "opposite" ? suggestOppositeDraft(base) : _pbRelDraftFrom(base, false),
      overlay: null,
    };
    const overlay = _pbRelBuildPicker();
    _pbRelPicker.overlay = overlay;
    document.body.appendChild(overlay);
    overlay.addEventListener("keydown", _pbRelPickerKeydown);
    const input = overlay.querySelector("#playRelationSearch");
    const sub = overlay.querySelector("#playRelationCreateSub");
    if (sub) {
      sub.textContent = kind === "opposite"
        ? `Starts as: ${_pbRelLabel(_pbRelPicker.draft)}`
        : "Starts as a copy of this play";
    }
    input.value = kind === "opposite" ? _pbRelLabel(_pbRelPicker.draft) : "";
    _pbRelRenderCurrent();
    _pbRelRenderResults();
    if (typeof openLayer === "function") {
      openLayer(overlay, {
        id: "playRelationPickerOverlay",
        scrollElement: overlay.querySelector(".pb-rel-body") || overlay,
        blocking: true,
        // Nests above the editor or wristband popup that launched it.
        exclusive: false,
        initialFocus: input,
        onEscape: () => closePlayRelationPicker(),
      });
    } else {
      input.focus();
    }
    input.select();
    if (opts.startMode === "create" && !_pbRelPicker.deferLink) startPlayRelationCreate();
  });
}

// ── Playbook indicators ──────────────────────────────────────────────────

// One pass over the playbook for every play's relations, so a table render
// does not rebuild the relation graph once per row. Keyed by play id.
// Players and study-portal coaches must never learn the name of a play that is
// hidden from them through a relation badge.
function _pbRelVisibleToViewer(play) {
  const restricted = typeof _isPlayerPlaybookViewer === "function" && _isPlayerPlaybookViewer();
  return !restricted || typeof isPlayHiddenFromPlayers !== "function" || !isPlayHiddenFromPlayers(play);
}

// ── CSV round trip ───────────────────────────────────────────────────────
// Relations are exported as readable play references ("personnel | formation |
// play") because internal ids mean nothing outside the app. On import they are
// matched within the imported file; a reference that matches no play or more
// than one play is skipped and counted, never guessed.

const PB_REL_CSV_SEPARATOR = " ; ";

function playRelationCsvSignature(play) {
  return [play?.personnel, play?.formation, play?.play].map((value) => String(value || "").trim()).join(" | ");
}

function getPlayRelationCsvColumns(list = _pbRelList()) {
  const summaries = buildPlayRelationSummaries(list);
  const columns = new Map();
  summaries.forEach((summary, id) => {
    columns.set(id, {
      opposite: summary.opposite ? playRelationCsvSignature(summary.opposite) : "",
      sameAs: summary.sameAs.map(playRelationCsvSignature).join(PB_REL_CSV_SEPARATOR),
    });
  });
  return columns;
}

function applyCsvPlayRelations(imported) {
  const list = Array.isArray(imported) ? imported : [];
  const bySignature = new Map();
  list.forEach((play) => {
    const key = playRelationCsvSignature(play).toLowerCase();
    bySignature.set(key, [...(bySignature.get(key) || []), play]);
  });
  const index = _pbRelIndex(list);
  const touched = new Set();
  const outcome = { linked: 0, unresolved: 0 };
  const resolve = (source, text) => {
    const matches = bySignature.get(String(text || "").trim().toLowerCase()) || [];
    if (matches.length === 1 && matches[0] !== source && _pbRelId(matches[0])) return _pbRelId(matches[0]);
    outcome.unresolved += 1;
    return "";
  };
  list.forEach((play) => {
    const opposite = String(play.csvOpposite || "").trim();
    const sameAs = String(play.csvSameAs || "").split(PB_REL_CSV_SEPARATOR.trim()).map((text) => text.trim()).filter(Boolean);
    const id = _pbRelId(play);
    if (id && opposite) {
      const otherId = resolve(play, opposite);
      if (otherId && _pbRelSetOpposite(list, index, id, otherId, touched)) outcome.linked += 1;
    }
    sameAs.forEach((text) => {
      const otherId = resolve(play, text);
      if (id && otherId && _pbRelAddSameAs(index, id, otherId, touched)) outcome.linked += 1;
    });
  });
  list.forEach((play) => {
    delete play.csvOpposite;
    delete play.csvSameAs;
  });
  return outcome;
}

function buildPlayRelationSummaries(list = _pbRelList()) {
  const summaries = new Map();
  const index = _pbRelIndex(list);
  const adjacency = _pbRelAdjacency(list, index);
  // One reverse lookup instead of a scan of the playbook per play.
  const oppositeOwners = new Map();
  list.forEach((play) => {
    const target = play && play.oppositeId != null ? String(play.oppositeId).trim() : "";
    if (target && !oppositeOwners.has(target)) oppositeOwners.set(target, play);
  });
  list.forEach((play) => {
    const id = _pbRelId(play);
    if (!id || index.get(id) !== play) return;
    const stored = play.oppositeId ? index.get(String(play.oppositeId).trim()) : null;
    let opposite = stored && stored !== play ? stored : oppositeOwners.get(id) || null;
    if (opposite === play) opposite = null;
    if (opposite && !_pbRelVisibleToViewer(opposite)) opposite = null;
    const hasSameAs = adjacency.has(id);
    const sameAs = hasSameAs
      ? [..._pbRelGroupIds(adjacency, id)].filter((otherId) => otherId !== id)
        .map((otherId) => index.get(otherId)).filter((other) => other && _pbRelVisibleToViewer(other))
      : [];
    if (!opposite && !sameAs.length) return;
    summaries.set(id, { opposite, sameAs });
  });
  return summaries;
}

function renderPlayRelationBadge(summaries, play, idx) {
  const summary = summaries && play ? summaries.get(_pbRelId(play)) : null;
  if (!summary) return "";
  const parts = [];
  const labels = [];
  if (summary.opposite) {
    const label = _pbRelLabel(summary.opposite);
    parts.push(`<span class="pb-rel-mark pb-rel-mark--opposite" aria-hidden="true">⇄</span>`);
    labels.push(`Opposite: ${label}`);
  }
  if (summary.sameAs.length) {
    parts.push(`<span class="pb-rel-mark pb-rel-mark--same" aria-hidden="true">＝${summary.sameAs.length > 1 ? summary.sameAs.length : ""}</span>`);
    labels.push(`Same as ${summary.sameAs.length} other play${summary.sameAs.length === 1 ? "" : "s"}: ${summary.sameAs.slice(0, 3).map(_pbRelLabel).join(", ")}${summary.sameAs.length > 3 ? "…" : ""}`);
  }
  const text = labels.join(" · ");
  return `<button type="button" class="pb-rel-badge" data-action="showPlayRelations" data-idx="${idx}" data-arg="${idx}" title="${escapeHtml(text)}" aria-label="${escapeHtml(`Related plays. ${text}. Open details.`)}">${parts.join("")}</button>`;
}

// Opens the plain-language list of a play's relatives, with a way into the editor.
async function showPlayRelations(idx) {
  const index = parseInt(idx, 10);
  const play = Array.isArray(filteredPlays) ? filteredPlays[index] : null;
  if (!play) return;
  const found = getPlayRelations(play);
  const relations = {
    opposite: found.opposite && _pbRelVisibleToViewer(found.opposite) ? found.opposite : null,
    sameAs: found.sameAs.filter(_pbRelVisibleToViewer),
  };
  const lines = [escapeHtml(_pbRelLabel(play))];
  const groupHint = !relations.opposite ? getGroupOppositeHint(play) : null;
  lines.push(relations.opposite
    ? `Opposite: ${escapeHtml(_pbRelLabel(relations.opposite))}`
    : groupHint && !groupHint.conflict && _pbRelVisibleToViewer(groupHint.play)
      ? `Opposite: none (via same-as group: ${escapeHtml(_pbRelLabel(groupHint.play))})`
      : groupHint?.conflict
        ? "Opposite: none (same-as group has different opposites)"
        : "Opposite: none");
  lines.push(relations.sameAs.length
    ? `Same as:\n${relations.sameAs.map((other) => `• ${escapeHtml(_pbRelLabel(other))}`).join("\n")}`
    : "Same as: none");
  const canEdit = typeof openPlayEditor === "function" &&
    (typeof isAdminUser === "function" ? isAdminUser() : false);
  const choice = await showChoice(lines.join("\n"), {
    title: "Related plays",
    icon: "⇄",
    option1: canEdit ? "Edit relations" : "OK",
    option2: "Close",
  });
  if (choice === "option1" && canEdit) openPlayEditor(index);
}
