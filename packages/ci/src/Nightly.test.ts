import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as GitHub from "./GitHub.ts";
import * as Nightly from "./Nightly.ts";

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

it("says of each part which version it is, and keeps what is said of the other", () => {
  const first = Nightly.notesWith("server", "two.")("Built from c0ffee. The next push to master takes its place.");
  expect(first).toBe("The server and Claude Agent: two.");
  const both = Nightly.notesWith("files", "one.")(first);
  expect(both).toBe("The server and Claude Agent: two.\nThe desktop app, the single files and the documentation: one.");
  expect(Nightly.notesWith("server", "three.")(both)).toBe(both.replace("two", "three"));
});
