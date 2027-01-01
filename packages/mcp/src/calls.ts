import type { CallId } from "@loft/domain/CallId";
import { ProtocolError, UrlElicitationRequiredError, isInputRequiredResult } from "@modelcontextprotocol/client";
import type { InputResponses, RequestOptions } from "@modelcontextprotocol/client";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Cause from "effect/Cause";

import { askOfInput, elicitResultOf, visitOf } from "./elicitation.ts";
import type { McpAsk, McpOnAsk, McpAnswered, McpCallOptions, McpOutcome, McpProgress } from "./McpConnection.ts";
import { McpProtocolBroken, McpRefused, McpUnreachable } from "./McpError.ts";
import type { McpError } from "./McpError.ts";
import type { McpLimits } from "./McpLimits.ts";
import { mcpErrorOf, readSdk } from "./sdk.ts";
import { cleanLine } from "./untrusted.ts";

/** The longest a timer of the SDK can be; the time a call may take is counted here, where a person's does not count. */
const NEVER_MS = 2_147_483_647;
/** How often a server may ask for the same request again without a question to the person. */
const MAX_SILENT_ROUNDS = 10;

/** What `callTool` and the like add to a request that goes on after a question. */
interface Continuation {
  readonly inputResponses?: InputResponses;
  readonly requestState?: string;
}

/** As the server sent them. `visitOf` looks at each. */
const Pages = Schema.declare((pages): pages is UrlElicitationRequiredError["elicitations"] => Array.isArray(pages));
/** The server refuses until the person has been on these pages. */
class PagesToVisit extends Schema.TaggedError<PagesToVisit>()("PagesToVisit", { pages: Pages }) {}

interface RunningCall {
  readonly id: CallId | undefined;
  heardAt: number;
}

const continuationOf = ({ waiting, answers }: McpAnswered): Continuation => {
  const given = new Map(answers.map(({ key, answer }) => [key, answer]));
  return {
    ...(waiting.asks.length === 0
      ? {}
      : {
          inputResponses: Object.fromEntries(
            waiting.asks.map(({ key, ask }) => {
              const answer = given.get(key);
              return [key, answer === undefined ? { action: "cancel" } : elicitResultOf(ask, answer)];
            }),
          ),
        }),
    ...(waiting.requestState === null ? {} : { requestState: waiting.requestState }),
  };
};

