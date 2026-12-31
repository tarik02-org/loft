import type { PluginId } from "@loft/domain/Plugin";
import { DialogBoundary } from "@loft/ui/dialogs";
import type { ReactNode } from "react";

import { OfPlugin } from "#/components/plugins/PluginBoundary.tsx";

interface PluginDialogProps {
  /** None for what the app has itself in the same place. */
  readonly plugin: PluginId | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** Around a dialog of a plugin. Another one says so when it breaks. */
export const PluginDialog = ({ plugin, onClose, children }: PluginDialogProps) => (
  <DialogBoundary plugin={plugin} onClose={onClose}>
    {plugin === undefined ? children : <OfPlugin plugin={plugin}>{children}</OfPlugin>}
  </DialogBoundary>
);
