import type { Said, Source } from "@loft/domain/Settings";
import type { StandingWord } from "@loft/plugin/server/Approvers";

/** What the person has written for the approver in one place. */
export interface Standing {
  readonly word: StandingWord;
  readonly source: Source;
  /** Whether a yes can go by it. Otherwise it only holds things back. */
  readonly givesLeave: boolean;
}

const keyOf = ({ kind, id }: Source): string => `${kind} ${id ?? ""}`;

/** Without the name of the place: an approver could not make out whether this work is there, and would doubt it. */
const holdsFor = ({ kind }: Source, isAround: boolean): string =>
  kind === "global" ? "all work" : isAround ? "all of this work" : "the work that this one came from";

/**
 * What counts for a call, the nearest last. `places` has what each project says that the work was begun from, that of the
 * call itself first. An agent chooses where it begins something, and must not get further by that: so leave is only what
 * holds in all of them.
 */
export const standingIn = (places: ReadonlyArray<ReadonlyArray<Said<string>>>): ReadonlyArray<Standing> => {
  const keys = places.map((all) => all.map(({ source }) => keyOf(source)));
  const [own = []] = keys;
  const known = new Map<string, Standing>();
  for (const { source, value } of places.toReversed().flat()) {
    const key = keyOf(source);
    // Where several have it, it stands where the nearest has it.
    known.delete(key);
    known.set(key, {
      word: { _tag: "Standing", standing: value, holds: holdsFor(source, own.includes(key)) },
      source,
      givesLeave: keys.every((all) => all.includes(key)),
    });
  }
  return [...known.values()];
};
