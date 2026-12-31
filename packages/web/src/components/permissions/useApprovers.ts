import { usePluginInfos } from "@loft/client/plugins/plugins";
import { useSettings } from "@loft/client/queries/lists";

/** In place of a plugin: the person decides all themselves. */
export const NOBODY = "nobody";

/** Who can decide before the person is asked: the first that there is does, unless they say otherwise. */
export const useApprovers = () =>
  (usePluginInfos() ?? []).flatMap(({ id, approver }) => (approver === undefined ? [] : [[id, approver] as const]));

/** Whether one of them does. */
export function useHasApprover(): boolean {
  const { approver } = useSettings();
  return useApprovers().length > 0 && approver !== NOBODY;
}
