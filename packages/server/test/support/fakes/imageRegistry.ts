import * as PercentCode from "@loft/utils/PercentCode";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

const digestFor = (name: string) => `sha256:${Buffer.from(name).toString("hex").padEnd(64, "0").slice(0, 64)}`;

/** A registry with one private image, `kim/box`, that gives files from another address, as most do. */
export const imageRegistry = Effect.gen(function* () {
  const LOGIN = `Basic ${Buffer.from("kim:secret").toString("base64")}`;
  /** What each tag stands for. */
  const tags = new Map<string, string>();
  const asked: Array<string> = [];
  /** The builds whose files come only once this is done. */
  const held = new Map<string, Deferred.Deferred<void>>();

  const filesAt = yield* serveHere(
    Effect.gen(function* () {
      const { url, headers } = yield* HttpServerRequest.HttpServerRequest;
      const build = url.slice(1);
      const hold = held.get(build);
      if (hold !== undefined) {
        yield* Deferred.await(hold);
      }
      return headers["authorization"] === undefined
        ? HttpServerResponse.jsonUnsafe({
            architecture: "amd64",
            config: { Labels: { "org.opencontainers.image.version": build } },
          })
        : HttpServerResponse.empty({ status: 400 });
    }),
  );
  const state = { isAway: false, redirectsTags: false, filesAt };
  const at = yield* serveHere(
    Effect.gen(function* () {
      const { method, url, headers } = yield* HttpServerRequest.HttpServerRequest;
      if (state.isAway) {
        return HttpServerResponse.empty({ status: 503 });
      }
      if (url.startsWith("/token?")) {
        return headers["authorization"] === LOGIN
          ? HttpServerResponse.jsonUnsafe({ token: "given" })
          : HttpServerResponse.empty({ status: 403 });
      }
      if (headers["authorization"] !== "Bearer given") {
        const realm = `http://${headers["host"]}/token`;
        return HttpServerResponse.empty({
          status: 401,
          headers: { "www-authenticate": `Bearer realm="${realm}",service="box",scope="repository:kim/box:pull"` },
        });
      }
      const path = Option.getOrElse(PercentCode.decode(url), () => url);
      const [, kind, reference = ""] = /^\/v2\/kim\/box\/(\w+)\/(.+)$/.exec(path) ?? [];
      if (kind === "blobs") {
        return HttpServerResponse.empty({ status: 307, headers: { location: `${state.filesAt}/${reference}` } });
      }
      asked.push(`${method} ${reference}`);
      if (state.redirectsTags && reference === "nightly") {
        return HttpServerResponse.empty({ status: 307, headers: { location: `./${tags.get(reference)}` } });
      }
      const index = [...tags.values()].find((build) => digestFor(build) === reference) ?? tags.get(reference);
      if (index !== undefined) {
        const digest = digestFor(index);
        const body = { manifests: [{ digest: `image-of-${index}`, platform: { os: "linux", architecture: "arm64" } }] };
        return HttpServerResponse.jsonUnsafe(body, { headers: { "docker-content-digest": digest } });
      }
      return reference.startsWith("image-of-")
        ? HttpServerResponse.jsonUnsafe({ config: { digest: reference.replace("image-of-", "") }, layers: [] })
        : HttpServerResponse.empty({ status: 404 });
    }),
  );
  return {
    repository: `${at.replace("http://", "")}/kim/box`,
    asked,
    state,
    held,
    digestFor,
    /** Has `nightly` stand for another build, which has a tag of its own too. */
    release: (build: string) => {
      tags.set("nightly", build);
      tags.set(build, build);
    },
  };
});
