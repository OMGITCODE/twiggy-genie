/**
 * Voice for the Genie chat, using only the browser's built-in Web Speech API
 * (no extra service, no cost).
 *
 * Input: what you say is written into the message box. It is NOT sent by itself:
 * you read it and press Send. So a misheard "yes" can't place an order, and a
 * spoken yes goes through exactly the same consent check as a typed one.
 *
 * Output: when "Read replies aloud" is on, Genie's text reply is spoken.
 */

export type VoiceLang = "en-IN" | "hi-IN";

/** The parts of SpeechRecognition we use (it is not in TypeScript's DOM types yet). */
export type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
export type RecognitionCtor = new () => Recognition;

/** Chrome, Edge and Safari have it (Chrome as webkitSpeechRecognition); Firefox doesn't. */
export function recognitionCtor(w: unknown): RecognitionCtor | null {
  const win = w as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  return win?.SpeechRecognition ?? win?.webkitSpeechRecognition ?? null;
}

/** Friendly text for the recognition errors people actually hit. */
export function micErrorText(code: string): string {
  if (code === "not-allowed" || code === "service-not-allowed") return "Microphone permission was denied. Allow it in the browser's address bar, or type instead.";
  if (code === "no-speech") return "I didn't hear anything. Tap the mic and try again.";
  if (code === "audio-capture") return "No microphone was found.";
  if (code === "network") return "Voice needs an internet connection in this browser. You can type instead.";
  return "Voice input stopped. You can type instead.";
}

/**
 * Listens once. onText gets the text so far (interim results too, so the box
 * fills while you speak); onDone runs when listening ends for any reason.
 * Returns a function that stops listening.
 */
export function listen(
  Ctor: RecognitionCtor,
  lang: VoiceLang,
  handlers: { onText: (text: string, final: boolean) => void; onError: (message: string) => void; onDone: () => void },
): () => void {
  const rec = new Ctor();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    let text = "";
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript;
      final = e.results[i].isFinal;
    }
    handlers.onText(text.trim(), final);
  };
  rec.onerror = (e) => {
    if (e.error !== "aborted") handlers.onError(micErrorText(e.error));
  };
  rec.onend = () => handlers.onDone();
  rec.start();
  return () => rec.stop();
}

/**
 * Text that sounds right when read aloud: no markdown symbols, rupee amounts
 * read as "286 rupees", internal ids dropped, and not too long.
 */
export function speakableText(text: string, max = 600): string {
  let t = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\b(ord|cf|ch)_[A-Za-z0-9_-]+/g, " ")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/₹\s?([\d,]+)/g, (_, n: string) => `${n.replace(/,/g, "")} rupees`)
    .replace(/\s+/g, " ")
    .replace(/\s+([.,?!])/g, "$1")
    .trim();
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
    t = end > max / 2 ? cut.slice(0, end + 1) : cut;
  }
  return t;
}

type Synth = {
  speak: (u: SpeechSynthesisUtterance) => void;
  cancel: () => void;
  getVoices: () => { lang: string; name: string }[];
};

/** Speaks one reply, cutting off anything still being read. Picks a voice for the language if there is one. */
export function speak(synth: Synth, Utterance: typeof SpeechSynthesisUtterance, text: string, lang: VoiceLang): void {
  const words = speakableText(text);
  synth.cancel();
  if (!words) return;
  const u = new Utterance(words);
  u.lang = lang;
  const voice = synth.getVoices().find((v) => v.lang === lang) ?? synth.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (voice) u.voice = voice as SpeechSynthesisVoice;
  synth.speak(u);
}
