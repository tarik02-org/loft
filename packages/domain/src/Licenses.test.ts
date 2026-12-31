import { expect, it } from "vite-plus/test";

import { joined } from "./Licenses.ts";

it("goes by the names without their scopes, and says shortly what a license is", () => {
  const all = [
    ["@tide/zebra", "MIT"],
    ["anchor", "(Apache-2.0 AND BSD-3-Clause)"],
    ["@tide/boat", "SEE LICENSE IN README.md"],
  ] as const;
  const shown = joined(all.map(([name, license]) => ({ name, version: "1.0.0", license, texts: [] })));
  expect(shown.map(({ name, license }) => [name, license])).toEqual([
    ["anchor", "Apache-2.0 AND BSD-3-Clause"],
    ["@tide/boat", "Own license"],
    ["@tide/zebra", "MIT"],
  ]);
});

it("has each thing once, with all licenses and texts of it, and the lines of a text where they were", () => {
  const ring = { name: "ring", version: "0.17.14", about: "https://ring.test" };
  const all = joined([
    { ...ring, license: "Apache-2.0", texts: ["\n\n    Apache License\n\nTerms\n"] },
    { name: "base64", version: "", license: "MIT", texts: [] },
    { ...ring, license: "ISC", texts: ["    Apache License\n\nTerms", "ISC License"] },
    { ...ring, version: "0.16.0", license: "ISC", texts: [] },
  ]);
  expect(all).toEqual([
    { name: "base64", version: "", license: "MIT", texts: [] },
    { ...ring, version: "0.16.0", license: "ISC", texts: [] },
    { ...ring, license: "Apache-2.0 AND ISC", texts: ["    Apache License\n\nTerms", "ISC License"] },
  ]);
});
