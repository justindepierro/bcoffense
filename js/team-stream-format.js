const TEAM_POST_FORMAT_COLORS = ["blue", "green", "purple", "red"];
const TEAM_POST_HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"];
const TEAM_POST_BULLET = "• ";

function _teamPostFormatLink(value) {
  if (typeof value !== "string" || value.length > 1024 || /[\p{Cc}\p{Cf}\s]/u.test(value)) return "";
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname &&
      !url.username && !url.password && url.href.length <= 1024 ? url.href : "";
  } catch {
    return "";
  }
}

function _teamPostFormatStyles(range) {
  const { bold, italic, color, highlight, href } = range || {};
  return {
    ...(bold === true ? { bold } : {}), ...(italic === true ? { italic } : {}),
    ...(TEAM_POST_FORMAT_COLORS.includes(color) ? { color } : {}),
    ...(TEAM_POST_HIGHLIGHT_COLORS.includes(highlight) ? { highlight } : {}),
    ...(href ? { href } : {}),
  };
}

function _teamPostFormatSpan(text, styles) {
  const { bold, italic, color, highlight } = styles;
  let html = escapeHtml(text);
  if (bold) html = `<strong>${html}</strong>`;
  if (italic) html = `<em>${html}</em>`;
  if (color || highlight) {
    html = `<span${color ? ` data-post-color="${color}"` : ""}${highlight ? ` data-post-highlight="${highlight}"` : ""}>${html}</span>`;
  }
  return html;
}

function teamStreamFormattedHtml(body, ranges, start = 0, end = body.length, links = true) {
  if (!Array.isArray(ranges) || !ranges.length) return escapeHtml(body.slice(start, end));
  let html = "";
  let position = start;
  let openLink = "";
  const add = (text, styles = {}) => {
    const href = links ? _teamPostFormatLink(styles.href) : "";
    if (openLink !== href) {
      if (openLink) html += "</a>";
      if (href) html += `<a class="team-post-link" href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">`;
      openLink = href;
    }
    const styled = _teamPostFormatSpan(text, styles);
    html += !links && _teamPostFormatLink(styles.href) ? `<span class="team-post-link">${styled}</span>` : styled;
  };
  for (const range of ranges) {
    if (!Number.isInteger(range?.start) || !Number.isInteger(range?.end)) continue;
    const from = Math.max(position, range.start);
    const to = Math.min(end, range.end);
    if (from >= to) continue;
    if (from > position) add(body.slice(position, from));
    add(body.slice(from, to), _teamPostFormatStyles(range));
    position = to;
  }
  if (position < end) add(body.slice(position, end));
  return html + (openLink ? "</a>" : "");
}

function _teamPostFormatCollapse(ranges) {
  const compressed = [];
  for (const range of ranges) {
    if (range.start >= range.end) continue;
    const styles = _teamPostFormatStyles(range);
    if (!Object.keys(styles).length) continue;
    const previous = compressed.at(-1);
    if (previous?.end === range.start && JSON.stringify(_teamPostFormatStyles(previous)) === JSON.stringify(styles)) {
      previous.end = range.end;
    } else compressed.push({ start: range.start, end: range.end, ...styles });
  }
  return compressed;
}

