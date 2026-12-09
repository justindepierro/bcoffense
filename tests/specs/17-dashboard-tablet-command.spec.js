// @ts-check
/**
 * Dashboard staff-tablet-landscape command hierarchy contract.
 *
 * The active opponent fields and snapshot actions stay directly accessible
 * above the Dashboard panel's vertical scroll owner.
 */
const { test, expect } = require("@playwright/test");
const {
  login,
  dismissFirstUse,
  goToTab,
  assertNoHorizontalOverflow,
} = require("./helpers");

const TABLET_LANDSCAPE_VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
];

const DASHBOARD_OPPONENTS = [
  {
    id: "dashboard-tablet-north",
    name: "Tablet North",
    plays: [{ offensePlayType: "Run" }, { offensePlayType: "Pass" }],
  },
  {
    id: "dashboard-tablet-west",
    name: "Tablet West",
    plays: [{ offensePlayType: "Screen" }],
  },
];

async function seedDashboardWeek(page) {
  await page.evaluate((opponents) => {
    storageManager.set(
      STORAGE_KEYS.DEFENSIVE_TENDENCIES,
      opponents.map((opponent) => ({ ...opponent, plays: [...opponent.plays] })),
    );
    setGameWeek(0, "Tablet Week");
    if (typeof requestRenderDashboard === "function") requestRenderDashboard();
  }, DASHBOARD_OPPONENTS);
}

async function dashboardTabletState(page) {
  return page.evaluate(() => {
    const read = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        display: style.display,
        overflowY: style.overflowY,
      };
    };
    const panel = document.getElementById("dashboard");
    const bar = panel?.querySelector(".dash-opponent-bar");
    const search = document.getElementById("dashSearchInput");
    const opponent = document.getElementById("dashOpponentSelect");
    const week = document.getElementById("dashWeekLabel");
    return {
      bodyClass: document.body.className,
      bodyOwner: document.body.dataset.scrollOwner || "",
      panel: read(panel),
      bar: read(bar),
      search: read(search),
      opponent: read(opponent),
      week: read(week),
    };
  });
}

test.describe("Dashboard staff tablet landscape", () => {
  test("coach keeps active week controls and snapshot tools reachable at 1024 and 1366", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "ipad-landscape",
      "This contract requires the touch-enabled iPad landscape project.",
    );

    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);

    for (const viewport of TABLET_LANDSCAPE_VIEWPORTS) {
      await page.setViewportSize(viewport);
      await seedDashboardWeek(page);
      await goToTab(page, "dashboard");
      await expect(page.locator("#dashOpponentSelect")).toHaveValue("0");
      await expect(page.locator("#dashWeekLabel")).toHaveValue("Tablet Week");

      const state = await dashboardTabletState(page);
      expect(state.bodyClass).toContain("shell-tablet");
      expect(state.bodyClass).toContain("is-mobile-screen");
      expect(state.bodyClass).toContain("is-staff-mobile-shell");
      expect(state.bodyClass).toContain("is-landscape-screen");
      expect(state.bodyOwner).toBe("panel");
      expect(state.panel?.overflowY).toBe("auto");
      expect(state.bar?.width || 0).toBeGreaterThan(500);
      Object.entries({
        search: state.search,
        opponent: state.opponent,
        week: state.week,
      }).forEach(([name, target]) => {
        expect(target).not.toBeNull();
        expect(target?.width || 0, `${name}: ${JSON.stringify(target)}`).toBeGreaterThanOrEqual(44);
        expect(target?.height || 0, `${name}: ${JSON.stringify(target)}`).toBeGreaterThanOrEqual(44);
      });

      // Prove the Dashboard panel owns the vertical axis rather than a nested
      // command strip. The temporary height is removed before the next size.
      const ownership = await page.evaluate(() => {
        const panel = document.getElementById("dashboard");
        const container = panel?.querySelector(".dash-container");
        if (!panel || !container) return null;
        const spacer = document.createElement("div");
        spacer.setAttribute("data-dashboard-tablet-spacer", "true");
        spacer.style.height = "1200px";
        container.append(spacer);
        panel.scrollTop = 180;
        const result = {
          panelTop: panel.scrollTop,
          panelClient: panel.clientHeight,
          panelHeight: panel.scrollHeight,
          nestedScrollers: [...container.querySelectorAll("*")]
            .filter((element) => {
              const style = getComputedStyle(element);
              return (style.overflowY === "auto" || style.overflowY === "scroll") &&
                element.scrollHeight > element.clientHeight + 2;
            })
            .map((element) => element.id || element.className || element.tagName)
            .slice(0, 4),
        };
        spacer.remove();
        panel.scrollTop = 0;
        return result;
      });
      expect(ownership).not.toBeNull();
      expect(ownership?.panelHeight || 0).toBeGreaterThan(ownership?.panelClient || 0);
      expect(ownership?.panelTop || 0).toBeGreaterThan(0);
      expect(ownership?.nestedScrollers || []).toEqual([]);

      const actions = page.locator("#dashboard .dash-opponent-right");
      const duplicate = actions.getByRole("button", { name: "Duplicate Week", exact: true });
      await duplicate.press("Enter");
      const prompt = page.getByRole("dialog", { name: "Duplicate Game Week", exact: true });
      await expect(prompt.getByRole("textbox")).toHaveValue("Tablet Week (Rematch)");
      await page.keyboard.press("Escape");
      await expect(prompt).toBeHidden();
      await expect(duplicate).toBeFocused();

      await actions.getByRole("button", { name: "Archive Week", exact: true }).click();
      await actions.getByRole("button", { name: "Archives", exact: true }).click();
      const archive = page.getByRole("dialog", { name: "Game Week Archive", exact: true });
      await expect(archive.getByRole("button", { name: /Tablet North — Tablet Week/ }).first()).toBeVisible();
      await archive.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(archive).toBeHidden();
      await assertNoHorizontalOverflow(page);
    }
  });
});
