const { expect, test } = require("@playwright/test");
const { dismissFirstUse, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const passwordPath = "**/api/account/password";
const currentPassword = "fixture-current-password";
const newPassword = "fixture-updated-password";
const otherPassword = "fixture-other-password";
const dialog = (page) => page.locator("#accountSecurityOverlay");
const current = (page) => dialog(page).getByLabel("Current password", { exact: true });
const next = (page) => dialog(page).getByLabel("New password", { exact: true });
const confirm = (page) => dialog(page).getByLabel("Confirm new password", { exact: true });
const panel = (page) => dialog(page).locator(".account-security-panel");
const body = (page) => dialog(page).locator(".account-security-body");
const status = (page) => dialog(page).getByRole("status");
const submit = (page) => dialog(page).getByRole("button", { name: "Change password", exact: true });
const header = (page) => page.locator("#accountSecurityHeaderTrigger");
const more = (page) => page.locator("#headerOverflowToggle");
const menuItem = (page) => page.locator("#accountSecurityMenuItem");

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop account fixture.");
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== origin) return route.abort();
    if (!["GET", "HEAD"].includes(request.method())) return route.fulfill({ status: 405 });
    return route.continue();
  });
});

async function openFixture(page, { role = "admin", personal = true } = {}) {
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true,
    user: {
      username: role, role, label: role === "player" ? "Player" : "Admin", teamId: "team-e2e",
      ...(personal ? { d1UserId: `fixture-${role}-account` } : {}),
    },
  } }));
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
}

async function fillPasswords(page, nextPassword = newPassword, confirmation = nextPassword) {
  await current(page).fill(currentPassword);
  await next(page).fill(nextPassword);
  await confirm(page).fill(confirmation);
}

async function expectEmptyPasswords(page) {
  for (const field of [current(page), next(page), confirm(page)]) await expect(field).toHaveValue("");
}

async function openCompact(page) {
  await more(page).press("Enter");
  await expect(menuItem(page)).toBeVisible();
  await menuItem(page).press("Enter");
  await expect(current(page)).toBeFocused();
}

