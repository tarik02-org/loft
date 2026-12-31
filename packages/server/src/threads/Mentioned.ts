import type { Attachment } from "@loft/domain/Attachment";
import type { Citation } from "@loft/domain/Citation";
import type { LineComment, NewLineComment } from "@loft/domain/LineComment";
import type { ProjectId } from "@loft/domain/Project";
import type { MessageTicket, Thread, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Projects } from "../projects/Projects.ts";
import type { MeantFolder } from "./Threads.ts";

/** What messages speak of. */
export class Mentioned extends Context.Service<
  Mentioned,
  {
    /**
     * What a message names is brought in by it, for its thread. What is gone is only a word in it. Of what is quoted already only the
     * words come: that brings nothing in, and may be of another zone.
     */
    readonly bring: (
      thread: Pick<Thread, "id" | "projectId">,
      text: string,
      quoted?: ReadonlyArray<Citation>,
    ) => ReturnType<Projects["Service"]["bring"]>;
    /**
     * Brings in the environments that folders and files of a message are in, and has its project work in the folders. Files
     * that the server has bring nothing. What was dropped from a computer that agents have it of by that alone is the
     * thread's until that is settled by the person, and is answered.
     */
    readonly places: (
      thread: Pick<Thread, "id" | "projectId">,
      places: {
        readonly folders: ReadonlyArray<MeantFolder>;
        readonly files: ReadonlyArray<Pick<Attachment, "id">>;
      },
    ) => Effect.Effect<ReadonlyArray<MessageTicket>, Effect.Error<ReturnType<Projects["Service"]["bring"]>>>;
    /** What a message quotes beside that, each place once. Of what is gone there is only what the message says itself. */
    readonly citations: (
      id: ThreadId,
      text: string,
      quoted?: ReadonlyArray<Citation>,
    ) => Effect.Effect<ReadonlyArray<Citation>>;
    /** Comments on lines, with where those are, which nobody could tell once the environment is gone. */
    readonly lineComments: (
      id: ProjectId,
      comments: ReadonlyArray<NewLineComment>,
    ) => Effect.Effect<ReadonlyArray<LineComment>>;
  }
>()("@loft/server/threads/Mentioned") {}
