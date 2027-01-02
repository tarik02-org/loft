import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { Fact } from "@loft/domain/ProjectMove";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { describeFact } from "#/projects/projectFacts.ts";
import { findProjects } from "#/search/search.ts";
import { projectOf } from "@loft/domain/testing/threads";

const project = (id: string, name: string, parentId: string | null, touchedAt = 0) =>
  projectOf(id, { name, isNamed: true, parentId: parentId === null ? null : ProjectId.make(parentId), touchedAt });

it("finds projects by their names with what they are inside of, and leaves to threads what is called as one", () => {
  const projects = [
    project("api", "Meridian API", null, 1),
    project("billing", "Billing", "api", 2),
    project("refunds", "Refunds", "billing", 3),
    project("old", "The billing of old", null, 9),
    project("chat", "How does billing work", null, 9),
  ];
  const threads = [{ projectId: ProjectId.make("chat"), title: "How does billing work" }];
  const found = (query: string) =>
    findProjects(projects, threads, query).map(({ project: { id }, within }) => [id, within]);
  // What begins with it goes first.
  expect(found("billing")).toEqual([
    ["billing", "Meridian API"],
    ["old", ""],
  ]);
  expect(found("meridian REFUNDS")).toEqual([["refunds", "Meridian API / Billing"]]);
  // Not all that is inside for the name of the one that it is in.
  expect(found("meridian")).toEqual([["api", ""]]);
  expect(found(" ")).toEqual([]);
});

it("finds the project that a filter leaves, however many others fit better", () => {
  const many = Array.from({ length: 8 }, (_, index) => project(`better-${index}`, `Billing ${index}`, null, 9));
  const wanted = project("wanted", "Old billing", null, 1);
  const found = findProjects([...many, wanted], [], "billing", [wanted.id]);
  expect(found.map(({ project: { id } }) => id)).toEqual(["wanted"]);
});

const decodeFact = Schema.decodeUnknownSync(Fact);

it("says in words what a project has from its settings", () => {
  const source = { kind: "global" as const, id: null, name: "" };
  const names = {
    models: [{ id: ModelId.make("demo/echo"), name: "Echo" }],
    profiles: [{ id: "p", name: "Careful" }],
    levels: [],
    templates: [{ id: "t", name: "node" }],
    ways: [{ id: "handover/summary", name: "Summary" }],
    engine: (id: string) => (id === "pi" ? "Pi" : id),
    plugins: [{ id: "shelf", name: "Shelf", approver: "Small model" }],
    options: [{ id: "shelf/reviews", name: "Model of reviews" }],
  };
  const said = (setting: string, value: Schema.Json, name = "") => {
    // As the server tells of it.
    const { title, value: text } = describeFact(decodeFact({ setting, name, value, source }), names);
    return `${title}: ${text}`;
  };
  expect(said("settleDoneAfterHours", 72)).toBe("Settle after the work is done: 3 days");
  expect(said("approver", "shelf")).toBe("Approver: Small model");
  expect(said("approver", "nobody")).toBe("Approver: Off");
  expect([
    said("instructions", "Use pnpm."),
    said("model", "demo/echo"),
    said("subagentModel", { profile: "p" }),
    said("roles", { model: "demo/echo", effort: "high" }, "review"),
    said("roles", { purpose: "Counting boats" }, "quick"),
    said("equipment", "demand", "mcp/grafana"),
    said("providers", false, "demo"),
    said("engines", { engine: "pi" }, "Claude"),
    said("engines", { engine: "gone", providers: ["cpa"] }, "*"),
    said("restrictions", { models: "demo/echo", rule: "never", by: { engine: "pi" } }),
    said("modelSettings", { effort: "off", context: 272_000, options: { pi: { temperature: 1 } } }, "GPT"),
    said("modelSettings", { effort: "high" }, "*"),
    said("limits", { models: "demo/echo", most: { effort: "high" } }),
    said("limits", { models: "Claude", most: { effort: "off" } }),
    said("limits", { models: "*", most: { context: 200_000 } }),
    said("plugins", false, "shelf"),
    said("pluginOptions", { profile: "p" }, "shelf/reviews"),
    said("pluginOptions", 3, "shelf/gone"),
    said(
      "policies",
      [
        { thing: { _tag: "Credential", ref: "loft/npm" }, word: "never" },
        { thing: { _tag: "Tools", category: "write" }, word: "ask" },
      ],
      "Careful",
    ),
    said("template", "t"),
    said("repositories", "https://github.com/acme/app.git"),
    said("machines", 30, "coolAfterMinutes"),
    said("handover", "handover/summary"),
    said("handover", "automatic"),
    said("handover", "words/last"),
    said("handoverOptions", { model: "demo/echo" }, "handover/summary"),
  ]).toEqual([
    "Instructions: Use pnpm.",
    "Model: Echo",
    "Model for subagents: Careful",
    "Subagents for review: Echo, high",
    "What quick work is: Counting boats",
    "mcp/grafana: On demand",
    "Models of demo: Off",
    "All Claude models: Pi",
    "Any other model: gone through cpa",
    "Restriction: Echo never on Pi",
    "All GPT models: Reasoning Off, Context 272K, 1 option",
    "Any other model: Reasoning High",
    "Restriction: Echo with at most High reasoning",
    "Restriction: All Claude models with no reasoning",
    "Restriction: All models with at most 200K of context",
    "Plugin Shelf: Off",
    "Model of reviews: Careful",
    "shelf/gone: 3",
    "Policy Careful: npm: Never, Tools that write: Ask",
    "Template: node",
    "Repository: github.com/acme/app",
    "Sleep after, minutes: 30",
    "Handoff: Summary",
    "Handoff: Automatic",
    "Handoff: Last (off)",
    "Handoff by Summary: model: demo/echo",
  ]);
});
