import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { McpAt, McpServer } from "@loft/domain/McpServer";
import type { Environment } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import type { Answer, Request } from "@loft/domain/Request";
import { resolve } from "@loft/domain/Settings";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import { FileProblem } from "@loft/domain/WorkspaceFile";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { Access } from "../../../src/access/Access.ts";
import type { Intended } from "../../../src/access/Access.ts";
import { Requests } from "../../../src/access/Requests.ts";
import { makeRequests } from "../../../src/access/RequestsLive.ts";
import { requestStoreTest } from "../../../src/access/RequestStoreTest.ts";
import { SaidByHand } from "../../../src/access/SaidByHand.ts";
import { makeThreadServers } from "../../../src/agent/threadServers.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { WorkspaceFiles } from "../../../src/files/WorkspaceFiles.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { McpRegistry } from "../../../src/mcp/McpRegistry.ts";
import { McpRegistryTest } from "../../../src/mcp/McpRegistryTest.ts";
import { McpServers } from "../../../src/mcp/McpServers.ts";
import { makeMcpServers } from "../../../src/mcp/McpServersLive.ts";
import { McpToolsLive } from "../../../src/mcp/McpToolsLive.ts";
import { promptOf } from "../../../src/mcp/offer.ts";
import { SentCalls } from "../../../src/mcp/SentCalls.ts";
import { SentCallsTest } from "../../../src/mcp/SentCallsTest.ts";
import { PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Site } from "../../../src/site/Site.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { equippedOf } from "../equipped.ts";
import { nobodyOutside } from "../fakes/nobodyOutside.ts";
import { nowhere } from "../fakes/nowhere.ts";

const threadId = ThreadId.make("a-thread");
const projectId = ProjectId.make("a-project");
const zoneId = ZoneId.make("a-zone");

/**
 * What one thread does with MCP servers, without a Loft: the servers are real ones of the test, and what is stored
 * outlives each start. `may` decides about a call, by its target. The thread has these `environments`, which are `where`.
 */
