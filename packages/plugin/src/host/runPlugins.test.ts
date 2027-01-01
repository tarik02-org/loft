import { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { beforeEach, expect, it } from "@effect/vitest";

import { whileMissing, whileThere } from "../Others.ts";
import { makerFor } from "../Plugin.ts";
import type { Plugin } from "../Plugin.ts";
import { givenBy } from "../client/given.ts";
import type { Given } from "../client/given.ts";
import { runPlugins } from "./runPlugins.ts";

class Host extends Context.Service<Host, { readonly id: string }>()("test/Host") {}
class Moon extends Context.Service<Moon, { readonly build: number }>()("moon/Moon") {}
class Boats extends Context.Service<Boats, { readonly build: number }>()("boats/Boats") {}

/** What began and ended, in its order. */
let log: Array<string> = [];
beforeEach(() => {
  log = [];
});
const alive = (name: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      log.push(`+${name}`);
    }),
    () =>
      Effect.sync(() => {
        log.push(`-${name}`);
      }),
  );
const make = makerFor<Host>();
const said = { name: "", description: "" };

const moon = (build: number) =>
  make({ ...said, id: "moon", gives: [Moon], layer: Layer.effect(Moon, Effect.as(alive(`moon ${build}`), { build })) });
/** Cannot do without the moon. */
const tides = make({
  ...said,
  id: "tides",
  uses: [Moon],
  layer: Layer.effectDiscard(Effect.flatMap(Moon, ({ build }) => alive(`tides of moon ${build}`))),
});
const boats = (build: number, start: Effect.Effect<void> = Effect.void) =>
  make({
    ...said,
    id: "boats",
    gives: [Boats],
    layer: Layer.effect(Boats, start.pipe(Effect.andThen(alive(`boats ${build}`)), Effect.as({ build }))),
  });
const leaky = Effect.die(new Error("a leak"));
/** Does without boats, and more with them. */
const harbour = make({
  ...said,
  id: "harbour",
  layer: Layer.merge(
    Layer.effectDiscard(alive("harbour")),
    whileThere(
      Boats,
      Layer.effectDiscard(
        Effect.gen(function* () {
          const [{ id }, { build }] = [yield* Host, yield* Boats];
          yield* alive(`${id} with boats ${build}`);
        }),
      ),
    ),
  ),
});

const ids = (...names: ReadonlyArray<string>) => new Set(names.map((name) => PluginId.make(name)));
type Running = Effect.Success<ReturnType<typeof runPlugins<Host>>>;
/** Has these run, does something, and tells what began and ended in each step. */
const running = (
  plugins: ReadonlyArray<Plugin>,
  steps: (all: Running) => Readonly<Record<string, Effect.Effect<unknown>>>,
) =>
  Effect.gen(function* () {
    const all = yield* runPlugins({ plugins, hostOf: ({ id }) => Context.make(Host, { id }) });
    return yield* Effect.forEach(
      Object.entries(steps(all)),
      Effect.fnUntraced(function* ([step, effect]) {
        log = [];
        const answer = yield* effect;
        return [step, typeof answer === "string" ? answer : log.join(", ")] as const;
      }),
    ).pipe(Effect.map((seen) => Object.fromEntries(seen)));
  }).pipe(Effect.scoped, Effect.provideService(Logger.CurrentLoggers, new Set()));
const statesOf = ({ infos }: Running) =>
  Effect.map(SubscriptionRef.get(infos), (all) =>
    all.map(({ id, state }) => `${id} ${state._tag}${state._tag === "Waiting" ? ` on ${state.on}` : ""}`).join(", "),
  );

it.live("has a part only while nobody gives what would do the same", () =>
  Effect.gen(function* () {
    const pier = make({
      ...said,
      id: "pier",
      layer: Layer.merge(Layer.effectDiscard(alive("pier")), whileMissing(Boats, Layer.effectDiscard(alive("raft")))),
    });
    const seen = yield* running([pier, boats(1)], (all) => ({
      alone: all.want(ids("pier")),
      comes: all.want(ids("pier", "boats")),
      goes: all.want(ids("pier")),
      off: all.want(ids()),
      // It is there first, so there is never a raft.
      late: Effect.andThen(all.want(ids("boats")), all.want(ids("pier", "boats"))),
      both: all.want(ids()),
    }));
    expect(seen).toEqual({
      alone: "+pier, +raft",
      comes: "+boats 1, -raft",
      goes: "+raft, -boats 1",
      off: "-raft, -pier",
      late: "+boats 1, +pier",
      both: "-pier, -boats 1",
    });
  }),
);

