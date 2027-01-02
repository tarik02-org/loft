import { canAsk } from "@loft/client/equipment/environments";
import { titlesOf } from "@loft/client/projects/indexes";
import { useEnvironments, useOfThreads as useFromThreads } from "@loft/client/queries/lists";
import { useCreateMachine } from "@loft/client/queries/machines";
import { useOpenShell, useShells } from "@loft/client/queries/terminals";
import { useAttached, useBranch } from "@loft/client/queries/together";
import { shellTitle } from "@loft/domain/CommandShell";
import type { Machine, NewMachine } from "@loft/domain/Machine";
import type { Project } from "@loft/domain/Project";
import type { OpenTerminal } from "@loft/domain/Terminal";
import { TabKinds } from "@loft/plugin/web/Tab";
import { Tabs } from "@loft/plugin/client/Tabs";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { showToast } from "@loft/ui/toasts";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Effect from "effect/Effect";
import type { DockviewGroupPanel } from "dockview-react";
import { FolderPlusIcon, MessageSquareIcon, ServerIcon, SquarePenIcon, SquareTerminalIcon } from "lucide-react";
import { useMemo } from "react";

import { useShortcuts } from "@loft/client/commands/context";
import type { Source } from "#/components/addTab/Asked.tsx";
import { makeFileChoices } from "#/components/addTab/FileChoices.tsx";
import { FILES, SETTLED, TERMINAL, oneOrAll } from "#/components/addTab/kinds.ts";
import { ICON } from "#/components/addTab/looks.ts";
import { NEW_WAYS, NOT_MADE, OF_TEMPLATE, useOfferedTemplates, WAYS } from "#/components/environments/newWays.ts";
import { CREATE, useAskSandbox } from "#/components/environments/pastLimit.ts";
import { usePlaces } from "@loft/client/files/usePlaces";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useNewProject } from "#/components/projects/useNewProject.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import {
  showContext,
  showDraft,
  showFile,
  showFiles,
  showTerminal,
  showThread,
  terminalTabId,
  threadsIn,
} from "#/dock/opening.ts";
import { pressNow } from "#/dock/press.ts";
import { LABELS } from "#/dock/tabKinds.ts";
import { useDock } from "#/dock/useDock.ts";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import type { Offered } from "#/components/addTab/choices.ts";

/** Where a tab is opened. */
export interface Opening {
  readonly dock: Arrangement;
  readonly group: DockviewGroupPanel;
  readonly project: Project;
}

/** What opening something there does first. */
const wakes = (machine: Machine | undefined): string | undefined =>
  canAsk(machine)
    ? undefined
    : machine?.isOff === true
      ? "Turned off"
      : machine?.isAway === true
        ? "Unavailable"
        : "Wakes it up";

/** A terminal in each folder of the project, or in an environment that has none. */
function useNewTerminals({ dock, group, project }: Opening) {
  const { places } = usePlaces(project);
  const open = useOpenShell(project.id);
  const environments = useAttached(project.environmentIds);
  const all = useEnvironments();
  const choices = environments.flatMap(({ id, name, machine, isTurnedOff }): ReadonlyArray<Offered> => {
    const detail = isTurnedOff ? "Turned off" : wakes(machine);
    const choiceOf = (
      about: Pick<Offered, "id" | "title" | "detail" | "group" | "words">,
      how: Omit<OpenTerminal, "environmentId">,
    ): Offered => ({
      ...about,
      detail: detail ?? about.detail,
      run: Effect.suspend(() => {
        // It takes longer to start than a press is remembered.
        const press = pressNow();
        return Effect.map(open.run({ environmentId: id, ...how }), (terminal) => {
          showTerminal(dock, terminal, { press, from: group.id });
        });
      }),
    });
    // The main one is what a press on the kind itself opens.
    const own = places
      .filter((place) => place.own !== undefined && place.environmentId === id)
      .toSorted((one, other) => Number(other.own?.isMain) - Number(one.own?.isMain));
    const { shell: usual, shells = [] } = all.find((one) => one.id === id) ?? {};
    return [
      ...(own.length === 0
        ? [choiceOf({ id, title: `Terminal in ${name}` }, {})]
        : own.map(({ key, label, own: folder }) =>
            choiceOf(
              { id: key, title: `Terminal in ${label}`, detail: environments.length > 1 ? name : undefined },
              folder === undefined ? {} : { folderId: folder.id },
            ),
          )),
      ...(shells.length < 2 ? [] : shells)
        .filter((shell) => shell.name !== usual)
        .map((shell) =>
          choiceOf(
            {
              id: `${id} ${shell.name}`,
              title: `${shellTitle(shell.name)} in ${name}`,
              group: "With another shell",
              words: `terminal ${shell.name}`,
            },
            { shell: shell.name },
          ),
        ),
    ];
  });
  // The main one of all stays the first, which a press on the kind opens.
  const sorted = choices.toSorted((one, other) => Number(one.group !== undefined) - Number(other.group !== undefined));
  return { choices: sorted, isStarting: open.isPending, hasEnvironments: environments.length > 0 };
}

