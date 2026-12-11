const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const boundary = { id: "markup-boundary", mediaId: "play:markup-boundary", type: "Run", personnel: "11", formation: "Trips", play: "Markup Boundary" };
const field = { id: "markup-field", mediaId: "play:markup-field", type: "Run", personnel: "21", formation: "Wing", play: "Markup Field" };
const drawer = (page) => page.getByRole("dialog", { name: "Play discussion", exact: true });
const composer = (page) => drawer(page).locator("[data-disc-root-composer]");
const markupTrigger = (page) => composer(page).getByRole("button", { name: "Mark Up Play", exact: true });
const markup = (page) => page.getByRole("dialog", { name: "Mark up play diagram" });
const canvas = (page) => markup(page).locator("canvas");
const control = (page, label) => markup(page).getByRole("button", { name: label, exact: true });
const uploadedFieldId = "21::Wing::Markup Field";
const red = [255, 68, 68, 255];
const fieldColor = [20, 112, 184, 255];

test.beforeEach(async ({}, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop discussion on loopback.");
});

async function prepareDiscussion(page, context, uploadResponse) {
  const images = await page.evaluate(([firstId, secondId]) => Object.fromEntries([[firstId, "#528336"], [secondId, "#1470b8"]].map(([id, color]) => {
    const canvas = document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 200;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#f2f5fa";
    for (const y of [20, 180]) {
      ctx.beginPath();
      ctx.moveTo(15, y);
      ctx.lineTo(345, y);
      ctx.stroke();
    }
    return [id, canvas.toDataURL("image/png").split(",")[1]];
  })), [boundary.mediaId, field.mediaId]);
  const data = { uploads: [], writes: [], requestedImages: [], requestedAttachments: [], imageBytes: Buffer.from(images[field.mediaId], "base64") };
  const browserUploads = new Map();
  const posts = new Map();
  // WebKit's request interception can omit the file payload from a multipart
  // request. Capture the actual FormData file before forwarding the real fetch.
  await page.exposeFunction("captureMarkupFixturePng", (uploadId, bytes) => {
    browserUploads.set(uploadId, Buffer.from(bytes));
  });
  await page.addInitScript(() => {
    const fetchRequest = window.fetch;
    window.fetch = async function (url, options) {
      if (url === "/api/attachments/upload" && options?.body instanceof FormData) {
        const file = options.body.get("file");
        if (file instanceof Blob) await window.captureMarkupFixturePng(options.body.get("uploadId"), Array.from(new Uint8Array(await file.arrayBuffer())));
      }
      return fetchRequest.apply(this, arguments);
    };
  });
  const manifest = (id) => ({ ok: true, sig: id, available: Boolean(images[id]), published: Boolean(images[id]),
    contentType: "image/png", version: "markup-audit-v1", size: images[id]?.length || 0 });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: "coach", role: "coach", label: "Markup coach", teamId: "team-e2e", d1UserId: "audit-staff" },
  } }));
  await page.route((url) => url.pathname === "/images/manifest", (route) =>
    route.fulfill({ json: manifest(new URL(route.request().url()).searchParams.get("sig")) }));
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) =>
    route.fulfill({ json: { ok: true, manifests: Object.fromEntries(route.request().postDataJSON().sigs.map((id) => [id, manifest(id)])) } }));
  await page.route((url) => url.pathname === "/images/file", (route) => {
    const id = new URL(route.request().url()).searchParams.get("sig");
    data.requestedImages.push(id);
    if (!images[id]) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: "image/png", body: Buffer.from(images[id], "base64") });
  });
  await page.route("**/api/attachments/**", async (route) => {
    const request = route.request();
    const id = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1));
    if (id === "upload" && request.method() === "POST") {
      const form = await new Response(request.postDataBuffer(), { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
      const file = form.get("file");
      const intercepted = Buffer.from(await file.arrayBuffer());
      const generated = browserUploads.get(form.get("uploadId"));
      if (!generated || (intercepted.length > 0 && !intercepted.equals(generated))) {
        return route.fulfill({ status: 400, json: { ok: false, error: "Fixture upload bytes did not match the generated PNG" } });
      }
      const bytes = intercepted.length > 0 ? intercepted : generated;
      const upload = { id: `markup-upload-${data.uploads.length + 1}`, r2_key: "fixture/markup.png", type: form.get("type"),
        caption: form.get("caption"), playId: form.get("playId"), uploadId: form.get("uploadId"),
        fileName: file.name, contentType: file.type, sizeBytes: bytes.length, bytes };
      data.uploads.push(upload);
      const result = await uploadResponse?.(upload, data.uploads.length);
      if (result) return route.fulfill(result);
      return route.fulfill({ json: { ok: true, id: upload.id, r2_key: upload.r2_key, type: upload.type, sizeBytes: upload.sizeBytes } });
    }
    data.requestedAttachments.push(id);
    const upload = data.uploads.find((item) => item.id === id);
    return upload ? route.fulfill({ contentType: upload.contentType, body: upload.bytes }) : route.fulfill({ status: 404 });
  });
  await page.route("**/api/threads/**", async (route) => {
    const request = route.request();
    const id = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1));
    if (id === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      data.writes.push({ id, body });
      const upload = data.uploads.find((item) => item.id === body.attachment?.id);
      const post = { id: `markup-posted-note-${data.writes.length}`, authorId: "audit-staff", authorName: "Audit Staff", authorRole: "coach",
        body: body.body, postType: "comment", moderationStatus: "approved", createdAt: Math.floor(Date.now() / 1000),
        attachments: upload ? [{ id: upload.id, type: upload.type, caption: upload.caption }] : [], replies: [], reactions: [] };
      posts.set(id, [post]);
      return route.fulfill({ json: { ok: true, post } });
    }
    const rows = posts.get(id) || [];
    return route.fulfill({ json: { ok: true, thread: { id, total: rows.length, locked: false }, posts: rows, hasMore: false } });
  });
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    script = [{ id: "markup-period", isSeparator: true, label: "Markup audit" },
      ...calls.map((play, index) => ({ ...play, id: `markup-rep-${index}`, originalPlayId: play.id }))];
    renderScript();
  }, [boundary, field]);
  await goToTab(page, "script");
  const row = page.locator("#scriptPlays .script-item[data-idx]").filter({ hasText: field.play });
  await row.locator(".script-disc-badge").click();
  await expect(drawer(page)).toBeVisible();
  await expect(page.locator("#playPresentationTitle")).toHaveText("Wing Markup Field");
  await expect(markupTrigger(page)).toBeVisible();
  return data;
}

