import { EnvironmentPicker } from "#/components/equipment/EnvironmentPicker.tsx";
import type { EnvironmentPickerProps } from "#/components/equipment/EnvironmentPicker.tsx";
import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";
import type { NamingHere } from "#/components/projects/ProjectPicker.tsx";
import { withUsual } from "@loft/client/choosing/environmentChoice";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useProjectsToPick } from "@loft/client/queries/lists";
import { useEquipmentLists } from "@loft/client/queries/together";
import { useShownZone } from "@loft/client/finding/shownZone";
import { ZonePicker } from "#/components/zones/ZonePicker.tsx";
import { onlyIn } from "@loft/domain/Zones";

interface EquipmentPickersProps extends EnvironmentPickerProps {
  /** Before there is a project: how a new one gets a name. */
  readonly naming?: Pick<NamingHere, "next"> | undefined;
}

/** The zone of a new project, what it is inside of, and the environments that threads work with, with the folder of each. */
export function EquipmentPickers(props: EquipmentPickersProps) {
  return (
    <>
      {props.projectId === undefined && props.naming !== undefined && <PlacePickers {...props} />}
      <EnvironmentPicker {...props} />
    </>
  );
}

/** In the project heading the name has a field of its own. */
export function PlacePickers(props: Pick<EquipmentPickersProps, "value" | "naming" | "zoneId" | "onChange">) {
  const lists = useEquipmentLists();
  const shown = useShownZone();
  const known = useProjectsToPick();
  const { value, naming, zoneId, onChange } = props;
  const { parentId, environmentIds, name } = value;
  return (
    <>
      {(naming !== undefined || parentId === null) && (
        <ZonePicker
          value={zoneId}
          onChange={(next) => {
            onChange({ ...value, zoneId: next });
          }}
        />
      )}
      <ProjectPicker
        side={naming === undefined ? "bottom" : "top"}
        none={naming === undefined ? "No other project" : "No project"}
        // One of another zone takes that along.
        projects={naming === undefined ? known : known.filter((one) => isShownIn(shown, onlyIn(one.zoneId)))}
        value={parentId}
        naming={
          naming && {
            ...naming,
            parentId,
            name,
            onName: (next) => {
              onChange({ ...value, name: next });
            },
            onClear: () => {
              onChange({ parentId, environmentIds });
            },
          }
        }
        onPick={(chosen) => {
          onChange({
            ...(naming === undefined ? value : {}),
            parentId: chosen,
            environmentIds: withUsual(lists, environmentIds, chosen),
          });
        }}
      />
    </>
  );
}
