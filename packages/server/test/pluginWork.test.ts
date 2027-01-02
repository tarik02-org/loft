// @module-tag database
import { ask as askStore, makeAtomically } from "@loft/database/Store";
import { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Projects as ProjectsOfPlugins } from "@loft/plugin/server/Projects";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { Standing } from "@loft/plugin/server/Standing";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { programsOver, reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { attached, environment, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, texts, utf8 } from "./support/plain.ts";
import { itemsOf, projectIn } from "./support/threads.ts";
import { ask } from "./support/tools.ts";

const has = lettingOut([], Effect.all({ work: Work, projects: ProjectsOfPlugins }));

/** What the last call left for later, and what it was told of itself. */
let kept: Standing | undefined;
let isTheirs: boolean | undefined;

const bellTool = (name: string, knownAs?: string) =>
  PluginTool.make({
    name,
    ...(knownAs === undefined ? {} : { knownAs }),
    category: "read",
    description: "",
    input: Schema.Struct({}),
    run: () => Effect.succeed("ding"),
  });
const bellsPlugin = ServerPlugin.make({
  id: "bells",
  name: "Bells",
  description: "",
  layer: Tools.addMade(
    Effect.gen(function* () {
      const reaches = yield* Work;
      return {
        instructions: "",
        tools: [
          bellTool("ring", "ring_bell"),
          PluginTool.make({
            name: "keep",
            category: "read",
            description: "",
            input: Schema.Struct({}),
            run: Effect.fnUntraced(function* (_, { callId }) {
              const { threadId } = yield* Caller;
              const reach = yield* reaches.reachOf({ threadId, callId });
              isTheirs = kept === undefined ? undefined : yield* reach.standsBehind(kept);
              kept = reach.standing;
              return "kept";
            }),
          }),
        ],
      };
    }),
  ),
});
const taking = (id: string, knownAs: string, after = bellsPlugin) =>
  ServerPlugin.make({
    id,
    name: id,
    description: "",
    needs: [after],
    layer: Tools.addMade(Effect.succeed({ instructions: "", tools: [bellTool("take", knownAs)] })),
  });
/** Its tool is called `plain_take`. */
const plain = ServerPlugin.make({
  id: "plain",
  name: "Plain",
  description: "",
  needs: [bellsPlugin],
  layer: Tools.addMade(Effect.succeed({ instructions: "", areNamedPlainly: true, tools: [bellTool("take")] })),
});

const MODEL = { model: ModelId.make("demo/echo"), effort: null };
const NOBODY: Standing = null;
const atRest = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const threads = yield* Threads;
  return yield* itemsOf(id).pipe(
    Effect.zip(Effect.orDie(threads.get(id))),
    waitUntil("the agent to have answered", ([items, { state }]) => state === "idle" && items.length >= 2),
    Effect.map(([items]) => items),
  );
});

