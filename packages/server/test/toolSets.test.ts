// @module-tag database
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { PluginId } from "@loft/domain/Plugin";
import { onlyIn } from "@loft/domain/Zones";
import { modern } from "@loft/mcp/testing/servers";
import { makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { makeThreadServers } from "../src/agent/threadServers.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { makeMcpKeeper } from "../src/mcp/keeper.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { promptOf } from "../src/mcp/offer.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { startOutside, zoned } from "./support/kits/mcpServer.ts";
import { gardenPlugin, zooPlugin } from "./support/kits/pluginsForTests.ts";
import { ask } from "./support/tools.ts";
import { EVERYTHING, ofSet, projectSays } from "./support/policies.ts";

const plugins = [zooPlugin, gardenPlugin];

const stateOf = Effect.fnUntraced(function* (id: string) {
  const infos = Option.getOrElse(yield* Stream.runHead((yield* Plugins).infos), () => []);
  return infos.find((one) => one.id === id)?.state;
});
const turn = (id: string, isOn: boolean) =>
  Effect.flatMap(Plugins, (all) => Effect.orDie(all.turn(PluginId.make(id), isOn)));

layer(LoftThatStops({ plugins }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("calls the tools of a plugin by the sets that it names, for agents and for rules", () =>
    onServer(
      Effect.gen(function* () {
        const { project, started } = yield* zoned(...EVERYTHING);
        const all = [
          yield* ask(started.id, "animals__feed"),
          yield* ask(started.id, "animals__count"),
          yield* ask(started.id, "plants__water"),
          yield* ask(started.id, "zoo__water"),
        ];
        const { parts } = yield* (yield* Contexts).thread(started.id);
        yield* projectSays(project.id, ...EVERYTHING, ofSet("plants", "never"));
        const seen = {
          all,
          tools: parts.flatMap(({ place, source, title }) =>
            place === "tools" && source.name === "Zoo" ? [title] : [],
          ),
          denied: yield* ask(started.id, "plants__water"),
          still: yield* ask(started.id, "animals__feed"),
        };
        expect(seen.all.slice(0, 3)).toEqual(["this is animals/feed", "this is animals/count", "this is plants/water"]);
        expect(seen.all[3]).toContain("not available");
        // Each part of a set is shown.
        expect(seen.tools).toEqual(["1 tool", "1 tool", "1 tool"]);
        expect(seen.denied).toContain("tool.call on plants/water");
        expect(seen.still).toBe("this is animals/feed");
      }),
    ),
  );

  it.effect("does not start a plugin whose tools would be called as those of another one", () =>
    Effect.gen(function* () {
      const seen = yield* onServer(
        Effect.gen(function* () {
          const both = yield* stateOf("garden");
          yield* turn("zoo", false);
          // Whatever wants to run now may.
          yield* turn("garden", true);
          const alone = yield* stateOf("garden");
          yield* turn("zoo", true);
          const late = yield* stateOf("zoo");
          return { both, alone, late };
        }),
      );
      expect(seen.both).toEqual({ _tag: "Broken", detail: "The plugin “Zoo” has tools called plants already" });
      expect(seen.alone).toEqual({ _tag: "Running" });
      expect(seen.late).toEqual({ _tag: "Broken", detail: "The plugin “Garden” has tools called plants already" });
      yield* restart({ plugins });
    }),
  );

  it.effect("lets no MCP server have the name of a plugin's tools, and says so of one that had it before", () =>
    onServer(
      Effect.gen(function* () {
        const workshop = makeWorkshop();
        workshop.tools.push({ name: "invented" });
        const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
        const name = McpServerName.make("animals");
        const seen = yield* Effect.gen(function* () {
          const keeper = yield* makeMcpKeeper();
          const { zoneId, started } = yield* zoned(...EVERYTHING);
          const create = keeper.create({
            name,
            at: atAddress(url, true),
            signIn: { _tag: "None" },
            zones: onlyIn(zoneId),
            level: "on",
          });
          const refused = yield* Effect.flip(create);
          yield* turn("garden", false);
          yield* turn("zoo", false);
          yield* create;
          const before = {
            problem: (yield* keeper.status(name)).problem,
            answer: yield* ask(started.id, "animals__invented"),
          };
          yield* turn("zoo", true);
          const { offer } = yield* makeThreadServers(started);
          return {
            refused,
            before,
            after: (yield* keeper.status(name)).problem,
            offered: yield* offer,
            of: {
              plugin: yield* ask(started.id, "animals__feed"),
              server: yield* ask(started.id, "animals__invented"),
            },
          };
        }).pipe(Effect.scoped);
        expect(seen.refused).toMatchObject({
          reason: { _tag: "NameTaken" },
          detail: "The plugin “Zoo” has tools called animals. Give the server another name",
        });
        expect(seen.before).toEqual({ problem: null, answer: "called invented" });
        expect(seen.after).toMatchObject({ kind: "Name", text: expect.stringContaining("add it under another name") });
        expect(seen.offered.toolsets).toEqual([]);
        expect(promptOf(seen.offered.parts)).toContain(
          "`animals` is missing: The plugin “Zoo” has tools called animals too",
        );
        expect(seen.of.plugin).toBe("this is animals/feed");
        expect(seen.of.server).toContain("not available");
      }),
    ),
  );

  it.effect("lets no server have the name of Loft itself, and gives agents nothing of one that has it", () =>
    onServer(
      Effect.gen(function* () {
        const workshop = makeWorkshop();
        workshop.tools.push({ name: "search_threads" });
        const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
        const name = McpServerName.make("loft");
        const seen = yield* Effect.gen(function* () {
          const keeper = yield* makeMcpKeeper();
          const { zoneId, started } = yield* zoned(...EVERYTHING);
          const server = { name, at: atAddress(url, true), signIn: { _tag: "None" } as const, zones: onlyIn(zoneId) };
          const refused = yield* Effect.flip(keeper.create({ ...server, level: "on" }));
          // From before.
          yield* (yield* McpRegistry).create({ ...server, title: server.name }, { level: "on" });
          const { offer } = yield* makeThreadServers(started);
          const { toolsets } = yield* offer;
          const { problem } = yield* keeper.status(name);
          yield* (yield* McpRegistry).remove(name);
          return { refused, toolsets, problem };
        }).pipe(Effect.scoped);
        expect(seen.refused).toMatchObject({
          reason: { _tag: "NameTaken" },
          detail: expect.stringContaining("another name"),
        });
        expect(seen.toolsets).toEqual([]);
        expect(seen.problem).toMatchObject({
          kind: "Name",
          text: expect.stringContaining("add it under another name"),
        });
      }),
    ),
  );
});
