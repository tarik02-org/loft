import type { ReactNode } from "react";

import { useDomain } from "../client/portals.ts";

/** Draws `children` with whether a portal could be opened now. */
export const WithDomain = ({ children }: { readonly children: (isThere: boolean) => ReactNode }) =>
  children(typeof useDomain().data === "string");
