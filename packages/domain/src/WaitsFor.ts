import * as Schema from "effect/Schema";

import { CallId } from "./CallId.ts";
import { ModelId } from "./Model.ts";
import { PluginId } from "./Plugin.ts";
import { SubscriptionId } from "./Subscription.ts";
import { ThreadId } from "./Thread.ts";

const said = {
  /** In a few words, for people and agents: `Run the tests`, `acme/web#360`. */
  name: Schema.String,
  /** In milliseconds since the epoch, as all times here. */
  since: Schema.Finite,
  /** When it comes, if that is known. */
  at: Schema.optionalKey(Schema.Finite),
};

/** Something that will wake a thread by itself. What only a person can answer is none: that is a `Request`. */
export const WaitsFor = Schema.Union([
  /** A subagent that is to answer it. */
  Schema.TaggedStruct("Subagent", { ...said, threadId: ThreadId }),
  /** Another thread that is. */
  Schema.TaggedStruct("Thread", { ...said, threadId: ThreadId }),
  /** A call that its agent went on without. */
  Schema.TaggedStruct("Call", { ...said, callId: CallId, tool: Schema.String }),
  /** Events that it is subscribed to. */
  Schema.TaggedStruct("Event", { ...said, subscriptionId: SubscriptionId }),
  /** Its turn to begin, once fewer are at work that the same agent started. */
  Schema.TaggedStruct("Turn", said),
  /** The reset of a limit, after which it is to go on. With `model`, a model that has to be able to answer again. */
  Schema.TaggedStruct("Limit", { ...said, model: Schema.optionalKey(ModelId) }),
  /** A sandbox that it was refused, as its server is away or as many are awake as may be. */
  Schema.TaggedStruct("Sandbox", said),
  /** What has come already, and is told soon: a thread is woken only so often. */
  Schema.TaggedStruct("Messages", { ...said, count: Schema.Int }),
  Schema.TaggedStruct("OfPlugin", {
    ...said,
    plugin: PluginId,
    /** The plugin's own name for it. */
    id: Schema.String,
    kind: Schema.Literals(["work", "listens", "watch", "notify", "repeats"]),
  }),
]);
export type WaitsFor = typeof WaitsFor.Type;

/** All that one thread waits for. */
export const ThreadWaits = Schema.Struct({ threadId: ThreadId, waits: Schema.Array(WaitsFor) });
export type ThreadWaits = typeof ThreadWaits.Type;

/**
 * - `work`: what its agent has begun or put off, and what comes to an end by itself.
 * - `listens`: it only hears of something, which may take days or never happen.
 * - `repeats`: it comes again and again, whatever the agent is done with.
 */
type WaitKind = "work" | "listens" | "repeats";
const pluginKinds = { work: "work", listens: "listens", repeats: "repeats", watch: "work", notify: "listens" } as const;
export const kindOfWait = (one: WaitsFor): WaitKind =>
  one._tag === "OfPlugin" ? pluginKinds[one.kind] : one._tag === "Event" ? "listens" : "work";

/** Whether it comes to a thread from outside of what its agent does, or at a time: none of that wakes one that is put away. */
const isLeftOutside = ({ _tag }: WaitsFor): boolean => _tag === "Event" || _tag === "Messages" || _tag === "OfPlugin";
/** What of this still wakes a thread. One is put away if it is closed, or its project settled. */
export const waitsWhile = (
  all: ReadonlyArray<WaitsFor>,
  { isPutAway }: { readonly isPutAway: boolean },
): ReadonlyArray<WaitsFor> => (isPutAway ? all.filter((one) => !isLeftOutside(one)) : all);

/** Whether the work goes on by itself, so that a person need not be told yet that it is done. */
export const isStillAtWork = (all: ReadonlyArray<WaitsFor>): boolean => all.some((one) => kindOfWait(one) === "work");
const delaysAnswer = (one: WaitsFor) =>
  kindOfWait(one) !== "repeats" && !(one._tag === "OfPlugin" && one.kind === "notify");

/** Whether who asked the thread for something gets the answer later. */
export const holdsUpAnswer = (all: ReadonlyArray<WaitsFor>): boolean => all.some(delaysAnswer);

/** What an agent does nothing before. */
const COMES_FIRST: ReadonlySet<WaitsFor["_tag"]> = new Set(["Call", "Limit", "Messages", "Sandbox", "Turn"]);
/**
 * The same of one thing, for what was asked at a time: what the thread has waited for since before then has nothing to do
 * with it, unless that comes first anyway.
 */
export const holdsUp = (one: WaitsFor, askedAt: number): boolean =>
  delaysAnswer(one) && (COMES_FIRST.has(one._tag) || one.since >= askedAt);

const KINDS = ["work", "listens", "repeats"] as const satisfies ReadonlyArray<WaitKind>;
const rankOf = (one: WaitsFor): number => KINDS.indexOf(kindOfWait(one));

/** What is known of a thread, by itself. */
export interface KnownWaits {
  readonly id: ThreadId;
  /** Whether its agent works, is about to, or asks the person for something that it cannot go on without. */
  readonly isWorking: boolean;
  /** What wakes it, whatever other threads do. */
  readonly own: ReadonlyArray<WaitsFor>;
  /** Threads that still owe it an answer. */
  readonly owed: ReadonlyArray<Extract<WaitsFor, { readonly threadId: ThreadId }>>;
}

/**
 * What each of these threads waits for, its work first. An answer that is owed counts only while the other one works, or waits for
 * something itself: one that rests for good answers nobody, and two that only wait for each other wait for nothing.
 */
export function waitsAmong(known: ReadonlyArray<KnownWaits>): ReadonlyMap<ThreadId, ReadonlyArray<WaitsFor>> {
  const goesOn = new Set(known.flatMap(({ id, isWorking, own }) => (isWorking || holdsUpAnswer(own) ? [id] : [])));
  let before = -1;
  while (before !== goesOn.size) {
    before = goesOn.size;
    for (const { id, owed } of known) {
      if (owed.some(({ threadId }) => goesOn.has(threadId))) {
        goesOn.add(id);
      }
    }
  }
  return new Map(
    known.map(({ id, own, owed }) => [
      id,
      [...owed.filter(({ threadId }) => goesOn.has(threadId)), ...own].toSorted(
        (one, other) => rankOf(one) - rankOf(other),
      ),
    ]),
  );
}
