// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { People } from "@loft/plugin/server/People";
import { afterEach, expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { Accounts } from "../src/contract/Accounts.ts";
import { Adapters, Exhausted, Spending } from "../src/contract/Adapters.ts";
import { ForgeProblem } from "../src/contract/Forge.ts";
import type { AccountId, ItemRef } from "../src/contract/Forge.ts";
import { AdaptersLive } from "../src/server/AdaptersLive.ts";
import { ForgesLive } from "../src/server/ForgesLive.ts";
import { FORGE_ADDRESS, aPull, adapter, asked, merged, pulls, resetForge, tokens } from "../src/testing/fakeForge.ts";
import { makeAccountsHere } from "./accountsHere.ts";
import { CodingTables } from "./codingTables.ts";

// Which account is used, over the tables that remember it. That zones keep accounts apart is in `forges.test.ts` and
// `forgeSpoken.test.ts` of the server, and that agents have none that is off in `connectionsOff.test.ts`.

afterEach(resetForge);

const OTHER_ADDRESS = "https://other.example";
const elsewhere = () => ProjectId.make(crypto.randomUUID());

const by = (id: string) => ({ id: PluginId.make(id), name: id, tell: () => Effect.void });

/** Whose tokens came with such a request, one after another. */
const tokensOf = (wanted: string) => asked.filter(({ what }) => what === wanted).map(({ token }) => token);
/** To list pull requests. */
const listedBy = () => tokensOf("pulls");

const refBy = (accountId: AccountId): ItemRef => ({ accountId, repository: "acme/app", kind: "pull", number: 7 });
const inApp = (accountId: AccountId) => ({ accountId, repository: "acme/app" });

const timesAsked = () => asked.filter(({ what }) => what === "access").length;

/** A thread in a project of its own, to which a test gives accounts. */
const working = Effect.gen(function* () {
  const here = yield* makeAccountsHere();
  const thread: Thread = yield* here.thread;
  return {
    ...here,
    thread,
    account: (token: string, address?: string) => here.account(thread.projectId, token, address),
    ask: (name: string, input?: object) => here.ask(thread, name, input),
    listing: (more: object = {}) => here.ask(thread, "pulls__list", { repository: "acme/app", ...more }),
    offered: here.offer(thread.projectId),
  };
});

layer(CodingTables)((it) => {
  it.effect("takes the account that may write, and asks the host only once", () =>
    Effect.gen(function* () {
      tokens.set("reader", "read").set("blind", "none").set("writer", "write");
      const { account, listing } = yield* working;
      yield* Effect.forEach(["blind", "reader", "writer"], (token) => account(token));
      yield* listing();
      yield* listing();
      expect(listedBy()).toEqual(["writer", "writer"]);
      expect(tokensOf("access").toSorted()).toEqual(["blind", "reader", "writer"]);
    }),
  );

  it.effect("goes on with another account when the one it took is for others now, loses its access, or is gone", () =>
    Effect.gen(function* () {
      tokens.set("first", "write").set("second", "write").set("third", "write");
      const { account, listing, moveTo, offered, repositories } = yield* working;
      const [first, second] = [yield* account("first"), yield* account("second")];
      yield* account("third");
      yield* listing();
      expect(listedBy()).toEqual(["first"]);

      yield* moveTo(first, elsewhere());
      yield* listing();
      expect(listedBy().at(-1)).toBe("second");

      tokens.set("second", "none");
      // The call that found out is done with the other one, not refused.
      expect(yield* listing()).toBe("[]");
      expect(listedBy().at(-1)).toBe("third");

      tokens.set("second", "write");
      yield* repositories.choose(inApp(second.id));
      yield* listing();
      expect(listedBy().at(-1)).toBe("second");
      yield* (yield* SqlClient.SqlClient)`DELETE FROM plugin_coding.accounts WHERE id::text = ${second.id}`;
      yield* offered;
      yield* listing();
      expect(listedBy().at(-1)).toBe("third");
    }),
  );

  it.effect("goes on without an account that is turned off, and asks its host for nothing", () =>
    Effect.gen(function* () {
      tokens.set("first", "write").set("second", "read");
      const { account, accounts, listing, thread, turn } = yield* working;
      const [first, second] = [yield* account("first"), yield* account("second")];
      yield* listing();
      yield* turn(first, "off");
      yield* listing();
      const before = asked.length;
      const refused = yield* Effect.flip(accounts.ask(first.id, (its, host) => its.me(host)));
      const usable = yield* accounts.usableIn(thread.projectId);
      const resting = yield* accounts.resting;
      expect(asked).toHaveLength(before);
      yield* turn(first, "on");
      yield* listing();
      expect(listedBy()).toEqual(["first", "second", "first"]);
      expect(refused.detail).toBe("first on forge.example is turned off in Settings.");
      expect(usable.map(({ id }) => id)).toEqual([second.id]);
      expect(resting).toContainEqual({ id: first.id, detail: refused.detail });
    }),
  );

  it.effect("asks a host nothing at one server while it has told another one to wait", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write");
      const credentials: NonNullable<Parameters<typeof makeAccountsHere>[0]> = new Map();
      const [first, second] = [yield* makeAccountsHere(credentials), yield* makeAccountsHere(credentials)];
      const { id } = yield* first.account((yield* first.thread).projectId, "ann");
      const refuse = first.accounts.ask(
        id,
        () => new ForgeProblem({ reason: { _tag: "Busy" }, detail: "Too much", wait: 90_000 }),
      );
      const me = second.accounts.ask(id, (its, host) => its.me(host));
      const stateAt = ({ accounts }: typeof first) =>
        Effect.map(accounts.statuses, (all) => all.find(({ key }) => key === id)?.status.state);

      // Refused together, they make one rest.
      const refused = yield* Effect.all([Effect.flip(refuse), Effect.flip(refuse)], { concurrency: "unbounded" });
      asked.length = 0;
      const waits = yield* Effect.flip(me);
      expect(asked).toEqual([]);
      expect(refused.map(({ message }) => message)).toContain(waits.message);
      expect(yield* stateAt(second)).toEqual(yield* stateAt(first));
      expect(yield* stateAt(second)).toMatchObject({ _tag: "Waits" });

      yield* TestClock.adjust("91 seconds");
      yield* me;
      expect(yield* stateAt(first)).toMatchObject({ _tag: "Well" });
      // As after the first one: an answer in between has it begin anew.
      const until = (yield* Clock.currentTimeMillis) + 60_000;
      yield* Effect.flip(
        second.accounts.ask(id, () => new ForgeProblem({ reason: { _tag: "Busy" }, detail: "Too much" })),
      );
      expect(yield* stateAt(first)).toMatchObject({ until });
    }),
  );

  it.effect("knows at one server what its account has used up of a host at another", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write");
      const credentials: NonNullable<Parameters<typeof makeAccountsHere>[0]> = new Map();
      const [first, second] = [yield* makeAccountsHere(credentials), yield* makeAccountsHere(credentials)];
      const { id } = yield* first.account((yield* first.thread).projectId, "ann");
      const until = (yield* Clock.currentTimeMillis) + 60_000;
      yield* first.accounts.ask(id, () => Effect.flatMap(Spending, ({ spend }) => spend("graphql", until)));
      const spent = second.accounts.ask(id, () =>
        Effect.flatMap(Spending, ({ isSpent }) => Effect.all([isSpent("graphql"), isSpent("search")])),
      );
      expect(yield* spent).toEqual([true, false]);
      yield* TestClock.adjust("1 minute");
      expect(yield* spent).toEqual([false, false]);

      // And all of it, which ends with that answer.
      yield* first.accounts.ask(id, () => Effect.flatMap(Exhausted, (tell) => tell(until + 60_000)));
      expect(yield* Effect.flip(spent)).toMatchObject({ reason: { _tag: "Busy" } });
    }),
  );

  it.effect("knows what an account may do in a repository without asking for it with each page", () =>
    Effect.gen(function* () {
      tokens.set("ann", "read").set("bob", "write");
      const { account, repositories } = yield* working;
      const [ann, bob] = [yield* account("ann"), yield* account("bob")];
      const accessOf = ({ id }: typeof ann) => repositories.access({ accountId: id, repository: "acme/app" });
      asked.length = 0;
      expect([yield* accessOf(ann), yield* accessOf(ann), timesAsked()]).toEqual(["read", "read", 1]);
      tokens.set("bob", "unknown");
      // Of a host that does not say it, that is no refusal.
      expect(yield* accessOf(bob)).toBe("unknown");
      tokens.set("ann", "write");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE plugin_coding.repositories SET asked_at = asked_at - interval '2 hours'`;
      expect([yield* accessOf(ann), yield* accessOf(ann)]).toEqual(["write", "write"]);
    }),
  );

  it.effect("does not take a host that is down for one that says no", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write");
      const { account, listing } = yield* working;
      yield* account("ann");
      tokens.set("ann", "unknown");
      const down = yield* listing();
      tokens.set("ann", "write");
      expect(down).toContain("not known yet");
      expect(down).not.toContain("cannot see");
      expect(yield* listing()).toBe("[]");
    }),
  );

  it.effect("keeps the account it took while the host is down", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write").set("bob", "read");
      const { account, listing } = yield* working;
      yield* account("ann");
      yield* account("bob");
      yield* listing();
      tokens.set("ann", "unknown");
      expect(yield* listing()).toContain("does not answer");
      tokens.set("ann", "write");
      yield* listing();
      expect(listedBy()).toEqual(["ann", "ann", "ann"]);
    }),
  );

  it.effect("says so when no account can see it, and when it is on several hosts", () =>
    Effect.gen(function* () {
      tokens.set("ann", "none").set("bob", "none");
      const blind = yield* working;
      yield* blind.account("ann");
      yield* blind.account("bob");
      const none = yield* blind.listing();
      expect(none).toContain("None of the accounts on forge.example can see acme/app");
      expect(none).toContain("ann, bob");

      tokens.set("ann", "write").set("bob", "write");
      const { account, listing } = yield* working;
      yield* account("ann");
      yield* account("bob", OTHER_ADDRESS);
      expect(yield* listing()).toContain("ann on forge.example, bob on other.example");
      expect(listedBy()).toEqual([]);
      yield* listing({ account: "bob on other.example" });
      expect(listedBy()).toEqual(["bob"]);
    }),
  );

  it.effect("does what an agent says of the account once, and what a person says from then on", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write").set("bob", "read").set("eve", "none");
      const { account, listing, repositories } = yield* working;
      yield* account("ann");
      const [bob, eve] = [yield* account("bob"), yield* account("eve")];
      yield* listing({ account: "bob" });
      yield* listing();
      expect(listedBy()).toEqual(["bob", "ann"]);
      expect(yield* listing({ account: "zoe" })).toContain("ann on forge.example, bob on forge.example");

      yield* repositories.choose(inApp(bob.id));
      yield* listing();
      expect(listedBy().at(-1)).toBe("bob");
      const refusal = yield* Effect.flip(repositories.choose(inApp(eve.id)));
      expect(refusal.message).toBe("eve on forge.example cannot see acme/app");
      yield* listing();
      expect(listedBy().at(-1)).toBe("bob");
    }),
  );

  it.effect("links the same pull request once, with the account it was first linked with", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write").set("bob", "write");
      pulls.set(7, aPull(7));
      const { account, ask, links, repositories, thread } = yield* working;
      const [ann, bob] = [yield* account("ann"), yield* account("bob")];
      const refs = Effect.map(links.ofThread(thread.id), (all) => all.map(({ ref }) => ref));
      yield* links.add(thread.id, refBy(ann.id), "person");
      yield* links.add(thread.id, refBy(bob.id), "agent");
      expect(yield* refs).toEqual([refBy(ann.id)]);

      // Whoever is used for the repository now, the link stays with its own.
      yield* repositories.choose(inApp(bob.id));
      asked.length = 0;
      yield* ask("pulls__read", { pull: "acme/app#7" });
      yield* ask("pulls__read", { pull: `${FORGE_ADDRESS}/acme/app/pull/7` });
      expect(tokensOf("pull")).toEqual(["ann", "ann"]);

      // Taken away and linked again, it is made anew.
      const [link] = yield* links.ofThread(thread.id);
      yield* links.remove((yield* Effect.fromNullishOr(link)).id);
      yield* links.add(thread.id, refBy(bob.id), "person");
      expect(yield* refs).toEqual([refBy(bob.id)]);
    }),
  );

  it.effect("tells a thread nothing through an account that is not for its zone, also once it was", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write");
      pulls.set(7, aPull(7, { title: "Before" }));
      const { account, links, moveTo, thread } = yield* working;
      const ann = yield* account("ann");
      yield* moveTo(ann, elsewhere());
      const refusal = yield* Effect.flip(links.add(thread.id, refBy(ann.id), "person"));
      expect(refusal.message).toContain("isn't available in this thread's zone");
      yield* moveTo(ann, thread.projectId);
      yield* links.add(thread.id, refBy(ann.id), "person");
      yield* moveTo(ann, elsewhere());
      pulls.set(7, aPull(7, { title: "After" }));
      yield* links.look(refBy(ann.id));
      expect(yield* links.ofThread(thread.id)).toMatchObject([
        { glance: { title: "Before" }, problem: expect.stringContaining("isn't available in this thread's zone") },
      ]);
    }),
  );

  it.effect("ends the watch of what is linked with an account that the thread does not have any more", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write").set("bob", "write");
      pulls.set(7, aPull(7));
      const { account, ask, links, moveTo, thread } = yield* working;
      const ann = yield* account("ann");
      yield* account("bob");
      yield* links.add(thread.id, refBy(ann.id), "person");
      yield* ask("pulls__watch", { note: "Merge it" });
      expect(yield* links.ofThread(thread.id)).toMatchObject([{ isWatched: true }]);
      yield* moveTo(ann, elsewhere());
      expect(yield* ask("pulls__stop_watching", { pull: "acme/app#7" })).toBe("It is not watched any more");
      expect(yield* links.ofThread(thread.id)).toMatchObject([{ isWatched: false }]);
    }),
  );

  it.effect("does not promise to wake a thread by what is over", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write");
      pulls.set(7, aPull(7, { state: "merged" }));
      const { account, ask, links, thread } = yield* working;
      yield* account("ann");
      expect(yield* ask("pulls__watch", { pull: "acme/app#7", note: "Go on" })).toContain("It is over");
      expect(yield* links.ofThread(thread.id)).toMatchObject([{ isWatched: false }]);
    }),
  );

  it.effect("merges what the thread is about with the account that an agent names, or not at all", () =>
    Effect.gen(function* () {
      tokens.set("ann", "write").set("bob", "write").set("eve", "write");
      pulls.set(7, aPull(7));
      const { account, ask, links, thread } = yield* working;
      const ann = yield* account("ann");
      yield* account("bob");
      yield* account("eve", OTHER_ADDRESS);
      yield* links.add(thread.id, refBy(ann.id), "person");
      expect(yield* ask("pulls__merge", { account: "zoe" })).toContain('There is no account "zoe"');
      expect(yield* ask("pulls__merge", { account: "eve" })).toContain('"eve" is no account on the host');
      expect(merged).toEqual([]);
      expect(yield* ask("pulls__merge", { account: "bob" })).toBe("Merged");
      expect(tokensOf("merge")).toEqual(["bob"]);
    }),
  );

  it.effect(
    "goes on with the other accounts where one is broken, which keeps its credential and can be added again",
    () =>
      Effect.gen(function* () {
        tokens.set("ann", "write").set("bob", "write");
        const { account, accounts, credentialUsers, listing, offered } = yield* working;
        const [bad, good] = [yield* account("ann"), yield* account("bob")];
        yield* (yield* SqlClient.SqlClient)`UPDATE plugin_coding.accounts SET person = '{}' WHERE id::text = ${bad.id}`;
        yield* offered;
        const listed = Effect.map(accounts.list, (all) => all.map(({ id }) => id));
        const before = yield* listed;
        yield* listing();
        const refused = yield* Effect.flip(accounts.ask(bad.id, () => Effect.void));
        const users = (yield* credentialUsers).filter(({ credential }) => credential === bad.credential);
        yield* accounts.add({ kind: bad.kind, address: FORGE_ADDRESS, credential: bad.credential });
        expect(before).toContain(good.id);
        expect(before).not.toContain(bad.id);
        expect(listedBy()).toEqual(["bob"]);
        expect(refused.message).toContain("can't be read");
        expect(users).toMatchObject([{ row: bad.id, problem: "The stored settings of this account can't be read." }]);
        expect(yield* listed).toContain(bad.id);
      }),
  );
});

layer(AdaptersLive.pipe(Layer.provide([ForgesLive, Layer.mock(People, {}), Layer.mock(Accounts, {})])))((it) => {
  it.effect("takes no kind of host from a plugin that is called otherwise, as its accounts would be of no plugin", () =>
    Effect.gen(function* () {
      const { add } = yield* Adapters;
      const refused = yield* Effect.exit(add(adapter, by("misnamed")));
      expect(Exit.isFailure(refused) ? Cause.pretty(refused.cause) : "").toContain(
        '"misnamed" has hosts of the kind "fake"',
      );
      expect(Exit.isSuccess(yield* Effect.exit(add(adapter, by("fake"))))).toBe(true);
    }),
  );
});
