import { usePluginActions } from "@loft/client/plugins/plugins";
import { sinceWhen } from "@loft/client/projects/waiting";
import type { Waiting } from "@loft/client/projects/waiting";
import { useProjectById } from "@loft/client/queries/lists";
import { asked } from "@loft/client/requests/requests";
import type { Ask } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import type { MenuAction, MenuEntry } from "@loft/ui/ContextMenu";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";

import { cardOfThread } from "#/components/cards/PhoneCard.tsx";
import { Holding } from "#/components/phone/Holding.tsx";
import { SwipeRow } from "#/components/phone/SwipeRow.tsx";
import { useThreadMenu } from "#/components/projects/menus.ts";
import { detailsOf } from "#/components/rows/Equipment.tsx";
import { RowContent } from "#/components/rows/RowContent.tsx";
import { useRowLayout } from "#/components/rows/layout.ts";
import { Sign } from "#/components/sidebar/marks.tsx";

interface PhoneRowProps {
  /** What it is known by as it goes to another place of its list. */
  readonly name: string;
  readonly title: string;
  readonly children: ReactNode;
  readonly to: Pick<LinkProps, "to" | "params" | "search">;
  readonly fold?: ReactNode;
  /** Fainter than the others, as it will be out of the list soon. */
  readonly isLeaving?: boolean;
  /** What a finger that stays on it brings. */
  readonly entries: () => ReadonlyArray<MenuEntry>;
  readonly quick?: () => ReadonlyArray<MenuAction>;
  readonly card?: ComponentProps<typeof Holding>["card"];
  /** What a finger that draws it aside uncovers, some of which may open the menu. */
  readonly swipe?: (more: () => void) => Omit<ComponentProps<typeof SwipeRow>, "children">;
}

export function PhoneRow({
  name,
  title,
  to,
  fold,
  children,
  isLeaving = false,
  entries,
  quick,
  card,
  swipe,
}: PhoneRowProps) {
  const row = (
    <Link
      {...to}
      draggable={false}
      className={cn(
        "flex min-h-14 items-center gap-2.5 rounded-(--control-radius) px-2 py-2 text-muted-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent",
        isLeaving && "opacity-60",
      )}
    >
      {children}
    </Link>
  );

  return (
    <Holding name={name} title={title} entries={entries} quick={quick} card={card}>
      {(open) =>
        swipe === undefined ? (
          row
        ) : (
          <SwipeRow {...swipe(open)}>
            {row}
            {fold}
          </SwipeRow>
        )
      }
    </Holding>
  );
}

export const toThread = ({ id }: Pick<Thread, "id">) =>
  ({ to: "/threads/$threadId", params: { threadId: id }, search: {} }) as const;

export function ShortRow({
  title,
  thread,
  mark,
  time,
  below,
}: {
  readonly title: string;
  readonly thread?: Thread;
  readonly mark: ReactNode;
  readonly time?: string;
  readonly below: ReactNode;
}) {
  const [layout] = useRowLayout("mobile");
  const project = useProjectById(thread?.projectId);

  return (
    <RowContent
      surface="mobile"
      layout={layout}
      title={title}
      speaksFor={thread?.id}
      isPressing={thread?.unread === true}
      status={mark}
      time={time}
      outcome={below}
      {...(project === undefined ? {} : detailsOf(project, thread))}
    />
  );
}

/** Of several questions the first one, as they are asked one after the other. */
const askedFirst = (ask: Ask) => (ask._tag === "Questions" ? ask.questions[0]?.question : undefined);

/** One that waits for the person, with what it asks. */
export function WaitingRow({ waiting, now }: { readonly waiting: Waiting; readonly now: number }) {
  const { thread, request } = waiting;
  const actions = usePluginActions();

  return (
    <PhoneRow
      name={`waiting:${thread.id}`}
      title={thread.title}
      to={toThread(thread)}
      entries={useThreadMenu(thread)}
      card={cardOfThread(thread)}
    >
      <ShortRow
        thread={thread}
        title={thread.title}
        mark={<Sign stand={{ state: "needsYou", unread: thread.unread, result: thread.result }} />}
        time={Elapsed.since(sinceWhen(waiting), now)}
        below={
          <span className="min-w-0 truncate text-warning-foreground">
            {request === undefined
              ? thread.result === "blocked"
                ? "Blocked"
                : "A command is waiting for your input"
              : (askedFirst(request.ask) ?? asked(request.ask, actions))}
          </span>
        }
      />
    </PhoneRow>
  );
}
