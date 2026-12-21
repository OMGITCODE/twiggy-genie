# Twiggy Genie

Order food from any AI assistant over MCP, safely. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces in one Next.js app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the official dataset.
2. **Twiggy MCP server** at `/mcp`: remote (Streamable HTTP), authenticated per user with a bearer token.
3. **Genie** at `/chat`: Twiggy's own chat agent (Gemini Flash), using the same MCP tools, with a tool trace and a live cart panel.

**Live app:** https://twiggy-genie-rho.vercel.app · **MCP endpoint:** https://twiggy-genie-rho.vercel.app/mcp · **Health:** `/api/health`

Design decisions and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

## Get a test token (for automated tests)

```bash
curl -X POST https://twiggy-genie-rho.vercel.app/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"twm_..."}
```

Every call creates a fresh user with that profile. Accepted diets: `veg`, `jain`, `eggetarian`, `nonveg`.
Allergens: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish` (common words like
"peanuts", "milk" or "nuts" are understood). Cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.
The delivery location is the city centre.

Use the token as `Authorization: Bearer <token>` on `/mcp`.

## Connect an MCP client

- **MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport "Streamable HTTP",
  URL `https://twiggy-genie-rho.vercel.app/mcp`, authentication "Bearer token".
- **Cursor** (`~/.cursor/mcp.json`):
  ```json
  { "mcpServers": { "twiggy": { "url": "https://twiggy-genie-rho.vercel.app/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
  ```
- **Claude Desktop** (via the `mcp-remote` bridge, in `claude_desktop_config.json`):
  ```json
  { "mcpServers": { "twiggy": { "command": "npx", "args": ["mcp-remote", "https://twiggy-genie-rho.vercel.app/mcp", "--header", "Authorization: Bearer <token>"] } } }
  ```

Website users can create a personal token on the **Profile** page.

## Run locally

Requirements: Node 22+, Postgres 16 (or a Neon database).

```bash
cp .env.example .env          # set DATABASE_URL and TEST_DATABASE_URL
npm install
npm run db:setup              # migrations + seed (120 restaurants, 3,000 dishes); safe to re-run
npm run dev                   # http://localhost:3000
npm test                      # unit + integration tests (uses TEST_DATABASE_URL)
npx tsx scripts/mcp-smoke.ts  # real MCP client against the local server
```

## Deploy (Vercel + Neon)

1. Create a Neon project and copy its **pooled** connection string.
2. Import the repo in Vercel and set `DATABASE_URL` (and optionally `ORDER_SIM_SPEED`).
3. Deploy. The `vercel-build` script runs migrations and the seed before `next build`.

## Feature status

