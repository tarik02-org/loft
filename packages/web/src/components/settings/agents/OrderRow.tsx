import { Button } from "@loft/ui/button";
import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

interface OrderRowProps {
  readonly at: number;
  readonly name: string;
  readonly up: (() => void) | undefined;
  readonly down: (() => void) | undefined;
  readonly remove: (() => void) | undefined;
  readonly children: ReactNode;
}

export function OrderRow({ at, name, up, down, remove, children }: OrderRowProps) {
  return (
    <li className="flex items-center gap-2 rounded-md py-1.5 pr-1 pl-2 hover:bg-muted/50">
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-medium text-primary">
        {at + 1}
      </span>
      {children}
      {(remove !== undefined || down !== undefined || up !== undefined) && (
        <div className="flex gap-1 sm:gap-0.5">
          {(remove !== undefined || up !== undefined) && (
            <Button size="icon" variant="ghost" aria-label={`Move ${name} up`} disabled={up === undefined} onClick={up}>
              <ArrowUpIcon aria-hidden />
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Move ${name} down`}
            disabled={down === undefined}
            onClick={down}
          >
            <ArrowDownIcon aria-hidden />
          </Button>
          {remove !== undefined && (
            <Button size="icon" variant="ghost" aria-label={`Remove ${name}`} onClick={remove}>
              <XIcon aria-hidden />
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
