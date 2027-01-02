import { EllipsisIcon } from "lucide-react";
import type { RefObject } from "react";

import { Button } from "#/base/button.tsx";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "#/base/menu.tsx";

interface MoreMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  /** What it is drawn in, where the page is not seen. */
  readonly container: RefObject<HTMLElement | null> | undefined;
  readonly isLooping: boolean;
  readonly onLoop: () => void;
  readonly onStep: (by: 1 | -1) => void;
  /** Nothing where the browser has no picture in picture. */
  readonly onFloat: (() => void) | undefined;
  readonly download: (() => void) | undefined;
}

/** What is rarely wanted of a video, or has no room beside it. */
export const MoreMenu = (props: MoreMenuProps) => {
  const { open, onOpenChange, container, isLooping, onLoop, onStep, onFloat, download } = props;
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="More for this video"
            title="More"
            className="text-foreground/85"
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup side="top" align="end" container={container}>
        <MenuItem
          closeOnClick={false}
          onClick={() => {
            onStep(-1);
          }}
        >
          Previous frame <MenuShortcut>,</MenuShortcut>
        </MenuItem>
        <MenuItem
          closeOnClick={false}
          onClick={() => {
            onStep(1);
          }}
        >
          Next frame <MenuShortcut>.</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuCheckboxItem checked={isLooping} onCheckedChange={onLoop}>
          Loop
        </MenuCheckboxItem>
        {onFloat !== undefined && <MenuItem onClick={onFloat}>Picture in picture</MenuItem>}
        {download !== undefined && <MenuItem onClick={download}>Download</MenuItem>}
      </MenuPopup>
    </Menu>
  );
};
