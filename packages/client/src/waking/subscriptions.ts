import { showHidden } from "@loft/domain/hiddenText";
import type { EndReason, Subscription } from "@loft/domain/Subscription";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";

import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";

const REASONS: Readonly<Record<EndReason, string>> = {
  agent: "by its agent",
  person: "by you",
  count: "after the last event it was set up for",
  time: "at the time it was set to end",
  serverRemoved: "because the MCP server was removed",
  serverOff: "because the thread can no longer use the MCP server",
  refused: "by the server",
};

const lasting = (since: number, now: number): string => {
  const time = Elapsed.since(since, now);
  return time === "now" ? "now" : `for ${time}`;
};

interface Standing {
  /** Whether a person should look at it. */
  readonly tone: "quiet" | "warning" | "error";
  readonly text: string;
}

/** How it is with one, in a line. */
export function standingOf({ state, events, lastEventAt, problem }: Subscription, now: number): Standing {
  return Match.valueTags(state, {
    Active: (): Standing =>
      problem === null
        ? {
            tone: "quiet",
            text:
              lastEventAt === null
                ? "No events yet"
                : `${Plural.count(events, "event")}, last one ${Elapsed.ago(lastEventAt, now)}`,
          }
        : {
            tone: "error",
            text: `No events can arrive ${lasting(problem.since, now)}: ${showHidden(problem.message)}. Loft keeps trying.`,
          },
    Ended: ({ at, reason, detail }): Standing => ({
      tone: reason === "refused" ? "error" : "quiet",
      text: `Ended ${Elapsed.ago(at, now)} ${REASONS[reason]}${detail === null ? "" : `: ${showHidden(detail)}`} · ${Plural.count(events, "event")}`,
    }),
  });
}

/** When it ends by itself; nothing if it does not. */
export function endOf({ until }: Subscription, now: number): string | undefined {
  const ends = [
    ...(until.events === null ? [] : [`after ${Plural.count(until.events, "event")}`]),
    ...(until.at === null ? [] : [wakeTime(until.at, now)]),
  ];
  return ends.length === 0 ? undefined : `Ends ${ends.join(" or ")}`;
}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** An object in a line: `project: loft, number: 42`. */
export const inLine = (object: Schema.JsonObject): string =>
  Excerpt.line(
    Object.entries(object)
      .map(([name, value]) => `${name}: ${typeof value === "string" ? value : encodeJson(value)}`)
      .join(", "),
  );
