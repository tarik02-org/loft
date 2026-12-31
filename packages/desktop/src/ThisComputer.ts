import type { ShellComputer, ShellGiven, ShellTaken } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Stream from "effect/Stream";

import type { Server } from "./address.ts";
import type { ChosenFolder, ChosenRules, ComputerSaved, ComputerShown } from "./contract.ts";

/**
 * What agents get of the computer that the shell runs on. A page of a server may ask for the window in which that is
 * chosen, learns whether the computer is one of its own, and has agents read what the person gives to it. All else is between the person and the window, which is the
 * shell's own.
 */
export class ThisComputer extends Context.Service<
  ThisComputer,
  {
    /** What a page of this server may know; nothing if there is no Loft Link for this system. */
    readonly toldTo: (server: Server) => Effect.Effect<ShellComputer | undefined>;
    /** Whenever that may be another one. */
    readonly changes: Stream.Stream<void>;
    /**
     * Opens the window for this server, which is the one that the shell knows the page by. `word` is of an invitation of
     * its. There is one window: it is not opened anew, and comes to the front.
     */
    readonly open: (server: Server, word: string | null) => Effect.Effect<void>;
    /** What the window with these contents is to show; nothing if it is another one. */
    readonly shownTo: (contents: number) => Effect.Effect<Option.Option<ComputerShown>>;
    /** Has agents of this server read what is at a path. */
    readonly give: (server: Server, path: string) => Effect.Effect<ShellGiven>;
    /** Takes that away again, if it ends nothing, or may. */
    readonly takeBack: (server: Server, path: string, mayEnd: boolean) => Effect.Effect<ShellTaken>;
    // The rest is done from the window with these contents, for its server and no other, also if another window comes in its
    // place meanwhile; and answered with nothing if they are of no such window.
    readonly chooseFolder: (contents: number) => Effect.Effect<Option.Option<ChosenFolder>>;
    /** Connects the computer, or changes what it gives. Closes the window once that is done. */
    readonly save: (contents: number, wanted: ChosenRules) => Effect.Effect<Option.Option<ComputerSaved>>;
    readonly remove: (contents: number) => Effect.Effect<Option.Option<ComputerSaved>>;
  }
>()("@loft/desktop/ThisComputer") {}
