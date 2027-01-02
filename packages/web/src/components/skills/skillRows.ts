import { SKILL, refOf } from "@loft/domain/Equipment";
import { folderOf, groupFrom } from "@loft/domain/Skill";
import type { Skill, SkillGroup } from "@loft/domain/Skill";
import * as Plural from "@loft/utils/Plural";
import { calledServer } from "@loft/client/connection/serverTitles";

/** A row of the page: what skills were taken from, or a skill, below the one that it is from. */
export type SkillRow =
  | { readonly _tag: "Source"; readonly group: SkillGroup; readonly skills: ReadonlyArray<Skill> }
  | { readonly _tag: "Skill"; readonly skill: Skill; readonly isWithin: boolean; readonly detail: string };

/** What settings call a row. Links lead to a skill by its name. */
export const spokenOf = (row: SkillRow): string =>
  row._tag === "Source" ? row.group.key : refOf(SKILL, row.skill.name);
export const nameOfRow = (row: SkillRow): string => (row._tag === "Source" ? row.group.name : row.skill.name);

/** Each source with its skills below it, and then those that were written here, uploaded or come with a plugin. */
export function skillRows(
  skills: ReadonlyArray<Skill>,
  /** Of one without a source to stand under. */
  describe: (skill: Skill) => string,
): ReadonlyArray<SkillRow> {
  const groups = Map.groupBy(skills, ({ source }) => groupFrom(source)?.key);
  const own = groups.get(undefined) ?? [];
  const ofSources = [...groups.values()].flatMap((those) => {
    const source = those[0]?.source;
    const group = source && groupFrom(source);
    if (group === undefined) {
      return [];
    }
    return [{ group: source?._tag === "Server" ? { ...group, name: calledServer(source.server) } : group, those }];
  });
  const rows: Array<SkillRow> = [];
  for (const { group, those } of ofSources.toSorted((one, other) => one.group.name.localeCompare(other.group.name))) {
    rows.push(
      { _tag: "Source", group, skills: those },
      ...those.map((skill): SkillRow => ({
        _tag: "Skill",
        skill,
        isWithin: true,
        detail: folderOf(skill.source) ?? "",
      })),
    );
  }
  return [
    ...rows,
    ...own.map((skill): SkillRow => ({ _tag: "Skill", skill, isWithin: false, detail: describe(skill) })),
  ];
}

/** The source of a skill, with all that is from there; none of one that is from nowhere else. */
export const sourceOf = (skills: ReadonlyArray<Skill>, skill: Skill) =>
  skillRows(skills, () => "")
    .filter((row) => row._tag === "Source")
    .find((row) => row.skills.includes(skill));

/** Where the skills of a source are from, and how many there are. */
export const describeGroup = ({ group: { at }, skills }: Extract<SkillRow, { readonly _tag: "Source" }>): string =>
  `${at} · ${Plural.count(skills.length, "skill")}`;
