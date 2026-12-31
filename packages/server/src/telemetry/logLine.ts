import * as Iso from "@loft/utils/Iso";
import * as Config from "effect/Config";
import * as Schema from "effect/Schema";

import type { FieldValue, LogEntry } from "./logEntry.ts";

const LogFormat = Schema.Literals(["text", "json"]);
type LogFormat = typeof LogFormat.Type;
/** What a person wants the log to be written as. */
export const logFormat = Config.schema(LogFormat, "LOFT_LOG_FORMAT").pipe(Config.withDefault("text" as const));

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const encodeText = Schema.encodeSync(Schema.fromJsonString(Schema.String));

/** Quoted where it could be taken for more than one value. */
const shown = (value: FieldValue): string => {
  const text = String(value);
  return text !== "" && /^[^\s"=]+$/.test(text) ? text : encodeText(text);
};

const textLine = ({ at, level, from, message, fields, fault, link }: LogEntry): string => {
  const told = [
    ...Object.entries(fields).map(([key, value]) => `${key}=${shown(value)}`),
    ...(link === undefined ? [] : [link]),
  ].join(" ");
  const head = `${Iso.of(at)} ${level.toUpperCase().padEnd(5)} ${from === "app" ? "[app] " : ""}${message}`;
  return [
    told === "" ? head : `${head}  ${told}`,
    // Set in, as no line of an entry is, so that nothing in it passes for one.
    ...(fault === undefined ? [] : fault.split("\n").map((one) => `    ${one}`)),
  ].join("\n");
};

const jsonLine = ({ at, level, from, message, fields, fault, trace, link }: LogEntry): string =>
  encode({
    time: Iso.of(at),
    level: level.toUpperCase(),
    from,
    message,
    ...fields,
    ...(fault === undefined ? {} : { error: fault }),
    ...trace,
    ...(link === undefined ? {} : { link }),
  });

export const lineOf = (format: LogFormat): ((entry: LogEntry) => string) => (format === "json" ? jsonLine : textLine);
