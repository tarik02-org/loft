import { parseFragmentId, parseMessagePlace } from "@loft/domain/Reference";
import type { Fragment, Reference } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { References } from "../references/References.ts";
import { textsOf } from "../references/texts.ts";
import { AROUND, saidText, wholeText } from "./mentionTexts.ts";
import { makeThreadStanding } from "./threadStanding.ts";

/** What somebody may see of conversations: an agent, or a program outside. */
export interface View<E> {
  readonly thread: (id: Thread.ThreadId) => Effect.Effect<Thread.Thread, E>;
  /** Items of a thread that it may see, without what is not for it. */
  readonly items: (items: ReadonlyArray<Thread.Item>, of: Thread.ThreadId) => Effect.Effect<ReadonlyArray<Thread.Item>>;
  /** Whether it is told the words at a place of such a thread. */
  readonly isTold: (place: Fragment) => Effect.Effect<boolean>;
  /** Whether it is told all of a thread, and not only what was said there. */
  readonly isToldAll: Effect.Effect<boolean>;
  readonly way: (way: NonNullable<Reference["way"]>) => Effect.Effect<NonNullable<Reference["way"]>>;
  /** Also for what is there and not for it. */
  readonly gone: E;
}

/** Reads what a link to a conversation points to, as far as somebody may see it. */
export const makeConversationReader = Effect.fn("makeConversationReader")(function* () {
  const { readingOf } = (yield* PluginRegistry).kinds;
  const references = yield* References;
  const history = yield* History;
  const standingOf = yield* makeThreadStanding();
  return <E>(view: View<E>) => ({
    thread: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      const thread = yield* view.thread(id);
      const items = yield* view.items(yield* history.itemsAfter(thread.id, 0), thread.id);
      return wholeText(thread, yield* standingOf(thread, items, yield* view.isToldAll), items, readingOf);
    }),
    /** A message or words in one, with what was said around them. */
    message: Effect.fnUntraced(function* (id: string) {
      const readFragment = Effect.fnUntraced(function* (fragment: Fragment) {
        const thread = yield* view.thread(fragment.threadId);
        if (!(yield* view.isTold(fragment))) {
          return yield* Effect.fail(view.gone);
        }
        const { reference } = yield* Effect.catchTag(
          references.read(fragment, (items) => view.items(items, thread.id)),
          "NotFound",
          () => Effect.fail(view.gone),
        );
        const around = yield* history.itemsAround(thread.id, reference.position, AROUND, { anyVersion: true });
        const way = yield* view.way(reference.way ?? []);
        return saidText(thread, { ...reference, way }, yield* view.items(around, thread.id), readingOf);
      });

      const fragment = parseFragmentId(id);
      if (fragment !== undefined) {
        return yield* readFragment(fragment);
      }

      const place = parseMessagePlace(id);
      if (place === undefined) {
        return yield* Effect.fail(view.gone);
      }

      const thread = yield* view.thread(place.threadId);
      const found = yield* history.itemAt(thread.id, place.position);
      const [item] = found === undefined ? [] : yield* view.items([found.item], thread.id);
      if (item === undefined) {
        return yield* Effect.fail(view.gone);
      }

      const hasFiles =
        item.content._tag === "User" || item.content._tag === "ToolResult" || item.content._tag === "Outcome";
      const texts = textsOf(item);
      const chosen =
        place.path !== undefined
          ? texts.find(({ path }) => path === place.path)
          : (texts.find(({ path, text }) => path === "/text" && (text !== "" || hasFiles)) ??
            texts.find(({ path, text }) => text !== "" && /^\/(?:summary$|happenings\/)/.test(path)) ??
            texts.find(({ text }) => text !== ""));
      if (chosen === undefined) {
        return yield* Effect.fail(view.gone);
      }

      return yield* readFragment({
        threadId: thread.id,
        position: place.position,
        path: chosen.path,
        start: 0,
        end: chosen.text.length,
      });
    }),
  });
});
