import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import type { Keeping } from "@loft/plugin/web/Tab";
import { Suspense, lazy, useEffect } from "react";
import { useStore } from "zustand";

import type { OfBrowser } from "../client/addresses.ts";
import { PLUGIN } from "../mention.ts";
import { useAperture, useBrowsers } from "./aperture.ts";

const Connections = lazy(() => import("./Connections.tsx"));

/** The connections to a browser: they stay as somebody goes to another tab, project or page. */
export function KeptBrowser({ params: { id }, isLookedAt, onEnd }: Keeping & { readonly params: OfBrowser }) {
  const { seats } = useAperture();
  const { seats: all } = useStore(seats.store);
  const { browsers, isKnown } = useBrowsers();
  const { isOff } = useTurnedOff(PLUGIN);
  const its = all.filter((seat) => seat.id === id);
  const browser = browsers.find((one) => one.id === id);
  const isGone = isKnown && (browser === undefined || isOff(browser.serverId));
  const isOver = !isLookedAt && (isGone || its.length === 0);
  useEffect(() => {
    if (isOver) {
      onEnd();
    }
  }, [isOver, onEnd]);
  useEffect(() => seats.hold(id), [seats, id]);
  return isGone || its.length === 0 ? null : (
    <Suspense>
      <Connections seats={its} />
    </Suspense>
  );
}
