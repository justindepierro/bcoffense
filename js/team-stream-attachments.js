/* Bulletin Board photo and PDF uploads belong to the composer and publish with the post. */
"use strict";

const TEAM_STREAM_POST_ATTACHMENT_LIMIT = 4;
const TEAM_STREAM_HEIC_TYPES = new Set(["image/heic", "image/heif"]);
const TEAM_STREAM_HEIC_MAX_EDGE = 2048;
const TEAM_STREAM_HEIC_MAX_PIXELS = 64 * 1024 * 1024;
const TEAM_STREAM_POST_ATTACHMENT_TYPES = new Map([
  ["image/jpeg", { label: "JPEG", max: 5 * 1024 * 1024 }],
  ["image/png", { label: "PNG", max: 5 * 1024 * 1024 }],
  ["image/webp", { label: "WebP", max: 5 * 1024 * 1024 }],
  ["application/pdf", { label: "PDF", max: 10 * 1024 * 1024 }],
]);
const TEAM_STREAM_POST_ATTACHMENT_EXTENSIONS = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"], ["pdf", "application/pdf"],
  ["heic", "image/heic"], ["heif", "image/heif"],
]);

function _teamStreamPostAttachmentRefs(attachments = []) {
  return attachments.map(({ id, sourcePostId }) => ({ id, ...(sourcePostId ? { sourcePostId } : {}) }));
}