export const makeServersHere = Effect.fnUntraced(function* ({
  zone = zoneId,
  may = () => true,
  environments = () => [],
  where = nowhere,
}: {
  readonly zone?: ZoneId;
  readonly may?: (intended: Intended) => boolean;
  readonly environments?: () => ReadonlyArray<Environment>;
  readonly where?: typeof nowhere;
} = {}) {
  let made = 0;
  let level: "on" | "off" = "on";
  const files = new Map<string, Uint8Array>();
  const asked: Array<Intended> = [];
  const stored = yield* Layer.build(
    Layer.mergeAll(McpRegistryTest, SentCallsTest, requestStoreTest(new Map([[threadId, {}]]))),
  );
  const registry = Context.get(stored, McpRegistry);
  const Around = Layer.mergeAll(
    Layer.succeedContext(stored),
    WithoutDatabase,
    NodeCrypto.layer,
    PluginRegistryLive,
    nobodyOutside,
    Layer.mock(ThreadStore, { openWithParent: () => Effect.void }),
    Layer.mock(SaidByHand, { say: () => Effect.void }),
    Layer.mock(Instances, { register: () => Effect.void }),
    Layer.mock(TurnedOff, { has: () => Effect.succeed(false), changes: Stream.never }),
    Layer.mock(Ceilings, { of: () => Effect.undefined }),
    Layer.mock(Credentials, {}),
    Layer.mock(CredentialUses, { record: () => Effect.void }),
    Layer.succeed(Site, makeSite({ origin: undefined, port: 0 })),
    Layer.mock(Projects, {
      comeBack: () => Effect.void,
      equipped: (id) =>
        Effect.sync(() => {
          const said = {
            source: { kind: "project" as const, id, name: id },
            settings: { equipment: { "mcp/*": level } },
          };
          const equipped = equippedOf(id, { settings: resolve([said]), environments: environments() });
          return { ...equipped, view: { ...equipped.view, zoneId: zone } };
        }),
    }),
    Layer.mock(Access, {
      check: (_call, intended) =>
        Effect.suspend(() => {
          asked.push(intended);
          return may(intended) ? Effect.succeed({}) : Tool.failed("The rules do not allow this");
        }),
    }),
    Layer.mock(WorkspaceFiles, {
      makeFolder: () => Effect.void,
      write: (_id, path, bytes) => Effect.sync(() => void files.set(path, bytes)),
      read: (_id, path) => {
        const bytes = files.get(path);
        return bytes === undefined ? new FileProblem({ code: "ENOENT", path }) : Effect.succeed(bytes);
      },
    }),
  );

  /** A Loft that knows of these servers, and the session of the thread there, until it ends. */
  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const live = McpToolsLive.pipe(
      Layer.provideMerge(
        Layer.mergeAll(Layer.effect(McpServers, makeMcpServers()), Layer.effect(Requests, makeRequests())),
      ),
      Layer.provideMerge(Around),
      Layer.provideMerge(where),
    );
    const context = yield* Layer.buildWithScope(live, scope);
    const requests = Context.get(context, Requests);
    const thread = yield* makeThreadServers({ id: threadId, projectId }).pipe(
      Effect.provideContext(context),
      Scope.provide(scope),
    );
    const shown = ({ toolsets, parts }: Effect.Success<typeof thread.offer>) => ({
      prompt: promptOf(parts),
      tools: toolsets.flatMap(({ tools }) => tools),
      isDeferred: toolsets.map(({ isDeferred }) => isDeferred),
    });
    const offer = Effect.map(thread.offer, shown);
    const open = (count = 1) => requests.open.pipe(waitUntil(`${count} open requests`, (all) => all.length === count));
    return {
      servers: Context.get(context, McpServers),
      thread,
      /** What the agent is offered with its next message. */
      offer,
      /** The same, however long the servers take on a busy host. */
      offerOfAll: Effect.gen(function* () {
        let last = yield* thread.offer;
        // Not asked again: that would begin another look, which may take as long.
        yield* thread
          .later((known) =>
            Effect.map(known, (now) => {
              last = now;
            }),
          )
          .pipe(waitFor("all servers to have answered"));
        return shown(last);
      }),
      /** Calls a tool as a script does, and answers what it is told. */
      call: Effect.fnUntraced(function* (
        name: string,
        input: Record<string, unknown> = {},
        {
          callId = `call-${(made += 1)}`,
          inScript = false,
        }: { readonly callId?: string; readonly inScript?: boolean } = {},
      ) {
        const found = Effect.map(offer, ({ tools }) => tools.find((one) => one.name === name));
        const tool =
          (yield* found) ??
          (yield* Effect.andThen(
            thread.named(
              name,
              () => false,
              () => Effect.void,
            ),
            found,
          ));
        if (tool === undefined) {
          return { text: `There is no tool ${name}`, images: [], isError: true };
        }
        const its = { callId: CallId.make(callId), inScript, output: () => undefined, resumes: () => false };
        return yield* tool.run(input, its).pipe(
          Effect.map((said) => {
            const { text, images = [] } = typeof said === "string" ? { text: said } : said;
            return { text, images, isError: false };
          }),
          Effect.catch(({ message }) => Effect.succeed({ text: message, images: [], isError: true })),
        );
      }),
      /** Waits until so much is asked of the person. */
      open,
      answer: (request: Pick<Request, "id"> | undefined, answer: Answer) =>
        Effect.flatMap(Effect.fromNullishOr(request), ({ id }) => requests.answer(id, answer)),
      asked: requests.ofThread(threadId),
      end: Scope.close(scope, Exit.void),
    };
  });

  return {
    start,
    registry,
    calls: Context.get(stored, SentCalls),
    files,
    /** What was asked whether it may be done, in order. */
    checked: asked,
    /** Has all threads have servers, or none. */
    turn: (next: "on" | "off") =>
      Effect.sync(() => {
        level = next;
      }),
    add: (
      at: string | McpAt,
      { name = `server${(made += 1)}`, ...more }: Partial<Omit<McpServer, "name">> & { readonly name?: string } = {},
    ) =>
      registry.create(
        {
          name: McpServerName.make(name),
          title: name,
          at: typeof at === "string" ? atAddress(at, true) : at,
          signIn: { _tag: "None" },
          zones: onlyIn(zone),
          ...more,
        },
        { level: null },
      ),
  };
});
