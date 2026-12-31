import { withPlainMentions } from "@loft/domain/Mention";
import { CallId } from "@loft/domain/CallId";
import type { WordsPlace } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import type { Action } from "@loft/domain/Access";
import type { PassedOn, PersonsWord } from "@loft/plugin/server/Approvers";
import type { Origin } from "@loft/plugin/server/Origins";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import type { Exchanged } from "../history/History.ts";
import type { WantedExchanges } from "../history/ItemStore.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { cardWord, personsWords, wordsTo } from "./personsWords.ts";
import { Requests } from "./Requests.ts";
import type { OnCard } from "./RequestStore.ts";

/** Of what the person said in the work itself, the last things. */
const MOST_WORDS = 12;
/** Of what they had said before the call that something goes back to. */
const MOST_BEFORE = 3;
/** Of the messages that lead back from one thread, the last ones; and of the calls that they go back to, in all. */
const MOST_PASSED = 5;
const MOST_ORIGINS = 10;
/** Of what they have allowed by cards, the last ones. */
const MOST_ALLOWED = 6;
/** Threads that are not of the work itself. */
const MOST_THREADS = 5;
/** Of all that was said since the first of what this goes back to. */
const MOST_STEPS = 60;
const LONGEST_STEPS = 20_000;

/** Each from its beginning. */
const LONGEST_WORD = 4000;
const LONGEST_PASSED = 1000;
/** Of what the agent said before one, the end: that is where it asks. */
const LONGEST_BEFORE = 1000;

/** What was said on the way to what is done now. */
type Step = PersonsWord | PassedOn;
type Placed = Step & {
  /** In milliseconds since the epoch. */
  readonly at: number;
  /** The same for what is the same, wherever it was found. */
  readonly id: string;
  /** What the person has allowed with it, for that one time. */
  readonly allowed?: string;
  /** What they declined with what to do instead. */
  readonly corrected?: string;
  /** Where it stands, if it is the person's and not on a card. */
  readonly place?: WordsPlace;
};
type Call = Extract<Origin, { readonly _tag: "Call" }>;
/** A message of an agent, with the call that sent it. */
interface Passed {
  readonly step: Placed;
  readonly origin: Call;
  /**
   * Whether the person has written in its thread after it, before the call that this work comes from. A ceiling ends by that
   * too, so whoever is behind it has no hand in the work.
   */
  readonly isOver: Effect.Effect<boolean>;
}

export interface StepsBack {
  /** The oldest first. */
  readonly steps: ReadonlyArray<Step>;
  /**
   * Whether a yes to an action can go by one of them: only by the person's own word, and not by their leave to do
   * this very thing once before.
   */
  readonly canGoBy: (index: number, action: Action) => boolean;
  /** The same for a no to it. One with what to do instead is none to that, so it is only for the very thing it was said of. */
  readonly canRefuseBy: (index: number, action: Action) => boolean;
  /** Where one of them stands. */
  readonly placeOf: (index: number) => WordsPlace | undefined;
  /** Whether the person has said something since a time, in this work or before it was asked for elsewhere. */
  readonly hasSaidSince: (at: number) => boolean;
}

const TELLS = /^tell:(?<threadId>[0-9a-f-]{36}):(?<callId>.+)$/;

const cut = (step: Step): Step =>
  "passedOn" in step
    ? { passedOn: Excerpt.start(withPlainMentions(step.passedOn), LONGEST_PASSED), isLater: step.isLater }
    : {
        text: Excerpt.start(step.text, LONGEST_WORD),
        ...(step.answering === undefined
          ? {}
          : { answering: Excerpt.end(withPlainMentions(step.answering), LONGEST_BEFORE) }),
      };
const lengthOf = (step: Step): number =>
  "passedOn" in step ? step.passedOn.length : step.text.length + (step.answering?.length ?? 0);

const inOrder = (all: ReadonlyArray<Placed>): ReadonlyArray<Placed> =>
  [...new Map(all.map((one) => [one.id, one])).values()].toSorted((one, other) => one.at - other.at);

