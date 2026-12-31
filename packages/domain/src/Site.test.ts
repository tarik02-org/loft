import { expect, it } from "vite-plus/test";

import { EnvironmentId } from "./Environment.ts";
import { isAtSite, readSite, siteProblem, WebSite } from "./Site.ts";

const NIMBUS = EnvironmentId.make("7b0c1a4e-0000-4000-8000-000000000001");
const STUDIO = EnvironmentId.make("7b0c1a4e-0000-4000-8000-000000000002");

const isAt = (site: string, url: string) => {
  const address = readSite(site);
  return address === undefined ? undefined : isAtSite({ _tag: "Web", address }, { _tag: "Web", url });
};

it("writes a site in one way, however it was entered", () => {
  expect(readSite("github.com")).toBe("github.com");
  expect(readSite("  https://GitHub.com/login?return_to=%2F ")).toBe("github.com");
  expect(readSite("https://registry.example.com:8443/v2/")).toBe("registry.example.com:8443");
  expect(readSite("https://example.com:443")).toBe("example.com");
  expect(readSite("http://nas.home")).toBe("http://nas.home");
  expect(readSite("*.Example.com")).toBe("*.example.com");
  // A name, though it begins as addresses of this machine do.
  expect(readSite("127.example.com")).toBe("127.example.com");
  // With the letter of another alphabet it is another name, and looks like one.
  expect(readSite("gіthub.com")).toMatch(/^xn--/);
});

it("takes nothing that is no site, or that could be more than one means", () => {
  const texts = ["", "two words", "*", "*.com", "*.10.0.0.1", "a.*.com", "ftp://example.com", "javascript:alert(1)"];
  expect(texts.map((text) => readSite(text))).toEqual(texts.map(() => undefined));
  // The name before the sign is a user's, and the site is the one after it.
  expect(readSite("https://github.com@evil.example")).toBeUndefined();
  expect(readSite("github.com:443@evil.example")).toBeUndefined();
  for (const own of ["localhost:5173", "http://studio.localhost:5173", "127.0.0.1", "http://[::1]:80"]) {
    expect(siteProblem(own)).toContain("Choose the environment");
  }
});

it("is for that host alone, over HTTPS and at its usual port", () => {
  expect(isAt("github.com", "https://github.com/login")).toBe(true);
  const others = [
    "http://github.com/login",
    "https://github.com:8443/login",
    "https://gist.github.com/",
    "https://github.com.sign-in.example/login",
    "https://notgithub.com/",
    "https://github.com@evil.example/",
    "https://evil.example/https://github.com/",
    "https://evil.example/?u=github.com#github.com",
    "about:blank",
    "data:text/html,github.com",
    "blob:https://github.com/7b0c1a4e",
    "",
  ];
  expect(others.filter((other) => isAt("github.com", other) !== false)).toEqual([]);
});

it("goes below a name only where that is written, and keeps to a port and to plain HTTP that are", () => {
  expect(isAt("*.example.com", "https://a.b.example.com/")).toBe(true);
  expect(isAt("*.example.com", "https://example.com/")).toBe(false);
  expect(isAt("*.example.com", "https://badexample.com/")).toBe(false);
  expect(isAt("registry.example.com:8443", "https://registry.example.com:8443/")).toBe(true);
  expect(isAt("registry.example.com:8443", "https://registry.example.com/")).toBe(false);
  expect(isAt("http://nas.home", "http://nas.home/login")).toBe(true);
  expect(isAt("http://nas.home", "https://nas.home/login")).toBe(false);
});

it("takes a port of an environment for no site, whatever name it has in a browser", () => {
  const github = { _tag: "Web", address: WebSite.make("github.com") } as const;
  const dev = { _tag: "Port", environmentId: NIMBUS, port: 5173 } as const;
  expect(isAtSite(github, dev)).toBe(false);
  expect(isAtSite(dev, dev)).toBe(true);
  expect(isAtSite(dev, { ...dev, port: 3000 })).toBe(false);
  expect(isAtSite(dev, { ...dev, environmentId: STUDIO })).toBe(false);
  expect(isAtSite(dev, { _tag: "Web", url: "http://localhost:5173/" })).toBe(false);
});
