import type { CredentialRef } from "@loft/domain/Credential";
import type { ReleasePlace } from "@loft/domain/ReleasePlace";
import { writeReleasePlace } from "@loft/domain/ReleasePlace";
import { GitHubRelease, releaseInfo, type ReleaseInfo } from "@loft/domain/Update";
import { NotFound, Rejected } from "@loft/domain/error";
import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { Use } from "./CredentialUses.ts";
import { makeTokenHeader } from "./tokenHeader.ts";

const GITHUB = "https://api.github.com";

const OfGitHub = Schema.Struct({
  html_url: Schema.String,
  tag_name: Schema.String,
  body: Schema.NullOr(Schema.String),
  published_at: Schema.optionalKey(GitHubRelease.fields.published_at),
  security: GitHubRelease.fields.security,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      url: Schema.String,
      /** Older ones have none. */
      digest: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});
const OfGitLab = Schema.Struct({
  tag_name: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  released_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
  security: Schema.optionalKey(Schema.Boolean),
  /** Of a day that is still to come. */
  upcoming_release: Schema.optionalKey(Schema.Boolean),
  _links: Schema.Struct({ self: Schema.String }),
  assets: Schema.Struct({ links: Schema.Array(Schema.Struct({ name: Schema.String, url: Schema.String })) }),
});
const Packages = Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String, version: Schema.String }));
const PackageFiles = Schema.Array(
  Schema.Struct({ file_name: Schema.String, file_sha256: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
);
/** A file in the registry of a GitLab, whose checksum that knows. */
const IN_PACKAGE =
  /^(?<project>.+\/api\/v4\/projects\/[^/]+)\/packages\/generic\/(?<name>[^/]+)\/(?<version>[^/]+)\/(?<file>[^/]+)$/;

export interface ReleaseFile {
  readonly name: string;
  /** For its bytes, with the token if there is one. */
  readonly request: HttpClientRequest.HttpClientRequest;
  /** Its SHA-256 in hex, as the service has it; nothing if it says none. */
  readonly sha256: Effect.Effect<string | undefined>;
}
export interface Release {
  readonly tag: string;
  /** What is new, as Markdown. */
  readonly body: string | null;
  readonly page: string;
  readonly isPrerelease: boolean;
  readonly release?: ReleaseInfo | undefined;
  readonly files: ReadonlyArray<ReleaseFile>;
}

type Sign = (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest;

const unavailable = (detail: string) => new Rejected({ reason: { _tag: "Unavailable" }, detail });
export const hostOf = (place: ReleasePlace): string =>
  place._tag === "GitHub" ? "GitHub" : new URL(place.origin).host;

const read = <A>(schema: Schema.ConstraintDecoder<A>, whose: string) =>
  HttpClientResponse.matchStatus({
    200: (answer) =>
      HttpClientResponse.schemaBodyJson(schema)(answer).pipe(
        Effect.catchTag(["SchemaError", "HttpClientError"], ({ message }) =>
          unavailable(`${whose} said something else: ${message}`),
        ),
      ),
    orElse: ({ status }) => Effect.fail(unavailable(`${whose} answered ${status}`)),
  });

const fromGitHub =
  (sign: Sign) =>
  (one: typeof OfGitHub.Type): Release => ({
    tag: one.tag_name,
    body: one.body,
    page: one.html_url,
    isPrerelease: one.prerelease,
    release: releaseInfo(one.published_at, one.security),
    files: one.assets.map(({ name, url, digest }) => ({
      name,
      // The address of the API gives the file itself only if it is asked for that.
      request: sign(HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader("accept", "application/octet-stream"))),
      sha256: Effect.succeed(digest?.startsWith("sha256:") === true ? digest.slice("sha256:".length) : undefined),
    })),
  });

/** What repositories have released, at GitHub and at any GitLab. */
export const makeRepositoryReleases = Effect.fn("makeRepositoryReleases")(function* (use: Use) {
  const signedAs = yield* makeTokenHeader(use);
  const http = yield* HttpClient.HttpClient;

  const ask = (request: HttpClientRequest.HttpClientRequest, whose: string) =>
    http
      .execute(request)
      .pipe(Effect.catchTag("HttpClientError", ({ message }) => unavailable(`${whose} was not reached: ${message}`)));
  const fromGitLab = (sign: Sign, origin: string) => {
    // A link may lead anywhere, and the token is for this one alone.
    const get = (url: string) => {
      const request = HttpClientRequest.get(url);
      return URL.parse(url)?.origin === origin ? sign(request) : request;
    };
    const host = new URL(origin).host;
    const sumOf = Effect.fnUntraced(function* (url: string) {
      const { project = "", name = "", version = "", file = "" } = IN_PACKAGE.exec(url)?.groups ?? {};
      const decoded = Option.all([name, version, file].map(PercentCode.decode));
      if (project === "" || URL.parse(url)?.origin !== origin || Option.isNone(decoded)) {
        return undefined;
      }
      const [wantedName = "", wantedVersion = "", wantedFile = ""] = decoded.value;
      const packagesAt = UrlPath.raw(`${project}/packages`);
      const packages = yield* Effect.flatMap(
        ask(
          get(
            UrlPath.make`${packagesAt}?package_type=generic&package_name=${UrlPath.raw(name)}&package_version=${UrlPath.raw(version)}`,
          ),
          host,
        ),
        read(Packages, host),
      );
      const own = packages.find((one) => one.name === wantedName && one.version === wantedVersion);
      const files =
        own === undefined
          ? []
          : yield* Effect.flatMap(
              ask(get(UrlPath.make`${packagesAt}/${own.id}/package_files?per_page=100`), host),
              read(PackageFiles, host),
            );
      // The last one of that name is what it gives.
      return files.findLast((one) => one.file_name === wantedFile)?.file_sha256 ?? undefined;
    });
    return ({ _links: links, ...one }: typeof OfGitLab.Type): Release => ({
      tag: one.tag_name,
      body: one.description ?? null,
      page: links.self,
      isPrerelease: false,
      release: releaseInfo(one.released_at, one.security),
      files: one.assets.links.map(({ name, url }) => ({
        name,
        request: get(url),
        sha256: sumOf(url).pipe(Effect.orElseSucceed(() => undefined)),
      })),
    });
  };

  /** How each of the two is asked, and what of its answers is out. */
  const serviceOf = Effect.fnUntraced(function* (place: ReleasePlace, credential: CredentialRef | null) {
    const sign: Sign = credential === null ? (request) => request : yield* signedAs(credential);
    const whose = hostOf(place);
    const get = (address: string) =>
      Effect.flatMap(
        ask(sign(HttpClientRequest.get(address)), whose),
        HttpClientResponse.matchStatus({
          404: () => Effect.fail(new NotFound({ entity: "Repository", id: writeReleasePlace(place) })),
          orElse: (answer) => Effect.succeed(answer),
        }),
      );
    if (place._tag === "GitHub") {
      const [owner = "", name = ""] = place.repository.split("/");
      const releases = UrlPath.make`${UrlPath.raw(GITHUB)}/repos/${owner}/${name}/releases`;
      const whole = fromGitHub(sign);
      return {
        all: Effect.map(Effect.flatMap(get(`${releases}?per_page=100`), read(Schema.Array(OfGitHub), whose)), (those) =>
          those.filter(({ draft }) => !draft).map(whole),
        ),
        at: (tag: string) =>
          Effect.map(
            Effect.flatMap(get(UrlPath.make`${UrlPath.raw(releases)}/tags/${tag}`), read(OfGitHub, whose)),
            whole,
          ),
      };
    }
    const releases = UrlPath.make`${UrlPath.raw(place.origin)}/api/v4/projects/${place.repository}/releases`;
    const whole = fromGitLab(sign, place.origin);
    return {
      all: Effect.map(Effect.flatMap(get(`${releases}?per_page=20`), read(Schema.Array(OfGitLab), whose)), (those) =>
        those.filter((one) => one.upcoming_release !== true).map(whole),
      ),
      at: (tag: string) =>
        Effect.map(Effect.flatMap(get(UrlPath.make`${UrlPath.raw(releases)}/${tag}`), read(OfGitLab, whose)), whole),
    };
  });

  return {
    /** All that are out, the newest first. */
    all: Effect.fn("RepositoryReleases.all")((place: ReleasePlace, credential: CredentialRef | null) =>
      Effect.flatMap(serviceOf(place, credential), ({ all }) => all),
    ),
    at: Effect.fn("RepositoryReleases.at")((place: ReleasePlace, credential: CredentialRef | null, tag: string) =>
      Effect.flatMap(serviceOf(place, credential), ({ at }) => at(tag)),
    ),
    ask,
  };
});
