import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CallId } from "@loft/domain/CallId";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { CreateMcpServer, McpClient } from "@loft/domain/McpServer";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import { visit } from "@loft/mcp/testing/authServer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { Requests } from "../../../src/access/Requests.ts";
import { makeRequests } from "../../../src/access/RequestsLive.ts";
import { requestStoreTest } from "../../../src/access/RequestStoreTest.ts";
import { SaidByHand } from "../../../src/access/SaidByHand.ts";
import { Connections } from "../../../src/credentials/Connections.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { makeSignInStoreTest } from "../../../src/credentials/SignInStoreTest.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { makeMcpKeeper } from "../../../src/mcp/keeper.ts";
import { McpRegistry } from "../../../src/mcp/McpRegistry.ts";
import { McpRegistryTest } from "../../../src/mcp/McpRegistryTest.ts";
import { McpServers } from "../../../src/mcp/McpServers.ts";
import { makeMcpServers } from "../../../src/mcp/McpServersLive.ts";
import { McpSignIns, settingsUrl } from "../../../src/mcp/McpSignIns.ts";
import { makeMcpSignIns } from "../../../src/mcp/McpSignInsLive.ts";
import { McpToolsLive } from "../../../src/mcp/McpToolsLive.ts";
import { PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Site } from "../../../src/site/Site.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { nobodyOutside } from "../fakes/nobodyOutside.ts";
import { nowhere } from "../fakes/nowhere.ts";
import { credentialsHere } from "./credentialsHere.ts";

/** Under which address the browser has Loft open. */
export const ORIGIN = "http://loft.test";
const threadId = ThreadId.make("a-thread");
const site = makeSite({ origin: undefined, port: 0 });

/**
 * What a person does with MCP servers in the settings, and how they sign in to them, without a Loft: the servers, and those
 * who let people in, are real ones of the test. What is stored outlives each start.
 */
export const makeMcpSettingsHere = Effect.gen(function* () {
  const signInStore = makeSignInStoreTest();
  const stored = yield* Layer.build(
    Layer.mergeAll(
      McpRegistryTest,
      requestStoreTest(new Map([[threadId, {}]])),
      credentialsHere(),
      Layer.mock(ThreadStore, { openWithParent: () => Effect.void }),
      Layer.mock(Instances, { register: () => Effect.void }),
      Layer.mock(TurnedOff, { has: () => Effect.succeed(false), changes: Stream.never }),
      Layer.mock(Connections, { placeOf: () => Effect.undefined }),
      Layer.mock(Projects, { comeBack: () => Effect.void }),
      Layer.succeed(Site, site),
      Layer.mock(SaidByHand, { say: () => Effect.void }),
      NodeCrypto.layer,
      nobodyOutside,
      nowhere,
      PluginRegistryLive,
    ),
  );

  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const live = McpToolsLive.pipe(
      Layer.provideMerge(Layer.effect(McpServers, makeMcpServers())),
      Layer.provideMerge(Layer.effect(McpSignIns, makeMcpSignIns(signInStore))),
      Layer.provideMerge(Layer.effect(Requests, makeRequests())),
      Layer.provideMerge(Layer.succeedContext(stored)),
    );
    const context = yield* Layer.buildWithScope(live, scope);
    const keeper = yield* Effect.provideContext(makeMcpKeeper(), context);
    const [signIns, requests, servers] = [
      Context.get(context, McpSignIns),
      Context.get(context, Requests),
      Context.get(context, McpServers),
    ];
    /** Goes to the page of a sign-in as the browser does, up to the way back. */
    const begin = Effect.fnUntraced(function* (
      name: string,
      { browser, client = null }: { readonly browser?: string; readonly client?: McpClient | null } = {},
    ) {
      const started = yield* signIns.start(McpServerName.make(name), {
        origin: ORIGIN,
        browser,
        client,
        isFromShell: false,
      });
      return { browser: started.browser, back: yield* visit(started.page) };
    });
    return {
      keeper,
      signIns,
      servers,
      begin,
      signIn: Effect.fnUntraced(function* (name: string) {
        const { back, browser } = yield* begin(name);
        return (yield* signIns.finish(back, browser)).end;
      }),
      status: (name: string) => keeper.status(McpServerName.make(name)),
      /** Has a call of an agent wait for the person to sign in to a server. */
      waiting: (name: string) =>
        Effect.gen(function* () {
          const url = settingsUrl(site.home, McpServerName.make(name));
          const place = { threadId, callId: CallId.make(`call to ${name}`), key: "sign-in" };
          const asking = requests.ask({ ...place, ask: { _tag: "Visit", from: name, message: "Sign in", url } });
          const answer = yield* Effect.forkChild(asking, { startImmediately: true });
          yield* requests.open.pipe(
            waitUntil(`a question about ${name}`, (all) =>
              all.some(({ ask }) => ask._tag === "Visit" && ask.from === name),
            ),
          );
          return answer;
        }),
      answered: Effect.map(requests.ofThread(threadId), (all) => all.map(({ answer }) => answer)),
      end: Scope.close(scope, Exit.void),
    };
  });

  const registry = Context.get(stored, McpRegistry);
  return {
    start,
    registry,
    credentials: Context.get(stored, Credentials),
    /** A server as a person adds it, to which they sign in on its page unless it is said how else. */
    add: (name: string, url: string, signIn: CreateMcpServer["signIn"] = { _tag: "OAuth" }) =>
      registry.create(
        {
          name: McpServerName.make(name),
          title: name,
          at: atAddress(url, true),
          signIn: signIn._tag === "OAuth" ? { ...signIn, ref: null } : signIn,
          zones: NO_ZONE,
        },
        { level: null },
      ),
    refOf: (name: string) =>
      Effect.map(registry.get(McpServerName.make(name)), ({ signIn }) => (signIn._tag === "OAuth" ? signIn.ref : null)),
  };
});
