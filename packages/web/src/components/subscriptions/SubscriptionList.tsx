import { useBringThreads } from "@loft/client/queries/broughtThreads";
import { useProjects, useThreads } from "@loft/client/queries/lists";
import { useEndSubscription } from "@loft/client/queries/subscriptions";
import { subscribedTo } from "@loft/domain/loftEvents";
import { endOf, inLine, standingOf } from "@loft/client/waking/subscriptions";
import { LOFT } from "@loft/domain/Subscription";
import type { Subscription } from "@loft/domain/Subscription";
import { showHidden } from "@loft/domain/hiddenText";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Empty, Problem } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Link } from "@tanstack/react-router";

interface SubscriptionListProps {
  readonly subscriptions: ReadonlyArray<Subscription>;
  /** Whether each says which thread it is of. */
  readonly named?: boolean;
  readonly empty: string;
}

/** What threads wait for, with all that a person can do to it. */
export function SubscriptionList({ subscriptions, named = false, empty }: SubscriptionListProps) {
  useBringThreads(subscriptions.map(({ threadId }) => threadId));
  const threads = useThreads();
  const projects = useProjects();
  const now = useNow();
  const end = useEndSubscription();
  if (subscriptions.length === 0) {
    return <Empty>{empty}</Empty>;
  }
  const known = {
    threads: new Map(threads.map(({ id, title }) => [id, title])),
    projects: new Map(projects.map(({ id, name }) => [id, name])),
  };
  return (
    <>
      {subscriptions.map((subscription) => {
        const { id, server, note, by, state, threadId } = subscription;
        const title = showHidden(subscribedTo(subscription, known));
        const thread = named ? threads.find((one) => one.id === threadId) : undefined;
        const { tone, text } = standingOf(subscription, now);
        const facts = [
          server === LOFT ? undefined : inLine(subscription.arguments),
          by === "person" ? "Created by you" : "Created by the agent",
          state._tag === "Ended" ? undefined : endOf(subscription, now),
        ].filter((fact) => fact !== undefined && fact !== "");
        return (
          <SettingsRow
            key={id}
            id={id}
            title={title}
            description={
              <>
                {thread !== undefined && (
                  <Link
                    to="/threads/$threadId"
                    params={{ threadId }}
                    search={{ settings: undefined }}
                    className="block truncate text-foreground underline-offset-2 hover:underline"
                  >
                    {thread.title}
                  </Link>
                )}
                <Tip says={showHidden(note)} whenCut>
                  <span className="line-clamp-3 wrap-anywhere">{showHidden(note)}</span>
                </Tip>
                <span className="line-clamp-2 wrap-anywhere">{showHidden(facts.join(" · "))}</span>
                <span
                  className={cn(
                    "block wrap-anywhere",
                    { quiet: undefined, warning: "text-warning-foreground", error: "text-error-foreground" }[tone],
                  )}
                >
                  {text}
                </span>
              </>
            }
            control={
              state._tag === "Ended" ? undefined : (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`End ${title}`}
                    title="Stop waking the thread"
                    disabled={end.isPending}
                    onClick={() => {
                      end.mutate(id, { failed: SHOWN_HERE });
                    }}
                  >
                    End
                  </Button>
                </>
              )
            }
          />
        );
      })}
      <Problem error={end.error} />
    </>
  );
}
