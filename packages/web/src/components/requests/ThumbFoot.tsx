import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { ChevronUpIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Offer } from "#/components/requests/RequestFrame.tsx";
import type { LongerState } from "@loft/client/answering/useLonger";

const WIDE = "h-12 min-w-0 flex-1 text-base sm:h-12";

interface ThumbFootProps {
  readonly isDeclining: boolean;
  readonly isPending: boolean;
  readonly offers: ReadonlyArray<Offer>;
  readonly beside?: ReactNode;
  readonly behind?: ReactNode;
  readonly longer?: Pick<LongerState, "isOpen" | "press" | "isBlocked"> | undefined;
  readonly onSend: () => void;
  readonly onDecline: () => void;
  /** Declines nothing after all. */
  readonly onBack: () => void;
}

/**
 * What a request is answered with on a phone: what is done most over the whole width, and below that declining and the
 * rest, behind one button where there are several.
 */
export function ThumbFoot({
  isDeclining,
  isPending,
  offers,
  beside,
  behind,
  longer,
  onSend,
  onDecline,
  onBack,
}: ThumbFootProps) {
  const more = longer !== undefined && (
    <Button
      className={cn(WIDE, "aria-expanded:bg-accent")}
      variant="outline"
      aria-expanded={longer.isOpen}
      data-keeps-place=""
      onClick={longer.press}
    >
      For longer…
    </Button>
  );
  if (isDeclining) {
    // Where "Decline…" was is "Back", and nothing above it: the message field may fold as this comes, and all move down by
    // a row, under a finger that taps again.
    return (
      <div className="grid grid-cols-2 gap-2">
        {longer !== undefined && <div className="col-start-2 flex">{more}</div>}
        <Button className={cn(WIDE, "col-start-1")} variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button type="submit" className={WIDE} variant="destructive" disabled={isPending || longer?.isBlocked}>
          Decline
        </Button>
      </div>
    );
  }
  const hasOwn = beside !== undefined && beside !== false && beside !== null;
  const [first, ...others] = offers;
  const rest = hasOwn ? offers : others;
  const button = ({ label, variant, press, isDisabled = false }: Offer, usual: NonNullable<Offer["variant"]>) => (
    <Button
      type={press === undefined ? "submit" : "button"}
      className={WIDE}
      variant={variant ?? usual}
      disabled={isPending || isDisabled}
      onClick={press}
    >
      <span className="line-clamp-2 leading-tight whitespace-normal">{label}</span>
    </Button>
  );
  const [only] = rest;
  return (
    <div className="grid gap-2 sideways:flex sideways:flex-row-reverse sideways:*:flex-1">
      <div className="flex gap-2 [&_button]:h-12 [&_button]:flex-1 [&_button]:text-base">
        {hasOwn ? beside : first !== undefined && button(first, "default")}
      </div>
      <div className="flex items-center gap-2">
        <Button className={WIDE} variant="outline" disabled={isPending} onClick={onDecline}>
          Decline…
        </Button>
        {longer !== undefined ? (
          more
        ) : rest.length > 1 ? (
          <MenuButton
            entries={rest.map(({ label, press, isDisabled = false }) => ({
              label,
              disabled: isPending || isDisabled,
              onSelect: press ?? onSend,
            }))}
            render={<Button className={WIDE} variant="outline" />}
          >
            More
            <ChevronUpIcon />
          </MenuButton>
        ) : (
          only !== undefined && button(only, "outline")
        )}
        {behind}
      </div>
    </div>
  );
}
