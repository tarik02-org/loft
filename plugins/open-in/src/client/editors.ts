import * as PercentCode from "@loft/utils/PercentCode";
import * as Schema from "effect/Schema";

export const EditorId = Schema.Literals(["vscode", "cursor", "zed"]);
export type EditorId = typeof EditorId.Type;

/** How this computer gets to an environment, if not by `loft ssh`. */
export const Way = Schema.Union([
  /** By another name that its `ssh` knows, also as `mira@build-box` or with a port: nothing in it is encoded. */
  Schema.TaggedStruct("Named", { host: Schema.String }),
  /** It is this computer. */
  Schema.TaggedStruct("Here", {}),
]);
export type Way = typeof Way.Type;

/** By `loft ssh setup` each environment is a host of this name. */
export const hostOf = (environment: string): string => `${environment}.loft`;

interface Goal {
  /** None where the files are on this computer. */
  readonly host: string | undefined;
  /** The full path, if somebody knows one. */
  readonly path: string | undefined;
  /** Of a file. */
  readonly line: number | undefined;
}

interface Editor {
  readonly id: EditorId;
  readonly name: string;
  readonly addressOf: (goal: Goal) => string;
}

/** As the path of an address. Those of Windows begin with a drive: `/C:/work`. */
const inAddress = (path: string): string => {
  const slashed = path.replaceAll("\\", "/");
  const whole = slashed.startsWith("/") ? slashed : `/${slashed}`;
  return whole
    .split("/")
    .map((part, at) => (at === 1 && /^[A-Za-z]:$/.test(part) ? part : PercentCode.encode(part)))
    .join("/");
};
const atLine = (path: string, line: number | undefined) => (line === undefined ? path : `${path}:${line}`);

/**
 * VS Code takes a path on another host for a file only if a line follows it. A folder gets a window of its own: without
 * that it takes the place of what is open in the last one. A file goes to the window that has its folder.
 */
const likeVsCode =
  (scheme: string) =>
  ({ host, path = "/", line }: Goal): string => {
    const to = host === undefined ? "file" : `vscode-remote/ssh-remote+${host}`;
    return `${scheme}://${to}${atLine(inAddress(path), line)}${line === undefined ? "?windowId=_blank" : ""}`;
  };

const inZed = ({ host, path = "/~/", line }: Goal): string =>
  `zed://${host === undefined ? "file" : `ssh/${host}`}${atLine(inAddress(path), line)}`;

export const EDITORS: ReadonlyArray<Editor> = [
  { id: "vscode", name: "VS Code", addressOf: likeVsCode("vscode") },
  { id: "cursor", name: "Cursor", addressOf: likeVsCode("cursor") },
  { id: "zed", name: "Zed", addressOf: inZed },
];
export const editorOf = (id: EditorId): Editor | undefined => EDITORS.find((one) => one.id === id);

/** Where an editor finds a place of an environment. */
export const addressIn = (
  editor: Editor,
  environment: string,
  way: Way | undefined,
  at: Pick<Goal, "path" | "line">,
): string =>
  editor.addressOf({
    ...at,
    host: way === undefined ? hostOf(environment) : way._tag === "Named" ? way.host : undefined,
  });

/** The command to connect to an environment over SSH, or none when it is this computer. */
export const sshCommandOf = (
  environment: string,
  way: Way | undefined,
  options?: { readonly isWindows?: boolean },
): string | undefined => {
  if (way === undefined) {
    return options?.isWindows === true
      ? `& "$HOME\\.loft\\bin\\loft.exe" ssh ${environment}`
      : `loft ssh ${environment}`;
  }
  if (way._tag === "Named") {
    const host = way.host.trim();
    return host === "" ? undefined : `ssh ${host}`;
  }
  return undefined;
};
