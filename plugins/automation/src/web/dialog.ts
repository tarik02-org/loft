import { dialogLater } from "@loft/ui/dialogs";

export const AutomationDialog = dialogLater(() =>
  import("./AutomationDialog.tsx").then((file) => file.AutomationDialog),
);
