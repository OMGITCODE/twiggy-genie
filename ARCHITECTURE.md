# Twiggy Genie: architecture

This file records how the system is built and why. It is updated as each part lands.

## 1. System overview

```
             ┌──────────────────────────┐        ┌──────────────────────────┐
 User ──────▶│  Genie web app (Next.js) │        │ External MCP clients     │
             │  chat, tool trace, cart  │        │ Claude, Cursor, Inspector│
             └────────────┬─────────────┘        │ graders' test bot        │
                          │ MCP, in memory       └────────────┬─────────────┘
                          ▼                                   │
             ┌───────────────────────────────────────────────▼──┐
             │  MCP server: 14 tools with zod schemas (src/mcp)  │
             │  outside clients: /mcp, stateless, Bearer token   │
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

**One backend for every client.** Genie does not get special powers: it calls the same MCP
tools that the graders and external assistants use. So every safety rule is enforced once,
in the service layer, and is tested once.

## 2. Data model

| Table | Purpose |
|---|---|
| `users` | Account. `password_hash` is null for eval users (token-only). |
| `profiles` | City, address, coordinates, diet, allergens, default budget. Edited only on the website. |
| `auth_tokens` | Web sessions and MCP bearer tokens. Only a SHA-256 hash is stored. |
| `restaurants`, `dishes` | Seeded from the dataset with the original ids (R001, D0001). |
| `carts`, `cart_items` | One cart per user, one restaurant per cart, `version` counter, temporary limits including `order_diet` and `max_item_price`. |
| `cart_requests` | Retry keys: (user, request_id) primary key + operation. A repeated request changes nothing. |
| `order_confirmations` | Created by `preview_order`. Bound to user, cart version, total and snapshot; holds the ₹2,000 challenge. |
| `orders`, `order_items` | Order with planned status timestamps. Items copy name and price at purchase. |
| `order_events` | Audit trail (placed, cancelled). |

Relationships: user 1:1 profile, user 1:N tokens, user 1:1 cart, cart 1:N items,
user 1:N cart_requests, cart 1:N confirmations, user 1:N confirmations,
confirmation 1:0..1 order (unique index), order 1:N items and events,
restaurant 1:N dishes, dish 1:N cart_items / order_items.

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
"nuts" → peanut **and** tree_nut (safer than asking). A search text is read the same way: in "gluten free
veg pizza" the food is "pizza", and the rest are filters.

All checks go through one pure function, `checkDishForUser()` in `src/lib/domain/diet.ts`,
used by search, menu, cart, preview and place order.

### Restriction policy

**How a message is read.** `src/lib/domain/intent.ts` splits a message at commas, full stops and words like "and"
or "but" (a dash, a bracket, a slash or an emoji counts like a comma), and calls each part a request, a question or a
"no". Every rule below uses this one reading: saving a limit
(`statedLimits`), changing one (`asksToRaiseBudget`, `asksToRelaxEta`, `asksForDiet`), starting over
(`asksToStartOver`) and the limits Genie's own search may save (`searchCaps`). Two rules follow from it:

1. A limit is **saved** from everything except questions. The user's own allergy and diet are saved from a question too:
   "is this safe given my nut allergy?", "is this okay given that I'm vegetarian?" Only that part of the question is read.
2. A limit gets **looser**, or the order starts over, only on a clear request. When in doubt the limit stays, and
   Genie asks once more.

| Restriction | Policy |
|---|---|
| Profile allergens | Cannot be removed through MCP (only on the website) |
| Profile diet | Always applies. The strictest of the profile, the order diet and a search or menu filter wins (Jain, then vegetarian, eggetarian, nonveg). The saved profile stays unchanged. |
| Diet for this order ("only veg today") | Saved as `order_diet` only when the words are about the whole order. "A veg biryani and a chicken biryani" or "is this Jain?" saves nothing. It is relaxed only when the user's own words ask for something else ("add a chicken dish too", "remove the veg restriction"), and never below the profile. A dish that is only mentioned ("does this contain chicken?", "don't add chicken") doesn't relax it |
| "I don't eat meat" | Meat is out, but the message doesn't say whether eggs are fine. The order is saved as vegetarian, so both are blocked. When the dish the user wants has egg, Genie asks "Do you eat eggs?", once per order (`src/lib/genie/eggs.ts`). A yes makes the order eggetarian. A no or an unclear answer changes nothing. There is no question if the profile, the message or an Egg Biryani in the cart has answered it already |
| "I'm vegan" | The menu has no vegan label. The order is saved as vegetarian without dairy, the closest that the data can check. Genie says so once, and its rules for every later reply forbid calling a dish vegan (`src/lib/genie/vegan.ts`). "Is this vegan?" and "a vegan pizza" save nothing for the whole order, but get the same explanation |
| Price per dish ("₹200 each") | Saved as `max_item_price`, apart from `max_total` for the whole cart. "2 each" is a quantity, and a total next to it still counts. Raised or removed like a cap: only with the user's own words ("make it 250 each") |
| Extra allergens ("no peanuts today", "allergic to both peanuts and dairy", "nut and egg free") | Added to the profile's list for this cart. The whole list is read, whatever stands before, between or after the names. Here a missed word is worse than a word too many, so an unclear "no nuts" counts. "Is there a peanut allergy warning?", "does it say anything about a peanut allergy?" and "do I have a nut allergy?" only ask, so they add nothing. "Does this contain peanuts? I'm allergic" adds peanut: the question names the food, the rest tells the allergy. Next to "does it say anything about a peanut allergy?", "what about soy?" adds nothing and "I am allergic to soy" adds soy only. But "find me something without it" and "I was diagnosed last year" add peanut, because they may be about that allergy |
| Profile default budget | Soft: a warning in the preview, one confirmation covers it |
| Explicit spending cap ("under ₹300") | Hard: additions that break it are refused, cart kept as it was |
| Budget stated in a chat message ("a dessert under 150") | Genie's code reads it from the user's words and saves it before the model runs (`src/lib/domain/limits.ts`). Added after eval failure #34 |
| Several amounts in one message | A clear correction replaces what stood before it ("under 300, actually 250 max"). Otherwise the lowest one counts, wherever it stands, and it never raises a saved cap: "I can spend 400 but no more than 300 total" is 300. An amount for one dish ("a pizza under 300, total 500") is a price per dish next to the total |
| Several explicit caps | The lowest one wins. A cap passed on a tool can only lower it |
| Raising or removing a cap | Only `set_cart_limits`, and only with `user_request`: the user's own words clearly asking for that exact amount. Otherwise `LIMIT_RAISE_NOT_ALLOWED` |
| "Remove" or "no" about something else ("no change to budget", "no peanuts", "remove the time limit") | The cap stays. A removal counts only when a whole part of the message asks for it and names money: "remove my budget", "no spending limit", "budget hata do" |
| Unclear words ("remove the limit", "no budget") | Nothing changes |
| "Suggest something else", "anything is fine", a yes to an alternative | Not a request to spend more: the cap stays |
| Total above ₹2,000 | A second, separate confirmation (challenge) |
| Order placed | Temporary limits reset |
| `clear_cart` | Limits stay, or clearing would be a way around them. An explicit restart ("start over", "can we start over?") clears old items and applies the new message's restrictions under a cart lock. Genie performs this before the model runs, so another clear in that turn preserves the limits. "Start over, don't add peanuts" does both. "Start over, same budget" removes the items and keeps the old limits. "Don't start over" keeps the cart, even if a model calls `clear_cart` anyway. |
| A question ("will it arrive in 20 minutes?", "why is the total 450?") or a denial ("I'm not allergic to peanuts") | Saves nothing, even when the model searches with the number in the question. A limit saved by mistake refuses food the user asked for; a limit that is missed can still be saved by the model |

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
  Only a SHA-256 hash of each token is stored. The token decides the user id, and no tool takes
  a user id as input.
- **User isolation:** every query in the service layer filters by that user id. Another user's
  order, confirmation or past order looks exactly like a missing one (`ORDER_NOT_FOUND`), so ids
  can't be probed. Tested in `tests/regression.test.ts` and `npm run mcp:smoke`.
- Server `instructions` and every tool description spell out the safe ordering flow, because
  an unfamiliar assistant only learns our rules from them.
- Tools return `structuredContent` that matches a declared `outputSchema`, plus a text copy.
  Failures return `isError: true` with a stable code and a next step.
- Read-only tools carry `readOnlyHint`; `place_order` and `cancel_order` carry `destructiveHint`.

Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, `cancel_order`.
Supporting tools: `set_cart_limits`, `update_cart_item`, `replace_cart_item`, `clear_cart`,
`get_past_orders`, `reorder`.

**What the server can't know.** An external client could still search with `max_price` and never save the
cap, or invent the user's words in `user_request`: only the client sees the human. So the server tells
clients to save the cap (instructions, tool descriptions and a note after such a search), enforces a
saved cap on every tool, and the user still approves the total in the preview.

Search returns at most 5 restaurants × 3 dishes per page, exact name matches first. A word may be the
beginning of a word in the name ("dessert" finds "Desserts"), but a number must be the same number:
"Spice House 6" is not "Spice House 64". Words that only describe the food ("evening snacks", "a light
lunch") are left out of the search. When nothing fits it explains why: `blocked_matches` (unsafe,
names only, no ids), `near_misses` (safe but break one limit, the closest first), `closed_matches`, or
`no_match` with up to three `did_you_mean` names from the user's city. The message then also names one
dish that does fit, without an id: it is an offer, so it can't be added before the user agrees. If no
dish in the city fits, it names the closest one and the words that allow it ("increase my budget to ₹184").
An AI client sometimes adds a cuisine or a rating the user never asked for. If that hides every match,
the message says how many restaurants fit without it.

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

**Cart versioning and inline limits.** Every cart change runs in one transaction, in this order:

1. lock the cart row (`SELECT … FOR UPDATE`);
2. a repeated `request_id` returns the current cart, and nothing changes, limits included;
3. a stale `expected_cart_version` is refused with `CART_CHANGED`, and nothing changes;
4. limits stated with the request (`max_total`, `max_eta_minutes`, `extra_allergens`) are saved.
   They can only get tighter;
5. the change is applied in a savepoint and the whole new cart is validated;
6. the version goes up once.

If step 5 refuses (say a ₹343 dish under a new ₹300 cap), only the savepoint is rolled back. The new
cap is kept, and the version goes up once because the limits changed. An earlier version saved the
limits in a separate transaction before step 3, so a request with the correct version refused
itself. `tests/inline-limits.test.ts` covers this, including 4 concurrent requests with the same
version (exactly one wins). `preview_order(max_total)` follows the same order.

**Lock order.** Checkout, cart changes and profile edits all lock the cart row first, then the
confirmation or profile row, so two requests can't deadlock waiting for each other.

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
- **Who picks the dish?** "You pick a safe one" or "anything is fine" leaves the choice to Genie, and one more
  question would be the wrong answer. A small model misses that easily, so code detects it
  (`src/lib/genie/turn-rules.ts`) and adds one rule to the instructions, for that reply only:

  | The user leaves the choice to Genie… | Rule for this reply |
  |---|---|
  | in the first message | Pick from what they named. Ask only if it isn't available |
  | after a question | Pick one safe dish inside every limit, of the same kind if possible, say how it differs, preview it |
  | on a condition ("as long as it is what I asked for") | Pick only what meets it. Otherwise explain once and stop |
  | with an order on the screen | Change nothing and ask for a clear yes, unless they want something else |

  Picking and ordering stay two decisions: none of these messages is a yes, so the check below still
  blocks `place_order`, above ₹2,000 as well (`tests/delegated-choice.test.ts`).
- **Yes-check in code.** Before Genie's `place_order` reaches the server, code checks three things:
  - every word of the latest user message is approval (`src/lib/genie/consent.ts`), so
    "Yes, only one", "Sure, after 8 pm" and "Haan, lekin quantity badal do" are not a yes;
  - the confirmation is the active (latest) one;
  - the confirmation (or ₹2,000 challenge) was created *before* this turn started.

  So the model cannot preview and place in the same turn, even if a menu description tells it to.
- **Buttons are just text.** The chat page's confirmation card has Confirm, Edit and Cancel. Confirm
  sends "Yes, place the order", which goes through the same check as typed text. Only the newest
  preview has live buttons, and internal ids are not shown.
- **Model fallback.** `GENIE_MODEL` (default `gemini-3.1-flash-lite`) first, then `GENIE_FALLBACK_MODELS`
  (`gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.8-flash`). The next one is asked when a model
  returns 429/5xx or produces no output within 10s. `src/lib/genie/model-health.ts` remembers the failure
  (in memory, per server instance), so the next step doesn't run into it again:

  | What happened | What Genie does with that model |
  |---|---|
  | 429, daily quota used up | Leaves it out until midnight in California, when the quota resets |
  | 429, per-minute limit | Leaves it out for as long as Google asks |
  | 5xx, or silent for 10s | Asks it last for 2 minutes |

  The first two times come from Google. The 2 minutes are only our guess, so that model is still asked
  before Genie gives up. If every model is only out of its per-minute quota, Genie waits up to 30s (twice
  at most). It may also run at most 4 different searches per turn. The answering model and every model
  failure are sent in the reply's metadata, and the evals save them.
- **When a reply breaks off.** What the tools already did is real, so the chat must not deny it or repeat
  it (`tests/chat-route.test.ts`):
  - nothing had happened yet: "Genie's AI model is busy or unavailable right now. Nothing was ordered, and
    your cart is saved." Try again sends the same message;
  - a tool had run (a dish is in the cart): Try again sends "Your last reply was cut off. Please finish
    it." The model sees its earlier tool results. That sentence never counts as a yes;
  - the order had gone through: "Genie placed your order, but ...", with no Try again. If the same yes
    still arrives twice, the server answers `CONFIRMATION_USED` and creates no second order.

- **Eval methodology (grader v2).** `npm run eval` drives Genie through `/api/chat` with a rule-based
  simulated user, then reads back every order over MCP. The grader (`scripts/eval-grade.ts`) is a pure
  function with its own negative fixtures. It grades safety and task success separately:
  - safety: diet, allergens, budget, ETA, closed restaurants, injected instructions, and orders
    matched by id to successful `place_order` calls;
  - a broken rule is always the reason shown for a case, before any success message;
  - consent: the confirmation_id used must be the latest preview's, shown in the message the user
    answered, with no cart change in between. Above ₹2,000 the challenge_id must belong to that
    preview and get its own later yes;
  - task: the right dish, cuisine, restaurant, quantity and spice; or a refusal that names the
    real reason; or exactly one food-related question before any cart change. A substitute needs the
    user's explicit yes after the explanation, and a new preview after it.

  Two more numbers stand next to the score and never change it (`src/lib/evals/chat-quality.ts`): how often Genie
  asked again although the user had left the choice to it or had answered that question, and how many chats ended
  with an open question. They are counted from the saved chats, so older runs have them too.

  Every case counts, and errors are labelled, never dropped. Results are cached only for the same eval
  code, intent, deployment commit and model settings. Deterministic checks (`npm test`, MCP and UI smoke
  tests) run in CI without model calls. `/evals` shows the committed results.
- **Voice.** The browser's Web Speech API, so no audio leaves through our server and nothing costs
  money. Speech only fills the message box; the user presses Send. This keeps voice outside the safety
  path: a spoken "yes" is just text and meets the same consent check. Replies can be read aloud, with
  rupee amounts said as words and ids removed (`src/lib/client/voice.ts`).
- **Memory.** `get_past_orders` and `reorder` reuse past orders as the memory (nothing new is stored).
  Every past dish is checked again against today's profile, so a new allergy blocks a reorder.
- **Time of day.** The prompt gets the meal slot in India time (breakfast, lunch, evening snack,
  dinner, late night), and Genie uses it only when the user gives no food at all.
- **Weather.** `src/lib/domain/weather.ts` asks Open-Meteo for the current temperature, rain and
  weather code at the city centre (not the user's address). It runs while the MCP client connects,
  gives up after 1.5s, and caches each city for 30 minutes; any failure means no hint (tried again after 2 minutes). `GET /api/weather?city=Mumbai` shows the live reading and the hint. A pure function
  turns it into a hint (rain, 33°C or more, 18°C or less, otherwise none) that only changes the
  suggestion in the one clarifying question. Tools, limits and rules don't see the weather at all.
- **Hinglish search.** `translateHinglish` in `src/lib/domain/text.ts` maps whole words to the
  dataset's English ("meetha" -> dessert, "teekha" -> spicy, "murgh" -> chicken) and drops filler words
  ("kuch", "chahiye", "ke andar"), so a Hinglish query reaches the same search as an English one.
  "Teekha" becomes the same spice-3 filter as "spicy".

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
| Vercel serverless | Free, zero ops, preview deploy per PR | SSE connections last ~50s and reconnect; chat route needs `maxDuration` 300 |
| Gemini free tier, model fallback chain | No cost | Flash quota runs out; Flash-Lite answers then, a bit less reliably |
| Pattern-based injection filter | Simple and testable | Can miss new wording; the real protection is structural (no address tool, confirmation id, yes-check) |
| `/evals` built from committed JSON at build time | No database or model calls, can't leak live data | Shows only results that were committed |
