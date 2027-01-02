import { passingOver, throughOutages } from "@loft/database/statements";
import { Rejected } from "@loft/domain/error";
import { LOFT_KEYS } from "@loft/domain/Signed";
import { LOFT_ITSELF, updatableId } from "@loft/domain/Updatable";
import { autoUpdateAt, isOwnBuild, USUAL_MODE, usualSource } from "@loft/domain/Update";
import type { UpdateSource } from "@loft/domain/Update";
import { bySha256, getWhole } from "@loft/plugin/server/Download";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Equal from "effect/Equal";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { SupportPrograms } from "../environments/SupportPrograms.ts";
import { COMING, HARD_RESTARTABLE, RESTARTABLE, SERVER_FILE, tellLauncher } from "../site/launching.ts";
import { Stopping } from "../site/Stopping.ts";
import { unpackBundle } from "../site/unpackBundle.ts";
import { loftVersion } from "../site/version.ts";
import { makeReleases } from "./releases.ts";
import type { Found } from "./releases.ts";
import { DeveloperMode } from "./DeveloperMode.ts";
import { OwnBuilds } from "./OwnBuilds.ts";
import { Successor } from "./Successor.ts";
import { Updates } from "./Updates.ts";
import type { UpdateStep } from "./Updates.ts";

const didNotWork = (step: UpdateStep["step"], why: string) => `${step} failed. ${why}`;

/** How often somebody looks. */
const LOOKS = Duration.minutes(5);

