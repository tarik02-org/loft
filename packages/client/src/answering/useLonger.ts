import type { Longer } from "@loft/domain/ByHand";
import { choosable, problemWithLevel } from "@loft/domain/Level";
import type { LevelChoice } from "@loft/domain/Level";
import { visibleLevels } from "@loft/domain/LevelList";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Request } from "@loft/domain/Request";
import { usePreference } from "@loft/plugin/client/view";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { useProjectOf } from "#/answering/useProjectOf.ts";
import { useLevels, useProjects, useZones } from "#/queries/lists.ts";
import { useGeneralSettings } from "#/queries/settings.ts";
import type { Draft } from "#/requests/form.ts";
import { HowLong, lastingFrom, placesAround } from "#/requests/longer.ts";

/** A project is not told apart from others here: the next question is of another one. */
const Kept = Schema.Struct({
  place: Schema.Literals(["Thread", "Project", "Zone", "Everywhere"]),
  howLong: HowLong,
});
const KeptBoth = Schema.Struct({ allow: Kept, never: Kept });
const USUAL: typeof KeptBoth.Type = {
  allow: { place: "Project", howLong: "today" },
  never: { place: "Project", howLong: "good" },
};

/** What is chosen in the sentence. */
export type Chosen = NonNullable<Draft["longer"]>;

/** What a card has for an answer that holds for longer than this once; nothing for what is asked each time. */
export function useLonger(
  request: Request,
  { draft, change }: { readonly draft: Draft; readonly change: (changes: Partial<Draft>) => void },
) {
  const { ask, programs } = request;
  const asked = ask._tag === "Approval" || ask._tag === "Install" ? ask.asked : undefined;
  const steps = asked?.steps ?? [];
  const made = useLevels();
  const { shown, inherited } = useGeneralSettings();
  const canMakeDefault = !inherited.level?.source.enforced;
  const levels = asked?.chains === undefined ? [] : visibleLevels(made, shown);
  const projects = byId(useProjects());
  const zones = useZones();
  const own = useProjectOf(request);
  const [kept, keep] = usePreference("said for longer", KeptBoth, USUAL);
  if (steps.length === 0) {
    return undefined;
  }
  const verb = draft.declining ? "never" : "allow";
  // What somebody else has the agent do is for the turn that they have a hand in.
  const places =
    programs === undefined
      ? placesAround(
          own === undefined ? [] : lineTo(projects, own.id),
          zones.find(({ id }) => id === own?.zoneId),
        )
      : [];
  const first = (): Chosen => {
    const { place, howLong } = kept[verb];
    const found = places.find((one) => one.place._tag === place) ?? places[0];
    return { step: 0, place: found?.id ?? "", howLong: found === undefined ? "turn" : howLong };
  };

  const value = draft.longer ?? undefined;
  const isLevel = value?.place === "level";
  const selection = value?.level;
  const level: LevelChoice | undefined =
    isLevel && selection !== undefined
      ? {
          source: selection.source,
          things: steps[value.step] ?? [],
          ...(selection.copy !== undefined && {
            copy: selection.copy,
            ...(selection.hideOriginal && { hideOriginal: selection.source.id }),
            ...(canMakeDefault && selection.makeDefault && { makeDefault: true }),
          }),
        }
      : undefined;
  const problem = (): string | undefined => {
    if (level === undefined) {
      return undefined;
    }
    if (asked?.chains === undefined || !choosable(made).some((current) => Equal.equals(current, level.source))) {
      return "The level changed. Choose a level again.";
    }
    return problemWithLevel(level.source, level.things, verb, asked.chains);
  };
  const issue = problem();

  return {
    level,
    isBlocked:
      isLevel && (level === undefined || level.copy?.trim() === "" || programs !== undefined || issue !== undefined),
    isOpen: value !== undefined,
    press: () => {
      change({ longer: value === undefined ? first() : null });
    },
    /** What the sentence is made of, also before it is open. */
    sentence: {
      verb: draft.declining ? ("Never" as const) : ("Allow" as const),
      steps,
      levels,
      canMakeDefault,
      issue,
      /** None where it can only be for this turn. */
      places,
      value: value ?? first(),
      onChange: (longer: Chosen) => {
        change({ longer });
      },
    },
    /** What the sentence says now, and keeps it as what is offered first the next time; nothing while it is not open. */
    take: (): Longer | undefined => {
      if (value === undefined || isLevel) {
        return undefined;
      }
      const { step, place: placeId, howLong } = value;
      const place = places.find(({ id }) => id === placeId)?.place ?? { _tag: "Thread" };
      if (places.length > 0) {
        keep({ ...kept, [verb]: { place: place._tag, howLong } });
      }
      return { things: steps[step] ?? [], place, lasting: lastingFrom(howLong, Date.now()) };
    },
  };
}
export type LongerState = NonNullable<ReturnType<typeof useLonger>>;
