import { CredentialRef } from "@loft/domain/Credential";
import { SecretId } from "@loft/domain/Secret";
import type { Secret, SecretUse } from "@loft/domain/Secret";
import { ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { belowApps, credentialSaid, keepersOf, shownSecrets, usesByWhat } from "#/settings/secrets.ts";
import type { SecretFilter } from "#/settings/secrets.ts";

const WORK = ZoneId.make("work");
const secret = (name: string, more: Partial<Secret> = {}): Secret => ({
  id: SecretId.make(name),
  kind: "secret",
  name,
  description: "",
  ref: null,
  place: null,
  zones: onlyIn(WORK),
  createdAt: null,
  expiresAt: null,
  isRenewed: false,
  users: [],
  uses: [],
  troubles: [],
  ...more,
});
const user = (name: string, needsIt: boolean) => ({
  kind: "Environment",
  name,
  place: { page: "environments", row: null } as const,
  needsIt,
  holdsIt: needsIt,
  problem: null,
});
const all = [
  secret("loft/b-unused", { zones: NO_ZONE, troubles: [{ kind: "unused", text: "" }] }),
  secret("loft/c-reaches", { kind: "ssh", users: [user("nimbus", true)] }),
  secret("loft/a-ruled", { users: [user("General: allow", false)], description: "Reads issues" }),
  secret("loft/z-over", {
    kind: "oauth",
    uses: [{ by: "command", at: "nimbus", threadId: null, first: 1, last: 1, count: 1 }],
    troubles: [{ kind: "over", text: "" }],
  }),
  secret("Your password", { kind: "password", zones: null, uses: null }),
];
const NO_FILTER: SecretFilter = { words: "", kind: "", zone: "", use: "", state: "", keptIn: "", project: "" };
const shown = (filter: Partial<SecretFilter>) =>
  shownSecrets(all, { ...NO_FILTER, ...filter }, ({ name }) =>
    name.replace("loft/z-over", "octocat on github.com"),
  ).map(({ name }) => name);

it("shows what does not work first, then other troubles, and the rest by name", () => {
  expect(shown({})).toEqual(["loft/z-over", "loft/b-unused", "loft/a-ruled", "loft/c-reaches", "Your password"]);
});

it("finds by what a secret is called, is for and is used by", () => {
  expect(shown({ words: "OCTOCAT" })).toEqual(["loft/z-over"]);
  expect(shown({ words: "issues reads" })).toEqual(["loft/a-ruled"]);
  expect(shown({ words: "nimbus" })).toEqual(["loft/c-reaches"]);
});

it("leaves out what is of another kind, zone or state", () => {
  expect(shown({ kind: "ssh" })).toEqual(["loft/c-reaches"]);
  expect(shown({ zone: WORK })).toEqual(["loft/z-over", "loft/a-ruled", "loft/c-reaches"]);
  expect(shown({ zone: "none" })).toEqual(["loft/b-unused"]);
  expect(shown({ state: "broken" })).toEqual(["loft/z-over"]);
  expect(shown({ state: "trouble" })).toEqual(["loft/z-over", "loft/b-unused"]);
});

it("has only what belongs to a project, once that is chosen", () => {
  const harbour = ProjectId.make("harbour");
  const own = secret("loft/db~1", { zones: null, projectId: harbour });
  const listed = shownSecrets([...all, own], { ...NO_FILTER, project: harbour }, ({ name }) => name);
  expect(listed).toEqual([own]);
});

it("calls used what something needs or has used, and not what only a rule names", () => {
  expect(shown({ use: "unused" })).toEqual(["loft/b-unused", "loft/a-ruled"]);
  // Nobody writes down when the password is used, so nothing is said against it.
  expect(shown({ use: "used" })).toEqual(["loft/z-over", "loft/c-reaches", "Your password"]);
});

const placed = (name: string, folders: ReadonlyArray<string>) =>
  secret(name, { ref: CredentialRef.make(name), kind: "login", keptIn: "Bitwarden", folders });
const withVaults = [
  placed("bitwarden/a-bank", ["Money", "Team"]),
  placed("bitwarden/b-mail", []),
  placed("bitwarden-old/c-forum", ["Money"]),
  ...all,
];

const keptIn = (wanted: string) =>
  shownSecrets(withVaults, { ...NO_FILTER, keptIn: wanted }, ({ name }) => name).map(({ name }) => name);

it("shows what is in a vault below all that is Loft's own", () => {
  const names = shownSecrets(withVaults, NO_FILTER, ({ name }) => name).map(({ name }) => name);
  expect(names.slice(-3)).toEqual(["bitwarden-old/c-forum", "bitwarden/a-bank", "bitwarden/b-mail"]);
});

it("leaves out what is kept elsewhere, or in another folder there", () => {
  expect(keptIn("bitwarden")).toEqual(["bitwarden/a-bank", "bitwarden/b-mail"]);
  expect(keptIn("bitwarden/Money")).toEqual(["bitwarden/a-bank"]);
  expect(keptIn("loft")).toHaveLength(all.length);
});

it("names what keeps secrets, Loft first, with the folders that have a part of it", () => {
  expect(keepersOf(withVaults)).toEqual([
    { name: "loft", folders: [] },
    {
      name: "bitwarden",
      folders: [
        { name: "bitwarden/Money", title: "Money" },
        { name: "bitwarden/Team", title: "Team" },
      ],
    },
    // All that is there is in it, so there is nothing to choose.
    { name: "bitwarden-old", folders: [] },
  ]);
});

const use = (by: SecretUse["by"], at: string, thread: string, last: number): SecretUse => ({
  by,
  at,
  threadId: ThreadId.make(thread),
  first: last,
  last,
  count: 1,
});
it("says once what was done, with the last of that first, and keeps every use", () => {
  const [review, deploy, other, again] = [
    use("provider", "cpa", "review", 9),
    use("command", "nimbus", "deploy", 8),
    use("provider", "gateway", "review", 7),
    use("provider", "cpa", "docs", 6),
  ];
  expect(usesByWhat([review, deploy, other, again])).toEqual([
    { what: "A request to a model from cpa", uses: [review, again] },
    { what: "An agent's command in nimbus", uses: [deploy] },
    { what: "A request to a model from gateway", uses: [other] },
  ]);
});

const account = (name: string) => secret(name, { kind: "oauth", ref: CredentialRef.make(name) });
const signedInBy = (ref: string) => ({
  kind: "Sign-in",
  name: ref,
  place: { page: "keychain", row: ref } as const,
  needsIt: true,
  holdsIt: false,
  problem: null,
});

it("has the accounts of an app right below it, and those whose app is not shown in their own place", () => {
  const [ann, bob, eve] = [account("loft/ann"), account("loft/bob"), account("loft/eve")];
  const users = ["loft/bob", "loft/ann", "loft/gone"].map(signedInBy);
  const app = secret("Forge", { kind: "oauthClient", users });
  const { inOrder, within } = belowApps([ann, secret("loft/token"), app, bob, eve]);
  expect(inOrder.map(({ name }) => name)).toEqual(["loft/token", "Forge", "loft/ann", "loft/bob", "loft/eve"]);
  expect([...within]).toEqual(["loft/ann", "loft/bob"]);
  expect(belowApps([ann, bob]).inOrder).toEqual([ann, bob]);
});

const said = (more: Partial<Secret>) => credentialSaid("ssh", secret("loft/key", more));
it("says of a credential what it is, whether it works and what uses it, as far as that is known", () => {
  expect(credentialSaid("ssh", undefined)).toBe("SSH key");
  expect(said({ users: [user("General: allow", false)] })).toBe("SSH key · Not used yet");
  expect(said({ users: [user("nimbus", true), user("tern", true), user("skua", true)] })).toBe(
    "SSH key · Used by nimbus and 2 more",
  );
  expect(said({ troubles: [{ kind: "refused", text: "" }], users: [user("nimbus", true)] })).toBe(
    "SSH key · Refused · Used by nimbus",
  );
});
