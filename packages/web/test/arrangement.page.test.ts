import { afterwards, draw } from "./draw.ts";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { CallId } from "@loft/domain/CallId";
import type { Panels } from "@loft/domain/Panels";
import { PluginId } from "@loft/domain/Plugin";
import type { Layout } from "@loft/domain/Project";
import { TerminalId } from "@loft/domain/Terminal";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { Tips } from "@loft/ui/Tip";
import { createDockview } from "dockview-react";
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import * as Effect from "effect/Effect";
import { createElement } from "react";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { TabFrame } from "../src/components/dock/TabFrame.tsx";
import { makeArrangement } from "../src/dock/Arrangement.ts";
import type { Arrangement } from "../src/dock/Arrangement.ts";
import { bringBack, frontOf, isStep } from "../src/dock/front.ts";
import {
  fileTabId,
  isTabOpen,
  pluginTabsOf,
  showDraft,
  showFile,
  showPluginTab,
  showTerminal,
  showTerminalAgain,
  toggle,
  togglePluginTab,
} from "../src/dock/opening.ts";
import type { Press } from "@loft/client/tabs/placement";
import type { KINDS } from "../src/dock/tabKinds.ts";
import { useAside, useIsCorner, useTabMark } from "../src/dock/useArrangement.ts";
import { WIDE } from "./page.ts";

// The dock with its real library, as `Dock.tsx` sets it up. What it does is read off the strips of tabs that are in
// sight, so that what is behind them can be cut up otherwise.

const want = (panels: Panels) => {
  queryClient.setQueryData(["settings"], { panels });
};
beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
/** Of a plugin, and comes up over all others. */
const CHANGES = { plugin: PluginId.make("sea"), tab: "changes", params: {} } satisfies TabAddress;
beforeEach(() => {
  want({ kinds: { "sea/changes": { area: "main", isMaximized: true } } });
});

const arrangements = new WeakMap<DockviewApi, Arrangement>();
function dockOf(api: DockviewApi): Arrangement {
  const dock = arrangements.get(api);
  if (dock === undefined) {
    throw new Error("This dock was not opened here");
  }
  return dock;
}
const offer = (api: DockviewApi, tab: ReturnType<typeof tabOf>) => {
  dockOf(api).offer(tab);
};
const tidyUp = (api: DockviewApi) => {
  dockOf(api).tidyUp();
};
const toggleSide = (api: DockviewApi) => dockOf(api).toggleAside("side");
const toggleBottom = (api: DockviewApi) => dockOf(api).toggleAside("bottom");
const maximize = (api: DockviewApi, panel: IDockviewPanel) => {
  dockOf(api).maximize(panel);
};
const keep = (api: DockviewApi, id: string) => {
  dockOf(api).keep(id);
};
const layoutNow = (api: DockviewApi) => dockOf(api).layoutNow();

const resize = (api: DockviewApi, { width, height }: typeof WIDE) => {
  api.layout(width, height);
  dockOf(api).fit();
};

function openDock({
  size = WIDE,
  layout,
  panels,
}: { readonly panels?: () => Panels; readonly size?: typeof WIDE; readonly layout?: Layout } = {}) {
  const element = document.createElement("div");
  document.body.append(element);
  const api = createDockview(element, {
    disableAutoResizing: true,
    createComponent: () => ({ element: document.createElement("div"), init: () => undefined }),
  });
  const dock = makeArrangement(api, panels);
  arrangements.set(api, dock);
  if (layout !== undefined) {
    dock.restore(layout);
  }
  resize(api, size);
  const unfollow = dock.follow(element);
  afterwards(() => {
    unfollow();
    api.dispose();
    element.remove();
  });
  return { api, element };
}

/** The kind of a tab by its name: `thread-2` is a thread. */
const tabOf = (id: string) =>
  id === "changes"
    ? { id, component: "plugin" as const, params: CHANGES }
    : { id, component: id.replace(/-\d+$/, "") as keyof typeof KINDS };

/** As `openTab` in `opening.ts` does for a press: what is not opened behind is gone to, also if it was there already. */
const openBy = (api: DockviewApi, id: string, press: Press, from?: string) => {
  const panel = dockOf(api).place(tabOf(id), { press, from });
  if (press !== "behind") {
    panel.api.setActive();
  }
};
/** One after another, by plain presses. */
const open = (api: DockviewApi, ...ids: ReadonlyArray<string>) => {
  for (const id of ids) {
    openBy(api, id, "look");
  }
};

