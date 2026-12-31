const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const localDesktopWebKitTag = "@local-desktop-webkit";

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.tags.includes(localDesktopWebKitTag)) {
    test.skip(testInfo.project.name !== "chromium-desktop" || process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local desktop WebKit regression.");
    // These checks sign in inside the separate desktop WebKit browser.
    return;
  }
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
});

test("wristband component formatting applies independently on screen and in print", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.evaluate(() => {
    const play = {
      id: "format-play", type: "Run", personnel: "11", formation: "Ace",
      formTag1: "Under", shift: "Shift", motion: "Orbit", play: "Power",
    };
    const data = Array(CELLS_PER_CARD).fill(null);
    data[0] = play;
    data[1] = play;
    wristbandCards = [{ id: "format-card", name: "Format", data }];
    currentCardIndex = 0;
    cellCustomizations = { "0-0": { componentNoVowels: ["shift"] } };
    document.getElementById("wbNoVowelsFormation").checked = true;
    document.getElementById("wbUnderEmoji").checked = true;
    startClassicWristband();
  });
  const first = page.locator("#wristbandGrid [data-cell-idx='0'] .cell-play-text");
  const second = page.locator("#wristbandGrid [data-cell-idx='1'] .cell-play-text");
  await expect(first).toContainText("🍑");
  await expect(first).toContainText("Ac");
  await expect(first).toContainText("Shft");
  await expect(second).toContainText("Shift");
  await expect(second).not.toContainText("Shft");

  const printed = await page.evaluate(() => {
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); };
    _executeClassicWristbandPrint([0], "one-per-page");
    return Array.from(document.querySelectorAll("#wristbandPrintCards .wristband-cell.filled .cell-play"))
      .slice(0, 2).map((cell) => cell.textContent);
  });
  expect(printed[0]).toContain("🍑");
  expect(printed[0]).toContain("Shft");
  expect(printed[1]).toContain("Shift");
  expect(printed[1]).not.toContain("Shft");
});

async function checkWristbandLineCallPrintSize(page) {
  await goToTab(page, "wristband");
  await page.evaluate(() => {
    const data = Array(CELLS_PER_CARD).fill(null);
    data[0] = { formation: "Rex", play: "Counter", lineCall: "Mike" };
    wristbandCards = [{ id: "line-test", name: "Line Test", data }];
    currentCardIndex = 0;
    cellCustomizations = {};
    document.getElementById("wbShowLineCall").checked = true;
    startClassicWristband();
    openWristbandPrintPreview("classic");
    const timeout = window.setTimeout;
    window.setTimeout = () => 0;
    try {
      _executeClassicWristbandPrint([0], "one-per-page");
    } finally {
      window.setTimeout = timeout;
    }
    const printedCard = document.querySelector("#wristbandPrint .wristband-card");
    const playerCard = _buildPlayerPrintCard(wristbandCards[0], 0, "respQ", getWristbandDisplayOptions());
    const playerHost = document.createElement("div");
    playerHost.id = "testPlayerPrint";
    playerHost.innerHTML = playerCard;
    document.body.appendChild(playerHost);
    const preview = document.createElement("div");
    preview.id = "testWbPrintPreview";
    preview.className = "wb-print-preview-canvas";
    const classic = printedCard.cloneNode(true);
    classic.classList.add("wb-print-preview-classic-card");
    preview.appendChild(classic);
    preview.insertAdjacentHTML("beforeend", playerCard);
    document.body.appendChild(preview);
    for (const host of [document.getElementById("wristbandPrint"), playerHost, preview]) {
      host.querySelectorAll(".cell-play").forEach((cell) => {
        if (!cell.querySelector(".line-call")) return;
        const only = cell.cloneNode(true);
        only.innerHTML = renderWristbandCellCall(data[0], {}, { ...getWristbandDisplayOptions(), lineCallOnly: true });
        cell.after(only);
      });
    }
  });
  const ratios = (selector) => page.evaluate((hostSelector) => [...document.querySelectorAll(`${hostSelector} .line-call`)].map((line) => ({
    only: line.classList.contains("line-call-only"),
    ratio: parseFloat(getComputedStyle(line).fontSize) / parseFloat(getComputedStyle(line.closest(".cell-play")).fontSize),
  })), selector);
  for (const profile of ["standard", "flag"]) {
    await page.emulateMedia({ media: "screen" });
    await page.evaluate((size) => {
      document.body.dataset.wbPrintSize = size;
      document.getElementById("testWbPrintPreview").dataset.wbPrintSize = size;
    }, profile);
    const preview = await ratios("#testWbPrintPreview");
    const realPreview = await ratios("#wbPrintPreviewCanvas");
    expect(realPreview.length).toBeGreaterThan(0);
    for (const item of realPreview) expect(item.ratio).toBeCloseTo(0.82, 2);
    await page.emulateMedia({ media: "print" });
    for (const layout of [preview, await ratios("#wristbandPrint"), await ratios("#testPlayerPrint")]) {
      expect(layout.length).toBeGreaterThanOrEqual(2);
      for (const item of layout) expect(item.ratio).toBeCloseTo(item.only ? 1 : 0.82, 2);
    }
  }
}

test("wristband line calls remain proportional in print and preview", async ({ page }) => {
  await checkWristbandLineCallPrintSize(page);
});

test("desktop WebKit wristband line calls remain proportional in print", { tag: localDesktopWebKitTag }, async ({ playwright }) => {
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1179, height: 780 } });
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await checkWristbandLineCallPrintSize(page);
  } finally {
    await browser.close();
  }
});

test("wristband variant, line-call and bulk ordering retain cell choices", async ({ page }) => {
  await goToTab(page, "wristband");
  const result = await page.evaluate(async () => {
    const play = {
      id: "variant-play", personnel: "11", formation: "Trips", play: "Power",
      lineCall: "Slide", personnelVariants: [
        { id: "alt", personnel: "10", overrides: { formation: "Doubles" } },
      ],
    };
    plays = [play];
    invalidatePlaybookRuntimeIndex();
    const data = Array(CELLS_PER_CARD).fill(null);
    data[0] = play;
    wristbandCards = [{ id: "format-card", name: "Format", data }];
    currentCardIndex = 0;
    cellCustomizations = { "0-0": { componentNoVowels: ["shift", "line-call", "write-in"], customWriteIn: "Alert" } };
    startClassicWristband();
    const variant = renderWristbandCellCall(play, { personnelVariantId: "alt" }, {});
    const lineOnly = renderWristbandCellCall(play, cellCustomizations["0-0"], { lineCallOnly: true, forceUppercase: true });
    const writeIn = renderWristbandCellWriteIn(cellCustomizations["0-0"]);
    const reorderedCustom = {
      componentOrder: ["play"], componentNoVowels: ["pre-shift", "write-in"],
      preShift: "Shift", customWriteIn: "Alert", formationTags: ["<img src=x>"],
    };
    const reordered = renderWristbandCellCall(play, reorderedCustom, { forceUppercase: true });
    const standalone = renderWristbandCellWriteIn(reorderedCustom);
    const emptyWriteIn = renderWristbandCellWriteIn(reorderedCustom, { forceStandalone: true });
    const lineOnlyWriteIn = renderWristbandCellWriteIn(reorderedCustom, { displayOptions: { lineCallOnly: true } });
    const legacyUnder = renderWristbandCellCall(
      { formation: "Trips", formTag1: "Wide", formTag2: "Under", play: "Power" },
      { formationTags: ["Custom"] },
      { underEmoji: true, componentNoVowels: ["form-tag-2"] },
    );
    pendingComponentOrder = ["formation", "play"];
    window.showConfirm = async () => true;
    await applyWbComponentOrderToAll();
    return { variant, lineOnly, writeIn, reordered, standalone, emptyWriteIn, lineOnlyWriteIn, legacyUnder, after: cellCustomizations["0-0"].componentNoVowels };
  });
  expect(result.variant).toContain("Doubles");
  expect(result.variant).not.toContain("Trips");
  expect(result.lineOnly).toContain("SLD");
  expect(result.writeIn).toContain("Alrt");
  expect(result.reordered).toContain("(SHFT)");
  expect(result.reordered).toContain("ALRT");
  expect(result.reordered).toContain("&lt;IMG SRC=X&gt;");
  expect(result.reordered).not.toContain("<img");
  expect(result.standalone).toBe("");
  expect(result.emptyWriteIn).toContain("Alrt");
  expect(result.lineOnlyWriteIn).toContain("Alrt");
  expect(result.legacyUnder).toContain("🍑");
  expect(result.legacyUnder).toContain("(Custom)");
  expect(result.after).toEqual(["shift", "line-call", "write-in"]);
});

test("script print uses each period's protection and display formatting", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [
      { id: "p1", isSeparator: true, label: "Hidden", hideProtection: true },
      { id: "s1", formation: "Trips", shift: "Shift", motion: "Orbit", protection: "Slide", play: "Power" },
      { id: "p2", isSeparator: true, label: "Shown", hideProtection: false },
      { id: "s2", formation: "Trips", shift: "Shift", motion: "Orbit", protection: "Slide", play: "Power" },
    ];
    for (const id of ["scriptBoldShifts", "scriptRedShifts", "scriptItalicMotions"]) {
      document.getElementById(id).checked = true;
      document.getElementById(id).dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  const rows = page.locator("#scriptPlays .script-item:not(.period-header) .full-call");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).not.toContainText("Slide");
  await expect(rows.nth(1)).toContainText("Slide");
  await expect(rows.nth(0).locator(".text-danger b")).toHaveText("Shift");
  await expect(rows.nth(0).locator("i")).toHaveText("Orbit");

  const printed = await page.evaluate(() => {
    const table = document.createElement("table");
    table.innerHTML = buildScriptPrintBodyMarkup(script, getScriptDisplayOptions());
    return Array.from(table.querySelectorAll(".script-print-play-row .script-table-cell--call"))
      .map((cell) => ({ text: cell.textContent, boldRed: Boolean(cell.querySelector(".text-danger b")), italic: Boolean(cell.querySelector("i")) }));
  });
  expect(printed).toHaveLength(2);
  expect(printed[0].text).not.toContain("Slide");
  expect(printed[1].text).toContain("Slide");
  expect(printed.every((row) => row.boldRed && row.italic)).toBe(true);
});

