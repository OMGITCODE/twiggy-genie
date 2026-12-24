/**
 * What does each part of a message DO: ask for something, ask a question, or say no?
 *
 * Every rule that saves a limit, loosens one or starts the order again reads the message
 * through this file, so two rules can't understand the same sentence differently:
 *   - a limit is SAVED from everything except questions;
 *   - a limit gets LOOSER, or the order starts over, only on a clear request.
 *
 *   "Start over, don't add peanuts"         -> request | no
 *   "Does this have egg, chicken or fish?"  -> question | question
 *   "Do you have pizza in 30 minutes?"      -> request: it looks like a question, but the user wants pizza
 */
export type Clause = {
  text: string;
  kind: "request" | "question" | "no";
  /** What stands before it: ",", " and ", or ". " for a new sentence. */
  joint: string;
  /** It has no thought of its own, so it belongs to the clause before it, like "chicken or fish" above. */
  continues: boolean;
  /** Followed by "?". That alone doesn't make it a question: "can you add a dosa?" is a request. */
  asked: boolean;
};

const EMOJI = String.raw`[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]+`;
/** Chat spelling, and what these rules expect instead. The order matters. */
const SPELLING: [RegExp, string][] = [
  [new RegExp(`\\b(no|without|avoid) ?${EMOJI}`, "gu"), "$1 "], // "no 🥜 nuts"
  [new RegExp(EMOJI, "gu"), ", "], // "no nuts 🙏 start over"
  [/\bwe['’‘]re\b/g, "we are"], // without its apostrophe it would look like the question "were…?"
  [/['’‘"“”*]/g, ""], // "don't" is "dont"
  [/(\d),(?=\d)/g, "$1"], // "1,500" is "1500"
  [/\n+/g, ". "],
  [/\s+/g, " "],
  [/\bw\/o\b/g, "without"],
  [/ ?[+&]+ ?/g, " and "],
  [/\b(budget|limit) [-–—]+ (?=(?:₹|rs\.?|inr)? ?\d)/g, "$1: "], // "budget - 350"
  [/\b(allerg(?:y|ies)) [-–—]+ /g, "$1: "], // "allergies - nuts"
  // Used like a comma: "pizza (no nuts)", "start over — no nuts", "no nuts/eggs". But "₹300-400" is one range.
  [/[()[\]|•]|(?:^| )-+ |(?<!\d) ?[–—]+ ?(?!\d)| \/ |(?<=[a-z])\/(?=[a-z])/g, ", "],
  [/\s+/g, " "],
  [/ ,/g, ","],
];
export const plain = (text: string) => SPELLING.reduce((said, [from, to]) => said.replace(from, to), text.toLowerCase()).trim();

/** Words that can stand before the first real one: "ok so please…". */
export const OPENERS = "(?:(?:so|and|but|or|also|then|ok|okay|yes|no|hey|hi|hello|genie|please|pls|wait|well|btw|actually|just|now|hmm) )*";

const JOINT = /(,| (?:and|but|then|so|because|with|aur|lekin) )/;
/** "Without changing my budget" says no, like "don't change my budget". */
const WITHOUT = "without (?:changing|touching|removing|dropping|losing|clearing|resetting)";
/** People leave out the comma: "start over dont add peanuts". But "I don't add" and "please don't add" are one part. */
const MISSING_COMMA = new RegExp(String.raw`\b(?!(?:i|we|you|they|he|she|it|please|pls|and|but|so|or|if|why|just|also)\b)(\w+):? (?=(?:please |pls )?(?:dont|do not|never) (?:add|include|put|use)\b|${WITHOUT}\b)`, "g");

/** Begins like a question. "Can you…" and "do you have…" are polite requests, "do it" and "has to be" are orders. */
const ASKS = new RegExp(
  `^${OPENERS}(?:(?:is|are|am i|was|were|does|did|why|how|which|who|where|whats?|kya)\\b|when (?:will|would|is|are|does|do|did|can|could)\\b|` +
    `(?:can|could|would|should|may|might|has|had) (?:its?|this|that|these|those|they|he|she|the|my|our|your|there|delivery|any\\w*|\\d+)\\b|` +
    `will (?!you|take|pay|have|eat|go|order|be|need|want)\\w+|have you\\b|do you (?:think|know|mean)\\b|(?:do|have) (?:we|i|they|these|those|any\\w*)\\b|any (?:chance|way)\\b)`,
);
/** "Can you check if this has egg", "tell me how to raise my budget": the question comes after "if" or "how". */
const WANTS_TO_KNOW = /\b(?:check|confirm|verify|tell|show|explain|know|see|ask|find out|sure|wonder\w*|curious)\b.*?\b((?:if(?! possible)|whether|why|how|what|which)\b.*)/;
const ONLY_A_THOUGHT = /\b(?:what if|should (?:i|we)|would it)\b/;
/** A question that looks for food is a wish: "is there anything under 200?", "which pizza…", "does this place have…". */
const LOOKS_FOR_FOOD = /\b(?:theres?|have|has|got|serves?|sells?|offers?|makes?|available|find|about|any\w*|some\w*|koi|kuch|milega|milegi)\b/;
const ASKS_FOR_OPTIONS = /\b(?:which|who|where|whats?|anything|something|possible to (?:get|order|find|have|eat) (?!it\b|this\b|that\b))\b/;
/** Unless it is about one dish or this order: "is there chicken in this?", "does it have egg?". */
const ABOUT_ONE = /\b(?:its?|this|that|thats|these|those|them)\b(?! (?:place|restaurant|shop|menu|area|city|price|range|budget)\b)|\bin (?:the|my|your) (?!menu|area|city|price|range|budget)|\bany (?:chance|way)\b/;

const SAYS_NO = new RegExp(String.raw`\b(?:dont|do not|never|not|cant|cannot|wont|isnt|arent|doesnt(?! matter)|didnt|shouldnt|wouldnt|mat|nahi|nahin|no need|no reason|${WITHOUT}|too (?:long|late|slow|much|many|expensive))\b`);
/** "Don't add egg and fish" is one "don't", but "not spicy and in 30 minutes" is two things. */
const DONT = /\b(?:dont|do not|never|cant|cannot|mat)\b/;
/** "Don't add peanuts and start over" is two things, but "don't clear the cart and start over" is one "don't". */
const NO_TO_FOOD = /\b(?:add|include|put|use|want|like|need|serve|eat|have)\b(?! to\b)/;
const JUST_DONT = /^(?:(?:no|please|wait) )*(?:dont|do not|never)$/;
/** Takes back what was said before it: "increase my budget to 500, no don't". */
const TAKES_BACK = /^(?:(?:no|please|wait|sorry|actually) )*(?:dont|do not|never|never mind|nevermind|not now|forget it|leave it)$/;

/** Has a thought of its own, whatever stands before it: "I need…", "can you…", "45 minutes is fine". */
const OWN_THOUGHT = /^(?:(?:so|and|but|also|then|now|just) )*(?:i|im|id|ill|ive|we|my|our|want|need|can|could|would|will|may|lets?|please|pls)\b|\b(?:is|are|its) (?:fine|ok|okay)\b/;
const INSTRUCTION = new RegExp(
  `^${OPENERS}(?:add|order|get|give|bring|send|show|find|suggest|recommend|search|deliver|include|put|make|change|switch|swap|replace|remove|cancel|skip|clear|start|restart|reset|set|keep|limit|` +
    `increase|raise|reduce|lower|forget|drop|ignore|use|try|take|go|only|no|without|avoid|under|below|max|budget|total|new order)\\b`,
);

/** "No onions, get me eggs": the second part is not on the list of the first. */
export const beginsNewThought = (part: string) => OWN_THOUGHT.test(part) || INSTRUCTION.test(part);

function kindOf(clause: string, asked: boolean): Clause["kind"] {
  if (ONLY_A_THOUGHT.test(clause)) return "question";
  const wantsToKnow = clause.match(WANTS_TO_KNOW)?.[1];
  if (wantsToKnow || ASKS.test(clause) || (asked && /^(?:its?|itll|this|that|thats|they|you) /.test(clause))) {
    const question = wantsToKnow ?? clause;
    return ASKS_FOR_OPTIONS.test(question) || (LOOKS_FOR_FOOD.test(question) && !ABOUT_ONE.test(question)) ? "request" : "question";
  }
  return SAYS_NO.test(clause) ? "no" : "request";
}

/** Splits a message, already in `plain` spelling, into its parts. */
export function clausesOf(text: string): Clause[] {
  const all: Clause[] = [];
  for (const sentence of text.replace(MISSING_COMMA, "$1, ").match(/[^.!?;]+[.!?;]*/g) ?? []) {
    const pieces = sentence.replace(/[.!?;]+$/, "").split(JOINT); // part, joint, part, joint, part
    const parts: Clause[] = [];
    let joint = ". ";
    let cancelled = false; // "don't, under any circumstances, remove my budget"
    for (let i = 0; i < pieces.length; i += 2) {
      const part = pieces[i].trim();
      if (part) {
        const before = parts.at(-1);
        const asked = i === pieces.length - 1 && /\?[.!?;]*$/.test(sentence);
        const own = kindOf(part, asked);
        const ownThought = OWN_THOUGHT.test(part);
        const instruction = INSTRUCTION.test(part);
        const joined = /and|with|aur/.test(joint);
        // Does the question or the "don't" before this part cover it too?
        const covered = before?.kind === "question" || (before?.kind === "no" && DONT.test(before.text) && !(instruction && NO_TO_FOOD.test(before.text)));
        const continues = !!before && !ownThought && (instruction ? joined && covered : joined || before.kind === "question");
        const kind = own !== "request" ? own : cancelled && !ownThought ? "no" : continues && covered ? before.kind : "request";
        if (TAKES_BACK.test(part)) for (const c of [...all, ...parts]) if (c.kind === "request") c.kind = "no";
        cancelled ||= JUST_DONT.test(part);
        parts.push({ text: part, kind, joint, continues, asked });
        joint = "";
      }
      joint += pieces[i + 1] ?? "";
    }
    all.push(...parts);
  }
  return all;
}

const UNSURE = /\b(?:if|agar|maybe|perhaps|might|later|after|tomorrow|next time)\b|(?<!\bi )\b(?:says?|said|told)\b/;
const POLITE = new RegExp(`^${OPENERS}(?:can|could|will|would|may|shall) (?:you|i|we)\\b|\\b(?:please|pls)\\b`);

/** Clear enough to loosen a limit or to start over, now. "Remove my budget?", "maybe…", "if I raise it to 500" and "later" are not. */
export const isClearRequest = (c: Clause) => c.kind === "request" && !UNSURE.test(c.text) && (!c.asked || POLITE.test(c.text));

/** The message without its questions, for rules that read whole phrases. */
export const withoutQuestions = (text: string) => joined(clausesOf(text).filter((c) => c.kind !== "question"));

/** Only the questions, each with the parts that belong to it: "is this safe given my nut", " and dairy allergies". */
export function questionsOf(text: string): string[] {
  const questions: Clause[][] = [];
  let open = false;
  for (const c of clausesOf(text)) {
    if (open && c.continues && kindOf(c.text, c.asked) !== "question") questions.at(-1)!.push(c);
    else if ((open = c.kind === "question")) questions.push([c]);
  }
  return questions.map(joined);
}

const joined = (clauses: Clause[]) => clauses.map((c) => c.joint.replace(/,$/, ", ") + c.text).join("");