function panelOf(api: DockviewApi, id: string) {
  const panel = api.getPanel(id);
  if (panel === undefined) {
    throw new Error(`There is no tab ${id}`);
  }
  return panel;
}
/** Goes to a tab, as by pressing it. */
const goTo = (api: DockviewApi, id: string) => {
  panelOf(api, id).api.setActive();
};
/** Puts a tab where another one is, as by dragging it there. */
const drag = (api: DockviewApi, id: string, to: string, position: "center" | "right" = "center") => {
  panelOf(api, id).api.moveTo({ group: panelOf(api, to).group, position });
};

const inSight = (api: DockviewApi) =>
  dockOf(api)
    .groupsInOrder()
    .filter((group) => group.api.isVisible);
/** The strips that are in sight, from left to right and down. The tab in front is in brackets. */
const strips = (api: DockviewApi): ReadonlyArray<string> =>
  inSight(api).map(({ panels, activePanel }) =>
    panels.map(({ id }) => (id === activePanel?.id ? `[${id}]` : id)).join(" "),
  );
const sizes = (api: DockviewApi): ReadonlyArray<string> =>
  inSight(api).map(({ api: { width, height } }) => `${width}x${height}`);

/** What a part of the page that uses this would show now. */
function shownBy<Shown>(use: () => Shown): Shown | undefined {
  let shown: Shown | undefined;
  const Part = () => {
    shown = use();
    return null;
  };
  draw(createElement(Part)).leave();
  return shown;
}
const markOf = (api: DockviewApi, id: string) => shownBy(() => useTabMark(dockOf(api), id));
const sideButton = (api: DockviewApi) => shownBy(() => useAside(dockOf(api), "side"));
const bottomButton = (api: DockviewApi) => shownBy(() => useAside(dockOf(api), "bottom"));
/** The strips that have the buttons for the side and the bottom at their end, by the tab in front. */
const corners = (api: DockviewApi) =>
  inSight(api)
    .filter((group) => shownBy(() => useIsCorner(dockOf(api), group)))
    .map(({ activePanel }) => activePanel?.id);
/** What the number at the end of the strip leads to. */
const covered = (api: DockviewApi) =>
  dockOf(api)
    .outOfSight()
    .map(({ id, isMarked }) => `${id}${isMarked ? " •" : ""}`);

describe("opening", () => {
  it("puts each kind into the group of its area, and makes that if there is none", () => {
    const { api } = openDock();
    open(api, "thread-1");
    expect([strips(api), sizes(api)]).toEqual([["[thread-1]"], ["1600x900"]]);
    open(api, "files");
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "[files]"],
      ["800x900", "800x900"],
    ]);
    open(api, "terminal-1");
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "[terminal-1]", "[files]"],
      ["800x580", "800x320", "800x900"],
    ]);
    open(api, "thread-2", "context-1");
    expect(strips(api)).toEqual(["thread-1 [thread-2]", "[terminal-1]", "files [context-1]"]);
  });

  it("shows one that is open where it is", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2", "files", "thread-1");
    expect(strips(api)).toEqual(["[thread-1] thread-2", "[files]"]);
    expect(api.activePanel?.id).toBe("thread-1");
  });

  it("has a preview give way to the next, until it is kept", () => {
    const { api } = openDock();
    open(api, "thread-1", "file-1");
    expect(markOf(api, "file-1")).toBe("preview");
    open(api, "file-2");
    expect(strips(api)).toEqual(["thread-1 [file-2]"]);
    keep(api, "file-2");
    expect(markOf(api, "file-2")).toBeUndefined();
    open(api, "file-3");
    expect(strips(api)).toEqual(["thread-1 file-2 [file-3]"]);
    expect(markOf(api, "file-3")).toBe("preview");
  });

  it("opens to the side, behind, or where the plus is that was pressed", () => {
    const { api } = openDock();
    open(api, "thread-1");
    openBy(api, "file-1", "side");
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "[file-1]"],
      ["800x900", "800x900"],
    ]);
    goTo(api, "thread-1");
    openBy(api, "file-2", "behind");
    expect(strips(api)).toEqual(["[thread-1]", "[file-1] file-2"]);
    expect(api.activePanel?.id).toBe("thread-1");
    openBy(api, "files", "look", panelOf(api, "thread-1").group.id);
    expect(strips(api)).toEqual(["thread-1 [files]", "[file-1] file-2"]);
    // That was said for this one tab.
    open(api, "context-1");
    expect(strips(api)).toEqual(["thread-1 [files]", "[file-1] file-2", "[context-1]"]);
  });

  it("moves the tab that the person is in to the side, but not for being asked again", () => {
    const { api } = openDock();
    const dock = dockOf(api);
    const file = { place: null, path: "a.md" };
    const id = fileTabId(file);
    open(api, "thread-1", "files");
    showFile(dock, file, undefined, { press: "keep" });
    showFile(dock, file, undefined, { press: "look" });
    expect(strips(api)).toEqual([`thread-1 [${id}]`, "[files]"]);
    showFile(dock, file, undefined, { press: "side" });
    // Beside the group that it was in, as any other of the main area.
    expect(strips(api)).toEqual(["[thread-1]", `[${id}]`, "[files]"]);
  });

  it("leads back to the tab before, once one is closed", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2", "thread-3", "thread-1", "thread-3");
    panelOf(api, "thread-3").api.close();
    expect(strips(api)).toEqual(["[thread-1] thread-2"]);
  });
});

