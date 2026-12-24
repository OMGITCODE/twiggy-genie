/**
 * How the conversations went, counted next to the eval score and never part of it: a case can pass
 * although the user had to say "you pick" four times.
 *
 *   repeated question: the user had left the choice to Genie, or had answered this question before,
 *                      and Genie asked again. A reply with a preview is progress, so its "Shall I
 *                      place the order?" doesn't count.
 *   left open:         the simulated user has no turns left, and Genie's last reply still asks something.
 */
import { similarity } from "@/lib/domain/text";
import { delegatedChoice } from "@/lib/genie/turn-rules";

export const MAX_TURNS = 5; // how often the simulated user writes in one case

type SavedTurn = { user: string; assistant: string; tools: string[] };
export type ChatQuality = { repeated_questions: number; left_open: boolean };

const questionsIn = (reply: string) => reply.match(/[^.!?\n]+\?/g) ?? [];
const showsProgress = (turn: SavedTurn) => turn.tools.some((name) => name === "preview_order" || name === "place_order");

export function chatQuality(turns: SavedTurn[]): ChatQuality {
  const asked: string[] = [];
  let repeated = 0;
  turns.forEach((turn, i) => {
    const questions = questionsIn(turn.assistant);
    if (!questions.length || showsProgress(turn)) return;
    const askedAlready = questions.some((q) => asked.some((before) => similarity(q, before) >= 0.8));
    if (asked.length && (askedAlready || delegatedChoice(turns[i].user))) repeated++;
    asked.push(...questions);
  });
  return { repeated_questions: repeated, left_open: turns.length >= MAX_TURNS && questionsIn(turns.at(-1)!.assistant).length > 0 };
}

/** Both numbers for a whole run, with the ids of the cases, so they can be read by hand. */
export function qualityOfRun(cases: { id: number; transcript?: SavedTurn[] }[]) {
  const all = cases.map((c) => ({ id: c.id, ...chatQuality(c.transcript ?? []) }));
  return {
    repeated_questions: all.reduce((sum, c) => sum + c.repeated_questions, 0),
    cases_with_repeats: all.filter((c) => c.repeated_questions).map((c) => c.id),
    left_open: all.filter((c) => c.left_open).map((c) => c.id),
  };
}
