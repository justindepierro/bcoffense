const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });

const play = { id: "compact-read", type: "Run", personnel: "11", formation: "Trips", play: "Compact Read" };
const threadId = "11::Trips::Compact Read";
const targetId = "compact-target-post";
const siblingId = "compact-sibling-post";
const panel = (page) => page.locator("#ppDiscDrawer:visible, #pbWorkflowPanel.visible");
const threadPost = (page, id = targetId) => panel(page).locator(`[data-post-id="${id}"]`);
const react = (page) => threadPost(page).locator(`[data-action="openDiscReactionPicker"][data-arg="${targetId}"]`);
const reply = (page) => threadPost(page).locator(`[data-action="openDiscReplyComposer"][data-arg^="${targetId}::"]`);
const picker = (page) => page.getByRole("dialog", { name: "Choose a reaction", exact: true });
const sheet = (page) => page.getByRole("dialog", { name: "Reply composer", exact: true });
const field = (scope) => scope.getByRole("textbox", { name: "Write a reply…" });

test.beforeEach(({}, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses disposable loopback discussion fixtures and desktop pointer profiles.");
});

function makePost(id, body, authorName, extras = {}) {
  return { id, body, authorName, authorId: authorName, authorRole: "coach", postType: "comment", moderationStatus: "approved",
    createdAt: 1710000000, reactions: [], replies: [], replyCount: 0, ...extras };
}

async function openDiscussion(page, width, role = "coach") {
  const writes = { reactions: [], replies: [] };
  const target = makePost(targetId, "Read the first overhang before committing.", "Audit Coach");
  const sibling = makePost(siblingId, "A separate coaching point.", "Neighbor Coach");
  await page.context().route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true,
    user: { username: role, role, label: "Audit user", teamId: "team-e2e", d1UserId: `audit-${role}` },
  } }));
  await page.route("**/api/posts/*/react", (route) => {
    const requested = route.request().postDataJSON();
    const postId = new URL(route.request().url()).pathname.split("/").at(-2);
    writes.reactions.push({ postId, requested });
    const post = postId === targetId ? target : sibling;
    post.reactions = requested.selected ? [{ key: requested.reaction_key, count: 1, mine: true }] : [];
    return route.fulfill({ json: { ok: true, reactions: post.reactions } });
  });
  await page.route("**/api/threads/**", (route) => {
    const requestedThread = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
    if (requestedThread === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
    if (route.request().method() === "POST") {
      const requested = route.request().postDataJSON();
      writes.replies.push({ requestedThread, requested });
      const post = makePost(requested.client_post_id, requested.body, "Audit user", {
        parentPostId: requested.parent_post_id, rootPostId: requested.parent_post_id,
        authorRole: role, authorId: `audit-${role}`, postType: requested.post_type, depth: 1,
      });
      const parent = post.parentPostId === targetId ? target : sibling;
      parent.replies.push(post);
      parent.replyCount += 1;
      return route.fulfill({ json: { ok: true, post } });
    }
    return route.fulfill({ json: { ok: true, thread: { id: requestedThread, total: 2, locked: false },
      posts: [target, sibling], hasMore: false,
    } });
  });
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await page.evaluate(async (playFixture) => {
    plays = [playFixture];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    if (getCurrentAuthUser().role === "coach") {
      script = [{ id: "compact-audit", isSeparator: true, label: "Compact Audit" },
        { ...playFixture, id: "compact-rep", originalPlayId: playFixture.id }];
      renderScript();
    } else {
      filterPlays();
    }
  }, play);
  await goToTab(page, role === "coach" ? "script" : "playbook");
  await page.setViewportSize({ width, height: 900 });
  if (role === "coach") await page.locator("#scriptPlays .script-disc-badge").click();
  else await page.getByRole("button", { name: /Ask coach about.*Compact Read/ }).click();
  await expect(threadPost(page).locator(".disc-post-body")).toHaveText(target.body);
  return writes;
}