const pixel = (page, x, y) => canvas(page).evaluate((element, [x, y]) =>
  Array.from(element.getContext("2d").getImageData(Math.floor(element.width * x), Math.floor(element.height * y), 1, 1).data), [x, y]);

async function drawAcross(page) {
  const bounds = await canvas(page).boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.7, bounds.y + bounds.height * 0.5, { steps: 9 });
  await page.mouse.up();
}

test("Discussion markup uses the selected image and cancels edits and caption without attaching", async ({ page, context }, info) => {
  const data = await prepareDiscussion(page, context);
  const opener = markupTrigger(page);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe("playPresentationOverlay");
  await opener.click();
  await expect(markup(page)).toBeVisible();
  await expect(control(page, "Cancel")).toBeFocused();
  await expect.poll(() => pixel(page, 0.05, 0.05)).toEqual(fieldColor);
  await control(page, "Arrow").press("Enter");
  await expect(control(page, "Arrow")).toHaveAttribute("aria-pressed", "true");
  await markup(page).locator('[data-action="discMarkupColor"][data-arg="#ff4444"]').press("Enter");
  const width = markup(page).getByRole("slider", { name: "Brush size" });
  await width.press("ArrowRight");
  await expect(width).toHaveValue("6");
  await expect(page.locator("#playPresentationTitle")).toHaveText("Wing Markup Field");
  await drawAcross(page);
  await expect.poll(() => pixel(page, 0.45, 0.5)).toEqual(red);
  await page.screenshot({ path: info.outputPath("markup-toolbar-and-image.png"), animations: "disabled", scale: "css" });
  await control(page, "Undo").press("Enter");
  expect(await pixel(page, 0.45, 0.5)).not.toEqual(red);
  await drawAcross(page);
  await control(page, "Clear").press("Enter");
  expect(await pixel(page, 0.45, 0.5)).not.toEqual(red);
  await control(page, "Cancel").click();
  await expect(markup(page)).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(composer(page).getByAltText("Pending attachment")).toBeHidden();
  expect(data.uploads).toHaveLength(0);

  await opener.press("Enter");
  await expect(markup(page)).toBeVisible();
  await expect(width).toHaveValue("5");
  await expect(control(page, "Pen")).toHaveAttribute("aria-pressed", "true");
  await control(page, "Attach").press("Enter");
  const caption = page.getByRole("dialog", { name: "Caption", exact: true });
  await expect(caption.getByRole("textbox")).toBeFocused();
  await caption.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(caption).toBeHidden();
  await expect(control(page, "Attach")).toBeFocused();
  expect(data.uploads).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(markup(page)).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(composer(page).getByAltText("Pending attachment")).toBeHidden();
  expect(data.uploads).toHaveLength(0);
});

