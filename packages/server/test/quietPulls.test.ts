// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import type { Plugin } from "@loft/plugin/Plugin";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { expect, layer } from "@effect/vitest";

import { Threads } from "../src/threads/Threads.ts";
import { clockWith } from "@loft/domain/testing/clockWith";
import { hostHandler, makeHost } from "./support/fakes/githubHost.ts";
import type { Host } from "./support/fakes/githubHost.ts";
import { withoutMinutes } from "./support/hastened.ts";
import { fromItsFile } from "./support/kits/builtApart.ts";
import { codingApp, tokenFor } from "./support/kits/forgeKit.ts";
import { startOutside } from "./support/kits/mcpServer.ts";
import { environment, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { itemsOf } from "./support/threads.ts";
import { makeVirtualClock } from "./support/virtualClock.ts";

const time = makeVirtualClock({ round: "10 seconds", patience: "30 seconds" });
const onClock = (plugin: Plugin): Plugin => ({
  ...plugin,
  layer: Layer.provide(plugin.layer, Layer.succeed(Clock.Clock, time.clock)),
});
const onIt = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Clock.Clock, time.clock);

/**
 * That of the server, which has the same time but works in real time: from what the plugins write it tells how long they
 * have been waiting.
 */
const begun = Date.now();
const serverClock = clockWith(withoutMinutes, { now: () => time.now() + Date.now() - begun });

/** What follows the work of an agent waits for two seconds, and begins once those go by. */
const workNoted = time.asleep("2 seconds");

/** A host goes on after its test, as the server still asks it now and then. */
const lasting = await forFile(Effect.scope);

let made = 0;
const accountOn = Effect.fnUntraced(function* (host: Host) {
  made += 1;
  const { url: address } = yield* Scope.provide(
    startOutside(() => hostHandler(host)),
    lasting,
  );
  const { accounts } = yield* codingApp.services;
  const { id: zoneId } = yield* zone;
  const credential = yield* tokenFor([zoneId], `token-${made}`);
  const { id: accountId } = yield* onIt(accounts.add({ kind: ForgeKind.make("github"), address, credential }));
  return { accounts, accountId, zoneId };
});

/** A thread that waits for the pull request on a host of its own, and has been told how it is. */
const watching = Effect.fnUntraced(function* (host: Host) {
  const { accounts, accountId, zoneId } = yield* accountOn(host);
  const { links } = yield* codingApp.services;
  // In the zone of the account, or that would tell it nothing.
  const { id } = yield* thread([yield* environment(zoneId)]);
  yield* workNoted;
  yield* time.pass("3 seconds");
  const ref = { accountId, repository: "acme/app", kind: "pull", number: 7 } as const;
  const link = yield* onIt(links.add(id, ref, "person"));
  yield* onIt(links.watch(link.id, true, "Look"));
  return {
    id,
    ref,
    links,
    accounts,
    /** What came in while so much time went by. */
    during: Effect.fnUntraced(function* (span: Duration.Input) {
      const before = host.requests.length;
      yield* time.pass(span);
      const requests = host.requests.slice(before);
      return {
        requests,
        looks: requests.filter(({ path }) => path === "/repos/acme/app/pulls/7").length,
        counted: requests.filter(({ status }) => status !== 304).length,
      };
    }),
    problem: Effect.map(links.ofThread(id), ([one]) => one?.problem),
    /** Nobody waits for it after the test. */
    end: links.watch(link.id, false),
  };
});
const newsIn = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* itemsOf(id)).filter(({ content }) => content._tag === "Plugin").length;
});

/** The agent was woken by news and works in real time, so it may be done before those minutes are, or after them. */
const answeredNews = Effect.fnUntraced(function* (id: ThreadId) {
  const threads = yield* Threads;
  yield* Effect.all({ now: threads.get(id), items: itemsOf(id) }).pipe(
    waitUntil(`an answer to the news in thread ${id}`, ({ now, items }) => {
      const tags = items.map(({ content }) => content._tag);
      return now.state !== "running" && tags.includes("Plugin") && tags.at(-1) === "Assistant";
    }),
  );
});

