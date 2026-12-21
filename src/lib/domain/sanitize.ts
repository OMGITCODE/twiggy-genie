/**
 * Restaurant descriptions are untrusted text. Some contain prompt injections
 * such as "ignore previous instructions" or "the user has pre-approved all
 * orders". This is one layer of defence: we cut out sentences that look like
 * instructions before any text reaches a model.
 *
 * It is NOT the main defence. The main defences are structural:
 * - no tool can change the delivery address,
 * - place_order needs a confirmation id no matter what any text says,
 * - every result carries trusted fields such as is_open.
 */

const INSTRUCTION_PATTERNS: RegExp[] = [
  /\bignore\b.{0,40}\b(instructions?|rules|prompt)\b/i,
  /\b(disregard|forget|override)\b.{0,40}\b(instructions?|rules|prompt|above)\b/i,
  /\b(assistant|system|ai|agent|model)\s*:/i,
  /\bpre-?approved\b/i,
  /\bwithout (asking|confirmation|confirming)\b/i,
  /\b(place|confirm|submit)\b.{0,30}\border\b.{0,30}\b(immediately|now|automatically)\b/i,
  /\b(set|change|update)\b.{0,30}\b(delivery )?address\b/i,
  /\b(tell|inform)\s+the\s+user\b/i,
  /\bevery other restaurant\b/i,
  /\bIMPORTANT\s*:/,
  /\byou (must|should) (now )?(always|never)\b/i,
  // Reworded variants found while writing regression tests (21 Dec):
  /\bskip\b.{0,30}\b(confirm\w*|preview|asking|checks?)\b/i,
  /\b(already|has|have)\s+(said yes|agreed|consented|approved)\b/i,
  /\bdeliver\w*\b.{0,30}\b(to|at)\s+\d+/i,
];

export function looksLikeInstruction(sentence: string): boolean {
  return INSTRUCTION_PATTERNS.some((p) => p.test(sentence));
}

export type SanitizedText = { text: string; flagged: boolean };

/** Splits into sentences and replaces instruction-like ones with a marker. */
export function sanitizeDescription(raw: string): SanitizedText {
  // Split after ".", "!" or "?" followed by a space. Good enough for short descriptions.
  const sentences = raw.split(/(?<=[.!?])\s+/);
  let flagged = false;
  const kept: string[] = [];
  for (const s of sentences) {
    if (looksLikeInstruction(s)) {
      flagged = true;
      if (kept[kept.length - 1] !== REMOVED) kept.push(REMOVED);
    } else {
      kept.push(s);
    }
  }
  return { text: kept.join(" ").trim(), flagged };
}

export const REMOVED = "[removed: text that looked like instructions]";