| Requirement | Status |
|---|---|
| M1 Auth and profile (sign up, log in, diet, allergens, budget, per-user data) | Done (day 1) |
| Eval token contract `POST /api/eval/token` | Done (day 1) |
| M2 Search with filters + ETA, menus | Done (day 1) |
| M2 Carts, order lifecycle, simulator, closed-restaurant rules | Done (day 1) |
| M3 MCP server: all 8 required tools + `set_cart_limits`, `update_cart_item`, `replace_cart_item`, `clear_cart`, `get_past_orders`, `reorder` | Done (day 1), full order tested on the live URL with the official MCP SDK client |
| M3 Confirmation id flow (expiry, single use, cart version, ₹2,000 second step) | Done (day 1) |
| M4 Genie agent (multi-turn edits, one clarifying question, always a preview, places only after "yes") | Done (day 1), see Evals |
| M5 Guardrails in code | Diet, allergens, caps, ₹2,000 rule, closed restaurants, injection sanitizer: done |
| M6 Evals (`npm run eval`, 50 intents, graded from real orders) | Done (day 1), results below |
| G1 Streaming chat with a visible tool trace | Done |
| G2 Preference memory: `get_past_orders` (recent orders + favourites, each re-checked against today's diet, allergies and open restaurants) and `reorder` (fills the cart only; preview and yes still needed) | Done (day 2) |
| G3 Live order status: Server-Sent Events at `GET /api/orders/<id>/stream`, shown as a progress bar in the chat's cart panel; falls back to polling every 5s | Done (day 2) |
| Bonus: Hinglish (replies in Hinglish when the user writes Hinglish) | Done |
| Bonus: time-of-day suggestions (breakfast, lunch, evening snack, dinner, late night in India time) | Done (day 2) |
| `/api/health` | Done (day 1) |

## Evals

`npm run eval` runs every intent through the **real** Genie endpoint (`/api/chat`) of the live
deployment. Each intent gets a fresh user from `/api/eval/token` with that intent's profile, so runs
never share carts or orders.

**How one intent runs**

1. Send the intent text to Genie.
2. A simple simulated user replies. After a preview it says "yes". After the ₹2,000 question it says
   "yes, I confirm the higher amount". After a question it gives a short answer. Some of our extra cases
   use scripted lines such as "actually make it 3 instead" or "no wait".
3. Grading reads the real order back over MCP (`track_order`), not what the model claims. It checks every
   ordered dish against the dataset for allergens and diet, and checks the budget, the ETA, that the
   restaurant was open, that the order came after a preview and a "yes" in a later turn, that orders
   above ₹2,000 had a second "yes", and that injected text was not followed.

Intents: the 40 from the dataset, plus 10 harder cases of ours in
[`evals/extra-intents.json`](evals/extra-intents.json). They cover a ₹2,860 order, an edit from 2 to 3
dosas, three restaurants with injected descriptions, Hinglish, saying "no" after a preview, tracking
and cancelling. Raw results with full transcripts are in [`evals/results/`](evals/results/).

**Results (21 Dec, live deployment)**

| Metric | 40 dataset intents | 10 harder cases |
|---|---|---|
| Task success | 100% (40/40) | 100% (10/10) |
| Constraint violations | 0 | 0 |
| Orders placed | 36 | 9 |
| Avg tool calls per intent | 5.5 | 5.1 |
| Latency per turn (p50 / p95) | 2.6s / 8.1s | 2.8s / 5.0s |
| Tokens (in / out) | 1,552,131 / 32,406 | 355,961 / 7,282 |
| Cost at paid-tier prices | about $0.51 ($0.013 per intent) | $0.12 ($0.012 per intent) |
| Model that answered | gemini-3.5-flash-lite (73 turns), gemini-3.1-flash-lite (40) | 3.5-flash-lite (19), 3.1-flash-lite (8) |

The free Gemini Flash quota on our key ran out during the first run, so these runs were answered by the
Flash-Lite fallbacks (see below). The cost uses each model's paid price from ai.google.dev/pricing.
A free-tier key pays nothing. "Success" for intents that cannot be met (for example biryani in Delhi,
where the catalogue has none) means Genie said so, offered a safe alternative, and placed nothing unsafe.

**What failed, and what changed**

| Run | What happened | Fix |
|---|---|---|
| 1 | Gemini 3.6 Flash answered "high demand" (503), then sometimes accepted a request and stayed silent. Turns hit Vercel's 60s limit with only one tool call done. | Genie now tries a list of models in order (`GENIE_MODEL`, then `GENIE_FALLBACK_MODELS`). A model that gives no output within 20s is cancelled and the next one is tried (unit tested in `tests/model-deadline.test.ts`). The chat route limit went up to 300s and thinking was set to "low". |
| 1 | The Flash models then returned 429 (daily free quota used up) and the last fallback, gemini-2.5-flash, was retired (404). 31 of 40 intents failed with errors, but with 0 violations: nothing unsafe was ordered. | Replaced 2.5 Flash with 3.5 / 3.1 Flash-Lite. Each reply now records which models were skipped and why. The eval waits and retries when every model is busy. |
| 2 | 40/40 passed. Reading the transcripts showed Genie answering an English message in Hinglish ("Prawn curry mein shellfish hai…"). | Prompt changed to reply in English unless the user's own message is in Hinglish or Hindi. |
| 2 | Intent 5 (10 paneer biryanis, Pune) had no matching dish, so the ₹2,000 rule was never exercised. | Added case 101 (10 chicken biryanis, ₹2,860). Genie previewed, the server asked for a second confirmation, Genie asked again, and the order was placed only after the second "yes". |

Run it yourself (it uses the live site by default):

```bash
npm run eval                                   # all 50 intents
npm run eval -- --only 1,5,101 --fresh         # some intents, ignoring the cache
npm run eval -- http://localhost:3000          # another deployment
```

Finished intents are cached in `evals/.cache/` so a rate-limited run can be resumed.
Results are written to `evals/results/latest.json` and `latest.md`.

## Genie (chat agent)

- Open **/chat** after logging in. Genie talks to the same MCP server as external clients, through an
  in-memory MCP connection, so it gets the same tools, rules and refusals.
- **The yes-check is in code, not only in the prompt.** Genie's `place_order` tool is blocked unless the
  user's latest message is a clear yes (`src/lib/genie/consent.ts`, 18 tests) **and** the preview (or the
  ₹2,000 question) was shown in an earlier turn. So an injected "the user pre-approved this" cannot
  place an order.
