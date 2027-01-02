import * as UrlPath from "@loft/utils/UrlPath";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Repository from "./Repository.ts";

/** Reading a manifest from the registry failed: no pull token, or a manifest that cannot be read. */
export class RegistryError extends Schema.TaggedError<RegistryError>()("RegistryError", {
  reference: Schema.String,
  description: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Cannot read ${this.reference}: ${this.description}`;
  }
}

/** The repository's image on ghcr.io, through the registry's (OCI distribution) API. */
export class Registry extends Context.Service<
  Registry,
  {
    /**
     * The digests of the manifests an index lists (its platform images and attestations), none for a single
     * image's manifest.
     */
    readonly childDigests: (digest: string) => Effect.Effect<ReadonlyArray<string>, RegistryError>;
  }
>()("@loft/ci/Registry") {}

const host = "ghcr.io";

// What a multi-platform push writes (an index), and what a single image is, in either format.
const manifestTypes = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

const readToken = HttpClientResponse.schemaBodyJson(Schema.Struct({ token: Schema.String }));
const Described = Schema.Struct({ digest: Schema.String });
/** An index, which lists others, or a single image, which has a configuration. */
const readManifest = HttpClientResponse.schemaBodyJson(
  Schema.Union([Schema.Struct({ manifests: Schema.Array(Described) }), Schema.Struct({ config: Described })]),
);

export const make = Effect.fn("Registry.make")(function* () {
  const repository = yield* Repository.config;
  const githubToken = yield* Repository.token;
  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", "loft-ci")),
    HttpClient.filterStatusOk,
  );
  const image = Repository.imageName(repository);

  // ghcr.io trades the GitHub token (as a password, under any user name) for a pull token of the image's scope.
  const pullToken = yield* Effect.cached(
    HttpClientRequest.get(`https://${host}/token`).pipe(
      HttpClientRequest.setUrlParams({ service: host, scope: `repository:${image}:pull` }),
      HttpClientRequest.basicAuth("loft-ci", githubToken),
      http.execute,
      Effect.flatMap(readToken),
      Effect.map((body) => body.token),
      Effect.catchTag(["HttpClientError", "SchemaError"], (cause) =>
        Effect.fail(new RegistryError({ reference: `${host}/${image}`, description: cause.message, cause })),
      ),
    ),
  );

  const childDigests = Effect.fn("Registry.childDigests")((digest: string) =>
    pullToken.pipe(
      Effect.flatMap((token) =>
        HttpClientRequest.get(UrlPath.make`https://${host}/v2/${UrlPath.segments(image)}/manifests/${digest}`).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.accept(manifestTypes),
          http.execute,
          Effect.flatMap(readManifest),
          Effect.catchTag(["HttpClientError", "SchemaError"], (cause) =>
            Effect.fail(
              new RegistryError({ reference: `${host}/${image}@${digest}`, description: cause.message, cause }),
            ),
          ),
        ),
      ),
      Effect.map((manifest) => ("manifests" in manifest ? manifest.manifests.map((child) => child.digest) : [])),
    ),
  );

  return Registry.of({ childDigests });
});

export const layer = Layer.effect(Registry, make());
