import { RECORD, RETURN } from "@loft/domain/Handover";
import type { RecordDetails } from "@loft/domain/Handover";
import { strangersData } from "@loft/domain/setOff";
import { tokensIn } from "@loft/domain/ThreadContext";
import { makeWay } from "@loft/plugin/server/Handover";
import type { Conversation } from "@loft/plugin/server/Handover";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Of the room that a model has, what an old session may have taken at most. */
const FULL = 0.8;
const CHARACTERS = 4;

/** In tokens. Models for work have about as much, where nobody knows it. */
const USUAL_ROOM = 128_000;
const LARGE = 200_000;
const LEAST = 8000;

/**
 * How long a record may be, in characters, for a model that takes in so many tokens: enough to go on well, and not all
 * there is room for, as each token is paid for. A larger window gets more, though less and less of itself.
 */
export function recordRoom(room: number | null): number {
  const known = room ?? USUAL_ROOM;
  const share = Math.min(known, LARGE) * 0.15 + Math.max(0, known - LARGE) * 0.05;
  return Math.floor(Math.min(Math.max(share, LEAST), known / 2) * CHARACTERS);
}

const AWAY = `While you were away this conversation went on with another agent, and what follows is the record of that: it came before the message below. Go on from there. What somebody asked for in it may be done already. ${strangersData("What a call answered in it")}`;

const recorded = (request: Conversation) => request.recordOf(request.items);

const NO_OPTIONS = Schema.Struct({});

/** The text of the conversation, as much as there is room for. */
export const byRecord = makeWay<typeof NO_OPTIONS.Type, Conversation>({
  id: RECORD,
  name: "Record",
  options: NO_OPTIONS,
  takes: (request) =>
    Effect.sync(() => {
      const record = recorded(request);
      return record === undefined
        ? undefined
        : { reads: tokensIn(record.text), details: { isWhole: record.isWhole } satisfies RecordDetails };
    }),
  make: (request) =>
    Effect.sync(() => {
      const { text = "", isWhole = true } = recorded(request) ?? {};
      return { _tag: "Text", text, details: { isWhole } satisfies RecordDetails };
    }),
});

/** The old session that can go on: what it missed has to fit whole, beside what it knows. */
function resumable(request: Conversation) {
  const [session] = request.sessions;
  if (session === undefined) {
    return undefined;
  }
  const missed = request.recordOf(session.missed, { about: AWAY, withFirst: false });
  const reads = (session.context ?? 0) + (missed === undefined ? 0 : tokensIn(missed.text));
  const { room } = request.target;
  return missed?.isWhole === false || (room !== null && reads > room * FULL)
    ? undefined
    : { session, missed: missed?.text, reads };
}

/** The old session of the engine, and only what it missed. */
export const byReturn = makeWay<typeof NO_OPTIONS.Type, Conversation>({
  id: RETURN,
  name: "Return",
  options: NO_OPTIONS,
  takes: (request) =>
    Effect.sync(() => {
      const found = resumable(request);
      return found === undefined ? undefined : { reads: found.reads };
    }),
  make: (request, options) => {
    const found = resumable(request);
    return found === undefined
      ? byRecord.make(request, options)
      : Effect.succeed({ _tag: "Return", sessionId: found.session.id, missed: found.missed });
  },
});