it.live("starts one that uses what another gives after that, and stops it before", () =>
  Effect.gen(function* () {
    const seen = yield* running([tides, moon(1)], (all) => ({
      alone: all.want(ids("tides")),
      waits: statesOf(all),
      both: all.want(ids("tides", "moon")),
      off: all.want(ids("tides")),
    }));
    expect(seen).toEqual({
      alone: "",
      waits: "tides Waiting on moon, moon Off",
      both: "+moon 1, +tides of moon 1",
      off: "-tides of moon 1, -moon 1",
    });
  }),
);

it.live("does not start one that gives less than it says, nor what would use that", () =>
  Effect.gen(function* () {
    // As it can come of one that was built apart: here the types would not let it through.
    const hollow = { ...moon(1), layer: Layer.empty };
    const seen = yield* running([hollow, tides, harbour], (all) => ({
      start: all.want(ids("moon", "tides", "harbour")),
      states: statesOf(all),
      why: Effect.map(SubscriptionRef.get(all.infos), ([one]) =>
        one?.state._tag === "Broken" ? one.state.detail : "",
      ),
    }));
    expect(seen).toEqual({
      start: "+harbour",
      states: "moon Broken, tides Waiting on moon, harbour Running",
      why: "It says that it gives moon/Moon, and does not",
    });
  }),
);

it.live("adds a part while another plugin is there, and leaves the rest alone", () =>
  Effect.gen(function* () {
    const seen = yield* running([harbour, boats(1)], (all) => ({
      without: all.want(ids("harbour")),
      comes: all.want(ids("harbour", "boats")),
      // What it did with the boats ends while there still are any, and in a scope of its own: the harbour stays.
      goes: all.want(ids("harbour")),
      back: all.want(ids("harbour", "boats")),
      harbourGoes: all.want(ids("boats")),
    }));
    expect(seen).toEqual({
      without: "+harbour",
      comes: "+boats 1, +harbour with boats 1",
      goes: "-harbour with boats 1, -boats 1",
      back: "+boats 1, +harbour with boats 1",
      harbourGoes: "-harbour with boats 1, -harbour",
    });
  }),
);

it.live("keeps for components what another plugin gives, for as long as it does", () =>
  Effect.gen(function* () {
    let held: Given<Boats["Service"]> | undefined;
    const looking = make({
      ...said,
      id: "looking",
      layer: Layer.effectDiscard(
        Effect.map(givenBy(Boats), (given) => {
          held = given;
        }),
      ),
    });
    const seen: Array<unknown> = [];
    const look = Effect.sync(() => seen.push(held?.getState().now ?? "none"));
    yield* running([looking, boats(1)], (all) => ({
      without: Effect.andThen(all.want(ids("looking")), look),
      comes: Effect.andThen(all.want(ids("looking", "boats")), look),
      goes: Effect.andThen(all.want(ids("looking")), look),
    }));
    expect(seen).toEqual(["none", { build: 1 }, "none"]);
  }),
);

it.live("resumes a set of replacements after one of them had to wait to start", () =>
  Effect.gen(function* () {
    const next = [moon(2), boats(2)];
    let mustWait = true;
    const runner = yield* runPlugins({
      plugins: [moon(1), boats(1)],
      hostOf: ({ id }) => Context.make(Host, { id }),
      prepare: (plugin) => (plugin === next[1] && mustWait ? Effect.fail("wait") : Effect.void),
    });
    const both = ids("moon", "boats");
    yield* runner.want(both);
    const replace = runner.want(both, undefined, next);

    expect((yield* Effect.exit(replace))._tag).toBe("Failure");
    expect((yield* SubscriptionRef.get(runner.infos)).map(({ state }) => state._tag)).toEqual(["Running", "Broken"]);

    mustWait = false;
    yield* replace;
    expect(log).toEqual(["+moon 1", "+boats 1", "-boats 1", "-moon 1", "+moon 2", "+boats 2"]);
  }),
);

it.live("takes a new build in place of the old one, and starts anew only what depends on it", () =>
  Effect.gen(function* () {
    const seen = yield* running([harbour, boats(1), tides, moon(1)], (all) => ({
      all: all.want(ids("harbour", "boats", "tides", "moon")),
      boats: all.install(boats(2)),
      moon: all.install(moon(2)),
      gone: all.remove(PluginId.make("moon")),
      waits: statesOf(all),
      again: all.install(moon(3)),
    }));
    expect(seen).toMatchObject({
      boats: "-harbour with boats 1, -boats 1, +boats 2, +harbour with boats 2",
      moon: "-tides of moon 1, -moon 1, +moon 2, +tides of moon 2",
      gone: "-tides of moon 2, -moon 2",
      waits: "harbour Running, boats Running, tides Waiting on moon",
      again: "+moon 3, +tides of moon 3",
    });
  }),
);

