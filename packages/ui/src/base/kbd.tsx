import type { ComponentProps } from "react";

import { cn } from "#/base/utils.ts";

/** The keys of a shortcut, each as its own. */
export const Keys = ({ keys, className }: { readonly keys: ReadonlyArray<string>; readonly className?: string }) => (
  // Right-to-left text around it would turn the keys around.
  <kbd dir="ltr" className={cn("inline-flex shrink-0 items-center gap-1", className)}>
    {keys.map((key) => (
      <Kbd key={key}>{key}</Kbd>
    ))}
  </kbd>
);

const Kbd = ({ className, ...props }: ComponentProps<"kbd">) => (
  <kbd
    className={cn(
      "pointer-events-none inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-foreground/[0.07] px-1 font-sans text-xs font-medium text-muted-foreground select-none",
      className,
    )}
    {...props}
  />
);
