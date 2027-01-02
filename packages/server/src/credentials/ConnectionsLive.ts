import { ServiceId } from "@loft/domain/Connection";
import type { Connection, OAuthApp } from "@loft/domain/Connection";
import type { CredentialRef } from "@loft/domain/Credential";
import { Rejected } from "@loft/domain/error";
import type { SignInService } from "@loft/plugin/server/SignInService";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { NoRedirects } from "../site/askOnce.ts";
import { makeConnectionPlacement } from "./connectionPlacement.ts";
import { Connections } from "./Connections.ts";
import { ConnectionStoreLive } from "./ConnectionStoreLive.ts";
import type { SignedIn } from "./Connections.ts";
import { Credentials } from "./Credentials.ts";
import { isBy, OAuthApps } from "./OAuthApps.ts";
import type { DescribedService } from "./otherServices.ts";
import { invalid, makeServiceDirectory } from "./serviceDirectory.ts";
import { makeServiceSignIn } from "./serviceSignIn.ts";
import { problemOf } from "./serviceTokens.ts";
import { makeSignInApps } from "./signInApps.ts";
import { makeSignInQueries } from "./startedSignIns.ts";
import type { SignInQueries } from "./startedSignIns.ts";
import type { CredentialValue } from "./value.ts";
import { loginOf, urlAt } from "./whoIs.ts";

/** What a service is asked for by now that a sign-in was not made for. Of older ones nobody knows, so nothing is said. */
const lackingOf = (
  { service: id, method: methodId }: SignedIn,
  scopes: ReadonlyArray<string> | undefined,
  services: ReadonlyArray<SignInService>,
): ReadonlyArray<string> => {
  const method = services.find((one) => one.id === id)?.methods.find((one) => one.id === methodId);
  return method?._tag === "OAuth" && scopes !== undefined
    ? method.scopes.filter((scope) => !scopes.includes(scope))
    : [];
};

export const makeConnections = Effect.fn("makeConnections")(function* (signIns: SignInQueries) {
  const http = yield* HttpClient.HttpClient;
  const credentials = yield* Credentials;
  const stored = yield* OAuthApps;
  const directory = yield* makeServiceDirectory();
  const apps = yield* makeSignInApps(directory);
  const placement = yield* makeConnectionPlacement();
  const signIn = yield* makeServiceSignIn({ directory, apps, placement, signIns });

  const looked = Effect.fnUntraced(function* (
    row: SignedIn,
    known: ReadonlyArray<Omit<OAuthApp, "name">>,
    described: ReadonlyArray<SignInService>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    return yield* credentials.read(row.ref).pipe(
      Effect.map((value): Connection => {
        const grant = value._tag === "OAuth" && value.renewal._tag === "Service" ? value.renewal.grant : undefined;
        return {
          ...row,
          problem: value._tag === "OAuth" ? (problemOf(value, now) ?? null) : null,
          app: grant === undefined ? null : (known.find((app) => isBy(app, grant))?.id ?? null),
          lacks: lackingOf(row, grant?.scopes, described),
          ...(grant?.scopes === undefined ? {} : { scopes: grant.scopes }),
        };
      }),
      Effect.catchTag(["NotFound", "StoreUnavailable"], ({ message }) =>
        Effect.succeed<Connection>({ ...row, problem: message, app: null, lacks: [] }),
      ),
    );
  });

  /** What is written down, with names for all that goes by these services. */
  const writtenFor = (services: ReadonlyArray<DescribedService>) =>
    Effect.all({
      services: directory.shownOf(services),
      apps: apps.shownAmong(services),
      connections: placement.every,
    });

  const describe = directory.describe;

  const all = Effect.gen(function* () {
    const described = yield* directory.all;
    const { services: shown, apps: known, connections } = yield* writtenFor(described);
    return {
      services: shown,
      apps: known,
      connections: yield* Effect.forEach(connections, (one) => looked(one, known, described)),
    };
  });

  const knownInConnections = Effect.flatMap(directory.all, writtenFor);

  const get = Effect.fn("Connections.get")(function* (ref: CredentialRef) {
    const row = yield* placement.find(ref);
    return row === undefined ? undefined : yield* looked(row, yield* stored.list, yield* directory.all);
  });

  const placeOf = Effect.fn("Connections.placeOf")(function* (tokenUrl: string) {
    const services = yield* directory.shown;
    const { apps: known, connections } = yield* writtenFor(services);
    const wanted = URL.parse(tokenUrl)?.href;
    const places = services.flatMap(({ id, address, methods }) =>
      methods.flatMap((method) => {
        if (method._tag !== "OAuth") {
          return [];
        }
        const own = [...known, ...connections].filter(({ service }) => service === id).map((one) => one.address);
        return [...new Set([method.address ?? address, ...own])].map((at) => ({
          service: ServiceId.make(id),
          address: at,
          tokenUrl: URL.parse(urlAt(at, method.token))?.href,
        }));
      }),
    );
    const found = places.find((place) => place.tokenUrl === wanted);
    return found === undefined ? undefined : { service: found.service, address: found.address };
  });

  const saveService = Effect.fn("Connections.saveService")(directory.save);

  const createApp = Effect.fn("Connections.createApp")(apps.create);

  const appMadeAs = apps.madeAs;

  const changeApp = Effect.fn("Connections.changeApp")(apps.change);

  const removeApp = apps.remove;

  const connect: Connections["Service"]["connect"] = Effect.fn("Connections.connect")(function* (input, newId) {
    const { value: entered, address } = input;
    const { service, method } = yield* directory.find(input);
    if (method._tag !== entered._tag) {
      return yield* invalid(`${method.name} takes something else`);
    }
    yield* placement.check(input);
    const value: CredentialValue = entered._tag === "Token" ? { _tag: "Secret", value: entered.token } : { ...entered };
    const login = yield* loginOf(method, address, value).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.catchTags({
        NotTaken: () =>
          Effect.fail(invalid(`${service.name} doesn't accept it. Check that it's correct and hasn't expired.`)),
        ServiceAway: ({ message }) =>
          Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: `${message}.` })),
      }),
    );
    return yield* Effect.catchTag(
      placement.keep(input, { service, method }, login, value, newId),
      "SignInFailed",
      ({ message }) => Effect.fail(invalid(`${message}.`)),
    );
  });

  const start = Effect.fn("Connections.start")(signIn.start);

  const finish = Effect.fn("Connections.finish")(signIn.finish);

  const finishFor = signIn.finishFor;

  return Connections.of({
    describe,
    all,
    known: knownInConnections,
    get,
    placeOf,
    saveService,
    createApp,
    appMadeAs,
    changeApp,
    removeApp,
    connect,
    start,
    finish,
    finishFor,
  });
});

export const ConnectionsLive = Layer.effect(Connections, Effect.flatMap(makeSignInQueries(), makeConnections)).pipe(
  Layer.provide([ConnectionStoreLive, NoRedirects]),
);
