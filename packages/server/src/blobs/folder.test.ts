import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { folderStore } from "./folder.ts";

it.live("is done with a file once whoever gave it up knows, so that what is removed then stays away", () =>
  Effect.gen(function* () {
    const { there, left } = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const store = folderStore(fs, yield* fs.makeTempDirectoryScoped());
      const putting = yield* Effect.forkChild(store.put("files/ab/one", new Uint8Array(8_000_000)), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(putting);
      const found = yield* store.list("files/");
      yield* store.remove("files/ab/one");
      return { there: found, left: yield* store.list("files/") };
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
    expect(there).toEqual(["files/ab/one"]);
    expect(left).toEqual([]);
  }),
);

it.live("takes the same file from two servers at once, and leaves nothing of one that stopped while it wrote", () =>
  Effect.gen(function* () {
    const { sizes, left } = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const [one, other] = [folderStore(fs, root), folderStore(fs, root)];
      const bytes = new Uint8Array(8_000_000);
      const put = Effect.all([one.put("files/ab/one-1", bytes), other.put("files/ab/one-1", bytes)], {
        concurrency: "unbounded",
      });
      const found = yield* Effect.repeat(
        Effect.andThen(
          put,
          Effect.map(one.get("files/ab/one-1"), ({ length }) => length),
        ),
        { times: 5 },
      );
      yield* one.put("files/ab/one-10", bytes);
      yield* fs.writeFile(`${root}/files/ab/one-1.7.new`, bytes);
      yield* one.remove("files/ab/one-1");
      return { sizes: found, left: yield* one.list("files/") };
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
    expect(sizes).toBe(8_000_000);
    expect(left).toEqual(["files/ab/one-10"]);
  }),
);
