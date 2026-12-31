// @module-tag slow
// @module-tag database

import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import { expect, it } from "@effect/vitest";

import { LONGEST_START, makeSpawned, processes } from "./support/loft/spawnedServer.ts";
import type { Spawned } from "./support/loft/spawnedServer.ts";

const MAIN = new URL("../src/main.ts", import.meta.url).href;
/** With SIGUSR2 a server says that it has got this version, for which it has no other way here. */
const wants = (version: string) => {
  const message = `{ _tag: "Start", version: "${version}" }`;
  return `--import=data:text/javascript,${encodeURIComponent(`process.on("SIGUSR2", () => process.send(${message}))`)}`;
};

/** A version that a server has got. All that this one has of its own is its name, unless it runs something else. */
const putVersion = Effect.fnUntraced(function* (
  server: Spawned,
  name: string,
  code = `import ${JSON.stringify(MAIN)};`,
) {
  const fs = yield* FileSystem.FileSystem;
  const folder = `${server.dir}/data/versions/${name}`;
  yield* Effect.forEach(["server", "web", "link", "plugins"], (one) =>
    fs.makeDirectory(`${folder}/${one}`, { recursive: true }),
  );
  yield* fs.writeFileString(`${folder}/web/index.html`, `<title>${name}</title>`);
  yield* fs.writeFileString(`${folder}/server/server.mjs`, code);
}, Effect.provide(NodeServices.layer));

/** The servers that the launcher has now. */
const serversOf = (server: Spawned) =>
  Effect.map(processes, (all) => all.filter(({ parent }) => parent === server.pid()).map(({ pid }) => pid));

it.live(
  "has another version take the port over, without a request that fails, and an answer cut off",
  () =>
    Effect.gen(function* () {
      // Nobody waits for an answer longer than this but for another version.
      const env = { LOFT_DEMO: "true", LOFT_STOP_PATIENCE: "1 second", NODE_OPTIONS: wants("0.2.0") };
      const server = yield* makeSpawned(env, "launcher");
      yield* server.start;
      yield* putVersion(server, "0.2.0");
      const [first = 0] = yield* serversOf(server);
      const text = "pears ".repeat(400).trim();
      const { id } = yield* server.loft["threads.start"]({
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text, attachmentIds: [] },
      });
      yield* server.writes(id, 50);

      const said = new Set<string>();
      const asking = yield* Effect.forkChild(
        Effect.repeat(
          Effect.map(server.health, (health) => said.add(health === undefined ? "no answer" : health.text)),
          Schedule.spaced("5 millis"),
        ),
      );
      process.kill(first, "SIGUSR2");
      const [second = 0] = yield* serversOf(server).pipe(
        waitUntil("the first one to end", (all) => all.length === 1 && !all.includes(first)),
      );
      yield* Fiber.interrupt(asking);
      expect([...said].filter((one) => one !== '{"status":"ready"}')).toEqual([]);
      const items = yield* server.items(id);
      expect(items.map(({ content }) => content._tag)).toEqual(["User", "Assistant"]);
      expect(items[1]?.content).toMatchObject({ error: null, text: expect.stringContaining(text) });
      expect(second).toBeGreaterThan(0);
      expect(yield* server.stop).toBe(0);
    }),
  LONGEST_START * 2,
);

it.live(
  "ends with code 0 also where a server hears of no signal any more, as while it exits",
  () =>
    Effect.gen(function* () {
      const server = yield* makeSpawned({ LOFT_DEMO: "true", NODE_OPTIONS: wants("0.2.0") }, "launcher");
      yield* server.start;
      yield* putVersion(server, "0.2.0", `process.send({ _tag: "Well" }); setInterval(() => {}, 1000);`);
      const [first = 0] = yield* serversOf(server);
      process.kill(first, "SIGUSR2");
      yield* serversOf(server).pipe(
        waitUntil("the first one to end", (all) => all.length === 1 && !all.includes(first)),
      );
      expect(yield* server.stop).toBe(0);
    }),
  LONGEST_START * 2,
);
