import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Server } from "./address.ts";
import type { NotForgotten } from "./electron/ElectronSession.ts";
import type { Link } from "./link.ts";
import type { Problem } from "./ServerProblem.ts";

/** The servers that the shell knows, apart from the windows that show them. */
export class Servers extends Context.Service<
  Servers,
  {
    /**
     * Asks a server whether it can be opened, and remembers what its app needs; or tells why not. `isOpenWell`: the person
     * knows that nothing encrypts the way.
     */
    readonly check: (server: Server, isOpenWell: boolean) => Effect.Effect<Problem | null>;
    /**
     * Takes the server on this computer by the key that its program names, if that one answers; or tells why not. Where
     * it is another Loft than before, nothing stays of that one. If the shell has shown that one since its start, all is
     * left as it is, and `needsRestart`.
     */
    readonly take: (server: Server, pin: string) => Effect.Effect<Problem | null, NotForgotten>;
    /** What has to be there before a page of the server is loaded. Answers with the origin of its pages. */
    readonly prepare: (server: Server) => Effect.Effect<string>;
    /** What is wrong with it, as one that is known by its key has it. */
    readonly problemOf: (server: Server, problem: Problem) => Effect.Effect<Problem>;
    /** Leaves nothing of it, and no sign-in to it. */
    readonly forget: (server: Server) => Effect.Effect<void, NotForgotten>;
    /** Origins that were connected to without encryption, as the shell began. */
    readonly trusted: ReadonlyArray<Server>;
    /** Whether the app of a server works only after the shell has started anew: Chromium hears some things only once. */
    readonly needsRestart: (server: Server) => Effect.Effect<boolean>;
    /** Begins anew, with a link if there is where to go. */
    readonly restart: (link: Link | undefined) => Effect.Effect<void>;
  }
>()("@loft/desktop/Servers") {}