test("desktop Script Packet preserves period formatting and wristband choices through print", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Exercises the desktop Packet controls and print artifact.");
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); window.__packetPrintRequested = true; }; });
  await goToTab(page, "script");
  await page.evaluate((longCall) => {
    script = [
      { id: "packet-period-1", isSeparator: true, label: "Install", hideProtection: true },
      { id: "packet-rep-1", playbookId: "packet-power", formation: "Trips", protection: "Hidden Protect", play: "Power" },
      { id: "packet-rep-2", formation: "Trips", protection: "Hidden Protect", play: longCall },
      { id: "packet-period-2", isSeparator: true, label: "Team" },
      ...Array.from({ length: 7 }, (_, index) => ({
        id: `packet-team-rep-${index}`, formation: "Bunch", protection: "Visible Protect", play: `Sweep ${index + 1}`,
      })),
    ];
    scriptWristband = { cards: [{ data: [{ id: "packet-power", play: "Power" }] }] };
    document.getElementById("scriptShowWbNum").checked = true;
    renderScript();
  }, "Counter Trey with an exceptionally long call that confirms the defense coverage adjustments after the tempo change and ends with the mandatory final alert QAPTAILVERIFY");

  await page.locator("#script .page-actions-open-btn").click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Workspace Tools" }).click();
  const tools = page.locator("#scriptToolsDrawer");
  await tools.getByText("Print & Present", { exact: true }).click();
  const packetTrigger = tools.getByRole("button", { name: "Print Packet", exact: true });
  await packetTrigger.press("Enter");

  const setup = page.getByRole("dialog", { name: "Diagram packet" });
  const sample = setup.locator("#scriptPacketLivePreview");
  await expect(sample.locator(".script-packet-wristband-number")).toHaveCount(1);
  await expect(sample.locator(".script-packet-diagram-call").first()).toHaveText("Trips Power");
  await expect(sample.locator(".script-packet-diagram-call").nth(2)).toHaveText("Bunch Visible Protect Sweep 1");
  await setup.locator('[data-packet-density="compact"]').click();
  await setup.getByLabel("Include detailed script tables").check();
  await setup.getByLabel("Wristband numbers").uncheck();
  await expect(sample.locator(".script-packet-wristband-number")).toHaveCount(0);
  await setup.getByRole("button", { name: "Build Preview" }).click();

  const verifyPacket = async (packet) => {
    await expect(packet.locator(".script-packet-diagram-page")).toHaveCount(2);
    const calls = packet.locator(".script-packet-diagram-call");
    await expect(calls).toHaveCount(9);
    await expect(calls.first()).toHaveText("Trips Power");
    await expect(calls.nth(1)).toContainText("QAPTAILVERIFY");
    await expect(calls.nth(1)).not.toContainText("Hidden Protect");
    await expect(calls.last()).toHaveText("Bunch Visible Protect Sweep 7");
    await expect(packet.locator(".script-packet-diagram-card-numbers").nth(2)).toHaveText("Play 1");
    await expect(packet.locator(".print-period-title")).toHaveText(["Install", "Team"]);
    await expect(packet.locator("th").filter({ hasText: "WB#" })).toHaveCount(0);
  };
  await verifyPacket(page.locator("#ppContent"));
  await expect(page.locator("#ppPrintBtn")).toBeFocused();
  await page.locator("#ppPrintBtn").click();
  const frame = page.locator("iframe.isolated-print-frame");
  await expect.poll(() => frame.evaluate((element) => element.contentWindow.__packetPrintRequested)).toBe(true);
  await page.emulateMedia({ media: "print" });
  const printedPacket = frame.contentFrame().locator(".script-packet-print-root");
  await verifyPacket(printedPacket);
  const longCall = printedPacket.locator(".script-packet-diagram-call").nth(1);
  await expect(longCall).toHaveCSS("overflow-wrap", "anywhere");
  expect(await longCall.evaluate((call) => {
    const card = call.closest(".script-packet-diagram-card");
    const bounds = call.getBoundingClientRect();
    return call.scrollHeight <= call.clientHeight + 1 && bounds.bottom <= card.getBoundingClientRect().bottom;
  })).toBe(true);
  await page.emulateMedia({ media: "screen" });
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(tools).toHaveAttribute("data-layer-open", "true");
  await expect(packetTrigger).toBeFocused();
});

test("desktop 8-up Script Packet expands an overflowing call with its diagram", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Exercises desktop preview and isolated print geometry.");
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); window.__packetPrintRequested = true; }; });
  await goToTab(page, "script");
  await page.evaluate(async () => {
    const longCall = "Repeat the final blocking check before motion. ".repeat(26) + "FINAL DIAGRAM ALERT";
    script = [
      { id: "expanded-packet-period", isSeparator: true, label: "Install" },
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `expanded-packet-rep-${index}`,
        mediaId: `expanded-packet-diagram-${index}`,
        formation: "Trips",
        personnel: "11",
        type: "Run",
        defFront: "Bear",
        defCoverage: "2 High",
        preferredDown: "2nd",
        constraint1: "Trap",
        notes: "Check the edge defender",
        play: `Packet ${index + 1} ${index === 1 ? longCall : "Power"}`,
      })),
    ];
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.fillStyle = "#164074";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await playImages.set("expanded-packet-diagram-1", await new Promise((resolve) => canvas.toBlob(resolve)));
    renderScript();
  });

  await page.locator("#script .page-actions-open-btn").click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Workspace Tools" }).click();
  const tools = page.locator("#scriptToolsDrawer");
  await tools.getByText("Print & Present", { exact: true }).click();
  await tools.getByRole("button", { name: "Print Packet", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "Diagram packet" });
  const density = setup.getByRole("button", { name: /8-up/ });
  await density.click();
  await setup.getByLabel("Defensive look and reps").check();
  await setup.getByLabel("Game-plan coaching details").check();
  await setup.getByLabel("Play notes").check();
  await expect(density).toHaveAttribute("aria-pressed", "true");
  await expect(setup).toContainText("One play needs its own page to fit the full call and diagram.");
  await setup.getByRole("button", { name: "Build Preview" }).click();

  async function verifyExpandedPacket(packet) {
    const pages = packet.locator(".script-packet-diagram-page");
    await expect(pages).toHaveCount(3);
    expect(await pages.evaluateAll((sections) => sections.map((section) => section.querySelectorAll(".script-packet-diagram-card").length))).toEqual([1, 1, 8]);
    const calls = await packet.locator(".script-packet-diagram-call").allTextContents();
    expect(calls.map((call) => Number(call.match(/Packet (\d+)/)[1]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const page = pages.nth(1);
    await expect(page).toHaveClass(/script-packet-expanded-page/);
    await expect(page).toContainText("Expanded diagram 2/3");
    await expect(page).toContainText("FINAL DIAGRAM ALERT");
    await expect(page).toContainText("Check the edge defender");
    const card = page.locator(".script-packet-diagram-card");
    await expect.poll(() => card.locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    const geometry = await card.evaluate((element) => ({
      fits: element.scrollHeight <= element.clientHeight + 1,
      imageHeight: element.querySelector("img").getBoundingClientRect().height,
    }));
    expect(geometry.fits).toBe(true);
    expect(geometry.imageHeight).toBeGreaterThan(200);
  }

  await verifyExpandedPacket(page.locator("#ppContent"));
  await page.locator("#ppPrintBtn").click();
  const frame = page.locator("iframe.isolated-print-frame");
  await expect.poll(() => frame.evaluate((element) => element.contentWindow.__packetPrintRequested)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await verifyExpandedPacket(frame.contentFrame().locator(".script-packet-print-root"));
  await page.emulateMedia({ media: "screen" });
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
});

test("desktop Script Packet setup and preview keep keyboard focus above Workspace Tools", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Exercises the desktop Workspace Tools keyboard path.");
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [{ id: "packet-focus-rep", formation: "Trips", play: "Power" }];
    renderScript();
  });

  await page.locator("#script .page-actions-open-btn").click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Workspace Tools" }).click();
  const tools = page.locator("#scriptToolsDrawer");
  await tools.getByText("Print & Present", { exact: true }).click();
  const trigger = tools.getByRole("button", { name: "Print Packet", exact: true });
  const setup = page.getByRole("dialog", { name: "Diagram packet" });
  const preview = page.getByRole("dialog", { name: "Practice Script Packet Print Preview" });

  await trigger.press("Enter");
  await expect(setup.locator('.script-packet-layout-choice[aria-pressed="true"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(setup).toHaveCount(0);
  await expect(tools).toHaveAttribute("data-layer-open", "true");
  await expect(trigger).toBeFocused();

  for (const dismissKey of ["Escape", "Enter"]) {
    await trigger.press("Enter");
    await setup.getByRole("button", { name: "Build Preview" }).click();
    await expect(setup).toHaveCount(0);
    await expect(preview.locator("#ppPrintBtn")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(preview.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press(dismissKey);
    await expect(preview).toHaveCount(0);
    await expect(tools).toHaveAttribute("data-layer-open", "true");
    await expect(trigger).toBeFocused();
  }
});

test("lineup and personnel controls are independently keyboard accessible", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "The lineup editor is hidden on the mobile shell.");
  await goToTab(page, "script");
  await page.evaluate(() => {
    setScriptControlsMode("advanced");
    script = [{
      id: "accessible-play", type: "Run", personnel: "11", formation: "Trips",
      play: "Power", personnelVariants: [{ id: "alt", personnel: "10", overrides: {} }],
    }];
    renderScript();
  });
  const grid = page.locator("#scriptPlays .script-player-grid").first();
  const details = grid.locator(".script-player-assignment-details");
  const summary = details.locator("summary");
  const personnel = grid.locator(":scope > .script-personnel-override-btn");
  await expect(summary.locator("button, a[href], input, select, textarea, [tabindex]")).toHaveCount(0);
  await expect(personnel).toBeVisible();
  await personnel.focus();
  await page.keyboard.press("Enter");
  const modal = page.locator("#scriptPersonnelOverrideModalOverlay");
  await expect(modal).toBeVisible();
  await expect(details).not.toHaveAttribute("open", "");
  await modal.locator('[data-personnel-variant-id="alt"]').click();
  await expect(modal).toHaveCount(0);
  await expect(personnel).toContainText("10");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
});

test("Call Sheet display drawer only accepts keyboard focus while open", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Exercises the desktop tab sequence.");
  await goToTab(page, "playbook");
  const drawer = page.locator("#csDisplayPanel");
  const search = page.locator("#searchPlay");
  await search.focus();
  await expect(search).toBeFocused();
  for (let step = 0; step < 60; step++) {
    await page.keyboard.press("Tab");
    expect(
      await drawer.evaluate((el) => el.contains(document.activeElement)),
      `Closed drawer received focus on Tab press ${step + 1}`,
    ).toBe(false);
  }
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
  await expect(drawer).toHaveJSProperty("inert", true);

  await goToTab(page, "callsheet");
  const actions = page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
  const display = page.locator("#pageActionsSheet").getByRole("button", { name: /^Display\b/ });
  const close = drawer.getByRole("button", { name: "Close", exact: true });
  await actions.click();
  await display.click();
  await expect(drawer).toHaveAttribute("aria-hidden", "false");
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(drawer.locator("#csDisplayPreset")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveJSProperty("inert", true);
  await expect(actions).toBeFocused();

  await actions.click();
  await display.click();
  await expect(close).toBeFocused();
  const playbookTab = page.locator("#tab-playbook");
  await playbookTab.press("Enter");
  await expect(page.locator("#playbook.active")).toBeVisible();
  await expect(playbookTab).toBeFocused();
  await expect(drawer).toHaveJSProperty("inert", true);
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
});

test("Call Sheet Cell Fields count and bulk controls stay within their scope", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Uses the local desktop display drawer.");
  await goToTab(page, "callsheet");
  const actions = page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
  const display = page.locator("#pageActionsSheet").getByRole("button", { name: /^Display\b/ });
  const drawer = page.locator("#csDisplayPanel");
  const notes = drawer.getByRole("checkbox", { name: "Cell Notes", exact: true });
  const oneWord = drawer.getByRole("checkbox", { name: "One Word", exact: true });
  const uppercase = drawer.getByRole("checkbox", { name: "ALL CAPS", exact: true });

  await actions.click();
  await expect(display).toContainText("6 of 11 fields");
  await display.click();
  await notes.check();
  await oneWord.check();
  await page.keyboard.press("Escape");
  await actions.click();
  await expect(display).toContainText("7 of 11 fields · One Word");
  await display.click();

  await uppercase.check();
  await drawer.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(notes).not.toBeChecked();
  await expect(oneWord).not.toBeChecked();
  await expect(uppercase).toBeChecked();
  await uppercase.uncheck();
  await drawer.getByRole("button", { name: "All", exact: true }).click();
  await expect(notes).toBeChecked();
  await expect(oneWord).not.toBeChecked();
  await expect(uppercase).not.toBeChecked();
  await page.keyboard.press("Escape");
  await actions.click();
  await expect(display).toContainText("11 of 11 fields");
});

test("Call Sheet display presets restore their fields and keep their visible names", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Uses the disposable desktop preset library.");
  const name = "Audit Sideline";
  const drawer = page.locator("#csDisplayPanel");
  const preset = drawer.locator("#csDisplayPreset");
  const notes = drawer.getByRole("checkbox", { name: "Cell Notes", exact: true });
  const typeface = drawer.getByRole("combobox", { name: "Call Sheet play typeface" });
  const savePreset = drawer.getByRole("button", { name: "Save Preset" });
  const prompt = page.getByRole("dialog", { name: "Save Display Preset" });
  const openDisplay = async () => {
    await page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true }).click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: /^Display\b/ }).click();
  };

  await goToTab(page, "callsheet");
  await openDisplay();
  await expect(preset.locator('option[value="__print_large_3col"]')).toHaveText("Large Print 3-Column");
  await preset.selectOption("__all");
  await expect(notes).toBeChecked();
  await preset.selectOption("__minimal");
  await expect(notes).not.toBeChecked();
  await notes.check();
  await typeface.selectOption("sideline");

  await savePreset.click();
  await expect(prompt.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(prompt).toBeHidden();
  await expect(drawer).toHaveAttribute("aria-hidden", "false");
  await expect(savePreset).toBeFocused();

  await savePreset.click();
  await prompt.getByRole("textbox").fill(name);
  await page.evaluate(() => {
    const set = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS) {
        this.set = set;
        return false;
      }
      return set.call(this, key, ...args);
    };
  });
  await prompt.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText("Could not save the display preset.");
  await expect(prompt.getByRole("textbox")).toHaveValue(name);
  await prompt.getByRole("button", { name: "Save", exact: true }).click();
  await expect(prompt).toBeHidden();
  await preset.selectOption("__minimal");
  await expect(notes).not.toBeChecked();
  await preset.selectOption({ label: `⭐ ${name}` });
  await expect(page.locator(".toast.show")).toContainText(`Loaded "${name}" preset`);
  await expect(notes).toBeChecked();
  await expect(typeface).toHaveValue("sideline");

  await page.reload();
  await goToTab(page, "callsheet");
  await openDisplay();
  await expect(preset.locator("option", { hasText: name })).toHaveCount(1);
  await expect(typeface).toHaveValue("sideline");
});

