import { describeThing, thingsInSentence, WORDS } from "@loft/domain/accessWords";
import type { Level } from "@loft/domain/Level";
import type { Line, Own, Speaker, Thing } from "@loft/domain/Permission";
import { calledServer } from "#/connection/serverTitles.ts";

// What levels say, for people.

const BEFORE: Readonly<Record<Own, string>> = {
  "files.read": "before reading files",
  "files.change": "before changing files",
  commands: "before commands",
  computers: "before working on a computer",
  bring: "before adding equipment",
  "thread.search": "before searching outside the project family",
  "thread.read": "before reading outside the project family",
  "thread.send": "before sending work outside the project family",
  "thread.escalate": "before sending work to an agent with more permissions",
  threads: "before working in other threads",
  projects: "before starting projects",
  "credentials.use": "before using credentials",
  "credentials.see": "before seeing the value of credentials",
  "credentials.add": "before adding credentials",
};
const BEFORE_TOOLS = {
  read: "before tools that read",
  write: "before tools that write",
  dangerous: "before dangerous tools",
} as const;
/** Why there is a question: `Night shift asks before commands`. Of what is asked anyway there is nothing to say. */
export function asksInWords(
  by: ReadonlyArray<Speaker>,
  lines: ReadonlyArray<Thing>,
  isAlways: boolean,
): string | undefined {
  const names = by
    .filter(({ kind }) => kind === "level" || kind === "policy" || kind === "set")
    .map(({ name }) => `“${name}”`);
  return names.length === 0
    ? undefined
    : `${names.join(" and ")} ${isAlways ? "always " : ""}${names.length === 1 ? "asks" : "ask"} ${lines
        .map((thing) =>
          thing._tag === "Own"
            ? BEFORE[thing.what]
            : thing._tag === "Tools"
              ? BEFORE_TOOLS[thing.category]
              : `about ${thingsInSentence([thing], calledServer)}`,
        )
        .join(" and ")}`;
}

const ABOUT = {
  read: "Reads and answers. Commands run isolated",
  ask: "Asks before each command and change",
  colleague: "Works freely in the project, asks outside it",
  work: "Works freely in the project, follows your policies outside it",
  full: "Asks only about what always needs your approval",
} as const;
const isBuiltIn = (id: Level["id"]): id is keyof typeof ABOUT => Object.hasOwn(ABOUT, id);

const SHOWN = 2;
/** What lines say, in a line. */
export function linesInWords(lines: ReadonlyArray<Line>): string {
  const said = lines
    .slice(0, SHOWN)
    .map(({ thing, word }) => `${describeThing(thing, calledServer)}: ${WORDS[word].toLowerCase()}`);
  const more = lines.length - said.length;
  return `${said.join(", ")}${more === 0 ? "" : ` and ${more} more`}`;
}

/** What a level is, in a line. */
export const aboutLevel = ({ id, lines }: Pick<Level, "id" | "lines">): string =>
  isBuiltIn(id) ? ABOUT[id] : lines.length === 0 ? "Follows your policies" : linesInWords(lines);