/**
 * The last of them, as many as fit. Nothing is left out between: a later no of the person must not be missing where an
 * earlier yes is there.
 */
export const fitting = (all: ReadonlyArray<Placed>): ReadonlyArray<Placed> => {
  const kept: Array<Placed> = [];
  let length = 0;
  for (const one of inOrder(all).toReversed()) {
    length += lengthOf(cut(one));
    if (kept.length === MOST_STEPS || length > LONGEST_STEPS) {
      break;
    }
    kept.unshift(one);
  }
  return kept;
};

/** The last of them, by the messages that they are in: one says something of each quotation in it. */
const lastOf = (all: ReadonlyArray<Placed>, most: number): ReadonlyArray<Placed> => {
  const messageOf = ({ place, id }: Placed) => (place === undefined ? id : `${place.threadId} ${place.position}`);
  const last = new Set([...new Set(all.map(messageOf).toReversed())].slice(0, most));
  return all.filter((one) => last.has(messageOf(one)));
};

/** Of the words of one look, where the first is; nothing if the look has found all that there are. */
const firstOf = (found: ReadonlyArray<Exchanged>, most: number) =>
  found.length < most ? undefined : found[0]?.said.position;

const nameOf = ({ kind, target, detail }: Action): string => JsonText.of([kind, target, detail]);
const cardStep = (card: OnCard): ReadonlyArray<Placed> => {
  const word = cardWord(card);
  const { action, answer, answeredAt: at } = card;
  const name = nameOf(action);
  const isCorrected = answer._tag === "Declined" && answer.note !== undefined;
  return word === undefined
    ? []
    : answer._tag === "Approved"
      ? [{ ...word, at, id: `allowed ${at} ${name}`, allowed: name }]
      : [{ ...word, at, id: `declined ${name}`, ...(isCorrected ? { corrected: name } : {}) }];
};

/**
 * Finds what the work of a thread goes back to: what the person said there, and in the threads that messages of agents and
 * reminders in it came from, with all that they have said since. `originOf` says it for messages of plugins.
 */
