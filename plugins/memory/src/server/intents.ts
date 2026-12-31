import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent } from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";

import { MEMORY, scopeKey } from "../Memory.ts";
import type { MemoryStep } from "../Memory.ts";
import type { Reach } from "./Memories.ts";
import { placeName } from "./prompt.ts";

export const CHANGE = PluginTool.makeAction({
  plugin: MEMORY,
  name: "change",
  does: "change its memory",
});
/** Of what only looks, nobody is asked: it is told what applies, and no more. */
export const UNASKED = { action: CHANGE, of: () => Effect.succeed([]) };

const isGlobal = (state: MemoryStep["before"]) => state !== null && state.scope._tag === "Global";

/**
 * What of a batch needs the person's leave: what is deleted for good, and all that touches a global memory. `isAll` while
 * somebody outside has a hand in it.
 */
export const actionsOf = (steps: ReadonlyArray<MemoryStep>, reach: Reach, isAll: boolean): ReadonlyArray<Intent> =>
  steps.flatMap(({ before, after, mergedInto }): ReadonlyArray<Intent> => {
    const state = after ?? before;
    if (!(isAll || isGlobal(before) || isGlobal(after) || (after === null && mergedInto === null))) {
      return [];
    }
    // What is deleted is gone, and what is global reaches all zones.
    const category =
      isGlobal(before) || isGlobal(after) || (after === null && mergedInto === null) ? "dangerous" : "write";
    const place = placeName(before ?? state, reach);
    // One that becomes global is asked about as one of those, or it would come there past them.
    const isMadeGlobal = isGlobal(after) && !isGlobal(before);
    const under = isMadeGlobal || before === null ? state : before;
    // It is known by the kind of its place, and not by what somebody called one.
    const ruled = under.scope._tag === "Project" ? "project" : placeName(under, reach);
    if (after === null) {
      return [
        {
          category,
          target: `delete ${ruled}/${state.name}`,
          detail: `${mergedInto === null ? "Delete" : "Merge into another one"}: ${state.name} (${place})\n${state.description}\n\n${state.body}`,
        },
      ];
    }
    const verb = before === null ? "Add" : "Change";
    const from = before !== null && scopeKey(before.scope) !== scopeKey(after.scope) ? `, from ${place}` : "";
    return [
      {
        category,
        target: `${isMadeGlobal ? "add" : verb.toLowerCase()} ${ruled}/${under.name}`,
        detail: `${verb}: ${after.name} (${placeName(after, reach)}${from})\n${after.description}\n\n${after.body}`,
      },
    ];
  });
