import { CallId } from "@loft/domain/CallId";
import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { InstanceRef, refOf, SKILL } from "@loft/domain/Equipment";
import type { Placed } from "@loft/domain/Instance";
import { FolderId, FolderProblem } from "@loft/domain/ProjectFolder";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ALL_ZONES, NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { expect, it } from "@effect/vitest";

import { Access } from "../access/Access.ts";
import type { Intended } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { Folders } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { Projects } from "../projects/Projects.ts";
import { FoundServers } from "../mcp/FoundServers.ts";
import { Skills } from "../skills/Skills.ts";
import { makeThreadEquipment } from "./threadEquipment.ts";

const noPlugins = Layer.mock(Plugins, {
  ofHost: () => undefined,
  hooks: { answer: () => Effect.succeed(HttpServerResponse.empty()), list: Effect.succeed([]) },
  usedIn: () => Effect.succeed(new Set<never>()),
});
const HOME = "/home/mira";
const NIMBUS: Environment = {
  id: EnvironmentId.make("nimbus-id"),
  name: "nimbus",
  target: { _tag: "Ssh", host: "nimbus" },
  zones: NO_ZONE,
};
const thread = { id: ThreadId.make("thread"), projectId: ProjectId.make("project") };

const full = (path: string) => path.replace("~", HOME);

interface World {
  /** The folders of the environment that are there. */
  readonly there?: ReadonlyArray<string>;
  /** Whether it can be asked only once somebody works there. */
  readonly sleeps?: boolean;
  readonly isHere?: boolean;
  /** Why nothing can be done there. */
  readonly problem?: string | null;
  /** What the person chooses on the card, for each folder. */
  readonly chooses?: ReadonlyArray<string>;
}

/** An environment that a thread can bring in, and what the person was asked and has in their project by then. */
const worldOf = ({ there = [], sleeps = false, isHere = false, problem = null, chooses }: World) => {
  const asked: Array<Intended> = [];
  const kept: Array<ProjectFolder & { readonly by: string }> = [];
  const all = new Set(there.map((path) => `${HOME}/${path}`));
  let isAsleep = sleeps;
  let standing: "here" | "demand" = isHere ? "here" : "demand";
  const instance = {
    ref: InstanceRef.make("env/nimbus"),
    kindName: "Environment",
    about: "",
    zones: ALL_ZONES,
    problem,
    usual: null,
    place: { page: "environments", row: NIMBUS.id },
    canBeMain: true,
    canRename: false,
    isTemporary: false,
  } as const;
  const layer = Layer.mergeAll(
    Layer.mock(Access, {
      check: (_call, intended) =>
        Effect.sync(() => {
          // Bringing it in asks, and what is done in it does not.
          if (intended.kind !== "environment.attach") {
            return {};
          }
          asked.push(intended);
          return { folders: chooses ?? intended.folders?.folders.map(({ path }) => path) };
        }),
    }),
    Layer.mock(Catalog, { environment: () => Effect.succeed(NIMBUS) }),
    Layer.mock(Equipment, {
      of: () => Effect.sync(() => [{ instance, standing, level: "demand" }]),
      bring: () =>
        Effect.sync(() => {
          standing = "here";
        }),
    }),
    noPlugins,
    Layer.mock(Machines, {
      use: () =>
        Effect.sync(() => {
          isAsleep = false;
        }),
    }),
    Layer.mock(Projects, { saidIn: () => Effect.succeed([]) }),
    Layer.mock(FoundServers, { of: () => Effect.succeed([]) }),
    Layer.mock(Skills, { offered: () => Effect.succeed([]) }),
    Layer.mock(Folders, {
      wanted: (_id, { path }) =>
        isAsleep
          ? new EnvironmentUnavailable({ environment: "nimbus", reason: { _tag: "Asleep" }, detail: "it is asleep" })
          : Effect.succeed({ path: full(path), home: HOME, isThere: all.has(full(path)) }),
      make: (_id, path) => Effect.sync(() => void all.add(path)),
      add: (_id, { environmentId, path, isMain = false }, by) =>
        Effect.suspend(() => {
          if (!all.has(full(path))) {
            return new FolderProblem({ detail: `There is no folder ${full(path)} at nimbus` });
          }
          const folder = {
            id: FolderId.make(path),
            environmentId,
            path: full(path),
            isRepository: false,
            remote: null,
            isMain: isMain || kept.length === 0,
          };
          kept.push({ ...folder, by });
          return Effect.succeed(folder);
        }),
      beginAnew: () => Effect.undefined,
    }),
  );
  const equip = Effect.fnUntraced(function* (input: Record<string, unknown>) {
    const { tool } = yield* makeThreadEquipment({
      thread,
      refresh: Effect.succeed({ servers: [], plugins: [] }),
      hear: () => [],
    });
    const call = { callId: CallId.make("call"), inScript: false, output: () => undefined, resumes: () => false };
    const answer = yield* tool
      .run({ what: "env/nimbus", why: "To see", ...input }, call)
      .pipe(Effect.catch(({ message }) => Effect.succeed(message)));
    return typeof answer === "string" ? answer : answer.text;
  }, Effect.provide(layer));
  return { equip, asked, kept, isHere: () => standing === "here", has: (path: string) => all.has(`${HOME}/${path}`) };
};

