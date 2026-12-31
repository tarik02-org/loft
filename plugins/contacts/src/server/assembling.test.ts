import type { Known } from "@loft/domain/Who";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { ContactId, HandleId } from "../Contact.ts";
import { assembled } from "./assembling.ts";
import type { For, Kept } from "./assembling.ts";
import type { UseRow } from "./store/appeared.ts";
import type { ContactRow } from "./store/contacts.ts";
import type { HandleRow } from "./store/handles.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const id = (n: number) => ContactId.make(uuid(n));
const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];

const contact = (n: number, more: Partial<ContactRow> = {}): ContactRow => ({
  id: id(n),
  name: null,
  note: "",
  isMe: false,
  isBot: null,
  isKept: false,
  ...more,
});
const handle = (n: number, zoneIds: ReadonlyArray<ZoneId>, who: Partial<Known> = {}): HandleRow => ({
  id: HandleId.make(uuid(n)),
  contactId: id(n),
  who: { service: "pier", place: "https://pier.example", id: `${n}`, handle: `h${n}`, ...who },
  zoneIds,
});
const use = (n: number, zoneId: ZoneId, weight: number, at = 0): UseRow => ({
  contactId: id(n),
  zoneId,
  weight,
  at,
});
const kept = (more: Partial<Kept>): Kept => ({
  contacts: [],
  handles: [],
  uses: [],
  services: new Map([["pier", "Pier"]]),
  ...more,
});
const namesFor = (all: Kept, to: For) => assembled(all, to).map(({ name }) => name);

it("keeps a handle to the zones where it was met, and says nothing of it elsewhere", () => {
  const all = kept({
    contacts: [contact(1, { isKept: true, note: "Leads." }), contact(2), contact(3, { isKept: true })],
    handles: [
      handle(1, [work], { name: "Anna Kovalenko" }),
      handle(2, [work], { name: "Robin Kim" }),
      // Nothing but a handle is known of them, and that tells where they are from.
      handle(3, [work]),
    ],
  });
  expect(namesFor(all, { zoneId: work })).toEqual(["Anna Kovalenko", "h3", "Robin Kim"]);
  expect(assembled(all, { zoneId: home })).toMatchObject([{ name: "Anna Kovalenko", note: "Leads.", handles: [] }]);
  expect(assembled(all, { zoneId: null })).toMatchObject([{ name: "Anna Kovalenko", handles: [] }]);
  expect(namesFor(all, "person")).toEqual(["Anna Kovalenko", "h3", "Robin Kim"]);
});

it("shows of a handle in several zones only the one that asks", () => {
  const all = kept({ contacts: [contact(1)], handles: [handle(1, [work, home])] });
  expect(assembled(all, { zoneId: home })[0]?.handles[0]?.zoneIds).toEqual([home]);
  expect(assembled(all, "person")[0]?.handles[0]?.zoneIds).toEqual([work, home]);
});

it("puts who matters in the zone first, and those who were only seen behind everybody", () => {
  const everybody = [1, 2, 3, 4, 5];
  const all = kept({
    contacts: everybody.map((n) => contact(n)),
    handles: everybody.map((n) => handle(n, [work, home])),
    uses: [
      use(1, home, 9),
      use(2, work, 1),
      use(3, work, 3),
      // However many comments it was.
      use(4, work, 0, 5000),
      use(5, work, 0.5),
    ],
  });
  expect(namesFor(all, { zoneId: work })).toEqual(["h3", "h2", "h5", "h1", "h4"]);
  expect(namesFor(all, { zoneId: home })).toEqual(["h1", "h3", "h2", "h5", "h4"]);
  expect(assembled(all, "person").filter(({ isOnlySeen }) => isOnlySeen)).toMatchObject([{ name: "h4" }]);
});

it("has people before bots at the same weight, which a few hours do not change", () => {
  const all = kept({
    contacts: [contact(1), contact(2)],
    handles: [handle(1, [work], { isBot: true }), handle(2, [work], { isBot: false })],
    uses: [use(1, work, 0.999, 2), use(2, work, 0.98, 1)],
  });
  expect(namesFor(all, { zoneId: work })).toEqual(["h2", "h1"]);
  const more = { ...all, uses: [use(1, work, 3), use(2, work, 1)] };
  expect(namesFor(more, { zoneId: work })).toEqual(["h1", "h2"]);
});

it("takes the word of a service, or of the person, for whether it is a bot", () => {
  const all = kept({
    contacts: [contact(1), contact(2, { isBot: true }), contact(3)],
    handles: [handle(1, [work], { isBot: true }), handle(2, [work]), handle(3, [work], { handle: "tide-bot" })],
  });
  expect(new Map(assembled(all, "person").map(({ name, isBot }) => [name, isBot]))).toEqual(
    new Map([
      ["h1", true],
      ["h2", true],
      ["tide-bot", false],
    ]),
  );
});

it("calls somebody as the person does, and by nothing where nobody may keep the name", () => {
  const all = kept({
    contacts: [contact(1, { name: "Anna from the pier", isKept: true }), contact(2)],
    handles: [
      handle(1, [work], { name: "Anna Kovalenko" }),
      { ...handle(2, [work]), who: { service: "jetty", place: "https://jetty.example", id: "2" } },
    ],
  });
  expect(assembled(all, "person")).toMatchObject([
    { name: "Anna from the pier", handles: [{ serviceName: "Pier" }] },
    // Of a plugin that does not run.
    { name: null, handles: [{ serviceName: "jetty" }] },
  ]);
});

const isBot = (said: boolean | null, who: Partial<Known>) =>
  assembled(kept({ contacts: [contact(1, { isBot: said })], handles: [handle(1, [work], who)] }), "person")[0]?.isBot;
it("goes by the services for who is a bot, and by the person only where none says it", () => {
  expect(isBot(false, { isBot: true })).toBe(true);
  expect(isBot(true, { isBot: false })).toBe(false);
  expect([isBot(true, {}), isBot(false, {}), isBot(null, {})]).toEqual([true, false, false]);
});
