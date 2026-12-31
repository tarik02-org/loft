import { CallId } from "@loft/domain/CallId";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Skills } from "@loft/plugin/server/Skills";
import { Told } from "@loft/plugin/server/Told";
import { Tools } from "@loft/plugin/server/Tools";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { calledAs } from "../src/plugins/Plugins.ts";
import type { Plugins } from "../src/plugins/Plugins.ts";
import { makePluginsHere } from "./support/kits/pluginsHere.ts";
import {
  blindPlugin,
  brokenPlugin,
  posingPlugin,
  readingPlugin,
  shyPlugin,
  strangePlugin,
} from "./support/kits/pluginsForTests.ts";

const projectId = ProjectId.make("a-project");
const thread = { id: ThreadId.make("a-thread"), projectId };
const caller = Caller.of({ threadId: thread.id, projectId, isSubagent: false });

interface Tooled {
  readonly needs?: ReadonlyArray<ServerPlugin.ServerPlugin>;
  /** What its tool is called for people, and what it does. */
  readonly knownAs?: string;
  readonly run?: Effect.Effect<string>;
  readonly areNamedPlainly?: boolean;
}
/** A plugin with one tool, `<id>/ring`. */
const tooled = (
  id: string,
  { needs = [], knownAs, run = Effect.succeed("ding"), areNamedPlainly = false }: Tooled = {},
) =>
  ServerPlugin.make({
    id,
    name: id,
    description: "",
    needs,
    layer: Tools.addMade(
      Effect.succeed({
        instructions: "",
        areNamedPlainly,
        tools: [
          PluginTool.make({
            name: "ring",
            ...(knownAs === undefined ? {} : { knownAs }),
            category: "read",
            description: "",
            input: Schema.Struct({}),
            run: () => run,
          }),
        ],
      }),
    ),
  });

/** A plugin that brings a skill. */
const bringing = (id: string, name: string) =>
  ServerPlugin.make({
    id,
    name: id,
    description: "",
    layer: Skills.addMade(Effect.succeed([{ name: SkillName.make(name), description: "Shines.", instructions: "" }])),
  });

const statesIn = (infos: ReadonlyArray<PluginInfo>) => Object.fromEntries(infos.map(({ id, state }) => [id, state]));
/** What agents of the project call the tools of plugins. */
const toolsIn = (plugins: Plugins["Service"]) =>
  Effect.map(plugins.offers(thread), (all) =>
    all.flatMap((offer) => offer.tools.map((tool) => calledAs(offer, tool))).toSorted(),
  );
