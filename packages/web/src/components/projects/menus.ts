import { unheard } from "@loft/utils/answering";
import { useOpenProjectSettings } from "#/components/frame/SettingsLink.tsx";
import { threadNow } from "@loft/client/queries/broughtThreads";
import { knownNow } from "@loft/client/queries/together";
import { useProjectEntries, useThreadEntries } from "@loft/client/finding/menus";
import type { MenuWays, Sign } from "@loft/client/finding/menus";
import type { Branch } from "@loft/client/projects/threadList";
import type { Project } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { Entries } from "@loft/plugin/web/Entries";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import {
  AlarmClockIcon,
  AlarmClockOffIcon,
  AtSignIcon,
  BellIcon,
  BellOffIcon,
  CircleCheckIcon,
  CircleOffIcon,
  FolderInputIcon,
  FolderKanbanIcon,
  FolderPlusIcon,
  GitForkIcon,
  LinkIcon,
  MailIcon,
  MessageSquareIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  RadioTowerIcon,
  RotateCcwIcon,
  SquareIcon,
  SquarePenIcon,
  Trash2Icon,
} from "lucide-react";

import { press, useRunOf } from "#/components/plugins/pressed.ts";
import { usePressOnThread } from "#/components/plugins/usePressOnThread.ts";
import { projectLink, threadLink } from "#/components/links/appLinks.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useNewProject } from "#/components/projects/useNewProject.ts";
import { useDelete } from "#/components/projects/useDelete.ts";
import { composers } from "@loft/client/message/composers";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

type Icon = NonNullable<MenuAction["icon"]>;
export const ICONS = {
  events: RadioTowerIcon,
  fork: GitForkIcon,
  keep: CircleOffIcon,
  link: LinkIcon,
  mention: AtSignIcon,
  move: FolderInputIcon,
  newInside: FolderPlusIcon,
  notify: BellIcon,
  pin: PinIcon,
  project: FolderKanbanIcon,
  quiet: BellOffIcon,
  remove: Trash2Icon,
  rename: PencilIcon,
  reopen: RotateCcwIcon,
  settle: CircleCheckIcon,
  snooze: AlarmClockIcon,
  start: PlayIcon,
  stop: SquareIcon,
  thread: MessageSquareIcon,
  unpin: PinOffIcon,
  unread: MailIcon,
  wake: AlarmClockOffIcon,
  write: SquarePenIcon,
} as const satisfies Readonly<Record<Sign, Icon>>;
const LINKS = { thread: threadLink, project: projectLink };

/** What plugins do with a thread at once. */
function useEntriesOfThread() {
  const pressOf = usePressOnThread();
  const start = useStart();
  const entries = addedAt(usePlugins().contributed, Entries, "thread").filter(({ thing }) => thing.run !== undefined);
  return (id: Thread.ThreadId): ReadonlyArray<MenuAction> => {
    const known = knownNow().threads.find((thread) => thread.id === id);
    return entries
      .filter(({ thing }) => known === undefined || thing.isFor?.(known) !== false)
      .map((entry) => ({
        label: entry.thing.label,
        icon: entry.thing.icon,
        onSelect: () => {
          start(
            threadNow(id).pipe(
              Effect.map((thread) => {
                if (thread !== undefined) {
                  pressOf(entry, thread);
                }
              }),
              orTell("Couldn't load the thread"),
            ),
          );
        },
      }));
  };
}

/** What plugins ask about first, before they do it with a thread. */
function useSetUpOfThread() {
  const pressOf = usePressOnThread();
  const entries = addedAt(usePlugins().contributed, Entries, "thread").filter(({ thing }) => thing.run === undefined);
  return (thread: Thread.Thread): ReadonlyArray<MenuAction> =>
    entries
      .filter(({ thing }) => thing.isFor?.(thread) !== false)
      .map((entry) => ({
        label: entry.thing.label,
        icon: entry.thing.icon,
        onSelect: () => {
          pressOf(entry, thread);
        },
      }));
}

/** What plugins do with a project. */
function useEntriesOfProject() {
  const ask = useAsk();
  const runOf = useRunOf();
  const entries = addedAt(usePlugins().contributed, Entries, "project");
  return (project: Project): ReadonlyArray<MenuAction> =>
    entries.flatMap(({ plugin, thing }) =>
      thing.isFor?.(project) === false
        ? []
        : [
            {
              label: thing.label,
              icon: thing.icon,
              onSelect: () => {
                press(thing, {
                  name: "project",
                  about: project,
                  start: (run) => {
                    runOf(run, thing);
                  },
                  show: (draw) => {
                    ask({ kind: "ofPlugin", plugin, draw });
                  },
                });
              },
            },
          ],
    );
}

function useMenuWays(): MenuWays<Icon> {
  const navigate = useNavigate();
  const openProject = useOpenProjectSettings();
  const ask = useAsk();
  const newProject = useNewProject();
  const entriesOfThread = useEntriesOfThread();
  const setUpOfThread = useSetUpOfThread();
  const entriesOfProject = useEntriesOfProject();
  const { threadId, projectId } = useParams({ strict: false });
  return {
    at: { threadId, projectId },
    icons: ICONS,
    links: LINKS,
    ask,
    remove: useDelete(),
    copy: copyText,
    mention: (mention) => {
      composers.current()?.insertMention(mention);
    },
    openThread: (id) => {
      void navigate({ to: "/threads/$threadId", params: { threadId: id } });
    },
    writeBeside: (id) => {
      void navigate({
        to: "/projects/$projectId",
        params: { projectId: id },
        search: { settings: undefined, draft: true },
      });
    },
    newInside: newProject,
    openSettings: (id) => {
      unheard(openProject(id));
    },
    entriesOfThread,
    setUpOfThread,
    entriesOfProject,
  };
}

/** What can be done to one thread; nothing for none. */
export const useThreadMenu = (thread: Thread.Thread | undefined, options?: Parameters<typeof useThreadEntries>[2]) =>
  useThreadEntries(thread, useMenuWays(), options);

/** What can be done to a project, wherever it is shown. */
export const useProjectMenu = (branch: Branch, options?: Parameters<typeof useProjectEntries>[2]) =>
  useProjectEntries(branch, useMenuWays(), options);
