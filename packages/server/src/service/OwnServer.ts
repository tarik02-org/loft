import type { LocalServerState, LocalServerStep } from "@loft/domain/LocalServer";
import { moveFolder } from "@loft/utils/moveFolder";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Digest from "effect/crypto/Digest";
import type * as SecureRandom from "effect/crypto/SecureRandom";

import { issueOwnSignIn } from "../auth/ownSignIn.ts";
import { readPin } from "../secrets/ownPin.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { VERSIONS } from "../site/launching.ts";
import { askLauncher } from "./control.ts";
import { pathOfShell } from "./pathOfShell.ts";
import type { Place } from "./place.ts";
import { freePort, isFree } from "./ports.ts";
import { readConfig, writeConfig } from "./ServiceConfig.ts";
import type { ServiceConfig } from "./ServiceConfig.ts";
import { ServiceManager } from "./ServiceManager.ts";
import { unchanged } from "./unchanged.ts";
import { ServiceProblem } from "./ServiceProblem.ts";
import { addressOf, taken, until, watchLauncher } from "./watchLauncher.ts";
import { stageProgram } from "./stageProgram.ts";

type Say = (step: LocalServerStep) => Effect.Effect<void>;

/** The server on somebody's own computer, as whoever installs it sees it. */
export class OwnServer extends Context.Service<
  OwnServer,
  {
    /**
     * Has this Loft be there and run, or a newer one that is there already, and answers once it is well. Done again it
     * changes nothing.
     */
    readonly install: (port: number | undefined, say: Say) => Effect.Effect<LocalServerState, ServiceProblem>;
    /** Has it end, and stay so until `start`. */
    readonly stop: Effect.Effect<LocalServerState, ServiceProblem>;
    readonly start: Effect.Effect<LocalServerState, ServiceProblem>;
    /** Takes away the service and the program. What Loft keeps goes only if that is wanted. */
    readonly remove: (withData: boolean) => Effect.Effect<void, ServiceProblem>;
    readonly state: Effect.Effect<LocalServerState, ServiceProblem>;
    /** Lets whoever asks sign in once: they can read the person's files, so they are the person. */
    readonly signIn: Effect.Effect<
      { readonly address: string; readonly pin: string; readonly secret: string },
      ServiceProblem
    >;
  }
>()("@loft/server/service/OwnServer") {}

const notInstalled = new ServiceProblem({
  words: "Loft isn't installed on this computer",
  command: "loft service install",
});

