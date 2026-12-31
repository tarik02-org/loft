import * as Schema from "effect/Schema";
import { useCallback, useContext, useMemo, useSyncExternalStore } from "react";

import { DraftsContext } from "../host/clientContexts.ts";
import {
  coderOf,
  decodeView,
  draftAt,
  draftName,
  isDraft,
  othersAt,
  othersIn,
  partsOfName,
} from "../host/viewValues.ts";
import type { ViewSchema } from "../host/viewValues.ts";
import { useOtherIn } from "./view.tsx";
import type { ListedStore } from "./view.tsx";

// What somebody has filled in and not saved or sent yet, on the server and by itself: it is there on every device until
// they send or remove it. What is half written within something, such as a thread, is kept by `useDraft` of `view`.

/** One of a kind, which for a plugin's own is its ID, a slash and a word: `automation/automation`. */
export interface Draft<Content> {
  readonly id: string;
  /** The project that it is for; none where that is gone. */
  readonly at: string | null;
  /** When it was begun, by which it has its place in a list. */
  readonly since: number;
  readonly content: Content;
}
export type DraftBody<Content> = Omit<Draft<Content>, "id">;

// Made once for each kind of content, as what is decoded is remembered by its schema.
const bodies = new WeakMap<object, unknown>();
export function bodyOf<Content>(content: ViewSchema<Content>): ViewSchema<DraftBody<Content>> {
  const known = bodies.get(content);
  if (known !== undefined) {
    // SAFETY: it was made of this schema below.
    return known as ViewSchema<DraftBody<Content>>;
  }
  const body = Schema.Struct({ at: Schema.NullOr(Schema.String), since: Schema.Finite, content });
  bodies.set(content, body);
  return body;
}

export const placeOf = (kind: string, id: string) => draftAt(draftName(kind, id));

export const useDraftStore = (): ListedStore => {
  const store = useContext(DraftsContext);
  if (store === undefined) {
    throw new Error("Drafts are kept only in the app");
  }
  return store;
};

/** Those of a kind, the last one to be begun first. One that a newer version has written otherwise is not there. */
export function draftsIn<Content>(
  all: ReadonlyMap<string, Schema.Json>,
  kind: string,
  content: ViewSchema<Content>,
): ReadonlyArray<Draft<Content>> {
  const schema = bodyOf(content);
  return [...all]
    .flatMap(([at, json]) => {
      const [tab = "", key = ""] = at.split("\n");
      const name = isDraft({ tab, key }) ? partsOfName(key) : undefined;
      const body =
        name?.kind === kind ? decodeView<DraftBody<Content> | undefined>(schema, json, undefined) : undefined;
      return name === undefined || body === undefined ? [] : [{ id: name.id, ...body }];
    })
    .toSorted((one, other) => other.since - one.since);
}
export function useDrafts<Content>(kind: string, content: ViewSchema<Content>): ReadonlyArray<Draft<Content>> {
  const store = useDraftStore();
  const all = useSyncExternalStore(store.onAny, store.all);
  return useMemo(() => draftsIn(all, kind, content), [all, kind, content]);
}

interface DraftRef {
  readonly kind: string;
  readonly id: string;
}

/**
 * Changes one, or begins it, as what it was is `undefined` then. With `undefined` it goes, as it was sent or saved: if it
 * was written elsewhere too, that is there in its place.
 */
export function changeDraftOf<Content>(
  store: ListedStore,
  { kind, id }: DraftRef,
  content: ViewSchema<Content>,
  to: (latest: DraftBody<Content> | undefined) => DraftBody<Content> | undefined,
): void {
  const at = placeOf(kind, id);
  const schema = bodyOf(content);
  const next = to(decodeView<DraftBody<Content> | undefined>(schema, store.latest(at), undefined));
  if (next !== undefined) {
    store.set(at, coderOf(schema).encode(next));
  } else if (store.latest(at) !== undefined) {
    store.set(at, undefined);
  }
}

/** Removes one with all that was written of it, and answers with how that is taken back. */
export function removeDraft(store: ListedStore, { kind, id }: DraftRef): () => void {
  const at = placeOf(kind, id);
  const others = othersAt(at);
  const before = [...othersIn(store.latest(others)), ...[store.latest(at)].filter((one) => one !== undefined)];
  for (const address of [others, at]) {
    if (store.latest(address) !== undefined) {
      store.set(address, undefined);
    }
  }
  return () => {
    // Something may be written there by now, which stays then.
    const isFree = store.latest(at) === undefined;
    const beside = [...othersIn(store.latest(others)), ...(isFree ? before.slice(0, -1) : before)];
    if (isFree) {
      store.set(at, before.at(-1));
    }
    if (beside.length > 0) {
      store.set(others, beside);
    }
  };
}

/** One by its ID, also before there is anything in it. */
export function useDraftOf<Content>(kind: string, id: string, content: ViewSchema<Content>) {
  const store = useDraftStore();
  const at = useMemo(() => placeOf(kind, id), [kind, id]);
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe(at, onChange, { follows: true }),
    [store, at],
  );
  const json = useSyncExternalStore(subscribe, () => store.shown(at));
  const draft = decodeView<DraftBody<Content> | undefined>(bodyOf(content), json, undefined);
  const change = useCallback(
    (to: (latest: DraftBody<Content> | undefined) => DraftBody<Content> | undefined) => {
      changeDraftOf(store, { kind, id }, content, to);
    },
    [store, kind, id, content],
  );
  return [draft, change] as const;
}

/** What was written of one elsewhere, while neither place knew of the other: as `useOtherDraft` of `view`. */
export const useOtherOf = (kind: string, id: string) => useOtherIn(useDraftStore(), [draftName(kind, id)]);
