/** Tiny text helpers for name search. No external search engine needed for 3,000 dishes. */

const STOPWORDS = new Set([
  "a", "an", "the", "some", "something", "food", "please", "order", "me", "for", "from", "i", "want",
  "get", "and", "with", "of", "to", "my", "dish", "dishes", "restaurant",
  // Describing words are not names. "spicy" is turned into a spice filter by the search service.
  "spicy", "cheap", "light", "nice", "good", "tasty", "best", "quick", "fast", "veg", "vegetarian", "jain",
  "lunch", "dinner", "breakfast", "meal", "snack", "under", "below", "within", "minutes", "min",
]);

export function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** "Paneer Biryanis please" -> ["paneer", "biryani"] (simple plural handling). */
export function queryTokens(query: string): string[] {
  return normalize(query)
    .split(" ")
    .filter((t) => t && !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t));
}

/**
 * 3 = the whole query appears as a phrase, 2 = every word appears, 0 = no match.
 * Words are matched as prefixes of name words, so "biryani" matches "Biryani" and "dessert" matches "Desserts".
 */
export function matchScore(name: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const words = normalize(name).split(" ");
  const has = (t: string) => words.some((w) => w === t || w.startsWith(t));
  if (!tokens.every(has)) return 0;
  const phrase = tokens.join(" ");
  return normalize(name).includes(phrase) ? 3 : 2;
}

/** Dice coefficient on letter pairs: 1 = identical, 0 = nothing in common. Used for "did you mean". */
export function similarity(a: string, b: string): number {
  const pairs = (s: string) => {
    const n = normalize(s).replace(/ /g, "");
    const out: string[] = [];
    for (let i = 0; i < n.length - 1; i++) out.push(n.slice(i, i + 2));
    return out;
  };
  const pa = pairs(a);
  const pb = pairs(b);
  if (!pa.length || !pb.length) return 0;
  const counts = new Map<string, number>();
  pa.forEach((p) => counts.set(p, (counts.get(p) ?? 0) + 1));
  let overlap = 0;
  for (const p of pb) {
    const c = counts.get(p) ?? 0;
    if (c > 0) {
      overlap++;
      counts.set(p, c - 1);
    }
  }
  return (2 * overlap) / (pa.length + pb.length);
}
