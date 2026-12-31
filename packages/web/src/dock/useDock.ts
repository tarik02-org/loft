import { useState, useSyncExternalStore } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";
import { makeSteady } from "@loft/utils/steady";

/** Tells of all that changes in the dock, and in what is remembered of it. */
export const onDockChange = (dock: Arrangement) => (listener: () => void) => {
  const subscription = dock.api.onDidLayoutChange(listener);
  const unfollow = dock.store.subscribe(listener);
  return () => {
    subscription.dispose();
    unfollow();
  };
};

/**
 * What is so in the dock, and after each change to it: which tabs there are, where, and which is active. The dock stays
 * one object that changes within, so the React Compiler would keep what a component has read of it by itself. `read`
 * answers with data, such as IDs, and not with panels.
 */
export function useDock<Value>(dock: Arrangement, read: (dock: Arrangement) => Value): Value {
  const [steady] = useState(makeSteady<Value>);
  return useSyncExternalStore(onDockChange(dock), () => steady(read(dock)));
}
