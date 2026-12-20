/* =========================================================================
   Game Plan — smart features (criteria detect, suggest fill, templates, health, touches, spotlight, coverage matrix, tendency mirror)
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

function _gpExplainPlacement(board, boxId, play) {
  const sourceId = getStablePlaySourceId(play);
  const record = sourceId && (board.placementHistory || []).slice().reverse().find((entry) =>
    entry.boxId === boxId && entry.sourceId === sourceId &&
    entry.isolated === (play.seasonMediaIsolated === true) &&
    entry.variant === _gpAssignmentVariantId(play) && callSheetShiftKey(entry) === callSheetShiftKey(play));
  const current = resolveWorkflowPlay(play);
  const rules = _gpBucketRules(board);
  const rule = rules.find((item) => item.id === boxId);
  const lines = [
    ["Saved call", _gpSmartPlayLabel(play)],
    ["Last recorded placement in this bucket", record
      ? [record.method, record.from && "From " + record.from, new Date(record.at).toLocaleString()].filter(Boolean).join(" · ")
      : "Unknown. No linked placement record."],
  ];
  if (rule) lines.push(["Bucket", rule.description + (rule.hidden ? " · Hidden" : "")]);
  if (current) {
    const route = _gpBucketRoute(current, board, rules);
    const fields = [["Type", "type"], ["Down", "preferredDown"], ["Distance", "preferredDistance"],
      ["Situation", "preferredSituation"], ["Field", "preferredFieldPosition"], ["Coverage", "practiceCoverage"]];
    lines.push(["Play Editor", fields.filter(([, key]) => current[key])
      .map(([label, key]) => label + " " + current[key]).join(" · ") || "No preferences set"]);
    lines.push(["Automatic destination today", route.allowed
      ? _gpBoxLabel(route.destination, board) + " · " + _gpRouteReason(board, route.destination, current)
      : "Excluded by this plan’s play types"]);
    if (route.matches.length) lines.push(["All visible matches", route.matches.map((item) => item.label).join(", ")]);
  } else {
    lines.push(["Play Editor", "No unique current link. Automatic match unknown."]);
  }
  showModal(`<strong>${escapeHtml(_gpBoxLabel(boxId, board))}</strong>
    <ul class="gp-placement-history">${lines.map(([label, value]) =>
      `<li><strong>${label}</strong><br>${escapeHtml(value)}</li>`).join("")}</ul>`,
    { title: "Why is this here?" });
}

function openGamePlanBucketAudit() {
  const board = _gpLoadBoards()[_gpActiveOpponentKey()] || _gpCreateEmptyBoard();
  const rules = _gpBucketRules(board);
  const routes = plays.map((play) => ({ play, ..._gpBucketRoute(play, board, rules) }));
  const overlaps = routes.filter(({ matches }) => matches.filter((rule) => rule.configured).length > 1);
  const unmatched = routes.filter(({ allowed, winner }) => allowed && !winner);
  const rows = rules.map((rule) => {
    const assigned = board.assignments?.[rule.id] || [];
    const winners = routes.filter(({ winner }) => winner === rule);
    const matches = routes.filter((route) => route.matches.includes(rule));
    const labels = [rule.description, rule.hidden && "Hidden", board.wristbandAutoBoxId === rule.id && "Loaded wristband"];
    const summary = [assigned.length + " placed"];
    if (!rule.hidden && (rule.configured || rule.fallback)) {
      summary.push(matches.length + " eligible", winners.length + " first choice");
    }
    return `<li><strong>${escapeHtml(rule.label)}</strong> · ${escapeHtml(labels.filter(Boolean).join(" · "))}<br>
      <small>${summary.join(" · ")}</small></li>`;
  });
  const detail = (title, entries) => entries.length ? `<li><details><summary>${title} (${entries.length})</summary>
    ${entries.map(({ play, matches, winner }) => {
      const others = matches.filter((rule) => rule.configured && rule !== winner).map((rule) => rule.label);
      return `<p>${escapeHtml(_gpSmartPlayLabel(play))}${winner
        ? " → " + escapeHtml(winner.label) + " · Also matches " + escapeHtml(others.join(", ")) : ""}</p>`;
    }).join("")}</details></li>` : "";
  showModal(`<p>First matching visible rule wins, then a default type bucket, then Holding. Counts use the full Playbook. Saved placements stay put.</p>
    <ul class="gp-placement-history">
      <li><strong>${overlaps.length} overlapping play${overlaps.length === 1 ? "" : "s"} · ${unmatched.length} unmatched · ${routes.filter((route) => !route.allowed).length} restricted</strong></li>
      ${detail("Plays matching multiple rules", overlaps)}
      ${detail("Would go to Holding", unmatched)}
      <li><strong>Holding</strong> · ${board.assignments?.[GP_HOLDING_ID]?.length || 0} placed</li>
      ${rows.join("")}
    </ul>`, { title: "Bucket Audit" });
}

function openGamePlanPlacementHistory() {
  const history = _gpEnsureBoard().placementHistory || [];
  const rows = history.slice().reverse().map(({ at, call, method, from, to }) => {
    const destination = from ? `${from} → ${to}` : to;
    return `<li><strong>${escapeHtml(call)}</strong><br>${escapeHtml(destination)}<br><small>${escapeHtml(method)} · ${escapeHtml(new Date(at).toLocaleString())}</small></li>`;
  });
  showModal(`<p>Newest placements on this plan appear first. Earlier placements have no recorded history. A play may have moved or been removed since then.</p>
    ${rows.length ? `<ol class="gp-placement-history">${rows.join("")}</ol>` : "<p>No placements recorded yet.</p>"}`,
    { title: "Placement History" });
}

function openGamePlanStats() {
  const board = _gpEnsureBoard();
  const allPlays = _gpDraftAnswers(_gpAllDraftedPlays(board));
  if (allPlays.length === 0) {
    showToast("No plays drafted yet.", { type: "warning" });
    return;
  }

  const tally = (key) => {
    const map = new Map();
    allPlays.forEach((p) => {
      const v = key === "type" ? canonicalPlayType(p.type) : (p[key] || "").trim();
      if (!v) return;
      map.set(v, (map.get(v) || 0) + 1);
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  };

  const card = (title, rows) => `
    <div class="gp-stats-card">
      <div class="gp-stats-card-title">${escapeHtml(title)}</div>
      <div class="gp-stats-list">
        ${rows.length === 0
      ? `<div class="gp-stats-row"><span class="gp-stats-row-value">—</span></div>`
      : rows.map(([v, c]) => `
            <div class="gp-stats-row">
              <span class="gp-stats-row-value">${escapeHtml(v)}</span>
              <span class="gp-stats-row-count">${c}</span>
            </div>`).join("")}
      </div>
    </div>`;

  const html = `
    <div class="gp-stats-grid">
      ${card("Type", tally("type"))}
      ${card("Personnel", tally("personnel"))}
      ${card("Formation", tally("formation"))}
      ${card("Base Play (concept)", _gpClassificationCounts(allPlays, "basePlay"))}
      ${PLAY_GROUP_FIELDS.map(({ key, label }) => card(label, _gpClassificationCounts(allPlays, key))).join("")}
      ${card("Protection", tally("protection"))}
      ${card("Tempo", tally("tempo"))}
    </div>`;

  showModal(html, { title: `📊 Variety — ${allPlays.length} drafted plays` });
}
/**
 * Detect common preferred values across the box's current plays.
 * A value is "common" if it appears in >= threshold (default 0.5) of plays.
 * Returns a partial criteria object (only fields with detections).
 */
function _gpSmartDetectCriteriaFromBox(boxId, threshold = 0.5) {
  const board = _gpEnsureBoard();
  const list = _gpDraftAnswers(board.assignments[boxId] || []);
  if (list.length === 0) return null;
  const splitPV = (v) =>
    typeof splitPreferredValues === "function" ? splitPreferredValues(v) : [];
  const counts = {
    down: {},
    distance: {},
    situation: {},
    fieldPosition: {},
    type: {},
    coverage: {},
  };
  list.forEach((p) => {
    const tally = (key, arr) => {
      const seen = new Set();
      arr.forEach((v) => {
        if (!v || seen.has(v)) return;
        seen.add(v);
        counts[key][v] = (counts[key][v] || 0) + 1;
      });
    };
    tally("down", playPreferenceValues("preferredDown", p.preferredDown));
    tally("distance", playPreferenceValues("preferredDistance", p.preferredDistance));
    tally("situation", playPreferenceValues("preferredSituation", p.preferredSituation));
    tally("fieldPosition", playPreferenceValues("preferredFieldPosition", p.preferredFieldPosition));
    const type = canonicalPlayType(p.type);
    if (type) tally("type", [type]);
    tally(
      "coverage",
      splitPV(p.practiceCoverage).map(_gpCanonicalCoverage),
    );
  });
  const out = _gpEmptyCriteria();
  const minHits = Math.max(1, Math.ceil(list.length * threshold));
  Object.keys(counts).forEach((k) => {
    Object.entries(counts[k]).forEach(([val, n]) => {
      if (n >= minHits) out[k].push(val);
    });
  });
  return out;
}

