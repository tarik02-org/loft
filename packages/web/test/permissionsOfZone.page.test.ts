import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import type { ByHand } from "@loft/domain/ByHand";
import { ByHandId } from "@loft/domain/ByHand";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import { CredentialRef } from "@loft/domain/Credential";
import type { Thing } from "@loft/domain/Permission";
import type { Holding, Policy } from "@loft/domain/Policy";
import { PolicyId } from "@loft/domain/Policy";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { beforeEach, expect, it } from "vite-plus/test";

// What the page Permissions has of a zone: all that counts there, and where else that holds.

const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
const HOME = ZoneId.make("00000000-0000-4000-8000-0000000000bb");
const EVERYWHERE: Holding = { _tag: "Everywhere" };
const inZone = (zoneId: ZoneId): Holding => ({ _tag: "Zone", zoneId });
const tool = (name: string): Thing => ({ _tag: "Tool", tool: `code/${name}` });

const policy = (name: string, ...holds: ReadonlyArray<Holding>): Policy => ({
  id: PolicyId.make(name.toLowerCase()),
  name,
  lines: [{ thing: tool("merge"), word: "ask" }],
  holds,
});
const answer = (id: string, place: ByHand["place"]): ByHand => ({
  id: ByHandId.make(id),
  thing: tool(id),
  word: "allow",
  place,
  endsAt: null,
  saidAt: 0,
});
const given = (thread: string, ref: string): CredentialGrant => ({
  threadId: ThreadId.make(thread),
  ref: CredentialRef.make(ref),
  givenAt: 0,
});

let policies: ReadonlyArray<Policy> = [];
const app = await openApp(["Tidewatch", "Garden"], (server) => {
  server.answer("zones.list", () => [
    { id: WORK, name: "Work", isUsual: true, settings: {} },
    { id: HOME, name: "Home", isUsual: false, settings: {} },
  ]);
  server.answer("settings.get", () => ({}));
  server.answer("levels.list", () => []);
  server.answer("policies.list", () => policies);
  server.answer("policies.create", ({ newId: _newId, ...wanted }) => ({ ...wanted, id: PolicyId.make("made") }));
  server.answer("policies.remove", () => undefined);
  server.answer("requests.byHand", () => [
    answer("of-all", EVERYWHERE),
    answer("at-work", inZone(WORK)),
    answer("at-home", inZone(HOME)),
  ]);
  server.answer("requests.takeBack", () => undefined);
  server.answer("credentials.given", () => [given("Tidewatch", "loft/tide-key"), given("Garden", "loft/garden-key")]);
});

app.enter("Tidewatch", WORK);
app.enter("Garden", HOME);

const field = () => document.querySelector<HTMLInputElement>("input[name=name]");
const dialog = () => document.querySelector("[role=dialog]");
/** The rows of a section, by their keys, as they stand. */
const rowsOf = (title: string) =>
  [...(dialog()?.querySelectorAll(`section[aria-label="${title}"] [data-setting]`) ?? [])].map((row) =>
    row.getAttribute("data-setting"),
  );
const row = (key: string) => dialog()?.querySelector(`[data-setting="${key}"]`)?.textContent ?? "";
const open = async (place?: ZoneId, more = "") => {
  window.history.pushState(null, "", `/?settings=permissions${place === undefined ? "" : `&place=${place}`}${more}`);
  await app.until("the policies", () => rowsOf("Policies").length > 0);
};

beforeEach(async () => {
  policies = [
    policy("Careful", EVERYWHERE),
    policy("Homely", inZone(HOME)),
    policy("Office", inZone(WORK)),
    policy("Shared", inZone(HOME), inZone(WORK)),
  ];
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["settings", "policies", "zones"]]);
  await app.until("no settings", () => dialog() === null);
});

it("has the policies that count in a zone, its own first, and says of others where they hold", async () => {
  await open(WORK);
  expect(rowsOf("Policies")).toEqual(["office", "shared", "careful", "basics"]);
  expect(row("careful")).toContain("Everywhere");
  expect(row("basics")).toContain("Everywhere");
  expect(row("shared")).toContain("Work and 1 more");
  expect(row("office")).not.toContain("Work");
});

it("has those that hold everywhere where a zone has none of its own", async () => {
  policies = [policy("Careful", EVERYWHERE)];
  app.server.tell("changes.watch", [["policies"]]);
  await open(HOME);
  await app.until("the ones that are left", () => rowsOf("Policies").length === 2);
  expect(rowsOf("Policies")).toEqual(["careful", "basics"]);
});

it("shows one of another zone to who came for it", async () => {
  await open(WORK, "&row=homely");
  expect(rowsOf("Policies")).toContain("homely");
  expect(row("homely")).toContain("Home");
});

it("makes a new policy for the zone", async () => {
  await open(WORK);
  await app.press("Add to Policies");
  await app.until("its name", () => field() !== null);
  const name = field();
  if (name !== null) {
    typeInto(name, "Night shift");
    name.form?.requestSubmit();
  }
  await app.until("the policy", () => app.server.asked("policies.create").length === 1);
  expect(app.server.asked("policies.create")).toMatchObject([{ name: "Night shift", holds: [inZone(WORK)] }]);
});

it("says before a policy is deleted that it holds in more than the zone", async () => {
  await open(WORK);
  await app.press("More for Careful");
  await app.press("Delete…");
  await app.until("a word on that", () =>
    document.body.textContent.includes("It applies to more than Work: Everywhere."),
  );
  expect(app.server.asked("policies.remove")).toEqual([]);
});

it("has the answers for the zone and for everywhere, and says which one revokes everywhere", async () => {
  await open(WORK);
  await app.until("the answers", () => rowsOf("Your answers").length > 0);
  expect(rowsOf("Your answers")).toEqual(["at-work", "of-all"]);
  expect(row("at-work")).not.toContain("Revoke everywhere");
  expect(row("of-all")).toContain("Revoke everywhere");
});

it("has the credentials that threads of the zone were given", async () => {
  await open(WORK);
  await app.until("the credentials", () => dialog()?.textContent.includes("tide-key") === true);
  expect(dialog()?.textContent).not.toContain("garden-key");
});

it("leads to what is one for all zones, and changes nothing of that by itself", async () => {
  await open(WORK);
  expect(rowsOf("Levels").filter((key) => key !== null)).toEqual([]);
  await app.press("Levels");
  await app.until("everywhere", () => !window.location.search.includes("place="));
  await app.until("all policies", () => rowsOf("Policies").length === 5);
  expect(app.server.asked("settings.change")).toEqual([]);
});

it("finds what holds in another zone too, and leads to it", async () => {
  await open(WORK);
  const search = dialog()?.querySelector<HTMLInputElement>("[role=combobox]");
  if (search instanceof HTMLInputElement) {
    typeInto(search, "homely");
  }
  await app.until("it", () => row("homely") !== "");
  expect(row("homely")).toContain("Home");
});