function _teamStreamPostAttachmentInfo({ type, size }) {
  const digits = size < 1024 * 1024 ? 0 : 1;
  const amount = size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(digits)} MB`;
  return `${TEAM_STREAM_POST_ATTACHMENT_TYPES.get(type).label} · ${amount}`;
}

function _teamStreamPostAttachmentsHtml(post) {
  const attachments = (post.attachments || []).filter(({ type }) => TEAM_STREAM_POST_ATTACHMENT_TYPES.has(type));
  if (!attachments.length) return "";
  return `<ul class="team-stream-post-attachments" aria-label="Post attachments" data-team-stream-post-attachments>${attachments.map((item) => {
    const { id, name, type } = item;
    const query = new URLSearchParams({ post: post.id, file: id });
    const source = `/api/team-stream-attachment?${query}`;
    const photo = type !== "application/pdf";
    const image = photo && !post.pending ? `<img class="team-stream-post-attachment-preview" src="${escapeAttr(source)}"
      alt="${escapeAttr(name)}" loading="lazy" decoding="async">` : "";
    const details = `<span class="team-stream-post-attachment-details">
      <span class="team-stream-post-attachment-name">${escapeHtml(name)}</span>
      <span class="team-stream-post-attachment-meta">${_teamStreamPostAttachmentInfo(item)}</span>
    </span>`;
    return `<li class="team-stream-post-attachment" data-team-stream-file-kind="${image ? "photo" : "document"}">
      ${image}
      ${post.pending ? `<span class="team-stream-post-attachment-link">${communicationIcon(photo ? "photo" : "file")}${details}</span>`
        : `<a class="team-stream-post-attachment-link" href="${escapeAttr(`${source}&download=1`)}" download="${escapeAttr(name)}"
          aria-label="Download ${escapeAttr(name)}" data-team-stream-attachment-download="${escapeAttr(id)}">
          ${image ? "" : communicationIcon("file")}${details}${communicationIcon("download")}
        </a>`}
    </li>`;
  }).join("")}</ul>`;
}

function _streamComposerWireAttachments(view, options) {
  const container = view.els.attachments;
  container.innerHTML = `
    <div class="team-stream-post-attachment-picker-bar">
      <button type="button" class="btn btn-secondary" data-action="chooseTeamStreamPostAttachments"
        aria-describedby="teamStreamComposerAttachmentLimits">${communicationIcon("paperclip")} Attach photo or PDF</button>
      <span id="teamStreamComposerAttachmentLimits" class="team-stream-post-attachment-meta">Up to 4 files. Photos up to 5 MB, PDFs up to 10 MB.</span>
    </div>
    <input id="teamStreamComposerAttachmentInput" type="file"
      accept="${[...TEAM_STREAM_POST_ATTACHMENT_TYPES.keys(), ...TEAM_STREAM_HEIC_TYPES, ".heic", ".heif"].join(",")}"
      multiple data-auth-allow-input="true" hidden>
    <ul class="team-stream-post-attachment-upload-list" aria-label="Attached files" hidden></ul>
    <p class="team-stream-status" role="status" aria-atomic="true"></p>`;
  const picker = view.attachmentPicker = {
    button: container.querySelector("button"),
    input: container.querySelector("input"),
    list: container.querySelector("ul"),
    status: container.querySelector("[role=status]"),
    uploads: new Map(),
    active: null,
    notice: "",
  };
  picker.input.addEventListener("change", () => {
    const files = Array.from(picker.input.files || []);
    picker.input.value = "";
    if (_streamComposerCanEdit(view) && !container.hidden && files.length) _streamComposerSelectAttachments(view, files);
  }, options);
}

function _streamComposerResetAttachments(view) {
  const picker = view.attachmentPicker;
  const active = picker.active;
  picker.active = null;
  picker.uploads.clear();
  picker.input.value = "";
  picker.notice = "";
  active?.controller.abort();
}

function _streamComposerRenderAttachments(view) {
  const { attachments: container } = view.els;
  const { button, input, list, status, uploads, notice } = view.attachmentPicker;
  container.hidden = Boolean(view.edit?.eventOnly || view.share || _streamComposerCalendarOnly(view));
  const files = view.record.draft.attachments || [];
  const disabled = !_streamComposerCanEdit(view);
  const atLimit = files.length + uploads.size >= TEAM_STREAM_POST_ATTACHMENT_LIMIT;
  // Keep the attach control focused when the last upload slot is filled.
  button.disabled = disabled;
  button.setAttribute("aria-disabled", String(atLimit));
  input.disabled = disabled || atLimit;
  const rows = [...files, ...uploads.values()].map((item) => {
    const { id, name, type, state, error } = item;
    const working = TEAM_STREAM_HEIC_TYPES.has(type) ? "Preparing photo…" : "Uploading…";
    const subtitle = error || (state === "uploading" ? working : state === "queued" ? "Waiting to upload…" : _teamStreamPostAttachmentInfo(item));
    return `<li class="team-stream-post-attachment-upload" data-state="${state || "ready"}">
      ${communicationIcon(type === "application/pdf" ? "file" : "photo")}
      <span class="team-stream-post-attachment-details">
        <span class="team-stream-post-attachment-name">${escapeHtml(name)}</span>
        <span class="team-stream-post-attachment-upload-status">${escapeHtml(subtitle)}</span>
      </span>
      ${state === "failed" ? `<button type="button" class="btn" data-action="retryTeamStreamPostAttachment" data-arg="${escapeAttr(id)}"
        aria-label="Retry uploading ${escapeAttr(name)}"${disabled ? " disabled" : ""}>Retry</button>` : ""}
      <button type="button" class="btn" data-action="removeTeamStreamPostAttachment" data-arg="${escapeAttr(id)}"
        aria-label="Remove ${escapeAttr(name)}"${disabled ? " disabled" : ""}>${communicationIcon("x")}</button>
    </li>`;
  }).join("");
  if (rows !== view.attachmentPicker.rows) {
    const active = list.contains(document.activeElement) ? document.activeElement : null;
    list.innerHTML = rows;
    list.hidden = !rows;
    view.attachmentPicker.rows = rows;
    if (active) {
      const replacement = Array.from(list.querySelectorAll("button:not(:disabled)"))
        .find((item) => item.dataset.arg === active.dataset.arg && item.dataset.action === active.dataset.action)
        || list.querySelector("button:not(:disabled)") || button;
      if (!replacement.disabled) replacement.focus({ preventScroll: true });
    }
  }
  const uploading = Array.from(uploads.values()).filter(({ state }) => state !== "failed").length;
  const message = [
    notice,
    uploading ? `Uploading ${uploading} ${uploading === 1 ? "file" : "files"}…`
      : uploads.size ? "Retry or remove failed uploads to post." : "",
    files.length ? `${files.length} of ${TEAM_STREAM_POST_ATTACHMENT_LIMIT} files ready. The post’s audience can access them after publishing.` : "",
  ].filter(Boolean).join(" ");
  if (status.textContent !== message) status.textContent = message;
}

function chooseTeamStreamPostAttachments() {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view) || view.els.attachments.hidden || view.attachmentPicker.input.disabled) return;
  view.attachmentPicker.input.click();
}

function _streamComposerSelectAttachments(view, files) {
  const picker = view.attachmentPicker;
  const notices = new Set();
  for (const file of files) {
    if ((view.record.draft.attachments?.length || 0) + picker.uploads.size >= TEAM_STREAM_POST_ATTACHMENT_LIMIT) {
      notices.add("You can attach up to 4 files.");
      break;
    }
    const type = file.type && file.type !== "application/octet-stream" ? file.type
      : TEAM_STREAM_POST_ATTACHMENT_EXTENSIONS.get(file.name.split(".").pop()?.toLowerCase());
    const limits = TEAM_STREAM_HEIC_TYPES.has(type) ? { label: "HEIC/HEIF", max: TEAM_STREAM_POST_ATTACHMENT_TYPES.get("image/jpeg").max }
      : TEAM_STREAM_POST_ATTACHMENT_TYPES.get(type);
    if (!limits) {
      notices.add("Choose a JPEG, PNG, WebP, HEIC/HEIF, or PDF file.");
      continue;
    }
    if (!file.size || file.size > limits.max) {
      notices.add(file.size ? `${limits.label} files must be ${limits.max / (1024 * 1024)} MB or smaller.` : "Choose a file with content.");
      continue;
    }
    const id = crypto.randomUUID();
    picker.uploads.set(id, { id, file, name: file.name, type, size: file.size, state: "queued" });
  }
  picker.notice = [...notices].join(" ");
  _streamComposerRenderControls(view);
  void _streamComposerUploadNextAttachment(view);
}

function retryTeamStreamPostAttachment(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view) || view.els.attachments.hidden) return;
  const upload = view.attachmentPicker.uploads.get(id);
  if (upload?.state !== "failed") return;
  upload.state = "queued";
  upload.error = "";
  _streamComposerRenderControls(view);
  void _streamComposerUploadNextAttachment(view);
}

function removeTeamStreamPostAttachment(id) {
  const view = _streamComposer.view;
  if (!_streamComposerCanEdit(view) || view.els.attachments.hidden) return;
  const { draft } = view.record;
  const picker = view.attachmentPicker;
  picker.notice = "";
  if (picker.uploads.delete(id)) {
    if (picker.active?.id === id) picker.active.controller.abort();
    _streamComposerRenderControls(view);
  } else if (draft.attachments?.some((item) => item.id === id)) {
    _streamComposerSave(view, { ...draft, attachments: draft.attachments.filter((item) => item.id !== id) });
  }
}

async function _teamStreamConvertHeic(file, type) {
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    image.src = url;
    try {
      await image.decode();
    } catch (_) {
      throw new Error("This browser couldn’t open the HEIC photo. Save it as JPEG and attach it again.");
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > TEAM_STREAM_HEIC_MAX_PIXELS) throw new Error("This photo is too large to prepare. Attach a smaller JPEG.");
    const scale = Math.min(1, TEAM_STREAM_HEIC_MAX_EDGE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Couldn’t prepare this photo. Save it as JPEG and attach it again.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (jpeg?.type !== "image/jpeg" || jpeg.size > TEAM_STREAM_POST_ATTACHMENT_TYPES.get("image/jpeg").max) {
      throw new Error("Couldn’t prepare this photo. Attach a smaller JPEG.");
    }
    return jpeg;
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

async function _streamComposerUploadNextAttachment(view) {
  const picker = view.attachmentPicker;
  if (picker.active || !_streamComposerCanEdit(view)) return;
  const upload = Array.from(picker.uploads.values()).find((item) => item.state === "queued");
  if (!upload) return;
  const { id } = upload;
  const { key, seasonId, owner } = view;
  const controller = new AbortController();
  const active = picker.active = { id, controller };
  const current = () => _streamComposerIsOpen(view) && view.key === key && picker.uploads.get(id) === upload;
  const timer = setTimeout(() => controller.abort(), 90000);
  upload.state = "uploading";
  _streamComposerRenderControls(view);
  try {
    if (navigator.onLine === false) throw new Error("Reconnect to upload this file.");
    if (TEAM_STREAM_HEIC_TYPES.has(upload.type)) {
      const file = await _teamStreamConvertHeic(upload.file, upload.type);
      if (!current()) return;
      if (controller.signal.aborted) throw new Error("Upload timed out. Try again.");
      Object.assign(upload, {
        file, type: file.type, size: file.size, name: `${upload.name.replace(/\.hei[cf]$/i, "")}.jpg`,
      });
      _streamComposerRenderControls(view);
    }
    const { name, file, type } = upload;
    const query = new URLSearchParams({ file: id, season: seasonId ?? "", name });
    const response = await fetch(`/api/team-stream-attachment?${query}`, {
      method: "PUT", body: file, credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: { "Content-Type": type, "X-BC-Expected-Actor": owner.actor, "X-BC-Expected-Team": owner.teamId },
    });
    const data = await response.json().catch(() => null);
    if (!current()) return;
    const attachment = data?.attachment;
    if (!response.ok || !data?.ok || attachment?.id !== id || !TEAM_STREAM_POST_ATTACHMENT_TYPES.has(attachment?.type) ||
        typeof attachment.name !== "string" || !Number.isSafeInteger(attachment.size) || attachment.size < 1) {
      const message = typeof data?.error === "string" ? data.error : "Upload didn’t finish. Try again.";
      throw new Error(message);
    }
    if (view.confirming) {
      clearTimeout(timer);
      await view.confirming;
      if (!current()) return;
    }
    if (!_streamComposerCanEdit(view)) throw new Error("The draft changed. Retry when it’s ready to edit.");
    const { draft } = view.record;
    picker.uploads.delete(id);
    if (!_streamComposerSave(view, { ...draft, attachments: [...(draft.attachments || []), attachment] })) {
      picker.uploads.set(id, upload);
      throw new Error("The draft changed. Retry when it’s ready to edit.");
    }
  } catch (error) {
    if (!current()) return;
    upload.state = "failed";
    upload.error = controller.signal.aborted ? "Upload timed out. Try again." : error instanceof TypeError
      ? "Couldn’t upload this file. Check your connection and retry." : error.message;
  } finally {
    clearTimeout(timer);
    if (picker.active === active) {
      picker.active = null;
      if (_streamComposerIsOpen(view) && view.key === key) {
        _streamComposerRenderControls(view);
        void _streamComposerUploadNextAttachment(view);
      }
    }
  }
}
