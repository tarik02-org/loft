import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Browser } from "../Browser.ts";
import type { Go, WayId } from "../Way.ts";
import { Browsers } from "./Browsers.ts";
import { makeHolding } from "./holding.ts";
import { makeSessionRouting } from "./sessionRouting.ts";
import { Tunnels } from "./Tunnels.ts";
import { Ways } from "./Ways.ts";

export const makeTunnels = Effect.fn("makeTunnels")(function* () {
  const browsers = yield* Browsers;
  const ways = yield* Ways;
  const routing = yield* makeSessionRouting();
  const { unable, use, watch, hasUse, beginIfUsed, end } = yield* makeHolding(routing);

  const reroute = Effect.fnUntraced(
    function* (browser: Browser) {
      const isAwake = (yield* browsers.awake(browser)) !== null;
      if (isAwake && (yield* hasUse(browser))) {
        yield* routing.routeOurs(browser);
        yield* beginIfUsed(browser);
      }
    },
    (effect) => Effect.ignore(effect),
  );

  const refresh = Effect.fn("Tunnels.refresh")(function* (projectId: ProjectId) {
    yield* Effect.forEach(yield* browsers.ofProject(projectId), reroute, { concurrency: 4, discard: true });
  });

  const go = Effect.fn("Tunnels.go")(function* (browser: Browser, { site, way }: Omit<Go, "browserId">) {
    const browserId = browser.id;
    const before = (yield* ways.ofBrowser(browserId)).find((one) => one.site === site)?.way ?? null;
    if (way !== null) {
      yield* ways.mustBeFor(browser.projectId, way);
    }
    yield* browsers.reach(browser, { resume: true });
    yield* ways.say({ browserId, site, way });
    yield* Effect.tapError(routing.routeOurs(browser), () => ways.say({ browserId, site, way: before }));
    yield* beginIfUsed(browser);
  });

  const rerouted = Effect.fn("Tunnels.rerouted")(function* (way: WayId) {
    yield* Effect.forEach(
      yield* ways.browsersWith(way),
      (id) => Effect.ignore(Effect.flatMap(browsers.get(id), reroute)),
      { concurrency: 4, discard: true },
    );
  });

  const leadsTo = routing.leadsTo;

  const leave = Effect.fn("Tunnels.leave")(function* (browser: Browser) {
    yield* end(browser.id);
    yield* Effect.ignore(routing.leave(browser));
  });

  return Tunnels.of({ unable, use, watch, refresh, go, rerouted, leadsTo, leave });
});

export const TunnelsLive = Layer.effect(Tunnels, makeTunnels());
