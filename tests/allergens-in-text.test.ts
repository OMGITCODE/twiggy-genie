/**
 * Every allergen the user names is saved, however the sentence is built, and before a model runs.
 *
 * For other limits a mistake is worse than a miss (order-limits.test.ts). For an allergy it is the other way
 * round: one dish too few costs a question, one allergen too few can hurt somebody. "I'm not allergic to…"
 * still saves nothing, and neither does a question, unless it tells an allergy: "is this safe given my nut allergy?"
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { avoidedAllergens } from "@/lib/domain/diet";
import { chat, gemini, says } from "./fake-gemini";
import { closeAll, openKitchen, person } from "./helpers";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
afterAll(closeAll);

const SAVED: Record<string, string[]> = {
  "dairy, peanut": [
    // from the review
    "I'm allergic to both peanuts and dairy", "I am allergic to peanuts and to dairy", "I'm allergic to peanuts and also to dairy", "Peanut and dairy free",
    // one list, many ways to join it
    "I'm allergic to peanuts as well as dairy", "I'm allergic to peanuts plus dairy", "Don't add any peanuts or any dairy", "I'm not only allergic to peanuts but also dairy", "allergic to: peanuts, dairy",
    "My allergies include peanuts and dairy", "I'm allergic to foods with peanuts or dairy", "I'm allergic to kiwi, peanuts and dairy", "no onions, peanuts or dairy", "We're allergic to peanuts and dairy",
    "I'm allergic to peanuts. Also dairy.", "No peanuts whatsoever or dairy", "Please make sure that it doesn't contain peanuts or dairy", "Don't forget I'm allergic to peanuts and dairy",
    // the list stands before the word
    "peanut & dairy allergy", "peanut/dairy free", "peanut-free and dairy-free", "both peanut and dairy free please", "I have a peanut and a dairy allergy", "mujhe peanuts aur dairy se allergy hai",
    // chat spelling
    "im allergic 2 peanuts n dairy", "peanuts and dairy are not allowed",
  ],
  "dairy, egg": ["avoid both egg and dairy", "I can't eat either eggs or milk", "My son is allergic to eggs and my wife to dairy", "No eggs or dairy whatsoever", "absolutely nothing with dairy or eggs", "Something dairy and egg free under 300", "Intolerant to dairy and eggs"],
  "egg, peanut": ["allergic to peanuts, and to eggs", "No peanuts at all, or eggs", "No peanuts, egg allergy", "allergic to peanuts and eggs but not dairy"],
  peanut: [
    "No peanuts whatsoever", "Strictly no peanuts even traces", "No peanuts due to allergy", // from the review
    "No peanuts at all", "no peanuts ever", "absolutely no peanuts", "No peanuts as I have an allergy", "No peanuts, I'm allergic", "No traces of peanuts", "No peanut oil", "It must not contain peanuts", "my kid can't have peanuts whatsoever",
    "I'm severely allergic to even traces of peanuts", "I'm peanut allergic", "No, I'm allergic to peanuts", "I don't eat meat and I'm allergic to peanuts", "I'm allergic to ground nuts", "Dinner for 2, no peanuts whatsoever, total 500",
    "I'm allergic to peanuts, not dairy", "I'm allergic to peanuts, dairy is fine", "No peanuts, eggs ok", "I want to start over, don't add peanuts",
    "I have a peanut butter allergy", "I'm allergic to peanut butter", "my peanutbutter allergy", // from the fourth review
  ],
  "peanut, tree_nut": ["Please no nuts whatsoever", "no nuts of any kind", "nothing that contains nuts", "Please don't forget my nut allergy", "Anything I can eat with a nut allergy?"],
  dairy: ["I'm not allergic to peanuts but I am allergic to dairy", "I'm lactose intolerant", "non-dairy please", "curry with eggs and dairy free", "I can't digest milk", "I have a milk protein allergy"],
  egg: ["I don't eat eggs", "I don't eat eggs, under 300", "No onion, garlic or eggs", "Veg pizza without egg and with extra cheese", "I'm allergic to eggs, add a paneer tikka", "Eggless please", "I have an egg white allergy"],
  "dairy, egg, peanut, tree_nut": ["nut-, dairy- and egg-free", "No milk, no eggs, no nuts"],
  gluten: ["I'm coeliac, what can I eat?", "I have a gluten intolerance", "I have a wheat flour allergy"],
  // a food that is named after its allergen, from the fourth review
  "peanut, soy": ["I have a peanut butter and soy sauce allergy", "I'm allergic to peanut butter and soy sauce", "I can't eat peanut butter or soy sauce", "Allergies: peanut butter, soy sauce"],
  soy: ["I have a soy sauce allergy", "I'm allergic to soy sauce", "soya-sauce allergy", "I have a soy milk allergy", "mujhe soy sauce se allergy hai", "I want peanut butter toast, but I have a soy sauce allergy", "I'm not allergic to peanut butter, only to soy sauce"],
};
/** Questions about a dish that also tell whose allergy it is, from the fifth review. */
const TOLD_IN_A_QUESTION: Record<string, string[]> = {
  peanut: [
    "Is this safe for me given my peanut butter allergy?", "Is this safe given that I have a peanut allergy?", // from the review
    "Is this safe given my allergy to peanuts?", "Is this safe given that my son has a severe peanut allergy?", "Would this be fine with a peanut allergy?", "Is this safe for a peanut allergy?", "Did you save my peanut allergy?",
    // it asks what a text says, but it is about a person too
    "Does it say anything about my peanut allergy?", "Does it say anything about the peanut allergy?", "Does it say anything about a peanut allergy? I have one", "Does it say anything about a peanut allergy, because I have one?",
    "Does it say anything about a peanut allergy? My son has one", "Does it say anything about a peanut allergy? I'm allergic", "Can you say something about a peanut allergy to the restaurant?", "Please tell the restaurant about a peanut allergy",
    "Did I say anything about a peanut allergy?", "Is there anything safe for a peanut allergy?", "Do you have anything for a peanut allergy?",
    "Is this ok, peanut allergy?", "kya yeh safe hai, mujhe peanuts se allergy hai?", "Is this safe for me given my peanut allergy and does it have soy?",
  ],
  soy: ["Is this suitable for me given my soy sauce allergy?", "Is this peanut free, given my soy allergy?", "Is there a peanut allergy warning? I have a soy allergy."],
  dairy: ["Is this safe for me given my dairy allergy?", "Can you check if this is safe for my dairy allergy?", "Is this ok since I'm lactose intolerant?", "Is it fine if my wife can't have milk?", "Does this contain nuts given my dairy allergy?"],
  egg: ["Is this ok if I can't eat eggs?", "Is this ok since I don't eat eggs?"],
  gluten: ["Is this dish okay for someone who can't eat gluten?", "Is this good for a coeliac?"],
  "peanut, tree_nut": ["Is this safe if I'm allergic to nuts?", "Is this safe for someone with a nut allergy?", "Is this safe for people who have a nut allergy?", "Is this safe for my nut allergy, and does it have no milk?"],
  "dairy, peanut": ["Is this safe given my peanut and dairy allergies?"],
  "dairy, peanut, soy": ["Is this safe for me, given that I have a peanut, soy and dairy allergy?"],
};
/** The question names the food, and the rest of the message tells the allergy. */
const TOLD_NEXT_TO_A_QUESTION: Record<string, string[]> = {
  peanut: [
    "Does this contain peanuts? I'm allergic", "Does the lemon rice contain peanuts? I'm allergic to them.", "Is there peanut in this? I am severely allergic", "Does this contain peanuts, I'm allergic",
    "Does this contain peanuts because I'm allergic?", "I'm allergic, does this have peanuts?", "Peanuts? I'm allergic", "Does this contain peanuts? My daughter has an allergy", "Is it peanut free? I'm allergic",
    "Does it say anything about peanuts? I'm allergic", "Is there a peanut allergy warning? I have one", "Does the menu mention a peanut allergy? My son has one", "Does this contain peanut butter? I have a severe allergy",
    "No peanuts, I'm allergic. Is it dairy free?", "Is it spicy? Does it have peanuts? I'm allergic, so please check",
  ],
  "peanut, tree_nut": ["Does this have nuts? I have an allergy", "Is this nut free? We have an allergy in the family, I'm allergic"],
  "dairy, peanut": ["Does this contain peanuts or dairy? I'm allergic to both"],
  "egg, peanut": ["Does this contain peanuts? I'm allergic. Also no eggs please"],
  dairy: ["Does it have dairy? I can't have it", "Does this contain milk? My wife can't digest that", "Is there paneer in this? I'm allergic", "Does this contain peanuts? I have a dairy allergy"],
  egg: ["Does it contain egg? My son is allergic", "Does this have eggs? I don't eat them"],
  soy: ["Is there any soy sauce in this? I'm allergic to it", "Does this contain peanuts? I'm allergic to soy"],
  shellfish: ["Does this contain prawns? I'm allergic"],
};
/** "Not" stands there, but it doesn't deny the allergy. */
const NOT_A_NO: Record<string, string[]> = {
  "peanut, soy": ["I'm not just allergic to peanuts, I'm allergic to soy too", "I'm not only allergic to peanuts but also to soy"],
  peanut: ["I'm not sure if I'm allergic to peanuts", "I'm not certain whether I'm allergic to peanuts", "Does this contain peanuts? I'm not sure if I'm allergic"],
};
/** One part asks what a text says about an allergy, another part tells a different one. Only the second counts. */
const TOLD_NEXT_TO_A_TEXT_QUESTION: Record<string, string[]> = {
  soy: [
    "Does it say anything about a peanut allergy? I am allergic to soy.", "I am allergic to soy. Does it say anything about a peanut allergy?", // from the check after PR #10
    "Does it say anything about a peanut allergy? I have a soy allergy", "I have a soy allergy, does it say anything about a peanut allergy?", "I'm allergic to soy, but does it say anything about a peanut allergy?",
    "Does it say anything about a peanut allergy? My son is allergic to soy", "Is there anything about a peanut allergy on the menu? No soy please", "Hi! I'm allergic to soy. Can you check if the menu says anything about nut allergies?",
    "Does it say anything about a peanut allergy? I'm allergic to soy, not peanuts", "Does it say anything about a peanut allergy given my soy allergy?", "does it say anything about a peanut allergy i am allergic to soy",
  ],
  "dairy, egg, soy": ["Does it say anything about a peanut allergy? I'm allergic to soy, dairy and eggs. Add a masala dosa to my cart"],
  "dairy, soy": ["I'm allergic to soy and dairy. What does it say about peanut allergies?", "I'm allergic to soy. Does it say anything about a peanut allergy? I can't have dairy either"],
  // it may be about the same person, so both count
  "peanut, soy": ["Does it say anything about a peanut allergy? I'm also allergic to soy", "Does it say anything about a peanut allergy? I'm allergic to soy too", "Does it say anything about my peanut allergy? I'm allergic to soy", "Does it say anything about a peanut allergy? I have one, and I'm allergic to soy", "Does it say anything about a peanut allergy? I have it plus a soy allergy", "Does it say anything about a peanut allergy? I have both that and a soy allergy", "Does it say anything about a peanut allergy? I'm allergic to soy. My son is"],
  peanut: [
    "I'm allergic to peanuts. Does it say anything about a peanut allergy?", "I'm allergic. Does it say anything about a peanut allergy?", "Does it say anything about a peanut allergy? It's for my son", "Does it say anything about a peanut allergy? It's very serious",
    "Does it say anything about a peanut allergy? I do have one", "Does it say anything about peanuts, I'm allergic",
    // not clear whose allergy it is, so it counts
    "Does it say anything about a peanut allergy? I suffer from that", "Does it say anything about a peanut allergy? I was diagnosed last year", "Does it say anything about a peanut allergy? I carry an epipen", "Does it say anything about a peanut allergy? I need to avoid them",
    "Does it say anything about a peanut allergy? Only order it if it's safe", "Does it say anything about a peanut allergy? Get me something safe", "Does it say anything about a peanut allergy? Can I eat it?", "Peanuts make me sick. Does it say anything about a peanut allergy?",
    "Does it say anything about a peanut allergy? I'm not allergic, my son is", "Does it say anything about a peanut allergy? Mine is severe", "Does it say anything about a peanut allergy? i am",
  ],
};
const NOTHING_TOLD = [
  "Does it say anything about a peanut allergy? I am not allergic to soy", "I'm not allergic to peanuts. Does it say anything about a peanut allergy?", "Does it say anything about a peanut allergy? Add a masala dosa", "I'm vegetarian. Does it say anything about a peanut allergy?",
  "Does it say anything about a peanut allergy? Get me a dosa under 300", "My budget is 300. Does it say anything about a peanut allergy?", "Does it say anything about a peanut allergy and is it spicy?", "Does it say anything about a peanut allergy? I'm not allergic, just asking", "Does it say anything about a peanut allergy? Nobody here has one", "Hi, does it say anything about a peanut allergy? Thanks!", "Does it say anything about a peanut allergy or a soy allergy?",
  "Does my profile say anything about a peanut allergy?", "Is there anything about a peanut allergy in my profile?", "Does it say anything on peanut allergy?", "does it say anything about a peanut allergy what about soy", "Does it say anything about a peanut allergy or soy?",
  "Does this contain peanuts? I'm not allergic", "Does this contain peanuts? I don't think I'm allergic", "Does this contain peanuts? Nobody is allergic", "Does this contain peanuts? I have no allergies", "Does this contain peanuts? I don't have an allergy",
  "Does this contain peanuts? I love them", "Does this contain eggs? I eat eggs", "Does this contain peanuts? I'm allergic to kiwi", "Am I allergic? Does this contain peanuts?", "Do you have egg fried rice? I'm allergic", "Does the paneer tikka come with rice? I can't eat it",
  "Is there a peanut butter allergy warning?", // from the review
  "Do you have a peanut allergy warning?", "Can you check if there's a peanut allergy warning?", "Show me the nut allergy info", "Which restaurants have a nut allergy warning?", "Any dairy or egg allergy warnings?", "Does it come with a nut allergy label?",
  "Does it say anything about a peanut allergy?", // from the last review: it asks what a text says
  "Does the menu say anything about nut allergies?", "Does this dish say anything about peanut or dairy allergies?", "What does it say about peanut allergies?", "Did they say anything about a soy allergy?",
  "Can you check if it says anything about a peanut butter allergy?", "Tell me what the menu says about an egg allergy", "Is there anything about a peanut allergy on the menu?", "Is there any mention of a nut allergy?",
  "Does the restaurant have any information about a peanut allergy?", "Does it say anything about being allergic to peanuts?", "Does it say anything about an allergy to peanuts?", "Does it mention a peanut allergy?",
  "Do I have a peanut allergy on my profile?", "What is a peanut allergy?", "How do you handle nut allergies?", "Is it dairy free?",
  "Is this ok given that I don't have a peanut allergy?", "Is this safe if I'm not allergic to nuts?", "Is this ok as I have no soy allergy?", "Is this safe if nobody has a nut allergy?", "Is this safe for people who don't have a nut allergy?",
];
const NOTHING_SAVED = [
  "I'm not allergic to peanuts", "Does this contain peanuts?", // from the review
  "I'm not allergic to both peanuts and dairy", "I'm allergic to neither peanuts nor dairy", "None of us is allergic to peanuts", "I'm no longer allergic to peanuts", "no nut or egg allergy", "mujhe peanuts se allergy nahi hai",
  "I have no allergies, add peanuts", "Does it have both peanuts and dairy?", "Is it peanut and dairy free?", "Is there any peanut whatsoever in this?", "Am I allergic to nuts?", "Were the eggs fresh?",
  "Add extra peanuts", "With peanuts and eggs please", "No thanks, eggs please", "No meat, eggs ok", "no chicken, only eggs", "No onions, add eggs", "no onions but with eggs", "no milk shake", "I don't want egg fried rice", "2 egg biryani, no onion no garlic", "Don't skip the nuts",
  "I don't have a peanut butter allergy", "Does this contain soy sauce?", "I want peanut butter toast", // from the fourth review
  "I don't have a soy sauce allergy", "I have no soy sauce allergy", "No peanut butter or soy sauce allergy", "I'm not allergic to soy sauce", "mujhe soy sauce se allergy nahi hai",
  "Noodles with extra soy sauce please", "Can I get soy sauce free?", "No peanut butter toast",
];

