import { CredentialRef } from "@loft/domain/Credential";
import { chainOf } from "@loft/domain/Permission";
import { expect, it } from "vite-plus/test";

import { thingInWords, thingsToAdd } from "#/settings/lines.ts";

const sets = [{ set: "tracker", title: "tracker", isServer: true, tools: ["create_issue", "close_issue"] }];
const known = {
  sets: [...sets, { set: "code", title: "GitHub", isServer: false, tools: ["merge"] }],
  environments: [{ name: "prod" }],
  templates: [{ name: "node" }, { name: "rust" }],
  credentials: [
    { ref: CredentialRef.make("loft/deploy"), kind: "ssh" },
    { ref: CredentialRef.make("loft/pasted"), kind: "secret", isOfThread: true },
  ],
} as const;
const found = (query: string, spokenOf: Parameters<typeof thingsToAdd>[2] = []) =>
  thingsToAdd(known, query, spokenOf).flatMap(({ things }) =>
    things.map((thing) => Object.values(thingInWords(thing, known.sets)).join(", ")),
  );

it("finds tools by their names and by whose they are, and shows none before", () => {
  expect(found("issue")).toEqual(["create_issue, Tool of tracker", "close_issue, Tool of tracker"]);
  expect(found("github")).toEqual([
    "All tools, GitHub",
    "Tools that read, GitHub",
    "Tools that write, GitHub",
    "Dangerous tools, GitHub",
    "merge, Tool of GitHub",
  ]);
  expect(found("").join()).not.toContain("create_issue");
});

it("offers what a key is used for, and nothing that is of one thread alone", () => {
  expect(found("deploy")).toEqual([
    "deploy, Credential",
    "deploy for signing in, Credential",
    "deploy for commits, Credential",
    "deploy for signing files, Credential",
  ]);
  expect(found("pasted")).toEqual([]);
  expect(found("all of")).toEqual(["All of loft, Credential"]);
});

it("leaves out what is spoken of already", () => {
  expect(found("prod")).toEqual(["prod, Environment"]);
  expect(found("prod", [{ _tag: "Equipment", ref: "env/prod" }])).toEqual([]);
});

it("offers what a plugin asks about one by one also for each, and for what they are together in", () => {
  const byInstance = { tools: ["run"], groups: ["Production"], names: ["web-1"] };
  const hosts = { set: "ssh", title: "SSH", isServer: false, tools: ["run", "hosts"], byInstance };
  const of = (query: string) =>
    thingsToAdd({ ...known, sets: [hosts] }, query, []).flatMap(({ things }) =>
      things.map((thing) => thingInWords(thing, [hosts]).what),
    );
  expect(of("production")).toEqual(["run: all of Production"]);
  expect(of("web-1")).toEqual(["run: web-1"]);
});

it("offers new sandboxes from each template, and from all, and changing them, only where there are templates", () => {
  expect(found("sandboxes")).toEqual([
    "New sandboxes, Loft",
    "New sandboxes from node, Loft",
    "New sandboxes from rust, Loft",
    "Change sandboxes, Loft",
  ]);
  const [node] = chainOf({ kind: "environment.create", target: "node" });
  expect(thingsToAdd(known, "from node", [])).toEqual([{ heading: "Sandboxes", things: [node] }]);
  expect(thingsToAdd({ ...known, templates: [] }, "sandboxes", [])).toEqual([]);
});

it("begins with what is likely where the line will hold, and has that once", () => {
  const likely = [
    { _tag: "Credential", ref: CredentialRef.make("loft/deploy") },
    { _tag: "Equipment", ref: "env/prod" },
  ] as const;
  const groups = thingsToAdd({ ...known, likely }, "", []);
  expect(groups[0]).toMatchObject({ heading: "This project", things: likely });
  expect(groups.some(({ heading }) => heading === "Environments")).toBe(false);
  expect(thingsToAdd({ ...known, likely }, "prod", [likely[1]])).toEqual([]);
});
