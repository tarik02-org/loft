import type { McpServer } from "@loft/domain/McpServer";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import type { McpConnection } from "@loft/mcp/McpConnection";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { Access } from "../src/access/Access.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { Requests } from "../src/access/Requests.ts";
import { makeThreadServers } from "../src/agent/threadServers.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { Instances } from "../src/equipment/Instances.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import type { McpSeen } from "../src/mcp/McpRegistry.ts";
import { McpServers } from "../src/mcp/McpServers.ts";
import { makeMcpTools } from "../src/mcp/McpToolsLive.ts";
import { McpTools } from "../src/mcp/McpTools.ts";
import { promptOf } from "../src/mcp/offer.ts";
import { SentCalls } from "../src/mcp/SentCalls.ts";
import { ToolSets } from "../src/mcp/ToolSets.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Site } from "../src/site/Site.ts";
import { nowhere } from "./support/fakes/nowhere.ts";

const of = { id: ThreadId.make("a-thread"), projectId: ProjectId.make("a-project") };
const serverOf = (name: string): McpServer => ({
  name: McpServerName.make(name),
  title: name,
  at: atAddress(`https://${name}.example/mcp`),
  signIn: { _tag: "None" },
  zones: NO_ZONE,
});
const refused = Effect.die(new Error("Nobody calls it here"));
/** One that has a single tool. */
const CONNECTION: McpConnection = {
  server: { name: "", version: "1", instructions: "", protocolVersion: "", capabilities: [] },
  tools: Effect.succeed({
    tools: [
      {
        name: "look",
        title: "look",
        description: "",
        inputSchema: { type: "object" },
        outputSchema: null,
        hints: { isReadOnly: true, isDestructive: false, isIdempotent: true, isOpenWorld: false },
      },
    ],
    leftOut: [],
  }),
  callTool: () => refused,
  changes: Stream.empty,
  skills: { list: refused, read: () => refused },
  events: {
    isSupported: false,
    types: refused,
    subscribe: () => Stream.empty,
    subscribeWebhook: () => refused,
    unsubscribeWebhook: () => refused,
  },
};

/** What a thread has of servers that answer only once they are let. */
const around = (names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const servers = yield* Effect.forEach(names, (name) =>
      Effect.map(Deferred.make<void>(), (answers) => ({ server: serverOf(name), answers })),
    );
    const seen = new Map<McpServerName, McpSeen>();
    const connect = (name: McpServerName) =>
      Effect.gen(function* () {
        const one = yield* Effect.orDie(Effect.fromNullishOr(servers.find(({ server }) => server.name === name)));
        yield* Deferred.await(one.answers);
        return CONNECTION;
      });
    const services = Layer.provideMerge(
      Layer.effect(McpTools, makeMcpTools()),
      Layer.mergeAll(
        Layer.mock(McpRegistry, {
          seen: (name) => Effect.sync(() => seen.get(name) ?? null),
          see: ({ name }, what) => Effect.sync(() => void seen.set(name, what)),
          needed: () => Effect.succeed(null),
        }),
        Layer.mock(McpServers, {
          isOff: () => Effect.succeed(false),
          usable: () => Effect.succeed(servers.map(({ server }) => server)),
          connect,
        }),
        Layer.mock(ToolSets, { ownerOf: () => Effect.undefined }),
        Layer.mock(Instances, { register: () => Effect.void }),
        Layer.mock(Access, {}),
        Layer.mock(Ceilings, {}),
        Layer.mock(CredentialUses, {}),
        Layer.mock(Credentials, {}),
        Layer.mock(Projects, {}),
        Layer.mock(Requests, {}),
        Layer.mock(SentCalls, {}),
        Layer.mock(WorkspaceFiles, {}),
        Layer.mock(Site, {
          home: "https://loft.example",
          publicHome: null,
          originOf: () => undefined,
          calledAt: () => undefined,
          isOwn: () => false,
          besides: (host) => `https://${host}`,
          visitorOf: () => ({ address: "127.0.0.1", userAgent: "" }),
          cookie: { name: "loft", secure: false },
        }),
        NodeCrypto.layer,
        nowhere,
      ),
    );
    const thread = yield* Effect.provideContext(makeThreadServers(of), yield* Layer.build(services));
    return {
      thread,
      answers: (name: string) =>
        Effect.forEach(servers, (one) =>
          one.server.name === name ? Deferred.succeed(one.answers, undefined) : Effect.void,
        ),
    };
  });

