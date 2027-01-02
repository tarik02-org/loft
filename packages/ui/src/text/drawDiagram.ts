/* oxlint-disable effecttsgo/unstable-api-usage -- Effect workers. */
import * as BrowserWorker from "@effect/platform-browser/BrowserWorker";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as RpcClient from "effect/rpc/RpcClient";

import type { Drawn } from "#/text/diagramOf.ts";
import { DiagramRefused, DiagramRpcs, DrawingFailed } from "#/text/diagramRpcs.ts";
import { fontFilesOf } from "#/text/fontFaces.ts";

/** One that takes longer is not drawn. */
const LONGEST = "4 seconds";
/** Nor one for which so long nothing has come of what draws it. */
const LONGEST_TO_COME = "30 seconds";
/** So many of the last ones are there at once when they come into sight again. */
const KEPT = 100;
/** So many are drawn at a time. */
const AT_ONCE = 2;

interface Diagram {
  readonly source: string;
  readonly width: number;
  readonly font: string;
  readonly size: number;
}

export type Outcome =
  /** With the fonts that it is set in, as styles. */
  { readonly _tag: "Drawn"; readonly drawn: Drawn; readonly fonts: string } | { readonly _tag: "Refused" };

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
    const { source, font } = diagram;
    const worker = yield* startWorker;
    const protocol = yield* RpcClient.makeProtocolWorker({ size: 1 }).pipe(
      Effect.provide(BrowserWorker.layer(() => worker)),
    );
    const client = yield* RpcClient.make(DiagramRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));

    const fonts = yield* client.prepare({ source, files: fontFilesOf(font, source) }).pipe(
      Effect.timeoutOrElse({
        duration: LONGEST_TO_COME,
        orElse: () => new DrawingFailed({ message: "What draws it did not come" }),
      }),
    );
    const drawn = yield* client
      .draw(diagram)
      .pipe(Effect.timeoutOrElse({ duration: LONGEST, orElse: () => new DiagramRefused() }));
    return { _tag: "Drawn", drawn, fonts } satisfies Outcome;
  },
  Effect.catchTag("DiagramRefused", () => Effect.succeed<Outcome>({ _tag: "Refused" })),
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

const refuse = (error: unknown) =>
  Effect.logWarning("A diagram could not be drawn", error).pipe(Effect.as<Outcome>({ _tag: "Refused" }));

/** What gets wider or narrower does so many times, and the diagram is drawn for the last one. */
const SETTLES = "120 millis";

/**
 * Draws a diagram beside the page, and tells how it was drawn before within the call. `isAgain` is for one that is there
 * and gets another width or font. Nobody is told once the answer is called.
 */
export function drawDiagram(diagram: Diagram, isAgain: boolean, tell: (outcome: Outcome) => void): () => void {
  const drawing = Cache.get(drawings, diagram).pipe(
    Effect.catchTag(["DrawingFailed", "RpcClientError", "WorkerError"], refuse),
    // A fault in the worker comes as a defect.
    Effect.catchDefect(refuse),
    Effect.map(tell),
  );
  return Effect.runCallback(isAgain ? Effect.delay(drawing, SETTLES) : drawing);
}
