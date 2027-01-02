import type { LevelProps } from "@loft/plugin/kit/Level";
import { badgeVariants } from "@loft/ui/badge";
import { Tip } from "@loft/ui/Tip";

import { useEquipmentLists } from "@loft/client/queries/together";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { equipmentAt, LEVEL_HINTS, LEVELS, levelsOf } from "@loft/client/equipment/equipment";
import { ALL_ZONES } from "@loft/domain/Zones";

/** How usual something is where nothing narrower speaks of it. It leads to where that is changed. */
export function EquipmentLevel({ isAlone = false, ...of }: LevelProps & { readonly isAlone?: boolean }) {
  const lists = useEquipmentLists();
  const openSettings = useOpenSettings();
  const ofGroup = (key: string) => levelsOf(lists, { ref: key, usual: null, zones: ALL_ZONES }).usual;
  const instance = "group" in of ? undefined : equipmentAt(lists.equipment, of.page, of.row);
  const ref = "group" in of ? of.group : instance?.ref;
  if (ref === undefined) {
    return null;
  }
  const usual = instance === undefined ? ofGroup(ref) : levelsOf(lists, instance).usual;
  // The row of the group has said it, if that is beside it.
  if (!isAlone && instance?.group !== undefined && usual === ofGroup(instance.group.key)) {
    return null;
  }
  return (
    <Tip says={`${LEVEL_HINTS[usual]}. Change it`}>
      <button
        type="button"
        aria-label={`For agents: ${LEVELS[usual]}`}
        className={badgeVariants({ variant: "secondary" })}
        onClick={() => {
          openSettings("general", ref);
        }}
      >
        {LEVELS[usual]}
      </button>
    </Tip>
  );
}
