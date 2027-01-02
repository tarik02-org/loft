import { Toast } from "@base-ui/react/toast";
import { XIcon } from "lucide-react";

import { Button } from "#/base/button.tsx";
import { cn } from "#/base/utils.ts";

interface Shown {
  readonly says: string;
  /** What there is to do about it, such as to go there. */
  readonly action?: { readonly name: string; readonly onAct: () => void };
  /** Something did not work. */
  readonly isFailure?: true;
}

const manager = Toast.createToastManager<Shown>();

/** Says for a moment what came of something whose place on the page is gone, or was never in sight. */
export const showToast = (shown: Shown): void => {
  manager.add({ data: shown });
};

/**
 * The same of what did not work, until the person puts it away: `Couldn't rename the project`, and why. It answers with
 * what puts it away.
 */
export const showFailure = (failed: string, error: unknown, action?: Shown["action"]): (() => void) => {
  const says = error instanceof Error && error.message !== "" ? `${failed}: ${error.message}` : failed;
  const id = manager.add({
    data: { says, isFailure: true, ...(action === undefined ? {} : { action }) },
    timeout: 0,
    priority: "high",
  });
  return () => {
    manager.close(id);
  };
};

/** Says why something was not done until what it answers is called, or the person puts it away. */
export const showProblem = (says: string): (() => void) => {
  const id = manager.add({ data: { says, isFailure: true }, timeout: 0, priority: "high" });
  return () => {
    manager.close(id);
  };
};

/** Where they are shown: once, around nothing, and over dialogs, from which they may be. */
export const Toasts = () => (
  <Toast.Provider toastManager={manager} limit={1}>
    <Toast.Portal>
      <Toast.Viewport
        className={cn(
          "stays-over-pages fixed inset-x-0 z-[150] mx-auto grid max-w-[min(40rem,calc(100%-1rem))] justify-items-center",
          // On a phone they are above the bar, or the message field, and above a keyboard.
          "max-md:pointer-events-none max-md:top-(--phone-top,0px) max-md:h-(--phone-height,100%) max-md:w-full max-md:grid-cols-[minmax(0,1fr)] max-md:items-end max-md:px-2 max-md:pb-[calc(var(--safe-bottom,0px)+--spacing(20))]",
          "md:top-[calc(--spacing(2)+var(--safe-top,0px)+var(--title-bar-height,0px))] md:w-fit",
        )}
      >
        <All />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
);

const All = () =>
  Toast.useToastManager<Shown>().toasts.map((toast) => {
    const { says, action, isFailure = false } = toast.data ?? {};
    const close = () => {
      manager.close(toast.id);
    };
    return (
      <Toast.Root
        key={toast.id}
        toast={toast}
        swipeDirection={["up", "down"]}
        className={cn(
          "col-start-1 row-start-1 flex max-w-full items-center gap-2 rounded-md border bg-popover py-1 ps-3 pe-1 text-sm text-popover-foreground shadow-lg transition-[translate,opacity] duration-200 data-ending-style:-translate-y-2 data-ending-style:opacity-0 data-limited:opacity-0 data-starting-style:-translate-y-2 data-starting-style:opacity-0 motion-reduce:transition-none max-md:pointer-events-auto max-md:w-full max-md:text-base max-md:data-ending-style:translate-y-2 max-md:data-starting-style:translate-y-2",
          isFailure && "items-start border-destructive/40 closes-left:ps-1",
          isFailure && (action === undefined ? "closes-left:pe-3" : "max-md:flex-wrap"),
        )}
      >
        <Toast.Title
          render={
            <span
              className={cn(
                "min-w-0",
                isFailure ? "py-0.5 wrap-anywhere text-error-foreground" : "truncate",
                "max-md:flex-1",
                isFailure && action !== undefined && "max-md:basis-[calc(100%-2.75rem)]",
              )}
            />
          }
        >
          {says}
        </Toast.Title>
        {action !== undefined && (
          <Button
            size="xs"
            variant="ghost"
            className={cn(
              "max-md:h-10 max-md:px-3 max-md:text-base",
              // Why it failed may be long, and takes the whole width there.
              isFailure && "max-md:order-last max-md:ms-auto max-md:-mt-2",
            )}
            onClick={() => {
              action.onAct();
              close();
            }}
          >
            {action.name}
          </Button>
        )}
        {isFailure && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            className="closes-left:order-first"
            aria-label="Dismiss"
            onClick={close}
          >
            <XIcon />
          </Button>
        )}
      </Toast.Root>
    );
  });
