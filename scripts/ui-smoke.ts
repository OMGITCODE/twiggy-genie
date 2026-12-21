/**
 * Browser smoke test of the website (Playwright, headless Chromium):
 *   sign up -> log out -> log in -> chat page -> send a message -> a reply renders,
 *   the tool card shows, the cart panel refreshes after the tool result, and the
 *   page throws no runtime errors.
 *
 * The Genie reply is MOCKED (a canned /api/chat stream in the real streaming
 * format), so the test needs no Gemini key, costs nothing and is repeatable.
 *
 *   npm run ui:smoke [-- baseUrl]        (default http://localhost:3000)
 *
 * Playwright is a pinned dev dependency. First time on a new machine:
 *   npx playwright install chromium
 */
import { chromium, type Page } from "playwright";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:3000").replace(/\/$/, "");

/** A recorded-style Genie turn: one view_cart tool call, then a text reply. */
function mockedChatStream(): string {
  const chunks = [
    { type: "start", messageMetadata: { model: "mock" } },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call_mock_1", toolName: "view_cart", input: {}, dynamic: true },
    {
      type: "tool-output-available",
      toolCallId: "call_mock_1",
      dynamic: true,
      output: { cart_version: 0, restaurant: null, items: [], total: 0, eta_minutes: null, warnings: [] },
    },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: "Mocked Genie reply: your cart is empty. " },
    { type: "text-delta", id: "t1", delta: "What would you like to eat?" },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish", messageMetadata: { model: "mock", latencyMs: 1 } },
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

async function signUpAndLogIn(page: Page) {
  const email = `smoke-${Date.now()}@example.com`;
  const password = "smoke-test-123";
  await page.goto(`${BASE}/signup`);
  await page.getByPlaceholder("Name").fill("Smoke Test");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (8+ characters)").fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.waitForURL("**/profile", { timeout: 15_000 });
  console.log("ok  sign up -> profile page");

  await page.request.post(`${BASE}/api/auth/logout`);
  await page.goto(`${BASE}/login`);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: /log in/i }).click();
  await page.waitForURL("**/profile", { timeout: 15_000 });
  console.log("ok  log out -> log in");
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const fail = (msg: string) => {
    throw new Error(`UI smoke failed: ${msg}`);
  };
  try {
    await signUpAndLogIn(page);

    await page.goto(`${BASE}/chat`);
    await page.getByRole("heading", { name: "Your cart" }).waitFor({ timeout: 15_000 });
    const input = page.getByPlaceholder(/vegetarian dinner/);
    if (!(await input.isVisible())) fail("chat input missing");
    if (!(await page.getByRole("button", { name: /spicy under ₹300/ }).isVisible())) fail("suggestion chips missing");
    console.log("ok  chat page: input, suggestions and cart panel");

    // Mock Genie, then count cart refreshes caused by the tool result.
    await page.route("**/api/chat", (route) =>
      route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" }, body: mockedChatStream() }),
    );
    let cartCalls = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/me/cart")) cartCalls++;
    });
    await input.fill("hi Genie");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Mocked Genie reply").waitFor({ timeout: 15_000 });
    if (!(await page.getByText("view_cart").isVisible())) fail("tool card not shown");
    await page.waitForTimeout(1500);
    if (cartCalls === 0) fail("cart panel did not refresh after the tool result");
    console.log(`ok  mocked chat reply rendered, tool card shown, cart refreshed (${cartCalls} call(s))`);

    if (!(await page.getByRole("heading", { name: "Your cart" }).isVisible())) fail("page broke after sending a message");
    if (errors.length) fail(`browser errors: ${errors.join(" | ")}`);
    console.log("ok  no browser runtime errors");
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
