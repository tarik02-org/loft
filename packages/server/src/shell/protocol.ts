import type { FileProblem } from "@loft/domain/WorkspaceFile";
import * as Schema from "effect/Schema";

import type { WorkspaceEntry } from "../files/WorkspaceFiles.ts";

// What a worker that runs a script and the server say to each other. The script could take its worker over, so the
// server checks all it hears; the worker is never told whose files it works with.

const path = Schema.String;

/** Something the script does with files, answered with `Answer`. */
export const FileRequest = Schema.Union([
  Schema.TaggedStruct("Stat", { path, follow: Schema.Boolean }),
  Schema.TaggedStruct("List", { path }),
  Schema.TaggedStruct("Read", { path }),
  Schema.TaggedStruct("Write", {
    path,
    bytes: Schema.Uint8Array,
    how: Schema.Literals(["replace", "append", "create"]),
    mode: Schema.optionalKey(Schema.Int),
  }),
  Schema.TaggedStruct("MakeFolder", { path, parents: Schema.Boolean, mode: Schema.optionalKey(Schema.Int) }),
  Schema.TaggedStruct("Remove", { path, recursive: Schema.Boolean, force: Schema.Boolean }),
  Schema.TaggedStruct("Move", { from: path, to: path }),
  Schema.TaggedStruct("Link", { target: Schema.String, path }),
  Schema.TaggedStruct("Change", {
    path,
    mode: Schema.optionalKey(Schema.Int),
    modifiedAt: Schema.optionalKey(Schema.Finite),
  }),
]);
export type FileRequest = typeof FileRequest.Type;

/** What each is answered with. */
interface Answers {
  readonly Stat: WorkspaceEntry;
  readonly List: ReadonlyArray<WorkspaceEntry>;
  readonly Read: Uint8Array;
  readonly Write: void;
  readonly MakeFolder: void;
  readonly Remove: void;
  readonly Move: void;
  readonly Link: void;
  readonly Change: void;
}
export type AnswerTo<Request extends Pick<FileRequest, "_tag">> = Answers[Request["_tag"]];

export const FromShell = Schema.Union([
  Schema.TaggedStruct("Ask", { id: Schema.Int, request: FileRequest }),
  Schema.TaggedStruct("Ended", { output: Schema.String, exitCode: Schema.Int }),
]);
export type FromShell = typeof FromShell.Type;

export type ToShell =
  | {
      readonly _tag: "Run";
      readonly command: string;
      readonly cwd: string;
      readonly home: string;
      readonly env: Readonly<Record<string, string>>;
    }
  | { readonly _tag: "Answer"; readonly id: number; readonly value: unknown }
  | { readonly _tag: "Refuse"; readonly id: number; readonly message: string; readonly code: FileProblem["code"] };
