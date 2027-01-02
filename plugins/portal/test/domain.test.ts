/* oxlint-disable effecttsgo/unstable-api-usage -- Stands for a cluster. */
import { expect, layer } from "@effect/vitest";
import { ask } from "@loft/database/Store";
import { PluginId } from "@loft/domain/Plugin";
import { Self } from "@loft/plugin/Self";
import * as Sharding from "effect/cluster/Sharding";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as TestClock from "effect/testing/TestClock";

import { Domain } from "../src/server/Domain.ts";
import { DomainLive } from "../src/server/DomainLive.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import { PortalsHere, taken } from "./portalHost.ts";

/** Who answers at the domain, or why nobody does. */
const net: { answers: "loft" | "other" | { readonly code: string; readonly message: string } } = { answers: "loft" };

const Net = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(
    Effect.fnUntraced(function* (request, url) {
      if (typeof net.answers === "object") {
        const cause = Object.assign(new Error(net.answers.message), { code: net.answers.code });
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, cause: new TypeError("fetch failed", { cause }) }),
        });
      }
      const [domain = ""] = taken.keys();
      const answer = taken.get(domain);
      const said =
        net.answers === "other" || answer === undefined
          ? HttpServerResponse.text("Welcome to nginx")
          : yield* Effect.scoped(answer).pipe(
              Effect.provideService(
                HttpServerRequest.HttpServerRequest,
                HttpServerRequest.fromWeb(new Request(url, { headers: { host: url.host } })),
              ),
            );
      return HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(said));
    }),
  ),
);

layer(
  DomainLive.pipe(
    Layer.provideMerge(PortalsHere),
    Layer.provide(Net),
    Layer.provide(Layer.succeed(Self, { id: PluginId.make("portal"), name: "Portal", tell: () => Effect.void })),
  ),
)("the domain", (it) => {
  it.effect("is taken from Loft as it is said, and given back", () =>
    Effect.gen(function* () {
      const { now, set } = yield* Domain;
      yield* set("*.Pages.example.com");
      const one = [yield* now, ...taken.keys()];
      yield* set("other.example.com");
      const other = [...taken.keys()];
      const { message } = yield* Effect.flip(set("not a domain"));
      const kept = yield* now;
      yield* set(null);
      expect([one, other, kept, [...taken.keys()], yield* now]).toEqual([
        ["pages.example.com", "pages.example.com"],
        ["other.example.com"],
        "other.example.com",
        [],
        null,
      ]);
      expect(message).toContain("no domain");
    }),
  );

  it.effect("says what is in its way", () =>
    Effect.gen(function* () {
      const { check, set } = yield* Domain;
      yield* set("pages.example.com");
      const saidOf = Effect.fnUntraced(function* (answers: typeof net.answers) {
        net.answers = answers;
        return yield* check;
      });
      expect(yield* saidOf("loft")).toBeNull();
      expect([
        yield* saidOf("other"),
        yield* saidOf({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND" }),
        yield* saidOf({ code: "ERR_TLS_CERT_ALTNAME_INVALID", message: "Hostname/IP does not match certificate" }),
        yield* saidOf({ code: "ECONNREFUSED", message: "connect ECONNREFUSED" }),
      ]).toEqual([
        "Something else than this Loft answers at *.pages.example.com",
        "There is no DNS entry for *.pages.example.com",
        "There is no good certificate for *.pages.example.com",
        "Nobody answers at *.pages.example.com",
      ]);
    }),
  );
});

layer(
  DomainLive.pipe(
    Layer.provideMerge(PortalsHere),
    Layer.provide(Net),
    Layer.provide(Layer.succeed(Self, { id: PluginId.make("portal"), name: "Portal", tell: () => Effect.void })),
    Layer.provide(
      Layer.mock(Sharding.Sharding, {
        hasShardId: () => false,
        getShardId: () => {
          throw new Error("Nothing is asked of the cluster");
        },
      }),
    ),
  ),
)("the domain at one of several servers", (it) => {
  it.effect("is taken from Loft also where a person has said it at another one", () =>
    Effect.gen(function* () {
      yield* ask((yield* PortalStore).setDomain("pages.example.com"));
      yield* TestClock.adjust("5 seconds");
      expect([...taken.keys()]).toEqual(["pages.example.com"]);
      yield* ask((yield* PortalStore).setDomain(null));
      yield* TestClock.adjust("5 seconds");
      expect([...taken.keys()]).toEqual([]);
    }),
  );

  it.effect("is looked at again before it is said to be another's, as the next server may not know it yet", () =>
    Effect.gen(function* () {
      const { check, set } = yield* Domain;
      yield* set("pages.example.com");
      net.answers = "other";
      const checking = yield* Effect.forkChild(check, { startImmediately: true });
      yield* TestClock.adjust("1 second");
      net.answers = "loft";
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(checking)).toBeNull();
    }),
  );
});
