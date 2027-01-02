import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type { ComponentType } from "react";
import { createStore } from "zustand";

import type { Spot } from "#/components/onboarding/spots.ts";

export type Answer = "next" | "back" | "leave";

/** One place that a tour goes to. */
export interface Stop<Id extends string = string> {
  readonly id: Id;
  readonly title: string;
  readonly body: string;
  /** Under the words. */
  readonly Picture?: ComponentType;
  readonly isOptional?: boolean;
  /** Opens the page that it is on. */
  readonly go: Effect.Effect<void>;
  readonly spot: Spot;
  readonly side?: "top" | "right" | "bottom" | "left";
  /** Whether it is in the settings, which lie over the page and take all keys and presses. */
  readonly isInSettings?: boolean;
  /** Whether the person is to write there. */
  readonly leavesFocus?: boolean;
  /** Comes to its end once the person has done what it speaks of. */
  readonly done?: Effect.Effect<unknown>;
}

/** What is to be drawn of a tour. */
export interface Shown {
  readonly stop: Stop;
  readonly place: number;
  readonly count: number;
  /** What the way back is called; none before the first stop, if nothing is before the tour. */
  readonly back: string | undefined;
  readonly target: HTMLElement;
  readonly answer: (answer: Answer) => void;
}
export const shownNow = createStore<{ readonly shown: Shown | undefined }>(() => ({ shown: undefined }));
const hide = Effect.sync(() => {
  shownNow.setState({ shown: undefined });
});

const A_LOOK = "80 millis";
/** The code of its page may have to be loaded first. */
const COMES_WITHIN = "20 seconds";
/** What is drawn anew is back by then, and else the person has gone elsewhere. */
const COMES_BACK_WITHIN = "1 second";

export const until = (isSo: () => boolean) =>
  Effect.sync(isSo).pipe(Effect.repeat({ until: (so) => so, schedule: Schedule.spaced(A_LOOK) }));

function look({ find }: Spot) {
  const element = find();
  if (element === undefined || element.querySelector("[data-coming]") !== null) {
    return undefined;
  }
  const { x, y, width, height } = element.getBoundingClientRect();
  return { element, at: [x, y, width, height].join(" ") };
}

/** What a stop points at, once all of it is there and it stands still: a page that comes in has it elsewhere until then. */
const comesToRest = Effect.fn("comesToRest")(function* (spot: Spot) {
  let before: ReturnType<typeof look>;
  let now = look(spot);
  while (now === undefined || now.element !== before?.element || now.at !== before.at) {
    now?.element.scrollIntoView({ block: "nearest" });
    yield* Effect.sleep(A_LOOK);
    before = now;
    now = look(spot);
  }
  return now.element;
});

/** Shows a stop until it is answered, done or left. What it points at may be drawn anew meanwhile. */
const visit = Effect.fn("visit")(function* (stop: Stop, where: Pick<Shown, "place" | "count" | "back">) {
  if (stop.spot.find() === undefined) {
    yield* hide;
  }
  yield* stop.go;
  const first = yield* Effect.timeoutOption(comesToRest(stop.spot), COMES_WITHIN);
  if (Option.isNone(first)) {
    return "missing" as const;
  }

  const answered = yield* Deferred.make<Answer>();
  const answer = (given: Answer) => {
    Deferred.doneUnsafe(answered, Effect.succeed(given));
  };
  const follow = Effect.gen(function* () {
    let found: Option.Option<HTMLElement> = first;
    while (Option.isSome(found)) {
      const { value: target } = found;
      shownNow.setState({ shown: { ...where, stop, target, answer } });
      yield* until(() => stop.spot.find() !== target);
      yield* hide;
      found = yield* Effect.timeoutOption(comesToRest(stop.spot), COMES_BACK_WITHIN);
    }
    return "leave" as const;
  });
  const done = Effect.as(stop.done ?? Effect.never, "next" as const);
  return yield* Effect.raceAllFirst([Deferred.await(answered), follow, done]);
});

interface Tour<Id extends string> {
  /** Those that there are now: a plugin may bring one or take it away. */
  readonly stops: () => ReadonlyArray<Stop<Id>>;
  /** Where to begin; from the start if that is none of them. */
  readonly from?: string;
  /** What is before it, to go back to. */
  readonly before?: string;
  readonly onStop?: (id: Id) => void;
}

/** Goes from stop to stop, past those that cannot be found. Answers how it ended: back before the first one, too. */
export const runTour = Effect.fn("runTour")(function* <Id extends string>({ stops, from, before, onStop }: Tour<Id>) {
  const placeOf = (wanted: string | undefined) => stops().findIndex(({ id }) => id === wanted);
  let place = Math.max(0, placeOf(from));
  let step = 1;
  for (let stop = stops()[place]; stop !== undefined; stop = stops()[place]) {
    onStop?.(stop.id);
    const end = yield* visit(stop, { place, count: stops().length, back: place === 0 ? before : "Back" });
    if (end === "leave") {
      return "left" as const;
    }
    if (end !== "missing") {
      step = end === "back" ? -1 : 1;
    }
    const now = placeOf(stop.id);
    place = (now === -1 ? place : now) + step;
  }
  return place < 0 ? ("before" as const) : ("done" as const);
}, Effect.ensuring(hide));
