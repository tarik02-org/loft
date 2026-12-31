import { MAX_KNOWN, markOf } from "@loft/domain/View";
import type { SaveViewValue, ViewMark, ViewNews } from "@loft/domain/View";
import { idOf, isDraft } from "@loft/plugin/host/viewValues";
import type { ListedStore, ViewAddress } from "@loft/plugin/client/view";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createStore } from "zustand";

const JsonText = Schema.fromJsonString(Schema.Json);
export const decodeJsonText = Schema.decodeUnknownOption(JsonText);
const encodeJsonText = Schema.encodeSync(JsonText);

export interface Entry {
  readonly address: ViewAddress;
  latest: Schema.Json | undefined;
  /** How many look at it who do not follow it. */
  lookers: number;
  /** Of a draft, as `SaveViewValue` has it. It goes by no clock: those of two devices are not the same. */
  known: ReadonlyArray<ViewMark>;
  /** Of a draft that a page before this one could not save, until the person writes there again. */
  wasKept: boolean;
  /** The number with which the server has said it, or has saved what is here. What has a lower one was so before. */
  at: number;
}

export const textOf = ({ latest }: Entry): string | null => (latest === undefined ? null : encodeJsonText(latest));
export const valueOf = (entry: Entry): SaveViewValue => ({
  ...entry.address,
  value: textOf(entry),
  ...(isDraft(entry.address) ? { known: entry.known } : {}),
});

/** What a page knows of somebody's views, and what of it is drawn. */
export function makeViewEntries(isPending: (entry: Entry) => boolean) {
  const entries = new Map<string, Entry>();
  /** What is drawn, which stays as it is while somebody looks and another page changes it. */
  const drawn = createStore<ReadonlyMap<string, Schema.Json>>(() => new Map());
  /** Whether the server has said what there is: what it did not name is not there. */
  let hasAll = false;

  const at = (address: ViewAddress): Entry => {
    const id = idOf(address);
    const known = entries.get(id);
    if (known !== undefined) {
      return known;
    }
    const entry: Entry = {
      address,
      latest: undefined,
      lookers: 0,
      known: hasAll && isDraft(address) ? [null] : [],
      wasKept: false,
      at: 0,
    };
    entries.set(id, entry);
    return entry;
  };
  const show = ({ address, latest }: Entry) => {
    const id = idOf(address);
    const now = drawn.getState();
    if (now.get(id) !== latest) {
      const others = [...now].filter(([other]) => other !== id);
      drawn.setState(new Map(latest === undefined ? others : [...others, [id, latest]]), true);
    }
  };
  /** Takes what the server has. */
  const hear = (entry: Entry, value: string | null, said: number) => {
    entry.at = said;
    if (isDraft(entry.address)) {
      entry.known = [markOf(value)];
    }
    entry.latest = value === null ? undefined : Option.getOrUndefined(decodeJsonText(value));
    if (entry.lookers === 0) {
      show(entry);
    }
  };

  const subscribe: ListedStore["subscribe"] = (address, onChange, { follows }) => {
    const entry = at(address);
    const id = idOf(address);
    const looks = follows ? 0 : 1;
    entry.lookers += looks;
    const unsubscribe = drawn.subscribe((now, before) => {
      if (now.get(id) !== before.get(id)) {
        onChange();
      }
    });
    return () => {
      unsubscribe();
      entry.lookers -= looks;
      if (entry.lookers === 0) {
        // Who looks next sees the latest.
        show(entry);
      }
    };
  };

  return {
    at,
    hear,
    drawn,
    subscribe,
    latest: (address: ViewAddress) => entries.get(idOf(address))?.latest,
    /** What a person did here. */
    change: (entry: Entry, value: Schema.Json | undefined) => {
      entry.latest = value;
      entry.wasKept = false;
      show(entry);
    },
    take: ({ isAll, at: said, values }: ViewNews) => {
      const isOurs = (entry: Entry) => isPending(entry) || entry.at > said;
      const told = new Set<Entry>();
      for (const { tab, key, value } of values) {
        const entry = at({ tab, key });
        told.add(entry);
        if (!isOurs(entry)) {
          hear(entry, value, said);
        }
      }
      if (isAll) {
        hasAll = true;
        for (const entry of entries.values()) {
          if (!told.has(entry) && !isOurs(entry) && (entry.latest !== undefined || isDraft(entry.address))) {
            hear(entry, null, said);
          }
        }
      }
    },
  };
}

/**
 * Drafts that are sent now: the server may have them soon, though nobody hears so, and nobody else has written there
 * then. It answers what to call once they are there, with how often each is on its way.
 */
export function markSent(entries: ReadonlyArray<Entry>): (timesOnWay: (entry: Entry) => number) => void {
  const drafts = entries
    .filter(({ address }) => isDraft(address))
    .map((entry) => ({ entry, mark: markOf(textOf(entry)) }));
  for (const { entry, mark } of drafts) {
    const [first = null, ...since] = entry.known;
    entry.known = [first, ...[...since, mark].slice(1 - MAX_KNOWN)];
  }
  return (timesOnWay) => {
    for (const { entry, mark } of drafts) {
      // Another one may be on its way behind it.
      entry.known = timesOnWay(entry) === 1 ? [mark] : [...entry.known, mark].slice(-MAX_KNOWN);
    }
  };
}
