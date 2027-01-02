import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { CredentialPlaces } from "../src/credentials/CredentialPlaces.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { KnownHostFilesAlone } from "../src/environments/KnownHostFilesLive.ts";
import { GitRemotesLive } from "../src/git/GitRemotesLive.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { explain } from "../src/skills/error.ts";
import { makeRepositories } from "../src/skills/repositories.ts";
import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import { manifest } from "./support/fakes/manifest.ts";

const KEY = CredentialRef.make(`${OWN_STORE}/harbour`);
/** With one credential, which has this in it. */
const looking = (token = "") =>
  GitRemotesLive.pipe(
    Layer.provide([
      Layer.provide(
        KnownHostFilesAlone,
        Layer.effect(
          DataDirectory,
          Effect.flatMap(FileSystem.FileSystem, (fs) =>
            Effect.map(Effect.orDie(fs.makeTempDirectoryScoped()), (path) => ({ path })),
          ),
        ),
      ),
      Layer.mock(CredentialUses, { record: () => Effect.void }),
      Layer.mock(CredentialPlaces, {
        place: () => undefined,
        current: () => Effect.succeed({ _tag: "Secret", value: Redacted.make(token) }),
      }),
    ]),
    Layer.provideMerge(NodeServices.layer),
  );
const at = (url: string, ref: string | null = null) => ({ url, ref, credential: null });

it.live("lists the branches of a repository, which one is the main one, and its tags with the newest first", () =>
  Effect.gen(function* () {
    const repository = yield* makeRepository();
    yield* repository.commit({ "README.md": "tides" });
    for (const name of ["feature/tides", "v2", "Dev"]) {
      yield* repository.git("branch", name);
    }
    for (const name of ["v1.9.0", "v1.10.0", "v0.1.0", "v2"]) {
      yield* repository.git("tag", name);
    }
    // One of its own, which names its commit beside itself.
    yield* repository.git("tag", "--annotate", "--message", "x", "v1.11.0");
    const { url } = yield* serveGit(repository);
    const refs = yield* (yield* makeRepositories()).refs({ url, credential: null });
    expect(refs).toEqual({
      main: "main",
      branches: ["Dev", "feature/tides", "main", "v2"],
      tags: ["v1.11.0", "v1.10.0", "v1.9.0", "v0.1.0"],
    });
  }).pipe(Effect.scoped, Effect.provide(looking())),
);

it.live("says of each folder of a branch how many skills are there, and of those within a skill nothing", () =>
  Effect.gen(function* () {
    const repository = yield* makeRepository();
    yield* repository.commit({
      "skills/office/pdf/SKILL.md": manifest("pdf"),
      "skills/office/pdf/scripts/fill.py": "1",
      "skills/office/docx/skill.md": manifest("docx"),
      "skills/notes/SKILL.md": manifest("notes"),
      "docs/guide.md": "x",
    });
    yield* repository.git("checkout", "--quiet", "-b", "small");
    yield* repository.commit({ "skills/office/docx/skill.md": null, "skills/notes/SKILL.md": null });
    const { url } = yield* serveGit(repository);
    const { folders } = yield* makeRepositories();
    const counted = (ref: string) =>
      Effect.map(folders(at(url, ref)), (all) => all.folders.map(({ path, skills }) => `${path} ${skills}`));
    expect(yield* counted("main")).toEqual([
      " 3",
      "docs 0",
      "skills 3",
      "skills/notes 1",
      "skills/office 2",
      "skills/office/docx 1",
      "skills/office/pdf 1",
    ]);
    expect(yield* counted("small")).toEqual([" 1", "docs 0", "skills 1", "skills/office 1", "skills/office/pdf 1"]);
  }).pipe(Effect.scoped, Effect.provide(looking())),
);

it.live("keeps what it has fetched for whoever looks there next, until something is new", () =>
  Effect.gen(function* () {
    const repository = yield* makeRepository();
    // As large on its way as it is here.
    const large = crypto.getRandomValues(new Uint8Array(60_000));
    yield* repository.commit({ "a/SKILL.md": manifest("a"), "large.bin": large });
    const { url, sent } = yield* serveGit(repository);
    const { folders, tree } = yield* makeRepositories();
    yield* folders(at(url));
    const before = sent();
    const kept = yield* tree(at(url));
    // The host sends all files where it does not know how to send only names, and here it sends none again.
    expect(sent() - before).toBeLessThan(5000);
    expect(kept.entries.map(({ path }) => path)).toEqual(["a/SKILL.md", "large.bin"]);

    const commit = yield* repository.commit({ "b/SKILL.md": manifest("b") });
    expect((yield* tree(at(url))).commit).toBe(commit);
    expect((yield* folders(at(url))).folders.map(({ path }) => path)).toEqual(["", "a", "b"]);
  }).pipe(Effect.scoped, Effect.provide(looking())),
);

it.live("says that a repository needs a credential, or does not take the one that it got, and not what that is", () =>
  Effect.gen(function* () {
    const repository = yield* makeRepository();
    yield* repository.commit({ "a/SKILL.md": manifest("a") });
    const { url } = yield* serveGit(repository, { password: "right" });
    const { refs } = yield* makeRepositories();
    const none = yield* Effect.flip(refs({ url, credential: null }));
    const wrong = yield* Effect.flip(refs({ url, credential: KEY }));
    expect(explain(none)).toBe("The repository is private or does not exist. Choose a credential that can read it.");
    expect(explain(wrong)).toBe("The repository doesn't accept this credential.");
    expect(JSON.stringify([none, wrong])).not.toContain("made-up-wrong");
  }).pipe(Effect.scoped, Effect.provide(looking("made-up-wrong"))),
);
