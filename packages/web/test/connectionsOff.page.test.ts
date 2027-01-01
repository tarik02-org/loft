import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { PluginId } from "@loft/domain/Plugin";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import { NO_ZONE } from "@loft/domain/Zones";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { ServerId } from "@loft/plugin-aperture/Browser";
import { beforeEach, expect, it } from "vite-plus/test";

const APERTURE = PluginId.make("aperture");
const servers = ["one", "two"].map((name) => ({
  id: ServerId.make(name),
  name,
  address: "https://aperture.example",
  credential: CredentialRef.make(`loft/${name}`),
  account: `Bot ${name}`,
  place: null,
}));
/** It wants something of the person, for as long as it is on. */
const refusing = {
  key: "one",
  status: {
    state: { _tag: "Broken", says: "Sign in again", why: "The token is over", needsPerson: true },
    facts: [],
  },
} as const;
const DOCS = McpServerName.make("docs");

let off: ReadonlyArray<TurnedOff> = [];
let asked = 0;
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("plugins.watch", () => [[{ ...coding, id: APERTURE, name: "Aperture" }]]);
  loft.answer("turnedOff.list", () => off);
  loft.answer("turnedOff.set", ({ isOff, ...row }) => {
    off = isOff ? [...off, row] : off.filter((one) => one.page !== row.page || one.row !== row.row);
  });
  loft.answer("mcp.list", () => [
    { name: DOCS, title: DOCS, at: atAddress("https://docs.example/mcp"), signIn: { _tag: "None" }, zones: NO_ZONE },
  ]);
  loft.answer("mcp.status", () => {
    asked += 1;
    return { problem: { kind: "Unreachable", text: "It is away." }, about: null };
  });
  loft.answerFor("aperture", ApertureRpcs, {
    servers: () => servers,
    browsers: () => [],
    statuses: () => [refusing],
    unable: () => [],
    refusedSleep: () => [],
  });
});

beforeEach(async () => {
  off = [];
  asked = 0;
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["turnedOff"]]);
  await app.until(
    "no settings or connections",
    () => document.querySelector("[role=dialog], [data-anchor=connections]") === null,
  );
});

const rowOf = (name: string) =>
  document.querySelector(`[data-anchor=connections] [aria-label="More for ${name}"]`)?.closest("[data-setting]")
    ?.textContent ?? "";
const needsYou = () => document.querySelector("nav [aria-label='Needs you']") !== null;
const ONE = "Bot one on aperture.example";
const TWO = "Bot two on aperture.example";

it("turns one off and on in its menu, and leaves the others as they are", async () => {
  window.history.pushState(null, "", "/connections?section=browsers");
  await app.until("what is wrong with it", () => rowOf(ONE).includes("Sign in again"));
  await app.until("the page to need the person", needsYou);
  expect(asked).toBe(0);

  await app.press(`More for ${ONE}`);
  await app.press("Turn off");
  await app.until("it to be off", () => rowOf(ONE).includes("Turned off"));
  expect(off).toEqual([{ page: APERTURE, row: "one" }]);
  expect(rowOf(ONE)).not.toContain("Sign in again");
  expect(rowOf(TWO)).not.toContain("Turned off");
  // Nobody has to do anything about one that is off.
  await app.until("nothing to need the person", () => !needsYou());

  await app.press(`More for ${ONE}`);
  await app.press("Turn on");
  await app.until("it to be as it was", () => rowOf(ONE).includes("Sign in again"));
  expect(off).toEqual([]);
});

it("asks an MCP server that is off for nothing", async () => {
  off = [{ page: "mcp", row: DOCS }];
  app.server.tell("changes.watch", [["turnedOff"]]);
  window.history.pushState(null, "", "/connections?section=mcp");
  await app.until("it to be off", () => rowOf(DOCS).includes("Turned off"));
  // The page may have been drawn before it knew that.
  asked = 0;
  await app.press(DOCS);
  await app.until("its dialog", () => document.querySelectorAll("[role=dialog]").length === 1);
  expect([...document.querySelectorAll("[role=dialog]")].at(-1)?.textContent).toContain("Turned off");
  expect(asked).toBe(0);

  off = [];
  app.server.tell("changes.watch", [["turnedOff"]]);
  await app.until("it to be asked", () => asked > 0);
});
