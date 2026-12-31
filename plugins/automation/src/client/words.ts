import { showHidden } from "@loft/domain/hiddenText";
import { notDone } from "@loft/plugin/client/NotDone";
import type { NotDone } from "@loft/plugin/client/NotDone";
import type { Proof } from "@loft/plugin/Proof";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { wakeTime } from "@loft/utils/wallClock";
import * as Effect from "effect/Effect";
import { toString as cronInWords } from "cronstrue";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import type { Automation, Filter, Run, Trigger } from "../Automation.ts";

/** From Monday on, by their numbers in cron. */
export const WEEKDAYS = [
  { id: "1", name: "Mon" },
  { id: "2", name: "Tue" },
  { id: "3", name: "Wed" },
  { id: "4", name: "Thu" },
  { id: "5", name: "Fri" },
  { id: "6", name: "Sat" },
  { id: "0", name: "Sun" },
] as const;
export type Weekday = (typeof WEEKDAYS)[number]["id"];

interface DayTime {
  /** `09:30`. */
  readonly time: string;
  /** Every day without any. */
  readonly days: ReadonlyArray<Weekday>;
}

const isWeekday = (day: string): day is Weekday => WEEKDAYS.some(({ id }) => id === day);

export function cronOf({ time, days }: DayTime): string {
  const [hour, minute] = time.split(":").map(Number);
  const some = days.length === 0 || days.length === WEEKDAYS.length ? "*" : [...days].toSorted().join(",");
  return `${minute ?? 0} ${hour ?? 0} * * ${some}`;
}

/** The other way round; nothing for an expression that says more than a time and days of the week. */
export function dayTimeOf(expression: string): DayTime | undefined {
  const parts = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(expression.trim());
  if (parts === null) {
    return undefined;
  }
  const [, minute = "", hour = "", said = ""] = parts;
  const days = said === "*" ? [] : said === "1-5" ? ["1", "2", "3", "4", "5"] : said.split(",");
  return days.every(isWeekday) ? { time: `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`, days } : undefined;
}

const WORK_WEEK = "1,2,3,4,5";
const nameDays = (days: ReadonlyArray<Weekday>): string =>
  days.length === 0
    ? "Every day"
    : [...days].toSorted().join(",") === WORK_WEEK
      ? "Weekdays"
      : WEEKDAYS.filter(({ id }) => days.includes(id))
          .map(({ name }) => name)
          .join(", ");

const MINUTE = { minutes: 1, one: "minute", many: "minutes" };
/** What an interval is said in, the smallest first. */
export const UNITS = [MINUTE, { minutes: 60, one: "hour", many: "hours" }, { minutes: 1440, one: "day", many: "days" }];
/** An interval in the largest unit that it is a whole number of. */
export const inUnits = (minutes: number) => {
  const unit = UNITS.findLast((one) => minutes % one.minutes === 0) ?? MINUTE;
  return { unit, count: minutes / unit.minutes };
};
const describeInterval = (minutes: number): string => {
  const { unit, count } = inUnits(minutes);
  return count === 1 ? `Every ${unit.one}` : `Every ${count} ${unit.many}`;
};

/** One that only Effect's reader knows stays as it is written. */
const describeCron = (expression: string): string =>
  Option.getOrElse(
    Option.liftThrowable(cronInWords)(expression, { use24HourTimeFormat: true }),
    () => `At ${expression}`,
  );

export const describeTrigger = (trigger: Trigger, now: number, here: string): string =>
  Match.valueTags(trigger, {
    Once: ({ at }) => `Once, ${wakeTime(at, now)}`,
    Every: ({ minutes }) => describeInterval(minutes),
    Cron: ({ expression, timeZone }) => {
      const known = dayTimeOf(expression);
      const zone = timeZone === here ? "" : ` in ${timeZone}`;
      return known === undefined
        ? `${describeCron(expression)}${zone}`
        : `${nameDays(known.days)} at ${known.time}${zone}`;
    },
    Comes: ({ minutes }) => `Checks ${describeInterval(minutes).toLowerCase()}`,
    Request: ({ filters }) =>
      filters.length === 0 ? "For each HTTP request" : `For HTTP requests where ${filterLines(filters).join(" and ")}`,
  });

interface Standing {
  readonly tone: "quiet" | "error";
  readonly text: string;
}

const RAN: Readonly<Record<Run["state"], string>> = { Started: "Ran", Skipped: "Skipped", Failed: "Failed" };