test("personnel border selectors have independent accessible names", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => openDisplayPanel());
  await expect(page.locator("#callsheetPersonnelBorder")).toHaveAccessibleName("Personnel marker");
  await expect(page.locator("#callsheetPersonnelBorderColor")).toHaveAccessibleName("Personnel border color");
});

test("index cards share call-sheet formats and return to the last sheet page", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const source = {
      id: "source", type: "Run", personnel: "11", formation: "Trips", play: "Power",
      tempo: "huddle", personnelVariants: [
        { id: "alt", personnel: "10", overrides: { formation: "Doubles" } },
      ],
    };
    plays = [source];
    invalidatePlaybookRuntimeIndex();
    callSheet = { "base-run": { left: [{ ...source, personnelVariantId: "alt", cellBold: true }], right: [] } };
    callSheetSettings.indexCards = [{
      id: "test-card", name: "Test", front: [{ id: "bucket", categoryId: "base-run", label: "Runs", hash: "left" }], back: [],
    }];
    document.getElementById("callsheetRedBorder").value = "run";
    document.getElementById("callsheetHighlightHuddle").checked = true;
    switchCallSheetPage("back");
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  const row = page.locator("#callSheetGrid .cs-index-bucket .cs-index-play").first();
  await expect(row).toContainText("Doubles");
  await expect(row).toHaveClass(/tempo-huddle/);
  await expect(row).toHaveCSS("font-weight", "800");
  const styles = await row.evaluate((el) => ({ border: el.style.borderColor, background: getComputedStyle(el).backgroundColor }));
  expect(styles.border).not.toBe("");
  expect(styles.background).not.toBe("rgba(0, 0, 0, 0)");
  const printed = await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = renderCallSheetIndexCardPrintPages({ cards: "current", sides: "front", copies: 1 });
    document.body.appendChild(host);
    const row = host.querySelector(".cs-index-bucket li");
    const result = { text: row.textContent, border: row.style.borderColor, tempo: row.classList.contains("tempo-huddle"), background: getComputedStyle(row).backgroundColor };
    host.remove();
    return result;
  });
  expect(printed.text).toContain("Doubles");
  expect(printed.border).not.toBe("");
  expect(printed.tempo).toBe(true);
  expect(printed.background).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator("#callsheetIndexCardsBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cs-sheet-page-toggle")).toBeHidden();
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cs-sheet-page-toggle")).toBeVisible();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS, {}).lastGridPage)).toBe("back");
  expect(await page.evaluate(() => document.getElementById("mainApp").scrollTop)).toBe(0);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-close-editor").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#callsheetPersonnelBtn").click();
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-close-editor").click();
  await expect(page.locator("#callsheetPersonnelBtn")).toHaveAttribute("aria-pressed", "true");
  const staleScrolls = await page.evaluate(() => {
    const originalFrame = window.requestAnimationFrame;
    const originalScroll = window.scrollElementWithinPanel;
    const frames = [];
    let scrolls = 0;
    window.requestAnimationFrame = (callback) => { frames.push(callback); return 1; };
    window.scrollElementWithinPanel = () => { scrolls += 1; };
    try {
      switchCallSheetPage("index");
      const indexScroll = frames[frames.length - 1];
      switchCallSheetPage("front");
      indexScroll();
      return scrolls;
    } finally {
      window.requestAnimationFrame = originalFrame;
      window.scrollElementWithinPanel = originalScroll;
    }
  });
  expect(staleScrolls).toBe(0);
});

test("cell formatting affects the visible call and survives reload and print", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "format", formation: "Trips", play: "Power" }];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const row = page.locator('.callsheet-play[data-category="2nd-medium"][data-hash="left"]').first();
  await row.evaluate((element) => scrollElementWithinPanel(element, { block: "center", behavior: "auto" }));
  const formatButton = row.locator('[data-action="openCallSheetCellMenu"]');
  if (await page.evaluate(() => document.body.classList.contains("is-touch-screen"))) {
    const box = await formatButton.boundingBox();
    expect(await formatButton.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element;
    })).toBe(true);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await formatButton.click();
  }
  await page.locator('.cs-context-menu [data-action="cellTextColor"][title="Red"]').click();
  await page.locator('.cs-context-menu [data-action="fontSize"][title="XL"]').click();
  await page.locator('.cs-context-menu [data-action="toggleStyle"][title="Bold"]').click();
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  const text = row.locator(".play-text");
  await expect(text).toHaveCSS("color", "rgb(220, 53, 69)");
  await expect(text).toHaveCSS("font-size", "14px");
  await expect(text).toHaveCSS("font-weight", "800");
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="cellBg"][title="Green"]').click();
  await expect(row).not.toHaveClass(/highlighted/);
  await expect(row).not.toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="None"]').click();
  await expect(row).toHaveCSS("background-color", "rgb(200, 230, 201)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  const printed = await page.evaluate(() => renderPrintPlay(callSheet["2nd-medium"].left[0], getCallSheetDisplayOptions(), {}));
  expect(printed).toContain("font-size: 14px");
  expect(printed).toContain("--cs-highlight-bg: #b2ebf2");
  const indexStyles = await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = _csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false);
    document.body.appendChild(host);
    const style = getComputedStyle(host.querySelector("li"));
    const result = { color: style.color, size: style.fontSize, weight: style.fontWeight, background: style.backgroundColor };
    host.remove();
    return result;
  });
  expect(indexStyles).toEqual({ color: "rgb(220, 53, 69)", size: "14px", weight: "800", background: "rgb(178, 235, 242)" });
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(row.locator(".play-text")).toHaveCSS("font-size", "14px");
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.evaluate(() => showPlayContextMenu({ preventDefault() {}, clientX: 250, clientY: 100 }, "2nd-medium", "left", 0));
  await page.locator('.cs-context-menu [data-action="clearFormat"]').click();
  await expect(row.locator(".play-text")).toHaveCSS("font-weight", "700");
  await expect(row).not.toHaveClass(/highlighted/);
  expect(await page.evaluate(() => {
    const play = callSheet["2nd-medium"].left[0];
    return [play.cellFontSize, play.cellTextColor, play.cellBg, play.highlightColor, play.cellBold];
  })).toEqual([undefined, undefined, undefined, undefined, undefined]);
});