const makeOwnServer = Effect.fn("makeOwnServer")(function* (place: Place) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manager = yield* ServiceManager;
  const staging = yield* stageProgram(place);
  const services = yield* Effect.context<
    Digest.Digest | FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom | Effect.Services<typeof pathOfShell>
  >();
  const inData = Effect.provideContext(Context.add(services, DataDirectory, { path: place.data }));

  const onDisk = unchanged(`the files of Loft in ${place.root}`);
  const config = Effect.provideContext(readConfig(place), services);
  const retained = Effect.provideContext(readConfig({ config: place.retained }), services);
  const keep = (now: ServiceConfig) => Effect.provideContext(writeConfig(place, now), services);
  const installed = Effect.filterOrFail(
    config,
    (kept) => kept !== undefined,
    () => notInstalled,
  );
  const { look, failed, ended, untilWell, untilUpdated, sizeOfLog, stateNow } = watchLauncher(place, fs, config);

  const begin = Effect.fnUntraced(function* (kept: ServiceConfig) {
    const said = yield* sizeOfLog;
    yield* onDisk(keep({ ...kept, isStopped: false }));
    yield* manager.start;
    return yield* untilWell(kept.port, said);
  });
  const end = Effect.gen(function* () {
    const isTold = yield* manager.halt;
    if (!isTold) {
      yield* Effect.ignore(askLauncher(place.control, { _tag: "Stop" }));
    }
    if ((yield* ended) === undefined) {
      return yield* new ServiceProblem({ words: "Loft is still finishing its work. Try again in a minute" });
    }
    return undefined;
  });

  /** Has the launcher take the Loft of this program, with a way back if that does not get well. */
  const update = Effect.fnUntraced(function* () {
    const { version, from } = yield* onDisk(staging.prepareUpdate);
    const heard = yield* Effect.option(askLauncher(place.control, { _tag: "Take", version, from }));
    if (Option.isSome(heard) && heard.value._tag === "Refused") {
      return yield* new ServiceProblem({ words: `Loft wasn't updated: ${heard.value.why}` });
    }
    yield* untilUpdated(version);
    return undefined;
  });

  const remove = (file: string) => fs.remove(file, { force: true });
  const tree = (folder: string) => fs.remove(folder, { force: true, recursive: true });
  const ifEmpty = (folder: string) =>
    remove(folder).pipe(Effect.catchReason("PlatformError", "DirectoryNotEmpty", () => Effect.void));

  const install = Effect.fn("OwnServer.install")(function* (wanted: number | undefined, say: Say) {
    const before = yield* config;
    const running = yield* look;
    const port = wanted ?? before?.port ?? (yield* freePort);
    if (port === undefined) {
      return yield* new ServiceProblem({
        words: "Loft found no free port on this computer",
        command: "loft service install --port <port>",
      });
    }
    const isMoved = before !== undefined && before.port !== port;
    if ((running === undefined || isMoved) && !(yield* isFree(port))) {
      return yield* taken(port);
    }
    yield* place.make;
    yield* onDisk(fs.remove(place.retained, { force: true }));
    const programs = yield* Effect.provideContext(pathOfShell, services).pipe(
      Effect.orElseSucceed(() => before?.path ?? ""),
    );
    const next = { port, path: programs, isStopped: false };
    if (!(yield* onDisk(fs.exists(place.program)))) {
      yield* say("copying");
      yield* onDisk(staging.install);
    }
    yield* onDisk(keep(next));
    const isOther = yield* manager.put;
    const isOver = running !== undefined && (isMoved || isOther);
    if (isOver) {
      yield* end;
    }
    if (running === undefined || isOver) {
      yield* say("starting");
    }
    const well = yield* (running === undefined || isOver ? begin(next) : untilWell(port, yield* sizeOfLog)).pipe(
      Effect.catchTag("ServiceProblem", (problem) =>
        Effect.gen(function* () {
          // One that does not start cannot hand over. A newer one may know better, and there is nothing to lose.
          const about = yield* staging.aboutInstalled;
          if (about !== undefined && !staging.isNewer(about.built)) {
            return yield* problem;
          }
          yield* say("updating");
          yield* end;
          yield* onDisk(staging.putInPlace);
          return yield* begin(next);
        }),
      ),
    );
    const last = yield* failed;
    if (
      well.version === staging.version &&
      !well.isOnTrial &&
      staging.isNewer((yield* staging.aboutInstalled)?.built)
    ) {
      // Loft has got this version itself, and an older program would still start it.
      yield* onDisk(staging.putInPlace);
    }
    // What did not start before is not tried at each start of the app.
    if (well.version !== staging.version && staging.isNewer(well.built) && last?.version !== staging.version) {
      yield* say("updating");
      yield* update();
    }
    return yield* stateNow;
  });

  const stop = Effect.gen(function* () {
    const kept = yield* installed;
    yield* end;
    yield* onDisk(keep({ ...kept, isStopped: true }));
    return yield* stateNow;
  }).pipe(Effect.withSpan("OwnServer.stop"));

  const start = Effect.gen(function* () {
    const kept = yield* installed;
    if ((yield* look) === undefined) {
      if (!(yield* isFree(kept.port))) {
        return yield* taken(kept.port);
      }
      yield* begin(kept);
    }
    return yield* stateNow;
  }).pipe(Effect.withSpan("OwnServer.start"));

  const deleteData = Effect.gen(function* () {
    yield* tree(place.deleting);
    if (yield* fs.exists(place.data)) {
      // A program that is just ending may still have a file of it open.
      yield* Effect.provideContext(moveFolder(place.data, place.deleting), services);
    }
    yield* remove(place.log);
    yield* remove(`${place.log}.before`);
    yield* ifEmpty(place.logs);
    yield* tree(place.deleting);
  }).pipe(
    Effect.catchTag("PlatformError", ({ message }) =>
      Effect.gen(function* () {
        const left = yield* Effect.filter([place.data, place.deleting, place.logs], (folder) =>
          Effect.orElseSucceed(fs.exists(folder), () => true),
        );
        return yield* new ServiceProblem({
          words: `Loft is removed, but some of its data couldn't be deleted. Close what uses it and try again. It's in ${left.join(" and ")}\n${message}`,
        });
      }),
    ),
  );

  const removeInServer = Effect.fn("OwnServer.remove")(function* (withData: boolean) {
    const hasService = (yield* config) !== undefined;
    if (!hasService && (yield* retained) === undefined) {
      return yield* notInstalled;
    }

    for (const file of [place.root, place.config, place.retained, place.bin, place.data, place.deleting, place.logs]) {
      const info = yield* fs.lstat(file).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
      if (info?.type === "SymbolicLink") {
        return yield* new ServiceProblem({ words: `Can't remove Loft through the link ${file}` });
      }
    }

    if (hasService) {
      yield* end;
      yield* manager.remove;
      if (place.system !== "windows") {
        yield* remove(place.control);
      }
      yield* tree(place.coming);
      yield* tree(place.next);
      yield* remove(place.program);
      yield* remove(`${place.program}.before`);
      yield* remove(`${place.program}.new`);
      yield* remove(place.about);
      yield* ifEmpty(place.bin);
      if (!withData) {
        yield* tree(path.join(place.data, "program"));
        yield* tree(path.join(place.data, VERSIONS));
      }
      yield* fs.rename(place.config, place.retained);
    }

    if (withData) {
      yield* deleteData;
      yield* remove(place.retained);
      yield* ifEmpty(place.root);
    }
  }, onDisk);

  const signIn = Effect.gen(function* () {
    const kept = yield* installed;
    // It is written a moment after the first start is well.
    const pin = yield* until(inData(readPin), Duration.seconds(10));
    if (pin === undefined) {
      return yield* new ServiceProblem({ words: "Loft isn't ready yet. Try again" });
    }
    return { address: addressOf(kept), pin, secret: yield* onDisk(inData(issueOwnSignIn())) };
  }).pipe(Effect.withSpan("OwnServer.signIn"));

  return OwnServer.of({ install, stop, start, remove: removeInServer, state: stateNow, signIn });
});

export const layerOwnServer = (place: Place) => Layer.effect(OwnServer, makeOwnServer(place));
