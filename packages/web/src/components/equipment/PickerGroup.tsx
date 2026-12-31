import { cn } from "@loft/ui/utils";
import { useId } from "react";
import type { ReactNode } from "react";

interface PickerGroupProps {
  readonly title: string;
  /** Whether there is nothing above it. */
  readonly isAlone: boolean;
  readonly children: ReactNode;
}

/** Rows of the list of environments that belong together, below their title. */
export function PickerGroup({ title, isAlone, children }: PickerGroupProps) {
  const heading = useId();
  return (
    <div role="group" aria-labelledby={heading} className={cn(!isAlone && "mt-1 border-t pt-1")}>
      <p
        id={heading}
        className="px-2 py-1.5 text-xs font-medium text-muted-foreground max-md:px-3 max-md:pt-3 max-md:text-sm"
      >
        {title}
      </p>
      {children}
    </div>
  );
}
