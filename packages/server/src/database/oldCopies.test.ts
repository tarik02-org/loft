import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { dropOldCopies, oldAmong } from "./oldCopies.ts";

const HOUR = 60 * 60 * 1000;
const NOON = Date.UTC(2026, 11, 26, 12);
/** A copy for each, by how many hours ago it was made. */
const madeAgo = (...hours: ReadonlyArray<number>) => hours.map((ago) => ({ name: `${ago}`, at: NOON - ago * HOUR }));

it("keeps the last three copies, however old they are", () => {
  expect(oldAmong(madeAgo(1000, 2000, 3000, 4000), NOON)).toEqual(["4000"]);
  expect(oldAmong(madeAgo(1000, 2000), NOON)).toEqual([]);
});

it("keeps the last one of each day of a week too", () => {
  // Five of today, two of yesterday, one of six days ago and one of eight.
  expect(oldAmong(madeAgo(1, 2, 3, 4, 5, 24, 26, 144, 192), NOON)).toEqual(["4", "5", "26", "192"]);
});

it.live("deletes nothing that is not a copy of its own", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const copies = [70, 71, 72, 73, 74].map((number) => `pglite-00${number}.tar.gz`);
    const others = ["pglite-0070-mine.tar.gz", "pglite-0070.tar.gz.old", "notes.txt"];
    for (const [index, name] of [...copies, ...others].entries()) {
      yield* fs.writeFileString(`${folder}/${name}`, "");
      // Years ago, the later ones later.
      yield* fs.utimes(`${folder}/${name}`, 1e9 + index, 1e9 + index);
    }
    yield* fs.writeFileString(`${folder}/pglite-0074.tar.gz.part`, "");
    yield* dropOldCopies(folder);
    yield* dropOldCopies(`${folder}/nowhere`);
    expect((yield* fs.readDirectory(folder)).toSorted()).toEqual([...copies.slice(2), ...others].toSorted());
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
