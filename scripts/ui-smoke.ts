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
 *   Tapping a dish sends its name once, or joins the message that is being written.
 *   Only the newest menu can be tapped, and none while an order waits for a yes.
 *   ₹2,001 needs two separate yeses. An opened tool shows no ids and no address.
 *   Four screen widths, from 320 to 1366 pixels: nothing scrolls sideways, and the
 *   message box and Confirm can be reached and have a visible keyboard focus.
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
import { chromium, type Locator, type Page } from "playwright";
import latest from "../evals/results/latest.json";
import { FINISH_REPLY } from "../src/lib/genie/consent";
import { TEST_LOGINS } from "./seed";

const fail = (msg: string): never => {
  throw new Error(`UI smoke failed: ${msg}`);
};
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
const ADDRESS = "Flat 12, 4th Cross, Indiranagar";
/** Genie may write anything into a search, so the tool details must not repeat it. */
const QUERY = "dosa near 42 Sample Road, Test Colony";
const search = (id: string, restaurant: string, dishes: object[]) =>
  tool(id, "search_restaurants", { query: QUERY, max_price: 300 }, { results: [{ restaurant_id: "R001", name: restaurant, top_dishes: dishes }], message: "1 match" });
const preview = (id: string, unitPrice: number, quantity: number) =>
  tool(id, "preview_order", {}, {
    confirmation_id: "cf_mockSecret1", cart_version: 2, restaurant_id: "R001", restaurant_name: "Dosa Corner",
    items: [{ dish_id: "D0008", name: "Masala Dosa (Regular)", unit_price: unitPrice, quantity }], total: unitPrice * quantity, eta_minutes: 38,
    delivery_address: ADDRESS, over_default_budget: false, requires_second_confirmation: unitPrice * quantity > 2000, warnings: [],
    message_for_user: `Please confirm cf_mockSecret1 for ${ADDRESS}`, next_step: "wait",
  });
const searchTurn = () => turn(search("call_mock_6", "Dosa Corner", [dish]), text("t6", "Mocked search: which one?"));
const previewTurn = () => turn(search("call_mock_2", "Dosa Corner", [dish]), preview("call_mock_3", 286, 1), text("t2", "Mocked preview: shall I place it?"));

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

const inside = async (page: Page, target: Locator) => {
  const box = (await target.boundingBox()) ?? fail("a needed part of the page is not visible");
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize()!.width && box.y + box.height <= page.viewportSize()!.height;
};
const WIDTHS = [[320, 640], [390, 844], [768, 1024], [1366, 768]] as const;
/** Runs a check at every width. The page itself must never scroll sideways. */
async function atEveryWidth(page: Page, name: string, check: (width: number) => Promise<void>) {
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await check(width);
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (extra > 0) fail(`${name} scrolls sideways at ${width}px (${extra}px too wide)`);
  }
}
/** The element that has the keyboard focus must show it. The message box shows it on the frame around it. */
const focusIsVisible = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement!;
    return [el, el.closest("form")].some((e) => e && getComputedStyle(e).outlineStyle !== "none" && parseFloat(getComputedStyle(e).outlineWidth) >= 2);
  });

async function checkPublicPages(page: Page) {
  await page.goto(BASE);
  await page.getByRole("heading", { name: "Good food. Your rules." }).waitFor();
  const start = page.getByRole("link", { name: "Create an account" });
  const picture = page.getByRole("img", { name: /masala dosa on a banana leaf/ });
  await atEveryWidth(page, "the homepage", async (width) => {
    for (const part of [start, page.getByRole("main").getByRole("link", { name: "Log in" }), page.getByText("Simulated orders · No payment taken")]) {
      if (!(await inside(page, part))) fail(`an action is not on the first screen of the homepage at ${width}px`);
    }
    if (width < 1024 && (await picture.boundingBox())!.y < (await start.boundingBox())!.y) fail(`the picture comes before the main action at ${width}px`);
  });
  if (!(await picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && new URL(img.currentSrc).origin === location.origin))) fail("the homepage picture did not load from this site");
  if (!(await page.getByText("Example order").isVisible()) || !(await page.getByText("Dishes tagged with your allergens are blocked").first().isVisible())) fail("the example or a rule is missing on the homepage");
  const code = page.getByText("ALLERGEN_CONFLICT");
  if (await code.isVisible()) fail("error codes are open on the homepage");
  await page.getByText("For developers").click();
  if (!(await code.isVisible()) || !(await page.getByText("POST /api/eval/token").isVisible())) fail("the developer section does not open");
  await atEveryWidth(page, "the open developer section", async () => {});
  await page.goto(BASE);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if (!(await focusIsVisible(page))) fail(`no visible keyboard focus on part ${i + 1} of the homepage`);
  }
  for (const path of ["/signup", "/login", "/evals"]) {
    await page.goto(BASE + path);
    await atEveryWidth(page, path, async () => {});
  }
  // The headline must be the saved run, with the version that it tested.
  const all = latest.summary.All;
  const newest = (await page.getByRole("region", { name: "Newest run" }).innerText()).replace(/\s+/g, " ");
  for (const fact of [`app version ${latest.run.commit}`, `${all.success} of ${all.cases} requests handled as asked`, `${all.constraint_violations} constraint violations`]) {
    if (!newest.includes(fact)) fail(`the evaluation dashboard does not say "${fact}"`);
  }
  console.log("ok  homepage, signup, login and evals at 320, 390, 768 and 1366px: no sideways scrolling, actions first, developer section, focus");
}

