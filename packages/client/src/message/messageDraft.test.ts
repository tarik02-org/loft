import { AttachmentId } from "@loft/domain/Attachment";
import { EnvironmentId } from "@loft/domain/Environment";
import { CredentialRef } from "@loft/domain/Credential";
import { RepositoryId } from "@loft/domain/Repository";
import { expect, it } from "vite-plus/test";

import type { MessageDraft } from "#/message/drafts.ts";
import {
  filesShown,
  messageOf,
  NOTHING,
  withComing,
  withFile,
  withFolder,
  withoutFile,
  withoutFolder,
} from "#/message/messageDraft.ts";
import type { Upload } from "#/message/uploads.ts";

const file = (id: string) => ({ id: AttachmentId.make(id), name: `${id}.txt`, mimeType: "text/plain", size: 1 });
const upload = (id: string, state: Upload["state"], of: string | null = null): Upload => ({
  id: `upload ${id}`,
  name: `${id}.txt`,
  of,
  preview: undefined,
  state,
});
const done = (id: string, of?: string) => upload(id, { _tag: "Done", attachment: file(id) }, of);
const capture = { id: "c", title: "Page", source: null, url: null, text: "seen", files: [] };
const coming = (id: string, name: string, of: string | null = null) => ({ id, name, size: 1, of });
const isHere = (id: string) => id !== "cut off" && id !== "of capture";
const names = (files: ReadonlyArray<Upload>) => files.map(({ name, state }) => `${name} ${state._tag}`);

it("has files in the order in which they were added, whichever is done sooner", () => {
  const before = { ...NOTHING, files: [file("before")] };
  const second = withFile(before, file("second"), null, () => false);
  const draft = withFile(second, file("first"), null, (id) => id === "second");
  expect(draft.files.map(({ id }) => id)).toEqual(["before", "first", "second"]);
  const shown = filesShown(draft, [done("first"), upload("slow", { _tag: "Uploading" }), done("second")]);
  expect(names(shown)).toEqual(["before.txt Done", "first.txt Done", "slow.txt Uploading", "second.txt Done"]);
});

it("has a file again where it was, though this page did not add it anew", () => {
  const draft = { ...NOTHING, files: [file("first"), file("back"), file("last")] };
  const shown = filesShown(draft, [done("first"), upload("slow", { _tag: "Uploading" }), done("last")]);
  expect(names(shown)).toEqual(["first.txt Done", "slow.txt Uploading", "back.txt Done", "last.txt Done"]);
});

it("shows no file that the draft does not have any more", () => {
  const draft = withoutFile({ ...NOTHING, files: [file("a"), file("b")] }, AttachmentId.make("a"));
  expect(names(filesShown(draft, [done("a"), done("b")]))).toEqual(["b.txt Done"]);
});

it("keeps files with the capture that they belong to, and none for one that is gone", () => {
  const draft = withFile({ ...NOTHING, captures: [capture] }, file("shot"), "c", () => false);
  expect(draft).toMatchObject({ files: [], captures: [{ files: [{ id: "shot" }] }] });
  expect(names(filesShown(draft, [done("shot", "c"), done("late", "gone")]))).toEqual(["shot.txt Done"]);
  expect(withFile(draft, file("late"), "gone", () => false)).toEqual(draft);
});

it("says of a file that no page sends any more that it is not there, until the same is added again", () => {
  const before = withComing({ ...NOTHING, captures: [capture] }, coming("cut off", "a.txt"), isHere);
  const draft = withComing(before, coming("of capture", "a.txt", "c"), isHere);
  expect(names(filesShown(draft, []))).toEqual(["a.txt Failed", "a.txt Failed"]);
  const again = withComing(draft, coming("upload a", "a.txt"), isHere);
  expect(names(filesShown(again, [upload("a", { _tag: "Uploading" })]))).toEqual(["a.txt Uploading", "a.txt Failed"]);
  // Two that are called the same are two files.
  const twice = withComing(again, coming("upload b", "a.txt"), isHere);
  expect(twice.coming?.map(({ id }) => id)).toEqual(["of capture", "upload a", "upload b"]);
});

it("is about a folder once, and is sent with where that is", () => {
  const site = { environmentId: EnvironmentId.make("studio"), environment: "studio", path: "/work/site" };
  const tides = { ...site, path: "/work/tides" };
  const draft = [site, tides, site].reduce(withFolder, NOTHING);
  expect(draft.folders).toEqual([tides, site]);
  expect(messageOf(draft, "")).toEqual({
    text: "",
    attachmentIds: [],
    folders: [tides, site].map(({ environmentId, path }) => ({ environmentId, path })),
  });
  expect(withoutFolder(draft, tides).folders).toEqual([site]);
});

it("sends all that is with it, without the spaces around what is said", () => {
  const line = { old: null, new: 3, text: "const a = 1;" };
  const lines = {
    _tag: "Lines",
    of: { _tag: "Repository", id: RepositoryId.make("r"), since: "commit" },
    path: "a.ts",
    first: { side: "new", number: 3 },
    last: { side: "new", number: 3 },
    lines: [line],
    count: 1,
    above: [],
    below: [],
  } as const;
  const draft: MessageDraft = {
    document: null,
    files: [file("a")],
    captures: [{ ...capture, files: [file("shot")] }],
    citations: [{ key: "k", id: "t/42/text/0-18", label: "use the second one", comment: " why? " }],
    lineComments: [{ key: "l", ...lines, comment: " rename it " }],
    secrets: [{ _tag: "Stored", key: "s", ref: CredentialRef.make("loft/deploy"), kind: "ssh" }],
  };
  expect(messageOf(draft, "Look")).toEqual({
    text: "Look\n\n[@use the second one](loft:message/t/42/text/0-18?comment=why%3F)",
    attachmentIds: ["a"],
    captures: [{ id: "c", title: "Page", source: null, url: null, text: "seen", attachmentIds: ["shot"] }],
    lineComments: [{ ...lines, comment: "rename it" }],
    credentials: [{ _tag: "Stored", ref: "loft/deploy" }],
  });
  expect(messageOf(NOTHING, "Hi")).toEqual({ text: "Hi", attachmentIds: [] });
});
