// @module-tag database
import { waitUntil, waitForSome } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { makeSpawned, processes } from "./support/loft/spawnedServer.ts";
import { CLAUDE, turnOnClaudeIn } from "./support/kits/claude.ts";
import { forFile } from "./support/forFile.ts";

/** In place of Anthropic. It outlasts the server. */
const api = await forFile(makeStandIn({ wordTime: 10 }));
const server = await forFile(makeSpawned());
await forFile(server.start);
await forFile(turnOnClaudeIn(server, api.url));

const until = <A>(what: string, look: () => Effect.Effect<A | undefined, unknown, Scope.Scope>) =>
  waitForSome(what)(Effect.suspend(look));
const begin = Effect.fnUntraced(function* (text: string) {
  return (yield* server.loft["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model: CLAUDE.model,
    engine: CLAUDE.engine,
    effort: null,
    message: { text, attachmentIds: [] },
  })).id;
});
const rested = Effect.fnUntraced(function* (id: ThreadId) {
  return yield* until("the thread at rest", () =>
    Effect.gen(function* () {
      return (yield* server.loft["threads.list"]()).find((thread) => thread.id === id && thread.state !== "running");
    }),
  );
});
const tagsIn = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* server.items(id)).map(({ content }) => content._tag);
});

/** The programs of agents that this server has started, with all that these have started. */
const programs = Effect.fnUntraced(function* () {
  const all = yield* processes;
  const treeOf = (one: (typeof all)[number]): typeof all => [
    one,
    ...all.filter(({ parent }) => parent === one.pid).flatMap(treeOf),
  ];
  const isAgent = ({ command }: (typeof all)[number]) => command.includes("claude-agent-sdk");
  const trees = all.filter(({ parent }) => parent === server.pid()).map(treeOf);
  const ofAgents = trees.filter((tree) => tree.some(isAgent));
  return { count: ofAgents.length, pids: ofAgents.flat().map(({ pid }) => pid) };
});
/** What still runs of them after a while in which nothing comes to its end by itself that a test has them do. */
const leftOf = (pids: ReadonlyArray<number>) => {
  const left = Effect.map(processes, (all) =>
    all.filter(({ pid }) => pids.includes(pid)).map(({ command }) => command),
  );
  return left.pipe(
    waitUntil("the programs to be gone", (commands) => commands.length === 0),
    Effect.timeoutOption("10 seconds"),
    Effect.andThen(left),
  );
};

