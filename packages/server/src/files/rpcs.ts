import { FileRpcs } from "@loft/domain/FileRpcs";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import { Attachments, UNREADABLE, unreadable } from "./Attachments.ts";
import { editedBytes } from "./editedBytes.ts";
import { makeLinkInPlace } from "./linkInPlace.ts";
import { PlaceFiles } from "./PlaceFiles.ts";
import { WorkspaceFiles } from "./WorkspaceFiles.ts";

export const fileRpcs = FileRpcs.toLayer(
  Effect.gen(function* () {
    const projects = yield* Projects;
    const files = yield* WorkspaceFiles;
    const places = yield* PlaceFiles;
    const attachments = yield* Attachments;
    const catalog = yield* Catalog;
    const machines = yield* Machines;
    const linkInPlace = yield* makeLinkInPlace;
    return FileRpcs.of({
      "files.list": ({ projectId }) =>
        Effect.map(Effect.andThen(projects.get(projectId), files.all(projectId)), (all) =>
          all.map(({ path, kind, size, modifiedAt }) => ({ path, kind, size, modifiedAt })),
        ),
      "files.remove": ({ projectId, path }) =>
        Effect.andThen(projects.get(projectId), files.remove(projectId, path, { recursive: true, force: false })),
      "files.folder": ({ projectId, place, path }) => places.folder(projectId, place, path),
      "files.stat": ({ projectId, place, path }) => places.stat(projectId, place, path),
      "files.save": Effect.fnUntraced(function* ({ projectId, place, path, before, text }) {
        const edited = { before, text };
        if (place !== null) {
          return yield* places.save(projectId, place, path, edited);
        }
        yield* projects.get(projectId);
        const now = yield* files
          .read(projectId, path)
          .pipe(
            Effect.catchTag("FileProblem", (problem) =>
              problem.code === "ENOENT" ? Effect.undefined : Effect.fail(problem),
            ),
          );
        const bytes = yield* editedBytes(now, edited);
        if (bytes !== undefined) {
          yield* files.write(projectId, path, bytes);
        }
        return undefined;
      }),
      "files.named": ({ projectId, ...file }) => places.named(projectId, file),
      "files.find": ({ projectId, place, query }) => places.find(projectId, place, query),
      "files.states": ({ ids }) => attachments.now(ids),
      "files.again": ({ attachmentIds }) =>
        Effect.forEach(attachmentIds, (id) =>
          attachments.again(id).pipe(Effect.catchTag(UNREADABLE, unreadable("A file could not be read: "))),
        ),
      "files.link": linkInPlace,
      "files.linked": () => attachments.linked,
      "files.keep": Effect.fnUntraced(
        function* ({ attachmentId }) {
          const { link } = yield* attachments.get(attachmentId);
          if (link !== null && link.environmentId !== null) {
            // It stays awake until all of the file is here.
            yield* machines.use(yield* catalog.environment(link.environmentId));
          }
          yield* attachments.keep(attachmentId);
        },
        Effect.scoped,
        Effect.catchTag(UNREADABLE, unreadable("")),
      ),
    });
  }),
);
