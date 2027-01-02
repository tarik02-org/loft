import { calledServer } from "@loft/client/connection/serverTitles";
import { groupFrom } from "@loft/domain/Skill";
import type { Skill, SkillGroup, SkillSource } from "@loft/domain/Skill";

/** Skills that stand under one heading. */
export interface SkillsTogether {
  /** What it is folded by. */
  readonly key: string;
  readonly name: string;
  readonly kind: SkillSource["_tag"];
  /** What they were taken from; none of those that are from nowhere else. */
  readonly source: SkillGroup | undefined;
  readonly skills: ReadonlyArray<Skill>;
}

const byName = ({ name }: { readonly name: string }, other: { readonly name: string }) =>
  name.localeCompare(other.name);

/** One's own, then each source with what was taken from it, then those that come with plugins. */
export function skillGroups(skills: ReadonlyArray<Skill>): ReadonlyArray<SkillsTogether> {
  const sorted = skills.toSorted(byName);
  const fixed = (key: string, name: string, kind: "Own" | "BuiltIn"): ReadonlyArray<SkillsTogether> => {
    const those = sorted.filter(({ source }) => source._tag === kind);
    return those.length === 0 ? [] : [{ key, name, kind, source: undefined, skills: those }];
  };
  const taken = [...Map.groupBy(sorted, ({ source }) => groupFrom(source)?.key).values()].flatMap((those) => {
    const from = those[0]?.source;
    const group = from && groupFrom(from);
    if (from === undefined || group === undefined) {
      return [];
    }
    const name = from._tag === "Server" ? calledServer(from.server) : group.name;
    return [{ key: group.key, name, kind: from._tag, source: { ...group, name }, skills: those }];
  });
  return [
    ...fixed("skill/own", "Yours", "Own"),
    ...taken.toSorted(byName),
    ...fixed("skill/plugins", "From plugins", "BuiltIn"),
  ];
}

/** The source of a skill, with all that is from there; none of one that is from nowhere else. */
export const sourceOf = (skills: ReadonlyArray<Skill>, skill: Skill) =>
  skillGroups(skills).find((group) => group.source !== undefined && group.skills.includes(skill));
