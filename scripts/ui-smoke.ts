/**
 * Browser smoke test of the website (Playwright, headless Chromium):
 *   the README's test logins work, then:
 *   sign up -> log out -> log in -> chat page -> send a message -> a reply renders,
 *   the tool card shows, the cart panel refreshes after the tool result, and the
 *   page throws no runtime errors. Then: dish cards and the confirmation card
 *   render (no internal ids visible), Confirm sends a clear yes, a model outage
 *   shows a friendly message with Try again, and the phone layout works.
 *   Try again repeats the message if nothing had happened yet, asks Genie to finish
 *   if a tool already ran, and is not offered once the order went through.
 *   Tapping a dish sends its name, and a tool's name opens what it sent and got back.
 *   Voice: with a fake microphone, speech fills the box but sends nothing by
 *   itself; with "Read replies aloud" on, Genie's reply goes to a fake speaker.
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
import { FINISH_REPLY } from "../src/lib/genie/consent";
import { TEST_LOGINS } from "./seed";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:3000").replace(/\/$/, "");

const stream = (chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
const tool = (id: string, toolName: string, input: object, output: object) => [
  { type: "tool-input-available", toolCallId: id, toolName, input, dynamic: true },
  { type: "tool-output-available", toolCallId: id, dynamic: true, output },
];
const text = (id: string, t: string) => [{ type: "text-start", id }, { type: "text-delta", id, delta: t }, { type: "text-end", id }];
const turn = (...steps: object[][]) =>
  stream([
    { type: "start", messageMetadata: { model: "mock" } },
    ...steps.flatMap((s) => [{ type: "start-step" }, ...s, { type: "finish-step" }]),
    { type: "finish", messageMetadata: { model: "mock", latencyMs: 1 } },
  ]);

/** Turn 1: one view_cart tool call, then a text reply. */
const viewCartTurn = () =>
  turn(
    tool("call_mock_1", "view_cart", {}, { cart_version: 0, restaurant: null, items: [], total: 0, eta_minutes: null, warnings: [] }),
    text("t1", "Mocked Genie reply: your cart is empty. What would you like to eat?"),
  );

/** Turn 2: a search (dish cards) and a preview (confirmation card). */
const dish = { dish_id: "D0008", name: "Masala Dosa (Regular)", price: 286, veg_type: "veg", jain_friendly: false, spice_level: 2, allergens: [], prep_minutes: 30, eta_minutes: 38, rating: 4.5 };
const previewTurn = () =>
  turn(
    tool("call_mock_2", "search_restaurants", { query: "dosa" }, { results: [{ restaurant_id: "R001", name: "Dosa Corner", top_dishes: [dish] }], message: "1 match" }),
    tool("call_mock_3", "preview_order", {}, {
      confirmation_id: "cf_mockSecret1", cart_version: 2, restaurant_id: "R001", restaurant_name: "Dosa Corner",
      items: [{ dish_id: "D0008", name: "Masala Dosa (Regular)", unit_price: 286, quantity: 1 }], total: 286, eta_minutes: 38,
      delivery_address: "Bengaluru city centre", over_default_budget: false, requires_second_confirmation: false, warnings: [],
      message_for_user: "Please confirm", next_step: "wait",
    }),
    text("t2", "Mocked preview: shall I place it?"),
  );

/** Turns 3 to 5: the model is down. The server ends the reply with a friendly error text. */
const failedTurn = (errorText: string, done: object[] = []) =>
  stream([{ type: "start" }, ...(done.length ? [{ type: "start-step" }, ...done, { type: "finish-step" }] : []), { type: "error", errorText }]);
const OUTAGE = "Genie's AI model is busy or unavailable right now. Nothing was ordered, and your cart is saved. Please try again in a minute.";
const outageTurn = () => failedTurn(OUTAGE);
const outageAfterAddTurn = () => failedTurn(OUTAGE, tool("call_mock_4", "add_to_cart", { dish_id: "D0008" }, { cart_version: 3, items: [], total: 286 }));
const outageAfterOrderTurn = () =>
  failedTurn(
    "Genie placed your order, but its AI model is busy or unavailable right now, so this reply was cut off.",
    tool("call_mock_5", "place_order", {}, { order_id: "ord_mock", total: 286, eta_minutes: 38, items: [{ name: "Masala Dosa (Regular)", quantity: 1 }] }),
  );

