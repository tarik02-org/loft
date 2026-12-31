import { originalPositionFor } from "@jridgewell/trace-mapping";
import type { TraceMap } from "@jridgewell/trace-mapping";

/** A file of the app as pages run it, and what its build says of it. */
export interface BuiltFile {
  readonly code: string;
  readonly map: TraceMap;
}

/**
 * A line of a trace: `at save (https://…/assets/app-C96iCBcZ.js:4:41185)`, and `save@https://…` in other browsers. The
 * last one of an error ends with a brace where what caused it follows.
 */
const LINE = /^(\s*)(?:at (?:(.+?) \()?|([^@\n]*)@)\S*?\/assets\/([\w.~$@+-]+\.js):(\d+):(\d+)\)?( \{)?$/gm;

/** The files of the app that a trace goes through. */
export const filesIn = (trace: string): ReadonlySet<string> =>
  new Set([...trace.matchAll(LINE)].map(([, , , , file = ""]) => file));

/** Of an arrow function, with what is called for a default among them. */
const PARAMETERS = "\\([^()]*(?:\\([^()]*\\)[^()]*)*\\)";

/** What a function or class was called before the build made its name short: by the last one of that name before here. */
const nameBefore = ({ code, map }: BuiltFile, short: string, line: number, column: number): string | undefined => {
  const lines = code.split("\n", line);
  const word = short.replaceAll("$", "\\$");
  const made = new RegExp(
    `(?:function\\*? ?|class )${word}(?![\\w$])|(?<![\\w$.])${word}=(?=(?:async ?)?(?:function|class|[\\w$]+=>|${PARAMETERS}=>))`,
    "g",
  );
  for (let at = lines.length; at > 0; at--) {
    const text = lines[at - 1] ?? "";
    const last = [...(at === line ? text.slice(0, column) : text).matchAll(made)].at(-1);
    if (last !== undefined) {
      const name = last.index + last[0].replace(/=$/, "").length - short.length;
      return originalPositionFor(map, { line: at, column: name }).name ?? undefined;
    }
  }
  return undefined;
};

/**
 * Says of each line of a trace where that is in the code: `saveLayout (packages/web/src/dock/following.ts:88:12)`, and
 * `RpcClient.make (effect/rpc/RpcClient)` in a library. A line of a file that is not among `files` stays as it is.
 */
export const withNames = (trace: string, files: ReadonlyMap<string, BuiltFile>): string =>
  trace.replace(LINE, (whole, indent: string, v8: string | undefined, other: string | undefined, ...found) => {
    const [file, line, column] = [String(found[0]), Number(found[1]), Number(found[2])];
    const built = files.get(file);
    const position = built === undefined ? undefined : originalPositionFor(built.map, { line, column: column - 1 });
    if (built === undefined || position === undefined || position.source === null) {
      return whole;
    }
    const isOurs = /^(?:packages|plugins)\//.test(position.source);
    const place = isOurs ? `${position.source}:${position.line}:${position.column + 1}` : position.source;
    const name = (v8 ?? other ?? "").replace(
      /^((?:async |new )*)([\w$]+)/,
      (_, before: string, short: string) => `${before}${nameBefore(built, short, line, column - 1) ?? short}`,
    );
    return `${indent}at ${name === "" ? place : `${name} (${place})`}${found[3] ?? ""}`;
  });
