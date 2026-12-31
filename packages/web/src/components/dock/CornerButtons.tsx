import { useShortcuts, withKeys } from "@loft/client/commands/context";
import type { CommandId } from "@loft/client/commands/catalog";
import type { Aside } from "@loft/client/tabs/asides";
import { Button } from "@loft/ui/button";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { cn } from "@loft/ui/utils";
import type { DockviewGroupPanel } from "dockview-react";
import { PanelBottomIcon, PanelRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useProject } from "#/components/dock/DockContext.tsx";
import { useTerminals } from "#/components/dock/useTerminals.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { focusActive, showOrHideBottom, showOrHideSide } from "#/dock/opening.ts";
import { useAside, useIsCorner } from "#/dock/useArrangement.ts";

interface AsideButtonProps {
  readonly dock: Arrangement;
  readonly aside: Aside;
  readonly name: string;
  readonly keysOf: CommandId;
  readonly canOpen?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

function AsideButton({ dock, aside, name, keysOf, canOpen = true, onPress, children }: AsideButtonProps) {
  const state = useAside(dock, aside);
  const { labelOf } = useShortcuts();
  const isShown = state === "shown" || state === "alone";
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={state === "waiting" ? `${name}. Something new is there` : name}
      aria-expanded={isShown}
      disabled={state === "alone" || (state === "none" && !canOpen)}
      title={withKeys(name, labelOf(keysOf))}
      className={cn("relative", isShown && "bg-accent text-foreground")}
      onClick={onPress}
    >
      {children}
      {state === "waiting" && <ButtonDot tone="new" />}
    </Button>
  );
}

function Buttons({ dock }: { readonly dock: Arrangement }) {
  const terminals = useTerminals(dock, useProject());
  return (
    <>
      <AsideButton
        dock={dock}
        aside="bottom"
        name="Bottom panel"
        keysOf="terminal.toggle"
        canOpen={terminals.hasAny()}
        onPress={() => {
          if (!showOrHideBottom(dock)) {
            terminals.openAtBottom();
          }
        }}
      >
        <PanelBottomIcon />
      </AsideButton>
      <AsideButton
        dock={dock}
        aside="side"
        name="Side panel"
        keysOf="side.toggle"
        onPress={() => {
          showOrHideSide(dock);
          focusActive(dock);
        }}
      >
        <PanelRightIcon />
      </AsideButton>
    </>
  );
}

/** The last ones of the strip at the upper right, so that they are in one place whatever is open. */
export const CornerButtons = ({ dock, group }: { readonly dock: Arrangement; readonly group: DockviewGroupPanel }) =>
  useIsCorner(dock, group) ? <Buttons dock={dock} /> : null;
