import { renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ThreadId } from "@loft/domain/Thread";
import type { SplitPreview } from "@loft/domain/SplitPreview";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { wakeTime } from "@loft/utils/wallClock";
import * as Effect from "effect/Effect";

import { loft } from "#/connection/rpc.ts";
import type { CommandId } from "#/commands/catalog.ts";
import { useShortcuts } from "#/commands/context.ts";
import { useProjectChanges } from "#/finding/projectChanges.ts";
import { useThreadChanges } from "#/finding/threadChanges.ts";
import { NOT_STARTED, NOT_STOPPED, TURN } from "#/projects/turnWords.ts";
import { firstOf } from "#/projects/threadList.ts";
import type { Branch, Whereabouts } from "#/projects/threadList.ts";
import { useThread } from "#/queries/broughtThreads.ts";
import { hasInside } from "#/finding/deleting.ts";
import { branchNow, knownNow } from "#/queries/together.ts";
import { useContinue, useForkThread, useStop, useUpdateThread } from "#/queries/threads.ts";
import { snoozeOptions } from "#/waking/snooze.ts";

/** Hooks need one where there is none. */
const NO_THREAD = ThreadId.make("");

/** What stands before each thing that can be done. */
export type Sign =
  | "events"
  | "fork"
  | "keep"
  | "link"
  | "mention"
  | "move"
  | "newInside"
  | "notify"
  | "pin"
  | "project"
  | "quiet"
  | "remove"
  | "rename"
  | "reopen"
  | "settle"
  | "snooze"
  | "start"
  | "stop"
  | "thread"
  | "unpin"
  | "unread"
  | "wake"
  | "write";

/** An entry of a menu, for the menus of `@loft/ui` as they are drawn here. */
export interface Doing<Icon> {
  readonly label: string;
  readonly icon?: Icon;
  readonly detail?: string;
  readonly keys?: string | undefined;
  readonly destructive?: boolean;
  /** For one that is on or off. */
  readonly isChecked?: boolean;
  readonly onSelect: () => void;
}
export type DoingEntry<Icon> =
  | Doing<Icon>
  | { readonly label: string; readonly icon?: Icon; readonly items: ReadonlyArray<Doing<Icon>> }
  | "separator"
  | false;

/** Without what others before have, by its name. */
const besides = <Icon>(
  entries: ReadonlyArray<Doing<Icon>>,
  before: ReadonlyArray<Doing<Icon>>,
): ReadonlyArray<Doing<Icon>> => entries.filter(({ label }) => !before.some((one) => one.label === label));

/** What is asked in a dialog. */
export type AskedOfRow =
  | { readonly kind: "rename"; readonly project: Project.Project }
  | { readonly kind: "move" | "snooze"; readonly projects: ReadonlyArray<Project.Project> }
  | { readonly kind: "makeProject"; readonly thread: Thread.Thread; readonly preview: SplitPreview }
  | { readonly kind: "renameThread"; readonly thread: Thread.Thread }
  | { readonly kind: "events"; readonly threadId: Thread.ThreadId };

/** How the app that is drawn here goes where a menu leads. */
export interface MenuWays<Icon> {
  /** Where the person is. */
  readonly at: Whereabouts;
  readonly icons: Readonly<Record<Sign, Icon>>;
  readonly links: {
    readonly thread: (id: Thread.ThreadId) => string;
    readonly project: (id: Project.ProjectId) => string;
  };
  readonly ask: (asked: AskedOfRow) => void;
  readonly copy: (text: string) => void;
  /** Puts it into the message that is written, if one is. */
  readonly mention: (mention: Mention) => void;
  /** Deletes these, and asks first where others are inside. */
  readonly remove: (projects: ReadonlyArray<Project.Project>) => void;
  readonly openThread: (id: Thread.ThreadId) => void;
  /** Begins a thread in a project. */
  readonly writeBeside: (id: Project.ProjectId) => void;
  /** Asks for the name of a project that is to be in another one. */
  readonly newInside: (id: Project.ProjectId) => void;
  /** Its page. */
  readonly openProject: (id: Project.ProjectId) => void;
  /** What is set for it, on that page. */
  readonly openSettings: (id: Project.ProjectId) => void;
  /** What plugins do with a thread at once. */
  readonly entriesOfThread: (id: Thread.ThreadId) => ReadonlyArray<Doing<Icon>>;
  /** What plugins ask about first, before they do it with a thread. */
  readonly setUpOfThread: (thread: Thread.Thread) => ReadonlyArray<Doing<Icon>>;
  readonly entriesOfProject: (project: Project.Project) => ReadonlyArray<Doing<Icon>>;
}

