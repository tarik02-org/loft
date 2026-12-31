import { withoutHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";
import type * as Schema from "effect/Schema";

/* oxlint-disable no-control-regex -- control characters are what this module removes */
/** Escape sequences of terminals: CSI, the strings up to their end, and the short ones. */
const ESCAPES =
  /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|(?:\u001B[\]PX^_]|[\u009D\u0090\u0098\u009E\u009F])[^\u0007\u001B\u009C]*(?:\u0007|\u001B\\|\u009C)?|\u001B[ -/]*[0-~]?/g;

const MAX_LINE = 200;
const MAX_TEXT = 20_000;

/** Text of a server with nothing hidden in it, however long. */
export const plainText = (text: string): string =>
  withoutHidden(text.toWellFormed().replaceAll("\r\n", "\n").replaceAll(ESCAPES, ""));

/** The same of each text in a value, also of the names in it. */
export const plainJson = (value: Schema.Json): Schema.Json =>
  typeof value === "string"
    ? plainText(value)
    : Array.isArray(value)
      ? value.map(plainJson)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(Object.entries(value).map(([name, one]) => [plainText(name), plainJson(one)]))
        : value;

/** Text of a server that people read in several lines, such as a description. */
export const cleanText = (text: string): string => Excerpt.start(plainText(text), MAX_TEXT);

/** Text of a server that people read as a name or a title. */
export const cleanLine = (text: string): string => Excerpt.start(Excerpt.line(cleanText(text)), MAX_LINE);

/** Whether a name can be shown as it is, so what a person allows is what is called. */
export const isPlain = (name: string): boolean => name !== "" && cleanLine(name) === name;

const PAGE_PROTOCOLS = new Set(["https:", "http:"]);

/** An address that is safe to put into a link; `javascript:` and the like are not. */
export const pageUrl = (address: string): string | null => {
  const url = URL.parse(address);
  return url !== null && PAGE_PROTOCOLS.has(url.protocol) ? url.href : null;
};
