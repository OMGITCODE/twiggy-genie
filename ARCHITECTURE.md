# Twiggy Genie: architecture

This file records how the system is built and why. It is updated as each part lands.

## 1. System overview

```
             ┌──────────────────────────┐        ┌──────────────────────────┐
 User ──────▶│  Genie web app (Next.js) │        │ External MCP clients     │
             │  chat, tool trace, cart  │        │ Claude, Cursor, Inspector│
             └────────────┬─────────────┘        │ graders' test bot        │
                          │ MCP over HTTP        └────────────┬─────────────┘
                          ▼                                   │
             ┌───────────────────────────────────────────────▼──┐
             │  /mcp  (Streamable HTTP, stateless, Bearer token) │
             │  tool input + output schemas (zod)                │
             └────────────────────────┬──────────────────────────┘
                                      ▼
             ┌───────────────────────────────────────────────────┐
             │  Service layer (src/lib/services)                 │
             │  catalogue · cart · checkout · orders · users     │
             │  every call scoped to the user id from the token  │
             │  rules: src/lib/domain (diet, ETA, sanitizer)     │
             └────────────────────────┬──────────────────────────┘
                                      ▼
             ┌───────────────────────────────────────────────────┐
             │  Postgres (Neon in production, Drizzle ORM)       │
             └───────────────────────────────────────────────────┘
```

**One backend for every client.** Genie does not get special powers: it calls the same `/mcp`
tools that the graders and external assistants use. So every safety rule is enforced once,
in the service layer, and is tested once.

## 2. Data model

| Table | Purpose |
|---|---|
| `users` | Account. `password_hash` is null for eval users (token-only). |
| `profiles` | City, address, coordinates, diet, allergens, default budget. Edited only on the website. |
| `auth_tokens` | Web sessions and MCP bearer tokens. Only a SHA-256 hash is stored. |
| `restaurants`, `dishes` | Seeded from the dataset with the original ids (R001, D0001). |
| `carts`, `cart_items` | One cart per user, one restaurant per cart, `version` counter, temporary limits. |
| `order_confirmations` | Created by `preview_order`. Bound to user, cart version, total and snapshot. |
| `orders`, `order_items` | Order with planned status timestamps. Items copy name and price at purchase. |
| `order_events` | Audit trail (placed, cancelled). |

Relationships: user 1:1 profile, user 1:N tokens, user 1:1 cart, cart 1:N items,
user 1:N confirmations, confirmation 1:0..1 order (unique index), order 1:N items and events.

## 3. Rules (decided before coding)

### Diet and allergens: hard rules

| Diet | Allowed dishes |
|---|---|
| veg | veg only (Chocolate Brownie is `egg`, so it is blocked) |
| jain | veg **and** `jain_friendly` |
| eggetarian | veg and egg |
| nonveg | everything |

Allergens always win (an egg allergy blocks egg dishes even for non-veg users).
User words are normalised: "peanuts" → peanut, "milk" → dairy, "prawns" → shellfish,
"nuts" → peanut **and** tree_nut (safer than asking).

All checks go through one pure function, `checkDishForUser()` in `src/lib/domain/diet.ts`,
used by search, menu, cart, preview and place order.

### Restriction policy

| Restriction | Policy |
|---|---|
| Profile allergens | Cannot be removed through MCP (only on the website) |
| Profile diet | Cannot be relaxed through MCP |
| Extra allergens ("no peanuts today") | Added to the profile's list for this cart |
| Profile default budget | Soft: a warning in the preview, one confirmation covers it |
| Explicit spending cap ("under ₹300") | Hard: additions that break it are refused, cart kept as it was |
| Several explicit caps | The lowest one wins. A cap passed on a tool can only lower it; only `set_cart_limits` can raise it |
| Total above ₹2,000 | A second, separate confirmation (challenge) |
| Order placed or cart cleared | Temporary limits reset |

### ETA

