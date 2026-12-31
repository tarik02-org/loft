import { expect, it } from "vite-plus/test";

import {
  buildOf,
  isLoginFor,
  isSameImage,
  nameInRegistry,
  pinnedTo,
  registryOf,
  repositoryOf,
  shownImage,
  tagOf,
} from "./Image.ts";
import type { Site } from "./Site.ts";
import { WebSite } from "./Site.ts";

const at = (address: string): ReadonlyArray<Site> => [{ _tag: "Web", address: WebSite.make(address) }];

it("reads the registry of an image as docker does", () => {
  for (const [image, registry] of [
    ["debian", "docker.io"],
    ["node:26", "docker.io"],
    ["library/debian:13", "docker.io"],
    ["docker.io/library/debian", "docker.io"],
    ["ghcr.io/kim/box:1", "ghcr.io"],
    ["registry.example.com:8443/box", "registry.example.com:8443"],
    ["registry:5000/box@sha256:00", "registry:5000"],
    ["localhost/box", "localhost"],
  ] as const) {
    expect([image, registryOf(image)]).toEqual([image, registry]);
  }
});

it("takes a login for a registry by its sites, and nothing else", () => {
  const isFor = (address: string, image: string) => isLoginFor({ kind: "login", sites: at(address) }, image);
  expect(isFor("ghcr.io", "ghcr.io/kim/box")).toBe(true);
  expect(isFor("*.example.com", "registry.example.com/box")).toBe(true);
  expect(isFor("registry.example.com", "registry.example.com:8443/box")).toBe(false);
  // Of its own registry an image does not say the name.
  expect(isFor("hub.docker.com", "kim/box")).toBe(true);
  expect(isFor("ghcr.io", "kim/box")).toBe(false);
  // What is sent without TLS is no secret.
  expect(isFor("http://registry.example.com", "registry.example.com/box")).toBe(false);
  expect(isLoginFor({ kind: "secret", sites: at("ghcr.io") }, "ghcr.io/kim/box")).toBe(false);
  expect(isLoginFor({ kind: "login" }, "ghcr.io/kim/box")).toBe(false);
});

const [ONE, OTHER] = ["a", "b"].map((digit) => `sha256:${digit.repeat(64)}`) as [string, string];

it("reads the repository and the tag of an image, also where its registry has a port", () => {
  for (const [image, ...parts] of [
    ["node", "node", "latest"],
    ["node:26-trixie", "node", "26-trixie"],
    ["localhost:5000/box", "localhost:5000/box", "latest"],
    ["ghcr.io/kim/box:1.2", "ghcr.io/kim/box", "1.2"],
    [`ghcr.io/kim/box:1.2@${ONE}`, "ghcr.io/kim/box", "1.2"],
  ] as const) {
    expect([repositoryOf(image), tagOf(image)]).toEqual(parts);
  }
});

it("calls an image as its registry does", () => {
  for (const [image, name] of [
    ["node:26", "library/node"],
    ["docker.io/node", "library/node"],
    ["kim/box", "kim/box"],
    ["localhost:5000/box:1", "box"],
    [`ghcr.io/kim/tools/box@${ONE}`, "kim/tools/box"],
  ] as const) {
    expect([image, nameInRegistry(image)]).toEqual([image, name]);
  }
});

it("shows people a tag in the place of a digest, and the beginning of that without one", () => {
  const image = "localhost:5000/box:nightly";
  expect(shownImage(image)).toBe(image);
  expect(shownImage(pinnedTo(image, ONE, "nightly-1"))).toBe("localhost:5000/box:nightly-1");
  expect(shownImage(pinnedTo(image, ONE))).toBe("localhost:5000/box@aaaaaaaaaaaa");
  expect(buildOf(pinnedTo(image, ONE))).toBe("aaaaaaaaaaaa");
});

it("goes by the digests of two images, and by their tags where one has none", () => {
  const image = "ghcr.io/kim/box:nightly";
  expect(isSameImage(pinnedTo(image, ONE, "1"), pinnedTo(image, ONE))).toBe(true);
  expect(isSameImage(pinnedTo(image, ONE, "1"), pinnedTo(image, OTHER, "1"))).toBe(false);
  expect(isSameImage("ghcr.io/kim/box:1", pinnedTo(image, ONE, "1"))).toBe(true);
  expect(isSameImage(image, pinnedTo(image, ONE, "1"))).toBe(false);
  expect(isSameImage("node:1", "bun:1")).toBe(false);
  expect(isSameImage("node", "node:latest")).toBe(true);
  // Nobody knows which build `latest` was then.
  expect(isSameImage("node:latest", pinnedTo("node", ONE))).toBe(false);
});
