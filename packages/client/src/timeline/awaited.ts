import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import * as Listed from "@loft/utils/Listed";
import * as Plural from "@loft/utils/Plural";

import { lookOf } from "#/timeline/toolLooks.ts";

/** Whether a command of it waits for what the person types. */
export const needsPerson = ({ leftCalls = [] }: Pick<Thread.Thread, "leftCalls">): boolean =>
  leftCalls.some((call) => call.needsPerson === true);

/** What is counted together: `command`. Nothing for what has a name of its own, and of which there is one. */
export function kindInWords(one: WaitsFor): string | undefined {
  switch (one._tag) {
    case "Call": {
      const { action } = lookOf(one.tool);
      return action === "command" || action === "script" ? action : "call";
    }
    case "Subagent":
      return "subagent";
    case "Thread":
      return "thread";
    case "Event":
      return "event";
    case "Turn":
    case "Messages":
    case "Limit":
    case "Sandbox":
    case "OfPlugin":
      return undefined;
  }
}

/** Behind "Waits for": `a command`, `3 commands`, `2 commands and a subagent`. */
export const awaitedWords = (all: ReadonlyArray<WaitsFor>): string =>
  Listed.and(
    [...Map.groupBy(all, (one) => kindInWords(one) ?? one)].map(([kind, { length }]) =>
      typeof kind !== "string"
        ? kind._tag === "Limit" && kind.model === undefined
          ? "the reset of the usage limit"
          : kind.name
        : length === 1
          ? `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}`
          : Plural.count(length, kind),
    ),
  );

/** The same thing has it as long as it is waited for. */
export function keyOfWait(one: WaitsFor): string {
  switch (one._tag) {
    case "Subagent":
    case "Thread":
      return one.threadId;
    case "Call":
      return one.callId;
    case "Event":
      return one.subscriptionId;
    case "OfPlugin":
      return `${one.plugin} ${one.id}`;
    case "Turn":
    case "Limit":
    case "Sandbox":
    case "Messages":
      return one._tag;
  }
}
