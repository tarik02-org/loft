import { openApp } from "./app.ts";

import type { ShownProvider } from "@loft/domain/Machine";
import type { ShownRoom } from "@loft/domain/Room";
import { ProviderId } from "@loft/domain/Template";
import { expect, it } from "vite-plus/test";

const GB = 1024 ** 3;
const KVM: ShownProvider = {
  id: ProviderId.make("kvm"),
  name: "microsandbox on nimbus",
  can: { suspend: true, keepsDisk: true },
  gives: [],
  copies: "always",
  made: 62,
  problem: null,
  since: null,
};

const row = () => document.querySelector('[data-setting="kvm"]')?.textContent ?? "";
const dialog = () => document.querySelector("[role=dialog]");

it("says in the row of a server that room was made, and once Loft can't make more, why and where to help", async () => {
  let room: ShownRoom = { since: Date.now(), until: null, archived: 3, bytes: 6 * GB, stuck: null };
  const app = await openApp(["garden"], (loft) => {
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("machines.providers", () => [{ ...KVM, room }]);
  });
  window.history.pushState(null, "", "/environments");
  await app.until("what is done", () => row().includes("Making room"));
  expect(row()).toContain("3 sandboxes archived to make room");

  room = { ...room, stuck: { why: "nothing", detail: "The others are awake" } };
  app.server.tell("changes.watch", [["environmentProviders"]]);
  await app.until("that it is stuck", () => row().includes("Disk almost full"));
  await app.press("microsandbox on nimbus");
  await app.until("why", () => dialog()?.textContent.includes("The others are awake.") === true);
  expect(dialog()?.textContent).toContain("3 sandboxes, 6 GB");
  await app.press("Show sandboxes");
  await app.until("the dialog to close", () => dialog() === null);
  await app.until("the list of them", () => window.location.pathname === "/sandboxes");
});
