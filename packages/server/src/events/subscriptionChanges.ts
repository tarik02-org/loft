import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import type * as Subscription from "@loft/domain/Subscription";
import type { Happening } from "@loft/domain/Thread";
import { HOME } from "@loft/domain/WorkspaceFile";
import type { McpEvent } from "@loft/mcp/McpEvents";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { HappeningStore } from "../threads/HappeningStore.ts";
import { isOfLoft, threadIn } from "./ownEvents.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
/** For a file that people and agents read in lines. */
const encodeJsonLines = Schema.encodeEffect(Schema.fromJsonString(Schema.Json, { space: 2 }));

/** The most characters of an event's data that an agent is given at once, and how many it gets of longer ones. */
const WHOLE = 4000;
const BEGINNING = 1500;

/** So many events of one subscription a thread is told that was put away. Of those before them it only hears that there were more. */
const MOST_KEPT = 20;

const textEncoder = new TextEncoder();

/** What the server says in a few words, such as a time. */
const word = (text: string) => Excerpt.clip(text, 64).replaceAll(/\p{Cc}/gu, "");

/** What becomes of subscriptions, together with what their threads are to be told of it: both or neither. */
export const makeSubscriptionChanges = Effect.fn("makeSubscriptionChanges")(function* () {
  const store = yield* SubscriptionStore;
  const happenings = yield* HappeningStore;
  const threads = yield* ThreadStore;
  const random = yield* SecureRandom.SecureRandom;
  const files = yield* WorkspaceFiles;
  const { digestHex } = yield* Digest.Digest;
  const inTransaction = flow(yield* makeAtomically(), orDieAway);
  const hashOf = (text: string) => digestHex(Digest.sha256, textEncoder.encode(text));

  const tell = (
    { id, threadId, ceiling }: Pick<Kept, "id" | "threadId" | "ceiling">,
    { key, same, happening }: { readonly key: string; readonly same: string; readonly happening: Happening },
  ) => happenings.add({ threadId, key: `${id}:${key}`, same, happening, subscriptionId: id, isTold: false, ceiling });

  /** One that waits to be told stands for all since. */
  const gap = Effect.fnUntraced(function* ({ id, threadId, server, event, note, ceiling }: Kept) {
    if (!(yield* happenings.hasUntold(id, `${id}:gap:`))) {
      const key = `gap:${yield* random.uuidV4()}`;
      const happening = { _tag: "Gap" as const, server, event, notes: [note] };
      yield* tell({ id, threadId, ceiling }, { key, same: `${id}:${key}`, happening });
    }
  });

  /** Lets go of what one more event of it makes old, for a thread that hears of all of them only once it is back. */
  const makeRoom = Effect.fnUntraced(function* (subscription: Kept, json: string) {
    const { fitting } = yield* happenings.untold(subscription.threadId);
    const mine = fitting.flatMap(({ key, subscriptionId, happening }) =>
      subscriptionId === subscription.id && happening?._tag === "Event" ? [{ key, data: happening.data }] : [],
    );
    const about = isOfLoft(subscription) ? threadIn(json) : undefined;
    const isOld = ({ data }: { readonly data: string }) => about !== undefined && threadIn(data) === about;
    const others = mine.filter((one) => !isOld(one));
    const tooMany = others.slice(0, Math.max(0, others.length + 1 - MOST_KEPT));
    yield* happenings.setTold(
      subscription.threadId,
      [...mine.filter(isOld), ...tooMany].map(({ key }) => key),
    );
    if (tooMany.length > 0) {
      yield* gap(subscription);
    }
  });

  /** Data that is too long goes to a file. It is written before the event is stored: again, if that did not come to be. */
  const heard = Effect.fn("SubscriptionChanges.heard")(function* (
    { server, event, note, projectId }: Kept,
    { id, at, data }: McpEvent,
    json: string,
  ) {
    const happening = { _tag: "Event" as const, server, event, notes: [note], at: word(at) };
    if (json.length <= WHOLE) {
      return { ...happening, data: json, cut: false, file: null };
    }
    const folder = `${HOME}/events/${server}`;
    const name = event.replaceAll(/[^\w.-]/g, "_").slice(0, 60);
    const file = `${folder}/${name}-${(yield* hashOf(id)).slice(0, 12)}.json`;
    const lines = yield* Effect.orDie(encodeJsonLines(data));
    const written = yield* files.makeFolder(projectId, folder, { parents: true }).pipe(
      Effect.andThen(files.write(projectId, file, textEncoder.encode(lines))),
      Effect.as(file),
      Effect.catchTag("FileProblem", ({ code }) =>
        Effect.as(Effect.logWarning("An event's data is not kept", { projectId, reason: code }), null),
      ),
    );
    return { ...happening, data: Excerpt.clip(json, BEGINNING), cut: true, file: written };
  });

  return {
    /** The server has it. `isMissing` says that events may have come since it last had. */
    started: Effect.fn("SubscriptionChanges.started")(function* (subscription: Kept, isMissing: boolean) {
      yield* threads.takePositions(subscription.threadId, 0);
      if ((yield* store.setStarted(subscription.id)) && isMissing) {
        yield* gap(subscription);
      }
    }, inTransaction),
    missed: Effect.fn("SubscriptionChanges.missed")(function* (subscription: Kept) {
      yield* threads.takePositions(subscription.threadId, 0);
      // It may be over by now, and then nobody is to be woken for it.
      if (yield* store.isActive(subscription.id)) {
        yield* gap(subscription);
      }
    }, inTransaction),

    /**
     * Writes down an event, once however often it comes. With `isLimited`, only so many are kept that nobody was told of yet.
     * Answers whether it was the last one.
     */
    take: Effect.fn("SubscriptionChanges.take")(function* (subscription: Kept, event: McpEvent, isLimited: boolean) {
      const { id, threadId, server } = subscription;
      const key = yield* hashOf(event.id);
      const isKnown = happenings.has(threadId, `${id}:${key}`);
      if (yield* asked(isKnown)) {
        return false;
      }
      const json = yield* Effect.orDie(encodeJson(event.data));
      const same = yield* hashOf(yield* Effect.orDie(encodeJson([server, subscription.event, event.id, json])));
      const happening = yield* heard(subscription, event, json);
      return yield* Effect.gen(function* () {
        yield* threads.takePositions(threadId, 0);
        const counted = (yield* isKnown) ? undefined : yield* store.count(id);
        if (counted === undefined) {
          return false;
        }
        yield* isLimited ? makeRoom(subscription, json) : Effect.void;
        yield* tell(subscription, { key, same, happening });
        if (counted.isLast) {
          yield* store.end(id, "count", null);
        }
        return counted.isLast;
      }).pipe(inTransaction);
    }, orDieAway),

    /** With `told`, its thread hears that it is over, unless it never began. */
    ended: Effect.fn("SubscriptionChanges.ended")(function* (
      { id, threadId, server, event, note, ceiling }: Kept,
      {
        reason,
        detail,
        told,
      }: { readonly reason: Subscription.EndReason; readonly detail: string | null; readonly told: string | null },
    ) {
      yield* threads.takePositions(threadId, 0);
      const over = yield* store.end(id, reason, detail);
      if (over?.hasStarted === true && told !== null) {
        const happening = { _tag: "Ended" as const, server, event, notes: [note], reason: told };
        yield* tell({ id, threadId, ceiling }, { key: "ended", same: `${id}:ended`, happening });
      }
    }, inTransaction),
    /** Ends it because its thread may not use the server any more, and so not hear what came from there either. */
    cutOff: Effect.fn("SubscriptionChanges.cutOff")(function* (
      { id, threadId }: Pick<Kept, "id" | "threadId">,
      reason: "serverOff" | "serverRemoved",
    ) {
      // Or what was just read to be told would be told all the same.
      yield* threads.takePositions(threadId, 0);
      yield* store.end(id, reason, null);
      yield* happenings.drop(id);
    }, inTransaction),
    /** Ends it because somebody said so. What it had to tell is dropped, and its events are counted. */
    endedBy: Effect.fn("SubscriptionChanges.endedBy")(function* (
      { id, threadId }: Pick<Kept, "id" | "threadId">,
      by: "agent" | "person",
    ) {
      yield* threads.takePositions(threadId, 0);
      yield* store.end(id, by, null);
      // One that was over before may still have had something to tell.
      return yield* happenings.drop(id);
    }, inTransaction),
  };
});
export type SubscriptionChanges = Effect.Success<ReturnType<typeof makeSubscriptionChanges>>;
