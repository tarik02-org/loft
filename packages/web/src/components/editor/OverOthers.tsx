import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

/** Lies over all that is on the page, below or above an element, which keeps the focus. */
export const OverOthers = ({ of, children }: { readonly of: HTMLElement; readonly children: ReactNode }) => (
  <Tooltip.Root open>
    <Tooltip.Portal>
      <Tooltip.Positioner anchor={of} side="bottom" align="start" sideOffset={4} className="z-[130]">
        <Tooltip.Popup className="isolate">{children}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>
);
