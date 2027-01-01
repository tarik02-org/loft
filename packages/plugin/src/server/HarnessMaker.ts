import { notesOf, type ReleaseNotes } from "@loft/domain/Updatable";
import { GitHubRelease, releaseInfo, type ReleaseInfo } from "@loft/domain/Update";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { HarnessBuild } from "./HarnessHome.ts";
import { SetupFailed } from "./Setup.ts";

export type MakerVersion =
  | string
  | { readonly tag: string; readonly notes?: ReleaseNotes | undefined; readonly release?: ReleaseInfo | undefined };

/** Where a program's maker has other versions than the one that a plugin was made with. */
export interface HarnessMaker {
  /** The newest that it has for everybody: numbers with dots between them. */
  readonly newest: Effect.Effect<MakerVersion, SetupFailed, HttpClient.HttpClient>;
  /** With the checksum that it gives. Nothing if it has none for such a machine, or has that version no more. */
  readonly buildFor: (
    version: string,
    platform: string,
  ) => Effect.Effect<HarnessBuild | undefined, SetupFailed, HttpClient.HttpClient>;
}

/** What somebody answers at an address, and nothing if there is nothing. `from` is what people are told of it. */
export const askMaker = Effect.fn("askMaker")(function* <A>(
  url: string,
  from: string,
  schema: Schema.ConstraintDecoder<A>,
) {
  const http = yield* HttpClient.HttpClient;
  const response = yield* Effect.catchTag(http.get(url), "HttpClientError", () =>
    Effect.fail(new SetupFailed({ detail: `${from} can't be reached.` })),
  );
  const strange = new SetupFailed({ detail: `${from} answered something else than expected.` });
  return yield* HttpClientResponse.matchStatus(response, {
    200: (answer) =>
      HttpClientResponse.schemaBodyJson(schema)(answer).pipe(
        Effect.catchTags({ HttpClientError: () => Effect.fail(strange), SchemaError: () => Effect.fail(strange) }),
      ),
    404: () => Effect.undefined,
    orElse: ({ status }) => Effect.fail(new SetupFailed({ detail: `${from} answered ${status}.` })),
  });
});

const Release = Schema.Struct({
  tag_name: Schema.String,
  published_at: Schema.optionalKey(GitHubRelease.fields.published_at),
  security: GitHubRelease.fields.security,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  html_url: Schema.optionalKey(Schema.String),
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      browser_download_url: Schema.String,
      /** Older ones have none. */
      digest: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});

/** One that has the program in the releases of a repository on GitHub, each under its version with a `v` before it. */
export const onGitHub = ({
  repository,
  fileFor,
  inside,
}: {
  /** `owner/name`. */
  readonly repository: string;
  readonly fileFor: (platform: string) => string | undefined;
  readonly inside: string;
}): HarnessMaker => {
  const releases = UrlPath.make`https://api.github.com/repos/${UrlPath.segments(repository)}/releases`;
  const none = new SetupFailed({ detail: `${repository} has no release on GitHub.` });
  return {
    newest: Effect.gen(function* () {
      const newest = yield* askMaker(`${releases}/latest`, "GitHub", Release);
      return newest === undefined
        ? yield* none
        : {
            tag: newest.tag_name.replace(/^v/, ""),
            notes: notesOf(newest.body, newest.html_url),
            release: releaseInfo(newest.published_at, newest.security),
          };
    }),
    buildFor: Effect.fnUntraced(function* (version, platform) {
      const release = yield* askMaker(`${releases}/tags/v${version}`, "GitHub", Release);
      const file = release?.assets.find(({ name }) => name === fileFor(platform));
      const sum = file?.digest?.startsWith("sha256:") === true ? file.digest.slice("sha256:".length) : undefined;
      return file === undefined || sum === undefined
        ? undefined
        : { url: file.browser_download_url, from: "GitHub", sum: ["256", sum], inside };
    }),
  };
};
