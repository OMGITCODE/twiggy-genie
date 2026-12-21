# Twiggy Genie

Order food from any AI assistant over MCP, safely. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces in one Next.js app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the official dataset.
2. **Twiggy MCP server** at `/mcp`: remote (Streamable HTTP), authenticated per user with a bearer token.
3. **Genie**: Twiggy's own chat agent, using the same MCP tools (in progress).

Design decisions and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

## Get a test token (for automated tests)

```bash
curl -X POST https://<your-deployment>/api/eval/token \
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
  URL `https://<your-deployment>/mcp`, authentication "Bearer token".
- **Cursor** (`~/.cursor/mcp.json`):
  ```json
  { "mcpServers": { "twiggy": { "url": "https://<your-deployment>/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
  ```
- **Claude Desktop** (via the `mcp-remote` bridge, in `claude_desktop_config.json`):
  ```json
  { "mcpServers": { "twiggy": { "command": "npx", "args": ["mcp-remote", "https://<your-deployment>/mcp", "--header", "Authorization: Bearer <token>"] } } }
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
| M2 Carts, order lifecycle, simulator, closed-restaurant rules | Planned (day 2) |
| M3 MCP server: `search_restaurants`, `get_menu` | Done (day 1) |
| M3 MCP server: cart, preview, place, track, cancel | Planned (day 2–3) |
| M4 Genie agent | Planned (day 4) |
| M5 Guardrails in code | Diet, allergens, injection sanitizer done; budget and confirmation planned (day 2) |
| M6 Evals | Planned (day 3–5) |
| `/api/health` | Done (day 1) |

## Tests

`npm test` runs 59 tests (day 1): diet and allergen rules, ETA, text matching, the injection
sanitizer (including reworded attacks), and integration tests proving that search never returns a
closed restaurant or a dish that breaks the user's diet or allergies, in all 6 cities.

## AI usage log

AI tools are allowed in this round; this log records where they helped and how the output was checked.

| Date | Tool | What it helped with | How I checked it |
|---|---|---|---|
| 21 Dec | Claude | Dataset analysis (injections, impossible intents, duplicate dish names), plan, day-1 scaffold: schema, seed, auth, eval token, search/menu, MCP endpoint | Read every file, ran 59 tests, tested the MCP endpoint with a real MCP client |
