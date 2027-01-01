import * as Effect from "effect/Effect";
import { createElement, use } from "react";
import type { ComponentType, ReactNode } from "react";

import { PartMissing } from "#/trouble/missingPart.ts";

/** How long a part that did not come is not asked for again: until then all who wait for it are told. */
const TOLD = "1 second";

/** What each of the parts that are not here yet is asked for with, in the order in which they were named. */
const parts = new Set<Effect.Effect<void>>();

/** Loads what is not in what is loaded first. The browser has that as a promise. */
export const bring = <Part>(load: () => Promise<Part>): Effect.Effect<Part, PartMissing> =>
  Effect.tryPromise({ try: load, catch: (cause) => new PartMissing({ cause }) });

/** What is not in what is loaded first, as a hook: whoever asks for it waits only while it is not here. */
export function readLater<Part>(load: () => Promise<Part>): () => Part {
  /**
   * React waits for a promise, and it has to be the same one each time, also once the part is here: it tells what a
   * component waits for by the order. It takes the value at once from one that says that it has it.
   */
  let coming: (Promise<Part> & { status?: "fulfilled"; value?: Part }) | undefined;
  const loaded = bring(load).pipe(
    Effect.tap((part) =>
      Effect.sync(() => {
        if (coming !== undefined) {
          coming.status = "fulfilled";
          coming.value = part;
        }
        parts.delete(ahead);
      }),
    ),
    Effect.tapError(() =>
      Effect.sync(() => {
        coming = undefined;
      }).pipe(Effect.delay(TOLD), Effect.forkDetach),
    ),
  );
  const ask = () => (coming ??= Effect.runPromise(loaded));
  // BOUNDARY: Only a preload. React reads the same rejection or retries once the promise is cleared.
  const ahead = Effect.ignore(Effect.tryPromise(ask));
  parts.add(ahead);
  return function usePart() {
    return use(ask());
  };
}

/**
 * A component that is not in what is loaded first. React's `lazy` leaves its place empty for a moment also when the
 * component has come long ago; this one is then drawn at once.
 */
export function later<Props extends object>(load: () => Promise<ComponentType<Props>>): (props: Props) => ReactNode {
  const usePart = readLater(load);
  return function Later(props) {
    return createElement(usePart(), props);
  };
}

/** Once the page has nothing to do. Safari cannot tell when that is. */
export const idle = Effect.callback<void>((resume) => {
  const page: Partial<Window> = window;
  if (page.requestIdleCallback === undefined) {
    resume(Effect.sleep("200 millis"));
    return undefined;
  }
  const asked = page.requestIdleCallback(() => {
    resume(Effect.void);
  });
  return Effect.sync(() => {
    window.cancelIdleCallback(asked);
  });
});

/** Loads all parts that are not here yet, one after the other, so that none is waited for once it is wanted. */
export const loadParts: Effect.Effect<void> = Effect.gen(function* () {
  // Also those that are named only in one that comes meanwhile.
  for (const ahead of parts) {
    yield* idle;
    yield* ahead;
  }
});
