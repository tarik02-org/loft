import { calls, openApp, user } from "./app.ts";

import type { Action } from "@loft/domain/Access";
import { PolicyId } from "@loft/domain/Policy";
import type { Policy } from "@loft/domain/Policy";
import { ProjectId } from "@loft/domain/Project";
import type { Ask } from "@loft/domain/Request";
import { expect, it } from "vite-plus/test";

// How a request leads to the rule that has it asked, in the whole app.

const app = await openApp(["led to its rule", "led to its level", "led nowhere", "led to a new rule"], (server) => {
  server.answer("secrets.list", () => ({ secrets: [] }));
  server.answer("requests.byHand", () => []);
});

const action: Action = { kind: "tool.call", target: "harbor/publish", detail: "Version 2" };

const answersTo = (name: string) =>
  app.server.asked("requests.answer").filter(({ requestId }) => requestId === `${name} call`);

/** Opens a thread whose agent waits for the person with this. */
async function asks(name: string, ask: Ask) {
  app.say(name, "running", [user("Publish it"), calls("call", "publish", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
}

const EVERYWHERE = { _tag: "Everywhere" } as const;
const PUBLISH = { _tag: "Tool", tool: "harbor/publish" } as const;
const searchOf = (name: string) => new URLSearchParams(window.location.search).get(name);
const goesBack = async (name: string) => {
  window.history.back();
  await app.until("the thread again", () => document.querySelector("[role=dialog]") === null);
  await app.button("Allow");
  expect(answersTo(name)).toEqual([]);
};
const putPolicies = async (...policies: ReadonlyArray<Policy>) => {
  const reads = app.server.asked("policies.list").length;
  app.server.answer("policies.list", () => policies);
  app.server.tell("changes.watch", [["policies"]]);
  await app.until("the policies read", () => app.server.asked("policies.list").length > reads);
};

it("leads from a request to the rule that has it asked, and waits for its answer", async () => {
  const name = "led to its rule";
  const line = { thing: { _tag: "Tools", category: "write" }, word: "ask" } as const;
  const careful: Policy = { id: PolicyId.make("careful"), name: "Careful", lines: [line], holds: [EVERYWHERE] };
  await putPolicies(careful);
  await asks(name, {
    _tag: "Approval",
    action,
    asked: { by: [{ kind: "policy", name: "Careful" }], lines: [line.thing], steps: [[PUBLISH]] },
  });
  await app.press("Open policy “Careful”");
  await app.until("the policy marked", () => document.querySelector("[data-setting=careful] .settings-mark") !== null);
  expect([searchOf("settings"), searchOf("place")]).toEqual(["permissions", null]);
  await goesBack(name);

  // One of a project alone is on the page of that.
  await putPolicies({ ...careful, holds: [{ _tag: "Project", projectId: ProjectId.make(`project of ${name}`) }] });
  await app.press("Open policy “Careful”");
  await app.until("the rule marked", () =>
    [...document.querySelectorAll("[data-setting]")].some(
      (one) => one.querySelector(".settings-mark") !== null && one.textContent.startsWith("Tools that write"),
    ),
  );
  expect(searchOf("projectSettings")).toBe(`project of ${name}`);
  await goesBack(name);
});

it("leads to the level that asks, and nowhere where no rule would change it", async () => {
  const lines = [{ _tag: "Own", what: "commands" }] as const;
  const level = { kind: "level", name: "Ask first" } as const;
  await asks("led to its level", { _tag: "Approval", action, asked: { by: [level], lines, steps: [lines] } });
  await app.press("Open level “Ask first”");
  await app.until("the level marked", () => document.querySelector("[data-setting=ask] .settings-mark") !== null);
  await goesBack("led to its level");

  const basics = { kind: "basics", name: "Basics" } as const;
  await asks("led nowhere", { _tag: "Approval", action, asked: { by: [basics], lines, steps: [] } });
  await app.button("Allow");
  expect(app.count("Add a rule for this…")).toBe(0);
});

it("prepares a rule for what is asked by default, and keeps it only once it is saved", async () => {
  const name = "led to a new rule";
  await putPolicies();
  app.server.answer("policies.create", ({ newId: _newId, ...wanted }) => ({ ...wanted, id: PolicyId.make("made") }));
  const basics = { kind: "basics", name: "Basics" } as const;
  await asks(name, {
    _tag: "Approval",
    action,
    asked: { by: [basics], lines: [{ _tag: "Tools", category: "dangerous" }], steps: [[PUBLISH]] },
  });
  await app.press("Add a rule for this…");
  await app.press("Cancel");
  await app.until("the thread again", () => document.querySelector("[role=dialog]") === null);
  expect(app.server.asked("policies.create")).toEqual([]);

  await app.press("Add a rule for this…");
  await app.press("Save");
  await app.until("the policy", () => app.server.asked("policies.create").length === 1);
  expect(app.server.asked("policies.create")[0]).toMatchObject({
    name,
    lines: [{ thing: PUBLISH, word: "allow" }],
    holds: [{ _tag: "Project", projectId: `project of ${name}` }],
  });
  expect(answersTo(name)).toEqual([]);
});
