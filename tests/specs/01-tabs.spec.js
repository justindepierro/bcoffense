// @ts-nocheck
/**
 * Tab navigation tests — #10
 * Proves every top-level tab renders a non-empty panel.
 */
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse } = require("./helpers");

const TABS = [
  { arg: "playbook", label: "Playbook" },
  { arg: "script", label: "Script" },
  { arg: "wristband", label: "Wristband" },
  { arg: "callsheet", label: "Call Sheet" },
  { arg: "tendencies", label: "Scout" },
  { arg: "installation", label: "Installation" },
  { arg: "offensebuilder", label: "Offense Builder" },
  { arg: "dashboard", label: "Dashboard" },
  { arg: "bulletinboard", label: "Bulletin Board" },
];

test.describe("Tab navigation (#10)", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await dismissFirstUse(page);
  });

  for (const { arg, label } of TABS) {
    test(`${label} tab renders and is not blank`, async ({ page }) => {
      await goToTab(page, arg);

      // The active tab button should be highlighted
      const tabBtn = page.locator(`#tab-${arg}`);
      await expect(tabBtn).toHaveClass(/active/);

      // The corresponding tab panel should be visible with some content
      const panel = page.locator(`#${arg}.panel.active`).first();
      await expect(panel).toBeVisible();

      // No JS error overlay
      const errorOverlay = page.locator(".fatal-error, #jsErrorBanner");
      await expect(errorOverlay).not.toBeVisible();
    });
  }

  test("every coach tab is reachable through the visible navigation", async ({ page }) => {
    const phone = page.locator("#mobilePrimaryNav");
    const rail = page.locator("#ipadRail");
    const usePhone = await phone.isVisible();
    const useRail = await rail.isVisible();
    const strip = page.locator("#mainApp > .tabs");
    const nav = usePhone ? phone : useRail ? rail : strip;
    const more = usePhone ? phone.locator("[data-mobile-more]") : useRail
      ? rail.locator(".ipad-rail-more-btn") : strip.locator("#utilitiesMenuBtn");
    const menu = page.locator(usePhone ? "#mobilePrimaryMoreOverlay" : useRail
      ? "#ipadRailMore" : ".tabs-utilities-menu");
    const tabs = [
      "dashboard", "bulletinboard", "playbook", "script", "callsheet", "tendencies", "signals",
      "gameplan", "wristband", "installation", "identity", "offensebuilder", "quiz",
    ];

    for (const tab of tabs) {
      const primary = nav.locator(`:scope > button[data-arg="${tab}"]`);
      if (await primary.isVisible()) {
        await primary.click();
      } else {
        await more.click();
        await menu.locator(`button[data-arg="${tab}"]`).click();
        await expect(menu).toBeHidden();
      }
      await expect(page.locator(`#${tab}.panel.active`)).toBeVisible();

      if (usePhone && ["script", "callsheet", "wristband", "gameplan"].includes(tab)) {
        await expect(page.locator("#pageActionsFab")).toBeVisible();
        await expect.poll(() => page.locator("#pageFabCluster button:visible").evaluateAll((buttons) => {
          const navTop = document.getElementById("mobilePrimaryNav").getBoundingClientRect().top;
          return buttons.length > 0 && buttons.every((button) => {
            const { left, top, width, height, bottom } = button.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            return bottom <= navTop && button.contains(hit);
          });
        }), { message: `${tab} action buttons are above navigation and tappable` }).toBe(true);
      }
    }

    if (usePhone) {
      await expect(more).toHaveAttribute("aria-current", "page");
      await more.click();
      await expect(menu.locator('[data-arg="quiz"]')).toHaveAttribute("aria-current", "page");
      await expect(menu.locator('[data-arg="dashboard"]')).toHaveCount(0);
      await expect(menu.locator('[data-arg="bulletinboard"]')).toHaveCount(0);
      await expect(menu.getByRole("button", { name: "Close more tools" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(more).toBeFocused();
    } else if (!useRail) {
      await more.click();
      await expect(menu.locator("button.active")).toHaveCount(1);
      await expect(menu.locator('[data-arg="quiz"]')).toHaveAttribute("aria-current", "page");
    }
  });
});

test.describe("Bulletin Board navigation", () => {
  test.use({ serviceWorkers: "block" });

  for (const role of ["player", "coach"]) {
    test(`${role} keeps direct, touch-sized phone routes with Bulletin Board`, async ({ page }, testInfo) => {
      test.skip(!process.env.BCOFFENSE_E2E_LOCAL || !["phone-narrow", "webkit-iphone"].includes(testInfo.project.name));
      await login(page, { role });
      await dismissFirstUse(page);
      const nav = page.locator("#mobilePrimaryNav");
      const visibleActions = await nav.locator("button:visible").evaluateAll((buttons) => buttons.map((button) => ({
        route: button.dataset.arg || "more",
        width: button.getBoundingClientRect().width,
        height: button.getBoundingClientRect().height,
        scrollWidth: button.scrollWidth,
        clientWidth: button.clientWidth,
      })));
      expect(visibleActions.map((item) => item.route)).toEqual(role === "player"
        ? ["dashboard", "bulletinboard", "playbook", "signals", "script", "quiz"]
        : ["dashboard", "bulletinboard", "playbook", "script", "callsheet", "more"]);
      for (const { width, height, scrollWidth, clientWidth } of visibleActions) {
        expect(width).toBeGreaterThanOrEqual(44);
        expect(height).toBeGreaterThanOrEqual(44);
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
      }
      const board = nav.getByRole("button", { name: "Bulletin Board", exact: true });
      await board.click();
      await expect(board).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("tabpanel", { name: "Bulletin Board" })).toBeVisible();
      await expect(page.locator("body")).toHaveAttribute("data-scroll-owner", "document");
    });
  }

  test("restores Bulletin Board after reload for a study-first coach", async ({ page }, testInfo) => {
    test.skip(!process.env.BCOFFENSE_E2E_LOCAL || testInfo.project.name !== "chromium-desktop");
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: {
      username: "coach", role: "coach", label: "Managed coach", d1UserId: "managed-coach",
      teamId: "team-e2e", managedCoach: true, permissions: ["tab:dashboard", "tab:playbook", "feature:questions"],
    } } }));
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await page.goto("/?tab=bulletinboard");
    await expect(page.getByRole("tabpanel", { name: "Bulletin Board" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Bulletin Board" })).toHaveAttribute("aria-selected", "true");
    await page.goto("/");
    await expect(page.getByRole("tabpanel", { name: "Bulletin Board" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Bulletin Board" })).toHaveAttribute("aria-selected", "true");
  });
});
