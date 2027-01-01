import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { PlusIcon } from "lucide-react";
import { createContext, useState } from "react";
import type { ReactNode } from "react";

import { KnownConnections } from "#/components/connections/KnownConnections.tsx";
import type { KnownService } from "#/components/connections/KnownConnections.tsx";
import type { Service } from "#/components/connections/service.ts";
import { useIsBack, wayOf } from "#/components/connections/wayOf.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";

interface Chosen {
  readonly service: Service;
  readonly which: string;
}

export interface Selection {
  readonly known: ReadonlyArray<KnownService>;
  readonly onChoose: (choice: Chosen) => void;
}

export const PageConnections = createContext<Selection | undefined>(undefined);

interface ConnectingProps {
  readonly services: ReadonlyArray<Service>;
  readonly inspect?: Service["for"] | "all" | undefined;
  readonly children: (selection: Selection) => ReactNode;
}

/** A form can go on after the first connection replaces the choices with a page. */
export function Connecting({ services, inspect, children }: ConnectingProps) {
  const [chosen, onChoose] = useState<Chosen>();
  const close = () => {
    onChoose(undefined);
  };
  return (
    <>
      <KnownConnections services={services} inspect={inspect}>
        {(known) => children({ known, onChoose })}
      </KnownConnections>
      <DialogPresence>
        {chosen === undefined ? undefined : (
          <PluginDialog plugin={chosen.service.plugin} onClose={close}>
            <chosen.service.Add which={chosen.which} onClose={close} />
          </PluginDialog>
        )}
      </DialogPresence>
    </>
  );
}

const offersOf = ({ known, onChoose }: Selection) =>
  known.flatMap(({ service, offered }) =>
    offered.map(({ key, title, icon }) => ({
      key: `${service.name} ${key}`,
      label: title,
      icon,
      onSelect: () => {
        onChoose({ service, which: key });
      },
    })),
  );

export const Choices = ({ title, ...selection }: Selection & { readonly title: string }) => (
  <SettingsSection id={null} title={title}>
    {offersOf(selection).map(({ key, label, icon, onSelect }) => (
      <SettingsRow
        key={key}
        id={null}
        title={label}
        icon={icon}
        control={
          <Button size="xs" variant="outline" aria-label={`Connect ${label}`} onClick={onSelect}>
            Connect
          </Button>
        }
      />
    ))}
  </SettingsSection>
);

interface AddToProps extends Selection {
  /** Whether the page itself has the choices while nothing is connected. */
  readonly hasChoices?: boolean;
  readonly label?: string;
}

export function AddTo({ hasChoices = false, label = "Add…", ...selection }: AddToProps) {
  const isBack = useIsBack();
  const offered = offersOf(selection);
  const [only] = offered;
  if (only === undefined || (hasChoices && ["Waiting", "Choices"].includes(wayOf(selection.known, isBack)._tag))) {
    return null;
  }
  const words = (
    <>
      <PlusIcon />
      {label}
    </>
  );
  return offered.length === 1 ? (
    <Button size="xs" variant="outline" onClick={only.onSelect}>
      {words}
    </Button>
  ) : (
    <MenuButton entries={offered} render={<Button size="xs" variant="outline" />}>
      {words}
    </MenuButton>
  );
}
