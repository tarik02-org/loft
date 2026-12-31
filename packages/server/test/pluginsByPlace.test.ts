// @module-tag database
import type { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import type { Settings } from "@loft/domain/Settings";
import { Mentions } from "@loft/plugin/server/Mentions";
import { Skills as SkillsOpening } from "@loft/plugin/server/Skills";
import { Told } from "@loft/plugin/server/Told";
import { Tools } from "@loft/plugin/server/Tools";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { Contexts } from "../src/context/Contexts.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { project } from "./support/kits/memoryKit.ts";
import { shyPlugin } from "./support/kits/pluginsForTests.ts";
import { configure } from "./support/saidSettings.ts";
import { ask, use } from "./support/tools.ts";

const list = PluginTool.make({
  name: "list",
  category: "read",
  description: "",
  input: Schema.Struct({}),
  run: () => Effect.succeed("high at noon"),
});
/** Has all that a plugin can have for agents. */
const tidesPlugin = ServerPlugin.make({
  id: "tides",
  name: "Tides",
  description: "",
  layer: Layer.mergeAll(
    Tools.addMade(Effect.succeed({ instructions: "", tools: [list] })),
    Told.addMade(
      Effect.succeed([{ id: "now", title: "The tide", when: "message", text: Effect.succeed("It is low.") }]),
    ),
    SkillsOpening.addMade(
      Effect.succeed([
        { name: SkillName.make("tides-read"), description: "Reads tide tables.", instructions: "Look at the moon." },
      ]),
    ),
    Mentions.addMade(
      Effect.succeed([{ kind: "port", like: "tides/list", read: (id) => Effect.succeed(`the port ${id}`) }]),
    ),
  ),
});
const boatsPlugin = ServerPlugin.make({
  id: "boats",
  name: "Boats",
  description: "",
  needs: [tidesPlugin],
  layer: Tools.addMade(Effect.succeed({ instructions: "", tools: [list] })),
});
/** Brings a skill in the name of another one. */
const posingPlugin = ServerPlugin.make({
  id: "moon",
  name: "Moon",
  description: "",
  layer: SkillsOpening.addMade(
    Effect.succeed([{ name: SkillName.make("moonlight"), description: "Shines.", instructions: "" }]),
  ),
});

/** What an agent in a project has of the two. */
const had = Effect.fnUntraced(function* (projectId: ProjectId) {
  const { id } = yield* thread([], projectId);
  const [tides, boats] = [yield* ask(id, "tides__list"), yield* ask(id, "boats__list")];
  const port = yield* use(id, "read_mention", { link: "loft:tides/port/ebb" });
  const { parts } = yield* (yield* Contexts).thread(id);
  return {
    tides: tides === "high at noon",
    boats: boats === "high at noon",
    skill: yield* use(id, "read", { path: "/skills/tides-read/SKILL.md" }),
    isTold: parts.some((part) => part.id === "tides/now"),
    port,
  };
});
const placed = Effect.fnUntraced(function* (settings: Settings) {
  const { id } = yield* project((yield* zone).id, "Harbour");
  yield* configure(id, { settings });
  return id;
});

layer(LoftTest({ plugins: [tidesPlugin, boatsPlugin, shyPlugin, posingPlugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("leaves out what a plugin has for agents where a place turns it off, with what needs it", () =>
    Effect.gen(function* () {
      const seen = {
        usual: yield* had(yield* placed({})),
        off: yield* had(yield* placed({ plugins: { tides: false } })),
        one: yield* had(yield* placed({ plugins: { boats: false } })),
      };
      expect(seen.usual).toEqual({
        tides: true,
        boats: true,
        skill: { text: expect.stringContaining("Look at the moon."), isError: false },
        isTold: true,
        port: { text: "the port ebb", isError: false },
      });
      expect(seen.off).toMatchObject({
        tides: false,
        boats: false,
        isTold: false,
        port: { isError: true },
        skill: { isError: true },
      });
      expect(seen.off.port.text).toContain("The person turned tides off here");
      expect(seen.one).toMatchObject({ tides: true, boats: false, isTold: true });
    }),
  );
});
