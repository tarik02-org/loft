import * as ErrorText from "@loft/utils/ErrorText";

import * as NodeSyntax from "./NodeSyntax.ts";

// How a script is made ready for the sandbox, and what a model is told when it fails: what is wrong, and what to write
// instead.

const FILE = "codemode.js";
/** What the sandbox itself puts before a script. */
const OUTSIDE = "(async () => {";
const HEAD =
  "const console = fullConsole(globalThis.console), tools = stoppableTools(globalThis.tools, globalThis.stoppable, globalThis.stop); return (async () => {";
const TAIL = "\n})();";
/** By how much columns of the first line are more than in what the model wrote. */
const SHIFT = OUTSIDE.length + HEAD.length;

const NO_TIMERS =
  "There are no timers. To wait in an environment, run `sleep` in the command of `tools.bash`; to wait for something else, end the script.";
const NO_NODE =
  "This is no Node: there are no modules and no process. Reach files with `tools.read` and `tools.write`, and run programs with `tools.bash`.";
const NO_NETWORK = "There is no network here. Use a tool, or `curl` with `tools.bash` in an environment.";
const NO_JSON =
  "`JSON.parse` got no JSON. A call may have answered with the value itself, as `api` shows: use that as it is.";
const NO_PAGE = "This is no browser: there is no page.";
const INSTEAD = new Map([
  ...["setTimeout", "setInterval", "setImmediate", "clearTimeout", "clearInterval"].map(
    (name) => [name, NO_TIMERS] as const,
  ),
  ...[
    "require",
    "process",
    "module",
    "exports",
    "fs",
    "path",
    "os",
    "child_process",
    "execSync",
    "__dirname",
    "Bun",
    "Deno",
  ].map((name) => [name, NO_NODE] as const),
  ...["fetch", "XMLHttpRequest", "WebSocket", "axios"].map((name) => [name, NO_NETWORK] as const),
  ...["window", "document", "localStorage", "navigator"].map((name) => [name, NO_PAGE] as const),
  ["Intl", "There is no `Intl`, and `toLocaleString` knows no languages: put numbers and dates together yourself."],
  ["crypto", "There is no `crypto`. `Math.random()` is there."],
]);

/** TypeScript that is more than types, by what Node says of it. */
const MORE_THAN_TYPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/enum/i, "There are no enums: use a plain object."],
  [/parameter propert/i, "A constructor cannot declare properties: set them in its body."],
  [/namespace|module/i, "There are no namespaces: use a plain object."],
];

const whole = (body: string) => `${HEAD}${body}${TAIL}`;

/** The script without types, and why they could not be taken out. Blanks take their place, so that lines stay right. */
export const prepared = (code: string): { readonly code: string; readonly problem: string | undefined } => {
  try {
    NodeSyntax.parse(`${OUTSIDE}${code}\n})`);
    return { code: whole(code), problem: undefined };
  } catch {
    try {
      const plain = NodeSyntax.withoutTypes(`${OUTSIDE}${code}\n})`).slice(OUTSIDE.length, -"\n})".length);
      return { code: whole(plain), problem: undefined };
    } catch (error) {
      return { code: whole(code), problem: ErrorText.of(error) };
    }
  }
};

const adviceFor = (error: string, code: string, problem: string | undefined, tools: ReadonlyArray<string>) => {
  const [head = ""] = error.split("\n");
  const missing = /^ReferenceError: (?<name>[\w$]+) is not defined$/.exec(head)?.groups?.["name"];
  if (missing !== undefined) {
    return INSTEAD.get(missing) ?? (tools.includes(missing) ? `Did you mean \`tools.${missing}\`?` : undefined);
  }
  if (head.includes("could not load module")) {
    return NO_NODE;
  }
  if (!head.startsWith("SyntaxError")) {
    return undefined;
  }
  // The script itself is sound, so something in it was not.
  if (problem === undefined && /\bJSON\.parse\(/.test(code)) {
    return NO_JSON;
  }
  if (/^\s*(?:import|export)\s/m.test(code)) {
    return `There is no \`import\` or \`export\`. ${NO_NODE}`;
  }
  return problem === undefined ? undefined : MORE_THAN_TYPES.find(([pattern]) => pattern.test(problem))?.[1];
};

/** An error of the sandbox as the model is told it: with places in what it wrote, the line, and what to do instead. */
export const explained = (
  error: string,
  {
    code,
    problem,
    tools,
  }: { readonly code: string; readonly problem: string | undefined; readonly tools: ReadonlyArray<string> },
): string => {
  const places: Array<{ readonly line: number; readonly column: number }> = [];
  const lines = code.split("\n");
  const told = error.split("\n").flatMap((text) => {
    const found = new RegExp(`${FILE}:(?<line>\\d+):(?<column>\\d+)`).exec(text);
    if (found?.groups === undefined) {
      return [text];
    }
    const line = Number(found.groups["line"]);
    const column = Number(found.groups["column"]) - (line === 1 ? SHIFT : 0);
    if (column < 1 || line > lines.length) {
      // That is not the script's.
      return [];
    }
    places.push({ line, column });
    return [text.replace(found[0], `script:${line}:${column}`)];
  });
  const [place] = places;
  const written = place === undefined ? undefined : lines[place.line - 1];
  const advice = adviceFor(error, code, problem, tools);
  return [
    ...told,
    ...(place === undefined || written === undefined || written.length > 200
      ? []
      : [`> ${written}`, `  ${" ".repeat(place.column - 1)}^`]),
    ...(advice === undefined ? [] : [advice]),
  ].join("\n");
};
