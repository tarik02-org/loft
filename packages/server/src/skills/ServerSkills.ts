import type { NotFound, Rejected } from "@loft/domain/error";
import type { McpServerName } from "@loft/domain/McpServer";
import type { ProjectId } from "@loft/domain/Project";
import type * as Skill from "@loft/domain/Skill";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ReadSkill } from "./CalledSkillStore.ts";

/**
 * Skills that MCP servers have, for a person to call one without taking it into their own. What is listed is only shown.
 * One counts as a skill once somebody has called it, and then as it was at that moment.
 */
export class ServerSkills extends Context.Service<
  ServerSkills,
  {
    /** What a server has. It is kept for some minutes, or until the server says that it has changed. */
    readonly of: (server: McpServerName) => Effect.Effect<Skill.ServerSkills, NotFound>;
    /**
     * Reads those that a message calls from their servers, so not within a transaction. One that cannot be read is
     * refused with the reason: the message must not go without it.
     */
    readonly read: (message: string) => Effect.Effect<ReadonlyArray<ReadSkill>, Rejected>;
    /**
     * Has the threads of a project have them for as long as they have the server. Refused if that is turned off there. It
     * belongs into the transaction of the message.
     */
    readonly keep: (id: ProjectId, skills: ReadonlyArray<ReadSkill>) => Effect.Effect<void, NotFound | Rejected>;
  }
>()("@loft/server/skills/ServerSkills") {}
