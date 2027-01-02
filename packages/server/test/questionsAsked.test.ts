import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type { Answer } from "@loft/domain/Request";
import type { OutcomeItem } from "@loft/domain/Thread";
import { ThreadId } from "@loft/domain/Thread";
import type { ToolOutput } from "@loft/engine/Tool";
import { CallStop } from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { Requests } from "../src/access/Requests.ts";
import { makeAskPerson } from "../src/agent/askPerson.ts";
import { makeImages } from "../src/environments/fileTools.ts";
import { UNDECODABLE_IMAGE_NOTE } from "../src/history/render/attachments.ts";
import { GoingCalls } from "../src/agent/GoingCalls.ts";
import { GoingCallsLive } from "../src/agent/GoingCallsLive.ts";
import { makeHeldCall } from "../src/agent/heldCall.ts";
import { Attachments } from "../src/files/Attachments.ts";
import type { KeptAttachment } from "../src/files/Attachments.ts";
import { renderMessage } from "../src/history/render/message.ts";
import { searchableIn } from "../src/history/searchable.ts";
import { textsOf } from "../src/references/texts.ts";
import { makeAccessHere } from "./support/kits/accessHere.ts";
import { nothingHandedOn } from "./support/nothingHandedOn.ts";
import { PIXEL } from "./support/plain.ts";

const DATABASE = {
  name: "Database",
  question: "Which database should it use?",
  choices: [
    { label: "PostgreSQL", means: "One more server to run", recommended: true },
    { label: "SQLite", means: "A file, for one server only" },
  ],
};
const NOTES = { name: "Notes", question: "What else should it know?" };
const ONE = { questions: [DATABASE] };
const ASIDE = { ...ONE, wait: false, otherwise: "I take PostgreSQL" };
const BOTH = { questions: [DATABASE, NOTES] };
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `N${index}`, question: `Question ${index}?` }));
const SKETCH = { id: AttachmentId.make("sketch"), name: "sketch.png", mimeType: "image/png", size: PIXEL.length };
const BROKEN_BYTES = new TextEncoder().encode("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x08\x00\x00\x00\x08");
const BROKEN = {
  id: AttachmentId.make("broken"),
  name: "broken.png",
  mimeType: "image/png",
  size: BROKEN_BYTES.length,
};

const choices = (...labels: ReadonlyArray<string>) => labels.map((label) => ({ label }));
const asMessage = (item: OutcomeItem) => renderMessage(item, { boundary: "b", paths: new Map() });
const held = (callId: string, input: unknown) =>
  makeHeldCall({ callId: CallId.make(callId), name: ASK_TOOL, input, isLeavable: true, since: 0, calls: () => [] });

/** An agent with the tool, and the person that it asks. Its call hears of an answer after `hearing`. */
const makeHere = Effect.fnUntraced(function* (hearing: Effect.Effect<void> = Effect.void) {
  const access = yield* makeAccessHere();
  const projectId = yield* access.project();
  const threadId = yield* access.thread(projectId);
  const kept: ReadonlyArray<KeptAttachment> = [
    { ...SKETCH, projectId, seenOn: null, isStored: true, link: null },
    { ...BROKEN, projectId, seenOn: null, isStored: true, link: null },
  ];
  const files = Layer.mock(Attachments, {
    claim: () => Effect.succeed([]),
    list: () => Effect.succeed(kept),
    open: (id) => Effect.succeed({ ...ByteSource.fromBytes(id === BROKEN.id ? BROKEN_BYTES : PIXEL), version: "1" }),
  });
  const requests = Context.get(access.context, Requests);
  const images = yield* makeImages();
  const tool = yield* makeAskPerson({ id: threadId, projectId }, images).pipe(
    Effect.provideService(Requests, {
      ...requests,
      askQuestions: (one) => Effect.tap(requests.askQuestions(one), () => hearing),
    }),
    Effect.provide(Layer.provideMerge(files, nothingHandedOn)),
    Effect.provideContext(access.context),
  );
  const call = (input: unknown) =>
    Effect.flatMap(access.call, (callId) =>
      tool.run(input, { callId, inScript: false, output: () => {}, resumes: () => false }),
    ).pipe(Effect.map((output): ToolOutput => (typeof output === "string" ? { text: output } : output)));
  return {
    ...access,
    tool,
    threadId,
    requests,
    call,
    /** What the agent hears once the person has answered so. */
    hears: Effect.fnUntraced(function* (input: unknown, answer: Answer) {
      const waiting = yield* Effect.forkChild(call(input), { startImmediately: true });
      const request = yield* Effect.fromNullishOr((yield* access.asked(threadId))[0]);
      yield* access.answer(request, answer);
      return { request, output: yield* Fiber.join(waiting) };
    }),
  };
});

