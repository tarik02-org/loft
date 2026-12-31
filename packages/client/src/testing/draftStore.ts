import type { ListedStore } from "@loft/plugin/client/view";
import { idOf } from "@loft/plugin/host/viewValues";
import type * as Schema from "effect/Schema";
import { createStore } from "zustand";

import type { MessageDraft } from "../message/drafts.ts";

/** Keeps drafts as the app does, without a server. */
export const draftStore = (): ListedStore => {
  const store = createStore<ReadonlyMap<string, Schema.Json>>(() => new Map());
  const read = (at: { readonly tab: string; readonly key: string }) => store.getState().get(idOf(at));
  return {
    all: store.getState,
    onAny: (onChange) => store.subscribe(onChange),
    latest: read,
    shown: read,
    set: (at, value) => {
      const others = [...store.getState()].filter(([id]) => id !== idOf(at));
      store.setState(new Map(value === undefined ? others : [...others, [idOf(at), value]]), true);
    },
    subscribe: (_at, onChange) => store.subscribe(onChange),
    hold: () => () => undefined,
  };
};

export const written = (text: string): MessageDraft => ({
  document: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
  files: [],
});