/** What has a tab already. */
const shownIn = (dock: Arrangement) => ({ threads: threadsIn(dock), tabs: dock.api.panels.map(({ id }) => id) });

/** Threads that are settled, what the agents of those in tabs know, and terminals that run without a tab. */
function useOfThreads({ dock, group, project }: Opening) {
  const shells = useShells(project.id) ?? [];
  const shown = useDock(dock, shownIn);
  const titles = useFromThreads((threads) => titlesOf(threads, shown.threads));
  const now = useNow();
  const from = { from: group.id };
  const settled = (useBranch(project.id, now)?.settled ?? []).map(({ id, title, updatedAt }): Offered => ({
    id,
    title,
    detail: Elapsed.since(updatedAt, now),
    run: Effect.sync(() => {
      showThread(dock, id, from);
    }),
  }));
  const contexts = shown.threads.flatMap((threadId, index): ReadonlyArray<Offered> => {
    const title = titles[index];
    return title === undefined
      ? []
      : [
          {
            id: threadId,
            title,
            run: Effect.sync(() => {
              showContext(dock, threadId, from);
            }),
          },
        ];
  });
  const running = shells
    .filter(({ id }) => !shown.tabs.includes(terminalTabId(id)))
    .map((terminal): Offered => ({
      id: terminal.id,
      title: terminal.title,
      run: Effect.sync(() => {
        showTerminal(dock, terminal, from);
      }),
    }));
  return { settled, contexts, running };
}

/** What says the keys of a command. A phone has none. */
function useKeysOf(): ReturnType<typeof useShortcuts>["labelOf"] {
  const { labelOf } = useShortcuts();
  const isPhone = useIsPhone();
  return (command) => (isPhone ? undefined : labelOf(command));
}

function useOfPlugins(): ReadonlyArray<Source> {
  const { contributed } = usePlugins();
  const keysOf = useKeysOf();
  return addedTo(contributed, TabKinds).flatMap(({ plugin, thing: tab }): ReadonlyArray<Source> => {
    const { entry } = tab;
    const address = entry?.address;
    return entry === undefined
      ? []
      : [
          {
            id: `plugin:${plugin}:${tab.name}`,
            part: entry.isNew === true ? "New" : "Tools",
            title: entry.title,
            icon: <entry.icon className={ICON} />,
            detail: entry.command === undefined ? undefined : keysOf(entry.command),
            choices: [],
            plugin,
            Choices: entry.Choices,
            ...(address === undefined ? { isList: true, isOnlyChoices: true } : {}),
            run: address === undefined ? Effect.void : Effect.flatMap(Tabs, ({ open }) => open(address)),
          },
        ];
  });
}

