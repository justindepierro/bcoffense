#!/usr/bin/env node

/**
 * Run the release season-release Playwright spec against a server that belongs
 * only to this invocation (fresh loopback port, same flags the gate always
 * used: both projects, one worker, no retries).
 */
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const playwrightCli = path.join(root, "tests", "node_modules", "@playwright", "test", "cli.js");

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close(() => reject(new Error("Could not allocate a local season-release port.")));
        return;
      }
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

try {
  const port = await findFreeLoopbackPort();
  const child = spawn(
    process.execPath,
    [
      playwrightCli,
      "test",
      "--config=tests/playwright.config.js",
      "--project=chromium-desktop",
      "--project=ipad-portrait",
      "--workers=1",
      "--retries=0",
      "--reporter=line",
      "tests/specs/season-release.spec.js",
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        BASE_URL: `http://127.0.0.1:${port}`,
        BCOFFENSE_E2E_PORT: String(port),
        BCOFFENSE_E2E_LOCAL: "1",
      },
      stdio: "inherit",
    },
  );
  const forward = (signal) => { if (!child.killed) child.kill(signal); };
  process.once("SIGINT", () => forward("SIGINT"));
  process.once("SIGTERM", () => forward("SIGTERM"));
  process.exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
} catch (error) {
  console.error(`Unable to run the season-release spec: ${error.message}`);
  process.exitCode = 1;
}
