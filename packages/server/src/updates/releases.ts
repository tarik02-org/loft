import type { CredentialRef } from "@loft/domain/Credential";
import { notesOf } from "@loft/domain/Updatable";
import type { ReleaseNotes } from "@loft/domain/Updatable";
import { withoutDownloads } from "@loft/domain/ReleaseFiles";
import { NAMESPACES } from "@loft/domain/Signed";
import { Rejected } from "@loft/domain/error";
import { GitHubRelease, publishedNightlies, releaseInfo, ReleaseInfo, type UpdateSource } from "@loft/domain/Update";
import * as SshSignature from "@loft/utils/SshSignature";
import * as UrlPath from "@loft/utils/UrlPath";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeTokenHeader } from "../credentials/tokenHeader.ts";

/** Of Loft itself, at GitHub. */
export const REPOSITORY = "tarik02-org/loft";
const RELEASES = UrlPath.make`https://api.github.com/repos/${UrlPath.segments(REPOSITORY)}/releases`;
const ABOUT = "bundle.json";
const SIGNATURE = `${ABOUT}.sig`;
const PATIENCE = "1 minute";

const Release = Schema.Struct({
  published_at: Schema.optionalKey(GitHubRelease.fields.published_at),
  security: GitHubRelease.fields.security,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  html_url: Schema.optionalKey(Schema.String),
  assets: Schema.Array(Schema.Struct({ name: Schema.String, url: Schema.String, browser_download_url: Schema.String })),
});
const Nightlies = Schema.Array(Schema.Struct({ ...Release.fields, ...GitHubRelease.fields }));
/** As `archive` of `packages/ci` writes it. */
const Released = Schema.Struct({
  ...ReleaseInfo.fields,
  version: Schema.String,
  built: Schema.DateTimeUtcFromString,
  file: Schema.String.check(Schema.makeFilter(UrlPath.canHold)),
  sha256: Schema.String,
});
const decodeReleased = Schema.decodeEffect(Schema.fromJsonString(Released));

/** The newest bundle somewhere, and how it is asked for. */
export interface Found extends Omit<typeof Released.Type, "file" | keyof ReleaseInfo> {
  readonly release: ReleaseInfo | undefined;
  readonly notes: ReleaseNotes | undefined;
  readonly request: HttpClientRequest.HttpClientRequest;
}

const unavailable = (detail: string) => new Rejected({ reason: { _tag: "Unavailable" }, detail });
/** GitHub gives a file of a release by the address of the API, and says else only what it knows of it. */
const asFile = HttpClientRequest.setHeader("accept", "application/octet-stream");

/**
 * Asks for the newest bundle. What has not changed since the last time costs neither side anything. With `keys`, one of
 * these has to have signed what is said of it, before any of that is believed.
 */
