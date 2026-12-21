/**
 * Genie's "did the user really say yes?" check. This is code, not a prompt,
 * so a confused model or injected restaurant text can't order on its own.
 *
 * A clear yes:      "yes", "haan", "confirm", "go ahead, place it"
 * Not a yes:        "yes but make it two" (that's an edit), "no", "wait", "hmm"
 */
const YES = [
  "yes", "y", "yeah", "yep", "yup", "ya", "haan", "han", "ha", "haa", "ji", "haan ji", "ok", "okay", "sure",
  "confirm", "confirmed", "go ahead", "place it", "place the order", "place order", "order it", "do it",
  "book it", "theek hai", "thik hai", "kar do", "karo", "please do", "sounds good", "perfect",
];

// Words that turn a "yes" into an edit or a refusal.
const HOLD = /\b(but|change|instead|make it|add|remove|swap|replace|without|less|more|cheaper|another|nahi|nahin|no|not|don'?t|wait|cancel|stop|hold|kya|what|which)\b|\?/;

export function isClearYes(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z\s'?]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 60) return false;
  if (HOLD.test(t)) return false;
  return YES.some((y) => t === y || t.startsWith(y + " "));
}
