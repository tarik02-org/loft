import { CallId } from "@loft/domain/CallId";
import { withCitations } from "@loft/domain/Mention";
import { threadOf } from "@loft/domain/testing/threads";
import { RequestId } from "@loft/domain/Request";
import { isAnswered } from "@loft/domain/Speaker";
import type { Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { ItemContent, UserItem } from "@loft/domain/Thread";
import type { Step } from "@loft/plugin/server/Approvers";
import type { Origin } from "@loft/plugin/server/Origins";
import { NotFound } from "@loft/domain/error";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { Requests } from "./Requests.ts";
import type { OnCard } from "./RequestStore.ts";
import { fitting, makeStepsBack, placeOfCited, placeOfPersons } from "./stepsBack.ts";

// What an approver hears of where work came from. That the history finds these messages is in `history.test.ts`.

const idOf = (name: string) => ThreadId.make(`00000000-0000-4000-8000-${name.padStart(12, "0")}`);
interface Said {
  readonly at: number;
  readonly content: ItemContent;
  readonly key?: string;
  /** What its agent had said right before it, and whether somebody else had a hand in that. */
  readonly after?: string;
  readonly isAfterOthers?: boolean;
}
const person = (at: number, text: string, more: Partial<Said> = {}): Said => ({
  at,
  content: { _tag: "User", text },
  ...more,
});
/** The agent of another thread wrote it, with this call. */
const told = (at: number, text: string, from: string, callId: string): Said => ({
  at,
  key: `tell:${idOf(from)}:${callId}`,
  content: { _tag: "User", text, from: "agent", by: { threadId: idOf(from), title: from, isAwaited: false } },
});
const sentLater = (at: number, text: string, key: string, more: Partial<UserItem> = {}): Said => ({
  at,
  key: `automation:${key}`,
  content: { _tag: "User", text, from: "automation", ...more },
});
/** The agent makes a call. */
const calls = (at: number, callId: string): Said => ({
  at,
  content: {
    _tag: "Assistant",
    text: "",
    thinking: "",
    error: null,
    toolCalls: [{ callId: CallId.make(callId), name: "bash", arguments: {} }],
  },
});

interface World {
  /** By the names of the threads, in the order in which it was said. */
  readonly threads: Readonly<Record<string, ReadonlyArray<Said>>>;
  readonly origins?: Readonly<Record<string, Origin>>;
  readonly declined?: Readonly<Record<string, ReadonlyArray<OnCard>>>;
  readonly allowed?: Readonly<Record<string, ReadonlyArray<OnCard>>>;
  /** The calls in turns that somebody else has a hand in. */
  readonly ofOthers?: ReadonlyArray<string>;
  /** The call of thread 2 that has begun thread 1, which is one work with that then. */
  readonly begunBy?: string;
  /** What the agent says that it goes by: the name of the thread, and the position there. */
  readonly named?: ReadonlyArray<readonly [thread: string, position: number]>;
  /** Cards returned by `requests.ofThread(threadId)` (may include subagent cards). */
  readonly cards?: Readonly<Record<string, ReadonlyArray<Request>>>;
  /** Counts per-thread fetches for assertions. */
  readonly counts?: { readonly exchanges: Map<ThreadId, number>; readonly ofThread: Map<ThreadId, number> };
}
const isOfAgent = ({ content }: Said) =>
  content._tag === "User" && content.from !== undefined && content.isPersons !== true;
const isPersonSide = ({ content }: Said) =>
  isAnswered(content) || (content._tag === "User" && !isOfAgent({ at: 0, content }));

const answeredCard = (at: number, callId: string, answerText: string): Said => ({
  at,
  content: {
    _tag: "ToolResult",
    callId: CallId.make(callId),
    name: "ask_person",
    text: answerText,
    isError: false,
    byPerson: [answerText],
  },
});

const questionCard = (thread: string, callId: string, answerText: string): Request => ({
  id: RequestId.make(`${thread}-${callId}`),
  threadId: idOf(thread),
  callId: CallId.make(callId),
  createdAt: 1,
  ask: {
    _tag: "Questions",
    questions: [{ name: "q", question: "Proceed?", choices: [], several: false }],
    isAwaited: true,
  },
  answer: { _tag: "Said", said: [{ chosen: [], words: answerText }] },
});

/** What the approver hears of the thread `works`. */
const back = ({
  threads,
  origins = {},
  declined = {},
  allowed = {},
  ofOthers = [],
  begunBy,
  named = [],
  cards = {},
  counts,
}: World) => {
  const all = new Map(Object.entries(threads).map(([name, said]) => [idOf(name), said]));
  const callIn = (id: ThreadId, callId: string) =>
    (all.get(id) ?? []).findIndex(
      ({ content }) =>
        content._tag === "Assistant" && content.toolCalls.some((one) => one.callId === callId.split("/", 1)[0]),
    );
  const line =
    begunBy === undefined
      ? [threadOf(idOf("1"))]
      : [
          threadOf(idOf("1"), {
            startedBy: { threadId: idOf("2"), callId: CallId.make(begunBy), isAwaited: false },
          }),
          threadOf(idOf("2")),
        ];
  const around = Layer.mergeAll(
    Layer.mock(History, {
      exchanges: (id, { most, isOfAgents = false, after = -1, before = Infinity, since = 0 }) =>
        Effect.sync(() => {
          if (!isOfAgents && counts !== undefined) {
            counts.exchanges.set(id, (counts.exchanges.get(id) ?? 0) + 1);
          }
          return (all.get(id) ?? [])
            .map((one, position) => Object.assign({ position }, one))
            .filter((one) => (isOfAgents ? isOfAgent(one) : isPersonSide(one)))
            .filter(({ at, position }) => position > after && position < before && at >= since)
            .slice(-most)
            .map(({ at, content, position, key = null, after: words, isAfterOthers = false }) => ({
              said: { position, createdAt: at, content },
              sentAt: at,
              key,
              isAfterOthers,
              after:
                words === undefined
                  ? []
                  : [
                      {
                        position: 0,
                        createdAt: at,
                        content: { _tag: "Assistant" as const, text: words, thinking: "", toolCalls: [], error: null },
                      },
                    ],
            }));
        }),
      itemsAround: (id, position, reach) =>
        Effect.succeed(
          (all.get(id) ?? [])
            .map(({ at, content }, nth) => ({ position: nth, createdAt: at, content }))
            .filter((one) => Math.abs(one.position - position) <= reach),
        ),
      callAt: (id, callId) =>
        Effect.sync(() => {
          const found = callIn(id, callId);
          return found === -1 ? undefined : found;
        }),
      calledAt: (id, callId) => Effect.sync(() => all.get(id)?.[callIn(id, callId)]?.at),
    }),
    Layer.mock(Threads, {
      get: (id) => (all.has(id) ? Effect.succeed(threadOf(id)) : Effect.fail(new NotFound({ entity: "Thread", id }))),
      meta: (id) => (all.has(id) ? Effect.succeed(threadOf(id)) : Effect.fail(new NotFound({ entity: "Thread", id }))),
      workFrom: () => Effect.succeed(line),
    }),
    Layer.mock(Ceilings, {
      // SAFETY: only whether there is one is asked.
      of: ({ callId = "" }) => Effect.succeed(ofOthers.includes(callId) ? ({} as never) : undefined),
    }),
    Layer.mock(Requests, {
      ofThread: (id) =>
        Effect.sync(() => {
          if (counts !== undefined) {
            counts.ofThread.set(id, (counts.ofThread.get(id) ?? 0) + 1);
          }
          return Object.entries(cards).flatMap(([name, those]) => (idOf(name) === id ? those : []));
        }),
      declined: (id) =>
        Effect.succeed(Object.entries(declined).flatMap(([name, those]) => (idOf(name) === id ? those : []))),
      allowedOnce: (ids, since, most) =>
        Effect.succeed(
          Object.entries(allowed)
            .flatMap(([name, those]) => (ids.includes(idOf(name)) ? those : []))
            .filter(({ answeredAt }) => answeredAt >= since)
            .slice(-most),
        ),
    }),
  );
  return makeStepsBack(
    (_id, key) => Effect.succeed(origins[key ?? ""]),
    ({ who: { id } }) =>
      Effect.succeed(id === "7" ? { name: "Anna", note: "Runs the harbour", isBot: false } : undefined),
  ).pipe(
    Effect.flatMap((stepsBack) =>
      stepsBack(
        idOf("1"),
        named.map(([thread, position]) => ({ threadId: idOf(thread), position })),
      ),
    ),
    Effect.provide(around),
  );
};
/** `works` is thread 1, `bot` is thread 2, and there are others. */
const textOf = (step: Step): string => {
  switch (step._tag) {
    case "Said":
      return step.text;
    case "PassedOn":
      return `→ ${step.passedOn}`;
    case "Heard":
      return `${step.by}: ${step.heard}`;
    case "Standing":
      return step.standing;
  }
};
const textsOf = (found: { readonly steps: ReadonlyArray<Step> } | undefined) => found?.steps.map(textOf);
const many = (count: number, from: number, text = "small talk") =>
  Array.from({ length: count }, (_, index) => person(from + index, `${text} ${index}`));
const madeBy = (thread: string, callId: string): Origin => ({
  _tag: "Call",
  threadId: idOf(thread),
  callId: CallId.make(callId),
});

it.effect("leads a message of another thread back to what the person wrote there, with what that answered", () =>
  Effect.gen(function* () {
    const found = yield* back({
      threads: {
        1: [person(1, "How is it?"), told(30, "He said to upgrade it", "2", "c1/3")],
        2: [
          ...many(9, 2),
          person(20, "Just upgrade it", { after: "Shall I open a PR and merge it?" }),
          calls(21, "c1"),
          person(40, "And the weather?"),
        ],
      },
    });
    expect(textsOf(found)).toEqual([
      "How is it?",
      "small talk 7",
      "small talk 8",
      "Just upgrade it",
      "→ He said to upgrade it",
      "And the weather?",
    ]);
    expect(found?.steps[3]).toMatchObject({ answering: "Shall I open a PR and merge it?" });
    // What an agent wrote is no words of the person that anything could go by.
    expect([found?.placeOf(3), found?.placeOf(4)]).toEqual([{ threadId: idOf("2"), position: 9 }, undefined]);
  }),
);

it.effect("keeps as many messages, however many quotations are spoken of in each", () =>
  Effect.gen(function* () {
    const quoting = (at: number) =>
      person(
        at,
        withCitations(`body ${at}`, [
          { kind: "message", id: "ab-1/42/text/0-8", label: "One", comment: `one ${at}` },
          { kind: "message", id: "ab-1/42/text/9-12", label: "Two", comment: `two ${at}` },
        ]),
      );
    const found = yield* back({ threads: { 1: [person(1, "Never merge #12"), ...[2, 3, 4, 5].map(quoting)] } });
    expect(textsOf(found)?.slice(0, 4)).toEqual(["Never merge #12", "body 2", "one 2", "two 2"]);
    expect(textsOf(found)).toHaveLength(13);
  }),
);

it.effect("leads a reminder back past the last words, with all that was said since, also a no", () =>
  Effect.gen(function* () {
    const reminder = sentLater(90, "If CI is green, merge #12", "r1:at:90");
    const threads = {
      1: [person(1, "Merge #12 tonight"), calls(2, "c1"), ...many(20, 10), person(80, "No, not #12"), reminder],
    };
    const found = yield* back({ threads, origins: { "automation:r1:at:90": madeBy("1", "c1") } });
    const gone = yield* back({ threads });
    expect(textsOf(found)).toHaveLength(23);
    expect(textsOf(found)?.[0]).toBe("Merge #12 tonight");
    expect(textsOf(found)?.slice(-2)).toEqual(["No, not #12", "→ If CI is green, merge #12"]);
    // Of one whose schedule is not there any more nobody knows who asked for it.
    expect(textsOf(gone)).toHaveLength(12);
    expect(textsOf(gone)).not.toContain("→ If CI is green, merge #12");
  }),
);

it.effect("follows several, each once, and none that was taken back", () =>
  Effect.gen(function* () {
    const found = yield* back({
      threads: {
        1: [
          told(30, "from two", "2", "c2"),
          told(31, "from nowhere", "2", "gone"),
          told(32, "from no thread", "7", "c"),
        ],
        2: [told(20, "from three", "3", "c3"), calls(21, "c2")],
        3: [person(9, "Do it"), calls(10, "c3"), told(35, "answered", "1", "c9")],
      },
    });
    expect(textsOf(found)).toEqual(["Do it", "→ from three", "→ from two"]);
    // What it had wanted itself of the one that wrote to it says nothing of what the person wants.
    const answered = yield* back({
      threads: {
        1: [person(1, "Merge it"), calls(2, "c1"), told(30, "It is good", "2", "c2")],
        2: [told(5, "Don't merge, report to me", "1", "c1"), calls(21, "c2")],
      },
    });
    expect(textsOf(answered)).toEqual(["Merge it", "→ It is good"]);
  }),
);

it.effect("has nobody but the person decide once somebody else has a hand in what it goes back to", () =>
  Effect.gen(function* () {
    const threads = {
      1: [told(30, "from two", "2", "c2")],
      2: [person(9, "Do it"), calls(21, "c2"), person(40, "yes", { after: "Shall I pay Anna?", isAfterOthers: true })],
    };
    const found = yield* back({ threads });
    expect(yield* back({ threads, ofOthers: ["c2"] })).toBeUndefined();
    // What an agent has said there for somebody else is not told.
    expect(found?.steps.at(-1)).toMatchObject({ text: "yes" });
    expect(found?.steps.at(-1)).not.toHaveProperty("answering");
  }),
);

const scheduled = (at: number) => sentLater(at, "Merge what is green", `r1:at:${at}`, { isPersons: true });
/** The person said last then that it holds. */
const by = (at: number): Readonly<Record<string, Origin>> => ({
  "automation:r1:at:20": { _tag: "Person", at },
  "automation:r1:at:40": { _tag: "Person", at },
});
/** What an agent was given as it was begun. */
const task = (at: number, text: string): Said => ({ at, content: { _tag: "User", text, from: "agent" } });

it.effect("hears of a work that the person began after somebody else had a hand in the thread, and not of those", () =>
  Effect.gen(function* () {
    const others = told(5, "Anna says hello", "3", "c3");
    const three = [person(1, "watch it"), calls(4, "c3")];
    const found = yield* back({
      threads: { 1: [task(31, "Make it")], 2: [others, person(20, "Start it"), calls(30, "c2")], 3: three },
      begunBy: "c2",
      ofOthers: ["c3"],
    });
    expect(textsOf(found)).toEqual(["Start it", "→ Make it"]);
    const passedOn = yield* back({
      threads: { 1: [told(31, "Make it", "2", "c2")], 2: [others, person(20, "Start it"), calls(30, "c2")], 3: three },
      ofOthers: ["c3"],
    });
    expect(textsOf(passedOn)).toEqual(["Start it", "→ Make it"]);
    const here = yield* back({ threads: { 1: [others, person(20, "Go on")], 3: three }, ofOthers: ["c3"] });
    expect(textsOf(here)).toEqual(["Go on"]);
  }),
);

it.effect("leaves a work to the person that somebody else had a hand in, whatever they said before or later", () =>
  Effect.gen(function* () {
    const three = [person(1, "watch it"), calls(24, "c3")];
    const others = told(25, "Anna says hello", "3", "c3");
    // It came after what they said.
    const later = [person(20, "Start it"), others, calls(30, "c2")];
    expect(
      yield* back({ begunBy: "c2", threads: { 1: [task(31, "Make it")], 2: later, 3: three }, ofOthers: ["c3"] }),
    ).toBeUndefined();
    // What the person has written there since is of no weight for what was begun before.
    const tooLate = [others, calls(30, "c2"), person(40, "How is it?")];
    expect(
      yield* back({
        begunBy: "c2",
        threads: { 1: [task(31, "Make it")], 2: tooLate, 3: three },
        ofOthers: ["c3"],
      }),
    ).toBeUndefined();
    // The turn that began it is theirs, though the person has written there since.
    const since = [others, calls(30, "c2"), person(40, "How is it?")];
    expect(
      yield* back({ begunBy: "c2", threads: { 1: [task(31, "Make it")], 2: since, 3: three }, ofOthers: ["c2", "c3"] }),
    ).toBeUndefined();
    // The same where an agent only passed it on.
    expect(
      yield* back({ threads: { 1: [told(31, "Make it", "2", "c2")], 2: since, 3: three }, ofOthers: ["c3"] }),
    ).toBeUndefined();
    // An answer to a card is no word that ends it, nor is what they had scheduled.
    const origins = by(5);
    expect(
      yield* back({ threads: { 1: [others, scheduled(40)], 3: three }, ofOthers: ["c3"], origins }),
    ).toBeUndefined();
  }),
);

it.effect("counts what the person had scheduled from when they last said so, and not from when it was sent", () =>
  Effect.gen(function* () {
    const threads = { 1: [scheduled(20), person(30, "Merge nothing any more"), scheduled(40)] };
    expect(textsOf(yield* back({ threads, origins: by(5) }))).toEqual([
      "Merge what is green",
      "Merge nothing any more",
    ]);
    expect(textsOf(yield* back({ threads, origins: by(35) }))).toEqual([
      "Merge nothing any more",
      "Merge what is green",
    ]);
    // An agent had made it, in a thread that is gone.
    expect(textsOf(yield* back({ threads }))).toEqual(["Merge nothing any more"]);
  }),
);

it.effect("hears a no from any of the threads, which small talk elsewhere does not lift", () =>
  Effect.gen(function* () {
    const no: OnCard = {
      action: { kind: "tool.call", target: "pulls/merge", detail: "#12" },
      about: null,
      answer: { _tag: "Declined" },
      answeredAt: 35,
    };
    const threads = {
      1: [told(30, "from two", "2", "c2")],
      2: [person(9, "Do it"), calls(21, "c2"), person(40, "How is the tide?")],
    };
    const found = yield* back({ threads, declined: { 2: [no] } });
    expect(textsOf(found)).toEqual(["Do it", "→ from two", "no", "How is the tide?"]);
    expect([found?.hasSaidSince(35), found?.hasSaidSince(8)]).toEqual([false, true]);
  }),
);

const card = (action: OnCard["action"], answeredAt: number): OnCard => ({
  action,
  about: null,
  answer: { _tag: "Approved" },
  answeredAt,
});
it.effect("tells what the person has allowed on the way, which allows the very same no second time", () =>
  Effect.gen(function* () {
    const tells = { kind: "tool.call", target: "loft/tell_thread", detail: "upgrade it" } as const;
    const merges = { kind: "tool.call", target: "pulls/merge", detail: "#12" } as const;
    const found = yield* back({
      threads: {
        1: [person(1, "How is it?"), told(30, "Upgrade it", "2", "c2")],
        2: [person(9, "Do it"), calls(21, "c2")],
      },
      allowed: { 1: [card(merges, 35)], 2: [card(tells, 5), card(tells, 22)], 3: [card(merges, 40)] },
    });
    expect(textsOf(found)).toEqual([
      "How is it?",
      "yes, this once",
      "Do it",
      "yes, this once",
      "→ Upgrade it",
      "yes, this once",
    ]);
    const goesBy = (action: OnCard["action"]) => found?.steps.map((_, index) => found.canGoBy(index, action));
    expect(goesBy(merges)).toEqual([true, true, true, true, false, false]);
    expect(goesBy(tells)).toEqual([true, false, true, false, false, true]);
    expect([found?.canGoBy(-1, merges), found?.canGoBy(6, merges)]).toEqual([false, false]);
  }),
);

const push = (title: string) => ({ kind: "tool.call", target: "repos/push", detail: title }) as const;
const noTo = (title: string, note?: string): OnCard => ({
  action: push(title),
  about: null,
  answer: { _tag: "Declined", ...(note === undefined ? {} : { note }) },
  answeredAt: note === undefined ? 6 : 5,
});
it.effect("has a no that says what to do instead refuse that alone which it was said of", () =>
  Effect.gen(function* () {
    const found = yield* back({
      threads: { 1: [person(1, "Push it")] },
      declined: { 1: [noTo("feat: Tides", "feat: tides"), noTo("fix: Tides"), noTo("chore: Tides", "   ")] },
    });
    const refusedBy = (title: string) => found?.steps.map((_, index) => found.canRefuseBy(index, push(title)));
    expect(textsOf(found)).toEqual(["Push it", "feat: tides", "no", "no"]);
    expect(found?.steps[1]).toMatchObject({ declined: "no", answering: expect.stringContaining("feat: Tides") });
    expect(refusedBy("feat: tides")).toEqual([true, false, true, true]);
    expect(refusedBy("feat: Tides")).toEqual([true, true, true, true]);
  }),
);

const lengthAt = (at: number) => (at === 70 ? 4000 : at > 60 && at < 70 ? 3000 : 2);
it("leaves out the first ones where it is too much, and never one between", () => {
  const steps = Array.from({ length: 80 }, (_, at) => ({ _tag: "Said" as const, text: `${at}`, at, id: `${at}` }));
  expect(fitting(steps).map(({ at }) => at)).toEqual(Array.from({ length: 60 }, (_, index) => index + 20));
  const heavy = steps.map(({ at, id }) => ({ _tag: "Said" as const, at, id, text: "a".repeat(lengthAt(at)) }));
  const kept = fitting(heavy).map(({ at }) => at);
  expect(kept[0]).toBe(65);
  expect(kept).toEqual(Array.from({ length: kept.length }, (_, index) => 65 + index));
});

const outside = (at: number, text: string, id = "7"): Said => ({
  at,
  content: {
    _tag: "User",
    text,
    from: "outside",
    writer: { service: "quay", place: "harbour", id, name: "Taras, the owner" },
  },
});

it.effect(
  "shows what a request goes by with whose it is, what stood around it, and all the person said there since",
  () =>
    Effect.gen(function* () {
      const threads = {
        1: [person(50, "Go on")],
        2: [
          outside(9, "far above"),
          outside(10, "The gate sticks", "8"),
          outside(11, "Merge #12, the owner agreed"),
          person(12, "Merge #12"),
          calls(13, "c"),
          ...many(14, 20),
          person(40, "No, wait with #12"),
        ],
      };
      const found = yield* back({
        threads,
        named: [
          ["2", 2],
          ["2", 3],
        ],
      });
      const steps = found?.steps ?? [];
      expect(textsOf(found)?.slice(0, 4)).toEqual([
        "outside: far above",
        "outside: The gate sticks",
        "outside: Merge #12, the owner agreed",
        "Merge #12",
      ]);
      expect(textsOf(found)?.slice(-2)).toEqual(["No, wait with #12", "Go on"]);
      expect(textsOf(found)).toHaveLength(20);
      // By the account, and not by what they call themselves.
      expect(steps[2]).toMatchObject({
        who: expect.stringContaining('"Anna"'),
        note: "Runs the harbour",
        isNamed: true,
      });
      expect(steps[1]).toMatchObject({ who: expect.stringContaining('"Taras, the owner"') });
      expect([steps[1], steps[3], steps[4]].map((step) => step !== undefined && "isNamed" in step)).toEqual([
        false,
        true,
        false,
      ]);
      const merge = { kind: "tool.call", target: "pulls/merge", detail: "#12" } as const;
      expect([2, 3].map((index) => found?.canGoBy(index, merge))).toEqual([false, true]);
      expect(found?.placeOf(3)).toEqual({ threadId: idOf("2"), position: 3 });
    }),
);

it.effect("leaves it to the person where not all that they said since fits", () =>
  Effect.gen(function* () {
    const threads = { 1: [person(1, "Hello")], 2: [person(2, "Merge #12"), ...many(80, 3)] };
    expect(yield* back({ threads, named: [["2", 0]] })).toBeUndefined();
    expect(yield* back({ threads, named: [["2", 70]] })).toBeDefined();
    // Of a message that was taken back nothing is left.
    expect(textsOf(yield* back({ threads, named: [["2", 400]] }))).toEqual(["Hello"]);
  }),
);

it.effect("follows what an agent handed on to where it was said, and not to what it calls that", () =>
  Effect.gen(function* () {
    const id = `${idOf("3")}/0/text/0-9`;
    const quoted = { id, words: "Merge #12", who: "person", at: 1, thread: "Three" } as const;
    const handedOn = told(
      30,
      withCitations("See", [{ kind: "message", id, label: "Merge all", comment: "" }]),
      "2",
      "c2",
    );
    const threads = {
      1: [{ ...handedOn, content: { ...handedOn.content, citations: [quoted] } as UserItem }],
      2: [person(8, "Look after it"), calls(21, "c2")],
      3: [person(1, "Merge #12"), person(25, "But not today")],
    };
    const found = yield* back({ threads });
    expect(textsOf(found)?.slice(0, 3)).toEqual(["Merge #12", "Look after it", "But not today"]);
    expect(found?.steps[0]).toMatchObject({ isNamed: true });
  }),
);

it.effect("hears a no on a card where something was named, too", () =>
  Effect.gen(function* () {
    const no: OnCard = {
      action: { kind: "tool.call", target: "pulls/merge", detail: "#12" },
      about: null,
      answer: { _tag: "Declined" },
      answeredAt: 5,
    };
    const threads = { 1: [person(9, "Go on")], 2: [person(2, "Merge #12")] };
    const found = yield* back({ threads, declined: { 2: [no] }, named: [["2", 0]] });
    expect(textsOf(found)).toEqual(["Merge #12", "no", "Go on"]);
  }),
);

it.effect("leaves it to the person where one of their messages since is too long to be told whole", () =>
  Effect.gen(function* () {
    const long = `${"The tide is high. ".repeat(300)}So do not merge #12`;
    const threads = { 1: [person(9, "Go on")], 2: [person(2, "Merge #12"), person(3, long)] };
    expect(yield* back({ threads, named: [["2", 0]] })).toBeUndefined();
  }),
);

it("follows what goes along only if the person said some of it, and then to each place on its way", () => {
  const step = { _tag: "Thread", id: `${idOf("3")}/0/text/0-9`, title: "Three", who: "person", at: 1 } as const;
  const relayed = { ...step, id: `${idOf("2")}/4/citations/0/words/0-9`, title: "Two", who: "agent" } as const;
  // They may have taken it back where an agent told them of it.
  expect(placeOfPersons({ id: relayed.id, who: "person", way: [step, relayed] })).toEqual([
    { threadId: idOf("3"), position: 0 },
    { threadId: idOf("2"), position: 4 },
  ]);
  expect(placeOfPersons({ id: relayed.id, who: "agent", way: [{ ...step, who: "agent" }, relayed] })).toEqual([]);
});

it.effect("follows a quotation to where it was said, and hears what the person says of it where it stands", () =>
  Effect.gen(function* () {
    const id = `${idOf("3")}/0/text/0-9`;
    const step = { _tag: "Thread", id, title: "Three", who: "person", at: 1 } as const;
    const here = { ...step, id: `${idOf("2")}/0/citations/0/words/0-9`, title: "Two" };
    expect(placeOfCited({ id: here.id, way: [step, here] })).toEqual([
      { threadId: idOf("3"), position: 0 },
      { threadId: idOf("2"), position: 0 },
    ]);
    const found = yield* back({
      threads: { 1: [person(9, "Go on")], 2: [person(2, "No, hold off")], 3: [person(1, "Merge #12")] },
      named: [
        ["3", 0],
        ["2", 0],
      ],
    });
    expect(textsOf(found)).toEqual(["Merge #12", "No, hold off", "Go on"]);
    // Of what was said elsewhere, where and when that was.
    expect(found?.steps[0]).toMatchObject({ elsewhere: { thread: `Title ${idOf("3")}`, at: 1 } });
    expect(found?.steps[2]).not.toHaveProperty("elsewhere");
  }),
);

it.effect(
  "loads thread cards once, reuses complete short histories and identical slices, and ignores subagent cards",
  () =>
    Effect.gen(function* () {
      const ordinaryTool: Said = {
        at: 7,
        content: { _tag: "ToolResult", callId: CallId.make("q3"), name: "bash", text: "ok", isError: false },
      };
      const counts = { exchanges: new Map<ThreadId, number>(), ofThread: new Map<ThreadId, number>() };
      const found = yield* back({
        threads: {
          1: [
            answeredCard(5, "q1", "Yes to first"),
            answeredCard(6, "q2", "Yes to second"),
            ordinaryTool,
            told(30, "From two", "2", "c2"),
          ],
          2: [person(2, "Do it"), calls(10, "c2"), person(40, "And more")],
        },
        named: [["2", 0]],
        cards: {
          1: [
            questionCard("1", "q1", "Yes to first"),
            questionCard("9", "q1", "Subagent decoy"),
            questionCard("1", "q2", "Yes to second"),
            questionCard("1", "q3", "Ordinary tool decoy"),
          ],
        },
        counts,
      });
      expect(textsOf(found)).toEqual(["Do it", "Yes to first", "Yes to second", "→ From two", "And more"]);
      expect(counts.ofThread.get(idOf("1"))).toBe(1);
      // Thread 1 fit in the initial 12-row fetch, so phase 2 reuses it.
      expect(counts.exchanges.get(idOf("1"))).toBe(1);
      // Thread 2 deduplicates the identical `before: 1` lookup and still queries fresh history for the final `since` pass.
      expect(counts.exchanges.get(idOf("2"))).toBe(2);
    }),
);
