// @module-tag database
import type { Fragment } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Projects } from "@loft/plugin/server/Projects";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Threads } from "@loft/plugin/server/Threads";
import type { Quoted } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import type { Reach } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";
import { ask, askHidden } from "./support/tools.ts";

/** What the tools of the plugin have found, for the test to look at. */
let quoted: Quoted | undefined;
let reach: Reach | undefined;
let readable: ReadonlySet<ThreadId> = new Set();
let read: ((place: Fragment) => ReturnType<Threads["Service"]["passage"]>) | undefined;

const diaryPlugin = ServerPlugin.make({
  id: "diary",
  name: "Diary",
  description: "",
  layer: Tools.addMade(
    Effect.gen(function* () {
      const references = yield* Threads;
      const reaches = yield* Work;
      const projects = yield* Projects;
      read = references.passage;
      return {
        instructions: "",
        tools: [
          PluginTool.make({
            name: "recall",
            category: "read",
            description: "",
            input: Schema.Struct({}),
            isRepeating: true,
            run: () => Effect.succeed("ebb and flood at once"),
          }),
          PluginTool.make({
            name: "look",
            category: "read",
            description: "",
            input: Schema.Struct({}),
            run: () => Effect.succeed("spring tides come late"),
          }),
          PluginTool.make({
            name: "why",
            category: "read",
            description: "",
            input: Schema.Struct({ reason: Schema.String }),
            run: Effect.fnUntraced(function* ({ reason }, { callId }) {
              const { threadId } = yield* Caller;
              quoted = yield* references.quoted({ threadId, callId }, reason);
              return "looked";
            }),
          }),
          PluginTool.make({
            name: "reach",
            category: "read",
            description: "",
            input: Schema.Struct({ threads: Schema.Array(ThreadId) }),
            run: Effect.fnUntraced(function* ({ threads }, { callId }) {
              const { threadId } = yield* Caller;
              reach = yield* reaches.reachOf({ threadId, callId });
              readable = yield* reach.threads(threads);
              return `${(yield* projects.list).length > 0 ? "some" : "no"} projects`;
            }),
          }),
        ],
      };
    }),
  ),
});

layer(LoftTest({ plugins: [diaryPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("finds where words were said, and not where a tool only repeats them", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* say(id, "the tide turns at noon");
      yield* ask(id, "diary__recall");
      yield* ask(id, "diary__look");
      const why = (reason: string) =>
        Effect.map(askHidden(id, "diary__why", { reason }), () => ({
          isQuoted: quoted?.isQuoted,
          place: quoted?.reference,
        }));
      const said = yield* why("“the tide turns at noon”");
      const again = said.place === undefined || read === undefined ? undefined : yield* read(said.place);
      const isQuoted = {
        said: said.isQuoted,
        words: again?.words,
        looked: (yield* why("“spring tides come late”")).isQuoted,
        repeated: (yield* why("“ebb and flood at once”")).isQuoted,
      };
      expect(isQuoted).toEqual({ said: true, words: "the tide turns at noon", looked: true, repeated: false });
    }),
  );

  it.effect("says what a program outside reaches, and that nothing is out of reach for the person", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const [one, two] = [yield* projectIn(zoneId), yield* projectIn(zoneId)];
      const [here, beside, other] = [yield* thread([], one.id), yield* thread([], one.id), yield* thread([], two.id)];
      const threads = [here.id, beside.id, other.id];
      const look = () =>
        reach === undefined
          ? undefined
          : {
              isForOutside: reach.isForOutside,
              projects: [here, other].map(({ projectId }) => reach?.hasProject(projectId)),
              zone: reach.hasZone(zoneId),
              readable: threads.map((id) => readable.has(id)),
            };
      yield* ask(here.id, "diary__reach", { threads });
      const own = look();
      const result = resultOf(
        yield* tellAs(yield* reaching([here], "work"), here.id, call("diary__reach", { threads })),
      );
      const seen = { own, outside: look(), text: result?.text };
      expect(seen.text).toBe("some projects");
      expect(seen.own).toEqual({
        isForOutside: false,
        projects: [true, true],
        zone: true,
        readable: [true, true, true],
      });
      expect(seen.outside).toEqual({
        isForOutside: true,
        projects: [true, false],
        zone: false,
        readable: [true, false, false],
      });
    }),
  );
});
