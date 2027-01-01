import type { OpenTabs } from "@loft/plugin/host/clientContexts";
import { isFolderPath, placeKey } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type * as Terminal from "@loft/domain/Terminal";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { TabAddress } from "@loft/plugin/client/Tab";
import type { IDockviewPanel } from "dockview-react";
import * as Equal from "effect/Equal";

import type { Arrangement, Taken } from "#/dock/Arrangement.ts";
import { focusPanel } from "#/dock/panel.ts";
import type { At, Press } from "@loft/client/tabs/placement";
import type { NewTab } from "#/dock/placing.ts";
import { pressNow } from "#/dock/press.ts";
import { decodeDraftTab, decodePluginTab, decodeTerminalTab, decodeThreadTab } from "@loft/client/tabs/tabParams";
import type { TurnDiffTab, ContextTab, DraftTab, TerminalTab, ThreadTab } from "@loft/client/tabs/tabParams";
import type { ClosedTab } from "#/dock/closedTabs.ts";
import { wantedTurnFile, wantedFolder, wantedHeading, wantedLine } from "#/dock/wanted.ts";

/** Whether it is a tab itself, which dockview gives the focus. */
export const isDockTab = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement && target.classList.contains("dv-tab");

function activate({ api }: IDockviewPanel) {
  api.setActive();
  // It may have been in sight already, beside the active one.
  focusPanel(api);
}

export const threadTabId = (id: ThreadId) => `thread:${id}`;
export const terminalTabId = (id: Terminal.TerminalId) => `terminal:${id}`;

/** Opens a tab, or shows the one there is, by the rule in `placement.ts`. */
function openTab(dock: Arrangement, tab: NewTab, asked: Asked = {}): IDockviewPanel {
  const { press = pressNow(), from } = asked;
  const isInFront = press !== "behind";
  // The person is in it: asked again, as when the address follows, it does not move, unless they say where they want it.
  const isPlaced = asked.press === "side" || from !== undefined;
  const { activePanel } = dock.api;
  if (activePanel?.id === tab.id && press !== "keep" && !isPlaced) {
    if (isInFront) {
      focusPanel(activePanel.api);
    }
    return activePanel;
  }
  const panel = dock.place(tab, { press, from });
  if (isInFront) {
    activate(panel);
  }
  return panel;
}

interface Asked {
  /** How the person pressed it. Without it, as they have pressed something just now. */
  readonly press?: Press | undefined;
  /** The group whose "+" they pressed. */
  readonly from?: string | undefined;
}

const threadTab = (threadId: ThreadId): NewTab => ({
  id: threadTabId(threadId),
  component: "thread",
  params: { threadId } satisfies typeof ThreadTab.Type,
});

export function showThread(dock: Arrangement, threadId: ThreadId, asked?: Asked) {
  openTab(dock, threadTab(threadId), asked);
}

/** A thread from the list of this project, dropped on a group, between tabs or at an edge. */
export function dropThread(dock: Arrangement, threadId: ThreadId, at: At | undefined) {
  activate(dock.placeAt(threadTab(threadId), at));
}

/** Shows a tab as it was, where it is, or where the rule puts it if it is not open any more. */
export function showAgain(dock: Arrangement, tab: NewTab) {
  openTab(dock, tab, { press: "look" });
}

/** Has a tab for a thread behind the others, as one that is opened elsewhere comes up. */
export function addThread(dock: Arrangement, threadId: ThreadId) {
  openTab(dock, threadTab(threadId), { press: "behind" });
}

export function closeThreadTab(dock: Arrangement, threadId: ThreadId) {
  const panel = dock.api.getPanel(threadTabId(threadId));
  if (panel !== undefined) {
    dock.api.removePanel(panel);
  }
}

/** Takes the tabs away of threads that are in another project by now: one there would lead whoever comes here to that. */
export function closeMoved(
  dock: Arrangement,
  projectId: ProjectId,
  threads: ReadonlyArray<Pick<Thread, "id" | "projectId">>,
) {
  for (const { id } of threads.filter((thread) => thread.projectId !== projectId)) {
    closeThreadTab(dock, id);
  }
}