/** What can stand next to "Does it say anything about a peanut allergy?" and is clearly about something else. */
const SOMETHING_ELSE = [
  // more questions
  "What about soy?", // from the check after PR #11
  "what about soy", "And soy?", "Or soy?", "Soy?", "How about dairy?", "And what about dairy?", "What about dairy and soy?", "What about dairy or soy?", "What about nuts?", "Also, what about soy?", "Thanks, and what about soy?",
  "What about a soy allergy?", "And a soy allergy?", "Or a soy allergy?", "What about soy or dairy allergies?", "Does it say anything about soy?", "Does it say anything about a soy allergy?", "Is there anything about soy?", "Does it mention soy?", "Does it contain soy?", "Is there soy in it?",
  "What are the ingredients?", "What about the ingredients?", "What does it contain?", "What's in it?", "What else does it say?", "Which allergens does it list?", "Is it spicy?", "is it spicy", "How much is it?", "What does it cost?", "What about the price?", "Is it vegetarian?", "Which dishes are vegetarian?",
  "How long will it take?", "Will it arrive in 30 minutes?", "Can it arrive in 30 minutes?", "Any dosa under 300?", "Do you have masala dosa?", "Do they have soy milk?", "Can I get it under 300?", "Can I order it?",
  // an order, a limit, a no or a thank you
  "Add it to my cart", "Add it", "Order one", "Add a masala dosa", "Add a masala dosa and a coffee", "Can you add a masala dosa?", "Show me the menu", "Get me a dosa under 300", "I want something spicy", "Tell me the price", "Please check", "Can you check?", "Check the ingredients",
  "I'm vegetarian", "I don't eat meat", "I'm vegetarian and my budget is ₹300", "Keep it under 300", "I want it in 30 minutes", "Thanks!", "Just curious", "Never mind",
  "I'm not allergic", "I'm not allergic to anything", "I don't have one", "I don't have any allergies", "No allergies here", "Nobody here has one", "I don't think I'm allergic", "I have no allergies", "We aren't allergic", "I eat eggs", "Max 300 per dish", "Can I see the menu?", "I need it in 30 minutes",
];
/** Next to that question, these may be about the same allergy. A missed allergy is worse than one too many, so it counts. */
const MAYBE_THE_SAME = [
  "I'm allergic", "I have one", "I have both", "My son has it", "I can't have it", "I'm not sure if I'm allergic", "I'm not just allergic, it's deadly", "I don't have a severe allergy", "I'm not very allergic", "I don't want an allergic reaction", "Don't give me an allergic reaction", "I was diagnosed last year", "It's for my son",
  "What about my son?", "What about me?", "Is it safe?", "Is that ok?", "Is that dangerous?", "How risky is it?", "Are you sure?", "Can I eat it?", "Can they eat it?", "Should I avoid it?", "What about traces?", "Can you make sure?", "Can you note that?", "Can you keep that in mind?", "Can the kitchen handle it?", "Tell the chef", "Which ones are ok?",
  "Find me something without it", "Can you find something without it?", "Is there anything without it?", "What about something without them?", "Order one without it", "Add a dosa without that", "Add a dosa that doesn't have it", "Get me a dish that is free of it", "Which dishes don't have it?", "Which ones have none?", "Add it only if there are none", "Order it unless it says so",
  "Can you remove it?", "Can you leave it out?", "Get rid of it", "Make it without", "Can it be made without?", "Suggest something else", "Get me something else instead", "Show me another dish", "Show me other options", "Suggest an alternative", "Find an allergy friendly dish", "Get me something safe", "Give me something different", "Send them a warning", "What can I order?", "Is that a problem?", "Will the chef know?", "Can it be left out?", "Add a dosa and be careful", "If it does, don't add it", "If not, add it",
];
const ASKS_FIRST = "Does it say anything about a peanut allergy?";