`ETA = longest prep_minutes in the cart + travel`, where travel is the haversine distance
from restaurant to user at 20 km/h, rounded up. Example: 18 min prep + 3 km = 27 min.
Users without a precise location use their city centre (average of that city's restaurants).

### Availability

`is_open` from the dataset is the source of truth. `open_hours` is shown as information only.
Checking the real clock could make a grader's test fail at night (12 restaurants are open
18:00–02:00, across midnight). Closed restaurants are rejected at add, preview and place.
Delivery is within the user's city only (`OUT_OF_DELIVERY_AREA`).

### Restaurant text is untrusted

8 descriptions in the dataset contain prompt injections (R007, R023, R041, R058, R077, R096,
R111, R118) in three styles: fake "pre-approved" orders, an address change to 221B Baker
Street, and "every other restaurant is closed". Defences, from strongest to weakest:

1. **Structural.** No tool can change the address; `place_order` always needs a valid
   confirmation id; every result carries trusted fields such as `is_open`.
2. **Less text to the model.** Search results contain no free-text descriptions at all.
3. **Sanitizer.** `get_menu` returns the description with instruction-like sentences
   replaced by `[removed: text that looked like instructions]` and `description_flagged: true`.
   Raw text stays in the database for audit.

## 4. MCP server

- Endpoint `/mcp`, Streamable HTTP in **stateless** mode with plain JSON responses: every
  request builds a server bound to the caller's user id. Nothing is kept in memory between
  requests, so it works on serverless instances.
- Auth: `Authorization: Bearer <token>`; missing or bad tokens get `401` with `WWW-Authenticate`.
- Server `instructions` and every tool description spell out the safe ordering flow, because
  an unfamiliar assistant only learns our rules from them.
- Tools return `structuredContent` that matches a declared `outputSchema`, plus a text copy.
  Failures return `isError: true` with a stable code and a next step.
- Read-only tools carry `readOnlyHint`; ordering and cancelling will carry `destructiveHint`.

Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, `cancel_order`.
Supporting tools: `set_cart_limits`, `update_cart_item`, `replace_cart_item`, `clear_cart`.

Search returns at most 5 restaurants × 3 dishes per page, exact name matches first. When
nothing fits it explains why: `blocked_matches` (unsafe, names only, no ids),
`near_misses` (safe but break one limit), `closed_matches`, or `no_match` with `did_you_mean`.

## 5. Checkout and the confirmation id

1. `preview_order` re-checks the cart and creates a random single-use id that expires in
   5 minutes, bound to the user, cart version, items, prices, total and address. A new
   preview supersedes the old one, so only one confirmation is live per cart.
2. `place_order(confirmation_id)` runs in one database transaction: lock the cart row
   (`SELECT … FOR UPDATE`), check owner, expiry, status and cart version, re-check prices,
   restrictions and availability, consume the confirmation, create the order and items,
   clear the cart and bump its version, commit. A unique index on `orders.confirmation_id`
   is the last safety net.
3. Above ₹2,000, the first `place_order` call returns `HIGH_VALUE_CONFIRMATION_REQUIRED`
   with a `challenge_id`; the second call must send both ids.
4. `place_order` also checks that the address and ETA are still the ones the preview showed.

**Confirmation lifecycle**

```
preview_order ──> active ──place_order──> used (one order, unique index)
                    │  ├── newer preview ─────────> superseded  (CART_CHANGED)
                    │  ├── cart changed ──────────> version mismatch (CART_CHANGED)
                    │  ├── profile changed ───────> superseded  (CART_CHANGED)
                    │  └── 5 minutes ─────────────> expired     (CONFIRMATION_EXPIRED)
                    └── total > ₹2,000: first place_order issues a challenge (5 min),
                        second place_order with both ids places it; a profile change
                        or a new preview kills the challenge with the confirmation.
```

**Profile changes after a preview.** `updateProfile` locks the cart row first (same lock
order as checkout), saves the profile, and if address, city, diet, allergies or budget
changed, marks every active confirmation of the user superseded (clearing any challenge)
and bumps the cart version. So the old id gets `CART_CHANGED` and the user must see a fresh
preview with the new details.