/** Whether its project has others beside it: alone it is a project of its own already. */
const hasBeside = ({ id, projectId }: Thread.Thread): boolean => {
  const { threads, older } = knownNow();
  return (
    threads.some((one) => one.projectId === projectId && one.parent === null && one.id !== id) ||
    older.some((one) => one.projectId === projectId && one.count > 1)
  );
};

/** Without those that are not there: a submenu has only what can be done. */
const actions = <Icon>(all: ReadonlyArray<Doing<Icon> | false>): ReadonlyArray<Doing<Icon>> =>
  all.filter((one) => one !== false);

const signed = <Icon>(
  { label, sign, onSelect }: { readonly label: string; readonly sign: Sign; readonly onSelect: () => void },
  icons: Readonly<Record<Sign, Icon>>,
): Doing<Icon> => ({ label, icon: icons[sign], onSelect });

function useTurnEntries<Icon>(thread: Thread.Thread | undefined, { icons }: Pick<MenuWays<Icon>, "icons">) {
  const start = useContinue(thread?.id ?? NO_THREAD);
  const stop = useStop(thread?.id ?? NO_THREAD);
  return (): ReadonlyArray<Doing<Icon>> =>
    thread?.queuedAt === undefined
      ? []
      : [
          {
            label: TURN.start,
            icon: icons.start,
            onSelect: () => {
              start.mutate(undefined, { failed: NOT_STARTED });
            },
          },
          {
            label: TURN.drop,
            icon: icons.stop,
            onSelect: () => {
              stop.mutate(undefined, { failed: NOT_STOPPED });
            },
          },
        ];
}

interface ThreadMenuOptions {
  /** In place of a dialog, where its name can be changed. */
  readonly onRename?: () => void;
}

