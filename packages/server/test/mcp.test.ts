// @module-tag database
import { clockWith } from "@loft/domain/testing/clockWith";
import { waitUntil } from "@loft/domain/testing/waiting";
import { CredentialRef } from "@loft/domain/Credential";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import { McpServerName } from "@loft/domain/McpServer";
import type { Answer } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as McpOAuth from "@loft/mcp/McpOAuth";
import { startAuthServer, startProtectedServer, visit } from "@loft/mcp/testing/authServer";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern } from "@loft/mcp/testing/servers";
import { makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import type { Workshop } from "@loft/mcp/testing/workshop";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { Contexts } from "../src/context/Contexts.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { valueOf } from "../src/mcp/grants.ts";
import { promptOf } from "../src/mcp/offer.ts";
import { openMcp } from "../src/mcp/open.ts";
import { makeThreadServers } from "../src/agent/threadServers.ts";
import { Requests } from "../src/access/Requests.ts";
import { RequestsLive } from "../src/access/RequestsLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import { nobodyOutside } from "./support/fakes/nobodyOutside.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { quiet, say, start, unasked, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { added, answer, asked, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { EVERYTHING } from "./support/policies.ts";

const tracker = await forFile(startOutside(() => modern(() => makeTracker()).serve));
const startWorkshop = (workshop: Workshop, port?: number) =>
  startOutside(() => modern(() => makeWorkshopServer(workshop)).serve, port);

const script = (code: string) => call("codemode", { code });
/** What the agent of a thread is given for its next message. */
const offered = Effect.fnUntraced(function* (of: Thread.Thread) {
  const { offer } = yield* makeThreadServers(of);
  const { toolsets, parts } = yield* offer;
  return { toolsets, prompt: promptOf(parts), names: toolsets.flatMap(({ tools }) => tools.map(({ name }) => name)) };
}, Effect.scoped);
/** No longer than it takes to see that somebody waits. */
const MOMENT = Duration.millis(100);
/**
 * What something came to, and for how many milliseconds it would have waited at most each time. It waits only for a
 * moment, but for what goes on in the background and takes longer than any of these.
 */
const waitsOf = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const clock = yield* Clock.Clock;
  const waits: Array<number> = [];
  const noting = clockWith(clock, {
    sleep: (duration) => {
      waits.push(Duration.toMillis(duration));
      return clock.sleep(Duration.toMillis(duration) <= 3000 ? Duration.min(duration, MOMENT) : duration);
    },
  });
  return { result: yield* Effect.provideService(effect, Clock.Clock, noting), waits };
});
/** Where no server is there to tell of an answer. */
const nobody = Layer.succeed(ThreadEvents, {
  publish: () => Effect.void,
  after: () => Stream.empty,
  stirs: Stream.empty,
  putAways: Stream.empty,
  begun: Stream.empty,
  queued: Stream.empty,
  begins: Stream.empty,
  settled: Stream.empty,
});
const filled: Answer = { _tag: "Filled", values: { email: "a@b.example", nights: 3 } };

// What only an agent shows, with its scripts, its search and its end. What a thread does with servers is in
// `serversUsed.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on with a question that was answered while Loft was down", () =>
    Effect.gen(function* () {
      const { started, request } = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, started: created } = yield* zoned(...EVERYTHING);
          const { name } = yield* added(tracker.url, [zoneId]);
          yield* start(created.id, call(`${name}__book`, { city: "Lviv" }));
          return { started: created, request: (yield* asked(created))[0] };
        }),
      );
      yield* stopServer;
      yield* runOutside(
        answer(request, filled).pipe(
          Effect.provide(
            RequestsLive.pipe(
              Layer.provide([nobody, nobodyOutside, Layer.mock(Projects, { comeBack: () => Effect.void })]),
            ),
          ),
        ),
      );
      yield* restart();
      const { result, left } = yield* onServer(
        Effect.gen(function* () {
          const items = yield* quiet(started.id, 0);
          return { result: resultOf(items), left: yield* (yield* Requests).ofThread(started.id) };
        }),
      );
      expect(left).toHaveLength(1);
      // The state is what the server gave with its question, and only came back with the answer.
      expect(JSON.parse(result?.text ?? "")).toMatchObject({ said: { action: "accept" }, state: "state of Lviv" });
    }),
  );

  it.effect("gives an agent at work the tools of a server that answers late", () =>
    Effect.gen(function* () {
      const answers = yield* Deferred.make<void>();
      const { serve } = modern(() => makeWorkshopServer(makeWorkshop()));
      const { url } = yield* startOutside(() => (request) => Effect.andThen(Deferred.await(answers), serve(request)));
      const result = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, started } = yield* zoned(...EVERYTHING);
          const { name } = yield* added(url, [zoneId]);
          // Known to be slow, it is waited for only a moment.
          yield* waitsOf(offered(started));
          const question = call(ASK_TOOL, { questions: [{ name: "Tide", question: "Is it high?" }] });
          yield* start(started.id, `${question}\nthen ${call(`${name}__print`, { length: 5 })}`);
          const [open] = yield* asked(started);
          yield* Deferred.succeed(answers, undefined);
          yield* (yield* Contexts)
            .thread(started.id)
            .pipe(
              waitUntil("the agent to have its tools", ({ parts }) =>
                parts.some(
                  ({ place, source }) => place === "tools" && source.kind === "server" && source.name === name,
                ),
              ),
            );
          yield* answer(open, { _tag: "YouDecide" });
          const items = yield* quiet(started.id, 0);
          return items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : [])).at(-1);
        }),
      );
      expect(result).toMatchObject({ isError: false, text: "01234" });
    }),
  );

  it.effect("has a script that names a tool of a server wait until that has answered", () =>
    Effect.gen(function* () {
      const answers = yield* Deferred.make<void>();
      const { serve } = modern(() => makeWorkshopServer(makeWorkshop()));
      const { url } = yield* startOutside(() => (request) => Effect.andThen(Deferred.await(answers), serve(request)));
      const result = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, started } = yield* zoned(...EVERYTHING);
          const { name } = yield* added(url, [zoneId]);
          // Known to be slow, it is waited for only a moment.
          yield* waitsOf(offered(started));
          yield* start(started.id, script(`return await tools.${name}__print({ length: 5 });`));
          yield* (yield* Threads)
            .itemsAfter(started.id, 0)
            .pipe(
              waitUntil("the script to be called", (items) =>
                items.some(({ content }) => content._tag === "Assistant" && content.toolCalls.length > 0),
              ),
            );
          yield* Deferred.succeed(answers, undefined);
          return resultOf(yield* quiet(started.id, 0));
        }),
      );
      expect(result).toMatchObject({ isError: false, text: "01234" });
    }),
  );

  it.effect("lets an agent search for the tools of a server that has many, and scripts call them at once", () =>
    Effect.gen(function* () {
      const workshop = makeWorkshop();
      workshop.tools.push(
        ...Array.from({ length: 400 }, (_, index) => ({
          name: `device_${index}`,
          description: index === 250 ? "Opens the garage door." : `Reads sensor number ${index} of the house.`,
          inputSchema: { type: "object", properties: { reason: { type: "string", description: "Why it is needed" } } },
        })),
      );
      const { url } = yield* startWorkshop(workshop);
      const { found, loaded, scripted, prompt } = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, started } = yield* zoned(...EVERYTHING);
          // Its dash is no part of a name in a script, and so of none anywhere.
          const server = McpServerName.make("garden-shed");
          yield* added(url, [zoneId], { name: server });
          // On a busy host it may take longer than an agent waits for it.
          yield* offered(started).pipe(waitUntil("its tools to be known", ({ toolsets }) => toolsets.length > 0));
          const searched = yield* say(started.id, call("tool_search", { query: "garage door", limit: 2 }));
          const search = searched.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : [])).at(-1);
          const works = resultOf(yield* say(started.id, call("garden_shed__device_250", { reason: "home" })));
          const code = `
        const found = await api({ query: "garage door", namespace: "${server}" });
        return [found.includes("tools.garden_shed__device_250("), await tools.garden_shed__device_7({})];
      `;
          return {
            found: search,
            loaded: works,
            scripted: resultOf(yield* say(started.id, script(code))),
            prompt: (yield* offered(started)).prompt,
          };
        }),
      );
      expect(found?.text).toContain("garden_shed__device_250");
      expect(loaded).toMatchObject({ isError: false, text: "called device_250" });
      expect(scripted?.text).toContain("true");
      expect(scripted?.text).toContain("called device_7");
      expect(prompt).toContain("404 tools, which are not listed");
      expect(prompt.length).toBeLessThan(2000);
    }),
  );

  it.effect("tells an agent once what a server says of itself, with the first result, also of a script", () =>
    Effect.gen(function* () {
      const workshop = makeWorkshop();
      workshop.instructions = `Look first.\n\n# For everything\n\n${"Then look again. ".repeat(20)}`;
      const { url } = yield* startWorkshop(workshop);
      const { inTalk, scripted } = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, project, started } = yield* zoned(...EVERYTHING);
          const { name } = yield* added(url, [zoneId]);
          const print = Effect.map(say(started.id, call(`${name}__print`, { length: 3 })), resultOf);
          const other = yield* unasked([], project.id);
          return {
            inTalk: [yield* print, yield* print].map((result) => result?.text),
            scripted: resultOf(
              yield* say(other.id, script(`return (await tools.${name}__print({ length: 3 })) + "!"`)),
            ),
          };
        }),
      );
      expect(inTalk[0]).toMatch(/^012\n/);
      expect(inTalk[0]).toContain("> # For everything");
      expect(inTalk[1]).toBe("012");
      // A script gets what the tool said, and the words come behind what it returns.
      expect(scripted?.text).toContain("012!");
      expect(scripted?.text).toContain("> # For everything");
      expect(scripted).toMatchObject({ calls: [{ output: "012" }] });
    }),
  );

  it.effect("gives servers to subagents and scripts, and shows what a script's calls got", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const { zoneId, started } = yield* zoned(...EVERYTHING);
        const { name } = yield* added(tracker.url, [zoneId]);
        yield* say(started.id, call("delegate", { title: "adds", task: call(`${name}__add`, { a: 2, b: 2 }) }));
        yield* quiet(started.id, 1);
        const [child] = yield* threads.children(started.id);
        const code = `return [(await tools.${name}__add({ a: 20, b: 3 })).sum + 1, (await api("${name}__add")).includes("Promise<{ sum?: number }>")]`;
        const delegated = child === undefined ? undefined : resultOf(yield* threads.itemsAfter(child.id, 0));
        const scripted = resultOf(yield* say(started.id, script(code)));
        expect(delegated).toMatchObject({ isError: false, text: "4" });
        expect(scripted?.text).toContain("24");
        expect(scripted?.text).toContain("true");
        expect(scripted).toMatchObject({ calls: [{ input: '{"a":20,"b":3}', state: "done", output: "23" }] });
      }),
    ),
  );

  it.effect("renews a token once, however many connections find at once that it is over", () =>
    onServer(
      Effect.gen(function* () {
        const auth = yield* startAuthServer();
        const url = yield* startProtectedServer(auth);
        const started = yield* McpOAuth.startSignIn({
          serverUrl: url,
          redirectUrl: "https://loft.example/callback",
          clientName: "Loft",
          clientMetadataUrl: null,
          privateHosts: "all",
        });
        const callback = yield* visit(started.url);
        const grant = yield* McpOAuth.finishSignIn({ signIn: started.signIn, callback, privateHosts: "all" });
        const ref = CredentialRef.make("loft/renewed");
        yield* (yield* Credentials).create({ ref, description: "", zones: NO_ZONE }, valueOf(grant));
        const server = yield* added(url, [(yield* zone).id], { signIn: { _tag: "OAuth", ref } });
        auth.access.clear();
        const lists = yield* Effect.forEach(
          Array.from({ length: 5 }),
          () => Effect.flatMap(openMcp(server, { onBroken: Effect.void }), ({ tools }) => tools),
          { concurrency: "unbounded" },
        );
        const refreshes = auth.seen.refreshes;
        const listed = lists.map(({ tools }) => tools.length > 0);
        expect(refreshes).toBe(1);
        expect(listed).toEqual([true, true, true, true, true]);
      }),
    ),
  );
});
