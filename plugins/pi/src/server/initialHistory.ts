import { createRegistry, Harness as PiHarness } from "@earendil-works/pi-durable";
import type { Conversation, EntryDraft, Harness } from "@earendil-works/pi-durable";
import { createModels } from "@earendil-works/pi-ai/models";
import type { EngineFailed, OpenOptions } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";

import { contextAt } from "./copyContext.ts";
import { fromPi } from "./pi.ts";
import { Storages } from "./storage/Storages.ts";

/** What another session knows, read beside whoever has it open: what was said there does not change. */
const readContext = Effect.fn("PiSession.readContext")(function* (native: string, at: string) {
  const storage = yield* (yield* Storages).open({ sessionId: native });
  const harness = yield* Effect.acquireRelease(
    fromPi("open", (context) =>
      PiHarness.open(storage, { models: createModels(), registry: createRegistry(), readOnly: true }, context),
    ),
    (opened) => Effect.ignore(fromPi("close", (context) => opened.close(context))),
  );
  return yield* contextAt(yield* fromPi("root", (context) => harness.root(context)), at);
}, Effect.scoped);

/** What a session knows as it begins. */
interface InitialHistory {
  /** Whether what another session knew is written just now, which nobody says. */
  readonly isCopying: () => boolean;
  /** Writes it, unless an earlier process has. */
  readonly begin: (
    harness: Harness,
    root: Conversation,
    from: Exclude<OpenOptions["from"], { readonly _tag: "Resume" }>,
  ) => Effect.Effect<void, EngineFailed, Storages>;
}

export const makeInitialHistory = Effect.fn("makeInitialHistory")(function* () {
  const runPromise = Effect.runPromiseWith(yield* Effect.context());
  let isCopying = false;

  const write = (harness: Harness, root: Conversation, drafts: ReadonlyArray<EntryDraft>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        isCopying = true;
      }),
      () =>
        fromPi("copy", (context) =>
          harness.commit(
            (tx) =>
              runPromise(
                // Each has its place after the one before.
                Effect.forEach(drafts, (draft) => Effect.promise(() => tx.appendEntry(root.id, draft)), {
                  discard: true,
                }),
              ),
            context,
          ),
        ),
      () =>
        Effect.sync(() => {
          isCopying = false;
        }),
    );

  const history: InitialHistory = {
    isCopying: () => isCopying,
    begin: Effect.fnUntraced(function* (harness, root, from) {
      // An earlier process may have begun it, and stopped before Loft heard of it.
      const { items: begun } = yield* fromPi("entries", (context) => root.entries({}, 1, undefined, context));
      if (begun.length > 0) {
        return;
      }
      if (from._tag === "Fork") {
        yield* write(harness, root, yield* readContext(from.native, from.at));
      } else if (from.seed !== undefined) {
        const { seed } = from;
        yield* fromPi("seed", (context) => root.reset(seed, context));
      }
    }),
  };
  return history;
});
