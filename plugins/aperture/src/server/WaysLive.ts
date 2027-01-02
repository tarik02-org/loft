import { ask } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import { isIn, isInNone, isWithin } from "@loft/domain/Zones";
import { Environments } from "@loft/plugin/server/Environments";
import { Keychain } from "@loft/plugin/server/Keychain";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import { Projects } from "@loft/plugin/server/Projects";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ApertureProblem } from "../Browser.ts";
import type { Browser, BrowserId } from "../Browser.ts";
import { WAY_OUT } from "../browserSettings.ts";
import {
  EVERYWHERE,
  ProxyId,
  WayId,
  byPrecision,
  isAbout,
  isTunnel,
  isWayId,
  partsOfWay,
  proxyAddress,
  wayOfEnvironment,
  wayOfProxy,
} from "../Way.ts";
import type { Blocked, Proxy, SaveProxy, TryProxy, Way, WayPlace, Go } from "../Way.ts";
import { makeMissed } from "./missed.ts";
import { outBy, upstreamOf } from "./routing.ts";
import type { Routing, Upstream } from "./routing.ts";
import { NotConnected } from "./tunnel/socks.ts";
import { Ways } from "./Ways.ts";
import { WaysAdded } from "./WaysAdded.ts";
import { WayStore } from "./WayStore.ts";

/** Pages connect many times in a moment, and what they go through is looked up once in that. */
const KNOWN = Duration.seconds(5);

const isProxy = (way: WayId) => partsOfWay(way).kind === "proxy";
const NO_TOKEN = "A tunnel needs a token";
const refused = (detail: string) => new ApertureProblem({ reason: { _tag: "Refused" }, detail });

