import { matches } from "@loft/domain/Access";
import { LevelId } from "@loft/domain/LevelId";
import { Effort } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { Chosen } from "@loft/domain/Profile";
import { NewPlace, ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { PutAwayBy, ThreadId } from "@loft/domain/Thread";
import { TimeZoneName } from "@loft/domain/TimeZone";
import { Proof } from "@loft/plugin/Proof";
import * as Cron from "effect/Cron";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** Rules know it by this (`automation.create`), and so do addresses of requests and what is sealed: it stays. */
export const AUTOMATION = PluginId.make("automation");

/** It is not there, or not any more. */
export class AutomationGone extends Schema.TaggedError<AutomationGone>()("AutomationGone", { id: Schema.String }) {
  override get message(): string {
    return `There is no automation ${this.id}`;
  }
}

export const AutomationId = Schema.String.pipe(Schema.brand("AutomationId"));
export type AutomationId = typeof AutomationId.Type;

/** Five fields, as seconds would let it run more often than once a minute. */
export const CronExpression = Schema.String.check(
  Schema.makeFilter(
    (text) =>
      (text.trim().split(/\s+/).length === 5 && Result.isSuccess(Cron.parse(text))) ||
      "Not a cron expression of five fields, such as 0 9 * * 1-5",
  ),
);
/** What a request has to say for it to count. */
export const Filter = Schema.Struct({
  /** `body.pull_request.base.ref`, `headers.x-github-event` or `query.name`. */
  path: Schema.String.check(Schema.isPattern(/^(?:body|headers|query)(?:\.[^.]+)+$/)),
  /** Any of these, where `*` stands for any text. */
  values: Schema.NonEmptyArray(Schema.String),
  /** Whether it must be none of them instead. */
  isNot: Schema.Boolean,
});
export type Filter = typeof Filter.Type;

/** Up to a year. */
const EveryMinutes = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 527_040 }));
export const isEveryMinutes = Schema.is(EveryMinutes);

export const Trigger = Schema.Union([
  /** At a time, in milliseconds since the epoch. */
  Schema.TaggedStruct("Once", { at: Schema.Finite }),
  Schema.TaggedStruct("Every", { minutes: EveryMinutes }),
  Schema.TaggedStruct("Cron", { expression: CronExpression, timeZone: TimeZoneName }),
  /** For each request to an address of its own. All filters must let it through. */
  Schema.TaggedStruct("Request", { proof: Schema.NullOr(Proof), filters: Schema.Array(Filter) }),
  /** For each thing that comes into what a source of another plugin looks at so often, such as a search. */
  Schema.TaggedStruct("Comes", {
    source: Schema.NonEmptyString,
    /** What it looks at, as the source has it. */
    wanted: Schema.Json,
    minutes: EveryMinutes,
  }),
]);
export type Trigger = typeof Trigger.Type;
export type Comes = Extract<Trigger, { readonly _tag: "Comes" }>;
export const isSameTrigger = Schema.toEquivalence(Trigger);
/** Whether two look at the same, however often. */
export const looksAtSame = (one: Trigger, other: Trigger): boolean =>
  one._tag === "Comes" && other._tag === "Comes" && isSameTrigger(one, { ...other, minutes: one.minutes });

const newThread = {
  model: Chosen,
  /** Of a model; a profile has its own. */
  effort: Schema.NullOr(Effort),
  /** Without one, as settings say there. */
  level: Schema.optionalKey(LevelId),
};

/** Where the message goes: always into the automation's project, or one inside of it. */
export const Destination = Schema.Union([
  /** A project of its own each time, inside that of the automation. */
  Schema.TaggedStruct("NewProject", { environmentIds: NewPlace.fields.environmentIds, ...newThread }),
  /** One more thread of the automation's project each time, with its files and environments. */
  Schema.TaggedStruct("NewThread", newThread),
  /** The same one each time, which goes on with what it knows. */
  Schema.TaggedStruct("Thread", { threadId: ThreadId }),
]);
export type Destination = typeof Destination.Type;

/** `Skipped` is one that was due while the server was off, or while the thread had not read the last one. */
const RunState = Schema.Literals(["Started", "Skipped", "Failed"]);

export const Run = Schema.Struct({
  id: Schema.String,
  at: Schema.Finite,
  state: RunState,
  /** None once it was removed. */
  threadId: Schema.NullOr(ThreadId),
  detail: Schema.NullOr(Schema.String),
});
export type Run = typeof Run.Type;

const said = {
  title: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
  trigger: Trigger,
  destination: Destination,
  isOn: Schema.Boolean,
};