/** The tab that a new thread is written in: that of one that was begun, or one where nothing is written yet. */
export function showDraft(dock: Arrangement, draftId?: string, asked?: Asked) {
  const open = dock.api.panels.find(
    ({ api, params }) => api.component === "draft" && decodeDraftTab(params).draftId === draftId,
  );
  const params: typeof DraftTab.Type = draftId === undefined ? {} : { draftId };
  openTab(dock, { id: open?.id ?? `draft:${crypto.randomUUID()}`, component: "draft", params }, asked);
}

const terminalTab = ({ id, title, callId }: Pick<Terminal.Terminal, "id" | "title" | "callId">): NewTab => ({
  id: terminalTabId(id),
  component: "terminal",
  params: { terminalId: id, title, shell: callId === null } satisfies typeof TerminalTab.Type,
});

export function showTerminal(
  dock: Arrangement,
  terminal: Pick<Terminal.Terminal, "id" | "title" | "callId">,
  asked?: Asked,
) {
  openTab(dock, terminalTab(terminal), asked);
}

/** Goes to the tab of a terminal, whoever began it; `false` if it has none. */
export function showOpenTerminal(dock: Arrangement, id: string): boolean {
  const panel = dock.api.panels.find(
    ({ api, params }) => api.component === "terminal" && decodeTerminalTab(params).terminalId === id,
  );
  if (panel !== undefined) {
    activate(panel);
  }
  return panel !== undefined;
}

/** Shows one again that was taken away: a shell while it is there, and what a command has printed always. */
export function showTerminalAgain(
  dock: Arrangement,
  { params }: Taken["tabs"][number],
  shells: ReadonlyArray<Pick<Terminal.Terminal, "id">>,
): boolean {
  const tab = decodeTerminalTab(params);
  if (tab.shell && !shells.some(({ id }) => id === tab.terminalId)) {
    return false;
  }
  openTab(dock, { id: terminalTabId(tab.terminalId), component: "terminal", params: tab });
  return true;
}

const FILES: NewTab = { id: "files", component: "files" };

/** The tab with the project's own files, of which there is one. */
export function showFiles(dock: Arrangement, asked?: Asked) {
  openTab(dock, FILES, asked);
}

export const fileTabId = (file: FileAddress) => `file:${placeKey(file.place)}/${file.path}`;

/** The tab with one file, at a line if one is said. */
export function showFile(dock: Arrangement, { place: at, path }: FileAddress, line?: number, asked?: Asked) {
  const address: FileAddress = { place: at, path };
  if (line !== undefined) {
    wantedLine.want(fileTabId(address), { line });
  }
  openTab(dock, { id: fileTabId(address), component: "file", params: address }, asked);
}

/** The same, at a heading of its text. */
export function showHeading(dock: Arrangement, address: FileAddress, name: string, asked?: Asked) {
  wantedHeading.want(fileTabId(address), { name });
  showFile(dock, address, undefined, asked);
}

/** Shows a file or a folder that somebody speaks of; a folder is unfolded in the tab with all files. */
export function showFileOrFolder(dock: Arrangement, projectId: ProjectId, address: FileAddress) {
  if (isFolderPath(address.path)) {
    wantedFolder.want(projectId, address);
    showFiles(dock);
  } else {
    showFile(dock, address);
  }
}

/** The file that a person sees: the one they are in, or else one that is in sight beside that. */
export const fileInSight = ({ api: { activePanel, panels } }: Arrangement): IDockviewPanel | undefined =>
  activePanel?.api.component === "file"
    ? activePanel
    : panels.find((panel) => panel.api.component === "file" && panel.api.isVisible);

export function showTurnDiff(dock: Arrangement, params: typeof TurnDiffTab.Type, path?: string) {
  const id = `turnDiff:${params.threadId}:${params.first}:${params.startedAt}`;
  dock.api.getPanel(id)?.api.updateParameters(params);
  if (path !== undefined) {
    wantedTurnFile.want(id, { path, last: params.last });
  }
  openTab(dock, { id, component: "turnDiff", params });
}

