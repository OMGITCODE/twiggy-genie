import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq, inArray } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import { carts, dishes, restaurants, users } from "@/db/schema";
import { applyStatedBudget, viewCart } from "@/lib/services/cart";
import { createEvalUser, evalProfileSchema } from "@/lib/services/users";
import { buildMcpServer } from "@/mcp/server";

const madeUsers: string[] = [];
/** Creates a fresh user the same way POST /api/eval/token does. */
export async function makeUser(profile: { diet: string; allergens?: string[]; city: string; budget?: number }) {
  const userId = await createEvalUser(getDb(), evalProfileSchema.parse(profile), "test");
  madeUsers.push(userId);
  return userId;
}

const clients: Client[] = [];
/** For afterAll in every file that uses `person` or `openKitchen`. */
export async function closeAll() {
  await Promise.all(clients.map((c) => c.close()));
  if (kitchens.length) {
    const db = getDb();
    await db.delete(users).where(inArray(users.id, madeUsers)); // their carts and orders go with them
    await db.delete(dishes).where(inArray(dishes.restaurantId, kitchens));
    await db.delete(restaurants).where(inArray(restaurants.id, kitchens));
  }
  await closeDb();
}

/** A fresh user with a real MCP client, like an external assistant that is signed in as them. */
export async function person(diet = "nonveg", allergens: string[] = [], city = "Bengaluru", budget?: number) {
  const db = getDb();
  const userId = await makeUser({ diet, allergens, city, budget });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(db, userId).connect(b);
  const client = new Client({ name: "external", version: "1.0.0" });
  await client.connect(a);
  clients.push(client);
  return {
    userId,
    /** What Genie saves from a message before its model runs. */
    says: (text: string) => applyStatedBudget(db, userId, text),
    limits: async () => (await viewCart(db, userId)).active_limits,
    /** What the database holds, not what a function returned. */
    saved: async () => (await db.select().from(carts).where(eq(carts.userId, userId)))[0],
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const body = (r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text)) as Record<string, unknown>;
      return { ...body, code: r.isError ? (body.error as { code: string }).code : "OK" } as Record<string, unknown> & { code: string };
    },
  };
}

const kitchens: string[] = [];
type KitchenDish = { name: string; price: number; vegType?: "veg" | "egg" | "nonveg"; allergens?: string[] };
/**
 * A restaurant with prices and names the dataset doesn't have (its cheapest dish costs ₹92), for exact
 * totals. Only in the test database, and `closeAll` removes it. Returns the dish ids by name.
 */
export async function openKitchen(id: string, city: string, menu: KitchenDish[]): Promise<Record<string, string>> {
  const db = getDb();
  const [near] = await db.select().from(restaurants).where(eq(restaurants.city, city)).limit(1);
  await db.insert(restaurants).values({ ...near, id, name: `Test Kitchen ${id}`, cuisine: "Test", description: "A kitchen for tests.", isOpen: true }).onConflictDoNothing();
  kitchens.push(id);
  const rows = menu.map(({ name, price, vegType = "veg", allergens = [] }, i) => ({
    id: `D${id.slice(1)}${i}`, restaurantId: id, name, price, vegType, allergens, jainFriendly: false, spiceLevel: 1, prepMinutes: 10, rating: 4,
  }));
  await db.insert(dishes).values(rows).onConflictDoNothing();
  return Object.fromEntries(rows.map((d) => [d.name, d.id]));
}
