import { useContext } from "react";

import { Collapsible } from "@loft/ui/Collapsible";
import { Highlighted } from "@loft/ui/Highlighted";
import { TimelineContext } from "#/components/timeline/context.ts";
import type { Call } from "@loft/client/timeline/callTexts";
import * as RowId from "@loft/client/timeline/rowId";

/** A command or a script, folded where it is long. */
export function CollapsibleCommand({
  of,
  code,
  language = "shellscript",
}: {
  readonly of: Call;
  readonly code: string;
  readonly language?: string;
}) {
  const { open } = useContext(TimelineContext);
  const id = RowId.command(of.call.callId);
  return (
    <div className="contents" data-find="">
      <Collapsible
        className="font-mono wrap-anywhere whitespace-pre-wrap text-foreground/85"
        folded="4lh"
        expanded={open.has(id)}
        onToggle={() => {
          open.toggle(id);
        }}
      >
        <Highlighted code={code} language={language} />
      </Collapsible>
    </div>
  );
}
