import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import type { FileKind, WorkspaceFile } from "@loft/domain/WorkspaceFile";
import { expect, it } from "vite-plus/test";

import {
  canWorkIn,
  isTold,
  mentionOfRow,
  outermost,
  openFolders,
  placesOf,
  placesShown,
  rowAt,
  rowOfFile,
  sharedFiles,
  sharedFolder,
  treePathOf,
  unfoldedTo,
} from "#/files/filePlaces.ts";

const environment = (name: string) => ({ id: EnvironmentId.make(name), name, target: { _tag: "Local" } as const });
const repository = (id: string, at: string, path: string) => ({
  id: RepositoryId.make(id),
  environmentId: EnvironmentId.make(at),
  path,
  remote: null,
  isRepository: true,
  isMain: false,
});
const labels = (...asked: Parameters<typeof placesOf>) =>
  placesShown(placesOf(...asked), new Set()).map(({ label, environment: where }) =>
    where === undefined ? label : `${label} @ ${where}`,
  );
const file = (path: string, kind: FileKind = "file", modifiedAt = 1): WorkspaceFile => ({
  path,
  kind,
  size: 3,
  modifiedAt,
});

it("has the folders first, then the home folders that somebody asked for, then what is kept on the server", () => {
  expect(
    labels(
      [repository("1", "studio", "/home/me/loft"), repository("2", "nimbus", "/srv/site")],
      [environment("rack"), environment("studio"), environment("nimbus")],
    ),
  ).toEqual(["loft @ studio", "site @ nimbus", "Shared files"]);
  const all = placesOf([repository("1", "studio", "/home/me/loft")], [environment("studio"), environment("rack")]);
  expect(placesShown(all, new Set(["rack"])).map(({ label }) => label)).toEqual([
    "loft",
    "Home folder (rack)",
    "Shared files",
  ]);
  expect(labels([], [])).toEqual(["Shared files"]);
});

it("tells places of the same name apart, by no more than it takes", () => {
  const all = [environment("studio"), environment("nimbus"), environment("loft")];
  expect(labels([repository("1", "studio", "/a/loft"), repository("2", "nimbus", "/b/loft")], all.slice(0, 2))).toEqual(
    ["loft (studio) @ studio", "loft (nimbus) @ nimbus", "Shared files"],
  );
  expect(labels([repository("1", "studio", "/a/loft"), repository("2", "studio", "/b/loft")], all.slice(0, 1))).toEqual(
    ["loft (studio, a) @ studio", "loft (studio, b) @ studio", "Shared files"],
  );
  const same = [repository("1", "studio", "/x/a/loft"), repository("2", "studio", "/y/a/loft")];
  expect(new Set(labels(same, all)).size).toBe(3);
});

it("shows what is kept on the server without the folders that are always there", () => {
  const always = ["/workspace", "/tmp", "/attachments", "/skills"].map((path) => file(path, "directory", 0));
  expect([...sharedFiles([...always, file("/skills/a/SKILL.md")]).keys()]).toEqual([]);
  const shared = sharedFiles([
    ...always,
    file("/workspace/notes", "directory"),
    file("/workspace/notes/plan.md"),
    file("/workspace/tmp"),
    file("/tmp/x"),
    file("/attachments/a.png", "file", 0),
  ]);
  expect(Object.fromEntries([...shared].map(([shown, { path }]) => [shown, path]))).toEqual({
    notes: "/workspace/notes",
    "notes/plan.md": "/workspace/notes/plan.md",
    tmp: "/workspace/tmp",
    "tmp (root)": "/tmp",
    "tmp (root)/x": "/tmp/x",
    attachments: "/attachments",
    "attachments/a.png": "/attachments/a.png",
  });
  expect(sharedFolder(shared, "").entries.map(({ name, kind }) => `${kind} ${name}`)).toEqual([
    "directory notes",
    "file tmp",
    "directory tmp (root)",
    "directory attachments",
  ]);
  expect(sharedFolder(shared, "notes").entries.map(({ name }) => name)).toEqual(["plan.md"]);
});

it("shows no two files on the server as one, whatever they are called", () => {
  const files = [file("/workspace/tmp"), file("/workspace/tmp (root)"), file("/tmp", "directory"), file("/tmp/x")];
  const shared = sharedFiles(files);
  expect([...shared.values()].map(({ path }) => path).toSorted()).toEqual(files.map(({ path }) => path).toSorted());
});

