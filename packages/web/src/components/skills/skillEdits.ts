import type { SkillName } from "@loft/domain/Skill";
import { createStore, useStore } from "zustand";

/** What somebody changes in a skill of their own. */
export interface SkillEdits {
  /** The version that they are made to. */
  readonly of: string;
  /** By the paths of the files; `null` for one that is removed. */
  readonly texts: ReadonlyMap<string, string | null>;
  /** They stay in sight until the files are read again. */
  readonly isSaved: boolean;
}

// Beside the components: a phone that is turned draws the dialog as a page, or the other way, and nothing is lost by it.
const edits = createStore<ReadonlyMap<SkillName, SkillEdits>>(() => new Map());

const set = (name: SkillName, next: SkillEdits | undefined) => {
  edits.setState(
    (all) =>
      new Map([...[...all].filter(([one]) => one !== name), ...(next === undefined ? [] : [[name, next] as const])]),
    true,
  );
};

/** None while it is only read. */
export const useSkillEdits = (name: SkillName) =>
  [
    useStore(edits, (all) => all.get(name)),
    (next: SkillEdits | undefined) => {
      set(name, next);
    },
  ] as const;
