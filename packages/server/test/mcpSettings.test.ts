import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE } from "@loft/domain/Zones";
import { startAuthServer, startProtectedServer } from "@loft/mcp/testing/authServer";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern } from "@loft/mcp/testing/servers";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { makeEventTracker } from "./support/fakes/mcpTracker.ts";
import { makeMcpSettingsHere, ORIGIN } from "./support/kits/mcpSettingsHere.ts";
import { startOutside } from "./support/kits/mcpServer.ts";

const valueOf = (secret: string) => ({ _tag: "Secret", value: Redacted.make(secret) }) as const;
const NONE = { _tag: "None" } as const;
const refsOf = ({ credentials }: Effect.Success<typeof makeMcpSettingsHere>) =>
  Effect.map(credentials.list, (all) => all.map(({ ref }) => ref));

it.live("tells at once that a server is away, also one that has only events", () =>
  Effect.gen(function* () {
    const { start, add } = yield* makeMcpSettingsHere;
    const { status } = yield* start;
    const withTools = yield* startOutside(() => modern(() => makeTracker()).serve);
    const withEvents = yield* makeEventTracker();
    yield* add("leaving", withTools.url, NONE);
    yield* add("ringing", withEvents.url, NONE);
    expect([(yield* status("leaving")).problem, (yield* status("ringing")).problem]).toEqual([null, null]);
    yield* withTools.stop;
    yield* withEvents.stop;
    // What it said before is still there, beside what is wrong now.
    expect(yield* status("leaving")).toMatchObject({
      problem: { kind: "Unreachable" },
      about: { title: "Issue Tracker" },
    });
    expect(yield* status("ringing")).toMatchObject({ problem: { kind: "Unreachable" }, about: { title: "tracker" } });
  }),
);

it.live("finds out what an address needs", () =>
  Effect.gen(function* () {
    const { start, registry } = yield* makeMcpSettingsHere;
    const { keeper } = yield* start;
    const auth = yield* startAuthServer({ registers: false });
    const closed = yield* startProtectedServer(auth);
    const { url } = yield* startOutside(() => modern(() => makeTracker()).serve);
    const { url: page } = yield* startOutside(() => () => Effect.sync(() => new Response("<h1>Hello</h1>")));
    const trial = (address: string, isPrivate = true) => keeper.try({ at: atAddress(address, isPrivate) }, ORIGIN);
    const open = yield* trial(url);
    expect(open).toMatchObject({ problem: null, about: { title: "Issue Tracker" }, page: null });
    expect(open.about?.tools).toContainEqual({
      name: "add",
      title: "Add numbers",
      description: "Adds two numbers.",
      category: "read",
      isDangerousByName: false,
    });
    expect(yield* trial(closed)).toEqual({
      problem: { kind: "SignIn", text: "It asks to sign in." },
      about: null,
      page: { issuer: auth.origin, needsClient: true },
      // No plugin knows whose page it is.
      place: null,
      scopes: ["read"],
      redirectUrl: `${ORIGIN}/api/mcp/callback`,
    });
    // Nobody said that it may be on this machine.
    expect((yield* trial(url, false)).problem?.kind).toBe("Private");
    expect((yield* trial(page)).problem?.text).toContain("Check its address");
    expect(yield* registry.list).toEqual([]);
  }),
);

it.live("signs in through the browser that started it, once", () =>
  Effect.gen(function* () {
    const { start, add, refOf } = yield* makeMcpSettingsHere;
    const { status, begin, signIns } = yield* start;
    yield* add("tracker", yield* startProtectedServer(yield* startAuthServer()));
    const before = yield* status("tracker");
    const { back, browser } = yield* begin("tracker");
    const forged = new URLSearchParams([...back]);
    forged.set("state", "0".repeat(64));
    const wrong = [
      yield* signIns.finish(forged, browser),
      // Who knows the address, but is not the browser.
      yield* signIns.finish(back, undefined),
      yield* signIns.finish(back, "guess"),
    ];
    const none = yield* refOf("tracker");
    const { end } = yield* signIns.finish(back, browser);
    expect(before).toMatchObject({ problem: { kind: "SignIn" }, about: null });
    expect(wrong).toEqual([{ end: "unknown" }, { end: "unknown" }, { end: "unknown" }]);
    expect([none, end]).toEqual([null, "done"]);
    expect(yield* refOf("tracker")).toBe("loft/mcp-tracker");
    expect(yield* status("tracker")).toMatchObject({ problem: null, about: { title: "Issue Tracker" } });
    expect(yield* signIns.finish(back, browser)).toEqual({ end: "unknown" });
  }),
);

