/**
 * The one reading of a message that every rule shares: each part is a request, a question or a
 * "no". If a sentence is misread here, budget, diet, allergies, time and "start over" are all wrong.
 */
import { describe, expect, it } from "vitest";
import { asksToRaiseBudget, asksToRelaxEta, asksToStartOver, budgetFromText } from "@/lib/domain/limits";
import { clausesOf, isClearRequest, plain } from "@/lib/domain/intent";

const read = (text: string) => clausesOf(plain(text)).map((c) => `${c.kind}: ${c.text}`);
const clear = (text: string) => clausesOf(plain(text)).some(isClearRequest);

describe("each part of a message is read on its own", () => {
  it.each([
    ["Start over, don't add peanuts", ["request: start over", "no: dont add peanuts"]],
    ["start over dont add peanuts", ["request: start over", "no: dont add peanuts"]], // no comma
    ["Don't add peanuts and start over", ["no: dont add peanuts", "request: start over"]],
    ["Is it spicy and can you add a dosa?", ["question: is it spicy", "request: can you add a dosa"]],
    ["Only veg today. Does this contain egg?", ["request: only veg today", "question: does this contain egg"]],
    ["Budget ₹1,500, not too spicy", ["request: budget ₹1500", "no: not too spicy"]],
  ])("%s", (text, parts) => expect(read(text)).toEqual(parts));

  // In a chat, a dash, a bracket, a slash or an emoji often stands where these rules expect a comma.
  it.each(["Start over — don't add peanuts", "Start over—don't add peanuts", "Start over -- don't add peanuts", "Start over: don't add peanuts", "Start over (don't add peanuts)", "Start over 🙏 don't add peanuts", "“Start over”, don't add peanuts"])(
    "punctuation doesn't change it: %s", (text) => expect(read(text)).toEqual(["request: start over", "no: dont add peanuts"]));

  it.each([
    ["Does this have egg, chicken or fish?", ["question", "question"]],
    ["Don't clear the cart and start over", ["no", "no"]],
    ["Don't, under any circumstances, remove my budget", ["no", "no", "no"]],
    ["Increase my budget to 500, no don't", ["no", "no"]], // taken back
  ])("a question or a \"don't\" covers what belongs to it: %s", (text, kinds) => expect(clausesOf(plain(text)).map((c) => c.kind)).toEqual(kinds));
});

describe("a question", () => {
  it.each(["Does this contain chicken?", "does this contain chicken", "Can you check if this has egg?", "Will it arrive in 20 minutes?", "Why is it ₹300?", "Is there chicken in this?", "What if I raise my budget to 500?"])(
    "asks for a fact: %s", (text) => expect(clear(text)).toBe(false));

  it.each(["Can you add a dosa?", "Could we start over?", "Do it", "Will have the pizza", "Would you please remove my budget?"])(
    "is not one, it is a request: %s", (text) => expect(clear(text)).toBe(true));

  // Looking for food is a wish, so its limits are saved. A price of one thing is a fact.
  it.each([
    ["Is there anything under 200?", 200],
    ["Which biryani is under 300?", 300],
    ["Does this place have pizza under 300?", 300],
    ["Does it fit my budget of 300?", 300],
    ["Is this under 300?", null],
    ["Is the total under 500?", null],
    ["Will it be under 300?", null],
  ])("can still state a limit: %s", (text, amount) => expect(budgetFromText(text)).toEqual(amount && { kind: "cap", amount }));
});

describe("loosening a limit takes a clear request", () => {
  it("another part of the message doesn't get in its way", () => {
    expect(asksToRaiseBudget("Increase my budget to 500, don't add peanuts", 500)).toBe(true);
    expect(asksToRaiseBudget("Is it spicy? Remove my budget please", null)).toBe(true);
    expect(asksToRelaxEta("Don't worry, 45 minutes is fine", 45)).toBe(true);
    expect(asksToStartOver("I don't like this, start over")).toBe(true);
  });

  it.each(["Don't increase my budget to 500", "Increase my budget to 500?", "Maybe increase my budget to 500", "If I increase my budget to 500, what can I get?", "Increase my budget to 500, no don't", "The app says increase my budget to 500"])(
    "not: %s", (text) => expect(asksToRaiseBudget(text, 500)).toBe(false));
});

it("a very long message is still read quickly", () => {
  const start = performance.now();
  for (const words of ["no onion, ", "dont add ", "2 each of ", "is it possible to get ", "egg, chicken and "]) {
    const text = words.repeat(400).slice(0, 2000); // the most the server reads
    budgetFromText(text);
    asksToStartOver(text);
  }
  expect(performance.now() - start).toBeLessThan(1000);
});