async function editGamePlanBoxMatching(boxId, trigger = document.activeElement) {
  if (!boxId) return;
  const returnFocus = trigger instanceof HTMLElement ? trigger : null;
  const board = _gpEnsureBoard();
  const meta = _gpGetBoxMeta(board, boxId);
  // Resolve display label
  const allBoxes = [
    ...GP_DEFAULT_BOXES,
    ...((board.customBoxes || [])),
  ];
  const box = allBoxes.find((b) => b.id === boxId);
  const labelOverride = (board.boxLabels && board.boxLabels[boxId]) || (box && box.label) || boxId;

  // Build choice arrays
  const checks = (name, choices, selected, formatter) => choices
    .map((c) => {
      const checked = selected.includes(c) ? "checked" : "";
      const label = formatter ? formatter(c) : c;
      return `<label class="gp-meta-check"><input type="checkbox" data-meta-field="${name}" value="${escapeHtml(c)}" ${checked}> ${escapeHtml(label)}</label>`;
    })
    .join("");

  const preferenceChecks = (name, field) => {
    const selected = meta.criteria[name].map((item) => playPreferenceLabel(field, item).toLowerCase());
    const choices = new Set([...playPreferenceOptions(field).map((item) => item.toLowerCase()), ...selected]);
    return checks(name, [...choices], selected, (value) => playPreferenceLabel(field, value));
  };

  // Keep saved choices visible, including old aliases and custom terms.
  const typeChoices = [...new Set([
    ...GP_TYPE_CHOICES, ...meta.criteria.type, ...plays.map((play) => canonicalPlayType(play.type)).filter(Boolean),
  ])];

  const csOptions = ["<option value=\"\">— None (auto-detect only) —</option>"]
    .concat(
      (typeof CALLSHEET_CATEGORIES !== "undefined" ? CALLSHEET_CATEGORIES : []).map((cat) => {
        const dn = typeof getCategoryDisplayName === "function" ? getCategoryDisplayName(cat) : cat.name;
        const sel = meta.callSheetCategoryId === cat.id ? "selected" : "";
        return `<option value="${escapeHtml(cat.id)}" ${sel}>${escapeHtml(dn)}</option>`;
      }),
    )
    .join("");

  // Close any existing instance through the shared layer lifecycle before
  // creating a fresh editor for another box.
  closeGamePlanBoxMatchingModal({ returnFocus: false, immediate: true });

  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay gp-modal-layer gp-box-matching-overlay";
  overlay.id = "gpBoxMatchingOverlay";
  overlay.innerHTML = `
    <div class="custom-modal gp-legacy-modal gp-box-matching-modal" role="dialog" aria-modal="true" aria-labelledby="gpBoxMatchingTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">🧩</span>
        <h3 class="custom-modal-title" id="gpBoxMatchingTitle">Matching Rules — ${escapeHtml(labelOverride)}</h3>
        <button type="button" class="btn gp-legacy-modal-close" id="gpMetaCloseBtn" aria-label="Close matching rules">×</button>
      </div>
      <div class="custom-modal-body gp-modal-scroll gp-box-matching-body">
        <p style="font-size:var(--font-size-sm);color:var(--color-text-muted);margin:0 0 var(--space-sm);">
          The first matching visible rule wins in board order. Setting a rule replaces this box’s default type match.
          A Call Sheet destination applies separately when sending the plan.
        </p>
        <div class="gp-meta-grid" style="display:grid;gap:var(--space-sm);">
          <div>
            <strong>Down</strong>
            <div class="gp-meta-row">${preferenceChecks("down", "preferredDown")}</div>
          </div>
          <div>
            <strong>Distance</strong>
            <div class="gp-meta-row">${preferenceChecks("distance", "preferredDistance")}</div>
          </div>
          <div>
            <strong>Situation</strong>
            <div class="gp-meta-row">${preferenceChecks("situation", "preferredSituation")}</div>
          </div>
          <div>
            <strong>Field Position</strong>
            <div class="gp-meta-row">${preferenceChecks("fieldPosition", "preferredFieldPosition")}</div>
          </div>
          <div>
            <strong>Play Type</strong>
            <div class="gp-meta-row">${checks("type", typeChoices, meta.criteria.type)}</div>
          </div>
          <div>
            <strong>Coverage</strong>
            <div class="gp-meta-row">${checks("coverage", GP_COVERAGE_CHOICES, meta.criteria.coverage, (s) => s.replace(/\b\w/g, (m) => m.toUpperCase()))}</div>
            <small style="color:var(--color-text-muted);">Matches the play's Practice Coverage field, including common Cov/Cover aliases.</small>
          </div>
          <div>
            <strong>Key Player</strong>
            <input type="text" id="gpMetaKeyPlayer" placeholder="e.g. Marco" value="${escapeHtml(meta.criteria.keyPlayer || "")}" style="width:100%;padding:var(--space-xs);border:1px solid var(--color-border-input);border-radius:var(--radius-sm);background:var(--color-bg-input);" />
            <small style="color:var(--color-text-muted);">Matches key player names or positions. Running Back also accepts RB.</small>
          </div>
          <div>
            <strong>Tag / Text Contains</strong>
            <input type="text" id="gpMetaKeyword" placeholder="e.g. shot | explosive" value="${escapeHtml(meta.criteria.keyword || "")}" style="width:100%;padding:var(--space-xs);border:1px solid var(--color-border-input);border-radius:var(--radius-sm);background:var(--color-bg-input);" />
            <small style="color:var(--color-text-muted);">Use | between alternatives. Matches play name, tags, one-word call, situation, field position, and notes.</small>
          </div>
          <div>
            <strong>Push to Call Sheet target</strong>
            <select id="gpMetaCsCategory" style="width:100%;padding:var(--space-xs);border:1px solid var(--color-border-input);border-radius:var(--radius-sm);background:var(--color-bg-input);">${csOptions}</select>
            <small style="color:var(--color-text-muted);">Optional. When set, this box always pushes to this category in addition to auto-detected ones.</small>
          </div>
        </div>
      </div>
      <div class="custom-modal-actions" style="justify-content:space-between;">
        <div style="display:flex;gap:var(--space-xs);">
          <button class="btn btn-sm btn-secondary" id="gpMetaSmartBtn" title="Auto-detect rules from this box's current plays">🪄 Smart Detect</button>
          <button class="btn btn-sm btn-warning" id="gpMetaClearBtn">Clear All</button>
        </div>
        <div style="display:flex;gap:var(--space-xs);">
          <button class="btn btn-sm" id="gpMetaCancelBtn">Cancel</button>
          <button class="btn btn-sm btn-primary" id="gpMetaSaveBtn">Save</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.classList.add("visible");

  const collectFromUI = () => {
    const out = _gpEmptyCriteria();
    overlay.querySelectorAll("input[type=checkbox][data-meta-field]").forEach((el) => {
      if (el.checked) out[el.dataset.metaField].push(el.value);
    });
    out.keyPlayer = (overlay.querySelector("#gpMetaKeyPlayer").value || "").trim();
    out.keyword = (overlay.querySelector("#gpMetaKeyword").value || "").trim();
    return out;
  };

  const close = () => {
    closeGamePlanBoxMatchingModal();
    _gpRestoreBucketActionFocus(returnFocus);
  };
  overlay.querySelector("#gpMetaCloseBtn").addEventListener("click", close);
  overlay.querySelector("#gpMetaCancelBtn").addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  overlay.querySelector("#gpMetaClearBtn").addEventListener("click", () => {
    overlay.querySelectorAll("input[type=checkbox][data-meta-field]").forEach((el) => { el.checked = false; });
    overlay.querySelector("#gpMetaKeyPlayer").value = "";
    overlay.querySelector("#gpMetaKeyword").value = "";
    overlay.querySelector("#gpMetaCsCategory").value = "";
  });

  overlay.querySelector("#gpMetaSmartBtn").addEventListener("click", () => {
    const detected = _gpSmartDetectCriteriaFromBox(boxId);
    if (!detected) {
      showToast("This box has no plays yet — nothing to detect.", { type: "warning" });
      return;
    }
    const hasAny = _gpHasCriteria(detected);
    if (!hasAny) {
      showToast("No common preferred fields found across the plays in this box.", { type: "warning", duration: 3500 });
      return;
    }
    overlay.querySelectorAll("input[type=checkbox][data-meta-field]").forEach((el) => {
      const field = el.dataset.metaField;
      el.checked = (detected[field] || []).some((v) => v === el.value);
    });
    showToast("Detected common values from this box.", { type: "success", duration: 1800 });
  });

  overlay.querySelector("#gpMetaSaveBtn").addEventListener("click", () => {
    const criteria = collectFromUI();
    const csCat = overlay.querySelector("#gpMetaCsCategory").value || null;
    _gpUpdateBoard((b) => {
      if (!b.boxMeta || typeof b.boxMeta !== "object") b.boxMeta = {};
      const hasAnything = _gpHasCriteria(criteria) || !!csCat;
      if (hasAnything) {
        b.boxMeta[boxId] = { criteria, callSheetCategoryId: csCat };
      } else {
        delete b.boxMeta[boxId];
      }
    });
    renderGamePlan();
    close();
    showToast("Box matching rules saved.", { type: "success", duration: 1800 });
  });

  const closeButton = overlay.querySelector("#gpMetaCloseBtn");
  const managed = typeof openLayer === "function" && openLayer(overlay, {
      id: "gpBoxMatchingOverlay",
      scrollElement: overlay.querySelector(".gp-box-matching-body") || overlay,
      blocking: true,
      safeArea: true,
      initialFocus: closeButton || overlay.querySelector(".gp-box-matching-modal") || overlay,
      onEscape: close,
      returnFocus,
    });
  if (!managed) {
    if (typeof trapFocus === "function") trapFocus(overlay);
    closeButton?.focus();
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });
  }
}

function closeGamePlanBoxMatchingModal(options = {}) {
  const overlay = document.getElementById("gpBoxMatchingOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("gpBoxMatchingOverlay", options);
  overlay.classList.remove("visible");
  if (options.immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}
/* -------------------------------------------------------------------------
   Smart Fill (per box) — opens picker pre-filtered to box intent
   ------------------------------------------------------------------------- */

// Vision Mode: per-box preferred Picture order. When Vision is ON, the
// 💡 Suggest list ranks plays whose Picture matches the box's preference
// before plays without a Picture tag. Run-flavored boxes lead with Wide
// Zone; pass-flavored boxes lead with Pullers (conflict throws); etc.
// Boxes not listed fall back to no Picture preference.
const GP_BOX_PICTURE_PREF = {
  Run: ["wideZone", "pullers", "downhill", "antiFront"],
  RPO: ["wideZone", "pullers", "downhill", "antiFront"],
  "Run Option": ["wideZone", "pullers", "downhill"],
  Pass: ["pullers", "wideZone", "downhill", "antiFront"],
  "Play Action": ["wideZone", "pullers", "downhill"],
  Movement: ["wideZone", "pullers"],
  Screen: [],
  Quick: ["pullers", "wideZone"],
};

async function gpSuggestFillBox(boxId) {
  if (!boxId || !Array.isArray(plays)) return;
  const boardKey = _gpActiveOpponentKey();
  const board = _gpEnsureBoard();
  const baseline = JSON.stringify(board);
  const inBoxSigs = new Set((board.assignments[boxId] || []).map(_gpAssignmentIdentity));
  const rule = _gpBucketRules(board).find((item) => item.id === boxId);
  if (!rule || rule.hidden) return;
  const eligible = (play) => _gpPlayAllowedOnBoard(play, board) &&
    !inBoxSigs.has(_gpAssignmentIdentity(play)) &&
    ((!rule.configured && !rule.fallback) || rule.matches(play));
  const candidates = plays.filter(eligible);
  // Rank: opponent-tagged first, then by base play group, then alphabetical
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw && gw.opponentName ? gw.opponentName : null;
  const visionOn = typeof isVisionMode === "function" && isVisionMode();
  const pictureOrder = visionOn ? (GP_BOX_PICTURE_PREF[boxId] || []) : [];
  const pictureRank = (p) => {
    if (!visionOn || pictureOrder.length === 0) return 99;
    if (typeof getPlayPicture !== "function") return 99;
    const pic = getPlayPicture(p);
    if (!pic) return 50; // untagged sorts after matched, before unmatched
    const idx = pictureOrder.indexOf(pic);
    return idx === -1 ? 60 : idx;
  };
  candidates.sort((a, b) => {
    if (opponent && typeof isPlayTaggedForOpponent === "function") {
      const ta = isPlayTaggedForOpponent(a, opponent) ? 0 : 1;
      const tb = isPlayTaggedForOpponent(b, opponent) ? 0 : 1;
      if (ta !== tb) return ta - tb;
    }
    const pa = pictureRank(a);
    const pb = pictureRank(b);
    if (pa !== pb) return pa - pb;
    return (a.play || "").localeCompare(b.play || "");
  });
  if (candidates.length === 0) {
    showToast(
      rule.configured || rule.fallback ? `No more plays match ${rule.description}.` : "No more plays available.",
      { type: "warning" },
    );
    return;
  }
  const onBoard = getGamePlanBoardMembership(board);
  const pictureLabels = {
    wideZone: "🌊 WZ",
    pullers: "🔁 Pull",
    downhill: "⛏ DH",
    antiFront: "🧱 AF",
  };
  const session = _pbPlaybookWriteSession();
  const reviewed = new Map();
  const items = candidates.map((p) => {
    const sig = _gpLibraryKey(p);
    reviewed.set(sig, JSON.stringify(p));
    const tagged = opponent && typeof isPlayTaggedForOpponent === "function" && isPlayTaggedForOpponent(p, opponent) ? "🎯 " : "";
    const pic = visionOn && typeof getPlayPicture === "function" ? getPlayPicture(p) : null;
    const picBadge = pic && pictureLabels[pic] ? ` [${pictureLabels[pic]}]` : "";
    const dup = onBoard(p) ? " ⓘ on board" : "";
    const label = tagged + [p.type, p.formation, p.personnel, p.play].filter(Boolean).join(" • ") + picBadge + dup;
    const sublabel = rule.configured || rule.fallback
      ? "Matches " + rule.description
      : "Manual bucket · any available call can be selected";
    const meta = [tagged && "Tagged for " + opponent, dup && "Already in another bucket"].filter(Boolean).join(" · ");
    return { value: sig, label, sublabel, meta, ariaLabel: [label, sublabel, meta].filter(Boolean).join(". ") };
  });
  const choice = await showListPicker(
    `💡 ${candidates.length} suggestion${candidates.length === 1 ? "" : "s"} for ${escapeHtml(_gpBoxLabel(boxId))}${opponent ? ` (opponent-tagged first)` : ""}${visionOn && pictureOrder.length ? ` • 🎯 Vision: ${pictureOrder.map((k) => pictureLabels[k] || k).join(" → ")}` : ""}:`,
    items,
    { title: "Smart Fill", icon: "💡" },
  );
  if (!choice) return;
  if (boardKey !== _gpActiveOpponentKey() || baseline !== JSON.stringify(_gpEnsureBoard())) {
    showToast("The Game Plan changed. Reopen Suggest to review the current bucket.", { type: "warning" });
    return;
  }
  const selected = _gpFindPlayBySig(choice);
  if (!selected || !eligible(selected) || !candidates.includes(selected) ||
      session !== _pbPlaybookWriteSession() || reviewed.get(choice) !== JSON.stringify(selected)) {
    showToast("The play changed. Reopen Suggest to review the current matches.", { type: "warning" });
    return;
  }
  _gpAddSigsToBox([choice], boxId, { method: "Manual · Suggested play" });
}

/* -------------------------------------------------------------------------
   Smart Plan Builder — plan-level recommendations
   ------------------------------------------------------------------------- */

const GP_SMART_PUSH_LIMIT_PER_GROUP = 5;

function _gpSmartPreferredHas(play, field, values) {
  return playPreferenceMatches(play, field, values);
}

function _gpSmartTextHas(play, fields, needles) {
  const words = fields.flatMap((field) => String(play?.[field] || "").toLowerCase().split(/[^a-z0-9]+/));
  return needles.some((needle) => words.includes(needle));
}

function _gpSmartPlayLabel(play) {
  return [play?.type, play?.personnel, preShiftPrefix(play?.cellPreShift), play?.formation, play?.play || play?.basePlay]
    .filter(Boolean)
    .join(" • ") || "Unnamed play";
}

function _gpSmartBuildTendencyContext(opponentName) {
  const opponent = typeof _gpResolveOpponentTendencies === "function"
    ? _gpResolveOpponentTendencies()
    : null;
  if (!opponent || !Array.isArray(opponent.plays) || opponent.plays.length === 0) return null;
  if (typeof queryTendencies !== "function") return null;
  const intel = queryTendencies(opponent, {});
  const snapCount = intel?.total || intel?.plays?.length || opponent.plays.length || 0;
  if (!snapCount) return null;
  return {
    opponentName: opponent.name || opponentName || "",
    snapCount,
    sample: scoutSampleLabel(intel),
    topFront: (intel.topFront || []).slice(0, 3),
    topCoverage: (intel.topCoverage || []).slice(0, 3),
    topBlitz: (intel.topBlitz || []).slice(0, 3),
    blitzRate: intel.blitzRate,
    blitzCount: intel.blitzCount,
    blitzSample: intel.blitzSample,
  };
}

function _gpSmartMatchesDefenseTerm(value, items, category) {
  return items.find((item) => scoutMatchesTerm(value, item.term, category)) || null;
}

function _gpSmartTendencyBoost(play, ctx) {
  // Several recommendation groups score the same call during one review.
  if (!ctx.tendencyScores.has(play)) {
    ctx.tendencyScores.set(play, _gpScoreTendency(play, ctx.tendency));
  }
  return ctx.tendencyScores.get(play);
}

function _gpScoreTendency(play, tendency) {
  if (!tendency) return { score: 0, reasons: [] };
  let score = 0;
  const reasons = [];
  const add = (points, reason) => {
    score += points;
    if (reason && !reasons.includes(reason)) reasons.push(reason);
  };

  const front = _gpSmartMatchesDefenseTerm(play?.practiceFront, tendency.topFront, "front");
  if (front) add(16, `vs ${front.term} front (${front.count}/${tendency.snapCount})`);

  const coverage = _gpSmartMatchesDefenseTerm(play?.practiceCoverage, tendency.topCoverage, "coverage");
  if (coverage) add(18, `matches ${coverage.term} (${coverage.count}/${tendency.snapCount})`);

  if (tendency.blitzRate >= 35) {
    const isAnswerType = ["Screen", "Quick", "RPO", "Movement"].includes(canonicalPlayType(play?.type));
    const tagsPressure = _gpSmartTextHas(play, ["notes", "practiceBlitz", "play", "basePlay"], [
      "pressure",
      "blitz",
      "zero",
      "hot",
      "sight",
    ]);
    if (isAnswerType || tagsPressure) add(16, `${tendency.blitzRate}% blitz · ${tendency.blitzCount}/${tendency.blitzSample} marked`);
  }

  const blitz = _gpSmartMatchesDefenseTerm(play?.practiceBlitz, tendency.topBlitz, "blitz");
  if (blitz) add(14, `preps ${blitz.term} (${blitz.count}/${tendency.snapCount})`);

  if (typeof checkDeadVs === "function" && (tendency.topCoverage[0]?.term || tendency.topFront[0]?.term)) {
    const dead = checkDeadVs(play, tendency.topCoverage[0]?.term || "", tendency.topFront[0]?.term || "");
    if (dead?.isDead) {
      score -= 35;
      reasons.push(dead.reasons[0] || "dead vs top look");
    }
  }

  return { score, reasons };
}

function _gpSmartBaseScore(play, ctx) {
  let score = 0;
  if (ctx.opponent && typeof isPlayTaggedForOpponent === "function" && isPlayTaggedForOpponent(play, ctx.opponent)) {
    score += 40;
  }
  if (play?.oneWord) score += 10;
  if (play?.basePlay && (ctx.baseCounts.get(playConceptKey(play.basePlay)) || 0) >= 2) score += 8;
  if (play?.keyPlayerName1 || play?.keyPlayerName2 || play?.keyPlayerName3) score += 6;
  if (play?.preferredHash) score += 3;
  score += _gpSmartTendencyBoost(play, ctx).score;
  return score;
}

const GP_SMART_PLAN_GROUPS = [
  {
    id: "openers",
    icon: "🚀",
    label: "Openers",
    targetId: "Openers",
    targetLabel: "Openers",
    description: "Ranked from calls marked Opener or 1st Down in the Play Editor.",
    limit: 8,
    evaluate(play, ctx) {
      let score = _gpSmartBaseScore(play, ctx);
      const reasons = [];
      if (_gpSmartPreferredHas(play, "preferredSituation", ["opener"])) {
        score += 45;
        reasons.push("opener tag");
      }
      if (_gpSmartPreferredHas(play, "preferredDown", ["1"])) {
        score += 28;
        reasons.push("1st down");
      }
      if (!reasons.length) return null;
      reasons.push(..._gpSmartTendencyBoost(play, ctx).reasons);
      if (["Run", "Run Option", "Quick", "RPO", "Play Action", "Movement"].includes(canonicalPlayType(play?.type))) {
        score += 12;
        reasons.push(play.type);
      }
      if (!_gpSmartPreferredHas(play, "preferredFieldPosition", ["goal line", "backed up", "saigon"])) {
        score += 6;
      }
      return score >= 36 ? { score, reason: reasons.slice(0, 3).join(" / ") } : null;
    },
  },
  {
    id: "must-haves",
    icon: "⭐",
    label: "Must-Haves",
    targetId: "Must Haves",
    targetLabel: "Must Haves",
    description: "Identity calls and opponent-tagged plays that should make the weekly menu.",
    limit: 8,
    evaluate(play, ctx) {
      let score = _gpSmartBaseScore(play, ctx);
      const reasons = [];
      reasons.push(..._gpSmartTendencyBoost(play, ctx).reasons);
      if (ctx.opponent && typeof isPlayTaggedForOpponent === "function" && isPlayTaggedForOpponent(play, ctx.opponent)) {
        reasons.push("opponent tagged");
      }
      if (play?.oneWord) {
        score += 22;
        reasons.push("one-word");
      }
      if (play?.basePlay && (ctx.baseCounts.get(playConceptKey(play.basePlay)) || 0) >= 2) {
        score += 18;
        reasons.push(`${playConceptLabel(play.basePlay)} concept`);
      }
      if (_gpSmartPreferredHas(play, "preferredSituation", ["short yardage", "4 minute"])) {
        score += 14;
        reasons.push("situational staple");
      }
      return score >= 30 ? { score, reason: reasons.slice(0, 3).join(" / ") || "identity call" } : null;
    },
  },
  {
    id: "answers",
    icon: "🧯",
    label: "Answers",
    targetId: "Answers",
    targetLabel: "Answers",
    description: "Pressure, coverage, leverage, and conflict answers to keep the call sheet flexible.",
    limit: 8,
    evaluate(play, ctx) {
      let score = _gpSmartBaseScore(play, ctx);
      const reasons = [];
      if (["Screen", "Quick", "RPO", "Movement"].includes(canonicalPlayType(play?.type))) {
        score += 30;
        reasons.push(play.type);
      }
      [["goodVsMan", "man"], ["goodVsBear", "bear"], ["goodVsOkie", "okie"]].forEach(([field, label]) => {
        if (play?.[field]) {
          score += 18;
          reasons.push(`vs ${label}`);
        }
      });
      if (_gpSmartTextHas(play, ["practiceBlitz"], ["pressure", "blitz", "zero", "hot"])) {
        score += 14;
        reasons.push("pressure practice");
      }
      if (!reasons.length) return null;
      reasons.push(..._gpSmartTendencyBoost(play, ctx).reasons);
      return score >= 34 ? { score, reason: reasons.slice(0, 3).join(" / ") } : null;
    },
  },
  {
    id: "constraints",
    icon: "🔗",
    label: "Constraints",
    targetId: "Constraints",
    targetLabel: "Constraints",
    description: "Complements and constraint calls that protect your best concepts.",
    limit: 8,
    evaluate(play, ctx) {
      const requested = ctx.constraintTargets.get(play);
      if (!requested || !ctx.canAddAnswer(play)) return null;
      const score = _gpSmartBaseScore(play, ctx) + 18;
      const tendency = _gpSmartTendencyBoost(play, ctx);
      const reasons = [`answers ${_gpSmartPlayLabel(requested)}`];
      reasons.push(...tendency.reasons);
      return { score, reason: reasons.slice(0, 3).join(" / ") };
    },
  },
  {
    id: "situational",
    icon: "📍",
    label: "Situational",
    targetId: "Situational",
    targetLabel: "Situational",
    description: "Third or fourth down, red zone, backed-up, clock and finish-the-drive calls.",
    limit: 10,
    evaluate(play, ctx) {
      let score = _gpSmartBaseScore(play, ctx);
      const reasons = [];
      if (_gpSmartPreferredHas(play, "preferredDown", ["3", "4"])) {
        score += 24;
        reasons.push(`${play.preferredDown} down`);
      }
      if (_gpSmartPreferredHas(play, "preferredFieldPosition", ["lo-rz", "hi-rz", "red zone", "goal line", "backed up", "saigon"])) {
        score += 22;
        reasons.push(play.preferredFieldPosition);
      }
      if (_gpSmartPreferredHas(play, "preferredSituation", ["short yardage", "2 minute", "4 minute", "red zone", "last play", "two-point conversion"])) {
        score += 22;
        reasons.push(play.preferredSituation);
      }
      // Distance, opponent tags and film can rank an eligible call, but
      // none of them establishes a down or a field position.
      if (!reasons.length) return null;
      if (_gpSmartPreferredHas(play, "preferredDistance", ["short", "long"])) {
        score += 12;
        reasons.push(play.preferredDistance);
      }
      reasons.push(..._gpSmartTendencyBoost(play, ctx).reasons);
      return score >= 30 ? { score, reason: reasons.slice(0, 3).join(" / ") } : null;
    },
  },
];

function _gpSmartRankCandidates(candidates, limit) {
  const sorted = candidates.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return _gpSmartPlayLabel(a.play).localeCompare(_gpSmartPlayLabel(b.play));
  });
  const selected = [];
  const seenFamilies = new Set();
  sorted.forEach((item) => {
    if (selected.length >= limit) return;
    const groups = playClassificationValues(item.play, "playFamily").map((tag) => "family:" + tag.toLowerCase());
    const concept = playConceptKey(item.play?.basePlay);
    if (!groups.length && concept) groups.push("concept:" + concept);
    if (groups.length && groups.every((key) => seenFamilies.has(key)) && selected.length < Math.ceil(limit / 2)) return;
    selected.push(item);
    groups.forEach((key) => seenFamilies.add(key));
  });
  sorted.forEach((item) => {
    if (selected.length >= limit) return;
    if (!selected.some((chosen) => chosen.sig === item.sig)) selected.push(item);
  });
  return selected;
}

function _gpSmartConceptKey(value) {
  return playConceptKey(value);
}

function _gpSmartConceptLabel(play) {
  return playConceptLabel(play?.basePlay);
}

function _gpSmartFindComplementCandidates(target, source, ctx) {
  const candidates = [];
  const seen = new Set();
  matchingConstraintAnswers(ctx.answers, source, target).forEach((play) => {
    if (!ctx.canAddAnswer(play)) return;
    const sig = _gpPlaySignature(play);
    if (seen.has(sig)) return;
    seen.add(sig);
    candidates.push({
      play,
      sig,
      score: _gpSmartBaseScore(play, ctx) + 30,
      reason: "fills missing complement",
    });
  });
  return _gpSmartRankCandidates(candidates, 3);
}

function _gpSmartBuildBalanceInsights(board, ctx) {
  const drafted = _gpDraftAnswers(_gpAllDraftedPlays(board));
  const draftedAnswers = constraintAnswerIndex(drafted);
  const missingMap = new Map();
  const conceptCounts = new Map();

  drafted.forEach((play) => {
    const concept = _gpSmartConceptLabel(play);
    if (concept) {
      const key = _gpSmartConceptKey(concept);
      if (!conceptCounts.has(key)) conceptCounts.set(key, { label: concept, count: 0 });
      conceptCounts.get(key).count += 1;
    }

    playConstraintTerms(play).forEach((target) => {
      const key = _gpSmartConceptKey(target);
      if (!key) return;
      const isDrafted = matchingConstraintAnswers(draftedAnswers, play, target).length;
      if (isDrafted) return;
      if (!missingMap.has(key)) {
        missingMap.set(key, {
          target,
          sources: [],
          candidates: _gpSmartFindComplementCandidates(target, play, ctx),
        });
      }
      const source = _gpSmartPlayLabel(play);
      const item = missingMap.get(key);
      if (!item.sources.includes(source)) item.sources.push(source);
    });
  });

  const missingComplements = Array.from(missingMap.values())
    .sort((a, b) => {
      if (b.candidates.length !== a.candidates.length) return b.candidates.length - a.candidates.length;
      if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
      return a.target.localeCompare(b.target);
    })
    .slice(0, 5);

  const overloadThreshold = drafted.length > 0 ? Math.max(3, Math.ceil(drafted.length * 0.35)) : 0;
  const overloadedConcepts = Array.from(conceptCounts.values())
    .filter((item) => item.count >= overloadThreshold && item.count > 1)
    .map((item) => ({
      ...item,
      pct: drafted.length > 0 ? Math.round((item.count / drafted.length) * 100) : 0,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    })
    .slice(0, 4);

  return {
    draftedCount: drafted.length,
    missingComplements,
    overloadedConcepts,
  };
}

function _gpBuildSmartPlanRecommendations() {
  const board = _gpEnsureBoard();
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw?.opponentName || "";
  const tendency = _gpSmartBuildTendencyContext(opponent);
  const baseCounts = new Map();
  const answers = constraintAnswerIndex(plays);
  const constraintTargets = new Map();
  // Smart Builder transfers by signature. Skip ambiguous rows rather than
  // opening a different play that happens to share the displayed call.
  const sigCounts = new Map();
  const rules = new Map(_gpBucketRules(board).map((rule) => [rule.id, rule]));
  const canRecommend = (play, targetId) => {
    const rule = rules.get(targetId);
    return !rule?.hidden && (!rule?.configured || rule.matches(play)) &&
      _gpPlayAllowedOnBoard(play, board) && sigCounts.get(_gpPlaySignature(play)) === 1;
  };
  const canAddAnswer = (play) => canRecommend(play, "Constraints");
  (plays || []).forEach((play) => {
    const concept = playConceptKey(play?.basePlay);
    if (concept) baseCounts.set(concept, (baseCounts.get(concept) || 0) + 1);
    const sig = _gpPlaySignature(play);
    sigCounts.set(sig, (sigCounts.get(sig) || 0) + 1);
    if (!_gpPlayAllowedOnBoard(play, board)) return;
    for (const term of playConstraintTerms(play)) {
      for (const answer of matchingConstraintAnswers(answers, play, term)) {
        if (!constraintTargets.has(answer)) constraintTargets.set(answer, play);
      }
    }
  });
  const ctx = {
    board,
    opponent,
    tendency,
    tendencyScores: new Map(),
    baseCounts,
    constraintTargets, answers, canAddAnswer,
  };
  const groups = GP_SMART_PLAN_GROUPS.map((group) => {
    const candidates = [];
    (plays || []).forEach((play) => {
      if (!canRecommend(play, group.targetId)) return;
      const result = group.evaluate(play, ctx);
      if (!result) return;
      candidates.push({
        play,
        sig: _gpPlaySignature(play),
        score: result.score,
        reason: result.reason,
      });
    });
    return {
      ...group,
      candidates: _gpSmartRankCandidates(candidates, group.limit),
    };
  });
  const balance = _gpSmartBuildBalanceInsights(board, ctx);
  return {
    opponent,
    tendency,
    balance,
    totalPlays: Array.isArray(plays) ? plays.length : 0,
    groups,
  };
}

function _gpSmartCollectPushItems(recs, opts = {}) {
  const source = recs || _gpBuildSmartPlanRecommendations();
  const limit = Math.max(1, Number(opts.limitPerGroup) || GP_SMART_PUSH_LIMIT_PER_GROUP);
  const seen = new Set();
  const items = [];
  (source.groups || []).forEach((group) => {
    (group.candidates || []).slice(0, limit).forEach((item) => {
      if (!item?.sig || seen.has(item.sig)) return;
      seen.add(item.sig);
      items.push({
        group,
        play: item.play,
        sig: item.sig,
        reason: item.reason,
      });
    });
  });
  return items;
}

function _gpSmartGroupPushItems(items) {
  const groups = [];
  const byId = new Map();
  items.forEach((entry) => {
    const id = entry.group?.id || "smart";
    if (!byId.has(id)) {
      const bucket = { group: entry.group, entries: [] };
      byId.set(id, bucket);
      groups.push(bucket);
    }
    byId.get(id).entries.push(entry);
  });
  return groups;
}

function _gpSmartArg(payload) {
  return escapeAttr(JSON.stringify(payload));
}

function _gpRenderSmartRecommendationRow(group, item) {
  const callHtml = typeof getFullCall === "function"
    ? getFullCall(item.play, { showLineCall: false, showEmoji: true })
    : escapeHtml(item.play?.play || item.play?.basePlay || "Unnamed play");
  const meta = [item.play?.type, item.play?.personnel, item.play?.formation]
    .filter(Boolean)
    .join(" • ");
  return `
    <div class="gp-smart-builder-play">
      <div class="gp-smart-builder-play-copy">
        <div class="gp-smart-builder-call">${callHtml}</div>
        <div class="gp-smart-builder-meta">${escapeHtml([meta, item.reason].filter(Boolean).join(" — "))}</div>
      </div>
      <button class="btn btn-sm" type="button" data-action="addSmartGamePlanRecommendation"
        data-arg="${_gpSmartArg({ groupId: group.id, sig: item.sig })}">Add</button>
    </div>`;
}

function _gpRenderSmartRecommendationGroup(group) {
  const rows = group.candidates.length
    ? group.candidates.map((item) => _gpRenderSmartRecommendationRow(group, item)).join("")
    : `<div class="gp-smart-builder-empty">No matching plays found for this lane yet.</div>`;
  return `
    <section class="gp-smart-builder-group">
      <div class="gp-smart-builder-group-head">
        <div>
          <h4>${escapeHtml(group.icon)} ${escapeHtml(group.label)}</h4>
          <p>${escapeHtml(group.description)}</p>
        </div>
        <button class="btn btn-sm btn-primary" type="button" data-action="addSmartGamePlanRecommendationGroup"
          data-arg="${escapeAttr(group.id)}" ${group.candidates.length === 0 ? "disabled" : ""}>
          Add Top ${group.candidates.length}
        </button>
      </div>
      <div class="gp-smart-builder-target">Target bucket: <strong>${escapeHtml(group.targetLabel)}</strong></div>
      <div class="gp-smart-builder-list">${rows}</div>
    </section>`;
}

function _gpRenderSmartTendencySummary(tendency) {
  if (!tendency) {
    return `
      <div class="gp-smart-builder-tendency is-empty">
        <span class="gp-smart-builder-tendency-label">${escapeHtml(getGameWeek().opponentName || "No active opponent")} · No charted report available. Rankings use play information only.</span>
      </div>`;
  }
  const chips = [];
  if (tendency.topFront[0]) chips.push(`<span class="gp-smart-builder-tendency-chip">${escapeHtml(tendency.topFront[0].term)} front · ${tendency.topFront[0].pct}%</span>`);
  if (tendency.topCoverage[0]) chips.push(`<span class="gp-smart-builder-tendency-chip">${escapeHtml(tendency.topCoverage[0].term)} · ${tendency.topCoverage[0].pct}%</span>`);
  if (tendency.topBlitz[0]) chips.push(`<span class="gp-smart-builder-tendency-chip">${escapeHtml(tendency.topBlitz[0].term)} · ${tendency.topBlitz[0].pct}%</span>`);
  chips.push(`<span class="gp-smart-builder-tendency-chip">${tendency.blitzSample
    ? `${tendency.blitzRate}% blitz · ${tendency.blitzCount}/${tendency.blitzSample} marked`
    : "Blitz uncharted"}</span>`);
  return `
    <div class="gp-smart-builder-tendency">
      <span class="gp-smart-builder-tendency-label">${escapeHtml(tendency.sample)}</span>
      <div class="gp-smart-builder-tendency-items">
        ${chips.join("")}
      </div>
      <span class="gp-smart-builder-tendency-note">All situations inform rankings. Editor rules still control bucket eligibility.</span>
    </div>`;
}

function _gpRenderSmartBalanceComplement(item) {
  const sourceText = item.sources.length > 0
    ? `Requested by ${item.sources.slice(0, 2).join(" / ")}${item.sources.length > 2 ? ` +${item.sources.length - 2} more` : ""}`
    : "Referenced by drafted plays";
  const candidateButtons = item.candidates.length
    ? item.candidates.map((candidate) => `
        <button class="btn btn-sm" type="button" data-action="addSmartGamePlanBalanceComplement"
          data-arg="${_gpSmartArg({ sig: candidate.sig, target: item.target })}">
          Add ${escapeHtml(_gpSmartPlayLabel(candidate.play))}
        </button>`).join("")
    : `<span class="gp-smart-builder-balance-empty">No eligible, unambiguous match. Check the editor and board filters.</span>`;
  return `
    <div class="gp-smart-builder-balance-card">
      <span class="gp-smart-builder-balance-kicker">Missing complement</span>
      <strong>${escapeHtml(item.target)}</strong>
      <span>${escapeHtml(sourceText)}</span>
      <div class="gp-smart-builder-balance-actions">${candidateButtons}</div>
    </div>`;
}

function _gpRenderSmartBalanceOverload(item) {
  return `
    <div class="gp-smart-builder-balance-card is-overload">
      <span class="gp-smart-builder-balance-kicker">Overloaded concept</span>
      <strong>${escapeHtml(item.label)}</strong>
      <span>${item.count} drafted placement${item.count === 1 ? "" : "s"} · ${item.pct}% of the plan</span>
    </div>`;
}

function _gpRenderSmartBalanceInsights(balance) {
  if (!balance || balance.draftedCount === 0) {
    return `
      <section class="gp-smart-builder-balance is-empty">
        <div class="gp-smart-builder-balance-head">
          <h4>Plan Balance</h4>
          <span>Add recommendations to unlock complement and overload checks.</span>
        </div>
      </section>`;
  }
  const issueCount = balance.missingComplements.length + balance.overloadedConcepts.length;
  const cards = [
    ...balance.missingComplements.map(_gpRenderSmartBalanceComplement),
    ...balance.overloadedConcepts.map(_gpRenderSmartBalanceOverload),
  ].join("");
  return `
    <section class="gp-smart-builder-balance ${issueCount === 0 ? "is-clean" : ""}">
      <div class="gp-smart-builder-balance-head">
        <h4>Plan Balance</h4>
        <span>${issueCount === 0
    ? `No missing complements or overloaded concepts in ${balance.draftedCount} drafted play${balance.draftedCount === 1 ? "" : "s"}.`
    : `${issueCount} balance alert${issueCount === 1 ? "" : "s"} across ${balance.draftedCount} drafted play${balance.draftedCount === 1 ? "" : "s"}.`}</span>
      </div>
      ${cards ? `<div class="gp-smart-builder-balance-grid">${cards}</div>` : ""}
    </section>`;
}

function _gpRenderSmartPushActions(recs) {
  const items = _gpSmartCollectPushItems(recs);
  const disabled = items.length === 0 ? "disabled" : "";
  return `
    <section class="gp-smart-builder-push">
      <div class="gp-smart-builder-push-copy">
        <h4>Use Top Picks</h4>
        <span>${items.length} unique call${items.length === 1 ? "" : "s"} selected from the top ${GP_SMART_PUSH_LIMIT_PER_GROUP} in each lane.</span>
      </div>
      <div class="gp-smart-builder-push-actions">
        <button class="btn btn-sm btn-primary" type="button" data-action="addSmartGamePlanTopPicks" ${disabled}>🎯 Board</button>
        <button class="btn btn-sm" type="button" data-action="pushSmartGamePlanRecommendationsToCallSheet" ${disabled}>➡️ Call Sheet</button>
        <button class="btn btn-sm" type="button" data-action="pushSmartGamePlanRecommendationsToScript" ${disabled}>📋 Script</button>
        <button class="btn btn-sm" type="button" data-action="pushSmartGamePlanRecommendationsToWristband" ${disabled}>🃏 Wristband</button>
      </div>
    </section>`;
}

function openSmartGamePlanBuilder() {
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook before building a smart game plan.", { type: "warning" });
    return;
  }
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  closeSmartGamePlanBuilder({ returnFocus: false, immediate: true });
  const recs = _gpBuildSmartPlanRecommendations();
  const totalCandidates = recs.groups.reduce((sum, group) => sum + group.candidates.length, 0);
  const overlay = document.createElement("div");
  overlay.className = "custom-modal-overlay gp-modal-layer gp-smart-builder-overlay";
  overlay.id = "gpSmartBuilderOverlay";
  overlay.scoutKey = scoutReviewKey();
  overlay.recommendationKey = _gpRecommendationKey(recs);
  overlay.innerHTML = `
    <div class="custom-modal custom-modal-wide gp-legacy-modal gp-smart-builder-modal" role="dialog" aria-modal="true" aria-labelledby="gpSmartBuilderTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">🧠</span>
        <h3 class="custom-modal-title" id="gpSmartBuilderTitle">Smart Game Plan Builder</h3>
        <button type="button" class="btn gp-legacy-modal-close" id="gpSmartBuilderCloseBtn" aria-label="Close Smart Game Plan Builder">×</button>
      </div>
      <div class="custom-modal-body gp-modal-scroll gp-smart-builder-body">
        <div class="gp-smart-builder-summary">
          <strong>${totalCandidates}</strong>
          <span>recommended calls from ${recs.totalPlays} playbook plays${recs.opponent ? ` for ${escapeHtml(recs.opponent)}` : ""}</span>
        </div>
        ${_gpRenderSmartTendencySummary(recs.tendency)}
        ${_gpRenderSmartBalanceInsights(recs.balance)}
        ${_gpRenderSmartPushActions(recs)}
        <div class="gp-smart-builder-groups">
          ${recs.groups.map(_gpRenderSmartRecommendationGroup).join("")}
        </div>
      </div>
      <div class="custom-modal-actions">
        <button class="btn btn-sm" type="button" data-action="closeSmartGamePlanBuilder">Close</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.classList.add("visible");
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeSmartGamePlanBuilder();
  });
  overlay.querySelector("#gpSmartBuilderCloseBtn")?.addEventListener("click", closeSmartGamePlanBuilder);
  const closeButton = overlay.querySelector("#gpSmartBuilderCloseBtn");
  const managed = typeof openLayer === "function" && openLayer(overlay, {
      id: "gpSmartBuilderOverlay",
      scrollElement: overlay.querySelector(".gp-smart-builder-body") || overlay,
      blocking: true,
      safeArea: true,
      initialFocus: closeButton || overlay.querySelector(".gp-smart-builder-modal") || overlay,
      onEscape: () => closeSmartGamePlanBuilder(),
      returnFocus,
    });
  if (!managed) {
    if (typeof trapFocus === "function") trapFocus(overlay);
    closeButton?.focus();
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeSmartGamePlanBuilder();
      }
    });
  }
}

