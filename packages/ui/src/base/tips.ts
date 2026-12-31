import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

export type TipSide = "top" | "bottom" | "left" | "right";

export interface Said {
  readonly says: ReactNode;
  readonly fitRow: boolean;
  readonly side: TipSide;
  readonly isBesideList: boolean;
}

/** What opens and closes the one tooltip of the app. */
export const TIPS = Tooltip.createHandle<Said>();

/** For what opens over the page: a tooltip would lie over it. */
export const closeTips = (): void => {
  if (TIPS.isOpen) {
    TIPS.close();
  }
};
