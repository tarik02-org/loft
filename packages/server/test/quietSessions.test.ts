// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { modelIdOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { findProgram, hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { Told } from "@loft/plugin/server/Told";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { provide } from "./support/kits/modelKit.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { say, settled } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";

const OPUS = "claude-opus-5-6";
let mood = "";
const teller = ServerPlugin.make({
  id: "teller",
  name: "Teller",
  description: "",
  layer: Told.add({ id: "mood", title: "Mood", when: "session", text: Effect.sync(() => `Be ${mood}.`) }),
});
const { clock, pass } = makeLeapingClock();

type Body = Readonly<Record<string, unknown>>;
/** What a provider reads before anything that is said, as it stands in the request. */
const beginningOf = (body: Body | undefined) => JSON.stringify([body?.["tools"], body?.["system"]]);
/** What was said, without the marks up to where it is to be kept, which move on. */
const saidIn = (body: Body | undefined): ReadonlyArray<string> => {
  const messages = body?.["messages"];
  return Array.isArray(messages)
    ? messages.map((message) => JSON.stringify(message).replaceAll(/,"cache_control":\{[^}]*\}/g, ""))
    : [];
};

/** Says something, is quiet for twenty minutes, in which the plugin has come to say something else, and goes on. */
const quietly = Effect.fnUntraced(function* (
  { model, engine, cache }: { model: ModelId; engine?: typeof CLAUDE.engine; cache?: number },
  bodies: () => ReadonlyArray<Body>,
) {
  mood = "calm";
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    model,
    effort: null,
    title: "made here",
    message: { text: "pears", attachmentIds: [] },
    ...(engine === undefined ? {} : { engine }),
    ...(cache === undefined ? {} : { cache }),
  });
  yield* (yield* AgentRunner).wake(id);
  yield* settled(id, 0);
  const before = bodies().at(-1);
  mood = "loud";
  yield* pass("20 minutes");
  yield* say(id, "plums");
  return { before, after: bodies().at(-1) };
});

layer(LoftThatStops({ plugins: [teller], clock }), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect("begins with the same for as long as the provider keeps the conversation", () =>
    onServer(
      Effect.gen(function* () {
        const { apis, name } = yield* provide({ [OPUS]: {} });
        const bodies = () => apis.asked.map(({ body }) => body);
        const { before, after } = yield* quietly({ model: modelIdOf(name, OPUS) }, bodies);
        expect(beginningOf(before)).toContain("Be calm.");
        expect(beginningOf(after)).toBe(beginningOf(before));
        expect(saidIn(after).slice(0, saidIn(before).length)).toEqual(saidIn(before));
        expect(JSON.stringify(after)).not.toContain("Be loud.");
      }),
    ),
  );

  it.effect("asks anew once the provider has forgotten it", () =>
    onServer(
      Effect.gen(function* () {
        const { apis, name } = yield* provide({ [OPUS]: {} });
        const bodies = () => apis.asked.map(({ body }) => body);
        const { before, after } = yield* quietly({ model: modelIdOf(name, OPUS), cache: 5 }, bodies);
        expect(beginningOf(before)).toContain("Be calm.");
        // Where that is said is the engine's business.
        expect(JSON.stringify(after)).toContain("Be loud.");
      }),
    ),
  );

  it.effect.skipIf(!hasProgram)("begins with the same on Claude Agent, whose program was ended meanwhile", () =>
    Effect.gen(function* () {
      const api = yield* makeStandIn({ caches: true });
      const program = yield* Effect.provide(findProgram, NodeServices.layer);
      yield* restart({ plugins: [teller, claudePlugin], variables: { LOFT_CLAUDE_PROGRAM: program }, clock });
      yield* onServer(
        Effect.gen(function* () {
          yield* turnOnClaude(api.url);
          const { before, after } = yield* quietly(CLAUDE, () => api.requests.map(({ body }) => body));
          expect(beginningOf(before)).toContain("Be calm.");
          expect(beginningOf(after)).toBe(beginningOf(before));
          expect(saidIn(after).slice(0, saidIn(before).length)).toEqual(saidIn(before));
          expect(JSON.stringify(after)).not.toContain("Be loud.");
        }),
      );
    }),
  );
});
