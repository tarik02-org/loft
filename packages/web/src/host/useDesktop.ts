import type { ShellDesktop } from "@loft/domain/Shell";
import { useEffect, useState } from "react";

import { host } from "#/host/here.ts";

/** Saved servers and local server status from the desktop shell; undefined in a browser. */
export function useDesktop(): ShellDesktop | undefined {
  const [desktop, setDesktop] = useState<ShellDesktop>();
  useEffect(() => host.desktop?.heed(setDesktop), []);
  return desktop;
}
