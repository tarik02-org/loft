import type { OnPrinted } from "@loft/plugin/server/EnvironmentProvider";
import { Environments } from "@loft/plugin/server/Environments";
import { BOAT } from "@loft/plugin/testing/environmentHere";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { startAcp } from "../src/server/AcpProgram.ts";

const Request = Schema.fromJsonString(
  Schema.Struct({ id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])), method: Schema.String }),
);
const decodeRequest = Schema.decodeUnknownEffect(Request);
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const bytesOf = (text: string) => new TextEncoder().encode(text);
const line = (message: Schema.JsonObject) => bytesOf(`${encode(Object.assign({ jsonrpc: "2.0" }, message))}\n`);
const WORD = line({
  method: "session/update",
  params: {
    sessionId: "s",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Wait," } },
  },
});

/** A program that says hello, answers nothing else, and still has a word to say as it is ended. */
const begun = Effect.gen(function* () {
  const exited = yield* Deferred.make<number>();
  const heard: Array<unknown> = [];
  let printed: OnPrinted | undefined;
  const Here = Layer.mock(Environments, {
    open: (_environment, _what, on) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          printed = on;
          return {
            write: (bytes: Uint8Array) =>
              Effect.gen(function* () {
                const { id, method } = yield* Effect.orDie(decodeRequest(new TextDecoder().decode(bytes)));
                if (method === "initialize" && id !== undefined) {
                  on.stdout(line({ id, result: { protocolVersion: 1, agentCapabilities: {} } }));
                }
              }),
            closeInput: Effect.void,
            exited: Deferred.await(exited),
          };
        }),
        () =>
          Effect.sync(() => {
            on.stdout(WORD);
          }),
      ),
  });
  const program = startAcp(
    { environment: BOAT },
    {
      argv: ["antigravity"],
      cwd: "/",
      env: {},
      on: (update) => {
        heard.push(update);
      },
    },
  ).pipe(Effect.provide(Here));
  return {
    heard,
    program,
    ends: (why: string) =>
      Effect.suspend(() => {
        printed?.stderr(bytesOf(why));
        return Deferred.succeed(exited, 1);
      }),
  };
});

it.live("closes while the program still speaks, and hears no more of that", () =>
  Effect.gen(function* () {
    const { heard, program } = yield* begun;
    yield* Effect.scoped(program);
    expect(heard).toEqual([]);
  }),
);

it.live("says why the program ended to whoever waits for an answer", () =>
  Effect.gen(function* () {
    const { ends, program } = yield* begun;
    const { ask, ended } = yield* program;
    const asked = yield* Effect.forkChild(Effect.flip(ask("session/new", {})), { startImmediately: true });
    yield* ends("No room is left\n");
    expect((yield* Fiber.join(asked)).message).toBe("session/new: No room is left");
    expect(yield* ended).toBe("No room is left");
  }),
);
