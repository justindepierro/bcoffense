// @ts-check
const { expect, test } = require("@playwright/test");

test("the signed-out desktop app opens the password reset form with the keyboard", async ({ page }, testInfo) => {
  test.skip(
    process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses the signed-out loopback desktop shell and the real password reset form.",
  );
  const { onRequest: renderReset } = await import("../../functions/auth/reset-password.js");
  await page.route("**/auth/reset-password", async (route) => {
    const response = await renderReset({ request: new Request(route.request().url()), env: {} });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });

  await page.goto("/");
  const signIn = page.locator("#authLoginOverlay");
  const reset = signIn.getByRole("link", { name: "Forgot password?" });
  await expect(reset).toHaveAttribute("href", "/auth/reset-password");
  await reset.press("Enter");
  await expect(page).toHaveURL(/\/auth\/reset-password$/);
  await expect(page.getByRole("heading", { name: "Forgot Password?" })).toBeVisible();
  await expect(page.getByLabel("Email Address")).toHaveAttribute("type", "email");
  await expect(page.getByRole("button", { name: "Send Reset Link" })).toBeVisible();
});
