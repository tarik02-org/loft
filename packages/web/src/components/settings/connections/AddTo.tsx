import type { Connectable } from "@loft/plugin/web/Connections";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { KnownService } from "#/components/settings/connections/KnownConnections.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { useIsBack, wayOf } from "#/components/settings/connections/wayOf.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";

/** What somebody chose to connect. */
export interface Chosen {
  readonly service: Service;
  readonly which: string;
}

interface AddingProps {
  readonly chosen: Chosen | undefined;
  readonly onClose: () => void;
}

/** The form of what somebody chose to connect. */
export const Adding = ({ chosen, onClose }: AddingProps) => (
  <DialogPresence>
    {chosen === undefined ? undefined : (
      <PluginDialog plugin={chosen.service.plugin} onClose={onClose}>
        <chosen.service.Add which={chosen.which} onClose={onClose} />
      </PluginDialog>
    )}
  </DialogPresence>
);

export const offersOf = (known: ReadonlyArray<KnownService>) =>
  known.flatMap(({ service, offered }) => offered.map((one: Connectable) => ({ service, ...one })));

interface AddToProps {
  readonly services: ReadonlyArray<Service>;
  /** Whether the page itself has the choices while nothing is connected. */
  readonly hasChoices?: boolean;
  readonly label?: string;
}

/** Connects one more of what a page is of. */
export function AddTo({ services, hasChoices = false, label = "Add…" }: AddToProps) {
  const [chosen, setChosen] = useState<Chosen>();
  const isBack = useIsBack();
  const words = (
    <>
      <PlusIcon />
      {label}
    </>
  );
  return (
    <>
      <KnownConnections services={services} isLookedAt={false}>
        {(known) => {
          const offered = offersOf(known);
          const [only, ...others] = offered;
          if (only === undefined || (hasChoices && ["Waiting", "Choices"].includes(wayOf(known, isBack)._tag))) {
            return null;
          }
          return others.length === 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setChosen({ service: only.service, which: only.key });
              }}
            >
              {words}
            </Button>
          ) : (
            <MenuButton
              entries={offered.map(({ service, key, title, icon }) => ({
                label: title,
                icon,
                onSelect: () => {
                  setChosen({ service, which: key });
                },
              }))}
              render={<Button size="xs" variant="outline" />}
            >
              {words}
            </MenuButton>
          );
        }}
      </KnownConnections>
      <Adding
        chosen={chosen}
        onClose={() => {
          setChosen(undefined);
        }}
      />
    </>
  );
}
