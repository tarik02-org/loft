import type { ConnectionFact } from "@loft/domain/ConnectionStatus";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

interface Trouble {
  readonly what: string;
  readonly at: number;
  /** When it was over; nothing while it goes on. */
  readonly until: number | null;
}

interface Seen {
  /** Since when it has answered without a break; nothing while it does not. */
  readonly since: number | null;
  readonly heardAt: number | null;
  readonly trouble: Trouble | null;
}
const UNSEEN: Seen = { since: null, heardAt: null, trouble: null };

const isUp = (seen: Seen, now: number): Seen =>
  seen.since !== null
    ? seen
    : {
        ...seen,
        since: now,
        trouble: seen.trouble === null ? null : { ...seen.trouble, until: seen.trouble.until ?? now },
      };
const isDown = ({ heardAt, trouble }: Seen, what: string, now: number): Seen => ({
  since: null,
  heardAt,
  // What goes wrong again and again is one trouble, from its beginning.
  trouble: { what, at: trouble?.until === null ? trouble.at : now, until: null },
});

export interface FactNames {
  /** What answers, and how that is said: `["Socket", "Connected"]`. */
  readonly up?: readonly [name: string, says: string];
  /** What it was heard with last: "Last event". */
  readonly heard: string;
}

/**
 * Remembers of each connection whether it answers and since when, for its `ConnectionStatus`. It is only in memory: a
 * server knows of those that it holds itself, and since it runs. `changed` is done after each change.
 */
export const makeLiveness = <Key extends string>(changed: Effect.Effect<void>) => {
  const all = new Map<Key, Seen>();
  const change = (key: Key, next: (seen: Seen, now: number) => Seen) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => {
      all.set(key, next(all.get(key) ?? UNSEEN, now));
      return changed;
    });
  return {
    up: (key: Key) => change(key, isUp),
    /** It has said something, and so it is up. */
    heard: (key: Key) => change(key, (seen, now) => ({ ...isUp(seen, now), heardAt: now })),
    down: (key: Key, what: string) => change(key, (seen, now) => isDown(seen, what, now)),
    /** This server does not hold it any more. */
    forget: (key: Key) =>
      Effect.suspend(() => {
        all.delete(key);
        return changed;
      }),
    isUp: (key: Key): boolean => (all.get(key)?.since ?? null) !== null,
    isKnown: (key: Key): boolean => all.has(key),
    factsOf: (key: Key, { up, heard }: FactNames): ReadonlyArray<ConnectionFact> => {
      const { since, heardAt, trouble } = all.get(key) ?? UNSEEN;
      return [
        ...(up === undefined || since === null
          ? []
          : [{ name: up[0], value: { _tag: "Text", text: up[1], since } } as const]),
        ...(heardAt === null
          ? []
          : [{ name: heard, value: { _tag: "Time", at: heardAt, what: null, until: null } } as const]),
        ...(trouble === null ? [] : [{ name: "Last trouble", value: { _tag: "Time", ...trouble } } as const]),
      ];
    },
  };
};
export type Liveness<Key extends string> = ReturnType<typeof makeLiveness<Key>>;
