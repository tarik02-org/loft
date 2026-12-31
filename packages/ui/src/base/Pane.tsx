import { Button } from "#/base/button.tsx";
import { CopyButton } from "#/base/parts.tsx";
import { cn } from "#/base/utils.ts";
import { ChevronLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

export const Words = ({ children }: { readonly children: ReactNode }) => (
  <pre className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">{children}</pre>
);

interface PaneHeadProps {
  readonly title: string;
  readonly detail?: string | undefined;
  /** What it takes. */
  readonly size: string;
  /** What the button at the right copies. */
  readonly text?: string | undefined;
  readonly back: { readonly label: string; readonly onBack: () => void; readonly isAlways?: boolean };
  readonly children?: ReactNode;
}

/** The line above what is shown at the right. Where it covers the list, the way back is in it. */
export const PaneHead = ({ title, detail, size, text, back, children }: PaneHeadProps) => (
  <div className={cn("flex h-9 shrink-0 items-center gap-2 border-b px-1.5", back.isAlways !== true && "@2xl:ps-3")}>
    <Button
      size="icon-xs"
      variant="ghost-muted"
      className={cn(back.isAlways !== true && "@2xl:hidden")}
      aria-label={back.label}
      onClick={back.onBack}
    >
      <ChevronLeftIcon />
    </Button>
    <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</span>
    <span className="shrink-0 pe-1.5 text-xs text-muted-foreground tabular-nums">{size}</span>
    {children}
    {text !== undefined && <CopyButton text={text} label="Copy" size="icon-xs" />}
  </div>
);
