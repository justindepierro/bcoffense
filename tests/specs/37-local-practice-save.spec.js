const { test, expect } = require("@playwright/test");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createServer } = require("node:net");
const path = require("node:path");

test("local practice imports, saves a play, and retains a call sheet after reload", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Local desktop practice workflow.");
  test.setTimeout(90_000);
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));

  const server = spawn(process.execPath, [
    path.join(__dirname, "../../scripts/e2e-local-server.mjs"),
    "--practice-workspace",
    `--port=${port}`,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await Promise.race([
      once(server.stdout, "data"),
      once(server, "error").then(([error]) => { throw error; }),
      once(server, "exit").then(([code]) => { throw new Error(`Practice server exited: ${code}`); }),
    ]);
    const base = `http://127.0.0.1:${port}`;
    const login = await page.context().request.post(`${base}/auth/login`, {
      data: { username: "admin", password: "practice" },
    });
    expect(login.ok()).toBe(true);
    await page.goto(base);
    await page.waitForFunction(() => window.getCurrentAuthUser?.()?.role === "admin" &&
      document.body.classList.contains("app-ready"), null, { timeout: 30_000 });
    await page.locator("#csvFile").setInputFiles(path.join(__dirname, "../fixtures/local-practice-playbook.csv"));
    await page.getByRole("dialog", { name: "Confirm CSV Import" }).getByRole("button", { name: "Import 4 Plays" }).click();
    await page.getByRole("tab", { name: /Playbook/ }).click();
    await expect(page.locator("#playbookTable")).toContainText("Inside Zone");

    await page.getByRole("button", { name: "Add a new play to the playbook" }).click();
    const editor = page.getByRole("dialog", { name: "Edit Play" });
    await editor.getByLabel("Play Type").selectOption({ label: "Run" });
    await editor.getByLabel("Formation", { exact: true }).fill("Practice");
    await editor.getByLabel("Play Name").fill("Test Sweep");
    await editor.getByRole("button", { name: "💾 Save", exact: true }).click();
    await expect(page.locator("#playbookTable")).toContainText("Test Sweep");

    await page.getByRole("tab", { name: /Call Sheet/ }).click();
    await page.locator('[data-action="openCallSheetPlayPicker"][data-cat="2nd-medium"][data-hash="left"]').click();
    await page.getByRole("dialog", { name: "Add Play to Call Sheet" })
      .getByRole("button", { name: /Practice Test Sweep/ }).click();
    await expect.poll(() => page.evaluate(() =>
      JSON.stringify(storageManager.get(STORAGE_KEYS.CALL_SHEET, null)).includes("Test Sweep")
    )).toBe(true);

    await page.reload();
    await page.waitForFunction(() => window.getCurrentAuthUser?.()?.role === "admin" &&
      document.body.classList.contains("app-ready"), null, { timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => callSheet["2nd-medium"]?.left?.map((play) => play.play)))
      .toEqual(["Test Sweep"]);
    await page.getByRole("tab", { name: /Playbook/ }).click();
    await expect(page.locator("#playbookTable")).toContainText("Test Sweep");
  } finally {
    server.kill("SIGTERM");
    if (server.exitCode === null && server.signalCode === null) await once(server, "exit");
  }
});