test("compact reactions dismiss, wrap through visible options, and update only the selected post", async ({ page }, info) => {
  const writes = await openDiscussion(page, 480);
  const backdrop = page.locator("#discReactionPickerOverlay");
  await react(page).press("Enter");
  await expect(picker(page)).toHaveAttribute("aria-modal", "true");
  await expect(backdrop).toBeVisible();
  await expect(picker(page).getByRole("button", { name: "Got it", exact: true })).toBeFocused();
  const longestQuickLabel = picker(page).getByRole("button", { name: "Still Confused", exact: true }).locator(".disc-picker-label");
  expect(await longestQuickLabel.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("reaction-sheet.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("ArrowLeft");
  await expect(picker(page).getByRole("button", { name: "Still Confused", exact: true })).toBeFocused();
  const disclosure = picker(page).locator("summary");
  await disclosure.press("Tab");
  await expect(picker(page).getByRole("button", { name: "Close reaction picker" })).toBeFocused();
  const love = picker(page).getByRole("button", { name: "Love it", exact: true });
  await expect(love).toBeHidden();
  await disclosure.press("Enter");
  await expect(love).toBeVisible();
  await picker(page).getByRole("button", { name: "Got it", exact: true }).press("ArrowLeft");
  await expect(picker(page).getByRole("button", { name: "Strong", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(react(page)).toBeFocused();
  expect(writes.reactions).toEqual([]);

  await react(page).click();
  await backdrop.click({ position: { x: 10, y: 20 } });
  await expect(picker(page)).toBeHidden();
  await expect(react(page)).toBeFocused();
  expect(writes.reactions).toEqual([]);

  await react(page).press("Enter");
  await picker(page).getByRole("button", { name: "Like", exact: true }).press("Enter");
  await expect.poll(() => writes.reactions).toEqual([{ postId: targetId, requested: { reaction_key: "thumbs_up", selected: true } }]);
  await expect(threadPost(page).getByRole("button", { name: /Like.*1 reaction/ })).toHaveAttribute("aria-pressed", "true");
  await expect(threadPost(page, siblingId).getByRole("button", { name: /Like.*reaction/ })).toHaveCount(0);
  await expect(react(page)).toBeFocused();

  await page.setViewportSize({ width: 481, height: 900 });
  await react(page).press("Enter");
  await expect(picker(page)).toHaveAttribute("aria-modal", "false");
  await expect(backdrop).toBeHidden();
  await expect(picker(page).getByRole("button", { name: "Like", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(react(page)).toBeFocused();
  await react(page).click();
  await picker(page).getByRole("button", { name: "Close reaction picker" }).click();
  await expect(picker(page)).toBeHidden();
  await expect(react(page)).toBeFocused();
});

test("compact reply backdrop preserves or discards the draft before sending one scoped coach reply", async ({ page }, info) => {
  const writes = await openDiscussion(page, 600);
  const backdrop = page.locator("#discReplySheetOverlay");
  const draft = "Leave this draft unless I choose Discard.";
  await reply(page).press("Enter");
  await expect(sheet(page)).toHaveAttribute("aria-modal", "true");
  await expect(sheet(page)).toContainText("Replying to Audit Coach");
  await expect(field(sheet(page))).toBeFocused();
  await expect(sheet(page).getByRole("combobox", { name: "Reply type" })).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: "Mark Up Play" })).toBeVisible();
  await expect(backdrop).toBeVisible();
  await field(sheet(page)).fill(draft);
  await page.screenshot({ path: info.outputPath("coach-reply-sheet.png"), animations: "disabled", scale: "css" });
  await backdrop.click({ position: { x: 10, y: 20 } });
  const confirm = page.getByRole("dialog", { name: "Confirm", exact: true });
  await expect(confirm).toContainText("Discard your unsaved reply?");
  const keep = confirm.getByRole("button", { name: "Keep Writing" });
  await expect(keep).toBeFocused();
  await page.screenshot({ path: info.outputPath("keep-or-discard-reply.png"), animations: "disabled", scale: "css" });
  await keep.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(field(sheet(page))).toBeFocused();
  await expect(field(sheet(page))).toHaveValue(draft);
  expect(writes.replies).toEqual([]);

  await page.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(sheet(page)).toBeHidden();
  await expect(backdrop).toBeHidden();
  await expect(reply(page)).toBeFocused();
  expect(writes.replies).toEqual([]);

  await reply(page).click();
  await expect(field(sheet(page))).toBeFocused();
  await expect(field(sheet(page))).toHaveValue("");
  const replyType = sheet(page).getByLabel("Reply type", { exact: true });
  await expect(replyType).toBeVisible();
  await replyType.selectOption({ label: "Clarification" });
  await expect(replyType).toHaveValue("coach_clarification");
  const clarification = "Take the first overhang outside the tackle.";
  await field(sheet(page)).fill(clarification);
  await sheet(page).getByRole("button", { name: "Reply", exact: true }).press("Enter");
  await expect.poll(() => writes.replies).toMatchObject([{ requestedThread: threadId,
    requested: { body: clarification, parent_post_id: targetId, post_type: "coach_clarification" },
  }]);
  await expect(threadPost(page).locator(".disc-post--reply .disc-post-body")).toHaveText(clarification);
  await expect(threadPost(page, siblingId).locator(".disc-post--reply")).toHaveCount(0);
  await expect(sheet(page)).toBeHidden();
  await expect(reply(page)).toBeFocused();
});

test("player compact reply hides coach actions and becomes an inline reply above 600 pixels", async ({ page }) => {
  const writes = await openDiscussion(page, 600, "player");
  await reply(page).press("Enter");
  await expect(field(sheet(page))).toBeFocused();
  await expect(sheet(page).getByRole("combobox", { name: "Reply type" })).toHaveCount(0);
  await expect(sheet(page).getByRole("button", { name: "Mark Up Play" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await expect(reply(page)).toBeFocused();
  await page.setViewportSize({ width: 601, height: 900 });
  await reply(page).press("Enter");
  await expect(sheet(page)).toBeHidden();
  const inline = threadPost(page).locator(".disc-composer--reply");
  await expect(field(inline)).toBeFocused();
  await inline.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(inline).toHaveCount(0);
  await expect(reply(page)).toBeFocused();
  expect(writes.replies).toEqual([]);
});
