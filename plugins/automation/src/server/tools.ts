import type * as Thread from "@loft/domain/Thread";
import { TimeZoneName } from "@loft/domain/TimeZone";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AUTOMATION, CronExpression, isEveryMinutes } from "../Automation.ts";
import type { Automation, Comes, Destination, Trigger } from "../Automation.ts";
import { Sources } from "../contract/Sources.ts";
import type { Source } from "../contract/Sources.ts";
import { Automations } from "./Automations.ts";
import { describeTrigger } from "./describing.ts";

const CREATE = PluginTool.makeAction({
  plugin: AUTOMATION,
  name: "create",
  does: "schedule work",
  doesTo: { "new-thread": "start threads on a schedule", "this-thread": "go on here on a schedule" },
});
const END = PluginTool.makeAction({
  plugin: AUTOMATION,
  name: "end",
  does: "remove what is scheduled",
});

const EVERY = "`every_minutes` is from 1 to 527040";
const isCronExpression = Schema.is(CronExpression);
const isTimeZoneName = Schema.is(TimeZoneName);

const describeState = ({ isOn, nextAt, lastRun, hook, problem }: Automation): string =>
  [
    isOn ? "on" : "off",
    ...(nextAt === null ? [] : [`next at ${Iso.of(nextAt)}`]),
    ...(hook === null ? [] : [`at POST ${hook.url ?? hook.path}`]),
    ...(problem === null ? [] : [`cannot look: ${problem}`]),
    ...(lastRun === null
      ? ["has not run yet"]
      : [`last: ${lastRun.state} at ${Iso.of(lastRun.at)}${lastRun.detail === null ? "" : ` (${lastRun.detail})`}`]),
  ].join(", ");

const When = {
  at: Schema.optionalKey(Schema.String.annotate({ description: "Once: 2026-01-31T12:00:00Z" })),
  in_minutes: Schema.optionalKey(Schema.Int.annotate({ description: "Once" })),
  every_minutes: Schema.optionalKey(Schema.Int.annotate({ description: "Again and again" })),
  cron: Schema.optionalKey(
    Schema.String.annotate({
      description: "Five fields, such as 0 9 * * 1-5",
    }),
  ),
  comes_in: Schema.optionalKey(
    Schema.Struct({ source: Schema.String, wanted: Schema.optionalKey(Schema.Json) }).annotate({
      description:
        "For each thing that comes into something, such as a search for issues; `every_minutes` is how often that is looked at, 5 without it. Without `wanted` you are told which sources there are and what each wants",
    }),
  ),
};
const WhenInput = Schema.Struct(When);

/** What an agent has said of when, before it is known from which moment on that counts. */
type Wish = Trigger | { readonly _tag: "In"; readonly minutes: number };

const LOOKS_EVERY = 5;

/** What an agent wants to have looked at, as its source keeps it. */
const comesOf = Effect.fnUntraced(function* (
  { comes_in: comes, at, in_minutes: minutes, every_minutes: every = LOOKS_EVERY, cron }: typeof WhenInput.Type,
  sources: ReadonlyArray<Source>,
): Effect.fn.Return<Comes | undefined, Tool.ToolFailure, Caller> {
  if (comes === undefined) {
    return undefined;
  }
  if ([at, minutes, cron].some((one) => one !== undefined)) {
    return yield* Tool.failed("Beside `comes_in` only `every_minutes` can say when");
  }
  if (!isEveryMinutes(every)) {
    return yield* Tool.failed(EVERY);
  }
  const source = sources.find(({ id }) => id === comes.source);
  if (source === undefined || comes.wanted === undefined) {
    const all = yield* Effect.forEach(sources, ({ id, wants }) => Effect.map(wants, (said) => `- \`${id}\`: ${said}`));
    return yield* Tool.failed(
      sources.length === 0
        ? "Nothing can be looked at here"
        : ["Say `source` and `wanted`. There are:", ...all].join("\n"),
    );
  }
  const wanted = yield* Effect.catchTag(source.read(comes.wanted), "Rejected", Tool.toFailure);
  return { _tag: "Comes", source: source.id, wanted, minutes: every };
});

