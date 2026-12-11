const { writeFile } = require("node:fs/promises");
const { expect, test } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

const desktopProjects = ["chromium-desktop", "desktop-webkit"];
const teamId = "practice-alerts-audit";
const player = { role: "player", username: "alerts.player", d1UserId: "alerts-player", teamId };
const teammate = { role: "player", username: "alerts.other", d1UserId: "alerts-other", teamId };
const subscription = {
  endpoint: "https://push.example.test/practice-alerts",
  keys: { p256dh: "fixture-device-key", auth: "fixture-device-auth" },
};
const release = {
  schema: "bcoffense.player-release/v1",
  release: { teamId, revision: "practice-alerts-r1", updatedAt: "2026-12-11T12:00:00Z" },
  team: { name: "Practice Alerts Audit" },
  playbook: [{ id: "alert-audit-play", play: "Audit Counter", formation: "Trips", type: "Run", personnel: "11" }],
  scripts: [], signals: [],
  media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
};

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable push service and browser device.");

const homeCard = (page) => page.locator("#playerDashboardHome .player-notify-btn");
const drawer = (page) => page.getByRole("dialog", { name: "Updates", exact: true });
const status = (page) => drawer(page).locator("#pushNotifStatus");
const action = (page, name) => status(page).getByRole("button", { name, exact: true });
const close = (page) => drawer(page).getByRole("button", { name: "Close notifications", exact: true });

function holdResponse() {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release };
}

async function openFixture(page, baseURL, options = {}) {
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  const state = {
    actor: player,
    requests: [],
    vapidReads: 0,
    registrations: new Set([teammate.d1UserId]),
    statusCode: 200, subscribeCode: 200, unsubscribeCode: 200,
    heldStatus: null, heldSubscribe: null, heldUnsubscribe: null,
  };
  await page.addInitScript(({ subscription, permission, subscribed }) => {
    const device = { permission, subscribed, decline: false, subscribes: [], unsubscribes: 0, keepBrowserSubscription: false };
    window.alertsFixtureDevice = device;
    Object.defineProperty(window, "Notification", { value: { get permission() { return device.permission; } } });
    Object.defineProperty(window, "PushManager", { value: class {} });
    const browserSubscription = {
      endpoint: subscription.endpoint,
      toJSON: () => subscription,
      unsubscribe: async () => {
        device.unsubscribes += 1;
        if (!device.keepBrowserSubscription) device.subscribed = false;
        return !device.keepBrowserSubscription;
      },
    };
    const registration = Object.assign(new EventTarget(), {
      active: { state: "activated" },
      update: async () => {},
      pushManager: {
        getSubscription: async () => device.subscribed ? browserSubscription : null,
        subscribe: async ({ userVisibleOnly, applicationServerKey }) => {
          device.subscribes.push({ userVisibleOnly, applicationServerKey: Array.from(applicationServerKey) });
          if (device.decline) {
            device.decline = false;
            throw new DOMException("Dismissed fixture browser prompt", "NotAllowedError");
          }
          device.permission = "granted";
          device.subscribed = true;
          return browserSubscription;
        },
      },
    });
    Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), {
      controller: null, ready: Promise.resolve(registration),
      getRegistration: async () => registration,
      register: async () => registration,
    }) });
  }, { subscription, permission: options.permission || "default", subscribed: Boolean(options.subscribed) });
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    if (!["GET", "HEAD"].includes(route.request().method())) return route.fulfill({ status: 405 });
    return route.continue();
  });
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: state.actor } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/notifications?*", (route) => route.fulfill({ json: { ok: true, unread: 0, hasMore: false, notifications: [] } }));
  await page.route("**/api/push/*", async (route) => {
    const request = route.request();
    const operation = new URL(request.url()).pathname.split("/").at(-1);
    if (operation === "vapid-key") {
      state.vapidReads += 1;
      return route.fulfill({ json: { ok: true, publicKey: "AQID" } });
    }
    const headers = request.headers();
    const actor = headers["x-bc-expected-actor"];
    const team = headers["x-bc-expected-team"];
    const authorized = request.method() === "POST" && actor === state.actor.d1UserId && team === state.actor.teamId;
    const data = { operation, actor, team, method: request.method(), body: request.postDataJSON() };
    state.requests.push(data);
    const heldKey = "held" + operation[0].toUpperCase() + operation.slice(1);
    const held = state[heldKey];
    state[heldKey] = null;
    if (held) await held.wait;
    if (!authorized) return route.fulfill({ status: 409, json: { ok: false } });
    const code = state[operation + "Code"];
    if (code !== 200) return route.fulfill({ status: code, json: { ok: false } });
    if (operation === "subscribe") state.registrations.add(actor);
    if (operation === "unsubscribe") state.registrations.delete(actor);
    return route.fulfill({ json: { ok: true, registered: state.registrations.has(actor) } });
  });
  if (options.statusCode) state.statusCode = options.statusCode;
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  return state;
}

