// @module-tag database
import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { now } from "@loft/database/time";
import { expect, layer } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { MarkStore } from "../src/history/MarkStore.ts";
import { MarkStoreLive } from "../src/history/MarkStoreLive.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { ANNA, chats, chatStore, makeQuay, ME, QUAY, WITH_CHAT } from "./support/kits/chatKit.ts";
import { programsOver } from "./support/kits/outsideAccess.ts";
import { askedBy, environment, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { resultOf } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { configure } from "./support/saidSettings.ts";
import { itemsOf } from "./support/threads.ts";

// Where the ceiling of others ends: what they report in a chat is worked on with the rights of a project. All else of
// reports is in `plugins/chat/test/reports.test.ts`.

const quay = await forFile(makeQuay());

const rested = (id: ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil("the agent to rest", ({ state }) => state !== "running"),
  );
const threadsNamed = (title: string) =>
  Effect.map(
    Effect.flatMap(ThreadStore, ({ list }) => ask(list)),
    (all) => all.filter((one) => one.title === title),
  );
const begun = (title: string) =>
  Effect.map(threadsNamed(title), ([own]) => own).pipe(waitForSome(`the thread ${title}`));

/**
 * Somebody says these in a channel that an agent reads in batches, which goes no further for them than to read. Its
 * agent then does what is written for it.
 */
const channelOf = Effect.fnUntraced(function* (
  name: string,
  ...said: ReadonlyArray<string | { readonly files: ReadonlyArray<string> }>
) {
  yield* quay.isHeard.pipe(waitUntil("the chat to be heard", (is) => is));
  const direct = yield* quay.direct(ME);
  const { code } = yield* (yield* chats).link(QUAY);
  yield* quay.says(direct, code);
  // In the zone of the chat: nothing goes from one into another.
  const { zoneId } = yield* (yield* Projects).get((yield* thread()).projectId);
  const product = yield* thread([yield* environment(zoneId)]);
  const channel = yield* quay.channelNamed(name);
  const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
  const says = { hears: { _tag: "Bundled", minutes: 1 }, reportsTo: product.projectId } as const;
  yield* Effect.orDie((yield* chatStore).rules.set(QUAY, { about, says }));
  for (const one of said) {
    yield* typeof one === "string" ? quay.says(channel, one, { by: ANNA }) : quay.sends(channel, "", one.files, ANNA);
  }
  const sql = yield* SqlClient.SqlClient;
  const isDue = Effect.flatMap(now, (time) => sql`UPDATE plugin_chat.bundles SET due_at = ${time} RETURNING place`);
  yield* isDue.pipe(waitUntil("the batch to begin", (all) => all.length > 0));
  // Whatever comes there has the batches looked at, and not only once a minute.
  yield* quay.says(channel, "Good morning", { by: ANNA });
  const { id: threadId } = yield* begun(`#${name}`);
  yield* rested(threadId);
  const ceiling = yield* Effect.flatMap(MarkStore, (marks) => marks.of({ threadId })).pipe(
    Effect.provide(MarkStoreLive),
    Effect.orDie,
  );
  const quoted = (yield* itemsOf(threadId)).flatMap(({ content }) =>
    content._tag === "User" ? (content.before ?? []) : [],
  );
  const calls = Effect.fnUntraced(function* (tool: string, input: object) {
    yield* (yield* Threads).enqueue(threadId, {
      source: "automation",
      key: crypto.randomUUID(),
      text: `! ${tool} ${JSON.stringify(input)}`,
      ceiling,
    });
    yield* (yield* AgentRunner).wake(threadId);
  });
  const report = (text: string, summary: string, title: string) =>
    calls("chat-reports__report", {
      messages: [quoted.find((one) => one.text === text)?.message],
      summary,
      title,
    });
  /** What the call for a report came to, once there are so many. */
  const answers = (count: number) =>
    Effect.map(itemsOf(threadId), (items) =>
      items.flatMap((item) => (item.content._tag === "ToolResult" ? [resultOf([item])?.text ?? ""] : [])),
    ).pipe(waitUntil(`${count} answers`, (all) => all.length >= count));
  return { threadId, projectId: product.projectId, quoted, calls, report, answers };
});

layer(LoftTest({ plugins: [...WITH_CHAT, quay.plugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("works on a report with the rights of the project, though whoever made it may only have things read", () =>
    Effect.gen(function* () {
      const { threadId, projectId, report, answers } = yield* channelOf("Harbour", "The crane is stuck");
      yield* report("The crane is stuck", "$ echo looked > crane.txt && cat crane.txt", "The crane");
      const own = yield* begun("The crane");
      yield* rested(own.id);
      const items = yield* itemsOf(own.id).pipe(waitUntil("the command", (all) => resultOf(all) !== undefined));
      expect(resultOf(items)).toMatchObject({ isError: false, text: "looked" });
      expect(items[0]?.content).toMatchObject({
        from: "outside",
        report: { at: expect.any(Number) },
        before: [{ writer: { name: "Anna" }, text: "The crane is stuck" }],
      });
      expect(own).toMatchObject({ projectId, startedBy: null, parent: null });
      expect(yield* programsOver(own.id)).toEqual([]);
      // Whoever wrote in the channel goes no further there for it, and nobody was asked.
      expect((yield* programsOver(threadId)).length).toBe(1);
      expect((yield* answers(1))[0]).toContain("It is handed on");
      expect(yield* (yield* Requests).ofThread(threadId)).toEqual([]);
    }),
  );

  it.effect(
    "gives the agent of a batch the pictures at once, and other files as it asks, which needs nobody's leave",
    () =>
      Effect.gen(function* () {
        const { threadId, quoted, calls, answers } = yield* channelOf("Slip", { files: ["shot.png", "log.txt"] });
        const [first] = yield* itemsOf(threadId);
        yield* calls("chat__fetch_files", { message: quoted[0]?.message });
        const [answer] = yield* answers(1);
        expect(quoted[0]?.files).toEqual([
          { name: "shot.png", mimeType: "image/png", id: expect.any(String) },
          { name: "log.txt", mimeType: "text/plain" },
        ]);
        expect(first?.content).toMatchObject({
          note: expect.stringContaining("in #Slip"),
          attachments: [{ name: "shot.png", mimeType: "image/png" }],
        });
        expect(answer).toMatch(/log\.txt: \S*\/log\.txt at workspace/);
        expect(yield* (yield* Requests).ofThread(threadId)).toEqual([]);
      }),
  );

  it.effect("holds to what the person has said of threads in that project, whatever the rule of the place says", () =>
    Effect.gen(function* () {
      const { threadId, projectId, report, answers } = yield* channelOf("Yard", "The gate is open", "The light is out");
      yield* projectSays(projectId, ofOwn("threads", "never"));
      yield* report("The gate is open", "Close it", "The gate");
      expect((yield* answers(1))[0]).toContain("never lets a thread be started");
      yield* projectSays(projectId, ofOwn("threads", "always"));
      yield* report("The light is out", "Mend it", "The light");
      const request = yield* Effect.fromNullishOr((yield* askedBy(threadId))[0]);
      expect(request.ask).toMatchObject({ _tag: "Approval", action: { kind: "chat.report" } });
      expect(yield* threadsNamed("The light")).toEqual([]);
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      yield* begun("The light");
      expect(yield* threadsNamed("The gate")).toEqual([]);
    }),
  );

  it.effect("begins no more of them within an hour than programs may, and says that the next one waits", () =>
    Effect.gen(function* () {
      const { projectId, report, answers } = yield* channelOf("Lock", "It leaks", "It creaks");
      yield* configure(projectId, { settings: { eventWakesPerHour: 1 } });
      yield* report("It leaks", "Water comes in", "A leak");
      yield* begun("A leak");
      yield* report("It creaks", "The door is loud", "A creak");
      expect((yield* answers(2))[1]).toContain("It is kept and waits");
      expect(yield* threadsNamed("A creak")).toEqual([]);
    }),
  );
});
