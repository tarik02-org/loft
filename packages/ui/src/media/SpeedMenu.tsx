import type { RefObject } from "react";

import { Button } from "#/base/button.tsx";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "#/base/menu.tsx";
import { SPEEDS } from "#/media/videoState.ts";

interface SpeedMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  /** What it is drawn in, where the page is not seen. */
  readonly container: RefObject<HTMLElement | null> | undefined;
  readonly speed: number;
  readonly onChange: (speed: number) => void;
}

/** How fast a video plays. */
export const SpeedMenu = ({ open, onOpenChange, container, speed, onChange }: SpeedMenuProps) => (
  <Menu open={open} onOpenChange={onOpenChange}>
    <MenuTrigger
      render={
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={`Speed: ${speed}×`}
          title="Speed"
          className="px-1 text-foreground/85 tabular-nums @max-[16rem]/player:hidden"
        />
      }
    >
      {speed}×
    </MenuTrigger>
    <MenuPopup side="top" align="center" container={container} className="min-w-24">
      <MenuRadioGroup value={speed} onValueChange={onChange}>
        {SPEEDS.map((one) => (
          <MenuRadioItem key={one} value={one} closeOnClick>
            {one}×
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </MenuPopup>
  </Menu>
);
