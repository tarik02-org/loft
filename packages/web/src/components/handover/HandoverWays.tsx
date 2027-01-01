import { useHandoverChoice } from "@loft/client/choosing/handoverChoice";
import { useSettingsFor } from "@loft/client/queries/together";
import { takesLabel } from "@loft/client/timeline/handoverWords";
import type { HandoverPreview } from "@loft/domain/Handover";
import type { Model } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { Select } from "@loft/ui/select";

import { useProject } from "#/components/dock/DockContext.tsx";
import { Looked } from "#/components/handover/Looked.tsx";

interface HandoverWaysProps {
  readonly threadId: Thread.ThreadId;
  readonly preview: HandoverPreview;
  /** Those that the thread may use. */
  readonly models: ReadonlyArray<Model>;
  /** Whether what it takes is said beside it already. */
  readonly isPriced?: boolean;
}

/** What an engine gets that does not know the conversation, and in which other ways that can be. */
export function HandoverWays({ threadId, preview, models, isPriced = false }: HandoverWaysProps) {
  const { taken, away, isBusy, select, onOptions } = useHandoverChoice(threadId, preview);
  const { handover, handoverOptions } = useSettingsFor(useProject());
  const { engine, way } = preview;

  return taken === undefined ? null : (
    <div className="grid gap-1.5 text-xs">
      {away !== undefined && (
        <p className="text-pretty text-warning-foreground">
          {away.name} needs the plugin “{away.plugin}”, which is off.
        </p>
      )}
      <p aria-live="polite" className="text-pretty">
        <Looked way={way} plain={`${engine}: ${taken.name}`}>
          {({ Before }) => Before && <Before engine={engine} details={taken.details} />}
        </Looked>
      </p>
      <Looked way={way} plain={null}>
        {({ Options }) =>
          Options && (
            <Options
              value={taken.options}
              models={models}
              isDisabled={isBusy || handoverOptions.get(way)?.source.enforced === true}
              onChange={onOptions}
            />
          )
        }
      </Looked>
      <div className="flex items-center justify-between gap-3">
        {!isPriced && <span className="shrink-0 text-muted-foreground tabular-nums">{takesLabel(taken)}</span>}
        <Select
          aria-label="How the thread is handed off"
          className={isPriced ? "w-full" : "min-w-0"}
          disabled={isBusy || handover?.source.enforced === true}
          {...select}
        />
      </div>
    </div>
  );
}