it.effect("asks as the agent wants, and tells it what the person chose, wrote and sent with it", () =>
  Effect.gen(function* () {
    const { hears } = yield* makeHere();
    const said = [{ chosen: ["SQLite"] }, { chosen: [], words: "Keep it small" }];
    const { output, request } = yield* hears(
      { ...BOTH, layout: "list" },
      { _tag: "Said", said, attachments: [SKETCH] },
    );
    expect(request.ask).toEqual({
      _tag: "Questions",
      isAwaited: true,
      layout: "list",
      questions: [
        {
          name: "Database",
          question: DATABASE.question,
          several: false,
          choices: [
            { label: "PostgreSQL", means: "One more server to run", isPreferred: true },
            { label: "SQLite", means: "A file, for one server only" },
          ],
        },
        { ...NOTES, several: false, choices: [] },
      ],
    });
    expect(output.byPerson).toEqual(["Keep it small"]);
    for (const words of ['"Database": chose "SQLite"', '"Notes": wrote: Keep it small', "sketch.png"]) {
      expect(output.text).toContain(words);
    }
    expect(output.images).toEqual([{ mimeType: "image/png", bytes: PIXEL, isInText: true }]);
  }),
);

it.effect("falls back to a plain file attachment when a person answers with a corrupt image", () =>
  Effect.gen(function* () {
    const { hears } = yield* makeHere();
    const { output } = yield* hears(ONE, {
      _tag: "Said",
      said: [{ chosen: [], words: "See attached" }],
      attachments: [BROKEN],
    });
    expect(output.images).toBeUndefined();
    expect(output.text).toContain("/attachments/broken.png");
    expect(output.text).toContain(UNDECODABLE_IMAGE_NOTE);
  }),
);

it.effect("tells the agent to go on where the person leaves it to it, or does not answer", () =>
  Effect.gen(function* () {
    const { hears } = yield* makeHere();
    const words = Effect.fnUntraced(function* (input: unknown, answer: Answer) {
      const { text, byPerson } = (yield* hears(input, answer)).output;
      return { text, byPerson };
    });
    expect(yield* words(ONE, { _tag: "YouDecide" })).toEqual({
      text: "The person leaves this to you. Decide it, and say what you took.",
      byPerson: [],
    });
    expect((yield* words(ASIDE, { _tag: "YouDecide" })).text).toContain("Take what you think best");
    expect((yield* words(ONE, { _tag: "Declined" })).text).toContain("Do not ask it again");
    expect(yield* words(ONE, { _tag: "Declined", note: "Ask Kim" })).toEqual({
      text: expect.stringContaining("Ask Kim"),
      byPerson: ["Ask Kim"],
    });
  }),
);

it.effect("says which program has answered in the person's place, and takes nothing of it for their word", () =>
  Effect.gen(function* () {
    const { hears } = yield* makeHere();
    const access = "Watchtower";
    const said = [{ chosen: [], words: "A lamp and a keg" }];
    const { output } = yield* hears(ONE, { _tag: "Said", said, access });
    expect(output.text).toContain('The program "Watchtower", and not the person, answered.');
    expect(output.text).toContain("wrote: A lamp and a keg");
    expect(output).toMatchObject({ byAccess: access });
    expect(output).not.toHaveProperty("byPerson");
    const declined = yield* hears(ONE, { _tag: "Declined", access });
    expect(declined.output.text).toContain('The program "Watchtower", and not the person, does not want to answer');
  }),
);

it.effect("is over at its time, and wakes no agent for that which went on without it", () =>
  Effect.gen(function* () {
    const { asked, call, threadId } = yield* makeHere();
    const until = "1970-01-01T01:00:00.000Z";
    const waiting = yield* Effect.forkChild(call({ ...ONE, until }), { startImmediately: true });
    const aside = yield* Effect.forkChild(call({ ...ASIDE, until }), { startImmediately: true });
    expect((yield* asked(threadId, 2)).map(({ ask }) => ask)).toMatchObject([
      { isAwaited: true },
      { isAwaited: false, otherwise: "I take PostgreSQL" },
    ]);
    yield* TestClock.adjust("1 hour");
    const [first, second] = [yield* Fiber.join(waiting), yield* Fiber.join(aside)];
    expect(first.text).toBe(`Nobody answered until ${until}. Decide it yourself, and say what you took.`);
    expect([first.byPerson, first.isQuiet]).toEqual([undefined, undefined]);
    expect(second.text).toContain("Go on as you said: I take PostgreSQL");
    expect(second.isQuiet).toBe(true);
  }),
);

