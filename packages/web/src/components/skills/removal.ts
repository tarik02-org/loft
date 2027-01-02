import { saidOf } from "@loft/client/equipment/equipment";
import type { useEquipmentLists } from "@loft/client/queries/together";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { SkillGroup, SkillName } from "@loft/domain/Skill";

/** What is lost with skills: of a source all that are from it, with what settings say of the source itself. */
export function removalWarning(
  lists: ReturnType<typeof useEquipmentLists>,
  names: ReadonlyArray<SkillName>,
  source?: SkillGroup,
): string {
  const spoken = [
    ...(source === undefined ? [] : [{ name: source.name, ref: source.key }]),
    ...names.map((name) => ({ name, ref: refOf(SKILL, name) })),
  ].flatMap(({ name, ref }) => {
    const words = saidOf(lists, ref);
    return words.length === 0 ? [] : [`${name} ${words.join(", ")}`];
  });
  return [
    source === undefined ? "Agents can no longer use it." : `Agents can no longer use these: ${names.join(", ")}.`,
    ...(spoken.length === 0 ? [] : [`These settings are deleted: ${spoken.join("; ")}.`]),
  ].join(" ");
}
