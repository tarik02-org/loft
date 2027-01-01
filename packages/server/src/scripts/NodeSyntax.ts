import Module from "node:module";
import { Script } from "node:vm";

/** Throws where the syntax is wrong. */
export const parse = (code: string): void => {
  // oxlint-disable-next-line no-new -- only the syntax error matters; the script must not run
  new Script(code);
};

/** Only Node's stripper preserves source positions. */
export const withoutTypes = (start: string, body: string, end: string): string =>
  typeof Bun === "undefined"
    ? Module.stripTypeScriptTypes(start + body + end).slice(start.length, -end.length)
    : new Bun.Transpiler({ loader: "ts" }).transformSync(`return ${start}${body}${end}();`);
