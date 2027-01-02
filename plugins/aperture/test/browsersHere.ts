import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CredentialRef } from "@loft/domain/Credential";
import { NotFound } from "@loft/domain/error";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { makeAdded } from "@loft/plugin/Opening";
import { Environments } from "@loft/plugin/server/Environments";
import type { ListenedPort } from "@loft/plugin/server/Environments";
import { Equipment } from "@loft/plugin/server/Equipment";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { HostClosed, PortClosed } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import { Passwords } from "@loft/plugin/server/Passwords";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Projects } from "@loft/plugin/server/Projects";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { WaysOut } from "@loft/plugin/server/WaysOut";
import type { PluginWaysOut } from "@loft/plugin/server/WaysOut";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { BrowserId, Server, ServerId } from "../src/Browser.ts";
import { PLUGIN } from "../src/mention.ts";
import { Browsers } from "../src/server/Browsers.ts";
import { BrowsersLive } from "../src/server/BrowsersLive.ts";
import { browserStoresTest, makeBrowserRows, withoutProject } from "../src/server/BrowserStoresTest.ts";
import { mentions } from "../src/server/mentions.ts";
import { Ports } from "../src/server/Ports.ts";
import { PortsLive } from "../src/server/PortsLive.ts";
import { Servers } from "../src/server/Servers.ts";
import { ServersLive } from "../src/server/ServersLive.ts";
import { Filling } from "../src/server/Filling.ts";
import { Tabs } from "../src/server/Tabs.ts";
import { TabStore } from "../src/server/TabStore.ts";
import { TabsLive } from "../src/server/TabsLive.ts";
import { tools } from "../src/server/tools.ts";
import { Tunnels } from "../src/server/Tunnels.ts";
import { TunnelsLive } from "../src/server/TunnelsLive.ts";
import { Ways } from "../src/server/Ways.ts";
import { WaysLive } from "../src/server/WaysLive.ts";
import { APERTURE_TOKEN, startAperture } from "../src/testing/fakeAperture.ts";

const real = Effect.runSync(Clock.Clock);
/** The real clock, on which the plugin's own pauses of some seconds are short. */
const SOON: Clock.Clock = {
  currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
  currentTimeMillis: real.currentTimeMillis,
  currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
  currentTimeNanos: real.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: real.monotonicTimeNanos,
  sleep: (time) => real.sleep(Duration.toMillis(time) === 5000 ? Duration.millis(100) : time),
};

/** Serves a page that says who it is and by which name it was asked for. */
export const paged = (words: string) =>
  Effect.map(Queue.unbounded<Uint8Array>(), (heard): PortConnection => ({
    output: Stream.fromQueue(heard).pipe(
      Stream.map((bytes) => /^Host: (.*)$/im.exec(new TextDecoder().decode(bytes))?.[1]?.trim() ?? ""),
      Stream.map((host) => new TextEncoder().encode(`HTTP/1.1 200 OK\r\n\r\n${words} for ${host}`)),
      Stream.take(1),
    ),
    input: Sink.forEach((bytes) => Queue.offer(heard, bytes)),
  }));

interface Outside {
  readonly environment: Environment;
  readonly sites: ReadonlyMap<string, string>;
  whyNot: string | undefined;
}
interface Machine {
  readonly environment: Environment;
  /** What listens there, by its port. */
  readonly pages: Map<number, { readonly words: string; readonly isOwn: boolean }>;
}

/** The zone of all projects that are said to be in no other. */
export const HOME = ZoneId.make("00000000-0000-4000-8000-0000000000a1");
export const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000a2");
const zone = (id: ZoneId, name: string) => ({ id, name, isUsual: id === HOME, settings: {} });

let names = 0;
/**
 * The plugin without a server of Loft: its services as they are, over rows in memory, with a stand-in for Aperture. What
 * projects and environments have is said by the test.
 */
