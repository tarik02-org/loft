// @module-tag slow
// @module-tag database

import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Environment from "@loft/domain/Environment";
import { onlyIn } from "@loft/domain/Zones";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { beforeAll, expect, it } from "@effect/vitest";

import { linesIn } from "./support/plain.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Spawned } from "./support/loft/spawnedServer.ts";
import { CLAUDE, turnOnClaudeIn } from "./support/kits/claude.ts";

const files = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, NodeServices.layer);
let api: Effect.Success<ReturnType<typeof makeStandIn>>;
let server: Spawned;
let environment: Environment.Environment;
let dir: string;
// Not as the file is loaded: that happens too where all of its tests are left out, and then nothing would stop it.
beforeAll(
  () =>
    Effect.gen(function* () {
      api = yield* makeStandIn();
      server = yield* makeSpawned(WITH_LOCAL);
      yield* server.start;
      yield* turnOnClaudeIn(server, api.url);
      const zones = onlyIn(...(yield* server.loft["zones.list"]()).map(({ id }) => id));
      environment = yield* localAs(server.loft, {
        name: "env",
        zones,
      });
      dir = yield* files(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()));
    }),
  LONGEST_START,
);

it.live.skipIf(!hasProgram)(
  "goes on with a script when the server is killed twice, and does nothing twice",
  () =>
    Effect.gen(function* () {
      const log = `${dir}/log`;
      const code = `
      const say = (what, then = "true") => tools.bash({ command: "echo " + what + " >> ${log}; " + then + "; echo " + what });
      const first = await say("one");
      const both = await Promise.all([say("two", "sleep 4"), say("three")]);
      const last = await say("four", "sleep 4");
      return [first, ...both, last].map(({ output }) => output.trim()).join(" ");
    `;
      const { id } = yield* server.loft["threads.start"]({
        place: { parentId: null, environmentIds: [environment.id] },
        ...CLAUDE,
        effort: null,
        message: { text: `! codemode ${JSON.stringify({ code })}`, attachmentIds: [] },
      });
      for (const lines of [3, 4]) {
        yield* files(linesIn(log, lines));
        // The record of the Claude Agent comes a tenth of a second later.
        // oxlint-disable-next-line loft/tests-wait -- the record of Claude Agent comes a little later, to files that only the server can read
        yield* Effect.sleep("500 millis");
        yield* server.kill();
        yield* server.start;
      }
      yield* server.loft["threads.list"]().pipe(
        waitUntil(`thread ${id} at rest`, (threads) =>
          threads.some((thread) => thread.id === id && thread.state !== "running"),
        ),
      );
      const items = yield* server.items(id);
      const result = items.map(({ content }) => content).find((content) => content._tag === "ToolResult");
      expect(result).toMatchObject({ isError: false, text: "one two three four" });
      expect(yield* files(linesIn(log, 4))).toBe(4);
      expect(result?._tag === "ToolResult" ? result.calls?.map(({ state }) => state) : []).toEqual(
        Array.from({ length: 4 }, () => "done"),
      );
      // It is told as the call's own result, and not in a message about a restart.
      expect(items.map(({ content }) => content._tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    }),
  2 * LONGEST_START + 30_000,
);