describe("moving", () => {
  it("opens a kind where the person has moved it, until that group is gone", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1", "files");
    drag(api, "files", "terminal-1");
    expect(strips(api)).toEqual(["[thread-1]", "terminal-1 [files]"]);
    panelOf(api, "files").api.close();
    open(api, "files", "context-1");
    expect(strips(api)).toEqual(["[thread-1]", "terminal-1 [files]", "[context-1]"]);
    panelOf(api, "files").api.close();
    panelOf(api, "terminal-1").api.close();
    open(api, "files");
    expect(strips(api)).toEqual(["[thread-1]", "context-1 [files]"]);
  });

  it("does not take a thread beside another for the place of all threads", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2");
    drag(api, "thread-2", "thread-1", "right");
    goTo(api, "thread-1");
    open(api, "thread-3");
    expect(strips(api)).toEqual(["thread-1 [thread-3]", "[thread-2]"]);
  });

  it("keeps a preview that is moved", () => {
    const { api } = openDock();
    open(api, "thread-1", "file-1");
    drag(api, "file-1", "thread-1", "right");
    expect(markOf(api, "file-1")).toBeUndefined();
  });

  it("tidies up into one group for each area, and forgets what was moved", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2", "terminal-1", "files");
    drag(api, "files", "terminal-1");
    drag(api, "thread-2", "thread-1", "right");
    tidyUp(api);
    expect([strips(api), sizes(api)]).toEqual([
      ["thread-1 [thread-2]", "[terminal-1]", "[files]"],
      ["800x580", "800x320", "800x900"],
    ]);
    expect(api.activePanel?.id).toBe("thread-2");
    open(api, "context-1");
    expect(strips(api)[2]).toBe("files [context-1]");
  });
});

describe("what an agent opens", () => {
  it("waits beside the thread, and goes to its place once it is looked at", async () => {
    const { api } = openDock();
    open(api, "thread-1");
    offer(api, tabOf("context-1"));
    expect(strips(api)).toEqual(["[thread-1] context-1"]);
    expect(markOf(api, "context-1")).toBe("marked");
    expect(api.activePanel?.id).toBe("thread-1");
    goTo(api, "context-1");
    expect(markOf(api, "context-1")).toBeUndefined();
    const moved = await Effect.sync(() => strips(api)).pipe(
      waitUntil("the tab at the side", (now) => now.length === 2),
      Effect.runPromise,
    );
    expect(moved).toEqual(["[thread-1]", "[context-1]"]);
  });

  it("uses each dock's own current settings for offered tabs and placement", () => {
    let panels: Panels = { isQuiet: true };
    const { api } = openDock({ panels: () => panels });
    const other = openDock().api;
    open(api, "thread-1");
    open(other, "thread-2");
    offer(api, tabOf("context-1"));
    offer(other, tabOf("context-1"));
    expect(strips(api)).toEqual(["[thread-1]"]);
    expect(strips(other)).toEqual(["[thread-2] context-1"]);

    panels = { kinds: { context: { area: "main", comesUp: "front" } } };
    open(api, "context-1");
    expect(strips(api)).toEqual(["thread-1 [context-1]"]);
  });

  it("comes up as the settings say, and never before what the person is in", () => {
    const { api } = openDock();
    open(api, "thread-1");
    want({ kinds: { context: { comesUp: "off" } } });
    offer(api, tabOf("context-1"));
    expect(strips(api)).toEqual(["[thread-1]"]);
    want({ kinds: { context: { comesUp: "front" } } });
    offer(api, tabOf("context-1"));
    expect(strips(api)).toEqual(["[thread-1]", "[context-1]"]);
    expect(api.activePanel?.id).toBe("thread-1");
    goTo(api, "context-1");
    offer(api, tabOf("context-2"));
    expect(strips(api)).toEqual(["[thread-1]", "[context-1] context-2"]);
  });
});

