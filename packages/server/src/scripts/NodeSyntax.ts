import Module from "node:module";
import { Script } from "node:vm";

declare const Bun: {
  readonly Transpiler: new (options: { loader: "ts" }) => { transformSync(code: string): string };
};

/** Throws where the syntax is wrong. */
export const parse = (code: string): void => {
  void new Script(code);
};

/** Only Node's stripper preserves source positions. */
export const withoutTypes = (code: string): string =>
  typeof Bun === "undefined"
    ? Module.stripTypeScriptTypes(code)
    : new Bun.Transpiler({ loader: "ts" }).transformSync(code);
