/* =========================================================================
   Clean up Responsibilities
   Cycle plays one at a time, read the full call and diagram, and write the
   responsibility for every roster position. Rules can be inherited from a
   related play (opposite, same-as, or the same call name). Saves go through
   the same guarded playbook write as the other cleanup tools.
   ========================================================================= */

const RC_OVERLAY_ID = "playbookRespCleanupOverlay";
const RC_LAYER_ID = "playbook-responsibilities-cleanup";
const RC_INHERIT_LIMIT = 12;

let _rcQueue = [];
let _rcIndex = 0;
let _rcScope = "filtered"; // "filtered" | "all"
let _rcFilteredSnapshot = [];
let _rcBaseline = null; // saved responsibility text for the current play
let _rcRenderedPlay = null;
let _rcSaving = false;
let _rcHasPendingPlaybookRender = false;
let _rcInheritOpen = false;
let _rcInheritQuery = "";
let _rcInheritResults = [];
let _rcDiagramToken = 0;

function _rcNorm(value) {
  return String(value ?? "").trim().toLowerCase();
}

function _rcRuleText(play) {
  const out = {};
  for (const pos of RESP_POSITIONS) out[pos.key] = String(play?.[pos.key] ?? "").trim();
  return out;
}

function _rcFilledCount(play) {
  return RESP_POSITIONS.filter((pos) => String(play?.[pos.key] ?? "").trim()).length;
}

function _rcCurrentPlay() {
  return _rcQueue[_rcIndex] || null;
}

function _rcCollectDraft() {
  const overlay = document.getElementById(RC_OVERLAY_ID);
  const out = {};
  for (const pos of RESP_POSITIONS) {
    const el = overlay?.querySelector(`[data-rc-pos="${pos.key}"]`);
    out[pos.key] = el ? el.value.trim() : (_rcBaseline?.[pos.key] ?? "");
  }
  return out;
}

function _rcIsDirty() {
  if (!_rcBaseline || _rcRenderedPlay !== _rcCurrentPlay()) return false;
  const draft = _rcCollectDraft();
  return RESP_POSITIONS.some((pos) => draft[pos.key] !== _rcBaseline[pos.key]);
}

function _rcUpdateStatus() {
  const overlay = document.getElementById(RC_OVERLAY_ID);
  if (!overlay) return;
  const dirty = _rcIsDirty();
  const saveBtn = overlay.querySelector("#rcSaveBtn");
  if (saveBtn) saveBtn.disabled = !dirty || _rcSaving;
  const status = overlay.querySelector("#rcStatus");
  if (status) {
    status.textContent = _rcSaving ? "Saving responsibilities…" : dirty ? "Unsaved changes" : "All changes saved";
  }
  const filled = overlay.querySelector("#rcFilled");
  if (filled) {
    const draft = _rcCollectDraft();
    const count = RESP_POSITIONS.filter((pos) => draft[pos.key]).length;
    filled.textContent = `${count}/${RESP_POSITIONS.length} positions filled`;
  }
}

function _rcInheritCandidates(play, query) {
  const rel = getPlayRelations(play);
  const related = new Map();
  if (rel.opposite) related.set(rel.opposite, "Opposite");
  for (const same of rel.sameAs || []) {
    if (!related.has(same)) related.set(same, "Same as");
  }
  const callKey = _rcNorm(play?.play);
  const out = [];
  for (const candidate of plays) {
    if (candidate === play) continue;
    let score = _scoreRuleInheritanceCandidate(candidate, query);
    if (score < 0) continue;
    const tags = [];
    if (related.has(candidate)) {
      score += 200;
      tags.push(related.get(candidate));
    }
    if (callKey && _rcNorm(candidate.play) === callKey) {
      score += 120;
      tags.push("Same name");
    }
    out.push({ play: candidate, score, tags });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, RC_INHERIT_LIMIT);
}

function _rcRenderInheritResults() {
  const el = document.getElementById("rcInheritResults");
  if (!el) return;
  _rcInheritResults = _rcInheritCandidates(_rcCurrentPlay(), _rcInheritQuery);
  if (!_rcInheritResults.length) {
    el.innerHTML = `<p class="rc-empty">No plays with responsibilities match.</p>`;
    return;
  }
  el.innerHTML = _rcInheritResults
    .map(
      (entry, i) => `
        <button type="button" class="rc-inherit-item" data-action="rcApplyInherit" data-arg="${i}">
          <span class="rc-inherit-call">${getFullCall(entry.play, { showLineCall: true })}</span>
          ${entry.tags.map((tag) => `<span class="rc-inherit-tag">${escapeHtml(tag)}</span>`).join("")}
        </button>`,
    )
    .join("");
}

