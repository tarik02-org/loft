import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import * as Effect from "effect/Effect";
import type * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ChatStore } from "./ChatStore.ts";
import { isWaitedFor, makeDebts } from "./debts.ts";
import { makeLines } from "./lines.ts";
import type { LinesOptions } from "./lines.ts";
import { refusalOf } from "./notes.ts";
import { makeNoting } from "./noting.ts";
import { makeOutbox } from "./outbox.ts";
import type { Settled } from "./outbox.ts";
import { makeStatuses } from "./statuses.ts";
import type { OpenPlace } from "./firstPlaces.ts";
import { begun, tellFrom } from "./telling.ts";
import type { Telling, Told } from "./telling.ts";

/** What a service does not take now, and may take later. */
export class NotTold extends Schema.TaggedError<NotTold>()("NotTold", {}) {}

export interface TalkingOptions extends LinesOptions {
  /** Where a thread may write now. */
  readonly placesOf: (id: ThreadId) => Effect.Effect<ReadonlyArray<OpenPlace>>;
}

type ToldOf<Tag extends Told["_tag"]> = Extract<Told, { readonly _tag: Tag }>;

/**
 * Tells the places of one thread what its agent says, from where it was told last until the agent rests and nothing is
 * left to be said. `nudged` has it look around for what came meanwhile.
 */
export const talk = Effect.fnUntraced(function* (
  threadId: ThreadId,
  nudged: Queue.Dequeue<void>,
  options: TalkingOptions,
) {
  const store = yield* ChatStore;
  const person = yield* Person;
  const known = yield* ask(store.talks.get(threadId));
  if (known === undefined) {
    return;
  }
  const { connectionOf, lineOf } = yield* makeLines(options);
  const ties = ask(store.ties.ofThread(threadId));
  yield* ask(store.replies.startOver(threadId));
  const statuses = yield* makeStatuses(connectionOf);
  const noting = yield* makeNoting(threadId);
  const { missed } = noting;
  const outbox = yield* makeOutbox({ threadId, lineOf, statuses, missed, places: options.placesOf(threadId) });
  const debts = yield* makeDebts({ threadId, noting, statuses });

  /** What waits or came meanwhile, whatever the agent is at. */
  const lookAround = Effect.gen(function* () {
    yield* statuses.keepOnly(yield* ties);
    for (const tie of yield* ties) {
      yield* isWaitedFor(tie) && !statuses.isShown(tie) ? statuses.show(tie) : Effect.void;
    }
    yield* outbox.deliver;
  });

  /** Once in a turn, whoever has begun it. An agent that does it again as it was told of that is not told again. */
  const noteRefusals = Effect.fnUntraced(function* (
    { turn, cursor }: ToldOf<"Whole">,
    { answered, refusals }: Settled,
  ) {
    // What it has handed on itself it was told of as it did.
    const untold = yield* Effect.filter(refusals, ({ name }) =>
      Effect.map(store.moves.hasHandedOn(threadId, name), (isKnown) => !isKnown),
    );
    if (untold.length > 0 && turn.isCorrecting !== true) {
      const tie = answered[0] ?? (yield* store.ties.ofThread(threadId)).find(({ id }) => turn.places.includes(id));
      const isTold = yield* noting.note(turn, `refused:${cursor.branchId}:${turn.ordinal}`, refusalOf(untold), tie);
      yield* isTold ? Effect.void : person.hears(threadId);
    }
  });
  /** Whether nothing got anywhere of what the agent said last to places. */
  const isUnheard = Effect.map(ask(store.replies.shown(threadId)), (all) => {
    const last = all.at(-1);
    return (
      last !== undefined &&
      all.every(({ position, state }) => position !== last.position || state === "refused" || state === "failed")
    );
  });

  /** What was told may be from before the agent began: it is read before what the thread says. */
  const isResting = (seen: Telling["seen"]) =>
    person.follow(threadId, seen).pipe(
      Stream.takeUntil(({ _tag }) => _tag === "State"),
      Stream.runFold(
        () => true,
        (isSo, event) =>
          isSo &&
          (event._tag === "Turns"
            ? event.turns.every(({ items }) => items.length === 0)
            : event._tag === "State" && event.state !== "running"),
      ),
    );

  /** Answers whether all is said. */
  const endIfOver = Effect.fnUntraced(function* (seen: Telling["seen"]) {
    if (!(yield* isResting(seen)) || !(yield* debts.areOver(isResting(seen)))) {
      return false;
    }
    const isDelivered = yield* outbox.deliverLast;
    if (!isDelivered) {
      return yield* new NotTold({});
    }
    yield* Effect.forEach(yield* ties, ({ id }) => ask(store.ties.settled(id)), { discard: true });
    return true;
  });

  const tell = Effect.fnUntraced(function* (told: Exclude<Told, ToldOf<"Rests">>) {
    switch (told._tag) {
      case "Reached":
        return yield* debts.reached(told.sentAs, told.turn);
      case "Begins":
        return yield* outbox.begins(told.nth, told.reply, told.turn);
      case "Text":
        return yield* Effect.asVoid(outbox.text(told.nth, told.text));
      case "Ends":
        return yield* outbox.ends(told.nth);
      case "Anew":
        return yield* outbox.anew(told.from);
      case "Passed":
        return yield* ask(store.talks.told(threadId, told.cursor, told.turn));
      case "Whole":
        yield* outbox.whole(
          told.cursor,
          told.replies,
          told.turn,
          Effect.fnUntraced(function* (settled) {
            yield* debts.pay(told.turn, settled);
            yield* noteRefusals(told, settled);
            yield* store.talks.told(threadId, told.cursor, told.turn);
          }),
        );
        return statuses.isWhole();
      case "Over":
        for (const tie of (yield* ties).filter(({ id }) => told.turn.places.includes(id))) {
          yield* debts.settle(tie, told, outbox.hasFailedIn(tie.id));
        }
        // It knows, and has left it at that. Nobody else would say so to the person.
        yield* told.how === "done" && told.turn.isCorrecting === true && (yield* isUnheard)
          ? person.hears(threadId)
          : Effect.void;
        return undefined;
    }
  });

  yield* lookAround;
  let telling = begun(known.cursor, known.turn);
  const happens = person.follow(threadId, known.cursor).pipe(
    Stream.map((event) =>
      Effect.gen(function* () {
        yield* event._tag === "Live" ? statuses.goesOn(event.live) : Effect.void;
        const [next, all] = tellFrom(telling, event);
        telling = next;
        let isOver = false;
        for (const told of all) {
          isOver = told._tag === "Rests" ? yield* endIfOver(next.seen) : yield* Effect.as(tell(told), false);
        }
        return isOver;
      }),
    ),
  );
  const looks = Stream.map(Stream.fromQueue(nudged), () => Effect.as(lookAround, false));
  yield* Stream.merge(happens, looks).pipe(
    Stream.mapEffect((act) => act),
    Stream.takeUntil((isOver) => isOver),
    Stream.runDrain,
    // The thread is gone, and its ties with it.
    Effect.catchTag("NotFound", () => Effect.void),
  );
});
