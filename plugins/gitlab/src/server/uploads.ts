import * as Projects from "@distilled.cloud/gitlab/projects";
import type { NewPicture, RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { answered } from "@loft/plugin-coding/contract/problem";
import { asForm, sendPicture } from "@loft/plugin-coding/contract/uploading";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const readUploaded = HttpClientResponse.schemaBodyJson(Schema.Struct({ url: Schema.NonEmptyString }));

/** Only those who run a server can read its limit of size. */
export const terms = (id: string) =>
  Effect.map(Projects.getProject({ id }), ({ visibility }) => ({
    largest: undefined,
    isPublic: visibility === "public",
  }));

/** Texts of the project have it by the path that this answers with. */
export const putPicture = Effect.fn("GitLab.putPicture")(function* (
  http: HttpClient.HttpClient,
  { address, repository, token }: RepositoryAt,
  picture: NewPicture,
) {
  const request = HttpClientRequest.post(
    UrlPath.make`${UrlPath.raw(address)}/api/v4/projects/${repository}/uploads`,
  ).pipe(HttpClientRequest.bearerToken(token), yield* asForm(picture));
  const response = yield* sendPicture({ http, name: "GitLab", request, picture });
  return (yield* readUploaded(response).pipe(answered("GitLab"))).url;
});