/** Which of the ways to say when was taken. */
const wishOf = Effect.fnUntraced(function* (
  when: typeof WhenInput.Type,
  timeZone: string | undefined,
  sources: ReadonlyArray<Source>,
): Effect.fn.Return<Wish, Tool.ToolFailure, Caller> {
  const comes = yield* comesOf(when, sources);
  if (comes !== undefined) {
    return comes;
  }
  const { at, in_minutes: minutes, every_minutes: every, cron } = when;
  if ([at, minutes, every, cron].filter((one) => one !== undefined).length !== 1) {
    return yield* Tool.failed("Say one of `at`, `in_minutes`, `every_minutes`, `cron` and `comes_in`");
  }
  if (at !== undefined) {
    const time = DateTime.make(at);
    return Option.isNone(time)
      ? yield* Tool.failed("`at` is not a time, such as 2026-01-31T12:00:00Z")
      : { _tag: "Once", at: DateTime.toEpochMillis(time.value) };
  }
  if (minutes !== undefined) {
    return { _tag: "In", minutes };
  }
  if (every !== undefined) {
    return isEveryMinutes(every) ? { _tag: "Every", minutes: every } : yield* Tool.failed(EVERY);
  }
  const zone = timeZone ?? DateTime.zoneToString(DateTime.zoneMakeLocal());
  if (cron === undefined || !isCronExpression(cron)) {
    return yield* Tool.failed("`cron` is not a cron expression of five fields, such as 0 9 * * 1-5");
  }
  return isTimeZoneName(zone)
    ? { _tag: "Cron", expression: cron, timeZone: zone }
    : yield* Tool.failed("`time_zone` is not a time zone, such as Europe/Kyiv");
});

/** For the person who is asked, and so the same however long they think. */
const describeWish = (wish: Wish, looksAt: string | null): string =>
  wish._tag === "In"
    ? `once, in ${wish.minutes === 1 ? "a minute" : `${wish.minutes} minutes`}`
    : describeTrigger(wish, looksAt);

const triggerOf = (wish: Wish): Effect.Effect<Trigger> =>
  wish._tag === "In"
    ? Effect.map(Clock.currentTimeMillis, (now) => ({ _tag: "Once", at: now + wish.minutes * 60_000 }))
    : Effect.succeed(wish);

const isMadeBy = (threadId: Thread.ThreadId) => (one: Automation) => one.madeBy === threadId;