function _rcRenderDiagram(play) {
  const token = ++_rcDiagramToken;
  const holder = document.getElementById("rcDiagram");
  if (!holder) return;
  const show = (url) => {
    if (token !== _rcDiagramToken) return;
    holder.innerHTML = url
      ? `<img src="${escapeHtml(url)}" alt="Diagram for ${escapeHtml(play.play || "this play")}">`
      : `<div class="rc-diagram-empty">No diagram on file</div>`;
  };
  const url = typeof window.getPlayImageUrl === "function" ? window.getPlayImageUrl(play) : null;
  if (url) {
    show(url);
    return;
  }
  if (typeof window.hasPlayImage !== "function" || !window.hasPlayImage(play) || typeof window.ensurePlayImageUrl !== "function") {
    show(null);
    return;
  }
  holder.innerHTML = `<div class="rc-diagram-empty">Loading diagram…</div>`;
  Promise.resolve(window.ensurePlayImageUrl(play))
    .then((loaded) => show(typeof loaded === "string" && loaded ? loaded : null))
    .catch((error) => {
      console.warn("Responsibilities cleanup could not load the diagram:", error);
      show(null);
    });
}

function _rcRender() {
  const body = document.getElementById("rcBody");
  if (!body) return;
  const play = _rcCurrentPlay();
  if (!play) {
    body.innerHTML = `<p class="rc-empty">No plays in this scope.</p>`;
    return;
  }
  const values = _rcRenderedPlay === play && _rcBaseline ? _rcCollectDraft() : _rcBaseline;
  _rcRenderedPlay = play;
  const legacy = LEGACY_RESP_POSITIONS.map((pos) => ({ ...pos, text: String(play[pos.key] ?? "").trim() })).filter((pos) => pos.text);
  const isFirst = _rcIndex <= 0;
  const isLast = _rcIndex >= _rcQueue.length - 1;
  body.innerHTML = `
    <div class="rc-call">${getFullCall(play, { showLineCall: true })}</div>
    <div class="rc-meta">
      <span>Play ${_rcIndex + 1} of ${_rcQueue.length}</span>
      <span id="rcFilled">${RESP_POSITIONS.filter((pos) => values[pos.key]).length}/${RESP_POSITIONS.length} positions filled</span>
    </div>
    <div class="rc-layout">
      <div class="rc-diagram-wrap" aria-label="Play diagram">
        <div class="rc-diagram" id="rcDiagram"></div>
      </div>
      <div class="rc-positions">
        ${RESP_POSITIONS.map(
          (pos) => `
          <label class="rc-pos">
            <span class="rc-pos-label">${escapeHtml(pos.label)}</span>
            <textarea rows="2" data-rc-pos="${pos.key}" placeholder="Responsibility">${escapeHtml(values[pos.key])}</textarea>
          </label>`,
        ).join("")}
      </div>
    </div>
    ${
      legacy.length
        ? `<div class="rc-legacy"><strong>Retired columns (not shown on presentation):</strong>${legacy
            .map((pos) => ` <span>${escapeHtml(pos.label)}: ${escapeHtml(pos.text)}</span>`)
            .join("")}</div>`
        : ""
    }
    <div class="rc-inherit">
      <button type="button" class="btn btn-sm" data-action="rcToggleInherit" aria-expanded="${_rcInheritOpen}">
        ${_rcInheritOpen ? "Hide inherit" : "Inherit rules from another play"}
      </button>
      ${
        _rcInheritOpen
          ? `<div class="rc-inherit-panel">
              <input type="search" id="rcInheritSearch" value="${escapeHtml(_rcInheritQuery)}" placeholder="Search call, formation, tag…" autocomplete="off">
              <p class="rc-inherit-hint">Copies the source play’s filled positions into your draft. The draft saves when you select Save, move to another play, or change scope. You can discard it when closing.</p>
              <div id="rcInheritResults" class="rc-inherit-results"></div>
            </div>`
          : ""
      }
    </div>
    <div class="rc-footer">
      <div class="rc-nav">
        <button type="button" class="btn btn-sm" data-action="rcPrev" ${isFirst ? "disabled" : ""}>← Prev</button>
        <button type="button" class="btn btn-sm" data-action="rcNextUnfilled">Next unfilled</button>
        <button type="button" class="btn btn-sm" data-action="rcNext" ${isLast ? "disabled" : ""}>Next →</button>
      </div>
      <div class="rc-save">
        <span id="rcStatus" class="rc-status" role="status" tabindex="-1"></span>
        <button type="button" class="btn btn-sm btn-primary" id="rcSaveBtn" data-action="rcSaveDraft">Save</button>
      </div>
    </div>`;
  if (_rcInheritOpen) _rcRenderInheritResults();
  _rcRenderDiagram(play);
  _rcUpdateStatus();
}

