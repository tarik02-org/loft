import { useDecideFailover } from "@loft/client/queries/threads";
import { failureInWords } from "@loft/client/notices/modelFailure";
import { partId } from "@loft/domain/SettingsPart";
import type { PendingFailover, ThreadId } from "@loft/domain/Thread";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { Button } from "@loft/ui/button";
import { useNowSecond } from "@loft/ui/useNow";
import { wakeTime } from "@loft/utils/wallClock";
import { ArrowRightLeftIcon } from "lucide-react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

interface FailoverCardProps {
  readonly threadId: ThreadId;
  readonly pending: PendingFailover;
}

/** Counts down until a backup takes over. That a thread waits is said as for its turn: see `useModelWait`. */
export function FailoverCard({ threadId, pending }: FailoverCardProps) {
  const { phase, until, deadline, model, name, reason } = pending;
  const decide = useDecideFailover(threadId, pending.id);
  const now = useNowSecond();
  const seconds = Math.ceil((deadline - now) / 1000);
  const isCounting = phase === "countdown" && seconds > 0;

  const action = (decision: "switch" | "wait" | "stop", failed: string) => ({
    disabled: decide.isPending,
    isBusy: decide.isPending && decide.variables === decision,
    onClick: () => {
      decide.mutate(decision, { failed });
    },
  });

  return (
    <div className="mx-auto mb-2 flex max-w-(--chat-content-max-width) flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
      <div className="flex min-w-0 grow items-start gap-2 text-sm wrap-anywhere">
        <ArrowRightLeftIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <div>
          <div className="font-medium tabular-nums">
            <span role="status">Switching to {name}</span>
            {isCounting && <span role="timer">{` in ${seconds}s`}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            {model} · {failureInWords(reason)}
            {isCounting &&
              (until === null ? (
                <>
                  {" "}
                  · Reset in{" "}
                  <SettingsLink className="underline" section={PROVIDERS} row={partId("providerHealth")}>
                    Settings
                  </SettingsLink>
                </>
              ) : (
                ` · Reset at ${wakeTime(until, now)}`
              ))}
          </div>
        </div>
      </div>

      {isCounting && (
        <div
          role="presentation"
          className="flex flex-wrap items-center gap-1.5"
          // The message field shrinks as it loses the focus, and the button would be gone from under the press.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          <Button size="xs" {...action("switch", "Couldn't switch models")}>
            Switch now
          </Button>
          <Button size="xs" variant="outline" {...action("wait", "Couldn't wait for reset")}>
            Wait for reset
          </Button>
          <Button size="xs" variant="ghost" {...action("stop", "Couldn't stop the thread")}>
            Stop thread
          </Button>
        </div>
      )}
    </div>
  );
}
