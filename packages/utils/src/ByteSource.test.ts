import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import * as ByteSource from "./ByteSource.ts";

const chunksOf = (sizes: ReadonlyArray<number>) => {
  let next = 0;
  return sizes.map((size) => Uint8Array.from({ length: size }, () => next++));
};

it.live.each([
  { came: [2, 2, 2], size: 4, parts: [4, 2] },
  { came: [9], size: 4, parts: [4, 4, 1] },
  { came: [1, 1, 1, 1], size: 4, parts: [4] },
  { came: [3, 0, 5], size: 4, parts: [4, 4] },
  { came: [], size: 4, parts: [] },
])("cuts $came into parts of $size: $parts", ({ came, size, parts }) =>
  Effect.gen(function* () {
    const chunks = chunksOf(came);
    const cut = yield* Stream.runCollect(ByteSource.inParts(Stream.fromIterable(chunks), size));
    expect(cut.map(({ length }) => length)).toEqual(parts);
    expect(Bytes.concat(cut)).toEqual(Bytes.concat(chunks));
  }),
);

it.live("reads a piece, and all", () =>
  Effect.gen(function* () {
    const source = ByteSource.fromBytes(Uint8Array.of(1, 2, 3, 4));
    const read = Effect.all([Stream.mkUint8Array(source.read(1, 2)), Stream.mkUint8Array(ByteSource.content(source))]);
    expect(yield* read).toEqual([Uint8Array.of(2, 3), Uint8Array.of(1, 2, 3, 4)]);
  }),
);
