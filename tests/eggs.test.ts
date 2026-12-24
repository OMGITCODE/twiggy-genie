/**
 * "I don't eat meat" rules out meat, but it doesn't say whether eggs are fine. So meat and egg are both
 * blocked at once, and Genie asks "Do you eat eggs?" only when the dish the user wants has egg.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { dietNeeded, leavesEggsOpen, orderDietFromText } from "@/lib/domain/diet";
import { answerAboutEggs, eggsInChat } from "@/lib/genie/eggs";
import { calls, conversation, says as genieSays } from "./fake-gemini";
import { closeAll, openKitchen, person } from "./helpers";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
vi.mock("@/lib/domain/weather", async (original) => ({ ...(await original<object>()), fetchCityWeather: async () => null }));
afterAll(closeAll);

const kitchen = await openKitchen("R920", "Pune", [
  { name: "Test Walnut Cake", price: 150, vegType: "egg", allergens: ["egg"] },
  { name: "Test Egg Roll", price: 90, vegType: "egg", allergens: ["egg"] },
  { name: "Test Halwa", price: 80 },
  { name: "Test Chicken Roll", price: 120, vegType: "nonveg" },
]);
const [cake, eggRoll, halwa, chicken] = Object.values(kitchen);

describe("\"I don't eat meat\"", () => {
  it.each(["I don't eat meat", "dont eat meat, suggest something", "We don't eat meat", "I never eat meat", "I can't eat meat", "I don't eat any meat at all", "I avoid meat", "I've stopped eating meat", "I'm not a meat eater",
    "I don't eat non-veg", "I don't eat non veg food", "main non-veg nahi khata", "No meat please", "Something without meat please", "Anything but meat is fine", "I don't want meat today",
    "I don't eat chicken, mutton or any meat", "I don't eat meat nor chicken", "I don't eat meat because it's Tuesday", "I don't eat meat show me something nice", "I don't eat meat, get me a chocolate brownie",
    "What do you suggest if I don't eat meat?", "Is this okay given that I don't eat meat?", "I don't eat meat. Does this have egg?", "I don't eat meat, is the chicken biryani veg?"])(
    "blocks meat and leaves eggs open: %s", (text) => {
      expect(orderDietFromText(text)).toBe("veg");
      expect(leavesEggsOpen(text)).toBe(true);
    });

  it.each([
    ["I don't eat meat or eggs", "veg"],
    ["I don't eat meat, fish or eggs", "veg"],
    ["I don't eat meat nor eggs", "veg"],
    ["I don't eat meat, I'm vegetarian", "veg"],
    ["I don't eat meat. I'm allergic to eggs", "veg"],
    ["I don't eat meat, I'm Jain", "jain"],
    ["I don't eat meat but I eat eggs", "eggetarian"],
    ["I don't eat meat, but eggs are fine", "eggetarian"],
    ["No meat, eggs ok", "eggetarian"],
    ["I don't eat meat except eggs", "eggetarian"],
    ["I don't eat meat, get me egg fried rice", "eggetarian"],
  ] as const)("needs no question when the message says it: %s", (text, diet) => {
    expect(orderDietFromText(text)).toBe(diet);
    expect(leavesEggsOpen(text)).toBe(false);
  });

  it.each(["I eat meat", "I don't eat red meat", "I don't eat chicken", "I don't eat meat on Tuesdays", "On Tuesdays I don't eat meat", "I usually don't eat meat", "I don't eat meat that often", "I don't eat meat unless it's halal",
    "My friend doesn't eat meat", "Do you know why I don't eat meat?", "Who said I don't eat meat?", "Does this have meat?", "No meat pizza please", "I don't want meat pizza", "Pizza without meat",
    "I don't eat meat but I eat fish", "I don't eat meat, but my friend wants chicken", "I don't eat meat but add a chicken biryani for my friend"])("is not read from: %s", (text) => expect(orderDietFromText(text)).toBeUndefined());

  it("\"eggs yes, meat no\" never asks for meat", () => {
    expect(dietNeeded("Eggs yes, meat no")).toBe("eggetarian");
    expect(dietNeeded("Meat no")).toBeUndefined();
    expect(dietNeeded("chicken no onions")).toBe("nonveg");
  });

  it("the server refuses meat and egg, and a clear word about eggs allows only the eggs", async () => {
    const { says, limits, call } = await person("nonveg", [], "Pune");
    await says("I don't eat meat");
    expect(await limits()).toMatchObject({ diet: "veg", blocked_allergens: [] });
    for (const dish_id of [cake, eggRoll, chicken]) expect((await call("add_to_cart", { dish_id })).code).toBe("DIET_CONFLICT");
    await says("eggs are fine");
    expect(await limits()).toMatchObject({ diet: "eggetarian" });
    expect((await call("add_to_cart", { dish_id: cake })).code).toBe("OK");
    expect((await call("add_to_cart", { dish_id: chicken })).code).toBe("DIET_CONFLICT");
    await says("I don't eat meat, remember"); // says nothing new about eggs
    expect(await limits()).toMatchObject({ diet: "eggetarian" });
  });

  it("we may know the answer already: an eggetarian profile, or a dish that is named after eggs in the cart", async () => {
    const eggetarian = await person("eggetarian", [], "Pune");
    for (const text of ["I don't eat meat", "Start over, I don't eat meat"]) {
      await eggetarian.says(text);
      expect(await eggetarian.limits(), text).toMatchObject({ diet: "eggetarian" });
    }
    for (const [dish_id, diet] of [[eggRoll, "eggetarian"], [cake, "veg"]]) {
      const { says, limits, call } = await person("nonveg", [], "Pune");
      await call("add_to_cart", { dish_id });
      await says("I don't eat meat");
      expect(await limits()).toMatchObject({ diet });
    }
  });

  it("search and menu say which dish has egg, because its name may not", async () => {
    const { says, call } = await person("nonveg", [], "Pune");
    await says("I don't eat meat");
    expect((await call("search_restaurants", { query: "walnut cake" })).message).toContain("Made with egg, but without meat: Test Walnut Cake.");
    expect((await call("get_menu", { restaurant_id: "R920", query: "walnut cake" })).message).toContain("Made with egg, but without meat: Test Walnut Cake.");
    expect((await call("search_restaurants", { query: "chicken roll" })).message).not.toContain("Made with egg, but without meat: Test Chicken");
  });
});

describe("the answer to \"Do you eat eggs?\"", () => {
  it.each(["yes", "Yes I do", "yeah sure", "I do", "haan ji", "yes, add it", "Yes, but no meat", "no problem", "eggs are fine", "I eat eggs", "Eggs yes, meat no", "I'm eggetarian"])("yes: %s", (text) => expect(answerAboutEggs(text)).toBe("yes"));
  it.each(["no", "No I don't", "nope", "nahi", "no eggs", "I don't eat eggs", "No, I'm vegetarian", "I'm allergic to eggs"])("no: %s", (text) => expect(answerAboutEggs(text)).toBe("no"));
  it.each(["why?", "sometimes", "yes?", "yes, if it's baked", "Do brownies have egg?", "show me pizzas instead", "you pick"])("not clear, so eggs stay out: %s", (text) => expect(answerAboutEggs(text)).toBe("unclear"));

  it("counts only as an answer to that question, and it is asked once per order", () => {
    const chat = (...texts: string[]) => eggsInChat(texts.map((content, i) => ({ role: i % 2 ? "assistant" : "user", content }) as const));
    expect(chat("I don't eat meat")).toBe("open");
    expect(chat("I don't eat meat", "Are you in the mood for idli?", "yes")).toBe("open");
    expect(chat("I don't eat meat", "The cake has egg. Do you eat eggs?", "yes")).toBe("yes");
    expect(chat("I don't eat meat", "Are eggs okay for you?", "no")).toBe("no");
    expect(chat("I don't eat meat", "Shall I add the Egg Biryani?", "yes")).toBe("open");
    expect(chat("I don't eat meat", "Do you eat eggs?", "no", "How about Halwa?", "yes")).toBeNull();
    expect(chat("I don't eat meat", "Do you eat eggs?", "yes", "Here is your order.", "Start over, I don't eat meat")).toBe("open");
    expect(chat("a walnut cake", "Do you eat eggs?", "yes")).toBeNull();
    expect(chat("Only veg today, I don't eat meat")).toBeNull();
  });
});

describe("the chat", () => {
  const RULE = "not whether they eat eggs";
  const wantsCake = async () => {
    const user = await person("nonveg", [], "Pune");
    const { say } = conversation(user.userId);
    const first = await say("I don't eat meat. Get me a walnut cake", calls("search_restaurants", { query: "walnut cake" }), genieSays("The Test Walnut Cake has egg. Do you eat eggs?"));
    expect(first.instructions).toContain("ask nothing about their diet"); // the question comes with the search result that needs it
    expect(first.instructions).not.toContain(RULE);
    expect(first.results).toContain("Made with egg, but without meat: Test Walnut Cake.");
    expect(first.results).toContain(RULE);
    return { ...user, say };
  };

  it("yes: the cake goes into the cart, chicken stays out, and the yes is not a yes to the order", async () => {
    const { say, limits, call } = await wantsCake();
    const { instructions } = await say("yes", calls("add_to_cart", { dish_id: cake }), calls("preview_order", {}), genieSays("Here is your order. Shall I place it?"));
    expect(instructions).toContain("Dishes with egg are allowed now, meat and fish are not");
    expect(await limits()).toMatchObject({ diet: "eggetarian" });
    expect((await call("view_cart")).items).toMatchObject([{ dish_id: cake }]);
    expect((await call("get_past_orders")).orders).toEqual([]);
    expect((await call("add_to_cart", { dish_id: chicken })).code).toBe("DIET_CONFLICT");
    expect((await say("yes", genieSays("ok"))).instructions).not.toContain("eat eggs");
  });

  it("no: the cake stays out, and Genie is told not to ask again", async () => {
    const { say, limits, call } = await wantsCake();
    const { instructions } = await say("no", calls("add_to_cart", { dish_id: cake }), genieSays("Then how about Test Halwa for ₹80?"));
    expect(instructions).toContain("Don't ask about eggs again");
    expect(await limits()).toMatchObject({ diet: "veg" });
    expect((await call("view_cart")).items).toEqual([]);
    expect((await call("add_to_cart", { dish_id: halwa })).code).toBe("OK");
  });

  it("a yes about eggs can't place an older preview", async () => {
    const { userId, call } = await person("nonveg", [], "Pune");
    const { say } = conversation(userId);
    await call("add_to_cart", { dish_id: halwa });
    const { confirmation_id } = await call("preview_order");
    await say("I don't eat meat. Add a walnut cake too", genieSays("The Test Walnut Cake has egg. Do you eat eggs?"));
    await say("yes", calls("place_order", { confirmation_id }), genieSays("ok"));
    expect((await call("get_past_orders")).orders).toEqual([]);
  });

  it("a cake that is in the cart already is a reason to ask", async () => {
    const { userId, call } = await person("nonveg", [], "Pune");
    await call("add_to_cart", { dish_id: cake });
    const { instructions } = await conversation(userId).say("I don't eat meat", genieSays("The Test Walnut Cake has egg. Do you eat eggs?"));
    expect(instructions).toContain("The cart holds Test Walnut Cake, which has egg");
    expect(instructions).toContain(RULE);
  });

  it("so is a cake that they found before they said it", async () => {
    const { userId, limits } = await person("nonveg", [], "Pune");
    const { say } = conversation(userId);
    await say("walnut cake", calls("search_restaurants", { query: "walnut cake" }), genieSays("Test Walnut Cake is ₹150. Shall I add it?"));
    const { results } = await say("Yes, add it. I don't eat meat", calls("add_to_cart", { dish_id: cake }), genieSays("It has egg. Do you eat eggs?"));
    expect(results).toContain("DIET_CONFLICT");
    expect(results).toContain(RULE);
    await say("yes", calls("add_to_cart", { dish_id: cake }), calls("preview_order", {}), genieSays("Here is your order. Shall I place it?"));
    expect(await limits()).toMatchObject({ diet: "eggetarian" });
  });

  it("without a dish that has egg there is no question", async () => {
    const { userId } = await person("nonveg", [], "Pune");
    const { say } = conversation(userId);
    await say("I don't eat meat", genieSays("Noted. Are you in the mood for idli?"));
    const { instructions, results } = await say("Show me halwa", calls("search_restaurants", { query: "halwa" }), genieSays("Test Halwa is ₹80. Shall I add it?"));
    expect(results).toContain("Test Halwa");
    expect(instructions + results).not.toContain(RULE);
    expect((await say("Is the egg roll okay for me?", genieSays("It has egg. Do you eat eggs?"))).instructions).toContain(RULE);
  });

  it.each([["nonveg", ["egg"]], ["veg", []], ["eggetarian", []]])("never asks a person with diet %s and allergies %j", async (diet, allergens) => {
    const { userId } = await person(diet, allergens, "Pune");
    const { instructions, results } = await conversation(userId).say("I don't eat meat. Is the egg roll okay? Get me a walnut cake", calls("search_restaurants", { query: "walnut cake" }), genieSays("ok"));
    expect(instructions + results).not.toContain(RULE);
  });
});
