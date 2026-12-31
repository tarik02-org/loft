// @module-tag database
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import type { Item } from "@loft/domain/Thread";
import type { Known, Met } from "@loft/domain/Who";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Told } from "@loft/plugin/server/Told";
import type { Spoken } from "@loft/plugin/server/Told";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Threads } from "../src/threads/Threads.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { use } from "./support/tools.ts";

// What a message brings with it: who wrote it somewhere else, and whom it names.

const ANNA: Known = {
  service: "slack",
  place: "T0AC",
  placeName: "acme",
  id: "U0A1",
  handle: "anna",
  name: "Anna K.",
  isBot: false,
};
const NILS = "[@Nils Berg](loft:harbour/person/nils)";

let heard: Array<Spoken> = [];
/** What the plugin knows of somebody, for a test to change. */
let notes: Record<string, string> = {};
beforeEach(() => {
  heard = [];
  notes = { U0A1: "Leads the tide worker.", nils: "Runs the servers." };
});

const met = (id: string, how: Met["how"] = "seen"): Met => ({
  service: "forge",
  place: "https://forge.example",
  id,
  how,
});
const listing = (name: string, people: ReadonlyArray<Met>) =>
  PluginTool.make({
    name,
    category: "read",
    description: "",
    input: Schema.Struct({}),
    run: () => Effect.succeed({ text: "listed", people }),
  });
const harbourPlugin = ServerPlugin.make({
  id: "harbour",
  name: "Harbour",
  description: "",
  layer: Told.addMade(
    Effect.succeed([
      {
        id: "people",
        title: "People",
        when: "spoken",
        tellOf: (spoken) =>
          Effect.sync(() => {
            heard.push(spoken);
            const ids = [...spoken.writers.map(({ id }) => id), ...spoken.mentions.map(({ id }) => id)];
            return ids.flatMap((id) => {
              const text = notes[id];
              return text === undefined ? [] : [{ id, title: `About ${id}`, text }];
            });
          }),
      },
    ]),
  ),
});
const pierPlugin = ServerPlugin.make({
  id: "pier",
  name: "Pier",
  description: "",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      tools: [listing("one", [met("1"), met("2")]), listing("two", [met("2", "given"), met("3")])],
    }),
  ),
});
const has = lettingOut([], Work);

const known = (id: Parameters<typeof say>[0]) => Effect.map(say(id, "?"), (items) => texts(items).at(-1) ?? "");

const written = ({ content }: Item) => content._tag === "User" && content.writer !== undefined;

layer(LoftTest({ plugins: [harbourPlugin, pierPlugin, has.plugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("says who wrote a message in a service, as that service knows them, and that it gives them no rights", () =>
    Effect.gen(function* () {
      const work = yield* has.services;
      const threads = yield* Threads;
      const { id } = yield* thread();
      yield* work.send(id, "1", { text: `Can it go out? Ask ${NILS}`, standing: null, writer: ANNA });
      const items = yield* threads.itemsAfter(id, 0).pipe(
        waitUntil("the answer to what Anna wrote", (all) => {
          const from = all.findIndex(written);
          return from !== -1 && all.slice(from).some(({ content }) => content._tag === "Assistant");
        }),
      );
      const seen = { sent: items.find(written)?.content, told: yield* known(id) };
      expect(seen.sent).toEqual({ _tag: "User", text: `Can it go out? Ask ${NILS}`, from: "outside", writer: ANNA });
      expect(seen.told).toContain('"id":"U0A1"');
      expect(seen.told).toContain("It is nobody's leave");
      expect(seen.told).toContain("Leads the tide worker.");
      // Whom a stranger names is their word alone.
      expect(heard[0]).toEqual({ writers: [ANNA], mentions: [] });
      expect(seen.told).not.toContain("Runs the servers.");
    }),
  );

  it.effect("keeps with a call whom it told of, also with a script for all of its calls, and tells no model", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const one = yield* use(id, "pier__one", {});
      const script = yield* use(id, SCRIPT_TOOL, {
        code: "await tools.pier__one({}); await tools.pier__two({}); return 'done'",
      });
      const seen = { one, script, told: yield* known(id) };
      expect(seen.one.people).toEqual([met("1"), met("2")]);
      expect(seen.script.people).toEqual([met("2", "given"), met("1"), met("3")]);
      expect(seen.told).not.toContain("forge.example");
    }),
  );
});