it.effect("asks for an environment with the folder that the work is in, and has it begin there", () =>
  Effect.gen(function* () {
    const { equip, asked, kept } = worldOf({ there: ["work/tides"] });
    const said = yield* equip({ folder: "~/work/tides" });
    expect(asked).toMatchObject([
      {
        kind: "environment.attach",
        target: "nimbus",
        about: "Starts in ~/work/tides",
        folders: { environmentId: NIMBUS.id, home: HOME, folders: [{ path: `${HOME}/work/tides` }] },
      },
    ]);
    expect(kept).toMatchObject([{ path: `${HOME}/work/tides`, isMain: true, by: "agent" }]);
    expect(said).toContain("commands begin in it");
  }),
);

it.effect("works in the folder that the person chose instead, which is theirs, and tells the agent", () =>
  Effect.gen(function* () {
    const { equip, kept } = worldOf({ there: ["work/tides", "work/harbour"], chooses: [`${HOME}/work/harbour`] });
    const said = yield* equip({ folder: "~/work/tides" });
    expect(kept).toMatchObject([{ path: `${HOME}/work/harbour`, isMain: true, by: "person" }]);
    expect(said).toContain(`The person chose another folder than \`${HOME}/work/tides\``);
    expect(said).toContain(`${HOME}/work/harbour`);
  }),
);

it.effect("says why an environment that does not work cannot be brought in, and asks nobody", () =>
  Effect.gen(function* () {
    const { equip, asked } = worldOf({ problem: "Its key is not trusted any more." });
    expect(yield* equip({})).toContain("env/nimbus does not work now: Its key is not trusted any more.");
    expect(asked).toEqual([]);
  }),
);

it.effect("asks nobody about a folder that is not there, unless it is to be made", () =>
  Effect.gen(function* () {
    const { equip, asked, kept, isHere, has } = worldOf({ there: ["work/tides"] });
    const refused = yield* equip({ folder: "~/work/new" });
    expect(refused).toContain(
      `There is no folder ${HOME}/work/new at nimbus. Nobody was asked, and nimbus is not brought in`,
    );
    expect({ asked, isHere: isHere() }).toEqual({ asked: [], isHere: false });

    yield* equip({ folder: ["~/work/tides", "~/work/new"], make: true });
    expect(asked[0]?.about).toBe("Starts in ~/work/tides; also ~/work/new, which it creates");
    expect(has("work/new")).toBe(true);
    expect(kept.map(({ path, isMain }) => [path, isMain])).toEqual([
      [`${HOME}/work/tides`, true],
      [`${HOME}/work/new`, false],
    ]);
  }),
);

it.effect(
  "asks about a folder of an environment that sleeps as it was named, and says afterwards if it is not there",
  () =>
    Effect.gen(function* () {
      const { equip, asked, kept, isHere } = worldOf({ sleeps: true });
      const said = yield* equip({ folder: "~/work/tides" });
      expect(asked[0]?.folders).toEqual({ environmentId: NIMBUS.id, folders: [{ path: "~/work/tides" }] });
      expect(kept).toEqual([]);
      // It is there all the same, as the person has allowed it.
      expect(isHere()).toBe(true);
      expect(said).toContain("`nimbus` is attached");
      expect(said).toContain("~/work/tides was not added");
    }),
);

it.effect("adds a folder of an environment that is here without a question", () =>
  Effect.gen(function* () {
    const { equip, asked, kept } = worldOf({ there: ["work/tides"], isHere: true });
    yield* equip({ folder: "~/work/tides" });
    expect(asked).toEqual([]);
    expect(kept).toMatchObject([{ path: `${HOME}/work/tides`, by: "agent" }]);
  }),
);

/** A skill that is there for a thread. */
const placed = (name: string): Placed => ({
  instance: {
    ref: refOf(SKILL, name),
    kindName: "Skill",
    about: `Does ${name}.`,
    zones: ALL_ZONES,
    problem: null,
    usual: null,
    place: { page: "skills", row: name },
    canBeMain: false,
    canRename: false,
    isTemporary: false,
  },
  standing: "here",
  level: "on",
});

it.effect("tells an agent with the next message which skills came in and went since it heard last, once", () => {
  let here = ["tides"];
  const around = Layer.mergeAll(
    Layer.mock(Access, {}),
    Layer.mock(Catalog, {}),
    Layer.mock(Machines, {}),
    noPlugins,
    Layer.mock(Folders, {}),
    Layer.mock(Projects, { saidIn: () => Effect.succeed([]) }),
    Layer.mock(Equipment, { of: () => Effect.sync(() => here.map(placed)) }),
    Layer.mock(FoundServers, { of: () => Effect.succeed([]) }),
    Layer.mock(Skills, { offered: () => Effect.sync(() => here.map((name) => ({ name, description: "" }))) }),
  );
  return Effect.gen(function* () {
    const nothing = { servers: [], plugins: [] };
    const { told, news } = yield* makeThreadEquipment({ thread, refresh: Effect.succeed(nothing), hear: () => [] });
    const { atFirst } = yield* told(nothing);
    const atOnce = yield* news(nothing);
    here = ["tides", "winds"];
    const came = [yield* news(nothing), yield* news(nothing)];
    here = ["tides"];
    const went = yield* news(nothing);
    expect([...atFirst]).toEqual(["skill/tides"]);
    expect(atOnce).toBeUndefined();
    expect(came[0]).toContain("The skill winds is here: Does winds. Read `/skills/winds/SKILL.md` before you use it.");
    expect(came[0]).not.toContain("tides");
    expect(came[1]).toBeUndefined();
    expect(went).toContain("Not here any more: skill/winds.");
  }).pipe(Effect.provide(around));
});