function _teamPostShiftFormat(previous, next, ranges = []) {
  if (!ranges.length || previous === next) return ranges;
  let first = 0;
  let oldEnd = previous.length;
  let newEnd = next.length;
  while (first < oldEnd && first < newEnd && previous[first] === next[first]) first++;
  if (first > 0 && /[\uD800-\uDBFF]/.test(previous[first - 1])) first--;
  while (oldEnd > first && newEnd > first && previous[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  if (oldEnd < previous.length && /[\uDC00-\uDFFF]/.test(previous[oldEnd])) {
    oldEnd++;
    newEnd++;
  }
  return _teamPostShiftFormatRange(ranges, first, oldEnd, newEnd);
}

function _teamPostShiftFormatRange(ranges, first, oldEnd, newEnd, styleReplacement = true) {
  const delta = newEnd - oldEnd;
  const shifted = [];
  for (const range of ranges) {
    if (range.start < first) shifted.push({ ...range, end: Math.min(range.end, first) });
    if (styleReplacement && range.start < first && range.end > oldEnd && newEnd > first) {
      shifted.push({ ...range, start: first, end: newEnd, href: undefined });
    }
    if (range.end > oldEnd) shifted.push({ ...range, start: Math.max(range.start, oldEnd) + delta, end: range.end + delta });
  }
  return _teamPostFormatCollapse(shifted);
}

function _teamPostFormatSelection(ranges, start, end, property, value) {
  const boundaries = [...new Set([start, end, ...ranges.flatMap((range) => [range.start, range.end])])].sort((a, b) => a - b);
  let index = 0;
  return _teamPostFormatCollapse(boundaries.slice(0, -1).map((from, offset) => {
    const to = boundaries[offset + 1];
    while (ranges[index]?.end <= from) index++;
    const styles = ranges[index]?.start <= from ? _teamPostFormatStyles(ranges[index]) : {};
    if (from >= start && to <= end) {
      if (!property) return { start: from, end: to };
      if (value) styles[property] = value;
      else delete styles[property];
    }
    return { start: from, end: to, ...styles };
  }));
}

function _teamPostFormatCovers(ranges, start, end, property) {
  if (start >= end) return false;
  let covered = start;
  for (const range of ranges) {
    if (range.end <= covered) continue;
    if (range.start > covered || !range[property]) return false;
    covered = range.end;
    if (covered >= end) return true;
  }
  return false;
}

function _teamPostFormatMenus(view, panel = "") {
  const root = view.els.format;
  for (const menu of root.querySelectorAll("[data-team-format-panel]")) menu.hidden = menu.dataset.teamFormatPanel !== panel;
  for (const button of root.querySelectorAll('[data-action="teamStreamFormatAction"][aria-expanded]')) {
    button.setAttribute("aria-expanded", String(button.dataset.arg === panel));
  }
  view.formatPanel = panel;
}

function _teamPostFormatSay(view, message) {
  view.els.format.querySelector("[data-team-format-status]").textContent = message;
}

function _teamPostFormatRestoreSelection(view, selection) {
  view.els.text.focus({ preventScroll: true });
  view.els.text.setSelectionRange(selection.start, selection.end, selection.direction);
}

function _teamPostFormatReadSelection(view) {
  const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = view.els.text;
  return { start, end, direction };
}

function _teamPostLinkRange(ranges, selection) {
  const index = ranges.findIndex(({ start, end, href }) => href && start <= selection.start && end > selection.start);
  if (index < 0) return null;
  let { start, end, href } = ranges[index];
  let before = index - 1;
  let after = index + 1;
  while (ranges[before]?.href === href && ranges[before].end === start) start = ranges[before--].start;
  while (ranges[after]?.href === href && ranges[after].start === end) end = ranges[after++].end;
  return end >= selection.end ? { start, end, href } : null;
}

function _teamPostSelectedListLines(body, { start, end }) {
  const first = start === 0 ? 0 : body.lastIndexOf("\n", start - 1) + 1;
  const nextBreak = body.indexOf("\n", Math.max(start, end - 1));
  const last = nextBreak < 0 ? body.length : nextBreak;
  let offset = first;
  return body.slice(first, last).split("\n").flatMap((line) => {
    const content = line.trimStart();
    const position = offset + line.length - content.length;
    offset += line.length + 1;
    return content || start === end ? [{ position, bulleted: content.startsWith(TEAM_POST_BULLET) }] : [];
  });
}

function _teamPostFormatFits(ranges) {
  return ranges.length <= 120 && new TextEncoder().encode(JSON.stringify(ranges)).length <= 12_000;
}

function _teamPostToggleBullets(view, selection) {
  const { draft } = view.record;
  let { body, bodyFormat = [], mentions, tags = [] } = draft;
  const lines = _teamPostSelectedListLines(body, selection);
  if (!lines.length) {
    _teamPostFormatSay(view, "Select a line to add bullets.");
    return;
  }
  const remove = lines.every(({ bulleted }) => bulleted);
  const edits = lines.filter(({ bulleted }) => bulleted === remove).reverse();
  const replacement = remove ? "" : TEAM_POST_BULLET;
  const change = remove ? -TEAM_POST_BULLET.length : TEAM_POST_BULLET.length;
  if (body.length + edits.length * change > view.els.text.maxLength) {
    _teamPostFormatSay(view, "Shorten your post to add these bullets.");
    return;
  }

  // Edit from the end so each marker keeps its original offset. Shifting each
  // range separately leaves the inline formatting and mention text intact.
  let { start, end, direction } = selection;
  for (const { position } of edits) {
    const before = remove ? position + TEAM_POST_BULLET.length : position;
    if ([...mentions, ...tags].some((binding) => binding.start < before && binding.end > position)) {
      _teamPostFormatSay(view, "Add bullets to lines outside this mention.");
      return;
    }
    const after = position + replacement.length;
    body = body.slice(0, position) + replacement + body.slice(before);
    bodyFormat = _teamPostShiftFormatRange(bodyFormat, position, before, after, false);
    const shiftBinding = (binding) => binding.start < before ? binding
      : { ...binding, start: binding.start + change, end: binding.end + change };
    mentions = mentions.map(shiftBinding);
    tags = tags.map(shiftBinding);
    const shiftSelection = (point) => point < position ? point : point <= before ? after : point + change;
    start = shiftSelection(start);
    end = shiftSelection(end);
  }
  if (!_teamPostFormatFits(bodyFormat)) {
    _teamPostFormatSay(view, "Simplify the formatting before adding bullets.");
    return;
  }
  _teamPostFormatMenus(view);
  view.formatSelection = null;
  _teamPostFormatSay(view, "");
  if (!_streamComposerSave(view, { ...draft, body, bodyFormat, mentions, tags })) return;
  view.els.text.value = body;
  _teamPostFormatRestoreSelection(view, { start, end, direction });
  _streamComposerClearMentions(view);
  _streamComposerRenderMentions(view);
}

function _teamPostFormatWire(view, options) {
  const { format, text } = view.els;
  _teamPostFormatMenus(view);
  _teamPostFormatSay(view, "");
  format.addEventListener("pointerdown", (event) => {
    if (view.formatPanel || !event.target.closest("[data-action='teamStreamFormatAction']")) return;
    view.formatSelection = _teamPostFormatReadSelection(view);
    event.preventDefault();
  }, options);
  text.addEventListener("input", () => {
    _teamPostFormatMenus(view);
    view.formatSelection = null;
    _teamPostFormatSay(view, "");
  }, options);
  text.addEventListener("focus", () => {
    if (!view.formatPanel) return;
    _teamPostFormatMenus(view);
    view.formatSelection = null;
    _teamPostFormatSay(view, "");
    _teamPostFormatRender(view);
  }, options);
  text.addEventListener("select", () => {
    if (!view.formatPanel) view.formatSelection = null;
    _teamPostFormatRender(view);
  }, options);
  text.addEventListener("keydown", (event) => {
    if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    const command = { b: "bold", i: "italic", k: "link" }[key];
    if (!command || !_streamComposerCanEdit(view)) return;
    event.preventDefault();
    view.formatSelection = _teamPostFormatReadSelection(view);
    teamStreamFormatAction(command);
  }, options);
  format.querySelector("input").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat) return;
    event.preventDefault();
    teamStreamFormatAction("save-link");
  }, options);
}

