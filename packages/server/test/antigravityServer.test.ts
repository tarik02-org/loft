// @module-tag slow
// @module-tag database

import { EngineId } from "@loft/domain/Engine";
import { HarnessKindId } from "@loft/domain/Harness";
import { modelIdOf } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { hasProgram, makeAccount, MODEL } from "@loft/plugin-antigravity/testing/account";
import { makeStandIn } from "@loft/plugin-antigravity/testing/standIn";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { beforeAll, describe, expect, it } from "@effect/vitest";

import { endsFirst } from "./support/kits/slowServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process, Spawned } from "./support/loft/spawnedServer.ts";

// A whole Loft with an Antigravity beside it. The engine by itself is in `plugins/antigravity/test`.

const NAME = ProviderName.make("boat");

describe.skipIf(!hasProgram)("a Loft with an Antigravity", () => {
  let server: Spawned;
  let environmentId: Effect.Success<ReturnType<typeof localAs>>["id"];
  beforeAll(
    () =>
      Effect.gen(function* () {
        const api = yield* Effect.provide(makeStandIn({ wordTime: 20 }), FetchHttpClient.layer);
        server = yield* makeSpawned(WITH_LOCAL);
        yield* server.start;
        const zones = onlyIn(...(yield* server.loft["zones.list"]()).map(({ id }) => id));
        environmentId = (yield* localAs(server.loft, { name: "env", zones })).id;
        const account = yield* Effect.provide(makeAccount(api.url), NodeServices.layer);
        yield* server.loft["harnesses.save"]({
          name: NAME,
          kind: HarnessKindId.make("antigravity"),
          environmentId,
          ...account,
          repository: null,
        });
      }),
    LONGEST_START,
  );

  const begin = Effect.fnUntraced(function* (text: string, { loft }: Pick<Process, "loft"> = server) {
    return (yield* loft["threads.start"]({
      place: { parentId: null, environmentIds: [environmentId] },
      model: modelIdOf(NAME, MODEL),
      engine: EngineId.make("antigravity"),
      effort: null,
      message: { text, attachmentIds: [] },
    })).id;
  });
  const rested = (id: Thread.ThreadId) =>
    server.loft["threads.list"]().pipe(
      waitUntil("the thread at rest", (threads) =>
        threads.some((thread) => thread.id === id && thread.state !== "running"),
      ),
      Effect.andThen(server.items(id)),
      Effect.map((items) => items.map(({ content }) => content)),
    );

  it.live("asks the agent to go on where Loft was killed in the middle of an answer, and says so", () =>
    Effect.gen(function* () {
      const speaks = yield* begin("pears ".repeat(150).trim());
      yield* server.writes(speaks, 60);
      yield* server.kill();
      yield* server.start;
      const said = yield* rested(speaks);
      expect(said.map(({ _tag }) => _tag)).toEqual(["User", "Restart", "Assistant"]);
    }),
  );

  it.live("goes on with a command that runs while Loft is killed, and the agent hears what it came to", () =>
    Effect.gen(function* () {
      const works = yield* begin(`! bash ${JSON.stringify({ command: "echo plums; sleep 4; echo it is over" })}`);
      yield* server
        .items(works)
        .pipe(waitUntil("the call", (items) => items.some(({ content }) => content._tag === "Assistant")));
      yield* server.kill();
      yield* server.start;
      const said = yield* rested(works);
      expect(said.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Restart", "Assistant"]);
      expect(said[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
    }),
  );

  it.live("lets a call of an MCP server end first, as another server takes its place", () =>
    Effect.gen(function* () {
      const next = yield* server.beside;
      const tags = yield* endsFirst(server, next, (text) => begin(text, server.isRunning() ? server : next));
      expect(tags).toEqual(["User", "Assistant", "ToolResult", "Restart", "Assistant"]);
    }),
  );
});
