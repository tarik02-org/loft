import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

interface InProject {
  readonly body: ComponentType<{ readonly project: Project }>;
}

/** Something of a thread that is known at a glance, in one line or two. */
export interface GlanceBlock {
  /** What it is known by among those of the plugin, also where a person has arranged it: it stays the same for good. */
  readonly id: string;
  /** What it is called where blocks are arranged. */
  readonly title: string;
  readonly icon: Icon;
  /** Where it stands as long as nobody has moved it. The app's own are at 100, 200 and so on. */
  readonly order: number;
  /** Draws rows of `@loft/ui/glance`, or nothing while it has nothing to say: then the block is not there. */
  readonly body: ComponentType<{ readonly thread: Thread; readonly project: Project }>;
}

/** Something that is drawn over the app, for a project or for a thread, in the place that `at` says. */
export type Block =
  /** Is there once for as long as the app is open, on each of its pages, and lies over them if it shows something. */
  | { readonly at: "app.open"; readonly body: ComponentType }
  /** A section of a project's page, below its conversations: for what the plugin keeps for projects. */
  | (InProject & { readonly at: "project" })
  /** The same for what has agents work there when nobody asks them. It stands before that. */
  | (InProject & { readonly at: "project.byItself" })
  /** Is there once for as long as a project is open, whatever tabs it has, to keep them right. It shows nothing. */
  | (InProject & { readonly at: "project.open" })
  /** In the card beside a thread: `docs/internals/interface.md`. */
  | (GlanceBlock & { readonly at: "glance" })
  /**
   * Beside the pickers under a thread's message field, or in its row. On a phone those pickers are rows of a sheet, and a
   * `ComposerControl` is one of them with its `rowName`.
   */
  | {
      /**
       * `thread.open` is there once for as long as a thread is open, and shows nothing. `thread.row` is in the row of a
       * thread in the list of a phone: a word or a mark, and nothing to press. One that shows what the work came to, as the
       * plugin's `Outcomes` say it, has the attribute `data-tells-outcome`: the row then leaves these words out.
       */
      readonly at: "thread.controls" | "thread.open" | "thread.row";
      readonly body: ComponentType<{ readonly thread: Thread; readonly project: Project }>;
    };

/** What the plugin draws among other things. */
export class Blocks extends Opening<Blocks, Block>()("@loft/plugin/web/Blocks") {}
