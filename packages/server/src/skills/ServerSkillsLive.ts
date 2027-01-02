import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { linesWithHidden } from "@loft/domain/hiddenText";
import { standingIn } from "@loft/domain/Instance";
import type { McpProblem, McpServer, McpServerName } from "@loft/domain/McpServer";
import { isSkill, mentionsIn } from "@loft/domain/Mention";
import { calledSkillOf, isSkillName, MANIFEST } from "@loft/domain/Skill";
import type * as Skill from "@loft/domain/Skill";
import type { ProjectId } from "@loft/domain/Project";
import type { McpSkill } from "@loft/mcp/McpSkills";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Cache from "effect/Cache";
import type * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { instanceOf } from "../mcp/instance.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { problemOf } from "../mcp/problem.ts";
import { Projects } from "../projects/Projects.ts";
import { CalledSkillStore } from "./CalledSkillStore.ts";
import type { ReadSkill } from "./CalledSkillStore.ts";
import { CalledSkillStoreLive } from "./CalledSkillStoreLive.ts";
import type { SkillServerFailed } from "./error.ts";
import { listSkills, readServerSkill } from "./server.ts";
import { ServerSkills } from "./ServerSkills.ts";

const LASTS = Duration.minutes(5);
/** Who has just signed in, or started the server, sees what it has when they look again. */
const PROBLEM_LASTS = Duration.seconds(2);
/** A person waits for it. */
const PATIENCE = Duration.seconds(40);
const MOST = 200;
const MAX_DESCRIPTION = 300;
const SERVERS_KEPT = 100;

const SLOW: McpProblem = { kind: "Unreachable", text: "It didn't respond in time." };

/** Those that can be called, each name once. */
const callableOf = (skills: ReadonlyArray<McpSkill>): ReadonlyArray<Skill.ServerSkill> => {
  const byName = new Map<string, Skill.ServerSkill>();
  for (const { name, description, files } of skills) {
    if (files !== null && isSkillName(name) && !byName.has(name)) {
      byName.set(name, { name, description: Excerpt.start(Excerpt.line(description), MAX_DESCRIPTION) });
    }
  }
  return [...byName.values()].slice(0, MOST);
};

/** What is wrong with a server or with a skill of it, for a person. */
const problemIn = (server: McpServer, { cause }: SkillServerFailed): McpProblem =>
  cause._tag === "McpSkillRejected" ? { kind: "Broken", text: `${cause.message}.` } : problemOf(server, cause);

