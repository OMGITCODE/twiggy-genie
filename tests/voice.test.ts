/** Voice helpers: fake microphone and speaker, no browser needed. */
import { describe, expect, it, vi } from "vitest";
import { listen, micErrorText, recognitionCtor, speak, speakableText, type Recognition } from "@/lib/client/voice";

/** A fake SpeechRecognition that the test drives by hand. */
function fakeRecognition() {
  const made: FakeRec[] = [];
  class FakeRec implements Recognition {
    lang = "";
    interimResults = false;
    continuous = true;
    maxAlternatives = 5;
    onresult: Recognition["onresult"] = null;
    onerror: Recognition["onerror"] = null;
    onend: Recognition["onend"] = null;
    started = false;
    start = () => void (this.started = true);
    stop = () => this.onend?.();
    abort = () => this.onend?.();
    constructor() {
      made.push(this);
    }
    say(parts: [string, boolean][]) {
      const results = parts.map(([t, isFinal]) => Object.assign([{ transcript: t }], { isFinal }));
      this.onresult?.({ resultIndex: 0, results });
    }
  }
  return { Ctor: FakeRec, made };
}

describe("voice input", () => {
  it("finds SpeechRecognition, or Chrome's webkit version, or nothing (Firefox)", () => {
    const A = class {};
    expect(recognitionCtor({ SpeechRecognition: A })).toBe(A);
    expect(recognitionCtor({ webkitSpeechRecognition: A })).toBe(A);
    expect(recognitionCtor({})).toBeNull();
  });

  it("listens once in the chosen language and passes interim then final text", () => {
    const { Ctor, made } = fakeRecognition();
    const got: [string, boolean][] = [];
    const onDone = vi.fn();
    const stop = listen(Ctor, "hi-IN", { onText: (t, f) => got.push([t, f]), onError: () => {}, onDone });
    const rec = made[0];
    expect(rec).toMatchObject({ lang: "hi-IN", interimResults: true, continuous: false, started: true });
    rec.say([["do masala", false]]);
    rec.say([["do masala dosa ", true]]);
    expect(got).toEqual([["do masala", false], ["do masala dosa", true]]);
    stop();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("turns errors into plain words, and ignores our own abort", () => {
    const { Ctor, made } = fakeRecognition();
    const errors: string[] = [];
    listen(Ctor, "en-IN", { onText: () => {}, onError: (m) => errors.push(m), onDone: () => {} });
    made[0].onerror?.({ error: "aborted" });
    made[0].onerror?.({ error: "not-allowed" });
    expect(errors).toEqual([micErrorText("not-allowed")]);
    expect(errors[0]).toMatch(/permission/);
  });
});

describe("voice output", () => {
  it("reads rupees as words and drops markdown and internal ids", () => {
    expect(speakableText("**Total ₹2,860** for order (ord_oogzEwEeeE_2). Shall I place it?")).toBe("Total 2860 rupees for order. Shall I place it?");
  });

  it("cuts long replies at a sentence end", () => {
    const long = "This is one sentence. ".repeat(40);
    const cut = speakableText(long, 600);
    expect(cut.endsWith("sentence.")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(600);
    expect(speakableText("a".repeat(700), 600)).toHaveLength(600);
  });

  it("stops the previous reply, then speaks the new one in the chosen language", () => {
    const spoken: { text: string; lang: string; voice?: unknown }[] = [];
    const synth = {
      cancel: vi.fn(),
      speak: (u: SpeechSynthesisUtterance) => spoken.push({ text: u.text, lang: u.lang, voice: u.voice }),
      getVoices: () => [{ lang: "en-US", name: "US" }, { lang: "hi-IN", name: "Lekha" }],
    };
    class Utterance {
      lang = "";
      voice: unknown = null;
      constructor(public text: string) {}
    }
    speak(synth, Utterance as unknown as typeof SpeechSynthesisUtterance, "Haan, ₹150 ka gulab jamun?", "hi-IN");
    expect(synth.cancel).toHaveBeenCalledOnce();
    expect(spoken).toEqual([{ text: "Haan, 150 rupees ka gulab jamun?", lang: "hi-IN", voice: { lang: "hi-IN", name: "Lekha" } }]);
  });
});
