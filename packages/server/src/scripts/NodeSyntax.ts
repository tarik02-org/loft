import { stripTypeScriptTypes } from "node:module";
import { Script } from "node:vm";

// Only Node takes types out of a script and says where its syntax is wrong, without running it.

/** Throws where the syntax is wrong. */
export const parse = (code: string): void => {
  // oxlint-disable-next-line no-new -- only the syntax error matters; the script must not run
  new Script(code);
};

/** Blanks take the place of types, so that lines stay right. */
export const withoutTypes = (code: string): string => stripTypeScriptTypes(code);
