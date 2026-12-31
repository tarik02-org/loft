import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { createContext, use, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { WhileHere } from "#/page/here.tsx";
import { Button } from "#/base/button.tsx";
import { useClosedByBack } from "#/base/closing.ts";
import { FIELD, focusAfterPress } from "#/base/firstFocus.ts";
import { ScrollArea } from "#/base/scroll-area.tsx";
import { focused } from "#/base/standIn.ts";
import { cn } from "#/base/utils.ts";
import type { Plain } from "#/base/utils.ts";

export const BACKDROP =
  "glass-veil fixed inset-0 z-50 transition-all duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0";
const POPUP =
  "glass-dialog relative isolate flex min-h-0 w-full min-w-0 -translate-y-[calc(1.25rem*var(--nested-dialogs))] scale-[calc(1-0.1*var(--nested-dialogs))] flex-col rounded-2xl border opacity-[calc(1-0.1*var(--nested-dialogs))] transition-[scale,opacity,translate] duration-200 ease-in-out outline-none will-change-transform [-webkit-app-region:no-drag] data-nested:data-ending-style:translate-y-8 data-nested:data-starting-style:translate-y-8 data-nested-dialog-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0";
const SHEET_ON_PHONE =
  "max-sm:max-w-none max-sm:rounded-none max-sm:border-x-0 max-sm:border-t max-sm:border-b-0 max-sm:opacity-[calc(1-min(var(--nested-dialogs),1))] max-sm:data-ending-style:translate-y-4 max-sm:data-starting-style:translate-y-4";

const OpenContext = createContext<boolean | undefined>(undefined);
const OpenerContext = createContext<HTMLElement | null>(null);

/** What is in a dialog stays as it was while that closes. */
function Retained({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
  const isWanted = use(OpenContext);
  const isOpen = open && isWanted !== false;
  const [retained, setRetained] = useState(children);
  if (isOpen && retained !== children) {
    setRetained(children);
  }
  return isOpen ? children : retained;
}

const retaining = ({ children, ...props }: ComponentProps<"div">, state: { readonly open: boolean }) => (
  <div {...props}>
    <Retained open={state.open}>{children}</Retained>
  </div>
);

export function Dialog(props: DialogPrimitive.Root.Props) {
  const isOpen = props.open === true;
  const [wasOpen, setWasOpen] = useState(isOpen);
  // Before a field of the dialog takes the focus as it comes.
  const [opener, setOpener] = useState(() => (isOpen ? focused() : null));
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setOpener(focused());
    }
  }
  const actions = useRef<DialogPrimitive.Root.Actions>(null);
  useClosedByBack(isOpen, () => {
    actions.current?.close();
  });
  return (
    <OpenContext value={props.open}>
      <OpenerContext value={opener}>
        <DialogPrimitive.Root actionsRef={actions} {...props} />
      </OpenerContext>
    </OpenContext>
  );
}

export const DialogBackdrop = () => (
  <DialogPrimitive.Backdrop forceRender className={BACKDROP} data-slot="dialog-backdrop" />
);

interface DialogContentProps {
  readonly className?: string;
  readonly children: ReactNode;
}

export function DialogContent({ className, children }: DialogContentProps) {
  const opener = use(OpenerContext);
  const popup = useRef<HTMLDivElement>(null);
  /** Who came by the keyboard goes on with it from the first thing. */
  const firstFocus = () => {
    const isByKeyboard = opener?.matches(`:focus-visible:not(${FIELD})`) === true;
    return isByKeyboard || popup.current === null ? true : focusAfterPress(popup.current);
  };
  /** Back to where it was, unless it has gone elsewhere already. */
  const returnFocus = () => {
    const active = document.activeElement;
    if (active !== null && active !== document.body && popup.current?.contains(active) !== true) {
      return false;
    }
    return opener?.isConnected === true && popup.current?.contains(opener) !== true ? opener : null;
  };
  return (
    <WhileHere>
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          // On a phone it is as high as what is in sight above a keyboard, which may lie over the page.
          // Where a window is dragged goes before what lies over it, but for this.
          className="fixed inset-0 z-50 grid grid-rows-[1fr_auto_1fr] justify-items-center p-4 [-webkit-app-region:no-drag] max-sm:grid-rows-[1fr_auto] max-sm:top-(--phone-top,0px) max-sm:bottom-auto max-sm:h-(--phone-height,100%) max-sm:p-0 max-sm:pt-[max(--spacing(12),var(--safe-top,0px))] cramped:pt-0"
          data-slot="dialog-viewport"
        >
          <DialogPrimitive.Popup
            ref={popup}
            className={cn(POPUP, "row-start-2 max-h-full max-w-lg text-popover-foreground", SHEET_ON_PHONE, className)}
            data-slot="dialog-popup"
            initialFocus={firstFocus}
            finalFocus={returnFocus}
            render={retaining}
          >
            {children}
            <DialogPrimitive.Close
              aria-label="Close"
              // On the left it stands in the line of a title, which begins after it, over the edge of what is below.
              className="absolute end-[calc(--spacing(2)+var(--safe-right,0px))] top-2 closes-left:start-2 closes-left:end-auto closes-left:in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:start-4 closes-left:in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:top-[calc(--spacing(2)+0.86rem)]"
              render={<Button size="icon" variant="ghost" />}
            >
              <XIcon />
            </DialogPrimitive.Close>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </WhileHere>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 p-6 in-[[data-slot=dialog-popup]:has([data-slot=dialog-panel])]:pb-3 max-sm:pb-4",
        className,
      )}
      data-slot="dialog-header"
      {...props}
    />
  );
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse gap-2 border-t bg-muted/72 px-6 py-4 sm:flex-row sm:flex-wrap sm:justify-end sm:rounded-b-[calc(var(--radius-2xl)-1px)]",
        className,
      )}
      data-slot="dialog-footer"
      {...props}
    />
  );
}

export function DialogTitle({ className, ...props }: Plain<DialogPrimitive.Title.Props>) {
  return (
    <DialogPrimitive.Title
      className={cn("wrap-anywhere font-semibold text-xl leading-snug closes-left:ps-7", className)}
      data-slot="dialog-title"
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: Plain<DialogPrimitive.Description.Props>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-muted-foreground text-sm wrap-anywhere", className)}
      data-slot="dialog-description"
      {...props}
    />
  );
}

export function DialogPanel({ className, ...props }: ComponentProps<"div">) {
  return (
    <ScrollArea scrollFade>
      <div
        className={cn(
          "space-y-4 p-6 in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:pt-1 in-[[data-slot=dialog-popup]:has([data-slot=dialog-footer]:not(.border-t))]:pb-1",
          className,
        )}
        data-slot="dialog-panel"
        {...props}
      />
    </ScrollArea>
  );
}
