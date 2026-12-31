import { AttachmentId, MAX_SIZE } from "@loft/domain/Attachment";
import type { Attachment, AttachmentNow } from "@loft/domain/Attachment";
import type * as Environment from "@loft/domain/Environment";
import { mimeTypeOf } from "@loft/domain/mimeType";
import type * as Project from "@loft/domain/Project";
import { orAway } from "@loft/plugin/client/ask";
import { ask } from "@loft/plugin/host/ask";
import * as FileSize from "@loft/utils/FileSize";
import * as PlainText from "@loft/utils/PlainText";
import * as UrlPath from "@loft/utils/UrlPath";
import { queryOptions, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import { bytesAt, firstByteAt } from "#/connection/bytes.ts";
import { run } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import type { PickedFile } from "#/connection/place.ts";
import { loft } from "#/connection/rpc.ts";
import { upload, UploadFailed, uploadInPieces } from "#/connection/uploading.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** The same files for another message. */
export const filesAgain = (attachmentIds: ReadonlyArray<AttachmentId>) =>
  orAway(loft["files.again"]({ attachmentIds }));

const sendAttachment = (
  file: PickedFile,
  onProgress: (sent: number) => void,
): Effect.Effect<Attachment, UploadFailed> =>
  file.size > MAX_SIZE
    ? Effect.fail(new UploadFailed({ message: `Larger than ${FileSize.say(MAX_SIZE)}` }))
    : Effect.map(uploadInPieces("/api/uploads", file, onProgress), (id) => ({
        id: AttachmentId.make(id),
        name: file.name,
        mimeType: mimeTypeOf(file.name),
        size: file.size,
      }));

/** Keeps a file for the message it is sent with: on the server, or where it is if that may be. */
export const uploadAttachment = (
  file: PickedFile,
  onProgress: (sent: number) => void,
): Effect.Effect<Attachment, UploadFailed> =>
  Effect.gen(function* () {
    const { at, give, size } = file;
    if (at === undefined) {
      return yield* sendAttachment(file, onProgress);
    }
    const link = (path: string, isGiven: boolean) =>
      Effect.orElseSucceed(
        Effect.tryPromise(() => ask(loft["files.link"]({ ...at, path, size, isGiven }))),
        () => null,
      );
    const linked = yield* link(at.path, false);
    if (linked !== "NotGiven") {
      return linked ?? (yield* sendAttachment(file, onProgress));
    }
    const path = give === undefined ? undefined : yield* give;
    const given = path === undefined ? null : yield* link(path, true);
    return given === null || given === "NotGiven" ? yield* sendAttachment(file, onProgress) : given;
  });

export const attachmentUrl = (id: AttachmentId): string => UrlPath.make`/api/attachments/${id}`;

const FILE_STATE_LASTS = 5 * 60_000;

/** What there is of these files now. It wakes no environment. */
export function useFilesNow(files: ReadonlyArray<Attachment>): ReadonlyMap<AttachmentId, AttachmentNow> {
  const ids = files.map(({ id }) => id);
  const { data = [] } = useQuery({
    queryKey: [...KEYS.fileStates, ids],
    queryFn: () => ask(loft["files.states"]({ ids })),
    enabled: ids.length > 0,
    staleTime: FILE_STATE_LASTS,
  });
  return new Map(data.map((now) => [now.id, now]));
}

/** The same of one, asked anew: it may have been sent only a moment ago. */
export const fileNow = (id: AttachmentId) => Effect.map(loft["files.states"]({ ids: [id] }), ([now]) => now);

export const useKeepFile = () =>
  useChange((attachmentId: AttachmentId) => loft["files.keep"]({ attachmentId }), {
    reads: [KEYS.fileStates, KEYS.fileLinks],
  });

/** How many files in conversations are links to an environment, once somebody wants to know; nothing until it is known. */
export function useLinksTo(environmentId: Environment.EnvironmentId | undefined): number | undefined {
  const { data } = useQuery({
    queryKey: KEYS.fileLinks,
    queryFn: () => ask(loft["files.linked"]()),
    enabled: environmentId !== undefined,
  });
  return data === undefined ? undefined : (data.find((one) => one.environmentId === environmentId)?.count ?? 0);
}

/** Why a file cannot be had, as who has it says; nothing if it can. A browser tells nobody why a download failed. */
export const troubleOf = (url: string): Effect.Effect<string | undefined> =>
  firstByteAt(url).pipe(
    Effect.flatMap(
      HttpClientResponse.matchStatus({
        "2xx": () => Effect.undefined,
        404: () => Effect.succeed("This file no longer exists"),
        // An empty file has no first byte.
        416: () => Effect.undefined,
        orElse: ({ text }) => Effect.map(text, (said) => said || "This file can't be read right now"),
      }),
    ),
    Effect.orElseSucceed(() => "Loft's server isn't responding"),
  );

/** All of a file, wherever the server has it. */
export const fileAt = (url: string) =>
  bytesAt(url).pipe(
    Effect.flatMap(({ arrayBuffer }) => arrayBuffer),
    Effect.map((bytes) => new Uint8Array(bytes)),
  );

const filesKey = (projectId: Project.ProjectId) => [...KEYS.files, projectId] as const;

export const workspaceFilesQuery = (projectId: Project.ProjectId) =>
  queryOptions({ ...toldBy(filesKey(projectId)), queryFn: () => ask(loft["files.list"]({ projectId })) });

export const useWorkspaceFiles = (projectId: Project.ProjectId, shown: boolean) =>
  useQuery({ ...workspaceFilesQuery(projectId), enabled: shown });

export const workspaceFileUrl = (projectId: Project.ProjectId, path: string): string =>
  UrlPath.make`/api/projects/${projectId}/file?path=${path}`;

/** The server says why, in words for the person. */
class NotRead extends Schema.TaggedError<NotRead>()("NotRead", { message: Schema.String }) {}

const readText = (url: string): Promise<string | null> =>
  run(
    Effect.flatMap(
      bytesAt(url),
      HttpClientResponse.matchStatus({
        "2xx": ({ arrayBuffer }) => Effect.map(arrayBuffer, (bytes) => PlainText.of(bytes) ?? null),
        orElse: ({ text }) =>
          Effect.flatMap(text, (said) => Effect.fail(new NotRead({ message: said || "Couldn't load the file" }))),
      }),
    ),
  );

export const textKey = (url: string, version: number) => [...KEYS.file, url, version];

export const textQuery = (url: string, version: number, enabled: boolean) =>
  queryOptions({
    queryKey: textKey(url, version),
    queryFn: () => readText(url),
    enabled,
    staleTime: Infinity,
    // The text there was, until the new one is here.
    placeholderData: keptFor(url),
  });

/** The text at an address, or `null` for a file that is not text. A new `version` reads it again. */
export const useText = (url: string, version: number, enabled: boolean) => useQuery(textQuery(url, version, enabled));

export const useUploadFiles = (projectId: Project.ProjectId) =>
  useChange(
    ({ folder, files }: { readonly folder: string; readonly files: ReadonlyArray<PickedFile> }) =>
      // The server writes a project's files one after another.
      Effect.forEach(
        files,
        (file) =>
          upload({
            method: "PUT",
            path: workspaceFileUrl(projectId, `${folder}/${file.name}`),
            body: file,
            name: file.name,
          }),
        { discard: true },
      ),
    { reads: [KEYS.files] },
  );

export const useRemoveFile = (projectId: Project.ProjectId) =>
  useChange((path: string) => loft["files.remove"]({ projectId, path }), { reads: [KEYS.files] });
