import { expect, it } from "vite-plus/test";

import * as LibraryFile from "./LibraryFile.ts";

it("calls a file of a library by the library and the file", () => {
  const store = "/loft/node_modules/.pnpm";
  expect(LibraryFile.nameOf(`${store}/effect@4.2.2/node_modules/effect/dist/rpc/RpcClient.js`)).toBe(
    "effect/rpc/RpcClient",
  );
  expect(LibraryFile.nameOf(`${store}/@pierre+diffs@1.0.0/node_modules/@pierre/diffs/dist/index.mjs`)).toBe(
    "@pierre/diffs/index",
  );
  expect(LibraryFile.nameOf("/loft/packages/server/src/main.ts")).toBeUndefined();
});
