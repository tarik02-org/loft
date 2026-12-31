import { ContextMenu } from "@base-ui/react/context-menu";
import { tidied } from "@loft/ui/ContextMenu";
import type { MenuAction, MenuEntry } from "@loft/ui/ContextMenu";
import { slides } from "@loft/ui/Slides";
import { cn } from "@loft/ui/utils";
import { useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { MenuSheet } from "#/components/phone/MenuSheet.tsx";

interface HoldingProps {
  /** What it is known by as it goes to another place of its list. */
  readonly name?: string | undefined;
  /** What it is of. */
  readonly title: string;
  /** Asked as it opens. */
  readonly entries: () => ReadonlyArray<MenuEntry>;
  readonly quick?: (() => ReadonlyArray<MenuAction>) | undefined;
  /** Its card, which stands above the menu. */
  readonly card?: ((onDone: () => void) => ReactNode) | undefined;
  readonly className?: string;
  /** What can be held. It may open the same in another way too. */
  readonly children: (open: () => void) => ReactNode;
}

/** Has what is held with a finger, or pressed with the right button, bring its menu from below. */
export function Holding({ name, title, entries, quick, card, className, children }: HoldingProps) {
  const [shown, setShown] = useState<Pick<ComponentProps<typeof MenuSheet>, "entries" | "quick">>();
  const [isOpen, setIsOpen] = useState(false);
  const isHeld = useRef(false);
  const open = () => {
    const all = entries();
    if (tidied(all).length > 0) {
      setShown({ entries: all, quick: quick?.() ?? [] });
      setIsOpen(true);
    }
  };
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      <ContextMenu.Root
        open={false}
        onOpenChange={(isWanted) => {
          if (isWanted) {
            isHeld.current = true;
            open();
          }
        }}
      >
        <ContextMenu.Trigger
          {...(name === undefined ? {} : slides(name))}
          className={cn("select-none [-webkit-touch-callout:none]", className)}
          onTouchStartCapture={() => {
            isHeld.current = false;
          }}
          // The finger that is lifted would press what came under it.
          onTouchEndCapture={(event) => {
            if (isHeld.current) {
              event.preventDefault();
            }
          }}
        >
          {children(open)}
        </ContextMenu.Trigger>
      </ContextMenu.Root>
      {shown !== undefined && (
        <MenuSheet {...shown} open={isOpen} title={title} above={card?.(close)} onClose={close} />
      )}
    </>
  );
}
