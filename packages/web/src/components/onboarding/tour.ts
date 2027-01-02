import { makeSpotlightPlace } from "@loft/ui/spotlightPlace";
import type { SpotlightPlace } from "@loft/ui/spotlightPlace";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
  /** Gets there. */
  readonly go: Effect.Effect<void>;
  /** Whether that opens a page, which may be drawn in several steps. */
  readonly opensPage?: boolean;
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
  /** Nothing on the way there. */
  readonly target: HTMLElement | undefined;
  /** Where the one before was drawn, which goes on from there. */
  readonly drawnAt: SpotlightPlace;
  readonly answer: (answer: Answer) => void;
}
export const shownNow = createStore<{ readonly shown: Shown | undefined }>(() => ({ shown: undefined }));
const hide = Effect.sync(() => {
  shownNow.setState({ shown: undefined });
});

/** The code of its page may have to be loaded first. */
const COMES_WITHIN = "20 seconds";
/** What is drawn anew is back by then, and else the person has gone elsewhere. */
const COMES_BACK_WITHIN = "1 second";
/** So long the shade stays over the page meanwhile. */
const BLINK = "200 millis";
/** So often a page that was opened has to look the same before it counts as being there. */
const FRAMES_AT_REST = 4;

/** A page in the background is not drawn, and a tour goes on there too. */
const nextFrame = Effect.callback<void>((resume) => {
  const frame = window.requestAnimationFrame(() => {
    resume(Effect.void);
  });
  return Effect.sync(() => {
    window.cancelAnimationFrame(frame);
  });
}).pipe(Effect.timeoutOption("100 millis"));

/** Until somebody has seen what was changed just now. */
const drawn = Effect.andThen(nextFrame, nextFrame);

export const until = Effect.fnUntraced(function* (isSo: () => boolean) {
  while (!isSo()) {
    yield* nextFrame;
  }
});

/** Whether an element is moved, with what it is in or with all of the page. What goes on without an end moves nothing. */
const isMoved = (element: Element): boolean =>
  document.documentElement.getAnimations({ subtree: true }).some(({ playState, effect }) => {
    if (playState !== "running" || !(effect instanceof KeyframeEffect) || effect.getTiming().iterations === Infinity) {
      return false;
    }
    return effect.pseudoElement === null
      ? effect.target?.contains(element) === true
      : effect.pseudoElement.startsWith("::view-transition");
  });

/** What a stop points at and where that is, unless it is still to come or on its way. */
function look({ find }: Spot) {
  const element = find();
  if (element === undefined || element.querySelector("[data-coming]") !== null || isMoved(element)) {
    return undefined;
  }
  const { x, y, width, height } = element.getBoundingClientRect();
  return { element, at: [x, y, width, height].join(" ") };
}

/** What a stop points at, once all of it is there and it stands still. */
const comesToRest = Effect.fn("comesToRest")(function* ({ spot, opensPage = false }: Stop) {
  let last = look(spot);
  let same = 0;
  while (last === undefined || same < (opensPage ? FRAMES_AT_REST : 0)) {
    yield* nextFrame;
    const now = look(spot);
    same = now !== undefined && now.element === last?.element && now.at === last.at ? same + 1 : 0;
    last = now;
  }
  last.element.scrollIntoView({ block: "nearest" });
  return last.element;
});

/** Shows a stop until it is answered, done or left. What it points at may be drawn anew meanwhile. */
const visit = Effect.fn("visit")(function* (stop: Stop, where: Pick<Shown, "place" | "count" | "back" | "drawnAt">) {
  const answered = yield* Deferred.make<Answer>();
  const show = (target: HTMLElement | undefined) => {
    const { shown } = shownNow.getState();
    if (shown?.stop === stop && shown.target === target) {
      return;
    }
    shownNow.setState({
      shown: {
        ...where,
        stop,
        target,
        answer: (given) => {
          Deferred.doneUnsafe(answered, Effect.succeed(given));
        },
      },
    });
  };
  /** The words answer the press at once: with a target that is there already, and else before anything is opened. */
  const arrive = Effect.gen(function* () {
    const there = stop.opensPage === true ? undefined : look(stop.spot);
    if (there !== undefined) {
      show(there.element);
    } else if (shownNow.getState().shown !== undefined) {
      show(undefined);
      yield* drawn;
    }
    yield* stop.go;
    return yield* Effect.timeoutOption(comesToRest(stop), COMES_WITHIN);
  });
  const follow = Effect.fnUntraced(function* (first: HTMLElement) {
    let found = Option.some(first);
    while (Option.isSome(found)) {
      const { value: target } = found;
      show(target);
      yield* until(() => stop.spot.find() !== target);
      show(undefined);
      const goesAway = Effect.sleep(BLINK).pipe(Effect.andThen(hide), Effect.andThen(Effect.never));
      found = yield* Effect.timeoutOption(Effect.raceFirst(comesToRest(stop), goesAway), COMES_BACK_WITHIN);
    }
    return "leave" as const;
  });
  const stay = Effect.gen(function* () {
    const first = yield* arrive;
    return Option.isNone(first)
      ? ("missing" as const)
      : yield* Effect.raceFirst(follow(first.value), Effect.as(stop.done ?? Effect.never, "next" as const));
  });
  return yield* Effect.raceFirst(Deferred.await(answered), stay);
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
  const drawnAt = makeSpotlightPlace();
  let step = 1;
  for (let stop = stops()[place]; stop !== undefined; stop = stops()[place]) {
    onStop?.(stop.id);
    const end = yield* visit(stop, { place, count: stops().length, back: place === 0 ? before : "Back", drawnAt });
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
