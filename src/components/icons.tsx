/** The logo and the small line icons, drawn as SVG so that no icon library is needed. */

/** A leaf (Twiggy) that is also a chat bubble (Genie). The same drawing is the browser tab icon, src/app/icon.svg. */
export function Logo({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path fill="var(--color-leaf)" d="M16 2.5c7.7 0 13.5 5.8 13.5 13.5S23.7 29.5 16 29.5H4a1.5 1.5 0 0 1-1.5-1.5V16C2.5 8.3 8.3 2.5 16 2.5Z" />
      <path fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d="M7.5 24.5 21.5 10.5M12.5 12.5v7h7M17.2 9v5.8H23" />
    </svg>
  );
}

/** For the empty cart: a bowl that waits for food. */
export function EmptyBowl({ className = "h-14" }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 60" className={className} aria-hidden="true">
      <ellipse cx="48" cy="55" rx="27" ry="3.5" fill="var(--color-line)" />
      <path fill="none" stroke="var(--color-edge)" strokeWidth="3.5" strokeLinecap="round" d="M60 21 84 4" />
      <path fill="var(--color-brand)" d="M10 21h76c0 17-11 28-24 33H34C21 49 10 38 10 21Z" />
      <path fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" d="M19 33c3 7 8 12 15 15" />
      <ellipse cx="48" cy="21" rx="38" ry="8.5" fill="var(--color-brand-dark)" />
      <ellipse cx="48" cy="22" rx="33" ry="5.8" fill="var(--color-ivory)" />
    </svg>
  );
}

const PATHS = {
  alert: "M12 9v4.5M12 17v.01M12 3.5 2.5 20h19L12 3.5Z",
  bag: "M6 8h12l1 12H5L6 8ZM9 11V7a3 3 0 0 1 6 0v4",
  check: "M5 12.5 10 17.5 19.5 7",
  chili: "M13.6 7c3.6.4 5 3 4 6.2-1.4 4.4-6 7.4-13.1 7.8 4-2.4 5.2-5 5.3-8.1C9.9 9.3 11 6.9 13.6 7ZM14 6.5c1-1 1.4-2.1 1.2-3.5",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  cross: "M6 6l12 12M18 6 6 18",
  down: "M6 9l6 6 6-6",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3ZM6 11.5a6 6 0 0 0 12 0M12 17.5V21",
  pin: "M12 21.5S19 15 19 9.5a7 7 0 0 0-14 0C5 15 12 21.5 12 21.5ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z",
  stop: "M7 7h10v10H7z",
  // the small pictures of dishes, see lib/client/dish-kinds.ts
  bowl: "M3 12h18a9 9 0 0 1-5.5 7.5V21h-7v-1.5A9 9 0 0 1 3 12ZM6 12c0-3 2.5-5 6-5s6 2 6 5M10 4c0-.8.7-1 .7-1.8M14 4c0-.8.7-1 .7-1.8",
  bun: "M4 13c0-4 3.5-6.5 8-6.5s8 2.5 8 6.5H4ZM4.5 16h15M6 19.5h12a2 2 0 0 0 1.7-3.5H4.3A2 2 0 0 0 6 19.5ZM9 10.3l.8-.5M13 9.5l1 .4",
  chaat: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM8 9.5c0-1.4 1.8-2.5 4-2.5s4 1.1 4 2.5-1.8 2.5-4 2.5-4-1.1-4-2.5ZM9 16h.01M14.5 15.5h.01",
  pan: "M4 10.5h16v1a7.5 7.5 0 0 1-7.5 7.5h-1A7.5 7.5 0 0 1 4 11.5v-1ZM4 12H1.8M22.2 12H20M9 7c0-1.2 1-1.3 1-2.5M14 7c0-1.2 1-1.3 1-2.5",
  roll: "M6 8h11.5a4 4 0 0 1 0 8H6M6 8c-1.7 0-3 1.8-3 4s1.3 4 3 4 3-1.8 3-4-1.3-4-3-4ZM6 11v2M12 11h2.5M15.5 13.5H17",
  roti: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM8.5 9.5l1-.6M13.5 8l1.2.2M15.5 12.5l.4 1M10.5 13l1.5.3M8.5 16l.8.5",
  salad: "M5 19C4 10 9.5 4.5 20 4.5 20.5 14.5 15 20 7.5 18M4 21c1.5-5 5-9 10-11",
  sweet: "M6 12h12l-1.3 8H7.3L6 12ZM5 12c0-4 3-6.5 7-6.5s7 2.5 7 6.5M12 5.5v-2M10 15l.4 2.5M14 15l-.4 2.5",
  thali: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.7 11.5a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM15.3 11.5a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM12 17.3a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8Z",
  tiffin: "M5.5 15a6.5 6.5 0 0 1 13 0M2.5 15h19c-.7 2.3-2.5 3.5-5 3.5h-9c-2.5 0-4.3-1.2-5-3.5ZM9.5 5.5c0-.9.8-1.1.8-2M13.7 5.5c0-.9.8-1.1.8-2",
};
const FILLED = ["chili", "star", "stop"];

export function Icon({ name, className = "size-4" }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} aria-hidden="true" fill={FILLED.includes(name) ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

const FOOD = {
  veg: { label: "vegetarian", colour: "text-leaf" },
  egg: { label: "contains egg", colour: "text-turmeric" },
  nonveg: { label: "non-vegetarian", colour: "text-chili" },
};

/** The mark printed on every food pack in India: a dot in a square, and a triangle for non-vegetarian food. */
export function FoodMark({ type }: { type: string }) {
  const { label, colour } = FOOD[type as keyof typeof FOOD] ?? FOOD.nonveg;
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={label} className={`size-4 shrink-0 ${colour}`}>
      <title>{label}</title>
      <rect x="1" y="1" width="14" height="14" rx="2.5" fill="#fff" stroke="currentColor" strokeWidth="1.8" />
      {type === "veg" || type === "egg" ? <circle cx="8" cy="8" r="3.4" fill="currentColor" /> : <path d="M8 4.2 12 11.4H4Z" fill="currentColor" />}
    </svg>
  );
}