layer(
  LoftTest({
    plugins: [
      bellsPlugin,
      has.plugin,
      taking("second", "ring_bell"),
      taking("own", "bash"),
      taking("odd", "ring__bell"),
      plain,
      taking("third", "plain_take", plain),
    ],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("begins work beside other threads and in a project inside, which is no word of a person", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const { id: zoneId } = yield* zone;
      const { id } = yield* projectIn(zoneId, { name: "harbour" });
      const file = yield* work.keep({ name: "tides.json", mimeType: "application/json", bytes: utf8("[1]") });
      const asking = { text: "Look at the tide", standing: NOBODY, attachmentIds: [file] };
      const beside = yield* work.begin({ title: "Tide", place: { projectId: id }, ...MODEL, asking });
      const inside = yield* work.begin({
        title: "Storm",
        place: { parentId: id, environmentIds: [] },
        ...MODEL,
        asking: { text: "Look at the sky", standing: NOBODY },
      });
      const threads = yield* Threads;
      const [one, other] = [yield* threads.get(beside), yield* threads.get(inside)];
      const [first] = yield* atRest(beside);
      const sent = first?.content._tag === "User" ? first.content : undefined;
      const [attachment] = sent?.attachments ?? [];
      const seen = {
        id,
        one: { projectId: one.projectId, title: one.title },
        parentId: (yield* (yield* Projects).get(other.projectId)).parentId,
        name: (yield* (yield* Projects).get(other.projectId)).name,
        sent: { text: sent?.text, from: sent?.from },
        file: attachment === undefined ? "" : new TextDecoder().decode(yield* attached(attachment.id)),
      };
      expect(seen.one).toEqual({ projectId: seen.id, title: "Tide" });
      expect([seen.parentId, seen.name]).toEqual([seen.id, "Storm"]);
      expect(seen.sent).toEqual({ text: "Look at the tide", from: "automation" });
      expect(seen.file).toBe("[1]");
    }),
  );

  it.effect("begins quietly, and tells of it only where the agent has something to say", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const { id } = yield* projectIn((yield* zone).id, { name: "night" });
      const begin = Effect.fnUntraced(function* (text: string) {
        const asking = { text, standing: NOBODY };
        const place = { parentId: id, environmentIds: [] };
        const threadId = yield* work.begin({ title: "Watch", place, ...MODEL, isQuiet: true, asking });
        yield* atRest(threadId);
        const { unread, projectId } = yield* (yield* Threads).get(threadId);
        return { unread, settled: (yield* (yield* Projects).get(projectId)).settled };
      });
      expect(yield* begin("= <nothing />")).toEqual({ unread: false, settled: true });
      expect(yield* begin("= A boat is adrift")).toEqual({ unread: true, settled: null });
    }),
  );

  it.effect("begins with the model of the plugin's option before that of new threads", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const [usual, own] = [ModelId.make("demo/echo"), ModelId.make("demo/small")];
      const { id } = yield* projectIn((yield* zone).id, {
        name: "choices",
        settings: { model: usual, effort: "high", speed: "fast", pluginOptions: { "bells/night": own } },
      });
      const begin = Effect.fnUntraced(function* (option?: string) {
        const threadId = yield* work.begin({
          title: "Watch",
          place: { projectId: id },
          model: null,
          effort: null,
          ...(option === undefined ? {} : { option }),
          asking: { text: "Look", standing: NOBODY },
        });
        const { model, effort, speed } = yield* (yield* Threads).get(threadId);
        return { model, effort, speed };
      });
      const configured = { model: usual, effort: "high", speed: "fast" };
      expect(yield* begin()).toEqual(configured);
      expect(yield* begin("bells/night")).toEqual({ model: own, effort: null, speed: undefined });
      expect(yield* begin("bells/day")).toEqual(configured);
    }),
  );

  it.effect("asks a thread once for each key, and nothing is left of what its plugin undoes", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const atomically = yield* makeAtomically();
      const { id, projectId } = yield* thread();
      const asking = { text: "Is it noon?", standing: NOBODY };
      const undone = yield* Effect.exit(
        atomically(
          Effect.gen(function* () {
            yield* work.send(id, "noon:0", asking);
            yield* work.begin({ title: "Lost", place: { projectId }, ...MODEL, asking });
            return yield* Effect.fail("changed its mind");
          }),
        ),
      );
      const waiting = yield* work.waiting(id, "noon:");
      const before = (yield* askStore((yield* ThreadStore).list)).filter((one) => one.projectId === projectId).length;
      const during = yield* atomically(
        Effect.gen(function* () {
          yield* work.send(id, "noon:1", asking);
          yield* work.send(id, "noon:1", { ...asking, text: "Again" });
          return [yield* work.waiting(id, "noon:"), yield* work.waiting(id, "midnight:")];
        }),
      );
      const items = yield* itemsOf(id).pipe(waitUntil("the answer to what the plugin asked", (all) => all.length >= 4));
      const seen = { undone: undone._tag, waiting, before, during, said: texts(items) };
      expect(seen).toMatchObject({ undone: "Failure", waiting: 0, before: 1, during: [1, 0] });
      expect(seen.said.filter((text) => text === "Is it noon?")).toHaveLength(1);
      expect(seen.said).not.toContain("Again");
    }),
  );

  it.effect("refuses what a person can do something about, and leaves no project behind", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const { id } = yield* projectIn((yield* zone).id, { name: "quay", settings: { providers: { demo: false } } });
      const refused = yield* Effect.flip(
        work.begin({
          title: "Storm",
          place: { parentId: id, environmentIds: [] },
          ...MODEL,
          asking: { text: "Look", standing: NOBODY },
        }),
      );
      const seen = { refused: refused._tag, inside: (yield* (yield* Projects).inside(id)).length };
      expect(seen).toEqual({ refused: "Rejected", inside: 0 });
    }),
  );

  it.effect("keeps to whose word it was, also when the work begins long after", () =>
    Effect.gen(function* () {
      const { work } = yield* has.services;
      const [here, other] = [yield* thread(), yield* thread()];
      yield* ask(here.id, "bells__keep");
      const own = kept;
      const who = yield* reaching([here], "work");
      yield* tellAs(who, here.id, call("bells__keep", {}));
      const [theirs, wasTheirs] = [kept ?? null, isTheirs];
      yield* tellAs(who, here.id, call("bells__keep", {}));
      const isNowTheirs = isTheirs;
      const id = yield* work.begin({
        title: "Later",
        place: { projectId: other.projectId },
        ...MODEL,
        asking: { text: "Look", standing: yield* work.joined([NOBODY, theirs, theirs]) },
      });
      const free = yield* work.begin({
        title: "Mine",
        place: { projectId: other.projectId },
        ...MODEL,
        asking: { text: "Look", standing: yield* work.joined([NOBODY]) },
      });
      yield* Effect.forEach([id, free], atRest);
      const seen = {
        own,
        name: who.name,
        wasTheirs,
        isNowTheirs,
        over: [yield* programsOver(id), yield* programsOver(free)],
      };
      expect(seen.own).toBeNull();
      // What the person's own turn has set up is not a program's to end.
      expect([seen.wasTheirs, seen.isNowTheirs]).toEqual([false, true]);
      expect(seen.over).toEqual([[seen.name], []]);
    }),
  );

  it.effect("gives work inside a project its environments, and makes a project for what has none", () =>
    Effect.gen(function* () {
      const { work, projects } = yield* has.services;
      const env = yield* environment((yield* zone).id);
      const { projectId } = yield* thread([env]);
      const made = yield* projects.make("Tides");
      const seen = {
        env: env.id,
        environments: yield* work.environmentsFor(projectId),
        made: { name: made.name, parentId: made.parentId },
      };
      expect(seen.environments).toEqual([seen.env]);
      expect(seen.made).toEqual({ name: "Tides", parentId: null });
    }),
  );
});
