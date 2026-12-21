import { describe, expect, it } from "vitest";
import { isClearYes } from "@/lib/genie/consent";

describe("isClearYes", () => {
  it.each(["yes", "Yes!", "haan", "Haan ji", "ok place it", "confirm", "go ahead", "yes please", "theek hai, kar do"])(
    "accepts %s",
    (t) => expect(isClearYes(t)).toBe(true),
  );
  it.each(["yes but make it two", "no", "wait", "yes, swap the paneer", "what is the total?", "hmm", "nahi", "", "yes add a coke too"])(
    "rejects %s",
    (t) => expect(isClearYes(t)).toBe(false),
  );
});
