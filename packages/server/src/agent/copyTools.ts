import * as Tool from "@loft/engine/Tool";
import { MAX_SIZE } from "@loft/domain/Attachment";
import { COPY_UP_TO_MB } from "@loft/domain/FileSettings";
import type * as Thread from "@loft/domain/Thread";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Plural from "@loft/utils/Plural";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { Attachments } from "../files/Attachments.ts";
import { isCopied } from "../files/isCopied.ts";
import { mimeTypeOf } from "@loft/domain/mimeType";
import { makeBeginOnce } from "./sending.ts";
import type { Place } from "./Places.ts";

/** Of a file, on whatever system it is. */
export const baseName = (path: string) =>
  path
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .at(-1) ?? path;

const linked = (name: string, environment: string) =>
  `Linked ${name}. It is read from ${environment} when the person opens it, so leave it there`;

const AT_ONCE = 8;

const End = Schema.Struct({
  at: Schema.String,
  path: Schema.NonEmptyString,
});

/** Tools that take a file from one place to another, or to the person. */
export const makeFileTools = Effect.fn("makeFileTools")(function* (options: {
  readonly thread: Pick<Thread.Thread, "id" | "projectId">;
  readonly place: (at: string | undefined) => Effect.Effect<Place, Tool.ToolFailure>;
}) {
  const beginOnce = yield* makeBeginOnce(options.thread.id);
  const store = yield* Attachments;
  const catalog = yield* Catalog;
  return [
    Tool.own({
      name: "copy",
      description:
        "Copy a file, or a folder with all that is in it, between `workspace` and environments. Files that are there are replaced, and others stay; symbolic links are left out. Pack more than 1000 files with `tar`.",
      input: Schema.Struct({
        from: End,
        to: End.annotate({
          description: "A path that ends with `/` is the folder to put it in",
        }),
      }),
      resumable: true,
      leavable: true,
      run: Effect.fnUntraced(function* ({ from, to }, { callId }) {
        const [source, destination] = yield* Effect.all([options.place(from.at), options.place(to.at)]);
        const path = to.path.endsWith("/") ? `${to.path}${baseName(from.path)}` : to.path;
        const { isFolder, files, links } = yield* source.filesAt(from.path);
        if (files.length === 0) {
          return yield* Tool.failed(`There are no files in ${from.path}`);
        }
        if (isFolder && files.reduce((sum, { size }) => sum + size, 0) > MAX_SIZE) {
          return yield* Tool.failed(
            `${from.path} is larger than ${MAX_SIZE / 1024 ** 3} GB. Pack it with \`tar\` first.`,
          );
        }
        const beforeWrite = yield* Effect.cached(beginOnce(callId));
        yield* Effect.forEach(
          files,
          (file) =>
            Effect.scoped(
              Effect.flatMap(source.openFile(PosixPath.join(from.path, file.path), MAX_SIZE), (opened) =>
                destination.writeFile(PosixPath.join(path, file.path), opened, beforeWrite),
              ),
            ),
          { concurrency: AT_ONCE, discard: true },
        );
        yield* destination.makeExecutable(
          files.flatMap((file) => (file.isExecutable ? [PosixPath.join(path, file.path)] : [])),
        );
        const what = isFolder ? `${Plural.count(files.length, "file")} ` : "";
        const without = links === 0 ? "" : `, without ${Plural.count(links, "symbolic link")}`;
        return `Copied ${what}to ${path} on ${destination.name}${without}`;
      }),
    }),
    Tool.own({
      name: "save_attachment",
      resumable: true,
      description:
        "Show the person a file in the conversation, to look at or download: an image, or a result they asked for. Do not link to it.",
      input: Schema.Struct({
        at: Schema.optionalKey(Schema.String),
        path: Schema.NonEmptyString,
        name: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "The file's own without it" })),
      }),
      run: Effect.fnUntraced(function* ({ at, path, name = baseName(path) }, { callId }) {
        const { id: threadId, projectId } = options.thread;
        const [saved] = yield* store.savedBy(threadId, callId);
        if (saved !== undefined) {
          const { link } = yield* Effect.catchTag(store.get(saved.id), "NotFound", Tool.toFailure);
          return link === null ? `Saved ${saved.name}` : linked(saved.name, link.environment);
        }
        const place = yield* options.place(at);
        const file = yield* place.openFile(path, Number.MAX_SAFE_INTEGER);
        const shown = { name, mimeType: mimeTypeOf(name) };
        const upTo = ((yield* catalog.settings).files?.copyUpToMb ?? COPY_UP_TO_MB) * 1024 * 1024;
        if (file.at !== undefined && !isCopied({ ...shown, size: file.size }, place.copies, upTo)) {
          yield* store.link({ ...shown, size: file.size, ...file.at }, projectId, { threadId, callId });
          return linked(name, place.name);
        }
        yield* store
          .add({ ...shown, content: ByteSource.content(file) }, projectId, { threadId, callId })
          .pipe(
            Effect.catchTag(["BlobProblem", "FileTooLarge"], ({ message }) =>
              Effect.fail(Tool.failed(`${name} was not saved: ${message}`)),
            ),
          );
        return `Saved ${name}`;
      }, Effect.scoped),
    }),
  ];
});
