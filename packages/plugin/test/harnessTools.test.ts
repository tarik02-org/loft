import { stays } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { makeToolServer } from "../src/server/HarnessTools.ts";

const Message = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
    method: Schema.optionalKey(Schema.String),
    result: Schema.optionalKey(Schema.Json),
  }),
);
const decode = Schema.decodeUnknownEffect(Message);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

/** A program that has Loft's tools, and reads what it is told one after another. */
const makeProgram = Effect.gen(function* () {
  const told = yield* Queue.unbounded<string>();
  const server = yield* makeToolServer({
    program: "Boat",
    tools: () => [],
    call: () => Effect.succeed({ output: { text: "brought" }, isError: false }),
    say: (bytes) => Effect.asVoid(Queue.offer(told, new TextDecoder().decode(bytes))),
  });
  return {
    server,
    next: Effect.flatMap(Queue.take(told), decode),
    say: (message: Schema.JsonObject) =>
      Effect.map(encode(Object.assign({ jsonrpc: "2.0" }, message)), (text) => {
        server.hears(new TextEncoder().encode(`${text}\n`));
      }),
  };
});

it.live("waits for other tools until the program has taken the list in, and not only asked for it", () =>
  Effect.gen(function* () {
    const { server, next, say } = yield* makeProgram;
    const isKnown = yield* Deferred.make<void>();
    yield* server.change;
    const waiting = yield* Effect.forkChild(Effect.andThen(server.current, Deferred.succeed(isKnown, undefined)), {
      startImmediately: true,
    });
    expect(yield* next).toMatchObject({ method: "notifications/tools/list_changed" });
    yield* say({ id: 7, method: "tools/list" });
    expect(yield* next).toMatchObject({ id: 7, result: { tools: [] } });
    // It has the list, and is not done with it.
    expect(yield* Deferred.isDone(isKnown).pipe(stays((is) => !is))).toBe(false);
    const ping = yield* next;
    expect(ping).toMatchObject({ method: "ping" });
    yield* say({ id: ping.id ?? "", result: {} });
    yield* Fiber.join(waiting);
    expect(yield* Deferred.isDone(isKnown)).toBe(true);
  }).pipe(Effect.scoped),
);

it.live("answers a call only once the program knows what there is since, and not what there was before", () =>
  Effect.gen(function* () {
    const { server, next, say } = yield* makeProgram;
    yield* server.change;
    expect(yield* next).toMatchObject({ method: "notifications/tools/list_changed" });
    yield* say({ id: 7, method: "tools/list" });
    yield* next;
    const first = yield* next;
    yield* server.change;
    yield* say({ id: 8, method: "tools/call", params: { name: "bring" } });
    yield* say({ id: first.id ?? "", result: {} });
    expect(yield* next).toMatchObject({ method: "notifications/tools/list_changed" });
    const answer = yield* Effect.forkChild(next, { startImmediately: true });
    expect(yield* Effect.sync(() => answer.pollUnsafe()).pipe(stays((exit) => exit === undefined))).toBeUndefined();
    yield* say({ id: 9, method: "tools/list" });
    expect(yield* Fiber.join(answer)).toMatchObject({ id: 9 });
    const second = yield* next;
    expect(second).toMatchObject({ method: "ping" });
    yield* say({ id: second.id ?? "", result: {} });
    expect(yield* next).toMatchObject({ id: 8 });
  }).pipe(Effect.scoped),
);
