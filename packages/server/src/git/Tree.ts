import type * as Effect from "effect/Effect";

/** Something in a tree of files. Its path is as it was written there, and not to be trusted. */
export interface Entry {
  readonly path: string;
  readonly kind: "file" | "link" | "submodule";
  readonly isExecutable: boolean;
  /** Names its content: of a link, where it leads. */
  readonly id: string;
}

/** Files of a repository, an archive or a server. */
export interface Tree<E> {
  readonly entries: ReadonlyArray<Entry>;
  /** The sizes of these, by `id`. */
  readonly measure: (ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, number>, E>;
  readonly read: (ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, Uint8Array>, E>;
}
