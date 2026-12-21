const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const teamId = "team-e2e";
const publicPlay = { id: "role-ui-public", play: "Audit Counter", type: "Run", formation: "Trips", personnel: "11" };
const coachPlay = { id: "role-ui-staff", play: "Audit Specialty", type: "Run", formation: "Trips", personnel: "11", hiddenFromPlayers: true };
const palette = (page) => page.getByRole("dialog", { name: "Search app and commands" });
const query = (page) => palette(page).getByRole("searchbox");
const command = (page, name) => palette(page).locator(".command-palette-result-title").getByText(name, { exact: true });
const printHeader = (page) => page.locator('.app-header-actions > [data-action="openPrintStudio"]');
const playersHeader = (page) => page.locator('.app-header-actions > [data-action="openPlayersAdmin"]');
const boardCreate = (page) => page.locator("#teamStreamCreate").getByRole("button", { name: "Create", exact: true });
const studyTabs = ["dashboard", "bulletinboard", "playbook", "signals", "script", "quiz"];

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses disposable local role fixtures.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
});

async function openPalette(page, trigger) {
  if (trigger) await trigger.press("Enter");
  else await page.keyboard.press("Control+k");
  await expect(query(page)).toBeFocused();
}

async function expectCommand(page, name, visible) {
  await query(page).fill(name);
  await expect(command(page, name)).toHaveCount(visible ? 1 : 0, { timeout: 3000 });
}

async function expectTab(page, tab) {
  await expect(page.locator(`#${tab}.panel.active`)).toBeVisible();
  await expect(page.locator(`#tab-${tab}`)).toHaveAttribute("aria-selected", "true");
}

async function openStudySession(page, role, permissions, tab) {
  const managedCoach = role === "coach";
  const user = { username: role, role, label: managedCoach ? "Managed coach" : "Player",
    teamId, d1UserId: `role-ui-${role}`, ...(managedCoach ? { managedCoach, permissions } : {}) };
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    expect(route.request().method()).toBe("GET");
    const catalog = new URL(route.request().url()).searchParams.has("catalog");
    return route.fulfill({ json: { ok: true, seasonId: "role-ui-season",
      ...(catalog
        ? { releaseRevision: "a".repeat(64), plays: [], practices: [] }
        : { posts: [], canPublish: permissions.includes("feature:publish_team") }),
    } });
  });
  if (role === "player") {
    await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
      schema: "bcoffense.player-release/v1",
      release: { teamId, revision: "role-ui-r1", updatedAt: "2026-12-09T12:00:00Z" },
      team: { name: "Role UI practice" }, playbook: [publicPlay], scripts: [], signals: [],
      media: { diagrams: [], diagramMediaIds: [], clipSigs: [] },
    } } }));
  }
  await page.goto(tab ? `/?tab=${tab}` : "/");
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await expect(page.locator("body")).toHaveAttribute("data-auth-role", role);
  if (managedCoach) await expect(page.locator("body")).toHaveAttribute("data-auth-managed-coach", "true");
  await dismissFirstUse(page);
}

for (const role of ["admin", "coach"]) {
  test(`${role} keeps its workspace shortcuts and appropriate header commands`, async ({ page }, testInfo) => {
    await login(page, { role, username: role });
    await dismissFirstUse(page);
    await page.goto("/?tab=callsheet");
    await expect(page.locator("#startupLoader")).toBeHidden();
    await expectTab(page, "callsheet");
    await expect(printHeader(page)).toBeVisible();
    await expect(playersHeader(page)).toBeVisible();
    const searchHeader = page.locator("#commandPaletteBtn");
    await openPalette(page, searchHeader);
    await expectCommand(page, "Recovery Tools", role === "admin");
    await expectCommand(page, "Import, Export, and Settings", role === "admin");
    await expectCommand(page, "Print and Export Studio", true);
    await page.screenshot({ path: testInfo.outputPath(`${role}-print-command.png`), animations: "disabled", scale: "css" });
    await query(page).press("Enter");
    const studio = page.getByRole("dialog", { name: "Print and Export Studio" });
    await expect(studio).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(searchHeader).toBeFocused();
    await printHeader(page).press("Enter");
    await expect(studio).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(printHeader(page)).toBeFocused();
  });
}

