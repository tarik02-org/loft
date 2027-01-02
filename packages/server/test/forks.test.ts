// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitForSome } from "@loft/domain/testing/waiting";
import { EngineId } from "@loft/domain/Engine";
import { PluginId } from "@loft/domain/Plugin";
import * as Thread from "@loft/domain/Thread";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { History } from "../src/history/History.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Search } from "../src/search/Search.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { chooseVersion, editMessage } from "../src/actions/turning.ts";
import { automate, automating, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { attach, environment, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, untilMade, utf8 } from "./support/plain.ts";
import { WITH_MEMORY, remembering } from "./support/kits/memoryKit.ts";
import { childrenOf, itemsOf } from "./support/threads.ts";
import { everywhereSays, ofTool } from "./support/policies.ts";

/** It counts its calls, and begins again in each session, as some models do. */
const counting = ServerPlugin.make({
  id: "counting",
  name: "counting",
  description: "An engine for tests.",
  layer: Engines.addMade(
    Effect.succeed(makeSimpleEngine({ id: "counting", store: new Map(), countsCalls: true, keeps: "at once" })),
  ),
});

const turnsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const history = yield* History;
  return (yield* history.turns(yield* history.branch(id), { size: { turns: 9, items: 99 } })).turns;
});
const asked = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : []));
const lastAnswer = (items: ReadonlyArray<Thread.Item>) => {
  const last = items.findLast(({ content }) => content._tag === "Assistant")?.content;
  return last?._tag === "Assistant" ? last.text : "";
};
/** All that a thread shows, once its agent rests and has answered. */
const rested = (id: Thread.ThreadId) =>
  waitForSome("the thread at rest after an answer")(
    Effect.gen(function* () {
      const { state } = yield* (yield* Threads).get(id);
      const items = yield* itemsOf(id);
      return state !== "running" && items.at(-1)?.content._tag === "Assistant" ? items : undefined;
    }),
  );
const positionOf = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  const found = (yield* itemsOf(id)).find(({ content }) => content._tag === "User" && content.text === text);
  return found?.position ?? 0;
});
/** Edits, and waits for the agent to have the message: until then the thread rests, and ends with an earlier answer. */
const sendInstead = Effect.fnUntraced(function* (id: Thread.ThreadId, edited: Thread.EditMessage) {
  const last = (yield* itemsOf(id)).at(-1)?.position ?? 0;
  yield* editMessage(id, edited);
  yield* waitForSome("the message that was sent instead")(
    Effect.map(itemsOf(id), (items) =>
      items.some(({ position, content }) => position > last && content._tag === "User") ? true : undefined,
    ),
  );
});
const edit = Effect.fnUntraced(function* (id: Thread.ThreadId, from: string, to: string) {
  yield* sendInstead(id, { position: yield* positionOf(id, from), message: { text: to, attachmentIds: [] } });
});
const placesOf = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    return (yield* (yield* Threads).versions(id)).places;
  });
/** Shows the version of a message with a number, from 0 on. */
const choose = Effect.fnUntraced(function* (id: Thread.ThreadId, place: number, version: number) {
  yield* chooseVersion(id, (yield* placesOf(id))[place]?.branchIds[version] ?? Thread.BranchId.make(""));
});
const askedIn = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    return (yield* (yield* Requests).open).find(({ threadId }) => threadId === id);
  });
const known = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  yield* say(id, "?");
  return lastAnswer(yield* rested(id));
});

const remind = (title: string) => call("schedule", { title, message: "say it", in_minutes: 60 });
const askChild = (more: Record<string, unknown>) => call("delegate", { title: "t", task: "?", ...more });
const usageOf = (turns: ReadonlyArray<Thread.Turn>) => turns.map(({ usage }) => usage);
const kindsIn = ({ id }: Thread.Thread) => Effect.map(itemsOf(id), (items) => items.map(({ content }) => content._tag));

