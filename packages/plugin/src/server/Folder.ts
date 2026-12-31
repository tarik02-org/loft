import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * A folder on this server for what a plugin cannot keep in the database, such as a program that it has fetched. Another
 * server on the same database has one of its own, and a server that moves may come without it.
 */
export class Folder extends Context.Service<
  Folder,
  {
    /** Absolute, without a slash at its end. It is made as somebody asks for it. */
    readonly path: Effect.Effect<string>;
  }
>()("@loft/plugin/server/Folder") {}
