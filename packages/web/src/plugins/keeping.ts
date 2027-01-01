import type { TabAddress } from "@loft/plugin/client/Tab";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { createStore } from "zustand";

/** What goes on of a tab above all projects and pages: `docs/internals/interface.md`. */
export interface Kept {
  /** Tabs with the same are kept as one. */
  readonly key: string;
  /** The one of them that was looked at last. */
  readonly address: TabAddress;
  /** Since when nobody looks; `undefined` while somebody does. */
  readonly awaySince: number | undefined;
}
type Looked = Pick<Kept, "key" | "address">;

/**
 * How many stay that nobody looks at. The one that was left first goes first. A phone is often on a network that is paid
 * by what goes over it, and what is kept may be sent a moving picture.
 */
const mostOn = (isPhone: boolean) => (isPhone ? 2 : 5);
/** And for how long, in milliseconds. */
export const LONGEST = 15 * 60_000;

/** What is kept, once it is known which tabs somebody looks at now. */
export function keptAfter(
  before: ReadonlyArray<Kept>,
  looked: ReadonlyArray<Looked>,
  now: number,
  most: number,
): ReadonlyArray<Kept> {
  const inSight = new Map(looked.map((one) => [one.key, { ...one, awaySince: undefined }]));
  const all = [
    ...before.map((one) => inSight.get(one.key) ?? { ...one, awaySince: one.awaySince ?? now }),
    ...[...inSight.values()].filter(({ key }) => !before.some((one) => one.key === key)),
  ];
  const away = all
    .flatMap(({ key, awaySince }) =>
      awaySince === undefined || now - awaySince >= LONGEST ? [] : [{ key, awaySince }],
    )
    .toSorted((one, other) => other.awaySince - one.awaySince)
    .slice(0, most);
  const stays = new Set(away.map(({ key }) => key));
  return all.filter(({ key, awaySince }) => awaySince === undefined || stays.has(key));
}

function makeKeeping() {
  const store = createStore<ReadonlyArray<Kept>>(() => []);
  const claims = new Set<Looked>();
  let isDue = false;
  let later: number | undefined;
  const arrange = () => {
    isDue = false;
    window.clearTimeout(later);
    const now = performance.now();
    const all = keptAfter(store.getState(), [...claims], now, mostOn(isPhoneNow()));
    store.setState(all, true);
    const away = all.flatMap(({ awaySince }) => (awaySince === undefined ? [] : [awaySince]));
    if (away.length > 0) {
      // oxlint-disable-next-line loft/shared-intervals -- A single alarm for the next tab to expire, not a periodic tick.
      later = window.setTimeout(arrange, Math.min(...away) + LONGEST - now);
    }
  };
  /** Not at once: as a person goes from one tab to the next, the first lets go only after the second has asked. */
  const arrangeSoon = () => {
    if (!isDue) {
      isDue = true;
      window.setTimeout(arrange, 0);
    }
  };
  return {
    store,
    /** Says that somebody looks at a tab, until what it answers is called. */
    look: (key: string, address: TabAddress) => {
      const claim = { key, address };
      claims.add(claim);
      arrangeSoon();
      return () => {
        claims.delete(claim);
        arrangeSoon();
      };
    },
    /** Lets go of it now, as its last tab was closed, or as there is nothing left to keep. */
    end: (key: string) => {
      for (const claim of claims) {
        if (claim.key === key) {
          claims.delete(claim);
        }
      }
      store.setState((all) => all.filter((one) => one.key !== key), true);
    },
  };
}

export const keeping = makeKeeping();
