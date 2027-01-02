import type { ProjectId } from "@loft/domain/Project";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { AUTOMATION } from "../Automation.ts";
import type { Automation, AutomationId, Comes, SaveAutomation } from "../Automation.ts";
import { AutomationRpcs, SENT_AGAIN } from "../AutomationRpcs.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeAutomation = Effect.fn("makeAutomation")(function* () {
  const client = yield* clientOf(AutomationRpcs, SENT_AGAIN);

  return { client };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeAutomation>>>()(
  "automation/Client",
) {}
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeAutomation>>>();
const useClient = () => useShared().client;

const KEY = [AUTOMATION, TOPICS.automations] as const;

const NONE: ReadonlyArray<Automation> = [];
/** All there are, the newest first, and why that is not known. The server tells when they are to be read again. */
export function useAutomationList() {
  const client = useClient();
  return useQuery({ queryKey: [...KEY, "list"], staleTime: Infinity, queryFn: asking(() => client.list()) });
}
export const useAutomations = (): ReadonlyArray<Automation> => useAutomationList().data ?? NONE;

/** The last ones, the newest first. */
export function useRuns(automationId: AutomationId, isWanted: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: [...KEY, "runs", automationId],
    staleTime: Infinity,
    queryFn: asking(() => client.runs({ automationId })),
    enabled: isWanted,
  });
}

/** How many things are now in what a source looks at, while that is `isWanted`. */
export function useCount(
  { projectId, source, wanted }: Pick<Comes, "source"> & { projectId: ProjectId; wanted: Schema.Json | undefined },
  isWanted: boolean,
) {
  const client = useClient();
  return useQuery({
    queryKey: [AUTOMATION, "count", projectId, source, wanted],
    queryFn: asking(() => client.look({ projectId, source, wanted: wanted ?? null })),
    enabled: isWanted,
    placeholderData: keepPreviousData,
    // Why it cannot be looked at is said at once.
    retry: false,
  });
}

export function useSaveAutomation() {
  const client = useClient();
  return usePluginChange(KEY, ({ id, ...automation }: SaveAutomation & { readonly id?: AutomationId | undefined }) =>
    id === undefined ? client.create(automation) : client.save({ automationId: id, ...automation }),
  );
}

export function useTurnAutomation() {
  const client = useClient();
  return usePluginChange(KEY, (turned: { readonly automationId: AutomationId; readonly isOn: boolean }) =>
    client.turn(turned),
  );
}

export function useRemoveAutomation() {
  const client = useClient();
  return usePluginChange(KEY, (automationId: AutomationId) => client.remove({ automationId }));
}

export function useRunAutomation() {
  const client = useClient();
  return usePluginChange(KEY, (automationId: AutomationId) => client.runNow({ automationId }));
}
