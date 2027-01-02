import type { CredentialRef } from "@loft/domain/Credential";
import type { KnownBefore, UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Models } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { ManagementKey } from "../CpaRpcs.ts";
import { accountsIn, newestOfEach, plansOf } from "./accounts.ts";
import type { Account } from "./accounts.ts";
import { makeAskingPlans } from "./askingPlans.ts";

const TIME_TO_ANSWER = "10 seconds";
/** Of version 8, and of the one before, which version 8 has too. */
const WAYS = [
  { accounts: "/v8/management/credentials", pass: "/v8/management/requests/api-call" },
  { accounts: "/v0/management/auth-files", pass: "/v0/management/api-call" },
];

/** Why the accounts are not known, for a person. */
export class NotManaged extends Schema.TaggedError<NotManaged>()("NotManaged", {
  detail: Schema.String,
  /** The key is not taken. After a few of those it lets nobody in from there for half an hour. */
  isRefused: Schema.Boolean,
}) {
  override get message(): string {
    return this.detail;
  }
}
const away = (detail: string) => new NotManaged({ detail, isRefused: false });
const refused = (detail: string) => new NotManaged({ detail, isRefused: true });

const NOT_THERE =
  "This provider has no management of CLIProxyAPI. It needs version 7.2.142 or later, and a management key in its settings";

/** What comes before the paths of the protocols, which providers are added with or without. */
export const rootOf = (address: string): string => address.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "");

const decodeFiles = HttpClientResponse.schemaBodyJson(Schema.Struct({ files: Schema.Array(Schema.Unknown) }));
const decodeRefusal = HttpClientResponse.schemaBodyJson(Schema.Struct({ error: Schema.String }));

/**
 * Asks a CLIProxyAPI for the accounts behind it, and through it the makers of their plans for the limits. All of that is
 * only read.
 */
export class Management extends Context.Service<
  Management,
  {
    /**
     * The limits of the accounts behind a provider. With `starts` those that were heard too long ago are asked for anew,
     * and otherwise nobody but the CLIProxyAPI is asked.
     */
    readonly limits: (
      key: ManagementKey,
      starts: boolean,
      before: KnownBefore,
    ) => Effect.Effect<ReadonlyArray<UsageLimit>, NotManaged>;
  }
>()("cpa/Management") {}

export const makeManagement = Effect.fn("makeManagement")(function* () {
  const http = yield* HttpClient.HttpClient;
  const keychain = yield* Keychain;
  const { providers } = yield* Models;
  const limitsNow = yield* makeAskingPlans();

  const askAt = Effect.fnUntraced(function* (
    url: string,
    token: Redacted.Redacted,
  ): Effect.fn.Return<ReadonlyArray<Account> | undefined, NotManaged> {
    const response = yield* http.execute(HttpClientRequest.bearerToken(HttpClientRequest.get(url), token)).pipe(
      Effect.timeout(TIME_TO_ANSWER),
      Effect.catchTag(["HttpClientError", "TimeoutError"], () => away("CLIProxyAPI isn't responding")),
    );
    return yield* HttpClientResponse.matchStatus(response, {
      200: (list) =>
        decodeFiles(list).pipe(
          Effect.map(({ files }) => accountsIn(files)),
          Effect.catchTag(["HttpClientError", "SchemaError"], () => away(NOT_THERE)),
        ),
      401: () => refused("CLIProxyAPI didn't accept the key"),
      403: (refusal) =>
        decodeRefusal(refusal).pipe(
          Effect.map(({ error }) => /banned/i.test(error)),
          Effect.orElseSucceed(() => false),
          Effect.flatMap((isLockedOut) =>
            refused(
              isLockedOut
                ? "CLIProxyAPI has locked Loft out after several wrong keys. Try again in half an hour"
                : "CLIProxyAPI's management is only open on its own machine. Allow remote management in its settings",
            ),
          ),
        ),
      404: () => Effect.undefined,
      orElse: ({ status }) => away(`CLIProxyAPI answered with status ${status}`),
    });
  });

  const limits = Effect.fn("cpa.limits")(function* (
    { provider, credential }: ManagementKey,
    starts: boolean,
    before: KnownBefore,
  ) {
    const found = (yield* providers).find(({ name }) => name === provider);
    const [first] = found?.models ?? [];
    if (found === undefined || first === undefined) {
      return yield* away("This provider is turned off, or offers no models");
    }
    const { token } = yield* Effect.catchTag(keychain.read(credential), "CredentialMissing", ({ detail }) =>
      away(detail),
    );
    const root = rootOf(first.baseUrl);
    for (const way of WAYS) {
      const accounts = yield* askAt(`${root}${way.accounts}`, token);
      if (accounts !== undefined) {
        const at = { provider, url: `${root}${way.pass}`, token };
        const all = yield* Effect.forEach(
          plansOf(accounts, found.models),
          (plan) => limitsNow(plan, at, starts, before),
          {
            concurrency: "unbounded",
          },
        );
        return newestOfEach(all.flat());
      }
    }
    return yield* away(NOT_THERE);
  }, Effect.scoped);

  return Management.of({ limits });
});

export const ManagementLive = Layer.effect(Management, makeManagement());

/** Those whose key was refused, by the credential: nobody tries that again until somebody says another one. */
export type Refusals = Map<string, CredentialRef>;
