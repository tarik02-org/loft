import type { Known } from "@loft/domain/Who";
import { expect, it } from "vite-plus/test";

import { ContactId, HandleId } from "../Contact.ts";
import type { ContactLine } from "../Contact.ts";
import { suggestedElsewhere, suggestedPeople, withFound } from "./suggesting.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const who = (n: number, handle: string, more: Partial<Known> = {}): Known => ({
  service: "pier",
  place: "https://pier.example",
  id: `${n}`,
  handle,
  ...more,
});
const line = (n: number, name: string | null, handles: ReadonlyArray<Known>, more: Partial<ContactLine> = {}) => ({
  id: ContactId.make(uuid(n)),
  name,
  note: "",
  isMe: false,
  isBot: false,
  isOnlySeen: false,
  handles: handles.map((one) => ({ id: HandleId.make(uuid(n)), who: one, serviceName: "Pier", zoneIds: [] })),
  ...more,
});
const called = ({ name }: ContactLine) => name ?? "Somebody in Pier";
const place = { service: "pier", serviceName: "Pier", key: "1", name: "pier.example", problem: null };

const LINES: ReadonlyArray<ContactLine> = [
  line(1, "Mira", [who(1, "mira")], { isMe: true }),
  line(2, "Anna Kovalenko", [who(2, "anna-k"), who(12, "anna")]),
  line(3, "Deploys", [who(3, "deploys", { isBot: true })], { isBot: true }),
  line(4, "Nils", [who(4, "nils")]),
  line(5, "Olena", []),
  line(6, "Robin", [who(6, "rkim")]),
  line(7, "Oleh", [who(7, "olehm")]),
  line(8, "Ann Reader", [who(8, "reader")], { isOnlySeen: true }),
];
const labels = (query: string) => suggestedPeople(LINES, query, called).map(({ label }) => label);

it("offers five before anybody types, and neither the person nor who was only seen", () => {
  expect(labels("")).toEqual(["Anna Kovalenko", "Deploys", "Nils", "Olena", "Robin"]);
});

it("finds by the beginning of each word of a name or a handle", () => {
  expect(labels("an")).toEqual(["Anna Kovalenko", "Ann Reader"]);
  expect(labels("kov an")).toEqual(["Anna Kovalenko"]);
  expect(labels("k")).toEqual(["Anna Kovalenko"]);
  expect(labels("rk")).toEqual(["Robin"]);
  expect(labels("mi")).toEqual(["Mira"]);
  expect(labels("nna")).toEqual([]);
});

it("tells people apart by their handles, and marks bots", () => {
  const [anna] = suggestedPeople(LINES, "anna", called);
  expect(anna).toMatchObject({ kind: "person", id: uuid(2), hint: "anna-k, anna", isBot: false });
  expect(suggestedPeople(LINES, "dep", called)[0]).toMatchObject({ isBot: true });
});

it("offers whom services find but for those who are there, with who is still asked and who has a problem", () => {
  const chosen: Array<Known> = [];
  const [ann, anna] = [who(20, "ann", { name: "Ann Reyes" }), who(2, "anna-k")];
  const found = suggestedElsewhere(
    "an",
    [
      {
        place,
        found: [
          { id: ContactId.make(uuid(20)), who: ann, serviceName: "Pier" },
          { id: ContactId.make(uuid(2)), who: anna, serviceName: "Pier" },
        ],
        isAsked: false,
      },
      { place: { ...place, key: "2", name: "slow.example" }, found: [], isAsked: true },
      { place: { ...place, key: "3", name: "lost.example" }, found: [], isAsked: false, problem: "It is closed" },
    ],
    new Set(LINES.map(({ id }) => id)),
    new Set(LINES.map(({ id }) => id)),
    (one) => chosen.push(one),
  );
  expect(found.rows).toMatchObject([{ label: "Ann Reyes", hint: "ann, Pier, pier.example", tag: "New" }]);
  expect(found.notes).toEqual([
    { id: "pier 2", name: "Pier, slow.example" },
    { id: "pier 3", name: "Pier, lost.example", problem: "It is closed" },
  ]);
  found.rows[0]?.onChoose?.();
  expect(chosen).toEqual([ann]);
});

it("brings the handle in that the zone did not know, with whom is chosen", () => {
  const chosen: Array<Known> = [];
  const olena = who(5, "olena");
  const answers = [
    {
      place,
      found: [
        { id: ContactId.make(uuid(5)), who: olena, serviceName: "Pier" },
        { id: ContactId.make(uuid(4)), who: who(4, "nils"), serviceName: "Pier" },
      ],
      isAsked: false,
    },
  ];
  const rows = withFound(suggestedPeople(LINES, "", called), LINES, answers, (one) => chosen.push(one));
  const row = rows.find(({ label }) => label === "Olena");
  expect(row?.hint).toBe("olena");
  row?.onChoose?.();
  expect(chosen).toEqual([olena]);
  expect(rows.find(({ label }) => label === "Nils")?.onChoose).toBeUndefined();
});

it("offers somebody of the contacts whom only a service finds by what is typed, and not as new", () => {
  const found = suggestedElsewhere(
    "nils@harbour.example",
    [{ place, found: [{ id: ContactId.make(uuid(4)), who: who(4, "nils"), serviceName: "Pier" }], isAsked: false }],
    new Set(),
    new Set(LINES.map(({ id }) => id)),
    () => undefined,
  );
  expect(found.rows.map(({ label, tag }) => [label, tag])).toEqual([["nils", undefined]]);
});

it("offers a few strangers, only those who are called as it was typed, the best first", () => {
  const strangers = [
    who(31, "ianramsi"),
    who(32, "Silporto"),
    who(33, "yevgen-94", { name: "Yevgen" }),
    who(34, "shop-silpo"),
    who(35, "silpo"),
    who(36, "silponce"),
  ];
  const found = strangers.map((one, at) => ({ id: ContactId.make(uuid(31 + at)), who: one, serviceName: "Pier" }));
  const labelsFor = (query: string) =>
    suggestedElsewhere(query, [{ place, found, isAsked: false }], new Set(), new Set(), () => undefined).rows.map(
      ({ label }) => label,
    );
  expect(labelsFor("silpo")).toEqual(["silpo", "Silporto", "silponce"]);
  expect(labelsFor("сільпо")).toEqual(["silpo", "Silporto", "silponce"]);
});

it("keeps the same place for them before and after the services have answered", () => {
  const before = suggestedElsewhere("silpo", [], new Set(), new Set(), () => undefined);
  const after = suggestedElsewhere(
    "silpo",
    [{ place, found: [], isAsked: false }],
    new Set(),
    new Set(),
    () => undefined,
  );
  expect(before.rowsLater).toBeGreaterThan(0);
  expect(after.rowsLater).toBe(before.rowsLater);
});

it("puts who is called just so before who matters more", () => {
  const lines = [line(1, "Annabel", []), line(2, "Ann", [])];
  expect(suggestedPeople(lines, "ann", called).map(({ label }) => label)).toEqual(["Ann", "Annabel"]);
});