test("cell clicks share the formatter and no longer toggle highlight on double-click", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "right-click-format", formation: "Trips", play: "Power" }];
    renderCallSheet();
  });

  const row = page.locator('.callsheet-play[data-category="2nd-medium"][data-hash="left"]').first();
  const menu = page.locator(".cs-context-menu");
  await row.locator(".play-text").click();
  await expect(menu).toBeVisible();
  await expect(row).not.toHaveClass(/highlighted/);
  await page.evaluate(() => document.body.dispatchEvent(new MouseEvent("click", {
    bubbles: true,
    button: 0,
    detail: 2,
  })));
  await expect(menu).toBeVisible();
  await page.evaluate(() => document.querySelector(".cs-context-menu")?.remove());

  await row.locator(".play-text").dblclick();
  await expect(menu).toBeVisible();
  await expect(row).not.toHaveClass(/highlighted/);
  await page.evaluate(() => document.querySelector(".cs-context-menu")?.remove());

  await row.click({ button: "right" });
  await expect(menu).toBeVisible();
  const bold = menu.locator('[data-action="toggleStyle"][data-prop="cellBold"]');
  await expect(bold).toBeVisible();
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(row.locator(".play-text")).toHaveCSS("font-weight", "800");

  await menu.locator('[data-action="cellTextColor"][title="Red"]').click();
  await expect(row.locator(".play-text")).toHaveCSS("color", "rgb(220, 53, 69)");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0])).toMatchObject({
    cellBold: true,
    cellTextColor: "#dc3545",
  });
});

test("Control-click opens and keeps the same Call Sheet formatter", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "control-click-format", formation: "Trips", play: "Power" }];
    renderCallSheet();
    const row = document.querySelector('.callsheet-play[data-category="2nd-medium"][data-hash="left"]');
    row.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
      clientX: 400,
      clientY: 300,
    }));
    row.dispatchEvent(new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
      detail: 1,
      clientX: 400,
      clientY: 300,
    }));
  });
  await expect(page.locator(".cs-context-menu")).toBeVisible();
  await expect(page.locator('.cs-context-menu [data-action="toggleStyle"][data-prop="cellBold"]'))
    .toBeVisible();
});

test("cell hide choices and forced under-center indicator work across views", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "display", formation: "Trips", play: "Power", oneWord: "GO" }];
    document.getElementById("callsheetUnderEmoji").checked = false;
    renderCallSheet();
  });
  const row = page.locator('.callsheet-play[data-category="2nd-medium"][data-hash="left"]').first();
  await row.evaluate((element) => scrollElementWithinPanel(element, { block: "center", behavior: "auto" }));
  await row.locator('[data-action="openCallSheetCellMenu"]').click();
  await page.locator('.cs-context-menu [data-prop="cellForceUnderCenter"]').click();
  await expect(row.locator(".play-text")).toContainText("🍑");
  await page.locator('.cs-context-menu [data-prop="cellUseOneWord"]').click();
  await page.locator('.cs-context-menu [data-prop="cellHidePlayName"]').click();
  await expect(row.locator(".play-text")).toContainText("🍑");
  await expect(row.locator(".play-text")).toContainText("GO");
  await expect(row.locator(".play-text")).not.toContainText("Power");
  const outputs = await page.evaluate(() => {
    const play = callSheet["2nd-medium"].left[0];
    return {
      print: renderPrintPlay(play, getCallSheetDisplayOptions(), {}),
      card: _csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false),
    };
  });
  for (const html of Object.values(outputs)) {
    expect(html).toContain("🍑");
    expect(html).toContain("GO");
    expect(html).not.toContain("Power");
  }
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(row.locator(".play-text")).toContainText("🍑");
  await expect(row.locator(".play-text")).not.toContainText("Power");
});

test("hiding all populated call components does not restore hidden text", async ({ page }) => {
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => {
    const play = { formation: "Secret formation", play: "Secret play", cellHideFormation: true, cellHidePlayName: true };
    const options = getCallSheetDisplayOptions();
    callSheet["2nd-medium"].left = [play];
    const grid = document.createElement("div");
    grid.innerHTML = renderCallSheetPlay(play, "2nd-medium", "left", 0, {}, options);
    const card = document.createElement("div");
    card.innerHTML = _csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false);
    const print = document.createElement("div");
    print.innerHTML = renderPrintPlay(play, options, {});
    return {
      grid: grid.querySelector(".play-text").textContent,
      card: card.querySelector("li").textContent,
      print: print.querySelector(".print-play-text").textContent,
    };
  });
  expect(result).toEqual({ grid: "", card: "", print: "" });
});

test("explicit cell background, highlight, and border take priority over tempo in print", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.emulateMedia({ media: "print" });
  const styles = await page.evaluate(() => {
    const options = { ...getCallSheetDisplayOptions(), highlightHuddle: true };
    const host = document.createElement("div");
    host.innerHTML = [
      renderPrintPlay({ play: "A", tempo: "huddle", cellBg: "#c8e6c9", borderColor: CS_COLORS.red }, options, {}),
      renderPrintPlay({ play: "B", tempo: "huddle", highlightColor: "cyan", borderColor: CS_COLORS.red }, options, {}),
    ].join("");
    document.body.appendChild(host);
    const result = [...host.children].map((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, border: style.borderTopColor };
    });
    host.remove();
    return result;
  });
  expect(styles).toEqual([
    { background: "rgb(200, 230, 201)", border: "rgb(220, 53, 69)" },
    { background: "rgb(178, 235, 242)", border: "rgb(220, 53, 69)" },
  ]);
});

test("Call Sheet print preview uses the selected paper proportions", async ({ page }) => {
  await goToTab(page, "callsheet");
  for (const [paperSize, orientation, expectedRatio] of [
    ["letter", "portrait", 8.5 / 11],
    ["letter", "landscape", 11 / 8.5],
    ["legal", "portrait", 8.5 / 14],
    ["legal", "landscape", 14 / 8.5],
    ["tabloid", "portrait", 11 / 17],
    ["tabloid", "landscape", 17 / 11],
  ]) {
    const ratios = await page.evaluate(({ paperSize, orientation }) => {
      openCallSheetPrintPreview({ paperSize, orientation, pages: "front", columns: 3 });
      const sheet = document.querySelector(".cs-print-preview-overlay .cs-print-page");
      const [width, height] = getComputedStyle(sheet).aspectRatio.split("/").map(Number);
      const rect = sheet.getBoundingClientRect();
      return { style: width / height, rendered: rect.width / rect.height };
    }, { paperSize, orientation });
    expect(ratios.style).toBeCloseTo(expectedRatio, 4);
    expect(ratios.rendered).toBeCloseTo(expectedRatio, 2);
    await page.locator('.cs-print-preview-overlay [data-cs-preview-action="close"]').click();
    await expect(page.locator(".cs-print-preview-overlay")).toHaveCount(0);
  }
});

test("Call Sheet preview uses the same call text sizing as print", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    for (const columns of [2, 3, 4]) {
      for (const orientation of ["portrait", "landscape"]) {
        for (const font of ["standard", "condensed", "sideline", "playbook"]) {
          const hosts = [document.createElement("div"), document.createElement("div")];
          hosts[0].className = "cs-print-preview-pages";
          hosts.forEach((host, index) => {
            host.dataset.testPrintSizing = `${columns}-${orientation}-${font}-${index}`;
          });
          const markup = `<section class="cs-print-page print-${orientation} print-cs-cols-${columns}" data-callsheet-font="${font}">${
            ["", "compact", "dense", "micro"].map((density) =>
              `<div class="print-play ${density ? `print-play--${density}` : ""}"><span class="print-play-text">A long call</span></div>`,
            ).join("")
          }</section>`;
          hosts.forEach((host) => {
            host.innerHTML = markup;
            document.body.appendChild(host);
          });
        }
      }
    }
  });
  const readSizes = (index) => page.evaluate((hostIndex) => {
    return [...document.querySelectorAll(`[data-test-print-sizing$="-${hostIndex}"]`)].map((host) => ({
      job: host.dataset.testPrintSizing.slice(0, -2),
      styles: [...host.querySelectorAll(".print-play")].map((play) => ({
        fontSize: getComputedStyle(play).fontSize,
        fontFamily: getComputedStyle(play).fontFamily,
        fontStretch: getComputedStyle(play).fontStretch,
        lineHeight: getComputedStyle(play).lineHeight,
        textTransform: getComputedStyle(play.querySelector(".print-play-text")).transform,
      })),
    }));
  }, index);
  const preview = await readSizes(0);
  await page.emulateMedia({ media: "print" });
  const printed = await readSizes(1);
  expect(preview).toEqual(printed);
});

test("Call Sheet print offers persistent indented wrapping and warns about compact clipping", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => { void printCallSheet(); });
  const modal = page.locator(".cs-print-modal-overlay");
  await expect(modal.locator("#csPrintCallLayout")).toHaveValue("compact");
  await expect(modal.locator("#csPrintSmart")).toBeChecked();
  await expect(modal.locator("#csPrintPreviewSummary")).toContainText("one page");
  await modal.locator("#csPrintSmart").uncheck();
  await expect(modal.locator("#csPrintPreviewSummary")).toContainText("cut off long calls");
  await modal.locator("#csPrintCallLayout").selectOption("wrap");
  await expect(modal.locator("#csPrintPreviewSummary")).toContainText("increase page count");
  await modal.locator("#csPrintPreview").click();
  const preview = page.locator(".cs-print-preview-overlay");
  await expect(preview.locator(".cs-print-wrap-calls").first()).toBeVisible();
  await expect(preview.locator(".cs-print-preview-meta")).toContainText("increase page count");
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.testWrappedPrint = String(Boolean(document.querySelector("#callSheetPrintContent .cs-print-wrap-calls")));
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await preview.locator('[data-cs-preview-action="print"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-test-wrapped-print", "true");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(() => { void printCallSheet(); });
  await expect(page.locator("#csPrintCallLayout")).toHaveValue("wrap");
  await expect(page.locator("#csPrintSmart")).not.toBeChecked();
  await page.locator("#csPrintCallLayout").selectOption("compact");
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.testCompactPrint = String(!document.querySelector("#callSheetPrintContent .cs-print-wrap-calls"));
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await page.locator("#csPrintConfirm").click();
  await expect(page.locator("body")).toHaveAttribute("data-test-compact-print", "true");
  expect(await page.evaluate(() => normalizeCallSheetPrintOptions({}).callLayout)).toBe("compact");
});

