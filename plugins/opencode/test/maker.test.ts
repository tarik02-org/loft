import { onGitHub } from "@loft/plugin/server/HarnessMaker";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const RELEASES = "https://api.github.com/repos/harbor/rower/releases";
const maker = onGitHub({
  repository: "harbor/rower",
  fileFor: (platform) => (platform.startsWith("linux") ? `rower-${platform}.tar.gz` : undefined),
  inside: "rower",
});

/** GitHub, where only these addresses have something. */
const answering = (there: Readonly<Record<string, unknown>>, status = 404) =>
  Effect.provideService(
    HttpClient.HttpClient,
    HttpClient.make((request, { href }) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          href in there ? Response.json(there[href]) : new Response(null, { status }),
        ),
      ),
    ),
  );
const asset = (name: string, digest?: string | null) => ({
  name,
  browser_download_url: `https://files.example/${name}`,
  ...(digest === undefined ? {} : { digest }),
});
const release = {
  tag_name: "v2.7.0",
  body: "New oars",
  published_at: "2026-12-01T12:00:00Z",
  security: true,
  html_url: "https://github.com/harbor/rower/releases/tag/v2.7.0",
  assets: [asset("rower-linux-x64.tar.gz", "sha256:c0ffee"), asset("rower-linux-arm64.tar.gz")],
};

it.effect("has the newest release of a repository, with the checksum that GitHub gives", () =>
  Effect.gen(function* () {
    expect(yield* maker.newest).toEqual({
      tag: "2.7.0",
      notes: { changes: "New oars", page: release.html_url },
      release: { publishedAt: release.published_at, security: true },
    });
    expect(yield* maker.buildFor("2.7.0", "linux-x64")).toEqual({
      url: "https://files.example/rower-linux-x64.tar.gz",
      from: "GitHub",
      sum: ["256", "c0ffee"],
      inside: "rower",
    });
    // One without a checksum, for another system, and of a version that is gone.
    expect(yield* maker.buildFor("2.7.0", "linux-arm64")).toBeUndefined();
    expect(yield* maker.buildFor("2.7.0", "darwin-arm64")).toBeUndefined();
    expect(yield* maker.buildFor("2.6.0", "linux-x64")).toBeUndefined();
  }).pipe(answering({ [`${RELEASES}/latest`]: release, [`${RELEASES}/tags/v2.7.0`]: release })),
);

it.effect("says who does not answer as it should", () =>
  Effect.gen(function* () {
    expect(yield* Effect.flip(maker.newest).pipe(answering({}))).toMatchObject({
      detail: "harbor/rower has no release on GitHub.",
    });
    expect(yield* Effect.flip(maker.newest).pipe(answering({}, 403))).toMatchObject({ detail: "GitHub answered 403." });
    expect(yield* Effect.flip(maker.newest).pipe(answering({ [`${RELEASES}/latest`]: { tag: "v1" } }))).toMatchObject({
      detail: "GitHub answered something else than expected.",
    });
  }),
);
