import { showHidden } from "@loft/domain/hiddenText";
import type { ThreadId } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { carrying } from "@loft/plugin/kit/carried";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { GlanceRow } from "@loft/ui/glance";
import { useNow } from "@loft/ui/useNow";
import { wakeTime } from "@loft/utils/wallClock";

import { ShownWait } from "#/components/waits/ShownWait.tsx";
import type { Ways } from "#/components/waits/ShownWait.tsx";

interface WaitRowProps {
  readonly threadId: ThreadId;
  readonly wait: WaitsFor;
  readonly ways: Ways;
  /** Whether it does not come for now, as the thread is put away. */
  readonly isPaused?: boolean;
}

/** One thing that a thread waits for, in a line of its own. */
export function WaitRow({ threadId, wait, ways, isPaused = false }: WaitRowProps) {
  const now = useNow();
  return (
    <ShownWait threadId={threadId} wait={wait} ways={ways}>
      {({ icon: Icon, open, entries, tip, problem, mention }) => {
        const name = showHidden(wait.name);
        const looks = {
          icon: <Icon aria-hidden />,
          tip: problem ?? tip,
          detail: isPaused ? (
            "Paused"
          ) : problem === undefined ? (
            wait.at !== undefined && wait.at > now && wakeTime(wait.at, now)
          ) : (
            <span className="text-error-foreground">Can't receive</span>
          ),
        };
        return open === undefined ? (
          <MenuButton entries={entries} render={<GlanceRow {...looks} />}>
            {name}
          </MenuButton>
        ) : (
          <ContextMenu entries={() => entries} render={<div />}>
            <GlanceRow {...looks} onClick={open} onCarry={mention && carrying(mention)}>
              {name}
            </GlanceRow>
          </ContextMenu>
        );
      }}
    </ShownWait>
  );
}
