/** The browser's live-tracking logic, with a fake EventSource and fake timers. */
import { describe, expect, it } from "vitest";
import { MAX_SSE_FAILURES, trackOrder, type LiveOrder, type TrackerDeps } from "@/lib/client/live-order";

class FakeES {
  static last: FakeES;
  closed = false;
  listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
  onerror: ((e: Event) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  constructor(public url: string) {
    FakeES.last = this;
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  emit(type: string, data: unknown) {
    this.listeners[type]?.forEach((fn) => fn({ data: JSON.stringify(data) } as MessageEvent));
  }
  close() {
    this.closed = true;
  }
}

function setup(opts: { sse: boolean; pollAnswer?: LiveOrder }) {
  const intervals = new Map<number, () => void>();
  let next = 1;
  const seen: LiveOrder[] = [];
  const modes: string[] = [];
  const deps: TrackerDeps = {
    EventSource: opts.sse ? (FakeES as unknown as TrackerDeps["EventSource"]) : undefined,
    poll: async () => opts.pollAnswer ?? null,
    setInterval: (fn) => {
      intervals.set(next, fn);
      return next++;
    },
    clearInterval: (id) => intervals.delete(id as number),
    onMode: (m) => modes.push(m),
  };
  const tracker = trackOrder("ord_1", (o) => seen.push(o), deps);
  const tick = async () => {
    for (const fn of intervals.values()) fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { tracker, seen, modes, intervals, tick };
}

describe("live order tracking", () => {
  it("normal SSE: updates arrive, and delivery closes the stream", () => {
    const t = setup({ sse: true });
    const es = FakeES.last;
    expect(es.url).toBe("/api/orders/ord_1/stream");
    es.emit("status", { order_id: "ord_1", status: "PREPARING" });
    es.emit("status", { order_id: "ord_1", status: "DELIVERED" });
    expect(t.seen.map((o) => o.status)).toEqual(["PREPARING", "DELIVERED"]);
    expect(es.closed).toBe(true);
    expect(t.tracker.mode()).toBe("stopped");
  });

  it("cancellation also ends tracking", () => {
    const t = setup({ sse: true });
    FakeES.last.emit("status", { order_id: "ord_1", status: "CANCELLED" });
    expect(FakeES.last.closed).toBe(true);
    expect(t.intervals.size).toBe(0);
  });

  it("browser without EventSource: polls right away", async () => {
    const t = setup({ sse: false, pollAnswer: { order_id: "ord_1", status: "ACCEPTED" } });
    expect(t.tracker.mode()).toBe("poll");
    await t.tick();
    expect(t.seen[0].status).toBe("ACCEPTED");
  });

  it("a normal reconnect is not a failure; 3 failures in a row switch to polling, with one interval only", async () => {
    const t = setup({ sse: true, pollAnswer: { order_id: "ord_1", status: "OUT_FOR_DELIVERY" } });
    const es = FakeES.last;
    es.onerror!(new Event("error"));
    es.onopen!(new Event("open")); // reconnected after the server's 50s limit
    es.onerror!(new Event("error"));
    es.onerror!(new Event("error"));
    expect(t.tracker.mode()).toBe("sse");
    es.onerror!(new Event("error")); // third in a row
    expect(es.closed).toBe(true);
    expect(t.tracker.mode()).toBe("poll");
    for (let i = 0; i < MAX_SSE_FAILURES; i++) es.onerror!(new Event("error"));
    expect(t.intervals.size).toBe(1);
    await t.tick();
    expect(t.seen.at(-1)!.status).toBe("OUT_FOR_DELIVERY");
  });

  it("stop() (page closed or new order) cleans up everything", () => {
    const t = setup({ sse: false });
    t.tracker.stop();
    expect(t.intervals.size).toBe(0);
    const s = setup({ sse: true });
    s.tracker.stop();
    expect(FakeES.last.closed).toBe(true);
  });
});
