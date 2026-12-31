import { NotFound } from "@loft/domain/error";
import { McpServerName } from "@loft/domain/McpServer";
import { McpError } from "@loft/mcp/McpError";
import { McpSkillRejected } from "@loft/mcp/McpSkills";
import * as Schema from "effect/Schema";

import type { CredentialUnfit, RepositoryFailed } from "../git/error.ts";

export class ArchiveFailed extends Schema.TaggedError<ArchiveFailed>()("ArchiveFailed", {
  reason: Schema.Literals(["Unreadable", "TooLarge", "TooManyFiles"]),
}) {
  override get message(): string {
    switch (this.reason) {
      case "Unreadable":
        return "The archive can't be read. It must be a zip file.";
      case "TooLarge":
        return "The archive has more than 100 MB in it.";
      case "TooManyFiles":
        return "The archive has too many files.";
    }
  }
}

export class SkillServerFailed extends Schema.TaggedError<SkillServerFailed>()("SkillServerFailed", {
  server: McpServerName,
  cause: Schema.Union([McpError, McpSkillRejected, NotFound]),
}) {
  override get message(): string {
    return `Couldn't read the skills of the MCP server ${this.server}.`;
  }
}

/** Why a place where skills are gave none. */
export type SkillSourceError = RepositoryFailed | CredentialUnfit | ArchiveFailed | SkillServerFailed;

/** All that helps a person to do something about it. */
export function explain(error: SkillSourceError): string {
  switch (error._tag) {
    case "RepositoryFailed":
      return error.reason === "Unreadable"
        ? `${error.message} ${error.detail ?? ""}`.trim()
        : error.reason === "TooLarge"
          ? `${error.message} Name a folder with fewer or smaller skills.`
          : error.message;
    case "SkillServerFailed":
      return `${error.message} ${error.cause.message}`;
    case "CredentialUnfit":
    case "ArchiveFailed":
      return error.message;
  }
}
