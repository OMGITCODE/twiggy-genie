"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { trackOrder } from "@/lib/client/live-order";
import { listen, recognitionCtor, speak, type VoiceLang } from "@/lib/client/voice";
import { FINISH_REPLY } from "@/lib/genie/consent";
import {
  ConfirmCard,
  DishCards,
  HighValueCard,
  PlacedCard,
  ToolCard,
  dishesFrom,
  toolError,
  toolOutput,
  type ToolPart,
} from "@/components/chat/ToolViews";

type CartItem = { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number };
type Order = {
  order_id: string;
  restaurant_name?: string;
  placed_at?: string;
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

/** The tool results the user acts on: a preview, a ₹2,000 check, or a placed order. */
function isDecisionPart(p: UIMessage["parts"][number]): p is ToolPart {
  if (p.type !== "dynamic-tool" || p.state !== "output-available") return false;
  if (p.toolName === "preview_order") return !toolError(p);
  if (p.toolName === "place_order") return !toolError(p) || toolError(p)?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED";
  return false;
}

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [panelError, setPanelError] = useState(false);
  const [showPanel, setShowPanel] = useState(false); // phones: the cart opens on tap
  const bottom = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const refreshPanel = useCallback(async () => {
    try {
      const res = await fetch("/api/me/cart");
      if (res.status === 401) return setLoggedOut(true);
      setPanelError(!res.ok);
      if (res.ok) setPanel(await res.json());
    } catch {
      setPanelError(true); // offline or server down: keep the last cart we had
    }
  }, []);

  // ---- voice (browser Web Speech API; see src/lib/client/voice.ts) ----
  const [micSupported, setMicSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>("en-IN");
  const [readAloud, setReadAloud] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);
  const voicePrefs = useRef({ readAloud, voiceLang });
  useEffect(() => {
    voicePrefs.current = { readAloud, voiceLang };
  }, [readAloud, voiceLang]);
  useEffect(() => {
    // Checked after mount, so the server-rendered HTML and the first client render match.
    const t = setTimeout(() => {
      setMicSupported(recognitionCtor(window) !== null);
      setReadAloud(localStorage.getItem("genie-read-aloud") === "1");
      const lang = localStorage.getItem("genie-voice-lang");
      if (lang === "hi-IN" || lang === "en-IN") setVoiceLang(lang);
    }, 0);
    return () => {
      clearTimeout(t);
      stopListening.current?.();
      if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    };
  }, []);

  const { messages, sendMessage, status, error, regenerate, clearError } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
    onFinish: ({ message }) => {
      void refreshPanel();
      const { readAloud: on, voiceLang: lang } = voicePrefs.current;
      if (on && typeof speechSynthesis !== "undefined") {
        const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
        speak(speechSynthesis, SpeechSynthesisUtterance, text, lang);
      }
    },
  });

  const toggleMic = () => {
    if (listening) return stopListening.current?.();
    const Ctor = recognitionCtor(window);
    if (!Ctor) return;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); // don't let Genie's voice be heard as yours
    setVoiceNote(null);
    setListening(true);
    stopListening.current = listen(Ctor, voiceLang, {
      onText: (text, final) => {
        setInput(text);
        if (final) setVoiceNote("Check the text, then press Send. Nothing is sent until you do.");
      },
      onError: (msg) => setVoiceNote(msg),
      onDone: () => {
        setListening(false);
        stopListening.current = null;
        inputRef.current?.focus();
      },
    });
  };

  // Load the cart on open and refresh it whenever a tool finishes. The fetch is
  // scheduled (not called directly) so React never sets state inside the effect body.
  const toolsDone = messages.flatMap((m) => m.parts).filter((p) => p.type === "dynamic-tool" && p.state === "output-available").length;
  useEffect(() => {
    const t = setTimeout(refreshPanel, 0);
    return () => clearTimeout(t);
  }, [toolsDone, refreshPanel]);
  // Live tracking: follow the newest active order (SSE, or polling as a fallback).
  const activeId = panel?.orders.find((o) => !["DELIVERED", "CANCELLED"].includes(o.status))?.order_id;
  const [liveMode, setLiveMode] = useState<"sse" | "poll" | "stopped">("sse");
  useEffect(() => {
    if (!activeId) return;
    const tracker = trackOrder(
      activeId,
      (order) => setPanel((p) => (p ? { ...p, orders: p.orders.map((o) => (o.order_id === order.order_id ? { ...o, ...order } : o)) } : p)),
      {
        EventSource: typeof EventSource === "undefined" ? undefined : EventSource,
        poll: async () => {
          const res = await fetch("/api/me/cart");
          if (!res.ok) return null;
          const data = (await res.json()) as Panel;
          return data.orders.find((o) => o.order_id === activeId) ?? null;
        },
        setInterval: (fn, ms) => window.setInterval(fn, ms),
        clearInterval: (id) => window.clearInterval(id as number),
        onMode: setLiveMode,
      },
    );
    return () => tracker.stop(); // closes the stream or the polling when the order changes or the page unmounts
  }, [activeId]);
  useEffect(() => {
    // Braces matter: newer browsers make scrollIntoView return a Promise, and an effect may only return a cleanup function.
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, error]); // an error box appears after the last message, so scroll to it too

  const busy = status === "streaming" || status === "submitted";
  const send = (text: string) => {
    if (!text.trim() || busy) return;
    if (error) clearError();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    setVoiceNote(null);
    sendMessage({ text });
    setInput("");
  };
  const startEdit = () => {
    setInput("Change my order: ");
    inputRef.current?.focus();
  };
  // Only the newest preview / ₹2,000 check gets live buttons, and only while Genie is waiting for the user.
  const last = messages.at(-1);
  const latestDecision = last?.role === "assistant" ? last.parts.filter(isDecisionPart).at(-1) : undefined;
  // After a failed reply: what its tools already did is real, so "Try again" must not do it twice.
  const orderPlaced = latestDecision?.toolName === "place_order" && !toolError(latestDecision);
  const toolsRan = last?.role === "assistant" && last.parts.some((p) => p.type === "dynamic-tool" && p.state === "output-available");
  const tryAgain = () => (toolsRan ? send(FINISH_REPLY) : regenerate());
  const latestPreviewId = messages
    .flatMap((m) => m.parts)
    .filter((p): p is ToolPart => isDecisionPart(p) && p.toolName === "preview_order")
    .at(-1)?.toolCallId;
  const itemCount = panel?.cart.items.reduce((n, i) => n + i.quantity, 0) ?? 0;

  if (loggedOut) {
    return (
      <p>
        Please <Link className="text-orange-700 underline" href="/login">log in</Link> or{" "}
        <Link className="text-orange-700 underline" href="/signup">sign up</Link> to chat with Genie.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_300px]">
      {/* Phones: a one-line cart summary that opens the cart panel. */}
      <button
        onClick={() => setShowPanel((v) => !v)}
        className="flex items-center justify-between rounded border bg-white px-3 py-2 text-sm md:hidden"
        aria-expanded={showPanel}
      >
        <span>🛒 {itemCount ? `${itemCount} item${itemCount > 1 ? "s" : ""} · ₹${panel?.cart.total}` : "Cart empty"}</span>
        <span className="text-orange-700">{showPanel ? "Hide" : "Show"} cart &amp; orders</span>
      </button>
      <section className="flex h-[calc(100dvh-13rem)] min-h-[420px] flex-col rounded border bg-white md:h-[75vh]">
        <div className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">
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
              <div className={`inline-block max-w-[95%] rounded-lg px-3 py-2 text-left text-sm sm:max-w-[90%] ${m.role === "user" ? "bg-orange-600 text-white" : "bg-neutral-100"}`}>
                {m.parts.map((part, i) => {
                  if (part.type === "text") return <p key={i} className="whitespace-pre-wrap">{part.text}</p>;
                  if (part.type !== "dynamic-tool") return null;
                  const actions = {
                    onSend: send,
                    onEdit: startEdit,
                    active: part === latestDecision && status === "ready",
                    replaced: part.toolCallId !== latestPreviewId,
                  };
                  const out = toolOutput(part);
                  const err = toolError(part);
                  return (
                    <div key={i}>
                      <DishCards dishes={dishesFrom(part)} />
                      {part.toolName === "preview_order" && out && !err && <ConfirmCard preview={out as never} {...actions} />}
                      {part.toolName === "place_order" && err?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && <HighValueCard error={err} {...actions} />}
                      {part.toolName === "place_order" && out && !err && <PlacedCard order={out as never} />}
                      <ToolCard part={part} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {status === "submitted" && <p className="text-sm text-neutral-500">Genie is thinking...</p>}
          {error && (
            <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p>
                {error.message.startsWith("Genie")
                  ? error.message
                  : orderPlaced
                    ? "The connection broke after your order was placed. You can follow it under “Recent orders”."
                    : "Genie couldn't be reached (network or server problem). If you had just confirmed an order, check “Recent orders” before you try again."}
              </p>
              {!orderPlaced && <button onClick={tryAgain} className="mt-2 rounded border border-red-300 bg-white px-3 py-1 hover:bg-red-100">Try again</button>}
            </div>
          )}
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
            ref={inputRef}
            className="min-w-0 flex-1 rounded border p-2 text-base sm:text-sm"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? "Listening..." : 'Try "a vegetarian dinner without dairy under 350"'}
            aria-label="Message to Genie"
          />
          {micSupported && (
            <button
              type="button"
              onClick={toggleMic}
              aria-pressed={listening}
              aria-label={listening ? "Stop listening" : "Speak your order"}
              title={listening ? "Stop listening" : "Speak your order"}
              className={`rounded border px-3 text-base ${listening ? "animate-pulse border-red-400 bg-red-50" : "hover:bg-orange-50"}`}
            >
              {listening ? "■" : "🎤"}
            </button>
          )}
          <button className="rounded bg-orange-600 px-4 text-sm text-white disabled:opacity-50" disabled={busy}>
            Send
          </button>
        </form>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pb-2 text-xs text-neutral-600">
          {voiceNote && <p role="status" className="w-full text-orange-800">{voiceNote}</p>}
          {micSupported && (
            <label className="flex items-center gap-1">
              Voice language
              <select
                className="rounded border px-1 py-0.5"
                value={voiceLang}
                onChange={(e) => {
                  const lang = e.target.value as VoiceLang;
                  setVoiceLang(lang);
                  localStorage.setItem("genie-voice-lang", lang);
                }}
              >
                <option value="en-IN">English (India)</option>
                <option value="hi-IN">हिन्दी (Hindi)</option>
              </select>
            </label>
          )}
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={readAloud}
              onChange={(e) => {
                setReadAloud(e.target.checked);
                localStorage.setItem("genie-read-aloud", e.target.checked ? "1" : "0");
                if (!e.target.checked && typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
              }}
            />
            Read replies aloud
          </label>
        </div>
      </section>

      <aside className={`space-y-4 md:block ${showPanel ? "block" : "hidden"}`}>
        {panelError && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">Couldn&apos;t refresh your cart just now. Showing the last known state.</p>}
        <div className="rounded border bg-white p-4 text-sm">
          <h2 className="mb-2 font-semibold">Your cart</h2>
          {!panel || panel.cart.items.length === 0 ? (
            <p className="text-neutral-500">Your cart is empty. Tell Genie what you feel like eating.</p>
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
              Recent orders {activeId && <span className="ml-1 text-xs font-normal text-green-700">{liveMode === "poll" ? "(refreshing every 5s)" : "● live"}</span>}
            </h2>
            {panel.orders.map((o) => (
              <div key={o.order_id} className="mb-2">
                <div className="flex justify-between gap-2">
                  <span>
                    {o.restaurant_name ?? "Order"} · ₹{o.total}
                    {o.placed_at && <span className="block text-xs text-neutral-500">{new Date(o.placed_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>}
                  </span>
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
