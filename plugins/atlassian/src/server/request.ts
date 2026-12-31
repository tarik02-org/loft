import { Credentials } from "@distilled.cloud/jira/Credentials";
import { accepted } from "@loft/plugin-coding/contract/problem";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/** A request that the client has no operation for, at a path of the API. */
export const request = Effect.fnUntraced(function* (
  method: "GET" | "PUT",
  path: string,
  body?: Readonly<Record<string, null>>,
) {
  const { baseUrl, authorization } = yield* Effect.flatten(Credentials);
  const plain = HttpClientRequest.make(method)(`${baseUrl}/rest/api/3${path}`).pipe(
    HttpClientRequest.setHeader("authorization", Redacted.value(authorization)),
    HttpClientRequest.acceptJson,
  );
  const http = yield* HttpClient.HttpClient;
  return yield* http
    .execute(body === undefined ? plain : HttpClientRequest.bodyJsonUnsafe(plain, body))
    .pipe(Effect.flatMap(accepted("Jira")));
});