/** Requests that may take long and may ask the person something. */
export const makeCalls = (options: {
  readonly from: string;
  readonly limits: McpLimits;
  readonly onAsk?: McpOnAsk;
}) => {
  const { from, limits } = options;
  const running = new Set<RunningCall>();
  let asking = 0;

  /** Fails when the server is silent for too long, or goes on for too long. Waiting for a person counts as neither. */
  const watch = Effect.fnUntraced(function* (call: RunningCall) {
    let workedMs = 0;
    for (;;) {
      const before = yield* Clock.currentTimeMillis;
      const leftMs = Math.min(call.heardAt + limits.silenceMs - before, limits.callMs - workedMs);
      if (leftMs <= 0) {
        return yield* new McpUnreachable({ reason: { _tag: "Timeout" }, detail: "the call took too long" });
      }
      const wasAsking = asking > 0;
      yield* Effect.sleep(leftMs);
      const after = yield* Clock.currentTimeMillis;
      if (wasAsking || asking > 0) {
        call.heardAt = after;
      } else {
        workedMs += after - before;
      }
    }
  });

  const request = <A, E>(
    run: (options: RequestOptions) => Effect.Effect<A, E>,
    call: Pick<McpCallOptions, "callId" | "onProgress">,
  ): Effect.Effect<A, E | McpError> =>
    Effect.gen(function* () {
      const entry: RunningCall = { id: call.callId, heardAt: yield* Clock.currentTimeMillis };
      const clock = yield* Clock.Clock;
      const news = yield* Queue.sliding<McpProgress, Cause.Done>(1);
      const teller = yield* Effect.forkScoped(
        Stream.runForEach(Stream.fromQueue(news), (progress) => call.onProgress?.(progress) ?? Effect.void),
      );
      const answer = Effect.suspend(() =>
        run({
          timeout: NEVER_MS,
          allowInputRequired: true,
          onprogress: ({ progress, total, message }) => {
            entry.heardAt = clock.currentTimeMillisUnsafe();
            Queue.offerUnsafe(news, {
              progress,
              total: total ?? null,
              message: message === undefined ? null : cleanLine(message),
            });
          },
        }),
      );
      running.add(entry);
      const result = yield* Effect.raceFirst(answer, watch(entry)).pipe(
        Effect.ensuring(Effect.sync(() => running.delete(entry))),
      );
      Queue.endUnsafe(news);
      yield* Fiber.join(teller);
      return result;
    }).pipe(Effect.scoped);

  return {
    /** `send` gets what to add to the request; `convert` reads the result it is for. */
    interactive: Effect.fn("McpConnection.interactive")(function* <R extends object, A>(
      send: (continuation: Continuation, options: RequestOptions) => Promise<R>,
      convert: (result: R) => A,
      call: McpCallOptions = {},
    ): Effect.fn.Return<McpOutcome<A>, McpError> {
      const { answered } = call;
      const visited = new Set(
        answered?.answers.flatMap(({ key, answer }) => (answer._tag === "Visited" ? [key] : [])) ?? [],
      );
      if (answered?.waiting.isRefusal === true && !answered.waiting.asks.every(({ key }) => visited.has(key))) {
        return yield* new McpRefused({ code: -32_042, detail: "the page it asks to visit was not visited" });
      }
      let continuation = answered === undefined || answered.waiting.isRefusal ? {} : continuationOf(answered);
      for (let round = 0; round < MAX_SILENT_ROUNDS; round += 1) {
        const sent = continuation;
        const outcome = yield* request(
          (requestOptions) =>
            Effect.tryPromise({
              try: (signal) => send(sent, { ...requestOptions, signal }),
              catch: (error) =>
                error instanceof ProtocolError && error instanceof UrlElicitationRequiredError
                  ? new PagesToVisit({ pages: error.elicitations })
                  : mcpErrorOf(error),
            }),
          call,
        ).pipe(
          Effect.flatMap((result) =>
            readSdk((): McpOutcome<A> => {
              if (!isInputRequiredResult(result)) {
                return { _tag: "Done", value: convert(result) };
              }
              const asks = Object.entries(result.inputRequests ?? {}).map(([key, asked]) => ({
                key,
                ask: askOfInput(from, asked),
              }));
              return {
                _tag: "InputRequired",
                waiting: { asks, requestState: result.requestState ?? null, isRefusal: false },
              };
            }),
          ),
          Effect.catchTag("PagesToVisit", ({ pages }) =>
            readSdk((): McpOutcome<A> => {
              const asks = pages.map((asked) => ({ key: asked.elicitationId, ask: visitOf(from, asked) }));
              return { _tag: "InputRequired", waiting: { asks, requestState: null, isRefusal: true } };
            }),
          ),
        );
        if (outcome._tag === "Done" || outcome.waiting.asks.length > 0) {
          return outcome;
        }
        // The server put its work aside without a question, and wants to be asked again.
        continuation = continuationOf({ waiting: outcome.waiting, answers: [] });
        yield* Effect.sleep(`${2 ** round * 100} millis`);
      }
      return yield* new McpProtocolBroken({ reason: "Invalid", detail: "it puts the request off again and again" });
    }),
    /** Answers a question of a server that keeps the call open for it. */
    answerLive: Effect.fn("McpConnection.answerLive")(function* (ask: McpAsk) {
      const { onAsk } = options;
      if (onAsk === undefined) {
        return elicitResultOf(ask, { _tag: "Declined" });
      }
      asking += 1;
      const answer = yield* onAsk({
        ask,
        callIds: [...running].flatMap(({ id }) => (id === undefined ? [] : [id])),
      }).pipe(Effect.ensuring(Effect.sync(() => (asking -= 1))));
      const now = yield* Clock.currentTimeMillis;
      for (const call of running) {
        call.heardAt = now;
      }
      return elicitResultOf(ask, answer);
    }),
  };
};
