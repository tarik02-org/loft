import { equipmentAt, levelsOf } from "@loft/client/equipment/equipment";
import type { useEquipmentLists } from "@loft/client/queries/together";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Skill } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";

type Lists = ReturnType<typeof useEquipmentLists>;

/** A skill as equipment, also before it is among that. */
export const leveledOf = ({ equipment }: Lists, { name, zones = ALL_ZONES }: Skill) =>
  equipmentAt(equipment, "skills", name) ?? { ref: refOf(SKILL, name), usual: null, zones };

export const levelsIn = (lists: Lists, skill: Skill) => levelsOf(lists, leveledOf(lists, skill));
