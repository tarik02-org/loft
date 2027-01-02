import { CredentialRef } from "@loft/domain/Credential";
import { ServiceId } from "@loft/domain/Connection";
import { expect, it } from "vite-plus/test";

import { AccountId, ForgeKind } from "../contract/Forge.ts";
import type { Account, ItemRef, RepositoryRef, ShownForge } from "../contract/Forge.ts";
import { MOST, offeredAtOnce, offeredLater, placesLeft, placesToAsk, searchesFor, typedOf } from "./numbers.ts";
import type { OfferedItem } from "./numbers.ts";

const ann = AccountId.make("ann");
const at = (repository: string): RepositoryRef => ({ accountId: ann, repository });
const item = (repository: string, number: number, title: string, more: Partial<OfferedItem> = {}): OfferedItem => ({
  ref: { ...at(repository), kind: "pull", number },
  name: `#${number}`,
  title,
  state: "open",
  updatedAt: number,
  ...more,
});
const keyOf = ({ repository, kind, number }: ItemRef) => `${repository.toLowerCase()} ${kind} ${number}`;
const placeKey = ({ repository }: RepositoryRef) => repository.toLowerCase();
/** `acme/app` is of the project, and the thread is about something in `acme/docs`. */
const distanceOf = ({ repository }: ItemRef) => Math.max(0, ["acme/app", "acme/docs", repository].indexOf(repository));
const numbersOf = (items: ReadonlyArray<OfferedItem>) => items.map(({ ref }) => `${ref.repository}#${ref.number}`);

const atOnce = (
  query: string,
  known: ReadonlyArray<OfferedItem>,
  {
    linked = [],
    before,
    nearest = 0,
  }: {
    readonly linked?: ReadonlyArray<OfferedItem>;
    readonly before?: string;
    readonly nearest?: number;
  } = {},
) => {
  const offered = offeredAtOnce({ typed: typedOf(query), before, linked, known, distanceOf, nearest, keyOf });
  return { linked: numbersOf(offered.linked), others: numbersOf(offered.others) };
};

it("takes digits for a number, leaves colors alone, and searches for the rest", () => {
  expect(["", "344", "login"].map((query) => typedOf(query)._tag)).toEqual(["Nothing", "Number", "Words"]);
  for (const other of ["fff", "FFF", "a1b2c3", "000", "007", "12.", "!", "1234567890123"]) {
    expect([other, typedOf(other)._tag]).toEqual([other, "Other"]);
  }
  // Four letters are a word more often than a color.
  expect(typedOf("feed")._tag).toBe("Words");
});

it("offers before anything is typed what the thread is about, and what is open in the project, changed last first", () => {
  const known = [
    item("acme/app", 1, "Old"),
    item("acme/app", 9, "New"),
    item("acme/app", 8, "Over", { state: "merged" }),
    item("sea/web", 50, "Elsewhere"),
  ];
  expect(atOnce("", known, { linked: [item("acme/app", 1, "Old")] })).toEqual({
    linked: ["acme/app#1"],
    others: ["acme/app#9"],
  });
  // Those of a project may still be on the way. Without a project, it is what somebody had to do with last.
  const elsewhere = [item("sea/web", 50, "Elsewhere")];
  expect(atOnce("", elsewhere).others).toEqual([]);
  expect(atOnce("", elsewhere, { nearest: 2 }).others).toEqual(["sea/web#50"]);
});

it("finds only the number itself, in the nearest repository first", () => {
  const known = [
    item("sea/web", 12, "Far"),
    item("acme/docs", 12, "Near"),
    item("acme/app", 12, "Over", { state: "merged" }),
    item("acme/app", 123, "12 more"),
    item("ABC", 12, "Of a tracker", { name: "ABC-12" }),
  ];
  expect(atOnce("12", known).others).toEqual(["acme/app#12", "acme/docs#12", "sea/web#12"]);
  expect(atOnce("12", known, { before: "Sea/Web" }).others).toEqual(["sea/web#12"]);
});

it("finds words in titles, and offers no more than fit", () => {
  const known = [item("sea/web", 3, "Login again"), item("acme/app", 1, "Fix the login"), item("acme/app", 2, "Tides")];
  expect(atOnce("login", known).others).toEqual(["acme/app#1", "sea/web#3"]);
  const many = Array.from({ length: 20 }, (_, index) => item("acme/app", index + 1, "Login"));
  expect(atOnce("login", many).others).toHaveLength(MOST);
});

