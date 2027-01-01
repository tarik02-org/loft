import { CredentialRef } from "@loft/domain/Credential";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { CredentialUses } from "./CredentialUses.ts";
import { Credentials } from "./Credentials.ts";
import { makeRepositoryReleases } from "./repositoryReleases.ts";

const REF = CredentialRef.make("loft/mira");
const GITLAB = "https://gitlab.example.com";
const PROJECT = `${GITLAB}/api/v4/projects/boats%2Frower`;

/** Both services, where only these addresses have something, and who asked with which token. */
const answering = Effect.fnUntraced(function* (there: Readonly<Record<string, unknown>>) {
  const asked: Array<string> = [];
  const http = HttpClient.make((request, { href }) =>
    Effect.sync(() => {
      asked.push([href, request.headers["authorization"]].filter((one) => one !== undefined).join(" "));
      return HttpClientResponse.fromWeb(
        request,
        href in there ? Response.json(there[href]) : new Response(null, { status: 404 }),
      );
    }),
  );
  const releases = yield* makeRepositoryReleases({ by: "updates", at: "Harnesses" }).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.provide([
      Layer.mock(CredentialUses, { record: () => Effect.void }),
      Layer.mock(Credentials, { current: () => Effect.succeed({ _tag: "Secret", value: Redacted.make("a-token") }) }),
    ]),
  );
  return { ...releases, asked };
});

it.effect("reads the releases of a GitLab, with the checksums that its packages have", () =>
  Effect.gen(function* () {
    const place = { _tag: "GitLab", origin: GITLAB, repository: "boats/rower" } as const;
    const inPackage = `${PROJECT}/packages/generic/rower/1%2E0%2E0/rower%2Etar%2Egz`;
    const release = (tag: string, more = {}) => ({
      tag_name: tag,
      description: "Faster",
      released_at: "2026-12-01T12:00:00Z",
      _links: { self: `${GITLAB}/boats/rower/-/releases/${tag}` },
      assets: {
        links: [
          { name: "rower.tar.gz", url: inPackage },
          { name: "elsewhere.tar.gz", url: "https://files.example/elsewhere.tar.gz" },
        ],
      },
      ...more,
    });
    const { all, at, asked } = yield* answering({
      [`${PROJECT}/releases?per_page=20`]: [release("v2.0.0", { upcoming_release: true }), release("v1.0.0")],
      [`${PROJECT}/releases/v1.0.0`]: release("v1.0.0"),
      [`${PROJECT}/packages?package_type=generic&package_name=rower&package_version=1%2E0%2E0`]: [
        { id: 6, name: "rower-map", version: "1.0.0" },
        { id: 7, name: "rower", version: "1.0.0" },
      ],
      [`${PROJECT}/packages/7/package_files?per_page=100`]: [
        { file_name: "rower.tar.gz", file_sha256: "0ld" },
        { file_name: "rower.tar.gz", file_sha256: "c0ffee" },
      ],
    });
    expect(yield* all(place, REF)).toMatchObject([
      { tag: "v1.0.0", body: "Faster", release: { publishedAt: "2026-12-01T12:00:00Z" } },
    ]);
    const { files } = yield* at(place, REF, "v1.0.0");
    expect(yield* Effect.forEach(files, ({ sha256 }) => sha256)).toEqual(["c0ffee", undefined]);
    expect(asked.every((one) => one.endsWith(" Bearer a-token"))).toBe(true);
    // The token is for this GitLab, and not for where a link leads.
    expect(files.map(({ request }) => request.headers["authorization"])).toEqual(["Bearer a-token", undefined]);
  }),
);

it.effect("reads those of GitHub, and asks without a token if there is none", () =>
  Effect.gen(function* () {
    const place = { _tag: "GitHub", repository: "mira/rower" } as const;
    const releases = "https://api.github.com/repos/mira/rower/releases";
    const release = (tag: string, draft = false) => ({
      html_url: `https://github.com/mira/rower/releases/${tag}`,
      tag_name: tag,
      body: null,
      draft,
      prerelease: false,
      assets: [{ name: "rower.zip", url: `${releases}/assets/1`, digest: "sha256:c0ffee" }],
    });
    const { all, asked } = yield* answering({
      [`${releases}?per_page=100`]: [release("v2.0.0", true), release("v1.0.0")],
    });
    const [first, ...others] = yield* all(place, null);
    expect([first?.tag, others.length]).toEqual(["v1.0.0", 0]);
    expect(yield* first?.files[0]?.sha256 ?? Effect.void).toBe("c0ffee");
    expect(first?.files[0]?.request.headers["accept"]).toBe("application/octet-stream");
    expect(asked).toEqual([`${releases}?per_page=100`]);
    expect(yield* Effect.flip(all({ ...place, repository: "mira/none" }, null))).toMatchObject({
      _tag: "NotFound",
      id: "mira/none",
    });
  }),
);