/** A message that is sent to an agent without a person: at a time, or when somebody asks over HTTP. */
export const Automation = Schema.Struct({
  id: AutomationId,
  /** The one that it belongs to, and goes with. That of its thread, if it has one. */
  projectId: ProjectId,
  ...said,
  /** The thread whose agent made it; none if a person did. */
  madeBy: Schema.NullOr(ThreadId),
  /** When it runs next, if that is known. */
  nextAt: Schema.NullOr(Schema.Finite),
  /** Set while it runs nothing, as its thread or its project is settled, with how often it would have run. */
  paused: Schema.NullOr(Schema.Struct({ by: PutAwayBy, missed: Schema.Int })),
  /** Where requests go, for one that waits for them. */
  hook: Schema.NullOr(
    Schema.Struct({
      path: Schema.String,
      /** The whole address, where the server can be reached from outside. */
      url: Schema.NullOr(Schema.String),
      hasSecret: Schema.Boolean,
    }),
  ),
  lastRun: Schema.NullOr(Run),
  /** What its source looks at, in a line; none for one without, and while the source is not there. */
  looksAt: Schema.NullOr(Schema.String),
  /** Why its source could not look the last time; none if all is well. */
  problem: Schema.NullOr(Schema.String),
  /** Requests that were turned away since the last one that was let in; none if all is well. */
  refused: Schema.NullOr(
    Schema.Struct({
      /** Did not prove who they are from. */
      unproven: Schema.Int,
      /** Came while there were too many. */
      tooMany: Schema.Int,
      at: Schema.Finite,
    }),
  ),
  createdAt: Schema.Finite,
});
export type Automation = typeof Automation.Type;

export const SaveAutomation = Schema.Struct({
  /** Without one it gets a new project, called as it is. */
  projectId: Schema.NullOr(ProjectId),
  /** Of that new one; without it, the usual one. */
  zoneId: Schema.optionalKey(ZoneId),
  ...said,
  /** For the proof of requests. Without it, the one there is stays. */
  secret: Schema.optionalKey(Schema.NonEmptyString),
});
export type SaveAutomation = typeof SaveAutomation.Type;

const MINUTE = 60_000;
/** How late one that is for a time of the day may still run, after the server was off. */
const LATE = 10 * MINUTE;

/** Throws where nothing matches, as for the 30th of February. */
const following = Option.liftThrowable((expression: string, timeZone: string, from: number) =>
  Cron.next(Cron.parseUnsafe(expression, timeZone), from).getTime(),
);
const preceding = Option.liftThrowable((expression: string, timeZone: string, from: number) =>
  Cron.prev(Cron.parseUnsafe(expression, timeZone), from).getTime(),
);

/** When it runs after a time; nothing if it never does by itself. `due` is when it should have run last. */
export const nextRun = (trigger: Trigger, after: number, due: number | null = null): number | null => {
  // From when it was due, so that being late once does not move all that follow.
  const again = ({ minutes }: { readonly minutes: number }) => {
    const every = minutes * MINUTE;
    return due === null || due > after ? (due ?? after + every) : due + every * (Math.floor((after - due) / every) + 1);
  };
  return Match.valueTags(trigger, {
    Once: ({ at }) => (at > after ? at : null),
    Every: again,
    Comes: again,
    Cron: ({ expression, timeZone }) => Option.getOrNull(following(expression, timeZone, after)),
    Request: () => null,
  });
};

/**
 * Whether one that was due is to run now. What a person wants at nine is of little use at noon, while a time that was
 * said once, or a mere interval, is made up for: once, however many were missed.
 */
export const isStillWanted = (trigger: Trigger, now: number): boolean =>
  trigger._tag !== "Cron" ||
  // The start of the minute it runs in counts as before it.
  Option.exists(preceding(trigger.expression, trigger.timeZone, now + 1000), (at) => now - at <= LATE);

/** What came with a request, as filters see it. Names of headers are in small letters. */
export interface Received {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly body: Schema.Json;
}

/** What is in it was read as JSON already. */
const isRecord = (value: Schema.Json | undefined): value is Schema.JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const valueAt = (path: string, { headers, query, body }: Received): string | undefined => {
  const [root, ...names] = path.split(".");
  if (root !== "body") {
    // Their names may have dots.
    const name = names.join(".");
    return root === "headers" ? headers[name.toLowerCase()] : query[name];
  }
  let value: Schema.Json | undefined = body;
  for (const name of names) {
    value = isRecord(value) && Object.hasOwn(value, name) ? value[name] : undefined;
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : undefined;
};

/** The first filter that does not let a request through. What is not there is like none of the values. */
export const refusedBy = (filters: ReadonlyArray<Filter>, received: Received): Filter | undefined =>
  filters.find(({ path, values, isNot }) => {
    const value = valueAt(path, received);
    return (value !== undefined && values.some((pattern) => matches(pattern, value))) === isNot;
  });
