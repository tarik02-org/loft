import { FileAddress } from "@loft/domain/FilePlace";
import { ProjectId } from "@loft/domain/Project";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Craft, Sight } from "./Craft.ts";

const one = { projectId: ProjectId, file: FileAddress };

export class NoPage extends Schema.TaggedError<NoPage>()("NoPage", { message: Schema.String }) {}

/** What the app asks. */
export class CraftRpcs extends RpcGroup.make(
  /** Those of a project, the one that was shown last first. */
  Rpc.make("list", { payload: { projectId: ProjectId }, success: Schema.Array(Craft) }),
  /** What a file looks like now, and again each time that it, or something beside it that it needs, has changed. */
  Rpc.make("follow", { payload: one, success: Sight, stream: true }),
  /** One version, or without it the file as it is now. */
  Rpc.make("page", { payload: { ...one, version: Schema.NullOr(Schema.Int) }, success: Schema.String, error: NoPage }),
) {}

/** What it means to send one a second time. */
export const SENT_AGAIN = { list: "read", follow: "stream", page: "read" } as const satisfies Record<string, SentAgain>;
