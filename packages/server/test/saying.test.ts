// @module-tag database
import * as Redacted from "effect/Redacted";
import { waitForSome } from "@loft/domain/testing/waiting";
import { ModelId } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type * as Thread from "@loft/domain/Thread";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { KnownSecrets } from "../src/secrets/KnownSecrets.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, start, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

/** In place of Anthropic. */
const api = await forFile(makeStandIn());
const PI = { engine: EngineId.make("pi"), model: ModelId.make("demo/echo") };
const SECRET = "correct-horse-battery-staple";

const assistantsIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Assistant" ? [content] : []));

/** A command runs, the person writes meanwhile, and the agent says something to that. */
const steered = Effect.fnUntraced(function* (on: typeof PI) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const [began, go] = [`${env.cwd}/began`, `${env.cwd}/go`];
  const command = `echo $$ >> ${began}; ${untilMade(go)}`;
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [env.id], zoneId },
    ...on,
    effort: null,
    message: { text: call("bash", { at: env.name, command }), attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(id);
  yield* linesIn(began, 1);
  yield* start(id, call("say", { text: `It is **Postgres**, by ${SECRET}.` }));
  const items = yield* waitForSome("the end of the turn in which it was said")(
    Effect.gen(function* () {
      const all = yield* itemsOf(id);
      const { state } = yield* (yield* Threads).get(id);
      return state !== "running" && assistantsIn(all).length > 2 ? all : undefined;
    }),
  );
  yield* make(go);
  return items;
});

layer(LoftTest({ plugins: [claudePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  for (const [name, on] of [
    ["Pi", PI],
    ["the Claude Agent", CLAUDE],
  ] as const) {
    it.effect.skipIf(on === CLAUDE && !hasProgram)(
      `keeps what ${name} says at work as its words, once, and without secrets`,
      () =>
        Effect.gen(function* () {
          yield* turnOnClaude(api.url);
          (yield* KnownSecrets).know("a test", [Redacted.make(SECRET)]);
          const items = yield* steered(on);
          const said = assistantsIn(items).filter(({ text }) => text.includes("Postgres"));
          expect(said).toMatchObject([{ toolCalls: [{ name: "say", arguments: {} }], error: null }]);
          expect(said[0]?.text).toMatch(/^It is \*\*Postgres\*\*, by \*+\.$/);
          expect(items.map(({ content }) => content)).toContainEqual(
            expect.objectContaining({ _tag: "ToolResult", name: "say", isError: false }),
          );
          expect(assistantsIn(items).at(-1)?.toolCalls).toEqual([]);
        }),
    );
  }
});