const contextTab = (threadId: ThreadId): NewTab => ({
  id: `context:${threadId}`,
  component: "context",
  params: { threadId } satisfies typeof ContextTab.Type,
});

/** The tab with the context of a thread, of which each has one. */
export function showContext(dock: Arrangement, threadId: ThreadId, asked?: Asked) {
  openTab(dock, contextTab(threadId), asked);
}

/** Hides the side, or shows it. With nothing there it gets what one looks at first beside a conversation. */
export function showOrHideSide(dock: Arrangement) {
  const { activePanel } = dock.api;
  if (dock.toggleAside("side")) {
    if (dock.api.activePanel !== undefined && dock.api.activePanel !== activePanel) {
      focusPanel(dock.api.activePanel.api);
    }
    return;
  }
  const files = dock.opensFilesAtSide() && dock.api.getPanel(FILES.id) === undefined;
  const conversation = dock.conversation();
  const isThread = conversation?.api.component === "thread";
  activate(
    dock.placeAside(files || !isThread ? FILES : contextTab(decodeThreadTab(conversation.params).threadId), "side"),
  );
}

/** Hides the bottom, or shows it with the person in it; `false` if nothing is there. */
export function showOrHideBottom(dock: Arrangement): boolean {
  if (!dock.toggleAside("bottom")) {
    return false;
  }
  const shown = dock.frontAt("bottom").find((panel) => panel.api.isVisible) ?? dock.api.activePanel;
  if (shown !== undefined) {
    activate(shown);
  }
  return true;
}

/** Opens a terminal at the bottom, also if they open elsewhere. */
export function showTerminalAtBottom(dock: Arrangement, terminal: Parameters<typeof terminalTab>[0]) {
  activate(dock.placeAside(terminalTab(terminal), "bottom"));
}

/** Goes back to the tab that the person is in, from a button that may be gone with the strip it was in. */
export function focusActive({ api: { activePanel } }: Arrangement) {
  if (activePanel !== undefined) {
    focusPanel(activePanel.api);
  }
}

/** The threads that have a tab, the one that a person was in last before the others. */
export function threadsIn(dock: Arrangement): ReadonlyArray<ThreadId> {
  const current = dock.conversation();
  return dock.api.panels
    .filter((panel) => panel.api.component === "thread")
    .toSorted((one, other) => Number(other === current) - Number(one === current))
    .map((panel) => decodeThreadTab(panel.params).threadId);
}

export const pluginTabId = ({ plugin, tab, params }: TabAddress) => `plugin:${plugin}:${tab}:${JSON.stringify(params)}`;

/** The tab of an address. One that was kept may have its parameters in another order than its ID does. */
const pluginTab = (dock: Arrangement, address: TabAddress): IDockviewPanel | undefined =>
  dock.api.getPanel(pluginTabId(address)) ??
  dock.api.panels.find(
    (panel) => panel.api.component === "plugin" && Equal.equals(decodePluginTab(panel.params), address),
  );

const newPluginTab = (dock: Arrangement, address: TabAddress): NewTab => ({
  id: pluginTab(dock, address)?.id ?? pluginTabId(address),
  component: "plugin",
  params: address,
});

/** A plugin's tab: the one there is of the same thing, or a new one. */
export function showPluginTab(dock: Arrangement, address: TabAddress, asked?: Asked) {
  openTab(dock, newPluginTab(dock, address), asked);
}

/** The same for an agent. The person is told in their own way, if at all. */
export function offerPluginTab(dock: Arrangement, address: TabAddress) {
  const tab = newPluginTab(dock, address);
  if (dock.api.activePanel?.id !== tab.id) {
    dock.offer(tab);
  }
}

export function closePluginTab(dock: Arrangement, address: TabAddress) {
  const panel = pluginTab(dock, address);
  if (panel !== undefined) {
    dock.api.removePanel(panel);
  }
}