test("wrapped print calls indent continuation lines and align opposite hashes", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.setViewportSize({ width: 785, height: 1055 });
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { play: "Counter Trey with an exceptionally long descriptive offensive call that needs multiple lines", lineCall: "MIKEIDENTIFICATIONWITHANEXCEPTIONALLYLONGUNBROKENLINECALL" },
      { play: "Next Left" },
    ];
    callSheet["2nd-medium"].right = [{ _blank: true }, { play: "Next Right" }];
    const options = { ...getCallSheetDisplayOptions(), showLineCall: true };
    const root = document.getElementById("callSheetPrint");
    const content = document.getElementById("callSheetPrintContent");
    content.innerHTML = [2, 3, 4].map((columns) => renderCallSheetPrintPage("front", {
      columns, orientClass: "print-portrait", colsClass: `print-cs-cols-${columns}`, printOptions: options,
      printJob: { columns, callLayout: "wrap" },
    })).join("");
    root.classList.remove("hidden");
    document.body.dataset.printMode = "callsheet";
  });
  await page.emulateMedia({ media: "print" });
  const layouts = await page.evaluate(() => [...document.querySelectorAll("#callSheetPrintContent .cs-print-page")].map((sheet) => {
    const text = [...sheet.querySelectorAll(".print-play-text")].find((item) => item.textContent.includes("exceptionally long"));
    const range = document.createRange();
    range.selectNodeContents(text.firstChild);
    const lines = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => ({ left: rect.left, top: rect.top }));
    const category = text.closest(".print-category");
    const columns = category.querySelectorAll(".print-hash-column");
    const left = columns[0].querySelectorAll(".print-play")[1].getBoundingClientRect();
    const right = columns[1].querySelectorAll(".print-play")[1].getBoundingClientRect();
    return {
      lines, fontSize: parseFloat(getComputedStyle(text).fontSize),
      clientWidth: text.clientWidth, scrollWidth: text.scrollWidth,
      leftTop: left.top, rightTop: right.top,
      lineCallFont: parseFloat(getComputedStyle(text.querySelector(".cs-line-call")).fontSize),
    };
  }));
  for (const layout of layouts) {
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[1].left - layout.lines[0].left).toBeGreaterThan(layout.fontSize * 0.8);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
    expect(Math.abs(layout.leftTop - layout.rightTop)).toBeLessThan(1);
    expect(layout.lineCallFont / layout.fontSize).toBeCloseTo(0.76, 2);
  }
});

test("printed Call Sheet line calls match preview size", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const markup = renderPrintPlay({ play: "Power", lineCall: "Mike" }, { ...getCallSheetDisplayOptions(), showLineCall: true }, {});
    for (const [id, className] of [["line-preview", "cs-print-preview-pages"], ["line-print", ""]]) {
      const host = document.createElement("div");
      host.id = id;
      host.className = className;
      host.innerHTML = `<section class="cs-print-page print-portrait print-cs-cols-3">${markup}</section>`;
      document.body.appendChild(host);
    }
  });
  const sizes = (id) => page.evaluate((hostId) => {
    const host = document.getElementById(hostId);
    return {
      call: parseFloat(getComputedStyle(host.querySelector(".print-play")).fontSize),
      line: parseFloat(getComputedStyle(host.querySelector(".cs-line-call")).fontSize),
    };
  }, id);
  const preview = await sizes("line-preview");
  await page.emulateMedia({ media: "print" });
  const printed = await sizes("line-print");
  expect(printed.line).toBeCloseTo(preview.line, 2);
  expect(printed.line / printed.call).toBeCloseTo(0.76, 2);
});

async function stubIndexCardPrint(page, fail = false) {
  await page.addInitScript((shouldFail) => {
    window.print = () => {
      if (shouldFail) throw new Error("Print unavailable");
      window.dispatchEvent(new Event("beforeprint"));
      document.documentElement.dataset.indexPrintRequested = "true";
    };
  }, fail);
}

async function waitForIndexCardPrint(page) {
  const frame = page.locator("iframe.isolated-print-frame");
  await expect(frame.contentFrame().locator("html")).toHaveAttribute("data-index-print-requested", "true");
  return frame;
}

async function finishIndexCardPrint(frame) {
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
}

test("Index Card line-call size stays proportional in preview and print", async ({ page }) => {
  await goToTab(page, "callsheet");
  await stubIndexCardPrint(page);
  await page.evaluate(() => {
    document.getElementById("callsheetShowLineCall").checked = true;
    callSheet["2nd-medium"].left = [{ play: "Power", lineCall: "Mike" }];
    const card = _csNewCard("Line Calls");
    card.front = [{ id: "bucket", label: "Calls", categoryId: "2nd-medium", hash: "left", printColumn: "left" }];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    openCallSheetIndexCardPrintPreview({ cards: "current", sides: "front", copies: 1 });
  });
  const sizes = (lineCall) => lineCall.evaluate((line) => ({
    call: parseFloat(getComputedStyle(line.closest("li")).fontSize),
    line: parseFloat(getComputedStyle(line).fontSize),
  }));
  const preview = await sizes(page.locator(".cs-index-print-preview-pages .cs-line-call"));
  await page.getByRole("button", { name: "Print this job", exact: true }).click();
  const frame = await waitForIndexCardPrint(page);
  await page.emulateMedia({ media: "print" });
  const printed = await sizes(frame.contentFrame().locator(".cs-index-print-root .cs-line-call"));
  expect(printed.line).toBeCloseTo(preview.line, 2);
  expect(printed.line / printed.call).toBeCloseTo(0.82, 2);
  await page.emulateMedia({ media: "screen" });
  await finishIndexCardPrint(frame);
});

test("desktop WebKit preserves wrapped print indentation and line-call proportions", { tag: localDesktopWebKitTag }, async ({ playwright }) => {
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 785, height: 1055 } });
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "callsheet");
    await page.evaluate(() => {
      callSheet["2nd-medium"].left = [{
        play: "Counter Trey with an exceptionally long descriptive offensive call that needs multiple lines",
        lineCall: "Mike identification",
      }];
      const options = { ...getCallSheetDisplayOptions(), showLineCall: true };
      document.getElementById("callSheetPrintContent").innerHTML = renderCallSheetPrintPage("front", {
        columns: 3, orientClass: "print-portrait", colsClass: "print-cs-cols-3", printOptions: options,
        printJob: { columns: 3, callLayout: "wrap" },
      });
      document.getElementById("callSheetPrint").classList.remove("hidden");
      document.body.dataset.printMode = "callsheet";
    });
    await page.emulateMedia({ media: "print" });
    const geometry = await page.evaluate(() => {
      const text = [...document.querySelectorAll("#callSheetPrintContent .print-play-text")].find((item) => item.textContent.includes("exceptionally long"));
      const range = document.createRange();
      range.selectNodeContents(text.firstChild);
      const lines = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => rect.left);
      return {
        lines, fontSize: parseFloat(getComputedStyle(text).fontSize),
        lineFont: parseFloat(getComputedStyle(text.querySelector(".cs-line-call")).fontSize),
        clientWidth: text.clientWidth, scrollWidth: text.scrollWidth,
      };
    });
    expect(geometry.lines.length).toBeGreaterThan(1);
    expect(geometry.lines[1] - geometry.lines[0]).toBeGreaterThan(geometry.fontSize * 0.8);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
    expect(geometry.lineFont / geometry.fontSize).toBeCloseTo(0.76, 2);
  } finally {
    await browser.close();
  }
});

test("a print failure after preparation restores the sheet and reports the error", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    window.print = () => { throw new Error("Print unavailable"); };
    _csRunPrint({ pages: "front" });
  });
  await expect(page.locator(".toast")).toContainText("Error printing call sheet");
  await expect(page.locator("#callSheetPrint")).toHaveClass(/hidden/);
  expect(await page.evaluate(() => document.body.dataset.printMode)).toBeUndefined();
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.testPrintPages = String(document.querySelectorAll("#callSheetPrintContent .cs-print-page").length);
      window.dispatchEvent(new Event("afterprint"));
    };
    _csRunPrint({ pages: "both" });
  });
  await expect(page.locator("body")).toHaveAttribute("data-test-print-pages", "2");
  await expect(page.locator("#callSheetPrint")).toHaveClass(/hidden/);
  expect(await page.evaluate(() => document.body.dataset.printMode)).toBeUndefined();
});

test("printing from preview keeps the chosen paper, side, and columns", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    window.print = () => {
      const printed = document.querySelector("#callSheetPrintContent .cs-print-page");
      const style = document.getElementById("appPrintStyle");
      document.body.dataset.testPrintJob = JSON.stringify({
        paper: style.sheet.cssRules[0].cssRules[0].style.getPropertyValue("size"),
        page: printed.dataset.csPrintPage,
        columns: printed.classList.contains("print-cs-cols-2"),
      });
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  for (const [paperSize, orientation, dimensions] of [
    ["legal", "landscape", "legal landscape"],
    ["tabloid", "portrait", "11in 17in"],
    ["tabloid", "landscape", "17in 11in"],
  ]) {
    await page.evaluate(({ paperSize, orientation }) => {
      delete document.body.dataset.testPrintJob;
      openCallSheetPrintPreview({ paperSize, orientation, pages: "back", columns: 2 });
    }, { paperSize, orientation });
    await page.locator('.cs-print-preview-overlay [data-cs-preview-action="print"]').click();
    await expect(page.locator("body")).toHaveAttribute("data-test-print-job", JSON.stringify({
      paper: dimensions,
      page: "back",
      columns: true,
    }));
    await expect(page.locator(".cs-print-preview-overlay")).toHaveCount(0);
  }
});

test("Index Card preview preserves manual duplex and prints separate sides", async ({ page }) => {
  await goToTab(page, "callsheet");
  await stubIndexCardPrint(page);
  await page.evaluate(() => {
    callSheetSettings.indexCards = [_csNewCard("First"), _csNewCard("Second")];
    _csIndexCardId = callSheetSettings.indexCards[0].id;
    openCallSheetIndexCardPrintPreview({ cards: "all", sides: "both", copies: 1, delivery: "manual" });
  });
  await page.locator('.cs-index-print-preview-overlay [data-index-preview="print"]').click();
  const frontFrame = await waitForIndexCardPrint(page);
  const printSides = (frame) => frame.contentFrame().locator(".cs-index-print-root .cs-index-print-page")
    .evaluateAll((faces) => faces.map((face) => face.dataset.cardSide));
  const prompt = page.locator(".cs-index-manual-duplex-overlay");
  expect(await printSides(frontFrame)).toEqual(["front", "front"]);
  await expect(prompt).toHaveCount(0);
  await finishIndexCardPrint(frontFrame);
  await expect(prompt).toBeVisible();
  await prompt.locator('[data-index-manual-duplex="backs"]').click();
  const backFrame = await waitForIndexCardPrint(page);
  expect(await printSides(backFrame)).toEqual(["back", "back"]);
  await finishIndexCardPrint(backFrame);
  await expect(prompt).toHaveCount(0);
});

