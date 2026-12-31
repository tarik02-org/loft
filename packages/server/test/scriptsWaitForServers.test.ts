// @module-tag database
import { ASK_TOOL } from "@loft/domain/OwnTool";
import { waitUntil } from "@loft/domain/testing/waiting";
import { modern } from "@loft/mcp/testing/servers";
import { makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";

import { Threads } from "../src/threads/Threads.ts";
import { quiet, start } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { hastened } from "./support/hastened.ts";
import { added, answer, asked, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { call } from "./support/plain.ts";
import { EVERYTHING } from "./support/policies.ts";

/** A plugin that takes its time to say whether its tools are of use: until then an agent gets no new ones at all. */
const sluice = { isOpen: Latch.makeUnsafe(true), waiting: 0 };
const sluicePlugin = ServerPlugin.make({
  id: "sluice",
  name: "Sluice",
  description: "",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      areUseful: Effect.acquireUseRelease(
        Effect.sync(() => void (sluice.waiting += 1)),
        () => Effect.as(sluice.isOpen.await, true),
        () => Effect.sync(() => void (sluice.waiting -= 1)),
      ),
      tools: [
        PluginTool.make({
          name: "level",
          description: "How high the water is",
          input: Schema.Struct({}),
          category: "read",
          run: () => Effect.succeed("high"),
        }),
      ],
    }),
  ),
});

// So long an agent waits for a server at first.
layer(LoftTest({ plugins: [sluicePlugin], clock: hastened("3 seconds") }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("has a script wait for the tools of a server that has answered, and that the agent does not have yet", () =>
    Effect.gen(function* () {
      const answers = Latch.makeUnsafe();
      const { serve } = modern(() => makeWorkshopServer(makeWorkshop()));
      const { url } = yield* startOutside(() => (request) => Effect.andThen(answers.await, serve(request)));
      const { zoneId, started } = yield* zoned(...EVERYTHING);
      const { name } = yield* added(url, [zoneId]);
      const question = call(ASK_TOOL, { questions: [{ name: "Tide", question: "Is it high?" }] });
      const script = call("codemode", { code: `return await tools.${name}__print({ length: 5 });` });
      yield* start(started.id, `${question}\nthen ${script}`);
      const [open] = yield* asked(started);

      sluice.isOpen.closeUnsafe();
      yield* answers.open;
      const waiting = Effect.sync(() => sluice.waiting);
      yield* waiting.pipe(waitUntil("the tools of the server to be on their way", (count) => count === 1));
      yield* answer(open, { _tag: "YouDecide" });
      const threads = yield* Threads;
      const results = Effect.map(threads.itemsAfter(started.id, 0), (items) =>
        items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : [])),
      );
      yield* Effect.all([waiting, results]).pipe(
        waitUntil("the script to wait too, or to be over", ([count, all]) => count === 2 || all.length === 2),
      );
      yield* sluice.isOpen.open;
      yield* quiet(started.id, 0);
      expect((yield* results).at(-1)).toMatchObject({ isError: false, text: "01234" });
    }),
  );
});
