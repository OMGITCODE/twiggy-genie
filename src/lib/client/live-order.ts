/**
 * Follows one order's status in the browser (G3).
 *
 * 1. Server-Sent Events from /api/orders/<id>/stream when the browser has EventSource.
 * 2. Polling every 5s when it doesn't, or after 3 failed connections in a row
 *    (a normal reconnect after the server's ~50s limit is one error followed by
 *    a successful "open", which resets the count).
 * Stops by itself at DELIVERED or CANCELLED. Framework-free so it can be unit tested
 * with fake EventSource and timers; the chat page uses it from a React effect.
 */
export type LiveOrder = { order_id: string; status: string };

type EventSourceLike = {
  addEventListener(type: string, fn: (e: MessageEvent) => void): void;
  onerror: ((e: Event) => void) | null;
  onopen: ((e: Event) => void) | null;
  close(): void;
};

export type TrackerDeps = {
  EventSource?: new (url: string) => EventSourceLike; // undefined = not supported
  poll: () => Promise<LiveOrder | null>; // fetch the current order, for the fallback
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  onMode?: (mode: "sse" | "poll" | "stopped") => void; // to show "live" or "refreshing"
};

export const MAX_SSE_FAILURES = 3;
export const POLL_MS = 5000;
const FINAL = new Set(["DELIVERED", "CANCELLED"]);

export function trackOrder(orderId: string, onUpdate: (o: LiveOrder) => void, deps: TrackerDeps) {
  let es: EventSourceLike | null = null;
  let timer: unknown = null;
  let stopped = false;
  let mode: "sse" | "poll" | "stopped" = "sse";
  const setMode = (m: typeof mode) => {
    mode = m;
    deps.onMode?.(m);
  };

  const stop = () => {
    stopped = true;
    setMode("stopped");
    es?.close();
    es = null;
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
  };
  const update = (o: LiveOrder) => {
    if (stopped) return;
    onUpdate(o);
    if (FINAL.has(o.status)) stop();
  };
  const startPolling = () => {
    if (stopped || timer !== null) return; // never two intervals
    setMode("poll");
    timer = deps.setInterval(() => {
      deps.poll().then((o) => o && update(o)).catch(() => {});
    }, POLL_MS);
  };

  if (!deps.EventSource) startPolling();
  else {
    let failures = 0;
    setMode("sse");
    es = new deps.EventSource(`/api/orders/${orderId}/stream`);
    es.onopen = () => {
      failures = 0;
    };
    es.addEventListener("status", (e) => {
      failures = 0;
      update(JSON.parse(e.data) as LiveOrder);
    });
    es.addEventListener("done", () => stop());
    es.onerror = () => {
      if (stopped) return;
      if (++failures >= MAX_SSE_FAILURES) {
        es?.close();
        es = null;
        startPolling();
      }
    };
  }

  return { stop, mode: () => mode };
}
