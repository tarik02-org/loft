import { throughOutages } from "@loft/database/statements";
import type { CallId } from "@loft/domain/CallId";
import { ownCall } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import { outputOf } from "@loft/engine/Tool";
import type { Image, Tool } from "@loft/engine/Tool";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { fitted } from "../environments/fileTools.ts";
import type { Images } from "../environments/fileTools.ts";
import { Attachments } from "../files/Attachments.ts";
import { extensionOf, mimeTypeOf } from "@loft/domain/mimeType";

/** What it is called among the files of its project: as the file that it was read from, or as the tool that made it. */
const nameOf = (tool: string, input: unknown, mimeType: string): string => {
  const read = ownCall(tool, input);
  const name = read?.tool === "read" ? PosixPath.name(read.given.path) : (tool.split("__").at(-1) ?? tool);
  return mimeTypeOf(name) === mimeType ? name : `${name.replace(/\.[^.]*$/, "")}${extensionOf(mimeType)}`;
};

/**
 * Keeps the images that calls show to the agent, so that the person sees them in the opened row. A script is given none
 * of them, and the person sees those of its calls all the same.
 */
export const makeSeeing = Effect.fn("makeSeeing")(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  images: Images,
) {
  const attachments = yield* Attachments;
  const keep = Effect.fnUntraced(function* (tool: string, input: unknown, callId: CallId, shown: ReadonlyArray<Image>) {
    const kept = yield* Effect.forEach(shown, (image) => fitted(images, image));
    yield* attachments.see(
      kept.flat().map(({ mimeType, bytes }) => ({ name: nameOf(tool, input, mimeType), mimeType, bytes })),
      projectId,
      { threadId, callId },
    );
  });
  return (tool: Tool): Tool => ({
    ...tool,
    run: (input, call) =>
      Effect.tap(tool.run(input, call), (said) => {
        const shown = (outputOf(said).images ?? []).filter(({ isInText }) => isInText !== true);
        return shown.length === 0
          ? Effect.void
          : throughOutages(keep(tool.name, input, call.callId, shown)).pipe(
              // The agent has its answer all the same.
              Effect.catchTag(["BlobProblem", "FileTooLarge"], (problem) =>
                Effect.logWarning(`An image of ${tool.name} was not kept: ${problem.message}`),
              ),
            );
      }),
  });
});
