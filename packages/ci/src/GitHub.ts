import { HTTP_STATUS_MAP } from "@distilled.cloud/core/errors";
import { credentials } from "@distilled.cloud/github/Credentials";
import type { Credentials } from "@distilled.cloud/github/Credentials";
import * as Retry from "@distilled.cloud/github/Retry";
import * as Checks from "@distilled.cloud/github/checks";
import * as Git from "@distilled.cloud/github/git";
import * as Issues from "@distilled.cloud/github/issues";
import * as Packages from "@distilled.cloud/github/packages";
import * as Repos from "@distilled.cloud/github/repos";
import { publishedNightlies } from "@loft/domain/Update";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Repository from "./Repository.ts";

/** A version of a container package: one manifest, by digest, with the tags pointing at it (none for a child). */
export const PackageVersion = Schema.Struct({
  id: Schema.Int,
  /** The manifest's digest, `sha256:…`. */
  name: Schema.String,
  created_at: Schema.DateTimeUtcFromString,
  metadata: Schema.Struct({
    container: Schema.Struct({ tags: Schema.Array(Schema.String) }),
  }),
});
export type PackageVersion = typeof PackageVersion.Type;

/** GitHub did not do something: unreachable, a status other than 2xx, or a body that does not decode. */
export class GitHubError extends Schema.TaggedError<GitHubError>()("GitHubError", {
  /** What it was to do. */
  request: Schema.String,
  status: Schema.optional(Schema.Finite),
  description: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const status = this.status === undefined ? "" : ` (HTTP ${this.status})`;
    return `GitHub did not ${this.request}${status}: ${this.description}`;
  }
}

/** The repository's image has no package yet: nothing was pushed. */
export class PackageNotFound extends Schema.TaggedError<PackageNotFound>()("PackageNotFound", {
  package: Schema.String,
}) {
  override get message(): string {
    return `${this.package} has not been pushed yet`;
  }
}

/** What a file of a release is called at its end until it takes its place. */
const NEW = ".new";

interface ReleaseFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

interface Renewal {
  readonly tag: string;
  readonly files: ReadonlyArray<ReleaseFile>;
  /** Which files of the prerelease this part has. Those of before go, and all others stay. */
  readonly owns: (name: string) => boolean;
  /** What is said of it, from what was said before. */
  readonly notes: (before: string) => string;
  /** What the tag is moved to, and what the prerelease is called from then on. Without it, both stay. */
  readonly moved?: { readonly commit: string; readonly title: string };
}

interface Advance {
  readonly tag: string;
  /** What the tag is made at, if it isn't there. It stays there. */
  readonly commit: string;
  readonly title: string;
  readonly notes: string;
  readonly files: ReadonlyArray<ReleaseFile & { readonly sha256: string }>;
  /** Of all its files, the newest first, the names of those that nobody needs any more. */
  readonly stale: (names: ReadonlyArray<string>) => ReadonlyArray<string>;
}

/** The repository's container package, which is an organization's, pull requests and releases, through GitHub's REST API. */
export class GitHub extends Context.Service<
  GitHub,
  {
    /** Every version of the repository's image, all pages. */
    readonly packageVersions: Effect.Effect<ReadonlyArray<PackageVersion>, GitHubError | PackageNotFound>;
    readonly deletePackageVersion: (id: number) => Effect.Effect<void, GitHubError>;
    readonly releaseDigests: (
      owner: string,
      repo: string,
      tag: string,
    ) => Effect.Effect<ReadonlyMap<string, string>, GitHubError>;
    readonly hasTag: (tag: string) => Effect.Effect<boolean, GitHubError>;
    readonly createTag: (tag: string, commit: string) => Effect.Effect<void, GitHubError>;
    readonly nightlies: Effect.Effect<ReadonlyArray<string>, GitHubError>;
    readonly draftNightly: (
      tag: string,
      commit: string,
      notes: string,
      files: ReadonlyArray<ReleaseFile>,
    ) => Effect.Effect<number, GitHubError>;
    readonly publishNightly: (id: number) => Effect.Effect<void, GitHubError>;
    /** The GitHub release of a tag that is there, with these files. */
    readonly createRelease: (
      tag: string,
      notes: string,
      files: ReadonlyArray<ReleaseFile>,
      /** Whether it may be what GitHub shows as the latest one. */
      isLatest: boolean,
    ) => Effect.Effect<void, GitHubError>;
    /**
     * Replaces a part of the prerelease of a tag. The files are all there under other names before the first of them takes
     * the place of one, so each name leads to a whole file. Answers whether it was done: where the default branch has
     * other workflows than the commit by now, all stays as it was. It may be asked again.
     */
    readonly renewPrerelease: (renewal: Renewal) => Effect.Effect<boolean, GitHubError>;
    /** What the prerelease of a tag is called, if it is there. */
    readonly titleOf: (tag: string) => Effect.Effect<string | undefined, GitHubError>;
    /**
     * Puts files beside those that the prerelease of a tag has, and gives it this title once they are all there. So whoever
     * goes by the title finds whole builds at any time. Nobody who watches the repository gets a mail for it.
     */
    readonly advancePrerelease: (advance: Advance) => Effect.Effect<void, GitHubError>;
    readonly deletePrereleaseDrafts: (tag: string, title: string) => Effect.Effect<void, GitHubError>;
    /** Deletes the release of a tag, and the tag, as far as they are there. */
    readonly deleteRelease: (tag: string) => Effect.Effect<void, GitHubError>;
    /** Writes the one comment of a pull request that begins with this mark, anew if it is there. */
    readonly renewComment: (pull: number, mark: string, text: string) => Effect.Effect<void, GitHubError>;
    readonly deleteComment: (pull: number, mark: string) => Effect.Effect<void, GitHubError>;
    /** Whether a check run with this name has succeeded on this commit. */
    readonly hasPassedCheck: (commit: string, name: string) => Effect.Effect<boolean, GitHubError>;
  }
