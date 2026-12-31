import { openApp } from "./app.ts";

import type { Policy } from "@loft/domain/Policy";
import { PolicyId } from "@loft/domain/Policy";
import { ProjectId } from "@loft/domain/Project";
import { beforeEach, expect, it } from "vite-plus/test";

// What agents may do in a project, on its page: the lines of a policy that holds there alone.

const PROJECT = ProjectId.make("project of Tides");
const HERE = [{ _tag: "Project", projectId: PROJECT }] as const;
const everywhere: Policy = {
  id: PolicyId.make("careful"),
  name: "Careful",
  lines: [{ thing: { _tag: "Tool", tool: "pulls/merge" }, word: "never" }],
  holds: [{ _tag: "Everywhere" }],
};
const byHand: Policy = {
  id: PolicyId.make("by-hand"),
  name: "By hand",
  lines: [{ thing: { _tag: "Own", what: "threads" }, word: "ask" }],
  holds: HERE,
};

let policies: ReadonlyArray<Policy> = [];
const app = await openApp(["Tides"], (server) => {
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("requests.byHand", () => []);
  server.answer("policies.list", () => policies);
  server.answer("policies.create", ({ newId: _newId, ...wanted }) => {
    const made = { ...wanted, id: PolicyId.make("made") };
    policies = [...policies, made];
    return made;
  });
  server.answer("policies.update", ({ policyId, ...wanted }) => {
    const changed = { ...wanted, id: policyId };
    policies = policies.map((one) => (one.id === policyId ? changed : one));
    return changed;
  });
  server.answer("policies.remove", ({ policyId }) => {
    policies = policies.filter(({ id }) => id !== policyId);
    return undefined;
  });
});

const section = () => document.querySelector("section[aria-label=Rules]");
const rows = () => [...(section()?.querySelectorAll("h3") ?? [])].map((one) => one.textContent);
const option = (words: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent.startsWith(words));
const add = async (words: string) => {
  await app.press("Add a rule");
  await app.until(`“${words}” in the list`, () => option(words) !== undefined);
  option(words)?.click();
};
/** What a person has seen before they press again. */
const shows = (...wanted: ReadonlyArray<string>) =>
  app.until(`the rules ${wanted.join(", ")}`, () => rows().join() === wanted.join());
const own = () => policies.filter(({ id }) => id !== everywhere.id);

beforeEach(() => {
  policies = [everywhere];
  window.history.pushState(
    null,
    "",
    `/projects/${encodeURIComponent(PROJECT)}?projectSettings=${encodeURIComponent(PROJECT)}&row=part:rules`,
  );
  app.server.tell("changes.watch", [["policies"]]);
});

it("makes a policy with the first rule, which allows, and takes it away with the last", async () => {
  await app.until("the section with none", () => section() !== null && rows().length === 0);
  await add("Start projects");
  await app.until("the policy", () => own().length === 1);
  await shows("Start projects");
  expect(own()).toMatchObject([
    { name: "Tides", holds: HERE, lines: [{ thing: { _tag: "Own", what: "projects" }, word: "allow" }] },
  ]);
  await add("Run commands");
  await app.until("the second rule", () => own()[0]?.lines.length === 2);
  await shows("Start projects", "Run commands");
  expect(own()).toHaveLength(1);
  await app.press("Remove Start projects");
  await app.until("one rule", () => own()[0]?.lines.length === 1);
  await shows("Run commands");
  await app.press("Remove Run commands");
  await app.until("no policy", () => own().length === 0);
  await shows();
});

it("changes the one that is there for the project alone, and says what else holds", async () => {
  policies = [everywhere, byHand];
  app.server.tell("changes.watch", [["policies"]]);
  await shows("Write to, start and stop other threads");
  expect(section()?.textContent).toContain("Added to those from Everywhere.");
  await add("Run commands");
  await app.until("both", () => own()[0]?.lines.length === 2);
  expect(own()).toMatchObject([{ id: "by-hand", name: "By hand", holds: HERE }]);
});
