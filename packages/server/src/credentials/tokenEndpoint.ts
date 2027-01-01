import * as PercentCode from "@loft/utils/PercentCode";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { askOnce } from "../site/askOnce.ts";
import type { OAuthClientSecret } from "./OAuthApps.ts";

/** Services answer in this time, or not at all. A renewal's lease is longer (`CredentialStoreLive.ts`). */
const PATIENCE = Duration.seconds(30);

/** The service said no. */
export class TokenRefused extends Schema.TaggedError<TokenRefused>()("TokenRefused", {
  reason: Schema.Literals([
    /** The code or the refresh token is no good, and never will be again. */
    "Grant",
    /** It does not know the client, or the secret is another one. */
    "Client",
    "Other",
  ]),
  code: Schema.String,
}) {
  override get message(): string {
    return `The service refused: ${this.code}`;
  }
}

/** Nobody knows what the service thinks. */
export class ServiceAway extends Schema.TaggedError<ServiceAway>()("ServiceAway", {
  address: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `${new URL(this.address).host} ${this.detail}`;
  }
}

/** As a service is asked about a sign-in. */
export const askService = (address: string, request: HttpClientRequest.HttpClientRequest) =>
  Effect.catchTag(
    askOnce(request, PATIENCE),
    "NotAnswered",
    ({ why }) =>
      new ServiceAway({
        address,
        detail: { time: "didn't respond in time", size: "sent too much data", network: "can't be reached" }[why],
      }),
  );

const Secret = Schema.RedactedFromValue(Schema.NonEmptyString);
const Answer = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.optionalKey(Schema.String),
    access_token: Schema.optionalKey(Secret),
    refresh_token: Schema.optionalKey(Schema.NullOr(Secret)),
    /** Seconds. */
    expires_in: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  }),
);
const decodeAnswer = Schema.decodeEffect(Answer);

const REASONS: ReadonlyMap<string, TokenRefused["reason"]> = new Map([
  ["invalid_grant", "Grant"],
  // GitHub's own words.
  ["bad_verification_code", "Grant"],
  ["bad_refresh_token", "Grant"],
  // Atlassian says so of a refresh token that is over.
  ["unauthorized_client", "Grant"],
  ["invalid_client", "Client"],
  ["incorrect_client_credentials", "Client"],
]);

const refusalOf = (error: string) => {
  const code = /^\w{1,60}$/.test(error) ? error : "for a reason of its own";
  return new TokenRefused({ reason: REASONS.get(code) ?? "Other", code });
};

type Grant =
  | {
      readonly grant_type: "authorization_code";
      readonly code: string;
      readonly redirect_uri: string;
      readonly code_verifier?: string;
    }
  | { readonly grant_type: "refresh_token"; readonly refresh_token: string };

interface Asked {
  readonly tokenUrl: string;
  readonly client: OAuthClientSecret;
  readonly secretIn: "post" | "basic";
  readonly grant: Grant;
}

/** Gets tokens for a grant. */
export const askForTokens = Effect.fn("askForTokens")(function* ({ tokenUrl, client, secretIn, grant }: Asked) {
  const away = (detail: string) => new ServiceAway({ address: tokenUrl, detail });
  const secret = client.secret === null ? undefined : Redacted.value(client.secret);
  const inHeader = secret !== undefined && secretIn === "basic";
  const request = HttpClientRequest.post(tokenUrl).pipe(
    // GitHub answers with a form otherwise.
    HttpClientRequest.acceptJson,
    HttpClientRequest.bodyUrlParams({
      ...grant,
      ...(inHeader ? {} : { client_id: client.id, ...(secret === undefined ? {} : { client_secret: secret }) }),
    }),
    inHeader ? HttpClientRequest.basicAuth(PercentCode.encode(client.id), PercentCode.encode(secret)) : (same) => same,
  );
  const { response, text } = yield* askService(tokenUrl, request);
  const none = Effect.fail(away(`answered with HTTP ${response.status}, and no token`));
  const answer = yield* Effect.catchTag(decodeAnswer(text), "SchemaError", () => none);
  const { error, access_token: token } = answer;
  const refused = error === undefined ? none : Effect.fail(refusalOf(error));
  const accessToken = yield* HttpClientResponse.matchStatus(response, {
    // GitHub says no with HTTP 200.
    "2xx": () => (error !== undefined || token === undefined ? refused : Effect.succeed(token)),
    "5xx": () => none,
    orElse: () => refused,
  });
  const lasts = answer.expires_in ?? null;
  return {
    accessToken,
    refreshToken: answer.refresh_token ?? null,
    expiresAt: lasts === null ? null : (yield* Clock.currentTimeMillis) + lasts * 1000,
  };
});
