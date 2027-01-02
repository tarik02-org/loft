import { isWithin, levelNamed } from "@loft/domain/Level";
import { visibleLevels } from "@loft/domain/LevelList";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import * as Settings from "@loft/domain/Settings";
import type { Asker, ThreadId, Turn } from "@loft/domain/Thread";

import { useTitlesOf } from "#/queries/broughtThreads.ts";
import { useLevels, useSettings } from "#/queries/lists.ts";

/** Somebody who limits a turn, or another thread by its level. */
export interface Limiter extends Asker {
  /** Of a thread that is there. */
  readonly threadId?: ThreadId;
}
/** What a thread is called that nobody knows any more. */
export const ANOTHER_THREAD = "another thread";

const AS: Readonly<Record<Settings.Source["kind"], string>> = {
  global: "Default",
  zone: "From the zone",
  policy: "From the policy",
  preset: "From the preset",
  project: "From the project",
  agent: "From the agent",
  thread: "From the thread",
};

/** A turn that goes on: others may have a hand in it, who go less far. */
export interface GoingTurn extends Pick<Turn, "askedBy" | "levels" | "heldBy"> {
  /** Takes the limit of one of them off it, or puts it back. */
  readonly onLift: (limiter: Limiter, isLifted: boolean) => void;
}

/** How far the agent of a thread goes, and what changes it. */
export interface LevelChoice {
  /** What the thread says itself. */
  readonly own: LevelId | undefined;
  /** What the places above it say. */
  readonly above: Settings.Said<LevelId> | undefined;
  readonly turn?: GoingTurn | undefined;
  /** `null` for what the places above say. */
  readonly onChange: (level: LevelId | null) => void;
}

/** Who else has a hand in a turn, and how far the agent goes for them. */
export interface Others extends Pick<GoingTurn, "onLift"> {
  /** `undefined` where nobody limits it any more. */
  readonly levels: string | undefined;
  readonly limiters: ReadonlyArray<Limiter>;
  /** Both, for who does not see it. */
  readonly words: string;
}

const namesOf = (limiters: ReadonlyArray<Limiter>) => limiters.map(({ name }) => name).join(", ");

const othersOf = (
  levels: string | undefined,
  limiters: ReadonlyArray<Limiter>,
  { onLift }: Pick<GoingTurn, "onLift">,
): Others => ({
  levels,
  limiters,
  words:
    levels === undefined
      ? `No limit from ${namesOf(limiters)}`
      : `${levels} · ${namesOf(limiters.filter(({ isLifted }) => !isLifted))}`,
  onLift,
});

/** What counts now. */
export function useLevelNow({ own, above, turn }: Pick<LevelChoice, "own" | "above" | "turn">) {
  const made = useLevels();
  const visible = visibleLevels(made, useSettings());
  const inherited = levelNamed(made, above?.value ?? USUAL_LEVEL);
  const chosen = above?.source.enforced || own === undefined ? inherited : levelNamed(made, own);
  const { askedBy = [], levels = [], heldBy = [] } = turn ?? {};
  // One that goes as far as this thread anyway limits nothing.
  const holding = heldBy.filter(({ level }) => !isWithin(chosen, levelNamed(made, level)));
  const titles = useTitlesOf(holding.map(({ threadId }) => threadId));
  const limiters = [
    ...askedBy,
    ...holding.map(({ id, threadId, isLifted }, index): Limiter => {
      const title = titles[index];
      return {
        id,
        isLifted,
        limitsAt: null,
        name: title ?? ANOTHER_THREAD,
        ...(title === undefined || threadId === null ? {} : { threadId }),
      };
    }),
  ];
  const held = holding.filter(({ isLifted }) => !isLifted).map(({ level }) => level);
  const all = [...new Set([...levels, ...held])].map((id) => levelNamed(made, id));
  const limit = all.length === 0 ? undefined : all.map(({ name }) => name).join(", ");
  const isSaid = limit !== undefined || limiters.some(({ isLifted }) => isLifted);
  const others = turn !== undefined && isSaid ? othersOf(limit, limiters, turn) : undefined;
  return {
    made,
    visible,
    inherited,
    chosen,
    /** Of the choice to say nothing in the thread itself. */
    asAbove: `${above === undefined ? "Default" : AS[above.source.kind]}: ${inherited.name}`,
    /** Where it is from, if the thread says nothing itself. */
    from:
      (own === undefined || above?.source.enforced) && above !== undefined
        ? `${inherited.name} is from ${Settings.sourceName(above.source)}`
        : undefined,
    /** The level of the turn. */
    shown: all.find((one) => all.every((other) => isWithin(one, other))) ?? all[0] ?? chosen,
    others,
  };
}
