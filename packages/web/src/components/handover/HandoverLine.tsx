import type { Model } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";

import { useHandoverPreview } from "@loft/client/queries/handover";
import { HandoverWays } from "#/components/handover/HandoverWays.tsx";

interface HandoverLineProps {
  readonly threadId: Thread.ThreadId;
  /** Those that the thread may use. */
  readonly models: ReadonlyArray<Model>;
}

/** What the next message brings about, below the models. Nothing where nothing is handed over, or hardly anything. */
export function HandoverLine({ threadId, models }: HandoverLineProps) {
  const preview = useHandoverPreview(threadId);
  return preview === undefined || preview === null ? null : (
    <div className="border-t border-border/70 bg-muted/40 px-3 py-2">
      <HandoverWays threadId={threadId} preview={preview} models={models} />
    </div>
  );
}
