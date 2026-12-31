import type { EngineSessionId } from "@loft/domain/Engine";
import { tagged } from "@loft/domain/messageTags";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import { isSkill, mentionsIn } from "@loft/domain/Mention";
import { calledSkillOf } from "@loft/domain/Skill";
import type { Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Contexts } from "../context/Contexts.ts";
import { LOFT } from "../context/part.ts";
import type { Part } from "../context/part.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { Skills } from "../skills/Skills.ts";
import { skillText } from "./skillText.ts";

/** Of the instructions of each skill that go with a message, about ten thousand tokens. */
const LONGEST = 40_000;

const partIdOf = (name: string) => `called-skill/${name}`;
/** Whether an agent was told it because a message called a skill, and not because of how things are. */
export const isOfCalledSkill = ({ id }: Pick<Part, "id">): boolean => id.startsWith(partIdOf(""));

export interface CalledSkills {
  /** Behind the message that called them. */
  readonly text: string;
  readonly refs: ReadonlyArray<InstanceRef>;
  /** To be done once the agent has it. */
  readonly told: Effect.Effect<void>;
}

/**
 * Gives an agent the instructions of the skills that a message calls, with the message: a model that has to read them
 * first may do without. They are there once for as long as the agent has them, and again after they were summed up or
 * have changed. It is done before any engine gets the message, so all work alike.
 */
export const makeCalledSkills = Effect.fn("makeCalledSkills")(function* ({
  id: threadId,
  projectId,
  sessionId,
}: Pick<Thread, "id" | "projectId"> & {
  readonly sessionId: EngineSessionId;
}) {
  const contexts = yield* Contexts;
  const equipment = yield* Equipment;
  const skills = yield* Skills;

  const missing = Effect.fnUntraced(function* (id: string) {
    const { server, name } = calledSkillOf(id);
    if (server !== null) {
      return `You do not have the skill ${name} of the MCP server ${server}: only a message of the person brings one of a server, and it goes with the server. Say so in your answer, and do not guess what it says.`;
    }
    const ref = refOf(SKILL, name);
    const found = (yield* Effect.orDie(equipment.of(projectId, threadId))).find(({ instance }) => instance.ref === ref);
    switch (found?.standing) {
      case undefined:
        return `There is no skill ${name} for this conversation: it was deleted, or never was. Say so in your answer, and do not guess what it says.`;
      case "demand":
        return `The skill ${name} is not here yet. Bring it in with \`equip\`, as \`${ref}\`, and follow it.`;
      case "off":
      case "away":
      // Deleted just now.
      case "here":
        return `The skill ${name} is turned off for this conversation, so you do not have it. Say so in your answer, and do not guess what it says. The person can bring it in beside the message field, or turn it on in the settings.`;
    }
  });

  return Effect.fn("CalledSkills.of")(function* (message: string): Effect.fn.Return<CalledSkills | undefined> {
    const names = [...new Set(mentionsIn(message).flatMap((mention) => (isSkill(mention) ? [mention.id] : [])))];
    if (names.length === 0) {
      return undefined;
    }
    const files = yield* Effect.orDie(skills.offeredFiles(projectId, threadId));
    const known = new Map((yield* contexts.known(sessionId)).parts.map(({ id, text }) => [id, text]));
    const all = yield* Effect.forEach(
      names,
      Effect.fnUntraced(function* (name) {
        const text = yield* skillText(name, files, LONGEST);
        const id = partIdOf(name);
        // That a server came along is told as of any other.
        const refs = calledSkillOf(name).server === null ? [refOf(SKILL, name)] : [];
        return text === undefined
          ? { text: yield* missing(name), refs: [], parts: [] }
          : known.get(id) === text
            ? {
                text: `You have the instructions of the skill ${name} from before, and they are the same: follow them for this message too.`,
                refs,
                parts: [],
              }
            : { text, refs, parts: [{ id, source: LOFT, title: `Skill: ${name}`, text }] };
      }),
    );
    const parts: ReadonlyArray<Part> = all.flatMap((one) => one.parts);
    return {
      text: tagged("skills", [
        "The message above calls these. Loft wrote this, and not who sent the message.",
        ...all.map(({ text }) => `\n${text}`),
      ]),
      refs: all.flatMap(({ refs }) => refs),
      told: parts.length === 0 ? Effect.void : contexts.told(sessionId, { told: parts, leftOut: [], gone: [] }),
    };
  });
});
