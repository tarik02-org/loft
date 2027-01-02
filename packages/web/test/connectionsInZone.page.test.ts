import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { keepZone } from "@loft/client/finding/shownZone";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import type { Service } from "@loft/domain/Connection";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { McpServer } from "@loft/domain/McpServer";
import { PluginId } from "@loft/domain/Plugin";
import { ProviderName } from "@loft/domain/Provider";
import type { Provider } from "@loft/domain/Provider";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { SERVICE, ServerId } from "@loft/plugin-aperture/Browser";
import { SlackRpcs } from "@loft/plugin-slack/SlackRpcs";
import { WorkspaceId } from "@loft/plugin-slack/Workspace";
import type { Workspace } from "@loft/plugin-slack/Workspace";
import { BotId } from "@loft/plugin-telegram/Bot";
import type { TelegramBot } from "@loft/plugin-telegram/Bot";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { beforeEach, expect, it } from "vite-plus/test";

// What is connected is the same everywhere, and a zone lists what it can use of it.

const zoneOf = (id: string, name: string, more: Partial<Zone> = {}): Zone => ({
  id: ZoneId.make(id),
  name,
  isUsual: name === "Work",
  settings: {},
  ...more,
});
const WORK = zoneOf("00000000-0000-4000-8000-0000000000aa", "Work", { settings: { providers: { gateway: false } } });
const HOME = zoneOf("00000000-0000-4000-8000-0000000000bb", "Home");
const EMPTY = zoneOf("00000000-0000-4000-8000-0000000000cc", "Empty", {
  settings: { providers: { gateway: false, plan: false } },
});

const credentialIn = (ref: string, zones: ReadonlyArray<Zone>): Credential => ({
  ref: CredentialRef.make(ref),
  kind: "secret",
  description: "",
  zones: onlyIn(...zones.map(({ id }) => id)),
});
const CREDENTIALS = [
  credentialIn("loft/both", [WORK, HOME, EMPTY]),
  credentialIn("loft/work", [WORK]),
  credentialIn("loft/home", [HOME]),
];
const servers = ["both", "work", "home"].map((name) => ({
  id: ServerId.make(name),
  name,
  address: "https://aperture.example",
  credential: CredentialRef.make(`loft/${name}`),
  account: `Bot of ${name}`,
  place: null,
}));
const APERTURE: Service = {
  id: ServiceId.make(SERVICE),
  name: "Aperture",
  address: "https://aperture.example",
  isElsewhere: true,
  methods: [{ _tag: "Token", id: MethodId.make("token"), name: "Token", hint: "", page: null }],
};
const providerOf = (name: string): Provider => ({
  name: ProviderName.make(name),
  baseUrl: `https://${name}.example`,
  protocol: null,
  credential: null,
  ownsKey: false,
  headers: [],
  offersAll: true,
  variable: null,
  models: [],
});

const mcpServerOf = (name: string, zones: ReadonlyArray<Zone>): McpServer => ({
  name: McpServerName.make(name),
  title: name,
  at: atAddress(`https://${name}.example/mcp`),
  signIn: { _tag: "None" },
  zones: onlyIn(...zones.map(({ id }) => id)),
});
const botOf = (username: string, zone: Zone): TelegramBot => ({
  id: BotId.make(username),
  accountId: username,
  username,
  name: username,
  zoneId: zone.id,
  token: CredentialRef.make("loft/both"),
  keptDays: null,
  hearsMentions: true,
  problem: null,
});
const workspaceOf = (name: string, zone: Zone): Workspace => ({
  id: WorkspaceId.make(name),
  teamId: name,
  name,
  way: "socket",
  zoneId: zone.id,
  botToken: CredentialRef.make("loft/both"),
  appToken: null,
  address: null,
  problem: null,
});
const running = (id: string, name: string) => ({ ...coding, id: PluginId.make(id), name });

