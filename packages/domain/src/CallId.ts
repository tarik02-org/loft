import * as Schema from "effect/Schema";

/**
 * What a call of a tool goes by, once in a thread. The engine gives it, and where another session of the thread could
 * have the same one, Loft adds to it. It is not `call-1`, by which an agent knows a call that it went on without.
 */
export const CallId = Schema.String.pipe(Schema.brand("CallId"));
export type CallId = typeof CallId.Type;

/** What the call with a number of a script goes by. */
export const callOfScript = (script: CallId, n: number): CallId => CallId.make(`${script}/c${n}`);
/** The script that has made a call, of one that a script made. */
export const callerOf = (id: CallId): CallId => CallId.make(id.slice(0, id.lastIndexOf("/c")));
/** The agent's own call that a call belongs to: that itself, or the script that made it. */
export const outermost = (id: CallId): CallId => CallId.make(id.split("/", 1)[0] ?? id);
