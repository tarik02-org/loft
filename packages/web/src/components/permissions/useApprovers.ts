import { usePluginInfos } from "@loft/client/plugins/plugins";
import { NO_APPROVER } from "@loft/domain/Settings";

/** Without a choice the first approver decides. One that is missing leaves it to the person. */
export function useApprovers(said: string | undefined) {
  const choices = (usePluginInfos() ?? []).flatMap(({ id, approver }) =>
    approver === undefined || id === NO_APPROVER ? [] : [[id, approver] as const],
  );
  const chosen = said ?? choices[0]?.[0];
  return { choices, chosen, isOn: choices.some(([id]) => id === chosen) };
}
