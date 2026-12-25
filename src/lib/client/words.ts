/** How numbers, order statuses and server messages are written on the screen. */

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const STATUS_WORDS: Record<string, string> = {
  PLACED: "Sent to the restaurant",
  ACCEPTED: "Accepted",
  PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "On its way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
export const statusWords = (status: string) => STATUS_WORDS[status] ?? status;

/**
 * The server writes its warnings for the AI: "OVER_DEFAULT_BUDGET: ₹1240 is above the user's usual budget of ₹500. Mention it in the preview."
 * On the bill they speak to the user: "₹1,240 is above your usual budget of ₹500."
 */
export function forUser(warning: string): string {
  return warning
    .replace(/^[A-Z_]+: /, "")
    .replace(" Mention it in the preview.", "")
    .replace("the user's", "your")
    .replace("the user gets", "you get")
    .replace("the user", "you")
    .replace(/₹(\d+)/g, (_, amount) => rupees(Number(amount)));
}

/** Tapping a dish says the same as typing it, so every check of a typed message still runs. */
export function pickText(dish: { name: string; restaurant?: string }): string {
  return `${dish.name}${dish.restaurant ? ` from ${dish.restaurant}` : ""}, please`;
}

/**
 * A dish or an idea is tapped while a message is still being written: the message stays, and the choice becomes its
 * next sentence. The full stop matters: "no dairy, Egg Curry" would read like a list of things to avoid.
 */
export function addToDraft(draft: string, choice: string): string {
  const kept = draft.trim().replace(/[\s,;:]+$/, "");
  // The same choice tapped twice is there already. "Mysore Masala Dosa …" ends like "Masala Dosa …", so only whole sentences count.
  const there = `. ${kept}`.split(choice).slice(0, -1).some((before) => /[.!?।]\s$/.test(before));
  if (there) return draft;
  return `${kept}${/[.!?।]$/.test(kept) ? "" : "."} ${choice}`;
}
