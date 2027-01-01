import { partsOf, speedFor } from "@loft/domain/Model";
import { workFor } from "@loft/domain/howModelsWork";
import { shortTokens } from "@loft/domain/usageWords";
import { missedFor } from "@loft/domain/whoRuns";

import { useLevelNow } from "#/choosing/levelNow.ts";
import type { LevelChoice } from "#/choosing/levelNow.ts";
import { sharedModels, waysOf } from "#/choosing/picking.ts";
import type { Picked } from "#/choosing/picking.ts";
import { EFFORTS, SPEEDS } from "#/models/efforts.ts";
import { modelFor } from "#/models/modelChoice.ts";
import type { ModelChoice } from "#/models/modelChoice.ts";
import { useEngineNames } from "#/queries/engineNames.ts";
import { useEngines } from "#/queries/models.ts";

const NO_LEVEL = { own: undefined, above: undefined };

export interface ModelNowOptions extends Pick<
  Picked,
  "models" | "profiles" | "settings" | "efforts" | "speeds" | "agents" | "contexts" | "onChange"
> {
  readonly value: ModelChoice | undefined;
  /** Whether it is for a subagent, for which other things are usual. */
  readonly isSubagent: boolean;
  /** What it runs in place of, for a while. */
  readonly insteadOf: string | undefined;
  /** How far the agent goes, where that is chosen beside it. */
  readonly level: LevelChoice | undefined;
}

/** What a choice comes to, and what is worth saying of it where only it is shown. */
export function useModelNow({
  models,
  profiles,
  value,
  settings,
  efforts,
  agents,
  speeds = agents,
  contexts,
  isSubagent,
  insteadOf,
  level,
  onChange,
}: ModelNowOptions) {
  const levelNow = useLevelNow(level ?? NO_LEVEL);
  const chosen = value?.model;
  const profile = typeof chosen === "object" ? profiles.find(({ id }) => id === chosen.profile) : undefined;
  const modelId = typeof chosen === "string" ? chosen : profile?.model;
  const running = useEngines().map(({ id }) => id);
  const engineName = useEngineNames();
  const ways = modelId === undefined ? [] : waysOf(settings, models, modelId);
  const agent = profile?.engine ?? value?.engine ?? (ways.find(({ id }) => id === modelId) ?? ways[0])?.engine;
  const current = modelFor(models, modelId, agent);
  // They come later than the page, which does not wait for them. Until then none is missed, and none is named.
  const isKnown = running.length > 0;
  const missed = current === undefined || !isKnown ? undefined : missedFor(settings, running, current);
  const isShared = sharedModels(settings, models);
  const isPlain = agents && profile === undefined && current !== undefined;
  // Also the usual one, where another could be meant.
  const showsAgent =
    isPlain && isKnown && (missed !== undefined || isShared(current) || current.engine !== agent || ways.length === 0);
  const showsProvider =
    isPlain && current.provider !== (ways.find(({ engine }) => engine === agent) ?? ways[0])?.provider;
  /** By hand; without a word it is as settings say. */
  const speed = speedFor(current, profile === undefined ? value?.speed : profile.speed);
  const byHand = {
    speed,
    effort: (profile === undefined ? value?.effort : profile.effort) ?? null,
    context: (contexts && profile === undefined ? value?.context : undefined) ?? null,
    cache: (contexts && profile === undefined ? value?.cache : undefined) ?? null,
  };
  const work = current && workFor(settings, current, agent, byHand, isSubagent);
  const effort = work?.effort;
  /** One that is gone or turned off is still named. */
  const name =
    profile?.name ?? current?.name ?? (typeof chosen === "object" ? "Deleted profile" : chosen && partsOf(chosen).name);
  const isEffortShown =
    efforts && profile === undefined && current !== undefined && current.efforts.length > 1 && effort !== undefined;
  /** Only what is not usual. */
  const contextShown =
    contexts && profile === undefined && typeof work?.context === "number" && work.context !== work.usualContext
      ? shortTokens(work.context)
      : undefined;
  /** All that the marks say too. */
  const words = [
    showsAgent && agent !== undefined ? `${name} via ${engineName(agent)}` : name,
    ...(profile === undefined || current === undefined ? [] : [current.name]),
    ...(isEffortShown ? [`${EFFORTS[effort]} reasoning`] : []),
    ...(speed === "normal" ? [] : [SPEEDS[speed]]),
    ...(contextShown === undefined ? [] : [`${contextShown} of context`]),
    ...(showsProvider ? [`through ${current.provider}`] : []),
    ...(insteadOf === undefined ? [] : [`instead of ${insteadOf}`]),
    ...(level === undefined ? [] : [`permission level ${levelNow.others?.words ?? levelNow.chosen.name}`]),
  ].filter((word) => word !== undefined);
  const picked: Picked = {
    isShared,
    models,
    profiles,
    profile,
    settings,
    current,
    agent,
    ways,
    missed,
    work,
    byHand,
    efforts,
    agents,
    speeds,
    contexts,
    onChange,
  };
  return {
    picked,
    profile,
    current,
    agent,
    ways,
    effort,
    speed,
    name,
    isEffortShown,
    contextShown,
    showsAgent,
    showsProvider,
    words,
    levelNow,
  };
}
