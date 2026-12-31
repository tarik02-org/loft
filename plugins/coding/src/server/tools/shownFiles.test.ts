import { expect, it } from "vite-plus/test";

import { pathsIn, withAddresses } from "./shownFiles.ts";

const HOST = new Map([
  ["light.png", "https://host.test/1"],
  ["/work/a shot.png", "https://host.test/2"],
]);
const put = (text: string) => withAddresses(text, (path) => HOST.get(path));

it.each([
  [
    "a table",
    "| Light |\n| - |\n| ![light.png](light.png) |",
    "| Light |\n| - |\n| ![light.png](https://host.test/1) |",
  ],
  ["a title", '![A](light.png "light.png")', '![A](https://host.test/1 "light.png")'],
  ["a path with a space", "![A](</work/a shot.png>)", "![A](<https://host.test/2>)"],
  ["the same, encoded", "![A](/work/a%20shot.png)", "![A](https://host.test/2)"],
  ["a link around it", "[![A](light.png)](light.png)", "[![A](https://host.test/1)](https://host.test/1)"],
  ["a name for it", "![A][a]\n\n[a]: light.png", "![A][a]\n\n[a]: https://host.test/1"],
  [
    "HTML",
    '<picture><source srcset=\'light.png\'><img width="80" src="light.png"></picture>',
    '<picture><source srcset=\'https://host.test/1\'><img width="80" src="https://host.test/1"></picture>',
  ],
  ["a list in a quote", "> - ![A](light.png)", "> - ![A](https://host.test/1)"],
])("puts the address of a picture into %s", (_, text, expected) => {
  expect(put(text)).toBe(expected);
});

it("leaves alone what only speaks of a picture, and what is another one", () => {
  for (const text of ["`![A](light.png)`", "```md\n![A](light.png)\n```", "See light.png", "![A](docs/light.png)"]) {
    expect(put(text)).toBe(text);
    expect(pathsIn(text, [...HOST.keys()])).toEqual(new Set());
  }
});
