/**
 * Genie's "did the user really say yes?" check. This is code, not a prompt,
 * so a confused model or injected restaurant text can't order on its own.
 *
 * The WHOLE message must be made of approval phrases. Every word has to be
 * part of a known "yes" phrase (or a polite filler like "please"), so any
 * extra content (a number, a time, a condition, an edit) makes it NOT a yes:
 *
 *   yes · confirm · go ahead · haan · kar do · yes, place the order
 *   yes, I confirm the higher amount. Place it.               -> approval
 *
 *   yes, only one · okay, tomorrow · sure, after 8 pm · yes, make it 2
 *   yes, if delivery is free · haan, lekin quantity badal do
 *   yes, actually wait · no, cancel it                          -> not approval
 */

// Approval phrases, as word sequences. Longer phrases are tried first.
const PHRASES = [
  "yes", "yeah", "yep", "yup", "ya", "yes yes",
  "haan", "han", "haa", "haanji", "haan ji", "ji haan", "ji",
  "ok", "okay", "okie", "sure", "done", "perfect", "great", "sounds good", "looks good", "all good",
  "confirm", "confirmed", "i confirm", "i confirm it", "confirm it", "confirm the order", "confirm order",
  "i confirm the higher amount", "confirm the higher amount", "i confirm the amount", "i accept the higher amount",
  "go ahead", "go for it", "proceed",
  "place it", "place the order", "place order", "place my order", "order it", "order now", "book it", "do it",
  "theek hai", "thik hai", "kar do", "kardo", "karo", "order kar do", "place kar do", "chalo",
  "please do", "please", "pls", "plz", "now", "and", "thanks", "thank you",
].map((p) => p.split(" "));

// Anything that turns a reply into a question, a condition or an edit.
const NOT_A_YES = /[?0-9₹]/;

function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[.,!;:\-–—()"]/g, " ") // punctuation separates words; digits, ₹ and ? stay (see NOT_A_YES)
    .split(/\s+/)
    .filter(Boolean);
}

/** True when the words can be split completely into approval phrases. */
function allApproval(words: string[]): boolean {
  const ok: boolean[] = new Array(words.length + 1).fill(false);
  ok[0] = true;
  for (let i = 0; i < words.length; i++) {
    if (!ok[i]) continue;
    for (const p of PHRASES) {
      if (p.every((w, k) => words[i + k] === w)) ok[i + p.length] = true;
    }
  }
  return ok[words.length];
}

// A reply made only of fillers ("please", "thanks") is not a yes by itself.
const FILLERS = new Set(["please", "pls", "plz", "now", "and", "thanks", "thank", "you"]);

export function isClearYes(text: string): boolean {
  if (!text || text.length > 80 || NOT_A_YES.test(text)) return false;
  const words = normalize(text);
  if (words.length === 0 || words.every((w) => FILLERS.has(w))) return false;
  return allApproval(words);
}

/**
 * What "Try again" sends when part of the broken reply already happened (a dish is in the
 * cart, say). Asking the original message again could add that dish twice. It must never
 * count as a yes, because the broken reply may have shown a preview.
 */
export const FINISH_REPLY = "Your last reply was cut off. Please finish it.";
