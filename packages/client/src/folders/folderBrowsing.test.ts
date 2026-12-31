import { expect, it } from "vite-plus/test";

import {
  crumbsOf,
  folderAbove,
  folderRows,
  folderToLookIn,
  folderToMake,
  readPasted,
  readTyped,
  takenFor,
} from "#/folders/folderBrowsing.ts";

const HOME = "/home/mira";

const known = [
  { path: "/srv/api", isRepository: true, projects: ["Meridian API"] },
  { path: `${HOME}/work/tides`, isRepository: true, projects: ["Tidewatch"] },
  { path: `${HOME}/notes`, isRepository: false, projects: ["Homelab"] },
];
const atHome = {
  home: HOME,
  path: HOME,
  checkout: null as string | null,
  isCut: false,
  problem: null as string | null,
  canBeMade: false,
  others: ["letters.txt"],
  folders: [
    { name: "music", isRepository: false },
    { name: ".config", isRepository: false },
    { name: "work", isRepository: false },
    { name: "zebra", isRepository: true },
    { name: "notes", isRepository: false },
    { name: "homework", isRepository: true },
  ],
};

const look = (text: string, more: Partial<Parameters<typeof folderRows>[0]> = {}) => {
  const { known: first, there } = folderRows({
    known,
    there: atHome,
    typed: readTyped(text),
    isStart: true,
    leaveOut: [],
    ...more,
  });
  return { known: first.map(({ path }) => path), there: there.map(({ name }) => name) };
};

it("offers folders of projects first, the ones used last before others, and then what is there, checkouts first", () => {
  expect(look("")).toEqual({
    known: ["/srv/api", `${HOME}/work/tides`, `${HOME}/notes`],
    // Not again what stands above, and no hidden ones.
    there: ["homework", "zebra", "music", "work"],
  });
});

it("offers only what is there once somebody went somewhere", () => {
  expect(look("", { isStart: false })).toEqual({ known: [], there: ["homework", "zebra", "music", "notes", "work"] });
});

it("leaves out what can be chosen elsewhere, but not from the folder that it is in", () => {
  const { known: first, there } = look("", { leaveOut: [`${HOME}/notes`] });
  expect(first).toEqual(["/srv/api", `${HOME}/work/tides`]);
  expect(there).toContain("notes");
});

it("shows what is known while the environment has not answered", () => {
  expect(look("", { there: undefined })).toEqual({ known: known.map(({ path }) => path), there: [] });
  expect(look("tide", { there: undefined })).toEqual({ known: [`${HOME}/work/tides`], there: [] });
});

it("finds by parts of names, the nearest first, and deeper ones by their projects and the way to them", () => {
  expect(look("work")).toEqual({ known: [`${HOME}/work/tides`], there: ["work", "homework"] });
  expect(look("meridian").known).toEqual(["/srv/api"]);
  // All of them are in the home folder, which says nothing.
  expect(look("mira").known).toEqual([]);
});

const isKnownFirst = (text: string) =>
  folderRows({
    known: [...known, { path: `${HOME}/old/homew`, isRepository: true, projects: ["Old"] }],
    there: atHome,
    typed: readTyped(text),
    isStart: true,
    leaveOut: [],
  }).isKnownFirst;

it("begins with what is nearest to the words, and with what is there to go on with a path", () => {
  expect(["", "homew", "~/homew", "work", "tides"].map(isKnownFirst)).toEqual([true, true, false, false, true]);
});

it("shows hidden folders once a dot is typed", () => {
  expect(look(".").there).toEqual([".config"]);
  expect(look(".co").there).toEqual([".config"]);
});

it("finds below a folder whose path is typed", () => {
  expect(look("~/ti")).toEqual({ known: [`${HOME}/work/tides`], there: [] });
  expect(look("~/")).toEqual({ known: [], there: ["homework", "zebra", "music", "notes", "work"] });
});

it("says how many it does not show of very many", () => {
  const folders = Array.from({ length: 230 }, (_, index) => ({ name: `a${index}`, isRepository: false }));
  const rows = folderRows({
    known: [],
    there: { ...atHome, folders },
    typed: readTyped(""),
    isStart: true,
    leaveOut: [],
  });
  expect(rows.there.length + rows.more).toBe(230);
  expect(rows.more).toBeGreaterThan(0);
  expect(rows.there.slice(0, 3).map(({ name }) => name)).toEqual(["a0", "a1", "a2"]);
});

