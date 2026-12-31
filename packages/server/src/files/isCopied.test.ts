import type { CopyRule } from "@loft/domain/FileSettings";
import { expect, it } from "vite-plus/test";

import { isCopied } from "./isCopied.ts";

const MB = 1024 * 1024;

it.each<readonly [CopyRule, string, number, boolean]>([
  ["bySize", "text/plain", 10 * MB, true],
  ["bySize", "text/plain", 10 * MB + 1, false],
  // The conversation needs its pictures, as long as models would take them.
  ["bySize", "image/png", 50 * MB, true],
  ["bySize", "image/png", 50 * MB + 1, false],
  ["always", "text/plain", 2048 * MB, true],
  // Nothing stores as much.
  ["always", "text/plain", 2048 * MB + 1, false],
  ["never", "text/plain", 1, false],
  ["never", "image/png", 1, false],
])("copies %s: a file of the type %s with %d bytes: %s", (rule, mimeType, size, copied) => {
  expect(isCopied({ mimeType, size }, rule, 10 * MB)).toBe(copied);
});