it.effect("comes to the answer all the same that was given just as it was stopped", () =>
  Effect.gen(function* () {
    const { answer, asked, call, requests, threadId } = yield* makeHere(Effect.never);
    const outputs: Array<ToolOutput> = [];
    const stopped = Effect.fnUntraced(function* (given?: Answer) {
      const waiting = yield* call(ONE).pipe(
        Effect.provideService(CallStop, { isByAgent: () => false, cameTo: (output) => void outputs.push(output) }),
        Effect.forkChild({ startImmediately: true }),
      );
      const [request] = yield* asked(threadId);
      if (given !== undefined) {
        yield* answer(request, given);
      }
      yield* Fiber.interrupt(waiting);
      return (yield* requests.ofThread(threadId)).find(({ id }) => id === request?.id)?.answer;
    });
    expect(yield* stopped()).toEqual({ _tag: "Withdrawn", by: "stop" });
    expect(outputs).toEqual([]);
    const said: Answer = { _tag: "Said", said: [{ chosen: ["SQLite"] }] };
    expect(yield* stopped(said)).toEqual(said);
    expect(outputs).toMatchObject([{ text: expect.stringContaining('chose "SQLite"') }]);
  }),
);

it.effect("asks nothing that cannot be answered, and says at once what is wrong", () =>
  Effect.gen(function* () {
    const { asked, call, threadId, tool } = yield* makeHere();
    const labels = Array.from({ length: 9 }, (_, index) => `Choice ${index}`);
    const wrong: ReadonlyArray<readonly [object, string]> = [
      [{ questions: [] }, "one to 20 questions"],
      [{ questions: many(21) }, "one to 20 questions"],
      [{ questions: [NOTES, NOTES] }, "the same name"],
      [{ questions: [{ ...DATABASE, choices: choices("Only") }] }, "needs two to 8 choices"],
      [{ questions: [{ ...DATABASE, choices: choices(...labels) }] }, "needs two to 8 choices"],
      [{ questions: [{ ...DATABASE, choices: choices("Same", "Same") }] }, "two choices with the same label"],
      [
        {
          questions: [
            {
              ...DATABASE,
              choices: [
                { label: "One", recommended: true },
                { label: "Other", recommended: true },
              ],
            },
          ],
        },
        "more than one choice that you would take",
      ],
      [{ ...ONE, wait: false }, "Say in `otherwise`"],
      [{ ...ONE, until: "soon" }, "`until` is not a time"],
    ];
    for (const [input, why] of wrong) {
      expect((yield* Effect.flip(call(input))).message).toContain(why);
      // The agent waits for this, though it said that it would not.
      expect(tool.inBackground?.({ ...input, wait: false })).toBe(false);
    }
    expect(yield* asked(threadId, 0)).toEqual([]);
    expect([tool.inBackground?.(ASIDE), tool.inBackground?.(ONE)]).toEqual([true, false]);
    const waiting = yield* Effect.forkChild(call({ questions: many(20) }), { startImmediately: true });
    expect(yield* asked(threadId)).toMatchObject([{ ask: { questions: many(20) } }]);
    yield* Fiber.interrupt(waiting);
  }),
);

it("has the word of a person be theirs wherever it is read", () => {
  const outcome: OutcomeItem = {
    _tag: "Outcome",
    callId: CallId.make("c"),
    call: "call-1",
    name: ASK_TOOL,
    state: "done",
    text: "Notes: wrote: Keep it small",
    byPerson: ["Keep it small"],
  };
  const { byPerson: _byPerson, ...ofCall } = outcome;
  expect(asMessage(outcome)).toContain("their word");
  expect(asMessage(outcome)).not.toContain("is data");
  expect(asMessage(ofCall)).toContain("is data");
  expect(asMessage({ ...ofCall, byAccess: "Watchtower" })).toContain("it is not their word");
  expect(textsOf({ position: 1, content: outcome })[0]).toMatchObject({ text: "Keep it small", who: "person" });
  expect(searchableIn(outcome)).toEqual([{ part: 0, who: "person", text: "Keep it small" }]);
});

it.effect("has nobody wait for what an agent goes on without", () =>
  Effect.gen(function* () {
    const going = yield* GoingCalls;
    const id = ThreadId.make("t");
    going.add(id, held("a", { wait: false }));
    expect(going.isAwaited(id)).toBe(false);
    going.add(id, held("b", {}));
    expect(going.isAwaited(id)).toBe(true);
  }).pipe(Effect.provide(GoingCallsLive)),
);
