import type { TerminalId } from "@loft/domain/Terminal";
import * as Bytes from "effect/Bytes";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { hiddenIn } from "../credentials/given.ts";
import type { Given } from "../credentials/given.ts";
import { makeMask } from "../secrets/mask.ts";
import type { Chunk } from "../secrets/mask.ts";
import type { TerminalOutput } from "./terminalOutput.ts";

/** Stores what a terminal prints in the order it comes, without what is to be hidden, until the scope closes. */
export const recordTerminal = Effect.fnUntraced(function* (output: TerminalOutput, id: TerminalId, given: Given) {
  const printed = yield* Queue.unbounded<Chunk, Cause.Done>();
  // Only a command that opens files has something to hide that is not known yet.
  const mask = given.hidden.length === 0 && given.openers.length === 0 ? undefined : makeMask(hiddenIn(given));
  // Whole or not at all: whoever follows it next goes on from what is stored.
  const keep = (chunks: ReadonlyArray<Chunk>) =>
    Effect.forEach(chunks, (chunk) => Effect.uninterruptible(output.keep(id, chunk)), { discard: true });
  const stored = yield* Stream.fromQueue(printed).pipe(
    // What came while the last write ran is written together.
    Stream.runForEachArray((chunks) =>
      keep(
        mask === undefined
          ? [{ bytes: Bytes.concat(chunks.map(({ bytes }) => bytes)), offset: chunks[0].offset }]
          : chunks.flatMap(mask.push),
      ),
    ),
    Effect.andThen(Effect.suspend(() => keep(mask?.end() ?? []))),
    Effect.forkScoped,
  );
  return {
    take: (bytes: Uint8Array, offset: number) => {
      Queue.offerUnsafe(printed, { bytes, offset });
    },
    /** Hides these too in all that comes from now on. */
    hide: (values: ReadonlyArray<string>) => mask?.hide(values),
    /** Once it prints nothing more: all of it is stored after this. */
    finish: Effect.andThen(Queue.end(printed), Fiber.join(stored)),
  };
});
