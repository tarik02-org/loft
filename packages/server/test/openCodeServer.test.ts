// @module-tag slow
// @module-tag database

import { EngineId } from "@loft/domain/Engine";
import { modelIdOf } from "@loft/domain/Model";
import { HarnessKindId } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { endAccount, hasProgram, makeAccount, MODEL } from "@loft/plugin-opencode/testing/account";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { beforeAll, describe, expect, it } from "@effect/vitest";

import { endsFirst } from "./support/kits/slowServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process, Spawned } from "./support/loft/spawnedServer.ts";

// A whole Loft with an OpenCode beside it, as people have it. The engine by itself is in `plugins/opencode/test`.

const NAME = ProviderName.make("boat");

describe.skipIf(!hasProgram)("a Loft with an OpenCode", () => {
  let api: Effect.Success<ReturnType<typeof makeStandIn>>;
  let server: Spawned;
  let folder: string;
  let environmentId: Effect.Success<ReturnType<typeof localAs>>["id"];
  beforeAll(
    () =>
      Effect.gen(function* () {
        api = yield* makeStandIn({ wordTime: 20 });
        server = yield* makeSpawned(WITH_LOCAL);
        yield* server.start;
        const zones = onlyIn(...(yield* server.loft["zones.list"]()).map(({ id }) => id));
        environmentId = (yield* localAs(server.loft, { name: "env", zones })).id;
        const account = yield* Effect.provide(makeAccount(api.url), NodeServices.layer);
        ({ folder } = account);
        yield* server.loft["harnesses.save"]({
          name: NAME,
          kind: HarnessKindId.make("opencode"),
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
      engine: EngineId.make("opencode"),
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

  it.live("has the whole of an answer that went on while Loft was killed, and asks for nothing twice", () =>
    Effect.gen(function* () {
      const words = "pears ".repeat(150).trim();
      const speaks = yield* begin(words);
      yield* server.writes(speaks, 60);
      yield* server.kill();
      yield* server.start;
      const said = yield* rested(speaks);
      expect(said.map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
      expect(said[1]).toMatchObject({ text: expect.stringContaining(words), error: null });
    }),
  );

  it.live("starts OpenCode again where it is gone, which still knows what was said", () =>
    Effect.gen(function* () {
      const speaks = yield* begin("the word is quince");
      yield* rested(speaks);
      yield* Effect.provide(endAccount(folder), NodeServices.layer);
      yield* server.loft["threads.send"]({ threadId: speaks, message: { text: "?", attachmentIds: [] } });
      const items = yield* server
        .items(speaks)
        .pipe(
          waitUntil("the second answer", (all) => all.filter(({ content }) => content._tag === "Assistant").length > 1),
        );
      expect(items.at(-1)?.content).toMatchObject({ text: expect.stringMatching(/the word is quince.* \| \?/s) });
    }),
  );

  it.live("goes on with a command that runs while Loft is killed", () =>
    Effect.gen(function* () {
      const works = yield* begin(`! bash ${JSON.stringify({ command: "echo plums; sleep 4; echo it is over" })}`);
      yield* server
        .items(works)
        .pipe(waitUntil("the call", (items) => items.some(({ content }) => content._tag === "Assistant")));
      yield* server.kill();
      yield* server.start;
      const said = yield* rested(works);
      expect(said.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
      expect(said[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
    }),
  );

  it.live("lets a call of an MCP server end first, as another server takes its place", () =>
    Effect.gen(function* () {
      const next = yield* server.beside;
      const tags = yield* endsFirst(server, next, (text) => begin(text, server.isRunning() ? server : next));
      expect(tags).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    }),
  );
});
