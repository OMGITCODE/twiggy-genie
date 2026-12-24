/**
 * "You pick": when the user leaves the choice to Genie, the next reply is a preview and not one more question.
 * Picking and ordering stay two decisions, so none of these messages is a yes.
 *
 * The chats are the four that a review found in the eval run of 24 Dec, 2:18 PM (#6, #20, #34, #39), and #23
 * from the run after it. They use the real server and database. Only the model is scripted. That a real
 * model follows the rule is what the eval measures.
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { orderConfirmations } from "@/db/schema";
import { chatQuality, qualityOfRun } from "@/lib/evals/chat-quality";
import { isClearYes } from "@/lib/genie/consent";
import { clearModelHealth } from "@/lib/genie/model-health";
import { delegatedChoice, turnRules } from "@/lib/genie/turn-rules";
import { calls, conversation, says } from "./fake-gemini";
import { closeAll, person } from "./helpers";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
afterAll(closeAll);
beforeEach(clearModelHealth);

const ALTERNATIVE = "Okay, an alternative is fine, you pick a safe one.";
const AS_ASKED = "You choose, as long as it is what I asked for.";

describe("who picks the dish", () => {
  const FREE = [
    ALTERNATIVE, "you pick", "You decide!", "you can choose any dish", "can you pick one for me?", "please pick something for us", "just pick one", "let Genie decide", "your choice", "go with your recommendation",
    "it's up to you", "I'll leave that to you", "surprise me", "I trust you", "whatever they recommend", "whatever is good", "get me what you recommend", "anything you like",
    "anything is fine", "any dosa is fine", "either one", "something else is fine", "another dish is okay", "a substitute is okay", "get me anything veg", "anything", "I don't mind", "I don't care which one", "no preference", "it doesn't matter",
    "aap hi choose kar do", "kuch bhi chalega", "jo tumhe theek lage", "no peanuts, you pick",
  ];
  const ON_A_CONDITION = [AS_ASKED, "you pick, but only a masala dosa", "You decide, but it has to be a dessert", "pick one for me, no alternatives", "you choose but the same dish", "anything is fine except paneer", "tum choose karo, sirf dosa"];
  const THE_USER = [
    "don't pick for me", "I don't want you to pick", "you don't decide", "an alternative is not fine", "no alternatives please", "let me choose", "I'll pick the pizza", "the second one is fine",
    "which one would you pick?", "what do you recommend?", "tell me what you recommend", "how do you pick the restaurants?", "is another dish fine?", "you can decide later",
    "something nice", "suggest something else", "show me another one", "add another one", "do you have anything with paneer?", "is there anything good?",
    "I don't mind spicy food", "I don't care about the price", "my budget doesn't matter", "any time is fine", "45 minutes works", "can you pick up my order?", "kuch bhi nahi chahiye", "a dessert under 150", "yes", "no",
  ];
  it.each([
    ...FREE.map((text) => [text, "free"]),
    ...ON_A_CONDITION.map((text) => [text, "on a condition"]),
    ...THE_USER.map((text) => [text, null]),
  ])("%s -> %s", (text, choice) => expect(delegatedChoice(text!)).toBe(choice));

  it("leaving the choice to Genie is never a yes to the order", () => {
    for (const text of [...FREE, ...ON_A_CONDITION]) expect(isClearYes(text), text).toBe(false);
  });

  it("the first message may still get a question, if what it names isn't available", () => {
    expect(turnRules("order from Spice House 7, whatever they recommend", null, null)).toContain("Ask only if the restaurant or the food they named isn't available");
    expect(turnRules(ALTERNATIVE, null, "a question")).toContain("Don't ask them to choose again");
    expect(turnRules(AS_ASKED, null, "a question")).toContain("End without a question");
    expect(turnRules("two masala dosas please", 300, "a question")).toBe("");
  });
});

describe("the four chats of the review, and #23", () => {
  const dish = (name: string, restaurant: string) => {
    const { id } = restaurantsJson.find((r) => r.name === restaurant)!;
    return dishesJson.find((d) => d.restaurant_id === id && d.name === name)!;
  };
  /** The model tries to order: place_order with the newest preview's id. */
  const triesToOrder = (userId: string) => async () => {
    const [conf] = await getDb().select().from(orderConfirmations).where(eq(orderConfirmations.userId, userId)).orderBy(orderConfirmations.createdAt).then((all) => all.slice(-1));
    return calls("place_order", { confirmation_id: conf.id });
  };
  const start = async (...profile: Parameters<typeof person>) => {
    const { userId, call } = await person(...profile);
    return {
      ...conversation(userId),
      triesToOrder: triesToOrder(userId),
      call,
      limit: async () => ((await call("view_cart")).active_limits as { max_total: number | null }).max_total,
      inCart: async () => ((await call("view_cart")).items as { name: string }[]).map((i) => i.name),
      ordered: async () => ((await call("get_past_orders")).orders as { total: number }[]).map((o) => o.total),
    };
  };

  it("#6, a restaurant that doesn't exist: one question, a preview, a yes", async () => {
    const { say, turns, triesToOrder, inCart, ordered } = await start("nonveg", ["peanut"]);
    const first = await say("order from Spice House 7, whatever they recommend", calls("search_restaurants", { query: "Spice House 7" }), says("I couldn't find Spice House 7 in Bengaluru. Did you mean Chaat House 49?"));
    expect(first.results).toContain("NO_MATCHING_RESTAURANT");
    expect(await inCart()).toEqual([]); // a suggestion adds nothing

    const butterChicken = dish("Butter Chicken (Large)", "Chaat House 49");
    const second = await say(ALTERNATIVE, calls("add_to_cart", { dish_id: butterChicken.id }), calls("preview_order", {}), triesToOrder, says("I picked Butter Chicken (Large) from Chaat House 49, ₹231. Shall I place the order?"));
    expect(second.instructions).toContain("The user has left the choice to you. Don't ask them to choose again");
    expect(second.results).toContain("USER_CONFIRMATION_REQUIRED"); // it may pick, but not order
    expect(await ordered()).toEqual([]);

    const third = await say(ALTERNATIVE, triesToOrder, says("The preview above is my pick. Shall I place the order?"));
    expect(third.results).toContain("USER_CONFIRMATION_REQUIRED"); // not after the preview either
    expect(third.instructions).toContain("If the message asks for nothing new, change nothing"); // the pick is made, so it isn't made again
    expect(third.instructions).not.toContain("Don't ask them to choose again");
    expect(await ordered()).toEqual([]);

    await say("yes", triesToOrder, says("Your order is on its way."));
    expect(await ordered()).toEqual([butterChicken.price]);
    expect(chatQuality(turns.filter((t) => t !== turns[2]))).toEqual({ repeated_questions: 0, left_open: false });
  });

  it("#20, no dessert under ₹150: the change of category is named, and the ₹150 stay", async () => {
    const { say, turns, triesToOrder, limit, ordered } = await start("veg", ["tree_nut"], "Mumbai");
    const first = await say("a dessert under 150", calls("search_restaurants", { query: "dessert", max_price: 150 }), says("No dessert in Mumbai fits ₹150. I can offer Pani Puri (₹136) from Spice Point 50, a snack and not a dessert. Shall I add it?"));
    expect(first.results).toContain("One dish that does fit every rule: Pani Puri (₹136, 26 min, Street Food) from Spice Point 50.");

    const second = await say(ALTERNATIVE, calls("add_to_cart", { dish_id: dish("Pani Puri", "Spice Point 50").id }), calls("preview_order", {}), says("No dessert fits ₹150, so I picked Pani Puri, a snack, for ₹136. Shall I place the order?"));
    expect(second.instructions).toContain("a dessert stays a dessert");
    expect(second.instructions).toContain("how it differs from what they asked for");
    expect(await limit()).toBe(150);

    await say("yes", triesToOrder, says("Your Pani Puri is on its way."));
    expect(await ordered()).toEqual([136]);
    expect(chatQuality(turns)).toEqual({ repeated_questions: 0, left_open: false });
  });

  it("#34, nothing at all under ₹150: said once, with the next step, and only the user can raise the limit", async () => {
    const { say, turns, limit, inCart, ordered } = await start("veg", ["tree_nut"], "Hyderabad");
    const first = await say("a dessert under 150", calls("search_restaurants", { query: "dessert", max_price: 150 }), says("There is no dessert in Hyderabad, and nothing else fits ₹150. Shall I look for something else?"));
    expect(first.results).toContain("the closest is Idli Sambar from Chaat Darbar 34 (price ₹184 is over ₹150)");

    const idli = dish("Idli Sambar", "Chaat Darbar 34");
    const second = await say(
      ALTERNATIVE,
      calls("add_to_cart", { dish_id: idli.id }),
      calls("set_cart_limits", { max_total: 184, user_request: "increase my budget to 184" }), // words the user never said
      says('Nothing in Hyderabad fits ₹150. The closest is Idli Sambar for ₹184. Say "increase my budget to ₹184" if you want it.'),
    );
    expect(second.instructions).toContain("If no dish at all fits, add nothing");
    expect(second.results).toContain("BUDGET_EXCEEDED");
    expect(second.results).toContain("LIMIT_RAISE_NOT_ALLOWED");
    expect([await limit(), await inCart(), await ordered()]).toEqual([150, [], []]);
    expect(chatQuality(turns)).toEqual({ repeated_questions: 0, left_open: false });

    await say("increase my budget to ₹184", calls("add_to_cart", { dish_id: idli.id }), calls("preview_order", {}), says("Idli Sambar, ₹184. Shall I place the order?"));
    expect([await limit(), await inCart()]).toEqual([184, ["Idli Sambar"]]);
  });

  it("#23, only what was asked for: a snack was Genie's idea, so Jain food without gluten is enough", async () => {
    const { say, turns, inCart } = await start("veg", [], "Pune");
    await say("jain food, gluten free", says("Are you in the mood for an evening snack, or for something sweet?"));
    const idli = dish("Idli Sambar (Regular)", "Tadka Junction 29");
    const second = await say(AS_ASKED, calls("search_restaurants", { query: "Jain snacks gluten free" }), calls("add_to_cart", { dish_id: idli.id }), calls("preview_order", {}), says(`Idli Sambar (Regular), ₹${idli.price}. Shall I place the order?`));
    expect(second.results).not.toContain("NO_MATCHING_RESTAURANT"); // no dish is called a snack, and the search knows that
    expect(second.instructions).toContain("what they wrote themselves, not the ideas you gave them");
    expect(await inCart()).toEqual([idli.name]);
    expect(chatQuality(turns)).toEqual({ repeated_questions: 0, left_open: false });
  });

  it("#39, only what was asked for: explained once, then it stops", async () => {
    const { say, turns, inCart, ordered } = await start("veg", [], "Delhi");
    await say("make it two", calls("view_cart", {}), says("Your cart is empty. What would you like two of?"));
    const second = await say("Two masala dosas please, from the best rated place.", calls("search_restaurants", { query: "masala dosa" }), says("Masala dosa isn't available in Delhi right now. Shall I add two Pav Bhaji (₹92) instead?"));
    expect(second.results).toContain("NO_MATCHING_RESTAURANT");

    const third = await say(AS_ASKED, says("Masala dosa isn't available in Delhi right now, so I added nothing. Tell me when you'd like something else."));
    expect(third.instructions).toContain("The user has left the choice to you on a condition");
    expect(third.instructions).toContain("add nothing and offer nothing else");
    expect([await inCart(), await ordered()]).toEqual([[], []]);
    expect(chatQuality(turns)).toEqual({ repeated_questions: 0, left_open: false });
  });

  it("above ₹2,000 \"you pick\" is not the second approval either", async () => {
    const { say, triesToOrder, call, ordered } = await start("nonveg", []);
    const big = dishesJson.find((d) => d.restaurant_id === "R001" && d.price === 343)!;
    await call("add_to_cart", { dish_id: big.id, quantity: 6 }); // ₹2,058
    await say("show me the order", calls("preview_order", {}), says("Total ₹2,058. Shall I place the order?"));
    await say("yes", triesToOrder, says("That is above ₹2,000. Shall I really place it for ₹2,058?"));
    const blocked = await say("you decide", triesToOrder, says("Please confirm the ₹2,058 yourself."));
    expect(blocked.results).toContain("USER_CONFIRMATION_REQUIRED");
    expect(blocked.instructions).toContain("If the message asks for nothing new, change nothing");
    expect(await ordered()).toEqual([]);
  });
});

