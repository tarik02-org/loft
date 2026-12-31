import { Opening } from "@loft/plugin/Opening";
import type * as Effect from "effect/Effect";

/** How much of what a plan allows is used, in one window of time. */
export interface UsageLimit {
  /** Whose it is, behind a provider that has several accounts; `null` where there is one. */
  readonly account: string | null;
  /** What its maker calls the models that share it, such as `Opus`; `null` for all of them. */
  readonly pool: string | null;
  /** Those of a pool, by the names that the provider has for them; `null` where nobody can say which they are. */
  readonly models: ReadonlyArray<string> | null;
  /** How long the window is, in milliseconds; `null` where nobody says. */
  readonly window: number | null;
  /** The part that is used, from 0 to 1; `null` where nobody says, which is not the same as nothing. */
  readonly used: number | null;
  /** When the window begins anew, in milliseconds since the epoch. */
  readonly until: number | null;
  /** Whether requests are refused for it now. */
  readonly isReached: boolean;
  /** When it was so, where that is not now, in milliseconds since the epoch. */
  readonly heardAt?: number;
  /** Why it could not be asked for anew, for a person, if they can do something about it. */
  readonly problem?: string;
}

/** What is known of a provider before it is asked. */
export interface KnownBefore {
  /** Its limits as they were heard last, with when that was. */
  readonly limits: ReadonlyArray<UsageLimit>;
  /** What was heard before this moment is too old for who asks, in milliseconds since the epoch. */
  readonly oldBefore: number;
}
export const NOTHING_BEFORE: KnownBefore = { limits: [], oldBefore: 0 };

/** What a plugin can ask for limits. Nothing here asks a model anything, and what cannot be asked is no failure. */
export interface LimitSource {
  /** The providers that it can ask, by what the IDs of their models begin with. */
  readonly providers: Effect.Effect<ReadonlyArray<string>>;
  /**
   * All limits of one of these as they are now; nothing if it did not say. `starts` is whether a program may be started
   * for it: a person looks at the page. Otherwise only one is asked that runs already.
   */
  readonly ask: (
    provider: string,
    starts: boolean,
    before: KnownBefore,
  ) => Effect.Effect<ReadonlyArray<UsageLimit> | undefined>;
}

/**
 * The limits of providers. It is there while the plugin `usage` runs, so add to it by `whileThere`: without it nobody
 * wants to know.
 */
export class Limits extends Opening<
  Limits,
  LimitSource,
  {
    /** For what a provider says by itself, such as with an answer of a model. Those that it does not speak of stay. */
    readonly told: (provider: string, limits: ReadonlyArray<UsageLimit>) => Effect.Effect<void>;
  }
>()("usage/Limits") {}
