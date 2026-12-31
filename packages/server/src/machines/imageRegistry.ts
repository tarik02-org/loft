import { isOfHub, nameInRegistry, pinnedTo, registryOf, repositoryOf } from "@loft/domain/Image";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { RegistryAccess } from "@loft/plugin/server/EnvironmentProvider";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { askOnce } from "../site/askOnce.ts";

type Request = HttpClientRequest.HttpClientRequest;
type Answer = Effect.Success<ReturnType<typeof askOnce>>;

const PATIENCE = Duration.seconds(30);
/** An index comes first: its digest is good for all processors. */
const TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const VERSION = "org.opencontainers.image.version";
const TAG = /^\w[\w.-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const Named = Schema.Struct({ digest: Schema.String.check(Schema.makeFilter(UrlPath.canHold)) });
/** Registries tell the two apart by what they have. */
const Manifest = Schema.Union([
  Schema.Struct({ _tag: Schema.tagDefaultOmit("Index"), manifests: Schema.NonEmptyArray(Named) }),
  Schema.Struct({ _tag: Schema.tagDefaultOmit("Image"), config: Named }),
]);
const About = Schema.Struct({
  config: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ Labels: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.String))) }),
    ),
  ),
});
const Token = Schema.Struct({ token: Schema.RedactedFromValue(Schema.String) });

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(Manifest));
const decodeAbout = Schema.decodeEffect(Schema.fromJsonString(About));
const decodeToken = Schema.decodeEffect(
  // As OAuth calls it.
  Schema.fromJsonString(Schema.Union([Token, Token.pipe(Schema.encodeKeys({ token: "access_token" }))])),
);

const isHere = (registry: string) => /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(registry);
const originOf = (image: string) => {
  const registry = registryOf(image);
  if (isOfHub(image)) {
    return "https://registry-1.docker.io";
  }
  // As Docker does it: nobody listens in between.
  return isHere(registry) ? `http://${registry}` : `https://${registry}`;
};

/** `Bearer realm="https://auth.example.com/token",service="registry"`. */
const readChallenge = (challenge: string) => {
  const [, scheme = "", rest = ""] = /^\s*(\w+)\s*(.*)$/.exec(challenge) ?? [];
  const { realm = "", ...others } = Object.fromEntries(
    [...rest.matchAll(/(\w+)="([^"]*)"/g)].map(([, name = "", value = ""]) => [name, value]),
  );
  return { scheme: scheme.toLowerCase(), realm, others };
};

const refused = (detail: string) => new ProviderError({ reason: "Refused", detail });
const unavailable = (detail: string) => new ProviderError({ reason: "Unavailable", detail });
const asItIs = (request: Request) => request;

