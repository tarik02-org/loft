import { GlobeIcon } from "lucide-react";

import type { BrowserTab } from "../Browser.ts";
import { useIcon } from "./aperture.ts";

/** The icon of a tab's page, or a globe until it is there. */
export function PageIcon({ of }: { readonly of: BrowserTab | undefined }) {
  const source = useIcon(of);
  return source === undefined ? (
    <GlobeIcon className="size-3.5 shrink-0" />
  ) : (
    <img src={source} alt="" draggable={false} className="size-3.5 shrink-0 rounded-sm object-contain" />
  );
}
