/**
 * Quick check with a real MCP client over HTTP: connect with a fresh eval token,
 * list tools, run a full order, and FAIL (exit 1) if anything is off:
 * a required tool missing, no order, a replayed confirmation accepted, a
 * cancel that didn't cancel, or another user seeing the order.
 *   npm run mcp:smoke -- [baseUrl]
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:3000").replace(/\/$/, "");

async function newToken() {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  check(res.ok, `eval token returned ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

async function connect(token: string) {
  const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  return client;
}

async function main() {
  const client = await connect(await newToken());
  console.log("instructions present:", Boolean(client.getInstructions()));
  const { tools } = await client.listTools();
  console.log("tools:", tools.map((t) => t.name).join(", "));
  const REQUIRED = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  const missing = REQUIRED.filter((n) => !tools.some((t) => t.name === n));
  check(missing.length === 0, `required tools missing: ${missing.join(", ")}`);
  for (const [name, args] of [
    ["search_restaurants", { query: "spicy", min_spice: 3, max_price: 300, max_eta_minutes: 30 }],
    ["get_menu", { restaurant_id: "R001" }],
    ["get_menu", { restaurant_id: "R007" }],
    ["search_restaurants", { query: "Spice House 7" }],
    ["add_to_cart", { dish_id: "D0007", quantity: 1 }],
    ["update_cart_item", { dish_id: "D0007", quantity: 2 }],
    ["view_cart", {}],
  ] as const) {
    const r = await client.callTool({ name, arguments: args });
    const s = r.structuredContent as Record<string, unknown> | undefined;
    console.log(`\n== ${name} ${JSON.stringify(args)} isError=${r.isError ?? false}`);
    console.log(JSON.stringify(s ?? r.content).slice(0, 900));
  }
  // Full checkout: preview -> place -> track -> cancel, plus a replay attempt.
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const body = (r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text)) as Record<string, unknown>;
    console.log(`\n== ${name} isError=${r.isError ?? false}\n${JSON.stringify(body).slice(0, 400)}`);
    return body;
  };
  const preview = await call("preview_order", {});
  check(typeof preview.confirmation_id === "string", "preview_order gave no confirmation_id");
  const order = await call("place_order", { confirmation_id: preview.confirmation_id });
  check(typeof order.order_id === "string" && order.status === "PLACED", "place_order did not place the order");
  const replay = await call("place_order", { confirmation_id: preview.confirmation_id });
  check((replay.error as { code?: string })?.code === "CONFIRMATION_USED", "a used confirmation_id was accepted again");
  const tracked = await call("track_order", {});
  check(tracked.order_id === order.order_id, "track_order did not find the order");
  const cancelled = await call("cancel_order", { order_id: order.order_id });
  check(cancelled.status === "CANCELLED", "cancel_order did not cancel");
  await client.close();

  // Another user must not see it.
  const other = await connect(await newToken());
  const peek = await other.callTool({ name: "track_order", arguments: { order_id: order.order_id } });
  check(Boolean(peek.isError) && JSON.stringify(peek.content).includes("ORDER_NOT_FOUND"), "another user could see this order");
  await other.close();
  console.log("\nMCP smoke passed");
}

function check(ok: boolean, msg: string) {
  if (!ok) throw new Error(`MCP smoke failed: ${msg}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
