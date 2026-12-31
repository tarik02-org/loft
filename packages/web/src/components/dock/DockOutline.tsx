import { usePreference } from "@loft/plugin/client/view";
import { OutlineBar } from "@loft/ui/Outline";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useRef, useState } from "react";

import { BESIDE_GLANCE, hasRoomForGlance } from "#/components/glance/useGlance.ts";
import { EMPTY_FIELD, FIELD_ROOM, UNDER_FIELD } from "#/components/thread/fieldLook.ts";
import { ThreadOutline } from "#/components/thread/ThreadOutline.tsx";

/** The outline of a project whose tabs are not known yet: one tab, a conversation and its field, where they will be. */
export function DockOutline() {
  const [isShown] = usePreference("glance/open", Schema.Boolean, true);
  const page = useRef<HTMLDivElement>(null);
  const [hasRoom, setHasRoom] = useState(false);
  useLayoutEffect(() => {
    setHasRoom(hasRoomForGlance(page.current?.clientWidth ?? 0));
  }, []);
  return (
    <div
      ref={page}
      data-coming=""
      className={cn(
        // On a phone the page slides in with it: after that, the scripts of the page let nothing new be drawn for a while.
        "relative flex size-full min-w-0 flex-col [container-type:size] max-md:[--wait-shown:none]",
        // The text makes room for the card, as it will.
        isShown && hasRoom && BESIDE_GLANCE,
      )}
    >
      <div className="wait flex h-(--strip-height) shrink-0 border-b bg-sidebar max-md:border-0 max-md:bg-transparent max-md:ps-13 max-md:pe-2">
        <span className="flex w-68 items-center border-e bg-background ps-9 max-md:min-w-0 max-md:flex-1 max-md:flex-col max-md:items-start max-md:justify-center max-md:gap-2 max-md:border-0 max-md:ps-0">
          <OutlineBar letters={20} />
          <OutlineBar letters={11} className="md:hidden" />
        </span>
        {/* The buttons beside the title: `ThreadHead`. */}
        <span className="ms-2 h-10 w-32 self-center rounded-(--control-radius) border border-edge md:hidden" />
      </div>
      <ThreadOutline />
      <div className={cn(FIELD_ROOM, "wait max-md:absolute max-md:bottom-0")}>
        <div className="mx-auto max-w-(--chat-content-max-width)">
          <div className={cn(EMPTY_FIELD, "rounded-2xl border border-edge bg-card")} />
          <div className={UNDER_FIELD} />
        </div>
      </div>
    </div>
  );
}