it("finds the place and the path of a row, and its row again", () => {
  const places = placesOf([repository("1", "studio", "/a/loft")], [environment("studio")]);
  for (const treePath of ["loft/", "loft/src/", "loft/src/a.ts", "Shared files/notes/"]) {
    const row = rowAt(places, treePath);
    expect(row === undefined ? undefined : treePathOf(row)).toBe(treePath);
  }
  expect(rowAt(places, "loft/src/")).toMatchObject({ path: "src", isFolder: true, place: { label: "loft" } });
  expect(rowAt(places, "gone/a")).toBeUndefined();
});

it("knows that git tells of what comes and goes in a checkout, and in nothing else", () => {
  const plain = { ...repository("2", "studio", "/a/papers"), isRepository: false };
  const places = placesOf([repository("1", "studio", "/a/loft"), plain], [environment("studio")]);
  expect(places.map((place) => [place.label, isTold(place)])).toEqual([
    ["loft", true],
    ["papers", false],
    ["Home folder", false],
    ["Shared files", false],
  ]);
});

it("offers to work in folders that git does not speak of already", () => {
  const plain = { ...repository("2", "studio", "/a/papers"), isRepository: false };
  const places = placesOf([repository("1", "studio", "/a/loft"), plain], [environment("studio")]);
  const can = (treePath: string) => {
    const row = rowAt(places, treePath);
    return row === undefined ? undefined : canWorkIn(row);
  };
  expect(can("Home folder/work/")).toBe(true);
  expect(can("papers/letters/")).toBe(true);
  expect(can("papers/")).toBe(false);
  expect(can("papers/first.md")).toBe(false);
  expect(can("loft/src/")).toBe(false);
  expect(can("Shared files/notes/")).toBe(false);
});

it("says what a row is in a message, a folder with a slash", () => {
  const places = placesOf([repository("1", "studio", "/a/loft")], [environment("studio")]);
  const project = ProjectId.make("p");
  const mention = (treePath: string, path: string) => {
    const row = rowAt(places, treePath);
    return row === undefined ? undefined : mentionOfRow(project, row, path);
  };
  expect(mention("loft/src/a.ts", "src/a.ts")).toEqual({ kind: "file", id: "p/repository:1/src/a.ts", label: "a.ts" });
  expect(mention("loft/src/", "src")).toEqual({ kind: "file", id: "p/repository:1/src/", label: "src/" });
  expect(mention("loft/", "")).toEqual({ kind: "file", id: "p/repository:1/", label: "loft" });
  expect(mention("Shared files/notes/", "/workspace/notes")).toEqual({
    kind: "file",
    id: "p/shared//workspace/notes/",
    label: "notes/",
  });
  expect(mention("Shared files/", "/workspace")).toEqual({ kind: "files", id: "p", label: "files" });
});

it("speaks of a folder once, and not of what is in it too", () => {
  expect(outermost(["a/src/", "a/src/b.ts", "a/src/c/", "a/srcs.ts"])).toEqual(["a/src/", "a/srcs.ts"]);
});

it("reads only folders that are in sight", () => {
  const places = placesOf([repository("1", "studio", "/a/loft")], [environment("studio")]);
  const unfolded = new Set([
    "repository:1/",
    "repository:1/src/",
    "repository:1/docs/deep/",
    "repository:2/",
    "shared/notes/",
  ]);
  expect(openFolders(places, unfolded).map(({ place, path }) => `${place.label}:${path}`)).toEqual([
    "loft:",
    "loft:src",
  ]);
});

it("shows the row of a file that is open, with the folders it is in", () => {
  const places = placesOf([repository("1", "studio", "/a/loft")], [environment("studio")]);
  const shared = sharedFiles([file("/workspace/notes", "directory"), file("/workspace/notes/plan.md")]);
  const at = { _tag: "Repository", repositoryId: RepositoryId.make("1") } as const;
  const row = rowOfFile(places, shared, { place: at, path: "src/web/a.ts" });
  expect(row === undefined ? undefined : treePathOf(row)).toBe("loft/src/web/a.ts");
  expect(row === undefined ? undefined : unfoldedTo(["shared/", "repository:1/"], row)).toEqual([
    "shared/",
    "repository:1/",
    "repository:1/src/",
    "repository:1/src/web/",
  ]);
  const kept = rowOfFile(places, shared, { place: null, path: "/workspace/notes/plan.md" });
  expect(kept === undefined ? undefined : treePathOf(kept)).toBe("Shared files/notes/plan.md");
  expect(rowOfFile(places, shared, { place: null, path: "/workspace/gone.md" })).toBeUndefined();
  const elsewhere = { _tag: "Repository", repositoryId: RepositoryId.make("2") } as const;
  expect(rowOfFile(places, shared, { place: elsewhere, path: "a.ts" })).toBeUndefined();
});
