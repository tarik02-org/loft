import { describe, expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import { linkAmong, readLink, serverOf, writeLink } from "./link.ts";

const ID = "0b9d4c2e-7f11-4a55-9d3e-3f0a7b1c2d4e";

const back = (search: string) => ({ host: "a.example", path: `/api/connections/callback?${search}`, isSignIn: true });

describe("a link", () => {
  it.each([
    [`loft://loft.example.com/threads/${ID}`, "loft.example.com", `/threads/${ID}`],
    [`LOFT://Loft.Example.com:8443/threads/${ID}/`, "loft.example.com:8443", `/threads/${ID}`],
    [`loft://nas:4400/projects/${ID}`, "nas:4400", `/projects/${ID}`],
    [`loft://[::1]:4400/projects/${ID}`, "[::1]:4400", `/projects/${ID}`],
    ["loft://loft.example.com", "loft.example.com", "/"],
    [`loft://a.example/threads/${ID}?at=42/text/12-40`, "a.example", `/threads/${ID}?at=42%2Ftext%2F12-40`],
    [
      `loft://a.example/projects/${ID}?file=shared/a%20b%26c.md`,
      "a.example",
      `/projects/${ID}?file=shared%2Fa+b%26c.md`,
    ],
  ])("%s", (text, host, path) => {
    expect(readLink(text)).toEqual({ host, path });
    // And again after the shell has started anew with it.
    expect(readLink(writeLink({ host, path }))).toEqual({ host, path });
  });

  it("has nothing with it that does more than show", () => {
    const thread = { host: "a.example", path: `/threads/${ID}` };
    expect(readLink(`loft://a.example/threads/${ID}?settings=access&draft=true&file=x`)).toEqual(thread);
    expect(readLink(`loft://a.example/threads/${ID}#setup=secret`)).toEqual(thread);
    expect(readLink("loft://a.example/?settings=keychain&signedIn=done")).toEqual({ host: "a.example", path: "/" });
  });

  it("brings back a sign-in with what the service said of it, and nothing else", () => {
    expect(readLink("loft://a.example/sign-in/service?settings=access&code=c%26d&state=s")).toEqual(
      back("code=c%26d&state=s"),
    );
    expect(readLink("loft://a.example/sign-in/service?state=s&error=access_denied")).toEqual(
      back("state=s&error=access_denied"),
    );
    expect(readLink("loft://a.example/sign-in/mcp?code=c&state=s")?.path).toBe("/api/mcp/callback?code=c&state=s");
  });

  it.each([
    "",
    "loft://a.example/sign-in/service",
    "loft://a.example/sign-in/service?code=c",
    "loft://a.example/sign-in/other?code=c&state=s",
    "loft://a.example/api/connections/callback?code=c&state=s",
    "https://loft.example.com/",
    // How a message speaks of a thread.
    `loft:thread/${ID}`,
    "loft://",
    "loft://a.example/api/auth/sign-out",
    "loft://a.example/threads/../api/auth",
    "loft://a.example/threads/%2e%2e%2fapi",
    "loft://a.example/threads/a/b",
    "loft://me:secret@a.example/",
    "loft://a.example@evil.example/",
    `loft://a.example/threads/${ID}?at=${"x".repeat(5000)}`,
  ])("is not %j", (text) => {
    expect(readLink(text)).toBeUndefined();
  });

  it("is found among what a program was started with", () => {
    expect(linkAmong(["/opt/loft/loft", "--flag", "loft://a.example/"])).toBe("loft://a.example/");
    expect(linkAmong(["/opt/loft/loft", "."])).toBeUndefined();
  });
});

describe("the server of a link", () => {
  const known = ["https://loft.example.com", "http://nas:4400"].map((server) => Server.make(server));
  const of = (host: string) => serverOf({ host, path: "/" }, known);

  it("is one that the person has connected to, by its whole host", () => {
    expect(of("loft.example.com")).toBe("https://loft.example.com");
    expect(of("nas:4400")).toBe("http://nas:4400");
    expect(of("nas")).toBeUndefined();
    expect(of("loft.example.com:8443")).toBeUndefined();
    expect(of("loft.example.com.evil.example")).toBeUndefined();
    expect(of("evil.example")).toBeUndefined();
  });
});
