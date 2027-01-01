import { LONGEST_FAULT } from "@loft/domain/Diagnostics";
import { showHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Logger from "effect/Logger";
import type * as LogLevel from "effect/LogLevel";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";

import { shortPlaces } from "./shortPlaces.ts";
import { hasEnded } from "./tracer.ts";

const LONGEST = 300;

export type FieldValue = string | number | boolean;

/** All that is said of a log, wherever it goes. */
export interface LogEntry {
  readonly at: number;
  readonly level: LogLevel.LogLevel;
  readonly from: "server" | "app";
  readonly message: string;
  readonly fields: Readonly<Record<string, FieldValue>>;
  /** What went wrong: the message of the error, where it was, and what made it fail. */
  readonly fault?: string;
  readonly trace?: { readonly traceId: string; readonly spanId: string };
  /** For the server's own output alone. */
  readonly link?: string;
}

/** On one line, with signs for what nobody sees, so nothing in it passes for another entry. */
export const plain = (text: string): string => Excerpt.line(showHidden(Excerpt.start(text, LONGEST)));
/** The same on the lines that it has, which are set in wherever they are shown. */
export const plainFault = (text: string): string =>
  showHidden(Excerpt.start(text, LONGEST_FAULT)).replaceAll("\r\n", "\n");

const valueOf = (value: unknown): FieldValue =>
  typeof value === "number" || typeof value === "boolean"
    ? value
    : plain(typeof value === "string" ? value : JsonText.of(value));

const isThrown = (part: unknown): boolean =>
  // BOUNDARY: Logger messages can carry tagged failures from any library, not a closed set of Loft errors.
  part instanceof Error || (Predicate.hasProperty(part, "_tag") && typeof part["_tag"] === "string");

const faultOf = (broke: unknown): string => {
  const { reasons } = Cause.isCause(broke) ? broke : Cause.fail(broke);
  const cause = Cause.fromReasons(
    reasons.map((reason) =>
      // The cause of a request that failed has the answer to it as well. Its status is all there is to know of it.
      reason._tag === "Die" && HttpServerResponse.isHttpServerResponse(reason.defect)
        ? Cause.makeDieReason({ name: "Answer", message: String(reason.defect.status) })
        : reason,
    ),
  );
  return plainFault(shortPlaces(Cause.pretty(cause)));
};

export const entryOf = ({ message, cause, date, logLevel, fiber }: Logger.Options<unknown>): LogEntry => {
  const parts = [message].flat();
  const said: Record<string, unknown> = Object.assign(
    {},
    fiber.getRef(References.CurrentLogAnnotations),
    ...parts.filter((part) => Predicate.isObject(part) && !isThrown(part)),
  );
  // A secret that only who reads this server's own output may have, such as the link that sets the password.
  const { error, defect, cause: given, link, ...rest } = said;
  const broke =
    cause.reasons.length > 0
      ? cause
      : [parts.find(isThrown), error, defect, given].find((one) => one !== undefined && one !== null);
  const text = parts.find((part) => typeof part === "string");
  const span = Context.getOrUndefined(fiber.context, Tracer.ParentSpan);
  return {
    at: date.getTime(),
    level: logLevel,
    from: "server",
    message: text === undefined ? "Something broke" : plain(text),
    fields: Object.fromEntries(
      Object.entries(rest).flatMap(([key, value]) =>
        value === undefined || value === null ? [] : [[key, valueOf(value)]],
      ),
    ),
    ...(broke === undefined ? {} : { fault: faultOf(broke) }),
    // Whoever works in the background still has the span that started them.
    ...(span === undefined || hasEnded(span) ? {} : { trace: { traceId: span.traceId, spanId: span.spanId } }),
    ...(typeof link === "string" ? { link } : {}),
  };
};
