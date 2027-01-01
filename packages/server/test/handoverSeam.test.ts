// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { Settings } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import { makeWay } from "@loft/plugin/server/Handover";
import { Handovers as HandoversOpening } from "@loft/plugin/server/Handovers";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { EngineSessions } from "../src/engines/EngineSessions.ts";
import { Handovers } from "../src/engines/Handovers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { profile } from "./support/kits/modelKit.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { configure } from "./support/saidSettings.ts";
import { itemsOf } from "./support/threads.ts";

/** Hands over nothing but a few words, as many as somebody has set. */
const words = makeWay({
  id: "words",
  name: "Words",
  options: Schema.Struct({ count: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(2))) }),
  takes: (_, { count }) => Effect.succeed({ reads: count, details: { count } }),
  make: Effect.fnUntraced(function* ({ items, prepared }, { count }) {
    const said = items.flatMap(({ content }) => (content._tag === "User" ? content.text.split(" ") : []));
    const text = said.slice(0, count).join(" ");
    yield* prepared.keep({ position: items.length, text });
    const kept = yield* prepared.all;
    return { _tag: "Text", text: `${text}!`, details: { count, kept: kept.map((one) => one.text) } };
  }),
});
const broken = makeWay({
  id: "broken",
  name: "Broken",
  options: Schema.Struct({}),
  takes: () => Effect.succeed({ reads: 1 }),
  make: () => Effect.die(new Error("no luck")),
});
const blind = { ...broken, id: "blind", name: "Blind", takes: () => Effect.die(new Error("no luck")) };

const store = new Map();
const engine = makeSimpleEngine({ id: "simple", store });

/** The engines here say one word after another, so most of it is one. */
const LONG = `test one two three ${"a-long-story-".repeat(1200)}`;
const SIMPLE = { model: ModelId.make("simple/echo"), engine: EngineId.make("simple") };

/** A thread that goes to another engine now, with what the settings say of ways. */
const switching = Effect.fnUntraced(function* (
  settings: Settings,
  choice: Thread.UpdateThread = {},
  enforced?: Settings,
) {
  const threads = yield* Threads;
  const { id, projectId } = yield* threads.start("user", {
    place: { parentId: null, environmentIds: [] },
    effort: null,
    message: { text: LONG, attachmentIds: [] },
    ...SIMPLE,
  });
  yield* (yield* AgentRunner).wake(id);
  yield* settled(id, 0);
  yield* configure(projectId, { settings });
  yield* threads.update(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi"), ...choice });
  if (enforced !== undefined) {
    yield* (yield* Catalog).createPreset({
      name: `Handoff ${projectId}`,
      mode: "enforced",
      priority: 1,
      settings: enforced,
      holds: [{ _tag: "Project", projectId }],
    });
  }

  const now = yield* threads.get(id);
  const need = yield* (yield* EngineSessions).need(now);
  const preview = need === undefined ? null : yield* (yield* Handovers).preview(now, need);
  yield* say(id, "go on");
  const notes = (yield* itemsOf(id)).flatMap(({ content }) => (content._tag === "Handover" ? [content] : []));
  const contexts = yield* Contexts;
  return {
    preview,
    option: preview?.options.find(({ id: way }) => way === preview.way),
    note: notes[0],
    text: yield* contexts.text({ threadId: id, place: "beginning", id: "loft/record" }),
    part: (yield* contexts.thread(id)).parts.find(({ place }) => place === "beginning")?.handover,
  };
});

layer(
  LoftTest({
    plugins: [
      ServerPlugin.make({
        id: "tiny",
        name: "Tiny",
        description: "",
        layer: HandoversOpening.add(words, broken, blind),
      }),
      ServerPlugin.make({
        id: "simple",
        name: "Simple",
        description: "",
        layer: Engines.addMade(Effect.succeed(engine)),
      }),
    ],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("reads the options of a way as its plugin has them: usual, in the settings, and for one time", () =>
    Effect.gen(function* () {
      const handover = "tiny/words";
      const set = { handover, handoverOptions: { [handover]: { count: 3 } } };
      const seen = {
        usual: yield* switching({ handover }),
        set: yield* switching(set),
        once: yield* switching(set, { handover: { way: handover, options: { count: 4 } } }),
        unreadable: yield* switching({ handover, handoverOptions: { [handover]: { count: "many" } } }),
      };
      expect(seen.usual.text).toBe("test one!");
      expect(seen.set.text).toBe("test one two!");
      expect(seen.once.text).toBe("test one two three!");
      expect(seen.unreadable.text).toBe("test one!");
      expect(seen.once.option).toMatchObject({ options: { count: 4 }, details: { count: 4 }, tokens: 4 });
    }),
  );

  it.effect("previews and uses the enforced handoff instead of a profile or a one-time choice", () =>
    Effect.gen(function* () {
      const { id } = yield* profile({ model: ModelId.make("demo/echo"), handover: "tiny/words" });
      const enforced = { handover: "record" };
      const byProfile = yield* switching({}, { model: { profile: id } }, enforced);
      const once = yield* switching({}, { handover: { way: "tiny/words" } }, enforced);

      for (const { preview, note } of [byProfile, once]) {
        expect(preview).toMatchObject({ way: "record", said: null });
        expect(note).toMatchObject({ way: "record" });
      }
    }),
  );

  it.effect("enforces the chosen way and its options together", () =>
    Effect.gen(function* () {
      const way = "tiny/words";
      const { option, text } = yield* switching(
        { handover: "record" },
        { handover: { way, options: { count: 4 } } },
        { handover: way, handoverOptions: { [way]: { count: 3 } } },
      );

      expect(option).toMatchObject({ id: way, options: { count: 3 }, tokens: 3 });
      expect(text).toBe("test one two!");
    }),
  );

  it.effect("gives the app what a way says of itself, with the note and with the text", () =>
    Effect.gen(function* () {
      const { note, part } = yield* switching({ handover: "tiny/words" });
      const details = { count: 2, kept: ["test one"] };
      expect(note).toMatchObject({ how: "Words", way: "tiny/words", details });
      expect(part).toEqual({ way: "tiny/words", details });
    }),
  );

  it.effect("does without a way that breaks: as it is asked what it takes, and as it is at work", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.all({
        working: switching({ handover: "tiny/broken" }),
        looking: switching({ handover: "tiny/blind" }),
      });
      expect(seen.working.note).toMatchObject({ way: "record", instead: "Broken" });
      expect(seen.looking.preview).toMatchObject({ way: "record", missing: null });
      expect(seen.looking.preview?.options.map(({ id }) => id)).not.toContain("tiny/blind");
      expect(seen.looking.note).toMatchObject({ way: "record" });
      expect(seen.looking.text).toMatch(/^<record>/);
    }),
  );
});
