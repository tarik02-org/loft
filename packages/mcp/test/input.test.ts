import { CallId } from "@loft/domain/CallId";
import { UrlElicitationRequiredError, McpServer, inputRequired } from "@modelcontextprotocol/server";
import type { Answer, Ask } from "@loft/domain/Request";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { McpAnswered, McpWaiting } from "../src/McpConnection.ts";
import type { McpLiveAsk, McpOutcome } from "../src/McpConnection.ts";
import { connect, done, makeTracker } from "../src/testing/harness.ts";
import { legacy, modern, serve } from "../src/testing/servers.ts";

const encodeWaiting = Schema.encodeSync(Schema.fromJsonString(McpWaiting));
const decodeWaiting = Schema.decodeSync(Schema.fromJsonString(McpWaiting));
const encodeAnswered = Schema.encodeSync(Schema.fromJsonString(McpAnswered));
const decodeAnswered = Schema.decodeSync(Schema.fromJsonString(McpAnswered));

const waitingOf = (outcome: McpOutcome<unknown>): McpWaiting => {
  if (outcome._tag !== "InputRequired") {
    throw new Error("the server asks for nothing");
  }
  return outcome.waiting;
};

const form: Ask = {
  _tag: "Form",
  from: "tracker",
  message: "Who travels?",
  fields: [
    {
      name: "email",
      label: "E-mail",
      required: true,
      type: { _tag: "Text", format: "email", most: 40 },
    },
    {
      name: "nights",
      label: "nights",
      required: false,
      type: { _tag: "Number", integer: true, least: 1, most: 30 },
      default: 2,
    },
    {
      name: "room",
      label: "room",
      required: false,
      type: {
        _tag: "Choice",
        several: false,
        options: [
          { value: "s", label: "Single" },
          { value: "d", label: "Double" },
        ],
      },
    },
    {
      name: "extras",
      label: "extras",
      required: false,
      type: {
        _tag: "Choice",
        several: true,
        options: [
          { value: "breakfast", label: "breakfast" },
          { value: "parking", label: "parking" },
        ],
      },
    },
    { name: "isMember", label: "isMember", required: false, type: { _tag: "Boolean" } },
  ],
};
const filled: Answer = {
  _tag: "Filled",
  values: { email: "a@b.example", nights: 3, room: "d", extras: ["parking"], isMember: null },
};
const content = { email: "a@b.example", nights: 3, room: "d", extras: ["parking"] };

const saidIn = (outcome: McpOutcome<{ readonly content: ReadonlyArray<object> }>): unknown => {
  const [block] = done(outcome).content;
  return block !== undefined && "text" in block ? JSON.parse(String(block.text)) : undefined;
};

it.live("finishes a stored call from another process, with a new client", () =>
  Effect.gen(function* () {
    const url = yield* serve(() => modern(() => makeTracker()).serve);
    const stored = yield* Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* connect(url);
        return encodeWaiting(waitingOf(yield* connection.callTool("book", { city: "Lviv" })));
      }),
    );
    const waiting = decodeWaiting(stored);
    expect(waiting.asks).toEqual([{ key: "details", ask: form }]);

    const answered = encodeAnswered({ waiting, answers: [{ key: "details", answer: filled }] });
    const connection = yield* connect(url);
    const outcome = yield* connection.callTool("book", { city: "Lviv" }, { answered: decodeAnswered(answered) });
    expect(saidIn(outcome)).toEqual({ city: "Lviv", said: { action: "accept", content }, state: "state of Lviv" });
  }),
);

it.live("tells the server of a refusal, and of a question that was dismissed", () =>
  Effect.gen(function* () {
    const connection = yield* connect(yield* serve(() => modern(() => makeTracker()).serve));
    const waiting = waitingOf(yield* connection.callTool("book", { city: "Lviv" }));
    const answerWith = (answers: McpAnswered["answers"]) =>
      Effect.map(connection.callTool("book", { city: "Lviv" }, { answered: { waiting, answers } }), saidIn);
    expect(yield* answerWith([{ key: "details", answer: { _tag: "Declined", note: "no" } }])).toMatchObject({
      said: { action: "decline" },
    });
    expect(yield* answerWith([])).toMatchObject({ said: { action: "cancel" } });
    expect(yield* answerWith([{ key: "details", answer: { _tag: "Visited" } }])).toMatchObject({
      said: { action: "cancel" },
    });
  }),
);

