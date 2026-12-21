/**
 * Quick check with a real MCP client: connect with a fresh eval token, list
 * tools, and call a few of them.
 *   npx tsx scripts/mcp-smoke.ts [baseUrl]
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2] ?? "http://localhost:3000";

async function main() {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  console.log("instructions present:", Boolean(client.getInstructions()));
  const { tools } = await client.listTools();
  console.log("tools:", tools.map((t) => t.name).join(", "));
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
  const order = await call("place_order", { confirmation_id: preview.confirmation_id });
  await call("place_order", { confirmation_id: preview.confirmation_id }); // replay must fail
  await call("track_order", {});
  await call("cancel_order", { order_id: order.order_id });
  await client.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