it.live("asks for a client where a server registers none, and says so of one that is not known", () =>
  Effect.gen(function* () {
    const { start, add } = yield* makeMcpSettingsHere;
    const { begin } = yield* start;
    yield* add("closed", yield* startProtectedServer(yield* startAuthServer({ registers: false })));
    const refused = yield* Effect.flip(begin("closed"));
    expect(refused).toMatchObject({ _tag: "McpClientNeeded", redirectUrl: `${ORIGIN}/api/mcp/callback` });
  }),
);

it.live("keeps a sign-in whose browser goes away while its tokens are on the way", () =>
  Effect.gen(function* () {
    const { start, add, refOf } = yield* makeMcpSettingsHere;
    const { begin, signIns, status } = yield* start;
    const [asked, mayAnswer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const gave = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(mayAnswer));
    yield* add("left", yield* startProtectedServer(yield* startAuthServer({ gave })));
    const { back, browser } = yield* begin("left");
    const finishing = yield* Effect.forkChild(signIns.finish(back, browser));
    yield* Deferred.await(asked);
    const leaving = yield* Effect.forkChild(Fiber.interrupt(finishing), { startImmediately: true });
    yield* Deferred.succeed(mayAnswer, undefined);
    yield* Fiber.join(leaving);
    expect(yield* refOf("left")).toBe("loft/mcp-left");
    expect(yield* status("left")).toMatchObject({ problem: null });
  }),
);

it.live("leaves what a person said of a sign-in as it is when they sign in again", () =>
  Effect.gen(function* () {
    const { start, add, credentials } = yield* makeMcpSettingsHere;
    const { signIn } = yield* start;
    yield* add("again", yield* startProtectedServer(yield* startAuthServer()));
    const ref = CredentialRef.make("loft/mcp-again");
    const said = { description: "Also for curl", zones: NO_ZONE };
    const first = yield* signIn("again");
    yield* credentials.write({ ref, ...said }, undefined);
    const second = yield* signIn("again");
    expect([first, second]).toEqual(["done", "done"]);
    expect((yield* credentials.list).find((one) => one.ref === ref)).toMatchObject(said);
  }),
);

it.live("keeps what a person said no to as it was, and says so", () =>
  Effect.gen(function* () {
    const { start, add, refOf } = yield* makeMcpSettingsHere;
    const { begin, signIns } = yield* start;
    yield* add("denied", yield* startProtectedServer(yield* startAuthServer()));
    const { back, browser } = yield* begin("denied");
    const refusal = new URLSearchParams({ state: back.get("state") ?? "", error: "access_denied" });
    expect(yield* signIns.finish(refusal, browser)).toEqual({ end: "denied", name: "denied" });
    expect(yield* refOf("denied")).toBeNull();
  }),
);

it.effect("renews a token once for all connections that find it over, and still has the sign-in after a restart", () =>
  Effect.gen(function* () {
    const { start, add } = yield* makeMcpSettingsHere;
    const auth = yield* startAuthServer({ expiresIn: 1 });
    yield* add("hasty", yield* startProtectedServer(auth));
    const first = yield* start;
    const end = yield* first.signIn("hasty");
    yield* first.end;
    // It is good until its very end.
    yield* TestClock.adjust("2 seconds");
    const { status } = yield* start;
    // The refresh token works once: a second use would sign out.
    const all = yield* Effect.all(
      Array.from({ length: 5 }, () => status("hasty")),
      { concurrency: "unbounded" },
    );
    const renewed = [auth.seen.refreshes > 0, auth.refresh.size];
    // What it was renewed to is kept, so it can be renewed once more.
    yield* TestClock.adjust("2 seconds");
    const later = yield* status("hasty");
    auth.refresh.clear();
    auth.access.clear();
    expect(end).toBe("done");
    expect([...all, later].map(({ problem }) => problem)).toEqual([...all, later].map(() => null));
    expect(renewed).toEqual([true, 1]);
    expect(yield* status("hasty")).toMatchObject({ problem: { kind: "SignIn", text: "The sign-in is over." } });
  }),
);

it.live("asks for more access once a call needs that, and has the calls that wait for it go on", () =>
  Effect.gen(function* () {
    const { start, add } = yield* makeMcpSettingsHere;
    const { status, signIn, servers, waiting, answered } = yield* start;
    const auth = yield* startAuthServer();
    yield* add("scoped", yield* startProtectedServer(auth));
    yield* add("other", yield* startProtectedServer(auth));
    yield* signIn("scoped");
    const add2 = Effect.scoped(
      Effect.flatMap(servers.connect(McpServerName.make("scoped")), ({ callTool }) => callTool("add", { a: 1, b: 2 })),
    );
    const refused = yield* Effect.flip(add2);
    const problem = (yield* status("scoped")).problem;
    const waits = yield* waiting("scoped");
    yield* waiting("other");
    const end = yield* signIn("scoped");
    expect(refused).toMatchObject({ _tag: "McpSignInNeeded" });
    expect(problem).toMatchObject({ kind: "Scope", text: expect.stringContaining("It asks for more access: write.") });
    expect(end).toBe("done");
    expect(yield* Fiber.join(waits)).toEqual({ _tag: "Visited" });
    // Who waits for another server goes on waiting.
    expect(yield* answered).toEqual(expect.arrayContaining([null]));
    expect(yield* status("scoped")).toMatchObject({ problem: null });
    expect(yield* add2).toMatchObject({ _tag: "Done", value: { isError: false } });
  }),
);

