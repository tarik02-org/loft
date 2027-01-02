import { agentName, answerIn, toAgentsOf, withoutAnswers } from "@loft/domain/replies";
import type * as Thread from "@loft/domain/Thread";
import { holdsUp } from "@loft/domain/WaitsFor";
import type { WaitsFor } from "@loft/domain/WaitsFor";

import * as RowId from "#/timeline/rowId.ts";
import { indexOfTurn } from "#/timeline/turnIndex.ts";

// What agents of other threads ask, with what this one answers them. It is told in one place, with the question.

/** What the agent told one that asked. */
export interface AgentAnswer {
  readonly id: string;
  /** By which the other agent goes in its text. */
  readonly name: string;
  readonly at: number;
  /** There may be only the beginning of it here. */
  readonly text: string;
  /** None while it is being written. */
  readonly item: Thread.ItemHead | undefined;
}

export interface Mail {
  /** Nothing where nobody can tell: the agent may have answered without saying to whom. */
  readonly state: "open" | "answered" | undefined;
  readonly answers: ReadonlyArray<AgentAnswer>;
}

/** What one answer tells an agent, by the position of the question. */
export interface Answering {
  readonly question: number;
  readonly name: string;
  readonly answer: Thread.ItemHead;
  /** It has nothing else, so it stands nowhere but there. */
  readonly isAll: boolean;
}

interface Asking {
  readonly turn: Thread.Turn;
  readonly questions: Array<number>;
  isAnswered: boolean;
}

interface Answers {
  readonly all: ReadonlyArray<Answering>;
  /** Who has asked in what is here. */
  readonly asked: ReadonlySet<string>;
}

const found = new WeakMap<ReadonlyArray<Thread.Turn>, Answers>();

/** Each answer belongs to the questions of its agent that came before it in one turn, and had none. */
export function answersIn(turns: ReadonlyArray<Thread.Turn>): Answers {
  const known = found.get(turns);
  if (known !== undefined) {
    return known;
  }

  const all: Array<Answering> = [];
  const asking = new Map<string, Asking>();
  for (const turn of turns) {
    for (const item of indexOfTurn(turn).mail) {
      const { content, position } = item;
      if (content._tag === "User" && content.by !== undefined) {
        const name = agentName(content.by.threadId);
        const before = asking.get(name);
        if (before?.turn === turn && !before.isAnswered) {
          before.questions.push(position);
        } else {
          asking.set(name, { turn, questions: [position], isAnswered: false });
        }
      } else if (content._tag === "Assistant") {
        const told = (toAgentsOf(content)?.names ?? []).filter((name) => asking.has(name));
        const isAll = leftOf(content, told) === undefined;
        for (const name of told) {
          const asked = asking.get(name);
          if (asked !== undefined) {
            asked.isAnswered = true;
            all.push(...asked.questions.map((question) => ({ question, name, answer: item, isAll })));
          }
        }
      }
    }
  }

  const answers = { all, asked: new Set(asking.keys()) };
  found.set(turns, answers);
  return answers;
}

/** The rows of the questions that an item answers. */
export const questionsOf = (turns: ReadonlyArray<Thread.Turn>, position: number): ReadonlyArray<string> =>
  answersIn(turns).all.flatMap(({ question, answer }) => (answer.position === position ? [RowId.item(question)] : []));

const isCutOff = ({ stopped, error }: Thread.AssistantItem): boolean => stopped === true || error !== null;

/** What is left of an answer for whoever reads the thread; nothing if it has no words for them. */
export function leftOf(
  content: Thread.AssistantItem,
  told: ReadonlyArray<string>,
): { readonly text: string; readonly told?: ReadonlyArray<string> } | undefined {
  const names = toAgentsOf(content);
  if (names === undefined || told.length === 0) {
    return { text: content.text };
  }
  if (names.isAll && names.names.every((name) => told.includes(name))) {
    return undefined;
  }
  // Of a long one the words may be in what is not here.
  return { text: withoutAnswers(content.text, told) || "…", told };
}

/** A question with what was answered, and with what is being written in the turn that goes on. */
export function mailOf(
  { content, position, createdAt }: Thread.ItemHead,
  answering: ReadonlyArray<Answering>,
  live: Thread.Live | undefined,
  at: number,
  waits: ReadonlyArray<WaitsFor>,
): Mail | undefined {
  if (content._tag !== "User" || content.by?.isAwaited !== true) {
    return undefined;
  }

  const name = agentName(content.by.threadId);
  const answers = answering.flatMap(({ question, answer, isAll }): ReadonlyArray<AgentAnswer> => {
    if (question !== position || answer.content._tag !== "Assistant") {
      return [];
    }
    const isCut = isCutOff(answer.content) || answer.parts.some(({ path }) => path === "/text");
    const text = answerIn(answer.content.text, name, { isWhole: !isCut });
    const id = RowId.part(RowId.item(answer.position), isAll ? "text" : "told");
    return [{ id, name, at: answer.createdAt, text, item: answer }];
  });
  const isAnswered = answers.some(
    ({ item }) =>
      item?.content._tag === "Assistant" &&
      (!isCutOff(item.content) || answerIn(item.content.text, name, { isCutOff: true }) !== ""),
  );
  // As the server holds the answer back for.
  const isOpen = live !== undefined || waits.some((one) => holdsUp(one, createdAt));
  const writing = live?.partial ? answerIn(live.partial.text, name, { isWhole: false }) : "";

  return {
    state: isAnswered ? "answered" : isOpen ? "open" : undefined,
    answers:
      writing === ""
        ? answers
        : [...answers, { id: RowId.part(RowId.LIVE, "told"), name, at, text: writing, item: undefined }],
  };
}