/** All that "+" opens, by kinds, in the order in which they stand. */
export function useSources(opening: Opening) {
  const { dock, group, project } = opening;
  const terminals = useNewTerminals(opening);
  const { settled, contexts, running } = useOfThreads(opening);
  const ofPlugins = useOfPlugins();
  const isPhone = useIsPhone();
  const keysOf = useKeysOf();
  const ask = useAsk();
  const newProject = useNewProject();
  const templates = useOfferedTemplates(project.zoneId);
  const making = useCreateMachine();
  const askSandbox = useAskSandbox();
  // It makes a component: another one would lose what the person has typed.
  const FileChoices = useMemo(
    () =>
      makeFileChoices({
        all: () => {
          showFiles(dock, { from: group.id });
        },
        one: (address) => {
          showFile(dock, address, undefined, { from: group.id });
        },
      }),
    [dock, group],
  );
  const sources: ReadonlyArray<Source> = [
    {
      id: "draft",
      part: "New",
      title: isPhone ? "New thread" : "New thread in this project",
      icon: <SquarePenIcon className={ICON} />,
      detail: keysOf("thread.beside"),
      choices: [],
      run: Effect.sync(() => {
        showDraft(dock, undefined, { from: group.id });
      }),
    },
    {
      id: "project",
      part: "New",
      title: "New project inside…",
      icon: <FolderPlusIcon className={ICON} />,
      choices: [],
      run: Effect.sync(() => {
        newProject(project.id);
      }),
    },
    ...oneOrAll(
      { id: TERMINAL, part: "New", title: "Terminal", icon: <SquareTerminalIcon className={ICON} /> },
      terminals.choices,
    ),
    ...ofPlugins.filter(({ part }) => part === "New"),
    ...oneOrAll(
      {
        id: "environment",
        part: "New",
        title: "New environment",
        icon: <ServerIcon className={ICON} />,
        // Or a press on it would make a sandbox from the first template.
        isList: true,
      },
      [
        ...templates.map(({ id, name }): Offered => ({
          id: `template:${id}`,
          title: name,
          detail: OF_TEMPLATE.detail,
          icon: <OF_TEMPLATE.icon className={ICON} />,
          words: "new environment",
          run: askSandbox(
            (input: NewMachine) =>
              Effect.tap(making.run(input), (made) =>
                Effect.sync(() => {
                  // Nothing of it is seen here.
                  showToast({ says: `Creating ${made.name}` });
                }),
              ),
            { templateId: id, projectId: project.id },
            { failed: NOT_MADE, again: CREATE },
          ),
        })),
        ...WAYS.map((way): Offered => {
          const { title, icon: Icon } = NEW_WAYS[way];
          return {
            id: way,
            title,
            icon: <Icon className={ICON} />,
            words: "new environment",
            run: Effect.sync(() => {
              ask({ kind: "environment", project, way });
            }),
          };
        }),
      ],
    ),
    {
      id: FILES,
      part: "Tools",
      title: LABELS.files.title,
      icon: <LABELS.files.icon className={ICON} />,
      detail: keysOf("files.toggle"),
      choices: [],
      Choices: FileChoices,
      run: Effect.sync(() => {
        showFiles(dock, { from: group.id });
      }),
    },
    ...(contexts[0] === undefined
      ? []
      : [
          {
            id: "context",
            part: "Tools",
            title: LABELS.context.title,
            icon: <LABELS.context.icon className={ICON} />,
            choices: contexts,
            run: contexts[0].run,
          } satisfies Source,
        ]),
    ...ofPlugins.filter(({ part }) => part === "Tools"),
    ...oneOrAll(
      {
        id: SETTLED,
        part: "Recent",
        title: "Settled threads",
        icon: <MessageSquareIcon className={ICON} />,
        isList: true,
      },
      settled,
    ),
    ...oneOrAll(
      {
        id: "running",
        part: "Recent",
        title: "Terminals still running",
        icon: <SquareTerminalIcon className={ICON} />,
        isList: true,
      },
      running,
    ),
  ];
  return { sources, isStarting: terminals.isStarting || making.isPending, hasEnvironments: terminals.hasEnvironments };
}
