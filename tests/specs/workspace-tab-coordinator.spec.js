const { test, expect } = require("@playwright/test");
const { existsSync, readFileSync } = require("node:fs");
const { createServer, request: httpRequest } = require("node:http");
const path = require("node:path");

const PROTOTYPE_GATE = `<!doctype html><title>Waiting for workspace</title>
  <body><p id="gateStatus" role="status">Waiting for the workspace.</p>
  <script src="/js/workspace-tab-coordinator.js"></script>
  <script>
    window.prototypeState = "waiting";
    window.prototypeLeaseLost = false;
    document.addEventListener("workspace-tab-lease-lost", () => { window.prototypeLeaseLost = true; });
    (async () => {
      try {
        await window.workspaceTabCoordinator.startWorkspaceTabLease();
        window.originalCoordinator = window.workspaceTabCoordinator;
        window.prototypeState = "fetching";
        const response = await fetch("/__test-gate-shell");
        if (!response.ok) throw new Error("Cannot load test shell");
        const html = await response.text();
        await window.workspaceTabCoordinator.startWorkspaceTabLease();
        window.prototypeState = "admitted";
        document.open();
        document.write(html);
        document.close();
      } catch (error) {
        window.prototypeState = "error";
        document.getElementById("gateStatus").textContent =
          error.message + " Close this tab and retry; keep this device's data.";
      }
    })();
  </script></body>`;

const RECOVERY_PROTOTYPE_GATE = `<!doctype html><title>Checking workspace recovery</title>
  <body><p id="gateStatus" role="status">Checking this device.</p>
  <script src="/js/workspace-tab-coordinator.js"></script>
  <script src="/js/workspace-recovery-ledger.js"></script>
  <script>
    window.prototypeState = "checking";
    (async () => {
      try {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        if (await workspaceRecoveryLedger.hasRecoveryRecords()) {
          throw new Error("Recovery records require review.");
        }
        workspaceTabCoordinator.assertWorkspaceMutationReady();
        workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        window.prototypeState = "fetching";
        const response = await fetch("/__test-gate-shell");
        if (!response.ok) throw new Error("Cannot load test shell.");
        const html = await response.text();
        await workspaceTabCoordinator.revalidateWorkspaceTabLease();
        if (await workspaceRecoveryLedger.hasRecoveryRecords()) {
          throw new Error("Recovery records require review.");
        }
        await workspaceTabCoordinator.revalidateWorkspaceTabLease();
        workspaceTabCoordinator.assertWorkspaceMutationReady();
        workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        window.originalCoordinator = workspaceTabCoordinator;
        window.originalRecoveryLedger = workspaceRecoveryLedger;
        window.prototypeState = "admitted";
        document.open();
        document.write(html);
        document.close();
      } catch (error) {
        window.prototypeState = "error";
        document.getElementById("gateStatus").textContent =
          error.message + " Keep this device's data.";
      }
    })();
  </script></body>`;

