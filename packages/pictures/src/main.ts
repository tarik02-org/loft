import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeBrowser } from "./adapters/NodeBrowser.ts";
import { SHOTS } from "./shots.ts";
import { tellStory } from "./stage/loft.ts";
import { draw, frameShots, takeShot } from "./take.ts";

// Takes all pictures of the README anew, into `docs/images`: `packages/pictures/README.md`.

Effect.gen(function* () {
  const [fs, path] = [yield* FileSystem.FileSystem, yield* Path.Path];
  const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
  const [out, folder] = [yield* here("../../../docs/images"), yield* here("../dist/shots")];
  yield* fs.makeDirectory(out, { recursive: true });
  yield* fs.makeDirectory(folder, { recursive: true });

  const browser = yield* makeBrowser();
  const told = yield* tellStory(yield* draw(browser, new URL("stage/made/shuttles.html", import.meta.url).href));
  yield* Effect.forEach(SHOTS, (shot) => takeShot({ browser, folder, told }, shot), { discard: true });

  const frames = new URL("frames/frames.html", import.meta.url).href;
  const { href: shots } = yield* path.toFileUrl(folder);
  yield* frameShots({ browser, frames, shots, out });
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);
