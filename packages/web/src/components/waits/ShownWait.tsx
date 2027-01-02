import { showHidden } from "@loft/domain/hiddenText";
import type { CallId } from "@loft/domain/CallId";
import type { Mention } from "@loft/domain/Mention";
import type { ThreadId } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { Listed } from "@loft/plugin/web/Listed";
import { DialogPresence } from "@loft/ui/dialogs";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import {
  BotIcon,
  BoxesIcon,
  CalendarClockIcon,
  HourglassIcon,
  InboxIcon,
  MessagesSquareIcon,
  PlayIcon,
  RadioTowerIcon,
  SquareIcon,
  TerminalIcon,
  UnplugIcon,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useState } from "react";

import { NOT_STARTED, NOT_STOPPED, TURN } from "@loft/client/projects/turnWords";
import { useSubscriptions, useThreadAtHand } from "@loft/client/queries/lists";
import { useEndSubscription } from "@loft/client/queries/subscriptions";
import {
  useContinue,
  useEndCall,
  useResumeAtReset,
  useStartNow,
  useStop,
  useWakeNow,
} from "@loft/client/queries/threads";
import { SubscriptionsDialog } from "#/components/kit/laterDialogs.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** One thing that will wake a thread, as it is shown wherever that is. */
interface Shown {
  readonly icon: ComponentType<{ readonly className?: string; readonly "aria-hidden"?: true }>;
  /** Leads to it; nothing where there is no more to see. */
  readonly open?: () => void;
  readonly entries: ReadonlyArray<MenuEntry>;
  /** More about it than its name. */
  readonly tip?: string;
  /** Why it may not come. */
  readonly problem?: string;
  /** What a message speaks of when it is dragged there; nothing if it cannot be. */
  readonly mention?: Mention;
}

/** Where the things of a thread lead. */
export interface Ways {
  readonly openThread: (id: ThreadId) => void;
  readonly openCommand: (id: CallId) => void;
}

interface Of<Wait> {
  readonly threadId: ThreadId;
  readonly wait: Wait;
  readonly ways: Ways;
  readonly children: (shown: Shown) => ReactNode;
}
type Tagged<Tag extends WaitsFor["_tag"]> = Extract<WaitsFor, { readonly _tag: Tag }>;

function OtherThread({ wait: { threadId, name, _tag }, ways, children }: Of<Tagged<"Subagent" | "Thread">>) {
  const stop = useStop(threadId);
  const title = useThreadAtHand(threadId)?.title ?? name;
  return children({
    mention: { kind: "thread", id: threadId, label: title },
    icon: _tag === "Subagent" ? BotIcon : MessagesSquareIcon,
    open: () => {
      ways.openThread(threadId);
    },
    entries: [
      {
        label: "Stop",
        icon: SquareIcon,
        disabled: stop.isPending,
        onSelect: () => {
          stop.mutate(undefined, { failed: `Couldn't stop “${name}”` });
        },
      },
    ],
  });
}

function LeftCall({ threadId, wait: { callId, name }, ways, children }: Of<Tagged<"Call">>) {
  const end = useEndCall(threadId);
  return children({
    icon: TerminalIcon,
    open: () => {
      ways.openCommand(callId);
    },
    entries: [
      {
        label: "Stop",
        icon: SquareIcon,
        disabled: end.isPending,
        onSelect: () => {
          end.mutate(callId, { failed: `Couldn't stop “${name}”` });
        },
      },
    ],
  });
}