test.describe("workspace tab coordinator foundation", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Tab coordination tests require the isolated local server.");
  test.use({ serviceWorkers: "block" });

  async function createTab(context) {
    const page = await context.newPage();
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-sync.js" });
    return page;
  }

  async function installPrototypeGate(context, baseURL, handleShell, gate = PROTOTYPE_GATE) {
    const shell = readFileSync(path.join(__dirname, "../../index.html"), "utf8");
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === "/__test-gate-shell") {
        if (handleShell) return handleShell(route, shell);
        return route.fulfill({ contentType: "text/plain", body: shell, headers: { "X-Content-Type-Options": "nosniff" } });
      }
      if (request.isNavigationRequest() && (url.pathname === "/" || url.pathname === "/index.html")) {
        return route.fulfill({
          contentType: "text/html",
          body: gate,
          headers: { "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'" },
        });
      }
      return route.continue();
    });
  }

  test("pre-shell recovery prototype blocks before loading app scripts", async ({ context, baseURL }) => {
    const control = await createTab(context);
    await control.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await control.evaluate(async () => {
      const db = await workspaceRecoveryLedger.open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ key: "blocked-editor-evidence-v1:foreign" });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    });
    await installPrototypeGate(context, baseURL, undefined, RECOVERY_PROTOTYPE_GATE);
    for (const entry of ["/", "/index.html"]) {
      const page = await context.newPage();
      const scripts = [];
      let shellRequested = false;
      page.on("request", (request) => {
        const pathname = new URL(request.url()).pathname;
        if (pathname.startsWith("/js/")) scripts.push(pathname);
        if (pathname === "/__test-gate-shell") shellRequested = true;
      });
      await page.goto(entry, { waitUntil: "commit" });
      await page.waitForFunction(() => window.prototypeState === "error");
      await expect(page.locator("#gateStatus")).toContainText("Recovery records require review");
      expect([...new Set(scripts)].sort()).toEqual(["/js/workspace-recovery-ledger.js", "/js/workspace-tab-coordinator.js"]);
      expect(shellRequested).toBe(false);
      expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
      expect(await control.evaluate(() => workspaceRecoveryLedger.hasRecoveryRecords())).toBe(true);
      await page.close();
    }
  });

  test("pre-shell recovery prototype shares its journal with the admitted app", async ({ context, baseURL }) => {
    await installPrototypeGate(context, baseURL, undefined, RECOVERY_PROTOTYPE_GATE);
    const login = await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
    expect(login.status()).toBe(200);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.body?.classList.contains("app-ready") &&
      window.getCurrentAuthUser?.()?.username === "admin");
    expect(await page.evaluate(async () => ({
      coordinator: window.workspaceTabCoordinator === window.originalCoordinator,
      ledger: window.workspaceRecoveryLedger === window.originalRecoveryLedger,
      connection: await workspaceRecoveryLedger.open() === await _openWorkspaceSyncLedgerDB(),
    }))).toEqual({ coordinator: true, ledger: true, connection: true });
    expect((await page.evaluate(() => window.bcIntegrityCheck())).ok).toBe(true);
    expect(errors).toEqual([]);
  });

  test("pre-shell recovery prototype rechecks records after fetching the app shell", async ({ context, baseURL }) => {
    const control = await createTab(context);
    await control.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    let shellRequested;
    let releaseShell;
    const requested = new Promise((resolve) => { shellRequested = resolve; });
    const release = new Promise((resolve) => { releaseShell = resolve; });
    await installPrototypeGate(context, baseURL, async (route, shell) => {
      shellRequested();
      await release;
      return route.fulfill({ contentType: "text/plain", body: shell });
    }, RECOVERY_PROTOTYPE_GATE);
    const page = await context.newPage();
    const scripts = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith("/js/")) scripts.push(pathname);
    });
    await page.goto("/", { waitUntil: "commit" });
    await requested;
    await control.evaluate(async () => {
      const db = await workspaceRecoveryLedger.open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ key: "season-transition-v1:other-team" });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    });
    releaseShell();
    await page.waitForFunction(() => window.prototypeState === "error");
    await expect(page.locator("#gateStatus")).toContainText("Recovery records require review");
    expect([...new Set(scripts)].sort()).toEqual(["/js/workspace-recovery-ledger.js", "/js/workspace-tab-coordinator.js"]);
    expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    expect(await control.evaluate(() => workspaceRecoveryLedger.hasRecoveryRecords())).toBe(true);
  });

  test("pre-shell recovery prototype fails closed when journal storage is unavailable", async ({ context, baseURL }) => {
    await installPrototypeGate(context, baseURL, undefined, RECOVERY_PROTOTYPE_GATE);
    const page = await context.newPage();
    await page.addInitScript(() => { indexedDB.open = () => { throw new Error("Journal unavailable"); }; });
    let shellRequested = false;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/__test-gate-shell") shellRequested = true;
    });
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => window.prototypeState === "error");
    await expect(page.locator("#gateStatus")).toContainText("Journal unavailable");
    expect(shellRequested).toBe(false);
    expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
  });

  test("pre-shell recovery prototype does not load the app after losing its lease", async ({ context, baseURL }) => {
    let shellRequested;
    let releaseShell;
    const requested = new Promise((resolve) => { shellRequested = resolve; });
    const release = new Promise((resolve) => { releaseShell = resolve; });
    await installPrototypeGate(context, baseURL, async (route, shell) => {
      shellRequested();
      await release;
      return route.fulfill({ contentType: "text/plain", body: shell });
    }, RECOVERY_PROTOTYPE_GATE);
    const page = await context.newPage();
    const scripts = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith("/js/")) scripts.push(pathname);
    });
    await page.goto("/", { waitUntil: "commit" });
    await requested;
    const control = await context.newPage();
    await control.goto("/offline.html");
    await control.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.hasBlockedWorkspaceWrites())).toBe(true);
    releaseShell();
    await page.waitForFunction(() => window.prototypeState === "error");
    await expect(page.locator("#gateStatus")).toContainText("lost its coordination lock");
    expect([...new Set(scripts)].sort()).toEqual(["/js/workspace-recovery-ledger.js", "/js/workspace-tab-coordinator.js"]);
    expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
  });

  test("rejects an incompatible preexisting recovery journal", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/offline.html");
    await page.evaluate(() => { window.workspaceRecoveryLedger = { protocolVersion: 1 }; });
    const error = page.waitForEvent("pageerror");
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    expect((await error).message).toContain("recovery journal version is incompatible");
  });

  test("retains the admitted coordinator across a document rewrite and script reload", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      window.originalCoordinator = window.workspaceTabCoordinator;
      document.open();
      document.write("<!doctype html><title>Rewritten shell</title><body>Shell</body>");
      document.close();
    });
    await first.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await first.addScriptTag({ url: "/js/workspace-sync.js" });
    expect(await first.evaluate(() => window.workspaceTabCoordinator === window.originalCoordinator)).toBe(true);
    expect(await first.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "retained"))).toBe("retained");
    const second = await createTab(context);
    await second.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await first.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => "unexpected");
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
    await first.evaluate(() => {
      window.leaseLostAfterRewrite = 0;
      document.addEventListener("workspace-tab-lease-lost", () => { window.leaseLostAfterRewrite++; });
    });
    await second.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await expect.poll(() => first.evaluate(() => window.leaseLostAfterRewrite)).toBe(1);
    expect(await first.evaluate(async () => {
      try {
        await workspaceSync.startWorkspaceTabLease();
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
  });

  test("does not start a protected operation until all registered writes finish", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      const coordinator = window.workspaceTabCoordinator;
      window.writerA = coordinator.withWorkspaceWriter(() => new Promise((resolve) => { window.finishA = resolve; }));
      window.writerB = coordinator.withWorkspaceWriter(() => new Promise((resolve, reject) => { window.failB = reject; }))
        .catch((error) => error.message);
    });
    const attempt = () => page.evaluate(async () => {
      try {
        await window.workspaceTabCoordinator.withSingleWorkspaceTab(() => { window.protectedRan = true; });
        return "started";
      } catch (error) {
        return { code: error.code, retryable: error.retryable };
      }
    });
    expect(await attempt()).toEqual({ code: "BC_TAB_WRITES_PENDING", retryable: true });
    expect(await page.evaluate(async () => {
      try {
        await workspaceSync.revalidateWorkspaceTabLease();
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
    await page.evaluate(async () => { window.finishA("saved"); await window.writerA; });
    expect(await attempt()).toEqual({ code: "BC_TAB_WRITES_PENDING", retryable: true });
    expect(await page.evaluate(async () => { window.failB(new Error("write failed")); return window.writerB; })).toBe("write failed");
    expect(await attempt()).toBe("started");
    expect(await page.evaluate(() => window.protectedRan)).toBe(true);
  });

  test("does not admit a tab over a write that began before admission", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(() => {
      window.writer = window.workspaceTabCoordinator.trackWorkspaceWriter(() =>
        new Promise((resolve) => { window.finishWrite = resolve; }));
    });
    expect(await page.evaluate(async () => {
      try {
        await workspaceSync.startWorkspaceTabLease();
      } catch (error) {
        return { code: error.code, retryable: error.retryable };
      }
    })).toEqual({ code: "BC_TAB_WRITES_PENDING", retryable: true });
    expect(await page.evaluate(() =>
      window.workspaceTabCoordinator.trackWorkspaceWriter(() => "nested work finished"),
    )).toBe("nested work finished");
    await page.evaluate(async () => { window.finishWrite(); await window.writer; });
    await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await page.evaluate(() => window.workspaceTabCoordinator.trackWorkspaceWriter(() => "saved"))).toBe("saved");
  });

  test("legacy playbook migration waits outside a protected operation and registers its write", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "finished", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    const blocked = await page.evaluate(async () => ({
      error: await storageManager.getPlaybook().then(() => "unexpected", (error) => error.code),
      idb: await _idbGetPlaybook(),
      legacy: localStorage.getItem(STORAGE_KEYS.PLAYBOOK),
    }));
    expect(blocked.error).toBe("BC_TAB_LOCK_BUSY");
    expect(blocked.idb).toBeNull();
    expect(JSON.parse(blocked.legacy)).toEqual([{ id: "legacy" }]);
    expect(await page.evaluate(async () => {
      window.finishProtected();
      return window.protectedOperation;
    })).toBe("finished");
    await page.close();
    const next = await createTab(context);
    await next.addScriptTag({ url: "/js/utils.js" });
    await next.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await next.addScriptTag({ url: "/js/storage.js" });
    await next.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      const original = window._idbMigrateLegacyPlaybook;
      window._idbMigrateLegacyPlaybook = async (data, assertReady) => {
        await new Promise((resolve) => { window.continueMigration = resolve; });
        return original(data, assertReady);
      };
      window.migration = storageManager.getPlaybook({ requireReliableRead: true });
    });
    await next.waitForFunction(() => typeof window.continueMigration === "function");
    expect(await next.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "started")
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    expect(await next.evaluate(async () => {
      window.continueMigration();
      return window.migration;
    })).toEqual([{ id: "legacy" }]);
    expect(await next.evaluate(() => localStorage.getItem(STORAGE_KEYS.PLAYBOOK))).toBeNull();
  });

  test("lease loss after migration commits preserves the legacy copy and reports uncertainty", async ({ context }) => {
    const page = await createTab(context);
    const other = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
      await workspaceSync.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      const original = window._idbMigrateLegacyPlaybook;
      window._idbMigrateLegacyPlaybook = async (data, assertReady) => {
        const result = await original(data, assertReady);
        window.migrationCommitted = true;
        await new Promise((resolve) => { window.continueMigration = resolve; });
        return result;
      };
      window.migration = storageManager.getPlaybook().then(() => "unexpected", (error) => error.code);
    });
    await page.waitForFunction(() => window.migrationCommitted);
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.lost);
    const result = await page.evaluate(async () => {
      window.continueMigration();
      return { error: await window.migration, idb: await _idbGetPlaybook(),
        legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)) };
    });
    expect(result).toEqual({ error: "BC_TAB_LOCK_LOST", idb: [{ id: "legacy" }], legacy: [{ id: "legacy" }] });
  });

  test("Clear All is tracked during confirmation and stops before deletion on lease loss", async ({ context }) => {
    const page = await createTab(context);
    const other = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Keep team");
      await _idbSetPlaybook([{ id: "keep" }]);
      await workspaceSync.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      window.showConfirm = () => new Promise((resolve) => { window.confirmClear = resolve; });
      window.clearing = storageManager.clearAll().then(() => "unexpected", (error) => error.code);
    });
    await page.waitForFunction(() => typeof window.confirmClear === "function");
    expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "started")
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.lost);
    const result = await page.evaluate(async () => {
      window.confirmClear(true);
      return { error: await window.clearing, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        playbook: await _idbGetPlaybook() };
    });
    expect(result).toEqual({ error: "BC_TAB_LOCK_LOST", name: "Keep team", playbook: [{ id: "keep" }] });
  });

  test("Clear All reports a partial clear and stops later writes after lease loss", async ({ context }) => {
    const page = await createTab(context);
    const other = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Team");
      await _idbSetPlaybook([{ id: "keep" }]);
      await workspaceSync.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      const original = window._idbClearPlaybook;
      window._idbClearPlaybook = async (assertReady) => {
        await new Promise((resolve) => { window.continueClear = resolve; });
        return original(assertReady);
      };
      window.clearing = storageManager.clearAll(false).then(() => "unexpected", (error) => error.code);
    });
    await page.waitForFunction(() => typeof window.continueClear === "function");
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.lost);
    const result = await page.evaluate(async () => {
      window.continueClear();
      return { error: await window.clearing, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        playbook: await _idbGetPlaybook() };
    });
    expect(result).toEqual({ error: "BC_TAB_LOCK_LOST", name: null, playbook: [{ id: "keep" }] });
  });

  test("Clear All does not report success or erase the journal if the playbook clear fails", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    const result = await page.evaluate(async () => {
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Team");
      await _idbSetPlaybook([{ id: "keep" }]);
      await storageManager.mutatePendingWorkspaceSyncLedger("team", () => ({
        teamId: "team", intentId: "a".repeat(32), generation: 1, keys: ["playbook"],
      }));
      await workspaceSync.startWorkspaceTabLease();
      window._idbClearPlaybook = async () => { throw new Error("storage failed"); };
      const error = await storageManager.clearAll(false).then(() => "unexpected", (failure) => failure.message);
      return { error, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        playbook: await _idbGetPlaybook(), journal: await storageManager.getPendingWorkspaceSyncLedger("team") };
    });
    expect(result.error).toContain("playbook could not be cleared");
    expect(result.name).toBeNull();
    expect(result.playbook).toEqual([{ id: "keep" }]);
    expect(result.journal.intentId).toBe("a".repeat(32));
  });

  test("refuses new registered writes throughout a protected operation", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "finished", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    expect(await page.evaluate(async () => {
      try {
        await window.workspaceTabCoordinator.withWorkspaceWriter(() => { window.writerRan = true; });
      } catch (error) {
        return { code: error.code, retryable: error.retryable, ran: Boolean(window.writerRan) };
      }
    })).toEqual({ code: "BC_TAB_LOCK_BUSY", retryable: true, ran: false });
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("finished");
    expect(await page.evaluate(() => window.workspaceTabCoordinator.withWorkspaceWriter(() => "saved"))).toBe("saved");
  });

  test("tracks player device preparation and blocks release replacement while protected", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      storageManager.set(STORAGE_KEYS.PLAYER_DEVICE_OWNER, { owner: "team:old" });
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{ score: 7 }]);
      window.prepared = await storageManager.preparePlayerDeviceForUser({
        role: "player",
        teamId: "team",
        username: "new",
      });
      window.preparedState = {
        owner: storageManager.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER),
        results: storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS),
      };

      storageManager.set(STORAGE_KEYS.PLAYER_DEVICE_OWNER, { owner: "team:old" });
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{ score: 9 }]);
      window.protectedOperation = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "finished", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    const blocked = await page.evaluate(async () => {
      const user = { role: "player", teamId: "team", username: "new" };
      const release = {
        schema: "bcoffense.player-release/v1",
        release: { teamId: "team", revision: "r1" },
        playbook: [{ id: "released" }],
      };
      const preparationError = await storageManager.preparePlayerDeviceForUser(user)
        .then(() => "unexpected", (error) => error.code);
      const releaseError = await storageManager.replacePlayerReleaseData(release)
        .then(() => "unexpected", (error) => error.code);
      return {
        preparationError,
        releaseError,
        owner: storageManager.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER),
        results: storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS),
        releaseState: storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE),
        stagedRelease: await _idbGetPlayerReleasePlaybook("team:r1"),
      };
    });
    expect(await page.evaluate(() => ({
      prepared: window.prepared,
      state: window.preparedState,
    }))).toEqual({
      prepared: { changed: true, owner: "team:new" },
      state: { owner: { owner: "team:new", teamId: "team", updatedAt: expect.any(String) }, results: null },
    });
    expect(blocked).toEqual({
      preparationError: "BC_TAB_LOCK_BUSY",
      releaseError: "BC_TAB_LOCK_BUSY",
      owner: { owner: "team:old" },
      results: [{ score: 9 }],
      releaseState: null,
      stagedRelease: null,
    });
    expect(await page.evaluate(async () => {
      window.finishProtected();
      return window.protectedOperation;
    })).toBe("finished");
  });

  test("does not apply a player release after the signed-in player changes", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    const mismatch = await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      window.releaseTestUser = { role: "player", teamId: "team", username: "first" };
      window.getCurrentAuthUser = () => window.releaseTestUser;
      storageManager.set(STORAGE_KEYS.PLAYER_DEVICE_OWNER, { owner: "team:first" });
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{ score: 11 }]);
      const release = {
        schema: "bcoffense.player-release/v1",
        release: { teamId: "other-team", revision: "foreign" },
        playbook: [{ id: "foreign" }],
      };
      const error = await storageManager.replacePlayerReleaseData(release)
        .then(() => "unexpected", (failure) => failure.code);
      return {
        error,
        owner: storageManager.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER)?.owner,
        results: storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS),
        releaseState: storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE),
      };
    });
    expect(mismatch).toEqual({
      error: "BC_PLAYER_RELEASE_TEAM_MISMATCH",
      owner: "team:first",
      results: [{ score: 11 }],
      releaseState: null,
    });

    await page.evaluate(async () => {
      const original = window._idbSetPlayerReleasePlaybook;
      window._idbSetPlayerReleasePlaybook = async (...args) => {
        window.releaseStageStarted = true;
        await new Promise((resolve) => { window.finishReleaseStage = resolve; });
        return original(...args);
      };
      window.releaseApply = storageManager.replacePlayerReleaseData({
        schema: "bcoffense.player-release/v1",
        release: { teamId: "team", revision: "r1" },
        playbook: [{ id: "released" }],
      }).then(() => "unexpected", (error) => error.code);
    });
    await page.waitForFunction(() => window.releaseStageStarted);
    const switched = await page.evaluate(async () => {
      window.releaseTestUser = { role: "player", teamId: "team", username: "second" };
      const prepared = await storageManager.preparePlayerDeviceForUser(window.releaseTestUser);
      window.finishReleaseStage();
      const applyError = await window.releaseApply;
      return {
        prepared,
        applyError,
        owner: storageManager.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER)?.owner,
        results: storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS),
        releaseState: storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE),
        teamName: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        staged: await _idbGetPlayerReleasePlaybook("team:r1"),
      };
    });
    expect(switched).toEqual({
      prepared: { changed: true, owner: "team:second" },
      applyError: "BC_PLAYER_RELEASE_AUTH_CHANGED",
      owner: "team:second",
      results: null,
      releaseState: null,
      teamName: null,
      staged: [{ id: "released" }],
    });
  });

  test("applies a matching player release without changing local player or coach data", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    const applied = await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      localStorage.setItem(STORAGE_KEYS.TEAM_NAME, JSON.stringify("Coach Local Team"));
      window.releaseTestUser = { role: "player", teamId: "team", username: "current" };
      window.getCurrentAuthUser = () => window.releaseTestUser;
      await storageManager.preparePlayerDeviceForUser(window.releaseTestUser);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{ score: 12 }]);

      const release = {
        schema: "bcoffense.player-release/v1",
        release: { teamId: "team", revision: "r2", updatedAt: "2026-01-01T00:00:00.000Z" },
        playbook: [{ id: "released" }],
        scripts: [{ id: "script-1", name: "Released Script" }],
        team: { name: "Released Team", motd: "Practice today" },
        media: { diagramMediaIds: ["diagram-1"] },
      };
      const result = await storageManager.replacePlayerReleaseData(release);
      return {
        result,
        state: storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE),
        playbook: await storageManager.getPlaybook(),
        staged: await _idbGetPlayerReleasePlaybook("team:r2"),
        scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS),
        teamName: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        playerProgress: storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS),
        owner: storageManager.get(STORAGE_KEYS.PLAYER_DEVICE_OWNER)?.owner,
        coachTeamName: localStorage.getItem(STORAGE_KEYS.TEAM_NAME),
      };
    });

    expect(applied.result).toMatchObject({
      schema: "bcoffense.player-release/v1",
      teamId: "team",
      revision: "r2",
      releaseKey: "team:r2",
      diagramCount: 1,
    });
    expect(applied.result.appliedAt).toEqual(expect.any(String));
    expect(applied.state).toEqual(applied.result);
    expect(applied.playbook).toEqual([{ id: "released" }]);
    expect(applied.staged).toEqual([{ id: "released" }]);
    expect(applied.scripts).toEqual([{ id: "script-1", name: "Released Script" }]);
    expect(applied.teamName).toBe("Released Team");
    expect(applied.playerProgress).toEqual([{ score: 12 }]);
    expect(applied.owner).toBe("team:current");
    expect(applied.coachTeamName).toBe(JSON.stringify("Coach Local Team"));
  });

  test("blocks synchronous saves, draft removal, compaction, and migrations while protected", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.addScriptTag({ url: "/js/app-session.js" });
    await page.evaluate(async () => {
      window.messages = [];
      window.showToast = (message) => window.messages.push(message);
      window.queuedWrites = [];
      window.queueCloudAutoPush = (...args) => {
        if (args[0] !== STORAGE_KEYS.AUTH_SESSION) window.queuedWrites.push(args);
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "original" }]);
      storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, { timestamp: 1, title: "draft" });
      window.queuedWrites = [];
      localStorage.setItem("_storageVersion", "0");
      window.unloadBefore = !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    const result = await page.evaluate(() => {
      const capture = (action) => {
        try { action(); return "unexpected"; } catch (error) { return error.code; }
      };
      const errors = [
        capture(() => storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "changed" }])),
        capture(() => storageManager.remove(STORAGE_KEYS.SCRIPT_DRAFT)),
        capture(() => storageManager.compactLocalStorage({ removeExpiredDrafts: true })),
        capture(() => runMigrations()),
      ];
      const authSaved = storageManager.set(STORAGE_KEYS.AUTH_SESSION, { role: "coach" });
      storageManager.remove(STORAGE_KEYS.AUTH_SESSION);
      return { errors, authSaved, auth: storageManager.get(STORAGE_KEYS.AUTH_SESSION),
        scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS),
        draft: storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT),
        version: localStorage.getItem("_storageVersion"), queued: window.queuedWrites,
        messages: window.messages };
    });
    expect(result.errors).toEqual(Array(4).fill("BC_TAB_LOCK_BUSY"));
    expect(result.authSaved).toBe(true);
    expect(result.auth).toBeNull();
    expect(result.scripts).toEqual([{ name: "original" }]);
    expect(result.draft).toEqual({ timestamp: 1, title: "draft" });
    expect(result.version).toBe("0");
    expect(result.queued).toEqual([]);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toContain("save was blocked");
    expect(await page.evaluate(() => ({
      before: window.unloadBefore,
      blocked: window.workspaceTabCoordinator.hasBlockedWorkspaceWrites(),
      unload: !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    }))).toEqual({ before: false, blocked: true, unload: true });
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("BC_TAB_WRITE_CONFLICT");
    expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "unexpected")
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITE_CONFLICT");
    expect(await page.evaluate(() => storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "after" }]))).toBe(true);
    expect(await page.evaluate(async () => ({
      clear: await storageManager.clearAll(false).then(() => "unexpected", (error) => error.code),
      scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS),
      unload: !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    }))).toEqual({ clear: "BC_TAB_WRITE_CONFLICT", scripts: [{ name: "after" }], unload: true });
  });

  test("a save blocked during admission keeps a conflict after admission completes", async ({ context }) => {
    const page = await createTab(context);
    const other = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.addScriptTag({ url: "/js/app-session.js" });
    await other.evaluate(() => {
      window.lock = navigator.locks.request("bcoffense-workspace-tab-admission-v1", async () => {
        window.lockHeld = true;
        await new Promise((resolve) => { window.releaseLock = resolve; });
      });
    });
    await other.waitForFunction(() => window.lockHeld);
    const blocked = await page.evaluate(() => {
      window.showToast = () => {};
      window.admission = workspaceSync.startWorkspaceTabLease();
      try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "unsaved"); }
      catch (error) { return error.code; }
      return "unexpected";
    });
    expect(blocked).toBe("BC_TAB_LOCK_BUSY");
    await other.evaluate(async () => { window.releaseLock(); await window.lock; });
    await page.evaluate(() => window.admission);
    expect(await page.evaluate(async () => ({
      conflict: workspaceTabCoordinator.hasBlockedWorkspaceWrites(),
      unload: !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
      exclusive: await workspaceSync.withSingleWorkspaceTab(() => "unexpected")
        .then(() => "unexpected", (error) => error.code),
      name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
    }))).toEqual({ conflict: true, unload: true, exclusive: "BC_TAB_WRITE_CONFLICT", name: null });
  });

  test("an observed lease loss blocks synchronous saves but not session removal", async ({ context }) => {
    const page = await createTab(context);
    const other = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      window.showToast = () => {};
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "original");
      storageManager.set(STORAGE_KEYS.AUTH_SESSION, { role: "coach" });
      await workspaceSync.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
    });
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.lost);
    const result = await page.evaluate(() => {
      const error = (() => {
        try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "changed"); }
        catch (failure) { return failure.code; }
        return "unexpected";
      })();
      storageManager.remove(STORAGE_KEYS.AUTH_SESSION);
      return { error, name: storageManager.get(STORAGE_KEYS.TEAM_NAME), auth: storageManager.get(STORAGE_KEYS.AUTH_SESSION) };
    });
    expect(result).toEqual({ error: "BC_TAB_LOCK_LOST", name: "original", auth: null });
    expect(await page.evaluate(() => workspaceTabCoordinator.hasBlockedWorkspaceWrites())).toBe(true);
  });

  test("a blocked playbook save latches a conflict even when its caller handles the error", async ({ context }) => {
    const page = await createTab(context);
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(async () => {
      await _idbSetPlaybook([{ id: "original" }]);
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    const saveError = await page.evaluate(() => storageManager.setPlaybook([{ id: "changed" }])
      .then(() => "unexpected", (error) => error.code));
    expect(saveError).toBe("BC_TAB_LOCK_BUSY");
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("BC_TAB_WRITE_CONFLICT");
    expect(await page.evaluate(() => _idbGetPlaybook())).toEqual([{ id: "original" }]);
    expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "unexpected")
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITE_CONFLICT");
  });

  test("limits a protected-operation assertion to its own lock lifetime", async ({ context }) => {
    const page = await createTab(context);
    const result = await page.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      const during = await workspaceSync.withSingleWorkspaceTab(async (assertProtected) => {
        window.savedAssertion = assertProtected;
        assertProtected();
        await Promise.resolve();
        assertProtected();
        return "active";
      });
      let after;
      try { window.savedAssertion(); } catch (error) { after = error.code; }
      return { during, after };
    });
    expect(result).toEqual({ during: "active", after: "BC_TAB_LOCK_BUSY" });
    expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
  });

  test("waits for a registered write and reports an observed lease loss", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      window.writerSettled = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      window.writerResult = window.workspaceTabCoordinator.withWorkspaceWriter(async () => {
        await new Promise((resolve) => { window.finishWrite = resolve; });
        window.writeFinished = true;
      }).then(() => "unexpected success", (error) => error.code)
        .then((result) => { window.writerSettled = true; return result; });
    });
    await second.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await first.waitForFunction(() => window.lost);
    expect(await first.evaluate(() => window.writerSettled)).toBe(false);
    expect(await first.evaluate(async () => { window.finishWrite(); return window.writerResult; })).toBe("BC_TAB_LOCK_LOST");
    expect(await first.evaluate(() => window.writeFinished)).toBe(true);
    expect(await first.evaluate(async () => {
      try {
        await window.workspaceTabCoordinator.withWorkspaceWriter(() => {});
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
  });

  test("reports an uncertain outcome when a registered write fails after lease loss", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(async () => {
      await workspaceSync.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      window.writerResult = window.workspaceTabCoordinator.withWorkspaceWriter(() =>
        new Promise((resolve, reject) => { window.failWrite = reject; }),
      ).then(() => "unexpected success", (error) => error.code || error.message);
    });
    await second.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await first.waitForFunction(() => window.lost);
    expect(await first.evaluate(() => {
      window.failWrite(new Error("request failed after it may have committed"));
      return window.writerResult;
    })).toBe("BC_TAB_LOCK_LOST");
  });

  test("rejects an incompatible preexisting coordinator", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/offline.html");
    await page.evaluate(() => {
      window.workspaceTabCoordinator = {
        protocolVersion: 1,
        startWorkspaceTabLease: () => {},
        withSingleWorkspaceTab: () => {},
      };
    });
    const error = page.waitForEvent("pageerror");
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    expect((await error).message).toContain("coordinator version is incompatible");
    expect(await page.evaluate(() => window.workspaceTabCoordinator.protocolVersion)).toBe(1);
  });

  test("admits the real app only after a protected operation finishes", async ({ context, baseURL }) => {
    await installPrototypeGate(context, baseURL);
    const login = await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
    expect(login.status()).toBe(200);
    const first = await context.newPage();
    const errors = [];
    first.on("pageerror", (error) => errors.push(error.message));
    await first.goto("/", { waitUntil: "commit" });
    await first.waitForFunction(() => document.body?.classList.contains("app-ready") &&
      window.getCurrentAuthUser?.()?.username === "admin");
    expect(await first.evaluate(() => window.workspaceTabCoordinator === window.originalCoordinator)).toBe(true);
    expect((await first.evaluate(() => window.bcIntegrityCheck())).ok).toBe(true);
    await first.evaluate(() => {
      window.protectedStarted = false;
      window.protectedOperation = window.workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtectedOperation = resolve; });
      });
    });
    await first.waitForFunction(() => window.protectedStarted);
    const second = await context.newPage();
    const scripts = [];
    let shellRequested = false;
    second.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/js/")) scripts.push(url.pathname);
      if (url.pathname === "/__test-gate-shell") shellRequested = true;
    });
    second.on("pageerror", (error) => errors.push(error.message));
    await second.goto("/index.html", { waitUntil: "commit" });
    await second.waitForFunction(() => window.prototypeState === "waiting");
    await second.waitForTimeout(300);
    expect(scripts).toEqual(["/js/workspace-tab-coordinator.js"]);
    expect(shellRequested).toBe(false);
    expect(await second.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    await first.evaluate(async () => { window.finishProtectedOperation(); await window.protectedOperation; });
    await second.waitForFunction(() => document.body?.classList.contains("app-ready") &&
      window.getCurrentAuthUser?.()?.username === "admin");
    expect(await second.evaluate(() => window.workspaceTabCoordinator === window.originalCoordinator)).toBe(true);
    expect((await second.evaluate(() => window.bcIntegrityCheck())).ok).toBe(true);
    expect(errors).toEqual([]);
  });

  test("prototype gate does not start the app if its lease is lost while loading the shell", async ({ context, baseURL }) => {
    let shellRequested;
    let releaseShell;
    const requested = new Promise((resolve) => { shellRequested = resolve; });
    const release = new Promise((resolve) => { releaseShell = resolve; });
    await installPrototypeGate(context, baseURL, async (route, shell) => {
      shellRequested();
      await release;
      return route.fulfill({ contentType: "text/plain", body: shell, headers: { "X-Content-Type-Options": "nosniff" } });
    });
    const page = await context.newPage();
    const scripts = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith("/js/")) scripts.push(pathname);
    });
    await page.goto("/", { waitUntil: "commit" });
    await requested;
    const control = await context.newPage();
    await control.goto("/offline.html");
    await control.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await expect.poll(() => page.evaluate(() => window.prototypeLeaseLost)).toBe(true);
    releaseShell();
    await page.waitForFunction(() => window.prototypeState === "error");
    await expect(page.locator("#gateStatus")).toContainText("lost its coordination lock");
    expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    expect(scripts).toEqual(["/js/workspace-tab-coordinator.js"]);
  });

  test("prototype gate reports unavailable locks or an unavailable shell without starting the app", async ({ context, baseURL }) => {
    await installPrototypeGate(context, baseURL, (route) => route.fulfill({ status: 503, body: "unavailable" }));
    const noLocks = await context.newPage();
    await noLocks.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
    await noLocks.goto("/", { waitUntil: "commit" });
    await noLocks.waitForFunction(() => window.prototypeState === "error");
    await expect(noLocks.locator("#gateStatus")).toContainText("cannot coordinate open app tabs");
    expect(await noLocks.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    await noLocks.close();

    const noShell = await context.newPage();
    await noShell.goto("/index.html", { waitUntil: "commit" });
    await noShell.waitForFunction(() => window.prototypeState === "error");
    await expect(noShell.locator("#gateStatus")).toContainText("Cannot load test shell");
    await expect(noShell.locator("#gateStatus")).toContainText("Close this tab");
    expect(await noShell.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    const control = await context.newPage();
    await control.goto("/offline.html");
    expect(await control.evaluate(async () => (await navigator.locks.query()).held.some(
      (lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1",
    ))).toBe(true);
    await noShell.close();
    await expect.poll(() => control.evaluate(async () => (await navigator.locks.query()).held.some(
      (lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1",
    ))).toBe(false);
  });

  test("navigation back cannot resume the app during another tab's protected operation", async ({ context, baseURL }) => {
    await installPrototypeGate(context, baseURL);
    const login = await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
    expect(login.status()).toBe(200);
    const first = await context.newPage();
    await first.goto("/");
    await first.waitForFunction(() => document.body?.classList.contains("app-ready"));
    await first.goto("/offline.html");
    const control = await createTab(context);
    await control.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await control.evaluate(() => {
      window.operationStarted = false;
      window.operationResult = null;
      window.operation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.operationStarted = true;
        await new Promise((resolve) => { window.finishOperation = resolve; });
      }).then(() => { window.operationResult = "done"; }, (error) => { window.operationResult = error.code; });
    });
    await expect.poll(() => control.evaluate(() =>
      window.operationStarted ? "started" : window.operationResult || "pending",
    )).not.toBe("pending");
    const operationState = await control.evaluate(() =>
      window.operationStarted ? "started" : window.operationResult,
    );
    if (operationState === "BC_TAB_LOCK_BUSY") {
      expect(await control.evaluate(async () => (await navigator.locks.query()).held.filter(
        (lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1",
      ).length)).toBeGreaterThanOrEqual(2);
      await first.goBack({ waitUntil: "commit" });
      await first.waitForFunction(() => document.body?.classList.contains("app-ready"));
      return;
    }
    expect(operationState).toBe("started");
    await first.goBack({ waitUntil: "commit" });
    await first.waitForFunction(() => window.prototypeState === "waiting");
    await expect.poll(() => control.evaluate(async () => (await navigator.locks.query()).pending.some(
      (lock) => lock.name === "bcoffense-workspace-tab-admission-v1",
    ))).toBe(true);
    expect(await first.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
    await control.evaluate(async () => { window.finishOperation(); await window.operation; });
    expect(await control.evaluate(() => window.operationResult)).toBe("done");
    await first.waitForFunction(() => document.body?.classList.contains("app-ready"));
  });

  test("a real Chromium BFCache restore retains the shared tab lease", async ({ playwright, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium-desktop", "This test launches full Chromium with BFCache enabled.");
    test.skip(!existsSync(playwright.chromium.executablePath()), "Full Chromium is required to exercise BFCache.");
    const browser = await playwright.chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
    try {
      await installPrototypeGate(context, baseURL);
      const login = await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
      expect(login.status()).toBe(200);
      const first = await context.newPage();
      await first.goto("/");
      await first.waitForFunction(() => document.body?.classList.contains("app-ready") &&
        window.getCurrentAuthUser?.()?.username === "admin");
      await first.evaluate(() => {
        window.resumeLeaseRevalidated = false;
        document.addEventListener("workspace-tab-lease-revalidated", () => { window.resumeLeaseRevalidated = true; });
        window.addEventListener("pagehide", (event) => {
          window.hiddenInCache = event.persisted;
        });
        window.addEventListener("pageshow", (event) => {
          window.restoredFromCache = event.persisted;
        });
      });
      await first.goto("/offline.html");
      const control = await createTab(context);
      await control.evaluate(() => workspaceSync.startWorkspaceTabLease());
      const attempt = () => control.evaluate(async () => {
        try {
          return await workspaceSync.withSingleWorkspaceTab(() => "done");
        } catch (error) {
          return error.code;
        }
      });
      expect(await attempt()).toBe("BC_TAB_LOCK_BUSY");
      await first.goBack({ waitUntil: "commit", timeout: 5000 });
      await first.waitForFunction(() => window.restoredFromCache === true, null, { timeout: 5000 });
      await first.waitForFunction(() => window.resumeLeaseRevalidated, null, { timeout: 5000 });
      await expect.poll(() => first.evaluate(() => window.workspaceTabCoordinator
        .withWorkspaceWriter(() => "ready").then((value) => value, (error) => error.code))).toBe("ready");
      expect(await first.evaluate(() => ({
        hiddenInCache: window.hiddenInCache,
        coordinatorRetained: window.workspaceTabCoordinator === window.originalCoordinator,
        appReady: document.body.classList.contains("app-ready"),
      }))).toEqual({ hiddenInCache: true, coordinatorRetained: true, appReady: true });
      expect(await attempt()).toBe("BC_TAB_LOCK_BUSY");
      await first.close();
      await expect.poll(attempt).toBe("done");
    } finally {
      await context.close();
      await browser.close();
    }
  });

  test("BFCache admission rejects a lease revoked before Chromium resumes", async ({ playwright, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium-desktop", "This test launches full Chromium with BFCache enabled.");
    test.skip(!existsSync(playwright.chromium.executablePath()), "Full Chromium is required to exercise BFCache.");
    const browser = await playwright.chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
    try {
      await installPrototypeGate(context, baseURL);
      await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
      const first = await context.newPage();
      await first.goto("/");
      await first.waitForFunction(() => document.body?.classList.contains("app-ready"));
      await first.evaluate(() => {
        window.lifecycleOrder = [];
        document.addEventListener("workspace-tab-lease-lost", () => window.lifecycleOrder.push("lost"));
        window.addEventListener("pageshow", (event) => {
          if (!event.persisted) return;
          window.lifecycleOrder.push("pageshow");
        });
      });
      await first.goto("/offline.html");
      const control = await context.newPage();
      await control.goto("/offline.html");
      await control.evaluate(() => navigator.locks.request(
        "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
      ));
      await first.goBack({ waitUntil: "commit", timeout: 5000 });
      await first.waitForFunction(() => window.lifecycleOrder?.includes("lost"));
      expect(await first.evaluate(() => window.lifecycleOrder)).toContain("pageshow");
      expect(await first.evaluate(() => window.lifecycleOrder)).toContain("lost");
      expect(await first.evaluate(async () => {
        try {
          await window.workspaceTabCoordinator.startWorkspaceTabLease();
          return "unexpected-success";
        } catch (error) {
          return error.code;
        }
      })).toBe("BC_TAB_LOCK_LOST");
    } finally {
      await context.close();
      await browser.close();
    }
  });

  test("resume pauses new writes and revalidates after an in-flight writer exits", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await page.evaluate(() => {
      window.resumeAdmissionLockRequests = 0;
      const requestLock = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-admission-v1") window.resumeAdmissionLockRequests += 1;
        return requestLock(name, options, callback);
      };
      window.resumeWriterPromise = workspaceTabCoordinator.withWorkspaceWriter(async (assertReady) => {
        window.resumeWriterStarted = true;
        await new Promise((resolve) => { window.finishResumeWriter = resolve; });
        assertReady();
      }).then(() => "ready", (error) => error.code);
    });
    await page.waitForFunction(() => window.resumeWriterStarted);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    expect(await page.evaluate(async () => {
      try {
        return await workspaceTabCoordinator.withWorkspaceWriter(() => "unexpected");
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
    await page.evaluate(() => window.finishResumeWriter());
    expect(await page.evaluate(() => window.resumeWriterPromise)).toBe("BC_TAB_LOCK_BUSY");
    await expect.poll(() => page.evaluate(() => window.resumeAdmissionLockRequests)).toBe(1);
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator
      .withWorkspaceWriter(() => "ready").then((value) => value, (error) => error.code))).toBe("ready");
    expect(await page.evaluate(() => {
      try {
        workspaceTabCoordinator.assertNoBlockedWorkspaceWrites();
        return "unexpected-ready";
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_WRITE_CONFLICT");
  });

  test("returning to a visible page revalidates an admitted lease", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await page.evaluate(() => {
      window.resumeAdmissionLockRequests = 0;
      window.testVisibilityState = "hidden";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => window.testVisibilityState,
      });
      const requestLock = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-admission-v1") window.resumeAdmissionLockRequests += 1;
        return requestLock(name, options, callback);
      };
      document.dispatchEvent(new Event("visibilitychange"));
      window.testVisibilityState = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => page.evaluate(() => window.resumeAdmissionLockRequests)).toBe(1);
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator
      .withWorkspaceWriter(() => "ready").then((value) => value, (error) => error.code))).toBe("ready");
  });

  test("revalidation holds admission and blocks same-tab protected work", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await second.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await first.evaluate(() => {
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-admission-v1" && options.mode === "shared") {
          return request(name, options, async (lock) => {
            window.revalidationEntered = true;
            await new Promise((resolve) => { window.continueRevalidation = resolve; });
            return callback(lock);
          });
        }
        return request(name, options, callback);
      };
      window.revalidation = workspaceSync.revalidateWorkspaceTabLease().then(() => "ready", (error) => error.code);
    });
    await first.waitForFunction(() => window.revalidationEntered);
    const before = await first.evaluate(async () => {
      window.startSettled = false;
      window.startAgain = workspaceSync.startWorkspaceTabLease().then(() => { window.startSettled = true; });
      try {
        await workspaceSync.withSingleWorkspaceTab(() => "unexpected");
      } catch (error) {
        return { code: error.code, startSettled: window.startSettled };
      }
    });
    expect(before).toEqual({ code: "BC_TAB_LOCK_BUSY", startSettled: false });
    expect(await second.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => "unexpected");
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
    expect(await first.evaluate(async () => {
      window.continueRevalidation();
      const result = await window.revalidation;
      await window.startAgain;
      return { result, startSettled: window.startSettled };
    })).toEqual({ result: "ready", startSettled: true });
    await second.close();
    await expect.poll(() => first.evaluate(async () => (await navigator.locks.query()).held.filter(
      (lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1",
    ).length)).toBe(1);
    expect(await first.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "done"))).toBe("done");
  });

  test("failed revalidation reports lease loss and refuses further operations", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
    const result = await page.evaluate(async () => {
      let lost = 0;
      document.addEventListener("workspace-tab-lease-lost", () => { lost++; });
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-lifetime-v1" && options.mode === "shared") {
          return Promise.reject(new Error("Cannot reacquire lease"));
        }
        return request(name, options, callback);
      };
      const outcomes = await Promise.all([
        workspaceSync.revalidateWorkspaceTabLease(),
        workspaceSync.startWorkspaceTabLease(),
      ].map((promise) => promise.then(() => "unexpected-success", (error) => error.code)));
      return { outcomes, lost };
    });
    expect(result).toEqual({ outcomes: ["BC_TAB_LOCK_LOST", "BC_TAB_LOCK_LOST"], lost: 1 });
    expect(await page.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => "unexpected");
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
  });

  test("rejects another live tab and reacquires its own shared lease", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await second.evaluate(() => workspaceSync.startWorkspaceTabLease());
    const result = await first.evaluate(async () => {
      let called = false;
      try {
        await workspaceSync.withSingleWorkspaceTab(() => { called = true; });
        return { called, code: "unexpected-success" };
      } catch (error) {
        return { called, code: error.code, retryable: error.retryable };
      }
    });
    expect(result).toEqual({ called: false, code: "BC_TAB_LOCK_BUSY", retryable: true });

    await second.close();
    await expect.poll(() => first.evaluate(async () => {
      const state = await navigator.locks.query();
      return state.held.filter((lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1").length;
    })).toBe(1);
    expect(await first.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "done"))).toBe("done");
    const third = await createTab(context);
    await third.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await third.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => "unexpected");
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
  });

  test("holds admission until the operation ends and its tab lease is reacquired", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await first.evaluate(() => {
      window.operationStarted = false;
      window.operationPromise = workspaceSync.withSingleWorkspaceTab(async () => {
        window.operationStarted = true;
        await new Promise((resolve) => { window.finishOperation = resolve; });
      });
    });
    await first.waitForFunction(() => window.operationStarted);
    expect(await first.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => {});
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");

    const second = await createTab(context);
    await second.evaluate(() => {
      window.leaseReady = false;
      window.leasePromise = workspaceSync.startWorkspaceTabLease().then(() => { window.leaseReady = true; });
    });
    await expect.poll(() => first.evaluate(async () => {
      const state = await navigator.locks.query();
      return state.pending.some((lock) => lock.name === "bcoffense-workspace-tab-admission-v1");
    })).toBe(true);
    expect(await second.evaluate(() => window.leaseReady)).toBe(false);
    await first.evaluate(async () => {
      window.finishOperation();
      await window.operationPromise;
    });
    await second.evaluate(() => window.leasePromise);
    expect(await second.evaluate(() => window.leaseReady)).toBe(true);
    expect(await second.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => {});
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
  });

  test("reacquires the lease when the operation fails", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await first.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => { throw new Error("operation failed"); });
      } catch (error) {
        return error.message;
      }
    })).toBe("operation failed");
    const second = await createTab(context);
    await second.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await second.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => {});
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_BUSY");
  });

  test("reports an operation that ran if lease reacquisition fails", async ({ context }) => {
    const page = await createTab(context);
    await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
    const result = await page.evaluate(async () => {
      window.leaseLostEvents = 0;
      document.addEventListener("workspace-tab-lease-lost", () => { window.leaseLostEvents++; });
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-lifetime-v1" && options.mode === "shared") {
          return Promise.reject(new Error("lease unavailable"));
        }
        return request(name, options, callback);
      };
      let called = false;
      try {
        await workspaceSync.withSingleWorkspaceTab(() => { called = true; });
        return { called, code: "unexpected-success" };
      } catch (error) {
        return { called, code: error.code, message: error.message, leaseLostEvents: window.leaseLostEvents };
      }
    });
    expect(result.called).toBe(true);
    expect(result.code).toBe("BC_TAB_LOCK_UNAVAILABLE");
    expect(result.message).toContain("operation may have started");
    expect(result.leaseLostEvents).toBe(1);
    expect(await page.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => {});
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
    expect(await page.evaluate(async () => {
      try {
        await workspaceSync.startWorkspaceTabLease();
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
  });

  test("allows a waiting tab to enter when the operation's tab closes", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await first.evaluate(() => {
      window.operationStarted = false;
      void workspaceSync.withSingleWorkspaceTab(() => {
        window.operationStarted = true;
        return new Promise(() => {});
      });
    });
    await first.waitForFunction(() => window.operationStarted);
    const second = await createTab(context);
    await second.evaluate(() => {
      window.leaseReady = false;
      window.leasePromise = workspaceSync.startWorkspaceTabLease().then(() => { window.leaseReady = true; });
    });
    await expect.poll(() => first.evaluate(async () => {
      const state = await navigator.locks.query();
      return state.pending.some((lock) => lock.name === "bcoffense-workspace-tab-admission-v1");
    })).toBe(true);
    await first.close();
    await second.evaluate(() => window.leasePromise);
    expect(await second.evaluate(() => window.leaseReady)).toBe(true);
    expect(await second.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "done"))).toBe("done");
  });

  test("does not reuse a shared lease that was unexpectedly revoked", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await first.evaluate(() => {
      window.leaseLostEvents = 0;
      document.addEventListener("workspace-tab-lease-lost", () => { window.leaseLostEvents += 1; });
    });
    await second.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1",
      { steal: true },
      () => {},
    ));
    await expect.poll(() => first.evaluate(async () => {
      try {
        await workspaceSync.startWorkspaceTabLease();
        return "still-ready";
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
    expect(await first.evaluate(() => window.leaseLostEvents)).toBe(1);
    const result = await first.evaluate(async () => {
      let called = false;
      try {
        await workspaceSync.withSingleWorkspaceTab(() => { called = true; });
        return { called, code: "unexpected-success" };
      } catch (error) {
        return { called, code: error.code };
      }
    });
    expect(result).toEqual({ called: false, code: "BC_TAB_LOCK_LOST" });
  });

  test("stops if the lease is lost while entering admission", async ({ context }) => {
    const first = await createTab(context);
    const second = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    await first.evaluate(() => {
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-admission-v1" && options.ifAvailable) {
          return request(name, options, async (lock) => {
            window.admissionEntered = true;
            await new Promise((resolve) => { window.continueAdmission = resolve; });
            return callback(lock);
          });
        }
        return request(name, options, callback);
      };
      window.operationCalled = false;
      window.operationResult = workspaceSync.withSingleWorkspaceTab(() => {
        window.operationCalled = true;
      }).then(() => "unexpected-success", (error) => error.code);
    });
    await first.waitForFunction(() => window.admissionEntered);
    await second.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1",
      { steal: true },
      () => {},
    ));
    await expect.poll(() => first.evaluate(async () => {
      try {
        await workspaceSync.startWorkspaceTabLease();
        return "still-ready";
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_LOST");
    expect(await first.evaluate(async () => {
      window.continueAdmission();
      return { code: await window.operationResult, called: window.operationCalled };
    })).toEqual({ code: "BC_TAB_LOCK_LOST", called: false });
  });

  test("does not enter startup if admission is revoked while its lease is pending", async ({ context }) => {
    const first = await createTab(context);
    const control = await createTab(context);
    await control.evaluate(() => {
      window.blocker = navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", () => {
        window.blocking = true;
        return new Promise((resolve) => { window.releaseBlocker = resolve; });
      });
    });
    await control.waitForFunction(() => window.blocking);
    await first.evaluate(() => {
      window.leaseLostEvents = 0;
      document.addEventListener("workspace-tab-lease-lost", () => { window.leaseLostEvents += 1; });
      window.startResult = workspaceSync.startWorkspaceTabLease()
        .then(() => "unexpected-success", (error) => error.code || error.name);
    });
    await expect.poll(() => control.evaluate(async () => {
      const state = await navigator.locks.query();
      return state.pending.some((lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1");
    })).toBe(true);
    await control.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-admission-v1",
      { steal: true },
      () => {},
    ));
    await expect.poll(() => first.evaluate(() => window.leaseLostEvents)).toBe(1);
    await control.evaluate(async () => { window.releaseBlocker(); await window.blocker; });
    expect(await first.evaluate(() => window.startResult)).toBe("BC_TAB_LOCK_LOST");
    await expect.poll(() => control.evaluate(async () => {
      const state = await navigator.locks.query();
      return state.held.filter((lock) => lock.name === "bcoffense-workspace-tab-lifetime-v1").length;
    })).toBe(0);
  });

  test("does not execute a callback delivered after its request was revoked", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    const result = await first.evaluate(async () => {
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (name, options, callback) => {
        if (name === "bcoffense-workspace-tab-admission-v1" && options.ifAvailable) {
          window.deliverLate = () => callback({ name });
          return Promise.reject(new DOMException("revoked", "AbortError"));
        }
        return request(name, options, callback);
      };
      let called = false;
      let resultCode;
      try {
        await workspaceSync.withSingleWorkspaceTab(() => { called = true; });
        resultCode = "unexpected-success";
      } catch (error) {
        resultCode = error.code;
      }
      let lateCode;
      try {
        await window.deliverLate();
        lateCode = "unexpected-success";
      } catch (error) {
        lateCode = error.code;
      }
      return { resultCode, lateCode, called };
    });
    expect(result).toEqual({ resultCode: "BC_TAB_LOCK_LOST", lateCode: "BC_TAB_LOCK_LOST", called: false });
  });

  for (const stolenLock of [
    "bcoffense-workspace-tab-admission-v1",
    "bcoffense-workspace-tab-lifetime-v1",
  ]) {
    test(`waits for in-flight work after ${stolenLock} is revoked`, async ({ context }) => {
      const first = await createTab(context);
      const second = await createTab(context);
      await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
      await first.evaluate(() => {
        window.leaseLostEvents = 0;
        document.addEventListener("workspace-tab-lease-lost", () => { window.leaseLostEvents += 1; });
        window.operationSettled = false;
        window.operationResult = workspaceSync.withSingleWorkspaceTab(async (assertProtected) => {
          window.operationStarted = true;
          await new Promise((resolve) => { window.finishOperation = resolve; });
          assertProtected();
          window.advancedAfterLoss = true;
        }).then(() => "unexpected-success", (error) => error.code || error.name)
          .then((result) => { window.operationSettled = true; return result; });
      });
      await first.waitForFunction(() => window.operationStarted);
      await second.evaluate((name) => navigator.locks.request(name, { steal: true }, () => {}), stolenLock);
      await expect.poll(() => first.evaluate(() => window.leaseLostEvents)).toBe(1);
      expect(await first.evaluate(() => window.operationSettled)).toBe(false);
      let waiting;
      if (stolenLock.endsWith("lifetime-v1")) {
        waiting = await createTab(context);
        await waiting.evaluate(() => {
          window.leasePromise = workspaceSync.startWorkspaceTabLease();
        });
        await expect.poll(() => first.evaluate(async () => {
          const state = await navigator.locks.query();
          return state.pending.some((lock) => lock.name === "bcoffense-workspace-tab-admission-v1");
        })).toBe(true);
      }
      expect(await first.evaluate(async () => {
        window.finishOperation();
        return window.operationResult;
      })).toBe("BC_TAB_LOCK_LOST");
      expect(await first.evaluate(() => Boolean(window.advancedAfterLoss))).toBe(false);
      if (waiting) await waiting.evaluate(() => window.leasePromise);
      expect(await first.evaluate(async () => {
        try {
          await workspaceSync.startWorkspaceTabLease();
          return "unexpected-success";
        } catch (error) {
          return error.code;
        }
      })).toBe("BC_TAB_LOCK_LOST");
    });
  }

  test("does not mistake an operation's AbortError for lock revocation", async ({ context }) => {
    const first = await createTab(context);
    await first.evaluate(() => workspaceSync.startWorkspaceTabLease());
    expect(await first.evaluate(async () => {
      try {
        await workspaceSync.withSingleWorkspaceTab(() => {
          throw new DOMException("operation aborted", "AbortError");
        });
      } catch (error) {
        return { name: error.name, message: error.message };
      }
    })).toEqual({ name: "AbortError", message: "operation aborted" });
    expect(await first.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
  });

  test("fails closed when browser locks are unavailable", async ({ context }) => {
    const page = await createTab(context);
    expect(await page.evaluate(async () => {
      Object.defineProperty(navigator, "locks", { value: undefined });
      try {
        await workspaceSync.startWorkspaceTabLease();
      } catch (error) {
        return error.code;
      }
    })).toBe("BC_TAB_LOCK_UNAVAILABLE");
  });
});

