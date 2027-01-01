import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { Places } from "#/components/rows/Equipment.tsx";

import { ENV, refOf } from "@loft/domain/Equipment";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId, TemplateId } from "@loft/domain/Template";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it } from "vite-plus/test";

// What the row of a thread on a phone says of where it works. There is no layout here: what gives way is not seen.

const spec = (cpus: number, memoryMb: number): Machine["spec"] => ({
  provider: ProviderId.make("folders"),
  image: "debian",
  cpus,
  memoryMb,
  setup: "",
  folders: ["~/work"],
  retention: {},
});

const machine = (id: string, cpus: number, memoryMb: number): Machine => ({
  environmentId: EnvironmentId.make(id),
  spec: spec(cpus, memoryMb),
  fromTemplate: spec(1, 1024),
  projectId: null,
  kept: true,
  state: "cold",
  wanted: "cold",
  keepsPrograms: false,
  isAway: false,
  problem: null,
  archive: null,
  heldUntil: null,
  next: null,
});

const place = (name: string, target: Environment["target"]): Environment => ({
  id: EnvironmentId.make(name),
  name,
  target,
  zones: { _tag: "All", except: [] },
});

const MADE = { _tag: "Made", templateId: TemplateId.make("node") } as const;
const NAMED_MADE = { _tag: "Made", templateId: TemplateId.make("node"), isNamed: true } as const;

let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "charts", "piers", "boats", "berths", "docks", "quays"], (server) => {
    server.answer("environments.list", () => [
      place("harbor", { _tag: "Ssh", host: "harbor.example" }),
      place("node-7ee5", MADE),
      place("node-6f6e", MADE),
      place("api-box", NAMED_MADE),
    ]);
    server.answer("machines.list", () => [
      machine("node-7ee5", 2, 4096),
      machine("node-6f6e", 4, 1536),
      machine("api-box", 2, 4096),
    ]);
  });

  app.workOn("tides", "node-6f6e");
  app.workOn("charts", "harbor", "node-7ee5");
  app.workOn("piers", "node-6f6e", "node-7ee5");
  app.workOn("docks", "api-box");
  app.workOn("quays", "harbor", "api-box");

  await app.until(
    "where they work",
    () => row("piers")?.querySelector(".lucide-server, .lucide-cpu") instanceof Element,
  );
});

const row = (name: string) =>
  [...document.querySelectorAll("section a")].find(({ textContent }) => textContent.startsWith(name));

/** The name that is seen, and what is seen for one that is heard. */
const shown = (name: string, heard: string) => ({
  hasName: row(name)?.textContent.includes("node-"),
  size: row(name)?.querySelector(`[aria-label="${heard}"]`)?.textContent,
});

it("shows how large a sandbox is now in place of its name, which is still heard", () => {
  expect(shown("tides", "node-6f6e, 4 CPU, 1.5 GB")).toEqual({ hasName: false, size: "41.5 GB" });
});

it("shows the custom name of a named sandbox instead of its CPU and RAM", () => {
  const target = row("docks");
  expect(target?.textContent).toContain("api-box");
  expect(target?.querySelector(".lucide-server")).toBeInstanceOf(Element);
  expect(target?.querySelector(".lucide-cpu")).toBeNull();
});

it("keeps a renamed sandbox accessible beside a server in normal and compact rows", () => {
  const target = row("quays");
  expect(target?.textContent).toContain("harbor, api-box");
  expect(target?.querySelector(".lucide-cpu")).toBeNull();

  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    createElement(Places, { compact: true, names: ["harbor", "api-box"], sandboxes: [] }),
  );
  expect(host.querySelector(".truncate")?.textContent).toBe("harbor");
  expect(host.querySelector('span[aria-hidden="true"]')?.textContent).toBe("+1");
  expect(host.querySelector(".sr-only")?.textContent).toBe(", api-box");
});

it("keeps the name of what a person has named, before the size of a sandbox", () => {
  expect(shown("charts", "node-7ee5, 2 CPU, 4 GB")).toEqual({ hasName: false, size: "24 GB" });
  expect(row("charts")?.textContent).toContain("harbor24 GB");
});

it("shows the one with the most memory of several sandboxes, and how many more there are", () => {
  const both = "node-7ee5, 2 CPU, 4 GB; node-6f6e, 4 CPU, 1.5 GB";
  expect(shown("piers", both)).toEqual({ hasName: false, size: "24 GB+1" });
});

it("keeps the sandbox of a thread when the row comes to stand for a project", async () => {
  app.know("boats", { equipment: [{ ref: refOf(ENV, "node-7ee5"), isHere: true, by: "person" }] });
  await app.until("the sandbox of the thread", () => row("boats")?.textContent.includes("24 GB") === true);

  app.fork("boats");
  await app.until("a project", () => row("boats")?.textContent.includes("2 threads") === true);

  expect(row("boats")?.textContent).toContain("24 GB");
});

it("keeps the environment beside a question in Needs you", async () => {
  app.workOn("berths", "harbor");
  await app.until("the server", () => row("berths")?.textContent.includes("harbor") === true);

  app.ask("berths", "call", {
    _tag: "Questions",
    questions: [{ name: "Berth", question: "Which berth is free?", choices: [], several: false }],
    isAwaited: true,
  });

  await app.until("the question", () => row("berths")?.textContent.includes("Which berth is free?") === true);
  expect(row("berths")?.textContent).toContain("harbor");
});
