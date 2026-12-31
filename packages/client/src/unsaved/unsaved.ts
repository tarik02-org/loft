import { answerOf } from "@loft/utils/answering";
import type { Answering } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";

// What a person has typed and not saved, wherever that is. Whoever leads them away from it goes by `leave`, which asks
// first. What a draft keeps is not among it.

/** Something that is typed, for as long as it is there. */
export interface Unsaved {
  /** What people know it by: the title of its form, or the name of its field. */
  readonly name: string;
  /** Asked as somebody leaves: it may just have been sent. */
  readonly isUnsaved: () => boolean;
  /** Whether it is right as it is: a form may still lack something. */
  readonly canBeSaved: () => boolean;
  /** Answers whether it did. Why not is said where it was typed. */
  readonly save: () => Answering<boolean>;
  /** What was typed is not wanted any more. */
  readonly discard: () => void;
  /** Whether it stays wherever one goes in the app, and is lost only with the page. */
  readonly isLostWithPage?: boolean;
}

/** Away from something. */
export interface Leaving {
  readonly go: () => void;
  /** The person stays after all. */
  readonly stay?: () => void;
  /** What would be lost with that; without it, all there is. */
  readonly from?: ReadonlySet<Unsaved>;
}

/** What the person is asked. */
export interface Question {
  readonly names: ReadonlyArray<string>;
  readonly canBeSaved: boolean;
  readonly isSaving: boolean;
  readonly save: () => void;
  readonly discard: () => void;
  readonly stay: () => void;
}

interface State {
  /** Whether there is anything that one may have to be asked for. */
  readonly isHeld: boolean;
  readonly question: Question | undefined;
  /** Where it can be asked, the one on top last: a dialog lies over the page, and another one over that. */
  readonly places: ReadonlyArray<object>;
}

export interface UnsavedThings {
  readonly store: Pick<StoreApi<State>, "getInitialState" | "getState" | "subscribe">;
  /** From when something is typed until what it answers is called. */
  readonly hold: (one: Unsaved) => () => void;
  /** Goes, at once if nothing is lost by that. */
  readonly leave: (leaving: Leaving) => void;
  /** Whether the page has something that would be lost with it. */
  readonly isAny: () => boolean;
  /** Says where it can be asked, until what it answers is called. */
  readonly addPlace: (place: object) => () => void;
}

export function makeUnsaved(): UnsavedThings {
  const held = new Set<Unsaved>();
  const store = createStore<State>(() => ({ isHeld: false, question: undefined, places: [] }));
  const noteHeld = () => {
    if (store.getState().isHeld !== held.size > 0) {
      store.setState({ isHeld: held.size > 0 });
    }
  };
  const left = (from: Leaving["from"]) =>
    [...held].filter((one) => one.isLostWithPage !== true && from?.has(one) !== false && one.isUnsaved());

  const leave = ({ go, stay, from }: Leaving): void => {
    const lost = left(from);
    if (lost.length === 0) {
      go();
      return;
    }
    if (store.getState().question !== undefined) {
      // They are asked already, and have not answered.
      stay?.();
      return;
    }
    const end = (then: (() => void) | undefined) => {
      store.setState({ question: undefined });
      then?.();
    };
    const question: Question = {
      names: [...new Set(lost.map(({ name }) => name))],
      canBeSaved: lost.every((one) => one.canBeSaved()),
      isSaving: false,
      save: () => {
        store.setState({ question: { ...question, isSaving: true } });
        Effect.runFork(
          Effect.gen(function* () {
            for (const one of lost) {
              if (one.isUnsaved() && !(yield* Effect.orDie(answerOf(one.save)))) {
                return false;
              }
            }
            return true;
          }).pipe(Effect.map((isSaved) => end(isSaved ? go : stay))),
        );
      },
      discard: () => {
        for (const one of lost) {
          held.delete(one);
          one.discard();
        }
        noteHeld();
        end(go);
      },
      stay: () => {
        end(stay);
      },
    };
    store.setState({ question });
  };

  return {
    store,
    hold: (one) => {
      held.add(one);
      noteHeld();
      return () => {
        held.delete(one);
        noteHeld();
      };
    },
    leave,
    isAny: () => [...held].some((one) => one.isUnsaved()),
    addPlace: (place) => {
      store.setState(({ places }) => ({ places: [...places, place] }));
      return () => {
        store.setState(({ places }) => ({ places: places.filter((one) => one !== place) }));
      };
    },
  };
}

/** Of this app. */
export const unsavedHere = makeUnsaved();