/** What calls the one tool of a plugin, as an agent does that was offered it. */
const ring = Effect.fnUntraced(function* (plugins: Plugins["Service"], id: string) {
  const offer = (yield* plugins.offers(thread)).find(({ plugin }) => plugin === PluginId.make(id));
  const tool = yield* Effect.orDie(Effect.fromNullishOr(offer?.tools[0]));
  const call = { callId: CallId.make("call"), inScript: false, output: () => undefined, resumes: () => false };
  const answer = Effect.result(tool.run({}, call)).pipe(
    Effect.provideService(Caller, caller),
    Effect.map((came) => (Result.isSuccess(came) ? came.success : came.failure.message)),
  );
  return { answer };
});

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("starts plugins each on its own, and says why one does not run", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const base = tooled("base");
      const { infos } = yield* start([
        tooled("above", { needs: [base] }),
        base,
        brokenPlugin,
        tooled("onbroken", { needs: [brokenPlugin] }),
        shyPlugin,
        strangePlugin,
        blindPlugin,
        posingPlugin,
        readingPlugin,
      ]);
      expect(statesIn(yield* infos)).toMatchObject({
        base: { _tag: "Running" },
        above: { _tag: "Running" },
        broken: { _tag: "Broken", detail: "no luck" },
        onbroken: { _tag: "Waiting", on: "broken" },
        shy: { _tag: "Off" },
        // What it makes could not be known for its own while it is off.
        strange: { _tag: "Broken", detail: expect.stringContaining("does not begin with strange") },
        // Whether somebody may read it would be asked of rules about nothing.
        blind: { _tag: "Broken", detail: expect.stringContaining("blind/look") },
        // Its sessions would stay when its data is deleted, and it would be asked in the place of the other.
        posing: { _tag: "Broken", detail: expect.stringContaining("The ID pi of an engine is not posing") },
        reading: { _tag: "Broken", detail: expect.stringContaining("does not begin with reading") },
      });
    }),
  );

  it.effect("has a tool called as people know it, which no other tool is", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const bells = tooled("bells", { knownAs: "ring_bell" });
      const plain = tooled("plain", { needs: [bells], areNamedPlainly: true });
      const { plugins, infos } = yield* start([
        bells,
        tooled("second", { needs: [bells], knownAs: "ring_bell" }),
        tooled("own", { needs: [bells], knownAs: "bash" }),
        tooled("odd", { needs: [bells], knownAs: "ring__bell" }),
        plain,
        tooled("third", { needs: [plain], knownAs: "plain_ring" }),
        tooled("usual"),
      ]);
      expect(statesIn(yield* infos)).toMatchObject({
        bells: { _tag: "Running" },
        second: { _tag: "Broken", detail: "bells has a tool called ring_bell already" },
        own: { _tag: "Broken", detail: "Loft has a tool called bash itself" },
        odd: { _tag: "Broken", detail: "ring__bell is no name for a tool" },
        plain: { _tag: "Running" },
        third: { _tag: "Broken", detail: "plain has a tool called plain_ring already" },
      });
      expect(yield* toolsIn(plugins)).toEqual(["plain_ring", "ring_bell", "usual__ring"]);
    }),
  );

  it.effect("keeps what a person has turned on or off, also of one that is off at first", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const all = [shyPlugin, tooled("bells")];
      const seen: Array<unknown> = [];
      for (const isShyOn of [true, false]) {
        const { plugins, stop } = yield* start(all);
        yield* plugins.turn(PluginId.make("shy"), isShyOn);
        yield* plugins.turn(PluginId.make("bells"), !isShyOn);
        yield* stop;
        const next = yield* start(all);
        const { shy, bells } = statesIn(yield* next.infos);
        seen.push([shy?._tag, bells?._tag]);
        yield* next.stop;
      }
      expect(seen).toEqual([
        ["Running", "Off"],
        ["Off", "Running"],
      ]);
    }),
  );

  it.effect("takes away what a plugin added when it is turned off, with those that need it", () =>
    Effect.gen(function* () {
      const { start, skills } = yield* makePluginsHere;
      const base = tooled("base");
      const { plugins, infos } = yield* start([
        base,
        tooled("above", { needs: [base] }),
        bringing("tides", "tides-read"),
        // Brings a skill in the name of another one.
        bringing("moon", "moonlight"),
      ]);
      const now = Effect.all([toolsIn(plugins), skills]);
      const on = yield* now;
      yield* plugins.turn(PluginId.make("base"), false);
      yield* plugins.turn(PluginId.make("tides"), false);
      const off = [yield* now, statesIn(yield* infos)];
      yield* plugins.turn(PluginId.make("base"), true);
      yield* plugins.turn(PluginId.make("tides"), true);
      expect(on).toEqual([["above__ring", "base__ring"], ["tides-read"]]);
      expect(off).toEqual([
        [[], []],
        expect.objectContaining({
          base: { _tag: "Off" },
          above: { _tag: "Waiting", on: "base" },
          moon: { _tag: "Broken", detail: "The name moonlight of a skill does not begin with moon" },
        }),
      ]);
      expect(yield* now).toEqual(on);
    }),
  );

  it.effect("lets a call of a tool end before the plugin is turned off, says so, and begins no other", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const [begun, end] = [Latch.makeUnsafe(), Latch.makeUnsafe()];
      const run = begun.open.pipe(Effect.andThen(end.await), Effect.as("all done"));
      const { plugins, info } = yield* start([tooled("slow", { run })]);
      const [busy, late] = [yield* ring(plugins, "slow"), yield* ring(plugins, "slow")];
      const going = yield* Effect.forkChild(busy.answer);
      yield* begun.await;
      const turning = yield* Effect.forkChild(plugins.turn(PluginId.make("slow"), false));
      const waiting = yield* info("slow").pipe(waitUntil("what it waits for", (one) => one?.stopsAfter !== undefined));
      const refused = yield* late.answer;
      yield* end.open;
      yield* Fiber.join(turning);
      expect(waiting).toMatchObject({ state: { _tag: "Running" }, stopsAfter: ["slow/ring"] });
      expect(refused).toContain("slow is being turned off");
      expect(yield* Fiber.join(going)).toBe("all done");
      const off = yield* info("slow");
      expect(off?.state).toEqual({ _tag: "Off" });
      expect(off?.stopsAfter).toBeUndefined();
    }),
  );

  it.effect("has agents have a plugin by the narrowest place that says something of it, and of what it needs", () =>
    Effect.gen(function* () {
      const { start, say } = yield* makePluginsHere;
      const tides = ServerPlugin.make({
        id: "tides",
        name: "Tides",
        description: "",
        layer: Told.addMade(
          Effect.succeed([{ id: "now", title: "The tide", when: "message", text: Effect.succeed("It is low.") }]),
        ),
      });
      const { plugins, infos } = yield* start([tides, tooled("boats", { needs: [tides] }), shyPlugin]);
      const has = Effect.gen(function* () {
        const told = yield* plugins.contexts(projectId);
        return [...told.map(({ id }) => id), ...(yield* toolsIn(plugins))];
      });
      const usual = yield* has;
      yield* say({ plugins: { boats: false } }, projectId);
      const one = yield* has;
      yield* say({ plugins: { tides: false } }, projectId);
      const none = yield* has;
      yield* say({ plugins: { tides: false } });
      yield* say({}, projectId);
      const everywhere = yield* has;
      yield* say({ plugins: { tides: true } }, projectId);
      expect(usual).toEqual(["now", "boats__ring"]);
      expect([one, none, everywhere]).toEqual([["now"], [], []]);
      expect(yield* has).toEqual(usual);
      const isByPlace = Object.fromEntries((yield* infos).map(({ id, isByPlace: is }) => [id, is]));
      expect(isByPlace).toMatchObject({ tides: true, boats: true, shy: false });
    }),
  );
});
