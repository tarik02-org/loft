import { MAX_SAVED, canBeSaved, markOf } from "@loft/domain/View";
import type { SaveViewValue, ViewNews, ViewsSaved } from "@loft/domain/View";
import { idOf, isDraft, othersAt, othersIn } from "@loft/plugin/host/viewValues";
import type { NotFound } from "@loft/domain/error";
import type { ListedStore, ViewAddress } from "@loft/plugin/client/view";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

import { makeSaveQueue } from "#/views/saveQueue.ts";
import { decodeJsonText, makeViewEntries, markSent, textOf, valueOf } from "#/views/viewEntries.ts";
import type { Entry } from "#/views/viewEntries.ts";

/** The server, as a store needs it. An owner is whose values they are: a project, the person, or the drafts. */
export interface ViewServer<Owner> {
  /**
   * Calls `onNews` with all there is and then with what changes, until what it answers is called. What this device has may
   * come first, often without the drafts, but not to who knows more already.
   */
  readonly watch: (
    owner: Owner,
    onNews: (news: ViewNews, isOfDevice?: boolean) => void,
    isKnown: boolean,
  ) => () => void;
  /** With `isLast`, the page may be gone before it is answered. It answers with what the server has otherwise. */
  readonly save: (
    owner: Owner,
    values: ReadonlyArray<SaveViewValue>,
    isLast: boolean,
  ) => Effect.Effect<ViewsSaved, NotFound | { readonly _tag: string }>;
  /** Whether these reach the server also if the page is gone in a moment. */
  readonly outlives: (owner: Owner, values: ReadonlyArray<SaveViewValue>) => boolean;
  /** Keeps on this device what the server could not be given, in place of what was kept before. */
  readonly keep: (owner: Owner, values: ReadonlyArray<SaveViewValue>) => void;
  /** What a page before this one had kept, once. */
  readonly takeKept: (owner: Owner) => ReadonlyArray<SaveViewValue>;
}

export interface OwnedStore extends ListedStore {
  /**
   * Reads what there is and hears of changes, until what it answers is called; then the rest is saved. `onWhole` is called
   * once the server has said it all. Both are called at once where that was before.
   */
  readonly open: (onReady: () => void, onWhole?: () => void) => () => void;
  /** Saves at once what is not saved yet: the page may be gone in a moment. */
  readonly flush: () => void;
}