function _rcLoadCurrent() {
  const play = _rcCurrentPlay();
  _rcBaseline = play ? _rcRuleText(play) : null;
  _rcRenderedPlay = null;
  _rcRender();
}

function _rcScopeQueue() {
  return _rcScope === "all" ? plays.slice() : _rcFilteredSnapshot.slice();
}

function _rcPrepareWrite(play) {
  const idx = plays.indexOf(play);
  if (idx < 0) {
    showToast("This play is no longer in the playbook.", { type: "error" });
    return null;
  }
  try {
    const expectedJson = JSON.stringify(plays);
    return {
      idx,
      expectedJson,
      candidate: JSON.parse(expectedJson),
      session: _pbPlaybookWriteSession(),
      baseRefs: plays.slice(),
    };
  } catch (error) {
    console.error("Could not prepare responsibility changes:", error);
    showToast("Could not prepare responsibility changes. Review the playbook and try again.", { type: "error", duration: 7000 });
    return null;
  }
}

async function _rcSaveCurrent() {
  if (_rcSaving) return false;
  const play = _rcCurrentPlay();
  if (!play || !_rcIsDirty()) return true;
  const prep = _rcPrepareWrite(play);
  if (!prep) return false;

  const draft = _rcCollectDraft();
  const target = prep.candidate[prep.idx];
  for (const pos of RESP_POSITIONS) {
    if (draft[pos.key]) target[pos.key] = draft[pos.key];
    else delete target[pos.key];
  }

  const messages = {
    conflict: "The playbook changed in another tab. Responsibilities were not saved; review the workspace before trying again.",
    "post-save-failed": "Responsibilities were saved on this device, but follow-up processing failed. Keep this device and review the workspace.",
    uncertain: "Responsibilities may have been saved after this tab lost its coordination lock. Keep this device and review the playbook before retrying.",
    failed: "Could not confirm responsibilities were saved. Please try again.",
    "local-changed": "Responsibilities were saved, but other playbook changes happened during the save. Keep this device and review the workspace.",
  };

  const overlay = document.getElementById(RC_OVERLAY_ID);
  const enabledControls = overlay?.querySelectorAll("button:enabled, input:enabled, select:enabled, textarea:enabled") || [];
  const status = overlay?.querySelector("#rcStatus");
  const priorFocus = document.activeElement;
  _rcSaving = true;
  _rcUpdateStatus();
  if (overlay?.contains(priorFocus)) focusLayerElement(status);
  enabledControls.forEach((control) => { control.disabled = true; });

  try {
    const result = await _pbCommitGuardedPlaybook(prep.candidate, prep.expectedJson, prep.session, prep.baseRefs);
    if (result !== "applied") {
      showToast(messages[result] || "Responsibilities were not saved.", {
        type: "error",
        duration: 10000,
        persistent: result === "uncertain",
      });
      return false;
    }
    _rcBaseline = _rcRuleText(play);
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    _rcHasPendingPlaybookRender = true;
    return true;
  } finally {
    _rcSaving = false;
    enabledControls.forEach((control) => {
      if (control.dataset.authDisabled !== "true") control.disabled = false;
    });
    _rcUpdateStatus();
    if (document.activeElement === status && isLayerFocusCandidate(priorFocus, overlay, { allowProgrammatic: true })) {
      focusLayerElement(priorFocus);
    }
  }
}

async function _rcGoTo(nextIndex) {
  if (_rcSaving || nextIndex < 0 || nextIndex >= _rcQueue.length) return;
  if (_rcIsDirty() && !(await _rcSaveCurrent())) return;
  _rcIndex = nextIndex;
  _rcLoadCurrent();
}

function rcPrev() {
  return _rcGoTo(_rcIndex - 1);
}

function rcNext() {
  return _rcGoTo(_rcIndex + 1);
}

function rcNextUnfilled() {
  const total = _rcQueue.length;
  if (!total) return;
  for (let step = 1; step < total; step++) {
    const i = (_rcIndex + step) % total;
    if (!_rcFilledCount(_rcQueue[i])) return _rcGoTo(i);
  }
  if (_rcFilledCount(_rcCollectDraft())) {
    showToast("Every play in this scope has responsibilities.", { type: "success" });
  } else {
    showToast("This is the only unfilled play in this scope.", { type: "info" });
  }
  return undefined;
}

async function rcSaveDraft() {
  if (await _rcSaveCurrent()) showToast("Responsibilities saved", { type: "success" });
}

function rcInputChanged() {
  _rcUpdateStatus();
}

function rcToggleInherit() {
  _rcInheritOpen = !_rcInheritOpen;
  _rcRender();
}

function rcInheritSearch(value) {
  _rcInheritQuery = String(value ?? "");
  _rcRenderInheritResults();
}