/** Puts a plugin's tab in the place of another one. What a person looks at, and is in, stays that place. */
export function replacePluginTab(dock: Arrangement, address: TabAddress, next: TabAddress) {
  const old = pluginTab(dock, address);
  if (old === undefined || Equal.equals(address, next)) {
    return;
  }
  const { activePanel } = dock.api;
  const isInFront = old.group.activePanel === old;
  const panel = dock.placeInstead(old, newPluginTab(dock, next));
  if (activePanel === old) {
    activate(panel);
  } else if (isInFront) {
    panel.api.setActive();
    activePanel?.api.setActive();
  }
}

const openPluginTabs = new WeakMap<Arrangement, OpenTabs>();

/** The tabs of plugins that there are, and when they change. */
export function pluginTabsOf(dock: Arrangement): OpenTabs {
  const known = openPluginTabs.get(dock);
  if (known !== undefined) {
    return known;
  }
  // Read once and kept until something changes, as React compares what it is given.
  let current: ReadonlyArray<TabAddress> | undefined;
  const forget = () => {
    current = undefined;
  };
  dock.api.onDidAddPanel(forget);
  dock.api.onDidRemovePanel(forget);
  dock.api.onDidLayoutFromJSON(forget);
  const all: OpenTabs = {
    get: () => {
      current ??= dock.api.panels.flatMap((panel) =>
        panel.api.component === "plugin" ? [decodePluginTab(panel.params)] : [],
      );
      return current;
    },
    subscribe: (onChange) => {
      const subscriptions = [
        dock.api.onDidAddPanel(onChange),
        dock.api.onDidRemovePanel(onChange),
        dock.api.onDidLayoutFromJSON(onChange),
      ];
      return () => {
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      };
    },
  };
  openPluginTabs.set(dock, all);
  return all;
}

export const isInPluginTab = (dock: Arrangement, address: TabAddress): boolean =>
  dock.api.activePanel !== undefined && dock.api.activePanel === pluginTab(dock, address);

/** Tabs that are taken away and shown again as one, such as all terminals. */
interface Toggled {
  /** What it is remembered by. */
  readonly name: string;
  readonly isOne: (panel: IDockviewPanel) => boolean;
  /** Shows one again that was taken away; `false` if it is gone. */
  readonly again: (tab: Taken["tabs"][number]) => boolean;
  /** Where there was none. */
  readonly open: () => void;
}

/** Takes away those that are in sight, with those behind them, which would come up instead; or shows what there is. */
export function toggle(dock: Arrangement, { name, isOne, again, open }: Toggled) {
  const all = dock.api.panels.filter(isOne);
  const inSight = all.filter((panel) => panel.api.isVisible);
  if (inSight.length > 0) {
    const groups = new Set(inSight.map(({ group }) => group));
    const away = all.filter(({ group }) => groups.has(group));
    dock.takenAway.set(name, {
      tabs: away.map(({ id, params }) => ({ id, params })),
      inFront: inSight.map(({ id }) => id),
    });
    for (const panel of away) {
      dock.api.removePanel(panel);
    }
    // Or a person would type into nothing.
    focusActive(dock);
    return;
  }
  const behind = all.at(-1);
  if (behind !== undefined) {
    activate(behind);
    return;
  }
  const { tabs = [], inFront = [] } = dock.takenAway.get(name) ?? {};
  const shown = tabs.filter((tab) => again(tab));
  if (shown.length === 0) {
    open();
  }
  for (const id of inFront) {
    const panel = dock.api.getPanel(id);
    if (panel !== undefined) {
      activate(panel);
    }
  }
}

/** The same for a plugin's tabs: `alike` says which count as one. */
export function togglePluginTab(dock: Arrangement, address: TabAddress, alike?: (other: TabAddress) => boolean) {
  toggle(dock, {
    name: pluginTabId(address),
    isOne: ({ id, api: { component }, params }) =>
      component === "plugin" && (alike === undefined ? id === pluginTabId(address) : alike(decodePluginTab(params))),
    again: ({ params }) => {
      showPluginTab(dock, decodePluginTab(params), { press: "keep" });
      return true;
    },
    open: () => {
      showPluginTab(dock, address, { press: "keep" });
    },
  });
}

