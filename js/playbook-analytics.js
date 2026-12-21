/* =========================================================================
   Playbook Data Health Center
   Review-only checks for duplicate calls and missing critical play fields.
   ========================================================================= */

const PLAYBOOK_HEALTH_CRITICAL_FIELDS = [
  { key: "type", label: "Play Type" },
  { key: "personnel", label: "Personnel" },
  { key: "formation", label: "Formation" },
  { key: "play", label: "Play Name" },
  { key: "basePlay", label: "Base Play" },
  { key: "preferredDown", label: "Preferred Down" },
  { key: "preferredDistance", label: "Preferred Distance" },
  { key: "preferredFieldPosition", label: "Field Position" },
];

const PLAYBOOK_HEALTH_VOCAB_FIELDS = [
  { key: "formation", label: "Formation", keys: ["formation"] },
  { key: "personnel", label: "Personnel", keys: ["personnel"], spelling: "textOnly" },
  { key: "basePlay", label: "Base Play", keys: ["basePlay"] },
  {
    key: "formationTags",
    label: "Formation Tags",
    keys: ["formTag1", "formTag2"],
    sanitizeKey: "formTag1",
  },
  {
    key: "playTags",
    label: "Play Tags",
    keys: ["playTag1", "playTag2"],
    sanitizeKey: "playTag1",
  },
];

const PLAYBOOK_HEALTH_CATEGORY_DEFAULT_MAX = 10;

const PLAYBOOK_HEALTH_CSV_GROUPS = [
  {
    key: "identity",
    title: "Required identity columns",
    priority: "High",
    fields: ["type", "personnel", "formation", "play"],
    actionKey: "formation",
    threshold: 1,
  },
  {
    key: "routing",
    title: "Call sheet routing columns",
    priority: "High",
    fields: [
      "preferredDown",
      "preferredDistance",
      "preferredFieldPosition",
      "preferredSituation",
      "preferredHash",
    ],
    actionKey: "preferredDown",
    threshold: 0.7,
  },
  {
    key: "concepts",
    title: "Concept and tag columns",
    priority: "Medium",
    fields: ["basePlay", "formTag1", "formTag2", "playTag1", "playTag2"],
    actionKey: "basePlay",
    threshold: 0.45,
  },
  {
    key: "practiceLooks",
    title: "Practice look columns",
    priority: "Low",
    fields: [
      "practiceFront",
      "practiceDefense",
      "practiceCoverage",
      "practiceBlitz",
      "practiceStunt",
    ],
    actionKey: "practiceFront",
    threshold: 0.3,
  },
];

const PLAYBOOK_HEALTH_CSV_VALUE_RULES = Object.entries(PLAY_PREFERENCES).map(([key, choices]) => ({
  key,
  label: key[0].toUpperCase() + key.slice(1),
  allowed: [...choices.map((value) => value.toLowerCase()), ...Object.keys(PLAY_PREFERENCE_ALIASES[key])],
  expected: choices.join(", "),
}));

