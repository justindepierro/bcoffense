function _renderPagination(totalPages, totalFiltered) {
  let pager = document.getElementById("pbPagination");
  const active = document.activeElement;
  const focusedAction = pager?.contains(active) ? active.dataset.action : "";
  if (totalFiltered <= PLAYS_PER_PAGE) {
    if (pager) pager.remove();
    if (focusedAction) focusLayerElement(document.getElementById("playbookContainer"));
    return;
  }
  if (!pager) {
    pager = document.createElement("div");
    pager.id = "pbPagination";
    pager.className = "pb-pagination";
    const container = document.getElementById("playbookContainer");
    if (container) container.appendChild(pager);
  }
  pager.innerHTML = `
    <button class="btn btn-sm" data-action="pbPagePrev" ${currentPage === 0 ? "disabled" : ""}>◀ Prev</button>
    <span class="pb-page-info">Page ${currentPage + 1} of ${totalPages}</span>
    <button class="btn btn-sm" data-action="pbPageNext" ${currentPage >= totalPages - 1 ? "disabled" : ""}>Next ▶</button>
  `;
  if (focusedAction) {
    const enabled = pager.querySelectorAll("button:not([disabled])");
    focusLayerElement([...enabled].find((button) => button.dataset.action === focusedAction) || enabled[0]);
  }
}

// Only explicit searches and page changes should return to the first
// result. Background media refreshes must leave the reader in place.
function revealPhonePlaybookResults() {
  const body = document.body;
  if (body.dataset.activeTab !== "playbook" || !body.classList.contains("shell-phone") ||
      !body.classList.contains("is-staff-mobile-shell") || !window.scrollY) return;
  requestAnimationFrame(() => {
    if (body.dataset.activeTab !== "playbook" || hasBlockingAppLayer()) return;
    const results = document.querySelector("#playbook .pb-meta-bar");
    if (results?.getBoundingClientRect().top < 0) {
      scrollElementWithinPanel(results, { block: "start", behavior: "auto" });
    }
  });
}

function pbPagePrev() {
  if (currentPage > 0) {
    currentPage--;
    selectedRowIndex = -1;
    requestRenderPlaybook();
    revealPhonePlaybookResults();
  }
}

function pbPageNext() {
  const totalPages = Math.ceil(filteredPlays.length / PLAYS_PER_PAGE);
  if (currentPage < totalPages - 1) {
    currentPage++;
    selectedRowIndex = -1;
    requestRenderPlaybook();
    revealPhonePlaybookResults();
  }
}

function getVisiblePlaybookSelectedIndex() {
  const start = currentPage * PLAYS_PER_PAGE;
  const end = Math.min(start + PLAYS_PER_PAGE, filteredPlays.length);
  return selectedRowIndex >= start && selectedRowIndex < end ? selectedRowIndex : -1;
}

function selectPlaybookRow(index) {
  index = parseInt(index, 10);
  if (!Number.isInteger(index)) return;
  const tbody = document.querySelector("#playbookTable tbody");
  const cards = document.querySelectorAll("#pbCards .pb-card.selected");
  if (!tbody) return;

  tbody.querySelectorAll("tr.selected").forEach((row) => {
    row.classList.remove("selected");
  });
  cards.forEach((card) => {
    card.classList.remove("selected");
    card.setAttribute("aria-pressed", "false");
  });

  const row = tbody.querySelector(`tr[data-idx="${index}"]`);
  if (row) {
    row.classList.add("selected");
  }

  const card = document.querySelector(`#pbCards .pb-card[data-idx="${index}"]`);
  if (card) {
    card.classList.add("selected");
    card.setAttribute("aria-pressed", "true");
  }

  selectedRowIndex = index;
  // Selecting a row is intentionally lightweight. Readiness has its own
  // explicit per-play button so a normal click/double-click never expands a
  // large panel above the table and steals the editor interaction.
  if (typeof closePlaybookReadinessPanel === "function") closePlaybookReadinessPanel();
}

async function copyPlayName(playName) {
  try {
    await navigator.clipboard.writeText(playName);
    showToast(`Copied: ${playName}`);
  } catch {
    showToast("Clipboard unavailable. Select the play name to copy it manually.", { type: "error" });
  }
}
