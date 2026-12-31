import { usePluginActions } from "@loft/client/plugins/plugins";
import { withWords, wordsOf } from "@loft/client/equipment/ofThread";
import { sinceWhen } from "@loft/client/projects/waiting";
import type { Waiting } from "@loft/client/projects/waiting";
import { sizeWords } from "@loft/client/equipment/machines";
import { useEnvironments, useMachines, useModels, useProjects, useThreads } from "@loft/client/queries/lists";
import { asked } from "@loft/client/requests/requests";
import type { Project } from "@loft/domain/Project";
import type { Machine } from "@loft/domain/Machine";
import type { Ask } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import type { MenuAction, MenuEntry } from "@loft/ui/ContextMenu";
import { MakerMark } from "@loft/ui/MakerMark";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import { CpuIcon, FolderIcon, MemoryStickIcon, ServerIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cardOfThread } from "#/components/cards/PhoneCard.tsx";
import { Holding } from "#/components/phone/Holding.tsx";
import { SwipeRow } from "#/components/phone/SwipeRow.tsx";
import { useThreadMenu } from "#/components/projects/menus.ts";
import { ThreadName } from "#/components/projects/ThreadName.tsx";
import { Marker } from "#/components/sidebar/marks.tsx";

interface PhoneRowProps {
  /** What it is known by as it goes to another place of its list. */
  readonly name: string;
  readonly title: string;
  /** The thread that is called so, if it is one. */
  readonly speaksFor?: Thread["id"] | undefined;
  readonly to: Pick<LinkProps, "to" | "params" | "search">;
  /** In the room before the title. */
  readonly mark?: ReactNode;
  readonly fold?: ReactNode;
  readonly isProject?: boolean;
  /** Behind the title, where that room is taken. */
  readonly after?: ReactNode;
  readonly time?: string | undefined;
  /** Below the title, and at the end of that line. */
  readonly below?: ReactNode;
  readonly aside?: ReactNode;
  /** Whether it has something for the person. */
  readonly isPressing?: boolean;
  /** Fainter than the others, as it will be out of the list soon. */
  readonly isLeaving?: boolean;
  /** What a finger that stays on it brings. */
  readonly entries: () => ReadonlyArray<MenuEntry>;
  readonly quick?: () => ReadonlyArray<MenuAction>;
  readonly card?: ComponentProps<typeof Holding>["card"];
  /** What a finger that draws it aside uncovers, some of which may open the menu. */
  readonly swipe?: (more: () => void) => Omit<ComponentProps<typeof SwipeRow>, "children">;
}

/** A row for a finger, of two lines: what it is and how it does, and below that what there is to know of it. */
export function PhoneRow({
  name,
  title,
  speaksFor,
  to,
  mark,
  fold,
  isProject = false,
  after,
  time,
  below,
  aside,
  isPressing = false,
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
        "flex min-h-14 gap-2.5 rounded-(--control-radius) px-2 py-2 text-muted-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent",
        isLeaving && "opacity-60",
      )}
    >
      <span className="flex h-6 w-4.5 shrink-0 items-center justify-center">{mark}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-base leading-6">
          {isProject && <FolderIcon aria-label="Project" className="size-4 shrink-0 text-faint-foreground" />}
          <ThreadName of={speaksFor} className={cn("min-w-0 truncate", isPressing && "font-medium text-foreground")}>
            {title}
          </ThreadName>
          {after}
          {time !== undefined && (
            <span className="ms-auto shrink-0 text-sm text-faint-foreground tabular-nums">{time}</span>
          )}
        </span>
        <span className="group/below flex items-center gap-1.5 text-sm text-faint-foreground">
          {below}
          {aside !== undefined && <span className="ms-auto flex shrink-0 gap-2">{aside}</span>}
        </span>
      </span>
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

/** What is cut in the line below a title before anything else there is. */
export const GIVES_WAY = "min-w-0 shrink-[1000000] truncate";

interface Sandbox extends Pick<Machine["spec"], "cpus" | "memoryMb"> {
  readonly name: string;
}

/** How large the largest one is, and how many more there are. A part that has no room is left out whole. */
function Sizes({ sandboxes }: { readonly sandboxes: ReadonlyArray<Sandbox> }) {
  const all = sandboxes.toSorted((one, other) => other.memoryMb - one.memoryMb || other.cpus - one.cpus);
  const [largest] = all;
  if (largest === undefined) {
    return null;
  }
  const { cpus, memory } = sizeWords(largest);
  return (
    <span
      role="img"
      aria-label={all.map((one) => `${one.name}, ${sizeWords(one).cpus} CPU, ${sizeWords(one).memory}`).join("; ")}
      // The first part too can only go to the line below, which is not seen, if something is before it.
      className="-ms-1.5 flex h-lh min-w-0 shrink-[1000000000000] flex-wrap content-start gap-x-1.5 overflow-hidden tabular-nums before:h-lh *:flex *:h-lh *:shrink-0 *:items-center *:gap-1 *:whitespace-nowrap"
    >
      <span>
        <CpuIcon className="size-3.5" />
        {cpus}
      </span>
      <span>
        <MemoryStickIcon className="size-3.5" />
        {memory}
      </span>
      {all.length > 1 && <span>+{all.length - 1}</span>}
    </span>
  );
}

/** Where a thread works, and with what model. A sandbox has a name that nobody chose, so its size stands for it. */
export function WorksWith({ thread, project }: { readonly thread: Thread; readonly project: Project }) {
  const threads = useThreads();
  const projects = useProjects();
  const environments = useEnvironments();
  const machines = useMachines();
  const models = useModels();
  const { environmentIds } = withWords(project, wordsOf(thread, { threads, projects, environments }), environments);
  const places = environments
    .filter(({ id, isTurnedOff }) => isTurnedOff !== true && environmentIds.includes(id))
    .map(({ id, name }) => ({ name, spec: machines.find(({ environmentId }) => environmentId === id)?.spec }));
  const names = places.flatMap(({ name, spec }) => (spec === undefined ? [name] : []));
  const sandboxes = places.flatMap(({ name, spec }) => (spec === undefined ? [] : [{ name, ...spec }]));
  const model = models.find(({ id }) => id === thread.model);
  return (
    <>
      {names.length > 0 && (
        <>
          <ServerIcon aria-hidden className="size-3.5 shrink-0" />
          <span className={GIVES_WAY}>{names.join(", ")}</span>
        </>
      )}
      <Sizes sandboxes={sandboxes} />
      {model !== undefined && (
        <span role="img" aria-label={model.name} className="flex shrink-0">
          <MakerMark vendor={model.vendor} className="size-3.5" />
        </span>
      )}
    </>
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
      isPressing
      title={thread.title}
      speaksFor={thread.id}
      to={toThread(thread)}
      mark={<Marker mark="needsYou" />}
      time={Elapsed.since(sinceWhen(waiting), now)}
      entries={useThreadMenu(thread)}
      card={cardOfThread(thread)}
      below={
        <span className="min-w-0 truncate text-warning-foreground">
          {request === undefined
            ? "A command is waiting for your input"
            : (askedFirst(request.ask) ?? asked(request.ask, actions))}
        </span>
      }
    />
  );
}