/** Asks registries what a tag stands for. It gets no image. */
export const makeImageRegistry = Effect.fn("makeImageRegistry")(function* () {
  const http = yield* HttpClient.HttpClient;

  /** The build that a tag stands for now, by its digest, and with a tag of its own if its label names one. */
  return Effect.fn("ImageRegistry.newest")(function* (image: string, tag: string, access: RegistryAccess | undefined) {
    const [registry, repository, name] = [registryOf(image), repositoryOf(image), nameInRegistry(image)];
    if (!UrlPath.canHold(name) || !UrlPath.canHold(tag)) {
      return yield* refused(`${repository}:${tag} isn't the name of an image`);
    }
    const address = UrlPath.raw(UrlPath.make`${UrlPath.raw(originOf(image))}/v2/${UrlPath.segments(name)}`);
    const denied = refused(
      access === undefined
        ? `${registry} doesn't offer ${repository} publicly. If it's private, choose a login for it`
        : `${registry} doesn't let ${access.user} read ${repository}`,
    );
    const strange = unavailable(`${registry} gave an unexpected answer`);

    const ask = (request: Request) =>
      askOnce(request, PATIENCE).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.catchTag("NotAnswered", () => Effect.fail(unavailable(`Couldn't reach ${registry}`))),
      );
    /** Whatever else it answers is a reason why it does not give `what`. */
    const onlyOk = (what: string) => (answer: Answer) =>
      HttpClientResponse.matchStatus(answer.response, {
        200: () => Effect.succeed(answer),
        401: () => Effect.fail(denied),
        403: () => Effect.fail(denied),
        404: () => Effect.fail(refused(`${registry} doesn't have ${what}`)),
        orElse: ({ status }) => Effect.fail(unavailable(`${registry} answered ${status}`)),
      });
    const decoded = <A>(decode: (text: string) => Effect.Effect<A, Schema.SchemaError>, { text }: Answer) =>
      Effect.catchTag(decode(text), "SchemaError", () => Effect.fail(strange));

    const byLogin = access === undefined ? asItIs : HttpClientRequest.basicAuth(access.user, access.token);
    let signed = asItIs;
    const signIn = Effect.fnUntraced(function* (challenge: string) {
      const { scheme, realm, others } = readChallenge(challenge);
      if (scheme === "basic") {
        signed = byLogin;
        return;
      }
      if (scheme !== "bearer" || !(realm.startsWith("https://") || isHere(registry))) {
        return yield* denied;
      }
      const answer = yield* Effect.flatMap(
        ask(byLogin(HttpClientRequest.get(realm, { urlParams: others }))),
        onlyOk(repository),
      );
      const { token } = yield* decoded(decodeToken, answer);
      signed = HttpClientRequest.bearerToken(token);
      return undefined;
    });

    const send = Effect.fnUntraced(function* (request: Request, what: string) {
      const asked = Effect.suspend(() => ask(signed(request)));
      const { origin } = new URL(request.url);
      const first = yield* asked;
      const answer = yield* HttpClientResponse.matchStatus(first.response, {
        401: ({ headers: { "www-authenticate": challenge } }) =>
          challenge === undefined ? Effect.fail(denied) : Effect.andThen(signIn(challenge), asked),
        orElse: () => Effect.succeed(first),
      });
      const found = yield* HttpClientResponse.matchStatus(answer.response, {
        // Files are mostly elsewhere, where the token of the registry must not get.
        "3xx": ({ headers: { location } }) => {
          if (location === undefined) {
            return Effect.succeed(answer);
          }
          const there = URL.parse(location, request.url);
          if (there === null) {
            return Effect.fail(strange);
          }
          const same = HttpClientRequest.setUrl(request, there);
          return ask(there.origin === origin ? signed(same) : same);
        },
        orElse: () => Effect.succeed(answer),
      });
      return yield* onlyOk(what)(found);
    });
    const manifest = (method: "GET" | "HEAD", reference: string) =>
      send(
        HttpClientRequest.make(method)(UrlPath.make`${address}/manifests/${reference}`).pipe(
          HttpClientRequest.accept(TYPES),
        ),
        `${repository}:${reference}`,
      );
    /** Docker Hub counts such a question as no download. */
    const digestOf = Effect.fnUntraced(function* (reference: string) {
      const { "docker-content-digest": digest = "" } = (yield* manifest("HEAD", reference)).response.headers;
      return DIGEST.test(digest) ? digest : yield* unavailable(`${registry} didn't say what ${reference} is`);
    });

    const read = (digest: string) =>
      Effect.flatMap(manifest("GET", digest), (answer) => decoded(decodeManifest, answer));
    const versionOf = Effect.fnUntraced(function* (digest: string) {
      const whole = yield* read(digest);
      const one = whole._tag === "Index" ? yield* read(whole.manifests[0].digest) : whole;
      if (one._tag === "Index") {
        return undefined;
      }
      const about = yield* send(HttpClientRequest.get(UrlPath.make`${address}/blobs/${one.config.digest}`), repository);
      return (yield* decoded(decodeAbout, about)).config?.Labels?.[VERSION];
    });

    const digest = yield* digestOf(tag);
    return {
      digest,
      /** Asked for only where this one is not known yet. */
      named: Effect.gen(function* () {
        const version = yield* versionOf(digest);
        const isOwn =
          version !== undefined && version !== tag && TAG.test(version) && (yield* digestOf(version)) === digest;
        return pinnedTo(image, digest, isOwn ? version : undefined);
        // Without its name it is the same image.
      }).pipe(Effect.orElseSucceed(() => pinnedTo(image, digest))),
    };
  });
});
