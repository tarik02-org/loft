import { createContext, use, useId, useMemo } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Fold } from "#/motion/Fold.tsx";
import { cn } from "#/base/utils.ts";

const DisclosureContext = createContext({ open: false, id: "", onOpenChange: (_open: boolean): void => undefined });

interface DisclosureProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}

/** A button and what it unfolds, wherever in it they are. */
export function Disclosure({ open, onOpenChange, children }: DisclosureProps) {
  const id = useId();
  const value = useMemo(() => ({ open, id, onOpenChange }), [open, id, onOpenChange]);
  return <DisclosureContext value={value}>{children}</DisclosureContext>;
}

export function DisclosureTrigger({ className, ...props }: Omit<ComponentProps<"button">, "type" | "onClick">) {
  const { open, id, onOpenChange } = use(DisclosureContext);
  return (
    <button
      {...props}
      type="button"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      className={cn("cursor-pointer", className)}
      onClick={() => {
        onOpenChange(!open);
      }}
    />
  );
}

export function DisclosurePanel({ children }: { readonly children: ReactNode }) {
  const { open, id } = use(DisclosureContext);
  return (
    <Fold id={id} open={open}>
      {children}
    </Fold>
  );
}
