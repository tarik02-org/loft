import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { CommandEnd } from "../../../src/scripts/commandAnswer.ts";
import { QuickJsVmLive } from "../../../src/scripts/QuickJsVmLive.ts";
import type { Emitted } from "../../../src/scripts/scriptCalls.ts";
import { ScriptJournal } from "../../../src/scripts/ScriptJournal.ts";
import { scriptJournalTest } from "../../../src/scripts/ScriptJournalTest.ts";
import { ScriptSecrets } from "../../../src/scripts/ScriptSecrets.ts";
import { scriptSecretsTest } from "../../../src/scripts/ScriptSecretsTest.ts";
import { makeScripts } from "../../../src/scripts/Scripts.ts";
import { makeTextMask } from "../../../src/secrets/mask.ts";
import { losable } from "../loft/losable.ts";

/** What a script does to the world. Each work goes on until it is let go. */
const makeWorld = () => {
  const done: Array<string> = [];
  /** By which calls each work was begun. */
  const begunBy = new Map<string, Array<string>>();
  const gates = new Map<string, Record<"begun" | "end", Latch.Latch>>();
  const gate = (what: string) => {
    const known = gates.get(what) ?? { begun: Latch.makeUnsafe(), end: Latch.makeUnsafe() };
    gates.set(what, known);
    return known;
  };
  const work = (name: string, resumable: boolean) =>
    Tool.make({
      name,
      description: "Works for a while",
      input: Schema.Struct({ what: Schema.String }),
      resumable,
      run: ({ what }, { callId }) =>
        Effect.sync(() => begunBy.set(what, [...(begunBy.get(what) ?? []), callId])).pipe(
          Effect.andThen(gate(what).begun.open),
          Effect.andThen(gate(what).end.await),
          Effect.onExit((exit) => Effect.sync(() => done.push(`${what} ${Exit.isSuccess(exit) ? "done" : "stopped"}`))),
          Effect.as(what),
        ),
    });
  return {
    done,
    begunBy,
    tools: [
      work("work", true),
      work("work_once", false),
      // It ends at once, as a command that prints this and has this code.
      Tool.make({
        name: "bash",
        description: "Runs a command",
        input: Schema.Struct({ output: Schema.String, exitCode: Schema.optionalKey(Schema.Int) }),
        output: CommandEnd,
        resumable: true,
        run: ({ output, exitCode = 0 }) => Effect.succeed({ value: { output, exitCode } }),
      }),
    ],
    begun: (what: string) => gate(what).begun.await,
    letGo: (what: string) => gate(what).end.open,
  };
};

/**
 * The scripts of one thread in the sandbox that they always have, without an engine around them: on servers that may end,
 * lose the thread or miss the database. What is written down outlives them.
 */
export const makeScriptsHere = Effect.gen(function* () {
  const threadId = ThreadId.make("a-thread");
  const world = makeWorld();
  const context = losable(
    yield* Layer.build(
      Layer.mergeAll(scriptJournalTest(new Set([threadId])), scriptSecretsTest(), QuickJsVmLive, WithoutDatabase),
    ),
  );
  const handed: Array<Emitted> = [];
  const hidden: Array<string> = [];

  /** `isLeft`: the agent has gone on without the script, and so is handed what that gives out. */
  const server = Effect.fnUntraced(function* ({
    tools = [],
    isLeft = false,
  }: { readonly tools?: ReadonlyArray<Tool.Tool | Tool.Toolset>; readonly isLeft?: boolean } = {}) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    let isTaken = false;
    let isEnding = false;
    const printed: Array<string> = [];
    const scripts = yield* makeScripts({
      threadId,
      tools: () => [...world.tools, ...tools],
      awaitNamed: () => Effect.void,
      guard: Effect.suspend(() => (isTaken ? Effect.fail(new LeaseLost({ threadId })) : Effect.void)),
      changed: () => {},
      handOut: (_callId, emitted) =>
        Effect.sync(() => {
          const known = new Set(handed.map(({ n }) => n));
          if (isLeft) {
            handed.push(...emitted.filter(({ n }) => !known.has(n)));
          }
          return isLeft;
        }),
      handedOut: Effect.void,
      maskOf: makeTextMask,
      hideOutputs: (_callId, hide) => Effect.sync(() => void hidden.push(hide("pearl"))),
    }).pipe(Effect.provideContext(context));
    return {
      callsOf: (callId = "call") => scripts.callsOf(CallId.make(callId)),
      ended: (callId = "call") => scripts.ended(CallId.make(callId)),
      printed,
      /** Has the agent run it. The same call again goes on with it. */
      run: (code: string, callId = "call") =>
        Effect.forkIn(
          Effect.exit(
            scripts.tool.run(
              { code },
              {
                callId: CallId.make(callId),
                inScript: false,
                output: (text) => void printed.push(text),
                resumes: () => isEnding,
              },
            ),
          ),
          scope,
          { startImmediately: true },
        ),
      /** Another server has the thread from now on. */
      lose: Effect.sync(() => {
        isTaken = true;
      }),
      end: Effect.suspend(() => {
        isEnding = true;
        return Scope.close(scope, Exit.void);
      }),
    };
  });
  return {
    ...world,
    threadId,
    server,
    handed,
    hidden,
    journal: Context.get(context, ScriptJournal),
    secrets: Context.get(context, ScriptSecrets),
  };
});

/** What the agent is told in the end, and whether that is an error. */
export const cameTo = (running: Fiber.Fiber<Exit.Exit<string | Tool.ToolOutput, Tool.ToolFailure>>) =>
  Fiber.join(running).pipe(
    Effect.flatten,
    Effect.map((output) => ({ isError: false, text: Tool.outputOf(output).text })),
    Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed({ isError: true, text: message })),
  );