async function checkTestLogins(page: Page) {
  for (const { email, password } of TEST_LOGINS) {
    const res = await page.request.post(`${BASE}/api/auth/login`, { data: { email, password } });
    if (!res.ok()) throw new Error(`UI smoke failed: the test login ${email} returned ${res.status()}`);
  }
  await page.request.post(`${BASE}/api/auth/logout`);
  console.log("ok  the test logins from the README work");
}

async function signUpAndLogIn(page: Page) {
  const email = `smoke-${Date.now()}@example.com`;
  const password = "smoke-test-123";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE);
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByRole("heading", { name: "Create your account" }).waitFor();
  await page.goto(BASE);
  await page.getByRole("navigation").getByRole("link", { name: "Sign up" }).click();
  await page.waitForURL("**/signup");
  if (await page.getByRole("link", { name: "Sign up" }).count()) throw new Error("Signup links to itself");
  const submit = page.getByRole("button", { name: "Sign up" });
  await submit.click();
  if (!await page.getByLabel("Name").evaluate((el) => el === document.activeElement)) throw new Error("Missing name should receive focus");
  await page.getByLabel("Name").fill("Smoke Test");
  await page.getByLabel("Email").fill(email);
  const passwordField = page.getByLabel("Password");
  await passwordField.fill("short");
  await submit.click();
  if (!await passwordField.evaluate((el) => el === document.activeElement)) throw new Error("Short password was accepted");
  await passwordField.fill(password);
  await page.route("**/api/auth/signup", (r) => r.abort("failed"), { times: 1 });
  await submit.click();
  await page.getByRole("alert").filter({ hasText: "connection" }).waitFor();
  if (!await submit.isEnabled()) throw new Error("Cannot retry signup");
  await page.route("**/api/auth/signup", (r) => r.fulfill({ status: 500, contentType: "text/html", body: "<h1>Unavailable</h1>" }), { times: 1 });
  await submit.click();
  await page.getByRole("alert").filter({ hasText: "server" }).waitFor();
  if (await page.getByLabel("Email").inputValue() !== email) throw new Error("Form data lost after failed signup");
  await page.route("**/api/me/profile", (r) => r.fulfill({ status: 500, body: "offline" }), { times: 1 });
  await submit.click();
  await page.waitForURL("**/profile", { timeout: 15_000 });
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByText(email, { exact: false }).waitFor();
  await page.reload();
  await page.getByText(email, { exact: false }).waitFor();
  console.log("ok  home -> signup -> offline/HTML errors -> retry -> profile -> refresh");

  await page.getByRole("button", { name: "Log out" }).click();
  await page.waitForURL("**/login");
  await page.setViewportSize({ width: 1280, height: 810 });
  await page.goto(BASE);
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill("Duplicate");
  await page.getByLabel("Email").fill(email);
  await passwordField.fill(password);
  await submit.click();
  await page.getByRole("alert").filter({ hasText: "already exists" }).waitFor();
  await page.getByRole("main").getByRole("link", { name: "Log in" }).click();
  await page.waitForURL("**/login");
  await page.getByLabel("Email").fill(email);
  await passwordField.fill(password);
  await page.getByRole("button", { name: /log in/i }).click();
  await page.waitForURL("**/profile", { timeout: 15_000 });
  for (const path of ["/profile", "/", "/evals"]) {
    await page.goto(`${BASE}${path}`);
    const header = page.getByRole("navigation");
    await header.getByRole("button", { name: "Log out" }).waitFor();
    if (!(await header.getByRole("link", { name: "Genie", exact: true }).count())) throw new Error(`UI smoke failed: no link to Genie on ${path} after logging in`);
    if (await page.getByRole("link", { name: "Sign up" }).count()) throw new Error(`UI smoke failed: ${path} still offers Sign up after logging in`);
  }
  console.log("ok  log out -> log in, and the header knows it on every page");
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
    await checkTestLogins(page);
    await signUpAndLogIn(page);

    // Real streams send an error a moment after the last message, so the mocked ones do too.
    // A plain string, so the TypeScript compiler can't add helpers the page doesn't have.
    await page.addInitScript(`
      const realFetch = window.fetch;
      window.fetch = async (...args) => {
        const res = await realFetch(...args);
        if (!String(args[0]).includes("/api/chat")) return res;
        const [before, error] = (await res.text()).split(/(?=data: {"type":"error")/);
        const bytes = (text) => new TextEncoder().encode(text);
        const body = new ReadableStream({
          async start(c) {
            c.enqueue(bytes(before));
            if (error) { await new Promise((r) => setTimeout(r, 1000)); c.enqueue(bytes(error)); }
            c.close();
          },
        });
        return new Response(body, { status: res.status, headers: res.headers });
      };
    `);
    await page.goto(`${BASE}/chat`);
    await page.getByRole("heading", { name: "Your cart" }).waitFor({ timeout: 15_000 });
    const input = page.getByLabel("Message to Genie");
    if (!(await input.isVisible())) fail("chat input missing");
    if (!(await page.getByRole("button", { name: /spicy under ₹300/ }).isVisible())) fail("suggestion chips missing");
    console.log("ok  chat page: input, suggestions and cart panel");

    // Mock Genie: a different canned turn per request. Record what the page sends.
    const turns = [viewCartTurn, previewTurn, outageTurn, outageAfterAddTurn, outageAfterOrderTurn, previewTurn, viewCartTurn];
    const sent: string[] = [];
    await page.route("**/api/chat", (route) => {
      const body = route.request().postDataJSON() as { messages: { parts: { type: string; text?: string }[] }[] };
      sent.push(body.messages.at(-1)?.parts.find((p) => p.type === "text")?.text ?? "");
      const next = turns[Math.min(sent.length - 1, turns.length - 1)];
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" }, body: next() });
    });
    let cartCalls = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/me/cart")) cartCalls++;
    });
    await input.fill("hi Genie");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Mocked Genie reply").waitFor({ timeout: 15_000 });
    if (!(await page.getByText("view_cart").isVisible())) fail("tool name not shown");
    await page.waitForTimeout(1500);
    if (cartCalls === 0) fail("cart panel did not refresh after the tool result");
    await page.getByRole("button", { name: "view_cart" }).click();
    if (!(await page.getByText("The server answered").isVisible())) fail("a tool's name does not open its input and result");
    console.log(`ok  mocked chat reply rendered, tool shown with its details, cart refreshed (${cartCalls} call(s))`);

    await input.fill("a dosa please");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByLabel("order confirmation").waitFor({ timeout: 15_000 });
    if (!(await page.getByLabel("dish options").getByText("Masala Dosa (Regular)").isVisible())) fail("dish card not shown");
    if (await page.getByText("cf_mockSecret1").isVisible()) fail("internal confirmation id visible");
    const confirm = page.getByRole("button", { name: "Confirm", exact: true });
    if (!(await page.getByRole("button", { name: "Edit" }).isVisible()) || !(await page.getByRole("button", { name: "Cancel" }).isVisible())) fail("Edit/Cancel missing");
    console.log("ok  dish card and confirmation card (Confirm / Edit / Cancel), no internal ids visible");

    await confirm.focus(); // keyboard: Enter on the focused button
    await page.keyboard.press("Enter");
    // Next.js has its own (empty) role=alert route announcer, so pick ours by its text.
    const alert = page.getByRole("alert").filter({ hasText: "Nothing was ordered" });
    await alert.waitFor({ timeout: 15_000 });
    if (sent[2] !== "Yes, place the order") fail(`Confirm sent "${sent[2]}"`);
    const alertText = await alert.innerText();
    if (!/busy or unavailable/.test(alertText) || !(await page.getByRole("button", { name: "Try again" }).isVisible())) fail(`outage message or Try again missing: "${alertText}"`);
    console.log("ok  Confirm (keyboard) sends a clear yes; a model outage shows a friendly message with Try again");

    const tryAgain = page.getByRole("button", { name: "Try again" });
    await tryAgain.click(); // nothing had happened yet: the same message goes out again
    await page.getByText("add_to_cart").waitFor({ timeout: 15_000 });
    if (sent[3] !== "Yes, place the order") fail(`Try again sent "${sent[3]}" instead of the same message`);
    await tryAgain.click(); // a dish was added before the failure: repeating the message could add it twice
    await page.getByLabel("order placed").waitFor({ timeout: 15_000 });
    if (sent[4] !== FINISH_REPLY) fail(`Try again after a tool ran sent "${sent[4]}"`);
    await page.getByRole("alert").filter({ hasText: "Genie placed your order" }).waitFor({ timeout: 15_000 });
    if (await tryAgain.isVisible()) fail("Try again offered although the order went through");
    const inView = () => {
      const box = document.querySelector("[role=log] [role=alert]")!;
      return box.getBoundingClientRect().bottom <= box.closest("[role=log]")!.getBoundingClientRect().bottom;
    };
    await page.waitForFunction(inView, null, { timeout: 5_000 }).catch(() => fail("the error box is below the visible part of the chat"));
    console.log("ok  Try again never repeats work: same message, then 'finish', then not offered after an order; the error box is in view");

    if (!(await page.getByRole("heading", { name: "Your cart" }).isVisible())) fail("page broke after sending a message");
    if (await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight) > 1) fail("the whole page scrolls, not only the messages");
    if (errors.length) fail(`browser errors: ${errors.join(" | ")}`);
    console.log("ok  no browser runtime errors");
    await page.screenshot({ path: process.env.SMOKE_SCREENSHOT ?? "/tmp/ui-smoke.png", fullPage: true });

    // Phone layout: the cart folds into a one-line summary that opens the panel.
    await page.setViewportSize({ width: 390, height: 844 });
    // The buttons are in the HTML before React runs, and a tap that early does nothing. The page asks for the cart once React runs.
    const cartLoaded = page.waitForResponse("**/api/me/cart", { timeout: 15_000 });
    await page.reload();
    await cartLoaded;
    const cartHeading = page.getByRole("heading", { name: "Your cart" });
    if (await cartHeading.isVisible()) fail("cart panel should be folded on a phone");
    await page.getByRole("button", { name: /show cart/i }).click();
    await cartHeading.waitFor({ timeout: 5_000 }).catch(() => fail("cart panel did not open on a phone"));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) fail(`page scrolls sideways on a phone (${overflow}px)`);
    await page.getByRole("button", { name: /hide cart/i }).click();
    await input.fill("a dosa please");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByLabel("dish options").getByRole("button", { name: "Masala Dosa (Regular)" }).click();
    await page.getByText("Mocked Genie reply").waitFor({ timeout: 15_000 });
    if (sent.at(-1) !== "Masala Dosa (Regular) from Dosa Corner, please") fail(`tapping a dish sent "${sent.at(-1)}"`);
    console.log("ok  phone layout: cart summary opens the panel, no sideways scrolling, tapping a dish sends its name");

    // Voice, with a fake microphone and speaker (headless Chromium has neither).
    // A plain string, so the TypeScript compiler can't add helpers the page doesn't have.
    await page.addInitScript(`
      window.__spoken = [];
      function FakeRecognition() { this.lang = ""; this.onresult = null; this.onend = null; this.onerror = null; }
      FakeRecognition.prototype.start = function () {
        var self = this;
        window.__micLang = this.lang;
        setTimeout(function () {
          var result = [{ transcript: "two masala dosas please" }];
          result.isFinal = true;
          if (self.onresult) self.onresult({ resultIndex: 0, results: [result] });
          if (self.onend) self.onend();
        }, 100);
      };
      FakeRecognition.prototype.stop = function () { if (this.onend) this.onend(); };
      FakeRecognition.prototype.abort = FakeRecognition.prototype.stop;
      window.SpeechRecognition = FakeRecognition; // newer Chromium also has the unprefixed name
      window.webkitSpeechRecognition = FakeRecognition;
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: { speak: function (u) { window.__spoken.push(u.text); }, cancel: function () {}, getVoices: function () { return []; } },
      });
    `);
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.reload();
    const mic = page.getByRole("button", { name: "Speak your order" });
    await mic.waitFor({ timeout: 15_000 });
    const sentBefore = sent.length;
    await mic.click();
    await page.getByText("Nothing is sent until you do").waitFor({ timeout: 5_000 }).catch(async () => {
      const note = await page.getByRole("status").allInnerTexts();
      const box = await page.getByLabel("Message to Genie").inputValue();
      fail(`no voice note; status=${JSON.stringify(note)} box="${box}"`);
    });
    if ((await page.getByLabel("Message to Genie").inputValue()) !== "two masala dosas please") fail("speech did not fill the message box");
    if (sent.length !== sentBefore) fail("speech sent a message by itself");
    if ((await page.evaluate(() => (window as unknown as { __micLang: string }).__micLang)) !== "en-IN") fail("mic not in Indian English");
    console.log("ok  voice input fills the box (en-IN) and sends nothing by itself");

    await page.getByLabel("Read replies aloud").check();
    await page.getByRole("button", { name: "Send" }).click();
    await page.waitForFunction(() => ((window as unknown as { __spoken: string[] }).__spoken ?? []).length > 0, null, { timeout: 15_000 });
    const spoken = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
    if (!spoken[0].includes("Mocked Genie reply")) fail(`read aloud spoke "${spoken[0]}"`);
    console.log("ok  'Read replies aloud' speaks Genie's reply");
    if (errors.length) fail(`browser errors: ${errors.join(" | ")}`);
    console.log("UI smoke passed");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
