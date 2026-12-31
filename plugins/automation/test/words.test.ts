import { failureOf } from "@loft/domain/testing/forFile";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { Trigger } from "../src/Automation.ts";
import {
  cronOf,
  dayTimeOf,
  describeNext,
  describeTrigger,
  filterLines,
  filtersFrom,
  senderOf,
} from "../src/client/words.ts";

const described = (trigger: Trigger) => describeTrigger(trigger, 0, "Europe/Kyiv");
const cron = (expression: string, timeZone = "Europe/Kyiv") => described({ _tag: "Cron", expression, timeZone });

it("says a time of the day as cron does, and reads it back", () => {
  expect(cronOf({ time: "09:05", days: [] })).toBe("5 9 * * *");
  expect(cronOf({ time: "18:00", days: ["5", "0"] })).toBe("0 18 * * 0,5");
  expect(dayTimeOf("5 9 * * *")).toEqual({ time: "09:05", days: [] });
  expect(dayTimeOf("0 18 * * 0,5")).toEqual({ time: "18:00", days: ["0", "5"] });
  expect(dayTimeOf("0 9 * * 1-5")?.days).toEqual(["1", "2", "3", "4", "5"]);
  // More than the form has fields for.
  expect(["*/5 * * * *", "0 9 1 * *", "0 9 * * MON", "0 9-17 * * *", ""].map(dayTimeOf)).toEqual(
    Array.from({ length: 5 }, () => undefined),
  );
});

it("says when in words", () => {
  expect(cron("0 9 * * 1-5")).toBe("Weekdays at 09:00");
  expect(cron("30 7 * * 6,0", "UTC")).toBe("Sat, Sun at 07:30 in UTC");
  expect(cron("*/5 * * * *")).toBe("Every 5 minutes");
  expect(cron("0 9 1 * *", "UTC")).toBe("At 09:00, on day 1 of the month in UTC");
  expect([1, 90, 120, 1440].map((minutes) => described({ _tag: "Every", minutes }))).toEqual([
    "Every minute",
    "Every 90 minutes",
    "Every 2 hours",
    "Every day",
  ]);
});

it.effect("reads filters as they are written, and says which line is none", () =>
  Effect.gen(function* () {
    const written = "body.action = opened, reopened\n\n headers.x-github-event != ping ";
    const filters = yield* filtersFrom(written);
    expect(filters).toEqual([
      { path: "body.action", values: ["opened", "reopened"], isNot: false },
      { path: "headers.x-github-event", values: ["ping"], isNot: true },
    ]);
    expect(yield* filtersFrom(filterLines(filters).join("\n"))).toEqual(filters);
    for (const wrong of ["action = opened", "body.action", "body.action = ", "body = x"]) {
      expect(yield* failureOf(filtersFrom(`body.a = b\n${wrong}`))).toContain(wrong.trim());
    }
  }),
);

it.effect("leaves filters as they are that nobody has changed, also where a line cannot say them", () =>
  Effect.gen(function* () {
    const before = [
      { path: "body.region", values: ["east,west", " padded "], isNot: false },
      { path: "body.note", values: [""], isNot: true },
    ] as const;
    const [region = "", note = ""] = filterLines(before);
    expect(yield* filtersFrom(`${region}\n${note}`, before)).toEqual(before);
    // Another line is changed.
    expect(yield* filtersFrom(`${region}\nbody.action = opened`, before)).toEqual([
      before[0],
      { path: "body.action", values: ["opened"], isNot: false },
    ]);
    expect(yield* filtersFrom("", before)).toEqual([]);
  }),
);

it("knows whose way to prove a request it is", () => {
  expect(senderOf(null)).toBe("anyone");
  expect(senderOf({ _tag: "Token", header: "x-gitlab-token" })).toBe("gitlab");
  expect(senderOf({ _tag: "Signature", header: "x-signature", prefix: "", encoding: "base64" })).toBeUndefined();
  const asGithub = { _tag: "Signature", header: "X-Hub-Signature-256", prefix: "sha256=" } as const;
  expect(senderOf({ ...asGithub, encoding: "hex" })).toBe("github");
  // The form would write it as GitHub's, and every request would be refused from then on.
  expect(senderOf({ ...asGithub, encoding: "base64" })).toBeUndefined();
});

it("says that one is paused, by what, and how often it would have run", () => {
  const hourly = { isOn: true, nextAt: 1, trigger: { _tag: "Every", minutes: 60 } } as const;
  const next = (paused: { readonly by: "thread" | "project"; readonly missed: number }, isOn = true) =>
    describeNext({ ...hourly, isOn, paused }, 0);
  expect(next({ by: "project", missed: 0 })).toBe("Paused while its project is settled");
  expect(next({ by: "project", missed: 3 })).toBe("Paused while its project is settled, 3 runs missed");
  expect(next({ by: "thread", missed: 1 })).toBe("Paused while its thread is settled, 1 run missed");
  expect(next({ by: "thread", missed: 1 }, false)).toBe("Off");
});
