import { mentionHref } from "@loft/domain/Mention";
import type { Project } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { Projects } from "../../src/projects/Projects.ts";
import { Threads } from "../../src/threads/Threads.ts";

// What tests of the server look at and make again and again, whatever they are about.

/** All that was said in a thread, or what came after a position. */
export const itemsOf = (id: Thread.ThreadId, after = 0) =>
  Effect.flatMap(Threads, ({ itemsAfter }) => itemsAfter(id, after));

/** As agents name a thread to tools. */
export const linkTo = (id: Thread.ThreadId): string => mentionHref({ kind: "thread", id });

/** A project at the top, unless it is said where, and in the usual zone with `null`. */
export const projectIn = Effect.fnUntraced(function* (
  zoneId: ZoneId | null,
  { name = "project", parentId = null, settings = {} }: Partial<Pick<Project, "name" | "parentId" | "settings">> = {},
) {
  return yield* (yield* Projects).make({ parentId, ...(zoneId === null ? {} : { zoneId }), name, settings });
});
