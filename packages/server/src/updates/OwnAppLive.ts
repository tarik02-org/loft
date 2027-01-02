import { Rejected } from "@loft/domain/error";
import { APP_ABOUT, AppAbout } from "@loft/domain/Update";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { Changes } from "../changes/Changes.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { loftVersion } from "../site/version.ts";
import { webDirectory } from "../site/webDirectory.ts";
import { makeBroughtIn, nameOfSource, unwritten } from "./brought.ts";
import type { Brought, BuildPlace } from "./brought.ts";
import { OwnApp } from "./OwnApp.ts";
import type { OwnBuild } from "./OwnBuilds.ts";

/** The folder of these builds, in the data folder. */
const APPS = "app";
/** In there. */
const SHOWN = "shown.json";
const Shown = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    /** What the server had itself then. With another version, or another app of its own, that one is shown. */
    over: Schema.String,
  }),
);
const decodeShown = Schema.decodeEffect(Shown);
const encodeShown = Schema.encodeEffect(Shown);
const decodeAbout = Schema.decodeEffect(AppAbout);

const PAGE = "index.html";
/** As `packages/web/build/fingerprint.ts` leaves it: what all requests of the page look like. */
const apiIn = (page: string): string | undefined => /<meta name="loft-api" content="([^"]+)"/.exec(page)?.[1];

const refused = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

export const makeOwnApp = Effect.fn("makeOwnApp")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const changes = yield* Changes;
  const version = yield* Effect.orDie(loftVersion);
  const own = Option.getOrUndefined(Option.map(yield* Effect.orDie(webDirectory), (folder) => path.resolve(folder)));
  const folder = path.join((yield* DataDirectory).path, APPS);
  const { read, broughtOf, nameOf, take, remove } = yield* makeBroughtIn(folder);

  const pageIn = (root: string) => Effect.option(fs.readFileString(path.join(root, PAGE)));
  const ownPage = own === undefined ? Option.none<string>() : yield* pageIn(own);
  const api = Option.getOrUndefined(Option.map(ownPage, apiIn));
  const over = yield* digest.digestHex(
    Digest.sha256,
    new TextEncoder().encode(`${version}\n${Option.getOrElse(ownPage, () => "")}`),
  );

  const last = yield* read(path.join(folder, SHOWN), (text) => decodeShown(text));
  let shown =
    last?.over === over && (yield* Effect.orDie(fs.exists(path.join(folder, last.name, PAGE)))) ? last.name : undefined;
  if (last !== undefined && shown === undefined) {
    // It was over another version, and does not come back with that one.
    yield* Effect.andThen(Effect.ignore(fs.remove(path.join(folder, SHOWN))), remove(last.name));
  }

  /** Why a page cannot be shown here. */
  const problemWith = (page: string): string | undefined =>
    api === undefined
      ? "This Loft doesn't serve its own app, so it can't show a different one."
      : apiIn(page) !== api
        ? "This build of the app makes other requests than the Loft that runs understands. Its change needs a build of all of Loft: `pnpm bundle`."
        : undefined;
  const asBuild = Effect.fnUntraced(function* (name: string) {
    const source = yield* read(path.join(folder, name, APP_ABOUT), (text) => decodeAbout(text));
    return source === undefined
      ? undefined
      : ({ name, isApp: true, source, version: null, migrations: [] } satisfies OwnBuild);
  });

  const root = () => (shown === undefined ? own : path.join(folder, shown));
  const nameInApp = () => shown;

  const running = Effect.gen(function* () {
    const [build, brought] = shown === undefined ? [] : yield* Effect.all([asBuild(shown), broughtOf(shown)] as const);
    return build === undefined || brought === undefined
      ? null
      : { ...build.source, isApp: true, threadId: brought.threadId, what: brought.what, published: version };
  });

  const of = Effect.fnUntraced(function* (place: BuildPlace) {
    const name = yield* nameOf(place);
    return name === undefined ? undefined : yield* asBuild(name);
  });

  const takeInApp = Effect.fn("OwnApp.take")(function* (from: string, brought: typeof Brought.Type) {
    const page = Option.getOrUndefined(yield* pageIn(from));
    if (page === undefined) {
      return undefined;
    }
    const problem = problemWith(page);
    if (problem !== undefined) {
      return yield* refused(problem);
    }
    const source = yield* read(path.join(from, APP_ABOUT), (text) => decodeAbout(text));
    if (source === undefined) {
      return yield* refused(`This build of the app has no ${APP_ABOUT}: make it with \`pnpm build\``);
    }
    return yield* asBuild(yield* take(from, { ...brought, wanted: nameOfSource(source) }));
  });

  const show = Effect.fn("OwnApp.show")(function* (name: string) {
    const page = Option.getOrElse(yield* pageIn(path.join(folder, name)), () => "");
    // Another version of Loft may have come while the person was asked.
    const problem = problemWith(page);
    if (problem !== undefined) {
      return yield* refused(problem);
    }
    yield* unwritten(fs.writeFileString(path.join(folder, SHOWN), yield* Effect.orDie(encodeShown({ name, over }))));
    const before = shown;
    shown = name;
    yield* changes.tell("updates");
    // What pages that are open need of it is kept elsewhere.
    yield* before === undefined || before === name ? Effect.void : remove(before);
    return undefined;
  });

  const goBack = Effect.gen(function* () {
    const before = shown;
    if (before !== undefined) {
      yield* Effect.ignore(fs.remove(path.join(folder, SHOWN), { force: true }));
      shown = undefined;
      yield* changes.tell("updates");
      yield* remove(before);
    }
  }).pipe(Effect.withSpan("OwnApp.goBack"));

  return OwnApp.of({ root, name: nameInApp, running, of, take: takeInApp, remove, show, goBack });
});

export const OwnAppLive = Layer.effect(OwnApp, makeOwnApp());
