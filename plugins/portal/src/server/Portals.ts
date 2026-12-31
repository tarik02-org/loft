import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { OpenPortal, Portal, PortalId, PortalProblem, PortsThere } from "../Portal.ts";
import type { StoredPortal } from "./PortalStore.ts";

/** Where a host lets somebody in: what follows is a secret, and `to` in the search is where it leads. */
export const DOOR = "/.portal/";

/** The portals that are open, and who may go through one. */
export class Portals extends Context.Service<
  Portals,
  {
    /** The last one that was opened goes first. None without a domain. */
    readonly list: Effect.Effect<ReadonlyArray<Portal>>;
    /** With the same `newId`, it is opened once. */
    readonly open: (wanted: OpenPortal, newId?: string) => Effect.Effect<Portal, PortalProblem>;
    readonly close: (id: PortalId) => Effect.Effect<void>;
    /** What listens in the environments of a project. */
    readonly listening: (id: ProjectId) => Effect.Effect<ReadonlyArray<PortsThere>>;
    /** An address for the person, who is let in by it once. */
    readonly enter: (label: string, path: string) => Effect.Effect<string, PortalProblem>;

    /** The one that is open under a label. */
    readonly at: (label: string) => Effect.Effect<StoredPortal | undefined>;
    /** What a browser shows from now on that came with this to the door; nothing if it is good for nothing. */
    readonly admit: (portal: StoredPortal, given: string) => Effect.Effect<string | undefined>;
    /** Whether that is what a browser shows. */
    readonly knows: (portal: StoredPortal, shown: string) => Effect.Effect<boolean>;
    /** Returns once it is over, for what goes on longer than a request. */
    readonly over: (portal: StoredPortal) => Effect.Effect<void>;
  }
>()("@loft/plugin-portal/server/Portals") {}
