import * as Repos from "@distilled.cloud/github/repos";
import type { Host, RepositoryAt, Uploads } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { answered } from "@loft/plugin-coding/contract/problem";
import { sendPicture } from "@loft/plugin-coding/contract/uploading";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { isOwnServer, placeOf } from "./meant.ts";

/** Of a picture: docs.github.com, “Attaching files”. */
const LARGEST = 10 * 1024 * 1024;

const readAsset = HttpClientResponse.schemaBodyJson(Schema.Struct({ url: Schema.NonEmptyString }));

const mustWrite = (repository: string) =>
  new ForgeProblem({
    reason: "Forbidden",
    detail: `GitHub takes pictures only from accounts that may write to ${repository}. Write the text without \`files\`.`,
  });

interface Asking {
  readonly http: HttpClient.HttpClient;
  readonly read: (
    host: Host,
  ) => (
    effect: ReturnType<typeof Repos.get>,
  ) => Effect.Effect<Effect.Success<ReturnType<typeof Repos.get>>, ForgeProblem>;
}

/**
 * Attachments, as `gh` adds them with `--attach`. Its documentation has that, and not the address, which is that of its
 * source: `internal/attachments/client.go` in `cli/cli`.
 */
export const makeUploads = ({ http, read }: Asking): Uploads => {
  const repositoryOf = (at: RepositoryAt) => read(at)(Repos.get(placeOf(at)));
  return {
    terms: Effect.fn("GitHub.termsOfPictures")(function* (at) {
      if (isOwnServer(at.address)) {
        return yield* new ForgeProblem({
          reason: "Refused",
          detail: "GitHub Enterprise Server takes no pictures from programs. Write the text without `files`.",
        });
      }
      const { permissions, private: isPrivate } = yield* repositoryOf(at);
      return permissions?.push === true ? { largest: LARGEST, isPublic: !isPrivate } : yield* mustWrite(at.repository);
    }),
    put: Effect.fn("GitHub.putPicture")(function* (at, picture) {
      const { id } = yield* repositoryOf(at);
      const { name, type, bytes } = picture;
      const { host } = new URL(at.address);
      const request = HttpClientRequest.post(
        UrlPath.make`https://uploads.${UrlPath.raw(host)}/user-attachments/assets?name=${name}&content_type=${type}&repository_id=${String(id)}`,
      ).pipe(
        HttpClientRequest.bearerToken(at.token),
        HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
        HttpClientRequest.bodyUint8Array(bytes, "application/octet-stream"),
      );
      const response = yield* sendPicture({ http, name: "GitHub", request, picture }).pipe(
        // It says so of who may not write, too.
        Effect.catchTag("ForgeProblem", (error) =>
          error.reason === "Missing" ? Effect.fail(mustWrite(at.repository)) : Effect.fail(error),
        ),
      );
      return (yield* readAsset(response).pipe(answered("GitHub"))).url;
    }),
  };
};
