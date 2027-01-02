import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import type { FileKind, WorkspaceFile } from "@loft/domain/WorkspaceFile";
import { expect, it } from "vite-plus/test";

import { placesOf, rowAt, sharedFiles, treePathOf } from "#/files/filePlaces.ts";
import type { Row } from "#/files/filePlaces.ts";
import {
  addressOf,
  canBeMain,
  dropFolder,
  fullPath,
  mentionedWith,
  removable,
  takenAwayWith,
  uploadFolder,
} from "#/files/fileRows.ts";

const studio = { id: EnvironmentId.make("studio"), name: "studio", target: { _tag: "Local" } } as const;
const folder = (id: string, path: string, isMain = false) => ({
  id: FolderId.make(id),
  environmentId: studio.id,
  path,
  remote: null,
  isRepository: true,
  isMain,
});
const file = (path: string, kind: FileKind = "file"): WorkspaceFile => ({ path, kind, size: 3, modifiedAt: 1 });

const places = placesOf([folder("1", "/a/loft", true), folder("2", "/a/site")], [studio]);
const shared = sharedFiles([
  file("/workspace/notes", "directory"),
  file("/workspace/notes/plan.md"),
  file("/tmp", "directory"),
  file("/tmp/x"),
  file("/attachments", "directory"),
  file("/attachments/a.png"),
]);
const shown = { projectId: ProjectId.make("p"), places, shared };
const row = (treePath: string): Row => {
  const found = rowAt(places, treePath);
  if (found === undefined) {
    throw new Error(`No row ${treePath}`);
  }
  return found;
};

it("uploads into the folder that is chosen, or that the chosen file is in, where the server keeps files", () => {
  const into = (treePath: string) => uploadFolder(shared, row(treePath));
  expect(uploadFolder(shared, undefined)).toBe("/workspace");
  expect(into("Shared files/")).toBe("/workspace");
  expect(into("Shared files/notes/")).toBe("/workspace/notes");
  expect(into("Shared files/notes/plan.md")).toBe("/workspace/notes");
  expect(into("Shared files/tmp/")).toBe("/tmp");
  // What came with messages is no place for others, and an environment takes none.
  expect(into("Shared files/attachments/")).toBe("/workspace");
  expect(into("loft/src/")).toBe("/workspace");
});

const onto = (treePath?: string) => {
  const to = dropFolder(shown, treePath === undefined ? undefined : row(treePath));
  return to === undefined ? undefined : treePathOf(to);
};

it("takes what is dropped on files of the server, and beside all, and nothing on those of an environment", () => {
  expect(onto()).toBe("Shared files/");
  expect(onto("Shared files/notes/plan.md")).toBe("Shared files/notes/");
  expect(onto("Shared files/tmp/x")).toBe("Shared files/tmp/");
  expect(onto("Shared files/attachments/a.png")).toBe("Shared files/");
  expect(onto("loft/")).toBeUndefined();
});

it("opens files and no folders, by the path that they have where they are", () => {
  expect(addressOf(shared, row("loft/src/a.ts"))).toMatchObject({ place: { repositoryId: "1" }, path: "src/a.ts" });
  expect(addressOf(shared, row("Shared files/tmp/x"))).toEqual({ place: null, path: "/tmp/x" });
  expect(addressOf(shared, row("Shared files/gone.md"))).toBeUndefined();
  expect(addressOf(shared, row("loft/src/"))).toBeUndefined();
  expect(fullPath(shared, row("loft/src/a.ts"))).toBe("/a/loft/src/a.ts");
  expect(fullPath(shared, row("Shared files/"))).toBe("/workspace");
  expect(fullPath(shared, row("Home folder/notes/"))).toBe("~/notes");
  const [home] = placesOf([], [{ ...studio, target: { _tag: "Computer" } }]);
  expect(home && fullPath(shared, { place: home, path: "notes", isFolder: true })).toBe("~/.loft/link/home/notes");
});

it("deletes only what the server keeps for the project, and nothing that came with a message", () => {
  const all = ["Shared files/notes/plan.md", "Shared files/", "Shared files/attachments/a.png", "loft/src/a.ts"];
  expect(all.map((one) => removable(shared, row(one)))).toEqual([
    "/workspace/notes/plan.md",
    "/workspace",
    undefined,
    undefined,
  ]);
});

it("mentions all that are chosen if the row is among them, and else the row alone", () => {
  const chosen = ["loft/src/", "loft/src/a.ts", "Shared files/notes/plan.md"];
  const paths = (treePath: string) => mentionedWith(shown, chosen, row(treePath)).map(({ path }) => path);
  // The folder speaks for what is in it.
  expect(paths("Shared files/notes/plan.md")).toEqual(["/a/loft/src", "/workspace/notes/plan.md"]);
  expect(paths("site/b.ts")).toEqual(["/a/site/b.ts"]);
});

it("takes the chosen folders of the project away, and offers another main one where there is one", () => {
  const chosen = ["loft/", "site/", "loft/src/", "Shared files/"];
  expect(takenAwayWith(places, chosen, row("site/"))).toEqual(["1", "2"]);
  expect(takenAwayWith(places, ["loft/"], row("site/"))).toEqual(["2"]);
  expect(["loft/", "site/", "Shared files/"].map((one) => canBeMain(places, row(one).place))).toEqual([
    false,
    true,
    false,
  ]);
  const alone = placesOf([folder("2", "/a/site")], [studio]);
  expect(alone.some((place) => canBeMain(alone, place))).toBe(false);
});
