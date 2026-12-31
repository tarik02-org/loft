import type { LocalServerState, LocalServerStep } from "@loft/domain/LocalServer";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Digest from "effect/crypto/Digest";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { issueOwnSignIn } from "../auth/ownSignIn.ts";
import { readPin } from "../secrets/ownPin.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { Failed, FAILED, VERSIONS } from "../site/launching.ts";
import { Brought } from "./Brought.ts";
import { askLauncher } from "./control.ts";
import type { Now } from "./control.ts";
import { pathOfShell } from "./pathOfShell.ts";
import type { Place } from "./place.ts";
import { freePort, isFree } from "./ports.ts";
import { ProgramAbout } from "./ProgramAbout.ts";
import { readConfig, writeConfig } from "./ServiceConfig.ts";
import type { ServiceConfig } from "./ServiceConfig.ts";
import { ServiceManager } from "./ServiceManager.ts";
import { replaceProgram } from "./swapProgram.ts";
import { unchanged } from "./unchanged.ts";
import { ServiceProblem } from "./ServiceProblem.ts";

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
    readonly state: Effect.Effect<LocalServerState>;
    /** Lets whoever asks sign in once: they can read the person's files, so they are the person. */
    readonly signIn: Effect.Effect<
      { readonly address: string; readonly pin: string; readonly secret: string },
      ServiceProblem
    >;
  }
>()("@loft/server/service/OwnServer") {}

const decodeAbout = Schema.decodeEffect(ProgramAbout);
const encodeAbout = Schema.encodeEffect(ProgramAbout);
const decodeFailed = Schema.decodeEffect(Failed);

const LOOKS = Duration.millis(200);
/** A little longer than the launcher itself gives a server. */
const STARTS_WITHIN = Duration.minutes(2.5);
/** Agents may finish a step first, and then the other one starts. */
const UPDATES_WITHIN = Duration.minutes(5);
/** As long as Loft takes at most to end. */
const ENDS_WITHIN = Duration.seconds(95);

const notInstalled = new ServiceProblem({
  words: "Loft isn't installed on this computer",
  command: "loft service install",
});
const taken = (port: number) =>
  new ServiceProblem({
    words: `Another program uses port ${port}, which Loft needs. Close that program and try again`,
    command: "loft service install --port <another port>",
  });
/** The people's address of it. A passkey is only for a name. */
const addressOf = ({ port }: ServiceConfig) => `http://localhost:${port}`;

/** The last lines that say what is wrong. */
const lastWords = (log: string) => log.trimEnd().split("\n").slice(-12).join("\n");

/** Looks until something is found, or nothing after so long. */
const until = <A>(found: Effect.Effect<A | undefined, ServiceProblem>, within: Duration.Duration) =>
  Effect.gen(function* () {
    for (;;) {
      const one = yield* found;
      if (one !== undefined) {
        return one;
      }
      yield* Effect.sleep(LOOKS);
    }
  }).pipe(Effect.timeoutOption(within), Effect.map(Option.getOrUndefined));

