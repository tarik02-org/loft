import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { usePreference } from "@loft/plugin/client/view";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useCallback, useContext, useSyncExternalStore } from "react";

import type { Folds } from "#/projects/threadList.ts";

const FOLDS_KEY = "sidebar/folds";
const FoldsKept = Schema.Record(Schema.String, Schema.Boolean);
const decodeFolds = Schema.decodeUnknownOption(FoldsKept);
const NO_FOLDS: Folds = {};

/** Which projects are folded in the sidebar. */
export const useFolds = () => usePreference(FOLDS_KEY, FoldsKept, NO_FOLDS);

const foldEntry = (raw: Schema.Json | undefined, id: string): boolean | undefined =>
  Option.match(decodeFolds(raw), { onNone: () => undefined, onSome: (folds) => folds[id] });

/**
 * The stored fold override of a single project. Only re-renders when this project's own entry changes,
 * so toggling one branch leaves all sibling rows untouched.
 */
export function useFoldOf(id: string): readonly [boolean | undefined, (open: boolean) => void] {
  const views = useContext(ViewsContext);
  if (views === undefined) {
    throw new Error("Views are kept only in the app");
  }
  const { person } = views;
  const subscribe = useCallback(
    (onChange: () => void) => person.subscribe({ tab: "", key: FOLDS_KEY }, onChange, { follows: false }),
    [person],
  );
  const value = useSyncExternalStore(subscribe, () => foldEntry(person.shown({ tab: "", key: FOLDS_KEY }), id));
  const set = useCallback(
    (open: boolean) => {
      const current = Option.getOrElse(decodeFolds(person.latest({ tab: "", key: FOLDS_KEY })), () => NO_FOLDS);
      person.set({ tab: "", key: FOLDS_KEY }, { ...current, [id]: open });
    },
    [person, id],
  );
  return [value, set] as const;
}

/** Clears explicit fold overrides for the given ancestor IDs without subscribing to fold changes. */
export function useUnfoldAncestors() {
  const views = useContext(ViewsContext);
  if (views === undefined) {
    throw new Error("Views are kept only in the app");
  }
  const { person } = views;
  return useCallback(
    (ids: ReadonlySet<string>) => {
      if (ids.size === 0) {
        return;
      }
      const current = decodeFolds(person.latest({ tab: "", key: FOLDS_KEY }));
      if (Option.isNone(current)) {
        return;
      }
      let changed = false;
      const next: Record<string, boolean> = { ...current.value };
      for (const id of ids) {
        if (next[id] === false) {
          delete next[id];
          changed = true;
        }
      }
      if (changed) {
        person.set({ tab: "", key: FOLDS_KEY }, next);
      }
    },
    [person],
  );
}
