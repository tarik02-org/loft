import { WIDE } from "./page.ts";
import { afterwards, draw } from "./draw.ts";

import { ShortcutsContext } from "@loft/client/commands/context";
import type { Shortcuts } from "@loft/client/commands/context";
import { queryClient, setSignedIn } from "@loft/client/connection/client";
import type * as Rpc from "@loft/client/connection/rpc";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Project } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import { waitUntil } from "@loft/domain/testing/waiting";
import { TerminalId } from "@loft/domain/Terminal";
import type { Terminal } from "@loft/domain/Terminal";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeAll, beforeEach, expect, it } from "@effect/vitest";
import { createDockview } from "dockview-react";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { vi } from "vite-plus/test";

import { CornerButtons } from "../src/components/dock/CornerButtons.tsx";
import { ProjectContext } from "../src/components/dock/DockContext.tsx";
import { makeArrangement } from "../src/dock/Arrangement.ts";
import type { Arrangement } from "../src/dock/Arrangement.ts";

// The two buttons at the upper right, as a person sees and presses them, with the real library of the dock.

const STUDIO = EnvironmentId.make("studio");
let shells: ReadonlyArray<Terminal> = [];
function openShell({ projectId, environmentId }: Pick<Terminal, "projectId" | "environmentId">) {
  return Effect.sync(() => {
    const shell: Terminal = {
      id: TerminalId.make(`shell-${shells.length + 1}`),
      environmentId,
      projectId,
      threadId: null,
      callId: null,
      title: "zsh",
      state: "running",
      exitCode: null,
    };
    shells = [...shells, shell];
    return shell;
  });
}
vi.mock("@loft/client/connection/rpc", async (original) => {
  const rpc = await original<typeof Rpc>();
  return {
    ...rpc,
    loft: { ...rpc.loft, "terminals.shells": () => Effect.sync(() => shells), "terminals.open": openShell },
  };
});

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
  queryClient.setQueryData(["settings"], { panels: {} });
});
beforeEach(() => {
  shells = [];
  queryClient.removeQueries({ queryKey: ["shells"] });
});

const SHORTCUTS: Shortcuts = {
  platform: "mac",
  kept: [],
  commands: [],
  changed: {},
  change: () => undefined,
  resetAll: () => undefined,
  bindings: [],
  partsOf: () => [],
  labelOf: () => undefined,
};
const PROJECT: Project = { ...projectOf("shop"), environmentIds: [STUDIO] };

function openDock(project = PROJECT) {
  const element = document.createElement("div");
  document.body.append(element);
  const api = createDockview(element, {
    disableAutoResizing: true,
    createComponent: () => ({ element: document.createElement("div"), init: () => undefined }),
  });
  const dock = makeArrangement(api);
  api.layout(WIDE.width, WIDE.height);
  dock.fit();
  const unfollow = dock.follow(element);
  afterwards(() => {
    unfollow();
    api.dispose();
    element.remove();
  });
  /** One after another, by plain presses. */
  const open = (...ids: ReadonlyArray<string>) => {
    for (const id of ids) {
      dock.place({ id, component: id.replace(/-\d+$/, "") }, { press: "look", from: undefined }).api.setActive();
    }
  };
  return { dock, open, ends: endsOf(dock, project) };
}

const wordsOf = (button: HTMLButtonElement) => {
  const words = button.getAttribute("aria-label") ?? "";
  const isLit = button.getAttribute("aria-expanded") === "true";
  return `${words}${isLit ? ", lit" : ""}${button.disabled ? ", off" : ""}`;
};

/** The ends of the strips that are in sight, with the tab in front of each and the buttons that it has, in their order. */
function endsOf(dock: Arrangement, project: Project) {
  const looked = () =>
    dock
      .groupsInOrder()
      .filter((group) => group.api.isVisible)
      .map((group) => {
        const { place, leave } = draw(
          <QueryClientProvider client={queryClient}>
            <ShortcutsContext value={SHORTCUTS}>
              <Tips>
                <ProjectContext value={project}>
                  <CornerButtons dock={dock} group={group} />
                </ProjectContext>
              </Tips>
            </ShortcutsContext>
          </QueryClientProvider>,
        );
        return { front: group.activePanel?.id ?? "", buttons: [...place.querySelectorAll("button")], leave };
      });
  return {
    /** What a person sees of them. */
    seen: () => {
      const all = looked();
      const seen = all.map(({ front, buttons }) => [front, ...buttons.map(wordsOf)]);
      for (const { leave } of all) {
        leave();
      }
      return seen;
    },
    press: (name: "Bottom panel" | "Side panel") => {
      const button = looked()
        .flatMap(({ buttons }) => buttons)
        .find((one) => one.getAttribute("aria-label")?.startsWith(name));
      flushSync(() => {
        button?.click();
      });
    },
  };
}

const waitForTab = (dock: Arrangement, id: string) =>
  waitUntil(`the tab ${id}`, (isThere: boolean) => isThere)(Effect.sync(() => dock.api.getPanel(id) !== undefined));

it("are in the strip at the upper right, open and closed", () => {
  const { ends, open } = openDock();
  open("thread-1", "files", "thread-1");
  expect(ends.seen()).toEqual([["thread-1"], ["files", "Bottom panel", "Side panel, lit"]]);
  ends.press("Side panel");
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel", "Side panel"]]);
  ends.press("Side panel");
  expect(ends.seen()).toEqual([["thread-1"], ["files", "Bottom panel", "Side panel, lit"]]);
});

it("hide the bottom and show it", () => {
  const { dock, ends, open } = openDock();
  open("thread-1", "terminal-1", "terminal-2", "terminal-1");
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel, lit", "Side panel"], ["terminal-1"]]);
  ends.press("Bottom panel");
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel", "Side panel"]]);
  dock.offer({ id: "terminal-3", component: "terminal" });
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel. Something new is there", "Side panel"]]);
  ends.press("Bottom panel");
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel, lit", "Side panel"], ["terminal-1"]]);
  // Who shows it wants to type there.
  expect(dock.api.activePanel?.id).toBe("terminal-1");
});

it.live("open a terminal at the bottom where nothing is there, also if one is open elsewhere", () =>
  Effect.gen(function* () {
    const { dock, ends, open } = openDock();
    open("thread-1", "files", "terminal-1");
    const [files, terminal] = [dock.api.getPanel("files"), dock.api.getPanel("terminal-1")];
    terminal?.api.moveTo(files === undefined ? {} : { group: files.group });
    ends.press("Bottom panel");
    yield* waitForTab(dock, "terminal:shell-1");
    expect(ends.seen()).toEqual([
      ["thread-1"],
      ["terminal:shell-1"],
      ["terminal-1", "Bottom panel, lit", "Side panel, lit"],
    ]);
  }),
);

it("are off where they could do nothing", () => {
  const { dock, ends, open } = openDock({ ...PROJECT, environmentIds: [] });
  open("thread-1");
  expect(ends.seen()).toEqual([["thread-1", "Bottom panel, off", "Side panel"]]);
  open("files");
  dock.api.getPanel("thread-1")?.api.close();
  expect(ends.seen()).toEqual([["files", "Bottom panel, off", "Side panel, lit, off"]]);
});