it.effect("has the tools of each server that answers late as soon as it does, whatever the others do", () =>
  Effect.gen(function* () {
    const { thread, answers } = yield* around(["shed", "harbour"]);
    const offering = yield* Effect.forkChild(thread.offer, { startImmediately: true });
    // It waits for three seconds, once it has begun to.
    yield* Effect.andThen(
      TestClock.adjust("1 second"),
      Effect.sync(() => offering.pollUnsafe() !== undefined),
    ).pipe(waitUntil("the thread to go on without them", (isOver) => isOver));
    const { toolsets, parts } = yield* Fiber.join(offering);
    const given: Array<ReadonlyArray<string>> = [];
    yield* Effect.forkScoped(
      thread.later((known) =>
        Effect.map(known, (offer) => void given.push(offer.toolsets.map(({ name }) => name).toSorted())),
      ),
    );
    const isGiven = (count: number) =>
      Effect.sync(() => given.length).pipe(waitUntil(`${count} offers`, (now) => now === count));
    yield* answers("shed");
    yield* isGiven(1);
    yield* answers("harbour");
    yield* isGiven(2);
    expect(toolsets).toEqual([]);
    expect(promptOf(parts)).toContain("`shed` has not answered yet. You have its tools from the step after it does.");
    expect(given).toEqual([["shed"], ["harbour", "shed"]]);
  }),
);

it.effect("waits three seconds for a server, and only a moment for one that it has waited for in vain", () =>
  Effect.gen(function* () {
    const { thread } = yield* around(["shed"]);
    const waited = Effect.gen(function* () {
      const offering = yield* Effect.forkChild(Effect.timed(thread.offer), { startImmediately: true });
      yield* Effect.andThen(
        TestClock.adjust("100 millis"),
        Effect.sync(() => offering.pollUnsafe() !== undefined),
      ).pipe(waitUntil("the thread to go on without it", (isOver) => isOver));
      return Duration.toMillis((yield* Fiber.join(offering))[0]);
    });
    const [first, second] = [yield* waited, yield* waited];
    expect(first).toBeGreaterThanOrEqual(3000);
    expect(first).toBeLessThan(3500);
    expect(second).toBeGreaterThanOrEqual(500);
    expect(second).toBeLessThan(1000);
  }),
);

it.effect("holds up only the scripts that name a server which has not answered yet", () =>
  Effect.gen(function* () {
    const { thread, answers } = yield* around(["garden-shed", "harbour"]);
    const offering = yield* Effect.forkChild(thread.offer, { startImmediately: true });
    yield* Effect.sync(() => offering.pollUnsafe() !== undefined).pipe(
      passing("1 second"),
      waitUntil("the thread to go on without them", (isOver) => isOver),
    );
    const given: Array<ReadonlyArray<string>> = [];
    const named = (code: string) =>
      thread.named(
        code,
        () => false,
        (known) => Effect.map(known, ({ toolsets }) => void given.push(toolsets.map(({ name }) => name))),
      );
    yield* named("return garden.shed + harbour;");
    expect(given).toEqual([]);
    const called = yield* Effect.forkChild(named("return tools.garden_shed__look({});"), { startImmediately: true });
    const searched = yield* Effect.forkChild(named('return api({ namespace: "garden-shed" });'), {
      startImmediately: true,
    });
    expect([called.pollUnsafe(), searched.pollUnsafe()]).toEqual([undefined, undefined]);
    yield* answers("garden-shed");
    yield* Fiber.joinAll([called, searched]);
    expect(given).toEqual([["garden-shed"], ["garden-shed"]]);
  }),
);
