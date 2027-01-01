import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine, ShownProvider } from "@loft/domain/Machine";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ProjectId } from "@loft/domain/Project";
import { TerminalId } from "@loft/domain/Terminal";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

const shownTerminals = new Array<TerminalId>();
vi.mock("../src/components/dock/TerminalView.tsx", () => ({
  TerminalView: ({ terminalId }: { readonly terminalId: TerminalId }) => {
    shownTerminals.push(terminalId);
    return null;
  },
}));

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
      fromTemplate: spec,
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
    loft.answer("environments.update", ({ environmentId, ...saved }) => {
      if (all.some(({ environment }) => environment.id !== environmentId && environment.name === saved.name)) {
        throw new Error("This name is taken");
      }
      all = all.map((one) =>
        one.environment.id === environmentId ? { ...one, environment: { ...one.environment, ...saved } } : one,
      );
      const updated = all.find(({ environment }) => environment.id === environmentId)?.environment;
      if (updated === undefined) {
        throw new Error("Not found");
      }
      return updated;
    });
    loft.answer("terminals.open", ({ projectId, environmentId }) => ({
      id: TerminalId.make(`term-${environmentId}`),
      environmentId,
      projectId,
      threadId: null,
      callId: null,
      title: String(environmentId).slice(3),
      state: "running" as const,
      exitCode: null,
    }));
    loft.answer("terminals.openAlone", ({ environmentId }) => TerminalId.make(`alone-${environmentId}`));
    loft.answer("terminals.closeAlone", () => undefined);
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
  expect(document.querySelector("nav[aria-label=Pages] button")?.textContent).toBe("Show more. Not working");
  expect(text()).not.toContain("node-1a");
  await app.press("5 sandboxes");
  await shows(...EVERY);
  expect(window.location.pathname).toBe("/sandboxes");
  expect(document.querySelector("nav[aria-label=Pages] a[href*=sandboxes]")?.textContent).toBe(
    "Sandboxes. Not working",
  );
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
  expect(document.querySelector("nav[aria-label=Pages] a[href*=sandboxes]")?.textContent).toBe("Sandboxes");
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

const menuEntries = () =>
  [...document.querySelectorAll("[role=menu][data-open] [role=menuitem]")].map((one) => one.textContent);
