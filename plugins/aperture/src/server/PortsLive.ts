import { ask } from "@loft/database/Store";
import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { Environments } from "@loft/plugin/server/Environments";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ApertureProblem } from "../Browser.ts";
import type { Browser } from "../Browser.ts";
import { isOwnName, readAddress, writeAddress } from "../Port.ts";
import type { Missed, PortHere, PortRef, Lead } from "../Port.ts";
import { makeListeners } from "./listeners.ts";
import { makeMissed } from "./missed.ts";
import { Ports } from "./Ports.ts";
import { PortStore } from "./PortStore.ts";
import { NotConnected } from "./tunnel/socks.ts";

const NAMES = /^(.+)\.localhost$/;
const isLoopback = (host: string): boolean => host === "localhost" || host === "::1" || /^127\.[0-9.]+$/.test(host);

export const makePorts = Effect.fn("makePorts")(function* () {
  const store = yield* PortStore;
  const environments = yield* Environments;
  const missed = yield* makeMissed<Missed>(({ browserId, name, port, why }) => [browserId, name, port, why].join(" "));
  const listeners = yield* makeListeners();

  const openIn = (id: ProjectId) => ask(store.openIn(id));
  const ledIn = (id: ProjectId) => ask(store.ledIn(id));

  const mustHave = Effect.fnUntraced(function* ({ projectId, environmentId }: PortRef) {
    const found = (yield* environments.ofProject(projectId)).all.find(({ id }) => id === environmentId);
    return (
      found ??
      (yield* new ApertureProblem({
        reason: { _tag: "Missing" },
        detail: "This conversation does not have the environment",
      }))
    );
  });

  const mayGo = Effect.fnUntraced(function* (environment: Environment, projectId: ProjectId, port: number) {
    const isOpen = (yield* openIn(projectId)).some((one) => one.environmentId === environment.id && one.port === port);
    return isOpen || (yield* listeners.on({ environment, projectId }, port))?.isOwn === true;
  });

  /** The environment that a page means by a name. */
  const environmentBy = Effect.fnUntraced(function* (projectId: ProjectId, host: string) {
    const { main, all } = yield* environments.ofProject(projectId);
    const name = NAMES.exec(host)?.[1];
    return name === undefined ? (isLoopback(host) ? main : undefined) : all.find((one) => one.name === name);
  });

  const missedInPorts = missed.news;
  const missedSince = missed.since;

  const ofProject = Effect.fn("Ports.ofProject")(function* (id: ProjectId) {
    const { main, all } = yield* environments.ofProject(id);
    const [open, led] = [yield* openIn(id), yield* ledIn(id)];
    return yield* Effect.forEach(
      all,
      Effect.fnUntraced(function* (environment) {
        const ports = yield* listeners.in({ environment, projectId: id });
        const opened = new Set(open.flatMap((one) => (one.environmentId === environment.id ? [one.port] : [])));
        const listened = new Map(ports.map((one) => [one.port, one]));
        return {
          environmentId: environment.id,
          name: environment.name,
          isMain: main?.id === environment.id,
          ports: [...new Set([...opened, ...listened.keys()])]
            .toSorted((one, other) => one - other)
            .map((port): PortHere => ({
              port,
              program: listened.get(port)?.program ?? null,
              isListening: listened.has(port),
              isOwn: listened.get(port)?.isOwn ?? false,
              isOpen: opened.has(port),
              addresses: led.flatMap((one) =>
                one.environmentId === environment.id && one.port === port ? [one.address] : [],
              ),
            })),
        };
      }),
      { concurrency: 4 },
    );
  });

  const open = Effect.fn("Ports.open")(function* (ref: PortRef) {
    yield* mustHave(ref);
    yield* ask(store.open(ref));
  });

  const close = Effect.fnUntraced(function* (ref: PortRef) {
    return yield* ask(store.close(ref));
  });

  const lead = Effect.fn("Ports.lead")(function* ({ address, ...ref }: Lead) {
    const parts = readAddress(address);
    if (parts === undefined || isOwnName(parts.name)) {
      return yield* new ApertureProblem({
        reason: { _tag: "Refused" },
        detail:
          parts === undefined
            ? `${address} is no address of a site`
            : "Names that end with localhost are those of environments already",
      });
    }
    yield* mustHave(ref);
    yield* ask(store.lead(ref, writeAddress(parts)));
  });

  const unlead = Effect.fn("Ports.unlead")(function* ({ projectId, address }: Pick<Lead, "projectId" | "address">) {
    const parts = readAddress(address);
    yield* ask(store.unlead(projectId, parts === undefined ? address : writeAddress(parts)));
  });

  const led = Effect.fn("Ports.led")(function* (id: ProjectId) {
    const { all } = yield* environments.ofProject(id);
    const names = new Map(all.map((one) => [one.id, one.name]));
    return (yield* ledIn(id)).flatMap(({ address, environmentId, port }) => {
      const environment = names.get(environmentId);
      return environment === undefined ? [] : [{ address, environment, port }];
    });
  });

  const meant = Effect.fn("Ports.meant")(function* (projectId: ProjectId, url: string) {
    const { hostname, port, protocol } = URL.parse(url) ?? {};
    if (hostname === undefined) {
      return undefined;
    }
    const host = hostname.replace(/^\[(.*)\]$/, "$1");
    if (!isLoopback(host) && !NAMES.test(host)) {
      return undefined;
    }
    const environment = yield* environmentBy(projectId, host);
    if (environment === undefined) {
      const { all } = yield* environments.ofProject(projectId);
      return yield* new ApertureProblem({
        reason: { _tag: "Missing" },
        detail:
          all.length === 0
            ? `This conversation has no environment that ${host} could be`
            : `No environment here is ${host}. There are: ${all.map(({ name }) => `${name}.localhost`).join(", ")}`,
      });
    }
    const number = port === undefined || port === "" ? (protocol === "https:" ? 443 : 80) : Number(port);
    return {
      projectId,
      environmentId: environment.id,
      environment: environment.name,
      port: number,
      isListening: (yield* listeners.on({ environment, projectId }, number)) !== undefined,
      mayGo: yield* mayGo(environment, projectId, number),
    };
  });

  const connect = Effect.fn("Ports.connect")(function* (
    { id: browserId, projectId }: Browser,
    host: string,
    port: number,
  ) {
    const environment = yield* environmentBy(projectId, host);
    if (environment === undefined) {
      yield* missed.tell({ browserId, environmentId: null, name: host, port, why: "away" });
      return yield* new NotConnected({ reason: "notAllowed" });
    }
    const wanted = { browserId, environmentId: environment.id, name: environment.name, port };
    if (!(yield* mayGo(environment, projectId, port))) {
      const isThere = (yield* listeners.on({ environment, projectId }, port)) !== undefined;
      yield* missed.tell({ ...wanted, why: isThere ? "notOpen" : "closed" });
      return yield* new NotConnected({ reason: "notAllowed" });
    }
    return yield* environments.connect(environment, port).pipe(
      Effect.catchTags({
        PortClosed: () =>
          listeners
            .forget({ environment, projectId })
            .pipe(
              Effect.andThen(missed.tell({ ...wanted, why: "closed" })),
              Effect.andThen(Effect.fail(new NotConnected({ reason: "refused" }))),
            ),
        EnvironmentUnavailable: () =>
          Effect.andThen(
            missed.tell({ ...wanted, why: "away" }),
            Effect.fail(new NotConnected({ reason: "unreachable" })),
          ),
      }),
    );
  });

  return Ports.of({ missed: missedInPorts, missedSince, ofProject, open, close, lead, unlead, led, meant, connect });
});

export const PortsLive = Layer.effect(Ports, makePorts());
