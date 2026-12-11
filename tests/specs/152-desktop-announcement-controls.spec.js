const { test, expect } = require("@playwright/test");
const { writeFile } = require("node:fs/promises");
const { dismissFirstUse } = require("./helpers");

const teamId = "desktop-announcement-fixture";
const homeNote = "Fixture player Home note stays in place.";
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const bell = (page) => page.locator("#notifBellBtn");
const settings = (page) => page.getByRole("region", { name: "File upload and settings", exact: true });
const composerInput = (page) => dialog(page, "Team announcements").getByRole("textbox", { name: "New announcement" });
const inboxAction = (page) => dialog(page, "Player Inbox").getByRole("button", { name: "New announcement", exact: true });
const notificationAction = (page) => dialog(page, "Notifications").getByRole("button", { name: "Send announcement", exact: true });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });
test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses disposable local announcement fixtures.");
  const localOrigin = new URL(baseURL).origin;
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== localOrigin) return route.abort();
    if (!["GET", "HEAD"].includes(request.method())) {
      return route.fulfill({ status: 405, json: { error: "Unexpected fixture write" } });
    }
    return route.continue();
  });
});

async function openFixture(page, { role = "coach", features = [], holdSend = false } = {}) {
  const user = {
    username: role,
    role,
    label: `Announcement fixture ${role}`,
    teamId,
    d1UserId: `announcement-fixture-${role}`,
    ...(role === "coach" && { managedCoach: true, permissions: ["tab:dashboard", ...features.map((feature) => `feature:${feature}`)] }),
  };
  const requests = { questions: [], history: [], posts: [] };
  let releaseSend;
  const sendPending = holdSend ? new Promise((resolve) => { releaseSend = resolve; }) : null;
  const sent = [{ id: "earlier-fixture-announcement", body: "Bring both jerseys.", createdAt: 100, published: true }];
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("**/workspace/revision", (route) => route.fulfill({ json: {
    ok: true,
    revision: "a".repeat(64),
    seasonId: null,
    workspace: {
      app: "BCOffense", version: 3,
      playbook: JSON.stringify([{ id: "fixture-play", formation: "Trips", play: "Power", type: "Run" }]),
      motd: JSON.stringify(homeNote),
    },
  } }));
  await page.route(/\/api\/notifications(?:\/count)?(?:\?|$)/, (route) =>
    route.fulfill({ json: { ok: true, notifications: [], unread: 0 } }));
  await page.route(/\/api\/questions(?:\?|$)/, (route) => {
    requests.questions.push(route.request().method());
    return route.fulfill({ json: { ok: true, questions: [], summary: { open: 0, needsResponse: 0 } } });
  });
  await page.route(/\/api\/announcements(?:\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const receipt = request.postDataJSON();
      requests.posts.push(receipt);
      await sendPending;
      const announcement = { id: receipt.id, body: receipt.body, createdAt: 200, published: true };
      sent.unshift(announcement);
      return route.fulfill({ status: 201, json: { ok: true, announcement } });
    }
    const params = new URL(request.url()).searchParams;
    requests.history.push(params.toString());
    return route.fulfill({ json: { ok: true, nextCursor: null, announcements: sent } });
  });
  await page.goto("/?tab=dashboard", { waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("body")).toHaveAttribute("data-auth-role", role);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  if (role === "coach") {
    await page.evaluate((value) => storageManager.set(STORAGE_KEYS.MOTD, value, { skipCloudAutoPush: true }), homeNote);
  }
  return { user, requests, releaseSend };
}

async function expectUnchangedHomeNote(page) {
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.MOTD))).toBe(homeNote);
}

async function expectComposer(page) {
  const composer = dialog(page, "Team announcements");
  await expect(composer.getByRole("button", { name: "Close team announcements" })).toBeFocused();
  await expect(composer.getByText("Bring both jerseys.", { exact: true })).toBeVisible();
  return composer;
}

async function openInboxFromNotifications(page) {
  await bell(page).press("Enter");
  await dialog(page, "Notifications").getByRole("button", { name: "Player Inbox", exact: true }).press("Enter");
  await expect(dialog(page, "Player Inbox")).toBeVisible();
  await expect(dialog(page, "Notifications")).toBeHidden();
}

