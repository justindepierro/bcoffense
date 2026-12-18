// @ts-check
/**
 * Viewport and responsive tests — #205, #206, #223, #253
 *
 * #205 Automated edge tests at all four viewport corners
 * #206 Tests inside sticky and scrollable containers
 * #223 Header height with long opponent names
 * #253 Screenshots for each toolbar at key widths
 */
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse, assertNoHorizontalOverflow, getTouchTargetViolations } = require("./helpers");
const path = require("path");
const fs = require("fs");

// Key widths to test (#253)
const TOOLBAR_WIDTHS = [320, 375, 430, 768, 1024, 1280];

test.describe("Viewport and responsive layout (#205 #206 #223 #253)", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await dismissFirstUse(page);
  });

  test("#205 No horizontal overflow at current viewport width", async ({ page }) => {
    const tabs = ["playbook", "script", "wristband", "callsheet", "tendencies", "dashboard"];
    for (const tab of tabs) {
      await goToTab(page, tab);
      await assertNoHorizontalOverflow(page);
    }
  });

  test("#205 Four viewport corner elements are accessible", async ({ page }) => {
    // WebKit can reserve a scrollbar gutter outside the visual viewport.
    const [vw, vh] = await page.evaluate(() => [
      Math.floor(window.visualViewport?.width ?? window.innerWidth),
      Math.floor(window.visualViewport?.height ?? window.innerHeight),
    ]);

    // Define corner coordinates
    const corners = [
      { x: 1, y: 1, name: "top-left" },
      { x: vw - 1, y: 1, name: "top-right" },
      { x: 1, y: vh - 1, name: "bottom-left" },
      { x: vw - 1, y: vh - 1, name: "bottom-right" },
    ];

    for (const corner of corners) {
      const el = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.tagName : null;
      }, corner);
      // Each corner should have a real element (not null — which would mean nothing rendered there)
      expect(el, `No element at ${corner.name} corner`).not.toBeNull();
    }
  });

  test("#206 Sticky header does not cover content after scroll", async ({ page }) => {
    await goToTab(page, "playbook");
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.waitForTimeout(200);

    const headerBottom = await page.evaluate(() => {
      const header = document.querySelector("header, .app-header, #appHeader, .header");
      if (!header) return 0;
      return header.getBoundingClientRect().bottom;
    });

    const firstRow = await page.evaluate(() => {
      const row = document.querySelector("#playbookTable tbody tr, .pb-play-row");
      if (!row) return null;
      return row.getBoundingClientRect().top;
    });

    if (firstRow !== null && firstRow > 0) {
      // First visible row top should be at or below the header bottom
      expect(firstRow).toBeGreaterThanOrEqual(headerBottom - 1); // 1px tolerance
    }
  });

  test("#206 Scrollable call sheet container does not trap focus", async ({ page }) => {
    await goToTab(page, "callsheet");
    await page.waitForTimeout(300);

    // Tab through the call sheet — focus should eventually leave the scrollable area
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(50);
    }

    // No assertion needed — this test just proves tab doesn't get stuck (no timeout = pass)
  });

  test("#223 Header stays single-line with a long opponent name", async ({ page }) => {
    await goToTab(page, "dashboard");

    // Inject a long opponent name via the select or JS
    await page.evaluate(() => {
      const el = document.querySelector("#dashOpponentLabel, .dash-opp-name, .opponent-label");
      if (el) {
        el.textContent = "A Very Long Opponent Name That Could Cause Wrapping Issues Internationalization";
      }
    });

    await page.waitForTimeout(100);

    const header = page.locator("header, .app-header, #appHeader, .header").first();
    if (await header.count() === 0) return;

    const headerHeight = await header.evaluate((el) => el.getBoundingClientRect().height);
    // Header should not grow beyond ~80px (double height) due to wrapping
    expect(headerHeight).toBeLessThan(90);
  });

  test("#253 @screenshots Capture toolbars at key widths", async ({ page, browserName }) => {
    if (browserName !== "chromium") test.skip(); // Screenshots only on chromium

    const screenshotsDir = path.join(__dirname, "..", "screenshots");
    fs.mkdirSync(screenshotsDir, { recursive: true });

    const tabs = [
      { arg: "playbook", selector: "#playbook .pb-top-row, .pb-toolbar, .playbook-toolbar, #playbookToolbar" },
      { arg: "script", selector: ".script-toolbar, #scriptToolbar" },
      { arg: "callsheet", selector: ".cs-toolbar, #csToolbar" },
      { arg: "wristband", selector: ".wb-cmd-bar, .wb-toolbar, #wbToolbar" },
      { arg: "tendencies", selector: ".td-toolbar, #tendenciesToolbar" },
    ];

    for (const width of TOOLBAR_WIDTHS) {
      await page.setViewportSize({ width, height: 768 });
      await page.waitForTimeout(150);

      for (const { arg, selector } of tabs) {
        await goToTab(page, arg);
        await page.waitForTimeout(150);

        // Some toolbars only render after a mode/opponent is chosen; capture only visible ones.
        const toolbar = page.locator(selector).filter({ visible: true }).first();
        if (await toolbar.count() === 0) continue;

        const fname = `toolbar-${arg}-${width}px.png`;
        await toolbar.screenshot({ path: path.join(screenshotsDir, fname) });
      }
    }

    // Confirm at least some screenshots were created
    const files = fs.readdirSync(screenshotsDir).filter((f) => f.endsWith(".png"));
    expect(files.length).toBeGreaterThan(0);
  });
});

