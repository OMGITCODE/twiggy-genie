// Point the app at the throwaway test database before any module reads DATABASE_URL.
import "dotenv/config";
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Tests never call the real weather API (tests/weather.test.ts turns it on with a fake fetch).
process.env.GENIE_WEATHER ??= "off";
