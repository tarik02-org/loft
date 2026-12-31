import { ask } from "@loft/database/Store";
import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Threads } from "@loft/plugin/server/Threads";
import { Told } from "@loft/plugin/server/Told";
import { Work } from "@loft/plugin/server/Work";
import { outside } from "@loft/plugin/server/outside";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Glance, Link } from "../Link.ts";
import { inStacks, isOver, itemKey } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { LinkStore } from "./LinkStore.ts";
import type { StoredLink } from "./LinkStore.ts";
import { makeMeaning } from "./meaning.ts";
import { isSeen, newsText, sinceLast, Standings } from "./since.ts";
import type { News } from "./since.ts";
import { Spoken } from "./Spoken.ts";

const FORGES = PluginId.make("coding");

const REVIEWED = {
  approved: "approved",
  changesRequested: "changes were asked for",
  required: "waits for a review",
} as const;

const stateOf = ({ state, status, head, checked, reviewed, hasConflicts, stack }: Glance): string =>
  [
    status?.name ?? state,
    ...(head === null ? [] : [`branch ${head}`]),
    ...(checked === null ? [] : [`checks ${checked}`]),
    ...(reviewed === null ? [] : [REVIEWED[reviewed]]),
    ...(hasConflicts ? ["has conflicts"] : []),
    ...(stack === undefined ? [] : [`${stack.position} of ${stack.size} in a stack`]),
  ].join(", ");

/** What a thread is about, a line for each; nothing for what no host has told of yet. */
function linkedText(links: ReadonlyArray<Pick<Link, "ref" | "glance">>): string | null {
  const inOrder = inStacks(links, ({ ref, glance }) => ({ ref, stack: glance?.stack }));
  const lines = inOrder.flatMap(({ ref, glance }) =>
    glance === null
      ? []
      : [
          `${ref.kind === "pull" ? "Pull request" : "Issue"} ${mentionHref({ plugin: FORGES, ...mentionOf(ref) })}: ${Excerpt.line(glance.title)} (${stateOf(glance)})`,
        ],
  );
  return lines.length === 0
    ? null
    : outside({
        what: "What this conversation is about, as its hosts told it last; `read_mention` reads one of the links",
        text: lines.join("\n"),
      });
}

const readKnown = Schema.decodeUnknownOption(Standings);

/**
 * Tells an agent which pull requests and issues its thread is about, once, and then what has changed of these, of those
 * that work is about which it has started, and of those that were spoken of in the thread. By what Loft knows already:
 * no host is asked for it.
 */
export const linked = Told.addMade(
  Effect.gen(function* () {
    const store = yield* LinkStore;
    const spoken = yield* Spoken;
    const threads = yield* Threads;
    const equipment = yield* Equipment;
    const work = yield* Work;
    const { naming } = yield* makeMeaning();

    /** Without the agents whose threads this one may not read: in another zone, or out of reach of who writes to it. */
    const readable = Effect.fnUntraced(function* (news: ReadonlyArray<News>, threadId: ThreadId) {
      const agents = news.flatMap(({ who }) => (who === undefined || who === "person" ? [] : [who]));
      const known = agents.length === 0 ? new Set(agents) : yield* (yield* work.reachOf({ threadId })).threads(agents);
      return news.map((one) =>
        one.who === undefined || one.who === "person" || known.has(one.who) ? one : { ref: one.ref, what: one.what },
      );
    });
    return [
      {
        id: "links",
        title: "Pull requests and issues",
        when: "changes",
        tellSince: Effect.fnUntraced(function* ({ known, isForgotten, isForOutside }) {
          const { threadId, projectId } = yield* Caller;
          // A person sees all of them, and an agent only those that it can read itself.
          const accounts = new Set((yield* equipment.here(projectId, threadId)).map(({ row }) => row));
          if (accounts.size === 0) {
            return null;
          }
          const [started, said] = yield* Effect.all([threads.startedBy(threadId), spoken.ofThread(threadId)]);
          const rows = (yield* ask(store.around(threadId, { started, spoken: said })))
            .filter(isSeen)
            .filter(({ ref }) => accounts.has(ref.accountId));
          const before = known === undefined ? undefined : Option.getOrUndefined(readKnown(known));
          const own = rows.filter((row) => row.threadId === threadId);
          // Whoever wrote from outside is not to learn of other work by it.
          const isLess = isForOutside && before !== undefined;
          const since = sinceLast(isLess ? own : rows, { threadId, started, before });
          const isNew = (row: StoredLink) =>
            before === undefined ||
            (isForgotten
              ? !isOver(row.glance?.state ?? "open")
              : row.by !== "agent" && before[itemKey(row.address, row.ref)] === undefined);
          const list = linkedText(own.filter(isNew));
          const words = since.news.length === 0 ? "" : newsText(yield* readable(since.news, threadId), yield* naming);
          return {
            text: [list ?? "", words].filter((text) => text !== "").join("\n\n"),
            known: isLess ? { ...before, ...since.known } : since.known,
          };
        }),
      },
    ];
  }),
);
