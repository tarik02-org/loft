import type { AppLog, MeasureName } from "@loft/domain/Diagnostics";
import { LONGEST_FAULT } from "@loft/domain/Diagnostics";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Duration from "effect/Duration";
import * as Cause from "effect/Cause";
import * as Logger from "effect/Logger";
import * as LogLevel from "effect/LogLevel";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";

import { outbox } from "#/telemetry/outbox.ts";

const NAME = /^[\w./:@-]{1,100}$/;

interface About {
  /** What went wrong: the whole error, or its cause. */
  readonly error?: unknown;
  readonly request?: string | undefined;
  readonly plugin?: string | undefined;
}

const PRINT = { Info: "info", Warn: "warn", Error: "error" } as const;

const write = (level: AppLog["level"], message: string, { error, request, plugin }: About) => {
  // Whoever has the browser's tools open sees all of it.
  console[PRINT[level]](message, ...[request, plugin, error].filter((part) => part !== undefined));
  outbox.log({
    at: Date.now(),
    level,
    message,
    times: 1,
    ...(request !== undefined && NAME.test(request) ? { request } : {}),
    ...(plugin !== undefined && NAME.test(plugin) ? { plugin } : {}),
    ...(error === undefined
      ? {}
      : { fault: Excerpt.start(Cause.pretty(Cause.isCause(error) ? error : Cause.fail(error)), LONGEST_FAULT) }),
  });
};

/**
 * Logs of the app, which the server puts beside its own. A message is written in the code, and what varies is
 * beside it.
 */
export const log = {
  info: (message: string, about: About = {}) => {
    write("Info", message, about);
  },
  warn: (message: string, about: About = {}) => {
    write("Warn", message, about);
  },
  error: (message: string, about: About = {}) => {
    write("Error", message, about);
  },
};

const LONGEST_MS = Duration.toMillis("1 day");

export const measure = (name: MeasureName, milliseconds: number): void => {
  outbox.measure({ name, milliseconds: Math.min(Math.max(0, Math.round(milliseconds)), LONGEST_MS) });
};

/** For Effect's logs, such as those of plugins. */
export const effectLogger = Logger.make<unknown, void>(({ message, logLevel, cause, fiber }) => {
  if (!LogLevel.isGreaterThanOrEqualTo(logLevel, "Info")) {
    return;
  }
  const parts = [message].flat();
  const { plugin } = fiber.getRef(References.CurrentLogAnnotations);
  const said = parts.find((part) => Predicate.isObject(part) && !(part instanceof Error));
  const error =
    cause.reasons.length > 0
      ? cause
      : (parts.find((part) => part instanceof Error) ??
        ["error", "defect", "cause"]
          .map((key) => (Predicate.hasProperty(said, key) ? said[key] : undefined))
          .find((part) => part !== undefined));
  const text = parts.find((part) => typeof part === "string");
  write(logLevel === "Info" ? "Info" : logLevel === "Warn" ? "Warn" : "Error", text ?? "Something broke", {
    error,
    ...(typeof plugin === "string" ? { plugin } : {}),
  });
});
