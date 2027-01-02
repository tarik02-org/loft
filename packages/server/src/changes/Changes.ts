import type { News, Topic } from "@loft/domain/Change";
import { PluginId } from "@loft/domain/Plugin";
import { TerminalId } from "@loft/domain/Terminal";
import { ThreadId } from "@loft/domain/Thread";
import type { Topics } from "@loft/plugin/server/Tables";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

/** What a server says to the others on its database. It only hints at what is in a table, so one that is lost does no harm. */
export const OwnSignal = Schema.Union([
  Schema.Struct({
    /**
     * `free`: nobody has the thread any more. `wake`: there is something for its agent to do. `ordered`: a person wants
     * something of it, in `thread_orders`. `obeyed`: that is done.
     */
    kind: Schema.Literals(["free", "wake", "ordered", "obeyed"]),
    id: ThreadId,
  }),
  Schema.Struct({
    /**
     * `terminalWanted`: somebody types into a terminal that another server follows, and that one is to let it go.
     * `terminalFree`: no server follows a terminal any more that runs.
     */
    kind: Schema.Literals(["terminalWanted", "terminalFree"]),
    id: TerminalId,
  }),
  /** Skips one live retry delay. A missed hint just leaves the timer running. */
  Schema.Struct({ kind: Schema.Literal("retry"), id: ThreadId, wait: Schema.String }),
  Schema.Struct({
    /**
     * `pluginTurned`: a person turned a plugin on or off, or wants another build of it at once. `pluginUpdated`: there is a
     * newer one, which each server takes once its own agents have nothing to lose.
     */
    kind: Schema.Literals(["pluginTurned", "pluginUpdated"]),
    id: PluginId,
  }),
]);
export type OwnSignal = typeof OwnSignal.Type;

export type Signal =
  | OwnSignal
  /** A session or a token is over. The database says it, whichever server ended it. */
  | { readonly kind: "signedOut" }
  /** An access from outside may reach something else now, or do something else there. */
  | { readonly kind: "limited" };

/**
 * Says that something people see is not what it was. For what is in the database nobody has to call `tell`: the database
 * says so itself, also when another server wrote it. See `watchedTables.ts`.
 */
export class Changes extends Context.Service<
  Changes,
  {
    /** All topics at first, as nobody knows what a new listener has missed; then those that changed, or their rows. */
    readonly topics: Stream.Stream<ReadonlyArray<News>>;
    /** Threads whose row or items were written, by any server; `all` when some may have been missed. */
    readonly threads: Stream.Stream<ReadonlySet<ThreadId> | "all">;
    /** Whenever a thread shows another branch than before, or begins with one of another thread. */
    readonly turns: Stream.Stream<void>;
    /** Names this process among those on the database, for as long as it runs. */
    readonly server: string;
    /** How many separate database listeners on the changes channel this server currently holds. */
    readonly ownListeners: Effect.Effect<number>;
    /** Tells the other servers, once the transaction is over. */
    readonly signal: (signal: OwnSignal) => Effect.Effect<void>;
    /** What others said, from now on until the scope closes. `next` waits for the next one. */
    readonly signals: Effect.Effect<{ readonly next: Effect.Effect<Signal> }, never, Scope.Scope>;
    /** For what only this process knows. */
    readonly tell: (topic: Topic) => Effect.Effect<void>;
    /** Has the database tell of a plugin's tables too. While the scope is open, its topics are among all. */
    readonly watch: (plugin: PluginId, topics: Topics) => Effect.Effect<void, never, Scope.Scope>;
    /** As `tell`, by a plugin's own name for the topic. */
    readonly tellOf: (plugin: PluginId, topic: string) => Effect.Effect<void>;
  }
>()("@loft/server/changes/Changes") {}
