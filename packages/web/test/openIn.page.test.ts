import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

const openIn: PluginInfo = {
  id: PluginId.make("open-in"),
  name: "Open in an editor",
  description: "VS Code, Cursor or Zed.",
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
};
const made = (name: string, target: Environment["target"]): Environment => ({
  id: EnvironmentId.make(name),
  name: EnvironmentName.make(name),
  target,
  zones: NO_ZONE,
  folder: "/work",
});

const nameField = () => document.querySelector<HTMLInputElement>("[role=dialog] input[name=host]");
const text = () => document.querySelector("[role=dialog]")?.textContent ?? "";
/** Of the menu that is open: the one before it may still be going. */
const entries = () =>
  [...document.querySelectorAll("[role=menu][data-open] [role=menuitem]")].map((one) => one.textContent);

it("asks once which editor, and how this computer reaches an environment, and opens it from then on", async () => {
  const went = new Array<string>();
  // The browser would ask whether the editor may be opened, and the page stays.
  Object.defineProperty(window.location, "assign", { value: (address: string) => went.push(address) });
  const app = await openApp(["garden"], (loft) => {
    loft.answer("plugins.watch", () => [[openIn]]);
    loft.answer("computers.waiting", () => []);
    loft.answer("computers.list", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("environments.list", () => [
      made("nimbus", { _tag: "Ssh", host: "nimbus.example" }),
      made("studio", { _tag: "Computer" }),
    ]);
    loft.answer("secrets.serverKey", () => ({
      path: "/data/key",
      file: "same",
      writtenAt: null,
      answersTls: false,
      pin: null,
      seals: [],
    }));
  });
  const menuOf = async (name: string) => {
    await app.press(`More for ${name}`);
    await app.until(`the menu of ${name}`, () => entries().some((entry) => entry.startsWith("Open in")));
    return entries().filter((entry) => entry.startsWith("Open in"));
  };
  window.history.pushState(null, "", "/environments");

  expect(await menuOf("nimbus")).toEqual(["Open in an editor…"]);
  await app.press("Open in an editor…");
  await app.until("the commands", () => text().includes("/link/login") && text().includes("loft ssh setup"));
  await app.press("Zed");
  await app.press("Open");
  await app.until("the editor", () => went.length === 1);

  expect(await menuOf("nimbus")).toEqual(["Open in Zed", "Open in another way…"]);
  await app.press("Open in Zed");
  await app.until("the editor again", () => went.length === 2);
  expect(went).toEqual(["zed://ssh/nimbus.loft/work", "zed://ssh/nimbus.loft/work"]);

  // A computer with Loft Link may be the one that somebody sits at.
  expect(await menuOf("studio")).toEqual(["Open in Zed…"]);
  await app.press("Open in Zed…");
  await app.press("It's this computer");
  await app.press("Open");
  await app.until("the folder on this computer", () => went.at(-1) === "zed://file/work");

  await menuOf("nimbus");
  await app.press("Open in another way…");
  await app.press("Another name");
  await app.until("the field for the name", () => nameField() !== null);
  const field = nameField();
  if (field !== null) {
    typeInto(field, "build-box");
  }
  await app.press("Open");
  await app.until("it by its other name", () => went.at(-1) === "zed://ssh/build-box/work");

  window.history.pushState(null, "", "/environments?settings=open-in");
  await app.until("both ways in the settings", () =>
    ["Reached as build-box", "This computer"].every((way) => document.body.textContent.includes(way)),
  );
  window.history.pushState(null, "", "/environments");
  await app.until("settings closed", () => document.querySelector("[role=dialog]") === null);

  const copied = new Array<string>();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (value: string) => {
        copied.push(value);
        return Promise.resolve();
      },
    },
  });

  // Choosing SSH shows the ready-to-run command for the chosen reachability and copies it.
  await menuOf("nimbus");
  await app.press("Open in another way…");
  await app.press("SSH");
  await app.until("the named ssh command", () => text().includes("ssh build-box"));
  await app.press("loft ssh");
  await app.until("the loft ssh command", () => text().includes("loft ssh nimbus"));
  await app.press("Copy command");
  await app.until("the command copied", () => copied.at(-1) === "loft ssh nimbus");

  await app.press("More for nimbus");
  await app.until("the ssh menu entry", () => entries().includes("Copy SSH command"));
  expect(entries().filter((entry) => entry === "Copy SSH command" || entry.startsWith("Open in"))).toEqual([
    "Copy SSH command",
    "Open in another way…",
  ]);
  await app.press("Copy SSH command");
  await app.until("copied again from menu", () => copied.length === 2);
  expect(copied).toEqual(["loft ssh nimbus", "loft ssh nimbus"]);
});
