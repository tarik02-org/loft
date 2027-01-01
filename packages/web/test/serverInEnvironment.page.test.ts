import { openApp } from "./app.ts";
import { finishDrawing, typeInto } from "./draw.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { McpAt, McpServer } from "@loft/domain/McpServer";
import { NO_ZONE } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

const STUDIO = EnvironmentId.make("00000000-0000-4000-8000-0000000000aa");
let tried: ReadonlyArray<McpAt> = [];
let servers: ReadonlyArray<McpServer> = [];
let problem: string | null = null;
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("environments.list", () => [{ id: STUDIO, name: "studio", target: { _tag: "Local" }, zones: NO_ZONE }]);
  loft.answer("mcp.list", () => servers);
  loft.answer("mcp.status", () => ({ problem: null, about: null }));
  loft.answer("mcp.try", ({ at }) => {
    tried = [...tried, at];
    return {
      problem: problem === null ? null : { kind: "Unreachable", text: problem },
      about: null,
      page: null,
      place: null,
      scopes: [],
      redirectUrl: "",
    };
  });
  loft.answer("mcp.create", ({ level: _level, newId: _newId, signIn: _signIn, ...server }) => {
    const made: McpServer = { title: server.name, ...server, signIn: { _tag: "None" } };
    servers = [...servers, made];
    return made;
  });
});

const front = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const says = () => front()?.textContent ?? "";
/** In the dialog that lies over the settings. */
const press = async (name: string) => {
  const found = () =>
    [...(front()?.querySelectorAll<HTMLElement>("button, [role=radio]") ?? [])].find(
      (one) => one.textContent.trim() === name,
    );
  await app.until(name, () => found() !== undefined);
  flushSync(() => {
    found()?.click();
  });
};
/** By what it is called, or by what it says while it is empty. */
const fill = async (name: string, text: string) => {
  const field = () =>
    [...(front()?.querySelectorAll("input") ?? [])].find(
      (one) => one.getAttribute("aria-label") === name || one.placeholder === name,
    );
  await app.until(name, () => field() !== undefined);
  flushSync(() => {
    const found = field();
    if (found !== undefined) {
      typeInto(found, text);
    }
  });
};
const nameNow = () => front()?.querySelector<HTMLInputElement>("input[name=name]")?.value;
const submit = () => {
  flushSync(() => {
    front()?.querySelector("form")?.requestSubmit();
  });
};

beforeEach(async () => {
  [tried, servers, problem] = [[], [], null];
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["mcpServers"]]);
  await app.until("no settings", () => front() === undefined);
});

it("keeps the first setup form open when the server appears before sign-in finishes", async () => {
  window.history.pushState(null, "", "/connections");
  await app.press("Connect MCP server");
  await fill("Tracker", "Tides");
  servers = [
    {
      name: McpServerName.make("tides"),
      title: "Tides",
      at: atAddress("https://tides.example/mcp"),
      signIn: { _tag: "None" },
      zones: NO_ZONE,
    },
  ];
  app.server.tell("changes.watch", [["mcpServers"]]);
  await app.until(
    "the new connection",
    () => document.querySelector("[data-anchor=connections]")?.textContent.includes("Tides") === true,
  );
  expect(nameNow()).toBe("tides");
});

const inEnvironment = async () => {
  window.history.pushState(null, "", "/connections?section=mcp");
  await app.until("the page", () => document.querySelector("[data-anchor=connections]") !== null);
  await app.press("Connect MCP server");
  await app.until("the form", () => says().includes("New MCP server"));
  await fill("Tracker", "Припливи");
  await press("In an environment");
};

it("adds a command with its folder and variables, also one that does not work yet", async () => {
  await inEnvironment();
  problem = "It can't be reached: it ended with exit code 1.";
  await fill("npx -y @example/mcp-server", "node dist/server.js");
  await fill("Where commands start", "~/tides");
  await press("Add a value");
  await fill("Name of the variable", "TIDE");
  await fill("Value of the variable", "high");
  submit();
  await app.until("what is wrong", () => says().includes("exit code 1"));
  // The form is drawn before its button does the other thing.
  finishDrawing();
  submit();
  const at: McpAt = {
    _tag: "Command",
    environmentId: STUDIO,
    command: "node dist/server.js",
    folder: "~/tides",
    variables: { TIDE: "high" },
    credentials: {},
  };
  await app.until("the server", () => servers.length === 1);
  expect(tried).toEqual([at]);
  expect(servers[0]?.at).toEqual(at);
  await app.until(
    "its row",
    () =>
      document.querySelector("[data-anchor=connections]")?.textContent.includes("node dist/server.js in studio") ===
      true,
  );
});

it("makes the name of the title, until somebody writes another one", async () => {
  await inEnvironment();
  await press("An address in it");
  await fill("http://localhost:3000/mcp", "http://localhost:3000/mcp");
  expect(nameNow()).toBe("pryplyvy");
  await fill("tracker", "tides");
  await fill("Tracker", "Припливи й відпливи");
  expect(nameNow()).toBe("tides");
  submit();
  await app.until("the server", () => servers.length === 1);
  expect(servers[0]).toMatchObject({ name: "tides", title: "Припливи й відпливи" });
  await app.until(
    "its row",
    () => document.querySelector("[data-anchor=connections]")?.textContent.includes("Припливи й відпливи") === true,
  );
});

it("adds an address there", async () => {
  await inEnvironment();
  await press("An address in it");
  await fill("http://localhost:3000/mcp", "http://localhost:3000/mcp");
  submit();
  await app.until("the server", () => servers.length === 1);
  expect(servers[0]?.at).toEqual({
    _tag: "AddressThere",
    environmentId: STUDIO,
    url: "http://localhost:3000/mcp",
  });
});
