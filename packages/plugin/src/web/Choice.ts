import type { Project } from "@loft/domain/Project";
import type { InProject } from "../client/services.ts";
import type * as Effect from "effect/Effect";
import type { ReactNode } from "react";

/** Something that "+" opens, under the kind of tab that it is of. */
export interface Choice {
  /** One in its kind. */
  readonly id: string;
  readonly title: string;
  /** Without one it has that of its kind. */
  readonly icon?: ReactNode;
  /** At its end, such as where it is from. */
  readonly detail?: string | undefined;
  /** The heading it stands under. */
  readonly group?: string;
  /** What it is found by, beside its title. */
  readonly words?: string;
  /** One of too many to be offered: it is there once somebody searches. */
  readonly isMore?: boolean;
  /** Made of what is typed: it is not looked for, and comes after what was found. */
  readonly isTyped?: boolean;
  /** Does what a press on the kind itself does, so it is not found beside that. */
  readonly isAll?: boolean;
  /** What takes a while is waited for. */
  readonly run: Effect.Effect<unknown, never, InProject>;
}

/** Draws `children` with what there is to open. */
export interface ChoicesProps {
  readonly project: Project;
  /** What is typed in the search. */
  readonly query: string;
  /** Whether somebody looks at them or searches. Before that, ask nobody outside for them. */
  readonly isWanted: boolean;
  /**
   * The first of them is what a press on the kind itself does. `isComing` says that more are on their way: they belong
   * at the end, as somebody may be about to press what is there already.
   */
  readonly children: (choices: ReadonlyArray<Choice>, isComing?: boolean) => ReactNode;
}
