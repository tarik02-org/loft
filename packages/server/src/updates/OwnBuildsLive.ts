import { Rejected } from "@loft/domain/error";
import { isOwnBuild } from "@loft/domain/Update";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { BundleAbout, NAME } from "../site/BundleAbout.ts";
import { COMING, PUBLISHED, SERVER_FILE } from "../site/launching.ts";
import { loftVersion } from "../site/version.ts";
import { Threads } from "../threads/Threads.ts";
import { makeBroughtIn, nameOfSource, unwritten } from "./brought.ts";
import type { BuildPlace } from "./brought.ts";
import { describeFailed } from "./describeFailed.ts";
import { OwnApp } from "./OwnApp.ts";
import { OwnBuilds } from "./OwnBuilds.ts";
import type { OwnBuild } from "./OwnBuilds.ts";
import { Successor } from "./Successor.ts";

const decodeAbout = Schema.decodeEffect(BundleAbout);

const LOOKS = Duration.seconds(1);

export const makeOwnBuilds = Effect.fn("makeOwnBuilds")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* Threads;
  const { hide } = yield* KnownSecrets;
  const { isLaunched, isClustered, own, folder, inTurn, start, going, failed } = yield* Successor;
  const version = yield* Effect.orDie(loftVersion);
  const published = Option.getOrUndefined(yield* Effect.orDie(Config.option(Config.String(PUBLISHED))));

  const apps = yield* OwnApp;
  const { read, broughtOf, nameOf, take, setTold, remove } = yield* makeBroughtIn(folder);
  const asBuild = Effect.fnUntraced(function* (name: string) {
    const about = yield* read(path.join(folder, name, NAME), (text) => decodeAbout(text));
    if (about === undefined) {
      return undefined;
    }
    const { branch, commit, migrations } = about;
    return { name, isApp: false, source: { branch, commit }, version: about.version, migrations } satisfies OwnBuild;
  });

  /** Whether the published version is signed: this one, or the one that it is over. */
  const isOverSigned = own?.isSigned === true || (yield* broughtOf(version))?.isOverSigned === true;

  // One that ran, as its agent was told, and ended soon after that: nobody waits for that any more.
  const last = yield* failed;
  const left = last === undefined ? undefined : yield* broughtOf(last.version);
  if (last !== undefined && left?.isTold === true) {
    yield* threads
      .enqueue(left.threadId, {
        source: "loft",
        text: hide(describeFailed(version, last)),
        note: "Its build of Loft did not last",
        key: `build:${last.version}`,
      })
      .pipe(Effect.ignore({ log: "Info", message: "An agent was not told that its build of Loft did not last" }));
  }

  const whyNot = ({ isApp }: OwnBuild) => (isClustered ? "Clustered" : isApp || isLaunched ? undefined : "NotLaunched");

  const of = Effect.fn("OwnBuilds.of")(function* (place: BuildPlace) {
    const name = yield* nameOf(place);
    return name !== undefined && isOwnBuild(name) ? yield* asBuild(name) : yield* apps.of(place);
  });

  const bring = Effect.fn("OwnBuilds.bring")(
    function* <E>(place: BuildPlace, what: string, unpack: (into: string) => Effect.Effect<void, E>) {
      yield* unwritten(fs.makeDirectory(folder, { recursive: true }));
      const into = yield* unwritten(fs.makeTempDirectoryScoped({ directory: folder, prefix: COMING }));
      const first = path.join(into, "first");
      yield* unwritten(fs.makeDirectory(first));
      yield* unpack(first);
      // An archive may have the folder itself, or only what is in it.
      const [only = "", ...others] = yield* unwritten(fs.readDirectory(first));
      const whole = others.length === 0 ? path.join(first, only) : first;
      const brought = { ...place, what, isTold: false, isOverSigned };
      const app = yield* apps.take(whole, brought);
      if (app !== undefined) {
        return app;
      }
      const about = yield* read(path.join(whole, NAME), (text) => decodeAbout(text));
      if (about === undefined || !(yield* unwritten(fs.exists(path.join(whole, SERVER_FILE))))) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: `This is no build of Loft: \`pnpm bundle\` makes one, with ${NAME} and ${SERVER_FILE} in it, and \`pnpm build\` one of the app alone, with index.html`,
        });
      }
      const wanted = `${about.version.replace(/\+.*$/, "")}+${nameOfSource(about)}`;
      const build = yield* asBuild(yield* take(whole, { ...brought, wanted, taken: [version] }));
      return yield* Effect.orDie(Effect.fromNullishOr(build));
    },
    Effect.scoped,
    Semaphore.withPermits(inTurn, 1),
  );

  const wasRun = Effect.fn("OwnBuilds.wasRun")(({ isApp, name }: OwnBuild) =>
    isApp
      ? Effect.sync(() => apps.name() === name)
      : Effect.map(failed, (one) => name === version || one?.version === name),
  );

  const removeInBuilds = Effect.fn("OwnBuilds.remove")(({ isApp, name }: OwnBuild) =>
    isApp ? apps.remove(name) : remove(name),
  );

  const run = Effect.fn("OwnBuilds.run")(function* ({ isApp, name }: OwnBuild) {
    if (isApp) {
      yield* apps.show(name);
      return undefined;
    }
    if (name === version) {
      yield* setTold(name);
      return undefined;
    }
    const failure = Effect.map(failed, (one) => (one?.version === name ? one : undefined));
    const before = yield* failure;
    if (before !== undefined) {
      return before;
    }
    const other = yield* going;
    if (other !== undefined && other !== name) {
      return yield* new Rejected({
        reason: { _tag: "Unavailable" },
        detail: `Loft is about to go over to ${other}. Try again once that runs`,
      });
    }
    if (other === undefined) {
      yield* start(name);
    }
    // If it gets well, this server ends, and whoever asks does so again on the next one.
    return yield* failure.pipe(Effect.repeat({ schedule: Schedule.spaced(LOOKS), until: (one) => one !== undefined }));
  });

  const running = Effect.gen(function* () {
    const app = yield* apps.running;
    if (app !== null || published === undefined) {
      return app && { ...app, isOverSigned };
    }
    const [brought, build] = yield* Effect.all([broughtOf(version), asBuild(version)]);
    return brought === undefined || build === undefined
      ? null
      : { ...build.source, isApp: false, threadId: brought.threadId, what: brought.what, published, isOverSigned };
  });

  const goBack = Effect.suspend(() =>
    apps.name() !== undefined ? apps.goBack : published === undefined ? Effect.void : start(published),
  );

  return OwnBuilds.of({ whyNot, of, bring, wasRun, remove: removeInBuilds, run, running, goBack });
});

export const OwnBuildsLive = Layer.effect(OwnBuilds, makeOwnBuilds());