const requestOf = (operation, body, actor = player) => ({ operation, actor: actor.d1UserId, team: actor.teamId, method: "POST", body });

async function openAlerts(page, title) {
  await expect(homeCard(page)).toHaveAccessibleName(title);
  await homeCard(page).press("Enter");
  await expect(drawer(page)).toBeVisible();
}

test("Practice alerts Check again recovers an account-scoped status and retains keyboard focus", async ({ page, baseURL }, info) => {
  test.skip(!desktopProjects.includes(info.project.name), "Exercises the desktop player Home alert card.");
  const state = await openFixture(page, baseURL, { permission: "granted", subscribed: true, statusCode: 503 });
  await openAlerts(page, "Could not verify practice alerts");
  const check = action(page, "Check again");
  await expect(check).toBeFocused();
  const before = state.requests.length;
  const held = holdResponse();
  state.heldStatus = held;
  state.statusCode = 200;
  await check.press("Enter");
  try {
    await expect.poll(() => state.requests.length).toBe(before + 1);
    await expect(status(page)).toContainText("Checking alert settings");
    await expect(status(page).getByRole("button")).toHaveCount(0);
    await expect(status(page)).toBeFocused();
    await page.screenshot({ path: info.outputPath("practice-alerts-checking.png"), animations: "disabled", scale: "css" });
    await page.keyboard.press("Tab");
    await expect(drawer(page).getByRole("button", { name: "Mark all read", exact: true })).toBeFocused();
    await status(page).focus();
  } finally {
    held.release();
  }
  await expect(action(page, "Enable alerts")).toBeVisible();
  await expect(action(page, "Enable alerts")).toBeFocused();
  expect(state.requests).toEqual(Array(state.requests.length).fill(requestOf("status", subscription)));
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await expect(homeCard(page)).toHaveAccessibleName("Practice alerts are off");
  await expect(homeCard(page)).toBeFocused();
});

test("Practice alerts handles permission dismissal and retries device changes with exact receipts", async ({ page, baseURL }, info) => {
  test.skip(!desktopProjects.includes(info.project.name), "Exercises desktop browser notification controls.");
  await page.setViewportSize({ width: 720, height: 620 });
  const state = await openFixture(page, baseURL);
  await openAlerts(page, "Practice alerts are off");
  const enable = action(page, "Enable alerts");
  await expect(enable).toBeFocused();
  await page.evaluate(() => { window.alertsFixtureDevice.decline = true; });
  await enable.press("Enter");
  await expect.poll(() => page.evaluate(() => window.alertsFixtureDevice.subscribes.length)).toBe(1);
  await expect(enable).toBeVisible();
  await expect(enable).toBeFocused();
  expect(state.requests).toEqual([]);

  state.subscribeCode = 503;
  const held = holdResponse();
  state.heldSubscribe = held;
  await enable.press("Enter");
  try {
    await expect.poll(() => state.requests.length).toBe(1);
    await expect(status(page)).toContainText("Checking alert settings");
    await expect(status(page).getByRole("button")).toHaveCount(0);
    await expect(status(page)).toBeFocused();
  } finally {
    held.release();
  }
  const retry = action(page, "Try again");
  await expect(status(page)).toContainText("Alert setup did not finish");
  await expect(retry).toBeFocused();
  expect(state.registrations.has(player.d1UserId)).toBe(false);
  state.subscribeCode = 200;
  await retry.press("Enter");
  const turnOff = action(page, "Turn off");
  await expect(status(page)).toContainText("Practice alerts are on");
  await expect(turnOff).toBeFocused();
  expect(state.registrations.has(player.d1UserId)).toBe(true);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("practice-alerts-on.png"), animations: "disabled", scale: "css" });

  state.unsubscribeCode = 503;
  const heldTurnOff = holdResponse();
  state.heldUnsubscribe = heldTurnOff;
  await turnOff.press("Enter");
  const announcements = drawer(page).getByRole("button", { name: "Announcements", exact: true });
  try {
    await expect(status(page)).toBeFocused();
    await announcements.press("Space");
    await expect(announcements).toHaveAttribute("aria-pressed", "true");
    await expect(announcements).toBeFocused();
  } finally {
    heldTurnOff.release();
  }
  await expect(page.getByText("Could not turn off alerts. Try again.", { exact: true })).toBeVisible();
  await expect(status(page)).toContainText("Practice alerts are on");
  await expect(announcements).toBeFocused();
  expect(state.registrations.has(player.d1UserId)).toBe(true);
  expect(await page.evaluate(() => window.alertsFixtureDevice.unsubscribes)).toBe(0);

  await page.evaluate(() => { window.alertsFixtureDevice.keepBrowserSubscription = true; });
  state.unsubscribeCode = 200;
  await turnOff.press("Enter");
  await expect(status(page)).toContainText("Practice alerts are off");
  await expect(enable).toBeFocused();
  expect(Array.from(state.registrations)).toEqual([teammate.d1UserId]);
  expect(await page.evaluate(() => {
    const { subscribes, subscribed, unsubscribes } = window.alertsFixtureDevice;
    return { subscribes, subscribed, unsubscribes };
  })).toEqual({
    subscribes: Array(3).fill({ userVisibleOnly: true, applicationServerKey: [1, 2, 3] }),
    subscribed: true,
    unsubscribes: 1,
  });
  expect(state.requests).toEqual([
    requestOf("subscribe", subscription), requestOf("subscribe", subscription),
    requestOf("unsubscribe", { endpoint: subscription.endpoint }), requestOf("status", subscription),
    requestOf("unsubscribe", { endpoint: subscription.endpoint }), requestOf("status", subscription),
  ]);
  await writeFile(info.outputPath("practice-alerts-receipts.json"), JSON.stringify(state.requests, null, 2) + "\n");
  await close(page).click();
  await expect(drawer(page)).toBeHidden();
  await expect(homeCard(page)).toBeFocused();
});

