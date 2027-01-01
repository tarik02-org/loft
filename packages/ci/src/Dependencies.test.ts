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

it.effect("keeps both Linux tools on the same Antigravity build as the plugin", () =>
  Effect.gen(function* () {
    const root = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.2.3-456";
    const plugin =
      'const VERSION = "1.2.3";\nconst RELEASE = UrlPath.make`https://storage.googleapis.com/antigravity-public/antigravity-cli/${VERSION}-123`;\n' +
      ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]
        .map((name) => `"${name}": ["${name}/cli.tar.gz", "${before.repeat(2)}",]`)
        .join(",\n");
    const mise = '"http:antigravity" = { version = "1.2.2" }';
    const manifest = (name: string, version = "1.2.3") =>
      Effect.succeed({
        version,
        url: `${root}/${name}/cli.tar.gz`,
        sha512: (name === "linux-x64" ? linux : mac).repeat(2),
      });
    const next = yield* Dependencies.antigravityPins(plugin, mise, manifest);
    expect(next.source).toContain("${VERSION}-456");
    expect(next.source).toContain(`"linux-x64/cli.tar.gz", "${linux.repeat(2)}"`);
    expect(next.source).toContain(`"darwin-arm64/cli.tar.gz", "${mac.repeat(2)}"`);
    expect(next.mise).toContain('"http:antigravity" = { version = "1.2.3"');
    expect(next.mise).toContain(`${root}/linux-arm64/cli.tar.gz", checksum = "sha512:${mac.repeat(2)}`);
    expect(next.mise).toContain(`${root}/linux-x64/cli.tar.gz", checksum = "sha512:${linux.repeat(2)}`);
    expect(yield* Dependencies.antigravityPins(next.source, next.mise, manifest)).toEqual(next);
    yield* Effect.flip(Dependencies.antigravityPins(plugin, mise, (name) => manifest(name, "1.2.4")));
  }),
);