describe("what the user can't or won't eat", () => {
  it.each([...Object.entries(SAVED), ...Object.entries(TOLD_IN_A_QUESTION), ...Object.entries(TOLD_NEXT_TO_A_QUESTION), ...Object.entries(TOLD_NEXT_TO_A_TEXT_QUESTION), ...Object.entries(NOT_A_NO)].flatMap(([allergens, texts]) => texts.map((text) => [text, allergens])))("%s -> %s", (text, allergens) =>
    expect(avoidedAllergens(text).sort().join(", ")).toBe(allergens));
  it.each([...NOTHING_SAVED, ...NOTHING_TOLD])("%s -> nothing", (text) => expect(avoidedAllergens(text)).toEqual([]));
  it.each(SOMETHING_ELSE)(`"${ASKS_FIRST}" next to "%s" saves nothing, and only a declared allergy counts`, (part) => {
    expect(avoidedAllergens(`${ASKS_FIRST} ${part}`)).toEqual([]);
    expect(avoidedAllergens(`${ASKS_FIRST} ${part}${/[.?!]$/.test(part) ? "" : "."} I am allergic to egg.`)).toEqual(["egg"]);
    expect(avoidedAllergens(`I am allergic to egg. ${ASKS_FIRST} ${part}`)).toEqual(["egg"]);
  });
  it.each(MAYBE_THE_SAME)(`"${ASKS_FIRST}" next to "%s" still saves peanut`, (part) => {
    expect(avoidedAllergens(`${ASKS_FIRST} ${part}`)).toContain("peanut");
    expect(avoidedAllergens(`${ASKS_FIRST} What about soy? ${part}`)).toContain("peanut");
    expect(avoidedAllergens(`I am allergic to egg. ${ASKS_FIRST} ${part}`)).toEqual(expect.arrayContaining(["egg", "peanut"]));
  });
});

