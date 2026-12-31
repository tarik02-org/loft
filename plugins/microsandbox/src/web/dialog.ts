import { dialogLater } from "@loft/ui/dialogs";

export const LimitsDialog = dialogLater(() => import("./Limits.tsx").then((file) => file.LimitsDialog));
export const AddServerDialog = dialogLater(() => import("./AddServer.tsx").then((file) => file.AddServerDialog));
