import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as GitHub from "./GitHub.ts";
import * as Nightly from "./Nightly.ts";
import * as Registry from "./Registry.ts";

it.effect("is named after the release, the day in UTC and the commit", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-26T23:30:00Z")));
    expect(yield* Nightly.nameFor("0.2.0")).toBe("0.2.0-nightly.20261226.c0ffee1");
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_SHA: "c0ffee1234567890" })))),
);

it.effect("is never below one that is published, whatever their commits are called", () =>
  Effect.gen(function* () {
    const tags = ["nightly", "0.1.0-nightly.20261226.c023f09", "0.0.0-nightly.20261227.8df99d1", "pr-7"];
    const published = Layer.mock(GitHub.GitHub, {
      packageVersions: Effect.succeed([
        { id: 1, name: "sha256:one", created_at: DateTime.makeUnsafe(0), metadata: { container: { tags } } },
      ]),
    });
    const fits = (nightly: string) => Effect.provide(Nightly.isNext(nightly), published);
    yield* fits("0.1.0-nightly.20261226.0123456");
    yield* fits("0.1.0-nightly.20261227.0123456");
    yield* fits("0.10.0-nightly.20261226.0123456");
    expect(yield* Effect.flip(fits("0.0.0-nightly.20261227.ffffff1"))).toMatchObject({
      _tag: "NightlyTooLow",
      before: "0.1.0-nightly.20261226.c023f09",
    });
    expect(yield* Effect.flip(fits("0.1.0-nightly.20261225.ffffff1"))).toMatchObject({ _tag: "NightlyTooLow" });
  }),
);

it("shows the highlights separately from all commits since the last nightly", () => {
  const body = Nightly.notes([
    "c0ffee1 fix(web): keep the draft (#7)",
    "aaaaaaa feat: show the map",
    "bbbbbbb docs: explain it",
  ]);
  const [highlights, full] = body.split("<details><summary>Full changelog</summary>");
  expect(highlights).toContain("### Changes");
  expect(highlights).toContain("show the map");
  expect(highlights).toContain("### Fixes");
  expect(highlights).toContain("keep the draft (#7)");
  expect(highlights).not.toContain("explain it");
  expect(full).toContain("bbbbbbb docs: explain it");
  expect(full).toContain("c0ffee1 fix(web): keep the draft (#7)");
  expect(body).toContain("</details>");
});

it("formats lowercase imperative titles into changes and fixes instead of hiding them in full changelog", () => {
  const body = Nightly.notes([
    "3fba5a1 allow renaming sandboxes and show custom names in row cards (#228)",
    "dafc360 fix windows file tools and keep sandbox programs out of caches (#185)",
    "08fb118 feat(web): make ChangedFiles subtle and clickable (#211)",
    "50c701e chore: remove unused ci commands (#192)",
  ]);
  const [highlights, full] = body.split("<details><summary>Full changelog</summary>");
  expect(highlights).toContain("### Changes");
  expect(highlights).toContain("- allow renaming sandboxes and show custom names in row cards (#228)");
  expect(highlights).toContain("- make ChangedFiles subtle and clickable (#211)");
  expect(highlights).toContain("### Fixes");
  expect(highlights).toContain("- fix windows file tools and keep sandbox programs out of caches (#185)");
  expect(highlights).not.toContain("### Other");
  expect(highlights).not.toContain("remove unused ci commands");
  expect(full).toContain("- 3fba5a1 allow renaming sandboxes and show custom names in row cards (#228)");
  expect(full).toContain("- 50c701e chore: remove unused ci commands (#192)");
});

it("falls back to other highlights when a nightly has only maintenance commits", () => {
  const body = Nightly.notes(["aaaaaaa docs: clarify release notes", "bbbbbbb chore: update lockfile"]);
  const [highlights] = body.split("<details><summary>Full changelog</summary>");
  expect(highlights).toContain("### Other");
  expect(highlights).toContain("- clarify release notes");
  expect(highlights).toContain("- update lockfile");
});