test("failed Index Card front printing does not prompt for backs", async ({ page }) => {
  await goToTab(page, "callsheet");
  await stubIndexCardPrint(page, true);
  await page.evaluate(() => {
    callSheetSettings.indexCards = [_csNewCard("First")];
    _csIndexStartManualDuplex({ cards: "all", sides: "both", copies: 1, delivery: "manual" });
  });
  await expect(page.locator(".toast").last()).toContainText("Could not open the print dialog");
  await expect(page.locator(".cs-index-manual-duplex-overlay")).toHaveCount(0);
  await expect(page.locator("iframe.isolated-print-frame")).toHaveCount(0);
});

test("an undetected front print completion warns instead of prompting for backs", async ({ page }) => {
  await goToTab(page, "callsheet");
  await stubIndexCardPrint(page);
  await page.evaluate(() => {
    callSheetSettings.indexCards = [_csNewCard("First")];
    const originalTimeout = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 60000) {
        window.__testIndexPrintTimeout = callback;
        return originalTimeout(() => {}, delay);
      }
      return originalTimeout(callback, delay, ...args);
    };
    try {
      _csIndexStartManualDuplex({ cards: "all", sides: "both", copies: 1, delivery: "manual" });
    } finally {
      window.setTimeout = originalTimeout;
    }
  });
  const frame = await waitForIndexCardPrint(page);
  await page.evaluate(() => window.__testIndexPrintTimeout());
  await expect(page.locator(".toast").last()).toContainText("Could not detect the end");
  await expect(page.locator(".cs-index-manual-duplex-overlay")).toHaveCount(0);
  await expect(frame).toHaveCount(0);
});

test("tempo colors match between print preview and printed output when no cell color is set", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const options = { ...getCallSheetDisplayOptions(), highlightHuddle: true, highlightCandy: true };
    const host = document.createElement("div");
    host.className = "cs-print-preview-pages";
    host.id = "testTempoPreview";
    host.innerHTML = [
      renderPrintPlay({ play: "A", tempo: "huddle" }, options, {}),
      renderPrintPlay({ play: "B", tempo: "candy" }, options, {}),
    ].join("");
    document.body.appendChild(host);
  });
  const colors = () => page.locator("#testTempoPreview .print-play").evaluateAll((elements) =>
    elements.map((element) => getComputedStyle(element).backgroundColor),
  );
  const preview = await colors();
  await page.emulateMedia({ media: "print" });
  expect(await colors()).toEqual(preview);
  expect(preview.every((color) => color !== "rgba(0, 0, 0, 0)")).toBe(true);
});

test("cell text color applies to one-word and line-call text across views", async ({ page }) => {
  await goToTab(page, "callsheet");
  const colors = await page.evaluate(() => {
    const options = { ...getCallSheetDisplayOptions(), showLineCall: true };
    const play = {
      play: "Power", oneWord: "GO", lineCall: "Mike", cellTextColor: CS_COLORS.red,
      cellUseOneWord: true,
    };
    callSheet["2nd-medium"].left = [play];
    const host = document.createElement("div");
    const colorsFor = (markup, selector) => {
      host.innerHTML = markup;
      return [...host.querySelectorAll(selector)].map((element) => getComputedStyle(element).color);
    };
    document.body.appendChild(host);
    const grid = colorsFor(renderCallSheetPlay(play, "2nd-medium", "left", 0, {}, options), ".cs-one-word-call, .cs-one-word-full-call");
    const print = colorsFor(renderPrintPlay(play, options, {}), ".cs-one-word-call, .cs-one-word-full-call");
    const card = colorsFor(_csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false), ".cs-one-word-call, .cs-one-word-full-call");
    delete play.cellUseOneWord;
    const line = colorsFor(renderCallSheetPlay(play, "2nd-medium", "left", 0, {}, options), ".cs-line-call");
    host.remove();
    return { grid, print, card, line };
  });
  expect(colors).toEqual({
    grid: ["rgb(220, 53, 69)", "rgb(220, 53, 69)"],
    print: ["rgb(220, 53, 69)", "rgb(220, 53, 69)"],
    card: ["rgb(220, 53, 69)", "rgb(220, 53, 69)"],
    line: ["rgb(220, 53, 69)"],
  });
});

test("cell bold applies to one-word text across views", async ({ page }) => {
  await goToTab(page, "callsheet");
  const weights = await page.evaluate(() => {
    const options = getCallSheetDisplayOptions();
    const play = { play: "Power", oneWord: "GO", cellBold: true, cellUseOneWord: true };
    callSheet["2nd-medium"].left = [play];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const weightsFor = (markup) => {
      host.innerHTML = markup;
      return [...host.querySelectorAll(".cs-one-word-call, .cs-one-word-full-call")]
        .map((element) => getComputedStyle(element).fontWeight);
    };
    const grid = weightsFor(renderCallSheetPlay(play, "2nd-medium", "left", 0, {}, options));
    const print = weightsFor(renderPrintPlay(play, options, {}));
    const card = weightsFor(_csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false));
    delete play.cellBold;
    const defaults = weightsFor(renderCallSheetPlay(play, "2nd-medium", "left", 0, {}, options));
    host.remove();
    return { grid, print, card, defaults };
  });
  expect(weights).toEqual({
    grid: ["800", "800"], print: ["800", "800"], card: ["800", "800"],
    defaults: ["700", "600"],
  });
});

test("cell formatting menu keeps its scroll position and keyboard focus after a change", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ formation: "Trips", play: "Power" }];
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const control = menu.locator('[data-action="fontSize"][title="XL"]');
  await expect(menu).toBeVisible();
  await control.focus();
  const before = await menu.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(control).toBeFocused();
  expect(await menu.evaluate((element) => element.scrollTop)).toBeGreaterThanOrEqual(before - 2);
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellFontSize)).toBe("14px");
});

test("editing another cell setting preserves an unsaved note until it is saved or cleared", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "note-draft", play: "Power" }];
    saveCallSheet();
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const note = menu.locator("#csCellNote");
  await note.fill("Only from left hash");
  await menu.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(note).toHaveValue("Only from left hash");
  await note.press("Enter");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellNote)).toBe("Only from left hash");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(() => showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0));
  await expect(note).toHaveValue("Only from left hash");
  await note.fill("Unsaved replacement");
  await menu.locator('[data-action="clearFormat"]').click();
  await expect(note).toHaveValue("");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellNote)).toBeUndefined();
});

test("changing approved personnel keeps the cell note draft and persists both choices", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const source = {
      id: "note-personnel", personnel: "11", formation: "Trips", play: "Power",
      personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Heavy" } }],
    };
    plays = [source];
    invalidatePlaybookRuntimeIndex();
    callSheet["2nd-medium"].left = [{ ...source }];
    saveCallSheet();
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const note = menu.locator("#csCellNote");
  const variant = menu.locator("#csPersonnelVariant");
  const noteText = "Only from left hash";
  await note.fill(noteText);
  await variant.focus();
  await variant.evaluate((element) => {
    const runFrame = window.requestAnimationFrame;
    const pending = [];
    // Keep the next paint pending as it can be on a busy browser after a change.
    element.addEventListener("change", () => {
      window.requestAnimationFrame = (callback) => {
        pending.push(callback);
        return 0;
      };
      queueMicrotask(() => { window.requestAnimationFrame = runFrame; });
    }, { capture: true, once: true });
    window.flushCallSheetFormatterFrames = () => pending.splice(0).forEach((callback) => runFrame.call(window, callback));
  });
  await variant.selectOption("heavy");
  await expect.soft(menu).toBeVisible({ timeout: 1500 });
  await expect.soft(variant).toBeFocused({ timeout: 1500 });
  await expect(note).toHaveValue(noteText);
  await expect(variant).toHaveValue("heavy");
  await note.press("Enter", { timeout: 2500 });
  expect.soft(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellNote)).toBe(noteText);
  await page.evaluate(() => window.flushCallSheetFormatterFrames());
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => {
    const play = callSheet["2nd-medium"].left[0];
    return { variant: play.personnelVariantId, note: play.cellNote };
  })).toEqual({ variant: "heavy", note: noteText });
});

test("cell actions that close the formatter require an unsaved note to be saved first", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "Power" }];
    saveCallSheet();
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const note = menu.locator("#csCellNote");
  await note.fill("One sided");
  await menu.locator('[data-action="editFormationTags"]').click();
  await expect(note).toHaveValue("One sided");
  await expect(page.locator(".custom-tag-editor-modal")).toHaveCount(0);
  await menu.locator('[data-action="editBackTags"]').click();
  await expect(note).toHaveValue("One sided");
  await expect(page.locator(".custom-tag-editor-modal")).toHaveCount(0);
  await menu.locator('[data-action="swap"]').click();
  await expect(note).toHaveValue("One sided");
  await menu.locator('[data-action="copy"][data-cat="3rd-medium"]').click();
  await expect(note).toHaveValue("One sided");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.length)).toBe(1);
  expect(await page.evaluate(() => callSheet["3rd-medium"]?.left.length || 0)).toBe(0);
  await note.press("Enter");
  await menu.locator('[data-action="copy"][data-cat="3rd-medium"]').click();
  expect(await page.evaluate(() => callSheet["3rd-medium"].left[0].cellNote)).toBe("One sided");
  await page.evaluate(() => showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0));
  await menu.locator('[data-action="editBackTags"]').click();
  await expect(page.locator(".custom-tag-editor-modal")).toBeVisible();
  await page.locator(".custom-tag-editor-modal .custom-modal-cancel").click();
  await page.evaluate(() => showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0));
  await note.fill("");
  await menu.locator('[data-action="swap"]').click();
  await expect(note).toHaveValue("");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.length)).toBe(1);
  await note.press("Enter");
  await menu.locator('[data-action="swap"]').click();
  expect(await page.evaluate(() => callSheet["2nd-medium"].right[0].cellNote)).toBeUndefined();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].right[0].cellNote)).toBeUndefined();
});

