import { atomically, query } from "@loft/database/statements";
import { majorOf, writePluginSource } from "@loft/domain/PluginBuild";
import type { FoundPlugin, PluginSource } from "@loft/domain/PluginBuild";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { SessionNeeded } from "@loft/domain/Secret";
import { REPOSITORY } from "@loft/domain/ReleaseFiles";
import { LOFT_KEYS } from "@loft/domain/Signed";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import { autoUpdateAt, isEdge, isFromMaster, isNightly } from "@loft/domain/Update";
import type { ReleaseInfo } from "@loft/domain/Update";
import { NotFound } from "@loft/domain/error";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as SqlClient from "effect/sql/SqlClient";

import { Catalog } from "../catalog/Catalog.ts";
import type { makePluginBuilds } from "./builds.ts";
import { invalid } from "./filesIn.ts";
import { isNewer } from "../site/isNewer.ts";
import { loftVersion } from "../site/version.ts";
import { makePluginPlaces } from "./pluginPlaces.ts";
import type { Plugins } from "./Plugins.ts";
import { PluginStore } from "./PluginStore.ts";
import type { Followed, FoundBuild, KnownBuild } from "./PluginStore.ts";
import { OF_LOFT } from "./signers.ts";

/** How often it is seen whether that is due: of several servers one does it. */
export const DUE = Duration.minutes(10);
/** What is built from a checkout has no other version, however new it is. */
const OF_A_CHECKOUT = "0.0.0";

/** As long as Loft has no key, what is in its own releases counts as signed by it. */
const isOfUnsignedLoft = (source: PluginSource) =>
  LOFT_KEYS.length === 0 && source._tag === "Repository" && source.repository === REPOSITORY;

type FoundNow = Pick<FoundBuild, "hash" | "manifest" | "signedBy"> & { readonly file: Uint8Array };

