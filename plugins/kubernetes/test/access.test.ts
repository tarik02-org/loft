import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Yaml from "effect/encoding/Yaml";

import { OPERATOR, READER } from "../src/access.ts";

const read = (manifest: string) => Result.getOrThrow(Yaml.parseAll(manifest));

it.effect("has manifests in the guide that come to the same as those in the app", () =>
  Effect.gen(function* () {
    const [fs, path] = [yield* FileSystem.FileSystem, yield* Path.Path];
    const file = yield* path.fromFileUrl(new URL("../../../docs/guide/kubernetes.md", import.meta.url));
    const guide = yield* fs.readFileString(file);
    const manifests = [...guide.matchAll(/```yaml\n([\s\S]*?)```/g)].map(([, manifest = ""]) => read(manifest));
    expect(manifests).toEqual([read(READER), read(OPERATOR)]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