function _teamPostFormatRender(view) {
  const root = view.els.format;
  const { draft } = view.record;
  root.hidden = Boolean(view.share || (view.edit?.eventOnly && view.edit.postToBulletin !== false));
  if (root.hidden) return;
  const editable = _streamComposerCanEdit(view);
  const { start, end } = view.formatSelection || _teamPostFormatReadSelection(view);
  const ranges = draft.bodyFormat || [];
  for (const button of root.querySelectorAll("button, input")) button.disabled = !editable;
  for (const button of root.querySelectorAll("[aria-pressed]")) {
    const action = button.dataset.arg;
    let pressed = _teamPostFormatCovers(ranges, start, end, action);
    if (action === "bullets") {
      const lines = _teamPostSelectedListLines(draft.body, { start, end });
      pressed = lines.length > 0 && lines.every(({ bulleted }) => bulleted);
    }
    button.setAttribute("aria-pressed", String(pressed));
  }
  const preview = root.querySelector("[data-team-format-preview]");
  const hasPreview = ranges.length > 0 || /^[\t ]*• /m.test(draft.body);
  preview.parentElement.hidden = !hasPreview;
  preview.parentElement.querySelector('[data-arg="clear"]').hidden = !ranges.length;
  const html = hasPreview ? teamStreamFormattedHtml(draft.body, ranges, 0, draft.body.length, false) : "";
  if (preview._teamFormatHtml !== html) {
    preview.innerHTML = html;
    preview._teamFormatHtml = html;
  }
}