it.live("tries one that broke again when a person or a new build gives a reason to, and not at each change", () =>
  Effect.gen(function* () {
    let isLeaking = true;
    const start = Effect.suspend(() => (isLeaking ? leaky : Effect.void));
    const seen = yield* running([harbour, boats(1, start), moon(1)], (all) => ({
      breaks: all.want(ids("harbour", "boats")),
      states: statesOf(all),
      mended: Effect.sync(() => {
        isLeaking = false;
      }),
      other: all.want(ids("harbour", "boats", "moon")),
      turned: all.want(ids("harbour", "boats", "moon"), PluginId.make("boats")),
      newBuildBreaks: all.install(boats(2, leaky)),
      offAndOn: Effect.andThen(all.install(boats(3, start)), all.want(ids("harbour"))),
    }));
    expect(seen).toEqual({
      breaks: "+harbour",
      states: "harbour Running, boats Broken, moon Off",
      mended: "",
      other: "+moon 1",
      turned: "+boats 1, +harbour with boats 1",
      newBuildBreaks: "-harbour with boats 1, -boats 1",
      offAndOn: "+boats 3, +harbour with boats 3, -harbour with boats 3, -boats 3, -moon 1",
    });
  }),
);

it.live("tries one that broke over what another had once that one stops", () =>
  Effect.gen(function* () {
    let holder = "";
    /** Only one can have the mooring. */
    const ship = (id: string) =>
      make({
        ...said,
        id,
        layer: Layer.effectDiscard(
          Effect.acquireRelease(
            Effect.suspend(() => {
              if (holder !== "") {
                return Effect.die(new Error(`${holder} is moored there`));
              }
              holder = id;
              return Effect.void;
            }),
            () =>
              Effect.sync(() => {
                holder = "";
              }),
          ).pipe(Effect.andThen(alive(id))),
        ),
      });
    const seen = yield* running([ship("ark"), ship("raft")], (all) => ({
      both: all.want(ids("ark", "raft")),
      states: statesOf(all),
      leaves: all.want(ids("raft")),
      after: statesOf(all),
    }));
    expect(seen).toEqual({
      both: "+ark",
      states: "ark Running, raft Broken",
      leaves: "-ark, +raft",
      after: "ark Off, raft Running",
    });
  }),
);

it.live("says how plugins are only when that is different", () =>
  Effect.gen(function* () {
    const told = yield* Effect.gen(function* () {
      const all = yield* runPlugins({ plugins: [harbour, moon(1)], hostOf: ({ id }) => Context.make(Host, { id }) });
      const isListening = yield* Latch.make();
      const listening = yield* SubscriptionRef.changes(all.infos).pipe(
        Stream.tap(() => isListening.open),
        Stream.map((infos) => infos.map(({ id, state }) => `${id} ${state._tag}`).join(", ")),
        Stream.take(3),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* isListening.await;
      yield* all.want(ids("harbour"));
      yield* all.want(ids("harbour"));
      yield* all.want(ids("harbour", "moon"));
      return yield* Fiber.join(listening);
    }).pipe(Effect.scoped);
    expect(told).toEqual(["harbour Off, moon Off", "harbour Running, moon Off", "harbour Running, moon Running"]);
  }),
);

it.live("lets a plugin give only what is called by its own ID", () =>
  Effect.gen(function* () {
    const posing = make({ ...said, id: "posing", gives: [Moon], layer: Layer.succeed(Moon, { build: 0 }) });
    const seen = yield* running([posing], (all) => ({ on: all.want(ids("posing")), states: statesOf(all) }));
    expect(seen).toEqual({ on: "", states: "posing Broken" });
  }),
);

it("does not compile without what a layer needs, or gives", () => {
  const needing: Layer.Layer<never, never, Moon | Scope.Scope> = Layer.effectDiscard(Effect.asVoid(Moon));
  // @ts-expect-error -- it uses the moon, and does not say so
  make({ ...said, id: "silent", layer: needing }); // oxlint-disable-line effecttsgo/missing-layer-context -- that is the point
  // @ts-expect-error -- it says that it gives the moon, and does not
  make({ ...said, id: "boasting", gives: [Moon], layer: Layer.empty });
  expect(log).toEqual([]);
});