test("Discussion retries the exact attached image and removes a failed replacement", async ({ page, context }, info) => {
  let finishReplacement;
  const pendingReplacement = new Promise((resolve) => { finishReplacement = resolve; });
  const failure = "Fixture image upload failed.";
  const data = await prepareDiscussion(page, context, async (_upload, attempt) => {
    if (attempt === 1 || attempt === 2) return { status: 503, json: { ok: false, error: failure } };
    if (attempt === 5) {
      await pendingReplacement;
      return { status: 422, json: { ok: false, error: failure } };
    }
  });
  const file = { name: "read.png", mimeType: "image/png", buffer: data.imageBytes };
  const picker = composer(page).getByRole("button", { name: "Attach image", exact: true });
  const retry = composer(page).getByRole("button", { name: "Retry", exact: true });
  const remove = composer(page).getByRole("button", { name: "Remove attachment", exact: true });
  const preview = composer(page).getByAltText("Pending attachment", { exact: true });
  const status = composer(page).locator("[data-disc-attachment-status]");
  const message = composer(page).getByRole("textbox");
  const post = composer(page).getByRole("button", { name: "Post", exact: true });

  await message.fill("Image after retry.");
  const selection = page.waitForEvent("filechooser");
  await picker.press("Enter");
  await (await selection).setFiles(file);
  await expect(retry).toBeVisible();
  await expect(status).toHaveText(failure);
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((image) => image.naturalWidth)).toBe(360);
  await expect(message).toHaveValue("Image after retry.");
  await post.press("Enter");
  await expect(retry).toBeFocused();
  expect(data.writes).toHaveLength(0);
  expect(data.uploads).toHaveLength(2);
  await page.screenshot({ path: info.outputPath("image-upload-failed.png"), animations: "disabled", scale: "css" });

  await retry.press("Enter");
  await expect.poll(() => data.uploads).toHaveLength(3);
  await expect(remove).toBeEnabled();
  await expect(remove).toBeFocused();
  await expect(retry).toBeHidden();
  await expect(status).toHaveText("Image ready to post.");
  for (const attempt of data.uploads) {
    expect(attempt).toMatchObject({ bytes: data.imageBytes, playId: encodeURIComponent(uploadedFieldId),
      contentType: "image/png", type: "image", uploadId: data.uploads[0].uploadId });
  }
  await post.press("Enter");
  await expect(drawer(page).getByText("Image after retry.", { exact: true })).toBeVisible();
  await expect.poll(() => data.writes).toHaveLength(1);
  expect(data.writes[0]).toMatchObject({ id: uploadedFieldId, body: { attachment: { id: data.uploads[2].id,
    sourcePlayId: encodeURIComponent(uploadedFieldId), type: "image" } } });

  await message.fill("Text after removal.");
  const chooseSecondImage = page.waitForEvent("filechooser");
  await picker.click();
  await (await chooseSecondImage).setFiles(file);
  await expect(status).toHaveText("Image ready to post.");
  try {
    await composer(page).locator('input[type="file"]').setInputFiles({ ...file, name: "replacement.png" });
    await expect(status).toHaveText("Uploading image…");
    await expect(remove).toBeDisabled();
    await post.press("Enter");
    expect(data.writes).toHaveLength(1);
    await expect.poll(() => data.uploads).toHaveLength(5);
  } finally {
    finishReplacement();
  }
  await expect(retry).toBeVisible();
  await expect(status).toHaveText(failure);
  expect(data.uploads[3].uploadId).not.toBe(data.uploads[0].uploadId);
  expect(data.uploads[4]).toMatchObject({ fileName: "disc-attach.replacement.png", playId: encodeURIComponent(uploadedFieldId) });
  await remove.press("Enter");
  await expect(preview).toBeHidden();
  await expect(retry).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(message).toHaveValue("Text after removal.");
  await post.press("Enter");
  await expect.poll(() => data.writes).toHaveLength(2);
  expect(data.writes[1]).toMatchObject({ id: uploadedFieldId, body: { body: "Text after removal." } });
  expect(data.writes[1].body.attachment).toBeUndefined();
  expect(data.uploads).toHaveLength(5);
});

