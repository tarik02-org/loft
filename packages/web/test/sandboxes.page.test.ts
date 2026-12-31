import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine, ShownProvider } from "@loft/domain/Machine";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The page of all sandboxes: how one is found among many, and what leads there.

const zoneOf = (name: string): Zone => ({ id: ZoneId.make(name), name, isUsual: name === "personal", settings: {} });
const [HOME, WORK] = [zoneOf("personal"), zoneOf("work")];
const ATTIC = ProviderId.make("microsandbox:1");
const spec = {
  provider: ATTIC,
  image: "node:26",
  cpus: 2,
  memoryMb: 2048,
  setup: "",
  folders: ["~/work"],
  retention: {},
} as const;
const template = (id: string, name: string, image: string): Template => ({
  ...spec,
  id: TemplateId.make(id),
  name: TemplateName.make(name),
  image,
  zones: ALL_ZONES,
});
interface Made {
  readonly environment: Environment;
  readonly machine: Machine;
}
const made = (name: string, project: string | null, change: Partial<Machine> = {}, zone = HOME): Made => {
  const id = EnvironmentId.make(`id-${name}`);
  return {
    environment: {
      id,
      name: EnvironmentName.make(name),
      target: { _tag: "Made", templateId: TemplateId.make(name.split("-")[0] ?? "") },
      zones: onlyIn(zone.id),
    },
    machine: {
      environmentId: id,
      spec,
      projectId: project === null ? null : ProjectId.make(`project of ${project}`),
      kept: project === null,
      state: "cold",
      wanted: "cold",
      keepsPrograms: true,
      isAway: false,
      problem: null,
      heldUntil: null,
      archive: null,
      next: null,
      ...change,
    },
  };
};
let all: ReadonlyArray<Made> = [
  made("node-1a", "tides"),
  made("node-2b", "charts", { state: "hot", wanted: "hot" }),
  made("python-3c", "charts"),
  made("node-4d", null, { state: "requested", wanted: "hot", problem: "No room for its image" }),
  made("node-5e", "tides", { state: "archived", wanted: "archived" }, WORK),
];

const server = (id: ProviderId, name: string): ShownProvider => ({
  id,
  name,
  can: { suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] },
  gives: [],
  copies: "always",
  made: 0,
  problem: null,
  since: null,
});
let providers = [server(ATTIC, "microsandbox on attic")];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"], (loft) => {
    loft.answer("zones.list", () => [HOME, WORK]);
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("environments.list", () => all.map(({ environment }) => environment));
    loft.answer("machines.list", () => all.map(({ machine }) => machine));
    loft.answer("machines.templates", () => [
      template("node", "node", "node:26"),
      template("python", "coral", "python:3.14"),
    ]);
    loft.answer("machines.providers", () => providers);
    loft.answer("machines.resize", () => "live" as const);
    loft.answer("machines.create", ({ templateId, projectId }) => {
      const next = made(`${templateId}-${all.length + 1}x`, projectId);
      all = [...all, next];
      return next.environment;
    });
  });
});

const main = () => document.querySelector("main");
const text = () => main()?.textContent ?? "";
/** Headings and rows from the top, each row by the name of its sandbox. */
const listed = () =>
  [...(main()?.querySelectorAll("h2, [data-setting^='id-']") ?? [])].map(
    (one) => one.getAttribute("data-setting")?.slice(3) ?? one.firstChild?.textContent ?? "",
  );
const shows = async (...wanted: ReadonlyArray<string>) => {
  await app.until(wanted.join(", "), () => listed().join(", ") === wanted.join(", "));
};
const rowOf = (name: string) => main()?.querySelector<HTMLElement>(`[data-setting="id-${name}"]`);
const goTo = (address: string) => {
  window.history.pushState(null, "", address);
};
const write = (words: string) => {
  const field = main()?.querySelector<HTMLInputElement>('input[aria-label="Search sandboxes"]');
  if (field === null || field === undefined) {
    throw new Error("There is no search");
  }
  flushSync(() => {
    typeInto(field, words);
  });
};
const field = (name: string) => main()?.querySelector<HTMLElement>(`[role=combobox][aria-label^="${name}"]`);
const choose = async (name: string, option: string) => {
  flushSync(() => {
    field(name)?.click();
  });
  const wanted = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === option);
  await app.until(option, () => wanted() !== undefined);
  flushSync(() => {
    wanted()?.click();
  });
  flushSync(() => {
    field(name)?.click();
  });
  await app.until("the list closed", () => field(name)?.getAttribute("aria-expanded") !== "true");
};

const EVERY = ["In trouble", "node-4d", "Awake", "node-2b", "Asleep", "python-3c", "node-1a", "Archived", "node-5e"];

it("leaves one row on the page of environments, which leads to all of them", async () => {
  goTo("/environments");
  await app.sees("5 sandboxes");
  expect(text()).not.toContain("node-1a");
  await app.press("5 sandboxes");
  await shows(...EVERY);
  expect(window.location.pathname).toBe("/sandboxes");
});

