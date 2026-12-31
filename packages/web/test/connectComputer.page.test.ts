import { openApp } from "./app.ts";

import type { Computer, Invitation } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { servePage } from "./page.ts";

const studio = EnvironmentId.make("studio");
const computer: Computer = {
  environmentId: studio,
  key: "a key",
  system: "macos",
  arch: "aarch64",
  state: "Connected",
  seenAt: 0,
  version: null,
  update: null,
  paused: null,
  trouble: null,
  tickets: [],
  rules: { folders: [], network: "off", sites: [] },
};

const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
/** The word in the command that is shown. */
const shown = () => /https:\/\/loft\.test\/link\/(word-\d+) \| sh/.exec(dialog())?.[1];

it("goes on by itself from the command to the first folder, and gives the word back only when it is closed", async () => {
  servePage("https:");
  const app = await openApp(["garden"]);
  let invitation: Invitation = { _tag: "None" };
  let words = 0;
  const { server } = app;
  server.answer("computers.waiting", () => []);
  server.answer("computers.invitation", () => invitation);
  server.answer("computers.invite", () => {
    words += 1;
    invitation = { _tag: "Waiting", until: Date.now() + 600_000 };
    return { word: `word-${words}`, until: Date.now() + 600_000, pin: null };
  });
  server.answer("computers.uninvite", () => {
    invitation = { _tag: "None" };
  });
  const says = (text: string) => app.until(`“${text}” in the dialog`, () => dialog().includes(text));

  await app.open("garden");
  window.history.pushState(null, "", "/environments");
  await app.press("Add to Environments");
  await app.press("With Loft Link…");
  await app.until("the command with the last word", () => words > 0 && shown() === `word-${words}`);
  const [given, back] = [words, server.asked("computers.uninvite").length];

  invitation = { _tag: "Used", environmentId: studio, name: "studio", system: "macos", address: "192.0.2.7" };
  server.answer("environments.list", () => [
    { id: studio, name: "studio", target: { _tag: "Computer" }, zones: NO_ZONE },
  ]);
  server.answer("computers.list", () => [computer]);
  server.tell("changes.watch", [["computers", "environments"]]);
  await says("connected from 192.0.2.7");
  await says("Agents can't see anything on it yet");

  const rules = {
    ...computer.rules,
    network: "off" as const,
    sites: [],
    folders: [{ path: "/work/site", access: "write" as const }],
  };
  server.answer("computers.list", () => [{ ...computer, rules }]);
  server.tell("changes.watch", [["computers"]]);
  await says("/work/site");
  expect(words).toBe(given);
  expect(server.asked("computers.uninvite")).toHaveLength(back);
  await app.press("Done");
  await app.until("the word given back", () => server.asked("computers.uninvite").length === back + 1);
});
