import type { ProviderId } from "@loft/domain/Template";
import { waitUntil } from "@loft/domain/testing/waiting";
import { RUNTIME } from "@loft/plugin-microsandbox/Runtime";
import { PLUGIN } from "@loft/plugin-microsandbox/Server";
import { programStoreTest } from "@loft/plugin-microsandbox/server/ProgramStoreTest";
import type { ProgramRows } from "@loft/plugin-microsandbox/server/ProgramStoreTest";
import { makeRuntimes, Runtimes } from "@loft/plugin-microsandbox/server/Runtimes";
import { Servers } from "@loft/plugin-microsandbox/server/Servers";
import { ServersLive } from "@loft/plugin-microsandbox/server/ServersLive";
import { Self } from "@loft/plugin/Self";
import { Addresses } from "@loft/plugin/server/Addresses";
import { Environments } from "@loft/plugin/server/Environments";
import { Folder } from "@loft/plugin/server/Folder";
import { Programs } from "@loft/plugin/server/Programs";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Updatables } from "@loft/plugin/server/Updatables";
import * as Digest from "effect/crypto/Digest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { EnvironmentProviders } from "../../../src/environments/EnvironmentProviders.ts";
import { TurnedOff as TurnedOffHere } from "../../../src/equipment/TurnedOff.ts";
import { makeFolderMachines } from "../../../src/machines/folderMachines.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { makePluginEnvironments } from "../../../src/plugins/environments.ts";
import { projectIn } from "../threads.ts";
import { folders, MISSING_IMAGE, template, zoneHere } from "./machinery.ts";
import { makeProgram } from "./microsandboxKit.ts";
import { TerminalsHere } from "./terminalsHere.ts";

const makeKept = Effect.gen(function* () {
  const rows: ProgramRows = new Map();
  let releases: string | undefined;
  return {
    /** By their keys. */
    rows,
    /** Where releases of microsandbox are from now on; nothing for the usual place. */
    from: (address: string | undefined) =>
      Effect.sync(() => {
        releases = address;
      }),
    around: Layer.mergeAll(
      Layer.succeed(Self, { id: PLUGIN, name: "microsandbox", tell: () => Effect.void }),
      Layer.succeed(Addresses, { get: () => Effect.sync(() => releases) }),
      Layer.succeed(Folder, {
        path: Effect.succeed(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "loft-plugin-" })),
      }),
      Layer.succeed(Updatables, { add: () => Effect.void, changed: Effect.void }),
      Layer.succeed(Programs, {
        add: () => Effect.void,
        script: (name, word, reader) =>
          Effect.succeed({ path: `/link/${reader === "powershell" ? "windows/" : ""}${name}/${word}`, pin: null }),
        newer: () => Effect.undefined,
        signed: (name, { arch }) => Effect.succeed({ file: `${name}-${arch}`, sha256: "of it", signature: "by loft" }),
        ready: () => Effect.void,
      }),
      Layer.effect(
        Environments,
        Effect.gen(function* () {
          const { register } = yield* EnvironmentProviders;
          return { ...(yield* makePluginEnvironments()), add: register };
        }),
      ),
      Layer.effect(
        TurnedOff,
        Effect.map(TurnedOffHere, ({ has, changes, set }) => ({
          has: (row, page = PLUGIN) => has({ page, row }),
          changes,
          forget: (row) => set({ page: PLUGIN, row }, false),
        })),
      ),
      Digest.layerWebCrypto,
    ),
  };
});
class Kept extends Context.Service<Kept, Effect.Success<typeof makeKept>>()("@loft/server/test/Microsandbox") {}

/**
 * Servers with microsandbox without a server of Loft: the plugin's service as it is, over rows in memory. What calls it
 * is `makeProgram`, whose machines are those of `machinery.ts`.
 */
export const MicrosandboxHere = ServersLive.pipe(
  Layer.provideMerge(Layer.effect(Runtimes, makeRuntimes(RUNTIME))),
  Layer.provide(Layer.unwrap(Effect.map(Kept, ({ rows }) => programStoreTest(rows)))),
  Layer.provideMerge(Layer.unwrap(Effect.map(Kept, ({ around }) => around))),
  Layer.provideMerge(Layer.effect(Kept, makeKept)),
  Layer.provideMerge(TerminalsHere),
);
export const programsKept = Effect.map(Kept, ({ rows }) => rows);
export const releasesFrom = (address: string | undefined) => Effect.flatMap(Kept, ({ from }) => from(address));

/** A new one, with machines of its own. */
export const programHere = Effect.gen(function* () {
  return yield* makeProgram(yield* makeFolderMachines({ ...(yield* folders()), missing: MISSING_IMAGE }));
});
export const wordOf = Effect.gen(function* () {
  const { path } = yield* (yield* Servers).invite;
  return path.slice(path.lastIndexOf("/") + 1);
});
export const serverOf = Effect.fnUntraced(function* (id: ProviderId) {
  return (yield* (yield* Servers).list).find(({ providerId }) => providerId === id);
});
/** It counts as there some moments after its program was let in. */
export const isHere = (id: ProviderId) =>
  serverOf(id).pipe(waitUntil("the server to be there", (server) => server?.state === "Here"));
export const statusOf = Effect.fnUntraced(function* (id: ProviderId) {
  return (yield* (yield* Servers).statuses).find(({ key }) => key === id)?.status;
});
/** A server that was added by the command, with its program there. */
export const added = Effect.gen(function* () {
  const { list } = yield* Servers;
  const before = new Set((yield* list).map(({ providerId }) => providerId));
  const program = yield* programHere;
  const first = yield* program.stay({ invitation: yield* wordOf });
  yield* first.word;
  const own = yield* Effect.fromNullishOr((yield* list).find(({ providerId }) => !before.has(providerId)));
  yield* isHere(own.providerId);
  return { program, first, id: own.providerId };
});
/** An environment on such a server, in a project of its own. */
export const boxOn = Effect.fnUntraced(function* (id: ProviderId, said: Parameters<typeof template>[2] = {}) {
  const { id: zoneId } = yield* zoneHere;
  const { id: templateId } = yield* template({ id }, [zoneId], said);
  const { id: projectId } = yield* projectIn(zoneId);
  return yield* (yield* Machines).create({ templateId, projectId });
});
