import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Dependencies from "./Dependencies.ts";
import * as GitHub from "./GitHub.ts";

const before = "0".repeat(64);
const linux = "1".repeat(64);
const mac = "2".repeat(64);
const source = `const VERSION = "1.2.3";\n"linux-x86_64": "${before}",\n"macos-aarch64": "${before}"`;

it.effect("matches each digest by archive name, including darwin for macOS", () =>
  Effect.gen(function* () {
    const result = yield* Dependencies.updated(Dependencies.microsandbox, source);
    expect(result.source).toContain(`"linux-x86_64": "${linux}"`);
    expect(result.source).toContain(`"macos-aarch64": "${mac}"`);
  }).pipe(
    Effect.provide(
      Layer.mock(GitHub.GitHub, {
        releaseDigests: (_owner, _repo, tag) => {
          expect(tag).toBe("v1.2.3");
          return Effect.succeed(
            new Map([
              ["microsandbox-darwin-aarch64.tar.gz", `sha256:${mac}`],
              ["microsandbox-linux-x86_64.tar.gz", `sha256:${linux}`],
            ]),
          );
        },
      }),
    ),
  ),
);

it.effect("rejects missing or malformed checksums instead of retaining the previous release's hash", () =>
  Effect.gen(function* () {
    for (const digest of ["sha256:bad", `sha512:${linux}`, `sha256:${linux}`]) {
      const github = Layer.mock(GitHub.GitHub, {
        releaseDigests: () => Effect.succeed(new Map([["microsandbox-linux-x86_64.tar.gz", digest]])),
      });
      const failure = yield* Dependencies.updated(Dependencies.microsandbox, source).pipe(
        Effect.provide(github),
        Effect.flip,
      );
      expect(failure.message).toContain(digest === `sha256:${linux}` ? "darwin" : "linux");
    }
  }),
);

it.effect("requires all three exact pins before regenerating the manifest", () =>
  Effect.gen(function* () {
    const pins = ["microsandbox", "microsandbox-protocol", "microsandbox-image"].map((name) => ({
      name,
      req: "=1.2.3",
    }));
    yield* Dependencies.checkPins("1.2.3", pins);
    for (const req of ["^1.2.3", "=1.2.2"]) {
      const failure = yield* Effect.flip(
        Dependencies.checkPins("1.2.3", [...pins.slice(0, 2), { name: "microsandbox-image", req }]),
      );
      expect(failure.message).toContain("microsandbox-image");
    }
  }),
);
