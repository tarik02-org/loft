import type { OwnTool } from "@loft/domain/OwnTool";
import * as Tool from "@loft/engine/Tool";

// What the tools have in common by which agents put something into Loft itself, in developer mode.

export const turnedOff = Tool.failed(
  "The person has turned developer mode off, so nothing of yours can be put into Loft. Go on without it.",
);

/** Such a call for `Access`: `tool` can be named in a line, and `what` is in the agent's words. */
export const asOwn = (tool: OwnTool, what: string) =>
  ({
    kind: "tool.call",
    target: `loft/${tool}`,
    detail: what,
    of: { tool: `loft/${tool}`, category: "dangerous" },
  }) as const;
