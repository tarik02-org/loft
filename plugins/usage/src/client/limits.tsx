import { useModels } from "@loft/plugin/client/known";
import { asking } from "@loft/plugin/client/ask";
import type { ModelLimitsProps } from "@loft/plugin/client/ModelLimits";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { ReactNode } from "react";

import type { Occasion, ProviderLimits } from "../LimitRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";
import { useClient } from "./days.ts";
import { limitOfModel } from "./limitWords.ts";

const NOTHING: ReadonlyArray<ProviderLimits> = [];

/** What is known of the limits of all providers. */
export function useLimits() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.limits], staleTime: Infinity, queryFn: asking(() => client.limits()) });
}

/**
 * Has providers asked for their limits as this comes on the page; those for `check` only with `refetch`. What they say is
 * in `useLimits`. Nobody is told if it cannot be done: what was heard before is there with its time.
 */
export function useAskedLimits(occasion: Occasion) {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, "asking for limits", occasion],
    queryFn: asking(() => Effect.as(client.askLimits({ occasion }), true)),
    enabled: occasion !== "check",
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** What the app says of limits beside models. No program is started for that. */
export function KnownLimits({ now, children }: ModelLimitsProps): ReactNode {
  const { data } = useLimits();
  useAskedLimits("models");
  return children((model) => limitOfModel(data?.heard ?? NOTHING, model, now));
}

/** Those of providers that are still there, and of those that were never heard, whether they are asked now. */
export function useShownLimits(known: ReturnType<typeof useLimits>["data"]): ReadonlyArray<ProviderLimits> {
  const there = new Set(useModels().map(({ provider }) => provider));
  const heard = known?.heard ?? [];
  const names = new Set([...heard.map(({ provider }) => provider), ...(known?.asked ?? [])]);
  return [...names]
    .filter((name) => there.has(name))
    .toSorted((one, other) => one.localeCompare(other))
    .map((provider) => ({ provider, accounts: heard.find((one) => one.provider === provider)?.accounts ?? [] }));
}
