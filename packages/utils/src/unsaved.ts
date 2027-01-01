import type { Answering } from "./answering.ts";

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

export interface QuestionState {
  readonly question: Question | undefined;
  /** Where it can be asked, the one on top last: a dialog lies over the page, and another one over that. */
  readonly places: ReadonlyArray<object>;
}

export interface UnsavedThings {
  readonly store: {
    readonly getState: () => QuestionState;
    readonly subscribe: (heed: () => void) => () => void;
  };
  /** From when something is typed until what it answers is called. */
  readonly hold: (one: Unsaved) => () => void;
  /** Goes, at once if nothing is lost by that. */
  readonly leave: (leaving: Leaving) => void;
  /** Says where it can be asked, until what it answers is called. */
  readonly addPlace: (place: object) => () => void;
}
