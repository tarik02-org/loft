import type { FileAddress } from "@loft/domain/FilePlace";
import { fileId, parseFileId } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { clientOf, followed } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { useChanging } from "@loft/plugin/client/change";
import { useFork } from "@loft/plugin/client/effects";
import { makePluginContext } from "@loft/plugin/client/shared";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";

import type { Craft, Sight } from "../Craft.ts";
import { CraftRpcs, SENT_AGAIN } from "../CraftRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";

export const makeCrafts = Effect.fn("makeCrafts")(function* () {
  const client = yield* clientOf(CraftRpcs, SENT_AGAIN);

  return {
    client,
    /** The versions that somebody went to, by the names of the files. All others are followed. */
    chosen: createStore<ReadonlyMap<string, number>>(() => new Map()),
    /** The pages that tabs show now, by the names of the files. */
    shown: createStore<ReadonlyMap<string, string>>(() => new Map()),
  };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeCrafts>>>()("crafts/Client") {}
export const { within, useShared } = makePluginContext<Client["Service"]>();

/** Those of a project, the one that was shown last first; nothing until they are known. */
export function useCrafts(projectId: ProjectId): ReadonlyArray<Craft> | undefined {
  const { client } = useShared();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.crafts, "list", projectId],
    queryFn: asking(() => client.list({ projectId })),
    staleTime: Infinity,
  }).data;
}

/** The one of a file; nothing if no agent has shown it. */
export const useCraft = (projectId: ProjectId, file: FileAddress): Craft | undefined => {
  const id = fileId(projectId, file);
  return useCrafts(projectId)?.find((craft) => fileId(projectId, craft.file) === id);
};

/** What there is to see of a file, followed while somebody looks. */
export function useSight(projectId: ProjectId, file: FileAddress, isShown: boolean): Sight | undefined {
  const { client } = useShared();
  const [sight, setSight] = useState<Sight>();
  // The address is another object each time that the tab is drawn.
  const id = fileId(projectId, file);
  useFork(() => {
    const of = parseFileId(id);
    if (!isShown || of === undefined) {
      return undefined;
    }
    const { projectId: at, ...address } = of;
    return followed(client.follow({ projectId: at, file: address }), setSight);
  }, [client, id, isShown]);
  return sight;
}

/** One version, which never changes. */
export function useVersion(projectId: ProjectId, file: FileAddress, version: number | undefined) {
  const { client } = useShared();
  return useQuery({
    // Not told of with the list, as all of it stays as it is.
    queryKey: [PLUGIN, "page", fileId(projectId, file), version],
    queryFn: version === undefined ? skipToken : asking(() => client.page({ projectId, file, version })),
    staleTime: Infinity,
    gcTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** Which version somebody went to; nothing while the newest one is followed. */
export function useChosen(projectId: ProjectId, file: FileAddress) {
  const { chosen } = useShared();
  const id = fileId(projectId, file);
  return {
    version: useStore(chosen, (all) => all.get(id)),
    choose: (version: number | "newest") => {
      chosen.setState((all) => {
        const next = new Map(all);
        if (version === "newest") {
          next.delete(id);
        } else {
          next.set(id, version);
        }
        return next;
      }, true);
    },
  };
}

/** Says which page the tab of a file shows, for as long as it does; nothing while it is on its way. */
export function useShowing(projectId: ProjectId, file: FileAddress, page: string | undefined): void {
  const { shown } = useShared();
  const id = fileId(projectId, file);
  useEffect(() => {
    if (page === undefined) {
      return undefined;
    }
    shown.setState((all) => new Map([...all, [id, page]]), true);
    return () => {
      shown.setState((all) => new Map([...all].filter(([other]) => other !== id)), true);
    };
  }, [shown, id, page]);
}

/**
 * Hands over the page that somebody sees, to take it along. It does so at once where the tab has it: Safari lets a page save
 * and print only right after a press. For a tab that nobody has looked at yet it is asked for.
 */
export function useSeenPage(projectId: ProjectId, file: FileAddress) {
  const { client, chosen, shown } = useShared();
  const id = fileId(projectId, file);
  const { mutate } = useChanging(() => client.page({ projectId, file, version: chosen.getState().get(id) ?? null }));
  return (take: (page: string) => void) => {
    const here = shown.getState().get(id);
    if (here === undefined) {
      mutate(undefined, { failed: "Couldn't export the page", onSuccess: take });
    } else {
      take(here);
    }
  };
}
