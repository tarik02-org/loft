import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as Release from "../src/Release.ts";

const CARGO = `[package]
name = "loft-cli"
version = "0.1.0"
edition = "2024"

[dependencies]
semver = { version = "1" }
`;
const LOCK = `[[package]]
name = "ring"
version = "0.17.0"

[[package]]
name = "loft-cli"
version = "0.1.0"
`;

/** What becomes of Cargo's files where changesets have version 0.2.0. */
const written = Effect.fnUntraced(function* (files: Readonly<Record<string, string>>) {
  const all = new Map(Object.entries({ "crates/cli/package.json": '{ "version": "0.2.0" }', ...files }));
  yield* Release.writeLinkVersion.pipe(
    Effect.provide(
      FileSystem.layerNoop({
        readFileString: (path) => Effect.succeed(all.get(path) ?? ""),
        writeFileString: (path, text) => Effect.sync(() => void all.set(path, text)),
      }),
    ),
  );
  return [all.get("crates/cli/Cargo.toml"), all.get("crates/Cargo.lock")];
});

layer(NodeServices.layer)((it) => {
  it.effect("is written where Cargo has it, and nowhere else", () =>
    Effect.gen(function* () {
      const [cargo, lock] = yield* written({ "crates/cli/Cargo.toml": CARGO, "crates/Cargo.lock": LOCK });
      expect(cargo).toBe(CARGO.replace("0.1.0", "0.2.0"));
      expect(lock).toBe(LOCK.replace("0.1.0", "0.2.0"));
    }),
  );

  it.effect("is the same for Cargo and for changesets", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const read = (name: string) => fs.readFileString(new URL(`../../../crates/${name}`, import.meta.url).pathname);
      const { version } = JSON.parse(yield* read("cli/package.json"));
      expect(yield* read("cli/Cargo.toml")).toContain(`name = "loft-cli"\nversion = "${version}"`);
      expect(yield* read("Cargo.lock")).toContain(`name = "loft-cli"\nversion = "${version}"`);
    }),
  );
});
