import { dialogLater } from "@loft/ui/dialogs";

export const MemoryDialog = dialogLater(() => import("./MemoryDialog.tsx").then((file) => file.MemoryDialog));
