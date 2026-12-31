import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { Server } from "../Browser.ts";
import type { ServerId } from "../Browser.ts";

/** An Aperture as it is kept, with the ID of its workspace there. */
export const StoredServer = Schema.Struct({ ...Server.fields, placeId: Schema.NullOr(Schema.String) });
export type StoredServer = typeof StoredServer.Type;

export class ServerStore extends Context.Service<
  ServerStore,
  {
    /** The first one that was added goes first. */
    readonly all: Stored<ReadonlyArray<StoredServer>>;
    /**
     * Of one address and credential there is one: added again, it keeps its ID and its name, and the rest is as it is said
     * now. Answers what these are.
     */
    readonly add: (server: Omit<StoredServer, "id">) => Stored<Pick<StoredServer, "id" | "name">>;
    readonly rename: (id: ServerId, name: string) => Stored<void>;
    /** With all browsers on it. Answers what it was called; nothing if there was none. */
    readonly remove: (id: ServerId) => Stored<string | undefined>;
  }
>()("@loft/plugin-aperture/server/ServerStore") {}
