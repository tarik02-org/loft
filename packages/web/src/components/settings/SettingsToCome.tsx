import { cn } from "@loft/ui/utils";
import { BACKDROP } from "@loft/ui/dialog";
import { OutlineBar, OutlineLines } from "@loft/ui/Outline";
import { SettingsOutline } from "@loft/ui/SettingsOutline";

import { NAV, PAGE, PROJECT_ROOM, PROJECT_WINDOW, ROOM, SCROLLED, WINDOW } from "#/components/settings/frame.ts";

/** How long their names are, by groups. */
const PAGES = [
  [8, 11, 13],
  [7, 6, 6, 8],
  [7, 6, 8, 4],
  [6, 11, 8],
] as const;

/** The outline of the settings while their code is still on the way. */
export const SettingsToCome = ({ project }: { readonly project?: boolean }) => (
  <div className="wait" data-coming="">
    <div className={BACKDROP} />
    <div className={cn(ROOM, project && PROJECT_ROOM)}>
      <div className={cn(WINDOW, project && PROJECT_WINDOW)}>
        <div className={cn(NAV, !project && "md:w-(--sidebar-width)")}>
          <div
            aria-hidden
            className="flex flex-col gap-3 overflow-clip px-4 pt-16 max-md:gap-2 max-md:px-4.5 max-md:pt-32"
          >
            {PAGES.map((names) => (
              <div key={names.join()} className="flex flex-col gap-0.5">
                <OutlineBar letters={6} className="my-1 text-xs" />
                {names.map((letters, nth) => (
                  // oxlint-disable-next-line react/no-array-index-key -- they are never in another order
                  <span key={nth} className="flex h-8 shrink-0 items-center gap-2.5 max-md:h-12 max-md:gap-3.5">
                    <span className="outline-bar size-4 shrink-0 max-md:size-5" />
                    <OutlineBar letters={letters} />
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col max-md:hidden">
          <OutlineLines lines={[14]} className="h-12 content-center border-b px-5" />
          <div className={SCROLLED}>
            <div className={PAGE}>
              <SettingsOutline />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);
