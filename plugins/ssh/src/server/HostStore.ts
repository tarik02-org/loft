import type { Stored } from "@loft/database/Store";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Host, HostId } from "../Host.ts";
import type { Shell } from "../Host.ts";

export const StoredHost = Schema.Struct({
  ...Struct.omit(Host.fields, ["isTrusted"]),
  /** The one that a person has trusted, as a file of known hosts has it. */
  key: Schema.NullOr(Schema.String),
});
export type StoredHost = typeof StoredHost.Type;

/** A file on its way to a host. */
export const HostUpload = Schema.Struct({
  id: Schema.String,
  hostId: HostId,
  /** Where it goes. */
  path: Schema.String,
  /** Where it is until it is whole. */
  part: Schema.String,
  size: Schema.Finite,
  written: Schema.Finite,
});
export type HostUpload = typeof HostUpload.Type;

/** The inventory, and which shells there are on it. */
export class HostStore extends Context.Service<
  HostStore,
  {
    /** By their names. */
    readonly all: Stored<ReadonlyArray<StoredHost>>;
    /** Adds it, or puts it in the place of the one with its ID. The key that is trusted is only changed by `trust`. */
    readonly put: (host: Omit<StoredHost, "key">) => Stored<void>;
    readonly rename: (id: HostId, name: string) => Stored<void>;
    readonly trust: (id: HostId, key: string) => Stored<void>;
    /** With what is said of its shells, and out of the ways to others. */
    readonly remove: (id: HostId) => Stored<void>;

    readonly shells: Stored<ReadonlyArray<Shell>>;
    readonly shell: (id: string) => Stored<Shell | undefined>;
    readonly pageOf: (id: HostId) => Stored<Shell | undefined>;
    readonly shellsOf: (id: HostId) => Stored<ReadonlyArray<Shell>>;
    /**
     * Has the shell stand in the place of the one with the terminal `instead`, or of none. Answers whether it does: not
     * where another one is there already.
     */
    readonly open: (shell: Shell, instead: TerminalId | null) => Stored<boolean>;
    readonly close: (id: string) => Stored<void>;

    readonly beginUpload: (upload: Omit<HostUpload, "written">) => Stored<void>;
    readonly upload: (id: string) => Stored<HostUpload | undefined>;
    /** It has come so far, which is told as it goes on. */
    readonly written: (id: string, to: number) => Stored<void>;
    readonly endUpload: (id: string) => Stored<void>;
    /** Those that nobody has gone on with since then, in milliseconds since the epoch. */
    readonly abandoned: (before: number) => Stored<ReadonlyArray<HostUpload>>;
  }
>()("@loft/plugin-ssh/server/HostStore") {}
