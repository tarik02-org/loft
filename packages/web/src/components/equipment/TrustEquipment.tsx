import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { useTrustOf } from "#/components/equipment/useTrustOf.tsx";

/** Has a person look at the host key of something that a plugin has. */
export function TrustEquipment({ place }: { readonly place: SettingsPlace }) {
  const [isOpen, setIsOpen] = useState(false);
  const trust = useTrustOf(place);
  return (
    trust !== undefined && (
      <>
        <Button
          size="xs"
          variant="outline"
          className="shrink-0"
          onClick={() => {
            setIsOpen(true);
          }}
        >
          Trust…
        </Button>
        <DialogPresence>
          {isOpen
            ? trust(() => {
                setIsOpen(false);
              })
            : undefined}
        </DialogPresence>
      </>
    )
  );
}
