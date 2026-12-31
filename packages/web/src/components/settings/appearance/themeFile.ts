import { ThemeFile } from "@loft/domain/Theme";
import type { Theme } from "@loft/domain/Theme";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import type { NamedTheme } from "@loft/client/appearance/themes";

const encode = Schema.encodeSync(Schema.fromJsonString(ThemeFile, { space: 2 }));
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const decode = Schema.decodeUnknownResult(ThemeFile, { onExcessProperty: "error" });
const formatted = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => (issue._tag === "UnexpectedKey" ? "Loft doesn't know this" : SchemaIssue.defaultLeafHook(issue)),
});
/** `look.size: Expected a value between 12 and 20`, one on each line. */
const faultsIn = (issue: SchemaIssue.Issue): string =>
  formatted(issue)
    .issues.map(({ message, path = [] }) => `${path.map(String).join(".")}: ${message}`)
    .join("\n");

/** A theme as somebody else can take it. */
export const writeTheme = ({ name, base, look }: Omit<NamedTheme, "id">): string =>
  encode({ loft: "theme", name, base, look });

/** Fails with what is wrong with it, for who has it before them. */
export function readTheme(text: string): Omit<Theme, "id"> {
  const json = Option.getOrUndefined(parse(text));
  if (json === undefined) {
    throw new Error("This isn't JSON. Copy the whole theme, from the first brace to the last.");
  }
  if (typeof json !== "object" || json === null || !("loft" in json)) {
    throw new Error("This is JSON, but not a Loft theme.");
  }
  return Result.match(decode(json), {
    onSuccess: ({ name, base, look }) => ({ name, base, look }),
    onFailure: ({ issue }) => {
      throw new Error(`This theme can't be used. ${faultsIn(issue)}`);
    },
  });
}
