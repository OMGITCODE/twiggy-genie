/**
 * One Postgres connection pool per server instance.
 *
 * We use the standard `pg` driver everywhere (local Postgres and Neon's pooled
 * connection string on Vercel). It supports real interactive transactions,
 * which checkout needs (lock the cart, check it, create the order, commit).
 */
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { twiggyPool?: Pool; twiggyDb?: DB };

export function getDb(): DB {
  if (!globalForDb.twiggyDb) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalForDb.twiggyPool = new Pool({ connectionString, max: 5 });
    globalForDb.twiggyDb = drizzle(globalForDb.twiggyPool, { schema });
  }
  return globalForDb.twiggyDb;
}

/** Used by tests and scripts to shut the pool down cleanly. */
export async function closeDb(): Promise<void> {
  await globalForDb.twiggyPool?.end();
  globalForDb.twiggyPool = undefined;
  globalForDb.twiggyDb = undefined;
}

/** A transaction handle, and "anything you can run queries on". */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Queryable = DB | Tx;