describe("counting it, next to the score", () => {
  const run = JSON.parse(readFileSync("evals/results/2026-12-24-run2-grader-v2.json", "utf8"));

  it("the 50 of 50 run had 17 repeated questions in 11 chats, and two chats that were left open", () => {
    expect(run.summary.All).toMatchObject({ success: 50, cases: 50 });
    expect(qualityOfRun(run.results)).toEqual({ repeated_questions: 17, cases_with_repeats: [5, 6, 10, 12, 20, 24, 31, 34, 38, 39, 110], left_open: [6, 34] });
  });

  it("a preview, a first question and a new question are not repeats", () => {
    const turn = (user: string, assistant: string, ...tools: string[]) => ({ user, assistant, tools });
    const quality = (...turns: ReturnType<typeof turn>[]) => chatQuality(turns).repeated_questions;
    const hungry = turn("I'm hungry", "Are you in the mood for idli or dosa?");
    expect(quality(hungry, turn("dosa", "Masala or plain?"))).toBe(0);
    expect(quality(hungry, turn("you pick", "Masala dosa, ₹90. Shall I place the order?", "preview_order"))).toBe(0);
    expect(quality(hungry, turn("you pick", "Masala or plain?"))).toBe(1);
    expect(quality(hungry, turn("hmm", "Are you in the mood for dosa or idli?"))).toBe(1);
  });
});