/** What a page knows of one owner's views. `onIdle` is called when nobody has it open and all of it is saved. */
export function makeViewStore<Owner>(owner: Owner, server: ViewServer<Owner>, onIdle: () => void): OwnedStore {
  /** Whether it was read before: it can be opened again. */
  let isKnown = false;
  /** Whether this device keeps something for the server. */
  let isKept = false;
  const keepUnsaved = () => {
    const left = [...queue.all()];
    isKept = left.length > 0;
    server.keep(owner, left.map(valueOf).filter(canBeSaved));
  };

  const queue = makeSaveQueue<Entry>({
    most: MAX_SAVED,
    send: (batch, isLast) => save(batch, isLast),
    onSettled: (isLeft) => {
      if (isLeft || isKept) {
        keepUnsaved();
      }
    },
    onIdle: () => {
      if (openers.size === 0) {
        onIdle();
      }
    },
  });
  const entries = makeViewEntries((entry) => queue.waits(entry) || queue.timesOnWay(entry) > 0);
  const set = (address: ViewAddress, value: Schema.Json | undefined) => {
    const entry = entries.at(address);
    entries.change(entry, value);
    queue.add(entry);
    if (isDraft(address)) {
      // At once: a page that is killed before it is saved tells nobody.
      keepUnsaved();
    }
  };

  const saveTogether = (batch: ReadonlyArray<Entry>, isLast: boolean) => {
    // What is too large lives as long as the page does.
    const values = batch.map(valueOf).filter(canBeSaved);
    const arrived = markSent(batch);
    return (values.length === 0 ? Effect.succeed({ at: 0, otherwise: [] }) : server.save(owner, values, isLast)).pipe(
      Effect.map(({ at, otherwise }) => {
        arrived(queue.timesOnWay);
        for (const entry of batch) {
          entry.at = Math.max(entry.at, at);
          entry.wasKept = false;
        }
        for (const { tab, key, value } of otherwise) {
          const entry = entries.at({ tab, key });
          if (queue.waits(entry) || queue.timesOnWay(entry) > 1) {
            // The person has gone on here: the next one finds out by itself that it is not alone.
            entry.known = [];
          } else {
            entries.hear(entry, value, at);
          }
        }
        return false;
      }),
      // BOUNDARY: The owner supplies an open set of save errors; only a missing project makes retry pointless.
      Effect.catch((error) => Effect.succeed(error._tag !== "NotFound")),
    );
  };

  /**
   * Answers whether it is to be sent again. What was only kept goes as from a page that is left: somebody may be writing
   * there now, and theirs stays in its place.
   */
  const save = (batch: ReadonlyArray<Entry>, isLast: boolean) => {
    const [own, kept] = [batch.filter(({ wasKept }) => !wasKept), batch.filter(({ wasKept }) => wasKept)];
    const saving = [
      ...(own.length === 0 ? [] : [saveTogether(own, isLast)]),
      ...(kept.length === 0 ? [] : [saveTogether(kept, true)]),
    ];
    return Effect.map(Effect.all(saving), (areLeft) => areLeft.includes(true));
  };

  /** Keeps what was written of a draft elsewhere, for the person to say which one it is to be. */
  const putAside = ({ address, latest }: Entry, value: string) => {
    const other = Option.getOrUndefined(decodeJsonText(value));
    const at = othersAt(address);
    const others = othersIn(entries.at(at).latest);
    if (other !== undefined && !Equal.equals(latest, other) && !others.some((one) => Equal.equals(one, other))) {
      set(at, [...others, other]);
    }
  };
  /** Goes on with what a page before this one could not save. What only the device says is without most drafts. */
  const takeKept = (isOfDevice: boolean) => {
    const kept = server.takeKept(owner).filter(({ tab, key }) => !queue.waits(entries.at({ tab, key })));
    for (const { tab, key, value, known } of kept) {
      const entry = entries.at({ tab, key });
      const isNothingHere = entry.latest === undefined;
      const isAsItWas = known?.includes(markOf(textOf(entry))) === true;
      // Of all else, the last change counts. A draft may have gone on elsewhere, or have been sent, once the server says so.
      if (!isDraft(entry.address) || isAsItWas || (isNothingHere && (value === null || isOfDevice))) {
        const read = value === null ? Option.some(undefined) : decodeJsonText(value);
        // One that cannot be read is no wish to have none.
        if (Option.isSome(read)) {
          set(entry.address, read.value);
          entry.wasKept = isDraft(entry.address);
        }
        if (isNothingHere && known !== undefined) {
          // It may only be that nobody has said yet what there is. The server knows by these whether it is still what it was.
          entry.known = known;
        }
      } else if (value !== null) {
        putAside(entry, value);
      }
    }
    if (kept.length > 0 || isKept) {
      keepUnsaved();
    }
  };

  const flush = () => {
    queue.takeBack(({ address }) => isDraft(address));
    const values = [...queue.all()].filter(queue.waits).map(valueOf).filter(canBeSaved);
    if (isKept || !server.outlives(owner, values)) {
      // The page may be gone before the server has them, or is found to be away still.
      keepUnsaved();
    }
    queue.sendAll();
  };

  interface Opener {
    readonly onReady: () => void;
    readonly onWhole: (() => void) | undefined;
  }
  const openers = new Set<Opener>();
  /** What was heard since somebody has it open. */
  const heard = { some: false, all: false };
  let stopWatching: (() => void) | undefined;
  const onNews = (news: ViewNews, isOfDevice = false) => {
    entries.take(news);
    isKnown = true;
    const isFirst = !heard.some;
    const isWhole = !isOfDevice && !heard.all;
    heard.some = true;
    heard.all ||= isWhole;
    if (isFirst) {
      takeKept(isOfDevice);
    }
    for (const { onReady, onWhole } of openers) {
      if (isFirst) {
        onReady();
      }
      if (isWhole) {
        onWhole?.();
      }
    }
  };
  /** Once for all who have it open: of two whole lists, the one that was read first could come last. */
  const open: OwnedStore["open"] = (onReady, onWhole) => {
    const opener = { onReady, onWhole };
    openers.add(opener);
    if (openers.size === 1) {
      Object.assign(heard, { some: false, all: false });
      stopWatching = server.watch(owner, onNews, isKnown);
    } else {
      if (heard.some) {
        onReady();
      }
      if (heard.all) {
        onWhole?.();
      }
    }
    return () => {
      openers.delete(opener);
      if (openers.size === 0) {
        stopWatching?.();
      }
      if (queue.hasWaiting()) {
        flush();
      } else {
        queue.goOn();
      }
    };
  };
  /** How many hold it, who have it open together. */
  let holders = 0;
  let stopHolding: (() => void) | undefined;

  return {
    all: entries.drawn.getState,
    onAny: (onChange) => entries.drawn.subscribe(onChange),
    latest: entries.latest,
    shown: (address) => entries.drawn.getState().get(idOf(address)),
    set,
    subscribe: entries.subscribe,
    hold: () => {
      if (holders === 0) {
        stopHolding = open(() => undefined);
      }
      holders += 1;
      return () => {
        holders -= 1;
        if (holders === 0) {
          stopHolding?.();
        }
      };
    },
    open,
    flush,
  };
}
