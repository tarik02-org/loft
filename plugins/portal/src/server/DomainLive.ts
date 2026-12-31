import { ask } from "@loft/database/Store";
import { Hosts } from "@loft/plugin/server/Hosts";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Self } from "@loft/plugin/Self";

import { PortalProblem, readDomain } from "../Portal.ts";
import { makeAnswering } from "./answering.ts";
import { Domain } from "./Domain.ts";
import { PortalStore } from "./PortalStore.ts";
import { makeSecrets } from "./secrets.ts";

const PATIENCE = "10 seconds";

/** By what the system and Node.js say of a connection that was not made. */
const CAUSES: ReadonlyArray<readonly [RegExp, (hosts: string) => string]> = [
  [/ENOTFOUND|EAI_AGAIN/, (hosts) => `There is no DNS entry for ${hosts}`],
  [/CERT|certificate|SELF_SIGNED|SSL|TLS/i, (hosts) => `There is no good certificate for ${hosts}`],
  [/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|TIMEDOUT|Timeout/i, (hosts) => `Nobody answers at ${hosts}`],
];
const whyNot = (error: unknown, hosts: string): string => {
  const texts = ErrorText.causesOf(error).map(
    (cause) => `${"code" in cause ? String(cause.code) : ""} ${cause.message}`,
  );
  const known = CAUSES.find(([pattern]) => texts.some((text) => pattern.test(text)));
  return known === undefined ? `${hosts} can't be reached from this server` : known[1](hosts);
};

export const makeDomain = Effect.fn("makeDomain")(function* () {
  const store = yield* PortalStore;
  const hosts = yield* Hosts;
  const self = yield* Self;
  const http = yield* HttpClient.HttpClient;
  const secrets = yield* makeSecrets;
  const answering = yield* makeAnswering;
  const around = yield* Effect.scope;
  const inTurn = yield* Semaphore.make(1);

  /** What Loft asks itself by the domain, and what it answers then. */
  const probes = new Map<string, string>();

  let held = yield* Scope.fork(around);
  let hasOne = false;
  /** Has requests for hosts below it come here, and for no other domain any more. */
  const hold = Effect.fnUntraced(function* (domain: string | null) {
    yield* Scope.close(held, Exit.void);
    held = yield* Scope.fork(around);
    hasOne = domain !== null;
    if (domain === null) {
      return;
    }
    const answer = Effect.gen(function* () {
      const { headers } = yield* HttpServerRequest.HttpServerRequest;
      const host = (headers["host"] ?? "").toLowerCase().replace(/:\d+$/, "");
      const label = host.slice(0, -domain.length - 1);
      const probe = probes.get(label);
      return yield* probe === undefined ? answering(host, label) : Effect.succeed(HttpServerResponse.text(probe));
    });
    yield* hosts.add({ domain, answer }, self).pipe(Scope.provide(held));
  });
  yield* Effect.flatMap(ask(store.domain), hold);

  const askItself = Effect.fnUntraced(function* (domain: string) {
    const [label, word] = [`check-${yield* secrets.letters(12)}`, yield* secrets.fresh];
    const answered = Effect.flatMap(http.get(`${hosts.originOf(`${label}.${domain}`)}/`), ({ text }) => text).pipe(
      Effect.timeout(PATIENCE),
      Effect.match({
        onSuccess: (text) => (text === word ? null : `Something else than this Loft answers at *.${domain}`),
        onFailure: (error) => whyNot(error, `*.${domain}`),
      }),
    );
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => probes.set(label, word)),
      () => answered,
      () => Effect.sync(() => probes.delete(label)),
    );
  });

  return Domain.of({
    now: ask(store.domain),
    isThere: Effect.sync(() => hasOne),
    set: Effect.fn("Domain.set")(
      function* (wanted) {
        const domain = wanted === null ? null : readDomain(wanted);
        if (domain === undefined) {
          return yield* new PortalProblem({ detail: "This is no domain. One looks like pages.example.com" });
        }
        yield* ask(store.setDomain(domain));
        return yield* hold(domain);
      },
      Semaphore.withPermits(inTurn, 1),
    ),
    check: Effect.flatMap(ask(store.domain), (domain) =>
      domain === null ? Effect.fail(new PortalProblem({ detail: "There is no domain to look at" })) : askItself(domain),
    ),
  });
});

export const DomainLive = Layer.effect(Domain, makeDomain());
