import type * as Environment from "@loft/domain/Environment";
import type * as Machine from "@loft/domain/Machine";
import type * as Template from "@loft/domain/Template";

import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { ask } from "@loft/plugin/host/ask";
import { useChange } from "#/queries/change.ts";
import { queries } from "#/queries/lists.ts";

/** As often as whoever works in a sandbox says so. */
const PUT_OFF_EVERY = 20_000;

/**
 * Keeps right when sandboxes go to sleep, for as long as somebody reads that. Work in one puts it off, which the server
 * does not tell of.
 */
export const useSleepTimes = (isRead = true) => {
  useQuery({
    ...queries.machines,
    enabled: isRead,
    staleTime: PUT_OFF_EVERY,
    refetchInterval: PUT_OFF_EVERY,
    notifyOnChangeProps: [],
  });
};

export const useCreateMachine = () =>
  useChange((machine: Machine.NewMachine) => loft["machines.create"](machine), {
    reads: [KEYS.environments, KEYS.machines, KEYS.projects],
  });

export const useUpdateMachine = () =>
  useChange(
    (change: Machine.UpdateMachine & { readonly environmentId: Environment.EnvironmentId }) =>
      loft["machines.update"](change),
    { reads: [KEYS.environments, KEYS.machines] },
  );

export const useResizeMachine = () =>
  useChange(
    (change: Machine.ResizeMachine & { readonly environmentId: Environment.EnvironmentId }) =>
      loft["machines.resize"](change),
    { reads: [KEYS.machines] },
  );

export const useRenewMachine = () =>
  useChange(
    (change: Machine.RenewMachine & { readonly environmentId: Environment.EnvironmentId }) =>
      loft["machines.renew"](change),
    { reads: [KEYS.machines] },
  );

/** What it costs to bring one to its template of now. */
export const useRenewCost = (environmentId: Environment.EnvironmentId) =>
  useQuery({
    queryKey: [...KEYS.machines, "cost", environmentId, "template"],
    queryFn: () => ask(loft["machines.renew"]({ environmentId, may: "ask" })),
    gcTime: 0,
    retry: false,
  });

/** What it costs to make one so large, once somebody wants that. */
export const useResizeCost = (environmentId: Environment.EnvironmentId, size: Template.MachineSize | undefined) =>
  useQuery({
    queryKey: [...KEYS.machines, "cost", environmentId, size],
    queryFn: size === undefined ? skipToken : () => ask(loft["machines.resize"]({ environmentId, size, may: "ask" })),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });

export const useRemoveMachine = () =>
  useChange((environmentId: Environment.EnvironmentId) => loft["machines.remove"]({ environmentId }), {
    reads: [KEYS.environments, KEYS.machines],
  });

/** The server does it to all of them, and goes on with that also once nobody looks. */
export const useChangeMany = () =>
  useChange((change: Machine.ChangeMany) => loft["machines.changeMany"](change), { reads: [KEYS.machines] });

export const useStopMany = () =>
  useChange(
    (environmentIds: ReadonlyArray<Environment.EnvironmentId>) => loft["machines.stopMany"]({ environmentIds }),
    { reads: [KEYS.machines] },
  );

export const useSaveTemplate = () =>
  useChange(
    ({ id, ...template }: Template.SaveTemplate & { readonly id?: Template.TemplateId | undefined }) =>
      id === undefined
        ? loft["machines.createTemplate"](template)
        : loft["machines.updateTemplate"]({ templateId: id, ...template }),
    { reads: [KEYS.machineTemplates] },
  );

export const useRemoveTemplate = () =>
  useChange((templateId: Template.TemplateId) => loft["machines.removeTemplate"]({ templateId }), {
    reads: [KEYS.machineTemplates],
  });
