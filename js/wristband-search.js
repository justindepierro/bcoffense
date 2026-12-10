function openWbQuickSearch() {
  const opener = document.activeElement;
  let overlay = document.getElementById("wbQuickSearchOverlay");
  if (overlay?.classList.contains("visible")) return;
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "wbQuickSearchOverlay";
    overlay.className = "wb-quicksearch-overlay";
    overlay.dataset.action = "closeWbQuickSearchOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Wristband quick search");
    overlay.innerHTML = `
      <div class="wb-quicksearch-box">
        <div class="wb-quicksearch-controls">
          <input type="text" role="combobox" aria-label="Search plays" aria-autocomplete="list"
                 aria-expanded="false" aria-controls="wbQuickSearchResults"
                 class="wb-quicksearch-input" id="wbQuickSearchInput"
                 placeholder="Search plays…" autocomplete="off" />
          <button type="button" class="btn btn-sm" data-action="closeWbQuickSearch" aria-label="Close quick search">
            ${communicationIcon("x")}
          </button>
        </div>
        <div class="wb-quicksearch-empty" id="wbQuickSearchStatus" role="status"></div>
        <div class="wb-quicksearch-results" id="wbQuickSearchResults" role="listbox" aria-label="Matching plays" hidden></div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector("#wbQuickSearchInput");
    const results = overlay.querySelector("#wbQuickSearchResults");
    input.addEventListener("input", () => renderQuickSearchResults(input.value));
    results.addEventListener("click", (event) => {
      const item = event.target.closest(".wb-quicksearch-item[data-play-idx]");
      if (!item || !results.contains(item)) return;
      closeWbQuickSearch();
      addPlayToNextEmpty(Number(item.dataset.playIdx));
    });

    input.addEventListener("keydown", (event) => {
      const items = Array.from(results.querySelectorAll(".wb-quicksearch-item"));
      if (items.length === 0) return;
      const activeIndex = items.findIndex((item) => item.getAttribute("aria-selected") === "true");
      if (event.key === "Enter") {
        if (activeIndex < 0) return;
        event.preventDefault();
        items[activeIndex].click();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const nextIndex = event.key === "ArrowDown"
        ? Math.min(activeIndex + 1, items.length - 1)
        : Math.max(activeIndex - 1, 0);
      items.forEach((item, index) => item.setAttribute("aria-selected", String(index === nextIndex)));
      input.setAttribute("aria-activedescendant", items[nextIndex].id);
      scrollElementWithinPanel(items[nextIndex], { block: "nearest" });
    });
  }

  const input = overlay.querySelector("#wbQuickSearchInput");
  input.value = "";
  renderQuickSearchResults("");
  setWristbandOverlayVisibility(overlay, true, { visibilityClass: "visible", openClass: true });
  openLayer(overlay, {
    initialFocus: input,
    returnFocus: opener?.closest("#wristband") ? opener : document.getElementById("wbSearchPlay"),
    scrollElement: overlay.querySelector("#wbQuickSearchResults"),
    onEscape: closeWbQuickSearch,
  });
}

function closeWbQuickSearch() {
  const overlay = document.getElementById("wbQuickSearchOverlay");
  setWristbandOverlayVisibility(overlay, false, { visibilityClass: "visible", openClass: true });
  closeLayer(overlay);
}

function renderQuickSearchResults(query) {
  const input = document.getElementById("wbQuickSearchInput");
  const results = document.getElementById("wbQuickSearchResults");
  const status = document.getElementById("wbQuickSearchStatus");
  const search = query.trim().toLowerCase();
  const matches = [];
  if (search) {
    const filter = { type: "", search, selectedTempos: [], selectedPersonnel: [] };
    for (const [index, play] of plays.entries()) {
      const candidate = findWristbandPlayFilterMatch(play, filter, { searchMode: "quickCall" });
      if (candidate) matches.push({ play, candidate, index });
      if (matches.length === 20) break;
    }
  }

  input.removeAttribute("aria-activedescendant");
  input.setAttribute("aria-expanded", String(matches.length > 0));
  results.hidden = matches.length === 0;
  status.hidden = matches.length > 0;
  status.textContent = search ? "No plays found" : "Type to search your playbook";
  results.innerHTML = matches.map(({ play, candidate, index }) => `
    <div class="wb-quicksearch-item" id="wbQuickSearchOption${index}" data-play-idx="${index}" role="option" aria-selected="false">
      <span class="cell-play-option-type">${escapeHtml(play.type || "Play")}</span>
      ${escapeHtml(play.formation)} ${escapeHtml(play.protection)} ${escapeHtml(play.play)}
      ${play.lineCall ? `<span class="td-meta-inline">[${escapeHtml(play.lineCall)}]</span>` : ""}
      <span class="td-meta-inline">${escapeHtml(play.personnel || "")}</span>
      ${candidate.personnelVariantIsBase === false ? `<span class="td-meta-inline">Matches ${escapeHtml(candidate.personnel)} variant</span>` : ""}
    </div>
  `).join("");
}

function toggleWbFavorite(playIndex) {
  const key = getWbLibraryPlayKey(plays[playIndex]);
  if (!key) return;
  migrateWbLibraryReferences();
  const idx = wbFavorites.indexOf(key);
  const keepFocus = document.activeElement?.matches(".wb-pin-btn");
  if (idx >= 0) {
    wbFavorites.splice(idx, 1);
  } else {
    wbFavorites.push(key);
  }
  scheduleWristbandAutosave();
  storageManager.set(STORAGE_KEYS.WRISTBAND_FAVORITES, wbFavorites);
  renderWristbandPlays();
  if (keepFocus) {
    focusLayerElement(document.querySelector(`.wb-pin-btn[data-idx="${playIndex}"]`) ||
      document.querySelector('[data-wb-library-filter][aria-pressed="true"]'));
  }
}

async function smartFillBySituation({ returnFocus = document.activeElement } = {}) {
  const situations = [
    { label: "1st Down", value: "1" },
    { label: "2nd & Short", value: "2s" },
    { label: "2nd & Long", value: "2l" },
    { label: "3rd & Short", value: "3s" },
    { label: "3rd & Long", value: "3l" },
    { label: "Red Zone", value: "rz" },
    { label: "Goal Line", value: "gl" },
    { label: "2-Minute", value: "2min" },
    { label: "Short Yardage", value: "sy" },
  ];
  const items = situations.map((s) => ({ label: s.label, value: s.value }));
  const picked = await showListPicker("Fill with plays for:", items, {
    title: "Smart Fill by Situation",
    icon: "🧠",
    returnFocus,
  });
  if (!picked) return;

  const filtered = getWristbandFillCandidates(plays.filter((p) => {
    switch (picked) {
      case "1":
        return p.preferredDown === "1";
      case "2s":
        return p.preferredDown === "2" && p.preferredDistance === "Short";
      case "2l":
        return (
          p.preferredDown === "2" &&
          (p.preferredDistance === "Medium" || p.preferredDistance === "Long")
        );
      case "3s":
        return p.preferredDown === "3" && p.preferredDistance === "Short";
      case "3l":
        return (
          p.preferredDown === "3" &&
          (p.preferredDistance === "Medium" || p.preferredDistance === "Long")
        );
      case "rz":
        return (
          p.preferredFieldPosition === "Lo-RZ" ||
          p.preferredFieldPosition === "Hi-RZ"
        );
      case "gl":
        return p.preferredFieldPosition === "Goal Line";
      case "2min":
        return p.preferredSituation === "2 Minute";
      case "sy":
        return p.preferredSituation === "Short Yardage";
      default:
        return false;
    }
  }));

  if (filtered.length === 0) {
    showToast("No plays found for that situation");
    return;
  }

  const card = wristbandCards[currentCardIndex];
  const slots = getWristbandEmptyCellIndexes(currentCardIndex);
  const toFill = Math.min(filtered.length, slots.length);

  if (toFill === 0) {
    showToast("No empty cells — clear some first");
    return;
  }

  const sitLabel = situations.find((s) => s.value === picked)?.label || picked;
  const ok = await showConfirm(
    `Add ${toFill} of ${filtered.length} "${sitLabel}" plays to empty cells on ${escapeHtml(card.name)}?`,
    { title: "Smart Fill", icon: "🧠", confirmText: `Fill ${toFill} Plays`, returnFocus },
  );
  if (!ok || wristbandCards[currentCardIndex] !== card) return;

  mutateWristbandState(() => {
    const placed = filtered.slice(0, toFill);
    placed.forEach((play, index) => { card.data[slots[index]] = play; });
    recordRecentWristbandPlays(placed);
  }, { renderPlays: true });
  showToast(`✅ Added ${toFill} "${sitLabel}" plays`);
}
