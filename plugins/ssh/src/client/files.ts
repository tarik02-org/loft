import { FileMovedOn } from "@loft/domain/FilePlace";
import type { EditedText, Folder } from "@loft/domain/FilePlace";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import * as UrlPath from "@loft/utils/UrlPath";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import * as Schema from "effect/Schema";

import { HostUntrusted } from "../Host.ts";
import type { HostId } from "../Host.ts";
import { FILE, UPLOADS } from "../HostFile.ts";
import { PLUGIN } from "../topics.ts";
import { useClient } from "./hosts.ts";

// Nobody tells of changes on a host: what is there is asked for as somebody looks, and again when they want that.

// Where the plugin's half in the server answers for bytes: `requestsOf` there.
export const fileUrl = (id: HostId, path: string): string =>
  UrlPath.make`/api/plugins/${PLUGIN}/at/${FILE}?id=${id}&path=${path}`;
export const uploadPath = (id: HostId, path: string, replaces: boolean): string =>
  `${UrlPath.make`/api/plugins/${PLUGIN}/at/${UPLOADS}?id=${id}&path=${path}`}${replaces ? "&replaces=yes" : ""}`;

const isUntrusted = Schema.is(HostUntrusted);
/** The host that nobody has trusted yet, if that is why something was not done. */
export const untrustedIn = (error: unknown): string | undefined => (isUntrusted(error) ? error.host : undefined);
export const isMovedOn = Schema.is(FileMovedOn);

const keyOf = (id: HostId, what: "home" | "folder" | "file") => [PLUGIN, "there", id, what];

export function useHome(id: HostId, shown: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: keyOf(id, "home"),
    queryFn: asking(() => client.home({ id })),
    enabled: shown,
    staleTime: Infinity,
    retry: false,
  });
}

const asStates = (all: ReadonlyArray<UseQueryResult<Folder>>) =>
  all.map(({ data, error }) => ({ folder: data, error: error?.message }));
/** What is in these folders of a host. */
export function useFolders(id: HostId, paths: ReadonlyArray<string>, shown: boolean) {
  const client = useClient();
  return useQueries({
    queries: paths.map((path) => ({
      queryKey: [...keyOf(id, "folder"), path],
      queryFn: asking(() => client.folder({ id, path })),
      enabled: shown,
      retry: false,
    })),
    combine: asStates,
  });
}
export function useReadAgain(id: HostId) {
  const cache = useQueryClient();
  return () => {
    void cache.invalidateQueries({ queryKey: [PLUGIN, "there", id] });
  };
}
export function useHostFile(id: HostId, path: string, shown: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: [...keyOf(id, "file"), path],
    queryFn: asking(() => client.file({ id, path })),
    enabled: shown,
    retry: false,
  });
}
export function useSaveText(id: HostId, path: string) {
  const client = useClient();
  return usePluginChange([PLUGIN, "there", id], (text: EditedText) => client.saveText({ id, path, ...text }));
}
export function useMakeFolder(id: HostId) {
  const client = useClient();
  return usePluginChange(keyOf(id, "folder"), (path: string) => client.makeFolder({ id, path }));
}
export function useRename(id: HostId) {
  const client = useClient();
  return usePluginChange([PLUGIN, "there", id], (from: { readonly path: string; readonly to: string }) =>
    client.rename({ id, ...from }),
  );
}
export function useRemoveFile(id: HostId) {
  const client = useClient();
  return usePluginChange([PLUGIN, "there", id], (path: string) => client.removeFile({ id, path }));
}
