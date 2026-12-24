/** Tiny text helpers for name search. No external search engine needed for 3,000 dishes. */

const STOPWORDS = new Set([
  "a", "an", "the", "some", "something", "food", "please", "order", "me", "for", "from", "i", "want",
  "get", "and", "with", "of", "to", "my", "dish", "dishes", "restaurant",
  // Describing words are not names. "spicy" is turned into a spice filter by the search service.
  "spicy", "cheap", "light", "nice", "good", "tasty", "best", "quick", "fast", "veg", "vegetarian", "jain", "eggetarian", "nonveg", "nonvegetarian", "non",
  "lunch", "dinner", "breakfast", "meal", "snack", "under", "below", "within", "minutes", "min",
  // Genie's own ideas use these: "an evening snack", "Chinese starters", "late-night comfort food".
  "evening", "late", "night", "starter", "comfort", "filling", "hearty", "hot", "warm", "cool",
  // Hinglish filler words: "kuch spicy chahiye, 250 ke andar" is about spice and price, not dish names.
  "kuch", "kuchh", "chahiye", "chaiye", "chahie", "ke", "ki", "ka", "ko", "andar", "tak", "mein", "aur", "wala", "wali",
  "wale", "khana", "khaana", "dena", "dedo", "de", "do", "bhai", "yaar", "abhi", "jaldi", "sasta", "sasti", "accha",
  "acha", "koi", "ek", "hai", "ho", "se", "mujhe", "humein", "hume", "bhejo", "mangao", "minute", "mins",
]);

/**
 * Hinglish food words -> the English words used in the dataset.
 * "meetha" -> "dessert" (matches the Desserts cuisine), "teekha" -> "spicy" (a spice filter),
 * "halka" -> "light" (a describing word, so it is dropped from the name search).
 */
const HINGLISH: Record<string, string> = {
  meetha: "dessert", meethi: "dessert", mitha: "dessert", mithai: "dessert",
  teekha: "spicy", teekhi: "spicy", tikha: "spicy", tikhi: "spicy", mirchi: "spicy", chatpata: "spicy",
  halka: "light", halki: "light",
  murgh: "chicken", murga: "chicken", murgi: "chicken",
  anda: "egg", ande: "egg", anday: "egg",
  chawal: "rice", chaawal: "rice",
  machli: "fish", machhli: "fish",
  jhinga: "prawn",
  sabzi: "veg", sabji: "veg",
};

/** "Kuch teekha chahiye" -> "kuch spicy chahiye". Only whole words are replaced. */
export function translateHinglish(text: string): string {
  return normalize(text)
    .split(" ")
    .map((w) => HINGLISH[w] ?? w)
    .join(" ");
}

/** Does the text ask for spicy food, in English or Hinglish? */
export function wantsSpicy(text: string): boolean {
  return /\bspicy\b/.test(translateHinglish(text));
}

export function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

const singular = (word: string) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

/** "Paneer Biryanis please" -> ["paneer", "biryani"]. "Snacks" is dropped like "snack". */
export function queryTokens(query: string): string[] {
  return translateHinglish(query)
    .split(" ")
    .filter((t) => t && !STOPWORDS.has(t) && !STOPWORDS.has(singular(t)))
    .map(singular);
}

/**
 * 3 = the words stand in the name one after the other, 2 = every word is somewhere in it, 0 = no match.
 * A word may be the beginning of a word in the name, so "dessert" finds "Desserts". A number must be
 * the same number: "Spice House 6" is not "Spice House 64", but another restaurant.
 */
export function matchScore(name: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const words = normalize(name).split(" ");
  const matches = (word: string | undefined, token: string) => (/^\d+$/.test(token) ? word === token : !!word?.startsWith(token));
  if (!tokens.every((token) => words.some((word) => matches(word, token)))) return 0;
  return words.some((_, start) => tokens.every((token, i) => matches(words[start + i], token))) ? 3 : 2;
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
