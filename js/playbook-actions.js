async function addPlayFromPlaybook(index) {
  const play = filteredPlays[index];
  if (!play) return;
  const originalIndex = plays.indexOf(play);
  if (originalIndex >= 0) {
    await addToScript(originalIndex);
  }
}

function isPlayHiddenFromPlayers(play) {
  if (!play) return false;
  return play.playerHidden === true || play.hiddenFromPlayers === true;
}

let _pbPlayerVisibilitySaving = false;

async function togglePlayPlayerVisibility(filteredIdx) {
  if (_pbPlayerVisibilitySaving) {
    showToast("A player visibility change is still saving. Please wait.", { type: "warning" });
    return false;
  }
  const index = Number.parseInt(filteredIdx, 10);
  const play =
    Number.isInteger(index) && Array.isArray(filteredPlays)
      ? filteredPlays[index]
      : null;
  if (!play) return false;
  if (typeof canEditUser === "function" && !canEditUser()) {
    showToast("Only coaches can change player visibility.", { type: "warning" });
    return false;
  }

  const masterIdx = Array.isArray(plays) ? plays.indexOf(play) : -1;
  if (masterIdx < 0) {
    showToast("This play is no longer in the current playbook. Refresh the list and try again.", { type: "error", duration: 7000 });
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
    console.error("Could not prepare player visibility change:", error);
    showToast("Could not prepare player visibility for saving. Review the playbook and try again.", { type: "error", duration: 7000 });
    return false;
  }
  const target = candidate[masterIdx];
  const nextHidden = !isPlayHiddenFromPlayers(target);
  target.playerHidden = nextHidden;
  if ("hiddenFromPlayers" in target) delete target.hiddenFromPlayers;
  target.updatedAt = Date.now();
  if (typeof getCurrentAuthUser === "function") {
    const user = getCurrentAuthUser();
    if (user?.username) target._lastEditedBy = user.username;
  }

  _pbPlayerVisibilitySaving = true;
  let result;
  try {
    result = await _pbCommitGuardedPlaybook(candidate, expectedJson, session, baseRefs);
  } finally {
    _pbPlayerVisibilitySaving = false;
  }
  if (result === "conflict") {
    showToast("The playbook changed in another tab. Player visibility was not changed; review the current workspace before trying again.", { type: "error", duration: 10000 });
    return false;
  }
  if (result === "post-save-failed") {
    showToast("Player visibility was saved on this device, but follow-up processing failed. Keep this device and review the workspace.", { type: "error", duration: 10000 });
    return false;
  }
  if (result === "uncertain") {
    showToast("Player visibility may have been saved after this tab lost its coordination lock, but may not be queued for team sync. Keep this device and review the playbook before retrying.", { type: "error", persistent: true });
    return false;
  }
  if (result === "failed") {
    showToast("Could not confirm player visibility was saved. Please try again.", { type: "error", duration: 7000 });
    return false;
  }
  if (result === "local-changed") {
    showToast("Player visibility was saved, but local playbook or session changes occurred during the save. Keep this device and review the workspace.", { type: "warning", duration: 10000 });
    return false;
  }
  try {
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof filterPlays === "function") filterPlays();
    else if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
  } catch (error) {
    console.error("Player visibility was saved but the playbook could not refresh:", error);
    showToast("Player visibility was saved, but the playbook could not refresh. Review the workspace before continuing.", { type: "error", duration: 10000 });
    return false;
  }
  showToast(
    nextHidden
      ? "Hidden from player playbook."
      : "Visible in player playbook.",
    { duration: 2200 },
  );
  return true;
}
