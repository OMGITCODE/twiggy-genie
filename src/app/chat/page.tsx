"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { decisionsOf, groupParts, isDecision, menusOf, openMenu, toolError, toolOutput, type ToolPart } from "@/lib/client/chat-parts";
import { trackOrder } from "@/lib/client/live-order";
import { listen, recognitionCtor, speak, type VoiceLang } from "@/lib/client/voice";
import { addToDraft, rupees } from "@/lib/client/words";
import { FINISH_REPLY } from "@/lib/genie/consent";
import { CartPanel, isActive, type Panel } from "@/components/chat/CartPanel";
import { Reply } from "@/components/chat/Reply";
import { ConfirmCard, DishMenu, HighValueCard, PlacedCard, ToolSteps } from "@/components/chat/ToolViews";
import { Icon, Logo } from "@/components/icons";

const SUGGESTIONS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Get me a light lunch",
  "Kuch meetha chahiye, 150 ke andar",
  "Where is my order?",
];

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [panelError, setPanelError] = useState(false);
  const [showPanel, setShowPanel] = useState(false); // phones: the cart opens on tap
  const bottom = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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
  const [note, setNote] = useState<string | null>(null); // the line below the message box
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

  /** Stops the mic and keeps the words that are in the message box already. */
  const endDictation = () => {
    stopListening.current?.();
    stopListening.current = null;
  };
  const toggleMic = () => {
    if (listening) return stopListening.current?.();
    const Ctor = recognitionCtor(window);
    if (!Ctor) return;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); // don't let Genie's voice be heard as yours
    setNote(null);
    setListening(true);
    const typed = input.trim();
    stopListening.current = listen(Ctor, voiceLang, {
      onText: (text, final) => {
        if (!stopListening.current) return; // the message was sent or changed since: a late result must not overwrite it
        setInput(typed ? `${typed} ${text}` : text);
        if (final) setNote("Check the text, then press Send. Nothing is sent until you do.");
      },
      onError: (msg) => setNote(msg),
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
  const activeOrder = panel?.orders.find(isActive);
  const activeId = activeOrder?.order_id;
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
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (messages.length > 0) bottom.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
  }, [messages, error, activeId]); // also when an error box appears, or the progress of a new order

  const busy = status === "streaming" || status === "submitted";
  const sending = useRef(false); // set at once, so a second tap is ignored even before the page has changed
  /** Sends one message. It doesn't touch the message box, so a button never throws away what is being written there. */
  const send = (text: string) => {
    if (!text.trim() || busy || sending.current) return false;
    if (error) clearError();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    setNote(null);
    sending.current = true;
    void sendMessage({ text }).finally(() => {
      sending.current = false;
    });
    return true;
  };
  /** A tap on a dish or on a first idea. It is sent at once, unless a message is being written: then it is added to that. */
  const choose = (text: string) => {
    if (!input.trim()) return void send(text);
    endDictation();
    setInput(addToDraft(input, text));
    setNote("Added to your message. Nothing is sent until you press Send.");
    inputRef.current?.focus();
  };
  const startEdit = () => {
    if (!input.trim()) setInput("Change my order: ");
    inputRef.current?.focus();
  };
  // Only the newest preview / ₹2,000 check gets live buttons, and only while Genie is waiting for the user.
  const last = messages.at(-1);
  const latestDecision = last?.role === "assistant" ? last.parts.filter(isDecision).at(-1) : undefined;
  // After a failed reply: what its tools already did is real, so "Try again" must not do it twice.
  const orderPlaced = latestDecision?.toolName === "place_order" && !toolError(latestDecision);
  const toolsRan = last?.role === "assistant" && last.parts.some((p) => p.type === "dynamic-tool" && p.state === "output-available");
  const tryAgain = () => (toolsRan ? send(FINISH_REPLY) : regenerate());
  const latestPreviewId = messages
    .flatMap((m) => m.parts)
    .filter((p): p is ToolPart => isDecision(p) && p.toolName === "preview_order")
    .at(-1)?.toolCallId;
  const menuId = openMenu(messages, status === "ready"); // the only menu that can be tapped
  const itemCount = panel?.cart.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const summary = itemCount
    ? `${itemCount} item${itemCount > 1 ? "s" : ""} · ${rupees(panel?.cart.total ?? 0)}`
    : activeOrder
      ? `Arrives in ${activeOrder.minutes_remaining} min`
      : "Cart empty";
  // Shown until Genie's own words arrive, also between two tool calls.
  const thinking = busy && !(last?.role === "assistant" && last.parts.at(-1)?.type === "text");

  if (loggedOut) {
    return (
      <div className="card mx-auto my-auto max-w-md space-y-4 text-center">
        <Logo className="mx-auto size-14" />
        <h1 className="text-3xl">Log in to chat with Genie</h1>
        <p className="text-muted">Genie needs to know your diet, your allergies and your city.</p>
        <p className="flex justify-center gap-3">
          <Link className="btn btn-main" href="/login">Log in</Link>
          <Link className="btn" href="/signup">Sign up</Link>
        </p>
      </div>
    );
  }

  return (
    // The chat fills the screen below the header (3.5rem), and only the messages scroll.
    <div className="mx-auto grid h-[calc(100dvh-3.5rem)] min-h-96 w-full max-w-6xl grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_21rem] md:grid-rows-1">
      <h1 className="sr-only">Chat with Genie</h1>
      {/* Phones: a one-line summary that opens the cart and the orders. */}
      <button type="button" onClick={() => setShowPanel((v) => !v)} aria-expanded={showPanel}
        className="flex min-h-12 items-center justify-between gap-3 border-b bg-white px-4 md:hidden">
        <span className="flex items-center gap-2 font-semibold"><Icon name={itemCount || !activeOrder ? "bag" : "clock"} /> {summary}</span>
        <span className="flex items-center gap-1 text-sm text-link">
          {showPanel ? "Hide" : "Show"} cart &amp; orders <Icon name="down" className={`size-4 ${showPanel ? "rotate-180" : ""}`} />
        </span>
      </button>

      <section className={`min-h-0 flex-col md:flex ${showPanel ? "hidden" : "flex"}`}>
        <div role="log" aria-label="Conversation" aria-busy={busy} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          {messages.length === 0 && (
            <div className="mx-auto my-auto w-full max-w-2xl px-4 py-6 sm:px-6">
              <h2 className="text-4xl sm:text-5xl">What do you feel like eating?</h2>
              <p className="mt-3 text-muted">Genie blocks dishes tagged with your selected allergens. Nothing is ordered without your yes.</p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => choose(s)} className="btn justify-start py-3 text-left font-normal">{s}</button>
                ))}
              </div>
            </div>
          )}
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 empty:hidden sm:px-6">
            {messages.map((m) => {
              if (m.role === "user") return <p key={m.id} className="bubble">{m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}</p>;
              return (
                <div key={m.id} className="grid gap-x-3 gap-y-2 sm:grid-cols-[1.75rem_minmax(0,36rem)]">
                  <p className="flex items-center gap-2 self-start text-sm font-semibold text-muted"><Logo className="size-7" /> <span className="sm:sr-only">Genie</span></p>
                  <div className="min-w-0 space-y-4">
                    {groupParts(m.parts).map((group, i) => {
                      if ("text" in group) return <Reply key={i} text={group.text} />;
                      const menus = menusOf(group.tools);
                      return (
                        <div key={i} className="space-y-4">
                          <ToolSteps parts={group.tools} />
                          {menus.map((menu, i) => {
                            const newest = i === menus.length - 1;
                            return <DishMenu key={menu.id} dishes={menu.dishes} rows={newest ? 6 : 3} onPick={menu.id === menuId ? choose : undefined} writing={newest && busy && m === last} />;
                          })}
                          {decisionsOf(group.tools).map((part) => {
                            const err = toolError(part);
                            const out = toolOutput(part);
                            const actions = {
                              onSend: send,
                              onEdit: startEdit,
                              active: part === latestDecision && status === "ready",
                              replaced: part.toolCallId !== latestPreviewId,
                            };
                            if (err) return <HighValueCard key={part.toolCallId} error={err} {...actions} />;
                            if (part.toolName === "preview_order") return <ConfirmCard key={part.toolCallId} preview={out as never} {...actions} />;
                            return <PlacedCard key={part.toolCallId} order={out as never} live={panel?.orders.find((o) => o.order_id === out?.order_id)} />;
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {thinking && <p className="flex items-center gap-3 text-muted"><Logo className="size-7 motion-safe:animate-pulse" /> Genie is thinking…</p>}
            {error && (
              <div role="alert" className="rounded-2xl border border-chili bg-chili-soft p-4 text-chili">
                <p>
                  {error.message.startsWith("Genie")
                    ? error.message
                    : orderPlaced
                      ? "The connection broke after your order was placed. You can follow it under “Recent orders”."
                      : "Genie couldn't be reached (network or server problem). If you had just confirmed an order, check “Recent orders” before you try again."}
                </p>
                {!orderPlaced && <button type="button" onClick={tryAgain} className="btn mt-3 text-ink">Try again</button>}
              </div>
            )}
          </div>
          <div ref={bottom} />
        </div>

        <div className="mx-auto w-full max-w-3xl px-3 pb-3 sm:px-6">
          <form
            className="flex items-end gap-1.5 rounded-2xl border border-edge bg-white p-1.5 pl-4 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-link"
            onSubmit={(e) => {
              e.preventDefault();
              if (!send(input)) return;
              endDictation();
              setInput("");
            }}
          >
            {/* It grows with the text, so a message with a dish added to it can be read as a whole. Enter sends. */}
            <textarea
              ref={inputRef}
              rows={1}
              enterKeyHint="send"
              className="field-sizing-content max-h-32 min-w-0 flex-1 resize-none self-center py-2 text-base outline-none"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
              placeholder={listening ? "Listening…" : "A vegetarian dinner under ₹350"}
              aria-label="Message to Genie"
            />
            {micSupported && (
              <button type="button" onClick={toggleMic} aria-pressed={listening} aria-label={listening ? "Stop listening" : "Speak your order"} title={listening ? "Stop listening" : "Speak your order"}
                className={`grid size-11 shrink-0 place-items-center rounded-xl ${listening ? "bg-chili-soft motion-safe:animate-pulse text-chili" : "text-muted hover:bg-ground"}`}>
                <Icon name={listening ? "stop" : "mic"} className="size-5" />
              </button>
            )}
            <button className="btn btn-main" disabled={busy}>Send</button>
          </form>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 px-1 text-sm text-muted">
            {note && <p role="status" className="w-full text-link">{note}</p>}
            {micSupported && (
              <label className="flex items-center gap-1.5">
                Voice language
                <select
                  className="rounded-md bg-transparent py-1 font-semibold"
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
            <label className="flex cursor-pointer items-center gap-1.5 py-1">
              <input
                type="checkbox"
                className="size-4 accent-ink"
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
        </div>
      </section>

      <aside className={`relative min-h-0 overflow-y-auto p-4 md:block md:border-l md:p-6 ${showPanel ? "" : "hidden"}`}>
        {panelError && <p className="mb-4 rounded-xl bg-turmeric-soft p-3 text-sm text-turmeric">Couldn&apos;t refresh your cart just now. Showing the last known state.</p>}
        <CartPanel panel={panel} polling={liveMode === "poll"} />
      </aside>
    </div>
  );
}