test("dismissing or replacing a cell formatter protects a changed note", async ({ page }, testInfo) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { play: "Power", cellNote: "Saved note" },
      { play: "Counter" },
    ];
    saveCallSheet();
    const outside = document.createElement("button");
    outside.id = "testOutsideCellMenu";
    outside.textContent = "Outside";
    outside.style.cssText = "position:fixed;top:0;left:0;z-index:1000000";
    outside.addEventListener("click", () => { document.body.dataset.testOutsideClicked = "yes"; });
    document.body.appendChild(outside);
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const note = menu.locator("#csCellNote");
  await note.fill("Changed draft");
  await menu.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(note).toHaveValue("Changed draft");
  await note.press("Escape");
  await expect(note).toBeFocused();
  await expect(note).toHaveValue("Changed draft");
  await expect(page.locator(".toast")).toContainText("Save or discard the cell note before continuing.");
  expect(await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return hasUnsavedCallSheetNoteDraft() && event.defaultPrevented;
  })).toBe(true);
  const clickOutside = async () => {
    const outside = page.locator("#testOutsideCellMenu");
    if (testInfo.project.use.hasTouch) {
      const box = await outside.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await outside.click();
    }
  };
  await clickOutside();
  await expect(note).toHaveValue("Changed draft");
  expect(await page.locator("body").getAttribute("data-test-outside-clicked")).toBeNull();
  await page.evaluate(() => {
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 1);
  });
  await expect(note).toHaveValue("Changed draft");
  await menu.getByRole("button", { name: "Discard cell note changes" }).click();
  await expect(note).toHaveValue("Saved note");
  expect(await page.evaluate(() => hasUnsavedCallSheetNoteDraft())).toBe(false);
  await clickOutside();
  await expect(menu).toHaveCount(0);
  expect(await page.locator("body").getAttribute("data-test-outside-clicked")).toBe("yes");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellNote)).toBe("Saved note");
});

test("cell formatting controls have usable touch targets", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.use.hasTouch, "Touch-device layout.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "Power" }];
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const targets = await page.locator('.cs-context-menu [data-action="cellBg"], .cs-context-menu [data-action="toggleStyle"], .cs-context-menu [data-action="fontSize"], .cs-context-menu .cs-ctx-note-input, .cs-context-menu .cs-ctx-note-save, .cs-context-menu .cs-ctx-note-clear, .cs-context-menu .cs-ctx-item, .cs-context-menu .cs-ctx-cat-btn').evaluateAll((buttons) =>
    buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })),
  );
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) {
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
  }
  const menu = page.locator(".cs-context-menu");
  const size = menu.getByRole("button", { name: "Font size: XL" });
  await size.scrollIntoViewIfNeeded();
  const before = await menu.evaluate((element) => element.scrollTop);
  const box = await size.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(size).toHaveAttribute("aria-pressed", "true");
  expect(await menu.evaluate((element) => element.scrollTop)).toBeGreaterThanOrEqual(before - 2);
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellFontSize)).toBe("14px");
  await menu.locator("#csCellNote").fill("Left hash only");
  const save = menu.getByRole("button", { name: "Save cell note" });
  await save.scrollIntoViewIfNeeded();
  const saveBox = await save.boundingBox();
  await page.touchscreen.tap(saveBox.x + saveBox.width / 2, saveBox.y + saveBox.height / 2);
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellNote)).toBe("Left hash only");
  const copy = menu.locator('[data-action="copy"][data-cat="3rd-medium"]');
  await copy.scrollIntoViewIfNeeded();
  const copyBox = await copy.boundingBox();
  await page.touchscreen.tap(copyBox.x + copyBox.width / 2, copyBox.y + copyBox.height / 2);
  expect(await page.evaluate(() => callSheet["3rd-medium"].left[0].cellNote)).toBe("Left hash only");
});

test("cell formatting controls expose their names and selected states", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "Power" }];
    showPlayContextMenu({ preventDefault() {}, clientX: 120, clientY: 100 }, "2nd-medium", "left", 0);
  });
  const menu = page.locator(".cs-context-menu");
  const textRed = menu.getByRole("button", { name: "Text color: Red" });
  const bold = menu.getByRole("button", { name: "Bold", exact: true });
  const hideFormation = menu.getByRole("button", { name: "Hide formation", exact: true });
  await expect(textRed).toHaveAttribute("aria-pressed", "false");
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await textRed.click();
  await bold.click();
  await hideFormation.click();
  await expect(textRed).toHaveAttribute("aria-pressed", "true");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(hideFormation).toHaveAttribute("aria-pressed", "true");
});

test("index card cell actions use the source category page and reject layout rows", async ({ page }) => {
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => {
    callSheet["base-run"].left = [{ play: "Power" }, { _divider: true, label: "Section" }, { _blank: true }];
    callSheetSettings.currentPage = "index";
    showPlayContextMenu({ preventDefault() {}, clientX: 100, clientY: 100 }, "base-run", "left", 0);
    const categories = [...document.querySelectorAll('.cs-context-menu [data-action="copy"]')].map((button) => button.dataset.cat);
    document.querySelector(".cs-context-menu")?.remove();
    showPlayContextMenu({ preventDefault() {}, clientX: 100, clientY: 100 }, "base-run", "left", 1);
    const dividerMenu = Boolean(document.querySelector(".cs-context-menu"));
    document.querySelector(".cs-context-menu")?.remove();
    showPlayContextMenu({ preventDefault() {}, clientX: 100, clientY: 100 }, "base-run", "left", 2);
    return { categories, dividerMenu, blankMenu: Boolean(document.querySelector(".cs-context-menu")) };
  });
  expect(result.categories).toContain("base-pass");
  expect(result.categories).not.toContain("2nd-medium");
  expect(result.dividerMenu).toBe(false);
  expect(result.blankMenu).toBe(false);
});

test("editing a cell from an Index Card updates and copies the live call", async ({ page }, testInfo) => {
  test.skip(testInfo.project.use.hasTouch, "Desktop Index Card action controls.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["base-run"].left = [{ id: "index-format", formation: "Trips", play: "Power" }];
    callSheetSettings.indexCards = [{
      id: "format-card", name: "Format", front: [{ id: "runs", categoryId: "base-run", label: "Runs", hash: "left" }], back: [],
    }];
    saveCallSheet();
    switchCallSheetPage("back");
    switchCallSheetPage("index");
  });
  const indexRow = page.locator(".cs-index-card--editor .cs-index-play").first();
  await indexRow.hover();
  await indexRow.locator('[data-action="openCallSheetIndexPlayMenu"]').click();
  await page.locator('.cs-context-menu [data-action="cellTextColor"][title="Red"]').click();
  await expect(indexRow.locator(".cs-index-play-text")).toHaveCSS("color", "rgb(220, 53, 69)");
  await page.locator('.cs-context-menu [data-action="copy"][data-cat="base-pass"]').click();
  const copies = await page.evaluate(() => ({
    original: callSheet["base-run"].left[0],
    copied: callSheet["base-pass"].left[0],
  }));
  expect(copies.original).toMatchObject({ play: "Power", cellTextColor: "#dc3545" });
  expect(copies.copied).toMatchObject({ play: "Power", cellTextColor: "#dc3545" });
  await page.locator("#callsheetFullSheetBtn").click();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["base-pass"].left[0])).toMatchObject({ play: "Power", cellTextColor: "#dc3545" });
});

test("view switching preserves the working sheet and template loads require confirmation", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "keep", play: "Keep me" }];
    saveCallSheet();
    switchCallSheetPage("back");
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  await expect(page.locator("#callsheetFullSheetBtn")).toHaveAttribute("aria-pressed", "false");
  await page.locator(".cs-template-open-btn").click();
  await expect(page.locator("#csTemplateOverlay")).toBeVisible();
  await expect(page.locator("#csTemplateOverlay")).toContainText("Save Current Call Sheet");
  await page.evaluate(() => { window.showConfirm = async () => false; });
  await page.locator('#csTemplateOverlay [data-action="loadBuiltInCallSheetTemplate"]').first().click();
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].play)).toBe("Keep me");
  await page.locator("#csTemplateOverlay [data-action='closeTemplateModal']").first().click();
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].play)).toBe("Keep me");
});

test("grid spacers can be dragged and persist in the chosen position", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Desktop native drag regression.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "First" }, { play: "Second" }];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const category = page.locator('.callsheet-category[data-category="2nd-medium"]');
  await category.locator('[data-action="addCsBlankRow"][data-arg="2nd-medium:left"]').click();
  await category.locator(".cs-blank-row").click({ button: "right" });
  await expect(page.locator(".cs-context-menu")).toHaveCount(0);
  await category.locator(".cs-blank-row").dragTo(category.locator('.callsheet-play[data-hash="left"]').first(), { targetPosition: { x: 5, y: 1 } });
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row.play))).toEqual(["blank", "First", "Second"]);
  await page.evaluate(() => {
    callSheet["2nd-medium"].left.push({ _divider: true, label: "Section" });
    saveCallSheet();
    renderCallSheet();
  });
  await category.locator(".cs-divider-row").dragTo(category.locator('.callsheet-play[data-hash="left"]').first(), { targetPosition: { x: 5, y: 1 } });
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row._divider ? "divider" : row.play))).toEqual(["blank", "divider", "First", "Second"]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row._divider ? "divider" : row.play))).toEqual(["blank", "divider", "First", "Second"]);
  await category.locator(".cs-blank-row").dragTo(category.locator(".hash-column.right .cs-alignment-placeholder").first());
  expect(await page.evaluate(() => callSheet["2nd-medium"].right.map((row) => Boolean(row._blank)))).toEqual([true]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].right.map((row) => Boolean(row._blank)))).toEqual([true]);
});

