import { besideButtons } from "#/page/titleBar.ts";
import { KEEPS_SCROLL } from "#/motion/pages.ts";
import { keptPlace } from "#/page/keptPlaces.ts";
import { AnchoredScroll } from "#/scroll/AnchoredScroll.tsx";
import type { ReactNode } from "react";

interface AppPageProps {
  /** Its own among all pages: who comes back to it finds it scrolled to the same row. */
  readonly name: string;
  /** What it is of, in its header: its name, or the way to it. */
  readonly title: ReactNode;
  /** At the end of the header. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** A page beside the sidebar, made of the parts that settings are made of, and as wide as these. */
export const AppPage = ({ name, title, actions, children }: AppPageProps) => (
  <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <header
      ref={besideButtons}
      className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b pt-[calc(--spacing(1.5)+var(--room-above,0px))] pb-1.5 ps-[max(--spacing(4),var(--room-start,0px)+--spacing(1))] pe-[calc(--spacing(4)+var(--room-end,0px))] text-sm font-medium max-md:min-h-(--strip-height) max-md:py-0 max-md:pe-1 max-md:text-base max-md:font-semibold"
    >
      <div className="min-w-0 flex-1 basis-40">{title}</div>
      {actions}
    </header>
    <AnchoredScroll
      {...{ [KEEPS_SCROLL]: "page" }}
      data-app-page={name}
      kept={keptPlace(name)}
      className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
      contentClassName="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-8 px-3 pt-5 pb-12 has-[[data-list-actions]]:pb-0 sm:px-6 max-md:gap-5 max-sm:px-2 max-md:pt-3"
    >
      {children}
    </AnchoredScroll>
  </div>
);
