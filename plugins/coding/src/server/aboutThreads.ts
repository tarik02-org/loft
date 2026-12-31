import { ask } from "@loft/database/Store";
import { inLine } from "@loft/domain/setOff";
import { AboutThreads } from "@loft/plugin/server/AboutThreads";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Checked } from "../contract/Forge.ts";
import { isOver } from "../contract/Forge.ts";
import type { Glance } from "../Link.ts";
import { LinkStore } from "./LinkStore.ts";
import type { StoredLink } from "./LinkStore.ts";
import { makeMeaning } from "./meaning.ts";

const MOST = 3;

const CHECKED: Readonly<Record<Checked, string>> = {
  passing: "checks passed",
  failing: "checks failed",
  pending: "checks running",
};

const isOpen = ({ glance }: StoredLink) => glance === null || !isOver(glance.state);

const standing = ({ state, checked, hasConflicts }: Glance): string =>
  [
    state,
    ...(isOver(state)
      ? []
      : [...(checked === null ? [] : [CHECKED[checked]]), ...(hasConflicts ? ["has conflicts"] : [])]),
  ].join(", ");

/** `Pull request acme/web#360 "Fix login": draft, checks passed (4m ago).` */
export function pullLine(
  { glance, lookedAt, problem }: Pick<StoredLink, "glance" | "lookedAt" | "problem">,
  name: string,
  now: number,
): string {
  if (glance === null) {
    return `Pull request ${name}.`;
  }
  const age =
    problem !== null
      ? " (as it was before its host stopped answering)"
      : lookedAt === null
        ? ""
        : ` (${Elapsed.ago(lookedAt, now)})`;
  return `Pull request ${name} ${inLine(glance.title)}: ${standing(glance)}${age}.`;
}

/** The pull requests of a thread, or of the one that a subagent works for, as they were seen last. */
export const aboutThreads = AboutThreads.addMade(
  Effect.gen(function* () {
    const store = yield* LinkStore;
    const { naming } = yield* makeMeaning();
    return {
      of: Effect.fnUntraced(function* ({ id, parent }) {
        const pulls = (yield* ask(store.list({ threadId: parent?.threadId ?? id }))).filter(
          ({ ref }) => ref.kind === "pull",
        );
        if (pulls.length === 0) {
          return [];
        }
        const nameOf = yield* naming;
        const now = yield* Clock.currentTimeMillis;
        return [...pulls.filter(isOpen), ...pulls.filter((one) => !isOpen(one)).toReversed()]
          .slice(0, MOST)
          .map((one) => pullLine(one, nameOf(one.ref), now));
      }),
    };
  }),
);
