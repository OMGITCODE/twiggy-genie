/**
 * The same limits in other words: Hinglish, "I have 300 rupees to spend", "in half an hour", and "I'm vegan".
 * The model often understands these by itself, but it can forget one, so the code has to read them too.
 * Each group also has questions, denials and unclear sentences that must save nothing. Older sentences are
 * covered by the other test files, which didn't change.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { avoidedAllergens, namesVegan, wantsVeganOrder } from "@/lib/domain/diet";
import { asksToRelaxEta, budgetFromText, etaCapFromText, itemCapFromText, onlyAsksAboutMinutes } from "@/lib/domain/limits";
import { veganInChat } from "@/lib/genie/vegan";
import { chat, conversation, gemini, says } from "./fake-gemini";
import { closeAll, person } from "./helpers";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
afterAll(closeAll);

const AVOIDED: [allergens: string, texts: string[]][] = [
  ["peanut", [
    "Peanuts mat dalna", // from the review
    "Kuch teekha chahiye, peanuts mat dalna", "peanuts mat daalna please", "peanut mat dalo", "peanuts bilkul mat dalna", "isme peanuts na dalein", "peanuts nahi dalna", "please peanuts mat add karna",
    "peanuts nahi chahiye", "main peanuts nahi khata", "peanuts nahi kha sakti", "isme peanuts nahi hona chahiye", "peanuts ke bina", "bina peanuts ke ek dosa", "mungfali mat dalna", "mujhe moongfali se allergy hai",
    "2 eggs, peanuts mat dalna", "masala dosa aur chai, peanuts mat dalna", "Paneer tikka, peanuts mat dalna",
  ]],
  ["dairy, peanut", ["peanuts aur dairy mat dalna", "peanuts ya doodh mat dalna", "bina peanuts aur dairy ke"]],
  ["egg", ["anda mat dalna", "egg mat dalna, chicken roll chahiye"]],
  ["tree_nut", ["kaju mat dalna", "badam nahi chahiye"]],
  ["", [
    "peanuts dalna", "peanuts dal do na", "peanuts mat hatana", "peanuts dalna mat bhoolna", "peanuts ke bina mat dena", "kya isme peanuts nahi hai?", "peanuts nahi dalte kya?", "mirchi mat dalna", "egg curry mat dalna", "paneer mat dalna",
    "anda curry chahiye", "do ande dena", "egg biryani dena, pyaaz mat dalna", "dal makhani chahiye",
  ]],
];

describe("something to avoid, in Hinglish", () => {
  it.each(AVOIDED.flatMap(([allergens, texts]) => texts.map((text) => [text, allergens])))("%s -> [%s]", (text, allergens) =>
    expect(avoidedAllergens(text).sort().join(", ")).toBe(allergens));
});

describe("a budget", () => {
  it.each([
    "I have 300 rupees to spend", "I have a 300 rupee budget", // from the review
    "I have 300 rupees to spend, get me something spicy", "I've got ₹300 to spend", "I have about 300 bucks to spend", "I have 300 to spend on dinner", "I have ₹300", "I have Rs. 300, suggest a dinner", "I have 300 rupees for dinner",
    "I have 300 rupees left", "My 300-rupee budget", "300 rupee budget", "300 bucks budget", "mere paas 300 rupaye hain", "mere paas sirf 300 rupaye hai",
  ])("%s -> ₹300", (text) => {
    expect(budgetFromText(text)).toEqual({ kind: "cap", amount: 300 }); // "cap" can only make a saved limit tighter
    expect(itemCapFromText(text)).toBeUndefined();
  });
  it("in a question about the own budget", () => expect(budgetFromText("Does this fit my 300 rupee budget?")).toEqual({ kind: "cap", amount: 300 }));
  it.each([
    "I don't have 300 rupees to spend", "Do I have 300 rupees left?", "I have a 300 rupee coupon", "I have ₹300 cashback", "I have ₹300 in my cart", "Do you have a 300 rupee thali?", "I have 25 for dinner", "I have 30 minutes to spend", "I have 45 minutes left", "I have 2 dosas left", "I have 12 friends with me",
  ])("%s -> nothing", (text) => expect(budgetFromText(text)).toBeNull());
});

describe("a delivery time", () => {
  it.each<[string, number]>([
    ["I need it in half an hour", 30], // from the review
    ["Something spicy within half an hour", 30], ["pizza in half hour please", 30], ["within the next half hour", 30], ["not more than half an hour", 30], ["aadhe ghante mein chahiye", 30], ["30 minute mein chahiye", 30], ["aadhe ghante ke andar", 30],
    ["Deliver it within an hour", 60], ["within 1 hour", 60], ["in one hour", 60], ["under 1.5 hours", 90], ["within an hour and a half", 90], ["within 2 hrs", 120], ["ek ghante mein", 60],
  ])("%s -> %i minutes", (text, minutes) => expect(etaCapFromText(text)).toBe(minutes));
  it.each(["I'll be home in half an hour", "I have a meeting in an hour", "Will it arrive in half an hour?", "Can you deliver in half an hour?", "I ordered half an hour ago", "Is it open 24 hours?", "after half an hour", "Do you have a happy hour?"])(
    "%s -> nothing", (text) => expect(etaCapFromText(text)).toBeUndefined());
  it("only a clear wish makes it longer", () => {
    expect(asksToRelaxEta("half an hour is fine", 30)).toBe(true);
    expect(asksToRelaxEta("Can it arrive in half an hour?", 30)).toBe(false);
    expect(onlyAsksAboutMinutes("Can it arrive in half an hour?", 30)).toBe(true);
  });
});

describe("vegan food", () => {
  it.each(["I'm vegan", "I am a vegan", "We are vegan, suggest a dinner", "only vegan today please", "Vegan food please", "strictly vegan", "I follow a vegan diet", "Is this ok given that I'm vegan?", "I want a plant-based dinner"])(
    "%s -> the whole order", (text) => expect([namesVegan(text), wantsVeganOrder(text)]).toEqual([true, true]));
  it.each(["Is this vegan?", "Is the masala dosa vegan?", "Add a vegan pizza", "Do you have anything vegan?", "What does vegan mean?"])(
    "%s -> Genie explains, but nothing is saved", (text) => expect([namesVegan(text), wantsVeganOrder(text)]).toEqual([true, false]));
  it.each(["I'm not vegan", "It doesn't have to be vegan", "non-vegan is fine", "I'm vegetarian", "a veg pizza"])(
    "%s -> not vegan", (text) => expect([namesVegan(text), wantsVeganOrder(text)]).toEqual([false, false]));

  it("is remembered until the order starts over", () => {
    const user = (...texts: string[]) => texts.map((content) => ({ role: "user" as const, content }));
    expect(veganInChat(user("I'm vegan"))).toBe("now");
    expect(veganInChat(user("I'm vegan", "Is the idli vegan?"))).toBe("before");
    expect(veganInChat(user("I'm vegan", "Start over", "Something spicy"))).toBeNull();
    expect(veganInChat(user("Something spicy"))).toBeNull();
  });

  it("is saved as vegetarian without dairy, and Genie is told never to call a dish vegan", async () => {
    const { saved, userId } = await person("nonveg");
    const { say } = conversation(userId);
    const first = await say("I'm vegan. Suggest a dinner", says("What are you in the mood for?"));
    expect(await saved()).toMatchObject({ orderDiet: "veg", extraAllergens: ["dairy"] });
    expect(first.instructions).toContain("never say that a dish or a restaurant is vegan");
    expect(first.instructions).toContain("Start your reply with this");
    const next = await say("Is the idli vegan?", says("It is vegetarian, and no dairy is listed."));
    expect(next.instructions).toContain("never say that a dish or a restaurant is vegan");
    expect(next.instructions).not.toContain("Start your reply with this");
  });
  it("doesn't loosen a Jain profile, and other chats get no vegan rule", async () => {
    const { limits, says: message } = await person("jain", ["peanut"]);
    await message("I'm vegan");
    expect(await limits()).toMatchObject({ diet: "jain", blocked_allergens: ["dairy", "peanut"] });
    const other = await conversation((await person()).userId).say("Something spicy", says("Sure."));
    expect(other.instructions).not.toMatch(/vegan/i);
  });
});

it("a budget, a time and an allergy are saved in one message, although the model says nothing about them", async () => {
  const { saved, userId } = await person();
  gemini.replies = [says("Sure!")];
  await chat(userId, "I have a 300 rupee budget and I need it in half an hour. Peanuts mat dalna");
  expect(await saved()).toMatchObject({ maxTotal: 300, maxEtaMinutes: 30, extraAllergens: ["peanut"] });
});