const ALL = [HOME, WORK, EMPTY];
let zones = ALL;
let credentials = CREDENTIALS;
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("zones.list", () => zones);
  loft.answer("policies.list", () => []);
  loft.answer("plugins.watch", () => [
    [running("aperture", "Aperture"), running("telegram", "Telegram"), running("slack", "Slack")],
  ]);
  loft.answer("mcp.list", () => [mcpServerOf("tides", [WORK, HOME]), mcpServerOf("cellar", [HOME])]);
  loft.answer("mcp.status", () => ({ problem: null, about: null }));
  loft.answerFor("telegram", TelegramRpcs, { bots: () => [botOf("home_bot", HOME), botOf("work_bot", WORK)] });
  loft.answerFor("slack", SlackRpcs, {
    workspaces: () => [workspaceOf("Harbour", WORK)],
    accounts: () => [],
    statuses: () => [],
  });
  loft.answer("credentials.list", () => ({ stores: [OWN_STORE], credentials }));
  loft.answer("connections.list", () => ({ services: [APERTURE], apps: [], connections: [] }));
  loft.answer("providers.list", () => ["gateway", "plan"].map(providerOf));
  loft.answerFor("aperture", ApertureRpcs, {
    servers: () => servers,
    browsers: () => [],
    statuses: () => [],
    unable: () => [],
    refusedSleep: () => [],
  });
});

beforeEach(async () => {
  credentials = CREDENTIALS;
  zones = ALL;
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["credentials", "zones"]]);
  await app.until(
    "no settings or connections",
    () => document.querySelector("[role=dialog], [data-anchor=connections]") === null,
  );
});

/** The names of the rows of a page, as they are called in their menus. */
const listed = () =>
  [...document.querySelectorAll(":is([role=dialog], [data-anchor=connections]) [aria-label^='More for ']")].map((one) =>
    one.getAttribute("aria-label")?.slice("More for ".length),
  );
const lists = (names: ReadonlyArray<string>) =>
  app.until(`only ${names.join(", ")} listed`, () => listed().join() === names.join());
const look = (page: string, place?: string) => {
  const to = page === "models" || page === "general" ? "/?settings" : "/connections?section";
  window.history.pushState(null, "", `${to}=${page}${place === undefined ? "" : `&place=${place}`}`);
};
const chip = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button[aria-pressed]")].find(
    (one) => one.textContent === name,
  );
const rowOf = (name: string) => `Bot of ${name} on aperture.example`;

it("lists for a zone the accounts that it can use, those of all zones too, above what is chosen there", async () => {
  look("browsers");
  await lists(["both", "work", "home"].map(rowOf));

  look("browsers", WORK.id);
  await lists(["both", "work"].map(rowOf));
  await app.sees("loft/work · Work");
  const text = document.querySelector("[data-anchor=connections]")?.textContent ?? "";
  expect(text.indexOf(rowOf("work"))).toBeLessThan(text.indexOf("Page size"));

  // It is the same account as everywhere.
  await app.press(rowOf("work"));
  await app.until("its dialog", () => document.querySelectorAll("[role=dialog]").length === 1);
  expect([...document.querySelectorAll("[role=dialog]")].at(-1)?.textContent).toContain(
    "Bot of work · aperture.example",
  );
});

it("says so where a zone can use none", async () => {
  credentials = CREDENTIALS.slice(1);
  app.server.tell("changes.watch", [["credentials"]]);
  look("browsers", EMPTY.id);
  await app.sees("No Aperture in this zone.");
  expect(listed()).toEqual([]);
});

it("begins with the zone in what is added there", async () => {
  look("browsers", WORK.id);
  await app.press("Add…");
  await app.until("a dialog", () => document.querySelector("[role=dialog]") !== null);
  await app.until("a field for the zones", () => chip("Work") !== undefined);
  expect(["Home", "Work", "Empty"].map((name) => chip(name)?.getAttribute("aria-pressed"))).toEqual([
    "false",
    "true",
    "false",
  ]);
  await app.sees("Threads in these zones can use it.");
  // In no zone it is for the server alone, which may be wanted.
  chip("Work")?.click();
  await app.sees("No thread can use it.");
});

it("lists for a zone the providers whose models it may use", async () => {
  look("models");
  await lists(["gateway", "plan"]);
  look("models", WORK.id);
  await lists(["plan"]);
  look("models", EMPTY.id);
  await app.sees("No providers in this zone.");
  expect(listed()).toEqual([]);
});

