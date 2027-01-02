import type { PluginSource } from "@loft/domain/PluginBuild";
import type { PluginId } from "@loft/domain/Plugin";
import { withoutDownloads } from "@loft/domain/ReleaseFiles";
import { isFromMaster, isNightlyTag } from "@loft/domain/Update";
import type { ReleaseInfo } from "@loft/domain/Update";
import { Rejected } from "@loft/domain/error";
import type { NotFound } from "@loft/domain/error";
import type { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeRepositoryReleases } from "../credentials/repositoryReleases.ts";
import { loftVersion } from "../site/version.ts";

/** Of the file of a plugin, in bytes. */
const LARGEST = 50_000_000;
const PATIENCE = "1 minute";
/** What the file of a plugin is called at its end. */
const ENDING = ".loft";

/** Whether `loft-plugin` would call a file of this plugin so: `tides-1.0.0.loft`, and not `tides-map-1.0.0.loft`. */
const isNamedFor = (name: string, id: PluginId) => name.startsWith(`${id}-`) && /^\d/.test(name.slice(id.length + 1));

interface Fetched {
  readonly file: Uint8Array;
  readonly release?: ReleaseInfo | undefined;
  /** What is new, and where it stands; what the file brings along counts without them. */
  readonly changes: string | null;
  readonly page: string | null;
}

const unavailable = (detail: string) => new Rejected({ reason: { _tag: "Unavailable" }, detail });

const bytesOf = (response: HttpClientResponse.HttpClientResponse, whose: string) =>
  HttpClientResponse.matchStatus(response, {
    200: ({ stream }) =>
      stream.pipe(
        Stream.catchTag("HttpClientError", ({ message }) => Stream.fail(unavailable(message))),
        Stream.limitBytes(LARGEST, () => Stream.fail(unavailable("The file is too large"))),
        Stream.mkUint8Array,
      ),
    orElse: ({ status }) => Effect.fail(unavailable(`${whose} answered ${status}`)),
  });

/** Gets the newest file of a plugin from where it is. */
export const makePluginPlaces = Effect.fn("makePluginPlaces")(function* () {
  const { all, ask } = yield* makeRepositoryReleases({ by: "plugin", at: "Plugins" });
  const takesNightlies = isFromMaster(yield* Effect.orDie(loftVersion));

  const atAddress = Effect.fnUntraced(function* (url: string) {
    const { host } = new URL(url);
    const file = yield* bytesOf(yield* ask(HttpClientRequest.get(url), host), host);
    const fetched: Fetched = { file, changes: null, page: null };
    return fetched;
  });

  /** The newest of the plugin `id`, or else of any: several may have their releases in one repository. */
  const atGitHub = Effect.fnUntraced(function* (
    repository: string,
    credential: CredentialRef | null,
    id: PluginId | undefined,
  ) {
    // The newest first.
    const out = yield* all({ _tag: "GitHub", repository }, credential);
    const nightly = out.filter(({ tag, isPrerelease }) => isPrerelease && isNightlyTag(tag));
    const proper = out.filter(({ isPrerelease }) => !isPrerelease);
    // A nightly of Loft may have another contract than the last release. Others take one only where there is nothing else.
    const files = (takesNightlies ? [...nightly, ...proper] : [...proper, ...nightly]).flatMap((one) =>
      one.files.filter((file) => file.name.endsWith(ENDING)).map((asset) => ({ asset, one })),
    );
    const [newest] = files;
    if (newest === undefined) {
      return yield* unavailable(`${repository} has no release with a file that ends with ${ENDING}`);
    }
    const { asset, one } =
      files.find((candidate) => id !== undefined && isNamedFor(candidate.asset.name, id)) ?? newest;
    const { body, page, release } = one;
    const file = yield* Effect.flatMap(ask(asset.request, "GitHub"), (response) => bytesOf(response, "GitHub"));
    const changes = body === null ? "" : withoutDownloads(body);
    const fetched: Fetched = { file, changes: changes.trim() === "" ? null : changes, page, release };
    return fetched;
  });

  return Effect.fn("PluginPlaces.fetch")(
    (
      source: Exclude<PluginSource, { readonly _tag: "File" }>,
      /** Which plugin it is to be, if that is known. */
      id?: PluginId,
    ): Effect.Effect<Fetched, NotFound | Rejected> =>
      (source._tag === "Address" ? atAddress(source.url) : atGitHub(source.repository, source.credential, id)).pipe(
        Effect.timeoutOrElse({
          duration: PATIENCE,
          orElse: () => Effect.fail(unavailable("The download took too long")),
        }),
      ),
  );
});