const withChanges = () => {
  const { api } = openDock();
  open(api, "thread-1", "terminal-1", "files", "changes");
  return api;
};

/** As the mouse does: each press goes to the tab, and the browser tells of the second one as such too. */
const pressTabTwice = (api: DockviewApi, id: string) => {
  const { place, leave } = draw(
    createElement(
      Tips,
      null,
      createElement(TabFrame, {
        api: panelOf(api, id).api,
        dock: dockOf(api),
        title: id,
        icon: null,
        entries: () => [],
        onClose: () => undefined,
      }),
    ),
  );
  const tab = place.querySelector("[role=presentation]");
  const press = () => {
    tab?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    goTo(api, id);
  };
  press();
  press();
  tab?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  leave();
};

describe("a maximized tab", () => {
  const ALL = ["[thread-1] changes", "[terminal-1]", "[files]"];
  const SIZES = ["800x580", "800x320", "800x900"];

  it("comes up over all others, and gives way to whatever the person goes to", () => {
    const api = withChanges();
    expect([strips(api), sizes(api)]).toEqual([["thread-1 [changes]"], ["1600x900"]]);
    // The side and the bottom have their own buttons.
    expect([covered(api), sideButton(api), bottomButton(api)]).toEqual([[], "hidden", "hidden"]);
    expect(corners(api)).toEqual(["changes"]);
    goTo(api, "thread-1");
    expect([strips(api), sizes(api)]).toEqual([ALL, SIZES]);
    expect(covered(api)).toEqual([]);
  });

  it("stays in its place once it was restored, until it is maximized by hand", () => {
    const api = withChanges();
    maximize(api, panelOf(api, "changes"));
    expect([strips(api), sizes(api)]).toEqual([["thread-1 [changes]", "[terminal-1]", "[files]"], SIZES]);
    goTo(api, "thread-1");
    goTo(api, "changes");
    expect(strips(api)).toHaveLength(3);
    maximize(api, panelOf(api, "changes"));
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
    goTo(api, "thread-1");
    goTo(api, "changes");
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
  });

  it("is made by pressing its tab twice, and brought back the same way, but not by closing tabs quickly", () => {
    const { api } = openDock();
    open(api, "files", "thread-1", "thread-2");
    const { place } = draw(
      createElement(
        Tips,
        null,
        createElement(TabFrame, {
          api: panelOf(api, "thread-2").api,
          dock: dockOf(api),
          title: "thread-2",
          icon: null,
          entries: () => [],
          onClose: () => undefined,
        }),
      ),
    );
    const pressTwice = (selector: string) => {
      place.querySelector(selector)?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    };
    const before = strips(api);
    pressTwice("button");
    expect(strips(api)).toEqual(before);
    pressTwice("[role=presentation]");
    expect(strips(api)).toEqual(["thread-1 [thread-2]"]);
    pressTwice("[role=presentation]");
    expect(strips(api)).toEqual(before);
  });

  it("stays maximized where the first of two presses did that by itself", () => {
    const { api } = openDock();
    open(api, "files", "thread-1");
    openBy(api, "changes", "behind");
    pressTabTwice(api, "changes");
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
    goTo(api, "thread-1");
    goTo(api, "changes");
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
    pressTabTwice(api, "changes");
    expect(strips(api)).toEqual(["thread-1 [changes]", "[files]"]);
  });

  it("goes over to a thread that is pressed twice beside it", () => {
    const { api } = openDock();
    open(api, "files", "thread-1", "thread-2");
    maximize(api, panelOf(api, "thread-2"));
    pressTabTwice(api, "thread-1");
    expect(strips(api)).toEqual(["[thread-1] thread-2"]);
    pressTabTwice(api, "thread-1");
    expect(strips(api)).toEqual(["[thread-1] thread-2", "[files]"]);
  });

  it("can be any, and goes on to the next of its kind", () => {
    const { api } = openDock();
    open(api, "files", "thread-1", "thread-2");
    maximize(api, panelOf(api, "thread-2"));
    goTo(api, "thread-1");
    expect(strips(api)).toEqual(["[thread-1] thread-2"]);
    panelOf(api, "thread-1").api.close();
    expect(strips(api)).toEqual(["[thread-2]"]);
    goTo(api, "files");
    expect(strips(api)).toEqual(["[thread-2]", "[files]"]);
  });

  it("is not disturbed by an agent", () => {
    const api = withChanges();
    offer(api, tabOf("terminal-2"));
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
    expect([covered(api), bottomButton(api)]).toEqual([[], "waiting"]);
  });
});