export const makeBrowsersHere = Effect.gen(function* () {
  const aperture = yield* startAperture();
  const host = yield* makePluginHost(PLUGIN);
  const rows = makeBrowserRows();
  const options = new Map<ProjectId, Readonly<Record<string, Schema.Json>>>();
  /** Apertures whose token is for the zone of a project, and those of them that its agents have. */
  const [within, here] = [new Map<ProjectId, Set<ServerId>>(), new Map<ProjectId, Set<ServerId>>()];
  const machines = new Map<ProjectId, Machine>();
  /** Environments that are of no project, with the hosts that each reaches, and why it cannot be reached. */
  const outside = new Map<EnvironmentId, Outside>();
  const zones = new Map<ProjectId, ZoneId>();
  const tokens = new Map<CredentialRef, string>();
  const logins = new Map<CredentialRef, string>();
  /** What was put into files, by the place and the path. */
  const files = new Map<string, Uint8Array>();
  const off = new Set<string>();
  const turned = yield* PubSub.unbounded<void>();

  const instances = (of: Map<ProjectId, Set<ServerId>>, id: ProjectId) =>
    Effect.sync(() =>
      [...(of.get(id) ?? [])].flatMap((row, at) => {
        const server = rows.servers.get(row);
        return server === undefined || off.has(row) ? [] : [{ kind: PLUGIN, name: server.name, row, isMain: at === 0 }];
      }),
    );
  const listening = (projectId: ProjectId) =>
    [...(machines.get(projectId)?.pages ?? [])].map(([port, { isOwn }]): ListenedPort => ({
      port,
      program: "node",
      isOwn,
    }));

  const around = Layer.mergeAll(
    browserStoresTest(rows),
    WithoutDatabase,
    host.layer,
    Layer.mock(Equipment, {
      within: (id) => instances(within, id),
      here: (id) => instances(here, id),
      bring: (id, row) =>
        Effect.sync(() => {
          const found = [...(within.get(id) ?? [])].filter((server) => server === row);
          here.set(id, new Set([...(here.get(id) ?? []), ...found]));
        }),
      forget: () => Effect.void,
    }),
    Layer.mock(Projects, {
      option: (id, name) => Effect.sync(() => options.get(id)?.[name]),
      zones: Effect.succeed([zone(HOME, "Home"), zone(WORK, "Work")]),
      whereabouts: (id) =>
        Effect.sync(() => ({
          own: { id, name: "Here" },
          parents: [],
          zone: { id: zones.get(id) ?? HOME, repositories: [], allRepositories: [], environments: [] },
        })),
    }),
    Layer.mock(Keychain, {
      read: (ref) => {
        const token = tokens.get(ref);
        return token === undefined
          ? Effect.fail(new CredentialMissing({ ref, detail: "There is no such credential" }))
          : Effect.succeed({ token: Redacted.make(token), username: logins.get(ref) ?? null, connection: null });
      },
      about: (ref) => Effect.sync(() => ({ kind: logins.has(ref) ? "login" : "secret", zones: onlyIn(HOME, WORK) })),
    }),
    Layer.succeed(TurnedOff, {
      has: (row) => Effect.sync(() => off.has(row)),
      changes: Stream.fromPubSub(turned),
      forget: () => Effect.void,
    }),
    Layer.mock(Environments, {
      ofProject: (id) =>
        Effect.sync(() => {
          const environment = machines.get(id)?.environment;
          return { main: environment, all: environment === undefined ? [] : [environment] };
        }),
      get: (id) => {
        const found = [...machines.values(), ...outside.values()].find(({ environment }) => environment.id === id);
        return found === undefined
          ? Effect.fail(new NotFound({ entity: "Environment", id }))
          : Effect.succeed(found.environment);
      },
      ways: Effect.sync(() => [
        ...[...machines.values()].map(({ environment }) => ({ environment, whyNot: undefined })),
        ...[...outside.values()].map(({ environment, whyNot }) => ({ environment, whyNot })),
      ]),
      reach: ({ id, name }, { host: wanted, port }) => {
        const { sites, whyNot } = outside.get(id) ?? { sites: new Map<string, string>(), whyNot: undefined };
        const words = sites.get(wanted);
        return whyNot !== undefined
          ? Effect.fail(new EnvironmentUnavailable({ environment: name, reason: { _tag: "Away" }, detail: whyNot }))
          : words === undefined
            ? Effect.fail(new HostClosed({ detail: `${wanted}:${port} does not answer` }))
            : paged(words);
      },
      listening: (_environment, projectId) => Effect.sync(() => listening(projectId)),
      connect: ({ id }, port) => {
        const machine = [...machines.values()].find(({ environment }) => environment.id === id);
        const page = machine?.pages.get(port);
        return page === undefined ? Effect.fail(new PortClosed({ port })) : paged(page.words);
      },
    }),
    Layer.mock(ProjectFiles, {
      put: ({ at = "", path }, content) =>
        Stream.mkUint8Array(ByteSource.content(content)).pipe(
          Effect.flatMap((bytes) =>
            path.startsWith("/skills")
              ? Tool.failed(`Nobody can write to ${path}`)
              : Effect.sync(() => void files.set(`${at}:${path}`, bytes)),
          ),
        ),
    }),
    Layer.mock(Filling, {}),
    Layer.mock(Passwords, { ofPerson: { forPage: () => Effect.succeed([]), open: () => Effect.never } }),
    NodeCrypto.layer,
    FetchHttpClient.layer,
  );
  const services = yield* Layer.build(
    Layer.merge(tools, mentions).pipe(
      Layer.provideMerge(TabsLive),
      Layer.provideMerge(TunnelsLive),
      Layer.provideMerge(PortsLive),
      Layer.provideMerge(BrowsersLive),
      Layer.provideMerge(WaysLive),
      Layer.provideMerge(Layer.effect(WaysOut, makeAdded<PluginWaysOut>())),
      Layer.provideMerge(ServersLive),
      Layer.provide(around),
      Layer.provide(Layer.succeed(Clock.Clock, SOON)),
    ),
  );
  const servers = Context.get(services, Servers);
  const tabs = Context.get(services, Tabs);
  const store = Context.get(yield* Layer.build(browserStoresTest(rows)), TabStore);

  const tokenOf = (token = APERTURE_TOKEN) =>
    Effect.sync(() => {
      const ref = CredentialRef.make(`loft/aperture-${(names += 1)}`);
      tokens.set(ref, token);
      return ref;
    });
  const add = (credential: CredentialRef, place: string | null = null) =>
    servers.add({ address: `${aperture.origin}/`, credential, place });
  /** A thread for whose zone these Apertures are. Its agents have them, unless it is said otherwise. */
  const threadWith = Effect.fnUntraced(function* (
    all: ReadonlyArray<Server>,
    { said = {}, areHere = true }: { said?: Readonly<Record<string, Schema.Json>>; areHere?: boolean } = {},
  ) {
    const thread = yield* host.thread();
    const { projectId } = thread;
    const ids = all.map(({ id }) => id);
    within.set(projectId, new Set(ids));
    here.set(projectId, new Set(areHere ? ids : []));
    options.set(projectId, said);
    return { thread, projectId };
  });

  return {
    aperture,
    files,
    host,
    rows,
    servers,
    tabs,
    browsers: Context.get(services, Browsers),
    ports: Context.get(services, Ports),
    tunnels: Context.get(services, Tunnels),
    ways: Context.get(services, Ways),
    /** Has another plugin offer ways out, until the scope closes. */
    offer: (id: string, thing: PluginWaysOut) =>
      Context.get(services, WaysOut).add(thing, { id: PluginId.make(id), name: id, tell: () => Effect.void }),
    /** Puts a project into another zone than `HOME`. */
    enter: (id: ProjectId, zoneId: ZoneId) => Effect.sync(() => void zones.set(id, zoneId)),
    /** A server of these zones, which reaches these hosts, each with what it answers. */
    server: (zoneIds: ReadonlyArray<ZoneId>, sites: Readonly<Record<string, string>>) =>
      Effect.sync(() => {
        const environment: Environment = {
          id: EnvironmentId.make(crypto.randomUUID()),
          name: `nimbus-${(names += 1)}`,
          target: { _tag: "Ssh", host: "nimbus.example" },
          zones: onlyIn(...zoneIds),
        };
        const kept: Outside = { environment, sites: new Map(Object.entries(sites)), whyNot: undefined };
        outside.set(environment.id, kept);
        return {
          ...environment,
          /** It cannot be reached from now on, or can be again. */
          goes: (whyNot: string | undefined) => Effect.sync(() => void Object.assign(kept, { whyNot })),
        };
      }),
    /** A login of the keychain. */
    loginOf: (username: string, password: string) =>
      Effect.sync(() => {
        const ref = CredentialRef.make(`loft/login-${(names += 1)}`);
        tokens.set(ref, password);
        logins.set(ref, username);
        return ref;
      }),
    tokenOf,
    add,
    threadWith,
    /** A thread with an Aperture of its own, for which this is said of browsers. */
    working: Effect.fnUntraced(function* (said: Readonly<Record<string, Schema.Json>> = {}) {
      const server = yield* Effect.flatMap(tokenOf(), add);
      return { server, ...(yield* threadWith([server], { said })) };
    }),
    /** What is signed in with from now on, whatever the credential had before. */
    signInWith: (ref: CredentialRef, token: string) => Effect.sync(() => void tokens.set(ref, token)),
    /** Its agents have no Aperture any more, though a person could bring one in. */
    sendAway: (id: ProjectId) => Effect.sync(() => void here.set(id, new Set())),
    turn: (id: ServerId, isOff: boolean) =>
      Effect.andThen(
        Effect.sync(() => {
          off[isOff ? "add" : "delete"](id);
        }),
        PubSub.publish(turned, undefined),
      ),
    /** Gives a project an environment, on which these pages are served. */
    serving: (projectId: ProjectId, ...pages: ReadonlyArray<readonly [number, string, "own" | "strange"]>) =>
      Effect.sync(() => {
        const environment: Environment = {
          id: EnvironmentId.make(crypto.randomUUID()),
          name: `studio-${(names += 1)}`,
          target: { _tag: "Local" },
          zones: NO_ZONE,
        };
        machines.set(projectId, {
          environment,
          pages: new Map(pages.map(([port, words, whose]) => [port, { words, isOwn: whose === "own" }])),
        });
        return environment;
      }),
    removeProject: (id: ProjectId) => Effect.sync(() => withoutProject(rows, id)),
    /** Has the agent call a tool by its name here. */
    ask: (thread: Thread, tool: string, input: object = {}) => host.use(thread, `${PLUGIN}__${tool}`, input),
    visit: (sessionId: string, address: string) => Effect.orDie(Effect.scoped(aperture.visit(sessionId, address))),
    openings: () => aperture.workshop.calls.filter((one) => one.startsWith('tabs {"action":"new"')),
    /** What tools of the browser were asked, each with its name. */
    asked: (name: string) =>
      aperture.workshop.calls
        .filter((one) => one.startsWith(`${name} `))
        .map((one): Record<string, unknown> => JSON.parse(one.slice(name.length))),
    /** What Loft knows of a browser's tabs, by their numbers. */
    known: (id: BrowserId) =>
      Effect.map(
        Effect.orDie(store.all),
        (all) => new Map(all.filter((tab) => tab.id === id).map(({ tab, ...rest }) => [tab, rest])),
      ),
  };
});
