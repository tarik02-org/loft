import { Rejected } from "@loft/domain/error";
import { sayingOf } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { chainOf, wordOf } from "@loft/domain/Permission";
import type { Saying } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import type { Sayings } from "@loft/domain/Policy";

const NEVER = new Rejected({
  reason: { _tag: "Invalid" },
  detail: "The person does not allow projects to be started there.",
});
const ASKS = new Rejected({
  reason: { _tag: "Invalid" },
  detail:
    "The person wants to be asked before a project is started there, which a program outside cannot do. Have the agent of a thread there start it, with `tell_thread`: it asks them.",
});

/**
 * Why a program outside may not start a project inside one. A question to the person belongs to a call of a thread, and
 * there is none here. So whatever a policy has asked is refused. That Loft or the level of the access asks by itself
 * refuses nothing, as with threads: whoever gave the access has allowed work there.
 */
export function projectRefusal(
  name: string,
  {
    policies,
    byHand,
    levels,
  }: {
    readonly policies: Sayings;
    readonly byHand: ReadonlyArray<Saying>;
    readonly levels: ReadonlyArray<Level>;
  },
): Rejected | undefined {
  const chain = chainOf({ kind: "project.start", target: name });
  const said = heardIn(chain, policies, { nearer: [byHand] });
  const ofLevels = levels.map((level) => wordOf(chain, [[sayingOf(level)]])?.word);
  const words = new Set([said?.word, ...ofLevels]);
  if (words.has("never")) {
    return NEVER;
  }
  const isAsked = said?.word === "ask" && said.by.kind === "policy" && !ofLevels.every((word) => word === "allow");
  return isAsked || words.has("always") ? ASKS : undefined;
}
