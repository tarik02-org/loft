import { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { expect, it } from "@effect/vitest";

import { runPlugins } from "./host/runPlugins.ts";
import { makeAdded, Opening } from "./Opening.ts";
import { makerFor } from "./Plugin.ts";
import type { Plugin } from "./Plugin.ts";
import { Self } from "./Self.ts";

interface Bell {
  readonly tone: string;
}
/** Of the host, as Loft's own are. */
class Bells extends Opening<Bells, Bell>()("test/Bells") {}
/** Of a plugin. */
class Boats extends Opening<Boats, { readonly name: string }, { readonly count: Effect.Effect<number> }>()(
  "harbour/Boats",
) {}

const make = makerFor<Bells | Self>();
const said = { name: "", description: "" };
const harbour = make({
  ...said,
  id: "harbour",
  gives: [Boats],
  layer: Layer.effect(
    Boats,
    Effect.map(makeAdded<{ readonly name: string }>(), ({ add, all }) => ({
      add,
      count: Effect.map(all, ({ length }) => length),
    })),
  ),
});

/** What the bells are in the end, by whose they are. */
const bellsWith = (plugins: ReadonlyArray<Plugin>, ...steps: ReadonlyArray<ReadonlyArray<string>>) =>
  Effect.gen(function* () {
    const { add, all } = yield* makeAdded<Bell>();
    const { want } = yield* runPlugins({
      plugins,
      hostOf: ({ id, name }) =>
        Context.make(Bells, { add }).pipe(Context.add(Self, { id, name, tell: () => Effect.void })),
    });
    return yield* Effect.forEach(
      steps,
      Effect.fnUntraced(function* (ids) {
        yield* want(new Set(ids.map((id) => PluginId.make(id))));
        return (yield* all).map(({ by, thing }) => `${by}: ${thing.tone}`);
      }),
    );
  }).pipe(Effect.scoped, Effect.provideService(Logger.CurrentLoggers, new Set()));

it.live("has what plugins add, by whose it is, for as long as they run", () =>
  Effect.gen(function* () {
    const church = make({ ...said, id: "church", layer: Bells.add({ tone: "low" }, { tone: "high" }) });
    const school = make({ ...said, id: "school", layer: Bells.addMade(Effect.succeed([{ tone: "shrill" }])) });
    expect(yield* bellsWith([church, school], ["church", "school"], ["school"], [])).toEqual([
      ["church: low", "church: high", "school: shrill"],
      ["school: shrill"],
      [],
    ]);
  }),
);

it.live("is the same for one that a plugin has, which another can do without", () =>
  Effect.gen(function* () {
    const boat = make({
      ...said,
      id: "boat",
      layer: Layer.merge(Boats.addWhileThere({ name: "Ebb" }), Bells.add({ tone: "ship's" })),
    });
    const pilot = make({
      ...said,
      id: "pilot",
      uses: [Boats],
      layer: Bells.addMade(
        Effect.gen(function* () {
          return { tone: `sees ${yield* (yield* Boats).count} boat` };
        }),
      ),
    });
    const [alone, all] = yield* bellsWith([boat, pilot, harbour], ["boat", "pilot"], ["boat", "pilot", "harbour"]);
    expect(alone).toEqual(["boat: ship's"]);
    expect(all).toEqual(["boat: ship's", "pilot: sees 1 boat"]);
  }),
);

it("takes only what it is for, from who says that they use it", () => {
  // @ts-expect-error -- it is another plugin's, and `uses` does not have it
  const silent = make({ ...said, id: "silent", layer: Boats.add({ name: "Ebb" }) }); // oxlint-disable-line effecttsgo/missing-layer-context -- that is the point
  // @ts-expect-error -- a bell has a tone
  const wrong = Bells.add({ name: "Ebb" });
  expect([silent.id, Layer.isLayer(wrong)]).toEqual(["silent", true]);
});
