import { expect, it } from "vite-plus/test";

import { evidentSecret } from "./evidentSecret.ts";
import { repositoryOf } from "./Repository.ts";

it("has one name for a repository, however its remote is written, and none for a folder", () => {
  for (const remote of [
    "https://github.com/acme/app.git",
    "https://GitHub.com/Acme/App/",
    "git@github.com:acme/app.git",
    "github.com:acme/app",
    "ssh://git@github.com:22/acme/app.git",
    "http://github.com/acme/app",
  ]) {
    expect([remote, repositoryOf(remote)]).toEqual([remote, "github.com/acme/app"]);
  }
  expect(repositoryOf("git@git.acme.dev:web/shop/app.git")).toBe("git.acme.dev/web/shop/app");
  for (const remote of ["/srv/git/app.git", "../app", "file:///srv/git/app.git", "C:\\work\\app", ""]) {
    expect([remote, repositoryOf(remote)]).toEqual([remote, undefined]);
  }
});

const some = (length: number) => "aB3dE6gH9j".repeat(20).slice(0, length);

it("knows tokens of services by their shape, and takes nothing else for one", () => {
  for (const secret of [
    `ghp_${some(36)}`,
    `github_pat_${some(82)}`,
    `glpat-${some(20)}`,
    `sk-ant-api03-${some(90)}`,
    `sk-proj-${some(48)}`,
    `AKIAABCDEFGH234567AB`,
    `AIza${some(35)}`,
    `xoxb-1234567890-${some(24)}`,
    `sk_live_${some(24)}`,
    `npm_${some(36)}`,
    `loft_${some(43)}`,
    `eyJ${some(20)}.eyJ${some(30)}.${some(43)}`,
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "postgres://app:hunter22@db.acme.dev/app",
  ]) {
    expect([secret, evidentSecret(`Use ${secret}, as they said`)]).toEqual([secret, expect.any(String)]);
  }
  for (const plain of [
    "The token is in `loft/github-token`",
    "3358807f1e9d0c4b8a7e6d5c4b3a29181716151413",
    "550e8400-e29b-41d4-a716-446655440000",
    "https://github.com/acme/app@v1",
    "http://localhost:4400/a@b",
    "git@github.com:acme/app.git",
    "postgres://app:$PASSWORD@db/app",
    "postgres://app:<password>@db/app",
    "Tokens begin with ghp_ or sk-ant-",
    "sk-learn is scikit-learn",
  ]) {
    expect([plain, evidentSecret(plain)]).toEqual([plain, undefined]);
  }
});

it("looks through a long text without holding up anybody", () => {
  const from = performance.now();
  for (const piece of ["a.b.", "a-long-story-", "sk-a-", "eyJa.", "-----BEGIN A ", "https://a:"]) {
    expect(evidentSecret(piece.repeat(Math.ceil(200_000 / piece.length)))).toBeUndefined();
  }
  expect(performance.now() - from).toBeLessThan(5000);
});