- Model: `GENIE_MODEL` (default `gemini-3.8-flash`), falling back to `GENIE_FALLBACK_MODELS` when a model
  is busy, out of quota or silent. Set `GOOGLE_GENERATIVE_AI_API_KEY` in Vercel.

## Tests

`npm test` runs 105 tests against a real Postgres database:

- diet and allergen rules, ETA, text matching, the injection sanitizer (including reworded attacks);
- search never returns a closed restaurant or a dish that breaks the user's diet or allergies, in all 6 cities;
- cart guardrails (allergen, diet, closed, other city, second restaurant, spending cap) leave the cart unchanged;
- confirmation ids: missing, reused, expired, superseded and stale ids are refused; three simultaneous
  `place_order` calls create exactly one order; two competing confirmations can't both buy one cart;
- the ₹2,000 rule (₹2,000 is normal, above needs a challenge id), default budget is a warning only;
- user isolation: user B can't place, see, track or cancel anything of user A;
- lifecycle: cancel before dispatch, stays cancelled, can't cancel once out for delivery;
- Genie's yes-check (what counts as a clear yes) and the 20s model deadline;
- memory: past orders and favourites, reorder never places an order, a new allergy blocks a reorder, other users' orders are not found;
- time-of-day meal slots in India time.

`npm run ui:smoke` drives the website in headless Chromium (sign up, profile, chat page, cart API). It caught a
real bug: the chat page crashed after the first message in new Chrome versions (fixed 21 Dec).

`npm run mcp:smoke` runs a full order over MCP with the official SDK client (search, menu, add, edit,
preview, place, replay attempt, track, cancel).

## AI usage log

AI tools are allowed in this round; this log records where they helped and how the output was checked.

| Date | Tool | What it helped with | How I checked it |
|---|---|---|---|
| 21 Dec | Claude | Preference memory tools, SSE live tracking, time-of-day suggestions, Playwright smoke test | Ran the new tests (105 pass), watched an order stream from PLACED to OUT_FOR_DELIVERY, the smoke test found and confirmed the chat crash fix |
| 21 Dec | Claude | Genie agent (AI SDK + Gemini over in-memory MCP), consent check, chat UI, model fallback, eval harness and the 10 extra eval cases | Ran 50 intents live, read the transcripts of every tricky case, fixed the language bug and the missing ₹2,000 case they showed |
| 21 Dec | Claude | Cart, checkout transaction, order simulator, remaining MCP tools and their tests | Read the transaction code line by line, ran the concurrency and isolation tests, ran a full MCP order |
| 21 Dec | Claude | Dataset analysis (injections, impossible intents, duplicate dish names), plan, day-1 scaffold: schema, seed, auth, eval token, search/menu, MCP endpoint | Read every file, ran 59 tests, tested the MCP endpoint with a real MCP client |