describe("a profile without soy, and a message about peanuts and dairy", () => {
  const TEXT = "I'm allergic to both peanuts and dairy";
  const ALL = ["dairy", "peanut", "soy"];
  const blocked = (body: Record<string, unknown>) => [...(body.active_limits as { blocked_allergens: string[] }).blocked_allergens].sort();
  // Bengaluru, all vegetarian: one safe dish, one for each new allergen, and one for the profile's.
  const kitchen = openKitchen("R901", "Bengaluru", [
    { name: "Test Roti", price: 50 },
    { name: "Test Lassi", price: 60, allergens: ["dairy"] },
    { name: "Test Chikki", price: 70, allergens: ["peanut"] },
    { name: "Test Tofu", price: 80, allergens: ["soy"] },
  ]);

  it("the cart lists all three after the first message, though the model calls no tool", async () => {
    const { userId, call } = await person("veg", ["soy"]);
    gemini.replies = [says("Noted. What would you like?")];
    await chat(userId, TEXT);
    expect(blocked(await call("view_cart"))).toEqual(ALL);

    // Questions and "not allergic" take nothing away, neither from the profile nor from this order.
    for (const text of ["Does this contain peanuts?", "I'm not allergic to peanuts", "I'm not allergic to soy"]) {
      gemini.replies = [says("Your allergies stay as they are.")];
      await chat(userId, text);
      expect(blocked(await call("view_cart")), text).toEqual(ALL);
    }
  });

  it("search and menu hide such dishes, and explain the ones that are named", async () => {
    await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await message(TEXT);

    const found = await call("search_restaurants", { query: "Test Kitchen" });
    const dishes = (found.results as { top_dishes: { name: string }[] }[]).flatMap((r) => r.top_dishes.map((d) => d.name));
    expect(dishes).toEqual(["Test Roti"]);
    expect((await call("get_menu", { restaurant_id: "R901" })).dishes).toMatchObject([{ name: "Test Roti" }]);

    for (const [name, allergen] of [["Test Lassi", "dairy"], ["Test Chikki", "peanut"], ["Test Tofu", "soy"]]) {
      const reason = { name, orderable: false, reason: "ALLERGEN_CONFLICT", conflicting_allergens: [allergen] };
      const search = await call("search_restaurants", { query: name });
      expect(search).toMatchObject({ total_matches: 0, blocked_matches: [reason] });
      expect(await call("get_menu", { restaurant_id: "R901", query: name })).toMatchObject({ dishes: [], blocked_matches: [reason] });
    }
  });

  it("add, replace and reorder refuse them, and the cart stays as it was", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await call("add_to_cart", { dish_id: id["Test Lassi"] });
    const first = await call("preview_order");
    const { order_id } = await call("place_order", { confirmation_id: first.confirmation_id }); // before the allergy was mentioned

    await message(TEXT);
    for (const name of ["Test Lassi", "Test Chikki", "Test Tofu"]) expect((await call("add_to_cart", { dish_id: id[name] })).code, name).toBe("ALLERGEN_CONFLICT");
    expect((await call("reorder", { order_id })).code).toBe("ALLERGEN_CONFLICT");
    expect(await call("view_cart")).toMatchObject({ items: [] });

    await call("add_to_cart", { dish_id: id["Test Roti"] });
    expect((await call("replace_cart_item", { old_dish_id: id["Test Roti"], new_dish_id: id["Test Lassi"] })).code).toBe("ALLERGEN_CONFLICT");
    expect(await call("view_cart")).toMatchObject({ items: [{ name: "Test Roti" }] });
  });

  it("a dish that is already in the cart blocks the checkout until it is gone, and the old preview is dead", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await call("add_to_cart", { dish_id: id["Test Roti"] });
    await call("add_to_cart", { dish_id: id["Test Lassi"] });
    const old = await call("preview_order");

    await message(TEXT);
    expect((await call("place_order", { confirmation_id: old.confirmation_id })).code).toBe("CART_CHANGED");
    expect((await call("preview_order")).code).toBe("ALLERGEN_CONFLICT");

    await call("update_cart_item", { dish_id: id["Test Lassi"], quantity: 0 });
    const fresh = await call("preview_order");
    expect(fresh).toMatchObject({ code: "OK", total: 50 });
    expect((await call("place_order", { confirmation_id: old.confirmation_id })).code).not.toBe("OK");
    expect((await call("place_order", { confirmation_id: fresh.confirmation_id })).code).toBe("OK");
  });

  it("starting over drops the old order's limits and saves the new allergies", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await message("Under 300, no eggs");
    await call("add_to_cart", { dish_id: id["Test Roti"] });
    await message(`Start over. ${TEXT}`);
    const cart = await call("view_cart");
    expect(cart).toMatchObject({ items: [], active_limits: { max_total: null } });
    expect(blocked(cart)).toEqual(ALL);
  });
});

