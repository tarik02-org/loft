import type { ShellGiven, ShellMessage, ShellTaken } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

import type { Server } from "./address.ts";
import type { Sender } from "./hearing.ts";
import type { Link } from "./link.ts";

/** The windows with the app of a server in them. All are of one server, but while it is changed. */
export class Apps extends Context.Service<
  Apps,
  {
    /** Takes a server for the one that is open from now on. */
    readonly choose: (server: Server) => Effect.Effect<void>;
    /** Opens a server that has answered, in place of the shell's own page and of any other server. */
    readonly change: (server: Server, path?: string) => Effect.Effect<void>;
    readonly close: (server: Server) => Effect.Effect<void>;
    /**
     * Goes where a link leads, in the window that is there. A server that the person has not connected to is only
     * offered: whoever wrote the link would else choose where they enter their password.
     */
    readonly openLink: (link: Link) => Effect.Effect<void>;
    /** Shows what there is, or begins with the server that was open last. */
    readonly openLast: Effect.Effect<void>;
    /** Opens the server picker, reusing the active window when one is open. */
    readonly openOtherServer: Effect.Effect<void>;
    /** Does what a server's page tells, if it is one. */
    readonly hear: (message: ShellMessage, sender: Sender) => Effect.Effect<void>;
    /**
     * Hears whether a server's page keeps clear of the buttons of a window. A server may have got another version since
     * that was found out. An older one gets its frame at once, as nobody could move the window; a newer one loses it
     * only with the next window.
     */
    readonly hearClearance: (keepsClear: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page wants to know of this computer. */
    readonly hearHeeding: (heeds: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page wants to know of saved servers and local server status. */
    readonly hearHeedingDesktop: (heeds: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page draws the menus of its fields. */
    readonly hearMenus: (hasMenus: boolean, sender: Sender) => Effect.Effect<void>;
    /** Tells of this computer those that want to know. */
    readonly tellComputer: Effect.Effect<void>;
    /** Tells of saved servers and local server status those that want to know. */
    readonly tellDesktop: Effect.Effect<void>;
    // Answered with nothing if the sender is no page of a server.
    /** Has agents of the server read what is at a path, which is what the person gave to its page. */
    readonly give: (path: string, sender: Sender) => Effect.Effect<Option.Option<ShellGiven>>;
    readonly takeBack: (path: string, mayEnd: boolean, sender: Sender) => Effect.Effect<Option.Option<ShellTaken>>;
    /** Hears whether a server's page goes to places by itself. */
    readonly hearFollowing: (follows: boolean, sender: Sender) => Effect.Effect<void>;
  }
>()("@loft/desktop/Apps") {}
