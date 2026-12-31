import { Worker as Thread } from "node:worker_threads";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Worker from "effect/workers/Worker";
import { WorkerError, WorkerReceiveError } from "effect/workers/WorkerError";

import { ServerUrl } from "../site/serverUrl.ts";

/** Beside this module, or where the bundle has it. */
const WORKER = import.meta.url.endsWith(".ts") ? "./worker.ts" : "./shell/worker.mjs";
const MEMORY_MEGABYTES = 512;

/** How Effect's workers wrap what they say: that they are ready, or a message. */
const isWrapped = Schema.is(
  Schema.Union([Schema.Tuple([Schema.Literal(0)]), Schema.Tuple([Schema.Literal(1), Schema.Unknown])]),
);

export const failed = (message: string, cause?: unknown) =>
  new WorkerError({ reason: new WorkerReceiveError({ message, ...(cause === undefined ? {} : { cause }) }) });

/**
 * Effect's own platform for threads trusts how a worker wraps its messages, and asks it to end before it ends it. A
 * script may have taken its worker over, so here the first is checked and the second is not awaited.
 */
export const threads = Worker.makePlatform<Thread>()({
  setup: ({ scope, worker }) =>
    Effect.as(
      Scope.addFinalizer(
        scope,
        Effect.promise(() => worker.terminate()),
      ),
      worker,
    ),
  listen: ({ port, emit, deferred }) => {
    const end = (error: WorkerError) => {
      Deferred.doneUnsafe(deferred, Exit.fail(error));
    };
    return Effect.sync(() => {
      port.on("message", (message) => {
        if (isWrapped(message)) {
          emit(message);
        } else {
          end(failed("The shell broke"));
        }
      });
      port.on("messageerror", () => end(failed("The shell broke")));
      port.on("error", (error) => end(failed(error instanceof Error ? error.message : "The shell broke", error)));
      port.on("exit", () => end(failed("The shell ended")));
    });
  },
});

export const openThread = Layer.unwrap(
  Effect.map(ServerUrl, (url) =>
    Worker.layerSpawner(
      () =>
        new Thread(new URL(WORKER, url ?? import.meta.url), {
          // Nothing of the server's environment, where keys may be.
          env: {},
          resourceLimits: { maxOldGenerationSizeMb: MEMORY_MEGABYTES },
        }),
    ),
  ),
);
