import type { Mention } from "@loft/domain/Mention";
import type { Project } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

/** The thread that a dialog of the plugin was opened in. */
interface InThread {
  readonly thread: Thread;
  readonly project: Project;
  readonly onClose: () => void;
}

/** Something of the plugin that is from a message. */
export interface MarkedThing {
  /** Stays the same: what a person has opened is known by it when they load the page again. */
  readonly id: string;
  readonly name: string;
}

/** How something is shown that will wake a thread. Its name and its time are what `Waits` of the server said. */
export interface WakingThing {
  readonly icon: Icon;
  /** Leads to it. Without it, `Dialog` shows it. */
  readonly open?: () => void;
  /** What a message speaks of when its row is dragged there, for what the plugin has a look for in `Mentions`. */
  readonly mention?: Mention;
  /** What can be done with it, such as ending it. */
  readonly entries: ReadonlyArray<MenuEntry>;
}

/** Things of the plugin that belong to something else: they are named in the place that `at` says, and opened there. */
export type Listing =
  /** What will wake a thread, by what `Waits` of the server said: above the message field, and in the card beside it. */
  | {
      readonly at: "wakes";
      /** Draws `children` with one of them. */
      readonly Thing: ComponentType<{
        readonly id: string;
        readonly children: (thing: WakingThing) => ReactNode;
      }>;
      /** Shows one of them, once a person has pressed it. */
      readonly Dialog?: ComponentType<{ readonly id: string; readonly onClose: () => void }>;
    }
  /** What is from a message: a small mark there. A plugin has one. */
  | {
      readonly at: "message";
      /** What became of the message, before the names of the things: `Filed`. */
      readonly title: string;
      readonly icon: Icon;
      /**
       * Draws `children` with what is from this message. It is there for each message in sight, so ask about the whole
       * thread at once, with one query for all of them.
       */
      readonly Things: ComponentType<{
        readonly threadId: ThreadId;
        readonly position: number;
        readonly children: (things: ReadonlyArray<MarkedThing>) => ReactNode;
      }>;
      /** Shows one of them, once a person has pressed the mark. */
      readonly Dialog: ComponentType<InThread & { readonly id: string }>;
    };

export class Listed extends Opening<Listed, Listing>()("@loft/plugin/web/Listed") {}
