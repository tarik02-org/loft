import { strictest } from "@loft/domain/Permission";
import type { Thing, Word } from "@loft/domain/Permission";
import type { Policy, SavePolicy } from "@loft/domain/Policy";
import type { PolicySaved } from "@loft/domain/projectRules";
import * as FreeName from "@loft/utils/FreeName";
import * as Equal from "effect/Equal";

// What policies say everywhere, for who says it beside a thing and not in the list of policies.

const isEverywhere = ({ holds }: Policy) => holds.some(({ _tag }) => _tag === "Everywhere");
const isOneOf = (things: ReadonlyArray<Thing>) => (thing: Thing) => things.some((one) => Equal.equals(one, thing));

/** What holds everywhere for these things, which are said together. Nothing where no line speaks of them. */
export const wordEverywhere = (policies: ReadonlyArray<Policy>, things: ReadonlyArray<Thing>): Word | undefined =>
  strictest(
    policies
      .filter(isEverywhere)
      .flatMap(({ lines }) => lines)
      .filter(({ thing }) => isOneOf(things)(thing)),
  )?.word;

/** What is said of some things from now on; `undefined` for nothing more. */
export interface SaidOfThings {
  readonly things: ReadonlyArray<Thing>;
  readonly word: Word | undefined;
}

/**
 * The policies that are other ones once this is said everywhere. Lines stay in the policy that has them; new ones go into
 * the one of that name, which is made if there is none and goes with its last line.
 */
export function sayingEverywhere(
  policies: ReadonlyArray<Policy>,
  name: string,
  said: ReadonlyArray<SaidOfThings>,
): ReadonlyArray<PolicySaved> {
  const before = policies.filter(isEverywhere);
  const own = before.find((policy) => policy.name === name);
  let all: ReadonlyArray<{ readonly policy: Policy | undefined; readonly lines: SavePolicy["lines"] }> = [
    ...before.map((policy) => ({ policy, lines: policy.lines })),
    ...(own === undefined ? [{ policy: undefined, lines: [] }] : []),
  ];
  for (const { things, word } of said) {
    for (const thing of things) {
      const isMeant = (line: SavePolicy["lines"][number]) => Equal.equals(line.thing, thing);
      const has = all.find(({ lines }) => lines.some(isMeant)) ?? all.find(({ policy }) => policy === own);
      all = all.map((one) => {
        if (one !== has || word === undefined) {
          return { ...one, lines: one.lines.filter((line) => !isMeant(line)) };
        }
        const line = { thing, word };
        return {
          ...one,
          lines: one.lines.some(isMeant)
            ? one.lines.map((other) => (isMeant(other) ? line : other))
            : [...one.lines, line],
        };
      });
    }
  }
  return all.flatMap(({ policy, lines }): ReadonlyArray<PolicySaved> => {
    if (policy === undefined) {
      const taken = new Set(policies.map((one) => one.name));
      return lines.length === 0
        ? []
        : [{ policy, wanted: { name: FreeName.among(taken, name), lines, holds: [{ _tag: "Everywhere" }] } }];
    }
    return Equal.equals(lines, policy.lines)
      ? []
      : [
          {
            policy,
            wanted:
              policy === own && lines.length === 0 ? undefined : { name: policy.name, lines, holds: policy.holds },
          },
        ];
  });
}