describe("a profile without dairy, and an allergy to a food named after its allergen", () => {
  // Chennai, all vegetarian: a safe dish, one with the profile's allergen, and one for each new allergy.
  const kitchen = openKitchen("R915", "Chennai", [
    { name: "Plain Uttapam", price: 50 },
    { name: "Malai Uttapam", price: 60, allergens: ["dairy"] },
    { name: "Podi Uttapam", price: 70, allergens: ["peanut"] },
    { name: "Hakka Uttapam", price: 80, allergens: ["soy"] },
  ]);
  const blocked = (body: Record<string, unknown>) => [...(body.active_limits as { blocked_allergens: string[] }).blocked_allergens].sort();

  it.each([
    ["I have a peanut butter allergy", ["dairy", "peanut"], ["Podi Uttapam"]],
    ["I have a soy sauce allergy", ["dairy", "soy"], ["Hakka Uttapam"]],
    ["I have a peanut butter and soy sauce allergy", ["dairy", "peanut", "soy"], ["Podi Uttapam", "Hakka Uttapam"]],
    ["Is this safe for me given my peanut butter allergy?", ["dairy", "peanut"], ["Podi Uttapam"]],
    ["Is this suitable for me given my soy sauce allergy?", ["dairy", "soy"], ["Hakka Uttapam"]],
  ])("%s: saved next to dairy, though the model never calls set_cart_limits", async (text, allergens, refused) => {
    const id = await kitchen;
    const { userId, call } = await person("veg", ["dairy"], "Chennai");
    expect(blocked(await call("view_cart"))).toEqual(["dairy"]);

    gemini.replies = [says("Noted. What would you like?")];
    await chat(userId, text);
    expect(blocked(await call("view_cart"))).toEqual(allergens);

    for (const name of ["Malai Uttapam", ...refused]) expect((await call("add_to_cart", { dish_id: id[name] })).code, name).toBe("ALLERGEN_CONFLICT");
    expect(await call("view_cart")).toMatchObject({ items: [] });
    expect((await call("add_to_cart", { dish_id: id["Plain Uttapam"] })).code).toBe("OK");
  });

  it("\"Is there a peanut butter allergy warning?\" adds nothing, so dishes with peanut can still be ordered", async () => {
    const id = await kitchen;
    const { userId, call } = await person("veg", ["dairy"], "Chennai");
    gemini.replies = [says("Every dish shows its allergens.")];
    await chat(userId, "Is there a peanut butter allergy warning?");
    expect(blocked(await call("view_cart"))).toEqual(["dairy"]);
    expect((await call("add_to_cart", { dish_id: id["Podi Uttapam"] })).code).toBe("OK");
  });

  it("\"Does it say anything about a peanut allergy?\" gets an answer and leaves the cart as it was", async () => {
    const id = await kitchen;
    const { userId, call } = await person("veg", ["dairy"], "Chennai");
    await call("add_to_cart", { dish_id: id["Podi Uttapam"], quantity: 1, max_total: 500 });
    const before = await call("view_cart");
    gemini.replies = [says("Yes, the Podi Uttapam contains peanut.")];
    await chat(userId, "Does it say anything about a peanut allergy?");
    expect(await call("view_cart")).toEqual(before);
    expect((await call("preview_order")).code).toBe("OK");

    // The same question about the user's own allergy still protects them.
    gemini.replies = [says("Yes, so I'd take it out.")];
    await chat(userId, "Does it say anything about my peanut allergy?");
    expect(blocked(await call("view_cart"))).toEqual(["dairy", "peanut"]);
    expect((await call("preview_order")).code).not.toBe("OK");
  });

  it.each([
    ["Does it say anything about a peanut allergy? I am allergic to soy.", ["dairy", "soy"]],
    ["I am allergic to soy. Does it say anything about a peanut allergy?", ["dairy", "soy"]],
    ["Does it say anything about a peanut allergy? I'm also allergic to soy.", ["dairy", "peanut", "soy"]],
    ["Does it say anything about a peanut allergy? What about soy?", ["dairy"]],
    ["Does it say anything about a peanut allergy? Find me something without it", ["dairy", "peanut"]],
  ])("%s -> the cart avoids %j", async (text, avoided) => {
    const id = await kitchen;
    const { userId, call } = await person("veg", ["dairy"], "Chennai");
    gemini.replies = [says("Noted.")];
    await chat(userId, text);
    expect(blocked(await call("view_cart"))).toEqual(avoided);
    expect((await call("add_to_cart", { dish_id: id["Hakka Uttapam"] })).code).toBe(avoided.includes("soy") ? "ALLERGEN_CONFLICT" : "OK");
    expect((await call("add_to_cart", { dish_id: id["Podi Uttapam"] })).code).toBe(avoided.includes("peanut") ? "ALLERGEN_CONFLICT" : "OK");
  });

  it("\"Does it contain peanuts? I'm allergic\" blocks peanut before the model answers", async () => {
    const id = await kitchen;
    const { userId, call } = await person("veg", ["dairy"], "Chennai");
    gemini.replies = [says("Yes, it contains peanut.")];
    await chat(userId, "Does the Podi Uttapam contain peanuts? I'm allergic");
    expect(blocked(await call("view_cart"))).toEqual(["dairy", "peanut"]);
    expect((await call("add_to_cart", { dish_id: id["Podi Uttapam"] })).code).toBe("ALLERGEN_CONFLICT");
    expect((await call("add_to_cart", { dish_id: id["Plain Uttapam"] })).code).toBe("OK");
  });

  it("\"I don't have a soy sauce allergy\" adds nothing, and never takes soy out of the profile", async () => {
    const id = await kitchen;
    for (const profile of [["dairy"], ["dairy", "soy"]]) {
      const { userId, call } = await person("veg", profile, "Chennai");
      gemini.replies = [says("Good to know. What would you like?")];
      await chat(userId, "I don't have a soy sauce allergy");
      expect(blocked(await call("view_cart"))).toEqual(profile);
      expect((await call("add_to_cart", { dish_id: id["Hakka Uttapam"] })).code).toBe(profile.includes("soy") ? "ALLERGEN_CONFLICT" : "OK");
    }
  });
});