test("Managed coach without study grants keeps Board and omits unavailable commands", async ({ page }) => {
  await openStudySession(page, "coach", [], "playbook");
  await expectTab(page, "bulletinboard");
  await expect(page.locator("#tab-playbook")).toBeHidden();
  await expect(printHeader(page)).toBeHidden();
  await expect(playersHeader(page)).toBeHidden();
  await expect(boardCreate(page)).toBeHidden();
  await openPalette(page);
  await expect(page.locator("#commandPaletteMeta")).toHaveText("Type to search app commands");
  for (const name of ["Print and Export Studio", "Wristband Quick Search", "Focus Playbook Search", "Call Sheet: Load", "Playbook Data Health"]) {
    await expectCommand(page, name, false);
  }
  await expectCommand(page, "Bulletin Board", true);
  await query(page).press("Enter");
  await expectTab(page, "bulletinboard");
});

test("Managed study grants expose only permitted visible play and study commands", async ({ page }, testInfo) => {
  await openStudySession(page, "coach", ["tab:dashboard", "tab:playbook", "tab:signals", "tab:script", "tab:quiz", "feature:manage_players"], "playbook");
  await expectTab(page, "playbook");
  await page.evaluate(async ({ publicPlay, coachPlay }) => {
    plays = [publicPlay, coachPlay];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { publicPlay, coachPlay });
  await expect(page.locator("#playbookTable")).toContainText("Audit Counter");
  await expect(page.locator("#playbookTable")).not.toContainText("Audit Specialty");
  for (const tab of studyTabs) await expect(page.locator(`#tab-${tab}`)).toBeVisible();
  await expect(page.locator("#tab-wristband")).toBeHidden();
  await expect(printHeader(page)).toBeHidden();
  await expect(playersHeader(page)).toBeVisible();

  await openPalette(page);
  await expect(palette(page).locator('[data-command-scope="Practices"], [data-command-scope="Wristbands"]')).toHaveCount(0);
  await query(page).fill("in:plan");
  await expect(palette(page).getByRole("option")).toHaveCount(0);
  await page.evaluate(() => {
    const play = plays.find((candidate) => candidate.play === "Audit Counter");
    play.notes = "Private coaching excerpt";
    play.preShifts = "Private coaching shift";
  });
  await query(page).fill("Private coaching");
  await expect(command(page, "Open Audit Counter")).toHaveCount(0);
  await query(page).fill("Audit Counter");
  await expect(command(page, "Open Audit Counter")).toBeVisible();
  await query(page).press("Alt+Enter");
  const preview = page.locator("#commandPreview");
  await expect(preview).toContainText("Audit Counter");
  await expect(preview.locator(".command-usage")).toHaveCount(0);
  await expect(preview).not.toContainText("Pre-Shift");
  await expect(preview).not.toContainText("Private coaching");
  await query(page).press("Escape");
  await query(page).fill("Audit Specialty");
  await expect(command(page, "Open Audit Specialty")).toHaveCount(0, { timeout: 3000 });
  await expectCommand(page, "Practice Script: Save", false);
  await expectCommand(page, "Playbook Data Health", false);
  await expectCommand(page, "Signals", true);
  await expectCommand(page, "Quiz", true);
  await page.screenshot({ path: testInfo.outputPath("managed-quiz-command.png"), animations: "disabled", scale: "css" });
  await query(page).press("Enter");
  await expectTab(page, "quiz");
  await expect(page.locator(".quiz-page--player")).toBeVisible();
  await playersHeader(page).press("Enter");
  await expect(page.getByRole("dialog", { name: /Player Accounts/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(playersHeader(page)).toBeFocused();
});

test("Managed Player Accounts targets the selected row through copy and resend retry", async ({ page, context }, testInfo) => {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  const selected = { id: "audit-player-second", email: "audit-second@example.test", displayName: "Audit Second Player",
    role: "player", status: "invited" };
  const neighbor = { id: "audit-player-first", email: "audit-first@example.test", displayName: "Audit First Player",
    role: "player", status: "invited" };
  const copyPath = "/auth/accept-invite?token=audit-second-copy";
  const retryPath = "/auth/accept-invite?token=audit-second-retry";
  const requests = [];
  let releaseFirstResend;
  const pendingResend = new Promise((resolve) => { releaseFirstResend = resolve; });
  await page.route(/\/auth\/players(?:\/[^/?]+)?(?:\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, players: [neighbor, selected] } });
    const path = new URL(request.url()).pathname;
    const { action } = request.postDataJSON();
    requests.push({ path, action });
    if (path !== `/auth/players/${selected.id}`) {
      return route.fulfill({ status: 422, json: { ok: false, error: "Wrong fixture player" } });
    }
    if (action === "resend" && requests.filter((item) => item.action === action).length === 1) {
      await pendingResend;
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture delivery is temporarily unavailable." } });
    }
    return route.fulfill({ json: { ok: true, inviteSent: false, inviteDelivery: "manual",
      inviteUrl: action === "copy-link" ? copyPath : retryPath } });
  });
  await openStudySession(page, "coach", ["tab:dashboard", "feature:manage_players"]);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (value) => { document.body.dataset.copiedPlayerInvite = value; } },
  }));

  const accounts = page.getByRole("dialog", { name: /Player Accounts & Roster Links/ });
  const selectedRow = accounts.locator(".pa-row").filter({ hasText: selected.email });
  const neighborRow = accounts.locator(".pa-row").filter({ hasText: neighbor.email });
  const exactAction = (action) => ({ path: `/auth/players/${selected.id}`, action });
  await playersHeader(page).press("Enter");
  const copy = selectedRow.getByRole("button", { name: "Copy Link", exact: true });
  await copy.press("Enter");
  const copyUrl = new URL(copyPath, page.url()).href;
  await expect(page.locator("body")).toHaveAttribute("data-copied-player-invite", copyUrl);
  await expect(copy).toBeFocused();
  expect(requests).toEqual([exactAction("copy-link")]);
  await page.keyboard.press("Escape");
  await expect(playersHeader(page)).toBeFocused();

  await page.setViewportSize({ width: 980, height: 750 });
  const more = page.getByRole("button", { name: "More actions", exact: true });
  const openFromMore = async () => {
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "Player Accounts", exact: true }).press("Enter");
  };
  await expect(playersHeader(page)).toBeHidden();
  await openFromMore();
  const resend = selectedRow.getByRole("button", { name: "Resend", exact: true });
  const draft = accounts.getByPlaceholder("Email address");
  await expect(resend).toBeVisible();
  await resend.press("Enter");
  await expect.poll(() => requests).toEqual([exactAction("copy-link"), exactAction("resend")]);
  try {
    await expect(resend).toBeDisabled();
    await expect(neighborRow.getByRole("button", { name: "Resend", exact: true })).toBeEnabled();
    await resend.press("Enter");
    await page.keyboard.press("Escape");
    await expect(accounts).toBeHidden();
    await expect(more).toBeFocused();
    await openFromMore();
    await expect(resend).toBeDisabled();
    await draft.fill("unsent-fixture@example.test");
    await resend.press("Enter");
    await page.screenshot({ path: testInfo.outputPath("managed-player-resend-pending.png"), animations: "disabled", scale: "css" });
  } finally {
    releaseFirstResend();
  }
  const failure = page.getByRole("dialog", { name: "Error", exact: true });
  await expect(failure).toContainText("Fixture delivery is temporarily unavailable.");
  await failure.getByRole("button", { name: "OK", exact: true }).press("Enter");
  expect(requests).toEqual([exactAction("copy-link"), exactAction("resend")]);
  await expect(resend).toBeEnabled();
  await expect(resend).toBeFocused();

  await resend.press("Enter");
  const receipt = page.getByRole("dialog", { name: "Invitation Email", exact: true });
  const retryUrl = new URL(retryPath, page.url()).href;
  const link = receipt.getByRole("link", { name: "Open invitation", exact: true });
  await expect(receipt).toContainText("Share the invitation link privately.");
  await expect(link).toHaveAttribute("href", retryUrl);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await receipt.getByRole("button", { name: "Copy invitation link", exact: true }).press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-copied-player-invite", retryUrl);
  await page.screenshot({ path: testInfo.outputPath("managed-player-resend-receipt.png"), animations: "disabled", scale: "css" });
  await receipt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(resend).toBeFocused();
  await expect(draft).toHaveValue("unsent-fixture@example.test");
  await expect(selectedRow.locator(".pa-badge")).toHaveText("Pending");
  await expect(neighborRow.locator(".pa-badge")).toHaveText("Pending");
  expect(requests).toEqual([exactAction("copy-link"), exactAction("resend"), exactAction("resend")]);
  await page.keyboard.press("Escape");
  await expect(accounts).toBeHidden();
  await expect(more).toBeFocused();
  await testInfo.attach("managed-player-fixture-requests", {
    body: JSON.stringify({ requests, selected: selected.id, preservedNeighbor: neighbor.id, copyUrl, retryUrl }, null, 2),
    contentType: "application/json",
  });
});

