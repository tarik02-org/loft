import { expect, it } from "vite-plus/test";

import { put, putChosen, shortPath, withoutFolder } from "../pages/chosenFolders.ts";

const HOME = "/home/kim";
const home = { path: HOME, access: "read" } as const;
const keys = { path: "/home/kim/.ssh", access: "none" } as const;
const work = { path: "/home/kim/work", access: "write" } as const;
const ALL = [home, keys, work];

it("puts a folder into a group, by its path", () => {
  const site = { path: "/home/kim/site", access: "write" } as const;
  expect(put(ALL, site, HOME)).toEqual({ folders: [home, keys, site, work] });
  expect(put(ALL, { ...work, access: "none" }, HOME)).toEqual({ folders: [home, keys, { ...work, access: "none" }] });
  // Within one where agents write, what was only read says nothing any more.
  const inner = { path: "/srv/a/b", access: "read" } as const;
  const outer = { path: "/srv/a", access: "write" } as const;
  expect(put([inner], outer, HOME)).toEqual({ folders: [outer] });
});

it("says why something cannot be in a group", () => {
  const why = (path: string, access: "write" | "read" | "none") => put(ALL, { path, access }, HOME).why;
  expect(why(HOME, "write")).toBe("Agents can only read your home folder");
  expect(why("/home/kim/work/site", "read")).toBe("Agents can already write in ~/work");
  expect(why("/home/kim/work/.env", "none")).toBe("Agents can write in ~/work, so they could move it");
  expect(why("/srv/secret", "none")).toBe("It isn't in a folder that agents can read");
  const closed = { path: "/home/kim/site/.env", access: "none" } as const;
  expect(put([home, closed], { path: "/home/kim/site", access: "write" }, HOME).why).toBe(
    "Agents have no access to ~/site/.env in it",
  );
});

it("brings with a home folder what is closed in it, and leaves what the person has said", () => {
  const mine = { ...keys, access: "read" } as const;
  const library = { path: "/home/kim/Library", access: "none" } as const;
  expect(putChosen([mine, work], [home, keys, library], "read", HOME)).toEqual({
    folders: [home, mine, library, work],
  });
  expect(putChosen([], [home, keys], "write", HOME).why).toBe("Agents can only read your home folder");
});

it("takes away with a folder what was closed in it, and nothing else", () => {
  expect(withoutFolder(ALL, HOME)).toEqual([work]);
  expect(withoutFolder(ALL, work.path)).toEqual([home, keys]);
});

it("writes a path in the home folder in short", () => {
  const all = [HOME, "/home/kim/work", "/home/kimberly", "/srv"].map((path) => shortPath(path, HOME));
  expect(all).toEqual(["~", "~/work", "/home/kimberly", "/srv"]);
  expect(shortPath("C:\\Users\\Kim\\work", "C:\\Users\\Kim")).toBe("~\\work");
});