it.effect("answers what an older server asks during a call, however long it takes", () =>
  Effect.gen(function* () {
    const question = yield* Deferred.make<McpLiveAsk>();
    const reply = yield* Deferred.make<Answer>();
    const connection = yield* connect(yield* serve(() => legacy(() => makeTracker()).serve), {
      limits: { silenceMs: 300, callMs: 1000 },
      onAsk: (asked) => Effect.andThen(Deferred.succeed(question, asked), Deferred.await(reply)),
    });
    const call = yield* Effect.forkChild(
      connection.callTool("book", { city: "Lviv" }, { callId: CallId.make("call 1") }),
    );
    expect(yield* Deferred.await(question)).toEqual({ ask: form, callIds: [CallId.make("call 1")] });
    // Longer than the server itself may be silent or work. Until it has asked, no time goes by: else the call would be
    // given up on a busy host, and nobody would ask any more.
    yield* Effect.repeat(TestClock.adjust("300 millis"), { times: 5 });
    expect(call.pollUnsafe()).toBeUndefined();
    yield* Deferred.succeed(reply, filled);
    expect(saidIn(yield* Fiber.join(call))).toMatchObject({ said: { action: "accept", content } });
  }),
);

const pageServer = (url: string) => (): McpServer => {
  const server = new McpServer({ name: "pages", version: "1" });
  server.registerTool("pay", {}, (context) =>
    context.mcpReq.inputResponses === undefined
      ? inputRequired({ inputRequests: { page: inputRequired.elicitUrl({ message: "Pay here", url }) } })
      : { content: [{ type: "text", text: JSON.stringify(context.mcpReq.inputResponses) }] },
  );
  return server;
};

it.live("sends the person to a page, and only to one of the web", () =>
  Effect.gen(function* () {
    const connection = yield* connect(yield* serve(() => modern(pageServer("https://pay.example/1")).serve));
    const waiting = waitingOf(yield* connection.callTool("pay", {}));
    expect(waiting.asks).toEqual([
      { key: "page", ask: { _tag: "Visit", from: "tracker", message: "Pay here", url: "https://pay.example/1" } },
    ]);
    const answered = { waiting, answers: [{ key: "page", answer: { _tag: "Visited" as const } }] };
    expect(saidIn(yield* connection.callTool("pay", {}, { answered }))).toEqual({ page: { action: "accept" } });

    const hostile = yield* connect(yield* serve(() => modern(pageServer("javascript:alert(1)")).serve));
    expect(yield* Effect.flip(hostile.callTool("pay", {}))).toMatchObject({ _tag: "McpProtocolBroken" });
  }),
);

it.live("calls again once the page an older server refused for was visited", () =>
  Effect.gen(function* () {
    let isPaid = false;
    const url = yield* serve(
      () =>
        legacy(() => {
          const server = new McpServer({ name: "pages", version: "1" });
          server.registerTool("pay", {}, () => {
            if (!isPaid) {
              throw new UrlElicitationRequiredError([
                { mode: "url", message: "Pay here", url: "https://pay.example/1", elicitationId: "e1" },
              ]);
            }
            return { content: [{ type: "text", text: '"paid"' }] };
          });
          return server;
        }).serve,
    );
    const connection = yield* connect(url);
    const waiting = decodeWaiting(encodeWaiting(waitingOf(yield* connection.callTool("pay", {}))));
    expect(waiting.asks).toMatchObject([{ key: "e1", ask: { _tag: "Visit", url: "https://pay.example/1" } }]);
    const refusal = { waiting, answers: [{ key: "e1", answer: { _tag: "Declined" as const } }] };
    expect(yield* Effect.flip(connection.callTool("pay", {}, { answered: refusal }))).toMatchObject({
      _tag: "McpRefused",
    });
    // One that is left out was dismissed.
    expect(yield* Effect.flip(connection.callTool("pay", {}, { answered: { waiting, answers: [] } }))).toMatchObject({
      _tag: "McpRefused",
    });
    isPaid = true;
    const answered = { waiting, answers: [{ key: "e1", answer: { _tag: "Visited" as const } }] };
    expect(saidIn(yield* connection.callTool("pay", {}, { answered }))).toBe("paid");
  }),
);

it.live("goes on by itself when a server only puts the call aside", () =>
  Effect.gen(function* () {
    const url = yield* serve(
      () =>
        modern(() => {
          const server = new McpServer({ name: "slow", version: "1" });
          server.registerTool("work", {}, (context) => {
            const state = context.mcpReq.requestState<string>();
            return state === "half"
              ? { content: [{ type: "text", text: '"whole"' }] }
              : inputRequired({ requestState: "half" });
          });
          return server;
        }).serve,
    );
    const connection = yield* connect(url);
    expect(saidIn(yield* connection.callTool("work", {}))).toBe("whole");
  }),
);
