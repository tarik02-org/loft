import type { CredentialRef } from "@loft/domain/Credential";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const SLACK = "https://slack.com/";

/** Sends to Slack, and nowhere else what is meant for it. Tests have one of their own at another address. */
export class SlackHttp extends Context.Service<SlackHttp, HttpClient.HttpClient>()("slack/SlackHttp") {}

export const slackHttpAt = (address: string): Layer.Layer<SlackHttp, never, HttpClient.HttpClient> =>
  Layer.effect(
    SlackHttp,
    Effect.map(HttpClient.HttpClient, (http) =>
      address === SLACK
        ? http
        : HttpClient.mapRequest(http, (request) =>
            request.url.startsWith(SLACK)
              ? HttpClientRequest.setUrl(request, `${address}${request.url.slice(SLACK.length)}`)
              : request,
          ),
    ),
  );
export const AT_SLACK = SLACK;

/** What a token is before it is read: no request goes out with it. */
export const READ_LATER = "read from the keychain for each request";

/**
 * The same with a token of the keychain, which is read for each request: a person may have given another one since. Without
 * one, Slack is asked without, and says that nobody is signed in.
 */
export const signedWith = Effect.fnUntraced(function* (ref: CredentialRef) {
  const http = yield* SlackHttp;
  const { read } = yield* Keychain;
  return HttpClient.mapRequestEffect(http, (request) =>
    request.headers["authorization"] === undefined
      ? Effect.succeed(request)
      : read(ref).pipe(
          Effect.map(({ token }: { readonly token: Redacted.Redacted }) =>
            HttpClientRequest.bearerToken(request, token),
          ),
          Effect.orElseSucceed(() => HttpClientRequest.bearerToken(request, "")),
        ),
  );
});
