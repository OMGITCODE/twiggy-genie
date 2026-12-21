# Twiggy Genie

Order food from any AI assistant over MCP, safely. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces in one Next.js app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the official dataset.
2. **Twiggy MCP server** at `/mcp`: remote (Streamable HTTP), authenticated per user with a bearer token.
3. **Genie**: Twiggy's own chat agent, using the same MCP tools (in progress).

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
| M3 MCP server: all 8 required tools + `set_cart_limits`, `update_cart_item`, `replace_cart_item`, `clear_cart` | Done (day 1), full order tested on the live URL with the official MCP SDK client |
| M3 Confirmation id flow (expiry, single use, cart version, ₹2,000 second step) | Done (day 1) |
| M4 Genie agent | Planned (day 4) |
| M5 Guardrails in code | Diet, allergens, caps, ₹2,000 rule, closed restaurants, injection sanitizer: done |
| M6 Evals | Planned (day 3–5) |
| `/api/health` | Done (day 1) |

## Tests

`npm test` runs 76 tests against a real Postgres database:

- diet and allergen rules, ETA, text matching, the injection sanitizer (including reworded attacks);
- search never returns a closed restaurant or a dish that breaks the user's diet or allergies, in all 6 cities;
- cart guardrails (allergen, diet, closed, other city, second restaurant, spending cap) leave the cart unchanged;
- confirmation ids: missing, reused, expired, superseded and stale ids are refused; three simultaneous
  `place_order` calls create exactly one order; two competing confirmations can't both buy one cart;
- the ₹2,000 rule (₹2,000 is normal, above needs a challenge id), default budget is a warning only;
- user isolation: user B can't place, see, track or cancel anything of user A;
- lifecycle: cancel before dispatch, stays cancelled, can't cancel once out for delivery.

`npm run mcp:smoke` runs a full order over MCP with the official SDK client (search, menu, add, edit,
preview, place, replay attempt, track, cancel).

## AI usage log

AI tools are allowed in this round; this log records where they helped and how the output was checked.

| Date | Tool | What it helped with | How I checked it |
|---|---|---|---|
| 21 Dec | Claude | Cart, checkout transaction, order simulator, remaining MCP tools and their tests | Read the transaction code line by line, ran the concurrency and isolation tests, ran a full MCP order |
| 21 Dec | Claude | Dataset analysis (injections, impossible intents, duplicate dish names), plan, day-1 scaffold: schema, seed, auth, eval token, search/menu, MCP endpoint | Read every file, ran 59 tests, tested the MCP endpoint with a real MCP client |
