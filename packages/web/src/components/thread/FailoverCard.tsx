import { useDecideFailover } from "@loft/client/queries/threads";
import { partId } from "@loft/domain/SettingsPart";
import { hasBackup } from "@loft/domain/Thread";
import type { FailureKind, PendingFailover, ThreadId } from "@loft/domain/Thread";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { Button } from "@loft/ui/button";
import { useNowSecond } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { ArrowRightLeftIcon, ClockIcon } from "lucide-react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

const reasons: Partial<Record<FailureKind, string>> = {
  transient: "Temporary failure",
  rate_limit: "Rate limit reached",
  quota: "Quota used up",
  overloaded: "Provider overloaded",
  auth: "Sign-in failed",
};

/** `in 2d`, and for less than a minute `soon`. */
const inWords = (until: number, now: number): string => {
  const time = Elapsed.since(now, until);
  return time === "now" ? "soon" : `in ${time}`;
};

interface FailoverCardProps {
  readonly threadId: ThreadId;
  readonly pending: PendingFailover;
}

export function FailoverCard({ threadId, pending }: FailoverCardProps) {
  const { phase, until, deadline, model, name, reason } = pending;
  const decide = useDecideFailover(threadId, pending.id);
  const now = useNowSecond();
  const seconds = Math.ceil((deadline - now) / 1000);
  const isCounting = phase === "countdown" && seconds > 0;
  const isWaiting = phase === "waiting";
  const Icon = isWaiting ? ClockIcon : ArrowRightLeftIcon;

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
            {isWaiting && until !== null && until > now && ` · ${wakeTime(until, now)}`}
          </div>
          <div className="text-xs text-muted-foreground">
            {model} · {reasons[reason] ?? "Provider unavailable"}
            {until === null
              ? (isWaiting || isCounting) && (
                  <>
                    {" "}
                    · Reset in{" "}
                    <SettingsLink className="underline" section={PROVIDERS} row={partId("providerHealth")}>
                      Settings
                    </SettingsLink>
                  </>
                )
              : isWaiting
                ? ` · ${until > now ? `Tries again ${inWords(until, now)}` : "Another thread tries it first"}`
                : isCounting && ` · Reset at ${wakeTime(until, now)}`}
          </div>
        </div>
      </div>

      {(isCounting || isWaiting) && (
        <div
          role="presentation"
          className="flex flex-wrap items-center gap-1.5"
          // The message field shrinks as it loses the focus, and the button would be gone from under the press.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          {(isCounting || hasBackup(pending)) && (
            <Button size="xs" className="max-w-full" {...action("switch", "Couldn't switch models")}>
              {isCounting ? "Switch now" : <span className="truncate">Switch to {name}</span>}
            </Button>
          )}
          {isCounting && (
            <Button size="xs" variant="outline" {...action("wait", "Couldn't wait for reset")}>
              Wait for reset
            </Button>
          )}
          <Button size="xs" variant="ghost" {...action("stop", "Couldn't stop the thread")}>
            Stop thread
          </Button>
        </div>
      )}
    </div>
  );
}