function closeSmartGamePlanBuilder(options = {}) {
  const overlay = document.getElementById("gpSmartBuilderOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("gpSmartBuilderOverlay", options);
  overlay.classList.remove("visible");
  if (options.immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

function _gpRecommendationKey(recs) {
  return JSON.stringify([_pbPlaybookWriteSession(), blockedArtifactReviewAuthGeneration,
    recs.groups.map(({ id, candidates }) => [id, candidates]),
    recs.balance.missingComplements.map(({ target, candidates }) => [target, candidates])]);
}

function _gpReviewedRecommendations() {
  const overlay = document.getElementById("gpSmartBuilderOverlay");
  if (!overlay) return null;
  const scoutChanged = overlay.scoutKey !== scoutReviewKey();
  if (!scoutChanged) {
    const recs = _gpBuildSmartPlanRecommendations();
    if (overlay.recommendationKey === _gpRecommendationKey(recs)) return recs;
  }
  closeSmartGamePlanBuilder();
  const reason = scoutChanged ? "The opponent or Scout report changed." : "Recommendations changed.";
  showToast(reason + " Reopen Smart Builder to review.", { type: "warning" });
  return null;
}

function _gpEnsureSmartRecommendationBoxInBoard(board, group) {
  if (!board || !group?.targetId) return;
  if (!board.assignments || typeof board.assignments !== "object") board.assignments = {};
  if (!Array.isArray(board.assignments[group.targetId])) board.assignments[group.targetId] = [];
  const isDefault = GP_DEFAULT_BOXES.some((box) => box.id === group.targetId);
  const isCustom = Array.isArray(board.customBoxes)
    && board.customBoxes.some((box) => box.id === group.targetId);
  if (!isDefault && !isCustom) {
    if (!Array.isArray(board.customBoxes)) board.customBoxes = [];
    board.customBoxes.push({
      id: group.targetId,
      label: group.targetLabel || group.label || group.targetId,
      template: "smart-builder",
    });
  }
}

function _gpAddSmartRecommendations(group, sigs) {
  if (!group?.targetId) return;
  _gpAddSigsToBox(sigs, group.targetId, { method: "Automatic · Smart Builder", smartGroup: group });
}

function addSmartGamePlanRecommendationGroup(groupId) {
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const group = recs.groups.find((item) => item.id === groupId);
  if (!group || group.candidates.length === 0) {
    showToast("No recommendations available for that lane.", { type: "warning" });
    return;
  }
  _gpAddSmartRecommendations(group, group.candidates.map((item) => item.sig));
}

function addSmartGamePlanRecommendation(arg) {
  const data = safeJSONParse(arg, null);
  if (!data?.groupId || !data?.sig) return;
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const group = recs.groups.find((item) => item.id === data.groupId);
  if (!group?.candidates.some((candidate) => candidate.sig === data.sig)) {
    showToast("Recommendations changed. Reopen Smart Builder to review.", { type: "warning" });
    return;
  }
  _gpAddSmartRecommendations(group, [data.sig]);
}

function addSmartGamePlanBalanceComplement(arg) {
  const data = safeJSONParse(arg, null);
  if (!data?.sig) return;
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const group = recs.groups.find((item) => item.id === "constraints");
  const gap = recs.balance.missingComplements.find((item) => playConceptKey(item.target) === playConceptKey(data.target));
  if (!group || !gap?.candidates.some((candidate) => candidate.sig === data.sig)) {
    showToast("This match changed. Reopen Smart Builder to review.", { type: "warning" });
    return;
  }
  _gpAddSmartRecommendations(group, [data.sig]);
}

function addSmartGamePlanTopPicks() {
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const entries = _gpSmartCollectPushItems(recs);
  if (entries.length === 0) {
    showToast("No smart recommendations available yet.", { type: "warning" });
    return;
  }
  let added = 0;
  let skipped = 0;
  const saved = _gpUpdateBoard((board) => {
    entries.forEach((entry) => {
      const group = entry.group;
      if (!group?.targetId) return;
      _gpEnsureSmartRecommendationBoxInBoard(board, group);
      const list = board.assignments[group.targetId];
      const existing = new Set(list.map((play) => _gpAssignmentIdentity(play)));
      const play = _gpFindPlayBySig(entry.sig);
      if (!play || existing.has(_gpAssignmentIdentity(play))) {
        skipped += 1;
        return;
      }
      list.push(
        typeof copyPlayWithSourceIdentity === "function"
          ? copyPlayWithSourceIdentity(play)
          : { ...play },
      );
      _gpRecordPlacement(board, group.targetId, play, "Automatic · Smart Builder top picks");
      existing.add(_gpAssignmentIdentity(play));
      added += 1;
    });
  });
  if (!saved) {
    showToast("Could not save the top picks. Try again.", { type: "warning", duration: 4500, persistent: false });
    return;
  }
  requestRenderGamePlan();
  showToast(
    added > 0
      ? `Added ${added} top pick${added === 1 ? "" : "s"} to the board${skipped > 0 ? ` (${skipped} skipped)` : ""}.`
      : "No top picks added; they may already be on the board.",
    { type: added > 0 ? "success" : "warning", duration: 3500 },
  );
}

function _gpSmartTransferSource(entries = _gpSmartCollectPushItems()) {
  return JSON.stringify([
    blockedArtifactReviewAuthGeneration, _gpActiveOpponentKey(), scoutReviewKey(), _gpEnsureBoard(),
    entries.map(({ group, play }) => [group?.targetId, group?.label, play]),
  ]);
}

async function pushSmartGamePlanRecommendationsToCallSheet() {
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const entries = _gpSmartCollectPushItems(recs);
  if (!entries.length) {
    showToast("No smart recommendations available yet.", { type: "warning" });
    return;
  }
  const destination = _csPrepareTransfer();
  if (!destination) return;

  const source = _gpSmartTransferSource(entries);
  const plan = planCallSheetPlayTransfer(entries.map(({ play, group }) => ({
    play, sourceBoxId: group?.targetId,
  })), { method: "Smart Builder" });
  const confirmed = await showConfirm(renderCallSheetPlayTransferPreview(plan), {
    title: "Push Smart Picks to Call Sheet", icon: "➡️", confirmText: "Push",
  });
  if (!confirmed) return;
  if (!_csTransferIsCurrent(destination) || source !== _gpSmartTransferSource()) {
    _csTransferChanged();
    return;
  }
  finishCallSheetPlayTransfer(plan, false, "Smart Picks transfer undone");
}

async function pushSmartGamePlanRecommendationsToScript() {
  if (_storageArtifactHeldForReview("script", true)) return;
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const entries = _gpSmartCollectPushItems(recs);
  if (!entries.length) {
    showToast("No smart recommendations available yet.", { type: "warning" });
    return;
  }
  const source = _gpSmartTransferSource(entries);
  const saved = getActiveSavedScriptForAutosave();
  const editorState = () => JSON.stringify([activeScriptSaveId, scriptEditorRevision,
    document.getElementById("scriptName")?.value, document.getElementById("scriptDate")?.value, script]);
  const destination = editorState();
  const title = saved?.active.name || "the open Script";
  const opponent = getGameWeek()?.opponentName;
  const periods = _gpSmartGroupPushItems(entries).map(({ group, entries: groupEntries }) => ({
    label: `Smart ${group?.label || "Picks"}${opponent ? ` — vs ${opponent}` : ""}`,
    plays: groupEntries.map(({ play }) => play),
  }));
  const confirmed = await showConfirm(
    `<p>Append ${entries.length} top pick${entries.length === 1 ? "" : "s"} in ${periods.length} new period${periods.length === 1 ? "" : "s"} to <strong>${escapeHtml(title)}</strong>.</p>${_gpRenderHandoffReview(periods)}`,
    { title: "Push Smart Picks to Script", icon: "📋", confirmText: "Push" },
  );
  if (!confirmed || _storageArtifactHeldForReview("script", true)) return;
  const activeSave = getActiveSavedScriptForAutosave()?.active;
  if (saved?.active.id !== activeSave?.id || saved?.active.name !== activeSave?.name ||
      destination !== editorState() || source !== _gpSmartTransferSource()) {
    showToast("The Game Plan or Script changed. Review the transfer again.", { type: "warning" });
    return;
  }

  saveScriptState();
  periods.forEach(({ label, plays }) => {
    script.push({ isSeparator: true, label, id: Date.now() + Math.random() });
    plays.forEach((play) => {
      script.push(copyPlayWithSourceIdentity(_gpStripFlags(_gpExternalPlayCopy(play)), { id: Date.now() + Math.random() }));
    });
  });
  renderScript();
  closeSmartGamePlanBuilder({ returnFocus: false, immediate: true });
  showTab("script");
  const summary = `Added ${entries.length} Smart Builder play${entries.length === 1 ? "" : "s"} to the Script.`;
  if (!saved) {
    showToast(`${summary} Use Save to add it to the Script Library.`, { type: "info" });
  } else if (!flushPendingScriptAutosaveBeforeWorkspaceChange()) {
    showToast(summary + " Changes are still open. Use Save to retry.", { type: "warning" });
  } else {
    showToast(summary, { type: "success" });
  }
}

async function pushSmartGamePlanRecommendationsToWristband() {
  if (_storageArtifactHeldForReview("wristband", true)) return;
  if (wristbandCards.length >= MAX_CARDS) {
    showToast(`Maximum ${MAX_CARDS} wristband cards reached. Remove one first.`, { type: "error" });
    return;
  }
  const recs = _gpReviewedRecommendations();
  if (!recs) return;
  const entries = _gpSmartCollectPushItems(recs);
  if (!entries.length) {
    showToast("No smart recommendations available yet.", { type: "warning" });
    return;
  }
  const source = _gpSmartTransferSource(entries);
  const saved = getActiveSavedWristbandForAutosave();
  const destination = _gpWristbandTransferFingerprint();
  const cellsPerCard = getActiveWristbandCellCount();
  const cellOrder = getWristbandCellIndexesInNumberOrder(cellsPerCard);
  const toAdd = entries.slice(0, cellsPerCard);
  const opponent = getGameWeek()?.opponentName;
  const cardName = opponent ? `Smart Plan vs ${opponent}` : "Smart Plan";
  const trimText = entries.length > cellsPerCard ? ` Only the first ${cellsPerCard} will fit on one card.` : "";
  const review = _gpRenderHandoffReview([{ label: cardName, plays: toAdd.map(({ play }) => play) }]);
  const confirmed = await showConfirm(
    `<p>Build a new card with ${toAdd.length} top smart pick${toAdd.length === 1 ? "" : "s"} in <strong>${escapeHtml(saved?.active.title || "the open Wristband")}</strong>?${trimText}</p>${review}`,
    { title: "Build Smart Wristband", icon: "🃏", confirmText: "Build Card" },
  );
  if (!confirmed || _storageArtifactHeldForReview("wristband", true)) return;
  const activeSave = getActiveSavedWristbandForAutosave()?.active;
  if (saved?.active.id !== activeSave?.id || saved?.active.title !== activeSave?.title ||
      destination !== _gpWristbandTransferFingerprint() || source !== _gpSmartTransferSource()) {
    showToast("The Game Plan or Wristband changed. Review the transfer again.", { type: "warning" });
    return;
  }

  const data = createEmptyWristbandCardData();
  toAdd.forEach(({ play }, index) => {
    data[cellOrder[index]] = copyPlayWithSourceIdentity(_gpStripFlags(_gpExternalPlayCopy(play)));
  });
  mutateWristbandState(() => {
    wristbandCards.push({ id: createPlayId("wb-card"), name: cardName, data, cardColor: "#dff3e3" });
    currentCardIndex = wristbandCards.length - 1;
  }, { updateCardColorPicker: true });
  if (!wristbandType) startClassicWristband();
  closeSmartGamePlanBuilder({ returnFocus: false, immediate: true });
  showTab("wristband");
  focusWristbandCardTab();

  const summary = `Created wristband card "${cardName}" with ${toAdd.length} play${toAdd.length === 1 ? "" : "s"}.`;
  if (!saved) {
    showToast(`${summary} Use Save to add it to the Wristband Library.`, { type: "info" });
  } else if (!flushPendingWristbandAutosaveBeforeWorkspaceChange()) {
    showToast(summary + " Changes are still open. Use Save to retry.", { type: "warning" });
  } else {
    showToast(summary, { type: "success" });
  }
}
/* -------------------------------------------------------------------------
   Add Bucket — template-driven custom box creator
   ------------------------------------------------------------------------- */

const GP_BUCKET_TEMPLATES = [
  {
    id: "blank", icon: "📦", label: "Blank Bucket",
    description: "Free-form box. Add any plays you want.",
    promptName: "Bucket name:", defaultName: ""
  },
  {
    id: "down-distance", icon: "🔢", label: "Down & Distance",
    description: "Auto-target plays for a specific down/distance situation.",
    fields: [
      { key: "preferredDown", label: "Down" },
      { key: "preferredDistance", label: "Distance" },
    ]
  },
  {
    id: "field-position", icon: "🟩", label: "Field Position",
    description: "Auto-target plays preferred for a specific zone of the field.",
    fields: [
      {
        key: "preferredFieldPosition", label: "Position"
      },
    ]
  },
  {
    id: "situation", icon: "🕒", label: "Special Situation",
    description: "Choose a situation from Play Editor preferences.",
    fields: [
      {
        key: "preferredSituation", label: "Situation"
      },
    ]
  },
  {
    id: "tempo", icon: "⏱️", label: "Tempo Group",
    description: "Group plays by tempo designation.",
    fields: [{ key: "tempo", label: "Tempo", source: "tempo" }]
  },
  {
    id: "personnel", icon: "🧮", label: "Personnel Group",
    description: "Group plays by personnel.",
    fields: [{ key: "personnel", label: "Personnel", source: "personnel" }]
  },
  {
    id: "formation", icon: "📐", label: "Formation Group",
    description: "Group plays by formation.",
    fields: [{ key: "formation", label: "Formation", source: "formation" }]
  },
  {
    id: "vs-coverage", icon: "🛡️", label: "vs. Defense",
    description: "Plays tagged good vs. specific fronts/coverages.",
    fields: [
      { key: "vsTag", label: "Versus", options: ["Man", "Bear", "Okie"] },
    ]
  },
  {
    id: "must-haves", icon: "⭐", label: "Must Haves",
    description: "Free-form list of staple plays you must run this game.",
    promptName: "Bucket name:", defaultName: "Must Haves"
  },
  {
    id: "openers", icon: "🚀", label: "Openers / Script",
    description: "First 10–15 scripted plays.",
    promptName: "Bucket name:", defaultName: "Openers"
  },
];

function _gpUniqueValues(field) {
  if (!Array.isArray(plays)) return [];
  const seen = new Set();
  plays.forEach((p) => {
    const v = p[field];
    if (v && typeof v === "string") seen.add(v.trim());
  });
  return Array.from(seen).sort();
}

async function openGamePlanAddBucket() {
  const items = GP_BUCKET_TEMPLATES.map((t) => ({
    value: t.id,
    label: `${t.icon}  ${t.label} — ${t.description}`,
  }));
  const choice = await showListPicker(
    "Pick a bucket template:",
    items,
    { title: "➕ Add Bucket", icon: "➕" },
  );
  if (!choice) return;
  const template = GP_BUCKET_TEMPLATES.find((t) => t.id === choice);
  if (!template) return;
  await _gpCreateBucketFromTemplate(template);
}

async function _gpCreateBucketFromTemplate(template) {
  // Resolve dynamic field values via per-field pickers
  const filterCriteria = {};
  let dynamicLabelPart = "";
  if (Array.isArray(template.fields)) {
    for (const field of template.fields) {
      let opts = Object.hasOwn(PLAY_PREFERENCES, field.key) ? playPreferenceOptions(field.key) : field.options;
      if (!opts && field.source) opts = _gpUniqueValues(field.source);
      if (!opts || opts.length === 0) {
        showToast(`No values found for ${field.label}.`, { type: "warning" });
        return;
      }
      const picked = await showListPicker(
        `Pick ${field.label}:`,
        opts.map((o) => ({ value: o, label: o })),
        { title: `${template.icon} ${template.label}`, icon: template.icon },
      );
      if (!picked) return;
      filterCriteria[field.key] = picked;
      dynamicLabelPart = dynamicLabelPart ? `${dynamicLabelPart} · ${picked}` : picked;
    }
  }

  // Compose default name
  let defaultName = template.defaultName || "";
  if (!defaultName) {
    if (template.id === "down-distance") defaultName = `${formatDownOrdinal(filterCriteria.preferredDown)} & ${filterCriteria.preferredDistance}`;
    else if (template.id === "field-position") defaultName = filterCriteria.preferredFieldPosition;
    else if (template.id === "situation") defaultName = filterCriteria.preferredSituation;
    else if (template.id === "tempo") defaultName = `${filterCriteria.tempo} Tempo`;
    else if (template.id === "personnel") defaultName = `${filterCriteria.personnel} Pers`;
    else if (template.id === "formation") defaultName = filterCriteria.formation;
    else if (template.id === "vs-coverage") defaultName = `vs ${filterCriteria.vsTag}`;
  }
  const name = await showPrompt("Bucket name:", defaultName, {
    title: `${template.icon} ${template.label}`,
    icon: template.icon,
    placeholder: "Bucket name",
  });
  if (!name || !name.trim()) return;
  const trimmed = name.trim();

  // Generate unique id
  const board = _gpEnsureBoard();
  const taken = new Set([
    ...GP_DEFAULT_BOXES.map((b) => b.id),
    ...(board.customBoxes || []).map((b) => b.id),
    GP_HOLDING_ID,
  ]);
  let id = trimmed;
  let n = 2;
  while (taken.has(id)) id = `${trimmed} ${n++}`;

  _gpUpdateBoard((b) => {
    b.customBoxes = b.customBoxes || [];
    b.customBoxes.push({ id, label: trimmed, template: template.id, criteria: filterCriteria });
    b.assignments[id] = [];
  });

  // Auto-fill if a template specified criteria
  if (template.fields && Array.isArray(plays) && plays.length > 0) {
    const matches = plays.filter((p) => _gpPlayMatchesTemplateCriteria(p, template.id, filterCriteria));
    if (matches.length > 0) {
      const ok = await showConfirm(
        `Found <strong>${matches.length}</strong> play${matches.length === 1 ? "" : "s"} matching this template. Add them all to the new bucket?`,
        { title: "Auto-fill bucket?", icon: "✨", confirmText: `Add ${matches.length}`, cancelText: "Skip" },
      );
      if (ok) {
        _gpAddSigsToBox(matches.map(_gpPlaySignature), id, { method: "Automatic · Bucket template" });
        showToast(`Added ${matches.length} plays to “${trimmed}”`, { type: "success" });
      }
    } else {
      showToast(`Bucket “${trimmed}” added (no matching plays yet)`, { type: "info" });
    }
  } else {
    showToast(`Added bucket “${trimmed}”`, { type: "success" });
  }
  renderGamePlan();
}

function _gpPlayMatchesTemplateCriteria(play, templateId, criteria) {
  if (!play || !criteria) return false;
  if (templateId === "vs-coverage") {
    if (criteria.vsTag === "Man") return !!play.goodVsMan;
    if (criteria.vsTag === "Bear") return !!play.goodVsBear;
    if (criteria.vsTag === "Okie") return !!play.goodVsOkie;
    return false;
  }
  return Object.entries(criteria).every(([key, value]) => Object.hasOwn(PLAY_PREFERENCES, key)
    ? playPreferenceMatches(play, key, [value])
    : (play[key] || "") === value);
}
/* -------------------------------------------------------------------------
   Plan Health Score
   ------------------------------------------------------------------------- */


/* -------------------------------------------------------------------------
   Player Touch Tracker
   ------------------------------------------------------------------------- */


// True if a play matches the active spotlight (used to highlight plays in boxes).


/* -------------------------------------------------------------------------
   Coverage Matrix (heatmap: rows = boxes, cols = scenarios)
   ------------------------------------------------------------------------- */


/* -------------------------------------------------------------------------
   Tendency Mirror — match opponent defensive tendencies vs offense plan
   ------------------------------------------------------------------------- */
