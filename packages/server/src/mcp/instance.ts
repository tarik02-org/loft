import { MCP, refOf } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import type { McpServer } from "@loft/domain/McpServer";
import * as Excerpt from "@loft/utils/Excerpt";

import type { McpKnown } from "./McpTools.ts";

/** Of the title and the names of tools. */
const MAX_TITLE = 80;
const MAX_TOOLS = 160;

/** What is known of a server without asking it. All of it is its own word. */
const aboutOf = ({ seen }: McpKnown): string => {
  if (seen === null) {
    return "";
  }
  const { title, tools } = seen;
  let length = 0;
  const named = tools
    .map(({ name }) => name)
    .filter((name) => {
      length += name.length + 2;
      return length <= MAX_TOOLS;
    });
  const left = tools.length - named.length;
  return [
    Excerpt.start(Excerpt.line(title), MAX_TITLE),
    `${named.join(", ")}${left === 0 ? "" : ` and ${left} more tools`}`,
  ]
    .filter((part) => part !== "")
    .join(": ");
};

export const instanceOf = (
  { name, title, zones }: McpServer,
  known: McpKnown = { seen: null, problem: null },
): Instance => ({
  ref: refOf(MCP, name),
  title,
  kindName: "MCP server",
  about: aboutOf(known),
  zones,
  problem: known.problem === null || known.problem.kind === "Scope" ? null : known.problem.text,
  usual: null,
  place: { page: "mcp", row: name },
  canBeMain: false,
  canRename: false,
  isTemporary: false,
});
