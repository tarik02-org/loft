// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import { modern } from "@loft/mcp/testing/servers";
import { letGo, makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { sendMessage } from "../src/actions/sendMessage.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { History } from "../src/history/History.ts";
import { atRest } from "../src/patientStop.ts";
import { Threads } from "../src/threads/Threads.ts";
import { leftCall, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, startAnother, stopServer } from "./support/loft/loftTest.ts";
import { added, answer, asked, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { call } from "./support/plain.ts";
import { EVERYTHING, ofOwn, ofTool } from "./support/policies.ts";

// Two servers on one database, and the first gives over to the second while an agent there waits for what nobody else
// can go on with.

/** What the tool of the plugin has done, and until when it takes. */
const kiln = { fired: 0, cooled: 0, isDone: Latch.makeUnsafe() };
const reading = { begun: 0, finish: Latch.makeUnsafe() };
const kilnPlugin = ServerPlugin.make({
  id: "kiln",
  name: "Kiln",
  description: "",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      tools: [
        PluginTool.make({
          name: "heat",
          knownAs: "heat",
          description: "Reads the temperature",
          input: Schema.Struct({}),
          category: "read",
          run: () =>
            Effect.gen(function* () {
              reading.begun += 1;
              yield* reading.finish.await;
              return "hot";
            }),
        }),
        PluginTool.make({
          name: "fire",
          knownAs: "fire",
          description: "Fires a pot",
          input: Schema.Struct({}),
          category: "dangerous",
          run: () =>
            Effect.gen(function* () {
              kiln.fired += 1;
              yield* kiln.isDone.await;
              return "done";
            }).pipe(Effect.onInterrupt(() => Effect.sync(() => void (kiln.cooled += 1)))),
        }),
      ],
    }),
  ),
});
const WITH_KILN = { plugins: [kilnPlugin] };

class Second extends Context.Service<Second, Effect.Success<ReturnType<typeof startAnother>>>()("test/Second") {}
const onSecond = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flatMap(Second, ({ run }) => run(effect));

const itemsOf = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* Threads;
    const { state } = yield* threads.get(id);
    return { state, contents: (yield* (yield* History).itemsAfter(id, 0)).map(({ content }) => content) };
  });
type Seen = Effect.Success<ReturnType<typeof itemsOf>>;
const answersIn = ({ contents }: Seen) => contents.filter(({ _tag }) => _tag === "Assistant").length;
const rested = (id: Thread.ThreadId, answers: number) =>
  itemsOf(id).pipe(
    waitUntil(`thread ${id} at rest with ${answers} answers`, (seen) => {
      return seen.state !== "running" && answersIn(seen) >= answers;
    }),
  );
const resultIn = ({ contents }: Seen) => contents.find((content) => content._tag === "ToolResult");

/** An agent on the first server at a call that has begun outside, and only ends once it is let go. */
const atCall = Effect.fnUntraced(function* (which: "plugin" | "script" | "server") {
  const workshop = makeWorkshop();
  const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
  kiln.fired = 0;
  kiln.cooled = 0;
  kiln.isDone.closeUnsafe();
  const id = yield* onServer(
    Effect.gen(function* () {
      const { zoneId, started } = yield* zoned(...EVERYTHING);
      const { name } = yield* added(url, [zoneId]);
      yield* start(
        started.id,
        {
          plugin: call("fire", {}),
          script: call("codemode", { code: `return await tools.${name}__send({});` }),
          server: call(`${name}__send`, {}),
        }[which],
      );
      return started.id;
    }),
  );
  const begun = () => workshop.calls.length + kiln.fired;
  yield* Effect.sync(begun).pipe(waitUntil("the call to begin outside", (count) => count === 1));
  return {
    id,
    /** How often it was made, and how often it was cut off. */
    seen: () => ({ begun: begun(), cut: workshop.cancelled + kiln.cooled }),
    end: Effect.sync(() => {
      letGo(workshop);
      kiln.isDone.openUnsafe();
    }),
  };
});

/** Has the first server give over, as the launcher does, and end after that. Answers once the other one has its threads. */
const givingOver = Effect.gen(function* () {
  // Also after a test that failed halfway: the next one begins with a first server that is there.
  yield* Effect.addFinalizer(() => restart(WITH_KILN));
  const { id } = yield* onServer(thread());
  const giving = yield* Effect.forkChild(Effect.andThen(onServer(atRest(Effect.void)), stopServer), {
    startImmediately: true,
  });
  yield* onSecond(sendMessage(id, { text: "to the next one", attachmentIds: [] }));
  yield* onSecond(rested(id, 2));
  return giving;
});

