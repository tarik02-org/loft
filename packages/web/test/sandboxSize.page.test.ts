import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Machine, RenewMachine, ResizeMachine, ShownProvider } from "@loft/domain/Machine";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { MachineSpec, Template } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// Its server has room for 4 CPUs while it runs, and starts it anew for more.
const SPEC: MachineSpec = {
  provider: ProviderId.make("microsandbox:1"),
  image: "debian",
  cpus: 2,
  memoryMb: 4096,
  setup: "",
  folders: ["~/work"],
  retention: {},
};
let machine: Machine = {
  environmentId: EnvironmentId.make("tide"),
  spec: SPEC,
  fromTemplate: SPEC,
  projectId: null,
  kept: true,
  state: "hot",
  wanted: "hot",
  keepsPrograms: true,
  isAway: false,
  problem: null,
  heldUntil: null,
  archive: null,
  next: null,
};
const HERE: Environment = {
  id: machine.environmentId,
  name: EnvironmentName.make("tide-7f3a"),
  target: { _tag: "Made", templateId: TemplateId.make("t") },
  zones: NO_ZONE,
};
const provider: ShownProvider = {
  id: machine.spec.provider,
  name: "microsandbox on attic",
  can: { suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] },
  most: { cpus: 8 },
  gives: [],
  copies: "always",
  made: 1,
  problem: null,
  since: null,
};
const asked: Array<ResizeMachine> = [];
const renewed: Array<RenewMachine["may"]> = [];
/** What its template says by now. */
let templates: Template = {
  ...SPEC,
  id: TemplateId.make("t"),
  name: TemplateName.make("tide"),
  zones: NO_ZONE,
};
const app = await openApp(["garden"], (loft) => {
  loft.answer("computers.waiting", () => []);
  loft.answer("environments.vitals", () => [[]]);
  loft.answer("environments.list", () => [HERE]);
  loft.answer("machines.providers", () => [provider]);
  loft.answer("machines.list", () => [machine]);
  loft.answer("machines.templates", () => [templates]);
  loft.answer("machines.renew", ({ may }) => {
    renewed.push(may);
    return "anew" as const;
  });
  loft.answer("machines.resize", ({ environmentId: _environmentId, ...wanted }) => {
    asked.push(wanted);
    const { size, may } = wanted;
    const cost = size.cpus > 4 ? ("restart" as const) : ("live" as const);
    if (may !== "ask" && !(cost === "restart" && may === "live")) {
      machine = { ...machine, spec: { ...machine.spec, ...size } };
    }
    return cost;
  });
});

/** What was not only asked. */
const done = () => asked.filter(({ may }) => may !== "ask");
const rowText = () => document.querySelector("main")?.textContent ?? "";
const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const field = (label: string) =>
  [...document.querySelectorAll<HTMLLabelElement>("[role=dialog] label")]
    .find(({ textContent }) => textContent.startsWith(label))
    ?.querySelector("input");
const type = (label: string, text: string) => {
  const input = field(label);
  if (input !== null && input !== undefined) {
    flushSync(() => {
      typeInto(input, text);
    });
  }
};
const openSize = async () => {
  await app.press("More for tide-7f3a");
  await app.press("Size…");
  await app.until("the dialog", () => dialog().includes("Size of tide-7f3a"));
};

it("says before what another size of a sandbox costs, and changes it", async () => {
  window.history.pushState(null, "", "/sandboxes");
  await openSize();
  expect(["CPU", "Memory", "Disk"].map((label) => field(label)?.value)).toEqual(["2", "4", "32"]);
  expect([field("CPU")?.max, field("Disk")?.min]).toEqual(["8", "32"]);
  type("Memory", "8");
  await app.until("that it costs nothing", () => dialog().includes("Programs in it keep running."));
  type("CPU", "6");
  await app.until("that it restarts", () => dialog().includes("It restarts, and programs in it stop."));
  expect(done()).toEqual([]);
  await app.press("Save and restart");
  await app.until("it closed", () => dialog() === "");
  expect(done().at(-1)).toEqual({ size: { cpus: 6, memoryMb: 8192, diskGb: 32 }, may: "restart" });
  expect(machine.spec).toMatchObject({ cpus: 6, memoryMb: 8192 });
});

it("allows nothing that would cost more than it has said", async () => {
  await openSize();
  await app.until("the size of now", () => field("CPU")?.value === "6");
  type("CPU", "3");
  await app.until("that it costs nothing", () => dialog().includes("Programs in it keep running."));
  await app.press("Save");
  await app.until("it closed", () => dialog() === "");
  expect(done().at(-1)).toEqual({ size: { cpus: 3, memoryMb: 8192, diskGb: 32 }, may: "live" });
});

const mark = () => document.querySelector("main [aria-label='Its template has changed']");

it("shows that a template has changed, and what is lost by an update to it", async () => {
  await app.until("the row", () => rowText().includes("Kept for good"));
  expect(mark()).toBeNull();
  templates = { ...templates, image: "debian:14" };
  app.server.tell("changes.watch", [["machineTemplates"]]);
  await app.until("the sign", () => mark() !== null);
  await app.press("More for tide-7f3a");
  await app.press("Update to the template…");
  await app.until("what is lost", () => dialog().includes("It's made anew. Only ~/work stays"));
  expect(dialog()).toContain("Image debian → debian:14");
  expect(renewed.every((may) => may === "ask")).toBe(true);
  await app.press("Make anew");
  await app.until("it closed", () => dialog() === "");
  expect(renewed.filter((may) => may !== "ask")).toEqual(["anew"]);
});
