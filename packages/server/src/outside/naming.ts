import { mentionsIn, parseMentionHref } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { threadNamed } from "../agent/tellThread.ts";
import type { Outsider } from "../auth/Auth.ts";
import { Outside } from "./Outside.ts";

/** How a program outside names threads and projects, which are there for it only if it reaches them. */

export const gone = Tool.failed("There is no such thread, or you do not reach it.");
export const noProject = Tool.failed("There is no such project, or you do not reach it.");

export const THREAD_LINK = Schema.String.annotate({ description: "Its link, `loft:thread/…`" });

/** By its link, or by what another tool answered with the link in it. */
export const idIn = (name: string): Thread.ThreadId | undefined => {
  const [mention] = mentionsIn(name);
  return mention?.plugin === undefined && mention?.kind === "thread"
    ? Thread.ThreadId.make(mention.id)
    : threadNamed(name);
};

/** The project that somebody names by its link. */
export const projectNamed = (link: string): ProjectId | undefined => {
  const target = parseMentionHref(link.trim()) ?? mentionsIn(link)[0];
  return target?.plugin === undefined && target?.kind === "project" ? ProjectId.make(target.id) : undefined;
};

/** Finds threads for one of them. */
export const makeFinding = Effect.fn("makeFinding")(function* () {
  const outside = yield* Outside;

  return (who: Outsider) => {
    const found = (id: Thread.ThreadId) => Effect.map(Effect.option(outside.thread(who, id)), Option.getOrUndefined);
    return {
      found,
      named: Effect.fnUntraced(function* (name: string) {
        const id = idIn(name);
        return (id === undefined ? undefined : yield* found(id)) ?? (yield* gone);
      }),
      titleFor: (id: Thread.ThreadId) => Effect.map(found(id), (thread) => thread?.title),
    };
  };
});