async function rcApplyInherit(arg) {
  const entry = _rcInheritResults[Number(arg)];
  const overlay = document.getElementById(RC_OVERLAY_ID);
  if (!entry || !overlay) return;
  const source = _rcInheritSource(entry.play);
  const withText = RESP_POSITIONS.filter((pos) => source[pos.key]);
  if (!withText.length) {
    showToast("That play has no responsibilities to inherit.", { type: "warning" });
    return;
  }
  // Inherited text overwrites the draft for each position it covers.
  for (const pos of withText) {
    const el = overlay.querySelector(`[data-rc-pos="${pos.key}"]`);
    if (el) el.value = source[pos.key];
  }
  _rcUpdateStatus();
  showToast(`Inherited ${withText.length} position${withText.length === 1 ? "" : "s"}. Press Save to keep.`, { type: "info" });
}

/** Rule text a play offers for inheritance. T responsibilities feed F when F is empty. */
function _rcInheritSource(play) {
  const source = { ..._rcRuleText(play) };
  if (!source.respF && source.respT) source.respF = source.respT;
  return source;
}

async function setPlaybookResponsibilitiesCleanupScope(value) {
  if (_rcSaving) return;
  if (_rcIsDirty() && !(await _rcSaveCurrent())) {
    const scope = document.getElementById("rcScope");
    if (scope) scope.value = _rcScope;
    return;
  }
  _rcScope = value === "all" ? "all" : "filtered";
  _rcQueue = _rcScopeQueue();
  _rcIndex = 0;
  _rcLoadCurrent();
}

function openPlaybookResponsibilitiesCleanup() {
  if (_rcSaving) {
    showToast("Responsibility changes are still saving. Please wait.", { type: "warning" });
    return;
  }
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }
  _rcFilteredSnapshot = Array.isArray(filteredPlays) ? [...filteredPlays] : [];
  _rcScope = "filtered";
  _rcQueue = _rcScopeQueue();
  _rcIndex = 0;
  _rcInheritOpen = false;
  _rcInheritQuery = "";
  _rcHasPendingPlaybookRender = false;

  _pbDiscardReportOverlay(RC_OVERLAY_ID, RC_LAYER_ID);
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay visible";
  overlay.id = RC_OVERLAY_ID;
  overlay.innerHTML = `
    <div class="custom-modal rc-modal" role="dialog" aria-modal="true" aria-labelledby="rcTitle" style="max-width:1040px;width:96vw;">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">🧹</span>
        <h3 class="custom-modal-title" id="rcTitle">Clean up Responsibilities</h3>
        <label class="rc-scope">
          <span class="sr-only">Scope</span>
          <select id="rcScope">
            <option value="filtered">Filtered plays</option>
            <option value="all">All plays</option>
          </select>
        </label>
        <button type="button" class="btn btn-icon modal-close ml-auto" aria-label="Close" data-action="closePlaybookResponsibilitiesCleanup">×</button>
      </div>
      <div class="custom-modal-body rc-body" id="rcBody"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener("input", (e) => {
    if (e.target.id === "rcInheritSearch") rcInheritSearch(e.target.value);
    else if (e.target.matches("[data-rc-pos]")) rcInputChanged();
  });
  overlay.querySelector("#rcScope")?.addEventListener("change", (e) => {
    setPlaybookResponsibilitiesCleanupScope(e.target.value);
  });
  _rcLoadCurrent();
  _pbOpenReportLayer(overlay, {
    layerId: RC_LAYER_ID,
    scrollElement: overlay.querySelector(".rc-body"),
    initialFocus: overlay.querySelector(".modal-close"),
    onEscape: () => closePlaybookResponsibilitiesCleanup(),
  });
}

async function closePlaybookResponsibilitiesCleanup() {
  if (_rcSaving) {
    showToast("Responsibility changes are still saving. Please wait.", { type: "warning" });
    return;
  }
  const overlay = document.getElementById(RC_OVERLAY_ID);
  if (!overlay) return;
  if (_rcIsDirty()) {
    const choice = await showChoice("This play has unsaved responsibilities.", {
      title: "Unsaved responsibilities",
      option1: "Save",
      option2: "Discard",
    });
    if (choice === "option1") {
      if (!(await _rcSaveCurrent())) return;
    } else if (choice !== "option2") {
      return;
    }
  }
  _pbCloseReportLayer(overlay, RC_LAYER_ID, { returnFocus: true });
  _rcQueue = [];
  _rcBaseline = null;
  _rcRenderedPlay = null;
  if (_rcHasPendingPlaybookRender) {
    _rcHasPendingPlaybookRender = false;
    if (typeof filterPlays === "function") filterPlays();
    if (typeof renderPlaybook === "function") renderPlaybook();
  }
}