describe("the side", () => {
  it("goes away and comes back as it was", () => {
    const { api } = openDock();
    expect(toggleSide(api)).toBe(false);
    open(api, "thread-1", "files", "context-1");
    expect(sideButton(api)).toBe("shown");
    expect(toggleSide(api)).toBe(true);
    expect([strips(api), sizes(api)]).toEqual([["[thread-1]"], ["1600x900"]]);
    expect(sideButton(api)).toBe("hidden");
    // Who was in it is led to the conversation, and stays there.
    expect(api.activePanel?.id).toBe("thread-1");
    toggleSide(api);
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "files [context-1]"],
      ["800x900", "800x900"],
    ]);
    expect(api.activePanel?.id).toBe("thread-1");
  });

  it("stays away for what an agent opens, and comes for what the person does", () => {
    const { api } = openDock();
    open(api, "thread-1", "files");
    toggleSide(api);
    offer(api, tabOf("context-1"));
    expect(strips(api)).toEqual(["[thread-1]"]);
    expect(sideButton(api)).toBe("waiting");
    open(api, "context-2");
    expect(strips(api)).toEqual(["[thread-1]", "files context-1 [context-2]"]);
  });

  it("comes in place of a maximized tab", () => {
    const { api } = openDock();
    open(api, "thread-1", "files", "changes");
    expect(strips(api)).toEqual(["thread-1 [changes]"]);
    toggleSide(api);
    expect(strips(api)).toEqual(["thread-1 [changes]", "[files]"]);
  });
});

describe("the bottom", () => {
  it("goes away and comes back as it was, with the side beside it", () => {
    const { api } = openDock();
    open(api, "thread-1", "files", "terminal-1", "terminal-2");
    goTo(api, "terminal-1");
    const before = [strips(api), sizes(api)];
    expect(before).toEqual([
      ["[thread-1]", "[terminal-1] terminal-2", "[files]"],
      ["800x580", "800x320", "800x900"],
    ]);
    expect([toggleBottom(api), bottomButton(api)]).toEqual([true, "hidden"]);
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "[files]"],
      ["800x900", "800x900"],
    ]);
    toggleSide(api);
    expect([strips(api), sizes(api)]).toEqual([["[thread-1]"], ["1600x900"]]);
    toggleBottom(api);
    expect([strips(api), sizes(api), sideButton(api)]).toEqual([
      ["[thread-1]", "[terminal-1] terminal-2"],
      ["1600x580", "1600x320"],
      "hidden",
    ]);
    toggleSide(api);
    expect([strips(api), sizes(api)]).toEqual(before);
  });

  it("has nothing, is new, or is all there is", () => {
    const { api } = openDock();
    open(api, "thread-1");
    expect([toggleBottom(api), bottomButton(api)]).toEqual([false, "none"]);
    open(api, "terminal-1");
    goTo(api, "thread-1");
    toggleBottom(api);
    offer(api, tabOf("terminal-2"));
    expect([strips(api), bottomButton(api)]).toEqual([["[thread-1]"], "waiting"]);
    toggleBottom(api);
    panelOf(api, "thread-1").api.close();
    expect(bottomButton(api)).toBe("alone");
    toggleBottom(api);
    expect(strips(api)).toHaveLength(1);
  });

  it("comes for what the person opens there, and when all else is closed", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1");
    toggleBottom(api);
    open(api, "terminal-2");
    expect(strips(api)).toEqual(["[thread-1]", "terminal-1 [terminal-2]"]);
    toggleBottom(api);
    panelOf(api, "thread-1").api.close();
    expect(strips(api)).toEqual(["terminal-1 [terminal-2]"]);
  });
});