/** What can be done to one thread; nothing for none. */
export function useThreadEntries<Icon>(
  thread: Thread.Thread | undefined,
  {
    at,
    icons,
    links,
    ask,
    copy,
    mention,
    openThread,
    writeBeside,
    openSettings,
    entriesOfThread,
    setUpOfThread,
    entriesOfProject,
  }: MenuWays<Icon>,
  { onRename }: ThreadMenuOptions = {},
) {
  // Nothing is asked of the server without a thread, as nothing is in the menu then.
  const update = useUpdateThread(thread?.id ?? NO_THREAD);
  const { thread: origin } = useThread(thread?.forkedFrom?.threadId);
  const fork = useForkThread();
  const start = useStart();
  const { labelOf } = useShortcuts();
  const ofTurn = useTurnEntries(thread, { icons });
  const changesOf = useThreadChanges();
  return (): ReadonlyArray<Doing<Icon>> => {
    if (thread === undefined) {
      return [];
    }
    const branch = thread.parent === null ? branchNow(thread.projectId) : undefined;
    const changes = branch === undefined ? undefined : changesOf(thread, branch);
    // Keys are for the thread that is open, and not for the one that has the menu.
    const keysOf = (command: CommandId) => (at.threadId === thread.id ? { keys: labelOf(command) } : {});
    const own = thread.parent === null;
    const [atOnce, setUp] = [entriesOfThread(thread.id), setUpOfThread(thread)];
    const stands = own && branch?.isProject === false && !hasBeside(thread);
    return actions([
      ...ofTurn(),
      {
        label: "Rename",
        icon: icons.rename,
        onSelect:
          onRename ??
          (() => {
            ask({ kind: "renameThread", thread });
          }),
      },
      ...atOnce,
      own && {
        label: "New thread beside it",
        icon: icons.write,
        ...keysOf("thread.beside"),
        onSelect: () => {
          writeBeside(thread.projectId);
        },
      },
      {
        label: "Fork",
        icon: icons.fork,
        ...keysOf("thread.fork"),
        onSelect: () => {
          fork.mutate(
            { threadId: thread.id },
            {
              failed: "Couldn't fork the thread",
              onSuccess: ({ id }) => {
                openThread(id);
              },
            },
          );
        },
      },
      origin !== undefined && {
        label: "Open what it was forked from",
        icon: icons.fork,
        onSelect: () => {
          openThread(origin.id);
        },
      },
      own &&
        hasBeside(thread) && {
          label: "Give it its own files…",
          icon: icons.newInside,
          onSelect: () => {
            // Known before the dialog opens, so that nothing moves in it.
            start(
              loft["threads.previewProject"]({ threadId: thread.id }).pipe(
                Effect.map((preview) => {
                  ask({ kind: "makeProject", thread, preview });
                }),
                orTell("Couldn't check whether the thread can have its own files"),
              ),
            );
          },
        },
      stands && {
        label: "Settings…",
        icon: icons.project,
        onSelect: () => {
          openSettings(thread.projectId);
        },
      },
      own && {
        label: "Events…",
        icon: icons.events,
        onSelect: () => {
          ask({ kind: "events", threadId: thread.id });
        },
      },
      ...setUp,
      ...(stands ? besides(entriesOfProject(branch.project), [...atOnce, ...setUp]) : []),
      {
        label: thread.isQuiet ? "Unmute" : "Mute",
        icon: thread.isQuiet ? icons.notify : icons.quiet,
        onSelect: () => {
          update.mutate(
            { isQuiet: thread.isQuiet !== true },
            { failed: thread.isQuiet ? "Couldn't unmute the thread" : "Couldn't mute the thread" },
          );
        },
      },
      {
        label: "Mention in message",
        icon: icons.mention,
        onSelect: () => {
          mention({ kind: "thread", id: thread.id, label: thread.title });
        },
      },
      {
        label: "Copy link",
        icon: icons.link,
        ...keysOf("thread.copyLink"),
        onSelect: () => {
          copy(links.thread(thread.id));
        },
      },
      {
        label: "Copy mention",
        icon: icons.mention,
        onSelect: () => {
          copy(renderMention({ kind: "thread", id: thread.id, label: thread.title }));
        },
      },
      changes !== undefined && { ...signed(changes.settle, icons), ...keysOf("thread.close") },
      changes?.keepOpen !== undefined && signed(changes.keepOpen, icons),
    ]);
  };
}

interface ProjectMenuOptions {
  /** In place of a dialog, where its name can be changed. */
  readonly onRename?: (() => void) | undefined;
  /** Whether what is done most has buttons of its own above the menu. */
  readonly isBelowButtons?: boolean;
}