function Event({ threadId, wait: { subscriptionId }, children }: Of<Tagged<"Event">>) {
  const subscription = useSubscriptions().find(({ id }) => id === subscriptionId);
  const end = useEndSubscription();
  const [isOpen, setIsOpen] = useState(false);
  const problem = subscription?.problem?.message;
  return (
    <>
      {children({
        icon: problem === undefined ? RadioTowerIcon : UnplugIcon,
        ...(problem === undefined ? {} : { problem: showHidden(problem) }),
        ...(subscription === undefined ? {} : { tip: showHidden(subscription.note) }),
        open: () => {
          setIsOpen(true);
        },
        entries: [
          {
            label: "End",
            disabled: end.isPending,
            onSelect: () => {
              end.mutate(subscriptionId, { failed: "Couldn't end the subscription" });
            },
          },
        ],
      })}
      <DialogPresence>
        {isOpen ? (
          <SubscriptionsDialog
            threadId={threadId}
            onClose={() => {
              setIsOpen(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

function Limit({ threadId, wait: { model }, children }: Of<Tagged<"Limit">>) {
  const resume = useResumeAtReset(threadId);
  const stop = useStop(threadId);
  return children({
    icon: CalendarClockIcon,
    entries: [
      // With a model its turn goes on already, and there is no plan to cancel.
      model === undefined
        ? {
            label: "Cancel resuming",
            onSelect: () => {
              resume.mutate(false, { failed: "Couldn't cancel resuming" });
            },
          }
        : {
            label: "Stop waiting",
            icon: SquareIcon,
            disabled: stop.isPending,
            onSelect: () => {
              stop.mutate(undefined, { failed: NOT_STOPPED });
            },
          },
    ],
  });
}

function Turn({ threadId, children }: Of<Tagged<"Turn">>) {
  const begin = useContinue(threadId);
  const startNow = useStartNow(threadId);
  const stop = useStop(threadId);
  // One in a turn waits at its provider, and one that has not begun for the agent that started it.
  const isInTurn = useThreadAtHand(threadId)?.state === "running";
  const start = isInTurn ? startNow : begin;
  return children({
    icon: HourglassIcon,
    entries: [
      {
        label: TURN.start,
        icon: PlayIcon,
        onSelect: () => {
          start.mutate(undefined, { failed: NOT_STARTED });
        },
      },
      {
        label: isInTurn ? "Stop waiting" : TURN.drop,
        icon: SquareIcon,
        onSelect: () => {
          stop.mutate(undefined, { failed: NOT_STOPPED });
        },
      },
    ],
  });
}

function Sandbox({ threadId, children }: Of<Tagged<"Sandbox">>) {
  const stop = useStop(threadId);
  return children({
    icon: BoxesIcon,
    entries: [
      {
        label: "Stop waiting",
        icon: SquareIcon,
        disabled: stop.isPending,
        onSelect: () => {
          stop.mutate(undefined, { failed: NOT_STOPPED });
        },
      },
    ],
  });
}

function Messages({ threadId, children }: Of<Tagged<"Messages">>) {
  const wake = useWakeNow(threadId);
  return children({
    icon: InboxIcon,
    entries: [
      {
        label: "Wake now",
        onSelect: () => {
          wake.mutate(undefined, { failed: "Couldn't wake the agent" });
        },
      },
    ],
  });
}

const PLAIN: Shown = { icon: HourglassIcon, entries: [] };

function OfPlugin({ wait: { plugin, id }, children }: Of<Tagged<"OfPlugin">>) {
  const by = addedAt(usePlugins().contributed, Listed, "wakes").find((one) => one.plugin === plugin)?.thing;
  const [isOpen, setIsOpen] = useState(false);
  if (by === undefined) {
    return children(PLAIN);
  }
  const { Thing, Dialog } = by;
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      <PluginBoundary plugin={plugin} instead={children(PLAIN)}>
        <Thing id={id}>
          {(thing) =>
            children({
              ...(Dialog === undefined
                ? {}
                : {
                    open: () => {
                      setIsOpen(true);
                    },
                  }),
              ...thing,
            })
          }
        </Thing>
      </PluginBoundary>
      <DialogPresence>
        {isOpen && Dialog !== undefined ? (
          <PluginDialog plugin={plugin} onClose={close}>
            <Dialog id={id} onClose={close} />
          </PluginDialog>
        ) : undefined}
      </DialogPresence>
    </>
  );
}

/** Draws `children` with how one thing is shown that a thread waits for, where it leads, and what ends it. */
export function ShownWait({ wait, ...rest }: Of<WaitsFor>) {
  switch (wait._tag) {
    case "Subagent":
    case "Thread":
      return <OtherThread wait={wait} {...rest} />;
    case "Call":
      return <LeftCall wait={wait} {...rest} />;
    case "Event":
      return <Event wait={wait} {...rest} />;
    case "Turn":
      return <Turn wait={wait} {...rest} />;
    case "Limit":
      return <Limit wait={wait} {...rest} />;
    case "Messages":
      return <Messages wait={wait} {...rest} />;
    case "Sandbox":
      return <Sandbox wait={wait} {...rest} />;
    case "OfPlugin":
      return <OfPlugin wait={wait} {...rest} />;
  }
}
