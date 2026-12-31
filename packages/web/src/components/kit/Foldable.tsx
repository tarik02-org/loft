import { Collapsible } from "@loft/ui/Collapsible";
import { useState } from "react";
import type { ComponentProps } from "react";

/** A long text that begins folded each time. */
export function Foldable(props: Pick<ComponentProps<typeof Collapsible>, "className" | "folded" | "children">) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Collapsible
      {...props}
      expanded={expanded}
      onToggle={() => {
        setExpanded(!expanded);
      }}
    />
  );
}