export const makeReleases = Effect.fn("makeReleases")(function* () {
  const http = yield* HttpClient.HttpClient;
  const tokenHeader = yield* makeTokenHeader({ by: "updates" });
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof SshSignature.signer>>>();
  let last: { readonly asked: string; readonly etag: string; readonly found: Found } | undefined;

  return Effect.fn("Releases.newest")(
    function* (source: UpdateSource, credential: CredentialRef | undefined, keys: ReadonlyArray<string> | undefined) {
      const sign =
        credential === undefined
          ? (request: HttpClientRequest.HttpClientRequest) => request
          : yield* tokenHeader(credential);
      const base = source._tag === "Address" ? source.url.replace(/\/+$/, "") : RELEASES;
      const first = {
        Stable: `${base}/latest`,
        Nightly: `${base}?per_page=100`,
        Address: `${base}/${ABOUT}`,
      }[source._tag];
      const { host } = new URL(first);
      const ask = (request: HttpClientRequest.HttpClientRequest) =>
        http
          .execute(sign(request))
          .pipe(Effect.catchTag("HttpClientError", ({ message }) => unavailable(`Couldn't reach ${host}: ${message}`)));
      const strange = ({ status }: HttpClientResponse.HttpClientResponse) =>
        Effect.fail(unavailable(`${host} answered ${status}`));
      const isThere = HttpClientResponse.matchStatus({
        200: () => Effect.void,
        404: (answer) =>
          credential === undefined
            ? Effect.fail(unavailable(`${host} has no release, or it needs a credential`))
            : strange(answer),
        orElse: strange,
      });
      const saidElse = ({ message }: { readonly message: string }) =>
        unavailable(`${host} gave an unexpected answer: ${message}`);

      const asked = `${first} ${credential ?? ""}`;
      const known = last?.asked === asked ? last : undefined;
      const answer = yield* ask(
        HttpClientRequest.get(first, known === undefined ? {} : { headers: { "if-none-match": known.etag } }),
      );
      const unchanged = HttpClientResponse.matchStatus(answer, { 304: () => known?.found, orElse: () => undefined });
      if (unchanged !== undefined) {
        return unchanged;
      }
      const addressIn = Effect.fnUntraced(function* ({ assets }: typeof Release.Type, name: string) {
        const asset = assets.find((one) => one.name === name);
        return asset === undefined
          ? yield* unavailable(`This release has no ${name}`)
          : credential === undefined
            ? HttpClientRequest.get(asset.browser_download_url)
            : HttpClientRequest.get(asset.url).pipe(asFile);
      });
      yield* isThere(answer);
      let release: typeof Release.Type | undefined;
      if (source._tag === "Nightly") {
        const all = yield* HttpClientResponse.schemaBodyJson(Nightlies)(answer).pipe(
          Effect.catchTag(["SchemaError", "HttpClientError"], saidElse),
        );
        [release] = publishedNightlies(all);
        if (release === undefined) {
          return yield* unavailable("GitHub has no nightly release");
        }
      } else if (source._tag === "Stable") {
        release = yield* HttpClientResponse.schemaBodyJson(Release)(answer).pipe(
          Effect.catchTag(["SchemaError", "HttpClientError"], saidElse),
        );
      }
      const requestOf = (name: string) =>
        release === undefined
          ? Effect.succeed(HttpClientRequest.get(UrlPath.make`${UrlPath.raw(base)}/${UrlPath.segments(name)}`))
          : addressIn(release, name);
      const about = release === undefined ? answer : yield* Effect.flatMap(requestOf(ABOUT), ask);
      yield* isThere(about);
      const said = new Uint8Array(yield* Effect.catchTag(about.arrayBuffer, "HttpClientError", saidElse));
      if (keys !== undefined) {
        const isNamed = release === undefined || release.assets.some(({ name }) => name === SIGNATURE);
        const signature = isNamed
          ? yield* requestOf(SIGNATURE).pipe(
              Effect.flatMap(ask),
              Effect.flatMap(
                HttpClientResponse.matchStatus({
                  200: ({ text }) => Effect.catchTag(text, "HttpClientError", saidElse),
                  404: () => Effect.undefined,
                  orElse: strange,
                }),
              ),
            )
          : undefined;
        const by =
          signature === undefined
            ? undefined
            : yield* SshSignature.signer(said, signature, NAMESPACES.bundle).pipe(Effect.provideContext(services));
        if (by === undefined || !keys.includes(by)) {
          return yield* unavailable("The newest version isn't signed by Loft, so it wasn't installed");
        }
      }
      const { file, publishedAt, security, ...released } = yield* Effect.catchTag(
        decodeReleased(new TextDecoder().decode(said)),
        "SchemaError",
        saidElse,
      );
      const request = yield* requestOf(file);
      const body = release?.body;
      const found: Found = {
        ...released,
        request: sign(request),
        notes: notesOf(body === undefined || body === null ? body : withoutDownloads(body), release?.html_url),
        release:
          release === undefined
            ? releaseInfo(publishedAt ?? DateTime.formatIso(released.built), security)
            : releaseInfo(release.published_at ?? publishedAt, release.security ?? security),
      };
      const { etag } = answer.headers;
      last = etag === undefined ? undefined : { asked, etag, found };
      return found;
    },
    Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.fail(unavailable("The download took too long")) }),
  );
});
