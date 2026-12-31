import type * as Thread from "@loft/domain/Thread";
import type { ThreadView, ViewKey } from "@loft/domain/ThreadView";

import * as RowId from "#/timeline/rowId.ts";

// How a turn is while a person sees what a value of the view is for: first without it, and then with it.

/** What is open in the thread, before the change and after it. */
export interface Open {
  readonly before: ReadonlySet<string>;
  readonly after: ReadonlySet<string>;
}

/** One turn as it may be shown, with what is open in it. */
export interface Tried {
  readonly turn: Thread.Turn;
  readonly open: Open;
  readonly isNow: boolean;
}

export const without = (names: ReadonlySet<string>, gone: ReadonlyArray<string>, more: ReadonlyArray<string> = []) =>
  new Set([...[...names].filter((name) => !gone.includes(name)), ...more]);

type Scene = "asItIs" | "unfolded" | "folded" | "goingOn" | "whole";

/**
 * Those in which a value may be seen, the one first that says most of what it is for. It is not enough that anything
 * differs: a step has to be there for what is in it to unfold, or somebody only sees all of it come.
 */
export function scenesOf(key: ViewKey, before: ThreadView, after: ThreadView): ReadonlyArray<Scene> {
  const [of] = key.split(".");
  if (of === "content") {
    return ["unfolded", "goingOn", "folded", "whole"];
  }
  // What is always in sight is so where nothing around it is.
  const isKept = of === "only" && (after[key] === "shown" || (before[key] === "shown" && after[key] === "group"));
  // Over the work and under it are near each other then.
  const isMoved = key === "line" && before.folds;
  return isKept || isMoved
    ? ["folded", "asItIs", "unfolded", "goingOn", "whole"]
    : ["asItIs", "unfolded", "folded", "goingOn", "whole"];
}

/** What is open in one. Without `mayFold` it is not folded. */
export function tryAs(
  scene: Scene,
  turn: Thread.Turn,
  names: ReadonlySet<string>,
  view: ThreadView,
  mayFold: boolean,
): Tried {
  const as = (...on: ReadonlyArray<string>): Open => {
    const open = without(names, RowId.ofTurn(turn.first), on);
    return { before: open, after: open };
  };
  const unfolds = view.folds ? [RowId.fold(turn.first)] : [];
  const isNow = scene === "goingOn";
  switch (scene) {
    case "asItIs":
      return { turn, open: { before: names, after: names }, isNow };
    case "folded":
      return { turn, open: !mayFold ? as(...unfolds) : view.folds ? as() : as(RowId.foldedByHand(turn.first)), isNow };
    case "unfolded":
    case "goingOn":
      return { turn, open: as(...unfolds), isNow };
    case "whole":
      return { turn, open: as(...unfolds, RowId.whole(turn.first)), isNow };
  }
}
