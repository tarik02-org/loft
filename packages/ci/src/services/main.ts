import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { listed, OLDER, without } from "./Older.ts";
import { convertMakers, convertMembers } from "./convert.ts";
import { spansIn } from "./handing.ts";
import { isForTests } from "./source.ts";
import type { Left } from "./source.ts";

// Writes services as `loft/makers-by-fn` and `loft/services-by-name` want them: in the files that it is given, or in all
// that are in packages/lint/src/older.ts. With `--older` before the files, in both.

const ROOT = new URL("../../../..", import.meta.url).pathname;
const SOURCES = ["{packages,plugins}/*/{build,pages,scripts,src,test,worker}/**/*.{ts,tsx}"];

Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const older = yield* fs.readFileString(`${ROOT}${OLDER}`);
  const given = process.argv.slice(2).filter((file) => file !== "--older");
  const isAll = given.length === 0 || process.argv.includes("--older");
  const files = [...new Set([...given, ...(isAll ? listed(older) : [])])].map((file) => `${ROOT}${file}`);

  const configs = yield* fs.glob(["{packages,plugins}/**/tsconfig.json", "!**/{dist,node_modules}/**"], { root: ROOT });
  const paths = yield* fs.glob(SOURCES, { root: ROOT });
  const all = yield* Effect.forEach(
    paths,
    (path) => Effect.map(fs.readFileString(`${ROOT}${path}`), (text) => [`${ROOT}${path}`, text] as const),
    { concurrency: 32 },
  );

  const projects = configs.map((config) => `${ROOT}${config}`);
  const makers = yield* convertMakers(projects, files, new Map(all), new Map());
  const { texts, left } = yield* convertMembers(
    projects,
    files.filter((file) => !isForTests(file)),
    makers.texts,
    spansIn(all),
  );
  yield* Effect.forEach(texts, ([file, text]) => fs.writeFileString(file, text), { concurrency: 16, discard: true });

  const open = [...makers.left, ...left];
  const doneBut = (some: ReadonlyArray<Left>) =>
    files.filter((file) => some.every((one) => one.file !== file)).map((file) => file.slice(ROOT.length));
  yield* fs.writeFileString(`${ROOT}${OLDER}`, without(older, doneBut(makers.left), doneBut(left)));
  yield* spawner.string(
    ChildProcess.make("pnpm", ["vp", "fmt", `${ROOT}${OLDER}`, ...texts.keys()], { cwd: ROOT, stderr: "inherit" }),
  );

  yield* Console.log(`${texts.size} files changed. ${open.length} places are left for you:`);
  yield* Effect.forEach(open, ({ file, what, why }) => Console.log(`${file.slice(ROOT.length)}: ${what}. ${why}`), {
    discard: true,
  });
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
