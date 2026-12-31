import { AttachmentId } from "@loft/domain/Attachment";
import { expect, it } from "vite-plus/test";

import { attachmentPaths, pathsOf } from "./attachmentPaths.ts";

const pathsFor = (...files: ReadonlyArray<readonly [name: string, seenOn: string | null]>) => [
  ...attachmentPaths(files.map(([name, seenOn]) => ({ name, seenOn }))).keys(),
];

it("has a folder for each day of images that were only seen, and tells equal names apart in each", () => {
  expect(
    pathsFor(
      ["pier.png", "2026-12-26"],
      ["pier.png", null],
      ["pier.png", "2026-12-27"],
      ["pier.png", "2026-12-27"],
      ["pier.png", null],
    ),
  ).toEqual([
    "/attachments/seen/2026-12-26/pier.png",
    "/attachments/pier.png",
    "/attachments/seen/2026-12-27/pier.png",
    "/attachments/seen/2026-12-27/pier-2.png",
    "/attachments/pier-2.png",
  ]);
});

it("leaves the name of their folder to them", () => {
  expect(pathsFor(["seen", null], ["seen", null])).toEqual(["/attachments/seen-2", "/attachments/seen-3"]);
});

it("tells agents where a link leads, and keeps its place among the attachments", () => {
  const same = { name: "a.txt", mimeType: "text/plain", size: 1, seenOn: null };
  const link = { environmentId: null, environment: "nimbus", path: "/srv/a.txt" };
  const files = ["1", "2", "3"].map((id) =>
    Object.assign({ id: AttachmentId.make(id), link: id === "2" ? link : null }, same),
  );
  expect([...pathsOf(files.toReversed()).values()]).toEqual([
    "/attachments/a.txt",
    "/srv/a.txt at nimbus",
    "/attachments/a-3.txt",
  ]);
});
