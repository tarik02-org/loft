import { EnvironmentId } from "@loft/domain/Environment";
import { HarnessKindId } from "@loft/domain/Harness";
import { ModelId } from "@loft/domain/Model";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { checkVersion, sh, workDirectoryOf } from "./HarnessHome.ts";
import { accountLimitReached, makeHarnessPlaces, serviceRefused, signInRefused } from "./HarnessSessions.ts";
import { Harnesses } from "./Harnesses.ts";
import type { PlacedHarness } from "./Harnesses.ts";

const KIND = HarnessKindId.make("sample");
const ENV = {
  id: EnvironmentId.make("env-1"),
  name: "boat",
  target: { _tag: "Local" as const },
  zones: { _tag: "All" as const, except: [] },
};

const placed = (over: Partial<PlacedHarness> = {}): PlacedHarness => ({
  name: "boat-sample",
  kind: KIND,
  environment: ENV,
  folder: "/srv/sample",
  program: null,
  models: [],
  ...over,
});

it("parses versions and reports missing or older builds", () => {
  expect(checkVersion({ text: "sample 2.3.1\n", troubles: "", exitCode: 0 }, "2.0.0")).toBe("2.3.1");
  expect(checkVersion({ text: "sample 1.9.0\n", troubles: "", exitCode: 0 }, "2.0.0")).toEqual({
    _tag: "TooOld",
    version: "1.9.0",
    least: "2.0.0",
  });
  expect(checkVersion({ text: "", troubles: "missing library", exitCode: 127 }, "2.0.0")).toEqual({
    _tag: "Failed",
    detail: "missing library",
  });
  expect(checkVersion({ text: "", troubles: "", exitCode: 2 }, "2.0.0")).toEqual({
    _tag: "Failed",
    detail: "It ended with 2.",
  });
});

it("builds shell invocations and session work directories", () => {
  expect(sh("echo $1", "hi")).toEqual(["sh", "-c", "echo $1", "sh", "hi"]);
  expect(workDirectoryOf("/srv/sample", "s-1")).toBe("/srv/sample/work/s-1");
});

it("formats harness failures", () => {
  expect(signInRefused("Google", "Antigravity", "boat")).toEqual({
    reason:
      "Google does not accept the sign-in of Antigravity on boat. How to sign in is in Settings, under Providers.",
    isUnable: true,
  });
  expect(accountLimitReached("slow down", 5000)).toEqual({
    reason: "The limit of the account is reached: slow down",
    isUnable: true,
    limit: { resetsAt: 5000 },
  });
  expect(accountLimitReached("slow down")).toEqual({
    reason: "The limit of the account is reached: slow down",
    isUnable: true,
  });
  expect(serviceRefused("bad input", "The service refused", false)).toEqual({
    reason: "The service refused: bad input",
  });
  expect(serviceRefused("out of usage", "The service refused", false)).toEqual({
    reason: expect.stringContaining("has no usage left"),
    isUnable: true,
  });
});

it.effect("looks up placed harnesses and fails cleanly when absent or detached", () =>
  Effect.gen(function* () {
    const places = yield* makeHarnessPlaces(KIND);
    expect(yield* places.keeperOf(ModelId.make("boat-sample/fast"))).toBe("boat-sample");
    expect(yield* places.keeperOf(ModelId.make("other/fast"))).toBeUndefined();
    expect(yield* places.placed("boat-sample")).toMatchObject({ environment: ENV, folder: "/srv/sample" });

    const detached = yield* Effect.flip(places.placed("gone-sample"));
    expect(detached._tag).toBe("Unreached");
    expect(detached.reason).toBe("The server of gone-sample no longer exists.");

    const missing = yield* Effect.flip(places.placed("nope"));
    expect(missing._tag).toBe("Unreached");
    expect(missing.reason).toBe("The server of nope no longer exists.");
  }).pipe(
    Effect.provide(
      Layer.mock(Harnesses, {
        there: Effect.succeed([
          placed(),
          placed({ name: "gone-sample", environment: null }),
          placed({ name: "other", kind: HarnessKindId.make("other-kind") }),
        ]),
      }),
    ),
  ),
);
