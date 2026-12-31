import { ask } from "@loft/database/Store";
import { Waits } from "@loft/plugin/server/Waits";
import type { PluginWait } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";

import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";

/** Whether it will do something by itself. */
export const isPlanned = ({ isOn, nextAt, trigger }: StoredAutomation): boolean =>
  isOn && (nextAt !== null || trigger._tag === "Request");

function waitOf(automation: StoredAutomation): ReadonlyArray<PluginWait> {
  const { id, title, trigger, destination, nextAt, createdAt } = automation;
  if (!isPlanned(automation) || destination._tag !== "Thread") {
    return [];
  }
  return [
    {
      threadId: destination.threadId,
      id,
      name: title,
      kind: trigger._tag === "Once" ? "work" : trigger._tag === "Comes" ? "listens" : "repeats",
      since: createdAt,
      ...(nextAt === null ? {} : { at: nextAt }),
    },
  ];
}

/** Those that go on in a thread, and will wake it. */
export const waits = Waits.addMade(
  Effect.map(AutomationStore, ({ list }) => ({
    of: (threads) =>
      Effect.map(ask(list), (all) =>
        all.flatMap(waitOf).filter(({ threadId }) => threads === undefined || threads.includes(threadId)),
      ),
  })),
);