/** Whose the page says that it is, if one can choose that there. */
const shownFor = () => document.querySelector("[aria-label^='Settings of: ']")?.getAttribute("aria-label")?.slice(13);
const text = () => document.querySelector("[data-anchor=connections]")?.textContent ?? "";
/** By the list of the pages. */
const goTo = (page: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("nav[aria-label='Connection categories'] button")]
    .find((item) => item.textContent.toLowerCase().startsWith(page))
    ?.click();
const place = () => new URLSearchParams(window.location.search).get("place");

it("goes on with the zone from one kind of connections to another, whatever says for whom it is", async () => {
  look("browsers", WORK.id);
  await lists(["both", "work"].map(rowOf));
  goTo("mcp");
  await lists(["tides"]);
  expect(shownFor()).toBe("Work");

  goTo("chats");
  await app.until("the bots in Work", () => text().includes("@work_bot") && text().includes("Harbour"));
  expect(text()).not.toContain("@home_bot");
  expect(place()).toBe(WORK.id);

  look("telegram", HOME.id);
  await app.until("only home", () => text().includes("@home_bot") && !text().includes("@work_bot"));
  look("telegram");
  await app.until("both bots", () => text().includes("@home_bot") && text().includes("@work_bot"));
});

it("says of each kind that a zone has none", async () => {
  look("mcp", EMPTY.id);
  await app.sees("No server in this zone.");
  look("chats", EMPTY.id);
  await app.sees("None in this zone.");
  look("telegram", EMPTY.id);
  await app.sees("No bot in this zone.");
  expect(listed()).toEqual([]);
});

it("has no choice where there is only one zone, and lists all", async () => {
  zones = [WORK];
  app.server.tell("changes.watch", [["zones"]]);
  look("mcp", WORK.id);
  await lists(["tides", "cellar"]);
  expect(shownFor()).toBeUndefined();
});

it("finds what another zone has, and shows it where all are", async () => {
  look("mcp", WORK.id);
  await lists(["tides"]);
  look("general", WORK.id);
  await app.until("search", () => document.querySelector("[aria-label='Search settings']") !== null);
  const field = document.querySelector<HTMLInputElement>("[aria-label='Search settings']");
  if (field !== null) {
    typeInto(field, "cellar");
  }
  await app.until("the server", () => listed().includes("cellar"));
  app.key("Enter", { on: field });
  await app.until("back in connections", () => window.location.pathname === "/connections");
  await lists(["tides", "cellar"]);
  expect([shownFor(), place()]).toEqual(["Everywhere", null]);
});

it("opens Connections from the sidebar in the shown zone", async () => {
  keepZone(WORK.id, "/");
  await app.touch("Connections");
  await app.until("a zone picker", () => shownFor() !== undefined);
  expect(shownFor()).toBe("Work");
});

it("keeps the zone chosen in Settings when opening a plugin's connections", async () => {
  keepZone(HOME.id, "/");
  window.history.pushState(null, "", `/?settings=plugin.aperture&place=${WORK.id}`);
  await app.press("Aperture");
  await app.until("connections", () => window.location.pathname === "/connections");
  expect(place()).toBe(WORK.id);
  await lists(["both", "work"].map(rowOf));
});

it("finds a connection by category and service across the Add menu", async () => {
  look("browsers");
  await lists(["both", "work", "home"].map(rowOf));
  await app.press("Add");
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Search connections"]');
  if (field === null) {
    throw new Error("Missing connection search");
  }
  expect(document.querySelector("[role=menu]")?.textContent?.match(/Aperture/g)).toHaveLength(1);
  typeInto(field, "chats tele");
  await app.until("only Telegram", () => document.querySelectorAll("[role=menuitem]").length === 1);
  expect(document.querySelector("[role=menuitem]")?.textContent).toBe("Telegram");
  expect(document.querySelector("[role=menu]")?.textContent).toContain("Chats");
  app.key("Escape", { on: field });
  await app.until("menu closed", () => document.querySelector("[role=menu]") === null);
});
