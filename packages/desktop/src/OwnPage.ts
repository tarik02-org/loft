import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

import type { Server } from "./address.ts";
import type { Shown } from "./contract.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import type { Link } from "./link.ts";

export interface OwnPageOptions extends Partial<Pick<Shown, "failed" | "offered" | "isBringing">> {
  /** Where to go once the server is open. */
  readonly next?: Link | undefined;
  /** Reuses an existing window in-place instead of opening a new one. */
  readonly reuse?: OpenWindow | undefined;
}

/** The shell's own page: which server to open, or why one could not be. */
export class OwnPage extends Context.Service<
  OwnPage,
  {
    /** Serves the pages from the shell's files. Once Electron is ready. */
    readonly serve: Effect.Effect<void>;
    /** Opens a picker, replacing only the view named by reuse. */
    readonly open: (options?: OwnPageOptions) => Effect.Effect<void>;
    readonly hasOthers: (window: OpenWindow) => Effect.Effect<boolean>;
    readonly last: Effect.Effect<OpenWindow | undefined>;
    readonly windowFor: (contents: number) => Effect.Effect<OpenWindow | undefined>;
    /** What the page with these contents is to show; nothing if it is another one's. */
    readonly shownTo: (contents: number) => Effect.Effect<Option.Option<Shown>>;
    /** Has every page ask again what it is to show. */
    readonly tellChanged: Effect.Effect<void>;
    /** Where the person was going as they were asked for a server, if it is this one. */
    readonly nextIn: (contents: number, server: Server) => Effect.Effect<Link | undefined>;
    /** Marks a local install attempt for the active page; returns a token or undefined if not active. */
    readonly beginLocal: (contents: number) => Effect.Effect<symbol | undefined>;
    /** Cancels any active local install attempt for this page so completion will not hijack navigation. */
    readonly cancelLocal: (contents: number) => Effect.Effect<void>;
    /** Whether the page is still on the given local install attempt. */
    readonly isCurrentLocal: (contents: number, token: symbol) => Effect.Effect<boolean>;
  }
>()("@loft/desktop/OwnPage") {}
