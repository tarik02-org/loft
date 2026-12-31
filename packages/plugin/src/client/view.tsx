import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { ViewsContext } from "../host/clientContexts.ts";
import type { Views } from "../host/clientContexts.ts";
import { coderOf, decodeView, draftAt, keyOf, othersAt, othersIn } from "../host/viewValues.ts";
import type { ViewSchema } from "../host/viewValues.ts";

// How a component keeps what a person opened, chose, scrolled to or wrote: over a reload, another project in
// between, and in another browser. The app has the store; what is here knows of no server.

/** Where a value is: the tab by its ID, or nothing for what is in none, and the names below it. */
export interface ViewAddress {
  readonly tab: string;
  readonly key: string;
}

/** Values of one owner, as JSON; `undefined` for one that is as at first. */
export interface ViewStore {
  /** The latest, also when another page has changed it. */
  readonly latest: (address: ViewAddress) => Schema.Json | undefined;
  /** The one to draw: what other pages change stays out of it while somebody looks, unless it is followed. */
  readonly shown: (address: ViewAddress) => Schema.Json | undefined;
  readonly set: (address: ViewAddress, value: Schema.Json | undefined) => void;
  readonly subscribe: (
    address: ViewAddress,
    onChange: () => void,
    options: { readonly follows: boolean },
  ) => () => void;
  /**
   * Goes on hearing and saving also when nobody looks, until what it answers is called: for who will set something later,
   * by what is the latest then.
   */
  readonly hold: () => () => void;
}

/** One whose values can be listed, as those of drafts are. */
export interface ListedStore extends ViewStore {
  /** Those to draw, by `idOf`. It is the same object until one of them changes. */
  readonly all: () => ReadonlyMap<string, Schema.Json>;
  readonly onAny: (onChange: () => void) => () => void;
}

const useViews = (): Views => {
  const views = useContext(ViewsContext);
  if (views === undefined) {
    throw new Error("Views are kept only in the app");
  }
  return views;
};

/** Puts a name before the keys below, so that the same component can be there twice. */
export function ViewScope({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  const views = useViews();
  const inside = useMemo(() => ({ ...views, path: [...views.path, name] }), [views, name]);
  return <ViewsContext value={inside}>{children}</ViewsContext>;
}

export type SetView<Value> = (next: Value | ((current: Value) => Value)) => void;

interface Place {
  readonly store: ViewStore;
  readonly tab: string;
  readonly key: string;
}

function useKeptAt<Value>({ store, tab, key }: Place, schema: ViewSchema<Value>, initial: Value, follows: boolean) {
  const first = useRef(initial);
  useLayoutEffect(() => {
    first.current = initial;
  });
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe({ tab, key }, onChange, { follows }),
    [store, tab, key, follows],
  );
  const json = useSyncExternalStore(subscribe, () => store.shown({ tab, key }));
  const decoded = useMemo(() => (json === undefined ? undefined : coderOf(schema).decode(json)), [schema, json]);
  const set = useCallback<SetView<Value>>(
    (next) => {
      const latest = decodeView(schema, store.latest({ tab, key }), first.current);
      // SAFETY: values are data that JSON can hold, so what is a function is the way to make one.
      const value = typeof next === "function" ? (next as (current: Value) => Value)(latest) : next;
      store.set({ tab, key }, coderOf(schema).encode(value));
    },
    [store, tab, key, schema],
  );
  return [decoded === undefined ? initial : Option.getOrElse(decoded, () => initial), set] as const;
}

const usePlace = (key: string): Place => {
  const { place, tab, path } = useViews();
  return { store: place, tab, key: keyOf([...path, key]) };
};

/** As `useState`, but kept: by its tab, the scopes it is in, and `key`. */
export const useView = <Value,>(key: string, schema: ViewSchema<Value>, initial: Value) =>
  useKeptAt(usePlace(key), schema, initial, false);

/**
 * As `useState`, for a person's taste, which is the same in all projects. Tabs share it by its name alone, which is
 * therefore one in the whole app, such as `changes/split`.
 */
export const usePreference = <Value,>(name: string, schema: ViewSchema<Value>, initial: Value) =>
  useKeptAt({ store: useViews().person, tab: "", key: name }, schema, initial, false);

/** How wide a pane is beside another one, for `SidePane`. Tabs share it by its name, as any preference. */
export function usePaneSize(name: string) {
  const [width, setWidth] = usePreference(`pane/${name}`, PaneWidth, null);
  return useMemo(() => ({ width, setWidth }), [width, setWidth]);
}
const PaneWidth = Schema.NullOr(Schema.Finite);

/** The store of what belongs to the project, for what goes on in it when nobody looks. */
export const usePlaceStore = (): ViewStore => useViews().place;

/** What `useDraft` has by that name at this moment. */
export const draftNow = <Value,>(store: ViewStore, name: string, schema: ViewSchema<Value>): Value | undefined =>
  decodeView<Value | undefined>(schema, store.latest(draftAt(name)), undefined);

