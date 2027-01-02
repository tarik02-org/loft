import { expect, it } from "vite-plus/test";

import { sitesOf } from "./sites.ts";

const addressesOf = (uri: string, match?: number) =>
  sitesOf([{ uri, match: match ?? null }]).flatMap((site) => (site._tag === "Web" ? [site.address] : []));

it("takes a login for its domain with all below it, as Bitwarden does without another word", () => {
  expect(addressesOf("https://www.figma.com/login")).toEqual(["figma.com", "*.figma.com"]);
  expect(addressesOf("figma.com", 0)).toEqual(["figma.com", "*.figma.com"]);
  expect(addressesOf("http://nas.home")).toEqual(["http://nas.home"]);
});

// https://bitwarden.com/help/uri-match-detection: "Base domain" goes by the top-level domain with the one before it, such
// as `.co.uk`, and by neither the scheme nor the port.
it("goes by the domain that somebody can have, from whichever page of it the login was saved", () => {
  const tides = ["tides.ua", "*.tides.ua"];
  expect(addressesOf("https://login.tides.ua/uk/?a=b")).toEqual(tides);
  expect(addressesOf("https://accounts.shop.example.co.uk")).toEqual(["example.co.uk", "*.example.co.uk"]);
  // It is still filled in where it was saved, and elsewhere only over HTTPS.
  expect(addressesOf("http://www.tides.ua")).toEqual(["http://www.tides.ua", ...tides]);
  expect(addressesOf("https://git.tides.ua:8443")).toEqual(["git.tides.ua:8443", ...tides]);
});

it("never takes the site of somebody else for one of the same domain", () => {
  expect(addressesOf("https://app.one.github.io")).toEqual(["one.github.io", "*.one.github.io"]);
  // Below these, everybody has their own.
  expect(["https://github.io", "https://co.uk"].flatMap((uri) => addressesOf(uri))).toEqual(["github.io", "co.uk"]);
  expect(addressesOf("https://192.0.2.7")).toEqual(["192.0.2.7"]);
});

it("takes it for one host where Bitwarden says so, and never for what only begins like it", () => {
  expect(addressesOf("https://www.figma.com/login", 1)).toEqual(["www.figma.com"]);
  expect(addressesOf("https://git.example.com:8443/a", 3)).toEqual(["git.example.com:8443"]);
  // "Starts with", a pattern and "never".
  expect([2, 4, 5].flatMap((match) => addressesOf("https://github.com", match))).toEqual([]);
  expect(addressesOf("androidapp://com.figma")).toEqual([]);
  expect(addressesOf("https://*.example.com", 1)).toEqual(["*.example.com"]);
  expect(addressesOf("https://*.example.com")).toEqual([]);
});