test("hash rows and blank spacers stay aligned when the opposite call is taller", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "ipad-portrait"].includes(testInfo.project.name), "Full Sheet grid geometry.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { formation: "Trips", play: "Very Long Directional Call With Many Words And Tags", cellFontSize: "14px" },
      { _blank: true },
      { play: "Left Next" },
      { play: "Left Only" },
    ];
    callSheet["2nd-medium"].right = [
      { _blank: true },
      { formation: "Doubles", play: "A Different Very Long Call In The Opposite Direction", cellFontSize: "14px" },
      { play: "Right Next" },
    ];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const category = page.locator('.callsheet-category[data-category="2nd-medium"]');
  const leftHash = category.getByRole("group", { name: "Left Hash", exact: true });
  const rightHash = category.getByRole("group", { name: "Right Hash", exact: true });
  await expect(leftHash.getByRole("button", { name: "Add play to left hash" })).toBeVisible();
  await expect(rightHash.getByRole("button", { name: "Add play to right hash" })).toBeVisible();
  await expect(leftHash.getByRole("group", { name: "Left Next", exact: true })).toBeVisible();
  await expect(rightHash.getByRole("group", { name: "Right Next", exact: true })).toBeVisible();
  const geometry = async () => category.evaluate((element) => {
    const left = element.querySelectorAll(".hash-column.left > .callsheet-play, .hash-column.left > .cs-blank-row");
    const right = element.querySelectorAll(".hash-column.right > .callsheet-play, .hash-column.right > .cs-blank-row");
    return [0, 1, 2].map((index) => ({
      leftTop: left[index].getBoundingClientRect().top,
      rightTop: right[index].getBoundingClientRect().top,
      leftHeight: left[index].getBoundingClientRect().height,
      rightHeight: right[index].getBoundingClientRect().height,
    }));
  });
  const assertAligned = (rows) => rows.forEach((row) => {
    expect(Math.abs(row.leftTop - row.rightTop)).toBeLessThan(1);
    expect(Math.abs(row.leftHeight - row.rightHeight)).toBeLessThan(1);
  });
  assertAligned(await geometry());
  const footerGeometry = await category.evaluate((element) => {
    const left = element.querySelector(".hash-column.left .cs-col-footer").getBoundingClientRect();
    const right = element.querySelector(".hash-column.right .cs-col-footer").getBoundingClientRect();
    return Math.abs(left.top - right.top);
  });
  expect(footerGeometry).toBeLessThan(1);
  const printGeometry = async (preview) => page.evaluate((isPreview) => {
    const cat = getCallSheetCategoriesForPage("front").find((item) => item.id === "2nd-medium");
    const host = document.createElement("div");
    host.className = isPreview ? "cs-print-preview-pages" : "callsheet-print";
    host.style.width = "220px";
    host.innerHTML = renderPrintCategory(cat, callSheet[cat.id], getCallSheetDisplayOptions(), {});
    document.body.appendChild(host);
    const cols = host.querySelectorAll(".print-hash-column");
    const result = [0, 1, 2].map((index) => {
      const left = cols[0].children[index].getBoundingClientRect();
      const right = cols[1].children[index].getBoundingClientRect();
      return { leftTop: left.top, rightTop: right.top, leftHeight: left.height, rightHeight: right.height };
    });
    host.remove();
    return result;
  }, preview);
  assertAligned(await printGeometry(true));
  await page.emulateMedia({ media: "print" });
  assertAligned(await printGeometry(false));
  await page.emulateMedia({ media: "screen" });
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  assertAligned(await geometry());
  await page.evaluate(() => toggleCallSheetCategoryColumns("2nd-medium"));
  await expect(category).toHaveClass(/cs-single-column/);
  const sequence = category.getByRole("group", { name: "Scripted Calls", exact: true });
  await expect(sequence.getByRole("group", { name: "Left Hash", exact: true })).toBeVisible();
  await expect(sequence.getByRole("group", { name: "Right Hash", exact: true })).toBeVisible();
  await expect(category.locator(".cs-alignment-placeholder")).toHaveCount(0);
  const singlePrint = await page.evaluate(() => {
    const cat = getCallSheetCategoriesForPage("front").find((item) => item.id === "2nd-medium");
    const host = document.createElement("div");
    host.innerHTML = renderPrintCategory(cat, callSheet[cat.id], getCallSheetDisplayOptions(), {});
    return { columns: host.querySelectorAll(".print-hash-column").length, placeholders: host.querySelectorAll(".cs-alignment-placeholder").length };
  });
  expect(singlePrint).toEqual({ columns: 1, placeholders: 0 });
});

test("iPad move controls position a spacer beside a one-sided call", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "ipad-portrait", "Requires iPad touch controls.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "One sided" }, { play: "Left paired" }];
    callSheet["2nd-medium"].right = [{ play: "Right paired" }, { _blank: true }];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const spacer = page.locator('.hash-column.right .cs-blank-row[data-category="2nd-medium"]');
  await spacer.evaluate((element) => scrollElementWithinPanel(element, { block: "center", behavior: "auto" }));
  const moveUp = spacer.locator('[data-action="moveCallSheetPlay"][data-arg$="|-1"]');
  const box = await moveUp.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  expect(await page.evaluate(() => callSheet["2nd-medium"].right.map((row) => row._blank ? "blank" : row.play))).toEqual(["blank", "Right paired"]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].right.map((row) => row._blank ? "blank" : row.play))).toEqual(["blank", "Right paired"]);
});

test("Index Card blank rows remain blank and distinct in print", async ({ page }) => {
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "First" }, { play: "First" }, { _blank: true }, { _blank: true }, { play: "Second" }];
    const bucket = {
      id: "bucket", label: "Situations", categoryId: "2nd-medium", hash: "left",
      manualRows: [{ id: "manual", kind: "writein", label: "" }],
    };
    const host = document.createElement("div");
    host.innerHTML = _csIndexBucketMarkup(bucket, false);
    const rows = Array.from(host.querySelectorAll("ol > li")).map((item) => item.textContent.trim());
    return { rows, count: host.querySelector(".cs-index-bucket-count").textContent };
  });
  expect(result.rows).toEqual(["First", "", "", "Second", ""]);
  expect(result.count).toBe("2");
  const scopedRows = await page.evaluate(() => {
    const bucket = { categoryId: "2nd-medium", hash: "left" };
    bucket.playKeys = _csIndexPlayKeys(bucket);
    return { keys: bucket.playKeys.length, rows: _csBucketRows(bucket).map((row) => row.play._blank ? "blank" : row.play.play) };
  });
  expect(scopedRows).toEqual({ keys: 2, rows: ["First", "blank", "blank", "Second"] });
});

test("Game week packet preview fits the viewport and leaves the live print root alone", async ({ page }, info) => {
  await page.evaluate(() => printFullGamePlan("preview"));
  const viewer = page.locator("#scriptPrintPreviewOverlay");
  await expect(viewer.locator("#ppPrintBtn")).toBeVisible();
  const paper = viewer.locator("iframe").contentFrame();
  await expect(paper.locator(".gp-print-header h1")).toBeVisible();
  await viewer.getByLabel("Paper size").selectOption("tabloid");
  await expect(paper.locator(".gp-print-header h1")).toBeVisible();
  await expect.poll(() => viewer.locator(".print-preview-content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await expect.poll(() => paper.locator(".gp-print-header").evaluate(el => el.offsetWidth)).toBeGreaterThan(940);
  await page.screenshot({ path: info.outputPath("week-preview.png") });
  await viewer.locator("#ppCancelBtn").click();
  await expect(viewer).toHaveCount(0);
  await expect(page.locator("#callSheetPrint")).toHaveClass(/hidden/);
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", /.+/);
});

test("Long wrapped Call Sheet previews keep every row at the selected width through zoom", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = Array.from({ length: 115 }, (_, n) => ({
      id: "print-test-" + n, type: "Run", formation: "Trips", play: "Counter motion long assignment wrap test " + n,
    }));
    openCallSheetPrintPreview({ smartFit: false, orientation: "portrait", paperSize: "legal",
      pages: "front", columns: 3, margin: "wide", callLayout: "wrap" });
  });
  const overlay = page.locator(".cs-print-preview-overlay");
  const viewport = overlay.locator(".cs-print-preview-pages");
  const sheet = viewport.locator(".cs-print-page").first();
  await expect(overlay).toContainText("Continuous preview");
  await expect(sheet).toContainText("114");
  for (const value of ["fit", "large", "actual", "fit"]) {
    await overlay.getByLabel("Preview zoom").selectOption(value);
    await expect.poll(() => sheet.evaluate((el, zoom) => {
      const bounds = el.getBoundingClientRect();
      const stage = el.parentElement.getBoundingClientRect();
      const last = [...el.querySelectorAll(".print-play")].find(row => row.textContent.includes("114"));
      const expected = zoom === "fit" ? stage.width : zoom === "large" ? 1224 : 816;
      return el.offsetWidth === 816 && el.offsetHeight > 1344 &&
        Math.abs(bounds.width - expected) < 2 && last.getBoundingClientRect().bottom <= stage.bottom + 1;
    }, value)).toBe(true);
  }
  await viewport.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.screenshot({ path: info.outputPath("wrapped-last-row.png") });
  await overlay.locator('[data-cs-preview-action="close"]').click();
  await expect(overlay).toHaveCount(0);
});

test("Call Sheet zoom stays on the chosen side and card actions survive a landscape phone", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => openCallSheetPrintPreview({ pages: "all", paperSize: "legal", orientation: "portrait" }));
  const modal = page.locator(".cs-print-preview-overlay");
  const back = modal.locator('[data-cs-print-page="back"]');
  await modal.getByLabel("Jump to page").selectOption("1");
  await expect(back).toBeInViewport();
  await modal.getByLabel("Preview zoom").selectOption("large");
  await expect.poll(() => back.evaluate(el => {
    const rect = el.getBoundingClientRect();
    // Allow for rounding at the small fit scale before zooming to 150%.
    const inset = rect.top - el.closest(".cs-print-preview-pages").getBoundingClientRect().top;
    return { width: Math.round(rect.width), topVisible: inset >= 0 && inset <= 18 };
  })).toEqual({ width: 1224, topVisible: true });
  await modal.locator('[data-cs-preview-action="close"]').click();
  await page.evaluate(() => {
    callSheetSettings.indexCards = [_csNewCard("Offense"), _csNewCard("Specials")];
    openCallSheetIndexCardPrintPreview({ cards: "all", sides: "both", delivery: "manual" });
  });
  const viewer = page.locator(".cs-index-print-preview-overlay");
  await expect(viewer.getByLabel("Jump to page")).toBeVisible();
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(viewer.locator('[data-index-preview="print"]')).toBeInViewport({ ratio: 0.999 });
  await expect.poll(() => viewer.locator(".cs-index-print-preview-pages").evaluate(el => el.clientHeight)).toBeGreaterThan(95);
  await viewer.getByLabel("Jump to page").selectOption("3");
  await expect(viewer.locator(".cs-index-print-page").last()).toBeInViewport();
  await page.screenshot({ path: info.outputPath("landscape-card-proof.png") });
  await viewer.locator('[data-index-preview="back"]').click();
  await expect(viewer).toHaveCount(0);
});
