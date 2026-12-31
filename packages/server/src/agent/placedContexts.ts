import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { placesIn } from "@loft/plugin/server/Projects";
import type { At, PlacedText } from "@loft/plugin/server/Told";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Contexts } from "../context/Contexts.ts";
import type { LeftOut, Part } from "../context/part.ts";
import { History } from "../history/History.ts";
import { Places } from "../repositories/Places.ts";
import { limitingIn } from "../history/Mark.ts";
import { Threads } from "../threads/Threads.ts";

/** After that nobody has the prompt of a conversation any more, so nothing is lost by another one. */
const QUIET = Duration.toMillis(Duration.hours(1));

/** One that has worked on one message for hours still goes on: whether it does is not for this to say. */
const FORGOTTEN = Duration.toMillis(Duration.days(1));

/** What was said for places, as an agent is told it. */
interface Heard {
  /** Nothing if there was nothing to say. */
  readonly part: Part | LeftOut | undefined;
  readonly told: PlacedText | null;
}

/** One that is asked, by its ID among all. */
interface Asked {
  readonly id: string;
  readonly ask: (at: At) => Effect.Effect<Heard>;
}

interface Kept extends Heard {
  readonly branchId: BranchId;
  /** The places where the thread was as this was told, of those that it is about. */
  readonly about: ReadonlyArray<string>;
  /** Where the thread was last. */
  readonly places: ReadonlyArray<string>;
}

interface OfThread {
  readonly at: number;
  readonly heard: ReadonlyMap<string, Kept>;
}

/**
 * What agents are told of the places that they work at. It stays the same text while a conversation goes on, as a changed
 * prompt is read anew by the model at its full price: until the conversation leaves a place that it speaks of, comes to
 * one of which there is something that it does not know, shows another branch, or was quiet for an hour.
 *
 * It is known in this process alone. After a restart all is asked anew, which is another text only if something changed.
 */
export const makePlacedContexts = Effect.fn("makePlacedContexts")(function* () {
  const contexts = yield* Contexts;
  const history = yield* History;
  const places = yield* Places;
  const threads = yield* Threads;
  const kept = new Map<ThreadId, OfThread>();

  return Effect.fn("placedContexts")(function* (
    { id, projectId }: { readonly id: ThreadId; readonly projectId: Parameters<Places["Service"]["of"]>[0] },
    all: ReadonlyArray<Asked>,
  ) {
    if (all.length === 0) {
      kept.delete(id);
      return [];
    }
    const where = yield* places.of(projectId);
    const isForOutside = limitingIn(yield* threads.markOfTurn(id)) !== null;
    const answers = yield* Effect.forEach(
      all,
      ({ id: name, ask }) => Effect.map(ask({ where, isForOutside }), (heard) => ({ name, heard })),
      { concurrency: "unbounded" },
    );
    if (isForOutside) {
      // For this turn alone: the person's own goes on with what it was told.
      return answers.map(({ heard }) => heard.part);
    }
    const now = yield* Clock.currentTimeMillis;
    const branchId = yield* history.branch(id);
    const here = placesIn(where);
    const before = kept.get(id);
    const isGoingOn = ((yield* contexts.lastSaid(id)) ?? before?.at ?? 0) > now - QUIET;
    const next = new Map(
      answers.map(({ name, heard }) => {
        const last = before?.heard.get(name);
        /** Those that it has come to since, and that there is something new of. */
        const news = (heard.told?.news ?? heard.told?.about ?? []).filter(
          (place) => here.includes(place) && last?.places.includes(place) === false,
        );
        const isSame =
          last !== undefined &&
          isGoingOn &&
          last.branchId === branchId &&
          news.length === 0 &&
          // Of a place that it was not at when this was told, it could not leave.
          last.about.every((place) => here.includes(place));
        const told = { ...heard, branchId, about: here.filter((place) => heard.told?.about.includes(place) === true) };
        return [name, { ...(isSame ? last : told), places: here }];
      }),
    );
    for (const [other, { at }] of kept) {
      if (at < now - FORGOTTEN) {
        kept.delete(other);
      }
    }
    // One that failed is asked again with the next message.
    kept.set(id, {
      at: now,
      heard: new Map([...next].filter(([, { part }]) => part === undefined || "text" in part)),
    });
    return [...next.values()].map(({ part }) => part);
  });
});
export type PlacedContexts = Effect.Success<ReturnType<typeof makePlacedContexts>>;
