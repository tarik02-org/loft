import type { ProjectId } from "@loft/domain/Project";
import { othersOf, ViewValue } from "@loft/domain/View";
import type { ViewNews, ViewOwner } from "@loft/domain/View";
import type { ListedStore, ViewAddress, ViewStore } from "@loft/plugin/client/view";
import { idOf, isDraft } from "@loft/plugin/host/viewValues";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";

import { connection, isAwayNow } from "#/connection/connection.ts";
import { keepLast } from "#/connection/lastRead.ts";
import { fitsOutliving } from "#/connection/outliving.ts";
import { here } from "#/connection/place.ts";
import { following, loft, loftFor } from "#/connection/rpc.ts";
import { kindOf } from "#/connection/kept.ts";
import { asDrafts, asView } from "#/views/draftWire.ts";
import { keptViews } from "#/views/keptViews.ts";
import { makeViewStore } from "#/views/viewStore.ts";
import type { OwnedStore, ViewServer } from "#/views/viewStore.ts";

let ownId: string | undefined;
/** Made when it is asked for: a native app brings `crypto` along. */
const page = (): string => (ownId ??= crypto.randomUUID());
const device = () => Effect.runSync(here).device;
const kept = keptViews("unsaved", device, page);
/**
 * What was done last in a page that went, for the next one: a browser throws away what is written to `VIEWS` in that
 * moment, and it would show what was so before the last press.
 */
const lastLeft = keptViews("left", device, page);
/** For when somebody signs out. */
export const forgetKeptViews = () => {
  kept.clear();
  lastLeft.clear();
  recent.clear();
};

const OTHERS = othersOf("");
/** Not what is half written, as something secret may have been pasted into it. */
const isHalfWritten = (address: ViewAddress) => isDraft(address) || address.key.startsWith(OTHERS);
const mayBeKept = (one: ViewValue) => one.value !== null && !isHalfWritten(one);
const asValue = ({ tab, key, value }: ViewValue): ViewValue => ({ tab, key, value });
const VIEWS = kindOf("views", Schema.Array(ViewValue));
/** What this page has had of it, also the drafts, or what this device has, with what the page before this one did last. */
const lastOf = (owner: ViewOwner) =>
  Effect.gen(function* () {
    const hadHere = had.get(owner);
    if (hadHere !== undefined) {
      return [...hadHere.values()].map(({ value }) => value);
    }
    const last = yield* VIEWS.get(owner ?? "");
    const since = lastLeft.take(owner);
    if (last === undefined || since.length === 0) {
      return last;
    }
    const values = [...withThese(withThese(undefined, last), since.map(asValue)).values()].filter(mayBeKept);
    yield* Effect.forkDetach(VIEWS.set(owner ?? "", values));
    return values;
  });
/** What the server has of each owner, as far as it was read here. What it does not have yet is in `kept`. */
const had = new Map<ViewOwner, ReadonlyMap<string, { readonly at: number; readonly value: ViewValue }>>();
/** What was done here and is not in `VIEWS` yet, which is written now and then. */
const recent = new Map<ViewOwner, ReadonlyMap<string, ViewValue>>();
const withThese = (before: ReadonlyMap<string, ViewValue> | undefined, values: ReadonlyArray<ViewValue>) =>
  new Map([...(before ?? []), ...values.map((value) => [idOf(value), value] as const)]);
/** Without a number, it is on its way there. */
const noteHad = (owner: ViewOwner, { isAll, at, values }: Omit<ViewNews, "at"> & { readonly at?: number }) => {
  const known = had.get(owner);
  const before = isAll ? new Map([...(known ?? [])].filter(([, one]) => at !== undefined && one.at > at)) : known;
  // Without all of them, it would be kept as if there were no others.
  if (before !== undefined) {
    const next = new Map(before);
    for (const value of values) {
      const last = before.get(idOf(value))?.at ?? 0;
      if (at === undefined || last <= at) {
        next.set(idOf(value), { at: at ?? last, value });
      }
    }
    had.set(owner, next);
    keepLast(`views/${owner ?? ""}`, () => {
      const noted = recent.get(owner);
      return Effect.andThen(
        VIEWS.set(owner ?? "", [...(had.get(owner)?.values() ?? [])].map(({ value }) => value).filter(mayBeKept)),
        Effect.sync(() => {
          if (recent.get(owner) === noted) {
            recent.delete(owner);
            lastLeft.keep(owner, []);
          }
        }),
      );
    });
  }
};

const server: ViewServer<ViewOwner> = {
  watch: (owner, onNews, isKnown) => {
    let isHeard = false;
    const hearing = following(
      () => {
        return loft["views.watch"]({ owner, page: page() });
      },
      (news) =>
        Effect.sync(() => {
          isHeard = true;
          noteHad(owner, news);
          onNews(news);
        }),
    );
    // What this device has is there first, until the server says what is so by now.
    const reading = Effect.map(lastOf(owner), (last) => {
      const values = last ?? (isAwayNow() ? [] : undefined);
      if (isHeard) {
        return;
      }
      if (isKnown) {
        if (isAwayNow()) {
          // It has all of that, and what is not saved yet: nobody else would say that it can be shown.
          onNews({ isAll: false, at: 0, values: [] }, true);
        }
      } else if (values !== undefined) {
        onNews({ isAll: true, at: 0, values }, true);
      }
    });
    return Effect.runCallback(Effect.all([hearing, reading], { concurrency: "unbounded" }));
  },
  save: (owner, values, isLast) => {
    const saved = { owner, page: page(), values, isLast };
    const own = values.map(asValue);
    // Before it is answered, as the page may be gone by then. While the server is away, `kept` has them.
    if (connection.getState().isConnected) {
      recent.set(
        owner,
        withThese(
          recent.get(owner),
          own.filter((one) => !isHalfWritten(one)),
        ),
      );
      noteHad(owner, { isAll: false, values: own });
    }
    return Effect.tap((isLast ? loftFor(saved) : loft)["views.save"](saved), ({ at, otherwise }) =>
      Effect.sync(() => {
        noteHad(owner, { isAll: false, at, values: [...own, ...otherwise] });
      }),
    );
  },
  outlives: (owner, values) =>
    connection.getState().isConnected && fitsOutliving({ owner, page: page(), values, isLast: true }),
  keep: kept.keep,
  takeKept: kept.take,
};