function _pbHealthNorm(value) {
  if (typeof normalizePlayCompareValue === "function") {
    return normalizePlayCompareValue(value, { spaced: true });
  }
  if (typeof _sanitizeComparableValue === "function") {
    return _sanitizeComparableValue(value).spaced;
  }
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function _pbHealthCompactNorm(value) {
  if (typeof normalizePlayCompareValue === "function") {
    return normalizePlayCompareValue(value);
  }
  if (typeof _sanitizeComparableValue === "function") {
    return _sanitizeComparableValue(value).compact;
  }
  return _pbHealthNorm(value).replace(/\s+/g, "");
}

function _pbHealthExactKey(play) {
  // Compare the full call. Labels, notes and coaching preferences alone
  // do not distinguish two calls. Unnamed rows need missing-field review.
  return String(play?.play || "").trim() ? workflowCallKey(play) : "";
}

function _pbHealthNearKey(play) {
  const formation = _pbHealthNorm(play?.formation);
  const playName = _pbHealthNorm(play?.play);
  if (!formation || !playName) return "";
  return `${_pbHealthCompactNorm(play?.formation)}|${_pbHealthCompactNorm(play?.play)}`;
}

function _pbHealthGroupBy(entries, keyFn) {
  const map = new Map();
  entries.forEach((entry) => {
    const key = keyFn(entry.play);
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  });
  return Array.from(map.values()).filter((group) => group.length > 1);
}

function _pbHealthDisplayValue(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function _pbHealthFieldLabel(key) {
  const def = SANITIZE_FIELDS.find((field) => field.key === key);
  return def?.label || key;
}

function _pbHealthVocabEntries(entries, field) {
  const values = [];
  entries.forEach(({ play, index }) => {
    field.keys.forEach((key) => {
      const value = _pbHealthDisplayValue(play?.[key]);
      const norm = _pbHealthNorm(value);
      if (!norm) return;
      values.push({ field, key, value, norm, play, index });
    });
  });
  return values;
}

function _pbHealthDetectCasing(entries) {
  const issues = [];
  PLAYBOOK_HEALTH_VOCAB_FIELDS.forEach((field) => {
    const byNorm = new Map();
    _pbHealthVocabEntries(entries, field).forEach((entry) => {
      if (!byNorm.has(entry.norm)) byNorm.set(entry.norm, []);
      byNorm.get(entry.norm).push(entry);
    });
    byNorm.forEach((items, norm) => {
      const byValue = new Map();
      items.forEach((item) => {
        if (!byValue.has(item.value)) byValue.set(item.value, []);
        byValue.get(item.value).push(item);
      });
      if (byValue.size < 2) return;
      const variants = Array.from(byValue.entries())
        .map(([value, variantItems]) => ({
          value,
          count: variantItems.length,
          items: variantItems,
        }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      issues.push({
        type: "casing",
        field,
        norm,
        count: items.length,
        variants,
      });
    });
  });
  return issues
    .sort((a, b) => b.variants.length - a.variants.length || b.count - a.count)
    .slice(0, 24);
}

function _pbHealthSpellThreshold(value) {
  const len = String(value || "").length;
  if (len <= 4) return 1;
  if (len <= 7) return 2;
  return 3;
}

function _pbHealthUniqueVocabulary(entries, field) {
  const byNorm = new Map();
  _pbHealthVocabEntries(entries, field).forEach((entry) => {
    if (!byNorm.has(entry.norm)) {
      byNorm.set(entry.norm, {
        norm: entry.norm,
        value: entry.value,
        count: 0,
        items: [],
      });
    }
    const bucket = byNorm.get(entry.norm);
    bucket.count += 1;
    bucket.items.push(entry);
    if (entry.value.length < bucket.value.length) bucket.value = entry.value;
  });
  return Array.from(byNorm.values())
    .filter((item) => item.norm.length >= 4)
    .sort((a, b) => a.norm.localeCompare(b.norm));
}

function _pbHealthDetectSpelling(entries) {
  const issues = [];
  PLAYBOOK_HEALTH_VOCAB_FIELDS.forEach((field) => {
    if (field.spelling === false) return;
    const values = _pbHealthUniqueVocabulary(entries, field).filter(
      (item) => field.spelling !== "textOnly" || !/\d/.test(item.norm),
    );
    const byFirst = new Map();
    values.forEach((item) => {
      const first = item.norm.charAt(0);
      if (!byFirst.has(first)) byFirst.set(first, []);
      byFirst.get(first).push(item);
    });

    const fieldIssues = [];
    byFirst.forEach((bucket) => {
      for (let i = 0; i < bucket.length; i += 1) {
        for (let j = i + 1; j < bucket.length; j += 1) {
          const a = bucket[i];
          const b = bucket[j];
          const threshold = Math.min(
            _pbHealthSpellThreshold(a.norm),
            _pbHealthSpellThreshold(b.norm),
          );
          const aCompact = _pbHealthCompactNorm(a.value);
          const bCompact = _pbHealthCompactNorm(b.value);
          if (
            Math.abs(a.norm.length - b.norm.length) > threshold &&
            Math.abs(aCompact.length - bCompact.length) > threshold
          ) continue;
          if (a.norm.startsWith(b.norm) || b.norm.startsWith(a.norm)) continue;
          const distance = Math.min(
            _sanitizeLevenshtein(a.norm, b.norm, threshold),
            _sanitizeLevenshtein(aCompact, bCompact, threshold),
          );
          if (distance <= 0 || distance > threshold) continue;
          fieldIssues.push({
            type: "spelling",
            field,
            distance,
            count: a.count + b.count,
            values: [a, b],
          });
          if (fieldIssues.length >= 80) break;
        }
        if (fieldIssues.length >= 80) break;
      }
    });

    fieldIssues.sort(
      (a, b) =>
        a.distance - b.distance ||
        b.count - a.count ||
        a.values[0].norm.localeCompare(b.values[0].norm),
    );
    issues.push(...fieldIssues.slice(0, 8));
  });
  return issues.slice(0, 24);
}

function _pbHealthCategoryName(cat) {
  if (!cat) return "";
  if (typeof getCategoryDisplayName === "function") return getCategoryDisplayName(cat);
  return cat.name || cat.id || "";
}

function _pbHealthCategoryPage(cat) {
  if (typeof CALLSHEET_FRONT !== "undefined" && CALLSHEET_FRONT.some((item) => item.id === cat.id)) {
    return "Front";
  }
  if (typeof CALLSHEET_BACK !== "undefined" && CALLSHEET_BACK.some((item) => item.id === cat.id)) {
    return "Back";
  }
  return "Call Sheet";
}

function _pbHealthCategoryIsAuto(cat) {
  if (!cat) return false;
  if (cat.criteria) return true;
  if (cat.custom) return false;
  if (cat.playerSpecific) return true;
  return !cat.manual && Boolean(
    cat.playType ||
    cat.down ||
    cat.distance ||
    cat.position ||
    cat.situation,
  );
}

function _pbHealthCategoryCleanupKey(cat) {
  if (cat?.criteria?.situation?.length) return "preferredSituation";
  if (cat?.criteria?.fieldPosition?.length) return "preferredFieldPosition";
  if (cat?.criteria?.coverage?.length) return "practiceCoverage";
  if (cat?.criteria?.keyPlayer || cat?.playerSpecific) return "keyPlayerName1";
  if (cat?.playType) return "type";
  if (cat?.position) return "preferredFieldPosition";
  if (cat?.situation) return "preferredSituation";
  if (cat?.distance) return "preferredDistance";
  if (cat?.down) return "preferredDown";
  return "preferredDown";
}

function _pbHealthCategoryLimit(cat) {
  const savedTarget =
    typeof csTargets !== "undefined" && csTargets && csTargets[cat.id] !== undefined
      ? Number(csTargets[cat.id])
      : 0;
  if (Number.isFinite(savedTarget) && savedTarget > 0) return Math.floor(savedTarget);
  const visionMax =
    typeof VISION_2026 !== "undefined" &&
      VISION_2026?.bucketTargets &&
      Number.isFinite(Number(VISION_2026.bucketTargets.targetMax))
      ? Number(VISION_2026.bucketTargets.targetMax)
      : PLAYBOOK_HEALTH_CATEGORY_DEFAULT_MAX;
  return Math.max(1, Math.floor(visionMax));
}

function _pbHealthCategoryPlayKey(play, index) {
  if (typeof callSheetAutoFillKey === "function") {
    try {
      const key = callSheetAutoFillKey(play);
      if (key) return key;
    } catch (_err) {
      // Fall through to the local identity key.
    }
  }
  return _pbHealthExactKey(play) || `row-${index}`;
}

function _pbHealthAnalyzeCategories(entries) {
  const categories =
    typeof CALLSHEET_CATEGORIES !== "undefined" && Array.isArray(CALLSHEET_CATEGORIES)
      ? getCallSheetTransferCategories().filter(_pbHealthCategoryIsAuto)
      : [];
  if (!categories.length) {
    return {
      available: false,
      categories: [],
      coverage: [],
      unused: [],
      overloaded: [],
      unmatchedRows: [],
      issueCount: 0,
      totalPlaced: 0,
    };
  }

  const categoryIds = new Set(categories.map((cat) => cat.id));
  const byCategory = new Map(categories.map((cat) => [cat.id, new Map()]));
  const playerTargets =
    typeof buildPlayerCategoryAutoFillTargets === "function"
      ? buildPlayerCategoryAutoFillTargets(entries, { getPlay: (entry) => entry.play })
      : [];
  const unmatchedRows = [];

  entries.forEach((entry, index) => {
    const targets = new Set();
    if (typeof findMatchingCategories === "function") {
      try {
        findMatchingCategories(entry.play).forEach((id) => targets.add(id));
      } catch (_err) {
        // Ignore a single bad row so the rest of the health report can render.
      }
    }
    (playerTargets[index] || new Set()).forEach((id) => targets.add(id));

    const autoTargets = Array.from(targets).filter((id) => categoryIds.has(id));
    if (!autoTargets.length) {
      unmatchedRows.push(entry);
      return;
    }
    autoTargets.forEach((id) => {
      const bucket = byCategory.get(id);
      if (!bucket) return;
      const key = _pbHealthCategoryPlayKey(entry.play, entry.index);
      if (!bucket.has(key)) bucket.set(key, entry);
    });
  });

  const coverage = categories
    .map((cat) => {
      const items = Array.from((byCategory.get(cat.id) || new Map()).values());
      const limit = _pbHealthCategoryLimit(cat);
      return {
        cat,
        id: cat.id,
        name: _pbHealthCategoryName(cat),
        page: _pbHealthCategoryPage(cat),
        cleanupKey: _pbHealthCategoryCleanupKey(cat),
        items,
        count: items.length,
        limit,
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const unused = coverage
    .filter((item) => item.count === 0 && !item.cat.playerSpecific)
    .sort((a, b) => a.page.localeCompare(b.page) || a.name.localeCompare(b.name));
  const overloaded = coverage
    .filter((item) => item.count > item.limit)
    .sort((a, b) => (b.count - b.limit) - (a.count - a.limit) || b.count - a.count);
  const totalPlaced = coverage.reduce((sum, item) => sum + item.count, 0);

  return {
    available: true,
    categories,
    coverage,
    unused,
    overloaded,
    unmatchedRows,
    issueCount: unused.length + overloaded.length + unmatchedRows.length,
    totalPlaced,
  };
}

function _pbHealthCsvSplitValues(value) {
  if (typeof splitPreferredValues === "function") return splitPreferredValues(value);
  return String(value || "")
    .split(/[,|;\/]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function _pbHealthFieldStats(entries, key) {
  const samples = [];
  let filled = 0;
  entries.forEach((entry) => {
    const value = _pbHealthDisplayValue(entry.play?.[key]);
    if (value) {
      filled += 1;
      if (samples.length < 4) samples.push({ ...entry, value });
    }
  });
  const total = entries.length;
  const missing = Math.max(0, total - filled);
  return {
    key,
    label: _pbHealthFieldLabel(key),
    filled,
    missing,
    total,
    coverage: total ? filled / total : 0,
    samples,
  };
}

function _pbHealthBuildFieldStats(entries) {
  const keys = new Set([
    ...PLAYBOOK_HEALTH_CRITICAL_FIELDS.map((field) => field.key),
    ...PLAYBOOK_HEALTH_CSV_GROUPS.flatMap((group) => group.fields),
    ...PLAYBOOK_HEALTH_CSV_VALUE_RULES.map((rule) => rule.key),
  ]);
  const stats = {};
  keys.forEach((key) => {
    stats[key] = _pbHealthFieldStats(entries, key);
  });
  return stats;
}

function _pbHealthCsvFormatFieldList(fields, stats) {
  return fields
    .map((key) => {
      const stat = stats[key] || { label: _pbHealthFieldLabel(key), missing: 0, total: 0 };
      return `${stat.label} (${stat.missing}/${stat.total} missing)`;
    })
    .join(", ");
}

function _pbHealthCsvInvalidValues(entries) {
  const issues = [];
  PLAYBOOK_HEALTH_CSV_VALUE_RULES.forEach((rule) => {
    // Team-authored situations and zones have an open vocabulary in the editor.
    if (rule.key === "preferredSituation" || rule.key === "preferredFieldPosition") return;
    const allowed = new Set(rule.allowed);
    const byValue = new Map();
    entries.forEach((entry) => {
      _pbHealthCsvSplitValues(entry.play?.[rule.key]).forEach((value) => {
        if (allowed.has(value)) return;
        if (!byValue.has(value)) {
          byValue.set(value, {
            value,
            count: 0,
            items: [],
          });
        }
        const bucket = byValue.get(value);
        bucket.count += 1;
        if (bucket.items.length < 4) bucket.items.push(entry);
      });
    });
    const values = Array.from(byValue.values())
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, 5);
    if (values.length) {
      issues.push({
        rule,
        fieldKey: rule.key,
        label: rule.label,
        expected: rule.expected,
        values,
        count: values.reduce((sum, item) => sum + item.count, 0),
      });
    }
  });
  return issues;
}

function _pbHealthAnalyzeCsvRecommendations(analysis) {
  const entries = analysis.entries;
  const stats = _pbHealthBuildFieldStats(entries);
  const recommendations = [];
  const addRecommendation = (rec) => {
    recommendations.push({
      priority: "Medium",
      actionType: "field",
      actionKey: "preferredDown",
      actionLabel: "Clean Field",
      fields: [],
      samples: [],
      ...rec,
    });
  };

  const identityMissing = PLAYBOOK_HEALTH_CSV_GROUPS[0].fields.filter(
    (key) => (stats[key]?.missing || 0) > 0,
  );
  if (identityMissing.length) {
    addRecommendation({
      priority: "High",
      title: "Fix required identity columns in the source CSV",
      detail: _pbHealthCsvFormatFieldList(identityMissing, stats),
      actionKey: identityMissing[0],
      actionLabel: "Fix Identity",
      fields: identityMissing,
    });
  }

  PLAYBOOK_HEALTH_CSV_GROUPS.slice(1).forEach((group) => {
    const groupStats = group.fields.map((key) => stats[key]).filter(Boolean);
    const averageCoverage = groupStats.length
      ? groupStats.reduce((sum, stat) => sum + stat.coverage, 0) / groupStats.length
      : 0;
    const emptyFields = groupStats.filter((stat) => stat.filled === 0);
    if (averageCoverage >= group.threshold && emptyFields.length === 0) return;
    const actionLabel = emptyFields.length ? "Add Columns" : "Fill Values";
    const detail = emptyFields.length
      ? `These columns look empty or absent: ${emptyFields.map((stat) => stat.label).join(", ")}.`
      : `${Math.round(averageCoverage * 100)}% average coverage across ${group.fields.length} columns.`;
    addRecommendation({
      priority: group.priority,
      title: `${group.title} need cleanup`,
      detail,
      actionKey: group.actionKey,
      actionLabel,
      fields: group.fields,
    });
  });

  const invalidValueIssues = _pbHealthCsvInvalidValues(entries);
  invalidValueIssues.forEach((issue) => {
    addRecommendation({
      priority: "High",
      title: `Normalize ${issue.label} values`,
      detail: `Expected ${issue.expected}. Found ${issue.count} value${issue.count === 1 ? "" : "s"} that will not route cleanly.`,
      actionKey: issue.fieldKey,
      actionLabel: "Normalize",
      fields: [issue.fieldKey],
      invalidValues: issue.values,
      samples: issue.values.flatMap((value) => value.items).slice(0, 4),
    });
  });

  if (analysis.exactGroups.length) {
    addRecommendation({
      priority: "Medium",
      title: "Review matching calls in the source CSV",
      detail: `${analysis.exactGroups.length} exact duplicate group${analysis.exactGroups.length === 1 ? "" : "s"} found after import. Compare coaching preferences and assignments before merging.`,
      actionType: "edit",
      actionKey: String(analysis.exactGroups[0][0].index),
      actionLabel: "Review Rows",
      samples: analysis.exactGroups[0].slice(0, 4),
    });
  }

  if (analysis.categoryAnalysis?.unmatchedRows?.length) {
    addRecommendation({
      priority: "High",
      title: "Add routing fields for unrouted plays",
      detail: `${analysis.categoryAnalysis.unmatchedRows.length} play${analysis.categoryAnalysis.unmatchedRows.length === 1 ? "" : "s"} do not land in any auto call sheet category.`,
      actionKey: "preferredDown",
      actionLabel: "Add Routing",
      fields: ["preferredDown", "preferredDistance", "preferredFieldPosition", "type"],
      samples: analysis.categoryAnalysis.unmatchedRows.slice(0, 4),
    });
  }

  if (recommendations.length) {
    addRecommendation({
      priority: "Low",
      title: "Re-export from the BCOffense template after cleanup",
      detail: "Use the offensive template headers so future imports map every column predictably.",
      actionType: "download",
      actionKey: "offense",
      actionLabel: "Template",
    });
  }

  recommendations.sort((a, b) => {
    const rank = { High: 0, Medium: 1, Low: 2 };
    return (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9);
  });

  return {
    stats,
    invalidValueIssues,
    recommendations,
    issueCount: recommendations.filter((rec) => rec.priority !== "Low").length,
  };
}

function _pbHealthAnalyze() {
  const entries = Array.isArray(plays)
    ? plays.map((play, index) => ({ play, index }))
    : [];
  const exactGroups = _pbHealthGroupBy(entries, _pbHealthExactKey);
  const nearGroups = _pbHealthGroupBy(entries, _pbHealthNearKey).filter((group) => {
    const exactKeys = new Set(group.map((entry) => _pbHealthExactKey(entry.play)));
    return exactKeys.size > 1;
  });
  const missingByField = PLAYBOOK_HEALTH_CRITICAL_FIELDS.map((field) => {
    const items = entries.filter(({ play }) => _sanitizeIsEmpty(play, field.key));
    return { ...field, count: items.length, items };
  });
  const missingRows = entries
    .map((entry) => ({
      ...entry,
      fields: PLAYBOOK_HEALTH_CRITICAL_FIELDS.filter((field) =>
        _sanitizeIsEmpty(entry.play, field.key),
      ),
    }))
    .filter((entry) => entry.fields.length > 0);
  const casingGroups = _pbHealthDetectCasing(entries);
  const spellingGroups = _pbHealthDetectSpelling(entries);
  const vocabularyIssues = casingGroups.length + spellingGroups.length;
  const categoryAnalysis = _pbHealthAnalyzeCategories(entries);
  const analysis = {
    entries,
    exactGroups,
    nearGroups,
    missingByField,
    missingRows,
    casingGroups,
    spellingGroups,
    vocabularyIssues,
    categoryAnalysis,
  };
  const csvAnalysis = _pbHealthAnalyzeCsvRecommendations(analysis);
  const exactDuplicateItems = exactGroups.reduce((sum, group) => sum + group.length, 0);
  const nearDuplicateItems = nearGroups.reduce((sum, group) => sum + group.length, 0);
  const score = Math.max(
    0,
    100 -
    exactGroups.length * 10 -
    nearGroups.length * 6 -
    missingRows.length * 3 -
    vocabularyIssues * 4 -
    categoryAnalysis.issueCount * 2 -
    csvAnalysis.issueCount * 2,
  );
  return {
    ...analysis,
    csvAnalysis,
    exactDuplicateItems,
    nearDuplicateItems,
    score,
  };
}

// Compare the saved version with the same approved version today. A missing
// link never authorizes guessing by name or substituting the primary call.
function _pbSavedCallReview(row, variant, shift) {
  const source = resolveWorkflowPlay(row);
  if (!source) return { saved: row, reasons: ["No unique Playbook match"] };
  const reasons = [];
  const saved = variant === "base" || !getPlayPersonnelVariant(row, variant)
    ? row : getEffectivePlayVariant(row, variant);
  if (shift && !isAvailablePreShift(row, shift, "")) {
    reasons.push("Pre-Shift “" + shift + "” removed");
  }
  if (variant !== "base" && !getPlayPersonnelVariant(source, variant)) {
    reasons.push("Personnel package unavailable · " + (getPlayPersonnelVariant(row, variant)?.personnel || variant));
    return { saved, reasons };
  }
  const current = variant === "base" ? source : getEffectivePlayVariant(source, variant);
  const compare = { normalizeCase: true };
  for (const key of WORKFLOW_CALL_FIELDS) {
    if (normalizePlayIdentityValue(saved[key], compare) === normalizePlayIdentityValue(current[key], compare)) continue;
    reasons.push(_pbHealthFieldLabel(key) + " · " + (_pbHealthDisplayValue(saved[key]) || "—") +
      " → " + (_pbHealthDisplayValue(current[key]) || "—"));
  }
  return { saved, reasons };
}

// Run only on request. Avoid document loaders that refresh, repair or save.
function _pbScanSavedCalls() {
  const groups = [];
  const skipped = [];
  let total = 0;
  let flagged = 0;
  function scan(label, read) {
    try {
      read();
    } catch {
      skipped.push(label);
    }
  }
  function documentRows(title) {
    const rows = [];
    return (location, row, shift, variant = getRequestedPersonnelVariantId(row)) => {
      if (!row || row.isSeparator || row.isBlank || row._blank || row._divider) return;
      const selected = String(shift || "").trim();
      const { saved, reasons } = _pbSavedCallReview(row, variant, selected);
      total++;
      if (!reasons.length) return;
      flagged++;
      if (!rows.length) groups.push({ title, rows });
      rows.push({ location, saved, selected, reasons });
    };
  }
  scan("Saved practices", () => {
    for (const practice of getActiveSavedScripts({ repair: false, throwOnError: true })) {
      const add = documentRows(["Practice", practice.name, practice.date].filter(Boolean).join(" · "));
      practice.plays.forEach((row, i) => add("Row " + (i + 1), row, row?.scriptPreShift));
    }
  });
  scan("Wristbands", () => {
    for (const band of storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [], { throwOnError: true })) {
      if (!Array.isArray(band?.cards)) {
        skipped.push(band?.title || "Untitled wristband");
        continue;
      }
      const add = documentRows("Wristband · " + (band.title || "Untitled"));
      band.cards.forEach((card, index) => {
        for (const { play, custom, cellIdx } of getWristbandRecordCells(band, index)) {
          const number = getWristbandRecordCellNumber(band, index, cellIdx);
          add("Card " + (index + 1) + " · #" + number, play, custom?.playPreShift, getWristbandVariantId(play, custom));
        }
      });
    }
  });
  scan("Call Sheet", () => {
    const { sheet, categories, settings, label, unavailable } = _pbAuditSheet();
    if (unavailable) return skipped.push("Call Sheet");
    const add = documentRows(label);
    const names = new Map(categories.map((cat) => [cat.id, settings.customNames?.[cat.id] || cat.name]));
    for (const [id, category] of Object.entries(sheet)) {
      for (const side of ["left", "right"]) {
        category?.[side]?.forEach((row, i) =>
          add((names.get(id) || id) + " · " + side + " " + (i + 1), row, row?.cellPreShift, String(row?.personnelVariantId || "").trim() || "base"));
      }
    }
  });
  scan("Game Plans", () => {
    const boards = storageManager.get(STORAGE_KEYS.GAME_PLAN_BOARDS, {}, { throwOnError: true });
    for (const [key, board] of Object.entries(boards)) {
      if (!board?.assignments) {
        skipped.push("Game Plan · " + key);
        continue;
      }
      const add = documentRows("Game Plan · " + (key === "__unassigned__" ? "Unassigned" : key));
      const boxes = _gpGetBoardBoxes(board, { includeHidden: true });
      for (const [id, rows] of Object.entries(board.assignments || {})) {
        const label = boxes.find((box) => box.id === id)?.label || id;
        rows.forEach((row, i) => add(label + " · " + (i + 1), row, row?.cellPreShift, _gpAssignmentVariantId(row)));
      }
    }
  });
  return { groups, skipped, total, flagged };
}
