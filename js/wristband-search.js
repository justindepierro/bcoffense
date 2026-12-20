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
    const filter = { type: "", search, query: parsePlaySearch(search), selectedTempos: [], selectedPersonnel: [] };
    for (const [index, play] of plays.entries()) {
      const candidate = findWristbandPlayFilterMatch(play, filter);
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
    { label: "1st Down", down: ["1"] },
    ...["2", "3"].flatMap((down) => PLAY_PREFERENCES.preferredDistance.map((distance) => ({
      label: `${down === "2" ? "2nd" : "3rd"} & ${distance}`, down: [down], distance: [distance],
    }))),
    { label: "4th Down", down: ["4"] },
    { label: "Red Zone", fieldPosition: ["Lo-RZ", "Hi-RZ", "Red Zone"] },
    ...playPreferenceOptions("preferredFieldPosition").filter((value) => value !== "Red Zone")
      .map((value) => ({ label: value, fieldPosition: [value] })),
    ...playPreferenceOptions("preferredSituation").map((value) => ({
      label: value === "Red Zone" ? "Red Zone (Situation)" : value === "2 Minute" ? "2-Minute" : value, situation: [value],
    })),
  ];
  const items = situations.map(({ label }, index) => ({ label, value: String(index) }));
  const picked = await showListPicker("Fill with plays for:", items, {
    title: "Smart Fill by Situation",
    icon: "🧠",
    returnFocus,
  });
  if (!picked) return;

  const criteria = situations[Number(picked)];
  if (!criteria) return;
  const review = reviewWristbandFill(() =>
    getWristbandFillCandidates(plays.filter((play) => matchPlayPreferenceCriteria(play, criteria))));
  const filtered = review.candidates;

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

  const sitLabel = criteria.label;
  const ok = await showConfirm(
    `Add ${toFill} of ${filtered.length} "${escapeHtml(sitLabel)}" plays to empty cells on ${escapeHtml(card.name)}?`,
    { title: "Smart Fill", icon: "🧠", confirmText: `Fill ${toFill} Plays`, returnFocus },
  );
  if (!ok || !review.isCurrent()) return;

  mutateWristbandState(() => {
    const placed = filtered.slice(0, toFill);
    placed.forEach((play, index) => { placeWristbandCall(card.data, currentCardIndex, slots[index], play); });
    recordRecentWristbandPlays(placed);
  }, { renderPlays: true });
  showToast(`✅ Added ${toFill} "${sitLabel}" plays`);
}
