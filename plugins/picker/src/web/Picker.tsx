import { useCommand } from "@loft/plugin/client/Command";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { later } from "@loft/ui/later";
import { SquareDashedMousePointerIcon } from "lucide-react";
import { Suspense, useEffect } from "react";

import { PICK, setPicking, useIsPicking } from "./picking.ts";

const Picking = later(() => import("./Picking.tsx").then((file) => file.Picking));

const end = () => {
  setPicking(false);
};

/** Is there on each page of the app, and hears the command also over dialogs and menus. */
export function Picker() {
  const isPicking = useIsPicking();
  useCommand(
    PICK,
    () => {
      setPicking(!isPicking);
    },
    { isInDialog: true },
  );
  useEffect(() => end, []);
  return (
    isPicking && (
      <Suspense fallback={null}>
        <Picking onEnd={end} />
      </Suspense>
    )
  );
}

/** Beside the pickers under a thread's message field. */
export const PickControl = () => (
  <ComposerControl
    size="xs"
    title={PICK.title}
    aria-label={PICK.title}
    rowName={PICK.title}
    leaves
    onClick={() => {
      setPicking(true);
    }}
  >
    <SquareDashedMousePointerIcon />
  </ComposerControl>
);