it("goes where a path that is typed or pasted leads", () => {
  const from = (text: string) => folderToLookIn(`${HOME}/work`, readTyped(text));
  expect(from("tid")).toBe(`${HOME}/work`);
  expect(from("tides/src")).toBe(`${HOME}/work/tides/`);
  expect(from("..")).toBe(`${HOME}/work/../`);
  expect(from("~")).toBe("~/");
  expect(from("~/no")).toBe("~/");
  expect(from("/srv/api")).toBe("/srv/");
  expect(from(String.raw`C:\Users\mi`)).toBe("C:\\Users\\");
  expect(["/srv/api", " ~/notes/\n", "/", "api", "/a\n/b"].map(readPasted)).toEqual([
    "/srv/api/",
    "~/notes/",
    "/",
    undefined,
    undefined,
  ]);
});

it("has each part of a path to go to", () => {
  expect(crumbsOf(`${HOME}/work/tides`, HOME)).toEqual([
    { name: "~", path: HOME },
    { name: "work", path: `${HOME}/work` },
    { name: "tides", path: `${HOME}/work/tides` },
  ]);
  expect(crumbsOf("/srv/api", HOME).map(({ path }) => path)).toEqual(["/", "/srv", "/srv/api"]);
  expect(crumbsOf("C:/work/a", "C:/Users/mira").map(({ path }) => path)).toEqual(["C:/", "C:/work", "C:/work/a"]);
  expect([HOME, "/srv", "/", "C:/work", "C:/"].map(folderAbove)).toEqual(["/home", "/", undefined, "C:/", undefined]);
});

const take = (meant: Partial<Parameters<typeof takenFor>[0]>) => takenFor({ there: atHome, ...meant });

it("takes the folder that is looked in, or the row that was found, and of a checkout all of it", () => {
  const row = { path: `${HOME}/music`, name: "music", isRepository: false, projects: [] };
  const inside = { path: `${HOME}/zebra/src`, checkout: `${HOME}/zebra`, problem: null };
  expect(take({})).toEqual({ path: HOME, isAround: false });
  expect(take({ row })).toEqual({ path: `${HOME}/music`, isAround: false });
  expect(take({ there: inside })).toEqual({ path: `${HOME}/zebra`, isAround: true });
  expect(take({ there: { ...inside, path: `${HOME}/zebra` } })).toEqual({ path: `${HOME}/zebra`, isAround: false });
  // Another checkout in it is one of its own, and what is elsewhere is not in it.
  expect(take({ there: inside, row: { ...row, path: `${HOME}/zebra/src/sub`, isRepository: true } })).toEqual({
    path: `${HOME}/zebra/src/sub`,
    isAround: false,
  });
  expect(take({ there: inside, row })).toEqual({ path: `${HOME}/music`, isAround: false });
});

it("takes nothing that is not there", () => {
  expect(takenFor({ there: undefined })).toBeUndefined();
  expect(takenFor({ there: { ...atHome, problem: "There is no such folder" } })).toBeUndefined();
});

const makes = (text: string, there: Partial<typeof atHome> = {}) =>
  folderToMake(readTyped(text), { ...atHome, ...there });

it("makes a folder by a name that nothing there has", () => {
  expect(["paint", "~/paint", " paint ", "mus"].map((text) => makes(text))).toEqual([
    `${HOME}/paint`,
    `${HOME}/paint`,
    `${HOME}/paint`,
    `${HOME}/mus`,
  ]);
  const none = ["music", "Music", ".config", "letters.txt", "", "~/", ".", ".."];
  expect(none.map((text) => makes(text))).toEqual(none.map(() => undefined));
});

it("makes a path of which more is missing, but not below a file", () => {
  const missing = { path: `${HOME}/boats/red`, folders: [], others: [], problem: "There is no such folder" };
  const all = ["~/boats/red/small", "~/boats/red/"];
  expect(all.map((text) => makes(text, { ...missing, canBeMade: true }))).toEqual([
    `${HOME}/boats/red/small`,
    `${HOME}/boats/red`,
  ]);
  expect(all.map((text) => makes(text, missing))).toEqual([undefined, undefined]);
  // Whoever has only gone to a folder that is not there any more has asked for none.
  expect(makes("", { ...missing, canBeMade: true })).toBeUndefined();
});

it("makes none in a checkout, which is only taken whole, nor where it is not known what is there", () => {
  expect(makes("paint", { checkout: HOME })).toBeUndefined();
  expect(folderToMake(readTyped("paint"), undefined)).toBeUndefined();
});