// The program ends by itself when its server is killed, and Loft has nothing that would end it: these three tell if a
// later version of it stays.
it.live.skipIf(!hasProgram)(
  "leaves no program behind when it is killed, and goes on with a call that waits for a person",
  () =>
    Effect.gen(function* () {
      const tea = JSON.stringify({ name: "Tea", task: "Make it", wait: false });
      // This engine calls what is not listed only from a script.
      const id = yield* begin(
        `! codemode ${JSON.stringify({ code: `// Tea of its own\nreturn await tools.start_project(${tea});` })}`,
      );
      const asked = Effect.fnUntraced(function* () {
        return (yield* server.loft["requests.open"]()).find(({ threadId }) => threadId === id);
      });
      const request = yield* until("the agent to ask", asked);
      // What the program writes down is with Loft a tenth of a second later. Nobody outside can see it: PGlite's files are
      // the server's own.
      // oxlint-disable-next-line loft/tests-wait -- what the program writes down is with Loft a little later, in files that only the server can read
      yield* Effect.sleep("500 millis");
      const { count, pids } = yield* programs();
      expect(count).toBe(1);
      yield* server.kill();
      expect(yield* leftOf(pids)).toEqual([]);

      yield* server.start;
      const again = yield* until("the same question after the restart", asked);
      expect(again.id).toBe(request.id);
      yield* server.loft["requests.answer"]({ requestId: again.id, answer: { _tag: "Approved" } });
      expect(yield* rested(id)).toMatchObject({ state: "idle" });
      expect(yield* tagsIn(id)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    }),
  { tags: ["slow"] },
);

it.live.skipIf(!hasProgram)(
  "tells the agent when it was killed in the middle of an answer, which is asked for again",
  () =>
    Effect.gen(function* () {
      const id = yield* begin("pears ".repeat(3000));
      // A second of an answer that takes half a minute. Killed before the program wrote the question down, it would be
      // asked all of it again.
      yield* server.writes(id, 600);
      const { pids } = yield* programs();
      yield* server.kill();
      expect(yield* leftOf(pids)).toEqual([]);

      yield* server.start;
      expect(yield* rested(id)).toMatchObject({ state: "idle" });
      expect(yield* tagsIn(id)).toEqual(["User", "Restart", "Assistant"]);
    }),
  { tags: ["slow"] },
);

it.live.skipIf(!hasProgram)(
  "leaves no program behind either while its model has said nothing yet",
  () =>
    Effect.gen(function* () {
      api.hush();
      const id = yield* begin("plums");
      yield* until("the model to be asked about plums", () =>
        Effect.sync(() => (JSON.stringify(api.requests).includes("plums") ? true : undefined)),
      );
      // Until the question is written down, or it would be asked anew.
      // oxlint-disable-next-line loft/tests-wait -- what the program writes down is with Loft a little later, in files that only the server can read
      yield* Effect.sleep("500 millis");
      const { count, pids } = yield* programs();
      expect(count).toBeGreaterThan(0);
      yield* server.kill();
      expect(yield* leftOf(pids)).toEqual([]);

      yield* server.start;
      expect(yield* rested(id)).toMatchObject({ state: "idle" });
      expect(yield* tagsIn(id)).toContain("Assistant");
    }),
  { tags: ["slow"] },
);

it.live.skipIf(!hasProgram)("gives its model the words that the inspector shows", () =>
  Effect.gen(function* () {
    const before = api.requests.length;
    const id = yield* begin("hello");
    yield* until("an answer", () =>
      Effect.gen(function* () {
        return (yield* tagsIn(id)).includes("Assistant") ? true : undefined;
      }),
    );
    yield* rested(id);
    const { parts, conversation } = yield* server.loft["context.thread"]({ threadId: id });
    const instructions = parts.filter(({ place }) => place === "instructions");
    const texts = yield* Effect.forEach(
      instructions,
      ({ place, id: part }) => server.loft["context.part"]({ threadId: id, place, id: part }),
      { concurrency: "unbounded" },
    );
    const asked = JSON.stringify(api.requests.slice(before));
    expect(instructions.length).toBeGreaterThan(2);
    for (const text of texts) {
      expect(asked).toContain(JSON.stringify(text).slice(1, -1));
    }
    expect(parts.filter(({ place }) => place === "tools").map(({ id: tools }) => tools)).toContain("loft");
    expect(conversation.map(({ kind }) => kind)).toEqual(["person", "answer"]);
  }),
);

it.live.skipIf(!hasProgram)("has what its model was given of a call and of its result, with their sizes", () =>
  Effect.gen(function* () {
    const input = { at: "workspace", command: "echo plums and figs | tr a-z A-Z" };
    const before = api.requests.length;
    const id = yield* begin(`! bash ${JSON.stringify(input)}`);
    yield* until("the end of its call", () =>
      Effect.gen(function* () {
        return (yield* tagsIn(id)).length >= 4 ? true : undefined;
      }),
    );
    yield* rested(id);
    const { conversation } = yield* server.loft["context.thread"]({ threadId: id });
    const items = yield* server.items(id);
    const read = Effect.fnUntraced(function* (kind: "call" | "result", tag: "Assistant" | "ToolResult") {
      const { position } = yield* Effect.fromNullishOr(items.find(({ content }) => content._tag === tag));
      return (yield* server.loft["context.piece"]({ threadId: id, position, kind, index: 0 })).text;
    });
    const result = yield* read("result", "ToolResult");
    expect(result).toContain("PLUMS AND FIGS");
    expect(JSON.stringify(api.requests.slice(before))).toContain(JSON.stringify(result).slice(1, -1));
    const sizes = Object.fromEntries(conversation.map(({ kind, count, size }) => [kind, [count, size]]));
    expect(sizes["result"]).toEqual([1, new TextEncoder().encode(result).length]);
    expect(yield* read("call", "Assistant")).toContain(JSON.stringify(input.command));
    expect(sizes["call"]?.[0]).toBe(1);
  }),
);

it.live.skipIf(!hasProgram)("ends its programs when it stops", () =>
  Effect.gen(function* () {
    yield* rested(yield* begin("hello"));
    const { count, pids } = yield* programs();
    expect(count).toBeGreaterThan(0);
    process.kill(server.pid(), "SIGTERM");
    expect(yield* leftOf([server.pid(), ...pids])).toEqual([]);
  }),
);