const DRAFTS = "drafts";
const ofDrafts: ViewServer<typeof DRAFTS> = {
  watch: (_owner, onNews, isKnown) => {
    const stop = Effect.runCallback(
      following(
        () => {
          return loft["drafts.watch"]({ page: page() });
        },
        ({ isAll, at, values }) =>
          Effect.sync(() => {
            onNews({ isAll, at, values: values.map(asView) });
          }),
      ),
    );
    if (!isKnown && connection.getState().isFromLast) {
      // None is kept, as with those above. Only what was never saved is there to go on with.
      onNews({ isAll: true, at: 0, values: [] }, true);
    }
    return stop;
  },
  save: (_owner, values, isLast) => {
    const saved = { page: page(), values: asDrafts(values), isLast };
    return Effect.map((isLast ? loftFor(saved) : loft)["drafts.save"](saved), ({ at, otherwise }) => ({
      at,
      otherwise: otherwise.map(asView),
    }));
  },
  outlives: (_owner, values) =>
    connection.getState().isConnected && fitsOutliving({ page: page(), values: asDrafts(values), isLast: true }),
  keep: kept.keep,
  takeKept: kept.take,
};

/** Those that are open, or still have something to save. */
const stores = new Map<ViewOwner, OwnedStore>();
const storeOf = (owner: ViewOwner, last?: OwnedStore): OwnedStore => {
  const known = stores.get(owner);
  if (known !== undefined) {
    return known;
  }
  const store =
    last ??
    makeViewStore(owner, server, () => {
      stores.delete(owner);
    });
  stores.set(owner, store);
  return store;
};

/** Drops what is kept of projects that are gone. */
export const dropViews = (left: ReadonlySet<string>): Effect.Effect<void> => VIEWS.dropOthers(new Set([...left, ""]));

/** Calls it as the person leaves this place, until what it answers is called. */
export const onLeaving = (save: () => void): (() => void) => Effect.runSync(here).onLeaving(save);

/** Has it open for as long as the component is there. */
const opened = (
  store: OwnedStore,
  onReady: () => void,
  { onWhole, onLeft }: { readonly onWhole?: () => void; readonly onLeft?: () => void } = {},
) => {
  const close = store.open(onReady, onWhole);
  const stop = onLeaving(() => {
    store.flush();
    onLeft?.();
  });
  return () => {
    stop();
    close();
  };
};

/**
 * The views of a project, or of the person with `null`; nothing until they were read. A component that was hidden goes on
 * with those it had. They are whole once the server has said them all: this device keeps no drafts.
 */
export function useViewStore(owner: ProjectId | null): {
  readonly store: ViewStore | undefined;
  readonly isWhole: boolean;
} {
  const [ready, setReady] = useState<ViewStore>();
  const [whole, setWhole] = useState<ViewStore>();
  const last = useRef<{ readonly owner: ProjectId | null; readonly store: OwnedStore }>(undefined);
  useEffect(() => {
    const store = storeOf(owner, last.current?.owner === owner ? last.current.store : undefined);
    last.current = { owner, store };
    return opened(
      store,
      () => {
        setReady(store);
      },
      {
        onWhole: () => {
          setWhole(store);
        },
        onLeft: () => {
          lastLeft.keep(owner, [...(recent.get(owner)?.values() ?? [])]);
        },
      },
    );
  }, [owner]);
  return { store: ready, isWhole: ready !== undefined && whole === ready };
}

/** Does something with the views of a project, also where nobody has it open. */
export const withViews = (
  projectId: ProjectId,
  use: (store: ViewStore) => void,
  when: "ready" | "whole" = "ready",
): void => {
  const store = storeOf(projectId);
  const opening: { close?: () => void; isUsed?: true } = {};
  const run = () => {
    use(store);
    opening.isUsed = true;
    opening.close?.();
  };
  opening.close = when === "whole" ? store.open(() => undefined, run) : store.open(run);
  // Where somebody has it open already it was ready before that could be closed.
  if (opening.isUsed) {
    opening.close();
  }
};

/** How long views that were asked for ahead wait for their page. */
const PATIENCE = "10 seconds";

/** Asks for the views of a project that somebody is about to open. Its page would ask for them some moments later. */
export const viewsAhead = (projectId: ProjectId): Effect.Effect<void> =>
  Effect.suspend(() =>
    stores.has(projectId)
      ? Effect.void
      : Effect.acquireUseRelease(
          Effect.sync(() => storeOf(projectId).open(() => undefined)),
          () => Effect.sleep(PATIENCE),
          (close) => Effect.sync(close),
        ),
  );

const drafts = makeViewStore(DRAFTS, ofDrafts, () => undefined);
/**
 * What the person has begun and not sent, wherever they are. It is there before it was read, so that nobody waits for
 * the app where drafts cannot be: they come as those of other pages do.
 */
export function useDraftStore(): ListedStore {
  useEffect(() => opened(drafts, () => undefined), []);
  return drafts;
}
