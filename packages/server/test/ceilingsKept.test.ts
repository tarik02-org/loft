// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { LOFT } from "@loft/domain/Subscription";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { History } from "../src/history/History.ts";
import { placeParty } from "../src/history/Mark.ts";
import type { Mark } from "../src/history/Mark.ts";
import { ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { Threads } from "../src/threads/Threads.ts";
import { automating, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { environment, leftCall, outcomeIn, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { asked } from "./support/kits/memoryKit.ts";
import { accessWith, PROGRAMS, programsOver, reaching, tellAs, wake, write } from "./support/kits/outsideAccess.ts";
import { sessionOf, written } from "./support/kits/writtenThreads.ts";
import { childrenOf, itemsOf, linkTo, startedBy } from "./support/threads.ts";

const EVERYWHERE = [{ level: PROGRAMS, reach: { _tag: "Everywhere" } }] as const;
const lastOf = (id: Thread.ThreadId) => Effect.map(itemsOf(id), (items) => items.at(-1)?.position ?? 0);
const atRest = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil(`thread ${id} at rest`, ({ state }) => state !== "running"),
  );

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("holds until the person writes there, over a restart, and whatever else goes on there", () =>
    Effect.gen(function* () {
      const { id, who } = yield* onServer(
        Effect.gen(function* () {
          const { id: made } = yield* thread();
          const access = yield* accessWith(EVERYWHERE);
          yield* tellAs(access, made, "?");
          return { id: made, who: access };
        }),
      );
      yield* restart({ plugins: WITH_AUTOMATIONS });
      const seen = yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const after = [yield* programsOver(id)];
          // Something that happened, and an answer to a card, are no word of the person to the agent.
          const position = yield* lastOf(id);
          yield* threads.enqueue(id, { source: "automation", text: "It is noon", ceiling: null });
          yield* wake(id);
          yield* settled(id, position);
          yield* write(who, id, call("start_project", { name: "Pier", task: "Go" }));
          yield* (yield* Requests).answer((yield* asked({ id })).id, { _tag: "Declined" });
          yield* atRest(id);
          after.push(yield* programsOver(id));
          yield* threads.enqueue(id, { source: "restart", restart: { calls: [], said: [], after: "failed" } });
          yield* wake(id);
          yield* atRest(id);
          after.push(yield* programsOver(id));
          yield* say(id, "Thanks");
          after.push(yield* programsOver(id));
          return after;
        }),
      );
      expect(seen).toEqual([[who.name], [who.name], [who.name], []]);
    }),
  );

  it.effect("holds for a turn that goes on when the person writes, and not for the next", () =>
    onServer(
      Effect.gen(function* () {
        const seen = yield* Effect.gen(function* () {
          const { id } = yield* written;
          const who = yield* accessWith(EVERYWHERE);
          const [history, inbox, session] = [yield* History, yield* ThreadInbox, yield* sessionOf(id)];
          /** An engine that is at work, or begins to, takes a message. */
          const take = Effect.fnUntraced(function* (message: Thread.UserItem, ceiling: Mark | null) {
            yield* inbox.add(id, message, null, { ceiling });
            const messageId = (yield* inbox.waiting(id)).fitting.at(-1)?.id ?? "";
            yield* history.record(session, [{ _tag: "Taken", messageId, nativeId: messageId }]);
            return yield* programsOver(id);
          });
          const text = "Go on";
          const outside = yield* take({ _tag: "User", text, from: "outside", access: who.name }, [who]);
          const during = yield* take({ _tag: "User", text }, null);
          yield* history.record(session, [{ _tag: "Ended", state: "done" }]);
          const next = yield* take({ _tag: "User", text, from: "automation" }, null);
          return { who, turns: [outside, during, next] };
        }).pipe(Effect.provide(ThreadInboxLive));
        expect(seen.turns).toEqual([[seen.who.name], [seen.who.name], []]);
      }),
    ),
  );

  it.effect("keeps where work is from as it goes on by itself, until somebody gives it other work", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* written;
        const [who, { markOfTurn }] = [yield* accessWith(EVERYWHERE), yield* Threads];
        const [history, inbox, session] = [yield* History, yield* ThreadInbox, yield* sessionOf(id)];
        const pier = placeParty(id, { plugin: PluginId.make("quay"), key: "pier", name: "#Pier" });
        const namesOf = Effect.map(markOfTurn(id), (mark) => (mark ?? []).map(({ name }) => name));
        /** Whose word a turn begins with, and where it is from, as it is known before it begins and then. */
        const begins = Effect.fnUntraced(function* (message: Thread.MessageItem, ceiling: Mark | null = null) {
          yield* inbox.add(id, message, null, { ceiling });
          const before = yield* namesOf;
          const messageId = (yield* inbox.waiting(id)).fitting.at(-1)?.id ?? "";
          yield* history.record(session, [{ _tag: "Taken", messageId, nativeId: messageId }]);
          const during = yield* namesOf;
          yield* history.record(session, [{ _tag: "Ended", state: "done" }]);
          expect(before).toEqual(during);
          return during;
        });
        const goesOn: ReadonlyArray<Thread.MessageItem> = [
          { _tag: "Wake", happenings: [] },
          { _tag: "Restart", calls: [], said: [] },
          { _tag: "User", text: "It did not last", from: "automation", note: "Its build did not last" },
        ];
        const text = "Go on";
        const seen = {
          who,
          mine: yield* begins({ _tag: "User", text }, [pier]),
          after: yield* Effect.forEach(goesOn, (one) => begins(one)),
          outside: yield* begins({ _tag: "User", text, from: "outside", access: who.name }, [who, pier]),
          afterThat: yield* Effect.forEach(goesOn, (one) => begins(one)),
          byItself: yield* begins({ _tag: "User", text, from: "automation" }),
          afterItself: yield* begins({ _tag: "Wake", happenings: [] }),
          again: yield* begins({ _tag: "User", text }, [pier]),
          inTheApp: yield* begins({ _tag: "User", text }),
          afterTheApp: yield* begins({ _tag: "Wake", happenings: [] }),
        };
        const theirs = [seen.who.name, "#Pier"];
        expect(seen).toMatchObject({
          mine: ["#Pier"],
          after: [["#Pier"], ["#Pier"], ["#Pier"]],
          outside: theirs,
          // It is held to what they may as before.
          afterThat: [theirs, theirs, theirs],
          byItself: [seen.who.name],
          afterItself: [seen.who.name],
          again: ["#Pier"],
          inTheApp: [],
          afterTheApp: [],
        });
      }).pipe(Effect.provide(ThreadInboxLive)),
    ),
  );

  it.effect("comes back with what a call came to that a program had it make, also after the person wrote", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const { id } = yield* thread([env]);
        const who = yield* accessWith(EVERYWHERE);
        const go = `${env.cwd}/go`;
        yield* write(who, id, `$ echo > ${env.cwd}/began; ${untilMade(go)}`);
        yield* linesIn(`${env.cwd}/began`, 1);
        // The agent leaves the call for this, and hears later what it came to.
        yield* start(id, "Go on");
        yield* leftCall(id);
        yield* make(go);
        yield* outcomeIn(id);
        const seen = { who, names: yield* programsOver(id) };
        expect(seen.names).toEqual([seen.who.name]);
      }),
    ),
  );

  it.effect("goes along to a fork, to subagents, to threads that they start, and to who is told", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const env = yield* environment((yield* zone).id);
        const { id, projectId } = yield* thread([env]);
        const other = yield* thread([env], projectId);
        const who = yield* accessWith(EVERYWHERE);
        const fork = Effect.map(threads.fork(id), (made) => made.id);
        const before = yield* fork;
        yield* tellAs(who, id, call("delegate", { title: "helper", task: "Look" }));
        yield* quiet(id, 1);
        yield* tellAs(
          who,
          id,
          call("start_thread", {
            title: "One",
            task: call("start_thread", { title: "Two", task: "Go", wait: false }),
            wait: false,
          }),
        );
        const position = yield* lastOf(other.id);
        yield* write(who, id, call("tell_thread", { thread: linkTo(other.id), message: "Look", wait: false }));
        yield* (yield* Requests).answer((yield* asked({ id })).id, { _tag: "Approved" });
        const [child] = yield* childrenOf(id);
        const [one] = yield* startedBy(id).pipe(waitUntil("a thread it started", (all) => all.length > 0));
        // It was at rest before it was told, too.
        yield* settled(other.id, position);
        const after = yield* fork;
        const ids = [before, after, child?.id ?? id, one?.id ?? id, other.id];
        const names = yield* Effect.forEach(ids, programsOver);
        // What the person writes in one of them frees that one alone.
        yield* say(after, "Thanks");
        const seen = { who, names, freed: [yield* programsOver(after), yield* programsOver(id)] };
        const mine = [seen.who.name];
        expect(seen.names).toEqual([[], mine, mine, mine, mine]);
        expect(seen.freed).toEqual([[], mine]);
      }),
    ),
  );

  it.effect("keeps restricted answers out of scripts and delivers a bound one in its own turn", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const asker = yield* thread([env]);
        const [waiter, other] = [yield* thread([env], asker.projectId), yield* thread([env], asker.projectId)];
        const who = yield* accessWith(EVERYWHERE);
        yield* tellAs(who, other.id, "The tide turns at noon");
        const ask = { thread: linkTo(other.id), message: "When does the tide turn?" };
        yield* say(asker.id, call("tell_thread", ask));
        yield* quiet(asker.id, 1);
        yield* tellAs(who, other.id, "At noon");
        const code = `
        await tools.tell_thread(${JSON.stringify(ask)});
        return await tools.wait_for_threads({ threads: ["${linkTo(other.id)}"] });
      `;
        const refused = resultOf(yield* say(waiter.id, call("codemode", { code })));
        yield* quiet(waiter.id, 1);
        // Reading its last word must not change this turn either.
        const reader = yield* thread([env], asker.projectId);
        const reading = `return await tools.wait_for_threads({ threads: ["${linkTo(other.id)}"] });`;
        const unrelated = resultOf(yield* say(reader.id, call("codemode", { code: reading })));
        const seen = { who, names: yield* Effect.forEach([asker, waiter, reader], ({ id }) => programsOver(id)) };
        const mine = [seen.who.name];
        expect(seen.names).toEqual([mine, mine, []]);
        for (const result of [refused, unrelated]) {
          expect(result?.text).toContain("limits of the turn");
          expect(result?.text).not.toContain("tide");
        }
      }),
    ),
  );

  it.effect("stays on what is begun for later: a schedule, and a subscription to what Loft tells", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const here = yield* thread([env]);
        const other = yield* thread([env], here.projectId);
        const who = yield* reaching([here, other]);
        const events = { server: "loft", event: "thread.ended", note: "Look" };
        const about = (id: Thread.ThreadId) => ({ ...events, arguments: JSON.stringify({ thread: linkTo(id) }) });
        yield* tellAs(who, here.id, call("subscribe_to_event", about(other.id)));
        const position = yield* lastOf(here.id);
        yield* write(who, here.id, call("schedule", { title: "Tides", message: "Look", cron: "0 0 1 1 *" }));
        yield* (yield* Requests).answer((yield* asked(here)).id, { _tag: "Approved" });
        yield* settled(here.id, position);
        yield* say(here.id, "Thanks");
        const freed = yield* programsOver(here.id);
        yield* say(other.id, "?");
        const isMarked = programsOver(here.id).pipe(waitUntil("a wake with a mark", (names) => names.length > 0));
        const woken = yield* isMarked;
        yield* atRest(here.id);
        yield* say(here.id, "Thanks");
        const automations = yield* automating;
        const scheduled = (yield* automations.list).find(({ madeBy }) => madeBy === here.id);
        if (scheduled !== undefined) {
          yield* automations.runNow(scheduled.id);
        }
        const ran = yield* isMarked;
        yield* atRest(here.id);
        if (scheduled !== undefined) {
          yield* automations.remove(scheduled.id);
        }
        const seen = { who, freed, woken, ran };
        expect(seen.freed).toEqual([]);
        expect([seen.woken, seen.ran]).toEqual([[seen.who.name], [seen.who.name]]);
      }),
    ),
  );

  it.effect("is behind what a thread is told of another one that a program wrote to", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const [here, other] = [yield* thread([env]), yield* thread([env])];
        const who = yield* reaching([other]);
        const subscriptions = yield* Subscriptions;
        const made = yield* subscriptions.subscribe(here.id, {
          server: LOFT,
          event: "thread.ended",
          arguments: { thread: linkTo(other.id) },
          note: "Look",
          until: { events: null, at: null },
        });
        yield* tellAs(who, other.id, "The tide turns at noon");
        const names = yield* programsOver(here.id).pipe(waitUntil("a wake with a mark", (all) => all.length > 0));
        yield* atRest(here.id);
        const stays = (yield* subscriptions.list).find(({ id }) => id === made.id)?.state._tag;
        yield* subscriptions.end(made.id, "person");
        const seen = { who, names, stays };
        expect(seen).toMatchObject({ names: [seen.who.name], stays: "Active" });
      }),
    ),
  );
});