/** Lets an agent have work done later, without anybody who asks for it. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const automations = yield* Automations;
    const threads = yield* Threads;
    const work = yield* Work;
    const sources = yield* Sources;

    const mine = Effect.fnUntraced(function* () {
      const { threadId } = yield* Caller;
      const isHere = ({ destination }: Automation) =>
        destination._tag === "Thread" && destination.threadId === threadId;
      return (yield* automations.list).filter((one) => isMadeBy(threadId)(one) || isHere(one));
    });
    /** One that the person made is theirs to remove. */
    const own = Effect.fnUntraced(function* (schedule: string) {
      const { threadId } = yield* Caller;
      const found = (yield* automations.list).find((one) => one.id === schedule && isMadeBy(threadId)(one));
      return found ?? (yield* Tool.failed(`You have scheduled no ${schedule}`));
    });

    return {
      instructions: "To do something later or regularly, `schedule` it and end your turn. Never sleep for it.",
      // A subagent is done with its answer, which its parent gets once: nothing could come of waking it.
      areUseful: Effect.map(Caller, ({ isSubagent }) => !isSubagent),
      tools: [
        PluginTool.make({
          name: "schedule",
          rareFor: "work for later",
          knownAs: "schedule",
          category: "write",
          mayRepeat: true,
          description:
            "Have a message sent to an agent later: once, or again and again. It comes to you here; with `new_thread` each time to a new conversation that knows only the message, in a project inside this one, with the same environments.",
          input: Schema.Struct({
            title: Schema.NonEmptyString.annotate({ description: "In 2 to 6 words" }),
            message: Schema.NonEmptyString.annotate({
              description:
                "What to do, as said at that moment: 'Say that the tea is ready', not 'in a minute'. The person sees it",
            }),
            ...When,
            time_zone: Schema.optionalKey(
              Schema.String.annotate({ description: "For `cron`, such as Europe/Kyiv; the server's without it" }),
            ),
            new_thread: Schema.optionalKey(Schema.Boolean),
          }),
          asks: {
            action: CREATE,
            of: Effect.fnUntraced(function* ({
              title,
              message,
              time_zone: timeZone,
              new_thread: isNew = false,
              ...when
            }) {
              const all = yield* sources.all;
              const wish = yield* wishOf(when, timeZone, all);
              const source = wish._tag === "Comes" ? all.find(({ id }) => id === wish.source) : undefined;
              const looksAt =
                wish._tag !== "Comes" || source === undefined ? null : yield* source.describe(wish.wanted);
              return [
                {
                  target: isNew ? "new-thread" : "this-thread",
                  detail: `${title}: ${describeWish(wish, looksAt)}\n\n${message}`,
                },
              ];
            }),
          },
          run: Effect.fnUntraced(function* (
            { title, message, time_zone: timeZone, new_thread: isNew = false, ...when },
            { callId },
          ) {
            const { threadId } = yield* Caller;
            const { projectId, model, effort, profile } = yield* Effect.orDie(threads.get(threadId));
            const trigger = yield* Effect.flatMap(wishOf(when, timeZone, yield* sources.all), triggerOf);
            const { standing } = yield* work.reachOf({ threadId, callId });
            const chosen = profile === undefined || profile.id === null ? model : { profile: profile.id };
            const destination: Destination = isNew
              ? {
                  _tag: "NewProject",
                  environmentIds: yield* work.environmentsFor(projectId),
                  model: chosen,
                  effort,
                }
              : { _tag: "Thread", threadId };
            const made = yield* automations
              .create({ projectId, title, prompt: message, trigger, destination, isOn: true }, standing, {
                by: { threadId, callId },
              })
              .pipe(Effect.catchTag(["NotFound", "Rejected"], Tool.toFailure));
            return `Scheduled as ${made.id}, ${describeTrigger(made.trigger, made.looksAt)}${made.nextAt === null ? "" : `; first at ${Iso.of(made.nextAt)}`}.${isNew ? "" : " Once nothing else is left to do, end your turn: you are woken by it."}`;
          }),
        }),
        PluginTool.make({
          name: "list_schedules",
          rareFor: "work for later",
          knownAs: "list_schedules",
          category: "read",
          // It says nothing but what the agent itself has set up, or what comes to it anyway.
          asks: { action: END, of: () => Effect.succeed([]) },
          description: "List what is scheduled by you or for this conversation, and how it went.",
          input: Schema.Struct({}),
          run: () =>
            Effect.map(mine(), (all) =>
              all.length === 0
                ? "Nothing is scheduled."
                : all
                    .map(
                      (one) =>
                        `- ${one.id}: ${one.title}, ${describeTrigger(one.trigger, one.looksAt)}, ${describeState(one)}`,
                    )
                    .join("\n"),
            ),
        }),
        PluginTool.make({
          name: "end_schedule",
          rareFor: "work for later",
          knownAs: "end_schedule",
          category: "write",
          mayRepeat: true,
          description: "Remove one of them that is of no more use.",
          input: Schema.Struct({ schedule: Schema.String.annotate({ description: "Its ID" }) }),
          asks: {
            action: END,
            of: Effect.fnUntraced(function* ({ schedule }, { callId }) {
              const { threadId } = yield* Caller;
              const { id, title, trigger } = yield* own(schedule);
              const { standsBehind } = yield* work.reachOf({ threadId, callId });
              return (yield* standsBehind(yield* automations.standingOf(id)))
                ? []
                : [{ target: title, detail: describeTrigger(trigger) }];
            }),
          },
          run: Effect.fnUntraced(function* ({ schedule }) {
            yield* automations.remove((yield* own(schedule)).id);
            return "Removed";
          }),
        }),
      ],
    };
  }),
);