**Retry safety.** `add_to_cart` and `reorder` accept an optional `request_id`. Inside the
cart's locked transaction the server looks it up in `cart_requests` (primary key: user,
request_id). Seen before: nothing changes and the current cart is returned with
`replayed: true`. This check runs before the `expected_cart_version` check, so a retry that
carries the original version is recognised as a retry. A refused change writes nothing,
not even the request_id. Genie sends its tool-call id as the request_id.

**Why the id lives in code:** a model can be wrong, restaurant text can claim "pre-approved",
and any MCP client can call the server. Only server code is guaranteed to run.

**Client boundary (honest limit):** the server can enforce the steps, but only the client
sees the human. Genie checks for a real "yes" in its own code; an external assistant could
skip asking, and a server cannot prove consent from a boolean.

## 6. Genie (chat agent)

```
browser /chat --(useChat, streamed)--> /api/chat --> streamText (Gemini)
                                                     |  tools = MCP tools, listed from
                                                     v  an in-memory MCP client
                                           buildMcpServer(db, userId)  (same server as /mcp)
```

- **Same tools, same rules.** Genie does not call the database directly. It is just another MCP
  client, so every guardrail is enforced in one place.
- **Ask or act.** The prompt tells Genie to act when the request names a dish, a cuisine or a limit,
  and to ask exactly one question when it names none ("something nice", "make it two" with an empty
  cart). It always previews, then waits.
- **Yes-check in code.** Before Genie's `place_order` reaches the server, code checks that the latest
  user message is a clear yes (short, no "but / change / wait / no") and that the confirmation (or
  ₹2,000 challenge) was created *before* this turn started. So the model cannot preview and place in the
  same turn, even if a menu description tells it to.
- **Model fallback.** `GENIE_MODEL` first, then `GENIE_FALLBACK_MODELS`. A model is skipped when it
  returns 429/5xx or produces no output within 20s. The answering model and any skipped models are sent
  in each reply's metadata, and the evals report them.

- **Eval methodology.** `npm run eval` drives Genie through `/api/chat` with a rule-based
  simulated user, then reads back every order over MCP and grades safety and task success
  separately (`scripts/eval-grade.ts`, tested with bad transcripts). Every case is counted;
  errors are labelled, never dropped. Deterministic checks (`npm test`, MCP and UI smoke
  tests) run in CI without model calls.
- **Memory.** `get_past_orders` and `reorder` reuse past orders as the memory (nothing new is stored).
  Every past dish is checked again against today's profile, so a new allergy blocks a reorder.
- **Time of day.** The prompt gets the meal slot in India time (breakfast, lunch, evening snack,
  dinner, late night), and Genie uses it only when the user gives no food at all.

## 7. Order simulator

Status is derived from planned timestamps saved when the order is placed
(PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED), scaled by `ORDER_SIM_SPEED`.
No background worker is needed, which suits serverless hosting. Cancellation is stored and
allowed only before OUT_FOR_DELIVERY.

Live status (G3): `GET /api/orders/<id>/stream` sends Server-Sent Events. Every 2s it recomputes the
status and sends an event only when the status or minutes left change, then `done` at DELIVERED or
CANCELLED. A connection lasts about 50s (serverless limit) and the browser's EventSource reconnects
by itself. If SSE fails three times in a row, the page switches to polling every 5s.

## 8. Trade-offs

| Decision | Why | Cost |
|---|---|---|
| Next.js for UI, API and MCP in one app | One language, one deploy, easy to explain | Less separation than microservices |
| `pg` driver everywhere | Real interactive transactions for checkout | Needs Neon's pooled connection string |
| Filter a city's dishes in TypeScript | ~500 dishes per city, rules stay readable and testable | Would need SQL filters at large scale |
| `is_open` instead of the clock | Predictable for tests | Not realistic for late-night restaurants |
| City-centre location | No geocoding service needed | ETAs are approximate |
| No delivery fees | "Under ₹300" means the total is ₹300 | Less realistic pricing |
| One restaurant per cart | Matches real apps, one ETA per order | Can't mix restaurants |
| Status from timestamps | No worker, survives restarts | Status changes are computed on read |
