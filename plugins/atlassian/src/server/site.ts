import * as ConfluenceCredentials from "@distilled.cloud/confluence/Credentials";
import * as ConfluenceRetry from "@distilled.cloud/confluence/Retry";
import { Credentials, check } from "@distilled.cloud/jira/Credentials";
import * as Retry from "@distilled.cloud/jira/Retry";
import type { Host } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { asking } from "@loft/plugin-coding/contract/adapting";
import { counting } from "@loft/plugin-coding/contract/counting";
import { accepted, answered, problemOfAnswer } from "@loft/plugin-coding/contract/problem";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { CONFLUENCE, JIRA } from "./forge.ts";
import type { Atlassian } from "./service.ts";

/** Jira Cloud, or a Data Center: a server of one's own, with an older API and texts in another format. */
export type Site = { readonly _tag: "Cloud"; readonly cloudId: string } | { readonly _tag: "DataCenter" };

interface Found {
  readonly site: Site;
  /** Otherwise it is asked again the next time. */
  readonly isSure: boolean;
}

const away = (answer: HttpClientResponse.HttpClientResponse) => problemOfAnswer("Atlassian", answer);
const isJson = ({ headers }: HttpClientResponse.HttpClientResponse) => (headers["content-type"] ?? "").includes("json");

const Tenant = Schema.Struct({ cloudId: Schema.NonEmptyString });
const readTenant = HttpClientResponse.schemaBodyJson(Tenant);

const readServerInfo = HttpClientResponse.schemaBodyJson(
  Schema.Struct({ deploymentType: Schema.UndefinedOr(Schema.String) }),
);

const Resources = Schema.Array(
  Schema.Struct({ url: Schema.String, name: Schema.String, scopes: Schema.Array(Schema.String) }),
);
const readResources = HttpClientResponse.schemaBodyJson(Resources);

/**
 * The client speaks to version 3 of the API, which only Cloud has. Version 2 of a Data Center has the same, but for
 * the search, texts, and how people are named.
 */
const asVersion2 = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClientRequest.setUrl(
    request,
    request.url.replace("/rest/api/3/search/jql", "/rest/api/2/search").replace("/rest/api/3/", "/rest/api/2/"),
  );

const authorizationOf = ({ username, token }: Host): string =>
  username === null
    ? `Bearer ${Redacted.value(token)}`
    : `Basic ${Base64.encode(`${username}:${Redacted.value(token)}`)}`;

const count = counting("x-ratelimit", () => "API");

/** What a request to Confluence needs. */
export type ConfluenceContext = ConfluenceCredentials.Credentials | HttpClient.HttpClient | ConfluenceRetry.Retry;

