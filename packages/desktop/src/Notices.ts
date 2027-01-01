import type { ShellNotification } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Server } from "./address.ts";

export interface Heeding {
  /** Goes where one leads that was pressed. */
  readonly onPressed: (path: string) => Effect.Effect<void>;
  /** The system shows none, for what it says. */
  readonly onRefused: (why: string) => Effect.Effect<void>;
  /** Brings the window up. */
  readonly onOpen: Effect.Effect<void>;
}

/** What the system shows of what an app has for the person. */
export class Notices extends Context.Service<
  Notices,
  {
    /**
     * Shows what is new among all that the app has now, and takes away what is not there any more. What it has at first
     * was there before, and is not shown: the person has just opened it.
     */
    readonly tell: (server: Server, all: ReadonlyArray<ShellNotification>, heeding: Heeding) => Effect.Effect<void>;
    readonly unread: (server: Server, count: number) => Effect.Effect<void>;
    readonly show: (server: Server, one: ShellNotification, heeding: Heeding) => Effect.Effect<void>;
    /** The person wants none any more, or there is no app that tells of any. */
    readonly end: (server: Server) => Effect.Effect<void>;
    /** Whether the person wants them, so that the app has to go on without a window. Electron waits for the answer. */
    readonly areWanted: (server: Server) => boolean;
  }
>()("@loft/desktop/Notices") {}