test("Discussion retires a held image when Swipe View changes composers", async ({ page, context }) => {
  let finishUpload;
  const pendingUpload = new Promise((resolve) => { finishUpload = resolve; });
  const data = await prepareDiscussion(page, context, async (_upload, attempt) => { if (attempt === 1) await pendingUpload; });
  const input = composer(page).locator('input[type="file"]');
  const file = { name: "first-play.png", mimeType: "image/png", buffer: data.imageBytes };
  await input.setInputFiles(file);
  const response = page.waitForResponse((result) => new URL(result.url()).pathname === "/api/attachments/upload");
  try {
    await expect.poll(() => data.uploads).toHaveLength(1);
    await page.locator("#playPresentationPrev").click();
    await expect(page.locator("#playPresentationTitle")).toHaveText("Trips Markup Boundary");
    await expect(input).toHaveAttribute("data-play-id", encodeURIComponent("11::Trips::Markup Boundary"));
  } finally {
    finishUpload();
  }
  expect(await (await response).json()).toMatchObject({ ok: true, id: data.uploads[0].id });
  const message = composer(page).getByRole("textbox");
  const post = composer(page).getByRole("button", { name: "Post", exact: true });
  await message.fill("Boundary play stays text only.");
  await post.press("Enter");
  await expect.poll(() => data.writes).toHaveLength(1);
  expect(data.writes[0]).toMatchObject({ id: "11::Trips::Markup Boundary", body: { body: "Boundary play stays text only." } });
  expect(data.writes[0].body.attachment).toBeUndefined();

  await page.locator("#playPresentationNext").click();
  await expect(input).toHaveAttribute("data-play-id", encodeURIComponent(uploadedFieldId));
  await expect(composer(page).getByAltText("Pending attachment")).toBeHidden();
  await message.fill("No hidden image on return.");
  await post.press("Enter");
  await expect.poll(() => data.writes).toHaveLength(2);
  expect(data.writes[1]).toMatchObject({ id: uploadedFieldId, body: { body: "No hidden image on return." } });
  expect(data.writes[1].body.attachment).toBeUndefined();

  await input.setInputFiles(file);
  await expect(composer(page).locator("[data-disc-attachment-status]")).toHaveText("Image ready to post.");
  await message.fill("Fresh image for Wing.");
  await post.press("Enter");
  await expect.poll(() => data.writes).toHaveLength(3);
  expect(data.writes[2]).toMatchObject({ id: uploadedFieldId, body: { attachment: {
    id: data.uploads[1].id, sourcePlayId: encodeURIComponent(uploadedFieldId), type: "image",
  } } });
});

