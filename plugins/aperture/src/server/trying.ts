import { Sessions } from "@aperture-browser/control-api/client";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";

import { ApertureProblem } from "../Browser.ts";
import type { Server } from "../Browser.ts";
import type { TryProxy } from "../Way.ts";
import { makeReaching } from "./reaching.ts";
import { Servers } from "./Servers.ts";
import { runCode } from "./session.ts";
import { Ways } from "./Ways.ts";
import { areBothSomewhere } from "@loft/domain/Zones";

/** Says in plain text who asks: the line `ip=203.0.113.7` among others. */
const WHO_ASKS = "https://one.one.one.one/cdn-cgi/trace";
const PATIENCE = Duration.seconds(60);
const LOOK = `await page.goto("${WHO_ASKS}", { timeout: 20000 });
const said = await page.evaluate(() => document.body.innerText);
return "<" + (/^ip=(.+)$/m.exec(said)?.[1] ?? "") + ">";`;

const refused = (detail: string) => new ApertureProblem({ reason: { _tag: "Refused" }, detail });

/** Has a new browser ask through a proxy, as all others will, and says which address a site saw. */
export const makeTrying = Effect.fn("makeTrying")(function* () {
  const servers = yield* Servers;
  const ways = yield* Ways;
  const keychain = yield* Keychain;
  const http = yield* HttpClient.HttpClient;
  const { reach } = yield* makeReaching();

  /** One whose browsers would go out through it. */
  const serverFor = Effect.fnUntraced(function* (zones: TryProxy["zones"]) {
    const isFor = ({ credential }: Server) =>
      keychain.about(credential).pipe(
        Effect.map((about) => areBothSomewhere(about.zones, zones)),
        Effect.orElseSucceed(() => false),
      );
    const [server] = yield* Effect.filter(yield* servers.list, isFor);
    return server ?? (yield* refused("No Aperture is in these zones, so there is no browser to try it with"));
  });

  return Effect.fn("tryProxy")(function* (proxy: TryProxy) {
    const routing = yield* ways.routingBy(proxy);
    const { id: serverId } = yield* serverFor(proxy.zones);
    return yield* Effect.acquireUseRelease(
      servers.ask(serverId, ({ placeId }) =>
        Sessions.create({
          payload: {
            label: "Loft: a proxy is tried",
            proxy: routing,
            ...(placeId === null ? {} : { workspaceId: placeId }),
          },
        }),
      ),
      ({ id: sessionId }) =>
        Effect.gen(function* () {
          const routes = yield* reach({ serverId, sessionId });
          const { text } = yield* runCode(routes, { code: LOOK });
          const [, address = ""] = /<([0-9a-f.:]+)>/.exec(text) ?? [];
          return address === "" ? yield* refused("The site that was asked did not say which address it sees") : address;
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.catchTag("ToolFailure", ({ message }) => {
            const [code] = /ERR_[A-Z_]+/.exec(message) ?? [];
            return Effect.fail(refused(`Nothing comes back through it${code === undefined ? "" : ` (${code})`}`));
          }),
        ),
      ({ id }) => Effect.ignore(servers.ask(serverId, () => Sessions.delete({ params: { id } }))),
    ).pipe(
      Effect.timeoutOrElse({
        duration: PATIENCE,
        orElse: () => Effect.fail(refused("Nothing has come back through it for a minute")),
      }),
    );
  });
});