function _teamPostFormatCloseMenu(view) {
  if (!view.formatPanel) return false;
  const selection = view.formatSelection;
  _teamPostFormatMenus(view);
  view.formatSelection = null;
  _teamPostFormatSay(view, "");
  if (selection) _teamPostFormatRestoreSelection(view, selection);
  return true;
}

function teamStreamFormatAction(action) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view) || (view.edit?.eventOnly && view.edit.postToBulletin !== false)) return;
  const { format, text } = view.els;
  let selection = view.formatSelection || _teamPostFormatReadSelection(view);
  let draft = view.record.draft;
  const ranges = draft.bodyFormat || [];
  if (action === "bullets") return _teamPostToggleBullets(view, selection);
  if ((action === "save-link" || action === "remove-link") && selection.start === selection.end) {
    const existing = _teamPostLinkRange(ranges, selection);
    if (existing) selection = { ...selection, start: existing.start, end: existing.end };
  }
  const selected = draft.body.slice(selection.start, selection.end);
  if (["color", "highlight", "link"].includes(action)) {
    if (view.formatPanel === action) return _teamPostFormatCloseMenu(view);
    if (action !== "link" && !selected.trim()) {
      _teamPostFormatSay(view, "Select text to format it.");
      return;
    }
    view.formatSelection = selection;
    _teamPostFormatSay(view, "");
    _teamPostFormatMenus(view, action);
    const menu = format.querySelector(`[data-team-format-panel="${action}"]`);
    if (action === "link") {
      const existing = _teamPostLinkRange(ranges, selection);
      menu.querySelector("input").value = existing?.href || "";
      menu.querySelector("input").focus({ preventScroll: false });
    } else menu.querySelector("button")?.focus({ preventScroll: false });
    return;
  }

  if (action === "close") return _teamPostFormatCloseMenu(view);
  let property;
  let value;
  if (action === "save-link") {
    property = "href";
    value = _teamPostFormatLink(format.querySelector("input").value.trim());
    if (!value) {
      _teamPostFormatSay(view, "Enter an HTTP or HTTPS link.");
      return;
    }
    if (!selected.trim()) {
      const body = draft.body.slice(0, selection.start) + value + draft.body.slice(selection.end);
      if (body.length > text.maxLength) {
        _teamPostFormatSay(view, "Shorten your post to add this link.");
        return;
      }
      if (!_streamComposerChangeText(view, body)) return;
      text.value = body;
      draft = view.record.draft;
      selection = { start: selection.start, end: selection.start + value.length };
    }
  } else if (action === "remove-link") {
    property = "href";
  } else if (action === "bold" || action === "italic") {
    property = action;
    value = !_teamPostFormatCovers(ranges, selection.start, selection.end, property);
  } else if (action !== "clear") {
    [property, value] = action.split(":");
    const palette = property === "color" ? TEAM_POST_FORMAT_COLORS : property === "highlight" ? TEAM_POST_HIGHLIGHT_COLORS : [];
    if (!palette.length || (value && !palette.includes(value))) return;
  }
  if (selection.start >= selection.end) {
    _teamPostFormatSay(view, "Select text to format it.");
    return;
  }
  const bodyFormat = _teamPostFormatSelection(draft.bodyFormat || [], selection.start, selection.end, property, value);
  if (!_teamPostFormatFits(bodyFormat)) {
    _teamPostFormatSay(view, "Simplify the formatting or shorten your links.");
    return;
  }
  _teamPostFormatMenus(view);
  view.formatSelection = null;
  _teamPostFormatSay(view, "");
  if (!_streamComposerSave(view, { ...draft, bodyFormat })) return;
  _teamPostFormatRestoreSelection(view, selection);
}
