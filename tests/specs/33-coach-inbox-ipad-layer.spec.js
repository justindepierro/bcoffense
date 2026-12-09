// @ts-check
/**
 * Player Inbox is the coach's existing triage work surface.  Verify its
 * real overlay becomes a safe managed dialog on both iPad orientations,
 * instead of relying on a static drawer class alone.
 */
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

async function openInboxFromFocusedTrigger(page) {
  await page.evaluate(() => {
    document.getElementById("__coachInboxReturnTarget")?.remove();
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.id = "__coachInboxReturnTarget";
    trigger.textContent = "Open player inbox";
    trigger.style.cssText = "position:fixed;left:8px;top:8px;width:44px;height:44px;z-index:1;";
    document.body.appendChild(trigger);
    trigger.focus({ preventScroll: true });
    openQuestionInbox("open", trigger);
  });
  await expect(page.locator("#qInboxOverlay")).toBeVisible();
}

async function inboxState(page) {
  return page.evaluate(() => {
    const overlay = document.getElementById("qInboxOverlay");
    const panel = overlay?.querySelector(".q-inbox-panel");
    const body = document.getElementById("qInboxBody");
    const close = overlay?.querySelector(".q-inbox-close");
    const controls = Array.from(overlay?.querySelectorAll("#qInboxStateFilter, #qInboxTypeFilter, #qInboxSort") || []);
    const panelRect = panel?.getBoundingClientRect();
    const closeRect = close?.getBoundingClientRect();
    return {
      layerOpen: overlay?.dataset.layerOpen === "true",
      layerId: overlay?.dataset.layerId || "",
      active: overlay?.classList.contains("app-layer-active"),
      safeArea: overlay?.classList.contains("app-layer-safe-area"),
      locked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
      closeFocused: document.activeElement === close,
      overlayOverflow: overlay ? getComputedStyle(overlay).overflowY : "",
      panelOverflow: panel ? getComputedStyle(panel).overflowY : "",
      bodyOverflow: body ? getComputedStyle(body).overflowY : "",
      visualHeight: window.visualViewport?.height || window.innerHeight,
      panelHeight: panelRect?.height || 0,
      close: closeRect && { width: closeRect.width, height: closeRect.height, top: closeRect.top, bottom: closeRect.bottom },
      controls: controls.map((control) => {
        const rect = control.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    };
  });
}

test.describe("Coach Inbox iPad layer", () => {
  test.use({ serviceWorkers: "block" });

  test("keeps Player Inbox focused, safe-height bounded, and return-focus managed", async ({ page }, testInfo) => {
    test.skip(
      !["ipad-portrait", "ipad-landscape"].includes(testInfo.project.name),
      "The Inbox tablet workbench requires touch-enabled WebKit iPad projects.",
    );

    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
    await openInboxFromFocusedTrigger(page);

    const state = await inboxState(page);
    expect(state.layerOpen).toBe(true);
    expect(state.layerId).toBe("qInboxOverlay");
    expect(state.active).toBe(true);
    expect(state.safeArea).toBe(true);
    expect(state.locked).toBe(true);
    expect(state.scrollOwner).toBe("layer");
    expect(state.closeFocused).toBe(true);
    expect(state.overlayOverflow).toBe("hidden");
    expect(state.panelOverflow).toBe("hidden");
    expect(state.bodyOverflow).toMatch(/auto|scroll/);
    expect(state.panelHeight).toBeLessThanOrEqual(state.visualHeight + 1);
    expect(state.close?.width || 0).toBeGreaterThanOrEqual(44);
    expect(state.close?.height || 0).toBeGreaterThanOrEqual(44);
    expect(state.close?.top || 0).toBeGreaterThanOrEqual(0);
    expect(state.close?.bottom || Infinity).toBeLessThanOrEqual(state.visualHeight + 1);
    expect(state.controls.length).toBe(3);
    state.controls.forEach((control) => {
      expect(control.height).toBeGreaterThanOrEqual(44);
    });
    await assertNoHorizontalOverflow(page);

    await page.keyboard.press("Escape");
    await expect(page.locator("#qInboxOverlay")).toBeHidden();
    const afterClose = await page.evaluate(() => ({
      focused: document.activeElement?.id || "",
      locked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
    }));
    expect(afterClose.focused).toBe("__coachInboxReturnTarget");
    expect(afterClose.locked).toBe(false);
    expect(afterClose.scrollOwner).not.toBe("layer");
  });

  test("replies, resolves, and reviews from the shared queue", async ({ page }, testInfo) => {
    test.skip(!process.env.BCOFFENSE_E2E_LOCAL || !["ipad-portrait", "webkit-iphone"].includes(testInfo.project.name),
      "Use the local iPad or iPhone WebKit project for the mocked coach workflow.");
    const playId = "11::Trips::Power";
    const items = [
      { id: "question-1", playId, postType: "question", state: "open", authorName: "Player One", body: "What is my landmark?" },
      { id: "comment-2", playId, postType: "comment", authorName: "Player Two", body: "I reviewed the footwork." },
    ].map((item) => ({ ...item, createdAt: 1500000000, reviewedAt: null, latestReply: null }));
    const [question, comment] = items;
    const posted = [];
    let finishAnswer;
    const answerResponse = new Promise((resolve) => { finishAnswer = resolve; });
    let rejectReview = true;
    await page.route(/\/api\/questions(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "PATCH") {
        expect(request.postDataJSON()).toEqual({ postId: comment.id });
        if (rejectReview) {
          rejectReview = false;
          return route.fulfill({ status: 503, json: { ok: false, error: "Try review again." } });
        }
        comment.reviewedAt = 1700000000;
        return route.fulfill({ json: { ok: true, reviewedAt: comment.reviewedAt } });
      }
      const state = new URL(request.url()).searchParams.get("state");
      const open = Number(question.state === "open");
      const unreviewedComments = Number(comment.reviewedAt === null);
      const questions = state === "all" ? items
        : state === "answered" ? items.filter((item) => item.state === "answered")
          : items.filter((item) => item.state === "open" || item.postType === "comment" && !item.reviewedAt);
      return route.fulfill({ json: { ok: true, questions, summary: { open, unreviewedComments, needsResponse: open + unreviewedComments } } });
    });
    await page.route("**/api/threads/**", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const payload = route.request().postDataJSON();
      posted.push(payload);
      if (payload.post_type === "comment") {
        await answerResponse;
        question.state = "answered";
      }
      const id = `reply-${posted.length}`;
      question.latestReply = { id, body: payload.body, postType: payload.post_type, authorName: "Coach" };
      return route.fulfill({ json: { ok: true, post: { id, moderationStatus: "approved" } } });
    });
    await page.route("**/api/posts/question-1", async (route) => {
      expect(route.request().postDataJSON()).toEqual({ action: "resolve" });
      question.state = "resolved";
      return route.fulfill({ json: { ok: true, questionState: "resolved" } });
    });
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "coach", role: "coach", label: "Coach", teamId: "team-e2e" },
    } }));

    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
    await openInboxFromFocusedTrigger(page);
    const inbox = page.getByRole("dialog", { name: "Player Inbox" });
    const questionRow = inbox.locator('[data-q-id="question-1"]');
    const commentRow = inbox.locator('[data-q-id="comment-2"]');
    await expect(inbox.getByRole("combobox", { name: "Filter by state" })).toHaveValue("needs_response");
    await questionRow.getByRole("button", { name: "Reply", exact: true }).click();
    const editor = questionRow.getByRole("textbox", { name: "Reply in the team discussion" });
    await expect(editor).toBeFocused();
    await editor.fill("Which concept are you asking about?");
    await questionRow.getByRole("combobox", { name: "Reply type" }).selectOption("coach_clarification");
    const phoneKeyboard = testInfo.project.name === "webkit-iphone";
    if (phoneKeyboard) {
      await expect(editor).toHaveAttribute("enterkeyhint", "send");
      await editor.press("Enter");
    } else await questionRow.getByRole("button", { name: "Send reply" }).click();
    const clarification = questionRow.locator(".q-inbox-receipt").filter({ hasText: "Your clarification" });
    await expect(clarification).toContainText("Sent");
    await expect(questionRow).toContainText("Open");
    expect(posted[0]).toMatchObject({ body: "Which concept are you asking about?", parent_post_id: question.id, post_type: "coach_clarification" });

    await questionRow.getByRole("button", { name: "Reply", exact: true }).click();
    const answerText = "First step goes to the near hip.";
    await editor.fill(answerText);
    if (phoneKeyboard) {
      await questionRow.getByRole("button", { name: "New line", exact: true }).click();
      await expect(editor).toBeFocused();
      await expect(editor).toHaveValue(answerText + "\n");
      await editor.press("Shift+Enter");
      await expect(editor).toHaveValue(answerText + "\n\n");
      await editor.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
      expect(posted).toHaveLength(1);
      await editor.evaluate((textarea) => textarea.dispatchEvent(new InputEvent("beforeinput", {
        inputType: "insertLineBreak", bubbles: true, cancelable: true,
      })));
    } else await editor.press("Control+Enter");
    const answer = questionRow.locator(".q-inbox-receipt").filter({ hasText: answerText });
    await expect(answer).toContainText("Sending…");
    await expect(answer.locator(".q-inbox-receipt-sent")).toHaveCount(0);
    finishAnswer();
    await expect(answer.locator(".q-inbox-receipt-sent")).toHaveText("Sent");
    await expect(questionRow).toContainText("Answered");
    expect(posted[1]).toMatchObject({ body: "First step goes to the near hip.", parent_post_id: question.id, post_type: "comment", client_post_id: expect.any(String) });

    await commentRow.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(commentRow.getByRole("alert")).toHaveText("Try review again.");
    await expect(commentRow).toBeVisible();
    await commentRow.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(commentRow).toHaveCount(0);

    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains("app-ready"));
    await openInboxFromFocusedTrigger(page);
    const refreshedAnswers = page.waitForResponse((response) =>
      response.url().includes("/api/questions?") && new URL(response.url()).searchParams.get("state") === "answered");
    await inbox.getByRole("combobox", { name: "Filter by state" }).selectOption("answered");
    expect((await (await refreshedAnswers).json()).questions).toMatchObject([{ id: question.id, latestReply: { body: "First step goes to the near hip." } }]);
    await expect(questionRow.getByText("First step goes to the near hip.", { exact: true })).toBeVisible();
    await questionRow.getByRole("button", { name: "Resolve" }).click();
    await expect(questionRow).toHaveCount(0);
    await expect(inbox.getByRole("combobox", { name: "Filter by state" })).toHaveValue("answered");

    await inbox.getByRole("combobox", { name: "Filter by state" }).selectOption("all");
    await expect(commentRow).toContainText("Reviewed");
    await page.evaluate(() => {
      window.openDiscussionForPlayId = (id, { postId }) => { window.__coachInboxTarget = [id, postId]; };
    });
    await commentRow.getByRole("button", { name: "Open discussion" }).click();
    await expect.poll(() => page.evaluate(() => window.__coachInboxTarget)).toEqual([playId, comment.id]);
    await expect(inbox).toBeHidden();
  });

  test("keeps Inbox filters readable and reveals the reply controls on a short phone", async ({ page }, testInfo) => {
    test.skip(!process.env.BCOFFENSE_E2E_LOCAL || testInfo.project.name !== "webkit-iphone",
      "Use the local iPhone WebKit project for the short-screen Inbox.");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "coach", role: "coach", label: "Coach", teamId: "team-e2e" },
    } }));
    await page.route("**/api/questions?**", (route) => route.fulfill({ json: {
      ok: true,
      questions: [{ id: "short-inbox", playId: "11::Trips::Power", postType: "question", state: "open",
        authorName: "Player One", body: "Where should I aim if the edge widens?", createdAt: 1700000000 }],
      summary: { open: 1, needsResponse: 1 },
    } }));
    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    await openInboxFromFocusedTrigger(page);

    const inbox = page.getByRole("dialog", { name: "Player Inbox" });
    const sort = inbox.getByRole("combobox", { name: "Sort by" });
    await expect(sort).toBeVisible();
    const filtersFit = await inbox.locator("select").evaluateAll((filters) => {
      const text = document.createElement("canvas").getContext("2d");
      return filters.every((filter) => {
        const style = getComputedStyle(filter);
        text.font = style.fontSize + " " + style.fontFamily;
        // Reserve space inside the native select for padding and its indicator.
        return filter.getBoundingClientRect().height >= 44 &&
          text.measureText(filter.selectedOptions[0].textContent).width + 28 <= filter.clientWidth;
      });
    });
    expect(filtersFit).toBe(true);
    const sorted = page.waitForRequest((request) => new URL(request.url()).searchParams.get("sort") === "oldest");
    await sort.selectOption("oldest");
    await sorted;

    await page.setViewportSize({ width: 568, height: 320 });
    const row = inbox.locator('[data-q-id="short-inbox"]');
    const reply = row.getByRole("button", { name: "Reply", exact: true });
    await reply.scrollIntoViewIfNeeded();
    await expect(reply).toBeInViewport({ ratio: 1 });
    await expect(sort).not.toBeInViewport({ ratio: 0.5 });
    await expect(inbox.getByRole("button", { name: "Close player inbox" })).toBeInViewport({ ratio: 1 });

    await reply.tap();
    const editor = row.getByRole("textbox", { name: "Reply in the team discussion" });
    await page.setViewportSize({ width: 568, height: 250 });
    await expect(editor).toBeFocused();
    await expect(editor).toBeInViewport({ ratio: 1 });
  });

  for (const role of ["coach", "admin"]) {
    test(`${role} can log a warning on a hidden post without publishing it`, async ({ page }, testInfo) => {
      test.skip(!process.env.BCOFFENSE_E2E_LOCAL || testInfo.project.name !== "webkit-iphone",
        "Use the local iPhone WebKit project for the mocked moderation workflow.");
      const post = { id: "blocked-player-post", authorName: "Player One", body: "Review fixture", playId: "11::Trips::Power",
        moderationStatus: "blocked", reviewPending: true, moderationCategory: "test_flag" };
      const editPost = { ...post, id: "held-for-edit", body: "Original held text", moderationStatus: "pending_review" };
      const posts = role === "admin" ? [post, editPost] : [post];
      await page.route("**/auth/me", (route) => route.fulfill({ json: {
        authenticated: true,
        user: { username: role, role, label: role, teamId: "team-e2e" },
      } }));
      let finishWarning;
      const warningResponse = new Promise((resolve) => { finishWarning = resolve; });
      const actions = [];
      await page.route("**/api/moderation/**", async (route) => {
        const request = route.request();
        if (request.method() === "GET") return route.fulfill({ json: { ok: true, posts, count: posts.filter((row) => row.reviewPending).length } });
        const { action } = request.postDataJSON();
        actions.push(action);
        if (action === "warn") await warningResponse;
        if (action === "reject") post.reviewPending = false;
        if (action === "edit_approve") {
          editPost.reviewPending = false;
          return route.fulfill({ json: { ok: true, newStatus: "approved", reviewPending: false, editedBody: "Published &amp; reviewed" } });
        }
        return route.fulfill({ json: { ok: true, newStatus: "blocked", reviewPending: post.reviewPending } });
      });
      await login(page, { role, password: "password" });
      await dismissFirstUse(page);
      await goToTab(page, "dashboard");
      await openInboxFromFocusedTrigger(page);
      const moderationButton = page.getByRole("dialog", { name: "Player Inbox" }).getByRole("button", { name: "Moderation queue" });
      await moderationButton.click();
      const queue = page.getByRole("dialog", { name: "Moderation queue" });
      const card = queue.locator(`[data-post-id="${post.id}"]`);
      await expect(card.locator(".disc-mod-status")).toHaveText("Hidden");
      await card.getByText("More actions").click();
      await card.getByRole("button", { name: "Log warning" }).click();
      const warning = page.getByRole("dialog", { name: "Log warning" });
      await warning.getByRole("textbox").fill("Reviewed with staff.");
      await warning.getByRole("button", { name: "OK" }).click();
      await expect(card.getByRole("status")).toHaveText("Updating…");
      finishWarning();
      await expect(card.getByRole("status")).toHaveText("Warning logged. Post remains in review.");
      await expect(card.locator(".disc-mod-status")).toHaveText("Hidden");
      await expect(card.getByRole("button", { name: "Publish post" })).toBeEnabled();
      await card.getByRole("button", { name: "Keep hidden" }).click();
      await page.getByRole("dialog", { name: "Keep post hidden" }).getByRole("button", { name: "OK" }).click();
      await expect(card.getByRole("status")).toHaveText("Post kept hidden.");
      await expect(card.locator(".disc-mod-status")).toHaveText("Reviewed · hidden");
      await expect(card.getByRole("button", { name: "Publish post" })).toHaveCount(0);
      expect(actions).toEqual(["warn", "reject"]);
      if (role === "admin") {
        const editCard = queue.locator(`[data-post-id="${editPost.id}"]`);
        await editCard.getByText("More actions").click();
        await editCard.getByRole("button", { name: "Edit and publish" }).click();
        const edit = page.getByRole("dialog", { name: "Edit & Approve" });
        await edit.getByRole("textbox").fill("Proposed text");
        await edit.getByRole("button", { name: "OK" }).click();
        await expect(editCard.getByRole("status")).toHaveText("Edited post published.");
        await expect(editCard.locator(".disc-mod-body")).toHaveText("Published & reviewed");
      }
      await queue.getByRole("button", { name: "Close", exact: true }).click();
      await expect(moderationButton).toBeFocused();
      await assertNoHorizontalOverflow(page);
    });
  }

  test("keeps a moderation alert unread until its exact retried item opens", async ({ page }, testInfo) => {
    test.skip(!process.env.BCOFFENSE_E2E_LOCAL || testInfo.project.name !== "webkit-iphone",
      "Use the local iPhone WebKit project for the mocked moderation notification.");
    const postId = "review-target";
    const notification = { id: "flagged-alert", type: "moderation_alert", title: "A message needs review",
      deepLink: `moderation:${postId}`, createdAt: 1710000000, read: false };
    const post = { id: postId, authorName: "Player", body: "Flagged message fixture", moderationStatus: "blocked", reviewPending: true };
    let readCount = 0;
    let attempts = 0;
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "coach", role: "coach", label: "Coach", teamId: "team-e2e" },
    } }));
    await page.route(/\/api\/notifications(?:\/|\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "PATCH") {
        expect(new URL(request.url()).pathname).toBe(`/api/notifications/${notification.id}`);
        expect(await page.locator(`[data-post-id="${postId}"]`).evaluate((row) => row === document.activeElement)).toBe(true);
        readCount += 1;
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { ok: true, notifications: [{ ...notification, read: Boolean(readCount) }], unread: Number(!readCount) } });
    });
    await page.route("**/api/moderation/queue?**", (route) => {
      const target = new URL(route.request().url()).searchParams.get("postId");
      if (!target) return route.fulfill({ json: { ok: true, count: 1, posts: [] } });
      expect(target).toBe(postId);
      attempts += 1;
      if (attempts === 1) return route.fulfill({ status: 503, json: { ok: false, error: "Try review again." } });
      return route.fulfill({ json: { ok: true, count: 1, posts: [post] } });
    });

    await login(page, { role: "coach", password: "password" });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
    await page.locator("#notifBellBtn").click();
    await page.locator(`#notif-${notification.id}`).click();
    const queue = page.getByRole("dialog", { name: "Moderation queue" });
    const retry = queue.getByRole("button", { name: "Try again" });
    await expect(queue.getByRole("alert")).toHaveText("Try review again.");
    await expect(retry).toBeFocused();
    expect(readCount).toBe(0);
    await retry.click();
    await expect(queue.getByText(post.body)).toBeVisible();
    await expect.poll(() => readCount).toBe(1);
    expect(attempts).toBe(2);
  });
});
