import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SDKUserMessage, SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { EngineFailed } from "@loft/engine/Engine";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { Reached } from "./Place.ts";
import { NOWHERE, optionsOf, SERVER } from "./isolation.ts";
import type { Launch } from "./isolation.ts";
import { readSaid, Totals } from "./said.ts";
import type { Said } from "./said.ts";
import type { Content } from "./SessionRows.ts";
import type { ToolServer } from "./ToolServer.ts";

/** How long a program that has nothing to do gets to end by itself. */
const FAREWELL = "2 seconds";

/** What is kept of what the program says on its error output, in characters. */
const LAST_WORDS = 2000;

export interface Program {
  /** Gives it a message, or a command of its own if nobody wrote it. */
  readonly give: (message: { readonly uuid: string; readonly content: Content } | { readonly command: string }) => void;
  /** Ends what goes on, and forgets messages that it has not taken. Answers which ones. */
  readonly interrupt: Effect.Effect<ReadonlyArray<string>, EngineFailed>;
  /** Asks the model beside the conversation, which hears nothing of it. Whoever stops waiting stops the model. */
  readonly aside: (question: string) => Effect.Effect<string, EngineFailed>;
  /** All that the session took so far. */
  readonly totals: Effect.Effect<Totals, EngineFailed>;
  /** What is used of the account's plan, in the program's own form. */
  readonly usage: Effect.Effect<unknown, EngineFailed>;
  /** Whether it is to be let end by itself, as it has nothing to do. */
  readonly rests: (isResting: boolean) => void;
}

interface ProgramOptions extends Launch {
  readonly reached: Reached;
  readonly store: SessionStore;
  readonly toolServer: ToolServer;
  /** Told in order. */
  readonly hears: (said: Said) => void;
  /** It ended, and not because the scope closed. */
  readonly ended: (error: EngineFailed) => void;
}

type Interruptible = { interrupt: (options: { cancelQueued: true }) => Promise<{ cancelled?: string[] } | undefined> };

type Askable = {
  askSideQuestion: (
    question: string,
    options: { signal: AbortSignal },
  ) => Promise<{ response: string; synthetic: boolean } | null>;
};

/** Without one of these a call or a turn would wait for good: what was said, what a call came to, and the end. */
const NEEDED: ReadonlySet<string> = new Set<Said["type"]>(["assistant", "user", "result"]);

const decodeTotals = Schema.decodeUnknownEffect(Totals);

/** The program of the SDK for one session, until the scope closes. */
export const openProgram = Effect.fn("Program.open")(function* ({
  reached,
  store,
  toolServer,
  hears,
  ended,
  ...launch
}: ProgramOptions) {
  const scope = yield* Effect.scope;
  let lastWords = "";
  const seat = yield* reached.seat(launch, (text) => {
    lastWords = `${lastWords}${text}`.slice(-LAST_WORDS);
  });
  const input = yield* Queue.unbounded<SDKUserMessage, Cause.Done>();
  let isResting = false;
  let isClosing = false;

  const running = query({
    prompt: Stream.toAsyncIterable(Stream.fromQueue(input)),
    options: {
      ...optionsOf(launch, reached),
      ...seat.options,
      cwd: NOWHERE,
      mcpServers: { [SERVER]: toolServer.config },
      sessionStore: store,
      // Whatever is said is kept at once, and not at the end of the turn.
      sessionStoreFlush: "eager",
    },
  });

  /** What was in the log already: the program may say it with every word. */
  const reported = new Set<string>();
  const hear = Effect.fnUntraced(function* (message: unknown) {
    const read = readSaid(message);
    if (read._tag === "Known") {
      hears(read.message);
    }
    if (read._tag !== "Broken") {
      return undefined;
    }
    const { kind, where } = read;
    if (!reported.has(`${kind} ${where}`)) {
      reported.add(`${kind} ${where}`);
      yield* Effect.logError("The program says something in a form that is not known", {
        messageKind: kind,
        field: where,
      });
    }
    return NEEDED.has(kind)
      ? yield* new EngineFailed({
          operation: "read",
          cause: new Error(`The program says something that Loft cannot read: ${kind}, at ${where}`),
        })
      : undefined;
  });

  const listening = yield* Stream.fromAsyncIterable(
    running,
    (cause) => new EngineFailed({ operation: "run", cause }),
  ).pipe(
    Stream.runForEach(hear),
    Effect.exit,
    Effect.map((exit) => {
      if (isClosing) {
        return;
      }
      const failure = Option.getOrUndefined(Exit.findErrorOption(exit));
      if (failure?.operation === "read") {
        ended(failure);
        return;
      }
      const cause = Exit.isFailure(exit) ? exit.cause : "The program ended";
      ended(new EngineFailed({ operation: "run", cause: new Error(`The program ended. ${lastWords}`, { cause }) }));
    }),
    Effect.forkIn(scope),
  );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      isClosing = true;
      if (isResting) {
        // It writes down what it has counted, which the next one goes on from.
        yield* Queue.end(input);
        yield* Effect.timeoutOption(Effect.exit(Fiber.await(listening)), FAREWELL);
      }
      // At once, and not some seconds later as the SDK does: it would hear that its calls fail as the session closes, and
      // have that written down. Then nothing is left that the next one could go on with.
      yield* seat.end;
      running.close();
    }),
  );

  const usage = Effect.tryPromise({
    try: () => running.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    catch: (cause) => new EngineFailed({ operation: "count", cause }),
  });

  return {
    give: (message) => {
      const isCommand = "command" in message;
      Queue.offerUnsafe(input, {
        type: "user",
        parent_tool_use_id: null,
        // SAFETY: Loft made it, as a UUID.
        ...(isCommand ? {} : { uuid: message.uuid as `${string}-${string}-${string}-${string}-${string}` }),
        message: { role: "user", content: isCommand ? message.command : [...message.content] },
        // What a person writes is text: `/clear` and `@file` mean nothing.
        ...(isCommand ? {} : { client_composed: true as const }),
      });
    },
    interrupt: Effect.tryPromise({
      // SAFETY: the pinned SDK accepts cancelQueued but omits it from the declaration. A test checks the receipt.
      try: () => (running as unknown as Interruptible).interrupt({ cancelQueued: true }),
      catch: (cause) => new EngineFailed({ operation: "stop", cause }),
    }).pipe(Effect.map((receipt) => receipt?.cancelled ?? [])),
    aside: (question) =>
      Effect.tryPromise({
        // SAFETY: the pinned SDK exposes Claude Code's /btw as askSideQuestion but omits it from the declaration.
        try: (signal) => (running as unknown as Askable).askSideQuestion(question, { signal }),
        catch: (cause) => new EngineFailed({ operation: "aside", cause }),
      }).pipe(
        Effect.flatMap((answer) =>
          // One that the program has made up itself says what went wrong.
          answer === null || answer.synthetic
            ? Effect.fail(
                new EngineFailed({ operation: "aside", cause: new Error(answer?.response ?? "It said nothing") }),
              )
            : Effect.succeed(answer.response),
        ),
      ),
    usage,
    totals: usage.pipe(
      Effect.flatMap(({ session }) => decodeTotals(session.model_usage)),
      Effect.catchTag("SchemaError", (cause) => Effect.fail(new EngineFailed({ operation: "count", cause }))),
    ),
    rests: (resting) => {
      isResting = resting;
    },
  } satisfies Program;
});
