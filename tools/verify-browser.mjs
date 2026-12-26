// Only install the pinned Playwright Chromium when an existing installation
// cannot launch. Do not silently substitute a different browser or skip checks.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

async function probe() {
  const browser = await chromium.launch({ headless: true });
  try { console.log(`Playwright Chromium launch verified: ${browser.version()}`); }
  finally { await browser.close(); }
}
try { await probe(); }
catch (error) {
  console.error(`Chromium not ready: ${error.message.split("\n")[0]}`);
  const args = [fileURLToPath(new URL("../node_modules/playwright/cli.js", import.meta.url)), "install"];
  if (process.platform === "linux" && process.env.QUALITYLAB_VERIFY_INSTALL_BROWSER_DEPS === "1") args.push("--with-deps");
  args.push("chromium");
  const installed = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (installed.status !== 0 || installed.error) throw new Error("Automatic Playwright Chromium installation failed");
  await probe();
}