export const makeOwnServer = Effect.fn("makeOwnServer")(function* (place: Place) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manager = yield* ServiceManager;
  const brought = yield* Brought;
  const services = yield* Effect.context<
    | ChildProcessSpawner.ChildProcessSpawner
    | Digest.Digest
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
  >();
  const inData = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      DataDirectory | FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom | Digest.Digest
    >,
  ) => effect.pipe(Effect.provideService(DataDirectory, { path: place.data }), Effect.provideContext(services));

  const onDisk = unchanged(`the files of Loft in ${place.root}`);
  const config = Effect.provideContext(readConfig(place), services);
  const keep = (now: ServiceConfig) => Effect.provideContext(writeConfig(place, now), services);
  const look = askLauncher(place.control, { _tag: "Look" }).pipe(
    Effect.option,
    Effect.map((answer): Now | "starting" | undefined =>
      Option.isNone(answer) ? undefined : answer.value._tag === "Now" ? answer.value : "starting",
    ),
  );
  /** The newer version that did not get well, if that was the last. */
  const failed = Effect.map(
    Effect.option(
      Effect.flatMap(fs.readFileString(path.join(place.data, VERSIONS, FAILED)), (text) => decodeFailed(text)),
    ),
    Option.getOrUndefined,
  );
  const aboutInstalled = Effect.map(
    Effect.option(Effect.flatMap(fs.readFileString(place.about), (text) => decodeAbout(text))),
    Option.getOrUndefined,
  );
  const isNewer = (than: DateTime.Utc | null | undefined) =>
    than === null || than === undefined || DateTime.isGreaterThan(brought.about.built, than);

  const putProgram = Effect.fnUntraced(function* (program: string, about: string) {
    // Aside first, so that nobody starts half of it.
    // Not as a copy: that has the mark of a download too, by which macOS and Windows refuse to start it without the app.
    yield* Stream.run(fs.stream(brought.program), fs.sink(`${program}.new`));
    yield* fs.chmod(`${program}.new`, 0o755);
    yield* fs.rename(`${program}.new`, program);
    yield* fs.writeFileString(about, yield* Effect.orDie(encodeAbout(brought.about)));
  });

  /** Has what waits in `next` be this program. */
  const putNext = Effect.gen(function* () {
    yield* fs.remove(place.next, { recursive: true, force: true });
    yield* fs.makeDirectory(place.next, { recursive: true });
    yield* putProgram(place.nextProgram, place.nextAbout);
  });
  /** Has the service start this program from its next start on. */
  const putInPlace = Effect.gen(function* () {
    yield* putNext;
    yield* replaceProgram(place, { program: place.nextProgram, about: place.nextAbout });
    yield* fs.remove(place.next, { recursive: true, force: true });
  }).pipe(Effect.provideContext(services));

  const ended = until(
    Effect.map(look, (now) => (now === undefined ? true : undefined)),
    ENDS_WITHIN,
  );

  const whyNot = Effect.fnUntraced(function* (port: number, said: number) {
    if (!(yield* isFree(port)) && (yield* look) === undefined) {
      return yield* taken(port);
    }
    const log = yield* Effect.orElseSucceed(fs.readFileString(place.log), () => "");
    const words = lastWords(log.length >= said ? log.slice(said) : log);
    return yield* new ServiceProblem({
      words: ["Loft doesn't start on this computer", ...(words === "" ? [] : [words])].join("\n"),
    });
  });
  const sizeOfLog = Effect.orElseSucceed(
    Effect.map(fs.readFileString(place.log), ({ length }) => length),
    () => 0,
  );

  /** Waits until it is well. One that has ended by itself is started again by the system, and does not get well by that. */
  const untilWell = Effect.fnUntraced(function* (port: number, said: number) {
    let wasThere = false;
    const well = yield* until(
      Effect.gen(function* () {
        const now = yield* look;
        if (now === undefined) {
          return wasThere ? yield* whyNot(port, said) : undefined;
        }
        wasThere = true;
        return now !== "starting" && now.isWell ? now : undefined;
      }),
      STARTS_WITHIN,
    );
    return well ?? (yield* whyNot(port, said));
  });

  const stateNow = Effect.gen(function* () {
    const kept = yield* config;
    const none = {
      type: "state",
      version: null,
      address: null,
      log: place.log,
      data: place.data,
      problem: null,
    } as const;
    if (kept === undefined) {
      return { ...none, state: "none" } satisfies LocalServerState;
    }
    const known = { ...none, address: addressOf(kept) };
    const now = yield* look;
    if (now !== undefined && now !== "starting") {
      const last = yield* failed;
      return {
        ...known,
        state: now.isWell ? "running" : "starting",
        version: now.version,
        problem:
          last === undefined || last.version === now.version
            ? null
            : `Loft ${last.version} didn't start, so ${now.version} continues. ${last.why}`,
      } satisfies LocalServerState;
    }
    if (now === "starting") {
      return { ...known, state: "starting" } satisfies LocalServerState;
    }
    if (kept.isStopped) {
      return { ...known, state: "stopped" } satisfies LocalServerState;
    }
    const why = yield* Effect.flip(whyNot(kept.port, 0));
    return { ...known, state: "failing", problem: why.words } satisfies LocalServerState;
  });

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
    const { version } = brought.about;
    const from = path.join(place.coming, version);
    yield* onDisk(
      Effect.gen(function* () {
        yield* fs.remove(place.coming, { recursive: true, force: true });
        yield* fs.makeDirectory(place.coming, { recursive: true });
        yield* brought.unpack(from);
        yield* putNext;
        yield* fs.remove(path.join(place.data, VERSIONS, FAILED), { force: true });
      }),
    );
    const heard = yield* Effect.option(askLauncher(place.control, { _tag: "Take", version, from }));
    if (Option.isSome(heard) && heard.value._tag === "Refused") {
      return yield* new ServiceProblem({ words: `Loft wasn't updated: ${heard.value.why}` });
    }
    yield* until(
      Effect.gen(function* () {
        const now = yield* look;
        const isThere = now !== undefined && now !== "starting" && now.isWell && now.version === version;
        return isThere || (yield* failed)?.version === version ? true : undefined;
      }),
      UPDATES_WITHIN,
    );
    return undefined;
  });

  return OwnServer.of({
    install: Effect.fn("OwnServer.install")(function* (wanted, say) {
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
      const programs = yield* Effect.provideContext(pathOfShell, services).pipe(
        Effect.orElseSucceed(() => before?.path ?? ""),
      );
      const next = { port, path: programs, isStopped: false };
      if (!(yield* onDisk(fs.exists(place.program)))) {
        yield* say("copying");
        yield* onDisk(putProgram(place.program, place.about));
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
            const installed = yield* aboutInstalled;
            if (installed !== undefined && !isNewer(installed.built)) {
              return yield* problem;
            }
            yield* say("updating");
            yield* end;
            yield* onDisk(putInPlace);
            return yield* begin(next);
          }),
        ),
      );
      const last = yield* failed;
      if (well.version === brought.about.version && !well.isOnTrial && isNewer((yield* aboutInstalled)?.built)) {
        // Loft has got this version itself, and an older program would still start it.
        yield* onDisk(putInPlace);
      }
      // What did not start before is not tried at each start of the app.
      if (well.version !== brought.about.version && isNewer(well.built) && last?.version !== brought.about.version) {
        yield* say("updating");
        yield* update();
      }
      return yield* stateNow;
    }),
    stop: Effect.gen(function* () {
      const kept = yield* config;
      if (kept === undefined) {
        return yield* notInstalled;
      }
      yield* end;
      yield* onDisk(keep({ ...kept, isStopped: true }));
      return yield* stateNow;
    }).pipe(Effect.withSpan("OwnServer.stop")),
    start: Effect.gen(function* () {
      const kept = yield* config;
      if (kept === undefined) {
        return yield* notInstalled;
      }
      if ((yield* look) === undefined) {
        if (!(yield* isFree(kept.port))) {
          return yield* taken(kept.port);
        }
        yield* begin(kept);
      }
      return yield* stateNow;
    }).pipe(Effect.withSpan("OwnServer.start")),
    remove: Effect.fn("OwnServer.remove")(function* (withData) {
      if ((yield* config) !== undefined) {
        yield* end;
        yield* manager.remove;
      }
      const all = withData
        ? [place.root]
        : [
            place.config,
            place.coming,
            place.control,
            place.bin,
            ...["program", VERSIONS].map((one) => path.join(place.data, one)),
          ];
      yield* onDisk(
        Effect.forEach(
          // Windows has a name in the place of a file.
          all.filter((one) => one !== place.control || place.system !== "windows"),
          (one) => fs.remove(one, { recursive: true, force: true }),
          { discard: true },
        ),
      );
    }),
    state: stateNow,
    signIn: Effect.gen(function* () {
      const kept = yield* config;
      if (kept === undefined) {
        return yield* notInstalled;
      }
      // It is written a moment after the first start is well.
      const pin = yield* until(inData(readPin), Duration.seconds(10));
      if (pin === undefined) {
        return yield* new ServiceProblem({ words: "Loft isn't ready yet. Try again" });
      }
      return { address: addressOf(kept), pin, secret: yield* onDisk(inData(issueOwnSignIn())) };
    }).pipe(Effect.withSpan("OwnServer.signIn")),
  });
});

export const layerOwnServer = (place: Place) => Layer.effect(OwnServer, makeOwnServer(place));