/** What can be done to the row of a project, or of the thread that one was made for alone. */
export function useProjectEntries<Icon>(
  branch: Branch,
  ways: MenuWays<Icon>,
  { onRename, isBelowButtons = false }: ProjectMenuOptions = {},
) {
  const { at, icons, links, ask, copy, mention, remove, writeBeside, newInside, openProject, entriesOfProject } = ways;
  const { project, threads, isProject } = branch;
  const changes = useProjectChanges({ ...branch, branch });
  const first = firstOf(branch);
  const updateThread = useUpdateThread(first?.id ?? NO_THREAD);
  const stop = useStop(first?.id ?? NO_THREAD);
  const { labelOf } = useShortcuts();
  const renameProject = () => {
    ask({ kind: "rename", project });
  };
  const naming = onRename ?? (isProject || project.isNamed ? renameProject : undefined);
  const ofThread = useThreadEntries(
    isProject ? undefined : first,
    ways,
    naming === undefined ? {} : { onRename: naming },
  );
  const isOpen = at.projectId === project.id || threads.some(({ id }) => id === at.threadId);
  const keysOf = (command: CommandId) => (isOpen ? { keys: labelOf(command) } : {});
  const outOfTheWay = (now: number): ReadonlyArray<DoingEntry<Icon>> =>
    isBelowButtons
      ? []
      : [
          { ...signed(changes.pin, icons), ...keysOf("thread.pin") },
          project.snoozedUntil !== null &&
            project.snoozedUntil > now && { label: "Wake now", icon: icons.wake, onSelect: changes.wake },
          {
            label: "Snooze",
            icon: icons.snooze,
            items: [
              ...snoozeOptions(now).map(({ label, until }) => ({
                label,
                detail: wakeTime(until, now),
                onSelect: () => {
                  changes.snooze(until);
                },
              })),
              {
                label: "Pick a time…",
                ...keysOf("thread.snooze"),
                onSelect: () => {
                  ask({ kind: "snooze", projects: [project] });
                },
              },
            ],
          },
          { ...signed(changes.settle, icons), ...keysOf("thread.settle") },
          branch.ending?._tag === "Leaving" && signed(changes.keepOpen, icons),
        ];
  const last = (now: number): ReadonlyArray<DoingEntry<Icon>> => [
    "separator",
    {
      label: "Move into a project…",
      icon: icons.move,
      ...keysOf("project.move"),
      onSelect: () => {
        ask({ kind: "move", projects: [project] });
      },
    },
    ...outOfTheWay(now),
    { ...signed(changes.keep, icons), isChecked: changes.keep.isChecked },
    "separator",
    {
      label: hasInside([project]) ? "Delete…" : "Delete",
      icon: icons.remove,
      destructive: true,
      onSelect: () => {
        remove([project]);
      },
    },
  ];
  const unread = first !== undefined &&
    !first.unread &&
    first.state !== "running" && {
      label: "Mark as unread",
      icon: icons.unread,
      onSelect: () => {
        updateThread.mutate({ unread: true }, { failed: "Couldn't mark the thread as unread" });
      },
    };
  return (): ReadonlyArray<DoingEntry<Icon>> => {
    const now = Date.now();
    // It settles with all that was made for it, which stands below.
    const inThread = ofThread().filter(
      ({ label }) => label !== changes.settle.label && label !== changes.keepOpen.label,
    );
    return !isProject
      ? [
          first?.state === "running" && {
            label: "Stop",
            icon: icons.stop,
            ...keysOf("agent.stop"),
            onSelect: () => {
              stop.mutate(undefined, { failed: NOT_STOPPED });
            },
          },
          ...inThread,
          unread,
          ...last(now),
        ]
      : [
          {
            label: "Rename",
            icon: icons.rename,
            ...keysOf("project.rename"),
            onSelect: onRename ?? renameProject,
          },
          {
            label: "New thread in it",
            icon: icons.write,
            ...keysOf("thread.beside"),
            onSelect: () => {
              writeBeside(project.id);
            },
          },
          {
            label: "New project in it…",
            icon: icons.newInside,
            ...keysOf("project.newInside"),
            onSelect: () => {
              newInside(project.id);
            },
          },
          {
            label: "Project page",
            icon: icons.project,
            ...keysOf("project.open"),
            onSelect: () => {
              openProject(project.id);
            },
          },
          ...entriesOfProject(project),
          "separator",
          {
            label: "Mention in message",
            icon: icons.mention,
            onSelect: () => {
              mention({ kind: "project", id: project.id, label: project.name });
            },
          },
          {
            label: "Copy link",
            icon: icons.link,
            onSelect: () => {
              copy(links.project(project.id));
            },
          },
          {
            label: "Copy mention",
            icon: icons.mention,
            onSelect: () => {
              copy(renderMention({ kind: "project", id: project.id, label: project.name }));
            },
          },
          ...last(now),
        ];
  };
}
