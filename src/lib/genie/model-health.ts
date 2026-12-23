/**
 * Remembers which Gemini models are out of quota or failing, so Genie doesn't
 * knock on the same closed door at every step of every turn.
 *
 *   429 with a per-DAY quota  -> left out until the free quota resets (midnight in California, about 1:30 PM IST in winter)
 *   429 per minute            -> left out for the time Google asks (or 60s)
 *   5xx or no answer in time  -> goes to the back of the queue for 2 minutes
 *
 * With a quota, Google tells us when to come back. The 2 minutes after a slow or
 * failed answer are only our guess, so that model is still asked before Genie
 * says "busy". Kept in memory: each server instance learns it once, which needs
 * no extra database call.
 */
type Rest = { until: number; outOfQuota: boolean };
const resting = new Map<string, Rest>();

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
  if (ms > 0) resting.set(model, { until: now + ms, outOfQuota: (err as ApiFailure).statusCode === 429 });
}

/** The model answered, so it gets its normal place back. */
export function markWorking(model: string) {
  resting.delete(model);
}

const restUntil = (model: string) => resting.get(model)?.until ?? 0;

/**
 * Whom to ask now, in order: healthy models first, then the slow or failing ones.
 * Models out of quota are left out. If that leaves nobody, only the one that is back
 * first is asked, so a used-up daily quota isn't tried again and again.
 */
export function availableModels(models: string[], now = Date.now()): string[] {
  const healthy = models.filter((m) => restUntil(m) <= now);
  const slow = models.filter((m) => restUntil(m) > now && !resting.get(m)!.outOfQuota);
  const queue = [...healthy, ...slow];
  return queue.length ? queue : [...models].sort((a, b) => restUntil(a) - restUntil(b)).slice(0, 1);
}

/** With every model resting: how long until the first one is back (0 = one is available now). */
export function msUntilAvailable(models: string[], now = Date.now()): number {
  return Math.max(0, Math.min(...models.map(restUntil)) - now);
}

/** Only for tests. */
export function clearModelHealth() {
  resting.clear();
}