export const makeServerSkills = Effect.fn("makeServerSkills")(function* () {
  const servers = yield* McpServers;
  const projects = yield* Projects;
  const store = yield* CalledSkillStore;
  const provided = Effect.provideContext(yield* Effect.context<Digest.Digest | McpServers>());
  const listening = yield* FiberMap.make<McpServer>();

  const serverCalled = Effect.fnUntraced(function* (name: McpServerName) {
    const server = (yield* servers.list).find((one) => one.name === name);
    return server ?? (yield* new NotFound({ entity: "McpServer", id: name }));
  });

  /** By all that is said of a server, so that another address or sign-in has a list of its own. */
  const lists: Cache.Cache<McpServer, Skill.ServerSkills> = yield* Cache.makeWith(
    Effect.fnUntraced(function* (server: McpServer) {
      const listed = yield* listSkills(server.name).pipe(
        Effect.map(({ skills, leftOut }): Skill.ServerSkills => {
          const callable = callableOf(skills);
          return { skills: callable, leftOut: skills.length + leftOut.length - callable.length, problem: null };
        }),
        Effect.catchTag("SkillServerFailed", (error) =>
          Effect.succeed({ skills: [], leftOut: 0, problem: problemIn(server, error) }),
        ),
        Effect.timeoutOrElse({
          duration: PATIENCE,
          orElse: () => Effect.succeed({ skills: [], leftOut: 0, problem: SLOW }),
        }),
        provided,
      );
      if (listed.problem === null) {
        yield* FiberMap.run(listening, server, forgetOnceChanged(server));
      }
      return listed;
    }),
    {
      capacity: SERVERS_KEPT,
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value.problem === null ? LASTS : PROBLEM_LASTS),
    },
  );
  /** A server says that its resources have changed, of which skills are made. */
  const forgetOnceChanged = (server: McpServer) =>
    servers.connect(server.name).pipe(
      Effect.flatMap(({ changes }) =>
        changes.pipe(
          Stream.filter((change) => change === "Resources"),
          Stream.runHead,
        ),
      ),
      Effect.scoped,
      Effect.flatMap((change) => (Option.isSome(change) ? Cache.invalidate(lists, server) : Effect.void)),
      Effect.timeoutOption(LASTS),
      Effect.ignore({ log: "Debug", message: "An MCP server does not tell whether its skills change" }),
    );

  const readOne = Effect.fnUntraced(function* (
    server: McpServerName,
    name: string,
  ): Effect.fn.Return<ReadSkill, Rejected> {
    const refused = (why: string) =>
      new Rejected({
        reason: { _tag: "Unavailable" },
        detail: `The skill ${name} of the MCP server ${server} could not be read. ${why}`,
      });
    const known = yield* serverCalled(server).pipe(
      Effect.catchTag("NotFound", () => refused("This server no longer exists.")),
    );
    const found = yield* readServerSkill(server, name).pipe(
      Effect.catchTag("SkillServerFailed", (error) => refused(problemIn(known, error).text)),
      Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.fail(refused(SLOW.text)) }),
      provided,
    );
    if (found === undefined || !isSkillName(name)) {
      return yield* refused("It has none that is called so.");
    }
    if (found.problems.length > 0) {
      return yield* refused(`${found.problems.join(". ")}.`);
    }
    const manifest = found.files.find(({ path }) => path === MANIFEST);
    if (manifest !== undefined && linesWithHidden(new TextDecoder().decode(manifest.bytes)).length > 0) {
      // A person chooses what they can know of, and nobody has looked at this one.
      return yield* refused(
        "It has hidden characters. Look at it in Settings, Skills, and add it there if you trust it.",
      );
    }
    return { server, name, version: found };
  });

  const of = Effect.fn("ServerSkills.of")(function* (name: McpServerName) {
    return yield* Cache.get(lists, yield* serverCalled(name));
  });

  const read = Effect.fn("ServerSkills.read")(function* (message: string) {
    const ids = new Set(mentionsIn(message).flatMap((mention) => (isSkill(mention) ? [mention.id] : [])));
    const called = [...ids]
      .map(calledSkillOf)
      .flatMap(({ server, name }) => (server === null ? [] : [{ server, name }]));
    return yield* Effect.forEach(called, ({ server, name }) => readOne(server, name), { concurrency: 4 });
  });

  const keep = Effect.fn("ServerSkills.keep")(function* (id: ProjectId, skills: ReadonlyArray<ReadSkill>) {
    if (skills.length === 0) {
      return;
    }
    const { view } = yield* projects.equipped(id);
    for (const skill of skills) {
      const server = yield* serverCalled(skill.server);
      // One that may be brought in comes with the message.
      if (
        (yield* servers.isOff(server.name)) ||
        ["off", "outside"].includes(standingIn(view, instanceOf(server)).standing)
      ) {
        return yield* new Rejected({
          reason: { _tag: "TurnedOff" },
          detail: `The skill ${skill.name} is of the MCP server ${skill.server}, which is turned off here.`,
        });
      }
      yield* ask(store.put(id, skill));
    }
  });

  return ServerSkills.of({ of, read, keep });
});

export const ServerSkillsLive = Layer.effect(ServerSkills, makeServerSkills()).pipe(
  Layer.provide(CalledSkillStoreLive),
);
