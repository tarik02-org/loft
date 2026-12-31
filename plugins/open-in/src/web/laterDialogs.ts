import { dialogLater } from "@loft/ui/dialogs";

export const OpenInDialog = dialogLater(() => import("./OpenInDialog.tsx").then((file) => file.OpenInDialog));
