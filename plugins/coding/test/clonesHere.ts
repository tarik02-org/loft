import { Environments } from "@loft/plugin/server/Environments";
import type { ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { BOAT, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import type { CloneStep, NewClone } from "../src/Clone.ts";
import { Clones } from "../src/server/Clones.ts";
import { ClonesLive } from "../src/server/ClonesLive.ts";
import { RepositoriesHere, makeCodingHost } from "./codingHost.ts";

export const TOKEN = "s3cret-of-the-account";

/** This machine in place of an environment, with a home folder of its own. */
export const makeHomeHere = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const folder = `${home}/work`;
  yield* fs.makeDirectory(folder);
  const started: Array<ProgramStart> = [];
  /** What `~` is in a path: another one than that of programs on a computer of a person. */
  const person = { home };

  const environments = Layer.effect(
    Environments,
    Effect.map(
      Environments,
      (here) =>
        ({
          ...here,
          get: () => Effect.succeed(BOAT),
          ofProject: () => Effect.succeed({ main: BOAT, all: [BOAT] }),
          home: () => Effect.sync(() => person.home),
          open: (environment, start, on) => {
            started.push(start);
            return here.open(
              environment,
              {
                cwd: home,
                ...start,
                env: { ...start.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
              },
              on,
            );
          },
        }) satisfies Environments["Service"],
    ),
  ).pipe(Layer.provide(EnvironmentsHere));
  return {
    environments,
    folder,
    person,
    /** What programs were started with, for the arguments that anybody there can list. */
    started,
    text: (path: string) => fs.readFileString(`${home}/${path}`),
    write: (path: string, text: string) => fs.writeFileString(`${home}/${path}`, text),
    make: (path: string) => fs.makeDirectory(`${home}/${path}`, { recursive: true }),
    isThere: (path: string) => fs.exists(`${home}/${path}`),
    /** What is in the folder that it goes into, hidden ones too. */
    left: fs.readDirectory(folder),
  };
});

/** What the token of each account is. */
export const KeychainHere = Layer.mock(Keychain, {
  read: () => Effect.succeed({ token: Redacted.make(TOKEN), username: null, connection: null }),
});

/** Clones with git as it is, on this machine in place of an environment, with a home folder and accounts of its own. */
export const makeClonesHere = Effect.fnUntraced(function* () {
  const host = yield* makeCodingHost();
  const { environments, ...here } = yield* makeHomeHere();
  const { folder } = here;
  const off = new Set<string>();

  const around = Layer.mergeAll(
    environments,
    RepositoriesHere,
    KeychainHere,
    Layer.mock(TurnedOff, { has: (id) => Effect.sync(() => off.has(id)) }),
  );
  const clones = Context.get(
    yield* Layer.build(ClonesLive.pipe(Layer.provide(around), Layer.provide(host.layer))),
    Clones,
  );

  const wanted = (remote: string, name = "tides", branch?: string, into = folder): NewClone => ({
    environmentId: BOAT.id,
    folder: into,
    name,
    remote,
    ...(branch === undefined ? {} : { branch }),
  });
  return {
    ...here,
    clones,
    wanted,
    off,
    account: (address: string) => host.account([], address),
    /** All that is told of one until its end. */
    clone: (...what: Parameters<typeof wanted>): Effect.Effect<ReadonlyArray<CloneStep>, Error> =>
      Stream.runCollect(clones.clone(wanted(...what))),
    branches: (remote: string) => clones.branches({ environmentId: BOAT.id, remote }),
  };
});
