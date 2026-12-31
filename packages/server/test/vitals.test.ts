import type { SeenVitals } from "@loft/domain/Vitals";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { EnvironmentVitals } from "../src/vitals/EnvironmentVitals.ts";
import { EnvironmentVitalsLive } from "../src/vitals/EnvironmentVitalsLive.ts";
import { linkedComputer } from "./support/fakes/linkedComputer.ts";
import { PlacesHere } from "./support/kits/placesHere.ts";
import { localHere } from "./support/kits/terminalsHere.ts";

const Here = Layer.provideMerge(EnvironmentVitalsLive, PlacesHere);

/** Looks on until this one was measured. */
const measured = Effect.fnUntraced(function* (id: string) {
  const { follow } = yield* EnvironmentVitals;
  const found = yield* follow.pipe(
    Stream.flatMap((all) => Stream.fromIterable(all)),
    Stream.filter((one: SeenVitals) => one.of === id),
    Stream.runHead,
    waitFor("how it does"),
  );
  return Option.getOrThrow(found);
});

layer(Here, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("measures an environment while somebody looks, and connects to none for anybody else", () =>
    Effect.gen(function* () {
      const env = yield* localHere;
      const [{ of }, { isOpen }] = [yield* EnvironmentVitals, yield* EnvironmentConnections];
      expect(yield* of(env)).toBeUndefined();
      expect(yield* isOpen(env)).toBe(false);
      const { vitals, hour } = yield* measured(env.id);
      expect(yield* isOpen(env)).toBe(true);
      expect(vitals.processor.threads).toBeGreaterThan(0);
      expect(vitals.memory.used).toBeGreaterThan(0);
      expect(vitals.memory.used).toBeLessThanOrEqual(vitals.memory.size);
      expect(vitals.disks[0]).toMatchObject({ folder: "~" });
      expect(hour).toHaveLength(1);
      expect(yield* of(env)).toMatchObject({ of: env.id });
    }),
  );

  it.effect("asks a computer itself, and only one that can say it", () =>
    Effect.gen(function* () {
      const able = yield* linkedComputer("able", { vitals: true });
      const old = yield* linkedComputer("old");
      const { of } = yield* EnvironmentVitals;
      const vitals = {
        system: "Windows 11 Pro",
        startedAt: null,
        processor: { used: 0.5, threads: 8 },
        load: null,
        memory: { used: 1, size: 2 },
        disks: [],
      };
      const [seen] = yield* Effect.all(
        [of(able.environment), Effect.andThen(able.take("measure"), able.say({ type: "measured", vitals }))],
        { concurrency: "unbounded" },
      );
      expect(seen).toMatchObject({ of: able.environment.id, vitals });
      expect(yield* of(old.environment)).toBeUndefined();
      expect(old.heard()).not.toContain("measure");
    }).pipe(Effect.scoped),
  );
});
