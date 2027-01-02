import { ask } from "@loft/database/Store";
import {
  escaped,
  mentionHref,
  mentionsIn,
  renderMention,
  replaceMentions,
  withPlainMentions,
} from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { mentionedId, OWNER } from "@loft/domain/mentionTags";
import { calledOf } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import { Caller } from "@loft/plugin/server/Caller";
import { People } from "@loft/plugin/server/People";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Tie } from "./store/ties.ts";

// Whom a reply calls. An agent names people in two ways, and both are links here: those that the person has given it, and
// its own tags, which `mentionTags.ts` has made links of.

/** A text with only these links in it and those of tags, and all others as words. */
export const withOnly = (text: string, given: ReadonlyArray<string>): string => {
  const kept = new Set(given.flatMap(mentionsIn).map(mentionHref));
  return replaceMentions(text, (mention, link) =>
    mentionedId(mention) !== undefined || kept.has(mentionHref(mention)) ? link : withPlainMentions(link),
  );
};

/** Where a text goes: a place of its thread, or the channel above it. */
interface Goes {
  readonly tie: Tie;
  readonly place: string;
}

/** Whom an agent means by the ID in a tag. */
export interface Meant {
  readonly name: string;
  /** Only of somebody who has written where the text goes. Nobody else is called there. */
  readonly known: Known | undefined;
}

/** Finds out whom an agent means by a tag, and holds the border: only who has written in a place is called there. */
export const makeMeaning = Effect.fn("makeMeaning")(function* () {
  const store = yield* ChatStore;

  return Effect.fnUntraced(function* ({ id: connectionId, who }: ChatConnection, { tie, place }: Goes, id: string) {
    const owner = id === OWNER ? yield* ask(store.owners.of(connectionId)) : undefined;
    const userId = owner?.userId ?? id;
    const known = yield* who(userId).pipe(
      Effect.map((person) => person.known),
      Effect.tapError((error) => Effect.logDebug("A service did not say whom an agent calls", { error })),
      Effect.orElseSucceed(() => undefined),
    );
    const hasWritten = yield* ask(store.marks.hasWritten(connectionId, [tie.place, place], userId));
    const meant: Meant = {
      name: known === undefined ? (owner?.name ?? id) : calledOf(known),
      known: hasWritten ? known : undefined,
    };
    return meant;
  });
});

export interface Calling {
  /** With all of its links as the service names people, or as words. */
  readonly text: string;
  /** Who hears of it. */
  readonly users: ReadonlyArray<string>;
}

/** Finds out how a service writes whom a text names there. */
export const makeCalling = Effect.fn("makeCalling")(function* () {
  const people = yield* People;
  const threads = yield* Threads;
  const meaning = yield* makeMeaning();

  const byTag = Effect.fnUntraced(function* (connection: ChatConnection, goes: Goes, id: string) {
    const { name, known } = yield* meaning(connection, goes, id);
    const text = known === undefined ? undefined : connection.mention(known);
    return known === undefined || text === undefined ? { text: escaped(name), users: [] } : { text, users: [known.id] };
  });
  const byLink = Effect.fnUntraced(
    function* ({ people: there }: ChatConnection, { tie: { threadId } }: Goes, mention: Mention) {
      if (there === undefined) {
        return undefined;
      }
      const { projectId } = yield* threads.get(threadId);
      const text = yield* people
        .written(renderMention(mention), there.at)
        .pipe(Effect.provideService(Caller, { threadId, projectId, isSubagent: false }));
      const users = there.calledIn(text);
      return users.length === 0 ? undefined : { text, users };
    },
    // It gets there all the same.
    Effect.catchTag("NotFound", () => Effect.undefined),
  );

  return Effect.fnUntraced(function* (connection: ChatConnection, goes: Goes, text: string) {
    const instead = new Map<string, Calling>();
    for (const mention of mentionsIn(text)) {
      const href = mentionHref(mention);
      const id = mentionedId(mention);
      const calling = instead.has(href)
        ? undefined
        : yield* id === undefined ? byLink(connection, goes, mention) : byTag(connection, goes, id);
      if (calling !== undefined) {
        instead.set(href, calling);
      }
    }
    const calling: Calling = {
      // Whoever is not known there is called by their name, as any other link is.
      text: replaceMentions(
        text,
        (mention, link) => instead.get(mentionHref(mention))?.text ?? withPlainMentions(link),
      ),
      users: [...instead.values()].flatMap(({ users }) => users),
    };
    return calling;
  });
});
