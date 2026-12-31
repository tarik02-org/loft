// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import type { PluginInfo } from "@loft/domain/Plugin";
import { waitFor } from "@loft/domain/testing/waiting";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { Plugins } from "../src/plugins/Plugins.ts";
import { LoftTest, startAnother } from "./support/loft/loftTest.ts";

const tidesPlugin = ServerPlugin.make({ id: "tides", name: "Tides", description: "", layer: Layer.empty });
const TIDES = PluginId.make("tides");

const turn = (isOn: boolean) => Effect.flatMap(Plugins, (plugins) => plugins.turn(TIDES, isOn));
/** What is told of it, once that is so. */
const until = (what: string, isSo: (info: PluginInfo) => boolean) =>
  Effect.gen(function* () {
    const found = yield* (yield* Plugins).infos.pipe(
      Stream.flatMap((all) => Stream.fromIterable(all.filter(({ id }) => id === TIDES))),
      Stream.filter(isSo),
      Stream.runHead,
      waitFor(what),
    );
    return yield* Effect.fromOption(found);
  });

layer(LoftTest({ plugins: [tidesPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("is turned on and off in all servers on the database", () =>
    Effect.gen(function* () {
      yield* turn(false);
      const another = yield* startAnother({ plugins: [tidesPlugin] });
      yield* another.run(until("that it is off there too", ({ state }) => state._tag === "Off"));
      yield* turn(true);
      yield* another.run(until("that it is on there too", ({ state }) => state._tag === "Running"));
      yield* another.run(turn(false));
      const here = yield* until("that it is off here too", ({ state }) => state._tag === "Off");
      expect(here.state).toEqual({ _tag: "Off" });
    }),
  );
});
