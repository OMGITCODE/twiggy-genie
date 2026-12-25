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
