import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { Projects } from "@loft/plugin/server/Projects";
import { Versions } from "@loft/plugin/server/Versions";
import { Wants } from "@loft/plugin/server/Wants";
import { Work } from "@loft/plugin/server/Work";
import type { BeginWork } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ANSWERED, PROBLEMS } from "../src/Problem.ts";
import { Problems } from "../src/server/Problems.ts";
import { ProblemsLive } from "../src/server/ProblemsLive.ts";
import { ProblemStoreTest } from "../src/server/ProblemStoreTest.ts";
import { mentions } from "../src/server/mentions.ts";
import { tools } from "../src/server/tools.ts";

/** What an agent met in a sandbox of 4 GB. */
export const MEMORY = {
  title: "A sandbox can't get more memory",
  wanted: "Run the linter, which needs more than 4 GB",
  happened: 'change_environment said "microsandbox on nimbus can\'t change that"',
  severity: "blocked",
  tool: "change_environment",
} as const;

/** Problems with what agents have for them, over a store in memory. Projects and zones are only said here. */
export const makeProblemHost = Effect.gen(function* () {
  const host = yield* makePluginHost("problems");
  const projects = new Map<ProjectId, Project>();
  const outsiders = new Set<ThreadId>();
  const looked: Array<ThreadId> = [];
  const begun: Array<BeginWork> = [];

  const Around = Layer.mergeAll(
    WithoutDatabase,
    NodeCrypto.layer,
    ProblemStoreTest,
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects.values()]),
      whereabouts: (id) =>
        Effect.gen(function* () {
          const own = yield* Effect.fromNullishOr(projects.get(id));
          return {
            own,
            parents: [],
            zone: { id: own.zoneId, repositories: [], allRepositories: [], environments: [] },
          };
        }).pipe(Effect.orDie),
    }),
    Layer.succeed(Versions, {
      loft: "1.4.0",
      ofTool: (called) =>
        Effect.succeed(called === "s3__list" ? { id: PROBLEMS, name: "S3", version: "0.3.0" } : undefined),
    }),
    Layer.mock(Wants, { changed: (id) => Effect.sync(() => void looked.push(id)) }),
    Layer.mock(Work, {
      reachOf: ({ threadId }) =>
        Effect.sync(() => {
          const isForOutside = outsiders.has(threadId);
          return {
            isForOutside,
            hasProject: () => !isForOutside,
            hasZone: () => !isForOutside,
            threads: () => Effect.succeed(new Set()),
            standing: null,
            standsBehind: () => Effect.succeed(!isForOutside),
          };
        }),
      begin: (work) =>
        Effect.map(host.thread({ title: work.title }), ({ id }) => {
          begun.push(work);
          return id;
        }),
    }),
  );
  const services = yield* Layer.build(
    Layer.merge(tools, mentions).pipe(
      Layer.provideMerge(ProblemsLive),
      Layer.provide(Around),
      Layer.provide(host.layer),
    ),
  );
  const problems = Context.get(services, Problems);

  const report = (thread: Thread, input: object) => host.use(thread, "problems__report", input);
  const change = (id: ProjectId, changed: Partial<Project>) =>
    Effect.sync(() => {
      const before = projects.get(id);
      if (before !== undefined) {
        projects.set(id, { ...before, ...changed });
      }
    });
  return {
    ...host,
    problems,
    /** The one that was reported last. */
    latest: Effect.orDie(Effect.flatMap(problems.list, ([one]) => Effect.fromNullishOr(one))),
    begun,
    zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
    /** A thread in a project of its own. */
    threadIn: Effect.fnUntraced(function* (zoneId: ZoneId, more: Partial<Thread> = {}) {
      const projectId = ProjectId.make(crypto.randomUUID());
      projects.set(projectId, projectOf(projectId, { name: "p", zoneId }));
      return yield* host.thread({ projectId, ...more });
    }),
    settleProject: ({ projectId }: Thread) => change(projectId, { settled: true }),
    move: ({ projectId }: Thread, zoneId: ZoneId) => change(projectId, { zoneId }),
    /** Somebody outside has a hand in what its agent does from now on. */
    fromOutside: ({ id }: Thread) => Effect.sync(() => void outsiders.add(id)),
    report,
    /** The same, and answers with what the agent reads. */
    told: Effect.fnUntraced(function* (thread: Thread, input: object) {
      const { text, isError } = yield* report(thread, input);
      return isError ? yield* Effect.die(new Error(text)) : text;
    }),
    /** What its agent gets from another tool for problems, as `problems__list`. */
    use: (thread: Thread, name: string, input: object) => host.use(thread, name, input),
    /** What a thread was told of answers. */
    answersIn: (thread: Thread) =>
      Effect.map(host.itemsOf(thread), (all) =>
        all.map(({ item, wakes }) => ({ wakes, said: item.kind === ANSWERED.id ? item.text : item.kind })),
      ),
    /** For how many problems the person is notified of a thread now. */
    wantsIn: ({ id }: Thread) => Effect.map(problems.wantsIn(id), (all) => all.length),
    /** Threads whose notifications were to be looked at again. */
    looked,
  };
});
