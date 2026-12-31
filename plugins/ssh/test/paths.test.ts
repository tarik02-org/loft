import { expect, it } from "vite-plus/test";

import { ALL, filtered, folderOfRow, HOME, pathOfRow } from "../src/client/paths.ts";

const entry = (name: string, kind: "directory" | "file") => ({
  name,
  kind,
  size: 1,
  modifiedAt: 0,
  isIgnored: false,
});

it("knows the path of each row, below the home folder and below all of the host", () => {
  const paths = [`${HOME}/`, `${HOME}/site/`, `${HOME}/site/Caddyfile`, `${ALL}/`, `${ALL}/etc/hosts`];
  expect(paths.map((row) => pathOfRow(row, "/home/deploy"))).toEqual([
    "/home/deploy",
    "/home/deploy/site",
    "/home/deploy/site/Caddyfile",
    "/",
    "/etc/hosts",
  ]);
  // As on a router, where one is at the top after signing in.
  expect([`${HOME}/`, `${HOME}/etc/`].map((row) => pathOfRow(row, "/"))).toEqual(["/", "/etc"]);
});

it("puts what is dropped beside all rows into the home folder, and on a file into the folder of that", () => {
  expect(["", `${HOME}/site/Caddyfile`, `${ALL}/etc/`].map(folderOfRow)).toEqual([
    `${HOME}/`,
    `${HOME}/site/`,
    `${ALL}/etc/`,
  ]);
});

it("keeps the folders that are open while somebody looks for a name, as what is found may be in them", () => {
  const folder = {
    entries: [
      entry("site", "directory"),
      entry("old", "directory"),
      entry("Caddyfile", "file"),
      entry("notes", "file"),
    ],
    isCut: false,
  };
  const found = filtered(folder, `${HOME}/`, "caddy", new Set([`${HOME}/`, `${HOME}/site/`]));
  expect(found.entries.map(({ name }) => name)).toEqual(["site", "Caddyfile"]);
  expect(filtered(folder, `${HOME}/`, "  ", new Set())).toEqual(folder);
});