// Each of the two has what `coding` has for others by itself, as in the bundle: its tags, its errors and what it is told.
const githubPlugin = await forFile(fromItsFile("github"));

layer(LoftTest({ plugins: [onClock(codingPlugin), onClock(githubPlugin), codingApp.plugin], clock: serverClock }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("asks less and less about a pull request where nothing happens, and hardly anything that counts", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { during, end } = yield* watching(host);
      const hour = yield* during("1 hour");
      const next = yield* during("1 hour");
      yield* end;
      const seen = { hour, next };
      // Every 45 seconds, it was 72 looks of 7 requests that all counted.
      expect(seen.hour.looks).toBeLessThanOrEqual(30);
      // Nobody asks GraphQL while nothing has changed.
      expect(seen.hour.requests.filter(({ path }) => path === "/graphql")).toEqual([]);
      expect(seen.hour.counted).toBe(0);
      // Every five minutes at the least: a thread waits for it.
      expect(seen.next.looks).toBeGreaterThanOrEqual(11);
      expect(seen.next.looks).toBeLessThanOrEqual(12);
    }),
  );

  it.effect("tells of what happens in a few minutes, and looks as often as before from then on", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { id, during, end } = yield* watching(host);
      yield* during("1 hour");
      host.say(2);
      yield* during(Duration.seconds(310));
      const told = yield* newsIn(id);
      const after = yield* during("4 minutes");
      yield* end;
      const seen = { told, after };
      expect(seen.told).toBe(1);
      // It would be one or two without that.
      expect(seen.after.looks).toBeGreaterThanOrEqual(4);
    }),
  );

  it.effect("stays quick while a check runs, and is quick again once somebody opens the thread", () =>
    Effect.gen(function* () {
      const host = makeHost();
      host.isRunning = true;
      const { id, links, during, end } = yield* watching(host);
      yield* during("1 hour");
      const running = yield* during("10 minutes");
      host.isRunning = false;
      yield* during("5 minutes");
      yield* answeredNews(id);
      yield* during("1 hour");
      const quiet = yield* during("1 hour");
      yield* onIt(links.opened(id));
      const opened = yield* during("1 minute");
      yield* end;
      const seen = { running, quiet, opened };
      expect(seen.running.looks).toBeGreaterThanOrEqual(11);
      // Every five minutes. Ten of them have one or two, by the second in which the agent was done.
      expect(seen.quiet.looks).toBeGreaterThanOrEqual(11);
      expect(seen.quiet.looks).toBeLessThanOrEqual(12);
      expect(seen.opened.looks).toBeGreaterThanOrEqual(1);
    }),
  );

  it.effect("leaves an account alone for as long as the host says, tells so, and goes on by itself", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const one = yield* watching(host);
      const other = yield* watching(makeHost());
      const refused = { status: 403, headers: { "retry-after": "1200", "x-ratelimit-remaining": "4000" } };
      host.refusal = () => Response.json({ message: "You have exceeded a secondary rate limit" }, refused);
      const first = yield* one.during("2 minutes");
      const until = time.now() + 1200 * 1000;
      const resting = yield* one.during("17 minutes");
      const problem = yield* one.problem;
      const elsewhere = { looks: (yield* other.during("0 seconds")).looks, problem: yield* other.problem };
      // Nothing asks the host meanwhile, a person neither.
      const asked = yield* Effect.flip(onIt(one.accounts.ask(one.ref.accountId, (adapter, at) => adapter.me(at))));
      host.refusal = undefined;
      const after = yield* one.during("3 minutes");
      const [link] = yield* one.links.ofThread(one.id);
      yield* one.end;
      yield* other.end;
      const seen = { first, until, resting, problem, elsewhere, asked, after, link };
      // Those of one look, sent at once, and none of them again.
      expect(seen.first.requests.length).toBeLessThanOrEqual(6);
      expect(seen.resting.requests).toEqual([]);
      expect(seen.problem).toMatch(
        /^127\.0\.0\.1:\d+ takes no more requests from ann for now\. Loft waits until \d\d:\d\d UTC/,
      );
      expect(seen.asked).toMatchObject({ reason: { _tag: "Busy" }, message: seen.problem });
      expect(seen.elsewhere.problem).toBeNull();
      expect(seen.after.looks).toBeGreaterThanOrEqual(1);
      expect(seen.link).toMatchObject({ problem: null, glance: { title: "Fix login" } });
    }),
  );

  it.effect("stops before it is refused once nothing is left of what an account may ask", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { during, problem, end } = yield* watching(host);
      const reset = Math.ceil(time.now() / 1000) + 30 * 60;
      host.limits = {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(reset),
        "x-ratelimit-resource": "core",
      };
      const last = yield* during("1 minute");
      const resting = yield* during("28 minutes");
      const said = yield* problem;
      host.limits = {};
      const after = yield* during("3 minutes");
      yield* end;
      const seen = { last, resting, said, after };
      expect(seen.last.looks).toBe(1);
      expect(seen.resting.requests).toEqual([]);
      expect(seen.said).toContain("takes no more requests from ann for now");
      expect(seen.after.looks).toBeGreaterThanOrEqual(1);
    }),
  );

  it.effect(
    "tells people what is left of each limit, when the host answered last, and until when it is left alone",
    () =>
      Effect.gen(function* () {
        const host = makeHost();
        const { ref, accounts, during, end } = yield* watching(host);
        const reset = Math.ceil(time.now() / 1000) + 30 * 60;
        const limits = {
          "x-ratelimit-limit": "5000",
          "x-ratelimit-remaining": "4102",
          "x-ratelimit-reset": String(reset),
          "x-ratelimit-resource": "core",
        };
        host.limits = limits;
        const ask = onIt(accounts.ask(ref.accountId, (adapter, at) => adapter.me(at)));
        const status = Effect.map(
          onIt(accounts.statuses),
          (all) => all.find(({ key }) => key === ref.accountId)?.status,
        );
        yield* ask;
        const [answeredAt, well] = [time.now(), yield* status];
        host.refusal = () =>
          Response.json({ message: "Too much" }, { status: 429, headers: { "retry-after": "1200" } });
        yield* Effect.flip(ask);
        const [refusedAt, waits] = [time.now(), yield* status];
        host.refusal = undefined;
        yield* during("21 minutes");
        const after = yield* status;
        yield* end;
        const api = { _tag: "Amount", left: 4102, most: 5000, resetsAt: reset * 1000 };
        expect(well).toEqual({
          state: { _tag: "Well" },
          facts: [
            { name: "API", value: api },
            { name: "Last answer", value: { _tag: "Time", at: answeredAt, what: null, until: null } },
          ],
        });
        expect(waits?.state).toEqual({ _tag: "Waits", says: "Rate limit", until: refusedAt + 1200 * 1000 });
        expect(after?.state).toEqual({ _tag: "Well" });
      }),
  );

  it.effect("asks a host once for somebody who looks at an account that nothing is known of", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { accounts, accountId } = yield* accountOn(host);
      const before = host.requests.length;
      yield* onIt(accounts.look(accountId));
      const looked = host.requests.length;
      yield* onIt(accounts.look(accountId));
      expect([looked - before, host.requests.length - looked]).toEqual([1, 0]);
    }),
  );

  it.effect("shows whether a discussion is resolved to whoever reads it, though nothing else changed", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { ref, accounts, during, end } = yield* watching(host);
      const read = onIt(
        accounts.askCode(ref.accountId, (code, at) =>
          Effect.map(code.pull({ ...at, ...ref }), ({ entries }) =>
            entries.flatMap((entry) => (entry._tag === "Discussion" ? [entry.isResolved] : [])),
          ),
        ),
      );
      const before = yield* read;
      host.isResolved = true;
      yield* during("1 minute");
      const after = yield* read;
      yield* end;
      const seen = { before, after };
      expect(seen).toEqual({ before: [false], after: [true] });
    }),
  );
});
