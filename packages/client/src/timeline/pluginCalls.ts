import type { PluginId } from "@loft/domain/Plugin";
import type { CallKind } from "@loft/domain/ThreadView";
import type { CallLabel, CallLooks } from "@loft/plugin/client/Calls";
import { createStore, useStore } from "zustand";

import type { Work } from "#/timeline/row.ts";

/** How the calls of a tool look. */
interface PluginCall {
  /** What these looks go by: a plugin may have several. */
  readonly of: string;
  readonly looks: CallLooks;
  readonly kind: CallKind;
  readonly label: CallLabel;
}
type PluginCalls = ReadonlyMap<string, PluginCall>;

const calls = createStore<PluginCalls>(() => new Map());

/** Those of the plugins that run, by the names of their tools. Rows are made by it, so whoever makes them asks for it. */
export const usePluginCalls = (): PluginCalls => useStore(calls);
export const pluginCallOf = (tool: string): PluginCall | undefined => calls.getState().get(tool);
/** Whether it stands by itself, whatever is folded around it. */
export const isByItself = ({ status, content }: Pick<Work, "status" | "content">): boolean =>
  status === "done" &&
  content._tag === "Call" &&
  pluginCallOf(content.call.name)?.looks.byItself?.[content.call.name]?.(content.call) === true;
/** What the line of several says that have the same looks. */
export const usedTogether = (of: string, count: number): string | undefined =>
  [...calls.getState().values()].find((one) => one.of === of)?.looks.together(count);

export function showCallsOf(all: ReadonlyArray<{ readonly plugin: PluginId; readonly thing: CallLooks }>): void {
  calls.setState(
    new Map(
      all.flatMap(({ plugin, thing }, index) =>
        Object.entries(thing.labels).map(([tool, label]) => [
          tool,
          { of: `${plugin} ${index}`, looks: thing, kind: thing.kinds?.[tool] ?? thing.kind, label },
        ]),
      ),
    ),
    true,
  );
}