test("Managed coach without Player Accounts grant omits both entry points", async ({ page, context }, testInfo) => {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  const requests = [];
  await page.route(/\/auth\/players(?:\/[^/?]+)?(?:\?|$)/, (route) => {
    requests.push({ method: route.request().method(), path: new URL(route.request().url()).pathname });
    return route.fulfill({ status: 403, json: { ok: false, error: "Fixture permission denied" } });
  });
  await openStudySession(page, "coach", ["tab:dashboard", "feature:questions"]);
  await expect(playersHeader(page)).toBeHidden();
  await page.setViewportSize({ width: 980, height: 750 });
  await page.getByRole("button", { name: "More actions", exact: true }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Account security", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Player Accounts", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /Player Accounts/ })).toBeHidden();
  expect(requests).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("managed-player-accounts-denied.png"), animations: "disabled", scale: "css" });
});

test("Player can search accessible study content without staff commands", async ({ page }) => {
  await openStudySession(page, "player", []);
  await expectTab(page, "dashboard");
  await goToTab(page, "playbook");
  await expectTab(page, "playbook");
  await expect(page.locator("#playbookTable")).toContainText("Audit Counter");
  await expect(printHeader(page)).toBeHidden();
  await expect(playersHeader(page)).toBeHidden();
  await expect(page.locator("#tab-callsheet")).toBeHidden();
  await openPalette(page);
  await expect(palette(page).locator('[data-command-scope="Practices"], [data-command-scope="Wristbands"]')).toHaveCount(0);
  await query(page).fill("in:plan");
  await expect(palette(page).getByRole("option")).toHaveCount(0);
  await page.evaluate(() => {
    const play = plays.find((candidate) => candidate.play === "Audit Counter");
    play.notes = "Private coaching excerpt";
    play.preShifts = "Private coaching shift";
  });
  await query(page).fill("Private coaching");
  await expect(command(page, "Open Audit Counter")).toHaveCount(0);
  await query(page).fill("Audit Counter");
  await expect(command(page, "Open Audit Counter")).toBeVisible();
  await query(page).press("Alt+Enter");
  const preview = page.locator("#commandPreview");
  await expect(preview).toContainText("Audit Counter");
  await expect(preview.locator(".command-usage")).toHaveCount(0);
  await expect(preview).not.toContainText("Pre-Shift");
  await expect(preview).not.toContainText("Private coaching");
  await query(page).press("Escape");
  for (const name of ["Print and Export Studio", "Wristband Quick Search", "Script Day Templates", "Playbook Data Health"]) {
    await expectCommand(page, name, false);
  }
  await expectCommand(page, "Signals", true);
  await query(page).press("Enter");
  await expectTab(page, "signals");
});

