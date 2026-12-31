import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { AddPluginDialog } from "#/components/settings/AddPluginDialog.tsx";

export function AddPlugin() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        Add…
      </Button>
      <DialogPresence>
        {!isOpen ? undefined : (
          <AddPluginDialog
            onClose={() => {
              setIsOpen(false);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
