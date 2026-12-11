const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

const COACH_ONE = {
  id: "access-coach-one", email: "film.coach@example.test", displayName: "Film Coach", role: "coach", status: "active",
  permissions: ["tab:dashboard", "tab:playbook", "tab:gameplan", "tab:leaderboard", "feature:questions"],
};
const COACH_TWO = {
  id: "access-coach-two", email: "practice.coach@example.test", displayName: "Practice Coach", role: "coach", status: "active",
  permissions: ["tab:dashboard", "tab:script"],
};

async function openCoachAccess(page) {
  await login(page, { role: "admin" });
  await dismissFirstUse(page);
  await page.locator('.app-header-actions > [data-action="showUpload"]').click();
  await page.locator('#uploadSection [data-action="openCoachAccessManager"]').click();
  const access = page.getByRole("dialog", { name: /Coach Access/ });
  await expect(access.getByRole("button", { name: /^Film Coach/ })).toBeVisible();
  return access;
}

test.describe("Desktop Coach Access", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(({}, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses disposable desktop coach accounts.");
  });

  test("saved study and Player Accounts grants reach the recipient without changing legacy grants", async ({ page, browser, baseURL }) => {
    const { parseCoachPermissions } = await import("../../functions/_lib/staff-access.js");
    let permissions = [...COACH_ONE.permissions];
    let revision = 0;
    await page.route("**/auth/players", (route) => route.fulfill({ json: {
      ok: true, players: [{ ...COACH_ONE, permissions }, COACH_TWO],
    } }));
    await page.route(`**/auth/players/${COACH_ONE.id}`, (route) => {
      const request = route.request().postDataJSON();
      expect(request.action).toBe("set-coach-access");
      permissions = parseCoachPermissions(request.permissions, []);
      revision++;
      return route.fulfill({ json: { ok: true, permissions } });
    });

    const access = await openCoachAccess(page);
    const quiz = access.locator('[data-permission="tab:quiz"]');
    const playerAccounts = access.locator('[data-permission="feature:manage_players"]');
    const save = access.getByRole("button", { name: "Save access" });
    await expect(quiz).not.toBeChecked();
    await expect(access.locator('[data-permission="feature:print"]')).toBeDisabled();
    await quiz.check();
    await playerAccounts.check();
    await save.press("Enter");
    await expect.poll(() => permissions).toContain("tab:quiz");
    await expect(quiz).toBeChecked();
    await expect(save).toBeFocused();
    await expect(access.locator('[data-permission="tab:gameplan"]')).toHaveCount(0);
    expect(permissions).toEqual(expect.arrayContaining(COACH_ONE.permissions));
    await expect(access.getByText(/sign in again/i)).toBeVisible();

    const recipient = await browser.newContext({ baseURL, serviceWorkers: "block" });
    try {
      const coach = await recipient.newPage();
      let signedInRevision = -1;
      const user = () => ({
        username: COACH_ONE.email, role: "coach", label: "Coach", d1UserId: COACH_ONE.id,
        teamId: "team-e2e", managedCoach: true, permissions,
      });
      await recipient.route("**/auth/me", (route) => signedInRevision === revision
        ? route.fulfill({ json: { authenticated: true, user: user() } })
        : route.fulfill({ status: 401, json: { authenticated: false } }));
      await recipient.route("**/api/notifications**", (route) => signedInRevision === revision
        ? route.fulfill({ json: { ok: true, notifications: [], unread: 0 } })
        : route.fulfill({ status: 401, json: { ok: false } }));
      await recipient.route("**/auth/login", (route) => {
        expect(route.request().postDataJSON().username).toBe(COACH_ONE.email);
        signedInRevision = revision;
        return route.fulfill({ json: { ok: true, user: user() } });
      });
      const signIn = async () => {
        await coach.locator("#authUsername").fill(COACH_ONE.email);
        await coach.locator("#authPassword").fill("local-fixture-password");
        await coach.locator("#authLoginSubmit").click();
        await expect(coach.locator("body")).toHaveAttribute("data-auth-managed-coach", "true");
      };
      await coach.goto("/");
      await signIn();
      await dismissFirstUse(coach);
      await coach.locator("#tab-quiz").click();
      await expect(coach.locator("#quiz.panel.active")).toBeVisible();
      await expect(coach.locator("#tab-gameplan")).toBeHidden();
      const players = coach.locator('.app-header-actions > [data-action="openPlayersAdmin"]');
      await players.click();
      await expect(coach.getByRole("dialog", { name: /Player Accounts/ })).toBeVisible();
      await coach.keyboard.press("Escape");
      await expect(players).toBeFocused();
      await coach.setViewportSize({ width: 790, height: 750 });
      const more = coach.getByRole("button", { name: "More actions", exact: true });
      await more.click();
      await coach.getByRole("menuitem", { name: "Player Accounts" }).click();
      await expect(coach.getByRole("dialog", { name: /Player Accounts/ })).toBeVisible();
      await coach.keyboard.press("Escape");
      await expect(more).toBeFocused();

      await quiz.uncheck();
      await playerAccounts.uncheck();
      await save.click();
      await expect.poll(() => revision).toBe(2);
      expect(permissions).toEqual(COACH_ONE.permissions);
      expect(await coach.evaluate(async () => (await fetch("/api/notifications")).status)).toBe(401);
      await expect(coach.locator("#authLoginOverlay")).toBeVisible();
      await signIn();
      await expect(coach.locator("#tab-quiz")).toBeHidden();
      await more.click();
      await expect(coach.locator(".header-overflow-menu [data-action='openPlayersAdmin']")).toBeHidden();
      await expect(coach.locator("#tab-playbook")).toBeVisible();
    } finally {
      await recipient.close();
    }
  });

  test("failed access save retains the draft and retry confirms only the selected coach", async ({ page }, info) => {
    const { parseCoachPermissions } = await import("../../functions/_lib/staff-access.js");
    const accounts = [COACH_ONE, COACH_TWO].map((coach) => ({ ...coach, permissions: [...coach.permissions] }));
    const attemptedWrites = [];
    const unavailable = "Coach access fixture unavailable. Try again.";
    let finishFailure;
    const pendingFailure = new Promise((resolve) => { finishFailure = resolve; });
    await page.route("**/auth/players", (route) => route.fulfill({ json: { ok: true, players: accounts } }));
    await page.route("**/auth/players/*", async (route) => {
      const { pathname } = new URL(route.request().url());
      const payload = route.request().postDataJSON();
      attemptedWrites.push({ pathname, method: route.request().method(), payload });
      if (attemptedWrites.length === 1) {
        await pendingFailure;
        return route.fulfill({ status: 503, json: { ok: false, error: unavailable } });
      }
      accounts[0].permissions = parseCoachPermissions(payload.permissions, []);
      return route.fulfill({ json: { ok: true, permissions: accounts[0].permissions } });
    });

    const access = await openCoachAccess(page);
    const coachOne = access.getByRole("button", { name: /^Film Coach/ });
    const coachTwo = access.getByRole("button", { name: /^Practice Coach/ });
    const quiz = access.locator('[data-permission="tab:quiz"]');
    const questions = access.locator('[data-permission="feature:questions"]');
    const save = access.getByRole("button", { name: "Save access", exact: true });
    const refresh = access.getByRole("button", { name: "Refresh", exact: true });
    const permissions = [...COACH_ONE.permissions.filter((permission) => permission !== "feature:questions"), "tab:quiz"];
    const expectedWrite = {
      pathname: `/auth/players/${COACH_ONE.id}`,
      method: "POST",
      payload: { action: "set-coach-access", permissions },
    };

    await expect(coachOne).toHaveClass(/\bis-selected\b/);
    await quiz.check();
    await questions.uncheck();
    try {
      await save.press("Enter");
      await expect.poll(() => attemptedWrites).toEqual([expectedWrite]);
      await expect(access.getByRole("button", { name: "Saving…" })).toBeDisabled();
      await expect(quiz).toBeDisabled();
      await expect(refresh).toBeDisabled();
    } finally {
      finishFailure();
    }

    const error = page.locator(".toast-error.show").filter({ hasText: unavailable });
    await expect(error).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(save).toBeFocused();
    await expect(quiz).toBeChecked();
    await expect(questions).not.toBeChecked();
    expect(accounts).toEqual([COACH_ONE, COACH_TWO]);
    await page.screenshot({ path: info.outputPath("coach-access-save-failed.png"), animations: "disabled", scale: "css" });

    await page.keyboard.press("Enter");
    await expect.poll(() => attemptedWrites).toEqual([expectedWrite, expectedWrite]);
    await expect(save).toBeEnabled();
    await expect(save).toBeFocused();
    await expect(page.locator(".toast-success.show")).toHaveText("Access saved for Film Coach.");
    await expect(error).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("coach-access-retry-saved.png"), animations: "disabled", scale: "css" });

    await refresh.click();
    await expect(quiz).toBeChecked();
    await expect(questions).not.toBeChecked();
    await coachTwo.press("Enter");
    await expect(access.locator('[data-permission="tab:script"]')).toBeChecked();
    await expect(quiz).not.toBeChecked();
    expect(accounts).toEqual([{ ...COACH_ONE, permissions }, COACH_TWO]);
    expect(attemptedWrites).toEqual([expectedWrite, expectedWrite]);
  });

  test("a save finishing after coach selection changes keeps the current draft and focus", async ({ page }) => {
    await page.route("**/auth/players", (route) => route.fulfill({ json: { ok: true, players: [COACH_ONE, COACH_TWO] } }));
    let finishSave;
    const pendingSave = new Promise((resolve) => { finishSave = resolve; });
    const expectedPermissions = [...COACH_ONE.permissions, "tab:quiz"];
    await page.route(`**/auth/players/${COACH_ONE.id}`, async (route) => {
      expect(route.request().postDataJSON()).toEqual({ action: "set-coach-access", permissions: expectedPermissions });
      await pendingSave;
      return route.fulfill({ json: { ok: true, permissions: expectedPermissions } });
    });

    const access = await openCoachAccess(page);
    const coachTwo = access.getByRole("button", { name: /^Practice Coach/ });
    const quiz = access.locator('[data-permission="tab:quiz"]');
    const signals = access.locator('[data-permission="tab:signals"]');
    const save = access.getByRole("button", { name: "Save access", exact: true });
    await quiz.check();
    try {
      await save.press("Enter");
      await expect(access.getByRole("button", { name: "Saving…" })).toBeDisabled();
      await coachTwo.press("Enter");
      await expect(save).toBeDisabled();
      await signals.press("Space");
      await expect(signals).toBeChecked();
      await expect(signals).toBeFocused();
    } finally {
      finishSave();
    }

    await expect(page.locator(".toast-success.show")).toHaveText("Access saved for Film Coach.");
    await expect(save).toBeEnabled();
    await expect(coachTwo).toHaveClass(/\bis-selected\b/);
    await expect(signals).toBeChecked();
    await expect(signals).toBeFocused();
    await expect(quiz).not.toBeChecked();
    await expect(access.locator('[data-permission="tab:script"]')).toBeChecked();
  });

  test("coach invitation draft and manual link survive account changes and a failed list refresh", async ({ page }) => {
    let postCount = 0;
    let failAccountRefresh = false;
    let finishInvite;
    const pendingInvite = new Promise((resolve) => { finishInvite = resolve; });
    const invited = { id: "new-coach-fixture", role: "coach", status: "invited", email: "new.coach@example.test", displayName: "New Coach", permissions: [] };
    const invitePath = "/auth/accept-invite?token=local-coach-fixture";
    await page.route("**/auth/players", async (route) => {
      if (route.request().method() === "POST") {
        postCount++;
        expect(route.request().postDataJSON()).toEqual({ email: invited.email, displayName: invited.displayName, role: "coach" });
        await pendingInvite;
        failAccountRefresh = true;
        return route.fulfill({ json: { ok: true, inviteSent: false, inviteDelivery: "manual", inviteUrl: invitePath } });
      }
      return failAccountRefresh
        ? route.fulfill({ status: 503, json: { ok: false, error: "Account list fixture unavailable" } })
        : route.fulfill({ json: { ok: true, players: [COACH_ONE, COACH_TWO, ...(postCount ? [invited] : [])] } });
    });
    const access = await openCoachAccess(page);
    const email = access.locator("#coachInviteEmail");
    const name = access.locator("#coachInviteName");
    const invite = access.getByRole("button", { name: "Invite coach" });
    const coachTwo = access.getByRole("button", { name: /^Practice Coach/ });
    await email.fill(invited.email);
    await name.fill(invited.displayName);
    await coachTwo.press("Enter");
    await expect(coachTwo).toBeFocused();
    await expect(email).toHaveValue(invited.email);
    await expect(name).toHaveValue(invited.displayName);

    try {
      await invite.dblclick();
      await expect(invite).toBeDisabled();
      await expect.poll(() => postCount).toBe(1);
    } finally {
      finishInvite();
    }
    const link = access.getByRole("link", { name: "Open invitation" });
    await expect(link).toHaveAttribute("href", /\/auth\/accept-invite\?token=local-coach-fixture$/);
    await expect(access.getByText(/Account list fixture unavailable/)).toBeVisible();
    failAccountRefresh = false;
    await access.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(access.getByRole("button", { name: /^New Coach/ })).toBeVisible();
    await expect(link).toBeVisible();
    expect(postCount).toBe(1);
  });
});