/** Changes what `useDraft` has by that name, whether it is drawn or not. `undefined` lets go of it. */
export function changeDraft<Value>(
  store: ViewStore,
  name: string,
  schema: ViewSchema<Value>,
  to: (latest: Value | undefined) => Value | undefined,
): void {
  const at = draftAt(name);
  const next = to(decodeView<Value | undefined>(schema, store.latest(at), undefined));
  store.set(at, next === undefined ? undefined : coderOf(schema).encode(next));
}

/**
 * For what is half written. It belongs to its project and not to a tab, so it outlives that, and it follows what other
 * pages make of it: a message that was sent in one of them is gone here. `undefined` lets go of it.
 */
export function useDraft<Value>(name: string, schema: ViewSchema<Value>) {
  const store = usePlaceStore();
  const [draft] = useKeptAt<Value | undefined>({ store, ...draftAt(name) }, schema, undefined, true);
  const change = useCallback(
    (next: Value | undefined) => {
      changeDraft(store, name, schema, () => next);
    },
    [store, name, schema],
  );
  return [draft, change] as const;
}

/**
 * What was written of the same drafts elsewhere, while neither place knew of the other: none is thrown away without the
 * person. Those of several names belong together. `@loft/plugin/kit/OtherDraft` offers it.
 */
export const useOtherDraft = (names: ReadonlyArray<string>) => useOtherIn(usePlaceStore(), names);
/** The same of those in one store. */
export function useOtherIn(store: ViewStore, names: ReadonlyArray<string>) {
  // One value to go by. No name has a line break.
  const all = names.join("\n");
  return useMemo(() => {
    const places = all.split("\n").map((name) => {
      const at = draftAt(name);
      return { at, others: othersAt(at) };
    });
    /** Takes the last one away, with something in its place. */
    const take = (use: (at: ViewAddress, other: Schema.Json) => ReadonlyArray<Schema.Json>) => {
      for (const { at, others } of places) {
        const known = othersIn(store.latest(others));
        const other = known.at(-1);
        if (other !== undefined) {
          const left = [...known.slice(0, -1), ...use(at, other)];
          store.set(others, left.length === 0 ? undefined : left);
        }
      }
    };
    return {
      subscribe: (onChange: () => void) => {
        const ends = places.map(({ others }) => store.subscribe(others, onChange, { follows: true }));
        return () => {
          for (const end of ends) {
            end();
          }
        };
      },
      isThere: () => places.some(({ others }) => othersIn(store.shown(others)).length > 0),
      /** Puts it in the place of what is written here, which is the other one then. */
      change: () => {
        take((at, other) => {
          const here = store.latest(at);
          store.set(at, other);
          return here === undefined ? [] : [here];
        });
      },
      discard: () => {
        take(() => []);
      },
    };
  }, [store, all]);
}

/** Whether there is one now. */
export const useIsThere = ({ subscribe, isThere }: ReturnType<typeof useOtherDraft>): boolean =>
  useSyncExternalStore(subscribe, isThere);

function keptAt<Value>({ store, tab, key }: Place, schema: ViewSchema<Value>) {
  let last = decodeView<Value | undefined>(schema, store.shown({ tab, key }), undefined);
  return {
    read: () => last,
    write: (value: Value | undefined) => {
      if (!Equal.equals(value, last)) {
        last = value;
        store.set({ tab, key }, value === undefined ? undefined : coderOf(schema).encode(value));
      }
    },
  };
}

/** As `useRef`, but kept: for what changes often and is not drawn, such as where something is scrolled to. */
export function useViewRef<Value>(key: string, schema: ViewSchema<Value>) {
  const { store, tab, key: at } = usePlace(key);
  return useMemo(() => keptAt({ store, tab, key: at }, schema), [store, tab, at, schema]);
}

const Names = Schema.Array(Schema.String).pipe(
  Schema.decodeTo(
    Schema.ReadonlySet(Schema.String),
    SchemaTransformation.transform({
      decode: (names): ReadonlySet<string> => new Set(names),
      encode: (names): ReadonlyArray<string> => [...names],
    }),
  ),
);
const NONE: ReadonlySet<string> = new Set();

const useSet = ([names, set]: readonly [ReadonlySet<string>, SetView<ReadonlySet<string>>]) =>
  useMemo(
    () => ({
      names,
      has: (name: string) => names.has(name),
      toggle: (name: string) => {
        // By what is drawn, as whoever presses it does: another page, or this one before, may have left it otherwise.
        const isOn = names.has(name);
        set((current) => {
          const next = new Set(current);
          if (isOn) {
            next.delete(name);
          } else {
            next.add(name);
          }
          return next;
        });
      },
      set,
    }),
    [names, set],
  );

/** Names that are on, such as those of what is open: `has`, `toggle`, and `set` for all at once. */
export const useViewSet = (key: string, initial: ReadonlySet<string> = NONE) => useSet(useView(key, Names, initial));

/** As `useViewSet`, for a person's taste. */
export const usePreferenceSet = (name: string) => useSet(usePreference(name, Names, NONE));
