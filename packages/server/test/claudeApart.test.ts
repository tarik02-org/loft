// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { findProgram, hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { expect, inject, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Threads } from "../src/threads/Threads.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { itemsOf } from "./support/threads.ts";

/** In place of Anthropic. */
const api = await forFile(makeStandIn());

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("is a file without its program", () =>
    Effect.sync(() => {
      expect(inject("claudeFile").length).toBeLessThan(5_000_000);
    }),
  );

  it.effect.skipIf(!hasProgram)("runs agents as a plugin that was built apart", () =>
    Effect.gen(function* () {
      const program = yield* Effect.provide(findProgram, NodeServices.layer);
      const variables = { LOFT_CLAUDE_PROGRAM: program };
      yield* restart({ plugins: [], variables });
      const items = yield* onServer(
        Effect.gen(function* () {
          const plugins = yield* Plugins;
          // A plugin that somebody adds sees the variables that whoever adds it does.
          yield* Effect.andThen(
            plugins.take((yield* plugins.open(inject("claudeFile"))).hash, { isPerson: true }),
            turnOnClaude(api.url),
          ).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(variables)));
          const threads = yield* Threads;
          const { id } = yield* threads.start("user", {
            place: { parentId: null, environmentIds: [] },
            ...CLAUDE,
            effort: null,
            message: { text: "hello", attachmentIds: [] },
          });
          yield* (yield* AgentRunner).wake(id);
          yield* threads.get(id).pipe(waitUntil("the agent to have answered", ({ state }) => state !== "running"));
          return yield* itemsOf(id);
        }),
      );
      const said = items.map(({ content }) => (content._tag === "Failure" ? content.text : content._tag));
      expect(said).toEqual(["User", "Assistant"]);
    }),
  );
});