/** From now on Genie answers with these turns, one per message. Returns the texts and the whole requests the page sends. */
async function genieAnswers(page: Page, turns: string[]) {
  const sent: string[] = [];
  const requests: string[] = [];
  await page.unroute("**/api/chat");
  await page.route("**/api/chat", (route) => {
    const body = route.request().postDataJSON() as { messages: { parts: { type: string; text?: string }[] }[] };
    requests.push(JSON.stringify(body));
    sent.push(body.messages.at(-1)?.parts.find((p) => p.type === "text")?.text ?? "");
    const next = turns.shift();
    return next ? route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" }, body: next }) : route.abort();
  });
  return { sent, requests };
}

/** Menus, drafts, the ₹2,000 rule and the tool details, in one long mocked chat. */
async function checkChoices(page: Page) {
  const idli = { ...dish, dish_id: "D0100", name: "Idli Sambar" };
  const vada = { ...dish, dish_id: "D0101", name: "Medu Vada", price: 380 };
  const many = [dish, ...Array.from({ length: 6 }, (_, i) => ({ ...dish, dish_id: `D020${i}`, name: `Rava Upma ${i + 1}` }))];
  const { sent, requests } = await genieAnswers(page, [
    turn(search("s1", "Dosa Corner", many), text("a1", "First ideas.")),
    // Two searches in one reply: the idli costs less in the second one, and the vada is only in the first one.
    turn(search("s2", "Idli House", [{ ...idli, price: 270 }, vada]), search("s3", "Idli House", [{ ...idli, price: 250 }]), text("a2", "More ideas.")),
    turn(preview("p1", 2001, 1), text("a3", "Shall I place the big order?")),
    turn(tool("o1", "place_order", { confirmation_id: "cf_mockSecret1" }, { error: { code: "HIGH_VALUE_CONFIRMATION_REQUIRED", message: `Ask again with chl_mockSecret2 for ${ADDRESS}`, amount: 2001, challenge_id: "chl_mockSecret2" } }), text("a4", "Is the amount right?")),
    turn(tool("o2", "place_order", { confirmation_id: "cf_mockSecret1", challenge_id: "chl_mockSecret2" }, { order_id: "ord_mockSecret3", total: 2001, eta_minutes: 38, items: [{ name: "Masala Dosa (Regular)", quantity: 1 }] }), text("a5", "The big order is placed.")),
    turn(preview("p2", 1000, 2), text("a6", "Shall I place the second order?")),
    turn(tool("o3", "place_order", { confirmation_id: "cf_mockSecret1" }, { order_id: "ord_mockSecret4", total: 2000, eta_minutes: 38, items: [{ name: "Masala Dosa (Regular)", quantity: 2 }] }), text("a7", "The second order is placed.")),
    turn(preview("p3", 286, 1), text("a8", "Shall I place the third order?")),
    turn(text("a9", "Cancelled.")),
  ]);
  const input = page.getByLabel("Message to Genie");
  const menus = page.getByLabel("dish options");
  const expectSent = async (reply: string, message: string, what: string) => {
    await page.getByText(reply).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    if (sent.at(-1) !== message) fail(`${what} sent "${sent.at(-1)}"`);
  };
  const before = async (what: string, count: number) => {
    await page.waitForTimeout(300);
    if (sent.length !== count) fail(`${what} sent "${sent.at(-1)}"`);
  };

  await page.goto(`${BASE}/chat`);
  await page.getByRole("heading", { name: "Your cart" }).waitFor({ timeout: 15_000 });
  await input.fill("a dosa please");
  await input.press("Enter");
  await expectSent("First ideas.", "a dosa please", "Enter");
  const oldDosa = menus.first().getByRole("button", { name: "Masala Dosa (Regular)" });
  await menus.first().getByText("Tap a dish to choose it").waitFor();
  await oldDosa.dblclick(); // a quick second tap must not order twice
  await expectSent("More ideas.", "Masala Dosa (Regular) from Dosa Corner, please", "tapping a dish");
  await before("a double tap", 2);

  // Two searches: the first menu can only be read now.
  const tryOldMenus = async (count: number, when: string) => {
    for (const button of await menus.getByRole("button", { name: /Dosa|Idli|Vada|Upma/ }).all()) {
      if (await button.isEnabled()) fail(`an old dish can be tapped ${when}`);
      await button.click({ force: true });
      await button.evaluate((el: HTMLElement) => el.focus());
      await page.keyboard.press("Enter");
    }
    await before(`an old dish ${when}`, count);
  };
  if (await oldDosa.isEnabled()) fail("a dish of the first search can still be tapped after the second one");
  if (!(await menus.first().getByText("Earlier suggestions").isVisible()) || (await page.getByText("Tap a dish to choose it").count()) !== 1) fail("the hints of the old and the new menu are wrong");
  await menus.first().getByRole("button", { name: "Show 1 more" }).click();
  if (!(await menus.first().getByText("Rava Upma 6").isVisible())) fail("an old menu does not show its other dishes");

  const [middle, latest] = [menus.nth(1), menus.nth(2)];
  const vadaRow = middle.getByRole("button", { name: "Medu Vada" });
  if ((await menus.count()) !== 3 || (await vadaRow.isEnabled()) || !(await middle.getByText("Earlier suggestions").isVisible())) fail("a dish of the earlier search in the same reply can be tapped");
  await vadaRow.click({ force: true });
  await before("a dish of the earlier search", 2);
  if ((await page.getByText("Idli Sambar").count()) !== 1 || !(await latest.getByText("₹250").isVisible()) || (await page.getByText("₹270").count())) fail("a dish found twice does not show its newest price");

  // A message is being written: the dish joins it, and only Send sends it.
  await input.fill("Also, no dairy");
  await menus.last().getByRole("button", { name: "Idli Sambar" }).click();
  await menus.last().getByRole("button", { name: "Idli Sambar" }).click();
  const joined = "Also, no dairy. Idli Sambar from Idli House, please";
  if ((await input.inputValue()) !== joined) fail(`the draft became "${await input.inputValue()}"`);
  if (!(await input.evaluate((el) => el === document.activeElement))) fail("the message box is not focused after a dish joined the draft");
  await before("a dish tapped next to a draft", 2);
  await page.getByRole("button", { name: "Send" }).click();
  await expectSent("Shall I place the big order?", joined, "Send");
  if (await input.inputValue()) fail("the message box is not empty after Send");
  console.log("ok  one tap sends one message; a draft stays, gets the dish once and is only sent by Send; old menus can be read, not tapped");

  // A bill waits: no dish can be tapped. Edit keeps a draft and sends nothing.
  await tryOldMenus(3, "while a bill waits");
  if (await page.getByText("Tap a dish to choose it").count()) fail("a menu asks for a tap while a bill waits");
  const bill = page.getByLabel("order confirmation");
  if (!(await bill.getByText(ADDRESS).isVisible())) fail("the bill does not show the delivery address");
  await input.fill("without onions");
  await page.getByRole("button", { name: "Edit" }).click();
  if ((await input.inputValue()) !== "without onions" || !(await input.evaluate((el) => el === document.activeElement))) fail("Edit lost the draft or the focus");
  await input.fill("");
  await page.getByRole("button", { name: "Edit" }).click();
  if (!(await input.inputValue()).startsWith("Change my order")) fail("Edit does not start a message");
  await input.fill("");
  await before("Edit", 3);

  const confirm = page.getByRole("button", { name: "Confirm", exact: true });
  await atEveryWidth(page, "the chat with a bill", async (width) => {
    for (const button of [page.getByRole("button", { name: "Send" }), confirm]) {
      await button.scrollIntoViewIfNeeded();
      await button.focus();
      if (!(await inside(page, button)) || (await button.boundingBox())!.height < 44) fail(`Send or Confirm can't be reached at ${width}px`);
    }
    await page.keyboard.press("Tab");
    if (!(await focusIsVisible(page))) fail(`no visible focus after Confirm at ${width}px`);
    await input.focus();
    if (!(await inside(page, input)) || !(await focusIsVisible(page))) fail(`the message box can't be reached at ${width}px`);
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  console.log("ok  while a bill waits no dish can be tapped, Edit keeps a draft, and Confirm and the message box are reachable at all four widths");

  // ₹2,001: the first yes brings the amber question, only the second one places the order.
  await confirm.dblclick();
  await expectSent("Is the amount right?", "Yes, place the order", "Confirm");
  await before("a double tap on Confirm", 4);
  const second = page.getByLabel("high value confirmation");
  if (!(await second.getByText("Second confirmation required").isVisible()) || !(await second.getByText("₹2,001", { exact: true }).isVisible())) fail("the second confirmation or its amount is missing");
  const chip = page.getByRole("button", { name: /^place_order/ });
  const amber = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--color-turmeric)";
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  const colourOf = (el: Locator) => el.evaluate((e) => getComputedStyle(e).color);
  if ((await colourOf(chip.getByText("Second confirmation required"))) !== amber || (await colourOf(second.getByText("Second confirmation required"))) !== amber) fail("the second confirmation is not amber");
  if ((await page.getByText(/refused/).count()) || (await page.getByLabel("order placed").count())) fail("₹2,001 looks refused or already placed after the first yes");
  if (await confirm.count()) fail("the first Confirm button still works after the first yes");
  await tryOldMenus(4, "while the second confirmation waits");
  await page.getByRole("button", { name: "Confirm ₹2,001" }).dblclick();
  await expectSent("The big order is placed.", "Yes, I confirm the higher amount. Place it.", "the second Confirm");
  await before("a double tap on the second Confirm", 5);
  if ((await page.getByLabel("order placed").count()) !== 1 || (await page.getByRole("button", { name: /^Confirm|^Cancel|^Edit/ }).count())) fail("the order is not placed once, or an old button still works");
  await tryOldMenus(5, "after an order");

  // ₹2,000: one yes is enough. A new bill works again after an order.
  await input.fill("the same for two");
  await input.press("Enter");
  await expectSent("Shall I place the second order?", "the same for two", "Enter");
  await confirm.click();
  await expectSent("The second order is placed.", "Yes, place the order", "Confirm");
  if ((await page.getByLabel("order placed").count()) !== 2 || (await second.count()) !== 1) fail("₹2,000 did not follow the normal checkout");
  await input.fill("one more");
  await input.press("Enter");
  await expectSent("Shall I place the third order?", "one more", "Enter");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expectSent("Cancelled.", "No, cancel it.", "Cancel");
  console.log("ok  ₹2,001 asks a second time in amber and is placed by the second yes only, ₹2,000 needs one yes, Cancel works, double taps send once");

  // The tool details: useful facts, nothing private. What goes back to Genie is still complete.
  const shown: string[] = [];
  for (const name of [/^search_restaurants/, /^preview_order/, /^place_order.*required/]) {
    const step = page.getByRole("button", { name }).first();
    await step.click();
    const details = page.getByText("The server answered").locator("..");
    shown.push(await details.innerText());
    await step.click();
  }
  const trace = shown.join("\n");
  for (const secret of ["cf_mockSecret1", "chl_mockSecret2", "ord_mockSecret", ADDRESS, "Indiranagar", "D0008", "R001", QUERY, "Sample Road", "Test Colony"]) {
    if (trace.includes(secret)) fail(`the tool details show "${secret}"`);
    if (!["ord_mockSecret", "Indiranagar"].includes(secret) && !requests.at(-1)!.includes(secret)) fail(`"${secret}" is missing in the chat history that goes back to Genie`);
  }
  for (const fact of ["search words: (hidden)", "price up to: ₹300", "Masala Dosa (Regular) · ₹286 · 38 min", "1 × Masala Dosa (Regular) · ₹2,001", "arrives in: 38 min", "code: HIGH_VALUE_CONFIRMATION_REQUIRED", "amount: ₹2,001"]) {
    if (!trace.includes(fact)) fail(`the tool details miss "${fact}"`);
  }
  console.log("ok  opened tools show dishes, prices, times and codes, but no ids and no address; the chat history is unchanged");
  await page.unroute("**/api/chat");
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
    if (path === "/" && !(await page.getByRole("link", { name: "Chat with Genie" }).isVisible())) fail("the homepage has no link to the chat after logging in");
  }
  console.log("ok  log out -> log in, and the header knows it on every page");
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await checkTestLogins(page);
    await checkPublicPages(page);
    await signUpAndLogIn(page);
    await checkChoices(page);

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
    const turns = [viewCartTurn, previewTurn, outageTurn, outageAfterAddTurn, outageAfterOrderTurn, searchTurn, viewCartTurn];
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
    // The spoken words are a draft too: an idea that is tapped now joins them.
    await page.getByRole("button", { name: "Get me a light lunch" }).click();
    if ((await page.getByLabel("Message to Genie").inputValue()) !== "two masala dosas please. Get me a light lunch") fail("a tapped idea did not join the spoken words");
    await page.waitForTimeout(300);
    if (sent.length !== sentBefore) fail("speech or a tapped idea sent a message by itself");
    if ((await page.evaluate(() => (window as unknown as { __micLang: string }).__micLang)) !== "en-IN") fail("mic not in Indian English");
    console.log("ok  voice input fills the box (en-IN), a tapped idea joins it, and nothing is sent by itself");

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
