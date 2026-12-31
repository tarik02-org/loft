import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { MyIssues, MyPulls } from "../CodingRpcs.ts";
import type { ChangedIssue, ChangedPull } from "../contract/Adapters.ts";
import type { ItemRef } from "../contract/Forge.ts";

/**
 * The open pull requests and issues that the person has to do with, on all accounts. They are read here for all windows
 * together, as hosts count what is asked of them.
 */
export class Mine extends Context.Service<
  Mine,
  {
    /** As they were read last. No host is asked. */
    readonly pulls: Effect.Effect<MyPulls>;
    /** Somebody looks at them: hosts are asked again, unless they were a moment ago. Ends once they have answered. */
    readonly lookAtPulls: Effect.Effect<void>;
    readonly issues: Effect.Effect<MyIssues>;
    readonly lookAtIssues: Effect.Effect<void>;
    /** Somebody has the app open, which has the count of pull requests, for as long as the scope lives. */
    readonly shown: Effect.Effect<void, never, Scope.Scope>;
    /** Loft itself has done something with one, which its host may say only later. */
    readonly note: (ref: ItemRef, done: "over" | "reviewed") => Effect.Effect<void>;
    /** The same of one that Loft has changed, as it is now. One of the account's own that is open again comes back. */
    readonly changed: (ref: ItemRef, now: ChangedPull | ChangedIssue) => Effect.Effect<void>;
  }
>()("@loft/plugin-coding/server/Mine") {}
