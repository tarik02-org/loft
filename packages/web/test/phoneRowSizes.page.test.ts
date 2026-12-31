import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId, TemplateId } from "@loft/domain/Template";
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

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "charts", "piers"], (server) => {
    server.answer("environments.list", () => [
      place("harbor", { _tag: "Ssh", host: "harbor.example" }),
      place("node-7ee5", MADE),
      place("node-6f6e", MADE),
    ]);
    server.answer("machines.list", () => [machine("node-7ee5", 2, 4096), machine("node-6f6e", 4, 1536)]);
  });
  app.workOn("tides", "node-6f6e");
  app.workOn("charts", "harbor", "node-7ee5");
  app.workOn("piers", "node-6f6e", "node-7ee5");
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

it("keeps the name of what a person has named, before the size of a sandbox", () => {
  expect(shown("charts", "node-7ee5, 2 CPU, 4 GB")).toEqual({ hasName: false, size: "24 GB" });
  expect(row("charts")?.textContent).toContain("harbor24 GB");
});

it("shows the one with the most memory of several sandboxes, and how many more there are", () => {
  const both = "node-7ee5, 2 CPU, 4 GB; node-6f6e, 4 CPU, 1.5 GB";
  expect(shown("piers", both)).toEqual({ hasName: false, size: "24 GB+1" });
});
