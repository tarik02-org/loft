import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What a thread shows at its calls beside what is in its items: by the calls, in the order in which it stands there. */
export type NotesOfCalls = ReadonlyMap<CallId, ReadonlyArray<string>>;

/** Tells it to who finds something in a thread. Somebody above knows it. */
export class CallNotes extends Context.Service<
  CallNotes,
  { readonly ofThread: (id: ThreadId) => Effect.Effect<NotesOfCalls> }
>()("@loft/server/search/CallNotes") {}
