/**
 * One browser smoke test of the website (Playwright, headless Chromium):
 * sign up -> profile -> Genie chat page shows the chat, suggestions and cart panel.
 * It does not talk to Gemini, so it is free and fast.
 *
 *   npx tsx scripts/ui-smoke.ts [baseUrl]     (default http://localhost:3000)
 *
 * Needs Playwright: `npm i -D playwright && npx playwright install chromium`
 * (in this project's cloud dev box it is pre-installed globally).
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Playwright is not a project dependency (it is a large download), so it is loaded untyped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require("playwright") as { chromium: any };
const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const fail = (msg: string) => {
    throw new Error(`UI smoke failed: ${msg}`);
  };
  try {
    await page.goto(`${BASE}/signup`);
    await page.getByPlaceholder("Name").fill("Smoke Test");
    await page.getByPlaceholder("Email").fill(`smoke-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (8+ characters)").fill("smoke-test-123");
    await page.getByRole("button", { name: "Sign up" }).click();
    await page.waitForURL("**/profile", { timeout: 15_000 });
    console.log("ok  sign up -> profile page");

    await page.goto(`${BASE}/chat`);
    await page.getByText("Your cart").waitFor({ timeout: 15_000 });
    if (!(await page.getByRole("button", { name: /spicy under ₹300/ }).isVisible())) fail("suggestion chips missing");
    if (!(await page.getByPlaceholder(/vegetarian dinner/).isVisible())) fail("chat input missing");
    console.log("ok  chat page: input, suggestions and cart panel visible");

    const cart = await page.request.get(`${BASE}/api/me/cart`);
    if (!cart.ok()) fail(`cart API returned ${cart.status()}`);
    console.log("ok  cart API works with the session cookie");
    await page.screenshot({ path: process.env.SMOKE_SCREENSHOT ?? "/tmp/ui-smoke.png", fullPage: true });
    console.log("UI smoke passed");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
