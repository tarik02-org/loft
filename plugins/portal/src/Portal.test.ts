import { expect, it } from "@effect/vitest";

import { readDomain } from "./Portal.ts";

it("takes a domain however it is written, and nothing that is none", () => {
  const cases = {
    "pages.example.com": "pages.example.com",
    " *.Pages.Example.com ": "pages.example.com",
    "https://pages.example.com/": "pages.example.com",
    "portal.localhost": "portal.localhost",
    localhost: undefined,
    "10.0.0.7": undefined,
    "pages.example.com:8443": undefined,
    "pages.example.com/path": undefined,
    "-a.example.com": undefined,
    "": undefined,
  };
  expect(Object.fromEntries(Object.keys(cases).map((text) => [text, readDomain(text)]))).toEqual(cases);
});