/** Knows which kind of Jira is at an address, and how to ask it. */
export const makeSites = Effect.fn("makeSites")(function* ({ api }: Atlassian) {
  const http = HttpClient.tap(yield* HttpClient.HttpClient, count);
  const known = new Map<string, Site>();

  /** What a server says of itself, to anybody who may see its pages. */
  const isServer = Effect.fnUntraced(function* (address: string) {
    const response = yield* http.get(`${address}/rest/api/2/serverInfo`).pipe(answered("Jira"));
    const { deploymentType } = yield* readServerInfo(response).pipe(
      Effect.orElseSucceed(() => ({ deploymentType: undefined })),
    );
    return deploymentType !== undefined && deploymentType !== "Cloud";
  });

  /**
   * Every site of Cloud says its ID to anybody, and a Data Center has no such page. Any other answer says nothing of what
   * is there, and it is asked again the next time.
   */
  const siteOf = Effect.fn("Jira.siteOf")(function* (address: string) {
    const before = known.get(address);
    if (before !== undefined) {
      return before;
    }
    const response = yield* http.get(`${address}/_edge/tenant_info`).pipe(answered("Jira"));
    const { status } = response;
    const strange = Effect.fail(
      new ForgeProblem({
        reason: { _tag: "Unavailable" },
        detail: `Jira did not say what it is: it answered with status ${status}`,
      }),
    );
    const dataCenter = Effect.succeed<Found>({ site: { _tag: "DataCenter" }, isSure: true });
    const ifServer = () => Effect.flatMap(isServer(address), (isOne) => (isOne ? dataCenter : strange));
    const { site, isSure } = yield* HttpClientResponse.matchStatus(response, {
      200: (answer) =>
        readTenant(answer).pipe(
          Effect.map(({ cloudId }): Found => ({ site: { _tag: "Cloud", cloudId }, isSure: true })),
          // A Data Center may have a page of its own there. JSON without an ID is an answer of Cloud that was cut.
          Effect.orElseSucceed((): Found => ({ site: { _tag: "DataCenter" }, isSure: !isJson(answer) })),
        ),
      401: ifServer,
      403: ifServer,
      404: () => dataCenter,
      429: (answer) => problemOfAnswer("Jira", answer),
      orElse: () => strange,
    });
    yield* Effect.logDebug(site._tag === "Cloud" ? "This Jira is of Jira Cloud" : "This Jira is a Data Center", {
      status,
    });
    if (isSure) {
      known.set(address, site);
    }
    return site;
  });

  /** A token without a name is of OAuth on Cloud, and is taken only at the gateway for all sites. */
  const baseOf = ({ address, username }: Host, product: "jira" | "confluence", cloudId: string): string =>
    username === null ? UrlPath.make`${UrlPath.raw(api)}/ex/${product}/${cloudId}` : address;

  /** The sites that somebody let Loft into, when they signed in or since, and what of each. */
  const openedBy = Effect.fn("Atlassian.openedBy")(function* (token: Redacted.Redacted) {
    const response = yield* http
      .execute(
        HttpClientRequest.get(`${api}/oauth/token/accessible-resources`).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.acceptJson,
        ),
      )
      .pipe(Effect.flatMap(accepted("Atlassian")), answered("Atlassian"));
    // One site is there once for each of its products.
    const products = Map.groupBy(yield* readResources(response).pipe(answered("Atlassian")), ({ url }) => url);
    return [...products].flatMap(([url, all]) => {
      const scopes = all.flatMap((one) => one.scopes);
      const opens = [JIRA, CONFLUENCE].filter((name) => scopes.some((scope) => scope.includes(name.toLowerCase())));
      return opens.length === 0 ? [] : [{ address: url.replace(/\/+$/, ""), name: all[0]?.name ?? url, opens }];
    });
  });

  return {
    siteOf,
    openedBy,
    /**
     * Whether something answers a person at a path of a site. What is not there may also lead to a page to sign in on, or
     * say that nobody may see it. Only a site that is away has not answered.
     */
    look: Effect.fn("Atlassian.look")(function* (host: Host, path: string) {
      const response = yield* http
        .execute(
          HttpClientRequest.get(`${host.address}${path}`).pipe(
            HttpClientRequest.setHeader("authorization", authorizationOf(host)),
            HttpClientRequest.acceptJson,
          ),
        )
        .pipe(answered("Atlassian"));
      return yield* HttpClientResponse.matchStatus(response, {
        200: (answer) => Effect.succeed(isJson(answer) ? ("there" as const) : ("absent" as const)),
        401: () => Effect.succeed("refused" as const),
        429: away,
        "5xx": away,
        orElse: () => Effect.succeed("absent" as const),
      });
    }),
    /** Runs what asks a site, as whom the host says. */
    asking: Effect.fn("Jira.asking")(function* <A, E extends { readonly _tag: string; readonly message: string }>(
      host: Host,
      ask: (site: Site) => Effect.Effect<A, E, Credentials | HttpClient.HttpClient | Retry.Retry>,
    ) {
      const site = yield* siteOf(host.address);
      const credentials = Layer.effect(
        Credentials,
        Effect.gen(function* () {
          const baseUrl = site._tag === "Cloud" ? baseOf(host, "jira", site.cloudId) : host.address;
          return yield* check({ authorization: Redacted.make(authorizationOf(host)), baseUrl });
        }).pipe(Effect.map((checked) => Effect.succeed(checked))),
      );
      const run = asking({
        name: "Jira",
        http: site._tag === "Cloud" ? http : HttpClient.mapRequest(http, asVersion2),
        own: credentials,
        retry: Retry.Retry,
      });
      return yield* run(ask(site));
    }),
    /** The same with the Confluence of the site. */
    askingConfluence: Effect.fn("Confluence.asking")(function* <
      A,
      E extends { readonly _tag: string; readonly message: string },
    >(host: Host, ask: Effect.Effect<A, E, ConfluenceContext>) {
      const site = yield* siteOf(host.address);
      if (site._tag !== "Cloud") {
        return yield* new ForgeProblem({
          reason: { _tag: "Refused" },
          detail: "Loft works only with Confluence Cloud",
        });
      }
      const config = {
        authorization: Redacted.make(authorizationOf(host)),
        baseUrl: baseOf(host, "confluence", site.cloudId),
      };
      const run = asking({
        name: "Confluence",
        http,
        own: Layer.effect(
          ConfluenceCredentials.Credentials,
          Effect.map(ConfluenceCredentials.check(config), (checked) => Effect.succeed(checked)),
        ),
        retry: ConfluenceRetry.Retry,
      });
      return yield* run(ask);
    }),
  };
});