for (const variant of [
  { name: "Questions only", features: ["questions"], inbox: true, reply: false, publish: false },
  { name: "Questions and Comments", features: ["questions", "comments"], inbox: true, reply: true, publish: false },
  { name: "Publish only", features: ["publish_team"], inbox: false, reply: false, publish: true },
  { name: "Questions, Comments and Publish", features: ["questions", "comments", "publish_team"], inbox: true, reply: true, publish: true },
]) {
  test(`Managed communication grants keep Inbox, Reply and Board Create independent with ${variant.name}`, async ({ page }, testInfo) => {
    const grants = ["tab:dashboard", ...variant.features.map((feature) => `feature:${feature}`)];
    const question = {
      id: "role-ui-question", body: "When do we use the counter?", postType: "question",
      playId: publicPlay.id, playSignature: publicPlay.play, state: "open", authorName: "Fixture player",
      createdAt: 1796817600, replyCount: 0,
    };
    await page.route(/\/api\/questions(?:\?|$)/, (route) => {
      expect(route.request().method()).toBe("GET");
      return route.fulfill({ json: { ok: true, questions: [question], summary: { open: 1, needsResponse: 1 } } });
    });
    await openStudySession(page, "coach", grants);
    await goToTab(page, "dashboard");
    await expect(page.locator("#coachDailyPrep")).toBeHidden();
    await expect(page.locator("#coachDailyPublishing")).toBeHidden();
    const opener = page.getByRole("button", { name: "Open inbox" });
    const inbox = page.getByRole("dialog", { name: "Player Inbox" });
    if (variant.inbox) {
      await opener.press("Enter");
      const item = inbox.locator(`[data-q-id="${question.id}"]`);
      await expect(item).toContainText(question.body);
      const reply = item.getByRole("button", { name: "Reply", exact: true });
      if (variant.reply) {
        await reply.press("Enter");
        await expect(item.getByRole("textbox")).toBeFocused();
      } else {
        await expect(reply).toHaveCount(0);
        await expect(item.getByRole("button", { name: "Resolve" })).toHaveCount(0);
      }
      await page.screenshot({ path: testInfo.outputPath("managed-inbox.png"), animations: "disabled", scale: "css" });
      await page.keyboard.press("Escape");
      await expect(inbox).toBeHidden();
      await expect(opener).toBeFocused();
    } else {
      await expect(opener).toHaveCount(0);
    }

    const bell = page.locator("#notifBellBtn");
    const updates = page.locator("#notifDrawer");
    await bell.press("Enter");
    const updatesInbox = updates.getByRole("button", { name: "Player Inbox", exact: true });
    await expect(updatesInbox).toHaveCount(variant.inbox ? 1 : 0);
    await expect(updates.getByRole("button", { name: "Send announcement", exact: true })).toHaveCount(variant.publish ? 1 : 0);
    if (variant.inbox) {
      await updatesInbox.press("Enter");
      await expect(inbox.getByText(question.body, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(inbox).toBeHidden();
    } else {
      await page.keyboard.press("Escape");
    }
    await expect(updates).toHaveAttribute("aria-hidden", "true");
    await expect(updates).not.toBeInViewport();
    await expect(bell).toBeFocused();

    await goToTab(page, "bulletinboard");
    await expectTab(page, "bulletinboard");
    await expect(page.locator("#quickToolsFab")).toBeHidden();
    if (!variant.publish) {
      await expect(boardCreate(page)).toBeHidden();
      return;
    }
    await boardCreate(page).press("Enter");
    await page.getByRole("menuitem", { name: "New team post" }).press("Enter");
    const composer = page.locator("#teamStreamComposerOverlay");
    await expect(composer).toBeVisible();
    await expect(composer.getByRole("textbox", { name: "Message" })).toBeEditable();
    await page.screenshot({ path: testInfo.outputPath("managed-board-composer.png"), animations: "disabled", scale: "css" });
    await page.keyboard.press("Escape");
    await expect(composer).toBeHidden();
    await expect(boardCreate(page)).toBeFocused();
  });
}

for (const [label, mediaGrants] of [
  ["Media only", ["feature:media_upload"]],
  ["Edit only", ["feature:edit_workspace"]],
  ["Edit and Media", ["feature:edit_workspace", "feature:media_upload"]],
]) {
  test(`Managed Signals with ${label} follows the upload grant pairing`, async ({ page }, testInfo) => {
    const grants = ["tab:playbook", "tab:signals", ...mediaGrants];
    const compareKey = "auditjet";
    const clipKey = "signals/motion/" + compareKey;
    const clip = { id: "role-signal-clip", label: "Audit Jet", url: "/role-audit-signal.mp4", duration: 2, size: 130 };
    await page.route((url) => url.pathname === "/clips/manifest", (route) => {
      expect(route.request().method()).toBe("GET");
      return route.fulfill({ json: { ok: true, clips: [clip] } });
    });
    await page.route((url) => url.pathname === "/clips/sigs", (route) =>
      route.fulfill({ json: { ok: true, sigs: [clipKey] } }));
    await page.route("**/role-audit-signal.mp4", (route) => route.fulfill({ contentType: "video/mp4", body: "" }));
    await openStudySession(page, "coach", grants, "playbook");
    await page.evaluate(({ publicPlay, compareKey, clipKey }) => {
      plays = [{ ...publicPlay, motion: "Audit Jet" }];
      storageManager.set(STORAGE_KEYS.SIGNALS, [{ id: "motion:" + compareKey, componentType: "motion",
        componentValue: "Audit Jet", compareKey, clipKey, visibility: "published", clipCount: 1 }],
        { skipCloudAutoPush: true });
      _sigRecordsCache = null;
    }, { publicPlay, compareKey, clipKey });
    await goToTab(page, "signals");
    const signals = page.locator("#signalsApp");
    const chip = signals.locator(".signals-chip", { hasText: "Audit Jet" });
    await expect(chip).toBeVisible();
    await chip.press("Enter");
    const chooser = page.getByRole("dialog", { name: "Audit Jet", exact: true });
    if (mediaGrants.length < 2) {
      await expect(signals.getByRole("heading", { name: "Audit Jet", exact: true })).toBeVisible();
      await expect(chooser).toBeHidden();
      await expect(page.getByRole("button", { name: "Upload Clip", exact: true })).toHaveCount(0);
      await expect(chip).toBeFocused();
      if (mediaGrants.includes("feature:edit_workspace")) {
        await expect(signals.getByRole("button", { name: "Save Details", exact: true })).toBeVisible();
      }
      return;
    }
    await expect(chooser).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Close signal upload" })).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("managed-signals-chooser.png"), scale: "css" });
    const fileChooser = page.waitForEvent("filechooser");
    await chooser.getByRole("button", { name: "Upload Clip", exact: true }).press("Enter");
    const dialogEvent = await fileChooser;
    await dialogEvent.setFiles([]);
    await expect(chooser).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chooser).toBeHidden();
    await expect(chip).toBeFocused();
  });
}