export const makeUpdates = Effect.fn("makeUpdates")(function* (
  keys = LOFT_KEYS,
  tell: typeof tellLauncher = tellLauncher,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const catalog = yield* Catalog;
  const changes = yield* Changes;
  const stopping = yield* Stopping;
  const builds = yield* OwnBuilds;
  const support = yield* SupportPrograms;
  const { isOn: isDeveloperMode } = yield* DeveloperMode;
  const { isLaunched, isClustered, own, folder, inTurn, start, going, failed } = yield* Successor;
  const canStart = isLaunched && !isClustered;
  const newest = yield* makeReleases(own?.commit);
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof getWhole>>>();
  const version = yield* Effect.orDie(loftVersion);
  const canRestart = canStart && (yield* Effect.orDie(Config.Boolean(RESTARTABLE).pipe(Config.withDefault(false))));
  const canHardRestart =
    canRestart && (yield* Effect.orDie(Config.Boolean(HARD_RESTARTABLE).pipe(Config.withDefault(false))));
  const hardRestart = yield* Effect.cached(tell({ _tag: "HardRestart" }));
  const looksInTurn = yield* Semaphore.make(1);

  let newer: Found | undefined;
  let lookedAt: UpdateSource | undefined;
  let checkedAt: number | null = null;
  /** One that is here whole, and waits for its programs for other systems. */
  let unprepared: string | undefined;
  /** Until the launcher has it. */
  let getting: UpdateStep | undefined;
  let problem: string | null = null;
  /** The last one that is in the log. It is the same each time, until somebody has done something. */
  let logged: string | null = null;

  const get = Effect.fnUntraced(function* (found: Found) {
    if (yield* fs.exists(path.join(folder, found.version, SERVER_FILE))) {
      return;
    }
    yield* fs.makeDirectory(folder, { recursive: true });
    // Of servers that were killed in the middle.
    const left = (yield* fs.readDirectory(folder)).filter((name) => name.startsWith(COMING));
    yield* Effect.forEach(left, (name) => fs.remove(path.join(folder, name), { recursive: true }), { discard: true });
    yield* getWhole(
      {
        folder,
        version: found.version,
        file: SERVER_FILE,
        what: `Loft ${found.version}`,
        integrity: bySha256(found.sha256),
        unpack: (archive, into) =>
          unpackBundle(fs.stream(archive), into).pipe(
            Effect.provideContext(services),
            Effect.catchTag("ZipError", ({ message }) =>
              Effect.fail(new SetupFailed({ detail: `Couldn't unpack the download: ${message}` })),
            ),
          ),
      },
      Effect.succeed({ request: found.request, name: "The release" }),
      (part) =>
        Effect.sync(() => {
          getting = part < 1 ? { step: "Downloading", part } : { step: "Checking", part: null };
        }),
    );
  }, Effect.provideContext(services));

  const update = Effect.gen(function* () {
    const found = newer;
    if (found === undefined || (yield* going) === found.version) {
      return;
    }
    getting = { step: "Downloading", part: null };
    yield* Effect.logInfo("Loft gets a newer version of itself", { version: found.version });
    if (unprepared !== undefined && unprepared !== found.version) {
      // The launcher only tidies after a version that has run.
      yield* fs.remove(path.join(folder, unprepared), { recursive: true, force: true });
      unprepared = undefined;
    }
    yield* get(found);
    // Or computers that work with this version would wait for a download once the next one runs.
    getting = { step: "Downloading", part: null };
    unprepared = found.version;
    yield* support.prepare(path.join(folder, found.version));
    unprepared = undefined;
    problem = null;
    yield* start(found.version);
  }).pipe(
    Effect.catchTag(
      ["PlatformError", "SetupFailed"],
      ({ message }) =>
        new Rejected({
          reason: { _tag: "Unavailable" },
          detail: getting === undefined ? message : didNotWork(getting.step, message),
        }),
    ),
    Effect.tapError(({ detail }) =>
      Effect.sync(() => {
        problem = detail;
      }),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        getting = undefined;
      }),
    ),
    Semaphore.withPermits(inTurn, 1),
  );

  const lookFor = Effect.fnUntraced(
    function* (isAsked: boolean) {
      const build = yield* builds.running;
      const { updates } = yield* catalog.settings;
      const { mode = USUAL_MODE, from = usualSource(build?.published ?? version), credential } = updates ?? {};
      if (!Equal.equals(from, lookedAt)) {
        // What was found elsewhere is not to be had here.
        lookedAt = from;
        newer = undefined;
        checkedAt = null;
        problem = null;
      }
      if (!canStart || own === undefined || (mode === "off" && !isAsked) || stopping.isStopping()) {
        return;
      }
      // Developer mode changes nothing here: what is not signed is what somebody has put in.
      const mustBeSigned = own.isSigned === true || build?.isOverSigned === true;
      const found = yield* newest(from, credential, mustBeSigned ? keys : undefined);
      checkedAt = yield* Clock.currentTimeMillis;
      newer = DateTime.isGreaterThan(found.built, own.built) ? found : undefined;
      problem = null;
      // What a person has had started stays until they say otherwise.
      const isByItself = mode === "itself" && !isOwnBuild((yield* going) ?? version);
      const at = autoUpdateAt(updates, updatableId(LOFT_ITSELF, LOFT_ITSELF), found.release);
      if (isByItself && at !== null && at <= checkedAt && (yield* failed)?.version !== found.version) {
        yield* update;
      }
      logged = null;
    },
    Effect.catchTag("Rejected", ({ message }) =>
      Effect.suspend(() => {
        const isNew = message !== logged;
        problem = message;
        logged = message;
        return isNew ? Effect.logWarning("Loft has no newer version of itself", { why: message }) : Effect.void;
      }),
    ),
    Semaphore.withPermits(looksInTurn, 1),
  );
  const [look, check] = [lookFor(false), lookFor(true)];
  /** For who does not wait for it. */
  const lookBeside = throughOutages(look).pipe(passingOver("A newer version of Loft was not looked for"));
  yield* Effect.forkScoped(Effect.repeat(lookBeside, Schedule.spaced(LOOKS)), { startImmediately: true });
  // Whoever has just said where to look waits for what comes of it.
  yield* changes.topics.pipe(
    Stream.filter((told) => told.includes("settings")),
    Stream.mapEffect(() => throughOutages(Effect.map(catalog.settings, ({ updates }) => updates))),
    Stream.changesWith(Equal.equals),
    Stream.drop(1),
    Stream.runForEach(() => lookBeside),
    Effect.forkScoped,
  );

  return Updates.of({
    restart: Effect.fn("Updates.restart")(
      function* (server, mode) {
        if (!canRestart) {
          return yield* new Rejected({
            reason: { _tag: "Unavailable" },
            detail: "Start Loft with a launcher that supports restarts.",
          });
        }
        if (mode === "hard" && !canHardRestart) {
          return yield* new Rejected({
            reason: { _tag: "Unavailable" },
            detail: "The launcher doesn't allow hard restarts.",
          });
        }
        if (server !== changes.server || stopping.isStopping()) {
          return;
        }
        // A soft restart may itself be waiting for an old server that never ends.
        if (mode === "hard") {
          yield* hardRestart;
          return;
        }
        if ((yield* going) !== undefined) {
          return;
        }
        yield* fs
          .makeDirectory(folder, { recursive: true })
          .pipe(
            Effect.catchTag(
              "PlatformError",
              ({ message }) => new Rejected({ reason: { _tag: "Unavailable" }, detail: message }),
            ),
          );
        problem = null;
        yield* start(version);
      },
      (effect, _server, mode) => (mode === "hard" ? effect : Semaphore.withPermits(inTurn, 1)(effect)),
    ),
    state: Effect.gen(function* () {
      const last = yield* failed;
      const build = yield* builds.running;
      const wanted = [newer?.version, build?.published];
      const isGoing = (yield* going) !== undefined;
      let shown = problem;
      if (shown === null && !isGoing && last !== undefined) {
        if (canRestart && last.version === version) {
          shown = `Restart failed. ${last.why}`;
        } else if (wanted.includes(last.version)) {
          shown = didNotWork("Starting the new version", last.why);
        }
      }
      return {
        version,
        restartableServer: canRestart ? changes.server : undefined,
        canHardRestart,
        canUpdate: canStart && own !== undefined,
        ...(isClustered ? { isClustered } : {}),
        newer: newer?.version ?? null,
        release: newer?.release,
        notes: newer?.notes,
        isUpdating: getting !== undefined || isGoing,
        checkedAt,
        problem: shown,
        build,
        isDeveloperMode: yield* isDeveloperMode,
      };
    }),
    step: Effect.map(going, (next): UpdateStep | undefined =>
      getting !== undefined || next === undefined
        ? getting
        : // The new one is there from then on, and takes over once this one has ended.
          {
            step: stopping.isStopping()
              ? "Waiting for agents to finish a step"
              : next === version
                ? "Restarting the server"
                : "Starting the new version",
            part: null,
          },
    ),
    look,
    check,
    update: Effect.andThen(check, update),
  });
});

export const UpdatesLive = Layer.effect(Updates, makeUpdates()).pipe(Layer.provide(FetchHttpClient.layer));
