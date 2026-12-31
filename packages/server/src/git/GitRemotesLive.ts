import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeBareRepositories, MAX_PACK, MAX_SAID, MEGABYTE } from "./bareRepository.ts";
import type { BareRepository } from "./bareRepository.ts";
import { RepositoryFailed } from "./error.ts";
import { translations } from "./gitFailures.ts";
import { blobsIn, entriesIn, lines, mainIn, pointed, refsIn, sizesIn } from "./gitListings.ts";
import { GitRemotes } from "./GitRemotes.ts";
import type { CommitTree, Remote } from "./GitRemotes.ts";

// The `git` program reads repositories. An archive has another address at each host and none over ssh, and a library
// would have to be trusted with proxies, certificates, ssh and partial fetches, all of which `git` does.
//
// Nothing of a repository runs or is unpacked: it goes into an empty bare repository, without its history, and what is
// needed is read out of it by its hash. Without a checkout there are no filters, links or hooks, and submodules are never
// asked for. A server that can (GitHub, GitLab) sends only the names first and then the files that are read; of another
// one comes the whole commit.

/** Names of a few hundred thousand files; a repository can claim to have any number of them in a few bytes. */
const MAX_LISTING = 50 * MEGABYTE;

/** Names of a hundred thousand branches and tags. */
const MAX_REFS = 10 * MEGABYTE;
const BRANCHES = "refs/heads/";
const TAGS = "refs/tags/";

const decoder = new TextDecoder();

const FETCH = ["fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules"];

export const makeGitRemotes = Effect.fn("makeGitRemotes")(function* () {
  const open = yield* makeBareRepositories;

  /** The commit a branch or a tag is at now, with the full name to fetch it by. */
  const find = Effect.fnUntraced(function* ({ git, output }: BareRepository, { url, ref }: Remote) {
    // As `git clone --branch` does it: a branch goes before a tag of the same name.
    const names = ref === null ? ["HEAD"] : [`${BRANCHES}${ref}`, `${TAGS}${ref}`];
    const refs = refsIn(
      yield* git(["ls-remote", "--quiet", "--", url, ...names, ...names.map(pointed)]).pipe(
        output(MEGABYTE),
        Effect.timeout("45 seconds"),
      ),
    );
    const name = names.find((one) => refs.has(one));
    const commit = name === undefined ? undefined : (refs.get(pointed(name)) ?? refs.get(name));
    return name === undefined || commit === undefined
      ? yield* new RepositoryFailed({ url, reason: "NoRef", detail: ref })
      : { name, commit };
  });

  return GitRemotes.of({
    refs: Effect.fn("GitRemotes.refs")(
      function* (remote: Omit<Remote, "ref">) {
        const { git, output } = yield* open(remote);
        const listing = yield* git([
          "ls-remote",
          "--quiet",
          "--symref",
          "--",
          remote.url,
          "HEAD",
          `${BRANCHES}*`,
          `${TAGS}*`,
        ]).pipe(output(MAX_REFS), Effect.timeout("45 seconds"));
        const names = [...refsIn(listing).keys()].filter((name) => !name.endsWith(pointed("")));
        const under = (start: string) =>
          names.flatMap((name) => (name.startsWith(start) ? [name.slice(start.length)] : []));
        const main = mainIn(listing);
        return {
          main: main?.startsWith(BRANCHES) === true ? main.slice(BRANCHES.length) : null,
          branches: under(BRANCHES),
          tags: under(TAGS),
        };
      },
      Effect.scoped,
      (effect, { url }) => Effect.catchTags(effect, translations(url)),
    ),

    latest: Effect.fn("GitRemotes.latest")(
      function* (remote: Remote) {
        const { commit } = yield* find(yield* open(remote), remote);
        return commit;
      },
      Effect.scoped,
      (effect, { url }) => Effect.catchTags(effect, translations(url)),
    ),

    tree: Effect.fn("GitRemotes.tree")(
      function* (remote: Remote) {
        const { url } = remote;
        const opened = yield* open(remote);
        const { git, output } = opened;

        const { name } = yield* find(opened, remote);
        yield* git([...FETCH, "--filter=blob:none", "--", url, name]).pipe(
          output(MAX_SAID),
          Effect.timeout("3 minutes"),
        );
        const fetched = yield* git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).pipe(
          output(MAX_SAID),
          Effect.timeout("10 seconds"),
        );
        const commit = decoder.decode(fetched).trim();
        const listing = yield* git(["ls-tree", "-r", "-z", "--full-tree", commit]).pipe(
          output(MAX_LISTING),
          Effect.timeout("1 minute"),
        );

        const sizesOf = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
          return sizesIn(
            yield* git(["cat-file", "--batch-check"], lines(ids)).pipe(output(MAX_LISTING), Effect.timeout("1 minute")),
          );
        });

        const tree: CommitTree = {
          commit,
          entries: entriesIn(listing),
          measure: Effect.fnUntraced(
            function* (ids) {
              const here = yield* sizesOf(ids);
              const missing = ids.filter((id) => !here.has(id));
              if (missing.length === 0) {
                return here;
              }
              yield* git([...FETCH, "--no-write-fetch-head", "--stdin", "--", url], lines(missing)).pipe(
                output(MAX_SAID),
                Effect.timeout("3 minutes"),
              );
              return yield* sizesOf(ids);
            },
            Effect.catchTags(translations(url)),
          ),
          read: Effect.fnUntraced(
            function* (ids) {
              return blobsIn(
                yield* git(["cat-file", "--batch"], lines(ids)).pipe(output(MAX_PACK), Effect.timeout("1 minute")),
              );
            },
            Effect.catchTags(translations(url)),
          ),
        };
        return tree;
      },
      (effect, { url }) => Effect.catchTags(effect, translations(url)),
    ),
  });
});

export const GitRemotesLive = Layer.effect(GitRemotes, makeGitRemotes());