/** Another terminal beside the one that is active. */
export function splitTerminal(
  dock: Arrangement,
  { id, title }: Pick<Terminal.Terminal, "id" | "title">,
  direction: "right" | "below",
) {
  activate(dock.placeAt(terminalTab({ id, title, callId: null }), { beside: dock.api.activeGroup?.id, direction }));
}

/** Goes to the conversation that the person was in last, also where another tab covers it. */
export function showConversation(dock: Arrangement) {
  const conversation = dock.conversation();
  if (conversation !== undefined) {
    activate(conversation);
  }
}

/** Goes to a tab with a key, wherever the focus is. */
function enter(panel: IDockviewPanel) {
  // It may be in another part, and not all of them have something to type in.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  activate(panel);
}

const isInGroup = (group: IDockviewPanel["group"]): boolean =>
  [group.element, ...group.panels.map(({ view }) => view.content.element)].some((element) =>
    element.contains(document.activeElement),
  );

/**
 * The part of the screen that the person is in. Something may have come up beside it since, which is the active one then
 * and has nothing to type in.
 */
export const groupWithFocus = ({ api: { groups, activeGroup } }: Arrangement) => groups.find(isInGroup) ?? activeGroup;

/** Goes to one of the tabs beside those that the person is in. */
function goBeside(panel: IDockviewPanel | undefined) {
  if (panel === undefined) {
    return;
  }
  const isInIt = panel === panel.group.activePanel && isInGroup(panel.group);
  if (!isInIt) {
    enter(panel);
  }
}

/** Goes to the tab before or after the one in front, in the part of the screen with the focus, and around at the ends. */
export function showBesideTab(dock: Arrangement, step: 1 | -1) {
  const { panels = [], activePanel } = groupWithFocus(dock) ?? {};
  if (activePanel !== undefined) {
    goBeside(panels.at((panels.indexOf(activePanel) + step) % panels.length));
  }
}

/** Goes to one by its place there, from 0 on, or from the end by -1. */
export function showTabAt(dock: Arrangement, place: number) {
  goBeside(groupWithFocus(dock)?.panels.at(place));
}

/** Whether there is one of the same thing. A draft that was opened anew has another ID. */
export const isTabOpen = (dock: Arrangement, { id, component, params }: ClosedTab): boolean =>
  dock.api.panels.some(
    (panel) =>
      panel.id === id ||
      (panel.api.component === component &&
        (component === "plugin"
          ? Equal.equals(decodePluginTab(panel.params), params)
          : component === "draft" && decodeDraftTab(panel.params).draftId === params.draftId)),
  );

/** Shows closed tabs again, where they were. */
export function bringTabsBack(dock: Arrangement, tabs: ReadonlyArray<ClosedTab>) {
  const isThere = dock.api.getPanel(tabs[0]?.beside ?? "") !== undefined;
  // Where all went, a conversation says best where they were, and the others come beside it.
  const first = tabs.find(({ component }) => component === "thread" || component === "draft") ?? tabs[0];
  const inOrder = isThere || first === undefined ? tabs : [first, ...tabs.filter((tab) => tab !== first)];
  let panel: IDockviewPanel | undefined;
  for (const { id, component, params, ...place } of inOrder) {
    const beside = isThere ? place.beside : panel?.id;
    panel = dock.placeBack({ id, component, params }, { ...place, ...(beside === undefined ? {} : { beside }) });
  }
  if (panel === undefined) {
    return;
  }
  // Whoever has gone to another project meanwhile keeps the focus there.
  if (panel.group.element.checkVisibility()) {
    enter(panel);
  } else {
    panel.api.setActive();
  }
}

/** Goes to another part of the screen: from left to right, and down where they are above each other. */
export function showBesidePanel(dock: Arrangement, step: 1 | -1) {
  const shown = dock.groupsInOrder().filter((group) => group.activePanel !== undefined && dock.isWanted(group));
  const at = shown.findIndex((group) => group === dock.api.activeGroup);
  const next = shown.at((at + step) % shown.length)?.activePanel;
  if (next !== undefined) {
    enter(next);
  }
}