describe("the corner", () => {
  it("is that of the strip at the upper right, whatever is there", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1", "thread-2");
    expect(corners(api)).toEqual(["thread-2"]);
    drag(api, "thread-1", "thread-2", "right");
    expect(corners(api)).toEqual(["thread-1"]);
    open(api, "files");
    expect(corners(api)).toEqual(["files"]);
    // Two above each other at the side.
    openBy(api, "context-1", "side");
    panelOf(api, "context-1").api.moveTo({ group: panelOf(api, "files").group, position: "top" });
    expect(corners(api)).toEqual(["context-1"]);
    toggleSide(api);
    expect(corners(api)).toEqual(["thread-1"]);
    maximize(api, panelOf(api, "terminal-1"));
    expect(corners(api)).toEqual(["terminal-1"]);
  });
});

/** Drags the only border there is. */
const dragBorder = (element: HTMLElement, from: number, to: number) => {
  const steps = [
    [element.querySelector(".dv-sash"), "pointerdown", from],
    [document, "pointermove", to],
    [document, "pointerup", to],
  ] as const;
  for (const [target, type, clientX] of steps) {
    target?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }));
  }
};

describe("room", () => {
  it("is taken from the side first, and given back", () => {
    const { api } = openDock();
    open(api, "thread-1", "files");
    resize(api, { width: 1000, height: 900 });
    expect(sizes(api)).toEqual(["640x900", "360x900"]);
    resize(api, WIDE);
    expect(sizes(api)).toEqual(["800x900", "800x900"]);
  });

  it("is for one group where there is none for two, and that is the one the person is in", () => {
    const { api } = openDock();
    open(api, "thread-1", "files");
    resize(api, { width: 400, height: 800 });
    expect([strips(api), sizes(api)]).toEqual([["[files]"], ["400x800"]]);
    expect(covered(api)).toEqual(["thread-1"]);
    goTo(api, "thread-1");
    expect([strips(api), sizes(api)]).toEqual([["[thread-1]"], ["400x800"]]);
    toggleSide(api);
    expect(strips(api)).toEqual(["[files]"]);
    resize(api, WIDE);
    expect([strips(api), sizes(api)]).toEqual([
      ["[thread-1]", "[files]"],
      ["800x900", "800x900"],
    ]);
  });

  it("is what the person has given, also for the next one there", () => {
    const { api, element } = openDock();
    open(api, "thread-1", "files");
    dragBorder(element, 800, 600);
    expect(sizes(api)).toEqual(["600x900", "1000x900"]);
    panelOf(api, "files").api.close();
    expect(sizes(api)).toEqual(["1600x900"]);
    open(api, "context-1");
    expect(sizes(api)).toEqual(["600x900", "1000x900"]);
  });
});

/** All that is seen of a dock, to compare it with another. */
const looksOf = (api: DockviewApi) => ({
  strips: strips(api),
  sizes: sizes(api),
  active: api.activePanel?.id,
  covered: covered(api),
  marks: api.panels.map(({ id }) => `${id} ${markOf(api, id) ?? ""}`.trim()).toSorted(),
});

/** A tab of a plugin that does not run here. */
const pageOf = (page: number): TabAddress => ({
  plugin: PluginId.make("browser"),
  tab: "page",
  params: { page },
});

