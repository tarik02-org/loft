import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import type { CredentialRef } from "@loft/domain/Credential";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import type { ProjectId } from "@loft/domain/Project";
import { resolve } from "@loft/domain/Settings";
import { groupFrom, SkillName } from "@loft/domain/Skill";
import type { RepositoryPlace, Skill, SkillPlace } from "@loft/domain/Skill";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { InstanceNames } from "../../../src/catalog/InstanceNames.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { RepositoryFailed } from "../../../src/git/error.ts";
import { GitRemotes } from "../../../src/git/GitRemotes.ts";
import type { Remote } from "../../../src/git/GitRemotes.ts";
import { McpServers } from "../../../src/mcp/McpServers.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { CalledSkillStore } from "../../../src/skills/CalledSkillStore.ts";
import { CalledSkillStoreTest } from "../../../src/skills/CalledSkillStoreTest.ts";
import { Skills } from "../../../src/skills/Skills.ts";
import { makeSkills } from "../../../src/skills/SkillsLive.ts";
import { SkillStoreTest } from "../../../src/skills/SkillStoreTest.ts";
import { equippedOf } from "../equipped.ts";

type Files = Readonly<Record<string, string | null>>;
interface Commit {
  readonly id: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

const MAIN = "main";
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const wanted = ([folder, name]: readonly [string, string]) => ({ folder, name: SkillName.make(name) });

/** Repositories elsewhere, in memory. */
const makeRemotes = () => {
  const repositories = new Map<string, Map<string, Commit>>();
  const find = ({ url, ref }: Remote) =>
    Effect.suspend(() => {
      const commit = repositories.get(url)?.get(ref ?? MAIN);
      return commit === undefined
        ? Effect.fail(new RepositoryFailed({ url, reason: "NoRef", detail: ref }))
        : Effect.succeed(commit);
    });
  const layer = Layer.succeed(GitRemotes, {
    refs: ({ url }) =>
      Effect.sync(() => {
        const branches = [...(repositories.get(url)?.keys() ?? [])];
        return { main: branches.includes(MAIN) ? MAIN : null, branches, tags: [] };
      }),
    latest: (remote) => Effect.map(find(remote), ({ id }) => id),
    tree: (remote) =>
      Effect.map(find(remote), ({ id, files }) => ({
        commit: id,
        entries: [...files.keys()].map((path) => ({ path, id: path, kind: "file" as const, isExecutable: false })),
        measure: () => Effect.succeed(new Map([...files].map(([path, { length }]) => [path, length]))),
        read: () => Effect.succeed(files),
      })),
  });
  /** An empty one. */
  const repository = () => {
    const url = `https://code.example/${repositories.size}`;
    const branches = new Map<string, Commit>();
    repositories.set(url, branches);
    let commits = 0;
    return {
      at: (
        more: { readonly ref?: string; readonly folder?: string; readonly credential?: CredentialRef } = {},
      ): RepositoryPlace => ({
        _tag: "Repository",
        url,
        ref: null,
        folder: "",
        credential: null,
        ...more,
      }),
      /** Writes these, or removes those that are `null`. Answers with the commit. */
      commit: (files: Files) => {
        const all = new Map(branches.get(MAIN)?.files);
        for (const [path, content] of Object.entries(files)) {
          if (content === null) {
            all.delete(path);
          } else {
            all.set(path, new TextEncoder().encode(content));
          }
        }
        const id = `${url}#${(commits += 1)}`;
        branches.set(MAIN, { id, files: all });
        return id;
      },
      branch: (name: string) => {
        const main = branches.get(MAIN);
        if (main !== undefined) {
          branches.set(name, main);
        }
      },
      /** Has it have nothing any more. */
      empty: () => branches.clear(),
    };
  };
  return { layer, repository };
};

/** The skills of a Loft without one: over stores, repositories and projects in memory, and these MCP servers. */
export const makeSkillsHere = Effect.fnUntraced(function* (servers: Partial<McpServers["Service"]> = {}) {
  const remotes = makeRemotes();
  const levels = new Map<ProjectId, ReadonlyMap<string, Level>>();
  const forget = (name: string) =>
    Effect.sync(() => {
      for (const [id, said] of levels) {
        levels.set(id, new Map([...said].filter(([one]) => one !== name)));
      }
    });
  const instances: Array<Effect.Effect<ReadonlyArray<Instance>>> = [];
  const around = Layer.mergeAll(
    WithoutDatabase,
    NodeCrypto.layer,
    SkillStoreTest,
    CalledSkillStoreTest,
    remotes.layer,
    Layer.mock(McpServers, { list: Effect.succeed([]), usable: () => Effect.succeed([]), ...servers }),
    Layer.mock(Instances, { register: ({ list }) => Effect.sync(() => void instances.push(list)) }),
    Layer.mock(InstanceNames, { forget, forgetGroup: forget }),
    Layer.mock(Projects, {
      equipped: (id) =>
        Effect.sync(() => {
          const settings = { equipment: Object.fromEntries(levels.get(id) ?? []) };
          return equippedOf(id, { settings: resolve([{ source: { kind: "project", id, name: id }, settings }]) });
        }),
    }),
  );
  const context = yield* Layer.build(Layer.provideMerge(Layer.effect(Skills, makeSkills()), around));
  const skills = Context.get(context, Skills);

  return {
    skills,
    called: Context.get(context, CalledSkillStore),
    repository: remotes.repository,
    /** Says in a project how much of these is there, and nothing of others. */
    say: (id: ProjectId, ...said: ReadonlyArray<readonly [skill: string, level: Level]>) =>
      Effect.sync(() => {
        levels.set(id, new Map(said.map(([skill, level]) => [refOf(SKILL, skill), level])));
      }),
    /** The same of all skills of a source. */
    sayOfSource: (id: ProjectId, { source }: Skill, level: Level) =>
      Effect.sync(() => {
        levels.set(id, new Map([...(levels.get(id) ?? []), [groupFrom(source)?.key ?? "", level]]));
      }),
    /** The names of all that is said there. */
    saidIn: (id: ProjectId) => Effect.sync(() => [...(levels.get(id)?.keys() ?? [])]),
    /** Has the skills of these folders be here, each under a name. */
    bring: Effect.fnUntraced(function* (
      place: SkillPlace,
      first: readonly [string, string],
      ...others: ReadonlyArray<readonly [string, string]>
    ) {
      const { id: offerId } = yield* skills.look(place);
      yield* skills.choose({ offerId, add: [wanted(first), ...others.map(wanted)], update: [], remove: [] });
    }),
    /** Has one get what is at a place now, as somebody who has just looked there. */
    update: Effect.fnUntraced(function* (place: SkillPlace, name: string) {
      const seen = (yield* skills.list).find((skill) => skill.name === name);
      const { id: offerId } = yield* skills.look(place);
      const update = [{ name: SkillName.make(name), digest: seen?.current.digest ?? "" }];
      yield* skills.choose({ offerId, add: [], update, remove: [] });
    }),
    write: (name: string, instructions = `How to do ${name}.`) =>
      skills.write({ name: SkillName.make(name), description: `Does ${name}.`, instructions }),
    find: (name: string) => Effect.map(skills.list, (all) => all.find((skill) => skill.name === name)),
    /** The texts of a skill's files, by path. */
    texts: Effect.fnUntraced(function* (name: string, which: "current" | "newer" = "current") {
      const files = (yield* skills.files(SkillName.make(name)))[which];
      return Object.fromEntries(
        yield* Effect.forEach(files, ({ path, digest }) =>
          Effect.map(skills.content(digest), (bytes) => [path, text(bytes)] as const),
        ),
      );
    }),
    /** What there is for threads to work with. */
    instances: Effect.map(Effect.all(instances), (all) => all.flat()),
  };
});
