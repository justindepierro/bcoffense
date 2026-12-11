const { expect, test } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 520, height: 900 } });

const more = (page) => page.locator("#mobilePrimaryNav [data-mobile-more]");
const overlay = (page) => page.locator("#mobilePrimaryMoreOverlay");
const sheet = (page) => overlay(page).getByRole("dialog", { name: "More tools", exact: true });
const close = (page) => sheet(page).getByRole("button", { name: "Close more tools", exact: true });
const destination = (page, name) => sheet(page).getByRole("button", { name, exact: true });

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a local workspace and a compact desktop fine pointer.");
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("body")).toHaveAttribute("data-shell-pointer", "fine");
  await expect(page.locator("body")).toHaveClass(/\bshell-phone\b/);
  await expect(page.locator("#playbook.panel.active")).toBeVisible();
  await expect(more(page)).toBeVisible();
  await expect(page.locator("#mainApp > .tabs")).toBeHidden();
});

async function openMore(page) {
  await more(page).press("Enter");
  await expect(overlay(page)).toHaveClass(/\bvisible\b/);
  await expect(close(page)).toBeFocused();
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
}

async function expectMoreClosed(page) {
  await expect(overlay(page)).toHaveCount(0, { timeout: 1800 });
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
}

test("compact desktop More opens the selected destination and restores focus after dismissal", async ({ page }, info) => {
  await more(page).click();
  await expect(overlay(page)).toHaveClass(/\bvisible\b/);
  await expect(close(page)).toBeFocused();
  await expect(destination(page, "Game Plan")).toBeVisible();
  await expect(overlay(page).locator('[data-arg="playbook"]')).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("compact-more.png"), animations: "disabled", scale: "css" });
  await destination(page, "Game Plan").press("Enter");
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  await expectMoreClosed(page);
  await expect(more(page)).toHaveAttribute("aria-current", "page");
  await expect(more(page)).toBeFocused();

  await openMore(page);
  await expect(destination(page, "Game Plan")).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expectMoreClosed(page);
  await expect(more(page)).toBeFocused();

  await openMore(page);
  await page.mouse.click(8, 8);
  await expectMoreClosed(page);
  await expect(more(page)).toBeFocused();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
});

test("compact desktop More closes at 561 px and focuses the visible active navigation", async ({ page }, info) => {
  await openMore(page);
  await page.setViewportSize({ width: 560, height: 900 });
  await expect(sheet(page)).toBeVisible();
  await expect(close(page)).toBeFocused();
  await page.setViewportSize({ width: 561, height: 900 });
  await expect(more(page)).toBeHidden();
  await expectMoreClosed(page);
  await expect(page.locator("body")).toHaveAttribute("data-scroll-owner", "document");
  await expect(page.locator("#tab-playbook")).toBeVisible();
  await expect(page.locator("#tab-playbook")).toBeFocused();

  await page.setViewportSize({ width: 520, height: 900 });
  await openMore(page);
  await destination(page, "Installation").click();
  await expect(page.locator("#installation.panel.active")).toBeVisible();
  await expectMoreClosed(page);
  await openMore(page);
  await expect(destination(page, "Installation")).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 620, height: 900 });
  await expectMoreClosed(page);
  const tools = page.locator("#utilitiesMenuBtn");
  await expect(tools).toBeFocused();
  await expect(tools).toBeInViewport({ ratio: 1, timeout: 1800 });
  await tools.press("Enter");
  await expect(page.locator("#tab-installation")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#tab-installation")).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("wide-tools-handoff.png"), animations: "disabled", scale: "css" });
});
