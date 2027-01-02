import * as Cache from "effect/Cache";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { Answer, Asked } from "#/text/diagram.worker.ts";
import { fontFilesOf } from "#/text/fontFaces.ts";

/** One that takes longer is not drawn. */
const LONGEST = "4 seconds";
/** Nor one for which so long nothing has come of what draws it. */
const LONGEST_TO_COME = "30 seconds";
/** So many of the last ones are there at once when they come into sight again. */
const KEPT = 100;
/** So many are drawn at a time. */
const AT_ONCE = 2;

type Diagram = Omit<Asked, "files">;
export type Outcome = Extract<Answer, { readonly _tag: "Drawn" | "Refused" }>;

/** What draws did not come, or has a fault. */
class DrawingFailed extends Schema.TaggedError<DrawingFailed>()("DrawingFailed", { message: Schema.String }) {}

const startWorker = Effect.acquireRelease(
  Effect.sync(() => new Worker(new URL("./diagram.worker.ts", import.meta.url), { type: "module" })),
  (worker) =>
    Effect.sync(() => {
      worker.terminate();
    }),
);

const turns = Semaphore.makeUnsafe(AT_ONCE);

const draw = Effect.fnUntraced(
  function* (diagram: Diagram) {
    const worker = yield* startWorker;
    const begun = yield* Deferred.make<void>();
    const ended = yield* Deferred.make<Outcome, DrawingFailed>();
    const fail = (message: string) => Deferred.doneUnsafe(ended, Effect.fail(new DrawingFailed({ message })));

    worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
      if (data._tag === "Begins") {
        Deferred.doneUnsafe(begun, Effect.void);
      } else if (data._tag === "Broken") {
        fail(data.why);
      } else {
        Deferred.doneUnsafe(ended, Effect.succeed(data));
      }
    });
    worker.addEventListener("error", ({ message }) => {
      fail(message);
    });

    const asked: Asked = { ...diagram, files: fontFilesOf(diagram.font, diagram.source) };
    worker.postMessage(asked, {});

    const tooLong = Deferred.await(begun).pipe(
      Effect.andThen(Effect.sleep(LONGEST)),
      Effect.as<Outcome>({ _tag: "Refused" }),
    );
    return yield* Effect.raceFirst(Deferred.await(ended), tooLong).pipe(
      Effect.timeoutOrElse({
        duration: LONGEST_TO_COME,
        orElse: () => new DrawingFailed({ message: "What draws it did not come" }),
      }),
    );
  },
  Effect.scoped,
  Semaphore.withPermits(turns, 1),
);

const drawings = Effect.runSync(
  Cache.makeWith(draw, {
    capacity: KEPT,
    // What did not come may come the next time.
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 day" : 0),
  }),
);

/** What gets wider or narrower does so many times, and the diagram is drawn for the last one. */
const SETTLES = "120 millis";

/**
 * Draws a diagram beside the page, and tells how it was drawn before within the call. `isAgain` is for one that is there
 * and gets another width or font. Nobody is told once the answer is called.
 */
export function drawDiagram(diagram: Diagram, isAgain: boolean, tell: (outcome: Outcome) => void): () => void {
  const drawing = Cache.get(drawings, diagram).pipe(
    Effect.catchTag("DrawingFailed", (error) =>
      Effect.logWarning("A diagram could not be drawn", error).pipe(Effect.as<Outcome>({ _tag: "Refused" })),
    ),
    Effect.map(tell),
  );
  return Effect.runCallback(isAgain ? Effect.delay(drawing, SETTLES) : drawing);
}
