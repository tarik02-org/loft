import * as Attachment from "@loft/domain/Attachment";
import { EnvironmentId } from "@loft/domain/Environment";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { FilePlace, FileUnreadable } from "@loft/domain/FilePlace";
import * as Project from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import { MAX_FILE_SIZE } from "@loft/domain/WorkspaceFile";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { Projects } from "../projects/Projects.ts";
import { Attachments } from "./Attachments.ts";
import { fileResponse } from "@loft/plugin/server/fileResponse";
import { mimeTypeOf } from "@loft/domain/mimeType";
import { versionOf } from "./fileThere.ts";
import { STORE_SAID, makeTus } from "./tus.ts";
import { PlaceFiles } from "./PlaceFiles.ts";
import { WorkspaceFiles } from "./WorkspaceFiles.ts";

const notStored = (error: BlobProblem) =>
  Effect.as(
    Effect.logWarning("Files cannot be stored or read", { error }),
    HttpServerResponse.text(STORE_SAID[error.reason._tag], { status: 503 }),
  );

/** Of files in environments. */
const thereProblems = {
  FileFailed: ({ message }: FileFailed) => Effect.succeed(HttpServerResponse.text(message, { status: 409 })),
  EnvironmentUnavailable: ({ message }: EnvironmentUnavailable) =>
    Effect.succeed(HttpServerResponse.text(message, { status: 503 })),
};

const UPLOADS = "/api/uploads";
/** Files for the messages that they are sent with later. */
const uploadRoutes = Layer.unwrap(
  Effect.map(makeTus(UPLOADS), (tus) => {
    const answer = HttpServerRequest.HttpServerRequest.pipe(
      Effect.flatMap(HttpServerRequest.toWeb),
      Effect.flatMap((request) => Effect.promise(() => tus.handleWeb(request))),
      Effect.map((response) => HttpServerResponse.fromWeb(response)),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 })),
    );
    // `HEAD` comes with `GET`, to which itself there is no answer.
    return Layer.mergeAll(
      HttpRouter.add("POST", UPLOADS, answer),
      HttpRouter.add("GET", `${UPLOADS}/:attachmentId`, answer),
      HttpRouter.add("PATCH", `${UPLOADS}/:attachmentId`, answer),
      HttpRouter.add("DELETE", `${UPLOADS}/:attachmentId`, answer),
    );
  }),
);

const downloadRoute = HttpRouter.add(
  "GET",
  "/api/attachments/:attachmentId",
  Effect.gen(function* () {
    const { attachmentId } = yield* HttpRouter.schemaPathParams(
      Schema.Struct({ attachmentId: Attachment.AttachmentId }),
    );
    const store = yield* Attachments;
    const kept = yield* store.get(attachmentId);
    const file = yield* store.open(attachmentId);
    // What a link leads to may be another file the next time.
    const cached = kept.link === null ? "private, max-age=31536000, immutable" : "no-store";
    return yield* fileResponse(kept, file, { cached, version: file.version });
  }).pipe(
    Effect.catchTags({
      BlobProblem: notStored,
      ...thereProblems,
      NotFound: () => Effect.succeed(HttpServerResponse.text("This file no longer exists", { status: 404 })),
      SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    }),
  ),
);

/** The file of a project that a request is about. */
const askedFile = Effect.gen(function* () {
  const { projectId } = yield* HttpRouter.schemaPathParams(Schema.Struct({ projectId: Project.ProjectId }));
  const { path } = yield* HttpServerRequest.schemaSearchParams(Schema.Struct({ path: Schema.NonEmptyString }));
  yield* (yield* Projects).get(projectId);
  return { projectId, path };
});

const fileProblems = {
  FileProblem: ({ message }: FileProblem) => Effect.succeed(HttpServerResponse.text(message, { status: 409 })),
  NotFound: () => Effect.succeed(HttpServerResponse.text("This file no longer exists", { status: 404 })),
  SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
};

/** The place in an environment that a request is about; none for the project's own files. */
const askedPlace = Effect.map(
  HttpServerRequest.schemaSearchParams(
    Schema.Struct({ repository: Schema.optionalKey(RepositoryId), environment: Schema.optionalKey(EnvironmentId) }),
  ),
  ({ repository, environment }): FilePlace | undefined =>
    repository !== undefined
      ? { _tag: "Repository", repositoryId: repository }
      : environment !== undefined
        ? { _tag: "Environment", environmentId: environment }
        : undefined,
);

const readFileRoute = HttpRouter.add(
  "GET",
  "/api/projects/:projectId/file",
  Effect.gen(function* () {
    const { projectId, path } = yield* askedFile;
    const place = yield* askedPlace;
    const name = PosixPath.name(path);
    const about = { name, mimeType: mimeTypeOf(name) };
    if (place === undefined) {
      const kept = yield* (yield* WorkspaceFiles).open(projectId, path);
      return yield* fileResponse(about, kept, { cached: "no-store" });
    }
    const file = yield* (yield* PlaceFiles).open(projectId, place, path);
    return yield* fileResponse(about, file, { cached: "no-store", version: versionOf(file) });
  }).pipe(
    Effect.catchTags({
      FileUnreadable: ({ message }: FileUnreadable) =>
        Effect.succeed(HttpServerResponse.text(message, { status: 409 })),
      ...thereProblems,
    }),
    Effect.catchTags(fileProblems),
  ),
);

const writeFileRoute = HttpRouter.add(
  "PUT",
  "/api/projects/:projectId/file",
  Effect.gen(function* () {
    const { projectId, path } = yield* askedFile;
    const files = yield* WorkspaceFiles;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const bytes = new Uint8Array(yield* request.arrayBuffer);
    yield* files.makeFolder(projectId, PosixPath.parent(path), { parents: true });
    yield* files.write(projectId, path, bytes);
    return HttpServerResponse.empty({ status: 204 });
  }).pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(MAX_FILE_SIZE)),
    Effect.catchTag("HttpServerError", () => Effect.succeed(HttpServerResponse.empty({ status: 413 }))),
    Effect.catchTags(fileProblems),
  ),
);

/** Bytes of attachments and of files of a project, up and down. */
export const fileRoutes = Layer.mergeAll(uploadRoutes, downloadRoute, readFileRoute, writeFileRoute);