const pressMenu = (label: string) => {
  const item = [...document.querySelectorAll<HTMLElement>("[role=menu][data-open] [role=menuitem]")].find((one) =>
    one.textContent.startsWith(label),
  );
  if (item === undefined) {
    throw new Error(`No menu item starting with ${label}`);
  }
  flushSync(() => {
    item.click();
  });
};
const closeMenu = async () => {
  flushSync(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await app.until("menu closed", () => document.querySelector("[role=menu][data-open]") === null);
};

it("offers Terminal in the menu for awake and asleep sandboxes, and hides it for archived or failed ones", async () => {
  // Switch back to personal zone so all sandboxes are visible.
  goTo("/sandboxes");
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  await app.until("personal zone", () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].some((one) =>
      one.textContent.startsWith("personal"),
    ),
  );
  [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")]
    .find((one) => one.textContent.startsWith("personal"))
    ?.click();
  await app.until("node-2b row", () => rowOf("node-2b") !== null);

  // Awake sandbox offers Terminal without wake detail.
  await app.press("More for node-2b");
  await app.until("menu for node-2b", () => menuEntries().length > 0);
  expect(menuEntries()).toContain("Terminal");
  await closeMenu();

  // Failed-create sandbox hides Terminal.
  await app.press("More for node-4d");
  await app.until("menu for node-4d", () => menuEntries().some((one) => one.includes("Try again")));
  expect(menuEntries().some((one) => one.startsWith("Terminal"))).toBe(false);
  await closeMenu();

  // Asleep project sandbox offers Terminal with "Wakes it up" and opens a terminal tab in its project.
  await app.press("More for python-3c");
  await app.until("menu for python-3c", () => menuEntries().some((one) => one.startsWith("Terminal")));
  expect(menuEntries().find((one) => one.startsWith("Terminal"))).toContain("Wakes it up");
  app.server.withhold("terminals.open");
  pressMenu("Terminal");
  await app.until("waiting for wake", () => app.server.asked("terminals.open").length === 1);
  expect(app.server.asked("terminals.open").at(-1)).toMatchObject({
    projectId: ProjectId.make("project of charts"),
    environmentId: EnvironmentId.make("id-python-3c"),
  });

  // Ask for another terminal in the same project before the first sandbox wakes.
  goTo(`${window.location.pathname}?terminal=id-node-2b`);
  await app.until("both requested", () => app.server.asked("terminals.open").length === 2);
  app.server.giveNow("terminals.open");
  await app.until("both opened", () =>
    ["python-3c", "node-2b"].every((name) => shownTerminals.includes(TerminalId.make(`term-id-${name}`))),
  );

  // Standalone sandbox (no project) opens a terminal page of its own and can be ended.
  goTo("/sandboxes");
  await app.until("node-6x row", () => rowOf("node-6x") !== null);
  await app.press("More for node-6x");
  await app.until("menu for node-6x", () => menuEntries().some((one) => one.startsWith("Terminal")));
  pressMenu("Terminal");
  await app.until("standalone terminal opened", () => shownTerminals.includes(TerminalId.make("alone-id-node-6x")));
  expect(window.location.pathname).toBe("/sandboxes/id-node-6x/terminal");
  // Switching straight from an open standalone terminal to an archived sandbox resets state and does not show the old terminal.
  const openedBeforeSwitch = app.server.asked("terminals.openAlone").length;
  goTo("/sandboxes/id-node-5e/terminal");
  await app.sees("Back to sandboxes");
  expect(app.server.asked("terminals.openAlone").length).toBe(openedBeforeSwitch);
  goTo("/sandboxes/id-node-6x/terminal");
  await app.until(
    "back on standalone terminal",
    () => app.server.asked("terminals.openAlone").length > openedBeforeSwitch,
  );
  await app.press("End");
  await app.until(
    "end confirm",
    () => document.querySelector("[role=dialog]")?.textContent.includes("End the shell?") === true,
  );
  await app.press("End");
  await app.until("back on sandboxes", () => window.location.pathname === "/sandboxes");
  expect(app.server.asked("terminals.closeAlone").at(-1)).toEqual({
    environmentId: EnvironmentId.make("id-node-6x"),
  });

  // Archived sandbox in work zone hides Terminal.
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  await app.until("work zone", () => work() !== undefined);
  work()?.click();
  await app.until("node-5e row", () => rowOf("node-5e") !== null);
  await app.press("More for node-5e");
  await app.until("menu for node-5e", () => menuEntries().some((one) => one.includes("Wake up")));
  expect(menuEntries().some((one) => one.startsWith("Terminal"))).toBe(false);
  await closeMenu();

  // Visiting an archived sandbox's terminal URL directly does not open or restore it.
  const openedBefore = app.server.asked("terminals.openAlone").length;
  goTo("/sandboxes/id-node-5e/terminal");
  await app.sees("Back to sandboxes");
  expect(app.server.asked("terminals.openAlone").length).toBe(openedBefore);
});

it("renames a sandbox from its row menu and validates uniqueness", async () => {
  goTo("/sandboxes");
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  await app.until("personal zone", () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].some((one) =>
      one.textContent.startsWith("personal"),
    ),
  );
  [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")]
    .find((one) => one.textContent.startsWith("personal"))
    ?.click();
  await app.until("node-2b row", () => rowOf("node-2b") !== null);

  await app.press("More for node-2b");
  await app.until("rename entry", () => menuEntries().includes("Rename…"));
  pressMenu("Rename…");
  await app.until(
    "rename dialog",
    () => document.querySelector("[role=dialog]")?.textContent.includes("Rename node-2b") === true,
  );

  const input = document.querySelector<HTMLInputElement>("[role=dialog] input[name=name]");
  expect(input?.value).toBe("node-2b");
  expect(input?.getAttribute("pattern")).toBe("[a-z0-9][a-z0-9\\-]*");
  expect(input?.getAttribute("maxlength")).toBe("41");

  // Unchanged name closes without calling environments.update.
  const callsBefore = app.server.asked("environments.update").length;
  await app.press("Rename");
  await app.until("dialog closed", () => document.querySelector("[role=dialog]") === null);
  expect(app.server.asked("environments.update").length).toBe(callsBefore);

  // Duplicate name shows an error and keeps the dialog open.
  await app.press("More for node-2b");
  await app.until("rename entry again", () => menuEntries().includes("Rename…"));
  pressMenu("Rename…");
  await app.until("rename dialog again", () => document.querySelector("[role=dialog] input[name=name]") !== null);
  const nameInput = document.querySelector<HTMLInputElement>("[role=dialog] input[name=name]");
  if (nameInput === null) {
    throw new Error("Expected name input");
  }
  typeInto(nameInput, "node-1a");
  await app.press("Rename");
  await app.until(
    "duplicate error",
    () => document.querySelector("[role=dialog]")?.textContent.includes("This name is taken") === true,
  );

  // Valid new name saves with isNamed: true and updates the row.
  typeInto(nameInput, "api-box");
  await app.press("Rename");
  await app.until("dialog closed after rename", () => document.querySelector("[role=dialog]") === null);
  expect(app.server.asked("environments.update").at(-1)).toMatchObject({
    environmentId: EnvironmentId.make("id-node-2b"),
    name: "api-box",
    target: { _tag: "Made", templateId: TemplateId.make("node"), isNamed: true },
  });
  await app.until("updated row name", () => rowOf("node-2b")?.textContent.includes("api-box") === true);
});
