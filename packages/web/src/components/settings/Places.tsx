import type { Zone } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import * as Plural from "@loft/utils/Plural";
import { Things } from "@loft/ui/Things";
import { State } from "@loft/ui/notes";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { FolderKanbanIcon, PencilIcon, ShieldIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironments, useProjects, useZones } from "@loft/client/queries/lists";
import { useNameZone, useRemoveZone, useUsualZone } from "@loft/client/queries/zones";
import type { OwnPage } from "#/components/frame/page.ts";
import { thingsOf } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { saidIn } from "@loft/client/settings/saidIn";

// The zones there are. What each says is on the pages of the settings, once it is chosen there.

const nameField = (name?: string) => <Field label="Name" name="name" required defaultValue={name} placeholder="Work" />;

/** What one does here with a zone: gives it a name, and goes to its settings. */
function useNaming() {
  const openSettings = useOpenSettings();
  const { mutateAsync: save } = useNameZone();
  const use = useUsualZone();
  const [renamed, setRenamed] = useState<Zone>();
  const open = ({ id }: Zone) => {
    openSettings("general", undefined, id);
  };
  return {
    ways: {
      error: use.error,
      onOpen: open,
      entries: (one: Zone) => [
        {
          label: "Rename…",
          icon: PencilIcon,
          onSelect: () => {
            setRenamed(one);
          },
        },
        !one.isUsual && {
          label: "Use for new projects",
          icon: FolderKanbanIcon,
          onSelect: () => {
            use.mutate(one.id, { failed: SHOWN_HERE });
          },
        },
      ],
      dialog: (_one: Zone | undefined, onClose: () => void) => (
        <FormDialog
          title="New zone"
          onClose={onClose}
          onSubmit={(form) => save({ id: undefined, name: text(form, "name") }).then(open)}
        >
          {nameField()}
        </FormDialog>
      ),
    },
    renaming: (
      <DialogPresence>
        {renamed === undefined ? undefined : (
          <FormDialog
            title={`Rename ${renamed.name}`}
            onClose={() => {
              setRenamed(undefined);
            }}
            onSubmit={(form) => save({ id: renamed.id, name: text(form, "name") })}
          >
            {nameField(renamed.name)}
          </FormDialog>
        )}
      </DialogPresence>
    ),
  };
}

function Zones() {
  const zones = useZones();
  const projects = useProjects();
  const environments = useEnvironments();
  const remove = useRemoveZone();
  const naming = useNaming();
  return (
    <>
      <Things
        id={null}
        title="Zones"
        description="Keep things apart: each thread can only reach what is in its zone."
        learnMore="Most people need only one."
        empty=""
        things={zones}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={({ id }) =>
          [
            Plural.count(projects.filter(({ zoneId }) => zoneId === id).length, "project"),
            Plural.count(environments.filter((one) => isIn(one.zones, id)).length, "environment"),
          ].join(" · ")
        }
        state={({ isUsual }) => zones.length > 1 && isUsual && <State tone="good">New projects</State>}
        saysOf={({ settings }) => saidIn(settings)}
        warning={() => "A zone with projects, memories or chats can't be deleted. Everything else just leaves it."}
        {...naming.ways}
        isLasting={({ isUsual }) => isUsual}
        onRemove={({ id }) => remove.mutateAsync(id)}
      />
      {naming.renaming}
    </>
  );
}

export const zonesPage: OwnPage = {
  name: "zones",
  title: "Zones",
  icon: ShieldIcon,
  words: "boundary separate isolation access",
  Things: thingsOf(useZones, (zones) => zones.map(({ id, name }) => ({ key: id, title: name }))),
  body: Zones,
};
