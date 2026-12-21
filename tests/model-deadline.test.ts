import { describe, expect, it } from "vitest";
import { SlowModelError, startWithDeadline } from "@/lib/genie/agent";

/** A fake model stream: emits stream-start at once, then `parts` after `delayMs`. */
function fakeModel(delayMs: number, parts: { type: string; [k: string]: unknown }[]) {
  return async (signal: AbortSignal) => ({
    stream: new ReadableStream({
      async start(c) {
        c.enqueue({ type: "stream-start", warnings: [] });
        await new Promise((r) => setTimeout(r, delayMs));
        if (signal.aborted) return;
        parts.forEach((p) => c.enqueue(p));
        c.close();
      },
    }),
  });
}

describe("model first-answer deadline", () => {
  it("passes every chunk through when the model answers in time", async () => {
    const parts = [{ type: "text-start", id: "0" }, { type: "text-delta", id: "0", delta: "hi" }, { type: "finish" }];
    const res = await startWithDeadline(fakeModel(10, parts) as never, undefined, 500);
    const seen: string[] = [];
    for await (const p of res.stream as unknown as AsyncIterable<{ type: string }>) seen.push(p.type);
    expect(seen).toEqual(["stream-start", "text-start", "text-delta", "finish"]);
  });

  it("gives up with SlowModelError when only stream-start arrives in time", async () => {
    await expect(startWithDeadline(fakeModel(1000, [{ type: "text-start", id: "0" }]) as never, undefined, 50)).rejects.toBeInstanceOf(SlowModelError);
  });
});
