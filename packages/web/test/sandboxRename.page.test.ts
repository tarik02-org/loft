import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import type { Machine, ShownProvider } from "@loft/domain/Machine";
import { ProjectId } from "@loft/domain/Project";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import { beforeAll, expect, it } from "vite-plus/test";

import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

const PERSONAL_ID = ZoneId.make("personal");
const PROVIDER = ProviderId.make("microsandbox:1");
const TEMPLATE_ID = TemplateId.make("sandbox-generic");
const SPEC = {
  provider: PROVIDER,
  image: "ghcr.io/tarik02/containers/sandbox-generic:nightly",
  cpus: 2,
  memoryMb: 4096,
  setup: "",
  folders: ["~/work"],
  retention: {},
} as const;

const TEMPLATE: Template = {
  ...SPEC,
  id: TEMPLATE_ID,
  name: TemplateName.make("sandbox-generic"),
  zones: ALL_ZONES,
};

const SHOWN_PROVIDER: ShownProvider = {
  id: PROVIDER,
  name: "microsandbox on nimbus",
  can: { suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] },
  gives: [],
  copies: "always",
  made: 2,
  problem: null,
  since: null,
};

interface Made {
  readonly environment: Environment;
  readonly machine: Machine;
}

const made = (id: string, name: string, projectId: ProjectId | null, isNamed?: true): Made => {
  const environmentId = EnvironmentId.make(id);
  return {
    environment: {
      id: environmentId,
      name: EnvironmentName.make(name),
      target: { _tag: "Made", templateId: TEMPLATE_ID, ...(isNamed ? { isNamed } : {}) },
      zones: onlyIn(PERSONAL_ID),
    },
    machine: {
      environmentId,
      spec: SPEC,
      fromTemplate: SPEC,
      projectId,
      kept: projectId === null,
      state: "hot",
      wanted: "hot",
      keepsPrograms: true,
      isAway: false,
      problem: null,
      heldUntil: null,
      archive: null,
      next: null,
    },
  };
};

let all: ReadonlyArray<Made> = [
  made("env-auto", "sandbox-generic-7ee5", ProjectId.make("project of AutoBox")),
  made("env-taken", "billing-worker", ProjectId.make("project of NamedBox"), true),
];

let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["AutoBox", "NamedBox"], (loft) => {
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("environments.list", () => all.map(({ environment }) => environment));
    loft.answer("machines.list", () => all.map(({ machine }) => machine));
    loft.answer("machines.templates", () => [TEMPLATE]);
    loft.answer("machines.providers", () => [SHOWN_PROVIDER]);
    loft.answer("environments.update", ({ environmentId, ...saved }) => {
      if (all.some(({ environment }) => environment.id !== environmentId && environment.name === saved.name)) {
        throw new Rejected({ reason: "NameTaken", detail: `There is already an environment named ${saved.name}` });
      }
      const next = all.find(({ environment }) => environment.id === environmentId);
      if (next === undefined) {
        throw new Rejected({ reason: "Invalid", detail: "Not found" });
      }
      const updated: Environment = {
        ...next.environment,
        ...saved,
        target:
          saved.target._tag === "Made"
            ? { ...saved.target, ...(next.environment.name !== saved.name ? { isNamed: true } : {}) }
            : saved.target,
      };
      all = all.map((one) =>
        one.environment.id === environmentId ? { environment: updated, machine: one.machine } : one,
      );
      return updated;
    });
  });
  app.workOn("AutoBox", "env-auto");
  app.workOn("NamedBox", "env-taken");
});

const sidebarRow = (title: string) =>
  [...document.querySelectorAll<HTMLElement>("nav[aria-label=Projects] a")].find((one) =>
    one.textContent.includes(title),
  );

it("shows CPU/RAM for unnamed sandboxes, custom name for named sandboxes, and renames from the Sandboxes menu", async () => {
  // Enable Balanced desktop sidebar rows so environment tokens render in the sidebar.
  window.history.pushState(null, "", "/?settings=appearance&row=part:rows");
  await app.press("Balanced");

  await app.until("both sidebar rows with environments", () => {
    const auto = sidebarRow("AutoBox")?.textContent ?? "";
    const named = sidebarRow("NamedBox")?.textContent ?? "";
    return auto.includes("4 GB") && named.includes("billing-worker");
  });

  // Unnamed sandbox shows CPU/RAM (2 and 4 GB), not its auto-generated name.
  const autoRow = sidebarRow("AutoBox");
  expect(autoRow?.textContent).toContain("4 GB");
  expect(autoRow?.textContent).not.toContain("sandbox-generic-7ee5");

  // Named sandbox shows its custom name instead of CPU/RAM.
  const namedRow = sidebarRow("NamedBox");
  expect(namedRow?.textContent).toContain("billing-worker");
  expect(namedRow?.textContent).not.toContain("4 GB");

  // Navigate to Sandboxes page and rename the auto-named sandbox.
  window.history.pushState(null, "", "/sandboxes");
  await app.until("sandbox row", () => document.querySelector("[data-setting='env-auto']") !== null);

  await app.press("More for sandbox-generic-7ee5");
  await app.until("Rename entry", () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].some((one) => one.textContent.includes("Rename…")),
  );
  [...document.querySelectorAll<HTMLElement>("[role=menuitem]")]
    .find((one) => one.textContent.includes("Rename…"))
    ?.click();

  await app.until(
    "Rename dialog",
    () => document.querySelector("[role=dialog]")?.textContent.includes("Rename sandbox-generic-7ee5") === true,
  );

  const input = document.querySelector<HTMLInputElement>("[role=dialog] input[name=name]");
  expect(input).not.toBeNull();
  if (input === null) {
    return;
  }

  // Duplicate name is rejected and shown inline.
  typeInto(input, "billing-worker");
  await app.press("Rename");
  await app.until(
    "duplicate error",
    () =>
      document.querySelector("[role=dialog]")?.textContent.includes("already an environment named billing-worker") ===
      true,
  );

  // Valid new name succeeds and updates both Sandboxes list and sidebar row card.
  typeInto(input, "api-dev");
  await app.press("Rename");
  await app.until("dialog closed", () => document.querySelector("[role=dialog]") === null);

  expect(app.server.asked("environments.update").at(-1)).toMatchObject({
    environmentId: EnvironmentId.make("env-auto"),
    name: "api-dev",
    target: { _tag: "Made", templateId: TEMPLATE_ID, isNamed: true },
  });

  await app.until(
    "sidebar updated to custom name",
    () => sidebarRow("AutoBox")?.textContent.includes("api-dev") === true,
  );
  expect(sidebarRow("AutoBox")?.textContent).not.toContain("4 GB");
});
