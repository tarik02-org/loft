import { PluginId } from "@loft/domain/Plugin";
import type { PluginManifest } from "@loft/domain/PluginBuild";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { PluginStore } from "../../../src/plugins/PluginStore.ts";
import type { FoundBuild } from "../../../src/plugins/PluginStore.ts";

/** Has time go by for what is stored. */
export class PluginGround extends Context.Service<
  PluginGround,
  { readonly pass: (hours: number) => Effect.Effect<void> }
>()("@loft/server/test/PluginGround") {}

let made = 0;
/** One that no other test has. */
export const newId = () => PluginId.make(`plugin${(made += 1)}`);

export const manifestOf = (id: PluginId, version: string, contract = 1): PluginManifest => ({
  id,
  name: id,
  description: `Is ${id}`,
  version,
  contract,
  needs: [],
});
export const fileOf = (text: string) => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array | undefined) => bytes && new TextDecoder().decode(bytes);
const foundAs = (id: PluginId, version: string, more: Partial<FoundBuild> = {}): FoundBuild => ({
  hash: `${id}@${version}`,
  manifest: manifestOf(id, version),
  source: { _tag: "Address", url: `https://example.com/${id}` },
  changes: null,
  page: null,
  signedBy: null,
  ...more,
});

/** What a store of plugins promises, wherever it keeps them. */
export const pluginStoreContract = <E>(where: Layer.Layer<PluginStore | PluginGround, E>) => {
  layer(where)("a store of plugins", (it) => {
    const put = Effect.fnUntraced(function* (
      id: PluginId,
      version: string,
      contract?: number,
      signedBy: string | null = null,
    ) {
      const hash = `${id}@${version}`;
      yield* (yield* PluginStore).putBuild(hash, manifestOf(id, version, contract), fileOf(hash), signedBy);
      return hash;
    });
    const versionsOf = Effect.fnUntraced(function* (id: PluginId) {
      return (yield* (yield* PluginStore).buildsOf(id)).map(({ version }) => version);
    });

    it.effect("has the builds of each plugin, the last first, with their files", () =>
      Effect.gen(function* () {
        const store = yield* PluginStore;
        const [one, other] = [newId(), newId()];
        const first = yield* put(one, "1.0.0");
        yield* put(other, "5.0.0");
        const second = yield* put(one, "2.0.0", 7);
        const all = (yield* store.builds).filter(({ manifest: { id } }) => id === one);
        expect(all).toEqual([
          { hash: second, manifest: manifestOf(one, "2.0.0", 7), problem: null, signedBy: null },
          { hash: first, manifest: manifestOf(one, "1.0.0"), problem: null, signedBy: null },
        ]);
        const [known] = yield* store.buildsOf(one);
        expect(known).toMatchObject({ hash: second, version: "2.0.0", contract: 7 });
        expect([textOf(known?.file), textOf(yield* store.fileOf(first))]).toEqual([second, first]);
        expect(yield* store.fileOf("nowhere")).toBeUndefined();
        expect([yield* store.removeBuilds(one), yield* store.removeBuilds(one)]).toEqual([true, false]);
        expect([yield* versionsOf(one), yield* versionsOf(other)]).toEqual([[], ["5.0.0"]]);
      }),
    );

    it.effect("keeps beside a new build the last one that started, and no other", () =>
      Effect.gen(function* () {
        const store = yield* PluginStore;
        const [id, other] = [newId(), newId()];
        yield* put(other, "0.0.1");
        for (const version of ["1.0.0", "2.0.0", "3.0.0"]) {
          yield* put(id, version);
        }
        const kept = yield* versionsOf(id);
        yield* store.noteProblem(`${id}@3.0.0`, "no water");
        const broken = (yield* store.builds).find(({ manifest }) => manifest.id === id);
        yield* put(id, "4.0.0");
        expect(kept).toEqual(["3.0.0", "2.0.0"]);
        expect(broken).toMatchObject({ hash: `${id}@3.0.0`, problem: "no water" });
        expect(yield* versionsOf(id)).toEqual(["4.0.0", "2.0.0"]);
        expect(yield* versionsOf(other)).toEqual(["0.0.1"]);
      }),
    );

    it.effect("has one be the last again, with nothing wrong with it", () =>
      Effect.gen(function* () {
        const store = yield* PluginStore;
        const id = newId();
        const first = yield* put(id, "1.0.0");
        yield* put(id, "2.0.0");
        yield* store.noteProblem(first, "no water");
        const whose = yield* store.againBuild(first);
        const last = (yield* store.builds).find(({ manifest }) => manifest.id === id);
        yield* store.noteProblem(first, "no water");
        yield* put(id, "1.0.0");
        const added = (yield* store.builds).find(({ manifest }) => manifest.id === id);
        expect(whose).toBe(id);
        expect(last).toMatchObject({ hash: first, problem: null });
        expect(added).toMatchObject({ hash: first, problem: null });
        expect(yield* store.againBuild("nowhere")).toBeUndefined();
      }),
    );

    it.effect("has what was found, the first first, until it is forgotten", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* PluginStore, yield* PluginGround];
        const [id, other] = [newId(), newId()];
        const [one, two, three] = [foundAs(id, "1.0.0"), foundAs(id, "2.0.0"), foundAs(other, "1.0.0")];
        const ours = Effect.map(store.found, (all) =>
          all.filter(({ manifest }) => manifest.id === id || manifest.id === other),
        );
        for (const found of [one, two, three]) {
          yield* store.keepFound(found, fileOf(found.hash));
          yield* ground.pass(1);
        }
        yield* put(id, "0.9.0");
        // Found once more, it is the last, with what is said of it now.
        const again = {
          ...one,
          manifest: { ...one.manifest, release: { publishedAt: "2026-03-07T18:00:00Z" } },
          changes: "More wind",
          page: "https://example.com/page",
          signedBy: "mira",
        };
        yield* store.keepFound(again, fileOf("another"));
        expect(yield* ours).toEqual([two, three, again]);
        expect(yield* store.foundFile(two.hash)).toEqual({
          file: fileOf(two.hash),
          manifest: two.manifest,
          source: two.source,
          signedBy: null,
        });
        expect(textOf((yield* store.foundFile(one.hash))?.file)).toBe(one.hash);
        expect((yield* store.versionsOf(id)).toSorted()).toEqual(["0.9.0", "1.0.0", "2.0.0"]);
        yield* store.forgetFoundOf(id, one.hash);
        const left = yield* ours;
        yield* store.forgetFoundOf(id);
        yield* store.forgetFound(three.hash);
        expect(left).toEqual([three, again]);
        expect([yield* ours, yield* store.foundFile(two.hash)]).toEqual([[], undefined]);
      }),
    );

    it.effect("forgets after a day what nobody took, but not a newer version of what is there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* PluginStore, yield* PluginGround];
        const [looked, there] = [newId(), newId()];
        yield* store.follow(there, { _tag: "File" });
        yield* store.keepFound(foundAs(looked, "1.0.0"), fileOf("a"));
        yield* store.keepFound(foundAs(there, "2.0.0"), fileOf("b"));
        const left = Effect.map(store.found, (all) =>
          all.map(({ manifest: { id } }) => id).filter((id) => id === looked || id === there),
        );
        yield* ground.pass(23);
        yield* store.forgetOld;
        const early = yield* left;
        yield* ground.pass(2);
        yield* store.forgetOld;
        expect(early).toEqual([looked, there]);
        expect(yield* left).toEqual([there]);
      }),
    );

    it.effect("knows where plugins are from, and for which it is time to look", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* PluginStore, yield* PluginGround];
        const [id, file] = [newId(), newId()];
        const source = { _tag: "Address", url: "https://example.com/tides" } as const;
        const ours = (all: ReadonlyArray<{ readonly id: PluginId }>) =>
          all.filter((one) => one.id === id || one.id === file);
        const due = Effect.map(store.due(1), ours);
        yield* store.follow(id, { _tag: "Address", url: "https://example.com/old" });
        yield* store.follow(file, { _tag: "File" });
        yield* put(id, "1.0.0");
        const atFirst = yield* due;
        const known = [yield* store.updateItself(id, true), yield* store.updateItself(newId(), true)];
        known.push(yield* store.keep(id, true), yield* store.keep(newId(), true));
        yield* store.follow(id, source);
        yield* ground.pass(5);
        const early = yield* due;
        yield* ground.pass(2);
        const [late, asked] = [yield* due, yield* due];
        // No build is for this contract, so a newer one is waited for.
        const other = [ours(yield* store.due(2)), ours(yield* store.due(2))];
        const all = ours(yield* store.followed);
        yield* store.unfollow(id);
        const one = { id, source, updatesItself: true, isKept: true };
        expect([atFirst, early, late, asked]).toEqual([[], [], [one], []]);
        expect(other).toEqual([[one], [one]]);
        expect(known).toEqual([true, false, true, false]);
        expect(all).toHaveLength(2);
        expect(all).toContainEqual({ id: file, source: { _tag: "File" }, updatesItself: false, isKept: false });
        expect(ours(yield* store.followed).map((followed) => followed.id)).toEqual([file]);
      }),
    );

    it.effect(
      "knows who has signed a build, and whom of them people trust, for as long as there is one of theirs",
      () =>
        Effect.gen(function* () {
          const store = yield* PluginStore;
          const [id, other] = [newId(), newId()];
          const [mira, ann] = [`mira of ${id}`, `ann of ${id}`];
          yield* put(id, "1.0.0");
          yield* put(id, "1.0.0", undefined, mira);
          yield* put(other, "1.0.0", undefined, ann);
          const signers = [...(yield* store.buildsOf(id)), ...(yield* store.buildsOf(other))];
          yield* store.trust(mira, "Miro");
          yield* store.trust(mira, "Mira");
          yield* store.trust(ann, "Ann");
          const named = Effect.map(store.publishers, (all) => [all.get(mira), all.get(ann)]);
          const atFirst = yield* named;
          yield* store.removeBuilds(other);
          yield* store.forgetPublishers;
          const left = yield* named;
          yield* store.distrust(mira);
          expect(signers.map(({ signedBy }) => signedBy)).toEqual([mira, ann]);
          expect([atFirst, left, yield* named]).toEqual([
            ["Mira", "Ann"],
            ["Mira", undefined],
            [undefined, undefined],
          ]);
        }),
    );

    it.effect("keeps what people turned on and off", () =>
      Effect.gen(function* () {
        const store = yield* PluginStore;
        const [id, other] = [newId(), newId()];
        yield* store.turn(id, true);
        yield* store.turn(id, false);
        yield* store.turn(other, true);
        const turned = yield* store.turned;
        yield* store.forgetTurned(id);
        const after = yield* store.turned;
        expect([turned.get(id), turned.get(other)]).toEqual([false, true]);
        expect([after.get(id), after.get(other)]).toEqual([undefined, true]);
      }),
    );
  });
};
