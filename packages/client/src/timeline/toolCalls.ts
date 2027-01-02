import type { ArgumentName } from "@loft/domain/OwnTool";
import { isSkill, mentionsIn, parseMentionHref } from "@loft/domain/Mention";
import { MANIFEST } from "@loft/domain/Skill";
import type { ToolCall } from "@loft/domain/Thread";
import { SKILLS, WORKSPACE } from "@loft/domain/WorkspaceFile";

import type { Work } from "#/timeline/row.ts";

// What the arguments of a call say of it.

/** A text argument of a call. */
export function textIn({ arguments: given }: Pick<ToolCall, "arguments">, name: ArgumentName): string | undefined {
  const value = given[name];
  return typeof value === "string" ? value : undefined;
}

const THREAD = /(?:loft:thread\/)?(?<id>[0-9a-f]{8}-[0-9a-f-]{27})/;
/** The thread that a call of `tell_thread` and the like is about, by a link to it or its ID in this text. */
export const threadIn = (text: string | undefined): string | undefined => THREAD.exec(text ?? "")?.groups?.["id"];
/** The same of a call or a thought: nothing for one that is about no thread. */
export const threadOf = ({ content }: Pick<Work, "content">): string | undefined =>
  content._tag === "Call" ? threadIn(textIn(content.call, "thread")) : undefined;

/** The same of arguments as JSON, which may be cut. */
export function textInJson(json: string, name: string): string | undefined {
  const value = new RegExp(`"${name}":"(?<value>(?:[^"\\\\]|\\\\.)*)`).exec(json)?.groups?.["value"];
  return value?.replace(/\\[nt]/g, " ").replace(/\\(.)/g, "$1");
}

/** The command in such arguments, and whether only its beginning is there. */
export function commandInJson(json: string): { readonly command: string; readonly isCut: boolean } | undefined {
  const found = /"command":"(?<value>(?:[^"\\]|\\.)*)(?<end>"?)/.exec(json)?.groups;
  const written = found?.["value"]?.replace(/\\(.)/g, (_, sign: string) =>
    sign === "n" ? "\n" : sign === "t" ? "\t" : sign,
  );
  const isCut = found?.["end"] === "";
  return written === undefined ? undefined : { command: isCut ? written.replace(/…$/, "") : written, isCut };
}

/**
 * Whether a call is of the files kept here, and of no environment, by what it says in `at`. One that does not say it is
 * of an environment wherever the project has any: `named` in the server's `PlacesLive.ts`.
 */
export const isInWorkspace = (at: string | undefined, hasEnvironments: boolean): boolean =>
  at === undefined ? !hasEnvironments : at === WORKSPACE;

export const argument = ({ content }: Work, name: ArgumentName): string | undefined =>
  content._tag === "Call" ? textIn(content.call, name) : undefined;

/** None of Loft's own tools has two underscores, and no server's name has any. */
const OF_SERVER = /^(?<server>[a-z0-9][a-z0-9_-]*?)__(?<tool>.+?)(?:_[0-9a-f]{16})?$/;

/** The MCP server and its tool that a call is of, as far as the name that models use still says it. */
export function serverCall(name: string): { readonly server: string; readonly tool: string } | undefined {
  const { server, tool } = OF_SERVER.exec(name)?.groups ?? {};
  // No name of a server has the sign that stands there for a dash.
  return server === undefined || tool === undefined ? undefined : { server: server.replaceAll("_", "-"), tool };
}

interface SkillFile {
  readonly skill: string;
  readonly file: string;
}

const SKILL_FILE = new RegExp(`^${SKILLS}/(?<skill>[a-z0-9.-]+)/(?<file>.+)$`);

/** The skill that a file belongs to, if it does. */
export function skillAt(call: ToolCall): SkillFile | undefined {
  // Skills are only there, so a path of theirs says enough.
  const isKept = isInWorkspace(textIn(call, "at"), false);
  const { skill, file } = SKILL_FILE.exec(isKept ? (textIn(call, "path") ?? "") : "")?.groups ?? {};
  return skill === undefined || file === undefined ? undefined : { skill, file };
}

/** The skill that a link leads to, if it leads to one. */
export function skillLinked(call: ToolCall): SkillFile | undefined {
  const link = textIn(call, "link") ?? "";
  const target = mentionsIn(link)[0] ?? parseMentionHref(link.trim());
  return target !== undefined && isSkill(target) ? { skill: target.id, file: MANIFEST } : undefined;
}
