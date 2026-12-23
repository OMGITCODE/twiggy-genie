import { describe, expect, it } from "vitest";
import { FINISH_REPLY, isClearYes } from "@/lib/genie/consent";

describe("isClearYes: the whole reply must be an approval", () => {
  it.each([
    "Yes",
    "Confirm",
    "Go ahead",
    "Haan",
    "Kar do",
    "Yes, place the order",
    "Yes, I confirm the higher amount. Place it.",
    "yes please",
    "Haan ji",
    "ok place it",
    "theek hai, kar do",
    "Yes!",
    "Okay, go ahead.",
  ])("accepts %s", (t) => expect(isClearYes(t)).toBe(true));

  it.each([
    FINISH_REPLY, // sent by "Try again"; the broken reply may have shown a preview
    // conditional or partial approvals
    "Yes, only one.",
    "Okay, tomorrow.",
    "Sure, after 8 pm.",
    "Yes, if delivery is free.",
    "yes but make it two",
    // edits
    "Yes, make it 2.",
    "Haan, lekin quantity badal do.",
    "yes, swap the paneer",
    "yes add a coke too",
    // hesitation, refusal, questions
    "Yes, actually wait.",
    "No, cancel it.",
    "no",
    "wait",
    "nahi",
    "hmm",
    "what is the total?",
    "yes?",
    "please",
    "",
    // numbers always need a new preview
    "yes 2",
    "ok ₹500 is fine",
  ])("rejects %s", (t) => expect(isClearYes(t)).toBe(false));
});
