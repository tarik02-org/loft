import { Credentials } from "@distilled.cloud/jira/Credentials";
import * as Jira from "@distilled.cloud/jira";
import type { NewPicture, PictureWanted } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { pathOn, pictureFrom } from "@loft/plugin-coding/contract/adapting";
import { answered } from "@loft/plugin-coding/contract/problem";
import { asForm, sendPicture } from "@loft/plugin-coding/contract/uploading";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { Site } from "./site.ts";

const readAdded = HttpClientResponse.schemaBodyJson(
  Schema.NonEmptyArray(Schema.Struct({ id: Schema.String, filename: Schema.String })),
);

export const terms = Effect.gen(function* () {
  const { enabled, uploadLimit } = yield* Jira.getAttachmentMeta({});
  return enabled === false
    ? yield* new ForgeProblem({
        reason: { _tag: "Refused" },
        detail: "Attachments are turned off in this Jira. Write the text without `files`.",
      })
    : { largest: uploadLimit, isPublic: false };
});

/** Adds one to an issue, and answers with the address that a text shows it by. */
export const attach = Effect.fn("Jira.attach")(function* (
  site: Site,
  { address, key }: { readonly address: string; readonly key: string },
  picture: NewPicture,
) {
  const { baseUrl, authorization } = yield* Effect.flatten(Credentials);
  const request = HttpClientRequest.post(
    UrlPath.make`${UrlPath.raw(baseUrl)}/rest/api/3/issue/${key}/attachments`,
  ).pipe(
    HttpClientRequest.setHeader("authorization", Redacted.value(authorization)),
    // Without it Jira takes this for a page of somebody else.
    HttpClientRequest.setHeader("x-atlassian-token", "no-check"),
    HttpClientRequest.acceptJson,
    yield* asForm(picture),
  );
  const response = yield* sendPicture({ http: yield* HttpClient.HttpClient, name: "Jira", request, picture });
  const [{ id, filename }] = yield* readAdded(response).pipe(answered("Jira"));
  return site._tag === "Cloud"
    ? UrlPath.make`${UrlPath.raw(address)}/rest/api/3/attachment/content/${id}`
    : UrlPath.make`${UrlPath.raw(address)}/secure/attachment/${id}/${filename}`;
});

export const read = Effect.fn("Jira.picture")(function* (address: string, { address: wanted, range }: PictureWanted) {
  const { baseUrl, authorization } = yield* Effect.flatten(Credentials);
  const path = pathOn(address, wanted);
  return yield* pictureFrom({
    http: yield* HttpClient.HttpClient,
    name: "Jira",
    range,
    // With OAuth it is asked at the gateway, which has the same paths.
    places:
      path === undefined
        ? []
        : [
            HttpClientRequest.get(`${baseUrl}${path}`).pipe(
              HttpClientRequest.setHeader("authorization", Redacted.value(authorization)),
            ),
          ],
  });
});
