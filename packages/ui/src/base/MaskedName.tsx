import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { ContextMenu } from "#/base/ContextMenu.tsx";
import { copyText, readText } from "#/base/copying.ts";
import { cn } from "#/base/utils.ts";

interface MaskedNameProps {
  /** What is shown of it, by `maskedName` of the domain. */
  readonly masked: string;
  /** The whole name. It is asked for only once somebody wants to see or copy it. */
  readonly read: Effect.Effect<string, Reason>;
  readonly className?: string;
}

/**
 * The name of an account, which others may see on this screen too: hidden until it is pressed, and again with the next
 * press or page. The whole one lies over what follows, so that nothing moves.
 */
export function MaskedName({ masked, read, className }: MaskedNameProps) {
  const [whole, setWhole] = useState<string>();
  return (
    <ContextMenu
      entries={() => [
        {
          label: "Copy",
          icon: CopyIcon,
          onSelect: () => {
            copyText(read);
          },
        },
      ]}
      render={
        <button
          type="button"
          aria-label={whole === undefined ? "Hidden account. Show" : `${whole}. Hide`}
          className={cn(
            "relative cursor-pointer rounded-sm text-start outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          onClick={() => {
            if (whole === undefined) {
              readText(read, setWhole);
            } else {
              setWhole(undefined);
            }
          }}
        />
      }
    >
      <span className={cn(whole !== undefined && "invisible")}>{masked}</span>
      {whole !== undefined && (
        <span className="absolute -start-1 top-0 z-10 w-max max-w-[80vw] rounded-sm bg-popover px-1 wrap-anywhere shadow-sm">
          {whole}
        </span>
      )}
    </ContextMenu>
  );
}
