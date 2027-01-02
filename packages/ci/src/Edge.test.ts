import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Edge from "./Edge.ts";
import * as GitHub from "./GitHub.ts";

it.effect("builds the newest commit that has passed, and none that is published or still waits", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const git = (...args: Array<string>) =>
      Effect.map(
        spawner.string(
          ChildProcess.make("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd }),
        ),
        (text) => text.trim(),
      );
    const commit = Effect.fnUntraced(function* (title: string) {
      yield* git("commit", "--allow-empty", "-m", title);
      return yield* git("rev-parse", "HEAD");
    });
    yield* git("init", "-b", "master");
    const [one, two, three, red] = [
      yield* commit("one"),
      yield* commit("two"),
      yield* commit("three"),
      yield* commit("red"),
    ];

    const planned = Effect.fnUntraced(function* (shown: string | undefined, passed: ReadonlyArray<string>) {
      const output = `${yield* fs.makeTempDirectoryScoped()}/output`;
      yield* Edge.plan(cwd).pipe(
        Effect.provide([
          Layer.mock(GitHub.GitHub, {
            titleOf: () => Effect.succeed(shown && `0.1.0-edge.20270102.${shown.slice(0, 7)}`),
            hasPassedCheck: (sha) => Effect.succeed(passed.includes(sha)),
          }),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_OUTPUT: output })),
        ]),
      );
      return (yield* fs.readFileString(output)).trim();
    });
    expect(yield* planned(undefined, [one])).toBe(`commit=${one}`);
    // Two was merged right before three, and its checks have ended last.
    expect(yield* planned(one, [one, two, three])).toBe(`commit=${three}`);
    expect(yield* planned(three, [one, two, three])).toBe("commit=");
    expect(yield* planned(red, [one, two, three])).toBe("commit=");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const build = (day: number) => {
  const version = `0.1.0-edge.2027010${day}.c0ffee${day}`;
  return [`loft-update-${version}.zip`, `bundle-${version}.json`, `bundle-${version}.json.sig`];
};
const program = (name: string, of: string) => `loft-support-link-${name}-${of.repeat(16)}.gz`;

it("keeps the files of the newest builds, and a program for as many of its own versions", () => {
  const names = [
    ...build(4),
    ...build(3),
    program("linux-x64", "c"),
    program("linux-x64", "b"),
    ...build(2),
    ...build(1),
    program("linux-arm64", "a"),
    program("linux-x64", "a"),
  ];
  const stale = [...build(2), ...build(1), program("linux-x64", "a")].toSorted();
  expect(Edge.staleOf(names, new Set(build(4)), 2).toSorted()).toEqual(stale);
  // The newest build has the program of an old one again.
  expect(Edge.staleOf(names, new Set([program("linux-x64", "a")]), 2).toSorted()).toEqual(
    [...build(2), ...build(1)].toSorted(),
  );
});
