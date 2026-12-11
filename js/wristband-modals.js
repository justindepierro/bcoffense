function showWbShortcutHelp({ returnFocus } = {}) {
  const overlay = setWristbandOverlayVisibility("wbHelpOverlay", true, {
    visibilityClass: "show",
    openClass: true,
  });
  if (!overlay) return;
  openLayer(overlay, {
    initialFocus: overlay.querySelector(".modal-close"),
    returnFocus,
    scrollElement: overlay.querySelector(".modal-content"),
    onEscape: closeWbHelpOverlay,
  });
}

function closeWbHelpOverlay() {
  setWristbandOverlayVisibility("wbHelpOverlay", false, {
    visibilityClass: "show",
    openClass: true,
  });
  closeLayer("wbHelpOverlay");
}

// Alias — overlay-close dispatcher strips "Overlay" suffix before calling
function closeWbHelp() {
  closeWbHelpOverlay();
}

function openWbFindReplaceModal({ returnFocus } = {}) {
  const overlay = document.getElementById("wbFindReplaceOverlay");
  if (!overlay) return;
  const findInput = document.getElementById("wbFindPlayInput");
  findInput.value = "";
  document.getElementById("wbReplacePlayInput").value = "";
  setWristbandOverlayVisibility(overlay, true, { visibilityClass: "show", openClass: true });
  openLayer(overlay, {
    initialFocus: findInput,
    returnFocus,
    scrollElement: overlay.querySelector(".modal-content"),
    onEscape: closeWbFindReplaceModal,
  });
}

function closeWbFindReplaceModal() {
  setWristbandOverlayVisibility("wbFindReplaceOverlay", false, {
    visibilityClass: "show",
    openClass: true,
  });
  closeLayer("wbFindReplaceOverlay");
}

async function executeWbFindReplace() {
  const findInput = document.getElementById("wbFindPlayInput");
  const replaceInput = document.getElementById("wbReplacePlayInput");
  const findStr = findInput.value.trim();
  const replaceStr = replaceInput.value.trim();

  if (!findStr) {
    showToast("Enter a play name to find");
    return;
  }
  if (!replaceStr) {
    showToast("Enter a replacement play name");
    return;
  }

  const escapedFind = findStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escapedFind, "gi");
  const cellsPerCard = getActiveWristbandCellCount();
  const changes = [];
  let matched = false;

  wristbandCards.forEach(({ data }, cardIdx) => {
    data.slice(0, cellsPerCard).forEach((play, cellIdx) => {
      if (typeof play?.play !== "string") return;
      const oldName = play.play;
      const newName = oldName.replace(pattern, () => {
        matched = true;
        return replaceStr;
      });
      if (newName !== oldName) changes.push({ cardIdx, cellIdx, play, oldName, newName });
    });
  });

  if (changes.length === 0) {
    showToast(matched ? "Matching plays already use that text" : `No plays found matching "${findStr}"`);
    return;
  }

  const count = changes.length;
  const ok = await showConfirm(
    `Replace ${count} play${count === 1 ? "" : "s"} containing "${escapeHtml(findStr)}" with "${escapeHtml(replaceStr)}"?`,
    {
      title: "Find & Replace",
      icon: "🔍",
      confirmText: "Replace All",
      danger: false,
      returnFocus: document.querySelector('#wbFindReplaceOverlay [data-action="executeWbFindReplace"]'),
    },
  );

  if (!ok) return;

  if (getActiveWristbandCellCount() !== cellsPerCard || changes.some(({ cardIdx, cellIdx, play, oldName }) =>
    wristbandCards[cardIdx]?.data[cellIdx] !== play || play.play !== oldName,
  )) {
    showToast("The wristband changed. Review the calls and try again.", { type: "warning" });
    return;
  }

  mutateWristbandState(() => {
    changes.forEach(({ cardIdx, cellIdx, play, newName }) => {
      const updated = safeDeepClone(play);
      updated.play = newName;
      wristbandCards[cardIdx].data[cellIdx] = updated;
    });
  }, { renderPlays: true });
  closeWbFindReplaceModal();
  showToast(`✅ Replaced ${count} play${count === 1 ? "" : "s"}`);
}
