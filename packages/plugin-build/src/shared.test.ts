import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { AT_ONCE } from "./shared.ts";

const decodeExports = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) })),
);
/** What a module cannot do without: neither types, nor what it loads later. */
const NEEDS = /^(?:import|export)\s(?!type\b)(?:[^;]*?\sfrom\s)?"([^"]+)"/gm;
/** It draws changes, and is large. Few come to a page for that. */
const HEAVY = "@pierre/diffs/react";

it.effect("has nothing in the first files of the app that draws changes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const packages = yield* path.fromFileUrl(new URL("../..", import.meta.url));
    const folderOf = (name: string) => path.join(packages, name);
    const known = new Map<string, Readonly<Record<string, unknown>>>();
    for (const name of ["client", "domain", "plugin", "ui", "utils"]) {
      const { exports } = yield* decodeExports(yield* fs.readFileString(path.join(folderOf(name), "package.json")));
      known.set(name, exports);
    }
    /** The file of a module of Loft; nothing for one of others. */
    const fileOf = (id: string, from: string): string | undefined => {
      const [, name = "", module = ""] = /^@loft\/([^/]+)\/(.+)$/.exec(id) ?? [];
      const own = known.get(name)?.[`./${module}`];
      return typeof own === "string"
        ? path.join(folderOf(name), own)
        : id.startsWith("#/")
          ? path.join(folderOf(path.relative(packages, from).split(path.sep)[0] ?? ""), "src", id.slice(2))
          : id.startsWith(".")
            ? path.join(path.dirname(from), id)
            : undefined;
    };
    const ways = new Map<string, string>();
    const heavy: Array<string> = [];
    for (const id of AT_ONCE) {
      const file = fileOf(id, packages);
      if (file !== undefined) {
        ways.set(file, id);
      }
    }
    for (const [file, way] of ways) {
      if (!/\.tsx?$/.test(file)) {
        continue;
      }
      for (const [, id = ""] of (yield* fs.readFileString(file)).matchAll(NEEDS)) {
        const needed = fileOf(id, file);
        if (id === HEAVY) {
          heavy.push(way);
        } else if (needed !== undefined && !ways.has(needed)) {
          ways.set(needed, `${way} > ${path.basename(needed)}`);
        }
      }
    }
    expect([...ways.values()]).toContain("@loft/plugin/kit/CredentialField");
    expect(heavy).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
