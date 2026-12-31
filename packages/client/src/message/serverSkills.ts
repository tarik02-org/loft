import type { McpServerName } from "@loft/domain/McpServer";
import { skillIdOf } from "@loft/domain/Skill";
import type { ServerSkills } from "@loft/domain/Skill";
import * as Plural from "@loft/utils/Plural";

import type { Mentionable } from "#/message/mentionable.ts";

/** What a person should know of a server whose skills are not all there. */
export interface ServerNote {
  readonly server: McpServerName;
  /** None while it is asked. */
  readonly text: string | undefined;
}

export interface ServerSkillList {
  readonly skills: ReadonlyArray<Mentionable>;
  readonly notes: ReadonlyArray<ServerNote>;
}

/** What one answered, or why it was not asked; nothing yet while it is. */
type ServerAnswer = ServerSkills | Error | undefined;

function noteOf(server: McpServerName, answer: ServerAnswer): ReadonlyArray<ServerNote> {
  if (answer === undefined) {
    return [{ server, text: undefined }];
  }
  if (answer instanceof Error) {
    return [{ server, text: answer.message }];
  }
  const { problem, leftOut } = answer;
  return problem !== null
    ? [{ server, text: problem.text }]
    : leftOut > 0
      ? [
          {
            server,
            text: `${Plural.count(leftOut, "skill")} can't be used, because Loft couldn't check their contents.`,
          },
        ]
      : [];
}

/** The skills of these servers, and a line for each of which some are missing. */
export const listOf = (
  servers: ReadonlyArray<McpServerName>,
  answers: ReadonlyArray<ServerAnswer>,
): ServerSkillList => ({
  skills: servers.flatMap((server, index) => {
    const answer = answers[index];
    return answer === undefined || answer instanceof Error
      ? []
      : answer.skills.map(({ name, description }) => {
          const id = skillIdOf({ server, name });
          return { kind: "skill" as const, id, label: id, hint: description, name };
        });
  }),
  notes: servers.flatMap((server, index) => noteOf(server, answers[index])),
});
