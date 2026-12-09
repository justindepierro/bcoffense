// @ts-check
const { expect, test } = require("@playwright/test");
const { dismissFirstUse, login } = require("./helpers");

test.use({ serviceWorkers: "block" });

test("Player Accounts preserves invite drafts and keyboard focus during row actions", async ({ page }, testInfo) => {
  test.skip(
    process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses disposable account responses in a desktop profile.",
  );
  await login(page, { role: "admin" });
  await dismissFirstUse(page);
  const invite = new URL("/auth/accept-invite?token=disposable-account", page.url()).href;
  const players = [
    { id: "pending", email: "pending@example.test", displayName: "Pending Player", role: "player", status: "invited" },
    { id: "active", email: "active@example.test", displayName: "Active Player", role: "player", status: "active" },
  ];
  const actions = [];
  await page.route(/\/auth\/players(?:\/[^/?]+)?(?:\?|$)/, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ok: true, players } });
    const { action } = route.request().postDataJSON();
    actions.push(action);
    if (action === "copy-link" || action === "resend") {
      return route.fulfill({ json: { ok: true, inviteUrl: invite, inviteSent: false, inviteDelivery: "manual" } });
    }
    players[1].status = action === "disable" ? "disabled" : "active";
    return route.fulfill({ json: { ok: true, status: players[1].status } });
  });
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async (value) => { document.body.dataset.copiedInvite = value; },
  } }));
  const opener = page.locator('.header-action-btn[data-action="openPlayersAdmin"]');
  await opener.press("Enter");
  const accounts = page.getByRole("dialog", { name: /Player Accounts & Roster Links/ });
  const email = accounts.getByPlaceholder("Email address");
  const name = accounts.getByPlaceholder("Display name (e.g. Mike Jones)");
  const pending = accounts.locator('.pa-row[data-player-id="pending"]');
  const active = accounts.locator('.pa-row[data-player-id="active"]');
  const draft = { email: "draft@example.test", name: "Partially Entered Player" };
  await email.fill(draft.email);
  await name.fill(draft.name);

  const copy = pending.getByRole("button", { name: "Copy Link" });
  await copy.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-copied-invite", invite);
  await expect(email).toHaveValue(draft.email);
  await expect(copy).toBeFocused();

  const resend = pending.getByRole("button", { name: "Resend" });
  await resend.press("Enter");
  const delivery = page.getByRole("dialog", { name: "Invitation Email" });
  await expect(delivery.getByRole("link", { name: "Open invitation" })).toHaveAttribute("href", invite);
  await delivery.getByRole("button", { name: "OK" }).click();
  await expect(resend).toBeFocused();
  await expect(name).toHaveValue(draft.name);

  const disable = active.getByRole("button", { name: "Disable", exact: true });
  await disable.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Disable Account" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(disable).toBeFocused();
  expect(actions).toEqual(["copy-link", "resend"]);
  await disable.press("Enter");
  await confirm.getByRole("button", { name: "Disable", exact: true }).click();
  const enable = active.getByRole("button", { name: "Enable", exact: true });
  await expect(active.locator(".pa-badge")).toHaveText("Disabled");
  await expect(enable).toBeFocused();
  await enable.press("Enter");
  await expect(active.locator(".pa-badge")).toHaveText("Active");
  await expect(disable).toBeFocused();
  await expect(email).toHaveValue(draft.email);
  await expect(name).toHaveValue(draft.name);
  expect(actions).toEqual(["copy-link", "resend", "disable", "enable"]);
});
