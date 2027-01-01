// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { InstanceRef } from "@loft/domain/Equipment";
import { PluginId } from "@loft/domain/Plugin";
import type { Settings } from "@loft/domain/Settings";
import { SkillName } from "@loft/domain/Skill";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern } from "@loft/mcp/testing/servers";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment as EquipmentOpening } from "@loft/plugin/server/Equipment";
import type { PluginInstance } from "@loft/plugin/server/Equipment";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Skills } from "../src/skills/Skills.ts";
import { Threads } from "../src/threads/Threads.ts";
import { added, startOutside } from "./support/kits/mcpServer.ts";
import { makeGateway, startWith } from "./support/kits/modelKit.ts";
import { environment, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";

/** Accounts on a radio, by the names that they were given. */
const radios: Array<PluginInstance> = [];
const RADIO = PluginId.make("radio");
const radioPlugin = ServerPlugin.make({
  id: RADIO,
  name: "Radio",
  description: "Plays.",
  layer: Layer.merge(
    EquipmentOpening.addMade(
      Effect.succeed({
        list: Effect.sync(() => [...radios]),
        rename: (row: string, name: string) =>
          Effect.sync(() => {
            const at = radios.findIndex((one) => one.row === row);
            const [before] = radios.splice(at, 1);
            if (before !== undefined) {
              radios.push({ ...before, name });
            }
          }),
      }),
    ),
    Tools.addMade(
      Effect.gen(function* () {
        const { here } = yield* EquipmentOpening;
        return {
          instructions: "Play with `radio__play`.",
          tools: [
            PluginTool.make({
              name: "play",
              category: "read",
              description: "Plays on a radio.",
              input: Schema.Struct({}),
              run: () =>
                Effect.gen(function* () {
                  const { projectId, threadId } = yield* Caller;
                  const all = yield* here(projectId, threadId);
                  return `on ${all.map(({ name }) => name).join(", then ")}`;
                }),
            }),
          ],
        };
      }),
    ),
  ),
});

const tracker = await forFile(startOutside(() => modern(() => makeTracker()).serve));

let made = 0;
const radio = Effect.fnUntraced(function* (
  name: string,
  zoneIds: ReadonlyArray<ZoneId>,
  problem: string | null = null,
) {
  made += 1;
  const credential = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `radio-${made}`,
    description: "",
    zones: onlyIn(...zoneIds),
    value: { _tag: "Secret", value: "secret" },
  });
  radios.push({ kind: RADIO, kindName: "Radio", name, about: "music", credential, problem, row: `row-${made}` });
  return InstanceRef.make(`radio/${name}`);
});
const server = (zoneIds: ReadonlyArray<ZoneId>) =>
  Effect.gen(function* () {
    const { name } = yield* added(tracker.url, zoneIds);
    // As a server is that nobody spoke of.
    const catalog = yield* Catalog;
    const { equipment = {}, ...settings } = yield* catalog.settings;
    yield* saveSettings({
      ...settings,
      equipment: Object.fromEntries(Object.entries(equipment).filter(([ref]) => ref !== `mcp/${name}`)),
    });
    return name;
  });

const projectIn = Effect.fnUntraced(function* (zoneId: ZoneId, settings: Settings = {}) {
  made += 1;
  return yield* (yield* Projects).make({ parentId: null, zoneId, name: `project ${made}`, settings });
});
const equip = (what: string, why = "To see") => call("equip", { what, why });
const textOf = (items: ReadonlyArray<Thread.Item>) => resultOf(items)?.text ?? "";
/** Of a thread, or without its ID of its project alone. */
const standings = Effect.fnUntraced(function* ({
  projectId,
  id,
}: Pick<Thread.Thread, "projectId"> & Partial<Pick<Thread.Thread, "id">>) {
  return Object.fromEntries(
    (yield* (yield* Equipment).of(projectId, id)).map(({ instance, standing }) => [instance.ref, standing]),
  );
});

