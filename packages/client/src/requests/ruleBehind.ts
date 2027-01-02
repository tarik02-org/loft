import { choosable } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { Line, Thing } from "@loft/domain/Permission";
import type { Policy } from "@loft/domain/Policy";
import type { LeaveAsk } from "@loft/domain/Request";
import * as Equal from "effect/Equal";

/** What has the person asked, as far as they can set it. */
export type RuleBehind =
  | { readonly _tag: "Level"; readonly level: Level }
  | { readonly _tag: "Policy"; readonly policy: Policy; readonly line: Line }
  /** Said of the tools of a server or a plugin where that is set up. */
  | { readonly _tag: "Tools"; readonly set: string }
  /** No rule at all: one for just these would be the first. */
  | { readonly _tag: "None"; readonly things: ReadonlyArray<Thing> };

interface Rules {
  readonly levels: ReadonlyArray<Level>;
  readonly policies: ReadonlyArray<Policy>;
  /** That of the thread that asks. */
  readonly level: Level;
}

/** Finds the rule of a request by what the request says of it. Where several ask, a rule is named before a default. */
export function ruleBehind(asked: LeaveAsk["asked"], { levels, policies, level: own }: Rules): RuleBehind | undefined {
  if (asked === undefined) {
    return undefined;
  }

  // What is asked each time, whatever is said, has no steps and may name a rule that only asks or allows.
  const isEachTime = asked.steps.length === 0;
  const asking = ({ lines }: Pick<Policy, "lines">) =>
    lines.find(
      ({ thing, word }) =>
        (word === "always" || (word === "ask" && !isEachTime)) && asked.lines.some((one) => Equal.equals(one, thing)),
    );

  for (const { kind, name } of asked.by) {
    if (kind === "level") {
      const level = choosable(levels).find((one) => one.name === name && asking(one) !== undefined);
      if (level !== undefined) {
        return { _tag: "Level", level };
      }
    } else if (kind === "policy") {
      const policy = policies.find((one) => one.name === name);
      const line = policy && asking(policy);
      if (policy !== undefined && line !== undefined) {
        return { _tag: "Policy", policy, line };
      }
    } else if (kind === "set") {
      return { _tag: "Tools", set: name };
    }
  }

  const [things = []] = asked.steps;
  const isDefault = asked.by.some(({ kind }) => kind === "basics" || kind === "usual");
  // The level is nearer than a rule of the project, which would change nothing then. It is not what asks if another's does.
  const chains = asked.because === undefined ? (asked.chains ?? []) : [];
  const isOfLevel = chains.flat().some((thing) => own.lines.some((line) => Equal.equals(line.thing, thing)));
  return isDefault && !isOfLevel && things.length > 0 ? { _tag: "None", things } : undefined;
}
