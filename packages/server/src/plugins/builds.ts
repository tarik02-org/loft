import { query } from "@loft/database/statements";
import { Notices } from "@loft/domain/Licenses";
import { WEB_FOLDER, FILES, PluginManifest } from "@loft/domain/PluginBuild";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { NotFound } from "@loft/domain/error";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import { makeLoader } from "@loft/plugin/host/loadBuild";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";

import { loftVersion } from "../site/version.ts";
import { filesIn, invalid } from "./filesIn.ts";
import { isNewer } from "../site/isNewer.ts";
import { PluginStore } from "./PluginStore.ts";
import type { PluginBuild as Build } from "./PluginStore.ts";
import { sharedModules } from "./sharedModules.ts";
import { makeSigners } from "./signers.ts";

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(PluginManifest));
const decodeNotices = Schema.decodeEffect(Notices);
const decodeClasses = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

const unfit = ({ contract }: PluginManifest) =>
  `Built for contract ${contract}, and this Loft has ${CONTRACT_VERSION}. It needs another version.`;

const NONE = new TextEncoder().encode("[]");

/** The half of a plugin in the app. */
interface Half {
  readonly first: ReadonlyArray<string>;
  readonly parts: ReadonlyMap<string, Uint8Array>;
  /** What it may have as classes of Tailwind. */
  readonly classes: ReadonlyArray<string>;
}
const halfIn = Effect.fnUntraced(function* (files: ReadonlyMap<string, Uint8Array>, first: ReadonlyArray<string>) {
  const said = files.get(FILES.classes);
  const half: Half = {
    first,
    parts: new Map(
      [...files].flatMap(([name, bytes]) =>
        name.startsWith(WEB_FOLDER) ? [[name.slice(WEB_FOLDER.length), bytes] as const] : [],
      ),
    ),
    classes: said === undefined ? [] : yield* Effect.orDie(decodeClasses(new TextDecoder().decode(said))),
  };
  return half;
});

/** A plugin that did not come with Loft, or a build in the place of one that did, as this server has it now. */
export interface Loaded {
  readonly manifest: PluginManifest;
  readonly signedBy: string | null;
  /** Whether it is Loft's own after all, as no build that is there in its place could run. */
  readonly isOwn: boolean;
  /** The name of Loft's own that it is in the place of. */
  readonly inPlaceOf: string | undefined;
  /** Its code; without it, why there is none that could run. */
  readonly plugin: ServerPlugin | string;
  /** The files of its half in the app that a page begins with, if it has one. */
  readonly app: ReadonlyArray<string>;
  readonly failed: PluginInfo["failed"];
  /** Says that it did not start, if there is one before it that may. Answers whether there is. */
  readonly broke: (detail: string) => Effect.Effect<boolean>;
}

/**
 * The plugins that did not come with Loft, and those that a person has put in the place of one that did. Each server takes
 * the newest build that fits its contract, so two of different versions work side by side.
 */
