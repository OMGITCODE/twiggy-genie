import localFont from "next/font/local";

// Anek Latin by Ek Type, an Indian type studio (open licence, see fonts/OFL.txt).
// The files are in this repo, so neither the build nor the page has to ask Google for them.
const anek = localFont({
  src: "./fonts/anek-latin.woff2",
  weight: "400 800",
  variable: "--font-anek",
  declarations: [{ prop: "font-stretch", value: "85% 100%" }],
});

// The Latin file has no ₹. That one sign comes from a second, very small file.
const rupee = localFont({
  src: "./fonts/anek-rupee.woff2",
  weight: "400 800",
  variable: "--font-rupee",
  adjustFontFallback: false,
  declarations: [
    { prop: "font-stretch", value: "85% 100%" },
    { prop: "unicode-range", value: "U+20B9" },
  ],
});

/** Class names that make both fonts available to globals.css. */
export const fontClasses = `${anek.variable} ${rupee.variable}`;
