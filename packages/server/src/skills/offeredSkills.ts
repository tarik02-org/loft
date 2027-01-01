import { asked, orDieAway } from "@loft/database/Store";
import { refOf, SKILL } from "@loft/domain/Equipment";
import { standingIn } from "@loft/domain/Instance";
import type { Instance } from "@loft/domain/Instance";
import * as Skill from "@loft/domain/Skill";
import { SKILLS } from "@loft/domain/WorkspaceFile";
import type * as Project from "@loft/domain/Project";
import { ALL_ZONES } from "@loft/domain/Zones";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";

import { McpServers } from "../mcp/McpServers.ts";
import { Projects } from "../projects/Projects.ts";
import type { Whose } from "../projects/Projects.ts";
import { CalledSkillStore } from "./CalledSkillStore.ts";
import { SKILLS_INDEX } from "./Skills.ts";
import type { OfferedFile } from "./Skills.ts";
import { SkillStore } from "./SkillStore.ts";

const encoder = new TextEncoder();

const usualOf = (source: Skill.SkillSource): Instance["usual"] => {
  return source._tag === "BuiltIn" && source.plugin !== undefined ? { plugin: source.plugin } : null;
};

/** As a thing that places have or have not. */
export const instanceOf = ({ name, source, current, zones, projectId }: Skill.Skill): Instance => {
  const group = Skill.groupFrom(source);
  return {
    ref: refOf(SKILL, name),
    kindName: "Skill",
    about: Excerpt.line(current.description),
    zones: zones ?? ALL_ZONES,
    ...(projectId === undefined ? {} : { projectId }),
    problem: null,
    usual: usualOf(source),
    place: { page: "skills", row: name },
    canBeMain: false,
    canRename: false,
    isTemporary: false,
    ...(group === undefined ? {} : { group: { key: group.key, name: group.name } }),
  };
};

const folderOfCalled = (skill: Skill.CalledSkill) => Skill.skillFolderOf(Skill.skillIdOf(skill));

/** What agents of a project find: the skills that are there, and those of servers that were called. */
export const makeOfferedSkills = Effect.fn("makeOfferedSkills")(function* (
  list: Effect.Effect<ReadonlyArray<Skill.Skill>>,
) {
  const store = yield* SkillStore;
  const called = yield* CalledSkillStore;
  const servers = yield* McpServers;
  const projects = yield* Projects;

  const here = Effect.fnUntraced(function* (id: Project.ProjectId, whose: Whose | undefined) {
    const { view } = yield* projects.equipped(id, whose);
    return (yield* list).filter((skill) => standingIn(view, instanceOf(skill)).standing === "here");
  });

  /** Skills of its servers that were called there: with a server that is sent away they are gone. */
  const calledIn = Effect.fnUntraced(function* (id: Project.ProjectId, whose: Whose | undefined) {
    const all = yield* asked(called.ofProject(id));
    const usable = new Set(all.length === 0 ? [] : (yield* servers.usable(id, whose)).map(({ name }) => name));
    return all.filter(({ server }) => usable.has(server));
  });

  /** All that agents of a project see, each with its folder: the skills that are there, then those of servers. */
  const visibleIn = Effect.fnUntraced(function* (id: Project.ProjectId, whose: Whose | undefined) {
    const own = yield* here(id, whose);
    const ofServers = yield* calledIn(id, whose);
    const all = [
      ...own.map(({ name, updatedAt, current: { description } }) => ({
        folder: name,
        description,
        modifiedAt: updatedAt,
      })),
      ...ofServers.map((skill) => ({
        folder: folderOfCalled(skill),
        description: skill.version.description,
        modifiedAt: skill.calledAt,
      })),
    ];
    return { all, own: own.map(({ name }) => name), hasOfServers: ofServers.length > 0 };
  });

  return {
    offered: Effect.fn("Skills.offered")(function* (id: Project.ProjectId, whose?: Whose) {
      return (yield* visibleIn(id, whose)).all.map(({ folder, description }) => ({ name: folder, description }));
    }, orDieAway),

    offeredFiles: Effect.fn("Skills.offeredFiles")(function* (id: Project.ProjectId, whose?: Whose) {
      const { all: visible, own, hasOfServers } = yield* visibleIn(id, whose);
      if (visible.length === 0) {
        return [];
      }
      const modifiedAt = new Map(visible.map((skill) => [skill.folder, skill.modifiedAt]));
      const fileIn = (
        folder: string,
        { path, size, isExecutable }: Pick<OfferedFile, "path" | "size" | "isExecutable">,
        read: OfferedFile["read"],
      ): OfferedFile => ({
        path: `${SKILLS}/${folder}/${path}`,
        size,
        isExecutable,
        modifiedAt: modifiedAt.get(folder) ?? 0,
        read,
      });
      const files = yield* asked(store.files(own));
      const filesOfServers = hasOfServers ? yield* asked(called.files(id)) : [];
      const index = encoder.encode(visible.map(({ folder, description }) => `${folder}: ${description}\n`).join(""));
      return [
        {
          path: SKILLS_INDEX,
          size: index.length,
          isExecutable: false,
          modifiedAt: Math.max(...modifiedAt.values()),
          read: Effect.succeed(index),
        },
        ...files
          .filter(({ isNewer }) => !isNewer)
          .map((file) => fileIn(file.skill, file, orDieAway(asked(store.content(file.digest))))),
        ...filesOfServers
          .filter((file) => modifiedAt.has(folderOfCalled(file)))
          .map((file) => fileIn(folderOfCalled(file), file, orDieAway(asked(called.content(file))))),
      ];
    }, orDieAway),
  };
});
