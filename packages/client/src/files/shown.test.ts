import { expect, it } from "vite-plus/test";

import { canBeShown, LONGEST_TEXT } from "#/files/shown.ts";

it.each([
  ["scopes.txt", 1200, true],
  ["README.md", 10, true],
  ["main.ts", 10, true],
  ["page.html", 10, true],
  // Without an ending it is most likely a text.
  ["Makefile", 10, true],
  ["zip", 10, true],
  ["tides.log", LONGEST_TEXT + 1, false],
  // A picture is drawn by the browser, however large it is.
  ["Photo.PNG", LONGEST_TEXT + 1, true],
  ["plan.svg", LONGEST_TEXT + 1, true],
  ["boats.ZIP", 10, false],
  ["boats.tar.gz", 10, false],
  ["report.pdf", 10, false],
  ["setup.exe", 10, false],
])("knows whether %s with %d bytes can be shown", (name, size, isShown) => {
  expect(canBeShown({ name, size })).toBe(isShown);
});
