import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isOwnBuild } from "@loft/domain/Update";
import { BundleAbout, NAME } from "../site/BundleAbout.ts";
import { COMING, FAILED, Failed, failuresAt, PUBLISHED, SERVER_FILE } from "../site/launching.ts";

/** Beside the folders of the versions, which are called by them. */
const CHOSEN = "chosen.json";

const Chosen = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    /** What the launcher came with then. If it comes with another one, somebody has chosen that. */
    over: Schema.String,
    /** The last one that was no build of an agent. */
    published: Schema.String,
  }),
);

const decodeAbout = Schema.decodeEffect(BundleAbout);
const decodeChosen = Schema.decodeEffect(Chosen);
const encodeChosen = Schema.encodeEffect(Chosen);
const encodeFailed = Schema.encodeEffect(Failed);

export interface Version {
  readonly name: string;
  /** What Node.js runs. */
  readonly file: string;
  /** Where that finds the rest of its bundle. */
  readonly env: Readonly<Record<string, string>>;
  /** Its own name, or that of the published version that was there before a build of an agent. */
  readonly published: string;
}

/**
 * The versions in this folder, and the one that the launcher came with. Whoever puts another image or file there has chosen
 * that, also an older one; with `keepsNewer` nobody chooses, and the newer one of both is started.
 */
export const makeVersions = Effect.fn("makeVersions")(function* (
  folder: string,
  launcher: Omit<Version, "published">,
  { keepsNewer = false }: { readonly keepsNewer?: boolean } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const { clearFor } = failuresAt(fs, path.join(folder, FAILED));
  const own: Version = { ...launcher, published: launcher.name };
  /** `before` is the one that it takes the place of. */
  const at = (name: string, before: Pick<Version, "published">): Version => {
    if (name === own.name) {
      return own;
    }
    const bundle = path.join(folder, name);
    return {
      name,
      file: path.join(bundle, SERVER_FILE),
      env: {
        LOFT_VERSION: name,
        LOFT_WEB_DIR: path.join(bundle, "web"),
        LOFT_LINK_DIR: path.join(bundle, "link"),
        LOFT_PLUGINS_DIR: path.join(bundle, "plugins"),
        ...(isOwnBuild(name) ? { [PUBLISHED]: before.published } : {}),
      },
      published: isOwnBuild(name) ? before.published : name,
    };
  };
  /** When it was built; nothing where it does not say. */
  const builtOf = ({ file }: Version) =>
    fs.readFileString(path.join(path.dirname(path.dirname(file)), NAME)).pipe(
      Effect.flatMap((text) => decodeAbout(text)),
      Effect.map(({ built }) => built),
      Effect.option,
    );
  const isNewer = Effect.fnUntraced(function* (version: Version, than: Version) {
    const [built, before] = yield* Effect.all([builtOf(version), builtOf(than)]);
    return Option.isSome(built) && Option.isSome(before) && DateTime.isGreaterThan(built.value, before.value);
  });
  /** Another process never reads half of it. */
  const write = Effect.fnUntraced(function* (name: string, text: string) {
    const aside = path.join(folder, `${name}.new`);
    yield* fs.writeFileString(aside, text);
    yield* fs.rename(aside, path.join(folder, name));
  });

  return {
    at,
    keepsNewer,
    builtOf,
    isNewer,
    /** What to start with. */
    first: Effect.gen(function* () {
      const chosen = yield* Effect.option(
        Effect.flatMap(fs.readFileString(path.join(folder, CHOSEN)), (text) => decodeChosen(text)),
      );
      if (Option.isNone(chosen)) {
        return own;
      }
      const version = at(chosen.value.version, chosen.value);
      if (chosen.value.over !== own.name && !(keepsNewer && (yield* isNewer(version, own)))) {
        return own;
      }
      return (yield* Effect.orElseSucceed(fs.exists(version.file), () => false)) ? version : own;
    }).pipe(Effect.tap(({ name }) => clearFor(name))),
    /** From now on this one is started with. */
    choose: Effect.fn("versions.choose")(function* ({ name, published }: Version) {
      yield* write(CHOSEN, yield* encodeChosen({ version: name, over: own.name, published }));
    }),
    /** Removes all but this one, the published one, what is on its way, and those that are still needed. */
    tidy: Effect.fn("versions.tidy")(function* ({ name, published }: Version, isNeeded: (name: string) => boolean) {
      const others = (yield* fs.readDirectory(folder)).filter(
        (one) => ![name, published, CHOSEN, FAILED].includes(one) && !one.startsWith(COMING),
      );
      yield* Effect.forEach(
        others,
        // It may be needed by now.
        (one) => (isNeeded(one) ? Effect.void : fs.remove(path.join(folder, one), { recursive: true })),
        { discard: true },
      );
    }),
    failed: Effect.fn("versions.failed")(function* ({ name }: Version, why: string, log: string) {
      yield* write(FAILED, yield* encodeFailed({ version: name, why, log }));
    }),
  };
});
export type Versions = Effect.Success<ReturnType<typeof makeVersions>>;
