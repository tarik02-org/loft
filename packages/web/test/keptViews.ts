import type { ViewStore } from "@loft/plugin/client/view";
import type * as Schema from "effect/Schema";
import { createStore } from "zustand";

/** Keeps views as the app does, without a server. */
export function views(): ViewStore {
  const store = createStore<Readonly<Record<string, Schema.Json | undefined>>>(() => ({}));
  const read = ({ key }: { readonly key: string }) => store.getState()[key];
  return {
    latest: read,
    shown: read,
    set: ({ key }, value) => {
      store.setState({ [key]: value });
    },
    subscribe: (_address, onChange) => store.subscribe(onChange),
    hold: () => () => undefined,
  };
}
