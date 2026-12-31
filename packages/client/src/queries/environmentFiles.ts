import type { QueryClient } from "@tanstack/react-query";
import { answerOf } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import type {
  EditedText,
  FileAddress,
  FileEntry,
  FilePlace,
  Folder,
  FoundFiles,
  NamedFile,
} from "@loft/domain/FilePlace";
import type * as Project from "@loft/domain/Project";
import { ask } from "@loft/plugin/host/ask";
import { useSteadyMutation } from "@loft/plugin/client/change";
import * as UrlPath from "@loft/utils/UrlPath";
import { keepPreviousData, skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { answersOf } from "#/queries/answers.ts";
import { textKey, workspaceFilesQuery, workspaceFileUrl } from "#/queries/files.ts";

const placeFileUrl = (projectId: Project.ProjectId, place: FilePlace, path: string): string => {
  const file = UrlPath.raw(UrlPath.make`/api/projects/${projectId}/file?path=${path}`);
  return place._tag === "Repository"
    ? UrlPath.make`${file}&repository=${place.repositoryId}`
    : UrlPath.make`${file}&environment=${place.environmentId}`;
};
/** Where the content of a file is, whichever place it is in. */
export const fileUrl = (projectId: Project.ProjectId, { place, path }: FileAddress): string =>
  place === null ? workspaceFileUrl(projectId, path) : placeFileUrl(projectId, place, path);

/** A folder that somebody has unfolded. */
interface FolderRead {
  readonly place: FilePlace;
  readonly path: string;
  /** Whether it is heard of what comes and goes there, see `useChangesIn`. If not, it is read again and again. */
  readonly isTold: boolean;
}

const folderQuery = (projectId: Project.ProjectId, { place, path, isTold }: FolderRead, shown: boolean) => ({
  queryKey: [...KEYS.folder, projectId, place, path],
  queryFn: () => ask(loft["files.folder"]({ projectId, place, path })),
  enabled: shown,
  refetchInterval: isTold ? (false as const) : 15_000,
  retry: false,
});

/** What is in these folders of environments, read there while somebody looks. */
export const useFolders = (projectId: Project.ProjectId, folders: ReadonlyArray<FolderRead>, shown: boolean) =>
  useQueries({
    queries: folders.map((folder) => folderQuery(projectId, folder, shown)),
    combine: answersOf<Folder>,
  });

export const useReadFoldersAgain = (projectId: Project.ProjectId) => {
  const cache = useQueryClient();
  return useCallback(
    (place?: FilePlace) => {
      void cache.invalidateQueries({ queryKey: [...KEYS.folder, projectId, ...(place === undefined ? [] : [place])] });
    },
    [cache, projectId],
  );
};

const statKey = (projectId: Project.ProjectId, { place, path }: FileAddress) => [
  ...KEYS.fileStat,
  projectId,
  place,
  path,
];

/** What a path names in an environment, followed while somebody looks; `null` once it is gone. */
export const useFileStat = (projectId: Project.ProjectId, place: FilePlace | null, path: string, shown: boolean) =>
  useQuery({
    queryKey: statKey(projectId, { place, path }),
    queryFn: place === null ? skipToken : () => ask(loft["files.stat"]({ projectId, place, path })),
    enabled: shown,
    refetchInterval: 4000,
    retry: false,
  });

/** The file that a text names; nothing if the project has none. It may be there later. */
export const namedFile = (projectId: Project.ProjectId, file: NamedFile) =>
  queryClient.fetchQuery({
    queryKey: [...KEYS.namedFile, projectId, file],
    queryFn: () => ask(loft["files.named"]({ projectId, ...file })),
    staleTime: 20_000,
    retry: false,
  });

/** Files by their names, asked of each place by itself: one that is slow holds up no other. */
export const useFoundFiles = (
  projectId: Project.ProjectId,
  places: ReadonlyArray<FilePlace>,
  query: string,
  shown = true,
) =>
  useQueries({
    queries: places.map((place) => ({
      queryKey: [...KEYS.foundFiles, projectId, place, query],
      queryFn: () => ask(loft["files.find"]({ projectId, place, query })),
      enabled: shown && query !== "",
      refetchInterval: (asked: { readonly state: { readonly data?: FoundFiles | undefined } }) =>
        asked.state.data?.isWhole === false ? 400 : false,
      staleTime: 5000,
      gcTime: 30_000,
      retry: false,
      placeholderData: keepPreviousData,
    })),
    combine: answersOf<FoundFiles>,
  });

/** Reads anew when a file was changed last, for all who show that too. */
const modifiedNow = (cache: QueryClient, projectId: Project.ProjectId, address: FileAddress) => {
  const { place, path } = address;
  return place === null
    ? cache
        .fetchQuery({ ...workspaceFilesQuery(projectId), staleTime: 0 })
        .then((files) => files.find((file) => file.path === path)?.modifiedAt)
    : cache
        .fetchQuery({
          queryKey: statKey(projectId, address),
          queryFn: (): Promise<FileEntry | null> => ask(loft["files.stat"]({ projectId, place, path })),
          staleTime: 0,
        })
        .then((now) => now?.modifiedAt);
};

const written = Effect.fnUntraced(function* (
  cache: QueryClient,
  projectId: Project.ProjectId,
  address: FileAddress,
  { before, text }: EditedText,
) {
  const { place, path } = address;
  yield* loft["files.save"]({ projectId, place, path, before, text });
  const modifiedAt = yield* answerOf(() => modifiedNow(cache, projectId, address));
  if (modifiedAt !== undefined) {
    // Not read again: it is known, and until it came the old text would be back for a moment.
    cache.setQueryData(textKey(fileUrl(projectId, address), modifiedAt), text);
  }
});

/** Writes the text of a file. Once that is over, what is shown of the file is what was written. */
export function useSaveFile(projectId: Project.ProjectId, address: FileAddress) {
  const cache = useQueryClient();
  return useSteadyMutation({
    // One after another, or the second would begin with what the first is about to write.
    scope: { id: `save ${fileUrl(projectId, address)}` },
    mutationFn: (edited: EditedText) => ask(written(cache, projectId, address, edited)),
    // There may be another one by now, which is why it was not written.
    onError: () => cache.invalidateQueries({ queryKey: statKey(projectId, address) }),
  });
}
