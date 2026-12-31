// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { InstanceRef } from "@loft/domain/Equipment";
import { PluginId } from "@loft/domain/Plugin";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import type { Thread } from "@loft/domain/Thread";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { onlyIn } from "@loft/domain/Zones";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern } from "@loft/mcp/testing/servers";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment as EquipmentOpening } from "@loft/plugin/server/Equipment";
import type { PluginInstance } from "@loft/plugin/server/Equipment";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { TurnedOff } from "../src/equipment/TurnedOff.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { McpServers } from "../src/mcp/McpServers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeEventTracker } from "./support/fakes/mcpTracker.ts";
import { forFile } from "./support/forFile.ts";
import { added, answer, asked, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { EVERYTHING, ofTools } from "./support/policies.ts";
import { environment, quiet, say, start, thread as threadIn, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

// Whatever a connection is of, it is turned off by its row in the settings: here an account of a plugin and an MCP server.

const RADIO = PluginId.make("radio");
const radios: Array<PluginInstance> = [];
const radioPlugin = ServerPlugin.make({
  id: RADIO,
  name: "Radio",
  description: "Plays.",
  layer: Layer.merge(
    EquipmentOpening.addMade(Effect.succeed({ list: Effect.sync(() => [...radios]) })),
    Tools.addMade(
      Effect.map(EquipmentOpening, ({ here, reachable, within }) => ({
        instructions: "",
        tools: [
          PluginTool.make({
            name: "play",
            category: "read",
            description: "Plays on a radio.",
            input: Schema.Struct({}),
            run: () =>
              Effect.gen(function* () {
                const { projectId, threadId } = yield* Caller;
                const all = [
                  yield* here(projectId, threadId),
                  yield* reachable(projectId, threadId),
                  yield* within(projectId),
                ];
                return all.map((some) => some.map(({ name }) => name).join("+")).join(" ");
              }),
          }),
        ],
      })),
    ),
  ),
});

const tracker = await forFile(startOutside(() => modern(() => makeTracker()).serve));
const events = await forFile(makeEventTracker());

const turn = (page: string, row: string, isOff: boolean) =>
  Effect.flatMap(TurnedOff, ({ set }) => set({ page: PluginId.make(page), row }, isOff));
const ask = (id: Thread["id"], name: string, input: Record<string, unknown> = {}) =>
  Effect.map(say(id, call(name, input)), (items) => resultOf(items)?.text ?? "");
const standings = Effect.fnUntraced(function* ({ id, projectId }: Pick<Thread, "id" | "projectId">) {
  return (yield* (yield* Equipment).of(projectId, id)).map(({ instance, standing }) => `${instance.ref} ${standing}`);
});

let made = 0;
const working = Effect.gen(function* () {
  const { zoneId, started } = yield* zoned(...EVERYTHING);
  made += 1;
  const credential = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `off-${made}`,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "Secret", value: "still good" },
  });
  const row = `row-${made}`;
  const name = `kitchen${made}`;
  radios.push({ kind: RADIO, kindName: "Radio", name, about: "music", credential, problem: null, row });
  yield* (yield* Equipment).bring(started.projectId, InstanceRef.make(`radio/${name}`), "person");
  const server = yield* added(tracker.url, [zoneId]);
  return { thread: started, credential, row, radio: name, server: server.name };
});

