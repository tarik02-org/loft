import { Sessions } from "@aperture-browser/control-api/client";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Semaphore from "effect/Semaphore";

import type { ApertureProblem, Browser } from "../Browser.ts";
import { Ports } from "./Ports.ts";
import { wayOf, withOurs, withoutOurs } from "./routing.ts";
import type { Routing } from "./routing.ts";
import { Servers } from "./Servers.ts";
import type { LeadsTo } from "./Tunnels.ts";
import { Ways } from "./Ways.ts";

/** Has sessions send through their tunnel what is meant for environments, and knows where addresses lead by that. */
export const makeSessionRouting = Effect.gen(function* () {
  const servers = yield* Servers;
  const ports = yield* Ports;
  const ways = yield* Ways;
  const inTurn = yield* Semaphore.make(1);

  const rulesOf = Effect.fnUntraced(function* ({ serverId, sessionId }: Pick<Browser, "serverId" | "sessionId">) {
    const { proxy } = yield* servers.ask(serverId, () => Sessions.proxy({ params: { id: sessionId } }));
    return proxy ?? { rules: [] };
  });
  /** With what is to be in it by what is said now. */
  const withAll = Effect.fnUntraced(function* (browser: Browser) {
    const [led, out] = [yield* ports.led(browser.projectId), yield* ways.routing(browser)];
    return (before: Routing) => withOurs(before, led, out);
  });

  /** Changes what a session's routing says, if it says something else. */
  const route = Effect.fnUntraced(
    function* (browser: Browser, change: (before: Routing) => Routing) {
      const { rules, upstreams, ...others } = yield* rulesOf(browser);
      const before = { rules, ...(upstreams === undefined ? {} : { upstreams }) };
      const after = change(before);
      if (!Equal.equals(before, after)) {
        yield* servers.ask(browser.serverId, () =>
          Sessions.setProxy({ params: { id: browser.sessionId }, payload: { proxy: { ...others, ...after } } }),
        );
      }
    },
    (effect) => inTurn.withPermit(effect),
  );

  return {
    routeOurs: Effect.fnUntraced(function* (browser: Browser) {
      yield* route(browser, yield* withAll(browser));
    }),
    leave: (browser: Browser) => route(browser, withoutOurs),
    leadsTo: Effect.fn("Tunnels.leadsTo")(function* (
      browser: Browser,
      address: string,
    ): Effect.fn.Return<LeadsTo, ApertureProblem> {
      const { projectId } = browser;
      const url = URL.parse(address);
      const nowhere: LeadsTo = { _tag: "Elsewhere" };
      if (url === null) {
        return nowhere;
      }
      const before = yield* rulesOf(browser);
      // The session may not go by the last change yet, and will in a moment.
      const after = (yield* withAll(browser))(before);
      const way = [before, after].map(({ rules }) => wayOf(rules, url)).find(({ _tag }) => _tag !== "Site");
      if (way === undefined) {
        return { _tag: "Site" };
      }
      if (way._tag !== "Port") {
        return nowhere;
      }
      const meant = yield* ports
        .meant(projectId, way.to === undefined ? address : `http://${way.to}/`)
        .pipe(
          Effect.catchTag("ApertureProblem", (problem) =>
            problem.reason === "Missing" ? Effect.undefined : Effect.fail(problem),
          ),
        );
      return meant === undefined
        ? nowhere
        : { _tag: "Port", environmentId: meant.environmentId, environment: meant.environment, port: meant.port };
    }),
  };
});
export type SessionRouting = Effect.Success<typeof makeSessionRouting>;
