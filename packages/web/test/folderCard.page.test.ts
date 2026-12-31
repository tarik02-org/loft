import { calls, openApp, user } from "./app.ts";

import type { Ask, FolderAsk } from "@loft/domain/Request";
import { EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

const HOME = "/home/mira";
const NIMBUS = EnvironmentId.make("nimbus");
const app = await openApp(["tides", "harbour"], (loft) => {
  loft.answer("environments.list", () => [
    { id: NIMBUS, name: "nimbus", target: { _tag: "Ssh", host: "nimbus" }, zones: NO_ZONE },
  ]);
  loft.answer("folders.known", () => []);
  loft.answer("folders.lookIn", () => ({
    home: HOME,
    path: `${HOME}/work`,
    checkout: null,
    folders: ["tides", "harbour"].map((name) => ({ name, isRepository: false })),
    isCut: false,
    problem: null,
    others: [],
    canBeMade: false,
  }));
});

const wants = (...folders: FolderAsk["folders"]): Ask => ({
  _tag: "Approval",
  action: { kind: "environment.attach", target: "nimbus", detail: "The tide tables are there" },
  about: "In words",
  folders: { environmentId: NIMBUS, home: HOME, folders },
});
const asks = async (name: string, ask: Ask) => {
  app.say(name, "running", [user("Go on"), calls("call", "equip", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
};
const answersTo = (name: string) =>
  app.server
    .asked("requests.answer")
    .filter(({ requestId }) => requestId.startsWith(`${name} `))
    .map(({ answer }) => answer);

it("says where the agent starts, and what it makes, and sends that along with the leave", async () => {
  await asks("tides", wants({ path: `${HOME}/work/tides` }, { path: `${HOME}/work/new`, isMade: true }));
  await app.sees("Allow the agent to work in nimbus?");
  await app.sees("~/work/tides");
  await app.sees("~/work/new");
  await app.sees("makes it");
  // The rows say it already.
  await app.misses("In words");
  await app.press("Allow");
  await app.until("the answer", () => answersTo("tides").length === 1);
  expect(answersTo("tides")).toEqual([{ _tag: "Approved", folders: [`${HOME}/work/tides`, `${HOME}/work/new`] }]);
});

it("lets the person choose another folder before they agree", async () => {
  await asks("harbour", wants({ path: `${HOME}/work/tides` }));
  await app.press("Change the folder tides");
  await app.press("Use harbour");
  await app.sees("~/work/harbour");
  expect(answersTo("harbour")).toEqual([]);
  await app.press("Allow");
  await app.until("the answer", () => answersTo("harbour").length === 1);
  expect(answersTo("harbour")).toEqual([{ _tag: "Approved", folders: [`${HOME}/work/harbour`] }]);
});
