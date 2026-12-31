import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Told } from "@loft/plugin/server/Told";
import { outside } from "@loft/plugin/server/outside";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";

import type { Glance, Link } from "../Link.ts";
import { inStacks } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { Links } from "./Links.ts";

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

/** Tells an agent which pull requests and issues its thread is about, and again when one is in another state. */
export const linked = Told.addMade(
  Effect.gen(function* () {
    const links = yield* Links;
    const equipment = yield* Equipment;
    return [
      {
        id: "links",
        title: "Pull requests and issues of this conversation",
        when: "message",
        text: Effect.gen(function* () {
          const { threadId, projectId } = yield* Caller;
          // A person sees all of them, and an agent only those that it can read itself.
          const accounts = new Set((yield* equipment.here(projectId, threadId)).map(({ row }) => row));
          return linkedText((yield* links.ofThread(threadId)).filter(({ ref }) => accounts.has(ref.accountId)));
        }),
      },
    ];
  }),
);
