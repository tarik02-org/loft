import { EFFORTS, SPEEDS } from "#/models/efforts.ts";
import { lifetimeInWords } from "#/models/lifetimes.ts";
import { shortTokens, rateOf } from "@loft/domain/usageWords";
import { useEngineNames } from "#/queries/engineNames.ts";
import type { EngineId } from "@loft/domain/Engine";
import { priceAt } from "@loft/domain/Model";
import type { Effort, Speed } from "@loft/domain/Model";
import { cheapContextOf, dearerAt, limitedBy } from "@loft/domain/howModelsWork";

import type { Picked, usePicking } from "#/choosing/picking.ts";

/** Something that is chosen for a model beside it. How it is drawn is not said here. */
export interface ModelOption<Id extends string> {
  readonly label: string;
  /** What it is now; empty where that is not known. */
  readonly now: string;
  readonly value: Id | undefined;
  /** What it is where nobody chooses. */
  readonly usual: Id | undefined;
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly name: string;
    /** What it brings with it, such as a higher price. */
    readonly note?: string | undefined;
  }>;
  /** Why it is not what was asked for. */
  readonly said?: string | undefined;
  readonly onChoose: (id: Id) => void;
}

/** What the model there is can work with, each where there is something to choose or to say. */
export function useModelOptions(
  { current, profile, agent, missed, work, byHand, efforts, speeds, contexts }: Picked,
  { running, sizes, able, through, isAgentAsked, ...choose }: ReturnType<typeof usePicking>,
) {
  const engineName = useEngineNames();
  const effort = (): ModelOption<Effort> | undefined => {
    if (!efforts || current === undefined || work === undefined) {
      return undefined;
    }
    const { lacked, limits } = work;
    const on = agent === undefined ? "" : ` on ${engineName(agent)}`;
    return {
      label: "Reasoning",
      now: EFFORTS[work.effort],
      value: work.effort,
      usual: work.usualEffort,
      options: work.efforts.map((level) => ({ id: level, name: EFFORTS[level] })),
      said:
        lacked !== undefined
          ? `${current.name} ${lacked === "off" ? "can't turn off reasoning" : `doesn't support ${EFFORTS[lacked]} reasoning`}${on}.`
          : limits.effort !== undefined && byHand.effort !== null && byHand.effort !== work.effort
            ? `At most ${EFFORTS[limits.effort.value]} here, set by ${limitedBy(limits.effort.source)}.`
            : undefined,
      onChoose: choose.chooseEffort,
    };
  };
  const speed: ModelOption<Speed> | undefined =
    !efforts || !speeds || profile !== undefined || current?.speeds === undefined
      ? undefined
      : {
          label: "Speed",
          now: SPEEDS[byHand.speed ?? "normal"],
          value: byHand.speed ?? "normal",
          usual: "normal",
          options: current.speeds.map((id) => {
            const price = priceAt(current.facts, id);
            return {
              id,
              name: SPEEDS[id],
              note: price === null ? undefined : `${rateOf(price.input)} / ${rateOf(price.output)}`,
            };
          }),
          onChoose: choose.chooseSpeed,
        };
  const context = (): ModelOption<string> | undefined => {
    if (!contexts || running === undefined || work === undefined || work.context === null || sizes.length < 2) {
      return undefined;
    }
    const limit = work.limits.context;
    const cheap = cheapContextOf(running.facts);
    return {
      label: "Context",
      now: shortTokens(work.context),
      value: String(work.context),
      usual: String(work.usualContext),
      options: sizes.map((size) => {
        const times = dearerAt(running.facts, size);
        return {
          id: String(size),
          name: shortTokens(size),
          note: times === null || cheap === null ? undefined : `${times}× above ${shortTokens(cheap)}`,
        };
      }),
      said:
        limit !== undefined && byHand.context !== null && byHand.context > work.context
          ? `At most ${shortTokens(limit.value)} here, set by ${limitedBy(limit.source)}.`
          : undefined,
      onChoose: (size) => {
        choose.chooseContext(Number(size));
      },
    };
  };
  const cache: ModelOption<string> | undefined =
    !contexts || running?.lifetimes === undefined || typeof work?.cache !== "number"
      ? undefined
      : {
          label: "Cache",
          now: lifetimeInWords(work.cache),
          value: String(work.cache),
          usual: String(work.usualCache),
          options: running.lifetimes.map((minutes) => ({ id: String(minutes), name: lifetimeInWords(minutes) })),
          onChoose: (minutes) => {
            choose.chooseCache(Number(minutes));
          },
        };
  const engine: ModelOption<EngineId> | undefined =
    running === undefined || !isAgentAsked
      ? undefined
      : {
          label: "Harness",
          now: agent === undefined ? "" : engineName(agent),
          value: agent,
          usual: missed === undefined ? able[0] : undefined,
          options: able.map((id) => ({ id, name: engineName(id) })),
          said: missed === undefined ? undefined : `${engineName(missed)} is the default, but it is turned off.`,
          onChoose: choose.chooseAgent,
        };
  const isThroughAsked =
    running !== undefined && (through.length > 1 || (through.length > 0 && !through.includes(running.provider)));
  const provider: ModelOption<string> | undefined = !isThroughAsked
    ? undefined
    : {
        label: "Provider",
        now: running.provider,
        value: running.provider,
        usual: through[0],
        options: through.map((id) => ({ id, name: id })),
        onChoose: choose.chooseThrough,
      };
  return { speed, effort: effort(), context: context(), cache, engine, provider };
}