export const makeWays = Effect.fn("makeWays")(function* () {
  const store = yield* WayStore;
  const added = yield* WaysAdded;
  const environments = yield* Environments;
  const projects = yield* Projects;
  const keychain = yield* Keychain;
  const random = yield* SecureRandom.SecureRandom;
  const blocked = yield* makeMissed<Blocked>(({ browserId, host, port }) => [browserId, host, port].join(" "));

  const proxies = ask(store.proxies);
  const environmentWays = Effect.map(environments.ways, (all) =>
    all.map(({ environment, whyNot = null }) => ({
      environment,
      way: {
        id: wayOfEnvironment(environment.id),
        kind: "environment",
        kindName: "Environments",
        name: environment.name,
        whyNot,
      } satisfies Way,
    })),
  );
  /** Those of other plugins, each with what connects through it. */
  const others = Effect.gen(function* () {
    const all = yield* Effect.forEach(yield* added.all, ({ by, thing }) =>
      Effect.map(thing.list, (list) =>
        list.map(({ row, name, zones, whyNot }) => ({
          zones,
          way: { id: WayId.make(`${by}/${row}`), kind: by, kindName: thing.title, name, whyNot } satisfies Way,
          connect: (to: HostPort) => thing.connect(row, to),
        })),
      ),
    );
    return all.flat();
  });
  const zoneOf = (id: ProjectId) => Effect.map(projects.whereabouts(id), ({ zone }) => zone.id);

  const offered = Effect.fn("Ways.offered")(function* (place: WayPlace) {
    const zoneIds =
      place._tag === "Everywhere"
        ? (yield* projects.zones).map(({ id }) => id)
        : [place._tag === "Zone" ? place.id : yield* zoneOf(place.id)];
    const isFor = (one: Pick<Proxy, "zones">) => zoneIds.every((id) => isIn(one.zones, id));
    const own = new Set(
      place._tag === "Project" ? (yield* environments.ofProject(place.id)).all.map(({ id }) => id) : [],
    );
    // What Loft made for another project comes and goes with that.
    const through = (yield* environmentWays).filter(
      ({ environment }) => own.has(environment.id) || (environment.target._tag !== "Made" && isFor(environment)),
    );
    const byProxy = (yield* proxies).filter(isFor);
    return [
      ...through.map(({ way }) => way),
      ...(yield* others).filter(isFor).map(({ way }) => way),
      ...byProxy.map(({ id, name }): Way => ({
        id: wayOfProxy(id),
        kind: "proxy",
        kindName: "Proxies",
        name,
        whyNot: null,
      })),
    ];
  });

  /** The environment that a project goes out through, or why it may not. */
  const environmentFor = Effect.fnUntraced(function* (projectId: ProjectId, way: WayId) {
    const environment = yield* environments
      .get(EnvironmentId.make(partsOfWay(way).row))
      .pipe(
        Effect.catchTag("NotFound", () => refused("The environment this browser connects through no longer exists")),
      );
    const isIts =
      isIn(environment.zones, yield* zoneOf(projectId)) ||
      (yield* environments.ofProject(projectId)).all.some(({ id }) => id === environment.id);
    return isIts ? environment : yield* refused(`${environment.name} isn't available in this thread's zone`);
  });
  const otherFor = Effect.fnUntraced(function* (projectId: ProjectId, way: WayId) {
    const other = (yield* others).find((one) => one.way.id === way);
    if (other === undefined) {
      return yield* refused("What this browser connects through no longer exists, or its plugin is off");
    }
    return isIn(other.zones, yield* zoneOf(projectId))
      ? other
      : yield* refused(`${other.way.name} isn't available in this thread's zone`);
  });
  const proxyFor = Effect.fnUntraced(function* (projectId: ProjectId, way: WayId) {
    const proxy = (yield* proxies).find(({ id }) => id === partsOfWay(way).row);
    if (proxy === undefined) {
      return yield* refused("The proxy this browser connects through was removed");
    }
    return isIn(proxy.zones, yield* zoneOf(projectId))
      ? proxy
      : yield* refused(`${proxy.name} isn't available in this thread's zone`);
  });

  const loginOf = Effect.fnUntraced(function* (credential: CredentialRef) {
    const { username, token } = yield* Effect.catchTag(keychain.read(credential), "CredentialMissing", ({ message }) =>
      refused(message),
    );
    return `${PercentCode.encode(username ?? "")}:${PercentCode.encode(Redacted.value(token))}@`;
  });
  /** With its login or token, as only Aperture gets it. */
  const upstream = Effect.fnUntraced(function* ({
    address,
    credential,
  }: Pick<Proxy, "address" | "credential">): Effect.fn.Return<Upstream, ApertureProblem> {
    if (isTunnel(address)) {
      if (credential === null) {
        return yield* refused(NO_TOKEN);
      }
      const { token } = yield* Effect.catchTag(keychain.read(credential), "CredentialMissing", ({ message }) =>
        refused(message),
      );
      return { url: address, auth: Redacted.value(token) };
    }
    const [scheme = "", rest = ""] = address.split("://");
    return { url: `${scheme}://${credential === null ? "" : yield* loginOf(credential)}${rest}` };
  });

  /** What Loft connects through itself: all but proxies, which Aperture asks. */
  const carrierFor = Effect.fnUntraced(function* (projectId: ProjectId, way: WayId) {
    if (partsOfWay(way).kind !== "environment") {
      const { connect, way: other } = yield* otherFor(projectId, way);
      return { name: other.name, connect };
    }
    const environment = yield* environmentFor(projectId, way);
    return { name: environment.name, connect: (to: HostPort) => environments.reach(environment, to) };
  });
  /** The one that a connection goes through now. */
  const through = yield* Cache.make({
    capacity: 200,
    timeToLive: KNOWN,
    lookup: ({ projectId, way }: { readonly projectId: ProjectId; readonly way: WayId }) => carrierFor(projectId, way),
  });

  /** That a proxy may be used for all that it is for. */
  const checked = Effect.fnUntraced(function* <One extends TryProxy>(proxy: One) {
    const { credential, zones } = proxy;
    const address = proxyAddress(proxy.address) ?? proxy.address;
    const [kind, called] = isTunnel(address) ? (["secret", "token"] as const) : (["login", "login"] as const);
    if (credential === null && kind === "secret") {
      return yield* refused(NO_TOKEN);
    }
    if (credential !== null) {
      const about = yield* Effect.catchTag(keychain.about(credential), "CredentialMissing", ({ message }) =>
        refused(message),
      );
      if (about.kind !== kind) {
        return yield* refused(`${credential} isn't a ${called}`);
      }
      if (!isInNone(about.zones) && !isWithin(zones, about.zones)) {
        return yield* refused(`${credential} isn't in all zones of the proxy`);
      }
    }
    return { ...proxy, address };
  });

  const said = (id: Browser["id"]) => Effect.map(ask(store.ofBrowser(id)), (all) => all.toSorted(byPrecision));

  const save = Effect.fn("Ways.save")(function* (given: SaveProxy) {
    const proxy = yield* checked(given);
    if ((yield* proxies).some(({ id, name }) => name === proxy.name && id !== proxy.id)) {
      return yield* refused(`A proxy called ${proxy.name} already exists`);
    }
    const kept = { ...proxy, id: proxy.id ?? ProxyId.make(yield* random.uuidV4()) };
    yield* ask(store.put(kept));
    return kept;
  });

  const remove = Effect.fnUntraced(function* (id: ProxyId) {
    return yield* ask(store.remove(id));
  });

  const usual = Effect.fn("Ways.usual")((id: ProjectId) =>
    Effect.map(projects.option(id, WAY_OUT), (way) => (isWayId(way) ? way : undefined)),
  );

  const ofBrowser = Effect.fn("Ways.ofBrowser")(function* (id: BrowserId) {
    const all = yield* said(id);
    if (all.length === 0) {
      return [];
    }
    const names = new Map([
      ...(yield* environmentWays).map(({ way }) => [way.id, way.name] as const),
      ...(yield* others).map(({ way }) => [way.id, way.name] as const),
      ...(yield* proxies).map((proxy) => [wayOfProxy(proxy.id), proxy.name] as const),
    ]);
    return all.map(({ site, way }) => ({ site, way, name: names.get(way) ?? "One that is gone" }));
  });

  const say = Effect.fn("Ways.say")(function* ({ browserId, site, way }: Go) {
    yield* ask(store.say(browserId, site, way));
    // What was in the way was in that of before.
    yield* Effect.forEach(blocked.since(browserId, 0), (one) => blocked.over({ ...one, why: null }), {
      discard: true,
    });
  });

  const mustBeFor = Effect.fn("Ways.mustBeFor")(function* (projectId: ProjectId, way: WayId) {
    if (isProxy(way)) {
      yield* proxyFor(projectId, way);
    } else {
      yield* carrierFor(projectId, way);
    }
  });

  const browsersWith = Effect.fnUntraced(function* (way: WayId) {
    return yield* ask(store.browsersWith(way));
  });

  const routing = Effect.fn("Ways.routing")(function* ({ id, projectId }: Pick<Browser, "id" | "projectId">) {
    const upstreams: Record<string, Upstream> = {};
    const rules = yield* Effect.forEach(
      yield* said(id),
      Effect.fnUntraced(function* ({ site, way }) {
        if (!isProxy(way)) {
          return outBy(site);
        }
        const name = upstreamOf(partsOfWay(way).row);
        return yield* proxyFor(projectId, way).pipe(
          Effect.flatMap(upstream),
          Effect.map((one) => {
            upstreams[name] = one;
            return outBy(site, name);
          }),
          Effect.orElseSucceed(() => outBy(site)),
        );
      }),
    );
    return { rules, upstreams } satisfies Routing;
  });

  const routingBy = Effect.fn("Ways.routingBy")(function* (given: TryProxy) {
    const name = upstreamOf("tried");
    return { rules: [outBy(EVERYWHERE, name)], upstreams: { [name]: yield* upstream(yield* checked(given)) } };
  });

  const connectInWays = Effect.fn("Ways.connect")(function* (
    { id, projectId }: Pick<Browser, "id" | "projectId">,
    host: string,
    port: number,
  ) {
    const meant = (yield* said(id)).find(({ site }) => isAbout(site, host.toLowerCase()));
    // It has just been taken back, and the session does not know yet.
    if (meant === undefined) {
      return yield* new NotConnected({ reason: "notAllowed" });
    }
    const { way } = meant;
    const at = { browserId: id, host, port };
    const inTheWay = (why: string, reason: NotConnected["reason"]) =>
      Effect.andThen(blocked.tell({ ...at, why }), Effect.fail(new NotConnected({ reason })));
    if (isProxy(way)) {
      // Aperture asks a proxy itself: what comes here is of one that cannot be had.
      const why = yield* proxyFor(projectId, way).pipe(
        Effect.flatMap(upstream),
        Effect.match({ onFailure: ({ detail }) => detail, onSuccess: () => "The proxy was changed. Try it again" }),
      );
      return yield* inTheWay(why, "notAllowed");
    }
    const { name, connect } = yield* Cache.get(through, { projectId, way }).pipe(
      Effect.catchTag("ApertureProblem", ({ detail }) => inTheWay(detail, "notAllowed")),
    );
    const connection = yield* connect({ host, port }).pipe(
      Effect.catchTags({
        HostClosed: ({ detail }) => inTheWay(`Through ${name}: ${detail}`, "refused"),
        EnvironmentUnavailable: ({ detail }) => inTheWay(`${name} can't be reached: ${detail}`, "unreachable"),
      }),
    );
    yield* blocked.over({ ...at, why: null });
    return connection;
  });

  const blockedSince = blocked.since;

  const blockedInWays = blocked.news;

  return Ways.of({
    proxies,
    offered,
    save,
    remove,
    usual,
    ofBrowser,
    say,
    mustBeFor,
    browsersWith,
    routing,
    routingBy,
    connect: connectInWays,
    blockedSince,
    blocked: blockedInWays,
  });
});

export const WaysLive = Layer.effect(Ways, makeWays());