export function describeRun({ state, at, detail }: Run, now: number): Standing {
  return {
    tone: state === "Failed" ? "error" : "quiet",
    text: `${RAN[state]} ${Elapsed.ago(at, now)}${detail === null ? "" : `: ${showHidden(detail)}`}`,
  };
}

/** What is wrong with the requests that come; nothing if all is well. */
export function describeRefused({ refused, trigger }: Pick<Automation, "refused" | "trigger">, now: number) {
  if (refused === null || trigger._tag !== "Request") {
    return undefined;
  }
  const { unproven, tooMany, at } = refused;
  const what = [
    ...(unproven === 0 ? [] : [`${Plural.count(unproven, "request")} without the right secret`]),
    ...(tooMany === 0 ? [] : [`${Plural.count(tooMany, "request")} over the limit`]),
  ];
  return `${what.join(", ")}, last one ${Elapsed.ago(at, now)}`;
}

/** Why it runs nothing now, and how often it would have. */
const describePaused = ({ by, missed }: NonNullable<Automation["paused"]>): string =>
  `Paused while its ${by} is settled${missed === 0 ? "" : `, ${Plural.count(missed, "run")} missed`}`;

/** What comes next, in a word. */
export const describeNext = (
  { isOn, nextAt, trigger, paused }: Pick<Automation, "isOn" | "nextAt" | "trigger" | "paused">,
  now: number,
): string =>
  !isOn
    ? "Off"
    : paused !== null
      ? describePaused(paused)
      : nextAt !== null
        ? `${trigger._tag === "Comes" ? "Next check" : "Next"} ${wakeTime(nextAt, now)}`
        : trigger._tag === "Request"
          ? "Waiting for requests"
          : "Done";

/** How services prove their requests. */
export const SENDERS = {
  github: {
    name: "GitHub",
    proof: { _tag: "Signature", header: "X-Hub-Signature-256", prefix: "sha256=", encoding: "hex" },
  },
  gitlab: { name: "GitLab", proof: { _tag: "Token", header: "X-Gitlab-Token" } },
  anyone: { name: "Anyone with the address", proof: null },
} as const satisfies Record<string, { readonly name: string; readonly proof: Proof | null }>;
export type Sender = keyof typeof SENDERS;
/** In the order in which a person chooses. */
export const SENDER_IDS = ["github", "gitlab", "anyone"] as const satisfies ReadonlyArray<Sender>;

/** Which of them a proof is of; nothing for another one, such as an agent or a script may have set. */
export function senderOf(proof: Proof | null): Sender | undefined {
  if (proof === null) {
    return "anyone";
  }
  const header = proof.header.toLowerCase();
  return proof._tag === "Signature" &&
    header === "x-hub-signature-256" &&
    proof.prefix === SENDERS.github.proof.prefix &&
    proof.encoding === SENDERS.github.proof.encoding
    ? "github"
    : proof._tag === "Token" && header === "x-gitlab-token"
      ? "gitlab"
      : undefined;
}

export const filterLines = (filters: ReadonlyArray<Filter>): ReadonlyArray<string> =>
  filters.map(({ path, values, isNot }) => `${path} ${isNot ? "!=" : "="} ${values.join(", ")}`);

const LINE = /^(?<path>(?:body|headers|query)(?:\.[^.=!\s]+)+)\s*(?<sign>!?=)\s*(?<values>.*)$/;

/**
 * Filters as a person writes them, one in a line. A line that is as it was stays the filter
 * from `before`: an agent or a script may have made one with values that a line cannot say, such as `a,b`.
 */
export const filtersFrom = (
  written: string,
  before: ReadonlyArray<Filter> = [],
): Effect.Effect<ReadonlyArray<Filter>, NotDone> => {
  const lines = filterLines(before);
  if (written.trim() === lines.join("\n").trim()) {
    return Effect.succeed(before);
  }
  const known = new Map(before.map((filter, index) => [lines[index]?.trim(), filter]));
  const wanted = written
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return Effect.forEach(wanted, (line) => {
    const same = known.get(line);
    if (same !== undefined) {
      return Effect.succeed(same);
    }
    const { path, sign, values = "" } = LINE.exec(line)?.groups ?? {};
    const [first, ...rest] = values
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value !== "");
    if (path === undefined || first === undefined) {
      return notDone(`“${line}” isn't a filter. Write filters like: body.action = opened, reopened`);
    }
    return Effect.succeed({ path, values: [first, ...rest] as const, isNot: sign === "!=" });
  });
};
