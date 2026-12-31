import { Choice } from "@loft/ui/Choice";
import { useIsAway } from "@loft/plugin/client/known";
import { Said } from "@loft/ui/parts";
import { ListOutline } from "@loft/ui/Outline";
import { Trouble } from "@loft/ui/Trouble";
import type { ReactNode } from "react";

import type { ItemList } from "../contract/Forge.ts";

export const Nothing = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex h-full bg-background">
    <Said>
      <span className="grid justify-items-center gap-3">{children}</span>
    </Said>
  </div>
);

/** In the place of what was not read yet, which is a list if nothing else is said. */
export function Unread({ error, what = "This list" }: { readonly error: Error | null; readonly what?: string }) {
  const isAway = useIsAway();
  if (isAway) {
    return (
      <div className="flex min-h-48 flex-1 [container-type:size]">
        <Trouble kind="offline" says={`${what} can't be shown while offline`} />
      </div>
    );
  }
  return error === null ? <ListOutline /> : <Said error>{error.message}</Said>;
}

const STATES = [
  { id: "open", name: "Open" },
  { id: "closed", name: "Closed" },
] as const satisfies ReadonlyArray<{ readonly id: ItemList; readonly name: string }>;

interface StateChoiceProps {
  readonly value: ItemList;
  readonly onChange: (value: ItemList) => void;
}

export const StateChoice = (props: StateChoiceProps) => <Choice label="Which" options={STATES} {...props} />;
