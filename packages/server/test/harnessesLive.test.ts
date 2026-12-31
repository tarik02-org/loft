// @module-tag database
import { expect, layer } from "@effect/vitest";
import { HarnessKindId } from "@loft/domain/Harness";
import { modelIdOf } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines as EnginesOpening } from "@loft/plugin/server/Engines";
import { Harnesses as HarnessesOpening } from "@loft/plugin/server/Harnesses";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Harnesses } from "../src/providers/Harnesses.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { startWith } from "./support/kits/modelKit.ts";

const OARS = HarnessKindId.make("oars");
const READY = { _tag: "Ready", version: "2.1.0", plan: "Oars Max", until: null } as const;

/** A program that somebody signed in to, on an engine of its own. */
const oarsPlugin = ServerPlugin.make({
  id: "oars",
  name: "Oars",
  description: "",
  layer: Layer.merge(
    EnginesOpening.addMade(Effect.succeed(makeSimpleEngine({ id: "oars", store: new Map() }))),
    HarnessesOpening.add({
      id: OARS,
      name: "Oars",
      version: "2.1.0",
      home: "https://oars.invalid/install",
      mark: "Claude",
      signIn: ({ folder, program }) => ({ program: program ?? `${folder}/oars`, env: { HOME: folder }, args: "login" }),
      look: () =>
        Effect.succeed({
          state: READY,
          models: [
            { id: "opus", name: "Opus", made: "anthropic/claude-opus-5-6", efforts: ["low", "high"] },
            { id: "claude-opus-5-6", name: "Only alike", efforts: null },
          ],
        }),
    }),
  ),
});

let names = 0;
const add = Effect.gen(function* () {
  const name = ProviderName.make(`oars-${(names += 1)}`);
  const host = yield* environment((yield* zone).id);
  const { save } = yield* Harnesses;
  const saved = yield* save({
    name,
    kind: OARS,
    environmentId: host.id,
    folder: `~/${name}`,
    program: null,
    repository: null,
  });
  return { name, saved };
});

// What a conversation makes of a program. The service itself is in `harnesses.test.ts`, and how it is offered in
// `enginesOffered.test.ts`.
layer(LoftTest({ plugins: [oarsPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has a conversation where its program is, so that another account is handed it", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* add, yield* add];
      const { id } = yield* startWith(modelIdOf(one.name, "opus"), "pears");
      const { update } = yield* Threads;
      const handed = yield* Effect.forEach(
        [modelIdOf(one.name, "claude-opus-5-6"), modelIdOf(two.name, "opus"), modelIdOf(one.name, "opus")],
        Effect.fnUntraced(function* (model) {
          yield* update(id, { model });
          const items = yield* say(id, "?");
          return items.flatMap(({ content }) => (content._tag === "Handover" ? [content.because] : []));
        }),
      );
      expect(handed).toEqual([[], ["engine"], ["engine"]]);
    }),
  );
});
