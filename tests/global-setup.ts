/** Runs once before all tests: migrate + seed the test database. */
import "dotenv/config";

export default async function setup() {
  if (!process.env.TEST_DATABASE_URL) throw new Error("Set TEST_DATABASE_URL (see .env.example)");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { seed } = await import("../scripts/seed");
  const { closeDb } = await import("../src/db/client");
  await seed();
  await closeDb();
}
