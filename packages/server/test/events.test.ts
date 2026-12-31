// @module-tag database
import { waitUntil, waitForSome } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { Requests } from "../src/access/Requests.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Projects } from "../src/projects/Projects.ts";
import { askedBy, environment, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import { call, resultOf, untilMade } from "./support/plain.ts";
import { makeEvents, titles } from "./support/kits/eventsHarness.ts";
import { forFile } from "./support/forFile.ts";
import { linkTo, projectIn } from "./support/threads.ts";

const { tracker, listener, subscribe, woken, nothingMore, answerWith, told, options, tidied } =
  await forFile(makeEvents);

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets an agent subscribe once the person agreed, and wakes it with its note", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* listener({}, []);
        const listed = resultOf(yield* say(id, call("list_events", {})));
        const touched = Effect.map((yield* Projects).get(projectId), ({ touchedAt }) => touchedAt);
        const requests = yield* Requests;
        yield* start(
          id,
          call("subscribe_to_event", {
            server: "tracker",
            event: "issue.opened",
            arguments: '{"project":"loft"}',
            note: "Fix it",
          }),
        );
        const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
        tracker.open("before", { project: "loft" });
        yield* requests.answer(request.id, { _tag: "Approved" });
        const threads = yield* Threads;
        const result = yield* waitForSome("the answer to its call")(
          Effect.gen(function* () {
            const items = yield* threads.itemsAfter(id, 0);
            const isDone = (yield* threads.get(id)).state === "idle";
            return isDone ? items.findLast(({ content }) => content._tag === "ToolResult")?.content : undefined;
          }),
        );
        yield* threads.update(id, { unread: false });
        const before = yield* touched;
        tracker.open("of another project", { project: "site" });
        tracker.open("one", { project: "loft" });
        const wakes = yield* woken(id);
        const after = { touchedAt: yield* touched, unread: (yield* threads.get(id)).unread };
        expect(listed?.text).toContain("issue.opened: An issue was opened.");
        expect(request.ask).toMatchObject({
          _tag: "Approval",
          action: {
            kind: "event.subscribe",
            target: "tracker/issue.opened",
            detail: expect.stringContaining("Fix it"),
          },
        });
        expect(result).toMatchObject({ isError: false });
        expect(wakes).toEqual([
          [
            expect.objectContaining({
              _tag: "Event",
              server: "tracker",
              event: "issue.opened",
              notes: ["Fix it"],
              data: '{"title":"one","project":"loft"}',
            }),
          ],
        ]);
        // The row stays where it was, and says that there is something new.
        expect(after).toEqual({ touchedAt: before, unread: true });
      }),
    ).pipe(tidied),
  );

  it.effect("tells what comes while the agent works with its next step, and wakes it for none of that", () =>
    onServer(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { id, projectId } = yield* listener();
        const { list } = yield* Subscriptions;
        const files = yield* WorkspaceFiles;
        yield* subscribe(id);
        yield* start(id, call("bash", { command: `echo > begun; ${untilMade("go")}`, at: "workspace" }));
        yield* Effect.retry(files.read(projectId, "/workspace/begun"), Schedule.spaced("50 millis"));
        const heard = (count: number) =>
          waitForSome("the count of its events")(
            Effect.map(list, (all) => all.find((one) => one.threadId === id && one.events === count)),
          );
        tracker.open("one");
        yield* heard(1);
        const isTold = (count: number) =>
          sql`
            SELECT 1 FROM thread_inbox
            WHERE thread_id::text = ${id} AND message->>'_tag' = 'Wake' AND delivered_at IS NOT NULL
          `.pipe(waitUntil(`the agent to be told ${count} times`, (has) => has.length === count));
        // Or both would come together.
        yield* isTold(1);
        tracker.open("two");
        yield* heard(2);
        yield* isTold(2);
        yield* files.write(projectId, "/workspace/go", new Uint8Array());
        yield* woken(id);
        yield* nothingMore;
        const items = (yield* (yield* Threads).itemsAfter(id, 0)).map(({ content }) => content);
        expect(items.map(({ _tag }) => _tag)).toEqual([
          "User",
          "Assistant",
          "User",
          "Assistant",
          "ToolResult",
          "Wake",
          "Wake",
          "Assistant",
        ]);
        const wakes = items.flatMap((content) => (content._tag === "Wake" ? content.happenings : []));
        expect(titles(wakes)).toEqual(["one", "two"]);
      }),
    ).pipe(tidied),
  );

  it.effect("tells a person who asked, also that there is nothing to tell", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* listener();
        yield* say(id, "= <nothing />");
        const threads = yield* Threads;
        expect((yield* threads.get(id)).unread).toBe(true);
        // Nobody reads how it said so.
        const items = yield* threads.itemsAfter(id, 0);
        expect(items.at(-1)?.content).toMatchObject({ _tag: "Assistant", text: "", nothing: true });
      }),
    ).pipe(tidied),
  );

  it.effect("tells a thread of Loft what another one asks, and that it is done", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const place = yield* projectIn(zoneId, { name: "Harbour" });
        const [{ id }, two] = [yield* thread([env], place.id), yield* thread([env], place.id)];
        const about = JSON.stringify({ thread: linkTo(two.id) });
        const listen = (event: string) =>
          say(id, call("subscribe_to_event", { server: "loft", event, arguments: about, note: "Look" }));
        yield* listen("thread.asks");
        yield* listen("thread.ended");
        yield* start(two.id, call("start_project", { name: "Pier", task: "hello" }));
        yield* woken(id);
        yield* answerWith(two.id, { _tag: "Declined" });
        const wakes = (yield* told(id, 2)).map((one) =>
          one._tag === "Event" ? [one.event, JSON.parse(one.data)] : [],
        );
        expect(wakes).toMatchObject([
          ["thread.asks", { thread: linkTo(two.id), asks: expect.stringContaining("project.start") }],
          ["thread.ended", { thread: linkTo(two.id), state: "done" }],
        ]);
      }),
    ).pipe(tidied),
  );

  it.effect("goes on with all else where a row is not as this version of Loft has it", () =>
    onServer(
      Effect.gen(function* () {
        const time = yield* now;
        const sql = yield* SqlClient.SqlClient;
        const { id } = yield* listener();
        const { id: good } = yield* subscribe(id, { event: "ping" });
        const [other] = yield* sql<{ id: string }>`
        INSERT INTO subscriptions (thread_id, server, event, arguments, note, state_at, created_at)
        VALUES (${id}, 'No Such Name', 'ping', '{}', 'Look', ${time}, ${time}) RETURNING id::text
      `;
        const gap = JSON.stringify({ _tag: "Gap", server: "tracker", event: "ping", notes: ["Look"] });
        yield* sql`
        INSERT INTO thread_wakes (thread_id, key, same, happening, created_at)
        VALUES (${id}, 'bad', 'bad', '{"_tag":"FromAnotherLoft"}', ${time}), (${id}, 'good', 'good', ${gap}, ${time})
      `;
        yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
        const first = yield* told(id, 1);
        yield* tracker.ping({ title: "after" });
        const all = yield* told(id, 2);
        const listed = (yield* (yield* Subscriptions).list).map((one) => one.id);
        const left = yield* sql`SELECT key, held FROM thread_wakes WHERE thread_id = ${id} AND told_at IS NULL`;
        yield* sql`DELETE FROM subscriptions WHERE id = ${other?.id ?? null}`;
        const seen = { good, bad: other?.id, first, all, listed, left };
        expect(titles(seen.first)).toEqual(["Gap"]);
        expect(titles(seen.all)).toEqual(["Gap", "after"]);
        expect(seen.listed).toContain(seen.good);
        expect(seen.listed).not.toContain(seen.bad);
        // It is not thrown away, and holds nothing back.
        expect(seen.left).toEqual([{ key: "bad", held: true }]);
      }),
    ).pipe(tidied),
  );
});
