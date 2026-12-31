import { createContext, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { Answering } from "@loft/utils/answering";

// What is typed and not saved, as parts of `@loft/ui` tell of it. The app knows all of it, and asks: `unsaved.ts` in
// `client`. Without an app around it, nobody is asked.

interface Unsaved {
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
interface Leaving {
  readonly go: () => void;
  readonly stay?: () => void;
  readonly from?: ReadonlySet<Unsaved>;
}
export interface Question {
  readonly names: ReadonlyArray<string>;
  readonly canBeSaved: boolean;
  readonly isSaving: boolean;
  readonly save: () => void;
  readonly discard: () => void;
  readonly stay: () => void;
}
export interface UnsavedThings {
  readonly store: {
    readonly getState: () => { readonly question: Question | undefined; readonly places: ReadonlyArray<object> };
    readonly subscribe: (heed: () => void) => () => void;
  };
  readonly hold: (one: Unsaved) => () => void;
  readonly leave: (leaving: Leaving) => void;
  readonly addPlace: (place: object) => () => void;
}
export const UnsavedContext = createContext<UnsavedThings | undefined>(undefined);

/** The same for a part of the page that goes as a whole, such as a dialog: `leave` asks only for what is in it. */
function within(things: UnsavedThings): UnsavedThings {
  const own = new Set<Unsaved>();
  return {
    ...things,
    hold: (one) => {
      own.add(one);
      const letGo = things.hold(one);
      return () => {
        own.delete(one);
        letGo();
      };
    },
    leave: ({ from, ...leaving }) => {
      things.leave({ ...leaving, from: from === undefined ? own : new Set([...own].filter((one) => from.has(one))) });
    },
  };
}

/** Of what is in this component alone. It is to be given to all in it by `UnsavedContext`. */
export function useUnsavedWithin(): UnsavedThings | undefined {
  const things = useContext(UnsavedContext);
  return useMemo(() => (things === undefined ? undefined : within(things)), [things]);
}

/** Leads away from what is around it, once the person was asked for what they have typed there. */
export function useLeave(): (go: () => void) => void {
  const things = useContext(UnsavedContext);
  return (go) => {
    if (things === undefined) {
      go();
    } else {
      things.leave({ go });
    }
  };
}

/** Whether the person is just asked. What they left for that is not to be saved by it. */
export function useIsAsked(): () => boolean {
  const things = useContext(UnsavedContext);
  return () => things?.store.getState().question !== undefined;
}

/** Has them asked for it while `isTyped`. */
export function useUnsaved(isTyped: boolean, { name, isLostWithPage = false, ...one }: Unsaved): void {
  const things = useContext(UnsavedContext);
  const isUnsaved = useEffectEvent(one.isUnsaved);
  const canBeSaved = useEffectEvent(one.canBeSaved);
  const save = useEffectEvent(one.save);
  const discard = useEffectEvent(one.discard);
  useEffect(
    () =>
      isTyped
        ? things?.hold({
            name,
            isLostWithPage,
            isUnsaved: () => isUnsaved(),
            canBeSaved: () => canBeSaved(),
            save: () => save(),
            discard: () => {
              discard();
            },
          })
        : undefined,
    [things, isTyped, name, isLostWithPage],
  );
}

/** Around a part that is left as a whole and is no dialog, such as a page in the settings that has a way back. */
export function UnsavedWithin({ children }: { readonly children: (leave: (go: () => void) => void) => ReactNode }) {
  const things = useUnsavedWithin();
  const leave = (go: () => void) => {
    if (things === undefined) {
      go();
    } else {
      things.leave({ go });
    }
  };
  return <UnsavedContext value={things}>{children(leave)}</UnsavedContext>;
}

/** What is asked now, if it is to be asked here: in the dialog on top, or it would be out of reach behind that. */
export function useQuestionHere(): Question | undefined {
  const things = useContext(UnsavedContext);
  const [place] = useState(() => ({}));
  const [question, setQuestion] = useState<Question>();
  useEffect(() => {
    if (things === undefined) {
      return undefined;
    }
    const look = () => {
      const { question: asked, places } = things.store.getState();
      setQuestion(places.at(-1) === place ? asked : undefined);
    };
    const stop = things.store.subscribe(look);
    const remove = things.addPlace(place);
    return () => {
      stop();
      remove();
    };
  }, [things, place]);
  return question;
}