>()("@loft/ci/GitHub") {}

const decodeVersions = Schema.decodeUnknownEffect(Schema.Array(PackageVersion));

/** The library has a class for each status, and says the number only of those without one. */
const STATUSES = new Map<string, number>(
  Object.entries(HTTP_STATUS_MAP).map(([status, { identifier }]) => [identifier, Number(status)]),
);
const statusOf = (error: { readonly _tag: string; readonly status?: unknown }): number | undefined =>
  typeof error.status === "number" ? error.status : STATUSES.get(error._tag);
/** GitHub did not say anything to it, or that it is not well itself. */
const isBrokenOff = ({ status }: GitHubError): boolean => status === undefined || status >= 500;
const failing = (request: string) => (cause: Error & { readonly _tag: string }) =>
  new GitHubError({ request, status: statusOf(cause), description: cause.message, cause });

export const make = Effect.fn("GitHub.make")(function* () {
  const repository = yield* Repository.config;
  const token = yield* Repository.token;
  const apiBaseUrl = yield* Config.String("GITHUB_API_URL").pipe(Config.withDefault("https://api.github.com"));
  const http = yield* HttpClient.HttpClient;
  const services = Context.add(
    yield* Layer.build(credentials({ token, apiBaseUrl, userAgent: "loft-ci" })),
    HttpClient.HttpClient,
    http,
  );
  const here = { owner: repository.owner, repo: repository.name };

  /** Once: what makes something is not to make it twice. */
  const ask = <A, E extends Error & { readonly _tag: string }>(
    request: string,
    asked: Effect.Effect<A, E, Credentials | HttpClient.HttpClient>,
  ) =>
    asked.pipe(
      Retry.none,
      Effect.provideContext(services),
      // BOUNDARY: Each generated GitHub endpoint has its own error union; keep its status and cause for retry decisions.
      Effect.mapError(failing(request)),
    );

  const image = { org: repository.owner, package_type: "container", package_name: repository.name };

  const packageVersions = Effect.gen(function* () {
    const request = "list the versions of the package";
    let isThere = false;
    const found = yield* Packages.getAllPackageVersionsForPackageOwnedByOrg.pages({ ...image, per_page: 100 }).pipe(
      Stream.tap(() =>
        Effect.sync(() => {
          isThere = true;
        }),
      ),
      Stream.runCollect,
      // Of the first page alone: one that is gone from among the others is a failure.
      Effect.catchTag("NotFound", (error) => (isThere ? Effect.fail(error) : Effect.undefined)),
      (all) => ask(request, all),
    );
    if (found === undefined) {
      return yield* new PackageNotFound({ package: `ghcr.io/${Repository.imageName(repository)}` });
    }
    return yield* Effect.catchTag(decodeVersions(found.flat()), "SchemaError", (cause) =>
      Effect.fail(failing(request)(cause)),
    );
  });

  const deletePackageVersion = Effect.fn("GitHub.deletePackageVersion")((id: number) =>
    Effect.asVoid(
      ask(`delete version ${id}`, Packages.deletePackageVersionForOrg({ ...image, package_version_id: id })),
    ),
  );

  const hasTag = Effect.fn("GitHub.hasTag")((tag: string) =>
    ask(
      `say whether there is the tag ${tag}`,
      Git.getRef({ ...here, ref: `tags/${tag}` }).pipe(
        Effect.as(true),
        Effect.catchTag("NotFound", () => Effect.succeed(false)),
      ),
    ),
  );
  const newTag = (tag: string, commit: string) => Git.createRef({ ...here, ref: `refs/tags/${tag}`, sha: commit });
  const createTag = Effect.fn("GitHub.createTag")((tag: string, commit: string) =>
    Effect.asVoid(ask(`make the tag ${tag}`, newTag(tag, commit))),
  );

  /** The library has this one without what is in the file. `address` ends with a template, as `{?name,label}`. */
  const upload = (address: string, { name, bytes }: ReleaseFile) =>
    HttpClientRequest.post(address.replace(/\{.*$/, "")).pipe(
      HttpClientRequest.setUrlParam("name", name),
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setHeader("user-agent", "loft-ci"),
      HttpClientRequest.bodyUint8Array(bytes, "application/octet-stream"),
      HttpClient.filterStatusOk(http).execute,
      Effect.catchTag("HttpClientError", (cause) =>
        Effect.fail(
          new GitHubError({
            request: `take the file ${name}`,
            status: cause.response?.status,
            description: cause.message,
            cause,
          }),
        ),
      ),
    );
  /** Tries again where the line broke. GitHub may have kept a part of the file, and then takes no other by that name. */
  const uploadTo = (
    release: number,
    address: string,
    file: ReleaseFile,
    tries = 5,
  ): Effect.Effect<void, GitHubError> => {
    const withoutPart = ask(
      `list the files of release ${release}`,
      Repos.listReleaseAssets.items({ ...here, release_id: release, per_page: 100 }).pipe(
        Stream.filter(({ name }) => name === file.name),
        Stream.runCollect,
      ),
    ).pipe(
      Effect.flatMap(
        Effect.forEach(({ id }) =>
          ask(`delete a part of ${file.name}`, Repos.deleteReleaseAsset({ ...here, asset_id: id })),
        ),
      ),
    );
    return upload(address, file).pipe(
      Effect.asVoid,
      Effect.catchTag("GitHubError", (error) =>
        isBrokenOff(error) && tries > 1
          ? Effect.andThen(Effect.delay(withoutPart, "10 seconds"), uploadTo(release, address, file, tries - 1))
          : Effect.fail(error),
      ),
    );
  };
  /** A draft with all files, so that nobody sees half a release. Answers with its ID. */
  const draftRelease = Effect.fnUntraced(function* (
    said: {
      readonly target_commitish?: string;
      readonly tag_name: string;
      readonly name: string;
      readonly body: string;
      readonly prerelease: boolean;
    },
    files: ReadonlyArray<ReleaseFile>,
  ) {
    const draft = Repos.createRelease({ ...here, ...said, draft: true });
    const { id, upload_url: address } = yield* ask(`make the release ${said.name}`, draft);
    // One after another: GitHub refuses several large ones at once.
    yield* Effect.forEach(files, (file) => uploadTo(id, address, file), { discard: true });
    return id;
  });
  const publishDraft = (id: number, isLatest: boolean) =>
    Effect.asVoid(
      ask(
        "show the release",
        Repos.updateRelease({ ...here, release_id: id, draft: false, make_latest: isLatest ? "true" : "false" }),
      ),
    );

  const createRelease = Effect.fn("GitHub.createRelease")(
    (tag: string, notes: string, files: ReadonlyArray<ReleaseFile>, isLatest: boolean) =>
      Effect.flatMap(draftRelease({ tag_name: tag, name: tag, body: notes, prerelease: false }, files), (draft) =>
        publishDraft(draft, isLatest),
      ),
  );

  const releases = ask(
    "list the releases",
    Repos.listReleases.items({ ...here, per_page: 100 }).pipe(Stream.runCollect),
  );
  const nightlies = Effect.map(releases, (all) => publishedNightlies(all).map(({ tag_name }) => tag_name));

  // A cancelled upload leaves a draft that GitHub does not return by tag.
  const deletePrereleaseDrafts = Effect.fnUntraced(function* (tag: string, title?: string) {
    for (const release of yield* releases) {
      if (
        release.draft &&
        release.prerelease &&
        release.tag_name === tag &&
        (title === undefined || release.name === title)
      ) {
        yield* ask(`delete the unfinished draft of ${tag}`, Repos.deleteRelease({ ...here, release_id: release.id }));
      }
    }
  });

  const draftNightly = Effect.fnUntraced(function* (
    tag: string,
    commit: string,
    notes: string,
    files: ReadonlyArray<ReleaseFile>,
  ) {
    yield* deletePrereleaseDrafts(tag);
    return yield* draftRelease(
      { tag_name: tag, target_commitish: commit, name: `Nightly ${tag}`, body: notes, prerelease: true },
      files,
    );
  });
  const publishNightly = Effect.fn("GitHub.publishNightly")((id: number) => publishDraft(id, false));

  const releaseDigests = Effect.fn("GitHub.releaseDigests")((owner: string, repo: string, tag: string) =>
    ask(`read ${owner}/${repo} ${tag}`, Repos.getReleaseByTag({ owner, repo, tag })).pipe(
      Effect.map(({ assets }) => {
        const digests = new Map<string, string>();
        for (const { name, digest } of assets) {
          if (digest) {
            digests.set(name, digest);
          }
        }
        return digests;
      }),
    ),
  );

  const shownRelease = (tag: string) =>
    ask(
      `look for the release ${tag}`,
      Effect.catchTag(Repos.getReleaseByTag({ ...here, tag }), "NotFound", () => Effect.undefined),
    );
  const filesOf = (release: number) =>
    ask(
      `list the files of release ${release}`,
      Repos.listReleaseAssets.items({ ...here, release_id: release, per_page: 100 }).pipe(Stream.runCollect),
    );
  const deleteFile = ({ id, name }: { readonly id: number; readonly name: string }) =>
    Effect.asVoid(ask(`delete the file ${name}`, Repos.deleteReleaseAsset({ ...here, asset_id: id })));
  /** Answers whether GitHub let it. */
  const moveTag = Effect.fnUntraced(function* (tag: string, commit: string) {
    const isThere = yield* hasTag(tag);
    const moved = isThere
      ? Git.updateRef({ ...here, ref: `tags/${tag}`, sha: commit, force: true })
      : newTag(tag, commit);
    return yield* ask(
      `${isThere ? "move" : "make"} the tag ${tag}`,
      moved.pipe(
        Effect.as(true),
        // A workflow could write the release until here. GitHub lets it tag no commit with other workflows than the
        // default branch has, and no permission changes that. The newer commit has a run of its own.
        Effect.catchTag("Forbidden", () =>
          Effect.logWarning(`The workflows have changed since ${commit}, so it gets no release. A newer one does`).pipe(
            Effect.as(false),
          ),
        ),
      ),
    );
  });

  const renewPrerelease = Effect.fnUntraced(function* ({ tag, files, owns, notes, moved }: Renewal) {
    const shown = yield* shownRelease(tag);
    if (shown === undefined) {
      if (moved !== undefined && !(yield* moveTag(tag, moved.commit))) {
        return false;
      }
      const said = { tag_name: tag, name: moved?.title ?? tag, body: notes(""), prerelease: true };
      yield* publishDraft(yield* draftRelease(said, files), false);
      return true;
    }
    const { id, upload_url: address, body } = shown;
    const isNew = ({ name }: { readonly name: string }) => name.endsWith(NEW) && owns(name.slice(0, -NEW.length));
    const dropNew = Effect.flatMap(filesOf(id), (all) =>
      Effect.forEach(all.filter(isNew), deleteFile, { discard: true }),
    );
    // What a run that was broken off has left.
    yield* dropNew;
    yield* Effect.forEach(files, ({ name, bytes }) => uploadTo(id, address, { name: `${name}${NEW}`, bytes }), {
      discard: true,
    });
    if (moved !== undefined && !(yield* moveTag(tag, moved.commit))) {
      yield* dropNew;
      return false;
    }
    const there = yield* filesOf(id);
    const uploaded = there.filter(isNew).map((file) => {
      const name = file.name.slice(0, -NEW.length);
      return { id: file.id, name, old: there.filter((one) => one.name === name) };
    });
    yield* Effect.forEach(
      // Those that take no other's place first: what leads to them, such as `bundle.json`, has had the same name before.
      uploaded.toSorted((one, other) => one.old.length - other.old.length),
      Effect.fnUntraced(function* ({ id: asset, name, old }) {
        yield* Effect.forEach(old, deleteFile, { discard: true });
        yield* ask(`name the file ${name}`, Repos.updateReleaseAsset({ ...here, asset_id: asset, name }));
      }),
      { discard: true },
    );
    const names = new Set(files.map(({ name }) => name));
    yield* Effect.forEach(
      there.filter(({ name }) => owns(name) && !names.has(name) && !name.endsWith(NEW)),
      deleteFile,
      { discard: true },
    );
    // With the tag: GitHub takes it from a draft where it is not said again.
    const said = { tag_name: tag, body: notes(body ?? ""), ...(moved === undefined ? {} : { name: moved.title }) };
    yield* ask("say what is in the release", Repos.updateRelease({ ...here, release_id: id, ...said }));
    return true;
  });

  const titleOf = Effect.fn("GitHub.titleOf")((tag: string) =>
    Effect.map(shownRelease(tag), (shown) => shown?.name ?? undefined),
  );

  const advancePrerelease = Effect.fnUntraced(function* ({ tag, commit, title, notes, files, stale }: Advance) {
    const said = { tag_name: tag, name: title, body: notes };
    const shown = yield* shownRelease(tag);
    if (shown === undefined) {
      yield* deletePrereleaseDrafts(tag);
      const draft = yield* draftRelease({ ...said, target_commitish: commit, prerelease: true }, files);
      yield* publishDraft(draft, false);
      return;
    }
    const { id, upload_url: address } = shown;
    const before = yield* filesOf(id);
    yield* Effect.forEach(
      files,
      Effect.fnUntraced(function* (file) {
        const same = before.filter(({ name }) => name === file.name);
        if (same.some(({ digest }) => digest === `sha256:${file.sha256}`)) {
          return;
        }
        // Of a run that did not get as far as the title.
        yield* Effect.forEach(same, deleteFile, { discard: true });
        yield* uploadTo(id, address, file);
      }),
      { discard: true },
    );
    yield* ask(`call the release ${title}`, Repos.updateRelease({ ...here, release_id: id, ...said }));
    const there = (yield* filesOf(id)).toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const old = new Set(stale(there.map(({ name }) => name)));
    yield* Effect.forEach(
      there.filter(({ name }) => old.has(name)),
      deleteFile,
      { discard: true },
    );
  });

  const deleteRelease = Effect.fnUntraced(function* (tag: string) {
    const shown = yield* shownRelease(tag);
    if (shown !== undefined) {
      yield* ask(`delete the release ${tag}`, Repos.deleteRelease({ ...here, release_id: shown.id }));
    }
    if (yield* hasTag(tag)) {
      yield* ask(`delete the tag ${tag}`, Git.deleteRef({ ...here, ref: `tags/${tag}` }));
    }
  });

  const markedComment = (pull: number, mark: string) =>
    ask(
      `list the comments of #${pull}`,
      Issues.listComments.items({ ...here, issue_number: pull, per_page: 100 }).pipe(
        Stream.filter(({ body }) => body?.startsWith(mark) === true),
        Stream.runHead,
      ),
    );
  const renewComment = Effect.fnUntraced(function* (pull: number, mark: string, text: string) {
    const body = `${mark}\n${text}`;
    yield* Option.match(yield* markedComment(pull, mark), {
      onNone: () => ask(`comment on #${pull}`, Issues.createComment({ ...here, issue_number: pull, body })),
      onSome: ({ id }) => ask(`change the comment ${id}`, Issues.updateComment({ ...here, comment_id: id, body })),
    });
  });
  const deleteComment = Effect.fnUntraced(function* (pull: number, mark: string) {
    yield* Option.match(yield* markedComment(pull, mark), {
      onNone: () => Effect.void,
      onSome: ({ id }) => ask(`delete the comment ${id}`, Issues.deleteComment({ ...here, comment_id: id })),
    });
  });

  const hasPassedCheck = Effect.fn("GitHub.hasPassedCheck")((commit: string, name: string) =>
    ask(
      `list the check runs for ${commit}`,
      Checks.listForRef.items({ ...here, ref: commit, check_name: name, per_page: 100 }).pipe(
        Stream.filter(
          ({ name: checkName, status, conclusion }) =>
            checkName === name && status === "completed" && conclusion === "success",
        ),
        Stream.runHead,
      ),
    ).pipe(Effect.map(Option.isSome)),
  );

  return GitHub.of({
    packageVersions,
    deletePackageVersion,
    hasTag,
    createTag,
    releaseDigests,
    createRelease,
    nightlies,
    draftNightly,
    publishNightly,
    renewPrerelease,
    titleOf,
    advancePrerelease,
    deletePrereleaseDrafts,
    deleteRelease,
    renewComment,
    deleteComment,
    hasPassedCheck,
  });
});

export const layer = Layer.effect(GitHub, make());