layer(LoftTest({ plugins: [radioPlugin], eventQuiet: Duration.millis(200) }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("gives threads nothing of one that is off, of whatever kind, and all as it was once it is on again", () =>
    Effect.gen(function* () {
      const { thread, credential, row, radio, server } = yield* working;
      const add = `${server}__add`;
      const seen = Effect.gen(function* () {
        return {
          sum: yield* ask(thread.id, add, { a: 1, b: 2 }),
          play: yield* ask(thread.id, "radio__play"),
          standings: (yield* standings(thread)).filter((one) => one.includes(radio) || one.includes(server)),
        };
      });
      const before = yield* seen;
      yield* turn("radio", row, true);
      yield* turn("mcp", server, true);
      const off = yield* seen;
      const refused = yield* Effect.flip(Effect.scoped((yield* McpServers).connect(server)));
      const value = yield* (yield* Credentials).current(credential);
      const listed = (yield* (yield* Equipment).list).find(({ place }) => place.row === row);
      yield* turn("radio", row, false);
      yield* turn("mcp", server, false);
      const after = yield* seen;
      expect(before).toEqual({
        sum: "3",
        play: `${radio} ${radio} ${radio}`,
        standings: [`mcp/${server} here`, `radio/${radio} here`],
      });
      expect(off.sum).toContain("not available");
      expect(off.play).toContain("not available");
      expect(off.standings).toEqual([]);
      expect(refused.message).toContain("turned off");
      // Off is the connection, and not what it signs in with.
      expect(value).toMatchObject({ _tag: "Secret" });
      expect(listed?.isTurnedOff).toBe(true);
      expect(after).toEqual(before);
    }),
  );

  it.effect("does nothing once a person agrees to what an agent began before, and tells it why", () =>
    Effect.gen(function* () {
      const { zoneId, started } = yield* zoned(ofTools("read", "ask"), ofTools("write", "ask"));
      const { name } = yield* added(tracker.url, [zoneId]);
      yield* start(started.id, call(`${name}__add`, { a: 1, b: 2 }));
      const [request] = yield* asked(started);
      yield* turn("mcp", name, true);
      yield* answer(request, { _tag: "Approved" });
      yield* quiet(started.id, 0);
      const result = resultOf(yield* (yield* Threads).itemsAfter(started.id, 0));
      expect(request?.ask).toMatchObject({ _tag: "Approval" });
      expect(result).toMatchObject({
        isError: true,
        text: expect.stringContaining(`${name} is turned off in Settings.`),
      });
    }),
  );

  it.effect("lets nobody use an environment over SSH that is off, and forgets that with the environment", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const zones = onlyIn(zoneId);
      const name = "far-away";
      const far = yield* catalog.createEnvironment({ name, zones, target: { _tag: "Ssh", host: "far.invalid" } });
      const near = yield* environment(zoneId);
      const { id } = yield* threadIn([far]);
      yield* turn(ENVIRONMENTS, far.id, true);
      // Only one over SSH can be: nothing comes of it for another one.
      yield* turn(ENVIRONMENTS, near.id, true);
      const offAmong = Effect.map(catalog.environments, (all) =>
        all.flatMap((one) => (one.isTurnedOff === true ? [one.id] : [])),
      );
      expect(yield* offAmong).toEqual([far.id]);
      const listed = (yield* (yield* Equipment).list).find(({ place }) => place.row === far.id);
      expect(listed?.problem).toBe("It is turned off in Settings.");
      const result = resultOf(yield* say(id, call("bash", { at: name, command: "true" })));
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("it is turned off in Settings") });
      yield* catalog.updateEnvironment(far.id, { ...far, name: "farther" });
      expect(yield* offAmong).toEqual([far.id]);
      yield* turn(ENVIRONMENTS, near.id, false);
      const gone = yield* catalog.createEnvironment({ name: "gone", zones, target: far.target });
      yield* turn(ENVIRONMENTS, gone.id, true);
      yield* catalog.removeEnvironment(gone.id);
      const rows = (yield* (yield* TurnedOff).list).filter(({ page }) => page === ENVIRONMENTS);
      expect(rows).toEqual([{ page: ENVIRONMENTS, row: far.id }]);
      yield* turn(ENVIRONMENTS, far.id, false);
      expect(yield* offAmong).toEqual([]);
    }),
  );

  it.effect("goes on waiting for events of a server that is off, and hears them once it is on", () =>
    Effect.gen(function* () {
      const { zoneId, started } = yield* zoned(...EVERYTHING);
      const { name } = yield* added(events.url, [zoneId]);
      const { subscribe, list } = yield* Subscriptions;
      const { id } = yield* subscribe(started.id, {
        server: name,
        event: "issue.opened",
        arguments: {},
        note: "Look at it",
        until: { events: null, at: null },
      });
      const now = Effect.map(list, (all) => all.find((one) => one.id === id));
      events.open("one");
      yield* now.pipe(waitUntil("the first event", (one) => one?.events === 1));
      yield* turn("mcp", name, true);
      // All subscriptions are looked after as soon as something is turned off.
      const off = yield* now.pipe(stays((one) => one?.state._tag === "Active"));
      yield* turn("mcp", name, false);
      events.open("two");
      const on = yield* now.pipe(waitUntil("another event", (one) => (one?.events ?? 0) > 1));
      expect(off).toMatchObject({ state: { _tag: "Active" }, events: 1 });
      expect(on?.state).toEqual({ _tag: "Active" });
    }),
  );

  it.effect("begins another server that gets the name of one that was off as any other", () =>
    Effect.gen(function* () {
      const { zoneId } = yield* zoned(...EVERYTHING);
      const server = yield* added(tracker.url, [zoneId]);
      const registry = yield* McpRegistry;
      yield* turn("mcp", server.name, true);
      yield* registry.remove(server.name);
      yield* registry.create(server, { level: "on" });
      expect(yield* (yield* McpServers).isOff(server.name)).toBe(false);
    }),
  );
});
