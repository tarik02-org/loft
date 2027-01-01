import {
  ChevronRightIcon,
  CompassIcon,
  RefreshCwIcon,
  ServerOffIcon,
  TriangleAlertIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "#/base/button.tsx";
import { Disclosure, DisclosurePanel, DisclosureTrigger } from "#/motion/disclosure.tsx";
import { CopyButton } from "#/base/parts.tsx";
import { cn } from "#/base/utils.ts";
import { saidOnPage } from "#/page/saidOnPage.ts";
import { LoftMark } from "#/trouble/LoftMark.tsx";

// It asks for nothing: no server, no router, no queries and no context, as each of them may be what broke. The desktop
// shell shows it before there is any server.

/** What can stand between a person and the app. */
export type TroubleKind = "offline" | "unreachable" | "missing" | "broken" | "outdated";

/** Where nothing of Loft can be shown, for want of a connection, its own mark is there. */
const isOfConnection = (kind: TroubleKind) => kind === "offline" || kind === "unreachable";

const KINDS: Readonly<Record<TroubleKind, { readonly icon: LucideIcon; readonly says: string }>> = {
  offline: { icon: WifiOffIcon, says: "You're offline" },
  unreachable: { icon: ServerOffIcon, says: "Loft's server isn't responding" },
  missing: { icon: CompassIcon, says: "This page doesn't exist" },
  broken: { icon: TriangleAlertIcon, says: "Something went wrong on this page" },
  outdated: { icon: RefreshCwIcon, says: "A newer version of Loft is available" },
};

export interface TroubleAction {
  /** A word or two, such as "Try again". */
  readonly name: string;
  readonly onAct: () => void;
}

export interface TroubleProps {
  readonly kind: TroubleKind;
  /** One short line, where there is more to say than the kind does. */
  readonly says?: string | undefined;
  /** What can be done, the likeliest first. */
  readonly actions?: ReadonlyArray<TroubleAction>;
  /** As `detailsOf` writes it. It is folded, with a button that copies it. */
  readonly details?: string | undefined;
  /** For all of the window. Without it, it fills what it is in. */
  readonly isPage?: boolean;
}

/** Says what is wrong, and what can be done. */
export function Trouble({ kind, says = KINDS[kind].says, actions, details, isPage = false }: TroubleProps) {
  const { icon: Icon } = KINDS[kind];
  const [open, setOpen] = useState(false);
  return (
    <div
      role="alert"
      className={cn(
        // What is unfolded takes of the room below, so that the rest stays where it is for as long as there is some.
        "@container grid w-full flex-1 grid-rows-[1fr_auto_1fr] justify-items-center overflow-y-auto overscroll-y-contain p-6",
        isPage ? "h-svh bg-background text-foreground" : "h-full min-h-0",
      )}
    >
      <Disclosure open={open} onOpenChange={setOpen}>
        <div className="row-start-2 grid w-full max-w-lg justify-items-center gap-4">
          {isOfConnection(kind) ? (
            <LoftMark className="mb-2 h-[clamp(2.5rem,min(26cqh,36cqw),9rem)] text-foreground/12" />
          ) : (
            <Icon aria-hidden className="size-6 text-muted-foreground" />
          )}
          <p className="text-center text-base font-medium text-balance wrap-anywhere">{says}</p>
          {actions !== undefined && (
            <div className="flex flex-wrap justify-center gap-2">
              {actions.map(({ name, onAct }, index) => (
                <Button key={name} variant={index === 0 ? "default" : "outline"} onClick={onAct}>
                  {name}
                </Button>
              ))}
            </div>
          )}
          {details !== undefined && (
            <DisclosureTrigger className="flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRightIcon aria-hidden className={cn("size-3.5 fold-chevron", open && "rotate-90")} />
              Details
            </DisclosureTrigger>
          )}
        </div>
        {details !== undefined && (
          <div className="row-start-3 w-full max-w-lg min-w-0 text-xs">
            <DisclosurePanel>
              <div className="relative mt-3 rounded-md border bg-code">
                <pre className="max-h-64 overflow-auto p-3 pe-20 font-mono whitespace-pre-wrap wrap-anywhere">
                  {details}
                </pre>
                <CopyButton
                  text={details}
                  label="Copy"
                  words="Copy"
                  variant="outline"
                  className="absolute end-2 top-2"
                />
              </div>
            </DisclosurePanel>
          </div>
        )}
      </Disclosure>
    </div>
  );
}

const hasStrip = saidOnPage("data-has-strip");

/** The same in one line over a page that can still be used. */
export function TroubleNote({
  kind,
  says = KINDS[kind].says,
  actions,
  onPutAway,
  isStrip = false,
}: Pick<TroubleProps, "kind" | "says" | "actions"> & {
  /** For what can also wait. */
  readonly onPutAway?: () => void;
  /** Whether it has a strip of its own, and the page begins below that: for a phone, where it would cover the title. */
  readonly isStrip?: boolean;
}) {
  const { icon: Icon } = KINDS[kind];
  return (
    <div
      role="status"
      ref={isStrip ? hasStrip : undefined}
      className={cn(
        "fixed inset-x-0 flex items-center gap-2 bg-popover text-sm text-popover-foreground",
        isStrip
          ? // Also over a dialog, which has all of the screen and begins below it too.
            "top-[calc(var(--phone-top,0px)+var(--title-bar-height,0px))] z-[60] box-content h-(--strip-above) justify-center border-b pt-[env(safe-area-inset-top,0px)]"
          : "z-50 top-[calc(--spacing(2)+var(--safe-top,0px))] mx-auto w-fit max-w-[calc(100%-1rem)] rounded-md border py-1 ps-3 pe-1 shadow-lg md:top-[calc(--spacing(2)+var(--safe-top,0px)+var(--title-bar-height,0px))]",
        onPutAway !== undefined && "closes-left:ps-1",
        onPutAway !== undefined && actions === undefined && "closes-left:pe-3",
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{says}</span>
      {actions?.map(({ name, onAct }) => (
        <Button key={name} size="xs" variant="ghost" onClick={onAct}>
          {name}
        </Button>
      ))}
      {onPutAway !== undefined && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="closes-left:order-first"
          aria-label="Close"
          onClick={onPutAway}
        >
          <XIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}