test("browser-denied practice alerts preserves Updates without offering a subscription", async ({ page, baseURL }, info) => {
  test.skip(!desktopProjects.includes(info.project.name), "Exercises desktop browser permission settings.");
  const state = await openFixture(page, baseURL, { permission: "denied" });
  await openAlerts(page, "Alerts are off in browser");
  await expect(status(page)).toContainText("You can allow notifications in your device settings.");
  await expect(status(page).getByRole("button")).toHaveCount(0);
  await expect(close(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await expect(homeCard(page)).toBeFocused();
  expect(state.requests).toEqual([]);
  expect(state.vapidReads).toBe(0);
});

test("a pending alert receipt does not carry its state into another player account", async ({ page, baseURL }, info) => {
  test.skip(!desktopProjects.includes(info.project.name), "Exercises a same-device desktop player change.");
  const state = await openFixture(page, baseURL);
  state.registrations.clear();
  await openAlerts(page, "Practice alerts are off");
  const oldResponse = holdResponse();
  state.heldSubscribe = oldResponse;
  await action(page, "Enable alerts").press("Enter");
  try {
    await expect.poll(() => state.requests).toEqual([requestOf("subscribe", subscription)]);
    await expect(status(page)).toBeFocused();
    state.actor = teammate;
    await page.evaluate((actor) => {
      // Simulate the same-document auth rollover with the runtime's account
      // boundary. Changing the cookie alone would skip those event listeners.
      window.getCurrentAuthUser = () => actor;
      window.dispatchEvent(new Event("bc-auth-context-changed"));
    }, teammate);
    await expect(drawer(page)).toBeHidden();
    await expect(homeCard(page)).toHaveAccessibleName("Practice alerts are off");
    expect(state.registrations.has(teammate.d1UserId)).toBe(false);
  } finally {
    oldResponse.release();
  }
  await expect.poll(() => state.registrations.has(player.d1UserId)).toBe(true);
  await openAlerts(page, "Practice alerts are off");
  await action(page, "Enable alerts").press("Enter");
  await expect(action(page, "Turn off")).toBeFocused();
  expect(state.requests.filter(({ operation }) => operation === "subscribe")).toEqual([
    requestOf("subscribe", subscription),
    requestOf("subscribe", subscription, teammate),
  ]);
  expect(state.requests.filter(({ operation }) => operation === "status")).toContainEqual(requestOf("status", subscription, teammate));
  expect(Array.from(state.registrations)).toEqual([player.d1UserId, teammate.d1UserId]);
});

test("uninstalled iPad practice alerts gives setup guidance without a push request", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "ipad-portrait", "The Home Screen requirement applies on iPad.");
  await page.setViewportSize({ width: 810, height: 1080 });
  const state = await openFixture(page, baseURL);
  await expect(homeCard(page)).toHaveAccessibleName("Install for practice alerts");
  await homeCard(page).tap();
  await expect(drawer(page)).toBeVisible();
  const install = action(page, "How to install");
  await expect(install).toBeVisible();
  await install.click();
  const help = page.getByRole("dialog", { name: "Install BCOffense", exact: true });
  await expect(help).toContainText("Add to Home Screen");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(drawer(page)).toBeVisible();
  expect(state.requests).toEqual([]);
  expect(state.vapidReads).toBe(0);
});
