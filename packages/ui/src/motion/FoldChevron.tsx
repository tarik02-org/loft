import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "#/base/utils.ts";

interface FoldChevronProps {
  readonly isOpen: boolean;
  /** Where it points while that is folded; up or down then once it is open. */
  readonly points?: "right" | "down";
  readonly className?: string;
}

/** Beside what unfolds, and turns together with it. */
export const FoldChevron = ({ isOpen, points = "right", className }: FoldChevronProps) =>
  points === "right" ? (
    <ChevronRightIcon aria-hidden className={cn("fold-chevron", isOpen && "rotate-90", className)} />
  ) : (
    <ChevronDownIcon aria-hidden className={cn("fold-chevron", isOpen && "rotate-180", className)} />
  );
