import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import type { Provider } from "@earendil-works/pi-ai/models";
import type { CallId } from "@loft/domain/CallId";
import type { EngineEvent } from "@loft/engine/Engine";
import { CallNeedsEnd } from "@loft/engine/Tool";
import type { Tool } from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

/**
 * What a session is in the middle of, so that it can come to rest between two steps. Pi has no word for that, but closes
 * well where a request was not sent yet: it is sent by the next process then.
 */
export const makeSteps = Effect.fnUntraced(function* () {
  const services = yield* Effect.context();
  const quiet = yield* Latch.make(true);
  /** `draining`: it is to come to rest. `resting`: whoever waited for that may close it already, so nothing begins any more. */
  let state: "running" | "draining" | "resting" = "running";
  /** Requests that a model answers now. */
  let asked = 0;
  /** Answers that are complete, and that Pi has not written down yet. */
  let unkept = 0;
  /** Calls that nobody could go on with, until what they came to is written down. */
  const calls = new Map<CallId, number>();
  /** Each change goes through here, as nothing may go on after it that would be lost. */
  const advance = (change: () => void) => {
    change();
    if (asked === 0 && unkept === 0 && calls.size === 0) {
      state = state === "draining" ? "resting" : state;
      quiet.openUnsafe();
    } else {
      quiet.closeUnsafe();
    }
  };

  return {
    /** Holds back what is asked from now on, and answers once nothing goes on that would be lost. */
    pause: Effect.andThen(
      Effect.sync(() => {
        advance(() => {
          state = state === "running" ? "draining" : state;
        });
      }),
      quiet.await,
    ),
    asking: (provider: Provider): Provider => ({
      ...provider,
      streamSimple: (model, context, options) => {
        if (state !== "running") {
          // Until the session closes, which aborts it.
          const signal = options?.signal;
          const held = () => Effect.runPromiseWith(services)(Effect.never, signal === undefined ? {} : { signal });
          return lazyStream(model, held, undefined, signal);
        }
        advance(() => {
          asked += 1;
        });
        const stream = provider.streamSimple(model, context, options);
        const ended = (isAnswer: boolean) => {
          advance(() => {
            asked -= 1;
            unkept += isAnswer ? 1 : 0;
          });
        };
        Effect.runForkWith(services)(
          Effect.promise(() => stream.result()).pipe(
            Effect.match({
              onFailure: () => ended(false),
              onSuccess: ({ stopReason }) => ended(stopReason !== "error" && stopReason !== "aborted"),
            }),
          ),
        );
        return stream;
      },
    }),
    /** Notes for how long a call runs that would be cut off. */
    calling: (tool: Tool): Tool => ({
      ...tool,
      run: (input, call) =>
        Effect.suspend(() => {
          const { callId } = call;
          const deepen = (by: number) => {
            advance(() => {
              const depth = (calls.get(callId) ?? 0) + by;
              if (depth > 0) {
                calls.set(callId, depth);
              } else {
                calls.delete(callId);
              }
            });
          };
          const needsEnd = Effect.suspend(() => {
            if (state === "resting") {
              return Effect.never;
            }
            deepen(1);
            return Effect.succeed(() => deepen(-1));
          });
          const running = Effect.provideService(tool.run(input, call), CallNeedsEnd, needsEnd);
          return tool.resumable ? running : Effect.andThen(needsEnd, running);
        }),
    }),
    /** Hears of all that is written down. */
    kept: (events: ReadonlyArray<EngineEvent>) => {
      advance(() => {
        for (const event of events) {
          if (event._tag === "Ended") {
            unkept = 0;
            calls.clear();
          } else if (event._tag === "Compacted") {
            // However many requests it took.
            unkept = 0;
          } else if (event._tag === "Item" && event.content._tag === "Assistant") {
            unkept = Math.max(0, unkept - 1);
          } else if (event._tag === "Item" && event.content._tag === "ToolResult") {
            calls.delete(event.content.callId);
          }
        }
      });
    },
  };
});
export type Steps = Effect.Success<ReturnType<typeof makeSteps>>;
