import { answerOf } from "@loft/utils/answering";
import type { Leaving, Question, QuestionState, Unsaved, UnsavedThings as Host } from "@loft/utils/unsaved";
import * as Effect from "effect/Effect";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";

// What a person has typed and not saved, wherever that is. Whoever leads them away from it goes by `leave`, which asks
// first. What a draft keeps is not among it.

export type { Leaving, Question, Unsaved };

interface State extends QuestionState {
  /** Whether there is anything that one may have to be asked for. */
  readonly isHeld: boolean;
}

export interface UnsavedThings extends Host {
  readonly store: Pick<StoreApi<State>, "getInitialState" | "getState" | "subscribe">;
  /** Whether the page has something that would be lost with it. */
  readonly isAny: () => boolean;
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