export const makePluginBuilds = Effect.fn("makePluginBuilds")(function* (own: ReadonlyArray<ServerPlugin>) {
  const store = yield* PluginStore;
  const ofThisLoft = yield* loftVersion;
  const digest = yield* Digest.Digest;
  const load = yield* makeLoader(yield* sharedModules);
  const signers = yield* makeSigners();
  /** By their hashes. What is loaded once stays so. */
  const loaded = new Map<string, { readonly plugin: ServerPlugin; readonly half: Half | undefined }>();

  /** What is in a build, also in one that another server runs. */
  const filesOf = Effect.fnUntraced(function* (hash: string) {
    const file = yield* query(store.fileOf(hash));
    return file === undefined ? new Map<string, Uint8Array>() : yield* filesIn(file);
  });
  const pluginOf = Effect.fnUntraced(function* ({ hash, manifest }: Build) {
    const known = loaded.get(hash);
    if (known !== undefined) {
      return known;
    }
    const files = yield* filesOf(hash);
    const server = files.get(FILES.server);
    if (server === undefined) {
      return yield* invalid(`It doesn't contain ${FILES.server}`);
    }
    const plugin = yield* load(hash, server);
    if (plugin.id !== manifest.id) {
      return yield* invalid(`Its code is ${plugin.id}, and it says that it is ${manifest.id}`);
    }
    const web = manifest.app?.web;
    const one = { plugin, half: web === undefined ? undefined : yield* halfIn(files, web) };
    loaded.set(hash, one);
    return one;
  });

  const noteProblem = ({ hash }: Build, detail: string) => query(store.noteProblem(hash, detail));

  /** Whether the version that comes with this Loft is a newer one. */
  const isPassed = ({ id, version }: PluginManifest) =>
    own.some((plugin) => plugin.id === id) && isNewer(ofThisLoft, version);

  /** Of one plugin, the last first. */
  const choose = Effect.fnUntraced(function* (builds: ReadonlyArray<Build>, isKept: boolean) {
    const [last] = builds;
    if (last === undefined) {
      return [];
    }
    const fitting = builds.filter(({ manifest }) => manifest.contract === CONTRACT_VERSION);
    const [newest] = fitting;
    const candidates = fitting.filter(({ problem }) => problem === null);
    const ofLoft = own.find(({ id }) => id === last.manifest.id);
    if (ofLoft !== undefined && !isKept && isPassed(last.manifest)) {
      return [];
    }
    let why = newest?.problem ?? unfit(last.manifest);
    for (const [at, build] of candidates.entries()) {
      const { manifest } = build;
      const isLast = at === candidates.length - 1 && ofLoft === undefined;
      const found = yield* pluginOf(build).pipe(
        // Of this server's disk, and nothing of the build: it may be better the next time.
        Effect.catchTag("PlatformError", ({ message }) => Effect.succeed(message)),
        Effect.catchTag(["Rejected", "NotLoaded"], ({ message }) =>
          Effect.as(isLast ? Effect.void : noteProblem(build, message), message),
        ),
      );
      if (typeof found === "string") {
        why = found;
        continue;
      }
      const passedOver = newest === build ? undefined : newest;
      const one: Loaded = {
        manifest,
        signedBy: build.signedBy,
        isOwn: false,
        inPlaceOf: ofLoft?.name,
        plugin: found.plugin,
        app: found.half?.first ?? [],
        failed:
          passedOver === undefined
            ? undefined
            : { version: passedOver.manifest.version, detail: why, build: passedOver.hash },
        broke: (detail) => (isLast ? Effect.succeed(false) : Effect.as(noteProblem(build, detail), true)),
      };
      return [one];
    }
    const none: Loaded = {
      manifest: last.manifest,
      signedBy: last.signedBy,
      isOwn: ofLoft !== undefined,
      inPlaceOf: undefined,
      plugin: ofLoft ?? why,
      app: [],
      failed: ofLoft === undefined ? undefined : { version: last.manifest.version, detail: why, build: last.hash },
      broke: () => Effect.succeed(false),
    };
    return [none];
  });

  return {
    /** What there is now, loaded if it was not. */
    all: Effect.gen(function* () {
      const byPlugin = Map.groupBy(yield* query(store.builds), ({ manifest }) => manifest.id);
      const kept = new Set((yield* query(store.followed)).flatMap(({ id, isKept }) => (isKept ? [id] : [])));
      const chosen = yield* Effect.forEach([...byPlugin], ([id, builds]) => choose(builds, kept.has(id)));
      return chosen.flat();
    }),
    isPassed,
    signers,
    /** Tells apart what would run, whatever the files say of their versions. */
    codeOf: Effect.fn("PluginBuilds.codeOf")(function* (file: Uint8Array) {
      const found = yield* filesIn(file);
      const hashes = yield* Effect.forEach([FILES.server, FILES.classes], (name) =>
        Effect.orDie(digest.digestHex(Digest.sha256, found.get(name) ?? new Uint8Array())),
      );
      // These have a hash as their names.
      return [...hashes, ...[...found.keys()].filter((name) => name.startsWith(WEB_FOLDER)).toSorted()];
    }),
    /** What a file says of itself, if it may be added here. Nothing of it is run. */
    read: Effect.fn("PluginBuilds.read")(function* (file: Uint8Array) {
      const { unsigned, signedBy } = yield* signers.of(file);
      const found = yield* filesIn(unsigned);
      const said = found.get(FILES.manifest);
      if (said === undefined || !found.has(FILES.server)) {
        return yield* invalid("This isn't a plugin file");
      }
      const manifest = yield* decodeManifest(new TextDecoder().decode(said)).pipe(
        Effect.catchTag("SchemaError", ({ message }) => Effect.fail(invalid(`${FILES.manifest}: ${message}`))),
      );
      if (manifest.contract !== CONTRACT_VERSION) {
        return yield* invalid(unfit(manifest));
      }
      const changes = found.get(FILES.changes);
      return {
        // The same build, whoever has signed it.
        hash: yield* Effect.orDie(digest.digestHex(Digest.sha256, unsigned)),
        signedBy,
        manifest,
        changes: changes === undefined ? null : new TextDecoder().decode(changes),
      };
    }),
    /** A file of a half in the app; nothing if there is no such. */
    partOf: (name: string) => [...loaded.values()].map(({ half }) => half?.parts.get(name)).find(Boolean),
    /** All that the halves that begin with these may have as classes. */
    classesOf: (first: ReadonlySet<string>) =>
      [...loaded.values()].flatMap(({ half }) =>
        half !== undefined && half.first.some((name) => first.has(name)) ? half.classes : [],
      ),
    /** What others wrote in those that are loaded. One that says it in another way than ours is passed over. */
    notices: Effect.suspend(() =>
      Effect.forEach([...loaded.keys()], (hash) =>
        filesOf(hash).pipe(
          Effect.flatMap((files) => decodeNotices(new TextDecoder().decode(files.get(FILES.notices) ?? NONE))),
          Effect.orElseSucceed(() => []),
        ),
      ),
    ).pipe(Effect.map((all) => all.flat())),
    /** Its data stays. */
    remove: Effect.fn("PluginBuilds.remove")(function* (id: PluginId) {
      return yield* (yield* query(store.removeBuilds(id))) ? Effect.void : new NotFound({ entity: "Plugin", id });
    }),
  };
});
