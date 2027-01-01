import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Zip from "effect/encoding/Zip";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { makeRepositoryPrograms } from "./RepositoryProgramsLive.ts";

const RELEASES = "https://api.github.com/repos/mira/rower/releases";
const REPOSITORY = { address: "mira/rower", file: "rower-{version}.zip", credential: null };
const PROGRAM = "#!/bin/sh\necho rows\n";

/** GitHub with one release, whose file has that checksum. */
const begun = Effect.fnUntraced(function* (digest?: string, status = 200) {
  const archive = yield* Stream.make(Zip.file("rower", PROGRAM)).pipe(
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );
  const release = {
    html_url: "https://github.com/mira/rower/releases/v1",
    tag_name: "v1.0.0",
    body: null,
    draft: false,
    prerelease: false,
    published_at: "2026-12-01T12:00:00Z",
    security: true,
    assets: [{ name: "rower-1.0.0.zip", url: `${RELEASES}/assets/1`, ...(digest === undefined ? {} : { digest }) }],
  };
  const http = HttpClient.make((request, { href }) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        href === `${RELEASES}?per_page=100`
          ? Response.json([release])
          : href === `${RELEASES}/tags/v1.0.0`
            ? Response.json(release)
            : href === `${RELEASES}/assets/1`
              ? new Response(new Uint8Array(archive), { status })
              : new Response(null, { status: 404 }),
      ),
    ),
  );
  return yield* makeRepositoryPrograms().pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.provide([Layer.mock(CredentialUses, {}), Layer.mock(Credentials, {})]),
  );
});

layer(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))((it) => {
  it.effect("keeps the publication date and security flag of a release even without notes", () =>
    Effect.gen(function* () {
      const { newest } = yield* begun();
      expect((yield* newest(REPOSITORY)).release).toEqual({ publishedAt: "2026-12-01T12:00:00Z", security: true });
    }),
  );

  it.effect("has the program here for as long as somebody takes it, and nothing of it afterwards", () =>
    Effect.gen(function* () {
      const { get } = yield* begun();
      const scope = yield* Scope.make();
      const { bytes, size, sha256 } = yield* get(REPOSITORY, "v1.0.0", "rower", () => {}).pipe(Scope.provide(scope));
      const whole = yield* Stream.mkUint8Array(bytes);
      expect(new TextDecoder().decode(whole)).toBe(PROGRAM);
      expect([size, sha256]).toEqual([whole.length, yield* (yield* Digest.Digest).digestHex(Digest.sha256, whole)]);
      yield* Scope.close(scope, Exit.void);
      expect((yield* Effect.exit(Stream.runDrain(bytes)))._tag).toBe("Failure");
    }),
  );

  it.effect("takes nothing that is not what the service says, and says what is missing", () =>
    Effect.gen(function* () {
      const said = (one: Effect.Success<ReturnType<typeof begun>>, tag = "v1.0.0", file = REPOSITORY.file) =>
        Effect.map(
          Effect.flip(Effect.scoped(one.get({ ...REPOSITORY, file }, tag, "rower", () => {}))),
          (error) => error.message,
        );
      expect(yield* said(yield* begun("sha256:c0ffee"))).toContain("isn't what GitHub says it is");
      expect(yield* said(yield* begun(undefined, 503))).toBe(
        "GitHub answered 503 when it was asked for rower-1.0.0.zip.",
      );
      const programs = yield* begun();
      expect(yield* said(programs, "v2.0.0")).toContain("has no release v2.0.0 any more");
      expect(yield* said(programs, "v1.0.0", "helm-{version}.zip")).toContain("has no file helm-{version}.zip");
    }),
  );
});
