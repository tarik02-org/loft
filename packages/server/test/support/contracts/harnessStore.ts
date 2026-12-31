import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { HarnessKindId } from "@loft/domain/Harness";
import type { HarnessModel, HarnessState } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { HarnessStore } from "../../../src/providers/HarnessStore.ts";
import { ProviderStore } from "../../../src/providers/ProviderStore.ts";

/** Machines that programs are on, wherever they are kept. */
export class HarnessGround extends Context.Service<
  HarnessGround,
  { readonly environment: Effect.Effect<EnvironmentId> }
>()("@loft/server/test/HarnessGround") {}

let names = 0;
export const READY: HarnessState = { _tag: "Ready", version: "2.1.0", plan: "Oars Max", until: null };
export const OPUS: HarnessModel = { id: "opus", name: "Opus", made: "anthropic/claude-opus-5-6", efforts: ["low"] };

export const savedHarness = Effect.fnUntraced(function* (program: string | null = null) {
  const harness = {
    name: ProviderName.make(`oars-${(names += 1)}`),
    kind: HarnessKindId.make("oars"),
    environmentId: yield* (yield* HarnessGround).environment,
    folder: "~/oars",
    program,
    repository: null,
    chosen: null,
  };
  yield* (yield* HarnessStore).save(harness);
  return harness;
});
const keptOf = (name: string) =>
  Effect.map(
    Effect.flatMap(HarnessStore, ({ list }) => list),
    (all) => all.find((one) => one.name === name),
  );

/** What a store of programs with an account promises, wherever it keeps them. */
export const harnessStoreContract = <E>(where: Layer.Layer<HarnessStore | ProviderStore | HarnessGround, E>) => {
  layer(where)("a store of programs that people signed in to", (it) => {
    it.effect("has the one that was saved last under a name, of which nobody knows how it is", () =>
      Effect.gen(function* () {
        const store = yield* HarnessStore;
        const harness = yield* savedHarness("/usr/bin/oars");
        const first = yield* keptOf(harness.name);
        yield* store.say(harness, { state: READY, models: [OPUS] });
        const known = yield* keptOf(harness.name);
        yield* store.save({ ...harness, folder: "~/other" });
        const none = { chosen: null, state: null };
        expect(first).toEqual({ ...harness, ...none, models: [] });
        expect(known).toEqual({ ...harness, ...none, state: READY, models: [OPUS] });
        expect(yield* keptOf(harness.name)).toEqual({ ...harness, ...none, folder: "~/other", models: [OPUS] });
        expect([yield* store.has(harness.name), yield* store.has("nobody")]).toEqual([true, false]);
      }),
    );

    it.effect("takes what a program said only of where it is by now", () =>
      Effect.gen(function* () {
        const store = yield* HarnessStore;
        const harness = yield* savedHarness();
        const other = yield* (yield* HarnessGround).environment;
        yield* Effect.forEach(
          [
            { ...harness, folder: "~/before" },
            { ...harness, program: "/usr/bin/oars" },
            { ...harness, environmentId: other },
            { ...harness, name: ProviderName.make("nobody") },
          ],
          (asked) => store.say(asked, { state: READY, models: [OPUS] }),
        );
        expect(yield* keptOf(harness.name)).toMatchObject({ state: null, models: [] });
        expect(yield* store.has("nobody")).toBe(false);
      }),
    );

    it.effect("has the version that somebody chose for as long as it is there", () =>
      Effect.gen(function* () {
        const store = yield* HarnessStore;
        const harness = yield* savedHarness();
        yield* store.choose({ ...harness, folder: "~/before" }, "9.0.0");
        expect(yield* keptOf(harness.name)).toMatchObject({ chosen: null });
        yield* store.choose(harness, "3.0.0");
        yield* store.save(harness);
        expect(yield* keptOf(harness.name)).toMatchObject({ chosen: "3.0.0" });
        yield* store.save({ ...harness, folder: "~/other" });
        expect(yield* keptOf(harness.name)).toMatchObject({ chosen: null });

        const repository = { address: "mira/rower", file: "rower-{version}", credential: null };
        const of = { ...harness, folder: "~/other", repository, chosen: "v1" };
        yield* store.save(of);
        expect(yield* keptOf(harness.name)).toMatchObject({ repository, chosen: "v1" });
        const signed = { ...repository, credential: CredentialRef.make("loft/mira") };
        yield* store.save({ ...of, repository: signed, chosen: null });
        expect(yield* keptOf(harness.name)).toMatchObject({ repository: signed, chosen: "v1" });
        yield* store.save({ ...of, repository: { ...repository, address: "mira/other" }, chosen: "v7" });
        expect(yield* keptOf(harness.name)).toMatchObject({ chosen: "v7" });
      }),
    );

    it.effect("is on a machine that there is", () =>
      Effect.gen(function* () {
        const store = yield* HarnessStore;
        const harness = yield* savedHarness();
        const nowhere = { ...harness, environmentId: EnvironmentId.make("00000000-0000-4000-8000-000000000000") };
        expect((yield* Effect.exit(store.save(nowhere)))._tag).toBe("Failure");
      }),
    );

    it.effect("removes one with how it looks, and leaves how a provider looks that is none", () =>
      Effect.gen(function* () {
        const [store, providers] = [yield* HarnessStore, yield* ProviderStore];
        const { name } = yield* savedHarness();
        yield* Effect.forEach([name, "a-provider"], (one) => providers.setMark(one, { _tag: "Drawing", name: "Groq" }));
        yield* Effect.forEach([name, "a-provider"], (one) => store.remove(one));
        const marks = yield* providers.marks;
        expect(yield* store.has(name)).toBe(false);
        expect([marks.has(name), marks.has("a-provider")]).toEqual([false, true]);
      }),
    );
  });
};