layer(LoftTest({ plugins: [radioPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("can turn a plugin off for agents even where they have its equipment", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugins;
      const catalog = yield* Catalog;
      const projects = yield* Projects;
      const { id: zoneId } = yield* zone;
      const ref = yield* radio("deck", [zoneId]);
      const parent = yield* projectIn(zoneId, { equipment: { [ref]: "on" } });
      const child = yield* projects.make({ parentId: parent.id, name: "Deck", settings: {} });
      const one = yield* thread([], child.id);
      const available = Effect.map(plugins.offers(one), (all) => all.some(({ plugin }) => plugin === RADIO));
      const infos = yield* Stream.runHead(plugins.infos).pipe(Effect.flatMap(Effect.fromOption));
      expect(infos.find(({ id }) => id === RADIO)?.isByPlace).toBe(true);
      expect(yield* available).toBe(true);

      yield* catalog.updateZone(zoneId, { settings: { plugins: { radio: false } } });
      expect(yield* available).toBe(false);
      yield* projects.configure(parent.id, { plugins: { radio: true } });
      expect(yield* available).toBe(true);
      yield* projects.configure(child.id, { plugins: { radio: false } });
      expect(yield* available).toBe(false);
      yield* projects.configure(child.id, { plugins: { radio: null } });
      expect(yield* available).toBe(true);
    }),
  );

  it.effect("leaves a plugin's equipment out of the instructions and equip while agents go without it", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const project = yield* projectIn(zoneId, { plugins: { radio: false } });
      const saved = yield* radio("desk", [zoneId]);

      // Like a GitHub account from Coding, the kind need not name the plugin. Nor does its settings page.
      radios.push({
        kind: PluginId.make("station"),
        kindName: "Station",
        name: "coast",
        about: "shipping forecast",
        credential: null,
        zones: onlyIn(zoneId),
        problem: null,
        row: "coast",
        page: PluginId.make("stations"),
      });
      const ref = "station/coast";

      const { model, lastPrompt } = yield* makeGateway;
      const place = { parentId: project.id, environmentIds: [] };
      yield* startWith(model, "hello", place);
      const off = yield* lastPrompt;

      const { id, projectId } = yield* thread([], project.id);
      yield* (yield* Equipment).bring(projectId, saved, "person", id);
      const unavailable = textOf(yield* say(id, call("radio__play", {})));
      const present = textOf(yield* say(id, equip(saved)));
      const demand = textOf(yield* say(id, equip(ref)));
      const read = call("read_mention", { link: `loft:equipment/${saved}` });
      expect(textOf(yield* say(id, read))).toContain("It is gone");

      yield* (yield* Projects).configure(project.id, { plugins: { radio: true } });
      yield* startWith(model, "hello", place);
      const on = yield* lastPrompt;
      const restored = textOf(yield* say(id, call("radio__play", {})));

      expect(off).not.toContain(ref);
      expect(unavailable).toContain("not available");
      expect(present).toContain(`There is no "${saved}"`);
      expect(demand).toContain(`There is no "${ref}"`);
      expect(on).toContain(ref);
      expect(restored).toBe("on desk");
      expect(textOf(yield* say(id, read))).toContain("It is here");
      expect(textOf(yield* say(id, equip(ref)))).toContain("Play with `radio__play`.");
    }),
  );

  it.effect("has an agent take what is on demand, and use its tools in the same turn", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const project = yield* projectIn(zoneId, {});
      const name = yield* server([zoneId]);
      const ref = yield* radio("kitchen", [zoneId]);
      const { id, projectId } = yield* thread([], project.id);
      const before = [
        textOf(yield* say(id, call(`${name}__add`, { a: 1, b: 2 }))),
        textOf(yield* say(id, call("radio__play", {}))),
      ];
      const servers = yield* say(id, `${equip(`mcp/${name}`)}\nthen ${call(`${name}__add`, { a: 1, b: 2 })}`);
      const plugins = yield* say(id, `${equip(ref)}\nthen ${call("radio__play", {})}`);
      const results = [...servers, ...plugins].flatMap(({ content }) =>
        content._tag === "ToolResult" ? [content.text] : [],
      );
      const seen = { before, results, name, standings: yield* standings({ id, projectId }), ref };
      expect(seen.before.every((text) => text.includes("not available"))).toBe(true);
      expect(seen.results[0]).toContain(`\`${seen.name}\` ("Issue Tracker"): 6 tools.`);
      expect(seen.results[1]).toBe("3");
      expect(seen.results[2]).toContain("Play with `radio__play`.");
      expect(seen.results[3]).toBe("on kitchen");
      expect(seen.standings).toMatchObject({ [`mcp/${seen.name}`]: "here", [seen.ref]: "here" });
    }),
  );

  it.effect("keeps the instructions as they are when something comes in, and tells the agent with the message", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const project = yield* projectIn(zoneId);
      const ref = yield* radio("garden", [zoneId]);
      const name = SkillName.make("weeding");
      yield* (yield* Skills).write({ name, description: "Use for weeds.", instructions: "Pull them." });
      const { model, lastPrompt, lastMessage } = yield* makeGateway;
      const { id, projectId } = yield* startWith(model, "hello", { parentId: project.id, environmentIds: [] });
      const first = yield* lastPrompt;
      const equipment = yield* Equipment;
      // What a message names is brought in by it.
      yield* say(id, "Pull [$weeding](loft:skill/weeding) now, with [@garden](loft:equipment/radio/garden)");
      const second = { prompt: yield* lastPrompt, message: yield* lastMessage };
      yield* say(id, "Go on");
      const later = yield* lastPrompt;
      yield* equipment.sendAway(projectId, ref, id);
      yield* say(id, "And now?");
      const third = { prompt: yield* lastPrompt, message: yield* lastMessage };
      yield* say(id, "Bye");
      const seen = { first, second, later, third, last: yield* lastMessage, ref };
      expect(seen.first).toContain(`- \`${seen.ref}\`: Radio, music`);
      expect(seen.first).toContain("- `skill/weeding`: Skill, Use for weeds.");
      expect(seen.second.prompt).toBe(seen.first);
      expect(seen.later).toBe(seen.first);
      expect(seen.second.message).toContain("Play with `radio__play`.");
      // The skill came whole with the call of it.
      expect(seen.second.message).toContain("Pull them.");
      expect(seen.second.message).not.toContain("The skill weeding is here");
      expect(seen.third.message).toContain(`Not here any more: ${seen.ref}.`);
      expect(seen.last).not.toContain("<equipment>");
    }),
  );

  it.effect("goes on under a new name, and forgets one that is deleted", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const [ref, taken] = [yield* radio("old", [zoneId]), yield* radio("taken", [zoneId])];
      const env = yield* environment(zoneId);
      const project = yield* projectIn(zoneId, {
        equipment: { [ref]: "off", [`env/${env.name}`]: "on" },
        mains: { radio: ref, env: InstanceRef.make(`env/${env.name}`) },
      });
      const { projectId } = yield* thread([], project.id);
      const equipment = yield* Equipment;
      yield* equipment.bring(projectId, ref, "person");
      const settings = Effect.map((yield* Projects).get(project.id), (found) => found.settings);
      const clash = yield* Effect.flip(equipment.rename(ref, "taken"));
      const next = yield* equipment.rename(ref, "new");
      yield* catalog.updateEnvironment(env.id, { ...env, name: `${env.name}-new` });
      const renamed = { settings: yield* settings, here: (yield* standings({ projectId }))[next] };
      yield* catalog.removeEnvironment(env.id);
      const name = yield* server([zoneId]);
      yield* equipment.say(project.id, InstanceRef.make(`mcp/${name}`), "on");
      yield* (yield* McpRegistry).remove(name);
      const seen = { clash: clash._tag, taken, renamed, env: env.name, left: yield* settings };
      expect(seen.clash).toBe("Rejected");
      expect(seen.renamed).toEqual({
        settings: {
          equipment: { "radio/new": "off", [`env/${seen.env}-new`]: "on" },
          mains: { radio: "radio/new", env: `env/${seen.env}-new` },
        },
        here: "here",
      });
      expect(seen.left).toEqual({ equipment: { "radio/new": "off" }, mains: { radio: "radio/new" } });
    }),
  );

  it.effect("shares what is here with subagents and forks", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const ref = yield* radio("shared", [zoneId]);
      const project = yield* projectIn(zoneId);
      const { id } = yield* thread([], project.id);
      const threads = yield* Threads;
      yield* start(id, `& ${equip(ref)}`);
      yield* quiet(id, 1);
      const mine = textOf(yield* say(id, call("radio__play", {})));
      const fork = yield* threads.fork(id);
      const seen = [mine, textOf(yield* say(fork.id, call("radio__play", {})))];
      expect(seen).toEqual(["on shared", "on shared"]);
    }),
  );

  it.effect("goes on with the other environments where one is broken", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { id: zoneId } = yield* zone;
      const [good, bad] = [yield* environment(zoneId), yield* environment(zoneId)];
      const here = yield* thread([good, bad]);
      yield* sql`UPDATE environments SET target = '{"_tag":"Elsewhere"}' WHERE id = ${bad.id}`;
      const text = textOf(yield* say(here.id, call("bash", { at: good.name, command: "echo works" })));
      const listed = (yield* (yield* Catalog).environments).map(({ id }) => id);
      yield* sql`DELETE FROM project_environments WHERE environment_id = ${bad.id}`;
      yield* sql`DELETE FROM environments WHERE id = ${bad.id}`;
      const seen = { good: good.id, bad: bad.id, text, listed };
      expect(seen.text).toContain("works");
      expect(seen.listed).toContain(seen.good);
      expect(seen.listed).not.toContain(seen.bad);
    }),
  );
});
