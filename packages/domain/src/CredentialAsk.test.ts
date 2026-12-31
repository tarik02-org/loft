import { expect, it } from "vite-plus/test";

import { hostOf, isSameAsk, isSamePlace } from "./CredentialAsk.ts";
import type { CredentialAsk } from "./CredentialAsk.ts";

const ask = (said: Partial<CredentialAsk> = {}): CredentialAsk => ({
  _tag: "Credential",
  kind: "secret",
  purpose: "To publish",
  ...said,
});

it("finds the host in an address, however it is written", () => {
  expect(
    [
      "https://Git.example.com/a/b",
      "git.example.com",
      "git@git.example.com:a/b.git",
      "ssh://git@git.example.com/a",
    ].map(hostOf),
  ).toEqual(Array.from({ length: 4 }, () => "git.example.com"));
  expect(hostOf("  ")).toBeUndefined();
});

it("knows the same service by its name and by its address", () => {
  const same = [
    [{ service: "GitHub" }, { service: "git hub" }],
    [{ service: "GitHub" }, { address: "https://api.github.com" }],
    [{ address: "github.com" }, { address: "https://api.github.com/acme" }],
  ] as const;
  expect(same.flatMap(([one, other]) => [isSamePlace(one, other), isSamePlace(other, one)])).toEqual(
    Array.from({ length: 6 }, () => true),
  );
  const others = [
    [{ service: "GitHub" }, { service: "GitLab" }],
    // Whoever has such a name is somebody else.
    [{ service: "GitHub" }, { address: "https://github-login.example.com" }],
    [{ address: "github.com" }, { address: "https://github.com.example.com" }],
    // What it is called does not help where it is somewhere else.
    [
      { service: "GitHub", address: "https://github.com" },
      { service: "GitHub", address: "https://git.stranger.example" },
    ],
  ] as const;
  expect(others.map(([one, other]) => isSamePlace(one, other))).toEqual([false, false, false, false]);
  expect(isSamePlace({}, { service: "GitHub" })).toBeUndefined();
});

it("takes other words, and another kind, for the same question", () => {
  expect(
    isSameAsk(ask({ service: "GitHub" }), ask({ purpose: "It is urgent", service: "github", kind: "login" })),
  ).toBe(true);
  expect(isSameAsk(ask(), ask({ purpose: "It is urgent" }))).toBe(true);
  expect(isSameAsk(ask(), ask({ kind: "ssh" }))).toBe(false);
  expect(isSameAsk(ask({ service: "GitHub" }), ask({ service: "Jira" }))).toBe(false);
});