describe("tabs that are taken away as one", () => {
  it("come back also where a command of an agent has printed them, and shells only while they are there", () => {
    const { api } = openDock();
    const dock = dockOf(api);
    open(api, "thread-1");
    const [printed, shell] = [TerminalId.make("printed"), TerminalId.make("shell")];
    showTerminal(dock, { id: printed, title: "pnpm test", callId: CallId.make("call") });
    showTerminal(dock, { id: shell, title: "zsh", callId: null });
    const press = () => {
      toggle(dock, {
        name: "terminals",
        isOne: (panel) => panel.api.component === "terminal",
        again: (tab) => showTerminalAgain(dock, tab, []),
        open: () => undefined,
      });
    };
    press();
    expect(strips(api)).toEqual(["[thread-1]"]);
    press();
    expect(strips(api)).toEqual(["[thread-1]", "[terminal:printed]"]);
  });

  it("come back in their order, with the one in front that was", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1", "terminal-2");
    goTo(api, "terminal-1");
    const before = strips(api);
    const toggleTerminals = () => {
      toggle(dockOf(api), {
        name: "terminals",
        isOne: (panel) => panel.api.component === "terminal",
        again: ({ id }) => {
          openBy(api, id, "keep");
          return true;
        },
        open: () => undefined,
      });
    };
    toggleTerminals();
    expect(strips(api)).toEqual(["[thread-1]"]);
    toggleTerminals();
    expect(strips(api)).toEqual(before);
  });

  it("are of what they were, where a plugin has several", () => {
    const { api } = openDock();
    open(api, "thread-1");
    for (const page of [1, 2]) {
      showPluginTab(dockOf(api), pageOf(page), { press: "keep" });
    }
    const pages = () => pluginTabsOf(dockOf(api)).get();
    const toggleAll = () => {
      togglePluginTab(dockOf(api), pageOf(3), ({ tab }) => tab === "page");
    };
    toggleAll();
    expect(pages()).toEqual([]);
    toggleAll();
    expect(pages()).toEqual([pageOf(1), pageOf(2)]);
  });
});

describe("what is kept", () => {
  it("is shown again as it was, and goes on by the same rule", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1", "files", "file-1");
    drag(api, "files", "terminal-1");
    goTo(api, "thread-1");
    offer(api, tabOf("terminal-2"));
    const { api: again } = openDock({ layout: layoutNow(api) });
    expect(looksOf(again)).toEqual(looksOf(api));
    expect(markOf(again, "file-1")).toBe("preview");
    expect(markOf(again, "terminal-2")).toBe("marked");
    for (const dock of [api, again]) {
      panelOf(dock, "files").api.close();
      open(dock, "files", "file-2");
    }
    expect(looksOf(again)).toEqual(looksOf(api));
    expect(strips(again)).toEqual(["thread-1 [file-2]", "terminal-1 terminal-2 [files]"]);
  });

  it("knows the conversation that the person was in last, also once it is shown again", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2", "thread-3", "thread-2", "files");
    expect(dockOf(api).conversation()?.id).toBe("thread-2");
    const { api: again } = openDock({ layout: layoutNow(api) });
    expect(dockOf(again).conversation()?.id).toBe("thread-2");
    panelOf(again, "thread-2").api.close();
    expect(dockOf(again).conversation()?.id).toBe("thread-3");
  });

  it("leaves the tab in front that the person was in before, as one goes to another group", async () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2", "thread-3", "thread-1", "thread-2");
    const layout = layoutNow(api);

    const { api: again } = openDock({ layout });
    offer(again, tabOf("context-1"));
    goTo(again, "context-1");
    const moved = await Effect.sync(() => strips(again)).pipe(
      waitUntil("the tab at the side", (now) => now.length === 2),
      Effect.runPromise,
    );
    expect(moved).toEqual(["thread-1 [thread-2] thread-3", "[context-1]"]);
    expect(again.activePanel?.id).toBe("context-1");

    const { api: dragged } = openDock({ layout });
    drag(dragged, "thread-2", "thread-1", "right");
    expect(strips(dragged)).toEqual(["[thread-1] thread-3", "[thread-2]"]);
    expect(dragged.activePanel?.id).toBe("thread-2");
  });

  it("has the tab that was maximized, and the sizes that were under it", () => {
    const { api } = openDock();
    open(api, "thread-1", "files", "changes");
    const { api: again } = openDock({ layout: layoutNow(api) });
    expect(strips(again)).toEqual(["thread-1 [changes]"]);
    goTo(again, "thread-1");
    expect([strips(again), sizes(again)]).toEqual([
      ["[thread-1] changes", "[files]"],
      ["800x900", "800x900"],
    ]);
  });

  it("knows a closed draft that was gone back to already, which has another ID then", () => {
    const { api } = openDock();
    const closed = { component: "draft", id: "draft:before", group: "1", index: 0, area: "main" } as const;
    showDraft(dockOf(api), "tides");
    expect(isTabOpen(dockOf(api), { ...closed, params: { draftId: "tides" } })).toBe(true);
    expect(isTabOpen(dockOf(api), { ...closed, params: { draftId: "charts" } })).toBe(false);
  });

  it("does not take another part of the screen for the one that a closed tab was in", () => {
    const before = openDock().api;
    open(before, "thread-1", "files");
    const place = dockOf(before).placeNow("files", new Set(["files"]));
    before.removePanel(panelOf(before, "files"));
    const { api } = openDock({ layout: layoutNow(before) });
    open(api, "terminal-1");
    // The library counts anew.
    expect(panelOf(api, "terminal-1").group.id).toBe(place?.group);
    if (place !== undefined) {
      dockOf(api).placeBack(tabOf("files"), place);
    }
    expect(strips(api)).toEqual(["[thread-1]", "[terminal-1]", "[files]"]);
  });

  it("has the bottom hidden", () => {
    const { api } = openDock();
    open(api, "thread-1", "terminal-1");
    toggleBottom(api);
    const { api: again } = openDock({ layout: layoutNow(api) });
    expect([strips(again), bottomButton(again)]).toEqual([["[thread-1]"], "hidden"]);
    toggleBottom(again);
    expect([strips(again), sizes(again)]).toEqual([
      ["[thread-1]", "[terminal-1]"],
      ["1600x580", "1600x320"],
    ]);
  });

  it("has the side hidden, and is the same on a phone and on a computer", () => {
    const { api } = openDock();
    open(api, "thread-1", "files");
    toggleSide(api);
    const { api: phone } = openDock({ layout: layoutNow(api), size: { width: 400, height: 800 } });
    expect([strips(phone), sideButton(phone)]).toEqual([["[thread-1]"], "hidden"]);
    toggleSide(phone);
    expect(strips(phone)).toEqual(["[files]"]);
    const { api: computer } = openDock({ layout: layoutNow(phone) });
    expect([strips(computer), sizes(computer)]).toEqual([
      ["[thread-1]", "[files]"],
      ["800x900", "800x900"],
    ]);
  });
});

