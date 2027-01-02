import { COLORS } from "../colors.ts";

const NAME = "--[^\\s,:;(){}\"'`$]+";
/** Only where a name begins, so that no run of hyphens is gone through from each of them. */
const BEGINS = "(?<![^\\s,:;(){}\"'`$])";
const USED = new RegExp(`\\bvar\\(\\s*(${NAME})\\s*\\)`, "gi");
/** In a style, or as a script sets it. */
const DEFINED = new RegExp(`@property\\s+(${NAME})|${BEGINS}(${NAME})(?:\\s*:|["'\`])`, "gi");

/** The variables that these styles and scripts of a page take without another value, and that are nowhere. */
export const undefinedIn = (texts: ReadonlyArray<string>): ReadonlyArray<string> => {
  const all = texts.join("\n");
  const known = new Set<string | undefined>(COLORS);
  for (const [, registered, set] of all.matchAll(DEFINED)) {
    known.add(registered ?? set);
  }

  const used = Array.from(all.matchAll(USED), ([, name = ""]) => name);
  return [...new Set(used)].filter((name) => !known.has(name));
};
