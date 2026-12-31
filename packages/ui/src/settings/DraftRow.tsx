import { SquarePenIcon, Trash2Icon, XIcon } from "lucide-react";

import { Button } from "#/base/button.tsx";
import { ContextMenu } from "#/base/ContextMenu.tsx";
import { State } from "#/base/notes.tsx";
import { SettingsRow } from "#/settings/settingsLayout.tsx";

interface DraftRowProps {
  /** Empty for one that nobody has named yet. */
  readonly title: string;
  readonly detail?: string | undefined;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}

/** Something that somebody has begun and not made yet, above those that there are. */
export function DraftRow({ title, detail = "", onOpen, onRemove }: DraftRowProps) {
  const name = title === "" ? "Without a name" : title;
  return (
    <ContextMenu entries={() => [{ label: "Remove", icon: Trash2Icon, onSelect: onRemove }]} render={<div />}>
      <SettingsRow
        id={null}
        title={name}
        icon={SquarePenIcon}
        description={detail}
        state={<State tone="quiet">Draft</State>}
        onOpen={onOpen}
        control={
          <Button size="icon-xs" variant="ghost-muted" aria-label={`Remove the draft: ${name}`} onClick={onRemove}>
            <XIcon />
          </Button>
        }
      />
    </ContextMenu>
  );
}
