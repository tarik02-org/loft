import { compat } from "@loft/utils/Compat";
import * as Schema from "effect/Schema";

import type { Author } from "./Citation.ts";
import type { ItemContent, UserItem } from "./Thread.ts";

/**
 * Whose words something is: of `agent` it is the one of the thread itself, of `otherAgent` any that writes to it. What
 * an agent called is `tool`, what a plugin put into a thread is `plugin`, and what a program outside wrote is `outside`.
 */
export const Speaker = Schema.Literals(["person", "agent", "otherAgent", "automation", "outside", "tool", "plugin"]);
export type Speaker = typeof Speaker.Type;

/** Who can write to an agent. */
export type Writer = Extract<Speaker, "person" | "otherAgent" | "automation" | "outside" | "plugin">;

/** Who wrote a message. Whoever tells of one asks here, so that nobody else's is ever taken for the person's. */
export const writerOf = ({ from, note }: Pick<UserItem, "from" | "note">): Writer => {
  if (note !== undefined) {
    return "plugin";
  }
  if (from === undefined) {
    return "person";
  }
  switch (from) {
    case "agent":
      return "otherAgent";
    case "automation":
      return "automation";
    case "outside":
      return "outside";
  }
};

/** Whether a person answered it as they were asked, which counts as what they say in a message does. */
export const isAnswered = (content: ItemContent): boolean =>
  (content._tag === "ToolResult" || content._tag === "Outcome") && content.byPerson !== undefined;

/** The same as messages and memories keep it: versions of Loft before this one read those too, and know only these. */
export const authorOf = compat(
  {
    since: "2026-12-31",
    kind: "schema",
    description: "Citations and memories use the original author vocabulary",
    removeWhen: "Every reader accepts the wider vocabulary without misattributing old quotes",
  },
  (speaker: Speaker): Author => (speaker === "otherAgent" ? "agent" : speaker === "outside" ? "plugin" : speaker),
);