/** What somebody does, and whether it is a step to go back from. */
const does = (api: DockviewApi, act: () => void) => {
  const [before, known] = [frontOf(dockOf(api)), new Set(api.panels.map(({ id }) => id))];
  act();
  return isStep(dockOf(api), before, known);
};
const front = (api: DockviewApi) => frontOf(dockOf(api)).map(({ id }) => id);

describe("the history of what was in front", () => {
  it("has a step where something comes over what was there", () => {
    const { api } = openDock();
    open(api, "thread-1");
    expect(does(api, () => open(api, "thread-2"))).toBe(true);
    expect(does(api, () => goTo(api, "thread-1"))).toBe(true);
  });

  it("has none for what comes beside it, is in sight already, or is left as another one is closed", () => {
    const { api } = openDock();
    open(api, "thread-1", "thread-2");
    expect(does(api, () => open(api, "files"))).toBe(false);
    expect(does(api, () => goTo(api, "thread-2"))).toBe(false);
    expect(does(api, () => api.removePanel(panelOf(api, "thread-2")))).toBe(false);
  });

  it("has one from what was only looked at to the next, and opens that again", () => {
    const { api } = openDock();
    open(api, "thread-1", "file-1");
    const before = frontOf(dockOf(api));
    expect(does(api, () => open(api, "file-2"))).toBe(true);
    expect(api.getPanel("file-1")).toBeUndefined();
    bringBack(dockOf(api), before);
    expect(front(api)).toEqual(["file-1"]);
  });

  it("brings back what was in front beside each other, and nothing that was closed", () => {
    const { api } = openDock();
    open(api, "terminal-1", "thread-1", "files");
    const before = frontOf(dockOf(api));
    open(api, "context-1", "thread-2");
    api.removePanel(panelOf(api, "terminal-1"));
    expect(front(api).toSorted()).toEqual(["context-1", "thread-2"]);
    bringBack(dockOf(api), before);
    expect(front(api).toSorted()).toEqual(["files", "thread-1"]);
  });
});