it.effect("prunes the same nights as the images, without touching deployed or deleting in a dry run", () =>
  Effect.gen(function* () {
    const versions = ["aaaaaaa", "bbbbbbb", "ccccccc"].map((sha, id) => ({
      name: `sha256:${sha}`,
      id,
      created_at: DateTime.makeUnsafe(id),
      metadata: { container: { tags: [`0.1.0-nightly.20261226.${sha}`, ...(id === 0 ? ["deployed"] : [])] } },
    }));
    const removed: Array<string | number> = [];
    const remove = (value: string | number) => Effect.sync(() => void removed.push(value));
    const github = Layer.mock(GitHub.GitHub, {
      nightlies: Effect.succeed([
        "v0.1.0-nightly.20261226.ccccccc",
        "v0.1.0-nightly.20261226.bbbbbbb",
        "v0.1.0-nightly.20261226.aaaaaaa",
      ]),
      packageVersions: Effect.succeed(versions),
      deletePackageVersion: remove,
      deleteRelease: remove,
    });
    const registry = Layer.mock(Registry.Registry, { childDigests: () => Effect.succeed([]) });
    const prune = (dryRun: boolean) => Nightly.prune(1, dryRun).pipe(Effect.provide([github, registry]));
    yield* prune(true);
    expect(removed).toEqual([]);
    yield* prune(false);
    expect(removed).toEqual(
      expect.arrayContaining([1, "v0.1.0-nightly.20261226.bbbbbbb", "v0.1.0-nightly.20261226.aaaaaaa"]),
    );
    expect(removed).toHaveLength(3);
  }),
);
it.effect("only builds for commits after the last published nightly, even on an old rerun", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const git = (...args: Array<string>) =>
      spawner.string(
        ChildProcess.make("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd }),
      );
    const tag = "v0.1.0-nightly.20261226.aaaaaaa";
    const changes = (...tags: Array<string>) =>
      Nightly.changes(cwd).pipe(Effect.provide(Layer.mock(GitHub.GitHub, { nightlies: Effect.succeed(tags) })));
    yield* git("init", "-b", "master");
    yield* git("commit", "--allow-empty", "-m", "feat: first");
    expect(yield* changes()).toEqual([expect.stringContaining("feat: first")]);
    yield* git("tag", tag);
    expect(yield* changes(tag)).toEqual([]);
    yield* git("commit", "--allow-empty", "-m", "fix: second");
    expect(yield* changes(tag)).toEqual([expect.stringContaining("fix: second")]);
    yield* git("tag", "newer");
    yield* git("checkout", tag);
    expect(yield* changes("newer", tag)).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("plans checks only when master has new commits without a passed check on the commit", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const git = (...args: Array<string>) =>
      spawner.string(
        ChildProcess.make("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd }),
      );
    yield* git("init", "-b", "master");
    yield* git("commit", "--allow-empty", "-m", "feat: first");
    const tag = "v0.1.0-nightly.20261226.aaaaaaa";
    yield* git("tag", tag);

    const planWith = Effect.fnUntraced(function* (
      tags: ReadonlyArray<string>,
      hasPassedCheck: (commit: string, name: string) => Effect.Effect<boolean, GitHub.GitHubError>,
    ) {
      const output = `${yield* fs.makeTempDirectoryScoped()}/output`;
      yield* Nightly.planIn(cwd).pipe(
        Effect.provide([
          Layer.mock(GitHub.GitHub, { nightlies: Effect.succeed(tags), hasPassedCheck }),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_SHA: "c0ffee1", GITHUB_OUTPUT: output })),
        ]),
      );
      return (yield* fs.readFileString(output)).trim().split("\n");
    });

    const checked: Array<readonly [string, string]> = [];
    expect(
      yield* planWith([tag], (commit, name) =>
        Effect.sync(() => {
          checked.push([commit, name]);
          return true;
        }),
      ),
    ).toEqual(["build=false", "needs_checks=false"]);
    expect(checked).toEqual([]);

    yield* git("commit", "--allow-empty", "-m", "fix: second");

    expect(
      yield* planWith([tag], (commit, name) =>
        Effect.sync(() => {
          checked.push([commit, name]);
          return true;
        }),
      ),
    ).toEqual(["build=true", "needs_checks=false"]);
    expect(checked).toEqual([["c0ffee1", "passed"]]);

    expect(yield* planWith([tag], () => Effect.succeed(false))).toEqual(["build=true", "needs_checks=true"]);

    expect(
      yield* planWith([tag], () =>
        Effect.fail(new GitHub.GitHubError({ request: "list check runs", description: "down", cause: "down" })),
      ),
    ).toEqual(["build=true", "needs_checks=true"]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
