import type { ProjectId } from "@loft/domain/Project";
import { makePluginContext } from "@loft/plugin/client/shared";
import { Tip } from "@loft/ui/Tip";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { cn } from "@loft/ui/utils";
import * as JsonText from "@loft/utils/JsonText";
import type * as Schema from "effect/Schema";
import { useStore } from "zustand";
import type { StoreApi } from "zustand";

import { useCount } from "../client/automation.ts";
import type { SourceForm } from "../contract/SourceForms.ts";

const { within: withinForms, useShared } = makePluginContext<{
  readonly forms: StoreApi<ReadonlyArray<SourceForm>>;
}>();
export { withinForms };

/** The fields of what the plugins that run now can look at. */
export const useSourceForms = (): ReadonlyArray<SourceForm> => useStore(useShared().forms);

/** A host is asked for what somebody writes, and counts how often. */
const PAUSE_MILLISECONDS = 600;

interface SourcePartProps {
  readonly source: string;
  readonly projectId: ProjectId | null;
  readonly wanted: Schema.Json | undefined;
  readonly onChange: (wanted: Schema.Json | undefined) => void;
}

/** What an automation looks at, with how much is there already. */
export function SourcePart({ source, projectId, wanted, onChange }: SourcePartProps) {
  const form = useSourceForms().find(({ id }) => id === source);
  if (form === undefined) {
    return <p className="text-sm text-muted-foreground">The plugin that checks this isn't running.</p>;
  }
  const { Fields } = form;
  return projectId === null ? (
    <p className="text-sm text-muted-foreground">
      Choose a project below first. You can only check what its threads can use.
    </p>
  ) : (
    <div className="grid gap-1.5">
      <Fields key={projectId} projectId={projectId} wanted={wanted} onChange={onChange} />
      <Count source={source} projectId={projectId} wanted={wanted} />
    </div>
  );
}

function Count({
  source,
  projectId,
  wanted,
}: Omit<SourcePartProps, "onChange" | "projectId"> & { readonly projectId: ProjectId }) {
  const now = wanted === undefined ? "" : JsonText.of(wanted);
  const settled = useSettledDown(now, PAUSE_MILLISECONDS);
  const { data, error } = useCount({ projectId, source, wanted }, now !== "" && now === settled);
  const isKnown = now !== "" && now === settled;
  const says = !isKnown
    ? ""
    : error !== null
      ? error.message
      : data === undefined
        ? ""
        : `${data} there now. Only new ones count.`;
  return (
    // Its line is there from the start, so that nothing moves as the answer comes.
    <Tip says={says} whenCut>
      <p
        aria-live="polite"
        className={cn(
          "h-4 truncate text-xs",
          isKnown && error !== null ? "text-error-foreground" : "text-muted-foreground",
        )}
      >
        {says}
      </p>
    </Tip>
  );
}