it.live("signs in with a stored credential, and tells when it is refused", () =>
  Effect.gen(function* () {
    const { start, add, credentials } = yield* makeMcpSettingsHere;
    const { status, keeper, waiting } = yield* start;
    const { url } = yield* startOutside(() => {
      const { serve } = modern(() => makeTracker());
      return (request) =>
        request.headers.get("authorization") === "Bearer right"
          ? serve(request)
          : Effect.succeed(new Response(null, { status: 401 }));
    });
    const ref = CredentialRef.make("loft/key");
    yield* credentials.create({ ref, description: "", zones: NO_ZONE }, valueOf("wrong"));
    yield* add("keyed", url, { _tag: "None" });
    const waits = yield* waiting("keyed");
    const save = (one: CredentialRef) =>
      keeper.save(McpServerName.make("keyed"), {
        at: atAddress(url, true),
        zones: NO_ZONE,
        signIn: { _tag: "Credential", ref: one },
      });
    const missing = yield* Effect.flip(save(CredentialRef.make("loft/none")));
    yield* save(ref);
    const refused = (yield* status("keyed")).problem;
    yield* credentials.write({ ref, description: "", zones: NO_ZONE }, valueOf("right"));
    expect(missing).toMatchObject({ _tag: "NotFound", entity: "Credential" });
    expect(refused).toEqual({ kind: "SignIn", text: "It doesn't accept loft/key." });
    expect(yield* status("keyed")).toMatchObject({ problem: null });
    // Whoever waited for a sign-in goes on with this one.
    expect(yield* Fiber.join(waits)).toEqual({ _tag: "Visited" });
  }),
);

it.live("forgets a sign-in with its server, or as that goes to another address", () =>
  Effect.gen(function* () {
    const here = yield* makeMcpSettingsHere;
    const { signIn, keeper } = yield* here.start;
    const url = yield* startProtectedServer(yield* startAuthServer());
    const name = McpServerName.make("gone");
    const REF = "loft/mcp-gone";
    yield* here.add("gone", url);
    yield* signIn("gone");
    const saved = { at: atAddress(url, true), zones: NO_ZONE, signIn: { _tag: "OAuth" } } as const;
    yield* keeper.save(name, saved);
    const kept = yield* refsOf(here);
    // At another address it is another server, which must not get this one's token.
    yield* keeper.save(name, { ...saved, at: atAddress(`${url}elsewhere`, true) });
    const moved = [yield* refsOf(here), yield* here.refOf("gone")];
    yield* keeper.save(name, saved);
    yield* signIn("gone");
    const again = yield* refsOf(here);
    yield* keeper.remove(name);
    expect([kept, again]).toEqual([[REF], [REF]]);
    expect(moved).toEqual([[], null]);
    expect(yield* refsOf(here)).toEqual([]);
  }),
);

it.live("gives what a person signed in to at one server to no other that has its name by then", () =>
  Effect.gen(function* () {
    const here = yield* makeMcpSettingsHere;
    const { begin, signIns } = yield* here.start;
    yield* here.add("replaced", yield* startProtectedServer(yield* startAuthServer()));
    const { back, browser } = yield* begin("replaced");
    const server = yield* here.registry.get(McpServerName.make("replaced"));
    // As when somebody changed it while the page was still being looked for: what was started is not forgotten then.
    yield* here.registry.save({ ...server, at: atAddress("https://other.example.com/mcp", true) });
    expect(yield* signIns.finish(back, browser)).toEqual({ end: "failed", name: "replaced" });
    expect(yield* here.refOf("replaced")).toBeNull();
    expect(yield* refsOf(here)).toEqual([]);
  }),
);

it.live("calls a server by its name until it is given a title, and keeps that when nothing is said of it", () =>
  Effect.gen(function* () {
    const { keeper } = yield* (yield* makeMcpSettingsHere).start;
    const name = McpServerName.make("silpo");
    const said = { at: atAddress("https://silpo.example/mcp"), zones: NO_ZONE, signIn: { _tag: "None" } } as const;
    const titles = [
      (yield* keeper.create({ name, ...said, level: null })).title,
      (yield* keeper.save(name, { ...said, title: " Сільпо " })).title,
      (yield* keeper.save(name, said)).title,
    ];
    expect(titles).toEqual(["silpo", "Сільпо", "Сільпо"]);
  }),
);
