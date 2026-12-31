import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Binaries from "./Binaries.ts";
import * as Repository from "./Repository.ts";

/** The arguments of `docker` with which the images with these digests become one, for each kind of machine its own. */
export const joining = (image: string, digests: ReadonlyArray<string>, tags: ReadonlyArray<string>) => [
  "buildx",
  "imagetools",
  "create",
  ...tags.map((tag) => `--tag=${image}:${tag}`),
  ...digests.map((digest) => `${image}@sha256:${digest}`),
];

/** Makes one image of those that `server.yml` has pushed. The folder has a file for each, called by its digest. */
export const join = Effect.fn("Image.join")(function* (folder: string, tags: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const image = `ghcr.io/${Repository.imageName(yield* Repository.config)}`;
  const args = joining(image, (yield* fs.readDirectory(folder)).toSorted(), tags);
  const exitCode = yield* spawner.exitCode(ChildProcess.make("docker", args, { stdout: "inherit", stderr: "inherit" }));
  return exitCode === 0 ? undefined : yield* new Binaries.ProgramFailed({ program: "docker", exitCode });
});
