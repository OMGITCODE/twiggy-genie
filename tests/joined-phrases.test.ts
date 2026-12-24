import { describe, expect, it } from "vitest";
import { avoidedAllergens, dietNeeded } from "@/lib/domain/diet";
import { asksToRelaxEta, asksToStartOver, budgetFromText, etaCapFromText, itemCapFromText, onlyAsksAboutMinutes } from "@/lib/domain/limits";

/**
 * One phrase must mean the same wherever it stands in a message. So instead of listing sentences,
 * these tests build them: every pair of phrases, in both orders, with every way people join two thoughts.
 */
const JOINTS = [", ", ". ", "; ", "! ", "\n", "... ", " - ", " — ", " (", " 🙏 ", " and ", ", and ", " but ", ", but "];
const join = (a: string, joint: string, b: string) => (joint === " (" ? `${a} (${b})` : `${a}${joint}${b}`);
const bothOrders = (list: string[], others: string[]) =>
  list.flatMap((a) => others.flatMap((b) => JOINTS.flatMap((joint) => [join(a, joint, b), join(b, joint, a)])));

/** The sentences that break the rule, so a failure shows them. */
const wrong = (sentences: string[], isRight: (text: string) => boolean) => sentences.filter((text) => !isRight(text));

/** Said next to a question or a limit, and says nothing about either. */
const OTHER_THOUGHTS = ["add 2 naan", "thanks", "I'm vegetarian", "keep it under 300", "make it two", "no onions please", "then show me the total"];

describe("a phrase means the same wherever it stands in the message", () => {
  it("a question about an ingredient never asks for nonveg food", () => {
    const questions = [
      "can you check if this contains chicken?", "does this contain chicken?", "is there egg in this?", "does the naan have egg in it?", "is this cooked with fish?",
      "what's in the chicken biryani?", "tell me if this has meat", "do you know if this has egg?", "please check whether it contains fish",
    ];
    expect(wrong([...questions, ...bothOrders(questions, OTHER_THOUGHTS)], (text) => dietNeeded(text) === undefined)).toEqual([]);
  });

  it("starting over and an allergy both count, whichever comes first", () => {
    const restarts = ["start over", "I want to start over", "let's start over", "can we start over", "start a new order", "new order", "start again", "restart my order", "start fresh"];
    const avoid: [string, "peanut" | "egg" | "tree_nut" | "dairy"][] = [
      ["don't add peanuts", "peanut"], ["do not include peanuts", "peanut"], ["please avoid peanuts", "peanut"], ["without peanuts", "peanut"], ["nothing with peanuts", "peanut"],
      ["never add eggs", "egg"], ["I'm allergic to eggs", "egg"], ["I can't eat eggs", "egg"], ["don't put any nuts in it", "tree_nut"], ["skip the milk", "dairy"],
    ];
    for (const [phrase, allergen] of avoid) {
      expect(wrong(bothOrders(restarts, [phrase]), (text) => asksToStartOver(text) && avoidedAllergens(text).includes(allergen))).toEqual([]);
    }
  });

  it("a total budget stays a total next to a quantity with “each”", () => {
    const quantities = ["add 2 each of naan and roti", "two each of naan and roti please", "get me 3 each of samosa and jalebi", "2 naan and 2 roti each", "2 plates each of momos and noodles", "one pizza for each of us"];
    const totals = ["total budget ₹350", "budget 350", "my budget is 350", "₹350 total budget", "max 350", "keep it under ₹350", "total limit ₹350", "₹350 is my limit", "don't spend more than 350", "the total should be under ₹350"];
    const onlyATotal = (text: string) => {
      const budget = budgetFromText(text);
      return budget?.kind === "cap" && budget.amount === 350 && itemCapFromText(text) === undefined;
    };
    expect(wrong(bothOrders(quantities, totals), onlyATotal)).toEqual([]);
  });

  it("a question about the delivery time saves nothing and loosens nothing", () => {
    const questions = ["will it arrive in 20 minutes?", "can it arrive in 20 minutes?", "can you deliver in 20 minutes?", "is it possible to get it in 20 minutes?", "does it take 20 minutes?", "will the food be here in 20 minutes?"];
    const changesNothing = (text: string) => etaCapFromText(text) === undefined && !asksToRelaxEta(text, 20) && !asksToRelaxEta(text, null) && onlyAsksAboutMinutes(text, 20);
    expect(wrong([...questions, ...bothOrders(questions, OTHER_THOUGHTS)], changesNothing)).toEqual([]);
  });

  it("and a wish for a delivery time is saved", () => {
    const wishes = ["only show food arriving within 20 minutes", "I need delivery within 20 minutes", "deliver within 20 minutes", "I want it in 20 minutes", "something that arrives in 20 minutes"];
    expect(wrong([...wishes, ...bothOrders(wishes, OTHER_THOUGHTS)], (text) => etaCapFromText(text) === 20)).toEqual([]);
  });
});
