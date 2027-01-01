import { useDecideFailover } from "@loft/client/queries/threads";
import { partId } from "@loft/domain/SettingsPart";
import type { FailureKind, PendingFailover, ThreadId } from "@loft/domain/Thread";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { Button } from "@loft/ui/button";
import { wakeTime } from "@loft/utils/wallClock";
import { ArrowRightLeftIcon, ClockIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

const reasons: Partial<Record<FailureKind, string>> = {
  transient: "Temporary failure",
  rate_limit: "Rate limit reached",
  quota: "Quota used up",
  overloaded: "Provider overloaded",
  auth: "Sign-in failed",
};

interface FailoverCardProps {
  readonly threadId: ThreadId;
  readonly pending: PendingFailover;
}

export function FailoverCard({ threadId, pending }: FailoverCardProps) {
  const { phase, until, deadline, model, name, reason } = pending;
  const decide = useDecideFailover(threadId, pending.id);
  const [now, setNow] = useState(() => Date.now());
  const seconds = Math.ceil((deadline - now) / 1000);
  const isCounting = phase === "countdown" && seconds > 0;
  const isWaiting = phase === "waiting";
  const Icon = isWaiting ? ClockIcon : ArrowRightLeftIcon;

  useEffect(() => {
    if (!isCounting) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isCounting]);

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
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <div>
          <div className="font-medium tabular-nums">
            <span role="status">{isWaiting ? "Waiting for reset" : `Switching to ${name}`}</span>
            {isCounting && <span role="timer">{` in ${seconds}s`}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            {model} · {reasons[reason] ?? "Provider unavailable"}
            {(isWaiting || isCounting) &&
              (until === null ? (
                <>
                  {" "}
                  · Reset in{" "}
                  <SettingsLink className="underline" section={PROVIDERS} row={partId("providerHealth")}>
                    Settings
                  </SettingsLink>
                </>
              ) : (
                ` · ${isWaiting ? "Retry" : "Reset"} at ${wakeTime(until, now)}`
              ))}
          </div>
        </div>
      </div>

      {(isCounting || isWaiting) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {isCounting && (
            <>
              <Button size="xs" {...action("switch", "Couldn't switch models")}>
                Switch now
              </Button>
              <Button size="xs" variant="outline" {...action("wait", "Couldn't wait for reset")}>
                Wait for reset
              </Button>
            </>
          )}
          <Button size="xs" variant="ghost" {...action("stop", "Couldn't stop the thread")}>
            Stop thread
          </Button>
        </div>
      )}
    </div>
  );
}
