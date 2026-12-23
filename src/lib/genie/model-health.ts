/**
 * Remembers which Gemini models are out of quota or failing, so Genie doesn't
 * knock on the same closed door at every step of every turn.
 *
 *   429 with a per-DAY quota  -> skip until the free quota resets (midnight in California, about 1:30 PM IST in winter)
 *   429 per minute            -> skip for the time Google asks (or 60s)
 *   5xx or no answer in time  -> skip for 2 minutes
 *
 * Kept in memory: each server instance learns it once, which needs no extra
 * database call. If every model is resting, all are tried anyway.
 */
const restingUntil = new Map<string, number>();

type ApiFailure = { statusCode?: number; responseBody?: string; message?: string };

/** Milliseconds until the next midnight in California, when Gemini's daily quota resets. */
export function msToQuotaReset(now: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (24 * 3600 - (get("hour") * 3600 + get("minute") * 60 + get("second"))) * 1000;
}

export function restMs(err: unknown, now = Date.now()): number {
  const e = err as ApiFailure;
  const body = `${e.responseBody ?? ""} ${e.message ?? ""}`;
  if (e.statusCode === 429) {
    if (/per ?day/i.test(body)) return msToQuotaReset(now);
    const asked = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/) ?? body.match(/retry in (\d+(?:\.\d+)?)s/i);
    return asked ? Math.ceil(Number(asked[1])) * 1000 : 60_000;
  }
  return (e.statusCode ?? 0) >= 500 ? 120_000 : 0;
}

export function markFailed(model: string, err: unknown, now = Date.now()) {
  const ms = restMs(err, now);
  if (ms > 0) restingUntil.set(model, now + ms);
}

/** The models worth trying now, in order. Never empty: with all resting, everything is tried again. */
export function availableModels(models: string[], now = Date.now()): string[] {
  const up = models.filter((m) => (restingUntil.get(m) ?? 0) <= now);
  return up.length ? up : models;
}

/** With every model resting: how long until the first one is back (0 = one is available now). */
export function msUntilAvailable(models: string[], now = Date.now()): number {
  return Math.max(0, Math.min(...models.map((m) => (restingUntil.get(m) ?? 0) - now)));
}

/** Only for tests. */
export function clearModelHealth() {
  restingUntil.clear();
}