async function expectPanelFits(page) {
  await expect(panel(page)).toBeInViewport({ ratio: 1 });
  await expect.poll(() => panel(page).evaluate((element) => element.getBoundingClientRect().width)).toBe(500);
  expect(await body(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
}

test("Account Security keeps the submitted passwords stable through rejection, retry, and success", async ({ page }, info) => {
  const requests = [];
  const releaseFailure = Promise.withResolvers();
  await page.route(passwordPath, async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(request.headers()["content-type"]).toBe("application/json");
    requests.push(request.postDataJSON());
    if (requests.length === 1) {
      await releaseFailure.promise;
      return route.fulfill({ status: 503, json: { ok: false, error: "Password service is temporarily unavailable." } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await openFixture(page);
  await header(page).press("Enter");
  await expect(current(page)).toBeFocused();
  await expectPanelFits(page);
  await fillPasswords(page, newPassword, otherPassword);
  await submit(page).click();
  await expect(status(page)).toHaveText("The new passwords do not match.");
  await expect(status(page)).toHaveClass(/is-error/);
  await expect(confirm(page)).toBeFocused();
  expect(requests).toEqual([]);
  await page.screenshot({ path: info.outputPath("desktop-mismatch.png"), animations: "disabled", scale: "css" });

  await confirm(page).fill(newPassword);
  await submit(page).click();
  try {
    await expect.poll(() => requests).toEqual([{ currentPassword, newPassword }]);
    await expect(submit(page)).toBeDisabled();
    await expect(status(page)).toHaveText("Updating password…");
    // A real edit and a second submit key are sent while the first response is held.
    await next(page).press("End");
    await next(page).press("x");
    await next(page).press("Enter");
    await expect(next(page)).toHaveValue(newPassword, { timeout: 1600 });
    for (const field of [current(page), next(page), confirm(page)]) await expect(field).not.toBeEditable();
    expect(requests).toEqual([{ currentPassword, newPassword }]);
    await page.screenshot({ path: info.outputPath("desktop-pending.png"), animations: "disabled", scale: "css" });
  } finally {
    releaseFailure.resolve();
  }
  await expect(status(page)).toHaveText("Password service is temporarily unavailable.");
  await expect(status(page)).toHaveClass(/is-error/);
  await expect(submit(page)).toBeEnabled();
  await expect(current(page)).toHaveValue(currentPassword);
  await expect(next(page)).toHaveValue(newPassword);
  await expect(confirm(page)).toHaveValue(newPassword);
  for (const field of [current(page), next(page), confirm(page)]) await expect(field).toBeEditable();
  await submit(page).press("Enter");
  await expect(status(page)).toHaveText("Password updated. Other signed-in devices have been signed out.");
  await expect(status(page)).toHaveClass(/is-success/);
  expect(requests).toEqual([{ currentPassword, newPassword }, { currentPassword, newPassword }]);
  await expectEmptyPasswords(page);
  await expect(submit(page)).toBeEnabled();
  await page.screenshot({ path: info.outputPath("desktop-success.png"), animations: "disabled", scale: "css" });

  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog(page)).toHaveAttribute("aria-hidden", "true");
  await expect(header(page)).toBeFocused();
  await header(page).press("Enter");
  await expect(status(page)).toHaveText("");
  await expect(current(page)).toBeFocused();
});

test("Compact Account Security ignores an earlier response after Escape and reopen", async ({ page }, info) => {
  await page.setViewportSize({ width: 720, height: 620 });
  // Keep the fake response in flight after close to exercise the generation
  // guard even when cancellation cannot prevent that response from arriving.
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (resource, options) => {
      if (resource !== "/api/account/password") return originalFetch(resource, options);
      const { signal, ...forwarded } = options;
      return originalFetch(resource, forwarded);
    };
  });
  const responses = [Promise.withResolvers(), Promise.withResolvers()];
  const requests = [];
  await page.route(passwordPath, async (route) => {
    const attempt = requests.length;
    requests.push(route.request().postDataJSON());
    await responses[attempt].promise;
    return route.fulfill({ headers: { "X-Fixture-Attempt": String(attempt + 1) }, json: { ok: true } });
  });
  try {
    await openFixture(page, { role: "player" });
    await expect(header(page)).toBeHidden();
    await openCompact(page);
    await expectPanelFits(page);
    await fillPasswords(page);
    await confirm(page).press("Enter");
    await expect.poll(() => requests).toEqual([{ currentPassword, newPassword }]);
    await expect(submit(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveAttribute("inert", "");
    await expect(more(page)).toBeFocused();

    await openCompact(page);
    await expectEmptyPasswords(page);
    await expect(status(page)).toHaveText("");
    await fillPasswords(page, otherPassword);
    await submit(page).click();
    await expect.poll(() => requests).toEqual([{ currentPassword, newPassword }, { currentPassword, newPassword: otherPassword }]);
    const firstResponse = page.waitForResponse((response) => response.url().endsWith("/api/account/password") &&
      response.headers()["x-fixture-attempt"] === "1");
    responses[0].resolve();
    await (await firstResponse).finished();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(submit(page)).toBeDisabled();
    await expect(status(page)).toHaveText("Updating password…");
    await expect(next(page)).toHaveValue(otherPassword);
    await expect(confirm(page)).toHaveValue(otherPassword);

    responses[1].resolve();
    await expect(status(page)).toHaveText("Password updated. Other signed-in devices have been signed out.");
    await expectEmptyPasswords(page);
    await page.screenshot({ path: info.outputPath("compact-success.png"), animations: "disabled", scale: "css" });
    await page.setViewportSize({ width: 720, height: 450 });
    await expectPanelFits(page);
    await expect.poll(() => body(page).evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    const backgroundScroll = await page.evaluate(() => window.scrollY);
    await body(page).hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => body(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(backgroundScroll);
    await expect(submit(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("compact-short-scroll.png"), animations: "disabled", scale: "css" });
    await page.mouse.click(5, 5);
    await expect(dialog(page)).toHaveAttribute("aria-hidden", "true");
    await expect(more(page)).toBeFocused();
  } finally {
    for (const response of responses) response.resolve();
  }
});

test("A shared account omits the password-change routes at both desktop sizes", async ({ page }) => {
  await openFixture(page, { personal: false });
  await expect(header(page)).toBeHidden();
  await page.setViewportSize({ width: 720, height: 620 });
  await more(page).press("Enter");
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
  await expect(menuItem(page)).toBeHidden();
  await expect(dialog(page)).toHaveAttribute("aria-hidden", "true");
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
});

test("Account Security restores focus to the visible entry after desktop resize", async ({ page }) => {
  await openFixture(page);
  await header(page).press("Enter");
  await expect(current(page)).toBeFocused();
  await current(page).fill(currentPassword);
  await page.setViewportSize({ width: 720, height: 620 });
  await expect(header(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveAttribute("aria-hidden", "true");
  await expect(more(page)).toBeFocused({ timeout: 1800 });
  await openCompact(page);
  await expectEmptyPasswords(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(more(page)).toBeHidden();
  await dialog(page).getByRole("button", { name: "Close account security", exact: true }).click();
  await expect(dialog(page)).toHaveAttribute("aria-hidden", "true");
  await expect(header(page)).toBeFocused({ timeout: 1800 });
});
