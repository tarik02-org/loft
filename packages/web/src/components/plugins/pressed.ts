import type { InProject } from "@loft/plugin/client/services";
import { useRuntime } from "@loft/plugin/host/runtime";
import { useGiven } from "@loft/plugin/host/services";
import { started } from "@loft/plugin/host/started";
import type { Pressed } from "@loft/plugin/web/Entries";
import type * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import { createElement } from "react";
import type { ComponentType, ReactNode } from "react";

import { untilGone } from "#/plugins/plugins.ts";

/** Draws a dialog of a plugin, until that is closed. */
export type DrawDialog = (onClose: () => void) => ReactNode;

type Run = Effect.Effect<unknown, never, InProject>;

/** Runs effects of plugins with what is there where the component is. */
export function useRunOf() {
  const runtime = useRuntime();
  const given = useGiven();
  /** It is stopped once `added` is gone, which the plugin has added it with. `around` is what goes on meanwhile. */
  return (run: Run, added: unknown, around: (run: Run) => Run = identity): void => {
    runtime.runFork(given(around(started(run, untilGone(added)))));
  };
}

interface PressOptions<Name extends string, About, Needs> {
  /** What the menu is of, by the name that a dialog has it by. */
  readonly name: Name;
  readonly about: About;
  readonly start: (run: Effect.Effect<unknown, never, Needs>) => void;
  readonly show: (draw: DrawDialog) => void;
}

/** Does what an entry of a plugin leads to. */
export function press<Name extends string, About, Needs>(
  entry: Pressed<Name, About, Needs>,
  { name, about, start, show }: PressOptions<Name, About, Needs>,
): void {
  if (entry.run !== undefined) {
    start(entry.run(about));
    return;
  }
  // SAFETY: that is what it takes, but TypeScript does not know a name that is a variable.
  const Dialog = entry.Dialog as ComponentType<Record<string, unknown>>;
  show((onClose) => createElement(Dialog, { [name]: about, onClose }));
}