it("says of each whose it is and what is wrong with it", () => {
  const [tides, alone] = [rowOf("node-1a")?.textContent ?? "", rowOf("node-4d")?.textContent ?? ""];
  expect(tides).toMatch(/^tides.*node-1a/);
  expect(alone).toContain("No room for its image");
  expect(alone).toContain("Kept for good");
  // Only a mark says it, or it would be on every row.
  expect(rowOf("python-3c")?.querySelector("[aria-label='Its template has changed']")).not.toBeNull();
  expect(rowOf("node-1a")?.querySelector("[aria-label='Its template has changed']")).toBeNull();
  expect(text()).not.toContain("has changed");
});

it("names the server of each only while there are several", async () => {
  expect(text()).not.toContain("microsandbox on attic");
  providers = [...providers, server(ProviderId.make("microsandbox:2"), "microsandbox on cellar")];
  app.server.tell("changes.watch", [["environmentProviders"]]);
  await app.until("the server", () => rowOf("node-1a")?.textContent.includes("microsandbox on attic") === true);
  providers = providers.slice(0, 1);
  app.server.tell("changes.watch", [["environmentProviders"]]);
  await app.until("no server", () => !text().includes("microsandbox on attic"));
});

it("finds them by project, name and template, and narrows them down by what is known of them", async () => {
  write("charts");
  await shows("Awake", "node-2b", "Asleep", "python-3c");
  // Its template, which its own name says nothing of.
  write("coral");
  await shows("Asleep", "python-3c");
  write("4d");
  await shows("In trouble", "node-4d");
  write("nothing like it");
  await shows();
  expect(text()).toContain("No results");
  await app.press("Clear search");
  await choose("Project", "tides");
  await shows("Asleep", "node-1a", "Archived", "node-5e");
  await choose("Filter", "Archived");
  await shows("Archived", "node-5e");
  await app.press("Remove filter State: Archived");
  await choose("Project", "All projects");
  await choose("Filter", "coral");
  await shows("Asleep", "python-3c");
  await app.press("Remove filter Template: coral");
  await choose("Filter", "Template has changed");
  await shows("Asleep", "python-3c");
  await app.press("Remove filter Update: Template has changed");
  await shows(...EVERY);
});

it("shows the one that a link means, whatever was looked for, also a link to the page of environments", async () => {
  write("charts");
  await shows("Awake", "node-2b", "Asleep", "python-3c");
  goTo("/environments?row=id-node-1a");
  await shows("Awake", "node-2b", "Asleep", "python-3c", "node-1a");
  expect(window.location.pathname).toBe("/sandboxes");
  // Who looks for something else has seen it.
  write("nothing like it");
  await shows();
  expect(window.location.search).not.toContain("row");
  await app.press("Clear search");
  await shows(...EVERY);
});

it("comes from the updates with those whose templates have changed", async () => {
  goTo("/projects?settings=updates");
  await app.press("1 sandbox has a newer template");
  await shows("Asleep", "python-3c");
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
  expect(window.location.pathname).toBe("/sandboxes");
  await app.press("Remove filter Update: Template has changed");
  await shows(...EVERY);
});

it("keeps the dialog of one that moves to another group", async () => {
  await app.press("More for node-1a");
  await app.press("Delete…");
  await app.until("the question", () => document.querySelector("[role=dialog]") !== null);
  all = [made("node-1a", "tides", { state: "hot", wanted: "hot" }), ...all.slice(1)];
  app.server.tell("changes.watch", [["machines"]]);
  await shows("In trouble", "node-4d", "Awake", "node-2b", "node-1a", "Asleep", "python-3c", "Archived", "node-5e");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Delete node-1a?");
  await app.press("Cancel");
});

it("keeps what is written in the dialog of one that the filter would leave out by now", async () => {
  all = [made("node-1a", "tides"), ...all.slice(1)];
  app.server.tell("changes.watch", [["machines"]]);
  await choose("Filter", "Asleep");
  await shows("Asleep", "python-3c", "node-1a");
  await app.press("More for node-1a");
  await app.press("Size…");
  const memory = await app.fill("Memory, GB", "8");
  all = [made("node-1a", "tides", { state: "hot", wanted: "hot" }), ...all.slice(1)];
  app.server.tell("changes.watch", [["machines"]]);
  await shows("Awake", "node-1a", "Asleep", "python-3c");
  expect([memory.isConnected, memory.value]).toEqual([true, "8"]);
  await app.press("Cancel");
  await app.press("Remove filter State: Asleep");
  await choose("Filter", "Asleep");
  await shows("Asleep", "python-3c");
  await app.press("Remove filter State: Asleep");
});

const work = () =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((one) => one.textContent.startsWith("work"));

it("makes another one, and has only those of the zone that is shown", async () => {
  await app.press("Add to Sandboxes");
  await app.press("node");
  await app.until("the new one", () => rowOf("node-6x") !== null);
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  await app.until("the zones", () => work() !== undefined);
  work()?.click();
  await shows("Archived", "node-5e");
  expect(window.location.pathname).toBe("/sandboxes");
  goTo("/environments");
  await app.sees("1 sandbox");
  // The page that it leads to would have none.
  goTo("/environments?settings=updates");
  await app.until(
    "the updates",
    () => document.querySelector("[role=dialog]")?.textContent.includes("Updates") === true,
  );
  expect(document.querySelector("[role=dialog]")?.textContent).not.toContain("a newer template");
});
