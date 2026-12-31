import { expect, it } from "vite-plus/test";

import { addressIn, editorOf, sshCommandOf } from "./editors.ts";
import type { EditorId, Way } from "./editors.ts";

const HERE: Way = { _tag: "Here" };
const NAMED: Way = { _tag: "Named", host: "mira@build-box" };

const address = (id: EditorId, way: Way | undefined, at: Parameters<typeof addressIn>[3]) => {
  const editor = editorOf(id);
  return editor === undefined ? undefined : addressIn(editor, "nimbus", way, at);
};

const FOLDER = { path: "/work/harbour", line: undefined };
const FILE = { path: "/work/harbour/src/tide.ts", line: 12 };
const NOWHERE = { path: undefined, line: undefined };

// As the documents of the editors have them.
it.each([
  ["vscode", undefined, FOLDER, "vscode://vscode-remote/ssh-remote+nimbus.loft/work/harbour?windowId=_blank"],
  ["vscode", undefined, FILE, "vscode://vscode-remote/ssh-remote+nimbus.loft/work/harbour/src/tide.ts:12"],
  ["vscode", undefined, NOWHERE, "vscode://vscode-remote/ssh-remote+nimbus.loft/?windowId=_blank"],
  ["vscode", HERE, FOLDER, "vscode://file/work/harbour?windowId=_blank"],
  ["vscode", HERE, FILE, "vscode://file/work/harbour/src/tide.ts:12"],
  ["vscode", NAMED, FOLDER, "vscode://vscode-remote/ssh-remote+mira@build-box/work/harbour?windowId=_blank"],
  ["cursor", undefined, FILE, "cursor://vscode-remote/ssh-remote+nimbus.loft/work/harbour/src/tide.ts:12"],
  ["zed", undefined, FOLDER, "zed://ssh/nimbus.loft/work/harbour"],
  ["zed", undefined, FILE, "zed://ssh/nimbus.loft/work/harbour/src/tide.ts:12"],
  ["zed", undefined, NOWHERE, "zed://ssh/nimbus.loft/~/"],
  ["zed", HERE, FILE, "zed://file/work/harbour/src/tide.ts:12"],
  ["zed", NAMED, FOLDER, "zed://ssh/mira@build-box/work/harbour"],
] as const)("%s, %o, %o", (id, way, at, expected) => {
  expect(address(id, way, at)).toBe(expected);
});

it("has signs of a path that mean something in an address be a part of the path", () => {
  const path = "/work/50% done/a?b#c.ts";
  expect(address("vscode", HERE, { path, line: 3 })).toBe("vscode://file/work/50%25%20done/a%3Fb%23c.ts:3");
});

it("begins a path of Windows with its drive", () => {
  expect(address("vscode", HERE, { path: "C:\\work\\my site", line: undefined })).toBe(
    "vscode://file/C:/work/my%20site?windowId=_blank",
  );
});

it("gives the ready-to-run ssh command for each reachability way", () => {
  expect(sshCommandOf("nimbus", undefined)).toBe("loft ssh nimbus");
  expect(sshCommandOf("nimbus", undefined, { isWindows: true })).toBe('& "$HOME\\.loft\\bin\\loft.exe" ssh nimbus');
  expect(sshCommandOf("nimbus", NAMED)).toBe("ssh mira@build-box");
  expect(sshCommandOf("nimbus", NAMED, { isWindows: true })).toBe("ssh mira@build-box");
  expect(sshCommandOf("nimbus", { _tag: "Named", host: "  " })).toBeUndefined();
  expect(sshCommandOf("nimbus", HERE)).toBeUndefined();
});