test.describe("workspace tab startup offline prototype", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Offline gate tests require the isolated local server.");
  test.use({ serviceWorkers: "allow" });

  for (const recoveryGate of [false, true]) {
    test(`cached ${recoveryGate ? "recovery " : ""}gate waits for admission during a network outage on both entry paths`, async ({ context, baseURL }) => {
      const root = path.join(__dirname, "../..");
      const shell = readFileSync(path.join(root, "index.html"), "utf8");
      const originalWorker = readFileSync(path.join(root, "sw.js"), "utf8");
      const worker = originalWorker
        .replace('  "./index.html",', '  "./index.html",\n  "./__test-gate-shell",')
        .replace('  /\\/index\\.html$/,', '  /\\/index\\.html$/,\n  /\\/__test-gate-shell$/,');
      expect(worker).not.toBe(originalWorker);
      expect(worker).toContain('  "./__test-gate-shell",');
      expect(worker).toContain("  /\\/__test-gate-shell$/,");
      const cacheName = originalWorker.match(/const CACHE_NAME = "([^"]+)"/)[1];
      let unavailable = false;
      const server = createServer((req, res) => {
        if (unavailable) {
          req.socket.destroy();
          return;
        }
        const pathname = new URL(req.url, baseURL).pathname;
        const headers = {
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'",
        };
        if (pathname === "/" || pathname === "/index.html") {
          res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
          res.end(recoveryGate ? RECOVERY_PROTOTYPE_GATE : PROTOTYPE_GATE);
          return;
        }
        if (pathname === "/__test-gate-shell") {
          res.writeHead(200, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
          res.end(shell);
          return;
        }
        if (pathname === "/sw.js") {
          res.writeHead(200, { ...headers, "Content-Type": "text/javascript; charset=utf-8" });
          res.end(worker);
          return;
        }
        const proxy = httpRequest(`${baseURL}${req.url}`, { method: req.method, headers: req.headers }, (response) => {
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        });
        proxy.on("error", (error) => {
          console.error("Local prototype proxy failed:", error);
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        req.pipe(proxy);
      });
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const origin = `http://127.0.0.1:${server.address().port}`;
        await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
        const login = await context.request.post(`${origin}/auth/login`, { data: { username: "admin", password: "local-test" } });
        expect(login.status()).toBe(200);
        const first = await context.newPage();
        await first.goto(`${origin}/`);
        await first.waitForFunction(() => document.body?.classList.contains("app-ready") &&
          window.getCurrentAuthUser?.()?.username === "admin");
        const cached = await first.evaluate(async (name) => {
          await navigator.serviceWorker.ready;
          const cache = await caches.open(name);
          const paths = ["/", "/index.html", "/__test-gate-shell", "/js/workspace-tab-coordinator.js", "/js/workspace-recovery-ledger.js", "/js/auth.js", "/js/app.js"];
          return Promise.all(paths.map(async (asset) => Boolean((await cache.match(asset))?.ok)));
        }, cacheName);
        expect(cached).toEqual([true, true, true, true, true, true, true]);

        const direct = await context.newPage();
        await direct.goto(`${origin}/__test-gate-shell`);
        expect(await direct.evaluate(() => document.contentType)).toBe("text/plain");
        expect(await direct.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
        await direct.close();

        await first.evaluate(() => {
          window.operationStarted = false;
          window.operation = window.workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.operationStarted = true;
            await new Promise((resolve) => { window.finishOperation = resolve; });
          });
        });
        await first.waitForFunction(() => window.operationStarted);
        unavailable = true;
        const waiting = [];
        for (const entry of ["/", "/index.html"]) {
          const page = await context.newPage();
          const scripts = [];
          page.on("request", (request) => {
            const pathname = new URL(request.url()).pathname;
            if (pathname.startsWith("/js/")) scripts.push(pathname);
          });
          await page.goto(`${origin}${entry}`, { waitUntil: "commit" });
          await page.waitForFunction((state) => window.prototypeState === state, recoveryGate ? "checking" : "waiting");
          expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
          expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
          expect([...new Set(scripts)].sort()).toEqual(recoveryGate
            ? ["/js/workspace-recovery-ledger.js", "/js/workspace-tab-coordinator.js"]
            : ["/js/workspace-tab-coordinator.js"]);
          waiting.push(page);
        }
        await expect.poll(() => first.evaluate(async () => (await navigator.locks.query()).pending.filter(
          (lock) => lock.name === "bcoffense-workspace-tab-admission-v1",
        ).length)).toBe(2);
        const directOffline = await context.newPage();
        await directOffline.goto(`${origin}/__test-gate-shell`);
        expect(await directOffline.evaluate(() => document.contentType)).toBe("text/plain");
        expect(await directOffline.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
        await directOffline.close();
        await first.evaluate(async () => { window.finishOperation(); await window.operation; });
        for (const page of waiting) {
          await page.waitForFunction(() => document.body?.classList.contains("app-ready") &&
            window.getCurrentAuthUser?.()?.username === "admin");
          expect((await page.evaluate(() => window.bcIntegrityCheck())).ok).toBe(true);
        }
        if (recoveryGate) {
          await first.evaluate(async () => {
            const db = await workspaceRecoveryLedger.open();
            await new Promise((resolve, reject) => {
              const tx = db.transaction("metadata", "readwrite");
              tx.objectStore("metadata").put({ key: "blocked-editor-evidence-v1:offline" });
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
          });
          for (const entry of ["/", "/index.html"]) {
            const page = await context.newPage();
            const scripts = [];
            let shellRequested = false;
            page.on("request", (request) => {
              const pathname = new URL(request.url()).pathname;
              if (pathname.startsWith("/js/")) scripts.push(pathname);
              if (pathname === "/__test-gate-shell") shellRequested = true;
            });
            await page.goto(`${origin}${entry}`, { waitUntil: "commit" });
            await page.waitForFunction(() => window.prototypeState === "error");
            await expect(page.locator("#gateStatus")).toContainText("Recovery records require review");
            expect([...new Set(scripts)].sort()).toEqual(["/js/workspace-recovery-ledger.js", "/js/workspace-tab-coordinator.js"]);
            expect(shellRequested).toBe(false);
            expect(await page.evaluate(() => typeof window.getCurrentAuthUser)).toBe("undefined");
          }
        }
      } finally {
        server.closeAllConnections();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  }
});