/** What there is of plugins to be taken: files that somebody opened, and newer versions where plugins are from. */
export const makeFoundPlugins = Effect.fn("makeFoundPlugins")(function* (
  builds: Effect.Success<ReturnType<typeof makePluginBuilds>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* PluginStore;
  const catalog = yield* Catalog;
  const fetch = yield* makePluginPlaces();
  const isOnEdge = isEdge(yield* Effect.orDie(loftVersion));
  const { signers } = builds;
  const inOne = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    atomically(effect).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const keep = Effect.fnUntraced(function* (
    file: Uint8Array,
    source: PluginSource,
    {
      changes: said = null,
      page = null,
      release,
      isAlong = false,
    }: Partial<Pick<FoundPlugin, "changes" | "page">> & {
      readonly isAlong?: boolean;
      readonly release?: ReleaseInfo | undefined;
    } = {},
  ) {
    const { hash, manifest, changes, signedBy: key } = yield* builds.read(file);
    const signedBy = isAlong || (key === null && isOfUnsignedLoft(source)) ? OF_LOFT : key;
    const one: FoundBuild = {
      hash,
      manifest: release === undefined ? manifest : { ...manifest, release: { ...manifest.release, ...release } },
      source,
      changes: said ?? changes,
      page,
      signedBy,
    };
    yield* query(store.keepFound(one, file));
    return one;
  });
  const shown = ({ signedBy, ...one }: FoundBuild) =>
    Effect.map(signers.shown(signedBy), (signer): FoundPlugin => ({ ...one, signer }));
  const find = (source: PluginSource, id?: PluginId) =>
    source._tag === "File"
      ? Effect.die(new Error("Nobody knows where a file is from"))
      : Effect.flatMap(fetch(source, id), ({ file, ...said }) =>
          Effect.map(keep(file, source, said), (found) => ({ ...found, file })),
        );

  const take = Effect.fn("FoundPlugins.take")(function* (hash: string) {
    const one = yield* query(store.foundFile(hash));
    if (one === undefined) {
      // One that did not start is there still.
      return (yield* query(store.againBuild(hash))) ?? (yield* new NotFound({ entity: "Plugin", id: hash }));
    }
    const { id } = one.manifest;
    yield* inOne(
      Effect.gen(function* () {
        yield* store.putBuild(hash, one.manifest, one.file, one.signedBy);
        yield* store.follow(id, one.source);
        // It would be gone at once otherwise, and nobody puts one in for that.
        yield* builds.isPassed(one.manifest) ? store.keep(id, true) : Effect.void;
        yield* store.forgetFoundOf(id);
      }),
    );
    return id;
  });

  const isDue = Effect.fnUntraced(function* ({ id, release }: FoundBuild["manifest"]) {
    const at = autoUpdateAt((yield* catalog.settings).updates, updatableId(PLUGINS, id), release);
    return at !== null && at <= (yield* Clock.currentTimeMillis);
  });

  const replaceFromLoft = Effect.fnUntraced(function* (file: Uint8Array, source: PluginSource) {
    const { hash, manifest } = yield* keep(file, source, { isAlong: true });
    if (yield* isDue(manifest)) {
      yield* take(hash);
    }
    return true;
  });

  /** Whether the next one is from whom the one that is there is from. Of one that is not signed nobody knows that. */
  const mayComeByItself = Effect.fnUntraced(function* (now: KnownBuild, { manifest, signedBy }: FoundNow) {
    return (
      (yield* isDue(manifest)) &&
      (yield* signers.isTrusted(signedBy)) &&
      (now.signedBy === null || now.signedBy === signedBy) &&
      majorOf(now.version) === majorOf(manifest.version) &&
      !isNewer(now.version, manifest.version)
    );
  });
  /** Has a build of one that is there wait for a person, or takes it if it may. Answers whether it is something new. */
  const offer = Effect.fnUntraced(function* ({ id, updatesItself }: Followed, one: FoundNow) {
    const { hash, manifest, file, signedBy } = one;
    const known = yield* query(store.buildsOf(id));
    const [now] = known;
    // That somebody has signed it by now is news too.
    const isSignedSo = (before: KnownBuild) => signedBy === null || before.signedBy === signedBy;
    // A nightly or an Edge build may only change what is beside this plugin.
    const isNothingNew =
      now !== undefined &&
      isFromMaster(manifest.version) &&
      now.contract === manifest.contract &&
      isSignedSo(now) &&
      Equal.equals(yield* builds.codeOf(now.file), yield* builds.codeOf(file));
    // An Edge build brings its own, and the last nightly is mostly older than that.
    const isBefore =
      isOnEdge && now !== undefined && isNightly(manifest.version) && !isNewer(manifest.version, now.version);
    const isSame = isNothingNew || isBefore || known.some((before) => before.hash === hash && isSignedSo(before));
    if (isSame || manifest.id !== id) {
      yield* query(store.forgetFound(hash));
      return false;
    }
    yield* query(store.forgetFoundOf(id, hash));
    if (updatesItself && now !== undefined && (yield* mayComeByItself(now, one))) {
      yield* take(hash);
    }
    return true;
  });
  /** Looks where one is from. Answers whether there is something new. */
  const look = (one: Followed) => Effect.flatMap(find(one.source, one.id), (found) => offer(one, found));

  return {
    /** Looks at a file. */
    open: (file: Uint8Array) => Effect.flatMap(keep(file, { _tag: "File" }), shown),
    find: (source: PluginSource) => Effect.flatMap(find(source), ({ file: _file, ...found }) => shown(found)),
    /**
     * For who has looked at it. If it is not signed, or with a key that nobody trusts, only a person can take it, and
     * they trust the key from then on, by what they call its `publisher`.
     */
    take: Effect.fn("FoundPlugins.takeAs")(function* (
      hash: string,
      { publisher, isPerson, isUntrusted = false }: Parameters<Plugins["Service"]["take"]>[1],
    ) {
      const signedBy = (yield* query(store.foundFile(hash)))?.signedBy;
      if (signedBy === undefined || (yield* signers.isTrusted(signedBy))) {
        return yield* take(hash);
      }
      if (!isPerson) {
        return yield* new SessionNeeded({});
      }
      if (signedBy === null || isUntrusted) {
        return yield* take(hash);
      }
      if (publisher === undefined) {
        return yield* invalid("It's signed with a key you haven't trusted yet. Enter the publisher");
      }
      const id = yield* take(hash);
      yield* query(store.trust(signedBy, publisher));
      return id;
    }),
    distrust: signers.distrust,
    /** Adds a plugin whose file came along with Loft, unless it is there. */
    add: Effect.fn("FoundPlugins.add")(function* (file: Uint8Array) {
      const { manifest } = yield* builds.read(file);
      if ((yield* query(store.buildsOf(manifest.id))).length > 0) {
        return;
      }
      const { releases } = manifest;
      const { hash } = yield* keep(
        file,
        releases === undefined ? { _tag: "File" } : { _tag: "Repository", repository: releases, credential: null },
        { isAlong: true },
      );
      yield* take(hash);
    }),
    /**
     * A file that came along with Loft, of a plugin that may be there: it is as one that was found where that is from, if
     * it is newer than all that is known. Answers whether it is. In a checkout it is the one of its commit, and taken.
     * So is any where the one that is there does not fit this Loft: agents may run on it, and it would stand still.
     */
    bring: Effect.fn("FoundPlugins.bring")(function* (file: Uint8Array) {
      const { hash, manifest } = yield* builds.read(file);
      const followed = (yield* query(store.followed)).find(({ id }) => id === manifest.id);
      const versions = yield* query(store.versionsOf(manifest.id));
      const [now] = manifest.version === OF_A_CHECKOUT ? yield* query(store.buildsOf(manifest.id)) : [];
      if (followed !== undefined && now?.version === OF_A_CHECKOUT) {
        if (Equal.equals(yield* builds.codeOf(now.file), yield* builds.codeOf(file))) {
          return false;
        }
        return yield* replaceFromLoft(file, followed.source);
      }
      const isThere = (yield* query(store.buildsOf(manifest.id))).some((one) => one.hash === hash);
      const isStuck = (yield* builds.all).some(
        (one) => one.manifest.id === manifest.id && typeof one.plugin === "string",
      );
      if (followed !== undefined && isStuck && !isThere) {
        return yield* replaceFromLoft(file, followed.source);
      }
      if (followed === undefined || isThere) {
        return false;
      }
      // Of one day nobody can say which is newer, but what an Edge build brings is as new as the Loft that runs.
      const isNewest = versions.every((version) =>
        isOnEdge ? !isNewer(version, manifest.version) : isNewer(manifest.version, version),
      );
      if (!isNewest) {
        const waiting = (yield* query(store.found)).findLast((one) => one.manifest.id === manifest.id);
        if (
          waiting?.hash !== hash ||
          waiting.signedBy !== OF_LOFT ||
          !Equal.equals(waiting.source, followed.source) ||
          !followed.updatesItself ||
          versions.some((version) => isNewer(version, manifest.version))
        ) {
          return false;
        }
        return yield* offer(followed, { ...waiting, file });
      }
      return yield* offer(followed, { ...(yield* keep(file, followed.source, { isAlong: true })), file });
    }),
    /** Looks for newer versions where that is due, and takes those that may be. Answers for which there is something new. */
    lookAround: Effect.gen(function* () {
      // One that this version of Loft cannot run stands still until there is a newer one, so that is due each time.
      const due = yield* query(store.due(CONTRACT_VERSION));
      yield* query(store.forgetOld);
      const found = yield* Effect.forEach(due, (one) =>
        look(one).pipe(
          Effect.catchTag(["NotFound", "Rejected"], (error) =>
            Effect.as(Effect.logWarning("Nothing newer of a plugin was found", { plugin: one.id, error }), false),
          ),
        ),
      );
      return due.flatMap(({ id }, at) => (found[at] === true ? [id] : []));
    }),
    /** The same for all, for a person who asks for it. */
    lookNow: Effect.gen(function* () {
      const all = (yield* query(store.followed)).filter(({ source }) => source._tag !== "File");
      yield* Effect.forEach(
        all,
        (one) => Effect.ignore(look(one), { log: "Warn", message: `Nothing newer of the plugin ${one.id} was found` }),
        { discard: true },
      );
    }),
    updateItself: Effect.fnUntraced(function* (id: PluginId, isOn: boolean) {
      return yield* (yield* query(store.updateItself(id, isOn))) ? Effect.void : new NotFound({ entity: "Plugin", id });
    }),
    keep: Effect.fnUntraced(function* (id: PluginId, isOn: boolean) {
      return yield* (yield* query(store.keep(id, isOn))) ? Effect.void : new NotFound({ entity: "Plugin", id });
    }),
    forget: Effect.fnUntraced(function* (id: PluginId) {
      yield* query(store.unfollow(id));
      yield* query(store.forgetFoundOf(id));
      yield* query(store.forgetPublishers);
    }),
    /** What people see of each beside how it runs. */
    said: Effect.gen(function* () {
      const [sources, found] = [yield* query(store.followed), yield* query(store.found)];
      return new Map(
        yield* Effect.forEach(
          sources,
          Effect.fnUntraced(function* ({ id, source, updatesItself, isKept }) {
            const from = writePluginSource(source);
            const newer = found.findLast(({ manifest }) => manifest.id === id);
            const said: Pick<PluginInfo, "from" | "isKept" | "newer" | "updatesItself"> = {
              ...(isKept ? { isKept } : {}),
              ...(from === null ? {} : { from, updatesItself }),
              ...(newer === undefined
                ? {}
                : {
                    newer: {
                      build: newer.hash,
                      version: newer.manifest.version,
                      changes: newer.changes,
                      page: newer.page,
                      ...(newer.manifest.release === undefined ? {} : { release: newer.manifest.release }),
                      signer: yield* signers.shown(newer.signedBy),
                    },
                  }),
            };
            return [id, said] as const;
          }),
        ),
      );
    }),
  };
});