export const makeStepsBack = Effect.fn("makeStepsBack")(function* (
  originOf: (threadId: ThreadId, key: string | null) => Effect.Effect<Origin | undefined>,
) {
  const history = yield* History;
  const threads = yield* Threads;
  const ceilings = yield* Ceilings;
  const requests = yield* Requests;

  /** What the person says at one place. One that they had sent later counts from when they last said that it holds. */
  const wordsAt = Effect.fnUntraced(function* (
    threadId: ThreadId,
    { said: { content, position }, sentAt, key, after }: Exchanged,
    isWithBefore: boolean,
  ): Effect.fn.Return<ReadonlyArray<Placed>> {
    const id = `${threadId} ${position}`;
    if (content._tag === "User") {
      const words = personsWords(
        content,
        isWithBefore ? after.map((one) => (one.content._tag === "Assistant" ? one.content.text : "")) : undefined,
      );
      if (words.length === 0) {
        return [];
      }
      const place = { threadId, position };
      if (content.isPersons !== true) {
        return words.map((word, nth) => Object.assign({ at: sentAt, id: `${id} ${nth}`, place }, word));
      }
      const origin = yield* originOf(threadId, key);
      return origin?._tag === "Person"
        ? words.map((word) => Object.assign({ at: origin.at, id: `scheduled ${origin.at} ${word.text}`, place }, word))
        : [];
    }
    if (!("callId" in content)) {
      return [];
    }
    const { callId } = content;
    const asked = (yield* requests.ofThread(threadId)).filter((one) => one.threadId === threadId);
    return asked
      .filter((one) => one.callId === callId)
      .flatMap(wordsTo)
      .map((word, nth) =>
        Object.assign({ at: sentAt, id: `${id} ${nth}`, place: { threadId, position, callId } }, word),
      );
  });
  /** What the person has said in a thread. Elsewhere it goes without what an agent had said before that for others. */
  const wordsIn = Effect.fnUntraced(function* (id: ThreadId, wanted: WantedExchanges, isOfWork: boolean) {
    const found = yield* history.exchanges(id, wanted);
    const words = yield* Effect.forEach(found, (one) => wordsAt(id, one, isOfWork || !one.isAfterOthers));
    return { found, words: words.flat() };
  });

  /** The messages of agents in a thread that lead back from it. `leaves` is where the call is that the work comes from. */
  const passedIn = Effect.fnUntraced(function* (
    { id, parent, startedBy }: Pick<Thread, "id" | "parent" | "startedBy">,
    between: Pick<WantedExchanges, "after" | "before">,
    leaves: Effect.Effect<number | undefined>,
  ) {
    const found = yield* history.exchanges(id, { ...between, most: MOST_PASSED, isOfAgents: true });
    const passed = yield* Effect.forEach(
      found,
      Effect.fnUntraced(function* ({
        said: { content, position },
        sentAt,
        key,
      }): Effect.fn.Return<ReadonlyArray<Passed>> {
        if (content._tag !== "User") {
          return [];
        }
        const isLater = content.from === "automation";
        const { threadId, callId } = TELLS.exec(key ?? "")?.groups ?? {};
        const begunBy = parent ?? startedBy;
        const origin = isLater
          ? yield* originOf(id, key)
          : threadId !== undefined && callId !== undefined
            ? ({ _tag: "Call", threadId: ThreadId.make(threadId), callId: CallId.make(callId) } as const)
            : begunBy === null
              ? undefined
              : ({ _tag: "Call", threadId: begunBy.threadId, callId: begunBy.callId } as const);
        const isOver = Effect.gen(function* () {
          const call = yield* leaves;
          const before = call !== undefined && position < call ? call : undefined;
          // Answers to cards are among them, and what the person had scheduled: neither ends a ceiling.
          const since = yield* history.exchanges(id, { most: MOST_STEPS, after: position, before });
          return since.some(
            ({ said: { content: one } }) => one._tag === "User" && one.from === undefined && one.note === undefined,
          );
        });
        return origin?._tag === "Call"
          ? [{ step: { passedOn: content.text, isLater, at: sentAt, id: `${id} ${position}` }, origin, isOver }]
          : [];
      }),
    );
    return passed.flat();
  });

  /** Where a call was made, if the thread still shows it: one that was taken back leads nowhere. */
  const placeOf = Effect.fnUntraced(function* ({ threadId, callId }: Call) {
    const thread = yield* Effect.catchTag(threads.get(threadId), "NotFound", () => Effect.undefined);
    const position = thread === undefined ? undefined : yield* history.callAt(threadId, callId);
    // One of a script is within that of the script.
    const at =
      position === undefined
        ? undefined
        : yield* history.calledAt(threadId, CallId.make(callId.split("/", 1)[0] ?? callId));
    return thread === undefined || position === undefined || at === undefined ? undefined : { thread, position, at };
  });

  /**
   * Nothing if somebody else than the person has a hand in what it goes back to: then only they decide. What came of others
   * before the person's own word is left out, as no text of theirs is for an approver.
   */
  return Effect.fn("Approving.stepsBack")(function* (id: ThreadId): Effect.fn.Return<StepsBack | undefined> {
    const line = yield* Effect.orDie(threads.workFrom(id));
    const own: Array<Placed> = [];
    const waiting: Array<Passed> = [];
    /** Since when all that was said is needed. */
    const starts: Array<number> = [];
    for (const [nth, thread] of line.entries()) {
      const { found, words } = yield* wordsIn(thread.id, { most: MOST_WORDS }, true);
      const scheduled = words.filter((one) => one.id.startsWith("scheduled "));
      starts.push(...scheduled.map(({ at }) => at));
      own.push(...words.filter((one) => !scheduled.includes(one)));
      const begun = line[nth - 1];
      const callId = (begun?.parent ?? begun?.startedBy)?.callId;
      const leaves = callId === undefined ? Effect.undefined : history.callAt(thread.id, callId);
      waiting.push(...(yield* passedIn(thread, { after: firstOf(found, MOST_WORDS) }, leaves)));
    }

    const ofWork = new Set(line.map((thread) => thread.id));
    const others = new Set<ThreadId>();
    const followed = new Set<string>();
    const passed: Array<Placed> = [];
    /** When the person had said something there before the work was asked for. */
    const askedFor: Array<ReadonlyArray<number>> = [];
    for (let next = waiting.shift(); next !== undefined && followed.size < MOST_ORIGINS; next = waiting.shift()) {
      const { step, origin, isOver } = next;
      const name = `${origin.threadId} ${origin.callId}`;
      const isKnown = ofWork.has(origin.threadId) || others.has(origin.threadId);
      const place = isKnown || others.size < MOST_THREADS ? yield* placeOf(origin) : undefined;
      if (place === undefined) {
        continue;
      }
      if (!followed.has(name) && (yield* ceilings.of(origin)) !== undefined) {
        if (yield* isOver) {
          continue;
        }
        yield* Effect.logInfo("The approver is not asked: somebody else has a hand in what this goes back to", {
          threadId: id,
          through: origin.threadId,
          callId: origin.callId,
        });
        return undefined;
      }
      // What the agent that asks now had wanted of another one says nothing of what the person wants of it.
      if (origin.threadId !== id || ("passedOn" in step && step.isLater)) {
        passed.push(step);
      }
      if (followed.has(name)) {
        continue;
      }
      followed.add(name);
      if (!isKnown) {
        others.add(origin.threadId);
      }
      const { thread, position, at } = place;
      const { found, words } = yield* wordsIn(thread.id, { most: MOST_BEFORE, before: position }, isKnown);
      starts.push(...words.map((one) => one.at), ...(words.length === 0 ? [at] : []));
      askedFor.push(words.map((one) => one.at));
      waiting.push(
        ...(yield* passedIn(
          thread,
          { before: position, after: firstOf(found, MOST_BEFORE) },
          Effect.succeed(position),
        )),
      );
    }

    const since = starts.length === 0 ? undefined : Math.min(...starts);
    const all = [...ofWork, ...others];
    const declined = (yield* Effect.forEach([id, ...others], (one) => requests.declined(one))).flat().flatMap(cardStep);
    const last = lastOf(inOrder([...own, ...declined]), MOST_WORDS);
    const allowedSince = (time: number, most: number) =>
      Effect.map(requests.allowedOnce(all, time, most), (cards) => cards.flatMap(cardStep));
    const usual = [...last, ...(yield* allowedSince(last[0]?.at ?? 0, MOST_ALLOWED))];
    const said =
      since === undefined
        ? []
        : (yield* Effect.forEach(all, (one) =>
            Effect.map(wordsIn(one, { most: MOST_STEPS + 1, since }, ofWork.has(one)), ({ words }) => words),
          )).flat();
    const allowed = since === undefined ? [] : yield* allowedSince(since, MOST_STEPS);
    const window =
      since === undefined ? [] : fitting([...said, ...passed, ...declined, ...allowed].filter(({ at }) => at >= since));
    const steps = inOrder([...usual, ...window]);
    const canGoBy = (index: number, action: Action) => {
      const step = steps[index];
      return step !== undefined && !("passedOn" in step) && step.allowed !== nameOf(action);
    };
    return {
      steps: steps.map(cut),
      placeOf: (index) => steps[index]?.place,
      canGoBy,
      canRefuseBy: (index, action) =>
        canGoBy(index, action) && [undefined, nameOf(action)].includes(steps[index]?.corrected),
      hasSaidSince: (time) =>
        own.some(({ at }) => at > time) || askedFor.some((times) => times.some((at) => at > time)),
    };
  });
});
