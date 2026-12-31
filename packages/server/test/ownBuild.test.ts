// @module-tag slow
// @module-tag database

import { ModelId } from "@loft/domain/Model";
import type { Answer } from "@loft/domain/Request";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Spawned } from "./support/loft/spawnedServer.ts";
import { call } from "./support/plain.ts";

const MAIN = new URL("../src/main.ts", import.meta.url).href;
const APPROVED: Answer = { _tag: "Approved" };

/** What an agent has made: a server of these sources, with this before it. */
const makeBuild = Effect.fnUntraced(function* (server: Spawned, branch: string, code = "") {
  const fs = yield* FileSystem.FileSystem;
  const folder = `${server.dir}/${branch}`;
  yield* Effect.forEach(["server", "web", "link", "plugins"], (one) =>
    fs.makeDirectory(`${folder}/${one}`, { recursive: true }),
  );
  const about = { version: "0.2.0", built: "2026-12-27T10:00:00.000Z", branch, commit: "c0ffee1", migrations: [] };
  yield* fs.writeFileString(`${folder}/about.json`, JSON.stringify(about));
  yield* fs.writeFileString(`${folder}/web/index.html`, "");
  yield* fs.writeFileString(`${folder}/server/server.mjs`, `${code}\nawait import(${JSON.stringify(MAIN)});`);
  return folder;
}, Effect.provide(NodeServices.layer));

it.live(
  "runs a build that an agent has made once the person agrees, tells it what came of that, and goes back",
  () =>
    Effect.gen(function* () {
      const env = { ...WITH_LOCAL, LOFT_DEMO: "true", LOFT_STOP_PATIENCE: "1 second" };
      const server = yield* makeSpawned(env, "launcher");
      yield* server.start;
      const { loft } = server;
      const [zone] = yield* loft["zones.list"]();
      const zones = zone === undefined ? NO_ZONE : onlyIn(zone.id);
      const { id: environmentId } = yield* localAs(loft, { name: "studio", zones });

      /** Has an agent ask for one, and answers what it is told, once the person has said this. */
      const ask = Effect.fnUntraced(function* (path: string, answer: Answer) {
        const { id } = yield* loft["threads.start"]({
          place: { parentId: null, environmentIds: [environmentId] },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: call("run_build", { path, what: "Lights in the harbour" }), attachmentIds: [] },
        });
        const request = yield* loft["requests.open"]().pipe(
          Effect.map((all) => all.find(({ threadId }) => threadId === id)),
          waitUntil("the question", (found) => found !== undefined),
          Effect.flatMap(Effect.fromNullishOr),
        );
        expect(request.ask).toMatchObject({
          _tag: "Install",
          of: { _tag: "Build", version: "0.2.0" },
          what: "Lights in the harbour",
        });
        yield* loft["requests.answer"]({ requestId: request.id, answer });
        const told = Effect.map(server.items(id), (items) =>
          items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : [])),
        );
        // Nobody answers while one server takes the place of the other.
        const [result] = yield* Effect.orElseSucceed(Effect.sandbox(told), () => []).pipe(
          waitUntil("the result", (all) => all.length > 0),
        );
        return result;
      });
      const state = loft["updates.state"]();

      const good = yield* makeBuild(server, "lights");
      const declined = yield* ask(good, { _tag: "Declined", note: "Make them green" });
      expect(declined).toMatchObject({ isError: true, text: expect.stringContaining("Make them green") });

      const broken = yield* makeBuild(server, "dark", `console.log("no such pier"); process.exit(1);`);
      expect(yield* ask(broken, APPROVED)).toMatchObject({
        isError: true,
        text: expect.stringMatching(/dev goes on\. It ended with code 1\.[^]*no such pier/),
      });
      expect(yield* state).toMatchObject({ version: "dev", build: null });

      expect(yield* ask(good, APPROVED)).toMatchObject({ isError: false });
      expect(yield* state).toMatchObject({
        version: "0.2.0+lights.c0ffee1",
        build: { branch: "lights", commit: "c0ffee1", what: "Lights in the harbour", published: "dev" },
      });
      yield* loft["updates.goBack"]();
      const back = yield* Effect.orElseSucceed(Effect.sandbox(state), () => undefined).pipe(
        waitUntil("the published version", (now) => now?.build === null),
      );
      expect(back?.version).toBe("dev");
      expect(yield* server.stop).toBe(0);
    }),
  LONGEST_START * 4,
);
