import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Portal } from "../Portal.ts";
import type { PortalId } from "../Portal.ts";

/** A portal as it is kept: its address depends on the domain. */
export const StoredPortal = Schema.Struct({
  ...Struct.omit(Portal.fields, ["url"]),
  sealed: Schema.Uint8Array,
  /** Of the secret that is sealed. */
  hash: Schema.String,
});
export type StoredPortal = typeof StoredPortal.Type;

/** A word that lets somebody in, by its hash. */
export interface Word {
  readonly hash: string;
  readonly portalId: PortalId;
  readonly until: number;
}

/** Portals, also those that are over, and words that lead into them. */
export class PortalStore extends Context.Service<
  PortalStore,
  {
    readonly domain: Stored<string | null>;
    readonly setDomain: (domain: string | null) => Stored<void>;
    /** The last one that was opened goes first. */
    readonly all: Stored<ReadonlyArray<StoredPortal>>;
    readonly get: (id: string) => Stored<StoredPortal | undefined>;
    readonly labelled: (label: string) => Stored<StoredPortal | undefined>;
    /** Forgets those that were over by `now`. */
    readonly add: (portal: StoredPortal, now: number) => Stored<void>;
    readonly remove: (id: PortalId) => Stored<void>;
    /** Forgets those that were over by `now`. */
    readonly give: (word: Word, now: number) => Stored<void>;
    /** Whether there was such a word for the portal, which is used up then, also where two come with it at once. */
    readonly take: (word: Pick<Word, "hash" | "portalId">, now: number) => Stored<boolean>;
  }
>()("@loft/plugin-portal/server/PortalStore") {}
