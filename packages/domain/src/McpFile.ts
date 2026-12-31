import * as Schema from "effect/Schema";

import { CredentialRef } from "./Credential.ts";
import { McpServerName, VARIABLE_NAME } from "./McpServer.ts";
import { nameIn } from "./limits.ts";
import { ProjectId } from "./Project.ts";
import { FolderId } from "./ProjectFolder.ts";

/** An MCP server that a file in a folder of a project names, such as `.mcp.json`. */
const Entry = Schema.Struct({
  folderId: FolderId,
  /** From the folder. */
  file: Schema.String,
  /** What the file calls it. */
  entry: Schema.String,
});

export const FoundMcpServer = Schema.Struct({
  ...Entry.fields,
  /** Of what stands there: a person agrees to this, and not to what it becomes. */
  digest: Schema.String,
  /** What it is called here, or would be. */
  name: McpServerName,
  /** The command as it would run, or the address. */
  text: Schema.String,
  isCommand: Schema.Boolean,
  /** What somebody has to say first. Loft never takes one of these from its own variables. */
  wants: Schema.Array(
    Schema.Struct({
      name: nameIn(VARIABLE_NAME),
      /** What the file says for where nobody says anything. */
      usual: Schema.NullOr(Schema.String),
      /** A part of an address is not for a secret, and what signs in is one. */
      takes: Schema.Literals(["any", "text", "credential"]),
    }),
  ),
  /** Why Loft cannot take it. */
  problem: Schema.NullOr(Schema.String),
  /** `changed` is one that somebody has agreed to as it was before. That goes on as it was. */
  state: Schema.Literals(["new", "changed", "added", "declined"]),
});
export type FoundMcpServer = typeof FoundMcpServer.Type;

export const McpWanted = Schema.Union([
  Schema.TaggedStruct("Credential", { ref: CredentialRef }),
  Schema.TaggedStruct("Text", { text: Schema.String }),
]);
export type McpWanted = typeof McpWanted.Type;

const Answered = Schema.Struct({ ...Entry.fields, digest: Schema.String });

/** What a person says of those that were found. Of others nothing is said. */
export const AnswerFoundServers = Schema.Struct({
  projectId: ProjectId,
  added: Schema.Array(Schema.Struct({ ...Answered.fields, values: Schema.Record(Schema.String, McpWanted) })),
  declined: Schema.Array(Answered),
});
export type AnswerFoundServers = typeof AnswerFoundServers.Type;

/** Whether somebody has yet to say something of it. */
export const isOpen = ({ state, problem }: Pick<FoundMcpServer, "state" | "problem">): boolean =>
  problem === null && (state === "new" || state === "changed");