it("has what hosts say below, without what is there already", () => {
  const options = { typed: typedOf("login"), before: undefined, keyOf };
  const listed = [item("acme/app", 1, "Login"), item("acme/app", 4, "Tides"), item("acme/app", 5, "Login page")];
  const found = [item("Acme/App", 5, "Login page"), item("acme/app", 2, "Logins", { state: "closed" })];
  const isThere = [item("acme/app", 1, "Login")];
  const later = (listedAt: number, foundAt: number) =>
    numbersOf(offeredLater(options, [{ at: listedAt, items: listed }], [{ at: foundAt, items: found }], isThere));
  expect(later(1, 2)).toEqual(["acme/app#5", "acme/app#2"]);
  // What came first stays above what comes after it, whoever was asked first.
  const [first, second] = found.map((one, index) => ({ at: 2 - index, items: [one] }));
  expect(
    numbersOf(offeredLater(options, [], first === undefined || second === undefined ? [] : [first, second], isThere)),
  ).toEqual(["acme/app#2", "Acme/App#5"]);
});

const asked = (query: string, more: Partial<Parameters<typeof placesToAsk>[0]> = {}) =>
  placesToAsk({
    typed: typedOf(query),
    before: undefined,
    ofProject: [at("acme/app")],
    ofThread: [at("Acme/App"), at("acme/docs")],
    lately: [at("sea/web")],
    hosts: [ann],
    keyOf: placeKey,
    ...more,
  }).map(({ repository }) => repository);

it("asks the repositories of the project and the thread, or those used last, or the one that is named", () => {
  expect(asked("12")).toEqual(["acme/app", "acme/docs"]);
  expect(asked("12", { ofProject: [], ofThread: [] })).toEqual(["sea/web"]);
  expect(asked("12", { before: "sea/web" })).toEqual(["sea/web"]);
  // Nothing is known of it, so a host is asked for the number, and never for all that it has.
  expect(asked("12", { before: "far/away" })).toEqual(["far/away"]);
  expect(asked("words", { before: "far/away" })).toEqual([]);
  // Of two accounts there, only one may see it.
  expect(asked("12", { before: "far/away", hosts: [ann, AccountId.make("bot")] })).toEqual(["far/away", "far/away"]);
});

const account = (kind: string): Account => ({
  id: AccountId.make(kind),
  kind: ForgeKind.make(kind),
  address: `https://${kind}.example`,
  credential: CredentialRef.make(`loft/${kind}`),
  name: kind,
  person: { login: "ann", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
});
const forge = (kind: string, more: Partial<ShownForge>): ShownForge => ({
  kind: ForgeKind.make(kind),
  name: kind,
  logo: "",
  address: "",
  pages: [],
  service: ServiceId.make(kind),
  can: ["code", "issues", "searches"],
  issuesIn: "repository",
  ...more,
});

const left = (sign: "#" | "!", shown: ReadonlyArray<OfferedItem>) =>
  placesLeft(
    [at("acme/app")],
    shown,
    () => forge("code", { pull: { name: "change", short: "change", sign } }),
    placeKey,
  ).map(({ rows }) => rows);

it("asks for a number that is known only where an issue may have the same, and keeps a row for each", () => {
  const one = item("acme/app", 12, "Login");
  expect([left("#", []), left("#", [one])]).toEqual([[1], []]);
  const issue: OfferedItem = { ...one, ref: { ...one.ref, kind: "issue" } };
  expect([left("!", []), left("!", [one]), left("!", [one, issue])]).toEqual([[2], [1], []]);
});

it("searches titles in these repositories alone, and trackers as a whole", () => {
  const forges = [
    forge("code", {}),
    forge("idle", {}),
    forge("tracker", { issuesIn: "project", can: ["issues", "searches"] }),
  ];
  const searches = (before?: string) =>
    searchesFor({
      words: "login",
      before,
      accounts: forges.map(({ kind }) => account(kind)),
      forgeOf: (kind) => forges.find((one) => one.kind === kind),
      places: [{ accountId: AccountId.make("code"), repository: "acme/app" }],
    }).map(({ accountId, kind, repositories, inTitle }) =>
      [accountId, kind, repositories.join(), inTitle === true ? "by title" : ""].join(" "),
    );
  // A code host without a repository here would be searched as a whole, which finds what strangers have.
  expect(searches()).toEqual([
    "code pull acme/app by title",
    "code issue acme/app by title",
    "tracker issue  by title",
  ]);
  expect(searches("acme/app")).toHaveLength(2);
});
