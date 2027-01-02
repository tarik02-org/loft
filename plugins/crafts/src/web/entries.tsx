import { DialogPresence } from "@loft/ui/dialogs";
import { makeAdded } from "@loft/plugin/Opening";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ReactNode } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

import type { Craft } from "../Craft.ts";
import type { CraftEntry } from "../contract/CraftEntries.ts";

interface Asked {
  readonly entry: CraftEntry;
  readonly craft: Pick<Craft, "id" | "title">;
  readonly projectId: ProjectId;
}

/** What other plugins do with crafts, and which of it somebody has chosen. */
export interface CraftEntriesHere {
  readonly entries: StoreApi<ReadonlyArray<CraftEntry>>;
  readonly asked: StoreApi<Asked | null>;
}

/** Takes what other plugins add, for as long as this one runs. */
export const makeEntries = Effect.fn("makeEntries")(function* () {
  const { add, changes } = yield* makeAdded<CraftEntry>();
  const here: CraftEntriesHere = { entries: createStore(() => []), asked: createStore(() => null) };
  yield* changes.pipe(
    Stream.runForEach((all) =>
      Effect.sync(() => {
        here.entries.setState(
          all.map(({ thing }) => thing),
          true,
        );
      }),
    ),
    Effect.forkScoped,
  );
  return { add, here };
});

/** Draws `children` with those that can be done now: one asks within the other, as each has a component for it. */
export function EntriesThere({
  of,
  children,
}: {
  readonly of: ReadonlyArray<CraftEntry>;
  readonly children: (there: ReadonlyArray<CraftEntry>) => ReactNode;
}): ReactNode {
  const [first, ...rest] = of;
  if (first === undefined) {
    return children([]);
  }
  return (
    <first.IsThere>
      {(isThere) => (
        <EntriesThere of={rest}>{(others) => children(isThere ? [first, ...others] : others)}</EntriesThere>
      )}
    </first.IsThere>
  );
}

/** The dialog of the one that somebody has chosen. It is not at the tab, whose menu may be gone by then, as on a phone. */
export function AskedEntry({ asked }: Pick<CraftEntriesHere, "asked">) {
  const now = useStore(asked);
  return (
    <DialogPresence>
      {now === null ? undefined : (
        <now.entry.Dialog
          projectId={now.projectId}
          craftId={now.craft.id}
          title={now.craft.title}
          onClose={() => {
            asked.setState(null, true);
          }}
        />
      )}
    </DialogPresence>
  );
}
