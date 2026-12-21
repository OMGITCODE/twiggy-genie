"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type CartItem = { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number };
type Order = {
  order_id: string;
  status: string;
  total: number;
  minutes_remaining: number;
  timeline: { status: string; reached: boolean }[];
};
type Panel = {
  cart: {
    restaurant: { name: string } | null;
    items: CartItem[];
    total: number;
    eta_minutes: number | null;
    warnings: string[];
    active_limits: { max_total: number | null; blocked_allergens: string[]; diet: string };
  };
  orders: Order[];
};

const SUGGESTIONS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Get me a light lunch",
  "Kuch meetha chahiye, 150 ke andar",
  "Where is my order?",
];

/** One tool call, shown as a small expandable card (the "tool trace"). */
function ToolCard({ part }: { part: Extract<UIMessage["parts"][number], { type: "dynamic-tool" }> }) {
  const output = part.state === "output-available" ? (part.output as Record<string, unknown>) : null;
  const error = output && "error" in output ? (output.error as { code: string; message: string }) : null;
  const status =
    part.state === "output-available" ? (error ? `refused: ${error.code}` : "done") : part.state === "output-error" ? "failed" : "running...";
  return (
    <details className="my-1 rounded border border-neutral-200 bg-neutral-50 text-xs">
      <summary className="cursor-pointer px-2 py-1">
        <span className="font-mono">{part.toolName}</span> <span className={error ? "text-red-600" : "text-neutral-500"}>· {status}</span>
      </summary>
      <div className="space-y-1 px-2 pb-2">
        <div className="font-medium">Input</div>
        <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(part.input, null, 1)}</pre>
        {output && (
          <>
            <div className="font-medium">Result</div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(output, null, 1).slice(0, 3000)}</pre>
          </>
        )}
        {part.state === "output-error" && <pre className="text-red-600">{part.errorText}</pre>}
      </div>
    </details>
  );
}

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const refreshPanel = useCallback(async () => {
    const res = await fetch("/api/me/cart");
    if (res.status === 401) return setLoggedOut(true);
    if (res.ok) setPanel(await res.json());
  }, []);

  const { messages, sendMessage, status, error } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
    onFinish: () => void refreshPanel(),
  });

  // Load the cart on open and refresh it whenever a tool finishes. The fetch is
  // scheduled (not called directly) so React never sets state inside the effect body.
  const toolsDone = messages.flatMap((m) => m.parts).filter((p) => p.type === "dynamic-tool" && p.state === "output-available").length;
  useEffect(() => {
    const t = setTimeout(refreshPanel, 0);
    return () => clearTimeout(t);
  }, [toolsDone, refreshPanel]);
  // Live tracking: follow the newest active order over Server-Sent Events.
  // If SSE fails (proxy, old browser), poll every 5s instead.
  const activeId = panel?.orders.find((o) => !["DELIVERED", "CANCELLED"].includes(o.status))?.order_id;
  const [sseFailed, setSseFailed] = useState(false);
  useEffect(() => {
    if (!activeId || sseFailed || typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/orders/${activeId}/stream`);
    let errors = 0;
    es.addEventListener("status", (e) => {
      errors = 0;
      const order = JSON.parse((e as MessageEvent).data) as Order;
      setPanel((p) => (p ? { ...p, orders: p.orders.map((o) => (o.order_id === order.order_id ? order : o)) } : p));
    });
    es.addEventListener("done", () => es.close());
    es.onerror = () => {
      // A normal reconnect after the ~50s connection limit fires one error; several in a row mean SSE is not working.
      if (++errors >= 3) {
        es.close();
        setSseFailed(true);
      }
    };
    return () => es.close();
  }, [activeId, sseFailed]);
  useEffect(() => {
    if (!activeId || !sseFailed) return;
    const id = setInterval(refreshPanel, 5000);
    return () => clearInterval(id);
  }, [activeId, sseFailed, refreshPanel]);
  useEffect(() => {
    // Braces matter: newer browsers make scrollIntoView return a Promise, and an effect may only return a cleanup function.
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = (text: string) => {
    if (!text.trim() || status === "streaming" || status === "submitted") return;
    sendMessage({ text });
    setInput("");
  };

  if (loggedOut) {
    return (
      <p>
        Please <Link className="text-orange-700 underline" href="/login">log in</Link> to chat with Genie.
      </p>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_300px]">
      <section className="flex h-[75vh] flex-col rounded border bg-white">
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="space-y-2 text-sm text-neutral-600">
              <p>Hi! Tell me what you feel like eating. I&apos;ll check your diet and allergies, and I never order without your yes.</p>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-full border px-3 py-1 hover:bg-orange-50">{s}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "text-right" : ""}>
              <div className={`inline-block max-w-[90%] rounded-lg px-3 py-2 text-left text-sm ${m.role === "user" ? "bg-orange-600 text-white" : "bg-neutral-100"}`}>
                {m.parts.map((part, i) =>
                  part.type === "text" ? (
                    <p key={i} className="whitespace-pre-wrap">{part.text}</p>
                  ) : part.type === "dynamic-tool" ? (
                    <ToolCard key={i} part={part} />
                  ) : null,
                )}
              </div>
            </div>
          ))}
          {status === "submitted" && <p className="text-sm text-neutral-500">Genie is thinking...</p>}
          {error && <p className="text-sm text-red-600">Something went wrong: {error.message}</p>}
          <div ref={bottom} />
        </div>
        <form
          className="flex gap-2 border-t p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            className="flex-1 rounded border p-2 text-sm"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Try "a vegetarian dinner without dairy under 350"'
          />
          <button className="rounded bg-orange-600 px-4 text-sm text-white disabled:opacity-50" disabled={status === "streaming" || status === "submitted"}>
            Send
          </button>
        </form>
      </section>

      <aside className="space-y-4">
        <div className="rounded border bg-white p-4 text-sm">
          <h2 className="mb-2 font-semibold">Your cart</h2>
          {!panel || panel.cart.items.length === 0 ? (
            <p className="text-neutral-500">Empty</p>
          ) : (
            <div className="space-y-2">
              <p className="text-neutral-600">{panel.cart.restaurant?.name}</p>
              {panel.cart.items.map((i) => (
                <div key={i.dish_id} className="flex justify-between gap-2">
                  <span>{i.quantity} × {i.name}</span>
                  <span>₹{i.line_total}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-2 font-semibold">
                <span>Total</span>
                <span>₹{panel.cart.total}</span>
              </div>
              {panel.cart.eta_minutes != null && <p className="text-neutral-600">Arrives in about {panel.cart.eta_minutes} min</p>}
              {panel.cart.warnings.map((w) => <p key={w} className="text-xs text-amber-700">{w.split(": ").slice(1).join(": ")}</p>)}
            </div>
          )}
          {panel && (
            <p className="mt-3 text-xs text-neutral-500">
              Rules: {panel.cart.active_limits.diet}
              {panel.cart.active_limits.blocked_allergens.length ? `, no ${panel.cart.active_limits.blocked_allergens.join(", ")}` : ""}
              {panel.cart.active_limits.max_total ? `, max ₹${panel.cart.active_limits.max_total}` : ""}
            </p>
          )}
        </div>
        {panel && panel.orders.length > 0 && (
          <div className="rounded border bg-white p-4 text-sm">
            <h2 className="mb-2 font-semibold">
              Recent orders {activeId && <span className="ml-1 text-xs font-normal text-green-700">{sseFailed ? "(refreshing)" : "● live"}</span>}
            </h2>
            {panel.orders.map((o) => (
              <div key={o.order_id} className="mb-2">
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-xs">{o.order_id}</span>
                  <span className={o.status === "CANCELLED" ? "text-neutral-500" : "text-green-700"}>{o.status.replace(/_/g, " ")}</span>
                </div>
                {o.order_id === activeId && (
                  <>
                    <div className="mt-1 flex gap-1" aria-label="order progress">
                      {o.timeline.map((t) => (
                        <span key={t.status} title={t.status} className={`h-1.5 flex-1 rounded ${t.reached ? "bg-green-600" : "bg-neutral-200"}`} />
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-neutral-500">About {o.minutes_remaining} min to go</p>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
