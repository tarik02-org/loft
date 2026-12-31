import { useEffect } from "react";

import { closeTips } from "#/base/tips.ts";

/** In the portal of a popup, so it is there exactly while that is open: a tip would lie over it. */
export function OpenPopupRegistration(): null {
  useEffect(closeTips, []);
  return null;
}