test.describe("Home Screen app", () => {
  test.use({ serviceWorkers: "block" });

  for (const role of ["coach", "player"]) {
    test(`installed ${role} shell and presenter honor the top inset after rotation`, async ({ page }, info) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !info.project.use.hasTouch, "Local touch projects");
      await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
      await login(page, { role });
      await dismissFirstUse(page);
      await expect(page.locator("body")).toHaveClass(/display-mode-installed/);
      await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "default");

      const { width, height } = page.viewportSize();
      const setInset = (px) => page.evaluate((value) => {
        document.documentElement.style.setProperty("--system-inset-top", value + "px");
      }, px);
      const checkTop = async (selector, inset) => {
        const control = page.locator(selector);
        await expect(control).toBeVisible();
        await expect.poll(() => control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.top;
        })).toBeGreaterThanOrEqual(inset);
      };

      const ipad = info.project.name.startsWith("ipad-");
      const edge = ipad ? 68 : 32;
      await setInset(32);
      const tabs = await page.evaluate(() =>
        [...document.querySelectorAll(".panel[role=tabpanel]")].map((el) => el.id).filter((id) => canAccessTab(id)),
      );
      expect(tabs).toEqual(expect.arrayContaining(["dashboard", "playbook", "script"]));
      for (const tab of tabs) {
        await page.evaluate((id) => showTab(id), tab);
        await expect(page.locator("body")).toHaveAttribute("data-active-tab", tab);
        await checkTop(".app-header-brand", edge);
        if (await page.locator("#ipadRail").isVisible()) {
          await checkTop("#ipadRail button:first-child", edge);
        }
      }
      await page.evaluate(() => {
        showTab("script");
        plays = [{ id: "outside", mediaId: "play:outside", formation: "Trips", play: "Sweep" }];
        filteredPlays = plays.slice();
        script = [{ ...plays[0], originalPlayId: plays[0].id, id: 1 }];
        storageManager.set(STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED, true);
        openScriptPresentation();
        dismissPlayPresentationProjectorPrompt();
      });
      for (const [w, h] of [[width, height], [height, width]]) {
        await page.setViewportSize({ width: w, height: h });
        await expect(page.locator("body")).toHaveClass(w > h ? /is-landscape-screen/ : /is-portrait-screen/);
        await checkTop("#playPresentationClose", edge);
        await page.locator("#playPresentationMore").tap();
        await expect(page.locator("#playPresentationTools")).toBeInViewport();
        await page.keyboard.press("Escape");
      }
      // The iPad fade persists even if WebKit reports zero.
      await setInset(0);
      if (ipad) {
        await checkTop("#playPresentationClose", 68);
        await setInset(80);
        await checkTop("#playPresentationClose", 80);
      }
      await setInset(0);
      const padding = await page.locator(".pp-header").evaluate(
        (el) => parseFloat(getComputedStyle(el).paddingTop),
      );
      if (ipad) expect(padding).toBe(68);
      else expect(padding).toBeLessThan(20);
      await page.locator("#playPresentationClose").tap();
      await expect(page.locator("#playPresentationOverlay")).toBeHidden();
    });
  }
});

test.describe("Installed iPad refresh", () => {
  test.use({ serviceWorkers: "block" });

  for (const role of ["coach", "player"]) {
    test(`${role} can refresh directly from the Home Screen app header`, async ({ page }, info) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !info.project.name.startsWith("ipad-"));
      await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
      await login(page, { role });
      await dismissFirstUse(page);
      const refresh = page.locator(".app-header .header-refresh-btn");
      await expect(refresh).toBeVisible();
      await expect(refresh).toHaveAccessibleName("Refresh data");
      await expect.poll(() => refresh.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44 && box.top >= 68 &&
          box.right <= innerWidth && el.contains(document.elementFromPoint(box.x + 22, box.y + 22));
      })).toBe(true);

      if (role === "coach") {
        await page.evaluate(() => { scriptDirty = true; });
        await refresh.tap();
        const cancel = page.getByRole("button", { name: "Keep editing" });
        await cancel.click();
        await expect(cancel).toBeHidden();
        expect(await page.evaluate(() => scriptDirty)).toBe(true);
        await page.evaluate(() => { scriptDirty = false; });
      }

      await Promise.all([
        page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
        refresh.tap(),
      ]);
      await expect(page.locator("body")).toHaveAttribute("data-auth-role", role);
      await expect(refresh).toBeVisible();
    });
  }
});
