import * as Excerpt from "@loft/utils/Excerpt";

const LONGEST = 80;

/** The first comment of a script, which is where its agent says what it is for. */
const SCRIPT_PURPOSE = /^\s*(?:\/\/ @options:[^\n]*\n\s*)?(?:\/\/ *(?<line>[^\n]+)|\/\*+\s*(?<block>.+?)\s*\*\/)/s;

/** What a script is for, in the words of its agent. */
export function purposeOf(code: string): string | undefined {
  const { line, block } = SCRIPT_PURPOSE.exec(code)?.groups ?? {};
  const purpose = line ?? block;
  return purpose === undefined ? undefined : Excerpt.line(purpose);
}

const textIn = (given: unknown, name: string): string | undefined => {
  const text: unknown = typeof given === "object" && given !== null ? Reflect.get(given, name) : undefined;
  return typeof text === "string" && text.trim() !== "" ? Excerpt.line(text) : undefined;
};

/** What a call is called where it stands alone, among other things: `Run the tests`, or the command, or its tool. */
export function callName(tool: string, given: unknown): string {
  const code: unknown = typeof given === "object" && given !== null ? Reflect.get(given, "code") : undefined;
  const name =
    textIn(given, "description") ??
    (typeof code === "string" ? (purposeOf(code) ?? "A script") : undefined) ??
    textIn(given, "command") ??
    tool.replaceAll("__", " ").replaceAll("_", " ");
  return Excerpt.start(name, LONGEST);
}
