import { PlusIcon } from "lucide-react";

import { Button } from "#/base/button.tsx";
import { MenuButton } from "#/base/ContextMenu.tsx";
import type { MenuEntry } from "#/base/ContextMenu.tsx";

interface AddButtonProps {
  /** What it adds to: the title of its section. */
  readonly to: string;
  /** What it does, or the ways that there are to choose from. */
  readonly adds: (() => void) | ReadonlyArray<MenuEntry>;
}

/** Adds one more to a section. */
export function AddButton({ to, adds }: AddButtonProps) {
  const label = `Add to ${to}`;
  const words = (
    <>
      <PlusIcon />
      Add
    </>
  );
  return typeof adds === "function" ? (
    <Button size="xs" variant="outline" aria-label={label} onClick={adds}>
      {words}
    </Button>
  ) : (
    <MenuButton entries={adds} render={<Button size="xs" variant="outline" aria-label={label} />}>
      {words}
    </MenuButton>
  );
}