test("Admin Settings announcement returns focus to the pointer launcher with an independent draft", async ({ page }, info) => {
  const { requests } = await openFixture(page, { role: "admin" });
  await page.locator('.app-header-actions > [data-action="showUpload"]').press("Enter");
  await settings(page).getByRole("button", { name: /Player portal/ }).press("Enter");
  await expect(settings(page).getByRole("textbox", { name: "Player Home note" })).toHaveValue(homeNote);
  const launcher = settings(page).getByRole("button", { name: "New announcement", exact: true });
  await launcher.click();
  const composer = await expectComposer(page);
  const body = "Fixture practice announcement from Settings.";
  await composerInput(page).fill(body);
  await page.screenshot({ path: info.outputPath("settings-announcement-draft.png"), animations: "disabled", scale: "css" });
  await composer.getByRole("button", { name: "Close team announcements" }).click();
  await expect(composer).toBeHidden();
  await expect(launcher).toBeFocused({ timeout: 2000 });
  await launcher.press("Enter");
  await expect(composerInput(page)).toHaveValue(body);
  expect(requests.posts).toEqual([]);
  await expectUnchangedHomeNote(page);
});

test("Managed Questions and Publish can cancel from Inbox and send the same draft from Notifications", async ({ page }, info) => {
  const { user, requests, releaseSend } = await openFixture(page, { features: ["questions", "publish_team"], holdSend: true });
  await expect(settings(page)).toBeHidden();
  await expect(page.locator('.app-header-actions > [data-action="showUpload"]')).toBeHidden();
  await openInboxFromNotifications(page);
  const launcher = inboxAction(page);
  await launcher.click();
  const composer = await expectComposer(page);
  const draft = composerInput(page);
  const body = "Fixture Tuesday practice has moved to the turf.";
  const send = composer.getByRole("button", { name: "Send to players", exact: true });
  await draft.fill(body);
  await send.press("Enter");
  const confirm = dialog(page, "Send team announcement");
  await expect(confirm).toContainText("Send this announcement to all active player accounts?");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(send).toBeFocused({ timeout: 2000 });
  await expect(draft).toHaveValue(body);
  expect(requests.posts).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();
  await expect(launcher).toBeFocused({ timeout: 2000 });
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();

  await bell(page).press("Enter");
  const notifications = dialog(page, "Notifications");
  const shortcut = notificationAction(page);
  await shortcut.click();
  await expect(draft).toHaveValue(body);
  await send.click();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(send).toBeFocused({ timeout: 2000 });
  expect(requests.posts).toEqual([]);
  await send.press("Enter");
  await confirm.getByRole("button", { name: "Send announcement", exact: true }).press("Enter");
  const receipt = composer.getByRole("listitem").filter({ hasText: body });
  try {
    await expect(receipt).toContainText("Sending…");
    await expect(send).toBeDisabled();
    await expect(draft).not.toBeEditable();
    await expect.poll(() => requests.posts.length).toBe(1);
  } finally {
    releaseSend();
  }
  await expect(receipt).toHaveCount(1);
  await expect(receipt).toContainText("Published to Updates");
  await expect(draft).toHaveValue("");
  expect(requests.posts).toEqual([{ id: expect.stringMatching(/^[\da-f-]{36}$/), body, teamId, actor: user.d1UserId }]);
  await expectUnchangedHomeNote(page);
  await page.screenshot({ path: info.outputPath("managed-announcement-receipt.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(notifications).toBeVisible();
  await expect(shortcut).toBeFocused({ timeout: 2000 });
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();
  await writeFile(info.outputPath("announcement-fixture-requests.json"), JSON.stringify(requests, null, 2) + "\n");
});

test("Managed Questions alone keeps announcement controls unavailable", async ({ page }, info) => {
  const { requests } = await openFixture(page, { features: ["questions"] });
  await expect(settings(page)).toBeHidden();
  await bell(page).press("Enter");
  await expect(notificationAction(page)).toHaveCount(0);
  await dialog(page, "Notifications").getByRole("button", { name: "Player Inbox", exact: true }).press("Enter");
  await expect(dialog(page, "Player Inbox")).toBeVisible();
  await expect(inboxAction(page)).toHaveCount(0);
  await expect(dialog(page, "Team announcements")).toBeHidden();
  await page.screenshot({ path: info.outputPath("questions-only-inbox.png"), animations: "disabled", scale: "css" });
  expect(requests.history).toEqual([]);
  expect(requests.posts).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();
});

test("Managed Publish alone opens an announcement from Notifications without Inbox access", async ({ page }, info) => {
  const { requests } = await openFixture(page, { features: ["publish_team"] });
  await expect(settings(page)).toBeHidden();
  await bell(page).press("Enter");
  await expect(dialog(page, "Notifications").getByRole("button", { name: "Player Inbox", exact: true })).toHaveCount(0);
  const shortcut = notificationAction(page);
  await shortcut.press("Enter");
  const composer = await expectComposer(page);
  await expect(composerInput(page)).toBeEditable();
  await page.screenshot({ path: info.outputPath("publish-only-notifications-announcement.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();
  await expect(shortcut).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();
  expect(requests.questions).toEqual([]);
  expect(requests.posts).toEqual([]);
});
