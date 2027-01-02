import { waitUntil } from "@loft/domain/testing/waiting";
import { clockWith } from "@loft/domain/testing/clockWith";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Abilities, MachineState } from "@loft/domain/Machine";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { ProviderId } from "@loft/domain/Template";
import type { SaveTemplate } from "@loft/domain/Template";
import type * as Zone from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { beforeAll } from "@effect/vitest";

import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { makeFolderMachines } from "../../../src/machines/folderMachines.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { EnvironmentProviders } from "../../../src/environments/EnvironmentProviders.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { MachineTemplates } from "../../../src/machines/MachineTemplates.ts";
import { projectIn } from "../threads.ts";

export const KEEPS_ALL: Abilities = { suspend: true, keepsDisk: true };
export const KEEPS_DISK: Abilities = { suspend: false, keepsDisk: true };

export interface Folders {
  readonly id: ProviderId;
  readonly root: string;
  readonly can: Abilities;
}

const decodeHeld = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({ holder: Schema.Int })));
const roots: Array<string> = [];
/** What runs in a machine outlives the server, and so would outlive the tests: a file that has any calls this at its top. */
export const endMachines = () =>
  beforeAll(() =>
    Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        for (const root of roots.splice(0)) {
          for (const ref of yield* fs.readDirectory(root)) {
            const kept = `${root}/${ref}/t`;
            for (const file of (yield* fs.readDirectory(kept, { recursive: true })).filter((name) =>
              name.endsWith(".json"),
            )) {
              // What holds a terminal is noted beside it. The number may be another process's by now.
              const { holder } = yield* decodeHeld(yield* fs.readFileString(`${kept}/${file}`));
              const program = yield* spawner.string(ChildProcess.make("ps", ["-o", "command=", "-p", String(holder)]));
              if (program.includes("pi-env")) {
                yield* spawner.exitCode(ChildProcess.make("kill", [String(holder)]));
              }
            }
          }
          yield* fs.remove(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer), Effect.orDie),
    ),
  );

/** What no provider here has. */
export const MISSING_IMAGE = "missing";

let providers = 0;
/** Where a provider has its folders. Those of the system's temporary folder are too long for sockets. */
export const folders = Effect.fnUntraced(function* (can: Abilities = KEEPS_ALL) {
  const id = ProviderId.make(`folders-${(providers += 1)}`);
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectory({ directory: "/tmp", prefix: "loft-t-" });
  roots.push(root);
  return { id, root, can } satisfies Folders;
});

/** Has machines of these folders for as long as this server runs, or until the scope it answers with is closed. */
export const bringProvider = Effect.fnUntraced(function* (
  of: Folders,
  change: (provider: EnvironmentProvider) => EnvironmentProvider = (provider) => provider,
) {
  const scope = yield* Scope.make();
  const provider = change(yield* makeFolderMachines({ ...of, missing: MISSING_IMAGE }));
  yield* Scope.provide((yield* EnvironmentProviders).register(provider), scope);
  return scope;
});

/** A new one, in which nothing is said. */
export const zoneHere = Effect.flatMap(Catalog, ({ createZone }) =>
  Effect.suspend(() => createZone({ name: `zone ${crypto.randomUUID()}`, settings: {} })),
);

let templates = 0;
export const template = Effect.fnUntraced(function* (
  { id: provider }: Pick<Folders, "id">,
  zoneIds: ReadonlyArray<Zone.ZoneId>,
  said: Partial<SaveTemplate> = {},
) {
  const name = `box${(templates += 1)}`;
  return yield* (yield* MachineTemplates).create({
    name,
    provider,
    image: "debian",
    cpus: 1,
    memoryMb: 512,
    setup: "",
    folders: ["~/work"],
    retention: {},
    zones: onlyIn(...zoneIds),
    ...said,
  });
});

/** As it is for people now. */
export const machine = Effect.fnUntraced(function* (id: EnvironmentId) {
  return (yield* (yield* Machines).list).find(({ environmentId }) => environmentId === id);
});

/** Waits until the machine has come to a state, or has a problem. */
export const arrived = Effect.fnUntraced(function* (id: EnvironmentId, state: MachineState) {
  return yield* machine(id).pipe(
    waitUntil(`machine ${id} to be ${state}, or a problem`, (found) =>
      found === undefined
        ? state === "deleted"
        : (found.state === state && found.wanted === state) || found.problem !== null,
    ),
  );
});

/** All that is due happens as if so much time had passed. */
export const later = Effect.fnUntraced(function* (time: Duration.Input) {
  const clock = yield* Clock.Clock;
  const ahead = Duration.toMillis(time);
  const shifted = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + ahead });
  yield* Effect.provideService((yield* Machines).look, Clock.Clock, shifted);
});

/**
 * As `later`, again and again until the machine is to be in a state, and then waits for that. Whoever uses it in the
 * middle of a look is let be, and only the next look finds it at rest.
 */
export const laterArrived = Effect.fnUntraced(function* (time: Duration.Input, id: EnvironmentId, state: MachineState) {
  yield* Effect.andThen(later(time), machine(id)).pipe(
    waitUntil(`machine ${id} to be wanted ${state}`, (found) => found?.wanted === state),
  );
  return yield* arrived(id, state);
});

/** The machines that are really there. */
export const made = Effect.fnUntraced(function* ({ root }: Folders) {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.forEach(yield* fs.readDirectory(root), (ref) =>
    Effect.all({
      folder: Effect.succeed(`${root}/${ref}`),
      label: fs.readFileString(`${root}/${ref}/label`),
      asleep: fs.exists(`${root}/${ref}/asleep`),
    }),
  );
});

/** One that is awake, in a project of its own, where no agent is. */
export const awake = Effect.fnUntraced(function* (of: Folders, said: Partial<SaveTemplate> = {}) {
  const { id: zoneId } = yield* zoneHere;
  const { id: templateId } = yield* template(of, [zoneId], said);
  const { id: projectId } = yield* projectIn(zoneId);
  const box = yield* (yield* Machines).create({ templateId, projectId });
  yield* arrived(box.id, "hot");
  return { box, projectId, templateId, zoneId };
});

/** Works in a machine as commands of agents do: it is awake before this begins, and stays so until it ends. */
export const using = <A, E, R>(box: Environment, effect: Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Effect.andThen(
      Effect.flatMap(Machines, ({ use }) => use(box)),
      effect,
    ),
  );

/** What a command prints that runs in its folder, which nobody but the test knows of. */
export const inside = Effect.fnUntraced(function* (of: Folders, { id }: Pick<Environment, "id">, command: string) {
  const home = `${(yield* made(of)).find(({ label }) => label === id)?.folder}/home`;
  const printed = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
    ChildProcess.make("sh", ["-c", command], { cwd: home, env: { HOME: home }, extendEnv: true }),
  );
  return printed.trim();
});
