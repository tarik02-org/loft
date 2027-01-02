import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { Threads } from "../threads/Threads.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { boundaryOf, renderMessage } from "../history/render/message.ts";

const isId = Schema.is(Schema.String.check(Schema.isUUID()));

export const makeReadInbox = Effect.fn("makeReadInbox")(function* () {
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const threads = yield* Threads;
  const attachments = yield* Attachments;

  return Effect.fnUntraced(function* (id: ThreadId, messageId: string) {
    const position = isId(messageId) ? yield* ask(inbox.deliveredPosition(id, messageId)) : undefined;
    const [item] = position === undefined ? [] : yield* history.itemsAt(yield* history.branch(id), [position]);
    const message = item?.content;
    if (!(message?._tag === "Report" || (message?._tag === "User" && message.from === "agent"))) {
      return yield* Tool.failed("There is no such message from another agent in this thread.");
    }
    if ((message.attachments ?? []).length === 0) {
      return renderMessage(message, { boundary: boundaryOf(messageId), paths: new Map() });
    }
    const thread = yield* Effect.catchTag(threads.meta(id), "NotFound", () => Tool.failed("There is no such thread."));
    const paths = pathsOf(yield* attachments.list(thread.projectId));
    return renderMessage(message, { boundary: boundaryOf(messageId), paths });
  });
});
