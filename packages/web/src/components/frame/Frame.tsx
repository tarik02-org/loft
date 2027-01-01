import { cn } from "@loft/ui/utils";
import { Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { HoverCards } from "#/components/cards/HoverCards.tsx";
import { Everywhere } from "#/components/frame/Everywhere.tsx";
import { BackButton } from "#/components/phone/BackButton.tsx";
import { useRoom } from "#/components/phone/room.ts";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { SectionSlot } from "#/components/sidebar/Section.tsx";
import { Sidebar } from "#/components/sidebar/Sidebar.tsx";
import { endPlanByParts } from "#/start/endPlan.ts";
import { keepPlans } from "#/start/keepPlan.ts";

/**
 * What is around each page: the sidebar, or on a phone a way back. The page itself stays as it is when the window gets
 * wider or narrower.
 */
export function Frame({ children }: { readonly children: ReactNode }) {
  const isPhone = useIsPhone();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  useRoom(isPhone);
  useEffect(endPlanByParts, []);
  useEffect(keepPlans, []);
  return (
    <div
      className={cn(
        "flex ps-(--safe-left) pe-(--safe-right)",
        isPhone ? "fixed isolate inset-x-0 top-(--phone-top,0px) h-(--phone-height,100svh)" : "h-svh pt-(--safe-top)",
      )}
    >
      {!isPhone && (
        // For Loft on the home screen of an iPad, where the system blurs what is below its clock unless something fixed is
        // at the top of the page: `topEdge.ts` has the rest. WebKit passes over what has no ground at all, and mixes one
        // that is nearly clear with that of the page, so this tells it the right color and nobody sees it.
        <div
          aria-hidden
          className="pointer-events-none fixed inset-x-0 top-0 z-2147483646 hidden h-4 bg-background/1 [@media(display-mode:standalone)]:supports-[-webkit-touch-callout:none]:block"
        />
      )}
      {!isPhone && <Sidebar slot={setSlot} />}
      <main
        className={cn(
          "relative flex min-w-0 flex-1 bg-background",
          // What has all of the screen looks after its end itself.
          isPhone && "pt-(--safe-top) pb-(--safe-bottom) has-data-phone-screen:pb-0",
        )}
      >
        <SectionSlot value={slot}>
          <Suspense>{children}</Suspense>
        </SectionSlot>
      </main>
      {isPhone ? <BackButton /> : <HoverCards />}
      <Everywhere />
    </div>
  );
}
