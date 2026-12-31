import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

export type TipSide = "top" | "bottom" | "left" | "right";

export interface Said {
  readonly says: ReactNode;
  readonly side: TipSide;
  readonly isBesideList: boolean;
}

/** What opens and closes the app’s tips. */
export const TIPS = Tooltip.createHandle<Said>();
export const ROW_TIPS = Tooltip.createHandle<Said>();

/** For what opens over the page: a tooltip would lie over it. */
export const closeTips = (): void => {
  if (TIPS.isOpen) {
    TIPS.close();
  }
  if (ROW_TIPS.isOpen) {
    ROW_TIPS.close();
  }
};
