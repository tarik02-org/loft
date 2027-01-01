import { withPlainMentions } from "@loft/domain/Mention";
import { inLine } from "@loft/domain/setOff";
import { CallId } from "@loft/domain/CallId";
import type { Citation } from "@loft/domain/Citation";
import { parseFragmentId } from "@loft/domain/Reference";
import type { WordsPlace } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { Item, Thread } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import { calledOf, placeOf as serviceOf } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import type { Action } from "@loft/domain/Access";
import type { Heard, PassedOn, PersonsWord } from "@loft/plugin/server/Approvers";
import type { Origin } from "@loft/plugin/server/Origins";
import type { Acquaintance } from "@loft/plugin/server/WhoIs";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Arr from "effect/Array";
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

/** Of what others said around something that a request goes by, on each side. Calls between are none of it. */
const MOST_AROUND = 3;
const REACH = 12;
/** Of the quotations that messages of agents brought along, the last ones. */
const MOST_BROUGHT = 5;

/** Each from its beginning. */
const LONGEST_WORD = 4000;
const LONGEST_PASSED = 1000;
const LONGEST_AROUND = 500;
/** Of what the agent said before one, the end: that is where it asks. */
const LONGEST_BEFORE = 1000;

/** What was said on the way to what is done now. */
type Step = PersonsWord | PassedOn | Heard;
type Placed = Step & {
  /** In milliseconds since the epoch. */
  readonly at: number;
  /** The same for what is the same, wherever it was found. */
  readonly id: string;
  /** What the person has allowed with it, for that one time. */
  readonly allowed?: string;
  /** The thread that it is from, if it is somebody else's. */
  readonly in?: ThreadId;
  /** What they declined with what to do instead. */
  readonly corrected?: string;
  /** Where it stands, if it is the person's and not on a card. */
  readonly place?: WordsPlace;
};
/** Where something was said that a request goes by. */
type Said = Pick<WordsPlace, "threadId" | "position">;
type Call = Extract<Origin, { readonly _tag: "Call" }>;
/** A message of an agent, with the call that sent it. */
interface Passed {
  readonly step: Placed;
  readonly origin: Call;
  /** What it quotes: its agent handed that on as it was said. */
  readonly brought: ReadonlyArray<Said>;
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

/** Where something was said that is quoted, and where it was quoted: the person may have said something of it there. */
export const placeOfCited = ({ id, way }: Pick<Citation, "id" | "way">): ReadonlyArray<Said> => {
  const places = [way?.[0]?.id ?? id, id].flatMap((one) => parseFragmentId(one) ?? []);
  return Arr.dedupe(places.map(({ threadId, position }) => ({ threadId, position })));
};
const keyOf = ({ threadId, position }: Said): string => `${threadId} ${position}`;

const cut = (step: Step): Step => {
  switch (step._tag) {
    case "PassedOn":
      return { ...step, passedOn: Excerpt.start(withPlainMentions(step.passedOn), LONGEST_PASSED) };
    case "Heard":
      return {
        ...step,
        heard: Excerpt.start(withPlainMentions(step.heard), step.isNamed === true ? LONGEST_WORD : LONGEST_AROUND),
      };
    case "Said": {
      const { text, answering, quoting } = step;
      return {
        ...step,
        text: Excerpt.start(text, LONGEST_WORD),
        ...(answering === undefined ? {} : { answering: Excerpt.end(withPlainMentions(answering), LONGEST_BEFORE) }),
        ...(quoting === undefined
          ? {}
          : { quoting: { ...quoting, heard: Excerpt.start(withPlainMentions(quoting.heard), LONGEST_BEFORE) } }),
      };
    }
  }
};
const lengthOf = (step: Step): number => {
  switch (step._tag) {
    case "PassedOn":
      return step.passedOn.length;
    case "Heard":
      return step.heard.length;
    case "Said":
      return step.text.length + (step.answering?.length ?? 0) + (step.quoting?.heard.length ?? 0);
  }
};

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

export const nameOf = ({ kind, target, detail }: Action): string => JsonText.of([kind, target, detail]);
const cardStep = (card: OnCard): ReadonlyArray<Placed> => {
  const word = cardWord(card);
  const { action, answer, answeredAt: at } = card;
  const name = nameOf(action);
  const isCorrected = answer._tag === "Declined" && answer.note !== undefined;
  return word === undefined
    ? []
    : answer._tag === "Approved"
      ? [{ _tag: "Said", ...word, at, id: `allowed ${at} ${name}`, allowed: name }]
      : [{ _tag: "Said", ...word, at, id: `declined ${name}`, ...(isCorrected ? { corrected: name } : {}) }];
};

/**
 * Finds what the work of a thread goes back to: what the person said there, and in the threads that messages of agents and
 * reminders in it came from, with all that they have said since. `originOf` says it for messages of plugins.
 */
export const makeStepsBack = Effect.fn("makeStepsBack")(function* (
  originOf: (threadId: ThreadId, key: string | null) => Effect.Effect<Origin | undefined>,
  whoIs: (account: { readonly who: Known; readonly projectId: ProjectId }) => Effect.Effect<Acquaintance | undefined>,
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
        return words.map((word, nth) =>
          Object.assign({ _tag: "Said" as const, at: sentAt, id: `${id} ${nth}`, place }, word),
        );
      }
      const origin = yield* originOf(threadId, key);
      return origin?._tag === "Person"
        ? words.map((word) =>
            Object.assign(
              { _tag: "Said" as const, at: origin.at, id: `scheduled ${origin.at} ${word.text}`, place },
              word,
            ),
          )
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
        Object.assign(
          { _tag: "Said" as const, at: sentAt, id: `${id} ${nth}`, place: { threadId, position, callId } },
          word,
        ),
      );
  });
  /** What the person has said in a thread. Elsewhere it goes without what an agent had said before that for others. */
  const wordsIn = Effect.fnUntraced(function* (id: ThreadId, wanted: WantedExchanges, isOfWork: boolean) {
    const found = yield* history.exchanges(id, wanted);
    const words = yield* Effect.forEach(found, (one) => wordsAt(id, one, isOfWork || !one.isAfterOthers));
    return { found, words: words.flat() };
  });

  /** What somebody else than the person said; nothing for what is the person's, which `wordsIn` has, or is no words. */
  const heardIn = Effect.fnUntraced(function* (
    { content, createdAt, position }: Item,
    threadId: ThreadId,
    projectId: ProjectId,
  ): Effect.fn.Return<ReadonlyArray<Placed & Heard>> {
    const said = { _tag: "Heard" as const, at: createdAt, id: `heard ${threadId} ${position}`, in: threadId };
    if (content._tag === "Assistant" || content._tag === "Report") {
      return content.text.trim() === "" ? [] : [{ ...said, heard: content.text, by: "agent" }];
    }
    if (content._tag !== "User" || content.from === undefined || content.isPersons === true || content.text === "") {
      return [];
    }
    const { from, text: heard, writer } = content;
    if (from !== "outside" || writer === undefined) {
      return [{ ...said, heard, by: from === "outside" ? "plugin" : from }];
    }
    const known = yield* whoIs({ who: writer, projectId });
    return [
      {
        ...said,
        heard,
        by: "plugin",
        who: `${inLine(known?.name ?? calledOf(writer))}, ID ${inLine(writer.id)} in ${writer.service}, ${inLine(serviceOf(writer))}${known?.isBot === true || writer.isBot === true ? ", a bot" : ""}`,
        ...(known === undefined || known.note === "" ? {} : { note: known.note }),
      },
    ];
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
          ? [
              {
                step: { _tag: "PassedOn", passedOn: content.text, isLater, at: sentAt, id: `${id} ${position}` },
                origin,
                brought: (content.citations ?? []).flatMap(placeOfCited),
                isOver,
              },
            ]
          : [];
      }),
    );
    return passed.flat();
  });

  /** Where a call was made, if the thread still shows it: one that was taken back leads nowhere. */
  const placeOf = Effect.fnUntraced(function* ({ threadId, callId }: Call) {
    const thread = yield* Effect.catchTag(threads.meta(threadId), "NotFound", () => Effect.undefined);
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
   * before the person's own word is left out. `named` is what the agent says that its request goes by. If not all that was
   * said since fits, only the person decides as well.
   */
  return Effect.fn("Approving.stepsBack")(function* (
    id: ThreadId,
    named: ReadonlyArray<Said> = [],
  ): Effect.fn.Return<StepsBack | undefined> {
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
    const elsewhere = new Set<ThreadId>();
    const followed = new Set<string>();
    const passed: Array<Placed> = [];
    /** When the person had said something there before the work was asked for. */
    const askedFor: Array<ReadonlyArray<number>> = [];
    const handedOn: Array<Said> = [];
    const titles = new Map<ThreadId, string>();
    for (let next = waiting.shift(); next !== undefined && followed.size < MOST_ORIGINS; next = waiting.shift()) {
      const { step, origin, isOver, brought } = next;
      const name = `${origin.threadId} ${origin.callId}`;
      const isKnown = ofWork.has(origin.threadId) || elsewhere.has(origin.threadId);
      const place = isKnown || elsewhere.size < MOST_THREADS ? yield* placeOf(origin) : undefined;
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
      if (origin.threadId !== id || (step._tag === "PassedOn" && step.isLater)) {
        passed.push(step);
      }
      handedOn.push(...brought);
      if (followed.has(name)) {
        continue;
      }
      followed.add(name);
      if (!isKnown) {
        elsewhere.add(origin.threadId);
      }
      const { thread, position, at } = place;
      titles.set(thread.id, thread.title);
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

    const heard: Array<Placed> = [];
    const pointedAt = new Map([...handedOn.slice(-MOST_BROUGHT), ...named].map((one) => [keyOf(one), one]));
    for (const place of pointedAt.values()) {
      const thread = yield* Effect.catchTag(threads.meta(place.threadId), "NotFound", () => Effect.undefined);
      const there = thread === undefined ? [] : yield* history.itemsAround(place.threadId, place.position, REACH);
      const item = there.find(({ position }) => position === place.position);
      // What was taken back since is nobody's word any more.
      if (thread === undefined || item === undefined) {
        continue;
      }
      titles.set(thread.id, thread.title);
      const said = (yield* Effect.forEach(there, (one) =>
        Effect.map(heardIn(one, thread.id, thread.projectId), (found) =>
          found.map((step) => ({ position: one.position, step })),
        ),
      )).flat();
      heard.push(
        ...said
          .filter(({ position }) => position < place.position)
          .slice(-MOST_AROUND)
          .map(({ step }) => step),
        ...said
          .filter(({ position }) => position >= place.position)
          .slice(0, MOST_AROUND + 1)
          .map(({ step }) => step),
      );
      const isOfWork = ofWork.has(thread.id);
      const { words } = yield* wordsIn(thread.id, { most: MOST_BEFORE, before: place.position + 1 }, isOfWork);
      starts.push(...words.map((one) => one.at), ...(words.length === 0 ? [item.createdAt] : []));
      askedFor.push(words.map((one) => one.at));
    }

    const since = starts.length === 0 ? undefined : Math.min(...starts);
    const all = [...new Set([...ofWork, ...elsewhere, ...[...pointedAt.values()].map(({ threadId }) => threadId)])];
    const declined = (yield* Effect.forEach([id, ...all.filter((one) => !ofWork.has(one))], (one) =>
      requests.declined(one),
    ))
      .flat()
      .flatMap(cardStep);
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
    const whole = inOrder([...said, ...passed, ...declined, ...allowed].filter(({ at }) => at >= (since ?? Infinity)));
    const window = fitting(whole);
    const isCut =
      window.length < whole.length || whole.some((one) => one._tag === "Said" && one.text.length > LONGEST_WORD);
    if (named.length > 0 && isCut) {
      yield* Effect.logInfo("The approver is not asked: too much was said since what the agent goes by", {
        threadId: id,
      });
      return undefined;
    }
    const isPointedAt = ({ id: its, place }: Placed) =>
      [...pointedAt.keys()].some((key) => its === `heard ${key}` || (place !== undefined && key === keyOf(place)));
    // What the agent had said right before a word of the person stands beside that already.
    const answered = new Set([...usual, ...window].map((step) => (step._tag === "Said" ? step.answering : undefined)));
    const others = heard.filter((step) => !(step._tag === "Heard" && answered.has(step.heard.trim())));
    const steps = inOrder([...usual, ...window, ...others]);
    /** Where and when it was said, if that was in another work: the same number there may be of something else. */
    const elsewhereOf = ({ place, in: from = place?.threadId, at }: Placed) => {
      const thread = from === undefined || ofWork.has(from) ? undefined : titles.get(from);
      return thread === undefined ? {} : { elsewhere: { thread, at } };
    };
    const canGoBy = (index: number, action: Action) => {
      const step = steps[index];
      return step !== undefined && step._tag === "Said" && step.allowed !== nameOf(action);
    };
    return {
      steps: steps.map((one) => {
        const { at: _at, id: _id, in: _in, place: _place, allowed: _allowed, corrected: _corrected, ...step } = one;
        const pointed = isPointedAt(one) ? { isNamed: true as const } : {};
        return cut(step._tag === "PassedOn" ? step : { ...step, ...pointed, ...elsewhereOf(one) });
      }),
      placeOf: (index) => steps[index]?.place,
      canGoBy,
      canRefuseBy: (index, action) =>
        canGoBy(index, action) && [undefined, nameOf(action)].includes(steps[index]?.corrected),
      hasSaidSince: (time) =>
        own.some(({ at }) => at > time) || askedFor.some((times) => times.some((at) => at > time)),
    };
  });
});
