const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test("desktop Playbook searches fields and tags from the first results page", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires a disposable desktop playbook.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = Array.from({ length: 70 }, (_, index) => ({
      id: `search-${index + 1}`,
      play: `${index < 60 ? "Counter" : "Sweep"} ${index + 1}`,
      type: "Run",
      formation: index === 2 ? "Split + Stack" : "Trips",
      formTag1: index === 3 ? "Formation North" : "",
      playTag1: index === 4 ? "Tagged & Ready" : "",
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });

  const pager = page.locator("#pbPagination");
  const rows = page.locator("#playbookTable tbody tr");
  const search = page.locator("#searchPlay");
  const clear = page.locator("#clearPbSearch");
  const count = page.locator("#playCount");
  await expect(count).toHaveText("Showing 1–50 of 70 plays (70 total)");
  await pager.getByRole("button", { name: /Next/ }).click();
  await expect(pager).toContainText("Page 2 of 2");
  await expect(rows).toHaveCount(20);
  await expect(pager.getByRole("button", { name: /Next/ })).toBeDisabled();

  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("counter");
  await expect(count).toHaveText("Showing 1–50 of 60 plays (70 total)");
  await expect(rows.first().locator(".col-play .search-highlight")).toHaveText("Counter");
  await pager.getByRole("button", { name: /Next/ }).click();
  await expect(count).toHaveText("Showing 51–60 of 60 plays (70 total)");
  await pager.getByRole("button", { name: /Prev/ }).click();
  await expect(count).toHaveText("Showing 1–50 of 60 plays (70 total)");

  for (const [query, expected, column] of [
    ["Split + Stack", "Counter 3", "formation"],
    ["Formation North", "Counter 4", "tags"],
    ["Tagged & Ready", "Counter 5", "play"],
  ]) {
    await search.fill(query);
    await expect(count).toHaveText("Showing 1 of 70 plays");
    await expect(rows.locator(".col-play strong")).toHaveText(expected);
    await expect(rows.locator(`.col-${column} .search-highlight`)).toHaveText(query);
  }

  await search.fill("no such assignment");
  await expect(page.getByText("No plays match your filters.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await clear.click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(clear).toBeHidden();
  await expect(count).toHaveText("Showing 1–50 of 70 plays (70 total)");
  await expect(pager.getByRole("button", { name: /Prev/ })).toBeDisabled();
});

test("desktop WebKit keeps Playbook rows visible when resizing a short viewport", async ({ playwright, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop WebKit.");
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 769, height: 600 } });
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      const sample = plays.slice();
      plays = Array.from({ length: 40 }, (_, index) => ({
        ...sample[index % sample.length],
        _id: `playbook-resize-${index}`,
        play: `Scout 769 ${index}`,
      }));
      invalidateFilterCache();
      filterPlays();
    });

    const body = page.locator("body");
    const tablePane = page.locator("#playbookContainer");
    const rows = tablePane.locator("tbody tr");
    const search = page.locator("#searchPlay");
    const settleLayout = () => page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    await rows.first().waitFor();
    await page.setViewportSize({ width: 590, height: 310 });
    await settleLayout();
    await page.mouse.move(530, 220);
    await page.mouse.wheel(0, 380);
    await settleLayout();
    await page.keyboard.press("/");
    await settleLayout();

    await page.setViewportSize({ width: 769, height: 600 });
    await settleLayout();
    const resized = await tablePane.evaluate((pane) => {
      const table = pane.querySelector("table");
      return {
        paneHeight: pane.clientHeight,
        tableHeight: table.getBoundingClientRect().height,
        rowHeight: table.tBodies[0].rows[0]?.getBoundingClientRect().height,
      };
    });
    expect(resized.paneHeight).toBeGreaterThan(0);
    expect(resized.tableHeight).toBeGreaterThan(resized.paneHeight);
    expect(resized.rowHeight).toBeGreaterThan(0);
    await expect(body).toHaveAttribute("data-scroll-owner", "panel");
    await expect(search).toBeFocused();
    await expect(rows).toHaveCount(40);
    await expect(rows.first()).toBeInViewport();
    await expect.poll(() => tablePane.evaluate((pane) => {
      const rect = pane.getBoundingClientRect();
      return Boolean(document.elementFromPoint(rect.left + 60, rect.top + 54)?.closest("tbody tr"));
    })).toBe(true);
    await tablePane.hover({ position: { x: 60, y: 54 } });
    await page.mouse.wheel(0, 380);
    await expect.poll(() => tablePane.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(100);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  } finally {
    await browser.close();
  }
});

test("desktop command palette finds an exact command title and runs it", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop navigation.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "script");

  const palette = page.getByRole("dialog", { name: "Search app and commands" });
  const input = palette.getByRole("searchbox");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await input.fill("Focus Playbook Search");
  await expect(palette.locator("[role='option'][aria-selected='true']")).toContainText("Focus Playbook Search");
  await input.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.locator("#tab-playbook")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#searchPlay")).toBeFocused();
});