layer(Layer.provideMerge(Layer.effect(Second, startAnother(WITH_KILN)), LoftThatStops(WITH_KILN)), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("resumes a plugin read and pending approvals for a plugin and a file in the same script", () =>
    Effect.gen(function* () {
      kiln.fired = 0;
      yield* kiln.isDone.open;
      const { id, pending } = yield* onServer(
        Effect.gen(function* () {
          const { started } = yield* zoned(
            ofTool("kiln/fire", "ask"),
            ofOwn("files.change", "ask"),
            ofTool("kiln/heat", "allow"),
          );
          const code = `const [heat] = await Promise.all([tools.heat({}), tools.fire({}), tools.write({path: "pot", content: "clay"})]);
          return heat + " " + await tools.read({path: "pot"});`;
          yield* start(started.id, call("codemode", { code }));
          return { id: started.id, pending: yield* asked(started, 2) };
        }),
      );
      const reads = Effect.sync(() => reading.begun);
      yield* reads.pipe(waitUntil("the first read", (n) => n === 1));
      const giving = yield* givingOver;
      yield* Fiber.join(giving);
      yield* reads.pipe(waitUntil("the read on the next server", (n) => n === 2));
      expect(kiln.fired).toBe(0);
      yield* reading.finish.open;
      yield* onSecond(Effect.forEach(pending, (request) => answer(request, { _tag: "Approved" })));
      expect(resultIn(yield* onSecond(rested(id, 3)))).toMatchObject({ isError: false, text: "hot clay" });
      expect(kiln.fired).toBe(1);
    }),
  );

  it.effect.each(["server", "script", "plugin"] as const)("lets a call end that nobody can go on with: %s", (which) =>
    Effect.gen(function* () {
      const { end, id, seen } = yield* atCall(which);
      const giving = yield* givingOver;
      // The other one shows it at work meanwhile, and does not touch it.
      expect((yield* onSecond(itemsOf(id))).state).toBe("running");
      expect({ ...seen(), hasEnded: giving.pollUnsafe() !== undefined }).toEqual({
        begun: 1,
        cut: 0,
        hasEnded: false,
      });
      yield* end;
      yield* Fiber.join(giving);
      const after = yield* onSecond(rested(id, 3));
      expect(resultIn(after)).toMatchObject({ isError: false, text: expect.stringContaining("done") });
      expect(seen()).toEqual({ begun: 1, cut: 0 });
    }),
  );

  it.effect("lets one end that its agent went on without, and has the other one tell the agent", () =>
    Effect.gen(function* () {
      const { end, id, seen } = yield* atCall("server");
      yield* onServer(
        Effect.gen(function* () {
          yield* sendMessage(id, { text: "meanwhile", attachmentIds: [] });
          yield* leftCall(id);
          yield* rested(id, 3);
        }),
      );
      const giving = yield* givingOver;
      expect(seen()).toEqual({ begun: 1, cut: 0 });
      yield* end;
      yield* Fiber.join(giving);
      const after = yield* onSecond(
        itemsOf(id).pipe(waitUntil("what the call came to", (now) => now.state !== "running" && answersIn(now) >= 4)),
      );
      expect(after.contents.find(({ _tag }) => _tag === "Outcome")).toMatchObject({
        state: "done",
        text: expect.stringContaining("done"),
      });
      expect(seen()).toEqual({ begun: 1, cut: 0 });
    }),
  );

  it.effect("stops such a call where it goes on, for a person at the other server", () =>
    Effect.gen(function* () {
      const { id, seen } = yield* atCall("server");
      const giving = yield* givingOver;
      expect(seen()).toEqual({ begun: 1, cut: 0 });
      yield* onSecond(Effect.flatMap(AgentRunner, ({ stop }) => stop(id)));
      yield* Fiber.join(giving);
      yield* Effect.sync(seen).pipe(waitUntil("the call to be cut off", ({ cut }) => cut === 1));
      const after = yield* onSecond(rested(id, 2));
      expect(resultIn(after)).toMatchObject({ stopped: true });
      expect(seen()).toEqual({ begun: 1, cut: 1 });
    }),
  );
});
