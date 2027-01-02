import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Antigravity from "./antigravity.ts";

const linux = "1".repeat(128);
const mac = "2".repeat(128);

it.effect("keeps both Linux tools on the same Antigravity build as the plugin", () =>
  Effect.gen(function* () {
    const root = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.2.3-456";
    const mise = '"http:antigravity" = { version = "1.2.2" }';
    const manifest = (name: string, version = "1.2.3") =>
      Effect.succeed({
        version,
        url: `${root}/${name}/cli.tar.gz`,
        sha512: name === "linux-x64" ? linux : mac,
      });
    const next = yield* Antigravity.pins("1.2.3", mise, manifest);
    expect(JSON.parse(next.source)).toMatchObject({
      version: "1.2.3",
      builds: {
        "linux-x64": { url: `${root}/linux-x64/cli.tar.gz`, sha512: linux },
        "darwin-arm64": { url: `${root}/darwin-arm64/cli.tar.gz`, sha512: mac },
      },
    });
    expect(next.mise).toContain('"http:antigravity" = { version = "1.2.3"');
    expect(next.mise).toContain(`${root}/linux-arm64/cli.tar.gz", checksum = "sha512:${mac}`);
    expect(next.mise).toContain(`${root}/linux-x64/cli.tar.gz", checksum = "sha512:${linux}`);
    expect(yield* Antigravity.pins("1.2.3", next.mise, manifest)).toEqual(next);
    yield* Effect.flip(Antigravity.pins("1.2.3", mise, (name) => manifest(name, "1.2.4")));
  }),
);
