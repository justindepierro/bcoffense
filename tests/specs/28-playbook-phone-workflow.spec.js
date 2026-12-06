// @ts-check
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

const TAP_MIN = 43.99;

async function expectTouchSize(locator, minimum = 1) {
  const boxes = await locator.evaluateAll((elements) => elements
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width && box.height)
    .map((box) => ({ width: box.width, height: box.height })));
  expect(boxes.length).toBeGreaterThanOrEqual(minimum);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(TAP_MIN);
    expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);
  }
}

test("phone staff can search, filter, and edit without obscured controls", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const cards = page.locator("#pbCards .pb-card");
  await expect(cards).toHaveCount(3);

  const search = page.locator("#searchPlay");
  await search.fill("Buck");
  await expect(cards).toHaveCount(1);
  await search.fill("");
  await expect(cards).toHaveCount(3);

  const cardLayout = await page.locator("#pbCards .pb-card-actions--staff").first().evaluate((row) => {
    const tools = document.querySelector(".quick-tools-actions").getBoundingClientRect();
    return [...row.querySelectorAll("button")].map((button) => ({
      clipped: button.scrollWidth > button.clientWidth,
      right: button.getBoundingClientRect().right,
      toolsLeft: tools.left,
    }));
  });
  expect(cardLayout.length).toBeGreaterThanOrEqual(4);
  for (const action of cardLayout) {
    expect(action.clipped).toBe(false);
    expect(action.right).toBeLessThanOrEqual(action.toolsLeft + 1);
  }
  await expectTouchSize(page.locator("#pbCards .pb-card-actions--staff").first().locator("button"), 4);

  const drawer = page.locator("#pbFilterDrawer");
  await page.locator("#pbFilterToggleBtn").click();
  await page.locator("#pbMoreToggle").click();
  await expect(drawer.locator("#filterFormation")).toBeVisible();
  await expectTouchSize(drawer.locator("select"), 10);
  await drawer.locator("#filterFormation").selectOption("Trips");
  await drawer.locator(".pb-filter-drawer-close").click();
  await expect(cards).toHaveCount(2);
  await page.locator("#pbFilterToggleBtn").click();
  await drawer.locator("#filterFormation").selectOption("");
  await drawer.locator(".pb-filter-drawer-close").click();
  await expect(cards).toHaveCount(3);

  await page.locator("#pbActionSheetToggle").click();
  await expect(page.locator("#pbActionSheet")).toBeVisible();
  await page.locator("#pbActionSheet").getByRole("button", { name: "Close actions" }).click();
  await expect(page.locator("#pbActionSheetToggle")).toHaveAttribute("aria-expanded", "false");

  await page.locator(".pb-card-action--edit").first().click();
  const editor = page.locator("#playEditorOverlay");
  await expect(editor).toBeVisible();
  await expect.poll(async () => (await editor.locator(".pb-editor-nav").first().boundingBox())?.width).toBeGreaterThanOrEqual(TAP_MIN);
  await expectTouchSize(editor.locator(".pb-editor-nav"), 2);
  await expectTouchSize(editor.locator(".pb-personnel-variant-choice"));
  await expectTouchSize(editor.locator(".pb-editor-field select, .team-package-slot select"), 5);
  await expectTouchSize(editor.locator(".pb-editor-actions button:visible"), 6);
  if (testInfo.project.name === "phone-narrow") {
    expect((await editor.locator(".pb-editor-body").boundingBox()).height).toBeGreaterThanOrEqual(210);
  }

  const responsibilities = editor.getByRole("button", { name: /Player Responsibilities/ });
  await expectTouchSize(responsibilities);
  await responsibilities.focus();
  await page.keyboard.press("Enter");
  await expect(responsibilities).toHaveAttribute("aria-expanded", "true");
  await expect(editor.locator(".pb-resp-body")).toBeVisible();
  await responsibilities.press("Space");
  await expect(responsibilities).toHaveAttribute("aria-expanded", "false");

  await editor.locator("#pe-play").fill("Buck Sweep Mobile");
  await editor.getByRole("button", { name: /Save$/, exact: false }).first().click();
  await expect(editor).not.toBeVisible();
  await expect(cards.first()).toContainText("Buck Sweep Mobile");
  await page.locator(".pb-card-action--edit").first().click();
  await expect(editor.locator("#pe-play")).toHaveValue("Buck Sweep Mobile");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).not.toBeVisible();

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await expect(cards.first()).toBeVisible();
  await assertNoHorizontalOverflow(page);
});