layer(LoftTest({ plugins: [counting, ...WITH_MEMORY, ...WITH_AUTOMATIONS] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("goes from one version of a message to another, each with what came of it, and goes on there", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      yield* say(id, "one");
      yield* say(id, "after one");
      yield* edit(id, "one", "two");
      yield* rested(id);
      yield* edit(id, "two", "three");
      yield* rested(id);
      const numbers = Effect.map(placesOf(id), (places) =>
        places.map(({ shown, branchIds }) => `${shown + 1}/${branchIds.length}`),
      );
      const third = { texts: asked(yield* itemsOf(id)), numbers: yield* numbers };
      yield* threads.update(id, { unread: false });
      yield* choose(id, 0, 0);
      const first = { texts: asked(yield* itemsOf(id)), numbers: yield* numbers };
      const { unread, state } = yield* threads.get(id);
      const knownInFirst = yield* known(id);
      yield* choose(id, 0, 1);
      const seen = { third, first, unread, state, knownInFirst, second: asked(yield* itemsOf(id)) };
      expect(seen.third).toEqual({ texts: ["test", "three"], numbers: ["3/3"] });
      expect(seen.first).toEqual({ texts: ["test", "one", "after one"], numbers: ["1/3"] });
      // To look at another version is nothing new, and no work.
      expect(seen).toMatchObject({ unread: false, state: "idle", second: ["test", "two"] });
      expect(seen.knownInFirst).toMatch(/test.*one.*after one/s);
      expect(seen.knownInFirst).not.toMatch(/two|three/);
    }),
  );

  it.effect("finds versions below a version as they were left", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* say(id, "a");
      yield* say(id, "b");
      yield* edit(id, "b", "b2");
      yield* rested(id);
      // The very first message can be edited too.
      yield* edit(id, "test", "other");
      yield* rested(id);
      const inOther = { texts: asked(yield* itemsOf(id)), places: (yield* placesOf(id)).length };
      yield* choose(id, 0, 0);
      const back = asked(yield* itemsOf(id));
      yield* choose(id, 1, 0);
      const inner = asked(yield* itemsOf(id));
      yield* choose(id, 0, 1);
      yield* choose(id, 0, 0);
      const seen = { inOther, back, inner, again: asked(yield* itemsOf(id)) };
      expect(seen).toEqual({
        inOther: { texts: ["other"], places: 1 },
        back: ["test", "a", "b2"],
        inner: ["test", "a", "b"],
        again: ["test", "a", "b"],
      });
    }),
  );

  it.effect(
    "stops the agent for an edit, with what it asks, and refuses one of what is not the person's before that",
    () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* everywhereSays(ofTool("automation/schedule", "ask"));
        yield* start(id, call("schedule", { title: "Tea", message: "say that it is ready", in_minutes: 60 }));
        yield* waitForSome("the agent to ask")(askedIn(id));
        const answer = (yield* itemsOf(id)).find(({ content }) => content._tag === "Assistant")?.position ?? 0;
        const message = { text: "never mind", attachmentIds: [] };
        const refused = yield* Effect.flip(editMessage(id, { position: answer, message }));
        const still = (yield* askedIn(id)) !== undefined;
        const position = (yield* itemsOf(id)).findLast(({ content }) => content._tag === "User")?.position ?? 0;
        yield* sendInstead(id, { position, message });
        const after = yield* rested(id);
        const waits = yield* askedIn(id);
        yield* choose(id, 0, 0);
        const turns = yield* turnsOf(id);
        const seen = { refused: refused._tag, still, after: asked(after), waits, old: turns.at(-1)?.state };
        expect(seen).toEqual({
          refused: "NotFound",
          still: true,
          after: ["test", "never mind"],
          waits: undefined,
          old: "stopped",
        });
      }),
  );

  it.effect(
    "edits a message with its files, for the model that was chosen since, and leaves nothing of one that cannot be sent",
    () =>
      Effect.gen(function* () {
        const threads = yield* Threads;
        const { id } = yield* thread();
        const file = yield* attach("notes.txt", utf8("remember the milk"));
        const source = { id: "page", title: "A page", source: null, url: null, text: "seen", attachmentIds: [] };
        yield* threads.enqueue(id, { source: "user", text: "look", attachmentIds: [file.id], captures: [source] });
        yield* (yield* AgentRunner).wake(id);
        yield* waitForSome("the message with the image")(
          Effect.map(positionOf(id, "look"), (position) => (position > 0 ? position : undefined)),
        );
        yield* rested(id);
        const position = yield* positionOf(id, "look");
        const message = { text: "look closer", attachmentIds: [file.id], captures: [source] };
        yield* threads.update(id, {
          model: ModelId.make("simple/echo"),
          engine: EngineId.make("counting"),
          effort: null,
        });
        yield* sendInstead(id, { position, message });
        const items = yield* rested(id);
        const { model, engine } = yield* threads.get(id);
        const before = yield* threads.get(id);
        yield* (yield* Plugins).turn(PluginId.make("counting"), false);
        const off = yield* Effect.flip(threads.edit(id, { position: yield* positionOf(id, "look closer"), message }));
        yield* (yield* Plugins).turn(PluginId.make("counting"), true);
        const seen = {
          sent: items.flatMap(({ content }) =>
            content._tag === "User" && content.text.startsWith("look") ? [content] : [],
          ),
          thread: { model, engine, state: before.state },
          off: off._tag,
          // What could not be sent has left nothing.
          versions: (yield* placesOf(id)).map(({ branchIds }) => branchIds.length),
        };
        expect(seen.sent).toMatchObject([
          { text: "look closer", attachments: [{ name: "notes.txt" }], captures: [{ title: "A page", text: "seen" }] },
        ]);
        expect(seen).toMatchObject({
          thread: { model: ModelId.make("simple/echo"), engine: "counting", state: "idle" },
          off: "Rejected",
          versions: [2],
        });
      }),
  );

  it.effect("asks again for a call that has the ID of one that another version made", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* threads.start("user", {
        place: { parentId: null, environmentIds: [] },
        engine: EngineId.make("counting"),
        model: ModelId.make("simple/echo"),
        effort: null,
        message: { text: "hello", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(id);
      yield* rested(id);
      yield* everywhereSays(ofTool("automation/schedule", "ask"));
      yield* start(id, remind("Tea"));
      const first = yield* waitForSome("the first question")(askedIn(id));
      yield* (yield* Requests).answer(first.id, { _tag: "Approved" });
      yield* rested(id);
      yield* edit(id, remind("Tea"), remind("Bomb"));
      const second = yield* waitForSome("the question of the other version")(askedIn(id));
      yield* (yield* Requests).answer(second.id, { _tag: "Declined" });
      const items = yield* rested(id);
      const scheduled = (yield* (yield* automating).list).filter(({ destination }) =>
        destination._tag === "Thread" ? destination.threadId === id : false,
      );
      const seen = { isOther: first.id !== second.id, items, made: scheduled.map(({ title }) => title) };

      expect(seen.isOther).toBe(true);
      expect(seen.made).toEqual(["Tea"]);
      // The result is found by the name of its call.
      const made = seen.items.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []));
      const results = seen.items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []));
      expect(results.map(({ callId }) => callId)).toEqual(made.map(({ callId }) => callId));
      expect(results).toMatchObject([{ isError: true }]);
    }),
  );

  it.effect("stops subagents that were asked for after the place, and hears of the others in the new branch", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* start(id, `& $ : early; echo > ${env.cwd}/early; ${untilMade(`${env.cwd}/go`)}; echo kept`);
      yield* linesIn(`${env.cwd}/early`, 1);
      yield* waitForSome("the thread at rest")(
        Effect.map(threads.get(id), ({ state }) => (state === "idle" ? true : undefined)),
      );
      yield* start(id, `& $ echo > ${env.cwd}/late; sleep 60`);
      yield* linesIn(`${env.cwd}/late`, 1);
      yield* edit(id, `& $ echo > ${env.cwd}/late; sleep 60`, "something else");
      const states = (yield* childrenOf(id)).map(({ state }) => state);
      yield* make(`${env.cwd}/go`);
      const reports = yield* waitForSome("the report of its subagent")(
        Effect.map(itemsOf(id), (items) => (reportsIn(items).length > 0 ? reportsIn(items) : undefined)),
      );
      yield* rested(id);
      const seen = { states, reports, texts: asked(yield* itemsOf(id)).slice(2) };
      expect(seen.states).toEqual(["running", "idle"]);
      expect(seen.reports).toMatchObject([{ state: "done" }]);
      expect(seen.reports[0]?.title).toContain("early");
      expect(seen.texts).toEqual(["something else"]);
    }),
  );

  it.effect("tells a branch what a subagent answered while another was shown, once, with the next message", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* start(id, `& $ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
      yield* linesIn(`${env.cwd}/log`, 1);
      yield* waitForSome("the thread at rest")(
        Effect.map(threads.get(id), ({ state }) => (state === "idle" ? true : undefined)),
      );
      yield* say(id, "meanwhile");
      yield* make(`${env.cwd}/go`);
      yield* waitForSome("the report of its subagent")(
        Effect.map(itemsOf(id), (items) => (reportsIn(items).length > 0 ? true : undefined)),
      );
      yield* rested(id);
      yield* edit(id, "meanwhile", "instead");
      const withReport = Effect.map(itemsOf(id), (items) => (reportsIn(items).length > 0 ? items : undefined));
      yield* waitForSome("the report in the other version")(withReport);
      const edited = yield* rested(id);
      yield* say(id, "more");
      const seen = { edited, after: yield* rested(id) };
      const inOrder = seen.edited.flatMap(({ content }) =>
        content._tag === "Report" ? ["report"] : content._tag === "User" ? [content.text] : [],
      );
      expect(inOrder.slice(-2)).toEqual(["instead", "report"]);
      expect(reportsIn(seen.after)).toHaveLength(1);
    }),
  );

  it.effect("takes what waited after the edited message, and brings automations and events to what is shown", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* Threads;
      const automations = yield* automating;
      const { id } = yield* thread();
      yield* say(id, "first");
      const made = yield* automate({
        projectId: null,
        title: "Look",
        prompt: "what is new",
        trigger: { _tag: "Request", proof: null, filters: [] },
        destination: { _tag: "Thread", threadId: id },
        isOn: true,
      });
      // As if what runs the agent had been gone: they wait, and nothing works on them. Written at once, as what looks for
      // work that was left would begin it in between.
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* threads.enqueue(id, { source: "user", text: "waited one" });
          yield* threads.enqueue(id, { source: "user", text: "waited two" });
          yield* threads.setState(id, "failed");
        }),
      );
      yield* edit(id, "first", "edited");
      yield* waitForSome("all four messages in the thread")(
        Effect.map(itemsOf(id), (items) => (asked(items).length === 4 ? true : undefined)),
      );
      yield* rested(id);
      const order = asked(yield* itemsOf(id));
      const forked = yield* threads.fork(id);
      yield* automations.runNow(made.id);
      yield* waitForSome("the message of the automation")(
        Effect.map(itemsOf(id), (items) => (asked(items).includes("what is new") ? true : undefined)),
      );
      yield* rested(id);
      const happening = {
        _tag: "Gap",
        server: "github",
        event: "pull_request.merged",
        notes: [],
      };
      yield* Effect.orDie(sql`
        INSERT INTO thread_wakes (thread_id, key, same, happening, created_at) VALUES (${id}, 'k', 'k', ${JSON.stringify(happening)}, ${yield* now})
      `);
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      const woken = yield* waitForSome("what woke the thread")(
        Effect.map(itemsOf(id), (items) => (items.some(({ content }) => content._tag === "Wake") ? true : undefined)),
      );
      yield* rested(id);
      const inFork = yield* itemsOf(forked.id);
      yield* choose(id, 0, 0);
      const inOld = yield* itemsOf(id);
      yield* automations.remove(made.id);
      const seen = { order, woken, inFork: asked(inFork), inOld: inOld.map(({ content }) => content._tag) };
      expect(seen.order).toEqual(["test", "edited", "waited one", "waited two"]);
      expect(seen.woken).toBe(true);
      expect(seen.inFork).toEqual(seen.order);
      expect(seen.inOld).toEqual(["User", "Assistant", "User", "Assistant"]);
    }),
  );

  it.effect("names a fork by what it is from, and forgets that with it, but not what it shows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* Threads;
      const search = yield* Search;
      const history = yield* History;
      const { id, title } = yield* thread();
      yield* say(id, "pomegranate");
      yield* say(id, "quince");
      const at = yield* positionOf(id, "pomegranate");
      const fork = yield* threads.fork(id, at);
      const again = yield* threads.fork(fork.id);
      const before = usageOf(yield* turnsOf(id));
      yield* edit(id, "quince", "medlar");
      yield* rested(id);
      yield* choose(id, 0, 0);
      const after = usageOf(yield* turnsOf(id));
      yield* Effect.orDie(sql`DELETE FROM threads WHERE id = ${id}`);
      yield* history.collect;
      const found = yield* search.find({ words: "pomegranate", who: "person" });
      const gone = yield* search.find({ words: "quince", who: "person" });
      const seen = {
        title,
        titles: [fork.title, again.title],
        from: fork.forkedFrom,
        origin: { threadId: id, position: at },
        fromFork: again.forkedFrom?.threadId === fork.id,
        shown: (yield* itemsOf(fork.id)).map(({ content }) => content._tag),
        orphan: (yield* threads.get(fork.id)).forkedFrom,
        known: yield* known(fork.id),
        found: found.threads.length,
        gone: gone.threads.length,
        usage: [before, after],
      };
      expect(seen.titles).toEqual([`${seen.title} fork`, `${seen.title} fork 2`]);
      expect(seen.from).toEqual(seen.origin);
      expect(seen).toMatchObject({ fromFork: true, orphan: null, found: 1, gone: 0 });
      // It ends with what was chosen, though that is a message without its answer.
      expect(seen.shown).toEqual(["User", "Assistant", "User"]);
      expect(seen.known).toContain("pomegranate");
      expect(seen.known).not.toMatch(/quince|medlar/);
      // Looking at another version costs nothing.
      expect(seen.usage[0]).toEqual(seen.usage[1]);
    }),
  );

  it.effect(
    "forks in the middle of a turn with the results of the calls that are open there, and not before they are done",
    () =>
      Effect.gen(function* () {
        const threads = yield* Threads;
        const env = yield* environment((yield* zone).id);
        const { id } = yield* thread([env]);
        yield* start(id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}; echo printed`);
        yield* linesIn(`${env.cwd}/log`, 1);
        const calling = (yield* itemsOf(id)).findLast(({ content }) => content._tag === "Assistant")?.position ?? 0;
        const early = yield* Effect.flip(threads.fork(id, calling));
        const done = yield* threads.fork(id);
        const whileWorking = yield* kindsIn(done);
        const state = (yield* threads.get(id)).state;
        yield* threads.enqueue(done.id, { source: "user", text: `$ echo > ${env.cwd}/go` });
        yield* (yield* AgentRunner).wake(done.id);
        yield* rested(id);
        const seen = {
          early: early._tag,
          whileWorking,
          state,
          after: yield* kindsIn(yield* threads.fork(id, calling)),
        };
        expect(seen).toEqual({
          early: "Rejected",
          whileWorking: ["User", "Assistant", "User"],
          state: "running",
          after: ["User", "Assistant", "User", "Assistant", "ToolResult"],
        });
      }),
  );

  it.effect("lists memories anew for another branch, and not for the next message of the same", () =>
    Effect.gen(function* () {
      const memories = yield* remembering;
      const { id } = yield* thread();
      yield* say(id, "one");
      const listed = Effect.flatMap(Contexts, (contexts) =>
        contexts.text({ threadId: id, place: "instructions", id: "memory/list" }),
      );
      yield* memories.apply({
        message: "Learned",
        changes: [
          {
            _tag: "Create",
            name: "likes-quinces",
            description: "About fruit",
            body: "Quinces.",
            type: "user",
            scope: { _tag: "Global" },
          },
        ],
      });
      yield* say(id, "more");
      const same = yield* listed;
      yield* edit(id, "one", "two");
      yield* rested(id);
      const seen = { same, other: yield* listed };
      expect(seen.same).not.toContain("likes-quinces");
      expect(seen.other).toContain("likes-quinces");
    }),
  );

  it.effect("starts a subagent that knows the conversation up to the call, if it is told to", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* say(id, "the word is persimmon");
      yield* start(id, askChild({ with_conversation: true }));
      yield* waitForSome("the first report")(
        Effect.map(itemsOf(id), (items) => (reportsIn(items).length === 1 ? true : undefined)),
      );
      yield* rested(id);
      yield* start(id, askChild({}));
      const reports = yield* waitForSome("the second report")(
        Effect.map(itemsOf(id), (items) => (reportsIn(items).length === 2 ? reportsIn(items) : undefined)),
      );
      const children = yield* childrenOf(id);
      const answers = { texts: reports.map(({ text }) => text), from: children.map(({ forkedFrom }) => forkedFrom) };
      expect(answers.texts[0]).toContain("persimmon");
      expect(answers.texts[1]).not.toContain("persimmon");
      // It is a subagent, and no fork that a person made.
      expect(answers.from).toEqual([null, null]);
    }),
  );
});