test("Discussion posts the exact marked diagram and its viewer closes back to the attachment", async ({ page, context }, info) => {
  const data = await prepareDiscussion(page, context);
  await markupTrigger(page).click();
  await expect(markup(page)).toBeVisible();
  await expect.poll(() => pixel(page, 0.05, 0.05)).toEqual(fieldColor);
  await markup(page).locator('[data-action="discMarkupColor"][data-arg="#ff4444"]').click();
  await drawAcross(page);
  await expect.poll(() => pixel(page, 0.45, 0.5)).toEqual(red);
  await control(page, "Attach").press("Enter");
  const caption = page.getByRole("dialog", { name: "Caption", exact: true });
  const captionText = "Boundary <read> :: before the snap";
  await caption.getByRole("textbox").fill(captionText);
  await caption.getByRole("textbox").press("Enter");
  await expect(markup(page)).toBeHidden();
  await expect(composer(page).getByAltText("Pending attachment")).toBeVisible();
  await expect(markupTrigger(page)).toBeFocused();
  expect(data.uploads).toHaveLength(1);
  const upload = data.uploads[0];
  expect(upload.bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  await info.attach("intercepted-markup.png", { body: upload.bytes, contentType: "image/png" });
  expect(upload).toMatchObject({
    id: "markup-upload-1", type: "markup", caption: captionText, playId: encodeURIComponent(uploadedFieldId), contentType: "image/png",
  });
  expect(data.writes).toHaveLength(0);
  await composer(page).getByRole("textbox").fill("Check the red mark before the snap.");
  await composer(page).getByRole("button", { name: "Post", exact: true }).press("Enter");
  await expect(drawer(page).getByText("Check the red mark before the snap.", { exact: true })).toBeVisible();
  await expect.poll(() => data.writes).toHaveLength(1);
  expect(data.writes[0]).toMatchObject({ id: uploadedFieldId, body: { attachment: { id: upload.id, sourcePlayId: encodeURIComponent(uploadedFieldId) } } });
  const thumbnail = drawer(page).getByAltText(captionText, { exact: true });
  await expect.poll(() => thumbnail.evaluate((img) => img.naturalWidth)).toBe(360);
  await thumbnail.click();
  const viewer = page.getByRole("dialog", { name: "Attachment viewer", exact: true });
  const close = viewer.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  const image = viewer.getByAltText(captionText, { exact: true });
  await expect(image).toHaveAttribute("src", `/api/attachments/${upload.id}`);
  await expect(viewer.getByText(captionText, { exact: true })).toBeVisible();
  await expect.poll(() => image.evaluate((img) => img.naturalWidth)).toBe(360);
  const samples = await image.evaluate((img) => {
    const surface = document.createElement("canvas");
    surface.width = img.naturalWidth;
    surface.height = img.naturalHeight;
    const ctx = surface.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return [[0.05, 0.05], [0.45, 0.5]].map(([x, y]) =>
      Array.from(ctx.getImageData(Math.floor(surface.width * x), Math.floor(surface.height * y), 1, 1).data));
  });
  expect(samples).toEqual([fieldColor, red]);
  expect(data.requestedAttachments).toContain(upload.id);
  expect(data.requestedImages).toContain(field.mediaId);
  await page.screenshot({ path: info.outputPath("posted-markup-viewer.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden({ timeout: 3000 });
  const attachment = drawer(page).getByRole("button", { name: new RegExp("Open attachment.*Boundary") });
  await expect(attachment).toBeFocused();
  await attachment.press("Enter");
  await expect(close).toBeFocused();
  await close.click();
  await expect(viewer).toBeHidden();
  await expect(attachment).toBeFocused();
  await expect(drawer(page)).toBeVisible();
});
