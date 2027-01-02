import type { ToolFailure } from "@loft/engine/Tool";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Stream from "effect/Stream";

import { ApertureRpcs } from "../ApertureRpcs.ts";
import { ApertureProblem } from "../Browser.ts";
import type { Lead } from "../Port.ts";
import { wayOfProxy } from "../Way.ts";
import { Browsers } from "./Browsers.ts";
import { Filling } from "./Filling.ts";
import { Ports } from "./Ports.ts";
import { Tunnels } from "./Tunnels.ts";
import { Servers } from "./Servers.ts";
import { pictureOf, targetsOf } from "./session.ts";
import { Tabs } from "./Tabs.ts";
import { makeTrying } from "./trying.ts";
import { Ways } from "./Ways.ts";

export const Answered = ApertureRpcs.middleware(Asked);

const asProblem = <A, R>(effect: Effect.Effect<A, ApertureProblem | ToolFailure, R>) =>
  Effect.catchTag(effect, "ToolFailure", ({ message }) =>
    Effect.fail(new ApertureProblem({ reason: { _tag: "Refused" }, detail: message })),
  );

/** What the app is answered. */
export const handlers = Answered.toLayer(
  Effect.gen(function* () {
    const servers = yield* Servers;
    const browsers = yield* Browsers;
    const tabs = yield* Tabs;
    const ports = yield* Ports;
    const tunnels = yield* Tunnels;
    const ways = yield* Ways;
    const tryProxy = yield* makeTrying();
    const http = yield* HttpClient.HttpClient;
    const scope = yield* Effect.scope;
    const filling = yield* Filling;

    /** Nobody who changes something waits until all browsers go by it. */
    const refreshed = ({ projectId }: Pick<Lead, "projectId">) =>
      Effect.asVoid(Effect.forkIn(tunnels.refresh(projectId), scope));
    return Answered.of({
      servers: () => servers.list,
      browsers: () => browsers.list,
      tabs: ({ projectId }) => tabs.ofProject(projectId),
      uses: () => browsers.uses,
      atWork: () => browsers.atWork,
      addServer: (server) => servers.add(server),
      removeServer: ({ id }) => servers.remove(id),
      states: ({ projectId }) => browsers.states(projectId),
      attachable: ({ projectId }) => browsers.attachable(projectId),
      create: ({ projectId }) => browsers.create(projectId),
      attach: (wanted) => browsers.attach(wanted),
      remove: Effect.fnUntraced(function* ({ id }) {
        const browser = yield* browsers.get(id);
        yield* browser.goes ? Effect.void : tunnels.leave(browser);
        yield* browsers.remove(id);
      }),
      suspend: ({ id }) => browsers.suspend(id),
      resume: ({ id }) => browsers.resume(id),
      admit: ({ id }) => browsers.admit(id),
      openTab: (wanted) => tabs.open(wanted),
      lastTab: ({ id }) => tabs.last(id),
      closeTab: (which) => tabs.close(which),
      keepTab: (which) => tabs.keep(which),
      noticeTabs: ({ id }) => tabs.notice(id),
      tabIcon: (which) => tabs.icon(which),
      ports: ({ projectId }) => ports.ofProject(projectId),
      openPort: (ref) => Effect.andThen(ports.open(ref), refreshed(ref)),
      closePort: (ref) => Effect.andThen(ports.close(ref), refreshed(ref)),
      lead: (lead) => Effect.andThen(ports.lead(lead), refreshed(lead)),
      unlead: (lead) => Effect.andThen(ports.unlead(lead), refreshed(lead)),
      missed: () => ports.missed,
      watch: ({ id }) => Stream.unwrap(Effect.map(Effect.flatMap(browsers.get(id), tunnels.watch), () => Stream.never)),
      unable: () => tunnels.unable,
      statuses: () => servers.statuses,
      look: ({ id }) => servers.look(id),
      refusedSleep: ({ seconds }) => servers.refusedSleep(seconds),
      seenBy: ({ id }) => Effect.flatMap(browsers.get(id), browsers.seenBy),
      logins: ({ id, tab }) =>
        browsers.get(id).pipe(
          Effect.flatMap((browser) => filling.loginsAt(browser, tab)),
          Effect.map((all) => all.map(({ username = null, ...login }) => ({ ...login, username }))),
          asProblem,
        ),
      fillIn: Effect.fnUntraced(function* ({ id, tab, login }) {
        if ((yield* Asker).standing !== null) {
          return yield* new ApertureProblem({ reason: { _tag: "Refused" }, detail: "Only a person fills in a login" });
        }
        return yield* asProblem(filling.forPerson(yield* browsers.get(id), tab, login));
      }),
      proxies: () => ways.proxies,
      saveProxy: (proxy) =>
        Effect.tap(ways.save(proxy), ({ id }) => Effect.forkIn(tunnels.rerouted(wayOfProxy(id)), scope)),
      removeProxy: ({ id }) =>
        Effect.andThen(ways.remove(id), Effect.asVoid(Effect.forkIn(tunnels.rerouted(wayOfProxy(id)), scope))),
      tryProxy,
      ways: ({ place }) => ways.offered(place),
      waysOf: ({ id }) => ways.ofBrowser(id),
      go: Effect.fnUntraced(function* ({ browserId, ...where }) {
        yield* tunnels.go(yield* browsers.get(browserId), where);
      }),
      blocked: () => ways.blocked,
      shoot: Effect.fnUntraced(
        function* ({ id, tab, width }) {
          const browser = yield* browsers.get(id);
          const routes = yield* width === undefined ? browsers.reach(browser) : browsers.awake(browser);
          if (routes === null) {
            return yield* new ApertureProblem({ reason: { _tag: "Suspended" }, detail: "This browser is asleep" });
          }
          const target = (yield* targetsOf(routes)).find((one) => one.tab === tab);
          return { image: yield* pictureOf(routes, tab, width), title: target?.title ?? "", url: target?.url ?? "" };
        },
        Effect.provideService(HttpClient.HttpClient, http),
      ),
    });
  }),
);
