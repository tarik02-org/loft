import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { expect, it } from "@effect/vitest";

import * as Registry from "./Registry.ts";

/** What becomes of a digest whose manifest is this. */
const childrenIn = (manifest: object) => {
  const client = HttpClient.make((request, url) =>
    Effect.sync(() =>
      HttpClientResponse.fromWeb(request, Response.json(url.pathname === "/token" ? { token: "pull" } : manifest)),
    ),
  );
  const variables = ConfigProvider.fromUnknown({ GITHUB_REPOSITORY: "acme/widget", GH_TOKEN: "token" });
  return Effect.flatMap(Registry.Registry, ({ childDigests }) => childDigests("sha256:index")).pipe(
    Effect.provide(
      Registry.layer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
        Layer.provide(ConfigProvider.layer(variables)),
      ),
    ),
  );
};

it.live("tells what an index lists, and takes an answer that it does not know for no image", () =>
  Effect.gen(function* () {
    const index = { mediaType: "application/vnd.oci.image.index.v1+json" };
    expect(yield* childrenIn({ ...index, manifests: [{ digest: "sha256:one" }] })).toEqual(["sha256:one"]);
    expect(yield* childrenIn({ config: { digest: "sha256:config" }, layers: [] })).toEqual([]);
    for (const odd of [{}, index, { errors: [] }]) {
      expect(yield* Effect.flip(childrenIn(odd))).toBeInstanceOf(Registry.RegistryError);
    }
  }),
);
