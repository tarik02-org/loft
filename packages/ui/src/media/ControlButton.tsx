import type { ReactNode } from "react";

import { Button } from "#/base/button.tsx";
import { cn } from "#/base/utils.ts";

/** One of the controls of a video. */
export const ControlButton = ({
  label,
  keys,
  onPress,
  className,
  children,
  isPressed,
}: {
  readonly label: string;
  readonly keys?: string;
  readonly onPress: () => void;
  readonly className?: string;
  readonly isPressed?: boolean;
  readonly children: ReactNode;
}) => (
  <Button
    size="icon-xs"
    variant="ghost-muted"
    aria-label={label}
    aria-pressed={isPressed}
    title={keys === undefined ? label : `${label} (${keys})`}
    className={cn("text-foreground/85", isPressed === true && "bg-accent text-foreground", className)}
    onClick={onPress}
  >
    {children}
  </Button>
);
