import { ask } from "@loft/database/Store";
import { passingOver, throughOutages } from "@loft/database/statements";
import * as Cluster from "@loft/plugin/server/Cluster";
import { Hosts } from "@loft/plugin/server/Hosts";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Base64Url from "effect/encoding/Base64Url";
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
/** How often one of several servers looks whether there is another domain. */
const LOOKS = "5 seconds";
/** By then each of them has looked, and knows a domain that was just said at another one. */
const ALL_KNOW = "7 seconds";

/** What the host begins with by which Loft asks itself. That of a portal has fewer letters behind its name. */
const CHECK = "check";
const CHECK_LETTERS = 24;
const IS_CHECK = new RegExp(`^${CHECK}-[a-z]{${CHECK_LETTERS}}$`);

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
  const keychain = yield* Keychain;
  const http = yield* HttpClient.HttpClient;
  const secrets = yield* makeSecrets();
  const answering = yield* makeAnswering();
  const around = yield* Effect.scope;
  const inTurn = yield* Semaphore.make(1);

  /** What Loft says as it asks itself by the domain. Whichever server answers, they all have the key that opens it. */
  const proofOf = (label: string) => Effect.map(keychain.seal(CHECK, Redacted.make(label)), Base64Url.encode);
  const proves = (text: string, label: string) =>
    Result.match(Base64Url.decode(text), {
      onFailure: () => Effect.succeed(false),
      onSuccess: (sealed) =>
        Effect.map(keychain.open(CHECK, sealed), (opened) =>
          Option.exists(opened, (said) => Redacted.value(said) === label),
        ),
    });

  let held = yield* Scope.fork(around);
  let current: string | null = null;
  /** Has requests for hosts below it come here, and for no other domain any more. */
  const hold = Effect.fnUntraced(function* (domain: string | null) {
    yield* Scope.close(held, Exit.void);
    held = yield* Scope.fork(around);
    current = domain;
    if (domain === null) {
      return;
    }
    const answer = Effect.gen(function* () {
      const { headers } = yield* HttpServerRequest.HttpServerRequest;
      const host = (headers["host"] ?? "").toLowerCase().replace(/:\d+$/, "");
      const label = host.slice(0, -domain.length - 1);
      return yield* IS_CHECK.test(label)
        ? Effect.map(proofOf(label), (proof) => HttpServerResponse.text(proof))
        : answering(host, label);
    });
    yield* hosts.add({ domain, answer }, self).pipe(Scope.provide(held));
  });
  yield* Effect.flatMap(ask(store.domain), hold);
  const isOneOfSeveral = (yield* Cluster.runner) !== undefined;
  if (isOneOfSeveral) {
    // A person says it at one server, and requests for it come to all.
    yield* Effect.flatMap(throughOutages(ask(store.domain)), (domain) =>
      domain === current ? Effect.void : hold(domain),
    ).pipe(
      Semaphore.withPermits(inTurn, 1),
      passingOver("The domain of portals was not looked up"),
      Effect.delay(LOOKS),
      Effect.forever,
      Effect.forkScoped,
    );
  }

  const askItself = Effect.fnUntraced(function* (domain: string) {
    const label = `${CHECK}-${yield* secrets.letters(CHECK_LETTERS)}`;
    return yield* Effect.flatMap(http.get(`${hosts.originOf(`${label}.${domain}`)}/`), ({ text }) => text).pipe(
      Effect.flatMap((text) => proves(text, label)),
      Effect.timeout(PATIENCE),
      isOneOfSeveral
        ? Effect.repeat({ until: (isLoft) => isLoft, times: 1, schedule: Schedule.spaced(ALL_KNOW) })
        : identity,
      Effect.match({
        onSuccess: (isLoft) => (isLoft ? null : `Something else than this Loft answers at *.${domain}`),
        onFailure: (error) => whyNot(error, `*.${domain}`),
      }),
    );
  });

  const now = ask(store.domain);
  const isThere = Effect.sync(() => current !== null);

  const set = Effect.fn("Domain.set")(
    function* (wanted: string | null) {
      const domain = wanted === null ? null : readDomain(wanted);
      if (domain === undefined) {
        return yield* new PortalProblem({ detail: "This is no domain. One looks like pages.example.com" });
      }
      yield* ask(store.setDomain(domain));
      return yield* hold(domain);
    },
    Semaphore.withPermits(inTurn, 1),
  );

  const check = Effect.flatMap(ask(store.domain), (domain) =>
    domain === null ? Effect.fail(new PortalProblem({ detail: "There is no domain to look at" })) : askItself(domain),
  );

  return Domain.of({ now, isThere, set, check });
});

export const DomainLive = Layer.effect(Domain, makeDomain());
