import type { FolderState } from "@loft/domain/fileTree";
import { expect, it } from "vite-plus/test";

import { treeMarksOf } from "#/files/treeMarks.ts";
import type { MarksOf } from "#/files/treeMarks.ts";

const place = (label: string) => ({ key: label, label }) as unknown as MarksOf["looked"][number];
const file = (path: string, kind: string) => ({ path, kind, from: null, added: 1, removed: 0 });
const changes = (...files: ReadonlyArray<ReturnType<typeof file>>) =>
  ({ data: { branch: "main", files } }) as unknown as MarksOf["changes"][number];
const folder = (...entries: ReadonlyArray<object>) => ({ folder: { entries } }) as unknown as FolderState;

it("marks the files of each checkout with what became of them, by their rows", () => {
  const marks = treeMarksOf({
    looked: [place("quay"), place("shed")],
    changes: [
      changes(file("src/tide.ts", "Modified"), file("rope.sh", "Untracked")),
      changes(file("old.md", "Deleted")),
    ],
    folders: new Map(),
  });
  expect(marks).toEqual([
    { path: "quay/src/tide.ts", status: "modified" },
    { path: "quay/rope.sh", status: "untracked" },
    { path: "shed/old.md", status: "deleted" },
  ]);
});

it("marks what git leaves out, and nothing where nobody knows what has changed", () => {
  const marks = treeMarksOf({
    looked: [place("quay")],
    changes: [{ data: undefined }],
    folders: new Map([
      [
        "quay/",
        folder(
          { name: "dist", kind: "directory", isIgnored: true },
          { name: ".env", kind: "file", isIgnored: true },
          { name: "src", kind: "directory", isIgnored: false },
        ),
      ],
    ]),
  });
  expect(marks).toEqual([
    { path: "quay/dist/", status: "ignored" },
    { path: "quay/.env", status: "ignored" },
  ]);
});
