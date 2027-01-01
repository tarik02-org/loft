import * as Thread from "@loft/domain/Thread";
import { waitsWhile } from "@loft/domain/WaitsFor";
import type { WaitsFor as Wait } from "@loft/domain/WaitsFor";
import { MenuButton } from "@loft/ui/ContextMenu";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { useNow } from "@loft/ui/useNow";
import { FastForwardIcon } from "lucide-react";

import { useWaitsOf } from "@loft/client/queries/lists";
import { usePutAway } from "#/components/waits/usePutAway.ts";
import { useUpdateThread } from "@loft/client/queries/threads";
import { useThreadGlance } from "#/components/glance/GlanceContext.ts";
import { keyOfWait } from "@loft/client/timeline/awaited";
import { WaitRow } from "#/components/waits/WaitRow.tsx";
import { wakeTime } from "@loft/utils/wallClock";

/** What runs is in the block of that, and the turn of the thread itself is said above the message field. */
const isElsewhere = ({ _tag }: Wait) => _tag === "Call" || _tag === "Subagent" || _tag === "Turn";

/** What wakes a thread: a limit that is reset, events that it hears of, and what plugins have for it. */
export function WaitsFor({ thread }: { readonly thread: Thread.Thread }) {
  const { id: threadId } = thread;
  const waits = useWaitsOf(threadId);
  const isPutAway = usePutAway(threadId) !== undefined;
  const waking = waitsWhile(waits, { isPutAway });
  const now = useNow();
  const own = Thread.activeSettings(thread, now);
  const update = useUpdateThread(threadId);
  const ways = useThreadGlance();
  return (
    <GlanceRows
      rows={[
        ...waits
          .filter((one) => !isElsewhere(one))
          .map((one) => (
            <WaitRow key={keyOfWait(one)} threadId={threadId} wait={one} ways={ways} isPaused={!waking.includes(one)} />
          )),
        ...(own?.settings.eventWakesPerHour === undefined && own?.settings.eventWakesPerMinute === undefined
          ? []
          : [
              <MenuButton
                key="more"
                entries={[
                  {
                    label: "Restore the limit",
                    onSelect: () => {
                      update.mutate({ settings: null }, { failed: "Couldn't restore the limit" });
                    },
                  },
                ]}
                render={
                  <GlanceRow icon={<FastForwardIcon aria-hidden />} detail={`until ${wakeTime(own.until, now)}`} />
                }
              >
                Higher wake-up limit
              </MenuButton>,
            ]),
      ]}
      of="things"
    />
  );
}
