import type { PluginId } from "@loft/domain/Plugin";
import type { PluginManifest } from "@loft/domain/PluginBuild";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PluginStore } from "./PluginStore.ts";
import type { Followed, FoundBuild, PluginBuild } from "./PluginStore.ts";

interface Build extends PluginBuild {
  readonly file: Uint8Array;
  readonly nth: number;
}
interface Found {
  readonly one: FoundBuild;
  readonly file: Uint8Array;
  readonly foundAt: number;
}

/** `PluginStore` in memory. Of a transaction that fails, what it was given stays. */
export const PluginStoreTest = Layer.sync(PluginStore, () => {
  let count = 0;
  const builds = new Map<string, Build>();
  const found = new Map<string, Found>();
  const followed = new Map<PluginId, Followed & { readonly lookedAt: number }>();
  const publishers = new Map<string, string>();
  const turned = new Map<string, boolean>();

  /** The last first. */
  const buildsOf = (id: PluginId) =>
    [...builds.values()].filter(({ manifest }) => manifest.id === id).toSorted((one, other) => other.nth - one.nth);
  const last = (hash: string, manifest: PluginManifest, file: Uint8Array, signedBy: string | null) => {
    builds.set(hash, { hash, manifest, file, signedBy, problem: null, nth: (count += 1) });
  };
  const forgetFound = (isIt: (one: Found) => boolean) => {
    for (const [hash, one] of found) {
      if (isIt(one)) {
        found.delete(hash);
      }
    }
  };

  return PluginStore.of({
    builds: Effect.sync(() =>
      [...new Set([...builds.values()].map(({ manifest }) => manifest.id))]
        .toSorted()
        .flatMap(buildsOf)
        .map(({ hash, manifest, problem, signedBy }) => ({ hash, manifest, problem, signedBy })),
    ),
    buildsOf: (id) =>
      Effect.sync(() =>
        buildsOf(id).map(({ hash, manifest: { version, contract }, file, signedBy }) => ({
          hash,
          version,
          contract,
          file,
          signedBy,
        })),
      ),
    fileOf: (hash) => Effect.sync(() => builds.get(hash)?.file),
    putBuild: (hash, manifest, file, signedBy) =>
      Effect.sync(() => {
        const before = builds.get(hash);
        last(hash, before?.manifest ?? manifest, before?.file ?? file, signedBy);
        const others = buildsOf(manifest.id).filter((one) => one.hash !== hash);
        const wayBack = others.find(({ problem }) => problem === null);
        for (const one of others) {
          if (one !== wayBack) {
            builds.delete(one.hash);
          }
        }
      }),
    againBuild: (hash) =>
      Effect.sync(() => {
        const one = builds.get(hash);
        if (one !== undefined) {
          last(hash, one.manifest, one.file, one.signedBy);
        }
        return one?.manifest.id;
      }),
    noteProblem: (hash, problem) =>
      Effect.sync(() => {
        const one = builds.get(hash);
        if (one !== undefined) {
          builds.set(hash, { ...one, problem });
        }
      }),
    removeBuilds: (id) =>
      Effect.sync(() => {
        const gone = buildsOf(id);
        gone.forEach(({ hash }) => builds.delete(hash));
        return gone.length > 0;
      }),

    found: Effect.sync(() => [...found.values()].map(({ one }) => one)),
    foundFile: (hash) =>
      Effect.sync(() => {
        const { one, file } = found.get(hash) ?? {};
        return one === undefined || file === undefined
          ? undefined
          : { file, manifest: one.manifest, source: one.source, signedBy: one.signedBy };
      }),
    keepFound: (one, file) =>
      Effect.map(Clock.currentTimeMillis, (foundAt) => {
        const before = found.get(one.hash);
        found.delete(one.hash);
        found.set(one.hash, {
          one: { ...one, manifest: before?.one.manifest ?? one.manifest },
          file: before?.file ?? file,
          foundAt,
        });
      }),
    forgetFound: (hash) => Effect.sync(() => void found.delete(hash)),
    forgetFoundOf: (id, but) => Effect.sync(() => forgetFound(({ one }) => one.manifest.id === id && one.hash !== but)),
    forgetOld: Effect.map(Clock.currentTimeMillis, (now) =>
      forgetFound(({ one, foundAt }) => foundAt < now - Duration.toMillis("1 day") && !followed.has(one.manifest.id)),
    ),
    versionsOf: (id) =>
      Effect.sync(() =>
        [...builds.values(), ...[...found.values()].map(({ one }) => one)]
          .filter(({ manifest }) => manifest.id === id)
          .map(({ manifest }) => manifest.version),
      ),

    followed: Effect.sync(() =>
      [...followed.values()].map(({ id, source, updatesItself, isKept }) => ({ id, source, updatesItself, isKept })),
    ),
    follow: (id, source) =>
      Effect.map(Clock.currentTimeMillis, (lookedAt) => {
        const { updatesItself = false, isKept = false } = followed.get(id) ?? {};
        followed.set(id, { id, source, updatesItself, isKept, lookedAt });
      }),
    updateItself: (id, updatesItself) =>
      Effect.sync(() => {
        const one = followed.get(id);
        if (one !== undefined) {
          followed.set(id, { ...one, updatesItself });
        }
        return one !== undefined;
      }),
    keep: (id, isKept) =>
      Effect.sync(() => {
        const one = followed.get(id);
        if (one !== undefined) {
          followed.set(id, { ...one, isKept });
        }
        return one !== undefined;
      }),
    unfollow: (id) => Effect.sync(() => void followed.delete(id)),
    due: (contract) =>
      Effect.map(Clock.currentTimeMillis, (now) =>
        [...followed.values()].flatMap((one) => {
          const { id, source, updatesItself, isKept, lookedAt } = one;
          const isDue =
            lookedAt < now - Duration.toMillis("6 hours") ||
            !buildsOf(id).some(({ manifest }) => manifest.contract === contract);
          if (source._tag === "File" || !isDue) {
            return [];
          }
          followed.set(id, { ...one, lookedAt: now });
          return [{ id, source, updatesItself, isKept }];
        }),
      ),

    publishers: Effect.sync(() => new Map(publishers)),
    trust: (key, name) => Effect.sync(() => void publishers.set(key, name)),
    distrust: (key) => Effect.sync(() => void publishers.delete(key)),
    forgetPublishers: Effect.sync(() => {
      const signers = new Set([...builds.values()].map(({ signedBy }) => signedBy));
      for (const key of publishers.keys()) {
        if (!signers.has(key)) {
          publishers.delete(key);
        }
      }
    }),

    turned: Effect.sync(() => new Map(turned)),
    turn: (id, isOn) => Effect.sync(() => void turned.set(id, isOn)),
    forgetTurned: (id) => Effect.sync(() => void turned.delete(id)),
  });
});
