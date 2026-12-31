import type { CallId } from "@loft/domain/CallId";
import type { Citation } from "@loft/domain/Citation";
import type { NotFound } from "@loft/domain/error";
import type { Fragment, Reference, Selected, ShownReference } from "@loft/domain/Reference";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Telling } from "../history/told.ts";

export interface Quoted {
  readonly reference: Reference;
  /** The words are there. Otherwise it is the message that was being answered. */
  readonly isQuoted: boolean;
}

/**
 * Exact places in threads: `docs/internals/history.md`. Whoever lets an agent have one has looked whether it may read
 * the thread.
 */
export class References extends Context.Service<
  References,
  {
    /**
     * The place of what a person selected in a version of the thread that it shows now or did before. For whoever has
     * limits, `tell` says what they are told of an item, here and below.
     */
    readonly find: (selected: Selected, tell?: Telling) => Effect.Effect<Reference, NotFound>;
    readonly read: (fragment: Fragment, tell?: Telling) => Effect.Effect<ShownReference, NotFound>;
    /** What a message keeps of a place that it quotes. */
    readonly cite: (fragment: Fragment, tell?: Telling) => Effect.Effect<Citation, NotFound>;
    /**
     * Where the words stand that an agent gives as a reason, in what its thread showed before the call: in messages of
     * the person first, and in later ones before earlier ones. If they are nowhere, it is the message that the agent
     * was answering. Nothing if the thread does not show the call.
     */
    readonly quoted: (
      call: { readonly threadId: ThreadId; readonly callId: CallId },
      reason: string,
    ) => Effect.Effect<Quoted | undefined>;
    /**
     * The same where nobody knows the call any more, and so only the words. With `isBeginning`, a text has to begin with
     * them.
     */
    readonly quotedIn: (
      threadId: ThreadId,
      reason: string,
      options?: { readonly isBeginning: boolean },
    ) => Effect.Effect<Quoted | undefined>;
  }
>()("@loft/server/references/References") {}
