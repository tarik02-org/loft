import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Attachment, AttachmentId, AttachmentNow } from "./Attachment.ts";
import { EnvironmentId, EnvironmentUnavailable } from "./Environment.ts";
import { NotFound, Rejected } from "./error.ts";
import {
  EditedText,
  FileAddress,
  FileEntry,
  FileMovedOn,
  FilePlace,
  FileUnreadable,
  Folder,
  FoundFiles,
  NamedFile,
} from "./FilePlace.ts";
import { ProjectId } from "./Project.ts";
import { FileProblem, WorkspaceFile } from "./WorkspaceFile.ts";

const unread = Schema.Union([NotFound, FileUnreadable, EnvironmentUnavailable]);
/** `path` is from the place's folder, which is the empty one. */
const there = { projectId: ProjectId, place: FilePlace, path: Schema.String };

/**
 * A project's own files, those that it works on in environments, and attachments. Their bytes go over plain HTTP,
 * `/api/projects/:projectId/file?path=`, with `repository` or `environment` for those of environments, and
 * `/api/attachments/:attachmentId`.
 */
export class FileRpcs extends RpcGroup.make(
  Rpc.make("list", { payload: { projectId: ProjectId }, success: Schema.Array(WorkspaceFile), error: NotFound }),
  /** A folder goes with all that is in it. */
  Rpc.make("remove", {
    payload: { projectId: ProjectId, path: Schema.String },
    error: Schema.Union([NotFound, FileProblem]),
  }),
  /** What is in a folder of an environment, which is not woken for it. */
  Rpc.make("folder", { payload: there, success: Folder, error: unread }),
  /** Nothing when it is not there. */
  Rpc.make("stat", { payload: there, success: Schema.NullOr(FileEntry), error: unread }),
  /** Writes what a person has made of a text, unless somebody else has changed the file since they began. */
  Rpc.make("save", {
    payload: { projectId: ProjectId, ...FileAddress.fields, ...EditedText.fields },
    error: Schema.Union([NotFound, FileUnreadable, EnvironmentUnavailable, FileProblem, FileMovedOn]),
  }),
  /** The file that somebody has named; nothing when the project has none, or several that it could be. */
  Rpc.make("named", {
    payload: { projectId: ProjectId, ...NamedFile.fields },
    success: Schema.NullOr(FileAddress),
    error: NotFound,
  }),
  /** Files by their names and paths, but for those that git leaves out. */
  Rpc.make("find", {
    payload: { projectId: ProjectId, place: FilePlace, query: Schema.NonEmptyString },
    success: FoundFiles,
    error: unread,
  }),
  /** Whether attachments can be opened now, which wakes nothing. It leaves out those that there are not. */
  Rpc.make("states", { payload: { ids: Schema.Array(AttachmentId) }, success: Schema.Array(AttachmentNow) }),
  /**
   * Has a file of somebody's own computer that agents have there stay where it is, for a message that is still to be sent.
   * Nothing if it is to be uploaded, as it is small enough to be copied. `NotGiven` if it could stay, and agents do not
   * have it there. The computer may not have said yet what was `isGiven` just now, so that is waited for.
   */
  Rpc.make("link", {
    payload: {
      environmentId: EnvironmentId,
      path: Schema.NonEmptyString,
      size: Schema.Finite,
      isGiven: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.NullOr(Schema.Union([Attachment, Schema.Literal("NotGiven")])),
    error: NotFound,
  }),
  /** Makes a copy of what a link leads to, and wakes its environment for that. Answers once it is here. */
  Rpc.make("keep", { payload: { attachmentId: AttachmentId }, error: Schema.Union([NotFound, Rejected]) }),
  /**
   * The same files once more, for another message that is still to be sent: each belongs to the project of the one that
   * it was sent with. In the order that they were asked for. Those that are never sent go by themselves.
   */
  Rpc.make("again", {
    payload: { attachmentIds: Schema.Array(AttachmentId) },
    success: Schema.Array(Attachment),
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** How many attachments are links to each environment, for those that have any. */
  Rpc.make("linked", {
    success: Schema.Array(Schema.Struct({ environmentId: EnvironmentId, count: Schema.Int })),
  }),
).prefix("files.") {}
